#!/usr/bin/env node
/**
 * RS-AUTO-INTEGRITY-009 Phase E.3 — Read-Only Closed-Loop Verification CLI.
 *
 * Strictly read-only reconciliation:
 *  - Inspects sanitized Phase E.2 write-back receipt JSON files (if any), current
 *    `lifecycle.json` and `patch-proposals.json` artifacts, and optional read-only
 *    PR snapshot JSON.
 *  - NEVER writes to Reltroner/reltroner-studio or Reltroner/reltroner-studio-remodeling.
 *  - NEVER requests or accepts privileged write tokens.
 *  - Writes schema-validated closed-loop reconciliation reports strictly outside
 *    deployable directories (`artifacts/`, `artifacts.previous/`, `dist/`).
 */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import {
  ClosedLoopVerificationArtifactSchema,
  FindingLifecycleArtifactSchema,
  PatchProposalArtifactSchema,
  WriteBackExecutionReceiptSchema,
} from '../src/contracts/schemas.ts';
import type { ClosedLoopPullRequestSnapshot } from '../src/domain/closed-loop.ts';
import type { FindingLifecycleArtifact } from '../src/domain/lifecycle.ts';
import type { PatchProposalArtifact } from '../src/domain/patch-proposal.ts';
import { SHA_RE } from '../src/domain/source.ts';
import type { WriteBackExecutionReceipt } from '../src/domain/write-back.ts';
import {
  reconcileClosedLoopVerification,
  renderClosedLoopSummaryMarkdown,
} from '../src/engine/creative-intelligence/closed-loop.ts';
import { formatSanitizedErrorMessage, sanitizeDiagnosticText } from '../src/engine/diagnostics.ts';
import { ROOT, parseArgs } from './lib/context.ts';

const args = parseArgs(
  process.argv.slice(2),
  ['--receipts-dir', '--receipt-path', '--artifacts-dir', '--prs-json', '--out-dir', '--expected-bot-actor'],
  [],
);
const str = (k: string) => (typeof args[k] === 'string' ? (args[k] as string) : undefined);

const outDirArg = str('--out-dir') ?? path.join('diagnostics', 'closed-loop');
const outDir = path.isAbsolute(outDirArg) ? outDirArg : path.resolve(ROOT, outDirArg);
const artifactsDirArg = str('--artifacts-dir') ?? 'artifacts';
const artifactsDir = path.isAbsolute(artifactsDirArg) ? artifactsDirArg : path.resolve(ROOT, artifactsDirArg);

function assertOutsideDeployableDirs(targetDir: string): void {
  const norm = (p: string) => path.resolve(p).toLowerCase();
  const target = norm(targetDir);
  for (const forbidden of [path.join(ROOT, 'artifacts'), path.join(ROOT, 'artifacts.previous'), path.join(ROOT, 'dist')]) {
    const f = norm(forbidden);
    if (target === f || target.startsWith(`${f}${path.sep}`)) {
      throw new Error(`Refusing to write closed-loop verification output inside deployable directory (${forbidden}).`);
    }
  }
}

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

function loadJson<T>(filePath: string): T | null {
  if (!fs.existsSync(filePath)) return null;
  return JSON.parse(fs.readFileSync(filePath, 'utf8')) as T;
}

function loadReceipts(): WriteBackExecutionReceipt[] {
  const receipts: WriteBackExecutionReceipt[] = [];
  const singlePath = str('--receipt-path');
  if (singlePath) {
    const abs = path.isAbsolute(singlePath) ? singlePath : path.resolve(ROOT, singlePath);
    const raw = loadJson<unknown>(abs);
    if (raw) receipts.push(WriteBackExecutionReceiptSchema.parse(raw) as WriteBackExecutionReceipt);
    return receipts;
  }
  const receiptsDirArg = str('--receipts-dir') ?? path.join('diagnostics', 'write-back');
  const receiptsDir = path.isAbsolute(receiptsDirArg) ? receiptsDirArg : path.resolve(ROOT, receiptsDirArg);
  if (!fs.existsSync(receiptsDir)) return receipts;
  for (const entry of fs.readdirSync(receiptsDir, { withFileTypes: true })) {
    if (!entry.isFile() || !entry.name.endsWith('.json')) continue;
    const raw = loadJson<unknown>(path.join(receiptsDir, entry.name));
    if (!raw || typeof raw !== 'object' || (raw as Record<string, unknown>).schema_version !== 'reltroner-statistics-write-back-receipt.v1') {
      continue;
    }
    receipts.push(WriteBackExecutionReceiptSchema.parse(raw) as WriteBackExecutionReceipt);
  }
  return receipts;
}

function main(): void {
  assertOutsideDeployableDirs(outDir);

  const receipts = loadReceipts();
  const rawLifecycle = loadJson<unknown>(path.join(artifactsDir, 'lifecycle.json'));
  const lifecycle = rawLifecycle ? (FindingLifecycleArtifactSchema.parse(rawLifecycle) as FindingLifecycleArtifact) : null;
  const rawPatches = loadJson<unknown>(path.join(artifactsDir, 'patch-proposals.json'));
  const patches = rawPatches ? (PatchProposalArtifactSchema.parse(rawPatches) as PatchProposalArtifact) : null;

  const prsPath = str('--prs-json');
  const observedPrs: ClosedLoopPullRequestSnapshot[] = prsPath
    ? (loadJson<ClosedLoopPullRequestSnapshot[]>(path.isAbsolute(prsPath) ? prsPath : path.resolve(ROOT, prsPath)) ?? [])
    : [];

  const prodSha = lifecycle?.current_snapshot.production_sha
    ?? patches?.sources.production_commit_sha
    ?? '0'.repeat(40);
  const remodSha = lifecycle?.current_snapshot.remodeling_sha
    ?? patches?.sources.remodeling_commit_sha
    ?? '0'.repeat(40);

  const report = reconcileClosedLoopVerification({
    generated_at: new Date().toISOString(),
    statistics_commit: resolveLocalHeadSha(),
    production_commit_sha: prodSha,
    remodeling_commit_sha: remodSha,
    write_back_receipts: receipts,
    observed_pull_requests: observedPrs,
    expected_bot_actor_login: str('--expected-bot-actor') ?? null,
    current_lifecycle: lifecycle,
    current_patch_proposals: patches,
  });

  ClosedLoopVerificationArtifactSchema.parse(report);

  fs.mkdirSync(outDir, { recursive: true });
  const jsonPath = path.join(outDir, 'closed-loop-verification.json');
  const mdPath = path.join(outDir, 'closed-loop-summary.md');
  fs.writeFileSync(jsonPath, `${JSON.stringify(report, null, 2)}\n`, 'utf8');
  fs.writeFileSync(mdPath, `${renderClosedLoopSummaryMarkdown(report)}\n`, 'utf8');

  process.stdout.write(`${sanitizeDiagnosticText(JSON.stringify({
    overall_status: report.overall_status,
    receipts_inspected: report.summary.receipts_inspected,
    actionable_records: report.summary.actionable_records,
    source_writes_performed: report.boundary.source_writes_performed,
    output_path: path.relative(ROOT, jsonPath).replace(/\\/g, '/'),
  }))}\n`);
}

try {
  main();
} catch (err) {
  process.stderr.write(`[closed-loop] fatal error: ${formatSanitizedErrorMessage(err, 600)}\n`);
  process.exit(1);
}
