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
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { GitHubClient } from '../../src/adapters/github.ts';
import { FindingLifecycleArtifactSchema } from '../../src/contracts/schemas.ts';
import { SHA_RE, SOURCE_REPOSITORIES } from '../../src/domain/source.ts';
import { checkLifecycleBaselineStaleness } from '../../src/engine/creative-intelligence/lifecycle.ts';
import { RULES_VERSION } from '../../src/engine/scope.ts';
import { STATISTICS_PAGES_PROJECT, assertStatisticsTarget } from '../guard-pages-target.ts';
import { BUILD_INFO_PATH, BUILD_INFO_SCHEMA, CANONICAL_ORIGINS } from './statistics-deployment-verification.ts';

export const FRESHNESS_SCHEMA = 'reltroner-source-freshness.v1';
export const MANIFEST_SCHEMA = 'reltroner-statistics-artifacts.v1';
export const STATISTICS_REPOSITORY = Object.freeze({ owner: 'Reltroner', repo: 'reltroner-statistics' });
export const SHA256_HEX_RE = /^[0-9a-f]{64}$/;
export const MAX_LIVE_IDENTITY_BYTES = 65_536;
export const DEFAULT_LIVE_TIMEOUT_MS = 10_000;

export type IdentityField = 'statistics_commit' | 'production_sha' | 'remodeling_sha' | 'rules_version';

export interface PublishedIdentity {
  statistics_commit: string;
  production_sha: string;
  remodeling_sha: string;
  rules_version: string;
  semantic_digest: string;
}

/** Exact opt-in guard for STATISTICS_AUTO_PUBLISH_ENABLED: only literal lowercase 'true' enables auto-publication. */
export function isAutoPublishEnabled(raw: string | undefined | null): boolean {
  return raw === 'true';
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
  const digest = obj.semantic_digest;
  if (typeof digest !== 'string' || !SHA256_HEX_RE.test(digest)) {
    return { ok: false, kind: 'LIVE_IDENTITY_MALFORMED', error: `Missing or invalid semantic_digest: ${String(digest)}` };
  }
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

export type PublishEligibilityStatus =
  | 'ELIGIBLE_FOR_PUBLICATION'
  | 'TARGET_NOT_AUTHORIZED'
  | 'BUILD_IDENTITY_INVALID'
  | 'ARTIFACT_IDENTITY_MISMATCH'
  | 'STALE_STATISTICS_MAIN_BLOCKED'
  | 'STALE_SOURCE_PAIR_BLOCKED'
  | 'LIFECYCLE_BASELINE_STALE'
  | 'DUPLICATE_RELEASE_ALREADY_PUBLISHED'
  | 'LIVE_IDENTITY_UNAVAILABLE'
  | 'LIVE_IDENTITY_MALFORMED'
  | 'GITHUB_API_ERROR';

export interface PublishEligibilityResult {
  schema_version: typeof FRESHNESS_SCHEMA;
  mode: 'verify_publish_eligible';
  status: PublishEligibilityStatus;
  eligible: boolean;
  already_published: boolean;
  exit_code: number;
  reason: string;
  target: { pages_project: string; site_url: string };
  candidate: {
    statistics_commit: string | null;
    production_sha: string | null;
    remodeling_sha: string | null;
    rules_version: string | null;
    semantic_digest: string | null;
  };
  current_main: {
    statistics_commit: string | null;
    production_sha: string | null;
    remodeling_sha: string | null;
  };
  live: PublishedIdentity | null;
  advanced_repos: Array<'statistics' | 'production' | 'remodeling'>;
  mismatches: string[];
  checked_manifest_files: number;
  live_error: string | null;
  github_error: string | null;
  race_window_note: string;
}

export interface VerifyPublishEligibilityOptions {
  siteUrl: string;
  pagesProject: string;
  expectedStatisticsSha: string;
  buildInfo: unknown;
  manifest: unknown;
  artifactsDir?: string | undefined;
  rulesVersion?: string;
  allowRecoveryPublish?: boolean;
  allowDuplicateNoOp?: boolean;
  client: Pick<GitHubClient, 'getCommit'>;
  fetchLiveIdentity: LiveIdentityFetcher;
}

const RACE_WINDOW_NOTE = 'Final verification proves candidate identity equals current GitHub main across Statistics, Studio and Remodeling immediately prior to Wrangler upload; commits landing during the external Cloudflare Pages upload remain an unavoidable non-atomic window.';

function parseCandidateBuildInfo(value: unknown): { ok: true; identity: PublishedIdentity } | { ok: false; error: string } {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return { ok: false, error: 'dist/build-info.json must be a JSON object' };
  const obj = value as Record<string, unknown>;
  if (obj.schema_version !== BUILD_INFO_SCHEMA) return { ok: false, error: `Unexpected build-info schema_version: ${String(obj.schema_version)}` };
  if (typeof obj.statistics_commit !== 'string' || !SHA_RE.test(obj.statistics_commit)) return { ok: false, error: `Invalid build-info statistics_commit: ${String(obj.statistics_commit)}` };
  if (typeof obj.rules_version !== 'string' || !obj.rules_version.trim()) return { ok: false, error: `Invalid build-info rules_version: ${String(obj.rules_version)}` };
  if (typeof obj.semantic_digest !== 'string' || !SHA256_HEX_RE.test(obj.semantic_digest)) return { ok: false, error: `Invalid build-info semantic_digest: ${String(obj.semantic_digest)}` };
  const sources = obj.sources;
  if (!sources || typeof sources !== 'object' || Array.isArray(sources)) return { ok: false, error: 'Missing build-info sources object' };
  const srcObj = sources as Record<string, unknown>;
  if (typeof srcObj.production !== 'string' || !SHA_RE.test(srcObj.production)) return { ok: false, error: `Invalid build-info sources.production: ${String(srcObj.production)}` };
  if (typeof srcObj.remodeling !== 'string' || !SHA_RE.test(srcObj.remodeling)) return { ok: false, error: `Invalid build-info sources.remodeling: ${String(srcObj.remodeling)}` };
  return {
    ok: true,
    identity: {
      statistics_commit: obj.statistics_commit,
      production_sha: srcObj.production,
      remodeling_sha: srcObj.remodeling,
      rules_version: obj.rules_version,
      semantic_digest: obj.semantic_digest,
    },
  };
}

interface ParsedManifest {
  production_sha: string;
  remodeling_sha: string;
  rules_version: string;
  semantic_digest: string;
  files: Array<{ path: string; bytes: number; sha256: string }>;
}

function parseCandidateManifest(value: unknown): { ok: true; manifest: ParsedManifest } | { ok: false; error: string } {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return { ok: false, error: 'artifacts/manifest.json must be a JSON object' };
  const obj = value as Record<string, unknown>;
  if (obj.schema_version !== MANIFEST_SCHEMA) return { ok: false, error: `Unexpected manifest schema_version: ${String(obj.schema_version)}` };
  if (typeof obj.rules_version !== 'string' || !obj.rules_version.trim()) return { ok: false, error: `Invalid manifest rules_version: ${String(obj.rules_version)}` };
  if (typeof obj.semantic_digest !== 'string' || !SHA256_HEX_RE.test(obj.semantic_digest)) return { ok: false, error: `Invalid manifest semantic_digest: ${String(obj.semantic_digest)}` };
  const sources = obj.sources;
  if (!sources || typeof sources !== 'object' || Array.isArray(sources)) return { ok: false, error: 'Missing manifest sources object' };
  const srcObj = sources as Record<string, unknown>;
  const prod = (srcObj.production && typeof srcObj.production === 'object' ? (srcObj.production as Record<string, unknown>).commit_sha : null);
  const draft = (srcObj.remodeling && typeof srcObj.remodeling === 'object' ? (srcObj.remodeling as Record<string, unknown>).commit_sha : null);
  if (typeof prod !== 'string' || !SHA_RE.test(prod)) return { ok: false, error: `Invalid manifest sources.production.commit_sha: ${String(prod)}` };
  if (typeof draft !== 'string' || !SHA_RE.test(draft)) return { ok: false, error: `Invalid manifest sources.remodeling.commit_sha: ${String(draft)}` };
  const files: Array<{ path: string; bytes: number; sha256: string }> = [];
  if (Array.isArray(obj.files)) {
    for (const raw of obj.files) {
      if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return { ok: false, error: 'Malformed entry in manifest.files' };
      const f = raw as Record<string, unknown>;
      if (typeof f.path !== 'string' || !f.path || f.path.includes('..') || path.isAbsolute(f.path)) return { ok: false, error: `Unsafe path in manifest.files: ${String(f.path)}` };
      if (typeof f.bytes !== 'number' || !Number.isInteger(f.bytes) || f.bytes < 0) return { ok: false, error: `Invalid byte length for ${f.path}` };
      if (typeof f.sha256 !== 'string' || !SHA256_HEX_RE.test(f.sha256)) return { ok: false, error: `Invalid sha256 for ${f.path}` };
      files.push({ path: f.path, bytes: f.bytes, sha256: f.sha256 });
    }
  }
  return { ok: true, manifest: { production_sha: prod, remodeling_sha: draft, rules_version: obj.rules_version, semantic_digest: obj.semantic_digest, files } };
}

/**
 * RS-AUTO-INTEGRITY-009 Phase C.0 — final fail-closed publication eligibility gate.
 *
 * Runs inside the serialized `statistics-production` lock, after artifact download, environment
 * approval and Cloudflare target isolation, immediately before Wrangler deployment.
 * Never allows historical pinned sources to bypass current upstream main checks.
 */
export async function verifyPublishEligibility(opts: VerifyPublishEligibilityOptions): Promise<PublishEligibilityResult> {
  const expectedRules = opts.rulesVersion ?? RULES_VERSION;
  const base: Omit<PublishEligibilityResult, 'status' | 'eligible' | 'exit_code' | 'reason'> = {
    schema_version: FRESHNESS_SCHEMA,
    mode: 'verify_publish_eligible',
    already_published: false,
    target: { pages_project: opts.pagesProject, site_url: opts.siteUrl },
    candidate: { statistics_commit: null, production_sha: null, remodeling_sha: null, rules_version: null, semantic_digest: null },
    current_main: { statistics_commit: null, production_sha: null, remodeling_sha: null },
    live: null,
    advanced_repos: [],
    mismatches: [],
    checked_manifest_files: 0,
    live_error: null,
    github_error: null,
    race_window_note: RACE_WINDOW_NOTE,
  };

  // 1. Target isolation check (never weakens guard-pages-target.ts; enforces exact project and canonical origin).
  let siteOrigin: string;
  try {
    assertStatisticsTarget(opts.pagesProject, opts.siteUrl);
    siteOrigin = parseSiteOrigin(opts.siteUrl);
    if (opts.pagesProject !== STATISTICS_PAGES_PROJECT) throw new Error(`Unauthorized Pages project: ${opts.pagesProject}`);
  } catch (err) {
    return { ...base, status: 'TARGET_NOT_AUTHORIZED', eligible: false, exit_code: 1, reason: err instanceof Error ? err.message : String(err) };
  }

  // 2. Validate expected SHA and downloaded dist/build-info.json.
  if (!SHA_RE.test(opts.expectedStatisticsSha)) {
    return { ...base, status: 'BUILD_IDENTITY_INVALID', eligible: false, exit_code: 1, reason: `expectedStatisticsSha must be 40 lowercase hex characters, got "${opts.expectedStatisticsSha}"` };
  }
  const parsedBuild = parseCandidateBuildInfo(opts.buildInfo);
  if (!parsedBuild.ok) {
    return { ...base, status: 'BUILD_IDENTITY_INVALID', eligible: false, exit_code: 1, reason: parsedBuild.error };
  }
  const cand = parsedBuild.identity;
  base.candidate = {
    statistics_commit: cand.statistics_commit,
    production_sha: cand.production_sha,
    remodeling_sha: cand.remodeling_sha,
    rules_version: cand.rules_version,
    semantic_digest: cand.semantic_digest,
  };
  if (cand.statistics_commit !== opts.expectedStatisticsSha) {
    return {
      ...base,
      status: 'BUILD_IDENTITY_INVALID',
      eligible: false,
      exit_code: 1,
      mismatches: ['expected_statistics_sha'],
      reason: `Downloaded dist/build-info.json statistics_commit (${cand.statistics_commit}) does not match expected commit (${opts.expectedStatisticsSha}).`,
    };
  }

  // 3. Validate downloaded artifacts/manifest.json parity with dist/build-info.json and optional on-disk checksums.
  const parsedManifest = parseCandidateManifest(opts.manifest);
  if (!parsedManifest.ok) {
    return { ...base, status: 'ARTIFACT_IDENTITY_MISMATCH', eligible: false, exit_code: 1, mismatches: ['manifest_schema'], reason: parsedManifest.error };
  }
  const m = parsedManifest.manifest;
  const mismatches: string[] = [];
  if (m.production_sha !== cand.production_sha) mismatches.push('production_sha');
  if (m.remodeling_sha !== cand.remodeling_sha) mismatches.push('remodeling_sha');
  if (m.rules_version !== cand.rules_version || m.rules_version !== expectedRules) mismatches.push('rules_version');
  if (m.semantic_digest !== cand.semantic_digest) mismatches.push('semantic_digest');
  if (opts.artifactsDir) {
    if (m.files.length === 0) mismatches.push('manifest_files_empty');
    for (const entry of m.files) {
      const fullPath = path.resolve(opts.artifactsDir, entry.path);
      const rootDir = path.resolve(opts.artifactsDir);
      if (!fullPath.startsWith(`${rootDir}${path.sep}`)) {
        mismatches.push(`file_path_escape:${entry.path}`);
        continue;
      }
      if (!fs.existsSync(fullPath)) {
        mismatches.push(`file_missing:${entry.path}`);
        continue;
      }
      const bytes = fs.readFileSync(fullPath);
      const actualSha = createHash('sha256').update(bytes).digest('hex');
      if (bytes.byteLength !== entry.bytes || actualSha !== entry.sha256) {
        mismatches.push(`file_checksum:${entry.path}`);
      } else {
        base.checked_manifest_files++;
      }
    }
  }
  if (mismatches.length > 0) {
    return {
      ...base,
      status: 'ARTIFACT_IDENTITY_MISMATCH',
      eligible: false,
      exit_code: 1,
      mismatches,
      reason: `Downloaded candidate manifest and build identity disagree (${mismatches.join(', ')}).`,
    };
  }

  // 4. Resolve current GitHub main heads for ALL THREE repositories right before upload (no historical bypass).
  let currentStats: string;
  let currentProd: string;
  let currentDraft: string;
  try {
    const [sCommit, pCommit, dCommit] = await Promise.all([
      opts.client.getCommit(STATISTICS_REPOSITORY.owner, STATISTICS_REPOSITORY.repo, 'main'),
      opts.client.getCommit(SOURCE_REPOSITORIES.production.owner, SOURCE_REPOSITORIES.production.repo, 'main'),
      opts.client.getCommit(SOURCE_REPOSITORIES.remodeling.owner, SOURCE_REPOSITORIES.remodeling.repo, 'main'),
    ]);
    for (const [label, sha] of [['statistics', sCommit.sha], ['production', pCommit.sha], ['remodeling', dCommit.sha]] as const) {
      if (!SHA_RE.test(sha)) throw new Error(`GitHub returned invalid ${label} main SHA: ${sha}`);
    }
    currentStats = sCommit.sha;
    currentProd = pCommit.sha;
    currentDraft = dCommit.sha;
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return {
      ...base,
      status: 'GITHUB_API_ERROR',
      eligible: false,
      exit_code: 1,
      github_error: message,
      reason: `Failed to verify current GitHub main across Statistics, Studio and Remodeling before deployment: ${message}`,
    };
  }
  base.current_main = { statistics_commit: currentStats, production_sha: currentProd, remodeling_sha: currentDraft };

  const advanced: Array<'statistics' | 'production' | 'remodeling'> = [];
  if (currentStats !== cand.statistics_commit) advanced.push('statistics');
  if (currentProd !== cand.production_sha) advanced.push('production');
  if (currentDraft !== cand.remodeling_sha) advanced.push('remodeling');
  base.advanced_repos = advanced;

  if (advanced.includes('statistics')) {
    return {
      ...base,
      status: 'STALE_STATISTICS_MAIN_BLOCKED',
      eligible: false,
      exit_code: 1,
      reason: `STALE_STATISTICS_MAIN_BLOCKED: Reltroner/reltroner-statistics@main (${currentStats.slice(0, 12)}) differs from candidate (${cand.statistics_commit.slice(0, 12)}).`,
    };
  }
  if (advanced.length > 0) {
    return {
      ...base,
      status: 'STALE_SOURCE_PAIR_BLOCKED',
      eligible: false,
      exit_code: 1,
      reason: `STALE_SOURCE_PAIR_BLOCKED: candidate source identities do not equal current upstream main on: ${advanced.join(', ')}. Historical pinned sources are not eligible for production publication.`,
    };
  }

  // 5. Re-read live published identity under the production lock to prevent duplicate publication.
  const liveRead = await opts.fetchLiveIdentity(siteOrigin);
  if (!liveRead.ok) {
    base.live_error = liveRead.error;
    if (!opts.allowRecoveryPublish) {
      return {
        ...base,
        status: liveRead.kind,
        eligible: false,
        exit_code: 1,
        reason: `Fail-closed: live site identity unavailable or malformed before publication (${liveRead.kind}): ${liveRead.error}. Explicit manual recovery is required to proceed without live identity.`,
      };
    }
  } else {
    base.live = liveRead.identity;
    const changed = compareIdentity(liveRead.identity, cand);
    if (changed.length === 0 && liveRead.identity.semantic_digest === cand.semantic_digest) {
      return {
        ...base,
        status: 'DUPLICATE_RELEASE_ALREADY_PUBLISHED',
        eligible: false,
        already_published: true,
        exit_code: opts.allowDuplicateNoOp ? 0 : 1,
        reason: `DUPLICATE_RELEASE_ALREADY_PUBLISHED: ${siteOrigin} already serves this exact 4-tuple identity and semantic digest (${cand.statistics_commit.slice(0, 12)} / ${cand.production_sha.slice(0, 12)} / ${cand.remodeling_sha.slice(0, 12)} / ${cand.rules_version}).`,
      };
    }

    // 5b. Phase D.5: if this candidate embeds a BASELINE_VERIFIED lifecycle comparison, verify that
    //     the live deployment did not advance past that baseline while the candidate was being built.
    //     BASELINE_UNAVAILABLE never blocks ordinary valid publication.
    if (opts.artifactsDir) {
      const lcPath = path.join(opts.artifactsDir, 'lifecycle.json');
      if (fs.existsSync(lcPath)) {
        let lcRaw: unknown;
        try {
          lcRaw = JSON.parse(fs.readFileSync(lcPath, 'utf8'));
        } catch (err) {
          return {
            ...base,
            status: 'ARTIFACT_IDENTITY_MISMATCH',
            eligible: false,
            exit_code: 1,
            mismatches: ['lifecycle_malformed'],
            reason: `Malformed candidate lifecycle.json: ${err instanceof Error ? err.message : String(err)}`,
          };
        }
        const lcParsed = FindingLifecycleArtifactSchema.safeParse(lcRaw);
        if (!lcParsed.success) {
          return {
            ...base,
            status: 'ARTIFACT_IDENTITY_MISMATCH',
            eligible: false,
            exit_code: 1,
            mismatches: ['lifecycle_schema'],
            reason: `Candidate lifecycle.json failed schema validation: ${lcParsed.error.issues[0]?.message ?? 'invalid schema'}`,
          };
        }
        const staleness = checkLifecycleBaselineStaleness(lcParsed.data, liveRead.identity, { requireLiveProvenance: true });
        if (staleness.stale) {
          return {
            ...base,
            status: 'LIFECYCLE_BASELINE_STALE',
            eligible: false,
            exit_code: 1,
            mismatches: staleness.changed_fields,
            reason: staleness.reason,
          };
        }
      }
    }
  }

  return {
    ...base,
    status: 'ELIGIBLE_FOR_PUBLICATION',
    eligible: true,
    exit_code: 0,
    reason: base.live_error
      ? `ELIGIBLE_FOR_PUBLICATION (explicit manual recovery): candidate matches current Statistics, Studio and Remodeling main; live identity check bypassed by explicit recovery (${base.live_error}).`
      : 'ELIGIBLE_FOR_PUBLICATION: candidate manifest, build-info and all three current GitHub main heads agree and differ from live production.',
  };
}

export function formatGitHubOutputs(result: FreshnessResult, autoPublishEnabled?: string | undefined): string {
  const safe = (v: string) => v.replace(/[\r\n]+/g, ' ').trim();
  const lines = [
    `should_build=${result.should_build ? 'true' : 'false'}`,
    `status=${safe(result.status)}`,
    `auto_publish_authorized=${isAutoPublishEnabled(autoPublishEnabled) ? 'true' : 'false'}`,
    `production_sha=${safe(result.candidate.production_sha ?? '')}`,
    `remodeling_sha=${safe(result.candidate.remodeling_sha ?? '')}`,
    `production_pinned=${result.candidate.production_pinned ? 'true' : 'false'}`,
    `remodeling_pinned=${result.candidate.remodeling_pinned ? 'true' : 'false'}`,
    `changed_fields=${safe(result.changed_fields.join(','))}`,
    `reason=${safe(result.reason)}`,
  ];
  return `${lines.join('\n')}\n`;
}

export function formatPublishEligibilityOutputs(result: PublishEligibilityResult): string {
  const safe = (v: string) => v.replace(/[\r\n]+/g, ' ').trim();
  const shouldDeploy = result.eligible && result.status === 'ELIGIBLE_FOR_PUBLICATION';
  const lines = [
    `should_deploy=${shouldDeploy ? 'true' : 'false'}`,
    `eligible=${result.eligible ? 'true' : 'false'}`,
    `already_published=${result.already_published ? 'true' : 'false'}`,
    `status=${safe(result.status)}`,
    `reason=${safe(result.reason)}`,
  ];
  return `${lines.join('\n')}\n`;
}

export function formatDuplicateNoOpSummary(result: PublishEligibilityResult): string {
  const lines = [
    `### Statistics publication — ${result.status} (no-op)`,
    `- site_url: ${result.target.site_url}`,
    `- pages_project: ${result.target.pages_project}`,
    `- statistics_commit: ${result.candidate.statistics_commit ?? 'unknown'}`,
    `- production: ${result.candidate.production_sha ?? 'unknown'}`,
    `- remodeling: ${result.candidate.remodeling_sha ?? 'unknown'}`,
    `- rules_version: ${result.candidate.rules_version ?? 'unknown'}`,
    `- semantic_digest: ${result.candidate.semantic_digest ?? 'unknown'}`,
    `- reason: ${result.reason}`,
    '- Wrangler deployment and post-deploy verification were skipped because live production already serves this exact verified identity.',
  ];
  return `${lines.join('\n')}\n`;
}
