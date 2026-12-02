#!/usr/bin/env node
/**
 * RS-AUTO-INTEGRITY-009 Phase D.5 (§4) — CLI to retrieve the retained GitHub Actions artifact
 * associated with the currently live Statistics production deployment.
 *
 * Always exits 0 on BASELINE_RETRIEVED / BASELINE_EXPIRED / BASELINE_UNAVAILABLE so unavailable
 * optional history NEVER blocks an ordinary valid analysis build.
 *
 *   node scripts/fetch-live-baseline.ts --site-url https://statistics.reltroner.com \
 *     --out-dir .cache/live-baseline [--github-output <file>]
 */
import fs from 'node:fs';
import path from 'node:path';
import { STATISTICS_PUBLIC_URL } from './guard-pages-target.ts';
import { parseArgs, ROOT } from './lib/context.ts';
import {
  createGitHubActionsArtifactReader,
  formatBaselineRetrievalOutputs,
  retrieveVerifiedLiveBaseline,
} from './lib/live-baseline.ts';
import { createLiveIdentityFetcher } from './lib/source-freshness.ts';

let args: Record<string, string | true>;
try {
  args = parseArgs(process.argv.slice(2), ['--site-url', '--out-dir', '--github-output'], []);
} catch (err) {
  process.stderr.write(`${err instanceof Error ? err.message : String(err)}\n`);
  process.exit(2);
}

const str = (k: string): string | undefined => (typeof args[k] === 'string' ? args[k] : undefined);
const siteUrl = str('--site-url') || process.env.SITE_URL || STATISTICS_PUBLIC_URL;
const outDirArg = str('--out-dir') || '.cache/live-baseline';
const outDir = path.isAbsolute(outDirArg) ? outDirArg : path.resolve(ROOT, outDirArg);

const result = await retrieveVerifiedLiveBaseline({
  siteUrl,
  outDir,
  fetchLiveIdentity: createLiveIdentityFetcher(),
  actionsReader: createGitHubActionsArtifactReader(process.env.GITHUB_TOKEN),
});

const outFile = str('--github-output');
if (outFile) {
  fs.appendFileSync(outFile, formatBaselineRetrievalOutputs(result), 'utf8');
}
process.stderr.write(`[live-baseline] ${result.status}: ${result.reason}\n`);
process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
