#!/usr/bin/env node
/**
 * RS-AUTO-INTEGRITY-009 Phase B CLI — read-only source-pair freshness & stale-candidate check.
 *
 * Freshness mode (before running scripts/pipeline.ts):
 *   node scripts/check-source-freshness.ts --site-url https://statistics.reltroner.com \
 *     [--statistics-sha <40-hex>] [--production-sha <40-hex>] [--remodeling-sha <40-hex>] \
 *     [--allow-recovery-build] [--force] [--github-output <file>]
 *
 * Stale-candidate check (after build, before uploading or publishing):
 *   node scripts/check-source-freshness.ts --verify-not-stale \
 *     --production-sha <40-hex> --remodeling-sha <40-hex> \
 *     [--production-pinned] [--remodeling-pinned] [--manifest artifacts/manifest.json]
 *
 * stdout: single deterministic JSON object. stderr: progress / diagnostics.
 * Exit 0 on fresh/no-op/build-required, 1 on fail-closed error or stale source pair, 2 on usage error.
 */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { createClient, parseArgs, ROOT } from './lib/context.ts';
import {
  checkSourceFreshness,
  createLiveIdentityFetcher,
  formatGitHubOutputs,
  verifySourcePairNotStale,
} from './lib/source-freshness.ts';
import { STATISTICS_PUBLIC_URL } from './guard-pages-target.ts';

let args: Record<string, string | true>;
try {
  args = parseArgs(
    process.argv.slice(2),
    ['--site-url', '--statistics-sha', '--production-sha', '--remodeling-sha', '--manifest', '--github-output'],
    ['--verify-not-stale', '--allow-recovery-build', '--force', '--production-pinned', '--remodeling-pinned'],
  );
} catch (err) {
  process.stderr.write(`${err instanceof Error ? err.message : String(err)}\n`);
  process.exit(2);
}

const str = (k: string): string | undefined => (typeof args[k] === 'string' ? args[k] : undefined);
const flag = (k: string): boolean => args[k] === true;
const client = createClient();

if (flag('--verify-not-stale')) {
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
  if (outFile) fs.appendFileSync(outFile, formatGitHubOutputs(result), 'utf8');
  process.stdout.write(`${JSON.stringify(result, null, 2)}\n`, () => process.exit(result.exit_code));
}
