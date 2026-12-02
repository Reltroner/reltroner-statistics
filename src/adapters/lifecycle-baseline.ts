/**
 * RS-AUTO-INTEGRITY-009 Phase D.5 — Verified Baseline Artifact Loader Adapter.
 *
 * Reads an explicit baseline artifact directory (e.g. previous `artifacts/` or an explicitly
 * downloaded verified release artifact) and validates:
 *  - `manifest.json` schema (`ArtifactManifestSchema`)
 *  - exact SHA-256 and byte-length checksums of `creative.json` and `audit.json` against `manifest.files[]`
 *  - `creative.json` (`CreativeArtifactSchema`) and `audit.json` (`AuditSchema`) schema + source/digest parity
 *  - optional prior `lifecycle.json` (`FindingLifecycleArtifactSchema`) checksum + verified history chain
 *
 * Any missing file, malformed JSON, checksum failure, or schema violation degrades cleanly to
 * `{ ok: false, reason }` so lifecycle generation emits `BASELINE_UNAVAILABLE` without ever
 * blocking ordinary valid analysis publication.
 */
import fs from 'node:fs';
import path from 'node:path';
import {
  ArtifactManifestSchema,
  AuditSchema,
  CreativeArtifactSchema,
  FindingLifecycleArtifactSchema,
} from '../contracts/schemas.ts';
import type { CreativeArtifact } from '../domain/creative.ts';
import type { Audit } from '../domain/finding.ts';
import type { VerifiedResolutionHistoryEntry } from '../domain/lifecycle.ts';
import { SHA_RE } from '../domain/source.ts';
import { sha256Hex } from '../engine/git-objects.ts';
import type { LifecycleSnapshotInput } from '../engine/creative-intelligence/lifecycle.ts';

export type VerifiedBaselineLoadResult =
  | { ok: true; baseline: LifecycleSnapshotInput }
  | { ok: false; reason: string };

function readCheckedFile(
  dir: string,
  relPath: string,
  manifestFiles: ReadonlyArray<{ path: string; bytes: number; sha256: string }>,
): { ok: true; rawText: string } | { ok: false; reason: string } {
  const entry = manifestFiles.find((f) => f.path === relPath);
  if (!entry) return { ok: false, reason: `Baseline manifest.json does not list ${relPath}` };
  const fullPath = path.resolve(dir, relPath);
  const rootDir = path.resolve(dir);
  if (!fullPath.startsWith(`${rootDir}${path.sep}`)) {
    return { ok: false, reason: `Unsafe baseline path outside directory: ${relPath}` };
  }
  if (!fs.existsSync(fullPath)) {
    return { ok: false, reason: `Baseline file missing: ${relPath}` };
  }
  const bytes = fs.readFileSync(fullPath);
  const actualSha = sha256Hex(bytes);
  if (bytes.byteLength !== entry.bytes || actualSha !== entry.sha256) {
    return {
      ok: false,
      reason: `Baseline checksum mismatch for ${relPath} (expected ${entry.sha256.slice(0, 12)} / ${entry.bytes}B, got ${actualSha.slice(0, 12)} / ${bytes.byteLength}B)`,
    };
  }
  return { ok: true, rawText: bytes.toString('utf8') };
}

export function loadVerifiedBaselineFromDir(
  dir: string,
  opts?: { statisticsCommit?: string | null },
): VerifiedBaselineLoadResult {
  if (!dir || !fs.existsSync(dir)) {
    return { ok: false, reason: `Baseline artifact directory does not exist: ${dir || '(empty)'}` };
  }
  const manifestPath = path.join(dir, 'manifest.json');
  if (!fs.existsSync(manifestPath)) {
    return { ok: false, reason: `Baseline manifest.json missing in ${dir}` };
  }

  let manifestBytes: Buffer;
  let manifestJson: unknown;
  try {
    manifestBytes = fs.readFileSync(manifestPath);
    manifestJson = JSON.parse(manifestBytes.toString('utf8'));
  } catch (err) {
    return { ok: false, reason: `Malformed baseline manifest.json: ${err instanceof Error ? err.message : String(err)}` };
  }
  const manifestParsed = ArtifactManifestSchema.safeParse(manifestJson);
  if (!manifestParsed.success) {
    return {
      ok: false,
      reason: `Baseline manifest.json failed schema validation: ${manifestParsed.error.issues[0]?.message ?? 'invalid schema'}`,
    };
  }
  const manifest = manifestParsed.data;
  const manifestSha = sha256Hex(manifestBytes);

  // Verify creative.json and audit.json bytes against manifest checksums
  const creativeChecked = readCheckedFile(dir, 'creative.json', manifest.files);
  if (!creativeChecked.ok) return creativeChecked;
  const auditChecked = readCheckedFile(dir, 'audit.json', manifest.files);
  if (!auditChecked.ok) return auditChecked;

  let creativeRaw: unknown;
  let auditRaw: unknown;
  try {
    creativeRaw = JSON.parse(creativeChecked.rawText);
    auditRaw = JSON.parse(auditChecked.rawText);
  } catch (err) {
    return { ok: false, reason: `Malformed JSON in baseline creative/audit artifact: ${err instanceof Error ? err.message : String(err)}` };
  }

  const creativeParsed = CreativeArtifactSchema.safeParse(creativeRaw);
  if (!creativeParsed.success) {
    return {
      ok: false,
      reason: `Baseline creative.json failed schema validation: ${creativeParsed.error.issues[0]?.message ?? 'invalid schema'}`,
    };
  }
  const auditParsed = AuditSchema.safeParse(auditRaw);
  if (!auditParsed.success) {
    return {
      ok: false,
      reason: `Baseline audit.json failed schema validation: ${auditParsed.error.issues[0]?.message ?? 'invalid schema'}`,
    };
  }

  const creative = creativeParsed.data as unknown as CreativeArtifact;
  const audit = auditParsed.data as unknown as Audit;

  // Verify source & digest parity across manifest, audit, and creative
  if (
    audit.sources.production.commit_sha !== manifest.sources.production.commit_sha
    || audit.sources.remodeling.commit_sha !== manifest.sources.remodeling.commit_sha
    || creative.sources.production_commit_sha !== manifest.sources.production.commit_sha
    || creative.sources.remodeling_commit_sha !== manifest.sources.remodeling.commit_sha
  ) {
    return { ok: false, reason: 'Baseline manifest, audit.json, and creative.json disagree on pinned source commit SHAs.' };
  }
  if (audit.semantic_digest !== manifest.semantic_digest || audit.rules_version !== manifest.rules_version) {
    return { ok: false, reason: 'Baseline manifest and audit.json disagree on P0R rules_version or semantic_digest.' };
  }

  // Optionally read verified statistics_commit and prior verified resolution history from baseline lifecycle.json
  let statisticsCommit: string | null = opts?.statisticsCommit && SHA_RE.test(opts.statisticsCommit)
    ? opts.statisticsCommit
    : null;
  let verifiedHistory: VerifiedResolutionHistoryEntry[] | undefined = undefined;

  if (manifest.files.some((f) => f.path === 'lifecycle.json')) {
    const lcChecked = readCheckedFile(dir, 'lifecycle.json', manifest.files);
    if (!lcChecked.ok) return lcChecked;
    try {
      const lcParsed = FindingLifecycleArtifactSchema.safeParse(JSON.parse(lcChecked.rawText));
      if (!lcParsed.success) {
        return { ok: false, reason: `Baseline lifecycle.json failed schema validation: ${lcParsed.error.issues[0]?.message ?? 'invalid schema'}` };
      }
      if (!statisticsCommit && lcParsed.data.current_snapshot.statistics_commit) {
        statisticsCommit = lcParsed.data.current_snapshot.statistics_commit;
      }
      if (lcParsed.data.baseline_status === 'BASELINE_VERIFIED' || lcParsed.data.verified_resolution_history.length > 0) {
        verifiedHistory = lcParsed.data.verified_resolution_history as VerifiedResolutionHistoryEntry[];
      }
    } catch (err) {
      return { ok: false, reason: `Malformed baseline lifecycle.json: ${err instanceof Error ? err.message : String(err)}` };
    }
  }

  // Optional build-info.json if caller passed a release bundle directory containing it
  const buildInfoPath = path.join(dir, 'build-info.json');
  if (!statisticsCommit && fs.existsSync(buildInfoPath)) {
    try {
      const bi = JSON.parse(fs.readFileSync(buildInfoPath, 'utf8')) as { statistics_commit?: unknown };
      if (typeof bi.statistics_commit === 'string' && SHA_RE.test(bi.statistics_commit)) {
        statisticsCommit = bi.statistics_commit;
      }
    } catch {
      // Optional file: ignore parse error when manifest + artifacts are otherwise verified
    }
  }

  return {
    ok: true,
    baseline: {
      statistics_commit: statisticsCommit,
      creative,
      audit,
      manifest_sha256: manifestSha,
      ...(verifiedHistory !== undefined ? { verified_resolution_history: verifiedHistory } : {}),
    },
  };
}
