#!/usr/bin/env node
/**
 * RS-AUTO-INTEGRITY-009 Phase D.6 — Isolated Structured Diagnostic Emitter for Non-Pipeline Gates.
 *
 * Emits a schema-validated `diagnostics/pipeline-diagnostic.json` and `diagnostics/diagnostic-summary.md`
 * strictly outside `artifacts/` and `dist/` when a build, runtime, browser, freshness, or publication
 * eligibility gate fails before or after `scripts/pipeline.ts`. Never weakens any gate and never
 * authorizes publication.
 */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { readLastKnownGoodManifest, writePipelineDiagnosticReport } from '../src/adapters/diagnostic-writer.ts';
import { DIAGNOSTIC_FAILURE_STAGES, type DiagnosticFailureStage } from '../src/domain/diagnostics.ts';
import { SHA_RE } from '../src/domain/source.ts';
import { buildDiagnosticReport, formatSanitizedErrorMessage } from '../src/engine/diagnostics.ts';
import { ROOT, parseArgs } from './lib/context.ts';

const args = parseArgs(
  process.argv.slice(2),
  ['--stage', '--code', '--message', '--diagnostics-dir', '--production-sha', '--remodeling-sha', '--run-id'],
  ['--if-missing'],
);
const str = (k: string) => (typeof args[k] === 'string' ? (args[k] as string) : undefined);

const diagnosticsDirArg = str('--diagnostics-dir');
const diagnosticsDir = diagnosticsDirArg
  ? (path.isAbsolute(diagnosticsDirArg) ? diagnosticsDirArg : path.resolve(ROOT, diagnosticsDirArg))
  : path.join(ROOT, 'diagnostics');

if (args['--if-missing'] === true && fs.existsSync(path.join(diagnosticsDir, 'pipeline-diagnostic.json'))) {
  process.exit(0);
}

const rawStage = str('--stage') ?? 'build';
const stage: DiagnosticFailureStage = (DIAGNOSTIC_FAILURE_STAGES as readonly string[]).includes(rawStage)
  ? (rawStage as DiagnosticFailureStage)
  : 'build';
const failureCode = str('--code');
const message = str('--message') ?? `Workflow gate failed at stage ${stage}.`;

let statisticsCommit: string | null = null;
const envSha = process.env.GITHUB_SHA?.trim();
if (envSha && SHA_RE.test(envSha)) {
  statisticsCommit = envSha;
} else {
  try {
    const gitHead = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: ROOT, encoding: 'utf8' }).trim();
    if (SHA_RE.test(gitHead)) statisticsCommit = gitHead;
  } catch {
    statisticsCommit = null;
  }
}

const live = path.join(ROOT, 'artifacts');
const previous = path.join(ROOT, 'artifacts.previous');
const lkg = readLastKnownGoodManifest(live);
const runId = str('--run-id')
  ?? (process.env.GITHUB_RUN_ID ? `gh-run-${process.env.GITHUB_RUN_ID}` : `local-${new Date().toISOString().replace(/[:.]/g, '-')}`);

try {
  const report = buildDiagnosticReport({
    run_id: runId,
    generated_at: new Date().toISOString(),
    statistics_commit: statisticsCommit,
    attempted_sources: {
      production_sha: str('--production-sha') ?? null,
      remodeling_sha: str('--remodeling-sha') ?? null,
    },
    last_verified_sources: {
      production_sha: lkg.production_sha,
      remodeling_sha: lkg.remodeling_sha,
      manifest_sha256: lkg.manifest_sha256,
      verified_at: lkg.verified_at,
    },
    failure_stage: stage,
    error: new Error(message),
    override: failureCode ? { failure_code: failureCode } : undefined,
    local_artifacts_intact: lkg.local_artifacts_intact,
    local_manifest_sha256: lkg.manifest_sha256,
  });

  const written = writePipelineDiagnosticReport({
    diagnosticsDir,
    artifactsDir: live,
    previousArtifactsDir: previous,
    distDir: path.join(ROOT, 'dist'),
    report,
  });
  process.stderr.write(`[diagnostic] emitted ${written.jsonPath} (${report.failure_code})\n`);
} catch (err) {
  process.stderr.write(`[diagnostic] failed to emit structured report: ${formatSanitizedErrorMessage(err, 500)}\n`);
  process.exit(1);
}
