/**
 * RS-AUTO-INTEGRITY-009 Phase D.5 — Verified Baseline Artifact Loader Adapter.
 *
 * Reads an explicit baseline artifact directory (e.g. a retrieved verified live-deployment artifact,
 * a verified historical artifact, or local `artifacts/`) and validates:
 *  - `manifest.json` schema (`ArtifactManifestSchema`)
 *  - exact SHA-256 and byte-length checksums of `creative.json` and `audit.json` against `manifest.files[]`
 *  - `creative.json` (`CreativeArtifactSchema`) and `audit.json` (`AuditSchema`) schema + source/digest parity
 *  - strict cross-file parity for optional `lifecycle.json` (must agree with creative/audit/manifest!)
 *  - strict cross-file parity for optional `build-info.json` (never accepts unchecked or mismatched build-info!)
 *  - explicit baseline provenance classification distinguishing:
 *      - `LIVE_PRODUCTION_DEPLOYED_BASELINE` (verified deployment workflow run + artifact + live build-info parity)
 *      - `VERIFIED_HISTORICAL_ARTIFACT` (checksum/parity-verified artifact with explicit statistics_commit)
 *      - `LOCAL_ANALYSIS_BASELINE` (internally checksum-consistent local analysis baseline)
 *
 * Any missing file, malformed JSON, checksum failure, cross-file parity disagreement, or provenance
 * violation degrades cleanly to `{ ok: false, reason }` so lifecycle generation emits
 * `BASELINE_UNAVAILABLE` without ever blocking ordinary valid analysis publication.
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
import type {
  LifecycleBaselineProvenance,
  VerifiedResolutionHistoryEntry,
} from '../domain/lifecycle.ts';
import { SHA_RE } from '../domain/source.ts';
import { sha256Hex } from '../engine/git-objects.ts';
import type { LifecycleSnapshotInput } from '../engine/creative-intelligence/lifecycle.ts';

const SHA256_RE = /^[0-9a-f]{64}$/;

export interface VerifiedBaselineProvenanceMetadata {
  schema_version: 'reltroner-baseline-provenance.v1';
  provenance: 'LIVE_PRODUCTION_DEPLOYED_BASELINE' | 'VERIFIED_HISTORICAL_ARTIFACT';
  live_site_url: string | null;
  verified_deployment_run_id: number;
  verified_deployment_job: string;
  verified_artifact_id: number;
  verified_artifact_name: string;
  statistics_commit: string;
  production_sha: string;
  remodeling_sha: string;
  rules_version: string;
  semantic_digest: string;
  manifest_sha256: string;
}

export type VerifiedBaselineLoadResult =
  | { ok: true; baseline: LifecycleSnapshotInput }
  | { ok: false; reason: string };

export interface LoadVerifiedBaselineOptions {
  statisticsCommit?: string | null;
  /** When true, require verified `LIVE_PRODUCTION_DEPLOYED_BASELINE` provenance + non-null statistics_commit. */
  requireProductionBaseline?: boolean;
  /** Default provenance label when no verified `baseline-provenance.json` is present (default: LOCAL_ANALYSIS_BASELINE). */
  fallbackProvenance?: 'LOCAL_ANALYSIS_BASELINE' | 'VERIFIED_HISTORICAL_ARTIFACT';
}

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

function validateBuildInfoObject(raw: unknown): {
  ok: true;
  data: {
    statistics_commit: string;
    production_sha: string;
    remodeling_sha: string;
    rules_version: string;
    semantic_digest: string;
  };
} | { ok: false; reason: string } {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { ok: false, reason: 'Baseline build-info.json is not a JSON object.' };
  }
  const obj = raw as Record<string, unknown>;
  if (obj.schema_version !== 'reltroner-statistics-build.v1') {
    return { ok: false, reason: `Invalid baseline build-info.json schema_version: ${String(obj.schema_version)}` };
  }
  if (typeof obj.statistics_commit !== 'string' || !SHA_RE.test(obj.statistics_commit)) {
    return { ok: false, reason: `Invalid baseline build-info.json statistics_commit: ${String(obj.statistics_commit)}` };
  }
  if (typeof obj.rules_version !== 'string' || !obj.rules_version.trim()) {
    return { ok: false, reason: 'Missing baseline build-info.json rules_version.' };
  }
  if (typeof obj.semantic_digest !== 'string' || !SHA256_RE.test(obj.semantic_digest)) {
    return { ok: false, reason: 'Invalid baseline build-info.json semantic_digest.' };
  }
  const sources = obj.sources as Record<string, unknown> | undefined;
  if (!sources || typeof sources.production !== 'string' || !SHA_RE.test(sources.production) || typeof sources.remodeling !== 'string' || !SHA_RE.test(sources.remodeling)) {
    return { ok: false, reason: 'Invalid baseline build-info.json source SHAs.' };
  }
  return {
    ok: true,
    data: {
      statistics_commit: obj.statistics_commit,
      production_sha: sources.production,
      remodeling_sha: sources.remodeling,
      rules_version: obj.rules_version,
      semantic_digest: obj.semantic_digest,
    },
  };
}

function validateProvenanceMetadata(raw: unknown): {
  ok: true;
  data: VerifiedBaselineProvenanceMetadata;
} | { ok: false; reason: string } {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { ok: false, reason: 'Baseline provenance metadata is not a JSON object.' };
  }
  const obj = raw as Record<string, unknown>;
  if (obj.schema_version !== 'reltroner-baseline-provenance.v1') {
    return { ok: false, reason: `Unexpected baseline provenance schema_version: ${String(obj.schema_version)}` };
  }
  if (obj.provenance !== 'LIVE_PRODUCTION_DEPLOYED_BASELINE' && obj.provenance !== 'VERIFIED_HISTORICAL_ARTIFACT') {
    return { ok: false, reason: `Invalid baseline provenance class: ${String(obj.provenance)}` };
  }
  if (typeof obj.verified_deployment_run_id !== 'number' || !Number.isInteger(obj.verified_deployment_run_id) || obj.verified_deployment_run_id <= 0) {
    return { ok: false, reason: 'Invalid verified_deployment_run_id in baseline provenance metadata.' };
  }
  if (typeof obj.verified_artifact_id !== 'number' || !Number.isInteger(obj.verified_artifact_id) || obj.verified_artifact_id <= 0) {
    return { ok: false, reason: 'Invalid verified_artifact_id in baseline provenance metadata.' };
  }
  if (typeof obj.verified_artifact_name !== 'string' || !obj.verified_artifact_name.trim()) {
    return { ok: false, reason: 'Missing verified_artifact_name in baseline provenance metadata.' };
  }
  if (typeof obj.verified_deployment_job !== 'string' || !obj.verified_deployment_job.trim()) {
    return { ok: false, reason: 'Missing verified_deployment_job in baseline provenance metadata.' };
  }
  if (
    typeof obj.statistics_commit !== 'string' || !SHA_RE.test(obj.statistics_commit)
    || typeof obj.production_sha !== 'string' || !SHA_RE.test(obj.production_sha)
    || typeof obj.remodeling_sha !== 'string' || !SHA_RE.test(obj.remodeling_sha)
    || typeof obj.rules_version !== 'string' || !obj.rules_version.trim()
    || typeof obj.semantic_digest !== 'string' || !SHA256_RE.test(obj.semantic_digest)
    || typeof obj.manifest_sha256 !== 'string' || !SHA256_RE.test(obj.manifest_sha256)
  ) {
    return { ok: false, reason: 'Malformed identity or digest field in baseline provenance metadata.' };
  }
  return {
    ok: true,
    data: {
      schema_version: 'reltroner-baseline-provenance.v1',
      provenance: obj.provenance,
      live_site_url: typeof obj.live_site_url === 'string' ? obj.live_site_url : null,
      verified_deployment_run_id: obj.verified_deployment_run_id,
      verified_deployment_job: obj.verified_deployment_job,
      verified_artifact_id: obj.verified_artifact_id,
      verified_artifact_name: obj.verified_artifact_name,
      statistics_commit: obj.statistics_commit,
      production_sha: obj.production_sha,
      remodeling_sha: obj.remodeling_sha,
      rules_version: obj.rules_version,
      semantic_digest: obj.semantic_digest,
      manifest_sha256: obj.manifest_sha256,
    },
  };
}

export function loadVerifiedBaselineFromDir(
  dir: string,
  opts?: LoadVerifiedBaselineOptions,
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

  let statisticsCommit: string | null = opts?.statisticsCommit && SHA_RE.test(opts.statisticsCommit)
    ? opts.statisticsCommit
    : null;
  let verifiedHistory: VerifiedResolutionHistoryEntry[] | undefined = undefined;

  // Cross-file parity check for baseline lifecycle.json (NEVER trust mismatched lifecycle history!)
  if (manifest.files.some((f) => f.path === 'lifecycle.json')) {
    const lcChecked = readCheckedFile(dir, 'lifecycle.json', manifest.files);
    if (!lcChecked.ok) return lcChecked;
    let lcRaw: unknown;
    try {
      lcRaw = JSON.parse(lcChecked.rawText);
    } catch (err) {
      return { ok: false, reason: `Malformed baseline lifecycle.json: ${err instanceof Error ? err.message : String(err)}` };
    }
    const lcParsed = FindingLifecycleArtifactSchema.safeParse(lcRaw);
    if (!lcParsed.success) {
      return { ok: false, reason: `Baseline lifecycle.json failed schema validation: ${lcParsed.error.issues[0]?.message ?? 'invalid schema'}` };
    }
    const lcCur = lcParsed.data.current_snapshot;
    if (
      lcCur.production_sha !== manifest.sources.production.commit_sha
      || lcCur.remodeling_sha !== manifest.sources.remodeling.commit_sha
      || lcCur.creative_semantic_digest !== creative.semantic_digest
      || lcCur.audit_semantic_digest !== audit.semantic_digest
      || lcCur.creative_rules_version !== creative.rules_version
      || lcCur.p0r_rules_version !== audit.rules_version
    ) {
      return {
        ok: false,
        reason: 'Baseline lifecycle.json current_snapshot disagrees with its sibling creative.json, audit.json, or manifest.json.',
      };
    }
    if (statisticsCommit && lcCur.statistics_commit && lcCur.statistics_commit !== statisticsCommit) {
      return { ok: false, reason: 'Baseline lifecycle.json statistics_commit disagrees with expected baseline commit.' };
    }
    if (!statisticsCommit && lcCur.statistics_commit) {
      statisticsCommit = lcCur.statistics_commit;
    }
    if (lcParsed.data.baseline_status === 'BASELINE_VERIFIED' || lcParsed.data.verified_resolution_history.length > 0) {
      verifiedHistory = lcParsed.data.verified_resolution_history as VerifiedResolutionHistoryEntry[];
    }
  }

  // Strict cross-file parity check for build-info.json if present (never accept unchecked/mismatched build-info!)
  const buildInfoPath = path.join(dir, 'build-info.json');
  if (fs.existsSync(buildInfoPath)) {
    let biRaw: unknown;
    try {
      biRaw = JSON.parse(fs.readFileSync(buildInfoPath, 'utf8'));
    } catch (err) {
      return { ok: false, reason: `Malformed baseline build-info.json: ${err instanceof Error ? err.message : String(err)}` };
    }
    const biValid = validateBuildInfoObject(biRaw);
    if (!biValid.ok) return biValid;
    const bi = biValid.data;
    if (
      bi.production_sha !== manifest.sources.production.commit_sha
      || bi.remodeling_sha !== manifest.sources.remodeling.commit_sha
      || bi.rules_version !== manifest.rules_version
      || bi.semantic_digest !== manifest.semantic_digest
    ) {
      return {
        ok: false,
        reason: 'Baseline build-info.json disagrees with manifest.json/audit.json on source SHAs, rules_version, or semantic_digest.',
      };
    }
    if (statisticsCommit && bi.statistics_commit !== statisticsCommit) {
      return {
        ok: false,
        reason: `Baseline build-info.json statistics_commit (${bi.statistics_commit.slice(0, 12)}) disagrees with baseline lifecycle/expected commit (${statisticsCommit.slice(0, 12)}).`,
      };
    }
    statisticsCommit = bi.statistics_commit;
  }

  // Strict verification of optional baseline-provenance.json (written only by verified deployment artifact retrieval)
  let provenance: LifecycleBaselineProvenance = opts?.fallbackProvenance ?? 'LOCAL_ANALYSIS_BASELINE';
  let deploymentRunId: number | null = null;
  let artifactId: number | null = null;
  let artifactName: string | null = null;
  let deploymentJob: string | null = null;

  const provPath = path.join(dir, 'baseline-provenance.json');
  if (fs.existsSync(provPath)) {
    let provRaw: unknown;
    try {
      provRaw = JSON.parse(fs.readFileSync(provPath, 'utf8'));
    } catch (err) {
      return { ok: false, reason: `Malformed baseline-provenance.json: ${err instanceof Error ? err.message : String(err)}` };
    }
    const provValid = validateProvenanceMetadata(provRaw);
    if (!provValid.ok) return provValid;
    const p = provValid.data;
    if (
      p.manifest_sha256 !== manifestSha
      || p.production_sha !== manifest.sources.production.commit_sha
      || p.remodeling_sha !== manifest.sources.remodeling.commit_sha
      || p.rules_version !== manifest.rules_version
      || p.semantic_digest !== manifest.semantic_digest
    ) {
      return {
        ok: false,
        reason: 'Baseline provenance metadata disagrees with verified manifest.json checksum or snapshot identity.',
      };
    }
    if (statisticsCommit && p.statistics_commit !== statisticsCommit) {
      return {
        ok: false,
        reason: 'Baseline provenance metadata statistics_commit disagrees with build-info/lifecycle statistics_commit.',
      };
    }
    statisticsCommit = p.statistics_commit;
    provenance = p.provenance;
    deploymentRunId = p.verified_deployment_run_id;
    artifactId = p.verified_artifact_id;
    artifactName = p.verified_artifact_name;
    deploymentJob = p.verified_deployment_job;
  }

  if (opts?.requireProductionBaseline) {
    if (provenance !== 'LIVE_PRODUCTION_DEPLOYED_BASELINE' || !statisticsCommit) {
      return {
        ok: false,
        reason: `Production baseline required, but loaded artifact has provenance=${provenance} and statistics_commit=${statisticsCommit ?? 'null'}.`,
      };
    }
  }

  return {
    ok: true,
    baseline: {
      statistics_commit: statisticsCommit,
      creative,
      audit,
      manifest_sha256: manifestSha,
      provenance,
      verified_deployment_run_id: deploymentRunId,
      verified_artifact_id: artifactId,
      verified_artifact_name: artifactName,
      verified_deployment_job: deploymentJob,
      ...(verifiedHistory !== undefined ? { verified_resolution_history: verifiedHistory } : {}),
    },
  };
}
