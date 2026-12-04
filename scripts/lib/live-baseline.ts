/**
 * RS-AUTO-INTEGRITY-009 Phase D.5 (§4) — Autonomous Verified Production Baseline Retrieval.
 *
 * Retrieves the retained GitHub Actions artifact associated with the currently live
 * https://statistics.reltroner.com deployment (anchored to live build-info.json), verifies:
 *  1. Workflow run is on `main` at exact `live.statistics_commit` from `ci.yml` or `release.yml`.
 *  2. The run's actual Cloudflare Pages deployment job (`Publish verified main SHA to Statistics custom domain`
 *     or `Publish to Cloudflare Pages`) completed with `conclusion === 'success'` (NEVER selects PR runs,
 *     build-only candidates, or arbitrary latest builds).
 *  3. The archive's `dist/build-info.json` matches all 5 live identity fields (`statistics_commit`,
 *     `production_sha`, `remodeling_sha`, `rules_version`, `semantic_digest`).
 *  4. Extracted `artifacts/` passes `loadVerifiedBaselineFromDir(..., { requireProductionBaseline: true })`
 *     (manifest SHA-256 checksums, Zod schemas, cross-file parity, and verified provenance metadata).
 *
 * On expiration, unavailability, missing permission, or verification failure, cleans up and degrades
 * cleanly to `BASELINE_EXPIRED` or `BASELINE_UNAVAILABLE` so ordinary valid analysis builds are NEVER blocked.
 */
import fs from 'node:fs';
import path from 'node:path';
import { unzipSync } from 'fflate';
import {
  loadVerifiedBaselineFromDir,
  type VerifiedBaselineProvenanceMetadata,
} from '../../src/adapters/lifecycle-baseline.ts';
import { sha256Hex } from '../../src/engine/git-objects.ts';
import {
  STATISTICS_REPOSITORY,
  parseLiveBuildInfo,
  parseSiteOrigin,
  type LiveIdentityFetcher,
  type PublishedIdentity,
} from './source-freshness.ts';

export const LIVE_BASELINE_RETRIEVAL_SCHEMA = 'reltroner-live-baseline-retrieval.v1' as const;

export const DEPLOYMENT_JOB_BY_WORKFLOW: Readonly<Record<string, string>> = Object.freeze({
  '.github/workflows/ci.yml': 'Publish verified main SHA to Statistics custom domain',
  '.github/workflows/release.yml': 'Publish to Cloudflare Pages',
});

const ALLOWED_ARCHIVE_FILES = new Set([
  'artifacts/manifest.json',
  'artifacts/creative.json',
  'artifacts/audit.json',
  'artifacts/lifecycle.json',
  'artifacts/patch-proposals.json',
  'dist/build-info.json',
]);

export interface ActionsRunSummary {
  id: number;
  path: string;
  head_branch: string | null;
  head_sha: string;
  status: string;
  conclusion: string | null;
  created_at: string;
}

export interface ActionsJobSummary {
  id: number;
  name: string;
  status: string;
  conclusion: string | null;
}

export interface ActionsArtifactSummary {
  id: number;
  name: string;
  expired: boolean;
  expires_at: string | null;
  size_in_bytes: number;
}

export interface GitHubActionsArtifactReader {
  listMainRunsForSha(headSha: string): Promise<ActionsRunSummary[]>;
  listJobsForRun(runId: number): Promise<ActionsJobSummary[]>;
  listArtifactsForRun(runId: number): Promise<ActionsArtifactSummary[]>;
  downloadArtifactZip(artifactId: number): Promise<Uint8Array>;
}

export type LiveBaselineRetrievalStatus =
  | 'BASELINE_RETRIEVED'
  | 'BASELINE_EXPIRED'
  | 'BASELINE_UNAVAILABLE';

export interface LiveBaselineRetrievalResult {
  schema_version: typeof LIVE_BASELINE_RETRIEVAL_SCHEMA;
  status: LiveBaselineRetrievalStatus;
  baseline_dir: string | null;
  reason: string;
  live_identity: PublishedIdentity | null;
  provenance: VerifiedBaselineProvenanceMetadata | null;
  expired_artifact: { run_id: number; artifact_id: number; name: string; expires_at: string | null } | null;
}

/**
 * Default read-only GitHub Actions REST API reader using `GITHUB_TOKEN` (`actions: read`).
 * Never forwards Authorization headers across 302 redirects to external blob storage.
 */
export function createGitHubActionsArtifactReader(token: string | undefined): GitHubActionsArtifactReader {
  const repo = `${STATISTICS_REPOSITORY.owner}/${STATISTICS_REPOSITORY.repo}`;
  const baseHeaders = (): Record<string, string> => ({
    Accept: 'application/vnd.github+json',
    'X-GitHub-Api-Version': '2022-11-28',
    'User-Agent': 'reltroner-statistics-baseline-retriever',
    ...(token ? { Authorization: `Bearer ${token}` } : {}),
  });

  const getJson = async <T>(url: string): Promise<T> => {
    const res = await fetch(url, { headers: baseHeaders() });
    if (!res.ok) {
      const body = (await res.text().catch(() => '')).slice(0, 200);
      throw new Error(`GitHub Actions API ${res.status} on ${url}: ${body || res.statusText}`);
    }
    return (await res.json()) as T;
  };

  return {
    async listMainRunsForSha(headSha: string): Promise<ActionsRunSummary[]> {
      const url = `https://api.github.com/repos/${repo}/actions/runs?branch=main&head_sha=${encodeURIComponent(headSha)}&status=success&per_page=30`;
      const data = await getJson<{ workflow_runs?: ActionsRunSummary[] }>(url);
      return Array.isArray(data.workflow_runs) ? data.workflow_runs : [];
    },
    async listJobsForRun(runId: number): Promise<ActionsJobSummary[]> {
      const url = `https://api.github.com/repos/${repo}/actions/runs/${runId}/jobs?per_page=30`;
      const data = await getJson<{ jobs?: ActionsJobSummary[] }>(url);
      return Array.isArray(data.jobs) ? data.jobs : [];
    },
    async listArtifactsForRun(runId: number): Promise<ActionsArtifactSummary[]> {
      const url = `https://api.github.com/repos/${repo}/actions/runs/${runId}/artifacts?per_page=30`;
      const data = await getJson<{ artifacts?: ActionsArtifactSummary[] }>(url);
      return Array.isArray(data.artifacts) ? data.artifacts : [];
    },
    async downloadArtifactZip(artifactId: number): Promise<Uint8Array> {
      const url = `https://api.github.com/repos/${repo}/actions/artifacts/${artifactId}/zip`;
      const res = await fetch(url, { headers: baseHeaders(), redirect: 'manual' });
      if (res.status >= 300 && res.status < 400) {
        const loc = res.headers.get('location');
        if (!loc) throw new Error(`Artifact ${artifactId} redirect missing Location header`);
        // Do NOT send GitHub Authorization header to pre-signed blob URL
        const blobRes = await fetch(loc, { headers: { 'User-Agent': 'reltroner-statistics-baseline-retriever' } });
        if (!blobRes.ok) throw new Error(`Artifact ${artifactId} blob download failed with HTTP ${blobRes.status}`);
        return new Uint8Array(await blobRes.arrayBuffer());
      }
      if (!res.ok) {
        throw new Error(`Artifact ${artifactId} download failed with HTTP ${res.status} (verify repository-local read-only actions: read permission)`);
      }
      return new Uint8Array(await res.arrayBuffer());
    },
  };
}

function expectedArtifactNameForRun(run: ActionsRunSummary, liveCommit: string): string | null {
  if (run.path === '.github/workflows/ci.yml') return `site-${liveCommit}`;
  if (run.path === '.github/workflows/release.yml') return `analysis-release-${run.id}`;
  return null;
}

export async function retrieveVerifiedLiveBaseline(opts: {
  siteUrl: string;
  outDir: string;
  fetchLiveIdentity: LiveIdentityFetcher;
  actionsReader: GitHubActionsArtifactReader;
}): Promise<LiveBaselineRetrievalResult> {
  let siteOrigin: string;
  try {
    siteOrigin = parseSiteOrigin(opts.siteUrl);
  } catch (err) {
    return {
      schema_version: LIVE_BASELINE_RETRIEVAL_SCHEMA,
      status: 'BASELINE_UNAVAILABLE',
      baseline_dir: null,
      reason: `Invalid siteUrl: ${err instanceof Error ? err.message : String(err)}`,
      live_identity: null,
      provenance: null,
      expired_artifact: null,
    };
  }

  const liveRead = await opts.fetchLiveIdentity(siteOrigin);
  if (!liveRead.ok) {
    return {
      schema_version: LIVE_BASELINE_RETRIEVAL_SCHEMA,
      status: 'BASELINE_UNAVAILABLE',
      baseline_dir: null,
      reason: `Live published build-info.json unavailable or malformed (${liveRead.kind}): ${liveRead.error}`,
      live_identity: null,
      provenance: null,
      expired_artifact: null,
    };
  }
  const live = liveRead.identity;

  let runs: ActionsRunSummary[];
  try {
    runs = await opts.actionsReader.listMainRunsForSha(live.statistics_commit);
  } catch (err) {
    return {
      schema_version: LIVE_BASELINE_RETRIEVAL_SCHEMA,
      status: 'BASELINE_UNAVAILABLE',
      baseline_dir: null,
      reason: `Unable to list verified deployment runs for ${live.statistics_commit.slice(0, 12)}: ${err instanceof Error ? err.message : String(err)}`,
      live_identity: live,
      provenance: null,
      expired_artifact: null,
    };
  }

  const eligibleRuns = runs
    .filter((r) =>
      r.head_branch === 'main'
      && r.head_sha === live.statistics_commit
      && r.conclusion === 'success'
      && Object.prototype.hasOwnProperty.call(DEPLOYMENT_JOB_BY_WORKFLOW, r.path),
    )
    .sort((a, b) => (a.created_at < b.created_at ? 1 : a.created_at > b.created_at ? -1 : b.id - a.id));

  let expiredMatch: LiveBaselineRetrievalResult['expired_artifact'] = null;
  const diagnostics: string[] = [];

  for (const run of eligibleRuns) {
    const requiredJobName = DEPLOYMENT_JOB_BY_WORKFLOW[run.path]!;
    let jobs: ActionsJobSummary[];
    try {
      jobs = await opts.actionsReader.listJobsForRun(run.id);
    } catch (err) {
      diagnostics.push(`run ${run.id}: jobs lookup failed (${err instanceof Error ? err.message : String(err)})`);
      continue;
    }

    const deployJob = jobs.find(
      (j) => j.name === requiredJobName && j.status === 'completed' && j.conclusion === 'success',
    );
    if (!deployJob) {
      diagnostics.push(`run ${run.id}: deployment job "${requiredJobName}" did not succeed (build-only or skipped)`);
      continue;
    }

    const expectedName = expectedArtifactNameForRun(run, live.statistics_commit);
    if (!expectedName) continue;

    let artifacts: ActionsArtifactSummary[];
    try {
      artifacts = await opts.actionsReader.listArtifactsForRun(run.id);
    } catch (err) {
      diagnostics.push(`run ${run.id}: artifacts lookup failed (${err instanceof Error ? err.message : String(err)})`);
      continue;
    }

    const art = artifacts.find((a) => a.name === expectedName);
    if (!art) {
      diagnostics.push(`run ${run.id}: expected artifact "${expectedName}" not found`);
      continue;
    }
    if (art.expired) {
      if (!expiredMatch) {
        expiredMatch = { run_id: run.id, artifact_id: art.id, name: art.name, expires_at: art.expires_at };
      }
      diagnostics.push(`run ${run.id}: artifact "${art.name}" (${art.id}) expired at ${art.expires_at ?? 'unknown'}`);
      continue;
    }

    let zipBytes: Uint8Array;
    try {
      zipBytes = await opts.actionsReader.downloadArtifactZip(art.id);
    } catch (err) {
      diagnostics.push(`run ${run.id}: artifact "${art.name}" (${art.id}) download failed (${err instanceof Error ? err.message : String(err)})`);
      continue;
    }

    let entries: Record<string, Uint8Array>;
    try {
      entries = unzipSync(zipBytes, {
        filter: (file) => ALLOWED_ARCHIVE_FILES.has(file.name),
      });
    } catch (err) {
      diagnostics.push(`run ${run.id}: artifact "${art.name}" (${art.id}) unzip failed (${err instanceof Error ? err.message : String(err)})`);
      continue;
    }

    const buildInfoBytes = entries['dist/build-info.json'];
    const manifestBytes = entries['artifacts/manifest.json'];
    const creativeBytes = entries['artifacts/creative.json'];
    const auditBytes = entries['artifacts/audit.json'];
    if (!buildInfoBytes || !manifestBytes || !creativeBytes || !auditBytes) {
      diagnostics.push(`run ${run.id}: artifact "${art.name}" missing required baseline files (need dist/build-info.json + artifacts/{manifest,creative,audit}.json)`);
      continue;
    }

    const parsedBi = parseLiveBuildInfo(new TextDecoder().decode(buildInfoBytes));
    if (!parsedBi.ok) {
      diagnostics.push(`run ${run.id}: archive dist/build-info.json malformed (${parsedBi.error})`);
      continue;
    }
    const bi = parsedBi.identity;
    if (
      bi.statistics_commit !== live.statistics_commit
      || bi.production_sha !== live.production_sha
      || bi.remodeling_sha !== live.remodeling_sha
      || bi.rules_version !== live.rules_version
      || bi.semantic_digest !== live.semantic_digest
    ) {
      diagnostics.push(`run ${run.id}: archive dist/build-info.json does not match live identity (${bi.production_sha.slice(0, 12)}/${bi.remodeling_sha.slice(0, 12)}/${bi.semantic_digest.slice(0, 12)})`);
      continue;
    }

    // Write verified extracted files into outDir cleanly
    fs.rmSync(opts.outDir, { recursive: true, force: true });
    fs.mkdirSync(opts.outDir, { recursive: true });
    fs.writeFileSync(path.join(opts.outDir, 'manifest.json'), manifestBytes);
    fs.writeFileSync(path.join(opts.outDir, 'creative.json'), creativeBytes);
    fs.writeFileSync(path.join(opts.outDir, 'audit.json'), auditBytes);
    fs.writeFileSync(path.join(opts.outDir, 'build-info.json'), buildInfoBytes);
    const lifecycleBytes = entries['artifacts/lifecycle.json'];
    if (lifecycleBytes) {
      fs.writeFileSync(path.join(opts.outDir, 'lifecycle.json'), lifecycleBytes);
    }
    const patchProposalsBytes = entries['artifacts/patch-proposals.json'];
    if (patchProposalsBytes) {
      fs.writeFileSync(path.join(opts.outDir, 'patch-proposals.json'), patchProposalsBytes);
    }

    const manifestSha = sha256Hex(Buffer.from(manifestBytes));
    const provenance: VerifiedBaselineProvenanceMetadata = {
      schema_version: 'reltroner-baseline-provenance.v1',
      provenance: 'LIVE_PRODUCTION_DEPLOYED_BASELINE',
      live_site_url: siteOrigin,
      verified_deployment_run_id: run.id,
      verified_deployment_job: deployJob.name,
      verified_artifact_id: art.id,
      verified_artifact_name: art.name,
      statistics_commit: live.statistics_commit,
      production_sha: live.production_sha,
      remodeling_sha: live.remodeling_sha,
      rules_version: live.rules_version,
      semantic_digest: live.semantic_digest,
      manifest_sha256: manifestSha,
    };
    fs.writeFileSync(
      path.join(opts.outDir, 'baseline-provenance.json'),
      `${JSON.stringify(provenance, null, 2)}\n`,
      'utf8',
    );

    const verified = loadVerifiedBaselineFromDir(opts.outDir, { requireProductionBaseline: true });
    if (!verified.ok) {
      fs.rmSync(opts.outDir, { recursive: true, force: true });
      diagnostics.push(`run ${run.id}: extracted baseline failed strict verification (${verified.reason})`);
      continue;
    }

    return {
      schema_version: LIVE_BASELINE_RETRIEVAL_SCHEMA,
      status: 'BASELINE_RETRIEVED',
      baseline_dir: opts.outDir,
      reason: `Retrieved and verified live production baseline from ${run.path} run ${run.id} (job "${deployJob.name}", artifact "${art.name}" #${art.id}).`,
      live_identity: live,
      provenance,
      expired_artifact: null,
    };
  }

  fs.rmSync(opts.outDir, { recursive: true, force: true });

  if (expiredMatch) {
    return {
      schema_version: LIVE_BASELINE_RETRIEVAL_SCHEMA,
      status: 'BASELINE_EXPIRED',
      baseline_dir: null,
      reason: `Verified deployment artifact "${expiredMatch.name}" (#${expiredMatch.artifact_id}, run ${expiredMatch.run_id}) for live commit ${live.statistics_commit.slice(0, 12)} has expired (${expiredMatch.expires_at ?? 'retention window elapsed'}).`,
      live_identity: live,
      provenance: null,
      expired_artifact: expiredMatch,
    };
  }

  return {
    schema_version: LIVE_BASELINE_RETRIEVAL_SCHEMA,
    status: 'BASELINE_UNAVAILABLE',
    baseline_dir: null,
    reason: diagnostics.length > 0
      ? `No verifiable non-expired deployment artifact matched live ${live.statistics_commit.slice(0, 12)}: ${diagnostics.slice(0, 3).join('; ')}`
      : `No verified main deployment workflow run found for live statistics_commit ${live.statistics_commit.slice(0, 12)}.`,
    live_identity: live,
    provenance: null,
    expired_artifact: null,
  };
}

export function formatBaselineRetrievalOutputs(result: LiveBaselineRetrievalResult): string {
  const safe = (v: string) => v.replace(/[\r\n]+/g, ' ').trim();
  const lines = [
    `status=${safe(result.status)}`,
    `baseline_dir=${safe(result.baseline_dir ?? '')}`,
    `reason=${safe(result.reason)}`,
    `run_id=${result.provenance ? String(result.provenance.verified_deployment_run_id) : ''}`,
    `artifact_id=${result.provenance ? String(result.provenance.verified_artifact_id) : ''}`,
    `artifact_name=${safe(result.provenance?.verified_artifact_name ?? '')}`,
  ];
  return `${lines.join('\n')}\n`;
}
