#!/usr/bin/env node
/**
 * RS-AUTO-INTEGRITY-009 Phase E.3 (Slice 13.1) — Autonomous Read-Only Closed-Loop Verification CLI.
 *
 * Strictly read-only reconciliation with explicit separation between:
 *  - `--mode live` (default): autonomously retrieves retained `.github/workflows/write-back.yml`
 *    receipts from trusted `main` runs, retrieves the verified current deployed analysis bundle
 *    anchored to `https://statistics.reltroner.com/build-info.json` (reusing Phase D.5 retrieval),
 *    fetches read-only GitHub PR & merge-ancestry evidence from `Reltroner/reltroner-studio` for
 *    any actionable PRs, and enforces cross-file source SHA & digest parity (zero-SHA fallbacks removed).
 *  - `--mode local`: explicitly reconciles caller-supplied local receipts and checksum-verified local
 *    artifacts (labeled `LOCAL_ARTIFACT_RECONCILIATION`, never disguised as verified live telemetry).
 *
 * Security & Governance Guarantees:
 *  - NEVER writes to `Reltroner/reltroner-studio` or `Reltroner/reltroner-studio-remodeling`.
 *  - NEVER requests or accepts privileged write tokens (`STUDIO_WRITE_BACK_TOKEN` ignored).
 *  - Reuses realpath-aware output isolation (`writeIsolatedJsonAndMarkdown`) so output is strictly
 *    outside `artifacts/`, `artifacts.previous/`, and `dist/` even through symlinks or junctions.
 *  - Operates cleanly while `STATISTICS_WRITE_BACK_ENABLED` is absent or disabled.
 */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import {
  assertIsolatedOutputDirectory,
  writeIsolatedJsonAndMarkdown,
} from '../src/adapters/diagnostic-writer.ts';
import {
  ClosedLoopVerificationArtifactSchema,
  RetainedWriteBackExecutionReceiptSchema,
} from '../src/contracts/schemas.ts';
import type {
  ClosedLoopPullRequestSnapshot,
  ClosedLoopReceiptHistoryStatus,
} from '../src/domain/closed-loop.ts';
import { SHA_RE } from '../src/domain/source.ts';
import {
  reconcileClosedLoopVerification,
  renderClosedLoopSummaryMarkdown,
  verifyWriteBackReceiptDigest,
  type RetainedWriteBackReceiptLike,
  type VerifiedWriteBackReceiptEnvelope,
} from '../src/engine/creative-intelligence/closed-loop.ts';
import { formatSanitizedErrorMessage, sanitizeDiagnosticText } from '../src/engine/diagnostics.ts';
import { sha256Hex } from '../src/engine/git-objects.ts';
import { STATISTICS_PUBLIC_URL } from './guard-pages-target.ts';
import {
  createReadOnlyStudioPrEvidenceReader,
  createRetainedReceiptActionsReader,
  loadVerifiedAnalysisBundleFromDir,
  retrieveRetainedWriteBackReceipts,
  retrieveVerifiedDeployedAnalysisBundle,
} from './lib/closed-loop-retrieval.ts';
import { ROOT, parseArgs } from './lib/context.ts';

const args = parseArgs(
  process.argv.slice(2),
  [
    '--mode',
    '--site-url',
    '--max-runs',
    '--cache-dir',
    '--receipts-dir',
    '--receipt-path',
    '--artifacts-dir',
    '--prs-json',
    '--out-dir',
    '--expected-bot-actor',
    '--github-output',
    '--step-summary',
  ],
  [],
);
const str = (k: string) => (typeof args[k] === 'string' ? (args[k] as string) : undefined);

const modeArg = str('--mode') ?? 'live';
if (modeArg !== 'live' && modeArg !== 'local') {
  process.stderr.write(`[closed-loop] invalid --mode "${modeArg}" (expected "live" or "local")\n`);
  process.exit(2);
}

const outDirArg = str('--out-dir') ?? path.join('diagnostics', 'closed-loop');
const outDir = path.isAbsolute(outDirArg) ? outDirArg : path.resolve(ROOT, outDirArg);
const cacheDirArg = str('--cache-dir') ?? path.join('.cache', 'closed-loop-live-baseline');
const cacheDir = path.isAbsolute(cacheDirArg) ? cacheDirArg : path.resolve(ROOT, cacheDirArg);
const artifactsDirArg = str('--artifacts-dir') ?? 'artifacts';
const artifactsDir = path.isAbsolute(artifactsDirArg) ? artifactsDirArg : path.resolve(ROOT, artifactsDirArg);
const siteUrl = (str('--site-url') ?? process.env.SITE_URL ?? STATISTICS_PUBLIC_URL).replace(/\/+$/, '');
const maxRunsRaw = Number(str('--max-runs') ?? '20');
const maxRuns = Number.isInteger(maxRunsRaw) && maxRunsRaw >= 1 && maxRunsRaw <= 50 ? maxRunsRaw : 20;

const protectedDirs = {
  artifactsDir: path.join(ROOT, 'artifacts'),
  previousArtifactsDir: path.join(ROOT, 'artifacts.previous'),
  distDir: path.join(ROOT, 'dist'),
};

function resolveLocalHeadSha(): string | null {
  const envSha = process.env.GITHUB_SHA?.trim();
  if (envSha && SHA_RE.test(envSha)) return envSha;
  try {
    const out = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: ROOT, encoding: 'utf8' }).trim();
    return SHA_RE.test(out) ? out : null;
  } catch {
    return null;
  }
}

function loadLocalReceiptEnvelopes(): {
  status: ClosedLoopReceiptHistoryStatus;
  envelopes: VerifiedWriteBackReceiptEnvelope[];
  detail: string;
} {
  const loadOne = (filePath: string): VerifiedWriteBackReceiptEnvelope | null => {
    const bytes = fs.readFileSync(filePath);
    const parsed = JSON.parse(bytes.toString('utf8')) as unknown;
    if (!parsed || typeof parsed !== 'object' || (parsed as Record<string, unknown>).schema_version !== 'reltroner-statistics-write-back-receipt.v1') {
      return null;
    }
    const receipt = RetainedWriteBackExecutionReceiptSchema.parse(parsed) as RetainedWriteBackReceiptLike;
    return {
      receipt,
      provenance: {
        source_kind: 'LOCAL_FILE',
        workflow_run_id: null,
        workflow_path: null,
        workflow_head_branch: null,
        workflow_head_sha: receipt.provenance.trusted_statistics_main_sha,
        artifact_id: null,
        artifact_name: path.basename(filePath),
        artifact_kind: receipt.disposition === 'CREDENTIAL_UNAVAILABLE' ? 'VERIFY_RECEIPT' : 'EXECUTION_RECEIPT',
        receipt_sha256: sha256Hex(bytes),
        semantic_digest_verified: verifyWriteBackReceiptDigest(receipt),
      },
    };
  };

  const singlePath = str('--receipt-path');
  if (singlePath) {
    const abs = path.isAbsolute(singlePath) ? singlePath : path.resolve(ROOT, singlePath);
    if (!fs.existsSync(abs)) {
      return { status: 'HISTORY_UNAVAILABLE', envelopes: [], detail: `Specified local receipt file not found: ${singlePath}` };
    }
    const env = loadOne(abs);
    return env
      ? { status: 'VERIFIED_RECEIPTS_RETRIEVED', envelopes: [env], detail: `Loaded 1 local write-back receipt (${path.basename(abs)}).` }
      : { status: 'HISTORY_UNAVAILABLE', envelopes: [], detail: `Specified file is not a valid write-back receipt: ${singlePath}` };
  }

  const receiptsDirArg = str('--receipts-dir') ?? path.join('diagnostics', 'write-back');
  const receiptsDir = path.isAbsolute(receiptsDirArg) ? receiptsDirArg : path.resolve(ROOT, receiptsDirArg);
  if (!fs.existsSync(receiptsDir)) {
    return { status: 'VERIFIED_EMPTY_HISTORY', envelopes: [], detail: 'Local receipts directory does not exist (0 local receipts).' };
  }
  const envelopes: VerifiedWriteBackReceiptEnvelope[] = [];
  for (const entry of fs.readdirSync(receiptsDir, { withFileTypes: true })) {
    if (!entry.isFile() || !entry.name.endsWith('.json')) continue;
    const env = loadOne(path.join(receiptsDir, entry.name));
    if (env) envelopes.push(env);
  }
  return envelopes.length > 0
    ? { status: 'VERIFIED_RECEIPTS_RETRIEVED', envelopes, detail: `Loaded ${envelopes.length} local write-back receipt(s).` }
    : { status: 'VERIFIED_EMPTY_HISTORY', envelopes: [], detail: 'Local receipts directory contained 0 write-back receipt JSON files.' };
}

async function main(): Promise<void> {
  assertIsolatedOutputDirectory({ outputDir: outDir, ...protectedDirs, label: 'Closed-loop verification output directory' });

  const readOnlyToken = process.env.GITHUB_TOKEN?.trim() || undefined;
  let report;

  if (modeArg === 'live') {
    const receiptRes = await retrieveRetainedWriteBackReceipts({
      reader: createRetainedReceiptActionsReader(readOnlyToken),
      maxRuns,
    });
    const analysisBundle = await retrieveVerifiedDeployedAnalysisBundle({
      siteUrl,
      cacheDir,
      token: readOnlyToken,
    });

    const analyzedProdSha = analysisBundle.manifest?.sources.production.commit_sha ?? null;
    const prReader = createReadOnlyStudioPrEvidenceReader(readOnlyToken);
    const prTargets = new Map<number, string | null>();
    for (const env of receiptRes.envelopes) {
      const r = env.receipt;
      if (r.disposition === 'GLOBAL_OPEN_PR_LIMIT_REACHED') continue;
      const num = r.remote_action.pr_number ?? r.remote_action.existing_pr_number;
      if (typeof num === 'number' && num > 0 && !prTargets.has(num)) {
        prTargets.set(num, r.target_path);
      }
    }

    const observedPrs: ClosedLoopPullRequestSnapshot[] = [];
    for (const [prNumber, targetPath] of prTargets.entries()) {
      const snap = await prReader.getPullRequestEvidence({
        prNumber,
        targetPath,
        analyzedProductionSha: analyzedProdSha,
      }).catch(() => null);
      if (snap) observedPrs.push(snap);
    }

    report = reconcileClosedLoopVerification({
      generated_at: new Date().toISOString(),
      reconciliation_mode: 'LIVE_VERIFIED_RECONCILIATION',
      statistics_commit: analysisBundle.statistics_commit,
      deployment_provenance: analysisBundle.deployment_provenance,
      verified_deployment_run_id: analysisBundle.verified_deployment_run_id,
      verified_artifact_id: analysisBundle.verified_artifact_id,
      manifest_sha256: analysisBundle.manifest_sha256,
      receipt_envelopes: receiptRes.envelopes,
      receipt_history: {
        status: receiptRes.status,
        runs_inspected: receiptRes.runs_inspected,
        artifacts_inspected: receiptRes.artifacts_inspected,
        expired_artifacts: receiptRes.expired_artifacts,
        detail: receiptRes.detail,
      },
      observed_pull_requests: observedPrs,
      expected_bot_actor_login: str('--expected-bot-actor') ?? null,
      current_manifest: analysisBundle.manifest,
      current_build_info: analysisBundle.build_info,
      current_audit: analysisBundle.audit,
      current_creative: analysisBundle.creative,
      current_lifecycle: analysisBundle.lifecycle,
      current_patch_proposals: analysisBundle.patch_proposals,
    });
  } else {
    // Explicit local reconciliation mode (never presented as live verified reconciliation!)
    const localReceipts = loadLocalReceiptEnvelopes();
    const localAnalysis = loadVerifiedAnalysisBundleFromDir(artifactsDir, { requireProductionBaseline: false });
    const prsPath = str('--prs-json');
    const observedPrs: ClosedLoopPullRequestSnapshot[] = prsPath && fs.existsSync(path.isAbsolute(prsPath) ? prsPath : path.resolve(ROOT, prsPath))
      ? (JSON.parse(fs.readFileSync(path.isAbsolute(prsPath) ? prsPath : path.resolve(ROOT, prsPath), 'utf8')) as ClosedLoopPullRequestSnapshot[])
      : [];

    report = reconcileClosedLoopVerification({
      generated_at: new Date().toISOString(),
      reconciliation_mode: 'LOCAL_ARTIFACT_RECONCILIATION',
      statistics_commit: localAnalysis.statistics_commit ?? resolveLocalHeadSha(),
      deployment_provenance: localAnalysis.deployment_provenance,
      verified_deployment_run_id: localAnalysis.verified_deployment_run_id,
      verified_artifact_id: localAnalysis.verified_artifact_id,
      manifest_sha256: localAnalysis.manifest_sha256,
      receipt_envelopes: localReceipts.envelopes,
      receipt_history: {
        status: localReceipts.status,
        runs_inspected: localReceipts.envelopes.length,
        artifacts_inspected: localReceipts.envelopes.length,
        expired_artifacts: [],
        detail: localReceipts.detail,
      },
      observed_pull_requests: observedPrs,
      expected_bot_actor_login: str('--expected-bot-actor') ?? null,
      current_manifest: localAnalysis.manifest,
      current_build_info: localAnalysis.build_info,
      current_audit: localAnalysis.audit,
      current_creative: localAnalysis.creative,
      current_lifecycle: localAnalysis.lifecycle,
      current_patch_proposals: localAnalysis.patch_proposals,
    });
  }

  ClosedLoopVerificationArtifactSchema.parse(report);
  const summaryMd = renderClosedLoopSummaryMarkdown(report);
  const written = writeIsolatedJsonAndMarkdown({
    outputDir: outDir,
    ...protectedDirs,
    jsonFilename: 'closed-loop-verification.json',
    markdownFilename: 'closed-loop-summary.md',
    jsonContent: `${JSON.stringify(report, null, 2)}\n`,
    markdownContent: `${summaryMd}\n`,
    label: 'Closed-loop verification output directory',
  });

  const ghOut = str('--github-output');
  if (ghOut) {
    fs.appendFileSync(
      ghOut,
      [
        `overall_status=${report.overall_status}`,
        `reconciliation_mode=${report.reconciliation_mode}`,
        `receipt_history_status=${report.receipt_history.status}`,
        `analysis_parity_verified=${report.sources.analysis_parity_verified ? 'true' : 'false'}`,
        `receipts_inspected=${report.summary.receipts_inspected}`,
        `actionable_records=${report.summary.actionable_records}`,
      ].join('\n') + '\n',
      'utf8',
    );
  }
  const stepSummary = str('--step-summary');
  if (stepSummary) {
    fs.appendFileSync(stepSummary, `\n${summaryMd}\n`, 'utf8');
  }

  process.stdout.write(`${sanitizeDiagnosticText(JSON.stringify({
    overall_status: report.overall_status,
    reconciliation_mode: report.reconciliation_mode,
    receipt_history_status: report.receipt_history.status,
    analysis_parity_verified: report.sources.analysis_parity_verified,
    receipts_inspected: report.summary.receipts_inspected,
    duplicates_deduplicated: report.summary.duplicates_deduplicated,
    actionable_records: report.summary.actionable_records,
    source_writes_performed: report.boundary.source_writes_performed,
    output_path: path.relative(ROOT, written.jsonPath).replace(/\\/g, '/'),
  }))}\n`);
}

main().catch((err) => {
  process.stderr.write(`[closed-loop] fatal error: ${formatSanitizedErrorMessage(err, 600)}\n`);
  process.exit(1);
});
