/**
 * RS-AUTO-INTEGRITY-009 Phase B: deterministic unit tests for source-pair freshness,
 * fail-closed live identity checks, recovery mode, stale-candidate blocking and manual pinning.
 * Zero network I/O: all HTTP and GitHub calls use deterministic stubs.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  FRESHNESS_SCHEMA,
  MANIFEST_SCHEMA,
  checkSourceFreshness,
  compareIdentity,
  createLiveIdentityFetcher,
  formatDuplicateNoOpSummary,
  formatGitHubOutputs,
  formatPublishEligibilityOutputs,
  isAutoPublishEnabled,
  parseLiveBuildInfo,
  parseSiteOrigin,
  verifyPublishEligibility,
  verifySourcePairNotStale,
  type LiveIdentityFetcher,
  type PublishedIdentity,
} from '../../scripts/lib/source-freshness.ts';
import type { CommitInfo, GitHubClient } from '../../src/adapters/github.ts';
import { BUILD_INFO_SCHEMA } from '../../scripts/lib/statistics-deployment-verification.ts';
import { STATISTICS_PAGES_PROJECT } from '../../scripts/guard-pages-target.ts';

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

// ------------------------------------------------------------------ Phase C.0: 12 final publication eligibility regression tests
const DIGEST_2 = 'e'.repeat(64);
const APP_3 = '3'.repeat(40);

function makeBuildInfo(ov: Partial<{
  schema_version: string;
  statistics_commit: string;
  production: string;
  remodeling: string;
  rules_version: string;
  semantic_digest: string;
}> = {}) {
  return {
    schema_version: ov.schema_version ?? BUILD_INFO_SCHEMA,
    statistics_commit: ov.statistics_commit ?? APP_2,
    rules_version: ov.rules_version ?? RULES_1,
    semantic_digest: ov.semantic_digest ?? DIGEST,
    sources: {
      production: ov.production ?? PROD_2,
      remodeling: ov.remodeling ?? DRAFT_2,
    },
  };
}

function makeManifest(ov: Partial<{
  schema_version: string;
  production: string;
  remodeling: string;
  rules_version: string;
  semantic_digest: string;
  files: Array<{ path: string; bytes: number; sha256: string }>;
}> = {}) {
  return {
    schema_version: ov.schema_version ?? MANIFEST_SCHEMA,
    rules_version: ov.rules_version ?? RULES_1,
    semantic_digest: ov.semantic_digest ?? DIGEST,
    sources: {
      production: { commit_sha: ov.production ?? PROD_2 },
      remodeling: { commit_sha: ov.remodeling ?? DRAFT_2 },
    },
    files: ov.files ?? [],
  };
}

function currentRepos(ov: { stats?: string | Error; prod?: string | Error; draft?: string | Error } = {}) {
  return makeClient({
    'Reltroner/reltroner-statistics@main': ov.stats ?? APP_2,
    'Reltroner/reltroner-studio@main': ov.prod ?? PROD_2,
    'Reltroner/reltroner-studio-remodeling@main': ov.draft ?? DRAFT_2,
  });
}

test('Phase C.0 (1): source advances after Gate 5b passes but before publication -> blocked', async () => {
  // Gate 5b sees PROD_1 / DRAFT_1 as fresh.
  const gate5b = await verifySourcePairNotStale({
    pinnedProductionSha: PROD_1,
    pinnedRemodelingSha: DRAFT_1,
    client: makeClient({ 'Reltroner/reltroner-studio@main': PROD_1, 'Reltroner/reltroner-studio-remodeling@main': DRAFT_1 }),
  });
  assert.equal(gate5b.status, 'FRESH_SOURCE_PAIR');

  // By the time publication runs under the lock, Studio has advanced to PROD_2.
  const pub = await verifyPublishEligibility({
    siteUrl: SITE,
    pagesProject: STATISTICS_PAGES_PROJECT,
    expectedStatisticsSha: APP_2,
    buildInfo: makeBuildInfo({ production: PROD_1, remodeling: DRAFT_1 }),
    manifest: makeManifest({ production: PROD_1, remodeling: DRAFT_1 }),
    client: currentRepos({ stats: APP_2, prod: PROD_2, draft: DRAFT_1 }),
    fetchLiveIdentity: liveOk({ statistics_commit: APP_1, production_sha: PROD_1, remodeling_sha: DRAFT_1 }),
  });
  assert.deepEqual([pub.status, pub.eligible, pub.exit_code, pub.advanced_repos], ['STALE_SOURCE_PAIR_BLOCKED', false, 1, ['production']]);
});

test('Phase C.0 (2): Statistics main advances while publication is queued -> STALE_STATISTICS_MAIN_BLOCKED', async () => {
  const pub = await verifyPublishEligibility({
    siteUrl: SITE,
    pagesProject: STATISTICS_PAGES_PROJECT,
    expectedStatisticsSha: APP_2,
    buildInfo: makeBuildInfo(),
    manifest: makeManifest(),
    client: currentRepos({ stats: APP_3 }),
    fetchLiveIdentity: liveOk(),
  });
  assert.deepEqual([pub.status, pub.eligible, pub.exit_code, pub.advanced_repos], ['STALE_STATISTICS_MAIN_BLOCKED', false, 1, ['statistics']]);
});

test('Phase C.0 (3, 4, 5): production advances, remodeling advances, or both upstream sources advance -> STALE_SOURCE_PAIR_BLOCKED', async () => {
  const prodMoved = await verifyPublishEligibility({
    siteUrl: SITE,
    pagesProject: STATISTICS_PAGES_PROJECT,
    expectedStatisticsSha: APP_2,
    buildInfo: makeBuildInfo({ production: PROD_1, remodeling: DRAFT_2 }),
    manifest: makeManifest({ production: PROD_1, remodeling: DRAFT_2 }),
    client: currentRepos({ prod: PROD_2, draft: DRAFT_2 }),
    fetchLiveIdentity: liveOk(),
  });
  assert.deepEqual([prodMoved.status, prodMoved.eligible, prodMoved.advanced_repos], ['STALE_SOURCE_PAIR_BLOCKED', false, ['production']]);

  const draftMoved = await verifyPublishEligibility({
    siteUrl: SITE,
    pagesProject: STATISTICS_PAGES_PROJECT,
    expectedStatisticsSha: APP_2,
    buildInfo: makeBuildInfo({ production: PROD_2, remodeling: DRAFT_1 }),
    manifest: makeManifest({ production: PROD_2, remodeling: DRAFT_1 }),
    client: currentRepos({ prod: PROD_2, draft: DRAFT_2 }),
    fetchLiveIdentity: liveOk(),
  });
  assert.deepEqual([draftMoved.status, draftMoved.eligible, draftMoved.advanced_repos], ['STALE_SOURCE_PAIR_BLOCKED', false, ['remodeling']]);

  const bothMoved = await verifyPublishEligibility({
    siteUrl: SITE,
    pagesProject: STATISTICS_PAGES_PROJECT,
    expectedStatisticsSha: APP_2,
    buildInfo: makeBuildInfo({ production: PROD_1, remodeling: DRAFT_1 }),
    manifest: makeManifest({ production: PROD_1, remodeling: DRAFT_1 }),
    client: currentRepos({ prod: PROD_2, draft: DRAFT_2 }),
    fetchLiveIdentity: liveOk(),
  });
  assert.deepEqual([bothMoved.status, bothMoved.eligible, bothMoved.advanced_repos], ['STALE_SOURCE_PAIR_BLOCKED', false, ['production', 'remodeling']]);
});

test('Phase C.0 (6): GitHub API unavailable immediately before publication -> GITHUB_API_ERROR fail-closed', async () => {
  const pub = await verifyPublishEligibility({
    siteUrl: SITE,
    pagesProject: STATISTICS_PAGES_PROJECT,
    expectedStatisticsSha: APP_2,
    buildInfo: makeBuildInfo(),
    manifest: makeManifest(),
    client: currentRepos({ prod: new Error('GitHub API 503: upstream timeout') }),
    fetchLiveIdentity: liveOk(),
  });
  assert.deepEqual([pub.status, pub.eligible, pub.exit_code], ['GITHUB_API_ERROR', false, 1]);
  assert.match(pub.github_error ?? '', /503/);
});

test('Phase C.0 (7, 8): manifest/build-info mismatch, checksum tampering, rules_version or digest mismatch -> blocked', async () => {
  // Manifest production SHA disagrees with downloaded build-info.json.
  const srcMismatch = await verifyPublishEligibility({
    siteUrl: SITE,
    pagesProject: STATISTICS_PAGES_PROJECT,
    expectedStatisticsSha: APP_2,
    buildInfo: makeBuildInfo({ production: PROD_2 }),
    manifest: makeManifest({ production: PROD_1 }),
    client: currentRepos(),
    fetchLiveIdentity: liveOk(),
  });
  assert.deepEqual([srcMismatch.status, srcMismatch.eligible, srcMismatch.mismatches], ['ARTIFACT_IDENTITY_MISMATCH', false, ['production_sha']]);

  // Rules version mismatch.
  const rulesMismatch = await verifyPublishEligibility({
    siteUrl: SITE,
    pagesProject: STATISTICS_PAGES_PROJECT,
    expectedStatisticsSha: APP_2,
    buildInfo: makeBuildInfo({ rules_version: RULES_2 }),
    manifest: makeManifest({ rules_version: RULES_2 }),
    rulesVersion: RULES_1,
    client: currentRepos(),
    fetchLiveIdentity: liveOk(),
  });
  assert.deepEqual([rulesMismatch.status, rulesMismatch.eligible, rulesMismatch.mismatches], ['ARTIFACT_IDENTITY_MISMATCH', false, ['rules_version']]);

  // Semantic digest mismatch and invalid digest format.
  const digestMismatch = await verifyPublishEligibility({
    siteUrl: SITE,
    pagesProject: STATISTICS_PAGES_PROJECT,
    expectedStatisticsSha: APP_2,
    buildInfo: makeBuildInfo({ semantic_digest: DIGEST }),
    manifest: makeManifest({ semantic_digest: DIGEST_2 }),
    client: currentRepos(),
    fetchLiveIdentity: liveOk(),
  });
  assert.deepEqual([digestMismatch.status, digestMismatch.eligible, digestMismatch.mismatches], ['ARTIFACT_IDENTITY_MISMATCH', false, ['semantic_digest']]);

  const badDigestFormat = await verifyPublishEligibility({
    siteUrl: SITE,
    pagesProject: STATISTICS_PAGES_PROJECT,
    expectedStatisticsSha: APP_2,
    buildInfo: makeBuildInfo({ semantic_digest: 'not-a-sha256' }),
    manifest: makeManifest(),
    client: currentRepos(),
    fetchLiveIdentity: liveOk(),
  });
  assert.deepEqual([badDigestFormat.status, badDigestFormat.eligible], ['BUILD_IDENTITY_INVALID', false]);

  // Tampered on-disk artifact file fails manifest checksum verification.
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rs-c0-checksum-'));
  try {
    const content = Buffer.from('{"ok":true}\n', 'utf8');
    fs.writeFileSync(path.join(dir, 'composition.json'), content);
    const badFileManifest = makeManifest({
      files: [{ path: 'composition.json', bytes: content.byteLength, sha256: '0'.repeat(64) }],
    });
    const tampered = await verifyPublishEligibility({
      siteUrl: SITE,
      pagesProject: STATISTICS_PAGES_PROJECT,
      expectedStatisticsSha: APP_2,
      buildInfo: makeBuildInfo(),
      manifest: badFileManifest,
      artifactsDir: dir,
      client: currentRepos(),
      fetchLiveIdentity: liveOk(),
    });
    assert.deepEqual([tampered.status, tampered.eligible, tampered.mismatches], ['ARTIFACT_IDENTITY_MISMATCH', false, ['file_checksum:composition.json']]);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('Phase C.0 (9): historical pinned sources stay allowed for build-only, but are rejected for production publication (both or single historical side)', async () => {
  // Build-only freshness + Gate 5b allow intentional historical pins.
  const buildOnly = await checkSourceFreshness({
    siteUrl: SITE,
    statisticsCommit: APP_2,
    productionSha: PROD_1,
    remodelingSha: DRAFT_1,
    client: currentRepos({ prod: PROD_2, draft: DRAFT_2 }),
    fetchLiveIdentity: liveOk({ statistics_commit: APP_1, production_sha: PROD_2, remodeling_sha: DRAFT_2 }),
  });
  assert.equal(buildOnly.should_build, true);

  // Attempting production publication with historical pair is rejected even when Statistics SHA is current.
  const histBoth = await verifyPublishEligibility({
    siteUrl: SITE,
    pagesProject: STATISTICS_PAGES_PROJECT,
    expectedStatisticsSha: APP_2,
    buildInfo: makeBuildInfo({ production: PROD_1, remodeling: DRAFT_1 }),
    manifest: makeManifest({ production: PROD_1, remodeling: DRAFT_1 }),
    client: currentRepos({ stats: APP_2, prod: PROD_2, draft: DRAFT_2 }),
    fetchLiveIdentity: liveOk(),
  });
  assert.deepEqual([histBoth.status, histBoth.eligible, histBoth.advanced_repos], ['STALE_SOURCE_PAIR_BLOCKED', false, ['production', 'remodeling']]);

  // One historical source + one current source is also rejected for production publication.
  const histOne = await verifyPublishEligibility({
    siteUrl: SITE,
    pagesProject: STATISTICS_PAGES_PROJECT,
    expectedStatisticsSha: APP_2,
    buildInfo: makeBuildInfo({ production: PROD_1, remodeling: DRAFT_2 }),
    manifest: makeManifest({ production: PROD_1, remodeling: DRAFT_2 }),
    client: currentRepos({ stats: APP_2, prod: PROD_2, draft: DRAFT_2 }),
    fetchLiveIdentity: liveOk(),
  });
  assert.deepEqual([histOne.status, histOne.eligible, histOne.advanced_repos], ['STALE_SOURCE_PAIR_BLOCKED', false, ['production']]);
});

test('Phase C.0 (10): duplicate release attempt after identical identity is already published -> DUPLICATE_RELEASE_ALREADY_PUBLISHED', async () => {
  const pub = await verifyPublishEligibility({
    siteUrl: SITE,
    pagesProject: STATISTICS_PAGES_PROJECT,
    expectedStatisticsSha: APP_2,
    buildInfo: makeBuildInfo(),
    manifest: makeManifest(),
    client: currentRepos(),
    fetchLiveIdentity: liveOk({ statistics_commit: APP_2, production_sha: PROD_2, remodeling_sha: DRAFT_2, rules_version: RULES_1, semantic_digest: DIGEST }),
  });
  assert.deepEqual([pub.status, pub.eligible, pub.already_published, pub.exit_code], ['DUPLICATE_RELEASE_ALREADY_PUBLISHED', false, true, 1]);
});

test('Phase C.0 (11): unauthorized Pages project or origin -> TARGET_NOT_AUTHORIZED', async () => {
  const badProject = await verifyPublishEligibility({
    siteUrl: SITE,
    pagesProject: 'reltroner-studio',
    expectedStatisticsSha: APP_2,
    buildInfo: makeBuildInfo(),
    manifest: makeManifest(),
    client: currentRepos(),
    fetchLiveIdentity: liveOk(),
  });
  assert.deepEqual([badProject.status, badProject.eligible, badProject.exit_code], ['TARGET_NOT_AUTHORIZED', false, 1]);

  const badOrigin = await verifyPublishEligibility({
    siteUrl: 'https://www.reltroner.com',
    pagesProject: STATISTICS_PAGES_PROJECT,
    expectedStatisticsSha: APP_2,
    buildInfo: makeBuildInfo(),
    manifest: makeManifest(),
    client: currentRepos(),
    fetchLiveIdentity: liveOk(),
  });
  assert.deepEqual([badOrigin.status, badOrigin.eligible, badOrigin.exit_code], ['TARGET_NOT_AUTHORIZED', false, 1]);
});

test('Phase C.0 (12): exact current candidate with valid checksums passes ELIGIBLE_FOR_PUBLICATION', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rs-c0-ok-'));
  try {
    const content = Buffer.from('{"schema_version":"reltroner-composition.v2"}\n', 'utf8');
    fs.writeFileSync(path.join(dir, 'composition.json'), content);
    const sha256 = createHash('sha256').update(content).digest('hex');
    const pub = await verifyPublishEligibility({
      siteUrl: SITE,
      pagesProject: STATISTICS_PAGES_PROJECT,
      expectedStatisticsSha: APP_2,
      buildInfo: makeBuildInfo(),
      manifest: makeManifest({ files: [{ path: 'composition.json', bytes: content.byteLength, sha256 }] }),
      artifactsDir: dir,
      client: currentRepos(),
      fetchLiveIdentity: liveOk({ statistics_commit: APP_1, production_sha: PROD_1, remodeling_sha: DRAFT_1 }),
    });
    assert.deepEqual([pub.status, pub.eligible, pub.already_published, pub.exit_code, pub.checked_manifest_files], ['ELIGIBLE_FOR_PUBLICATION', true, false, 0, 1]);
    assert.match(pub.race_window_note, /non-atomic window/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

// ------------------------------------------------------------------ Phase C: autonomous publication, strict live digest & duplicate no-op tests

test('Phase C (1, 2, 5): STATISTICS_AUTO_PUBLISH_ENABLED accepts only literal lowercase "true" and emits structured auto_publish_authorized output', async () => {
  assert.equal(isAutoPublishEnabled('true'), true);
  for (const disabled of [undefined, null, '', 'false', 'TRUE', 'True', '1', 'yes', ' true ', 'true\n']) {
    assert.equal(isAutoPublishEnabled(disabled), false, `expected disabled for ${JSON.stringify(disabled)}`);
  }

  const client = makeClient({
    'Reltroner/reltroner-studio@main': PROD_1,
    'Reltroner/reltroner-studio-remodeling@main': DRAFT_1,
  });
  const unchanged = await checkSourceFreshness({
    siteUrl: SITE,
    statisticsCommit: APP_1,
    rulesVersion: RULES_1,
    client,
    fetchLiveIdentity: liveOk(),
  });
  assert.deepEqual([unchanged.status, unchanged.should_build, unchanged.exit_code], ['NO_OP_UNCHANGED', false, 0]);
  assert.match(formatGitHubOutputs(unchanged, undefined), /^auto_publish_authorized=false$/m);
  assert.match(formatGitHubOutputs(unchanged, 'false'), /^auto_publish_authorized=false$/m);
  assert.match(formatGitHubOutputs(unchanged, 'TRUE'), /^auto_publish_authorized=false$/m);
  assert.match(formatGitHubOutputs(unchanged, 'true'), /^auto_publish_authorized=true$/m);
});

test('Phase C (10): missing or malformed live semantic_digest fails closed and never produces NO_OP_UNCHANGED', async () => {
  const baseValid = {
    schema_version: BUILD_INFO_SCHEMA,
    statistics_commit: APP_1,
    rules_version: RULES_1,
    sources: { production: PROD_1, remodeling: DRAFT_1 },
  };
  const invalidDigests: Array<[string, unknown]> = [
    ['missing', undefined],
    ['null', null],
    ['empty', ''],
    ['short', 'abc123'],
    ['uppercase', 'F'.repeat(64)],
    ['non-hex', 'g'.repeat(64)],
    ['number', 12345],
  ];
  const client = makeClient({
    'Reltroner/reltroner-studio@main': PROD_1,
    'Reltroner/reltroner-studio-remodeling@main': DRAFT_1,
  });

  for (const [label, badDigest] of invalidDigests) {
    const payload = badDigest === undefined ? baseValid : { ...baseValid, semantic_digest: badDigest };
    const parsed = parseLiveBuildInfo(JSON.stringify(payload));
    assert.equal(parsed.ok, false, `parseLiveBuildInfo must reject ${label} semantic_digest`);
    if (!parsed.ok) assert.equal(parsed.kind, 'LIVE_IDENTITY_MALFORMED', label);

    const fetcher = createLiveIdentityFetcher(async () => new Response(JSON.stringify(payload), { status: 200 }));
    const res = await checkSourceFreshness({
      siteUrl: SITE,
      statisticsCommit: APP_1,
      rulesVersion: RULES_1,
      client,
      fetchLiveIdentity: fetcher,
    });
    assert.deepEqual([res.status, res.should_build, res.exit_code], ['LIVE_IDENTITY_MALFORMED', false, 1], `checkSourceFreshness must never NO_OP_UNCHANGED on ${label}`);
  }

  // Valid 64-lowercase-hex semantic_digest parses cleanly.
  const okParsed = parseLiveBuildInfo(JSON.stringify({ ...baseValid, semantic_digest: DIGEST }));
  assert.equal(okParsed.ok, true);
  if (okParsed.ok) assert.equal(okParsed.identity.semantic_digest, DIGEST);
});

test('Phase C (6): verified duplicate under production lock becomes structured exit-0 no-op only when allowDuplicateNoOp is true', async () => {
  const dupOpts = {
    siteUrl: SITE,
    pagesProject: STATISTICS_PAGES_PROJECT,
    expectedStatisticsSha: APP_2,
    buildInfo: makeBuildInfo(),
    manifest: makeManifest(),
    client: currentRepos(),
    fetchLiveIdentity: liveOk({ statistics_commit: APP_2, production_sha: PROD_2, remodeling_sha: DRAFT_2, rules_version: RULES_1, semantic_digest: DIGEST }),
  };

  // Autonomous duplicate no-op: exit 0, should_deploy=false, already_published=true, explicit summary evidence.
  const autoDup = await verifyPublishEligibility({ ...dupOpts, allowDuplicateNoOp: true });
  assert.deepEqual([autoDup.status, autoDup.eligible, autoDup.already_published, autoDup.exit_code], ['DUPLICATE_RELEASE_ALREADY_PUBLISHED', false, true, 0]);
  const dupOutputs = formatPublishEligibilityOutputs(autoDup);
  assert.match(dupOutputs, /^should_deploy=false$/m);
  assert.match(dupOutputs, /^eligible=false$/m);
  assert.match(dupOutputs, /^already_published=true$/m);
  assert.match(dupOutputs, /^status=DUPLICATE_RELEASE_ALREADY_PUBLISHED$/m);
  const summary = formatDuplicateNoOpSummary(autoDup);
  assert.match(summary, /DUPLICATE_RELEASE_ALREADY_PUBLISHED \(no-op\)/);
  assert.match(summary, /Wrangler deployment and post-deploy verification were skipped/);
  assert.ok(summary.includes(APP_2) && summary.includes(PROD_2) && summary.includes(DRAFT_2) && summary.includes(DIGEST));

  // Manual path (allowDuplicateNoOp omitted / false) preserves fail-closed exit 1.
  const manualDup = await verifyPublishEligibility(dupOpts);
  assert.deepEqual([manualDup.status, manualDup.eligible, manualDup.already_published, manualDup.exit_code], ['DUPLICATE_RELEASE_ALREADY_PUBLISHED', false, true, 1]);

  // Eligible changed candidate emits should_deploy=true and exit 0.
  const eligible = await verifyPublishEligibility({
    ...dupOpts,
    allowDuplicateNoOp: true,
    fetchLiveIdentity: liveOk({ statistics_commit: APP_1, production_sha: PROD_1, remodeling_sha: DRAFT_1 }),
  });
  assert.deepEqual([eligible.status, eligible.eligible, eligible.already_published, eligible.exit_code], ['ELIGIBLE_FOR_PUBLICATION', true, false, 0]);
  const okOutputs = formatPublishEligibilityOutputs(eligible);
  assert.match(okOutputs, /^should_deploy=true$/m);
  assert.match(okOutputs, /^eligible=true$/m);
  assert.match(okOutputs, /^already_published=false$/m);
});

test('Phase C (8, 9, 10, 11, 12, 13): allowDuplicateNoOp NEVER suppresses stale, malformed, checksum, target, recovery or API failures', async () => {
  // Stale Statistics main -> exit 1.
  const staleStats = await verifyPublishEligibility({
    siteUrl: SITE,
    pagesProject: STATISTICS_PAGES_PROJECT,
    expectedStatisticsSha: APP_2,
    buildInfo: makeBuildInfo(),
    manifest: makeManifest(),
    allowDuplicateNoOp: true,
    client: currentRepos({ stats: APP_3 }),
    fetchLiveIdentity: liveOk(),
  });
  assert.deepEqual([staleStats.status, staleStats.eligible, staleStats.exit_code], ['STALE_STATISTICS_MAIN_BLOCKED', false, 1]);

  // Stale Studio / historical source -> exit 1.
  const staleProd = await verifyPublishEligibility({
    siteUrl: SITE,
    pagesProject: STATISTICS_PAGES_PROJECT,
    expectedStatisticsSha: APP_2,
    buildInfo: makeBuildInfo({ production: PROD_1 }),
    manifest: makeManifest({ production: PROD_1 }),
    allowDuplicateNoOp: true,
    client: currentRepos({ prod: PROD_2 }),
    fetchLiveIdentity: liveOk(),
  });
  assert.deepEqual([staleProd.status, staleProd.eligible, staleProd.exit_code], ['STALE_SOURCE_PAIR_BLOCKED', false, 1]);

  // Malformed live identity (missing semantic_digest) -> exit 1 (automatic recovery prohibited).
  const malformedLive = await verifyPublishEligibility({
    siteUrl: SITE,
    pagesProject: STATISTICS_PAGES_PROJECT,
    expectedStatisticsSha: APP_2,
    buildInfo: makeBuildInfo(),
    manifest: makeManifest(),
    allowDuplicateNoOp: true,
    client: currentRepos(),
    fetchLiveIdentity: createLiveIdentityFetcher(async () => new Response(JSON.stringify({
      schema_version: BUILD_INFO_SCHEMA,
      statistics_commit: APP_2,
      rules_version: RULES_1,
      sources: { production: PROD_2, remodeling: DRAFT_2 },
    }), { status: 200 })),
  });
  assert.deepEqual([malformedLive.status, malformedLive.eligible, malformedLive.exit_code], ['LIVE_IDENTITY_MALFORMED', false, 1]);

  // Live identity unavailable (503) without manual recovery -> exit 1.
  const unavailableLive = await verifyPublishEligibility({
    siteUrl: SITE,
    pagesProject: STATISTICS_PAGES_PROJECT,
    expectedStatisticsSha: APP_2,
    buildInfo: makeBuildInfo(),
    manifest: makeManifest(),
    allowDuplicateNoOp: true,
    client: currentRepos(),
    fetchLiveIdentity: createLiveIdentityFetcher(async () => new Response('down', { status: 503 })),
  });
  assert.deepEqual([unavailableLive.status, unavailableLive.eligible, unavailableLive.exit_code], ['LIVE_IDENTITY_UNAVAILABLE', false, 1]);

  // Checksum mismatch -> exit 1.
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rs-c-checksum-'));
  try {
    const content = Buffer.from('{"ok":true}\n', 'utf8');
    fs.writeFileSync(path.join(dir, 'composition.json'), content);
    const tampered = await verifyPublishEligibility({
      siteUrl: SITE,
      pagesProject: STATISTICS_PAGES_PROJECT,
      expectedStatisticsSha: APP_2,
      buildInfo: makeBuildInfo(),
      manifest: makeManifest({ files: [{ path: 'composition.json', bytes: content.byteLength, sha256: '0'.repeat(64) }] }),
      artifactsDir: dir,
      allowDuplicateNoOp: true,
      client: currentRepos(),
      fetchLiveIdentity: liveOk(),
    });
    assert.deepEqual([tampered.status, tampered.eligible, tampered.exit_code], ['ARTIFACT_IDENTITY_MISMATCH', false, 1]);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }

  // Unauthorized project or origin -> exit 1.
  const badTarget = await verifyPublishEligibility({
    siteUrl: 'https://www.reltroner.com',
    pagesProject: STATISTICS_PAGES_PROJECT,
    expectedStatisticsSha: APP_2,
    buildInfo: makeBuildInfo(),
    manifest: makeManifest(),
    allowDuplicateNoOp: true,
    client: currentRepos(),
    fetchLiveIdentity: liveOk(),
  });
  assert.deepEqual([badTarget.status, badTarget.eligible, badTarget.exit_code], ['TARGET_NOT_AUTHORIZED', false, 1]);

  // GitHub API failure -> exit 1.
  const apiFail = await verifyPublishEligibility({
    siteUrl: SITE,
    pagesProject: STATISTICS_PAGES_PROJECT,
    expectedStatisticsSha: APP_2,
    buildInfo: makeBuildInfo(),
    manifest: makeManifest(),
    allowDuplicateNoOp: true,
    client: currentRepos({ draft: new Error('GitHub 502 Bad Gateway') }),
    fetchLiveIdentity: liveOk(),
  });
  assert.deepEqual([apiFail.status, apiFail.eligible, apiFail.exit_code], ['GITHUB_API_ERROR', false, 1]);
  for (const failed of [staleStats, staleProd, malformedLive, unavailableLive, badTarget, apiFail]) {
    assert.match(formatPublishEligibilityOutputs(failed), /^should_deploy=false$/m, failed.status);
  }
});
