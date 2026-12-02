/**
 * RS-AUTO-INTEGRITY-009 Phase D.6 — Isolated Diagnostic Report Writer & Last-Known-Good Inspector.
 *
 * Strictly read-only on `artifacts/` (never mutates or overwrites last-known-good files) and
 * refuses to write diagnostic files inside `artifacts/` or `dist/`.
 */
import fs from 'node:fs';
import path from 'node:path';
import { ArtifactManifestSchema, DiagnosticReportArtifactSchema } from '../contracts/schemas.ts';
import type { DiagnosticReportArtifact } from '../domain/diagnostics.ts';
import { renderDiagnosticMarkdownSummary } from '../engine/diagnostics.ts';
import { sha256Hex } from '../engine/git-objects.ts';

export interface LastKnownGoodState {
  local_artifacts_intact: boolean;
  manifest_sha256: string | null;
  production_sha: string | null;
  remodeling_sha: string | null;
  verified_at: string | null;
}

/**
 * Inspect local `artifacts/` strictly read-only to verify whether last-known-good artifacts
 * remain intact and checksum-verified against `artifacts/manifest.json`.
 */
export function readLastKnownGoodManifest(artifactsDir: string): LastKnownGoodState {
  const empty: LastKnownGoodState = {
    local_artifacts_intact: false,
    manifest_sha256: null,
    production_sha: null,
    remodeling_sha: null,
    verified_at: null,
  };
  if (!artifactsDir || !fs.existsSync(artifactsDir)) return empty;
  const manifestPath = path.join(artifactsDir, 'manifest.json');
  if (!fs.existsSync(manifestPath)) return empty;

  let manifestBytes: Buffer;
  let manifestJson: unknown;
  try {
    manifestBytes = fs.readFileSync(manifestPath);
    manifestJson = JSON.parse(manifestBytes.toString('utf8'));
  } catch {
    return empty;
  }
  const parsed = ArtifactManifestSchema.safeParse(manifestJson);
  if (!parsed.success) return empty;
  const manifest = parsed.data;
  const manifestSha = sha256Hex(manifestBytes);
  const rootResolved = path.resolve(artifactsDir);

  let allIntact = manifest.files.length > 0;
  for (const f of manifest.files) {
    const full = path.resolve(artifactsDir, f.path);
    if (!full.startsWith(`${rootResolved}${path.sep}`) || !fs.existsSync(full)) {
      allIntact = false;
      break;
    }
    const bytes = fs.readFileSync(full);
    if (bytes.byteLength !== f.bytes || sha256Hex(bytes) !== f.sha256) {
      allIntact = false;
      break;
    }
  }

  return {
    local_artifacts_intact: allIntact,
    manifest_sha256: allIntact ? manifestSha : null,
    production_sha: manifest.sources.production.commit_sha,
    remodeling_sha: manifest.sources.remodeling.commit_sha,
    verified_at: manifest.generated_at,
  };
}

function isSameOrInside(candidate: string, forbidden: string): boolean {
  const c = path.resolve(candidate);
  const f = path.resolve(forbidden);
  return c === f || c.startsWith(`${f}${path.sep}`);
}

function writeTextAtomic(file: string, content: string): void {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.tmp`;
  fs.writeFileSync(tmp, content, 'utf8');
  fs.renameSync(tmp, file);
}

/**
 * Schema-validate and write `pipeline-diagnostic.json` and `diagnostic-summary.md` strictly
 * into an isolated diagnostics directory outside `artifacts/` and `dist/`.
 */
export function writePipelineDiagnosticReport(input: {
  diagnosticsDir: string;
  artifactsDir: string;
  distDir?: string;
  report: DiagnosticReportArtifact;
}): { jsonPath: string; markdownPath: string } {
  if (isSameOrInside(input.diagnosticsDir, input.artifactsDir)) {
    throw new Error('Diagnostic output directory must remain strictly isolated outside artifacts/.');
  }
  if (input.distDir && isSameOrInside(input.diagnosticsDir, input.distDir)) {
    throw new Error('Diagnostic output directory must remain strictly isolated outside dist/.');
  }

  const validated = DiagnosticReportArtifactSchema.parse(input.report) as DiagnosticReportArtifact;
  fs.mkdirSync(input.diagnosticsDir, { recursive: true });
  const jsonPath = path.join(input.diagnosticsDir, 'pipeline-diagnostic.json');
  const markdownPath = path.join(input.diagnosticsDir, 'diagnostic-summary.md');

  writeTextAtomic(jsonPath, `${JSON.stringify(validated, null, 2)}\n`);
  writeTextAtomic(markdownPath, renderDiagnosticMarkdownSummary(validated));
  return { jsonPath, markdownPath };
}
