/**
 * RS-AUTO-INTEGRITY-009 Phase B — deterministic source-pair freshness and stale-candidate checks.
 *
 * Compares the live published identity at SITE_URL/build-info.json against the full 4-tuple:
 *   (statistics_commit, production_sha, remodeling_sha, rules_version)
 * Never compares semantic_digest alone and never trusts repository_dispatch payloads.
 *
 * Read-only only: issues GET requests to the allowlisted Statistics site origin and GitHub REST API.
 * Fails closed when the live identity is missing/malformed (unless explicit recovery is requested)
 * or when GitHub API resolution fails or upstream main advances during a build.
 */
import type { GitHubClient } from '../../src/adapters/github.ts';
import { SHA_RE, SOURCE_REPOSITORIES } from '../../src/domain/source.ts';
import { RULES_VERSION } from '../../src/engine/scope.ts';
import { BUILD_INFO_PATH, BUILD_INFO_SCHEMA, CANONICAL_ORIGINS } from './statistics-deployment-verification.ts';

export const FRESHNESS_SCHEMA = 'reltroner-source-freshness.v1';
export const MAX_LIVE_IDENTITY_BYTES = 65_536;
export const DEFAULT_LIVE_TIMEOUT_MS = 10_000;

export type IdentityField = 'statistics_commit' | 'production_sha' | 'remodeling_sha' | 'rules_version';

export interface PublishedIdentity {
  statistics_commit: string;
  production_sha: string;
  remodeling_sha: string;
  rules_version: string;
  semantic_digest: string | null;
}

export interface ResolvedSourcePair {
  production_sha: string;
  remodeling_sha: string;
  production_pinned: boolean;
  remodeling_pinned: boolean;
}

export type FreshnessStatus =
  | 'NO_OP_UNCHANGED'
  | 'BUILD_REQUIRED'
  | 'RECOVERY_BUILD_REQUIRED'
  | 'LIVE_IDENTITY_UNAVAILABLE'
  | 'LIVE_IDENTITY_MALFORMED'
  | 'GITHUB_API_ERROR';

export interface FreshnessResult {
  schema_version: typeof FRESHNESS_SCHEMA;
  mode: 'freshness';
  status: FreshnessStatus;
  should_build: boolean;
  exit_code: number;
  site_url: string;
  reason: string;
  changed_fields: IdentityField[];
  candidate: {
    statistics_commit: string;
    production_sha: string | null;
    remodeling_sha: string | null;
    rules_version: string;
    production_pinned: boolean;
    remodeling_pinned: boolean;
  };
  live: PublishedIdentity | null;
  live_error: string | null;
  github_error: string | null;
}

export type StalenessStatus = 'FRESH_SOURCE_PAIR' | 'STALE_SOURCE_PAIR_BLOCKED' | 'MANIFEST_MISMATCH_BLOCKED' | 'GITHUB_API_ERROR';

export interface StalenessResult {
  schema_version: typeof FRESHNESS_SCHEMA;
  mode: 'verify_not_stale';
  status: StalenessStatus;
  stale: boolean;
  exit_code: number;
  reason: string;
  pinned: { production_sha: string; remodeling_sha: string; production_pinned: boolean; remodeling_pinned: boolean };
  current: { production_sha: string | null; remodeling_sha: string | null };
  advanced_sides: Array<'production' | 'remodeling'>;
  github_error: string | null;
}

export type LiveIdentityRead =
  | { ok: true; identity: PublishedIdentity }
  | { ok: false; kind: 'LIVE_IDENTITY_UNAVAILABLE' | 'LIVE_IDENTITY_MALFORMED'; error: string };

export type LiveIdentityFetcher = (siteOrigin: string) => Promise<LiveIdentityRead>;

export function parseSiteOrigin(raw: string): string {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new Error(`Invalid SITE_URL: ${raw}`);
  }
  if (url.username || url.password || url.search || url.hash || (url.pathname !== '/' && url.pathname !== '')) {
    throw new Error(`SITE_URL must be a bare origin without credentials, path, query or fragment: ${raw}`);
  }
  if (!CANONICAL_ORIGINS.includes(url.origin)) {
    throw new Error(`SITE_URL must be an allowlisted Statistics origin (${CANONICAL_ORIGINS.join(', ')}), got ${url.origin}`);
  }
  return url.origin;
}

export function parseLiveBuildInfo(rawText: string): LiveIdentityRead {
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawText);
  } catch (err) {
    return { ok: false, kind: 'LIVE_IDENTITY_MALFORMED', error: `Invalid JSON in ${BUILD_INFO_PATH}: ${err instanceof Error ? err.message : String(err)}` };
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return { ok: false, kind: 'LIVE_IDENTITY_MALFORMED', error: `${BUILD_INFO_PATH} must be a JSON object` };
  }
  const obj = parsed as Record<string, unknown>;
  if (obj.schema_version !== BUILD_INFO_SCHEMA) {
    return { ok: false, kind: 'LIVE_IDENTITY_MALFORMED', error: `Unexpected schema_version: ${String(obj.schema_version)}` };
  }
  const statsCommit = obj.statistics_commit;
  if (typeof statsCommit !== 'string' || !SHA_RE.test(statsCommit)) {
    return { ok: false, kind: 'LIVE_IDENTITY_MALFORMED', error: `Missing or invalid statistics_commit: ${String(statsCommit)}` };
  }
  const rulesVersion = obj.rules_version;
  if (typeof rulesVersion !== 'string' || !rulesVersion.trim()) {
    return { ok: false, kind: 'LIVE_IDENTITY_MALFORMED', error: `Missing or invalid rules_version: ${String(rulesVersion)}` };
  }
  const sources = obj.sources;
  if (!sources || typeof sources !== 'object' || Array.isArray(sources)) {
    return { ok: false, kind: 'LIVE_IDENTITY_MALFORMED', error: 'Missing sources object' };
  }
  const srcObj = sources as Record<string, unknown>;
  const prodSha = srcObj.production;
  const draftSha = srcObj.remodeling;
  if (typeof prodSha !== 'string' || !SHA_RE.test(prodSha)) {
    return { ok: false, kind: 'LIVE_IDENTITY_MALFORMED', error: `Missing or invalid sources.production SHA: ${String(prodSha)}` };
  }
  if (typeof draftSha !== 'string' || !SHA_RE.test(draftSha)) {
    return { ok: false, kind: 'LIVE_IDENTITY_MALFORMED', error: `Missing or invalid sources.remodeling SHA: ${String(draftSha)}` };
  }
  const digest = typeof obj.semantic_digest === 'string' && obj.semantic_digest.trim() ? obj.semantic_digest : null;
  return {
    ok: true,
    identity: {
      statistics_commit: statsCommit,
      production_sha: prodSha,
      remodeling_sha: draftSha,
      rules_version: rulesVersion,
      semantic_digest: digest,
    },
  };
}

export function createLiveIdentityFetcher(fetchImpl: typeof fetch = globalThis.fetch.bind(globalThis), timeoutMs = DEFAULT_LIVE_TIMEOUT_MS): LiveIdentityFetcher {
  return async (siteOrigin: string): Promise<LiveIdentityRead> => {
    const origin = parseSiteOrigin(siteOrigin);
    const url = `${origin}${BUILD_INFO_PATH}`;
    let res: Response;
    try {
      res = await fetchImpl(url, {
        method: 'GET',
        redirect: 'manual',
        headers: { Accept: 'application/json', 'Cache-Control': 'no-cache' },
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch (err) {
      return { ok: false, kind: 'LIVE_IDENTITY_UNAVAILABLE', error: `Network error reading ${url}: ${err instanceof Error ? err.message : String(err)}` };
    }
    if (res.status >= 300 && res.status < 400) {
      return { ok: false, kind: 'LIVE_IDENTITY_UNAVAILABLE', error: `Unexpected redirect (${res.status}) reading ${url}` };
    }
    if (res.status !== 200) {
      return { ok: false, kind: 'LIVE_IDENTITY_UNAVAILABLE', error: `HTTP ${res.status} reading ${url}` };
    }
    const text = await res.text();
    if (text.length > MAX_LIVE_IDENTITY_BYTES) {
      return { ok: false, kind: 'LIVE_IDENTITY_MALFORMED', error: `${BUILD_INFO_PATH} exceeded ${MAX_LIVE_IDENTITY_BYTES} bytes` };
    }
    return parseLiveBuildInfo(text);
  };
}

export interface ResolvePairInput {
  client: Pick<GitHubClient, 'getCommit'>;
  productionSha?: string | undefined;
  remodelingSha?: string | undefined;
  productionRef?: string | undefined;
  remodelingRef?: string | undefined;
}

/** Resolve both upstream source SHAs once via read-only GitHub API, honoring explicit pinned SHAs. */
export async function resolveSourcePair(input: ResolvePairInput): Promise<ResolvedSourcePair> {
  const resolveSide = async (side: 'production' | 'remodeling', pinnedSha?: string, ref?: string): Promise<{ sha: string; pinned: boolean }> => {
    const trimmed = pinnedSha?.trim() || '';
    if (trimmed) {
      if (!SHA_RE.test(trimmed)) throw new Error(`Pinned ${side} SHA must be 40 lowercase hex characters, got "${trimmed}"`);
      return { sha: trimmed, pinned: true };
    }
    const repo = SOURCE_REPOSITORIES[side];
    const commit = await input.client.getCommit(repo.owner, repo.repo, ref?.trim() || 'main');
    if (!SHA_RE.test(commit.sha)) throw new Error(`GitHub returned invalid ${side} commit SHA: ${commit.sha}`);
    return { sha: commit.sha, pinned: false };
  };
  const [prod, draft] = await Promise.all([
    resolveSide('production', input.productionSha, input.productionRef),
    resolveSide('remodeling', input.remodelingSha, input.remodelingRef),
  ]);
  return {
    production_sha: prod.sha,
    remodeling_sha: draft.sha,
    production_pinned: prod.pinned,
    remodeling_pinned: draft.pinned,
  };
}

export function compareIdentity(
  live: PublishedIdentity,
  candidate: { statistics_commit: string; production_sha: string; remodeling_sha: string; rules_version: string },
): IdentityField[] {
  const changed: IdentityField[] = [];
  if (live.statistics_commit !== candidate.statistics_commit) changed.push('statistics_commit');
  if (live.production_sha !== candidate.production_sha) changed.push('production_sha');
  if (live.remodeling_sha !== candidate.remodeling_sha) changed.push('remodeling_sha');
  if (live.rules_version !== candidate.rules_version) changed.push('rules_version');
  return changed;
}

export interface CheckFreshnessOptions {
  siteUrl: string;
  statisticsCommit: string;
  rulesVersion?: string;
  productionSha?: string | undefined;
  remodelingSha?: string | undefined;
  allowRecoveryBuild?: boolean;
  force?: boolean;
  client: Pick<GitHubClient, 'getCommit'>;
  fetchLiveIdentity: LiveIdentityFetcher;
}

export async function checkSourceFreshness(opts: CheckFreshnessOptions): Promise<FreshnessResult> {
  const siteOrigin = parseSiteOrigin(opts.siteUrl);
  if (!SHA_RE.test(opts.statisticsCommit)) {
    throw new Error(`statisticsCommit must be 40 lowercase hex characters, got "${opts.statisticsCommit}"`);
  }
  const rulesVersion = opts.rulesVersion ?? RULES_VERSION;

  let pair: ResolvedSourcePair;
  try {
    pair = await resolveSourcePair({
      client: opts.client,
      productionSha: opts.productionSha,
      remodelingSha: opts.remodelingSha,
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return {
      schema_version: FRESHNESS_SCHEMA,
      mode: 'freshness',
      status: 'GITHUB_API_ERROR',
      should_build: false,
      exit_code: 1,
      site_url: siteOrigin,
      reason: `Failed to resolve upstream source pair from GitHub API; existing production retained: ${message}`,
      changed_fields: [],
      candidate: {
        statistics_commit: opts.statisticsCommit,
        production_sha: opts.productionSha?.trim() || null,
        remodeling_sha: opts.remodelingSha?.trim() || null,
        rules_version: rulesVersion,
        production_pinned: Boolean(opts.productionSha?.trim()),
        remodeling_pinned: Boolean(opts.remodelingSha?.trim()),
      },
      live: null,
      live_error: null,
      github_error: message,
    };
  }

  const candidate = {
    statistics_commit: opts.statisticsCommit,
    production_sha: pair.production_sha,
    remodeling_sha: pair.remodeling_sha,
    rules_version: rulesVersion,
    production_pinned: pair.production_pinned,
    remodeling_pinned: pair.remodeling_pinned,
  };

  const liveRead = await opts.fetchLiveIdentity(siteOrigin);
  if (!liveRead.ok) {
    if (opts.allowRecoveryBuild) {
      return {
        schema_version: FRESHNESS_SCHEMA,
        mode: 'freshness',
        status: 'RECOVERY_BUILD_REQUIRED',
        should_build: true,
        exit_code: 0,
        site_url: siteOrigin,
        reason: `Explicit recovery build authorized while live identity failed (${liveRead.kind}): ${liveRead.error}`,
        changed_fields: [],
        candidate,
        live: null,
        live_error: liveRead.error,
        github_error: null,
      };
    }
    return {
      schema_version: FRESHNESS_SCHEMA,
      mode: 'freshness',
      status: liveRead.kind,
      should_build: false,
      exit_code: 1,
      site_url: siteOrigin,
      reason: `Fail-closed: live identity could not be verified (${liveRead.kind}): ${liveRead.error}. Pass --allow-recovery-build for explicit recovery.`,
      changed_fields: [],
      candidate,
      live: null,
      live_error: liveRead.error,
      github_error: null,
    };
  }

  const changed = compareIdentity(liveRead.identity, candidate);
  if (changed.length > 0) {
    return {
      schema_version: FRESHNESS_SCHEMA,
      mode: 'freshness',
      status: 'BUILD_REQUIRED',
      should_build: true,
      exit_code: 0,
      site_url: siteOrigin,
      reason: `Candidate identity differs from live published identity in: ${changed.join(', ')}.`,
      changed_fields: changed,
      candidate,
      live: liveRead.identity,
      live_error: null,
      github_error: null,
    };
  }

  if (opts.force) {
    return {
      schema_version: FRESHNESS_SCHEMA,
      mode: 'freshness',
      status: 'BUILD_REQUIRED',
      should_build: true,
      exit_code: 0,
      site_url: siteOrigin,
      reason: 'Explicit forced rebuild requested; all 4 identity fields currently match live build-info.json.',
      changed_fields: [],
      candidate,
      live: liveRead.identity,
      live_error: null,
      github_error: null,
    };
  }

  return {
    schema_version: FRESHNESS_SCHEMA,
    mode: 'freshness',
    status: 'NO_OP_UNCHANGED',
    should_build: false,
    exit_code: 0,
    site_url: siteOrigin,
    reason: 'All 4 identity fields (statistics_commit, production_sha, remodeling_sha, rules_version) match live build-info.json; skipping redundant rebuild.',
    changed_fields: [],
    candidate,
    live: liveRead.identity,
    live_error: null,
    github_error: null,
  };
}

export interface VerifyNotStaleOptions {
  pinnedProductionSha: string;
  pinnedRemodelingSha: string;
  productionPinned?: boolean;
  remodelingPinned?: boolean;
  manifestSources?: { production_sha: string; remodeling_sha: string } | null;
  client: Pick<GitHubClient, 'getCommit'>;
}

/**
 * Re-check upstream main SHAs after a build completes.
 * Any non-overridden tracked source that advanced during the build marks the candidate STALE_SOURCE_PAIR_BLOCKED.
 */
export async function verifySourcePairNotStale(opts: VerifyNotStaleOptions): Promise<StalenessResult> {
  if (!SHA_RE.test(opts.pinnedProductionSha)) throw new Error(`Invalid pinned production SHA: ${opts.pinnedProductionSha}`);
  if (!SHA_RE.test(opts.pinnedRemodelingSha)) throw new Error(`Invalid pinned remodeling SHA: ${opts.pinnedRemodelingSha}`);
  const productionPinned = Boolean(opts.productionPinned);
  const remodelingPinned = Boolean(opts.remodelingPinned);
  const pinned = {
    production_sha: opts.pinnedProductionSha,
    remodeling_sha: opts.pinnedRemodelingSha,
    production_pinned: productionPinned,
    remodeling_pinned: remodelingPinned,
  };

  if (opts.manifestSources) {
    if (opts.manifestSources.production_sha !== opts.pinnedProductionSha || opts.manifestSources.remodeling_sha !== opts.pinnedRemodelingSha) {
      return {
        schema_version: FRESHNESS_SCHEMA,
        mode: 'verify_not_stale',
        status: 'MANIFEST_MISMATCH_BLOCKED',
        stale: true,
        exit_code: 1,
        reason: `Built manifest source pair (${opts.manifestSources.production_sha.slice(0, 12)}, ${opts.manifestSources.remodeling_sha.slice(0, 12)}) does not match pinned pair (${opts.pinnedProductionSha.slice(0, 12)}, ${opts.pinnedRemodelingSha.slice(0, 12)}).`,
        pinned,
        current: { production_sha: null, remodeling_sha: null },
        advanced_sides: [],
        github_error: null,
      };
    }
  }

  let currentProd: string | null = productionPinned ? opts.pinnedProductionSha : null;
  let currentDraft: string | null = remodelingPinned ? opts.pinnedRemodelingSha : null;
  try {
    const [p, d] = await Promise.all([
      productionPinned ? Promise.resolve(null) : opts.client.getCommit(SOURCE_REPOSITORIES.production.owner, SOURCE_REPOSITORIES.production.repo, 'main'),
      remodelingPinned ? Promise.resolve(null) : opts.client.getCommit(SOURCE_REPOSITORIES.remodeling.owner, SOURCE_REPOSITORIES.remodeling.repo, 'main'),
    ]);
    if (p) {
      if (!SHA_RE.test(p.sha)) throw new Error(`GitHub returned invalid production SHA: ${p.sha}`);
      currentProd = p.sha;
    }
    if (d) {
      if (!SHA_RE.test(d.sha)) throw new Error(`GitHub returned invalid remodeling SHA: ${d.sha}`);
      currentDraft = d.sha;
    }
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return {
      schema_version: FRESHNESS_SCHEMA,
      mode: 'verify_not_stale',
      status: 'GITHUB_API_ERROR',
      stale: true,
      exit_code: 1,
      reason: `Failed to re-verify upstream source pair after build: ${message}`,
      pinned,
      current: { production_sha: currentProd, remodeling_sha: currentDraft },
      advanced_sides: [],
      github_error: message,
    };
  }

  const advanced: Array<'production' | 'remodeling'> = [];
  if (!productionPinned && currentProd !== opts.pinnedProductionSha) advanced.push('production');
  if (!remodelingPinned && currentDraft !== opts.pinnedRemodelingSha) advanced.push('remodeling');

  if (advanced.length > 0) {
    return {
      schema_version: FRESHNESS_SCHEMA,
      mode: 'verify_not_stale',
      status: 'STALE_SOURCE_PAIR_BLOCKED',
      stale: true,
      exit_code: 1,
      reason: `STALE_SOURCE_PAIR_BLOCKED: upstream main advanced during build on: ${advanced.join(', ')}.`,
      pinned,
      current: { production_sha: currentProd, remodeling_sha: currentDraft },
      advanced_sides: advanced,
      github_error: null,
    };
  }

  return {
    schema_version: FRESHNESS_SCHEMA,
    mode: 'verify_not_stale',
    status: 'FRESH_SOURCE_PAIR',
    stale: false,
    exit_code: 0,
    reason: productionPinned && remodelingPinned
      ? 'Manual pinned historical analysis verified against built manifest.'
      : 'Pinned source pair remains current with upstream main.',
    pinned,
    current: { production_sha: currentProd, remodeling_sha: currentDraft },
    advanced_sides: [],
    github_error: null,
  };
}

export function formatGitHubOutputs(result: FreshnessResult): string {
  const safe = (v: string) => v.replace(/[\r\n]+/g, ' ').trim();
  const lines = [
    `should_build=${result.should_build ? 'true' : 'false'}`,
    `status=${safe(result.status)}`,
    `production_sha=${safe(result.candidate.production_sha ?? '')}`,
    `remodeling_sha=${safe(result.candidate.remodeling_sha ?? '')}`,
    `production_pinned=${result.candidate.production_pinned ? 'true' : 'false'}`,
    `remodeling_pinned=${result.candidate.remodeling_pinned ? 'true' : 'false'}`,
    `changed_fields=${safe(result.changed_fields.join(','))}`,
    `reason=${safe(result.reason)}`,
  ];
  return `${lines.join('\n')}\n`;
}
