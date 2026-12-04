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
import { formatSanitizedErrorMessage, renderDiagnosticMarkdownSummary } from '../engine/diagnostics.ts';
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

/**
 * Resolve a path through symlinks / Windows junctions / reparse points by finding the deepest
 * existing ancestor via `fs.realpathSync.native` and re-attaching any not-yet-created tail segments.
 */
function resolveRealCanonical(targetPath: string): string {
  const abs = path.resolve(targetPath);
  const tail: string[] = [];
  let cursor = abs;
  while (!fs.existsSync(cursor)) {
    const parent = path.dirname(cursor);
    if (parent === cursor) break;
    tail.unshift(path.basename(cursor));
    cursor = parent;
  }
  let realBase = cursor;
  if (fs.existsSync(cursor)) {
    try {
      realBase = fs.realpathSync.native ? fs.realpathSync.native(cursor) : fs.realpathSync(cursor);
    } catch {
      realBase = path.resolve(cursor);
    }
  }
  const combined = tail.length > 0 ? path.join(realBase, ...tail) : realBase;
  const normalized = path.normalize(combined).replace(/[\\/]+$/, '');
  return process.platform === 'win32' ? normalized.toLowerCase() : normalized;
}

function isSameOrInside(candidate: string, forbidden: string): boolean {
  const cLex = path.normalize(path.resolve(candidate)).replace(/[\\/]+$/, '');
  const fLex = path.normalize(path.resolve(forbidden)).replace(/[\\/]+$/, '');
  const cmp = (a: string, b: string) => {
    const lhs = process.platform === 'win32' ? a.toLowerCase() : a;
    const rhs = process.platform === 'win32' ? b.toLowerCase() : b;
    return lhs === rhs || lhs.startsWith(`${rhs}${path.sep}`);
  };
  if (cmp(cLex, fLex)) return true;
  const cReal = resolveRealCanonical(candidate);
  const fReal = resolveRealCanonical(forbidden);
  return cmp(cReal, fReal);
}

function writeTextAtomic(file: string, content: string): void {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.tmp`;
  fs.writeFileSync(tmp, content, 'utf8');
  fs.renameSync(tmp, file);
}

export interface PromoteStagingOps {
  existsSync?: typeof fs.existsSync;
  rmSync?: typeof fs.rmSync;
  renameSync?: typeof fs.renameSync;
}

export interface PromoteStagingResult {
  promoted: boolean;
  rolled_back: boolean;
  live_manifest_sha256: string | null;
}

/**
 * Promote verified `stagingDir` into `liveDir` while preserving `previousDir` as backup and
 * automatically rolling back `previousDir -> liveDir` if step 2 (`stagingDir -> liveDir`) fails
 * after step 1 (`liveDir -> previousDir`) succeeded.
 */
export function promoteStagingArtifacts(input: {
  stagingDir: string;
  liveDir: string;
  previousDir: string;
  ops?: PromoteStagingOps;
}): PromoteStagingResult {
  const existsSync = input.ops?.existsSync ?? fs.existsSync;
  const rmSync = input.ops?.rmSync ?? fs.rmSync;
  const renameSync = input.ops?.renameSync ?? fs.renameSync;

  const stagedState = readLastKnownGoodManifest(input.stagingDir);
  if (!stagedState.local_artifacts_intact) {
    throw new Error('Refusing to promote staging artifacts: staged manifest or checksums are invalid.');
  }

  const hadLive = existsSync(input.liveDir);
  let movedLiveToPrevious = false;
  if (hadLive) {
    rmSync(input.previousDir, { recursive: true, force: true });
    renameSync(input.liveDir, input.previousDir);
    movedLiveToPrevious = true;
  }

  try {
    renameSync(input.stagingDir, input.liveDir);
    return {
      promoted: true,
      rolled_back: false,
      live_manifest_sha256: stagedState.manifest_sha256,
    };
  } catch (promoteErr) {
    let rollbackError: unknown = null;
    if (movedLiveToPrevious && !existsSync(input.liveDir) && existsSync(input.previousDir)) {
      try {
        renameSync(input.previousDir, input.liveDir);
      } catch (rbErr) {
        rollbackError = rbErr;
      }
    }
    const baseMsg = formatSanitizedErrorMessage(promoteErr, 600);
    if (rollbackError) {
      throw new Error(
        `Artifact promotion failed (${baseMsg}) and rollback failed (${formatSanitizedErrorMessage(rollbackError, 300)}).`,
      );
    }
    throw new Error(
      `Artifact promotion failed (${baseMsg}); previous local artifacts were restored intact.`,
    );
  }
}

/**
 * Verify (lexically AND via realpath/symlink/Windows-junction resolution) that `outputDir`
 * is strictly isolated outside `artifacts/`, `artifacts.previous/`, and `dist/`.
 */
export function assertIsolatedOutputDirectory(input: {
  outputDir: string;
  artifactsDir: string;
  previousArtifactsDir?: string;
  distDir?: string;
  label?: string;
}): void {
  const label = input.label ?? 'Diagnostic output directory';
  if (isSameOrInside(input.outputDir, input.artifactsDir)) {
    throw new Error(`${label} must remain strictly isolated outside artifacts/.`);
  }
  if (input.previousArtifactsDir && isSameOrInside(input.outputDir, input.previousArtifactsDir)) {
    throw new Error(`${label} must remain strictly isolated outside artifacts.previous/.`);
  }
  if (input.distDir && isSameOrInside(input.outputDir, input.distDir)) {
    throw new Error(`${label} must remain strictly isolated outside dist/.`);
  }
}

/**
 * Atomically write a JSON + Markdown operational report strictly outside deployable directories,
 * re-verifying realpath isolation after creating the output directory.
 */
export function writeIsolatedJsonAndMarkdown(input: {
  outputDir: string;
  artifactsDir: string;
  previousArtifactsDir?: string;
  distDir?: string;
  jsonFilename: string;
  markdownFilename: string;
  jsonContent: string;
  markdownContent: string;
  label?: string;
}): { jsonPath: string; markdownPath: string } {
  assertIsolatedOutputDirectory(input);
  fs.mkdirSync(input.outputDir, { recursive: true });
  // Re-verify post-creation real path in case an intermediate component is a symlink/junction.
  assertIsolatedOutputDirectory({ ...input, label: `Resolved ${input.label ?? 'output directory'}` });
  const jsonPath = path.join(input.outputDir, input.jsonFilename);
  const markdownPath = path.join(input.outputDir, input.markdownFilename);
  writeTextAtomic(jsonPath, input.jsonContent);
  writeTextAtomic(markdownPath, input.markdownContent);
  return { jsonPath, markdownPath };
}

/**
 * Schema-validate and write `pipeline-diagnostic.json` and `diagnostic-summary.md` strictly
 * into an isolated diagnostics directory outside `artifacts/`, `artifacts.previous/`, and `dist/`
 * (including symlink/reparse-point and Windows case-insensitive path-alias checks).
 */
export function writePipelineDiagnosticReport(input: {
  diagnosticsDir: string;
  artifactsDir: string;
  previousArtifactsDir?: string;
  distDir?: string;
  report: DiagnosticReportArtifact;
}): { jsonPath: string; markdownPath: string } {
  assertIsolatedOutputDirectory({
    outputDir: input.diagnosticsDir,
    artifactsDir: input.artifactsDir,
    previousArtifactsDir: input.previousArtifactsDir,
    distDir: input.distDir,
    label: 'Diagnostic output directory',
  });

  try {
    const validated = DiagnosticReportArtifactSchema.parse(input.report) as DiagnosticReportArtifact;
    return writeIsolatedJsonAndMarkdown({
      outputDir: input.diagnosticsDir,
      artifactsDir: input.artifactsDir,
      previousArtifactsDir: input.previousArtifactsDir,
      distDir: input.distDir,
      jsonFilename: 'pipeline-diagnostic.json',
      markdownFilename: 'diagnostic-summary.md',
      jsonContent: `${JSON.stringify(validated, null, 2)}\n`,
      markdownContent: renderDiagnosticMarkdownSummary(validated),
      label: 'Diagnostic output directory',
    });
  } catch (err) {
    throw new Error(`Diagnostic emission failed: ${formatSanitizedErrorMessage(err, 600)}`);
  }
}
