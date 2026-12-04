#!/usr/bin/env node
/**
 * RS-AUTO-INTEGRITY-009 Phase E.2 — Isolated Controlled Autonomous Write-Back CLI.
 *
 * Strictly separates credential-free verification (`--mode verify-only`) from the final
 * privileged draft-PR submission (`--mode execute`).
 *
 * Governance boundaries:
 *  - Default-disabled unless `STATISTICS_WRITE_BACK_ENABLED === 'true'` (exact lowercase).
 *  - Ignores `STATISTICS_AUTO_PUBLISH_ENABLED`.
 *  - Never wired into public REST/MCP, static site build, or ordinary `scripts/pipeline.ts`.
 *  - Writes schema-validated receipts strictly outside `artifacts/` and `dist/` (default `diagnostics/write-back/`).
 *  - Zero secrets printed, logged, or persisted in receipts.
 */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { ObjectCache } from '../src/adapters/cache.ts';
import {
  assertIsolatedOutputDirectory,
  writeIsolatedJsonAndMarkdown,
} from '../src/adapters/diagnostic-writer.ts';
import { GitHubClient } from '../src/adapters/github.ts';
import { createGitHubRestWriteBackAdapter } from '../src/adapters/github-write-back.ts';
import { loadGitHubSnapshot } from '../src/adapters/snapshot.ts';
import { WriteBackExecutionReceiptSchema } from '../src/contracts/schemas.ts';
import { SHA_RE } from '../src/domain/source.ts';
import {
  evaluateWriteBackActivation,
  executeControlledWriteBack,
  renderWriteBackReceiptMarkdown,
  type PublishedArtifactProvenanceInput,
  type WriteBackTrustedWorkflowContext,
} from '../src/engine/creative-intelligence/write-back.ts';
import { formatSanitizedErrorMessage, sanitizeDiagnosticText } from '../src/engine/diagnostics.ts';
import { ROOT, parseArgs } from './lib/context.ts';

const args = parseArgs(
  process.argv.slice(2),
  [
    '--mode',
    '--out-dir',
    '--site-url',
    '--manifest-path',
    '--patch-proposals-path',
    '--expected-plan-digest',
    '--workflow-path',
    '--github-output',
    '--step-summary',
    '--run-id',
  ],
  [],
);
const str = (k: string) => (typeof args[k] === 'string' ? (args[k] as string) : undefined);

const mode = str('--mode') === 'execute' ? 'execute' : 'verify-only';
const outDirArg = str('--out-dir') ?? path.join('diagnostics', 'write-back');
const outDir = path.isAbsolute(outDirArg) ? outDirArg : path.resolve(ROOT, outDirArg);
const runId = str('--run-id')
  ?? (process.env.GITHUB_RUN_ID ? `gh-wb-${process.env.GITHUB_RUN_ID}` : `local-wb-${new Date().toISOString().replace(/[:.]/g, '-')}`);
const executedAt = new Date().toISOString();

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

const protectedDirs = {
  artifactsDir: path.join(ROOT, 'artifacts'),
  previousArtifactsDir: path.join(ROOT, 'artifacts.previous'),
  distDir: path.join(ROOT, 'dist'),
};

function assertOutsideDeployableDirs(targetDir: string): void {
  assertIsolatedOutputDirectory({
    outputDir: targetDir,
    ...protectedDirs,
    label: 'Controlled write-back receipt directory',
  });
}

async function fetchLiveBytes(url: string): Promise<Uint8Array | null> {
  try {
    const res = await fetch(url, { headers: { Accept: 'application/json', 'Cache-Control': 'no-cache' } });
    if (!res.ok) return null;
    return new Uint8Array(await res.arrayBuffer());
  } catch {
    return null;
  }
}

function resolveWorkflowPath(): string | null {
  const explicit = str('--workflow-path')?.trim();
  if (explicit) return explicit;
  const wfRef = process.env.GITHUB_WORKFLOW_REF?.trim();
  if (!wfRef) return null;
  const match = /^[^/]+\/[^/]+\/(.+?)@/.exec(wfRef);
  return match?.[1] ?? null;
}

async function main(): Promise<void> {
  assertOutsideDeployableDirs(outDir);
  const rawActivation = process.env.STATISTICS_WRITE_BACK_ENABLED;
  const activation = evaluateWriteBackActivation(rawActivation);

  const eventName = process.env.GITHUB_EVENT_NAME?.trim() || 'workflow_dispatch';
  const gitRef = process.env.GITHUB_REF?.trim() || 'refs/heads/main';
  const trustedMainSha = resolveLocalHeadSha();
  const siteUrl = (str('--site-url') ?? process.env.SITE_URL ?? 'https://statistics.reltroner.com').replace(/\/+$/, '');

  let publishedCommitSha: string | null = null;
  let publishedArtifacts: PublishedArtifactProvenanceInput = {
    manifest_bytes: null,
    patch_proposals_bytes: null,
  };
  let prodSnap = null;
  let remSnap = null;

  // When disabled (the standing default!), perform ZERO outbound network or credential reads!
  if (activation.enabled) {
    const manifestPath = str('--manifest-path');
    const patchPath = str('--patch-proposals-path');

    const buildInfoBytes = await fetchLiveBytes(`${siteUrl}/build-info.json`);
    if (buildInfoBytes) {
      try {
        const bi = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(buildInfoBytes)) as { statistics_commit?: string };
        if (typeof bi.statistics_commit === 'string' && SHA_RE.test(bi.statistics_commit)) {
          publishedCommitSha = bi.statistics_commit;
        }
      } catch {
        publishedCommitSha = null;
      }
    }

    const manifestBytes = manifestPath && fs.existsSync(manifestPath)
      ? new Uint8Array(fs.readFileSync(manifestPath))
      : await fetchLiveBytes(`${siteUrl}/data/manifest.json`);
    const patchBytes = patchPath && fs.existsSync(patchPath)
      ? new Uint8Array(fs.readFileSync(patchPath))
      : await fetchLiveBytes(`${siteUrl}/data/patch-proposals.json`);
    publishedArtifacts = { manifest_bytes: manifestBytes, patch_proposals_bytes: patchBytes };

    if (manifestBytes && patchBytes && publishedCommitSha && trustedMainSha && publishedCommitSha === trustedMainSha) {
      // Read-only GitHub client for independent regeneration (NEVER uses privileged write token!)
      const roClient = new GitHubClient({ token: process.env.GITHUB_TOKEN || undefined });
      const cache = new ObjectCache(path.join(ROOT, '.cache', 'github'));
      prodSnap = await loadGitHubSnapshot(roClient, cache, { side: 'production', ref: 'main' });
      remSnap = await loadGitHubSnapshot(roClient, cache, { side: 'remodeling', ref: 'main' });
    }
  }

  const workflow: WriteBackTrustedWorkflowContext = {
    event_name: eventName,
    git_ref: gitRef,
    trusted_statistics_main_sha: trustedMainSha,
    published_statistics_commit_sha: publishedCommitSha,
    artifact_source: gitRef === 'refs/heads/main' ? 'VERIFIED_MAIN_PRODUCTION' : 'LOCAL_UNVERIFIED',
  };

  // Privileged token is NEVER provisioned or acquired in Slice 13 (`RS-WB-GOV-001` WB-G03).
  // Furthermore, fail-closed governance preflight refuses any execution without verified repository
  // protection, protected `statistics-write-back` environment, and a repository-scoped GitHub App
  // token provider verifying installation identity and exact minimal token scope.
  const privilegedToken = mode === 'execute' && activation.enabled
    ? (process.env.STUDIO_WRITE_BACK_TOKEN?.trim() || '')
    : '';
  const writeAdapter = privilegedToken ? createGitHubRestWriteBackAdapter({ token: privilegedToken }) : null;

  const { receipt, plan } = await executeControlledWriteBack({
    run_id: runId,
    executed_at: executedAt,
    write_back_enabled_raw: rawActivation,
    auto_publish_enabled_raw: process.env.STATISTICS_AUTO_PUBLISH_ENABLED,
    workflow,
    published_artifacts: publishedArtifacts,
    current_production_snapshot: prodSnap,
    current_remodeling_snapshot: remSnap,
    expected_plan_digest: str('--expected-plan-digest') ?? null,
    governance_evidence: {
      workflow_path: resolveWorkflowPath(),
      // Fail-closed: NEVER fabricate verification flags from environment/config presence alone (§4).
      environment_name: process.env.WRITE_BACK_ENVIRONMENT_NAME?.trim() || null,
      environment_verified: null,
      studio_main_protected: null,
      studio_direct_push_blocked: null,
      studio_force_push_blocked: null,
      statistics_main_protected: null,
      workflow_isolated_from_pr: null,
      bot_can_bypass_main_protection: null,
      approved_app_id: null,
      approved_app_slug: null,
      approved_installation_id: null,
    },
    token_provider: null,
    write_adapter: writeAdapter,
    verify_only: mode === 'verify-only',
  });

  WriteBackExecutionReceiptSchema.parse(receipt);

  const summaryMd = renderWriteBackReceiptMarkdown(receipt);
  const written = writeIsolatedJsonAndMarkdown({
    outputDir: outDir,
    ...protectedDirs,
    jsonFilename: 'write-back-receipt.json',
    markdownFilename: 'write-back-summary.md',
    jsonContent: `${JSON.stringify(receipt, null, 2)}\n`,
    markdownContent: `${summaryMd}\n`,
    label: 'Controlled write-back receipt directory',
  });
  const receiptPath = written.jsonPath;

  const ghOut = str('--github-output');
  if (ghOut) {
    const shouldSubmit = mode === 'verify-only' && activation.enabled && plan !== null;
    fs.appendFileSync(
      ghOut,
      [
        `disposition=${receipt.disposition}`,
        `should_submit=${shouldSubmit ? 'true' : 'false'}`,
        `plan_id=${plan?.plan_id ?? ''}`,
        `plan_digest=${plan?.plan_digest ?? ''}`,
        `semantic_correction_id=${plan?.semantic_correction_id ?? ''}`,
      ].join('\n') + '\n',
      'utf8',
    );
  }
  const stepSummary = str('--step-summary');
  if (stepSummary) {
    fs.appendFileSync(stepSummary, `\n${summaryMd}\n`, 'utf8');
  }

  process.stdout.write(`${sanitizeDiagnosticText(JSON.stringify({
    status: receipt.disposition,
    mode,
    activation_enabled: receipt.activation.enabled,
    prs_created: receipt.limits.prs_created_this_run,
    receipt_path: path.relative(ROOT, receiptPath).replace(/\\/g, '/'),
  }))}\n`);
}

main().catch((err) => {
  process.stderr.write(`[write-back] fatal error: ${formatSanitizedErrorMessage(err, 600)}\n`);
  process.exit(1);
});
