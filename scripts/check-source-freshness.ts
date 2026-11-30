#!/usr/bin/env node
/**
 * RS-AUTO-INTEGRITY-009 Phase B CLI — read-only source-pair freshness & stale-candidate check.
 *
 * Freshness mode (before running scripts/pipeline.ts):
 *   node scripts/check-source-freshness.ts --site-url https://statistics.reltroner.com \
 *     [--statistics-sha <40-hex>] [--production-sha <40-hex>] [--remodeling-sha <40-hex>] \
 *     [--allow-recovery-build] [--force] [--github-output <file>]
 *
 * Stale-candidate check (after build, before uploading):
 *   node scripts/check-source-freshness.ts --verify-not-stale \
 *     --production-sha <40-hex> --remodeling-sha <40-hex> \
 *     [--production-pinned] [--remodeling-pinned] [--manifest artifacts/manifest.json]
 *
 * Final publication eligibility check (Phase C.0/C, inside statistics-production lock right before Wrangler):
 *   node scripts/check-source-freshness.ts --verify-publish-eligible \
 *     --site-url https://statistics.reltroner.com --pages-project reltroner-statistics \
 *     --expected-sha <40-hex> --build-info dist/build-info.json --manifest artifacts/manifest.json \
 *     [--artifacts-dir artifacts] [--allow-recovery-publish] [--allow-duplicate-noop] \
 *     [--github-output <file>] [--step-summary <file>]
 *
 * stdout: single deterministic JSON object. stderr: progress / diagnostics.
 * Exit 0 on fresh/no-op/build-required/eligible (and verified duplicate no-op when --allow-duplicate-noop is set),
 * 1 on fail-closed error or stale/duplicate block, 2 on usage error.
 */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { createClient, parseArgs, ROOT } from './lib/context.ts';
import {
  checkSourceFreshness,
  createLiveIdentityFetcher,
  formatDuplicateNoOpSummary,
  formatGitHubOutputs,
  formatPublishEligibilityOutputs,
  verifyPublishEligibility,
  verifySourcePairNotStale,
} from './lib/source-freshness.ts';
import { STATISTICS_PUBLIC_URL } from './guard-pages-target.ts';

let args: Record<string, string | true>;
try {
  args = parseArgs(
    process.argv.slice(2),
    ['--site-url', '--pages-project', '--expected-sha', '--statistics-sha', '--production-sha', '--remodeling-sha', '--build-info', '--manifest', '--artifacts-dir', '--github-output', '--step-summary'],
    ['--verify-not-stale', '--verify-publish-eligible', '--allow-recovery-build', '--allow-recovery-publish', '--allow-duplicate-noop', '--force', '--production-pinned', '--remodeling-pinned'],
  );
} catch (err) {
  process.stderr.write(`${err instanceof Error ? err.message : String(err)}\n`);
  process.exit(2);
}

const str = (k: string): string | undefined => (typeof args[k] === 'string' ? args[k] : undefined);
const flag = (k: string): boolean => args[k] === true;
const client = createClient();

if (flag('--verify-publish-eligible')) {
  const siteUrl = str('--site-url') || process.env.SITE_URL || '';
  const pagesProject = str('--pages-project') || process.env.CLOUDFLARE_PAGES_PROJECT || '';
  const expectedSha = str('--expected-sha') || process.env.EXPECTED_SHA || process.env.GITHUB_SHA || '';
  const buildInfoPath = str('--build-info') || 'dist/build-info.json';
  const manifestPath = str('--manifest') || 'artifacts/manifest.json';
  const artifactsDirArg = str('--artifacts-dir');
  if (!siteUrl || !pagesProject || !expectedSha) {
    process.stderr.write('--verify-publish-eligible requires --site-url, --pages-project and --expected-sha\n');
    process.exit(2);
  }
  const resolveFile = (p: string) => (path.isAbsolute(p) ? p : path.join(ROOT, p));
  let buildInfo: unknown = null;
  let manifest: unknown = null;
  try {
    buildInfo = JSON.parse(fs.readFileSync(resolveFile(buildInfoPath), 'utf8'));
  } catch (err) {
    buildInfo = null;
    process.stderr.write(`Failed to read build-info at ${buildInfoPath}: ${err instanceof Error ? err.message : String(err)}\n`);
  }
  try {
    manifest = JSON.parse(fs.readFileSync(resolveFile(manifestPath), 'utf8'));
  } catch (err) {
    manifest = null;
    process.stderr.write(`Failed to read manifest at ${manifestPath}: ${err instanceof Error ? err.message : String(err)}\n`);
  }
  const result = await verifyPublishEligibility({
    siteUrl,
    pagesProject,
    expectedStatisticsSha: expectedSha,
    buildInfo,
    manifest,
    artifactsDir: artifactsDirArg ? resolveFile(artifactsDirArg) : undefined,
    allowRecoveryPublish: flag('--allow-recovery-publish'),
    allowDuplicateNoOp: flag('--allow-duplicate-noop'),
    client,
    fetchLiveIdentity: createLiveIdentityFetcher(),
  });
  const outFile = str('--github-output');
  if (outFile) fs.appendFileSync(outFile, formatPublishEligibilityOutputs(result), 'utf8');
  const summaryFile = str('--step-summary');
  if (summaryFile && result.status === 'DUPLICATE_RELEASE_ALREADY_PUBLISHED' && result.already_published && result.exit_code === 0) {
    fs.appendFileSync(summaryFile, formatDuplicateNoOpSummary(result), 'utf8');
  }
  process.stdout.write(`${JSON.stringify(result, null, 2)}\n`, () => process.exit(result.exit_code));
} else if (flag('--verify-not-stale')) {
  const prodSha = str('--production-sha');
  const draftSha = str('--remodeling-sha');
  if (!prodSha || !draftSha) {
    process.stderr.write('--verify-not-stale requires both --production-sha and --remodeling-sha\n');
    process.exit(2);
  }
  let manifestSources: { production_sha: string; remodeling_sha: string } | null = null;
  const manifestPath = str('--manifest');
  if (manifestPath) {
    const resolved = path.isAbsolute(manifestPath) ? manifestPath : path.join(ROOT, manifestPath);
    const raw = JSON.parse(fs.readFileSync(resolved, 'utf8')) as {
      sources?: { production?: { commit_sha?: string }; remodeling?: { commit_sha?: string } };
    };
    manifestSources = {
      production_sha: String(raw.sources?.production?.commit_sha ?? ''),
      remodeling_sha: String(raw.sources?.remodeling?.commit_sha ?? ''),
    };
  }
  const result = await verifySourcePairNotStale({
    pinnedProductionSha: prodSha,
    pinnedRemodelingSha: draftSha,
    productionPinned: flag('--production-pinned'),
    remodelingPinned: flag('--remodeling-pinned'),
    manifestSources,
    client,
  });
  process.stdout.write(`${JSON.stringify(result, null, 2)}\n`, () => process.exit(result.exit_code));
} else {
  const siteUrl = str('--site-url') || process.env.SITE_URL || STATISTICS_PUBLIC_URL;
  const statsSha = str('--statistics-sha')
    || process.env.GITHUB_SHA
    || execFileSync('git', ['rev-parse', 'HEAD'], { cwd: ROOT, encoding: 'utf8' }).trim();
  const result = await checkSourceFreshness({
    siteUrl,
    statisticsCommit: statsSha,
    productionSha: str('--production-sha'),
    remodelingSha: str('--remodeling-sha'),
    allowRecoveryBuild: flag('--allow-recovery-build'),
    force: flag('--force'),
    client,
    fetchLiveIdentity: createLiveIdentityFetcher(),
  });
  const outFile = str('--github-output');
  if (outFile) fs.appendFileSync(outFile, formatGitHubOutputs(result, process.env.STATISTICS_AUTO_PUBLISH_ENABLED), 'utf8');
  process.stdout.write(`${JSON.stringify(result, null, 2)}\n`, () => process.exit(result.exit_code));
}
