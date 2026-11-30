/**
 * RS-AUTO-INTEGRITY-009 Phase B: deterministic unit tests for source-pair freshness,
 * fail-closed live identity checks, recovery mode, stale-candidate blocking and manual pinning.
 * Zero network I/O: all HTTP and GitHub calls use deterministic stubs.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  FRESHNESS_SCHEMA,
  checkSourceFreshness,
  compareIdentity,
  createLiveIdentityFetcher,
  formatGitHubOutputs,
  parseLiveBuildInfo,
  parseSiteOrigin,
  verifySourcePairNotStale,
  type LiveIdentityFetcher,
  type PublishedIdentity,
} from '../../scripts/lib/source-freshness.ts';
import type { CommitInfo, GitHubClient } from '../../src/adapters/github.ts';
import { BUILD_INFO_SCHEMA } from '../../scripts/lib/statistics-deployment-verification.ts';

const SITE = 'https://statistics.reltroner.com';
const APP_1 = '1'.repeat(40);
const APP_2 = '2'.repeat(40);
const PROD_1 = 'a'.repeat(40);
const PROD_2 = 'b'.repeat(40);
const DRAFT_1 = 'c'.repeat(40);
const DRAFT_2 = 'd'.repeat(40);
const RULES_1 = 'P0R-2.0.0';
const RULES_2 = 'P0R-2.1.0';
const DIGEST = 'f'.repeat(64);

function makeClient(map: Record<string, string | Error>): Pick<GitHubClient, 'getCommit'> & { calls: string[] } {
  const calls: string[] = [];
  return {
    calls,
    async getCommit(owner: string, repo: string, ref: string): Promise<CommitInfo> {
      const key = `${owner}/${repo}@${ref}`;
      calls.push(key);
      const val = map[key];
      if (val instanceof Error) throw val;
      if (!val) throw new Error(`Unexpected commit lookup: ${key}`);
      return { sha: val, tree_sha: '9'.repeat(40), committed_at: '2026-11-30T00:00:00Z', headline: 'stub' };
    },
  };
}

function liveOk(identity: Partial<PublishedIdentity> = {}): LiveIdentityFetcher {
  return async () => ({
    ok: true,
    identity: {
      statistics_commit: APP_1,
      production_sha: PROD_1,
      remodeling_sha: DRAFT_1,
      rules_version: RULES_1,
      semantic_digest: DIGEST,
      ...identity,
    },
  });
}

test('Phase B: unchanged 4-tuple returns explicit NO_OP_UNCHANGED and prevents redundant rebuilds on duplicate events', async () => {
  const client = makeClient({
    'Reltroner/reltroner-studio@main': PROD_1,
    'Reltroner/reltroner-studio-remodeling@main': DRAFT_1,
  });
  const first = await checkSourceFreshness({
    siteUrl: SITE,
    statisticsCommit: APP_1,
    rulesVersion: RULES_1,
    client,
    fetchLiveIdentity: liveOk(),
  });
  const duplicate = await checkSourceFreshness({
    siteUrl: SITE,
    statisticsCommit: APP_1,
    rulesVersion: RULES_1,
    client,
    fetchLiveIdentity: liveOk(),
  });
  for (const res of [first, duplicate]) {
    assert.equal(res.schema_version, FRESHNESS_SCHEMA);
    assert.deepEqual([res.status, res.should_build, res.exit_code, res.changed_fields], ['NO_OP_UNCHANGED', false, 0, []]);
    assert.deepEqual([res.candidate.production_sha, res.candidate.remodeling_sha], [PROD_1, DRAFT_1]);
  }
  const ghOut = formatGitHubOutputs(first);
  assert.match(ghOut, /^should_build=false$/m);
  assert.match(ghOut, /^status=NO_OP_UNCHANGED$/m);
  assert.match(ghOut, new RegExp(`^production_sha=${PROD_1}$`, 'm'));
});

test('Phase B: any single change in the 4-tuple triggers BUILD_REQUIRED (never semantic digest alone)', async () => {
  const baseLive: PublishedIdentity = {
    statistics_commit: APP_1,
    production_sha: PROD_1,
    remodeling_sha: DRAFT_1,
    rules_version: RULES_1,
    semantic_digest: DIGEST,
  };
  assert.deepEqual(compareIdentity(baseLive, { statistics_commit: APP_2, production_sha: PROD_1, remodeling_sha: DRAFT_1, rules_version: RULES_1 }), ['statistics_commit']);
  assert.deepEqual(compareIdentity(baseLive, { statistics_commit: APP_1, production_sha: PROD_2, remodeling_sha: DRAFT_1, rules_version: RULES_1 }), ['production_sha']);
  assert.deepEqual(compareIdentity(baseLive, { statistics_commit: APP_1, production_sha: PROD_1, remodeling_sha: DRAFT_2, rules_version: RULES_1 }), ['remodeling_sha']);
  assert.deepEqual(compareIdentity(baseLive, { statistics_commit: APP_1, production_sha: PROD_1, remodeling_sha: DRAFT_1, rules_version: RULES_2 }), ['rules_version']);

  const client = makeClient({
    'Reltroner/reltroner-studio@main': PROD_2,
    'Reltroner/reltroner-studio-remodeling@main': DRAFT_1,
  });
  const res = await checkSourceFreshness({
    siteUrl: SITE,
    statisticsCommit: APP_1,
    rulesVersion: RULES_1,
    client,
    fetchLiveIdentity: liveOk(),
  });
  assert.deepEqual([res.status, res.should_build, res.exit_code, res.changed_fields], ['BUILD_REQUIRED', true, 0, ['production_sha']]);
  assert.equal(res.candidate.production_sha, PROD_2);
  assert.equal(res.candidate.remodeling_sha, DRAFT_1);
  // Upstream main SHAs are resolved once and pinned for scripts/pipeline.ts.
  assert.deepEqual(client.calls.sort(), ['Reltroner/reltroner-studio-remodeling@main', 'Reltroner/reltroner-studio@main']);
});

test('Phase B: missing or malformed live identity fails closed by default and supports explicit recovery path', async () => {
  const client = makeClient({
    'Reltroner/reltroner-studio@main': PROD_1,
    'Reltroner/reltroner-studio-remodeling@main': DRAFT_1,
  });

  // HTTP 503 -> LIVE_IDENTITY_UNAVAILABLE (fail closed).
  const unavailableFetcher = createLiveIdentityFetcher(async () => new Response('service unavailable', { status: 503 }));
  const failed503 = await checkSourceFreshness({ siteUrl: SITE, statisticsCommit: APP_1, client, fetchLiveIdentity: unavailableFetcher });
  assert.deepEqual([failed503.status, failed503.should_build, failed503.exit_code], ['LIVE_IDENTITY_UNAVAILABLE', false, 1]);
  assert.match(failed503.live_error ?? '', /HTTP 503/);

  // Redirect -> refused fail closed (never followed).
  const redirectFetcher = createLiveIdentityFetcher(async () => new Response('', { status: 302, headers: { Location: 'https://evil.example/build-info.json' } }));
  const failedRedirect = await checkSourceFreshness({ siteUrl: SITE, statisticsCommit: APP_1, client, fetchLiveIdentity: redirectFetcher });
  assert.deepEqual([failedRedirect.status, failedRedirect.should_build, failedRedirect.exit_code], ['LIVE_IDENTITY_UNAVAILABLE', false, 1]);
  assert.match(failedRedirect.live_error ?? '', /Unexpected redirect/);

  // Malformed JSON / wrong schema / invalid SHA -> LIVE_IDENTITY_MALFORMED (fail closed).
  assert.equal(parseLiveBuildInfo('{bad json').ok, false);
  assert.equal(parseLiveBuildInfo(JSON.stringify({ schema_version: 'wrong.v0' })).ok, false);
  assert.equal(parseLiveBuildInfo(JSON.stringify({ schema_version: BUILD_INFO_SCHEMA, statistics_commit: 'short', rules_version: RULES_1, sources: { production: PROD_1, remodeling: DRAFT_1 } })).ok, false);
  const malformedFetcher = createLiveIdentityFetcher(async () => new Response('not-json', { status: 200 }));
  const failedMalformed = await checkSourceFreshness({ siteUrl: SITE, statisticsCommit: APP_1, client, fetchLiveIdentity: malformedFetcher });
  assert.deepEqual([failedMalformed.status, failedMalformed.should_build, failedMalformed.exit_code], ['LIVE_IDENTITY_MALFORMED', false, 1]);

  // Explicit recovery build path succeeds with RECOVERY_BUILD_REQUIRED and pinned SHAs.
  const recovery = await checkSourceFreshness({
    siteUrl: SITE,
    statisticsCommit: APP_1,
    allowRecoveryBuild: true,
    client,
    fetchLiveIdentity: unavailableFetcher,
  });
  assert.deepEqual([recovery.status, recovery.should_build, recovery.exit_code], ['RECOVERY_BUILD_REQUIRED', true, 0]);
  assert.deepEqual([recovery.candidate.production_sha, recovery.candidate.remodeling_sha], [PROD_1, DRAFT_1]);
});

test('Phase B: GitHub API error fails closed and retains existing production', async () => {
  const failing = makeClient({
    'Reltroner/reltroner-studio@main': new Error('GitHub API 503: upstream unavailable'),
    'Reltroner/reltroner-studio-remodeling@main': DRAFT_1,
  });
  const res = await checkSourceFreshness({
    siteUrl: SITE,
    statisticsCommit: APP_1,
    client: failing,
    fetchLiveIdentity: liveOk(),
  });
  assert.deepEqual([res.status, res.should_build, res.exit_code], ['GITHUB_API_ERROR', false, 1]);
  assert.match(res.github_error ?? '', /GitHub API 503/);
});

test('Phase B: source advancement during build marks candidate STALE_SOURCE_PAIR_BLOCKED before publication', async () => {
  // Fresh pair passes.
  const fresh = await verifySourcePairNotStale({
    pinnedProductionSha: PROD_1,
    pinnedRemodelingSha: DRAFT_1,
    manifestSources: { production_sha: PROD_1, remodeling_sha: DRAFT_1 },
    client: makeClient({
      'Reltroner/reltroner-studio@main': PROD_1,
      'Reltroner/reltroner-studio-remodeling@main': DRAFT_1,
    }),
  });
  assert.deepEqual([fresh.status, fresh.stale, fresh.exit_code, fresh.advanced_sides], ['FRESH_SOURCE_PAIR', false, 0, []]);

  // Production advanced during build -> STALE_SOURCE_PAIR_BLOCKED.
  const staleProd = await verifySourcePairNotStale({
    pinnedProductionSha: PROD_1,
    pinnedRemodelingSha: DRAFT_1,
    manifestSources: { production_sha: PROD_1, remodeling_sha: DRAFT_1 },
    client: makeClient({
      'Reltroner/reltroner-studio@main': PROD_2,
      'Reltroner/reltroner-studio-remodeling@main': DRAFT_1,
    }),
  });
  assert.deepEqual([staleProd.status, staleProd.stale, staleProd.exit_code, staleProd.advanced_sides], ['STALE_SOURCE_PAIR_BLOCKED', true, 1, ['production']]);

  // Remodeling advanced during build -> STALE_SOURCE_PAIR_BLOCKED.
  const staleDraft = await verifySourcePairNotStale({
    pinnedProductionSha: PROD_1,
    pinnedRemodelingSha: DRAFT_1,
    manifestSources: { production_sha: PROD_1, remodeling_sha: DRAFT_1 },
    client: makeClient({
      'Reltroner/reltroner-studio@main': PROD_1,
      'Reltroner/reltroner-studio-remodeling@main': DRAFT_2,
    }),
  });
  assert.deepEqual([staleDraft.status, staleDraft.stale, staleDraft.exit_code, staleDraft.advanced_sides], ['STALE_SOURCE_PAIR_BLOCKED', true, 1, ['remodeling']]);

  // Built manifest mismatch against pinned SHAs -> MANIFEST_MISMATCH_BLOCKED.
  const mismatch = await verifySourcePairNotStale({
    pinnedProductionSha: PROD_1,
    pinnedRemodelingSha: DRAFT_1,
    manifestSources: { production_sha: PROD_2, remodeling_sha: DRAFT_1 },
    client: makeClient({
      'Reltroner/reltroner-studio@main': PROD_1,
      'Reltroner/reltroner-studio-remodeling@main': DRAFT_1,
    }),
  });
  assert.deepEqual([mismatch.status, mismatch.stale, mismatch.exit_code], ['MANIFEST_MISMATCH_BLOCKED', true, 1]);
});

test('Phase B: manual pinned historical analysis stays supported and origin allowlist stays strict', async () => {
  const client = makeClient({
    'Reltroner/reltroner-studio@main': PROD_2,
    'Reltroner/reltroner-studio-remodeling@main': DRAFT_2,
  });
  const res = await checkSourceFreshness({
    siteUrl: SITE,
    statisticsCommit: APP_1,
    productionSha: PROD_1,
    remodelingSha: DRAFT_1,
    client,
    fetchLiveIdentity: liveOk({ production_sha: PROD_2, remodeling_sha: DRAFT_2 }),
  });
  assert.deepEqual([res.status, res.should_build, res.candidate.production_pinned, res.candidate.remodeling_pinned], ['BUILD_REQUIRED', true, true, true]);
  assert.deepEqual([res.candidate.production_sha, res.candidate.remodeling_sha], [PROD_1, DRAFT_1]);
  assert.deepEqual(client.calls, [], 'explicitly pinned SHAs are never overwritten by moving main');

  // Intentional historical pins are not rejected as stale when both sides were explicitly pinned.
  const staleCheck = await verifySourcePairNotStale({
    pinnedProductionSha: PROD_1,
    pinnedRemodelingSha: DRAFT_1,
    productionPinned: true,
    remodelingPinned: true,
    manifestSources: { production_sha: PROD_1, remodeling_sha: DRAFT_1 },
    client,
  });
  assert.deepEqual([staleCheck.status, staleCheck.stale, staleCheck.exit_code], ['FRESH_SOURCE_PAIR', false, 0]);

  // Origin allowlist refuses foreign or malformed origins.
  assert.equal(parseSiteOrigin('https://statistics.reltroner.com'), 'https://statistics.reltroner.com');
  assert.equal(parseSiteOrigin('https://reltroner-statistics.pages.dev'), 'https://reltroner-statistics.pages.dev');
  for (const bad of ['https://evil.example', 'http://statistics.reltroner.com', 'https://statistics.reltroner.com/path', 'https://user:pass@statistics.reltroner.com']) {
    assert.throws(() => parseSiteOrigin(bad), bad);
  }
});
