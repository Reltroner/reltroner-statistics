/**
 * RS-AUTO-INTEGRITY-009 Phase E.3 (Slice 13.1) — Autonomous Read-Only Receipt,
 * Deployed-Analysis, and Studio PR Evidence Retrieval Helpers.
 *
 * Strictly GET-only read-only GitHub API retrieval:
 *  - Reuses Phase D.5 `retrieveVerifiedLiveBaseline` & `loadVerifiedBaselineFromDir`
 *    anchored to live `https://statistics.reltroner.com/build-info.json`.
 *  - Retrieves retained `.github/workflows/write-back.yml` receipt artifacts from
 *    trusted `main` runs ONLY (rejects PR runs, non-main branches, untrusted paths,
 *    tampered digests, or mismatched run/SHA bindings).
 *  - Fetches read-only PR details, changed file paths, and `compare/{merge}...{prod}`
 *    ancestry inclusion from `Reltroner/reltroner-studio` when actionable PRs exist.
 *  - Never forwards Authorization headers across 302 redirects to external blob URLs.
 *  - Zero write endpoints, zero write credentials, zero source mutations.
 */
import fs from 'node:fs';
import path from 'node:path';
import { unzipSync } from 'fflate';
import { loadVerifiedBaselineFromDir } from '../../src/adapters/lifecycle-baseline.ts';
import {
  ArtifactManifestSchema,
  AuditSchema,
  FindingLifecycleArtifactSchema,
  PatchProposalArtifactSchema,
  RetainedWriteBackExecutionReceiptSchema,
} from '../../src/contracts/schemas.ts';
import type {
  ClosedLoopExpiredReceiptArtifact,
  ClosedLoopPullRequestSnapshot,
  ClosedLoopReceiptHistoryStatus,
} from '../../src/domain/closed-loop.ts';
import type { CreativeArtifact } from '../../src/domain/creative.ts';
import type { Audit } from '../../src/domain/finding.ts';
import type { FindingLifecycleArtifact } from '../../src/domain/lifecycle.ts';
import type { PatchProposalArtifact } from '../../src/domain/patch-proposal.ts';
import { SHA_RE } from '../../src/domain/source.ts';
import { WRITE_BACK_GOVERNANCE_POLICY, WRITE_BACK_TRUSTED_WORKFLOW_PATH } from '../../src/domain/write-back.ts';
import {
  verifyWriteBackReceiptDigest,
  type ClosedLoopAnalysisManifestRef,
  type ClosedLoopBuildInfoRef,
  type RetainedWriteBackReceiptLike,
  type VerifiedWriteBackReceiptEnvelope,
} from '../../src/engine/creative-intelligence/closed-loop.ts';
import { sha256Hex } from '../../src/engine/git-objects.ts';
import {
  createGitHubActionsArtifactReader,
  retrieveVerifiedLiveBaseline,
  type ActionsArtifactSummary,
  type ActionsRunSummary,
  type GitHubActionsArtifactReader,
} from './live-baseline.ts';
import {
  STATISTICS_REPOSITORY,
  createLiveIdentityFetcher,
  parseLiveBuildInfo,
  type LiveIdentityFetcher,
} from './source-freshness.ts';

const ALLOWED_WRITE_BACK_EVENTS = new Set(['workflow_dispatch', 'schedule', 'push']);

export interface WriteBackRunSummary extends ActionsRunSummary {
  event?: string;
}

export interface RetainedReceiptActionsReader {
  listWriteBackMainRuns(maxRuns: number): Promise<WriteBackRunSummary[]>;
  listArtifactsForRun(runId: number): Promise<ActionsArtifactSummary[]>;
  downloadArtifactZip(artifactId: number): Promise<Uint8Array>;
}

export interface StudioReadOnlyPrEvidenceReader {
  getPullRequestEvidence(params: {
    prNumber: number;
    targetPath: string | null;
    analyzedProductionSha: string | null;
  }): Promise<ClosedLoopPullRequestSnapshot | null>;
}

export interface RetrievedRetainedReceiptsResult {
  status: ClosedLoopReceiptHistoryStatus;
  envelopes: VerifiedWriteBackReceiptEnvelope[];
  runs_inspected: number;
  artifacts_inspected: number;
  expired_artifacts: ClosedLoopExpiredReceiptArtifact[];
  detail: string;
}

export interface LoadedVerifiedAnalysisBundle {
  ok: boolean;
  deployment_provenance: 'LIVE_PRODUCTION_DEPLOYED_BASELINE' | 'LOCAL_VERIFIED_ARTIFACTS' | 'UNAVAILABLE';
  statistics_commit: string | null;
  verified_deployment_run_id: number | null;
  verified_artifact_id: number | null;
  manifest_sha256: string | null;
  manifest: ClosedLoopAnalysisManifestRef | null;
  build_info: ClosedLoopBuildInfoRef | null;
  audit: Audit | null;
  creative: CreativeArtifact | null;
  lifecycle: FindingLifecycleArtifact | null;
  patch_proposals: PatchProposalArtifact | null;
  detail: string;
}

function githubReadHeaders(token: string | undefined): Record<string, string> {
  return {
    Accept: 'application/vnd.github+json',
    'X-GitHub-Api-Version': '2022-11-28',
    'User-Agent': 'reltroner-statistics-closed-loop-reconciler',
    ...(token ? { Authorization: `Bearer ${token}` } : {}),
  };
}

/**
 * Strictly read-only GitHub Actions reader for retained write-back receipts on `main`.
 */
export function createRetainedReceiptActionsReader(
  token: string | undefined,
  fetchImpl: typeof fetch = fetch,
): RetainedReceiptActionsReader {
  const repo = `${STATISTICS_REPOSITORY.owner}/${STATISTICS_REPOSITORY.repo}`;
  const getJson = async <T>(url: string): Promise<T> => {
    const res = await fetchImpl(url, { headers: githubReadHeaders(token) });
    if (!res.ok) {
      const body = (await res.text().catch(() => '')).slice(0, 200);
      throw new Error(`GitHub Actions API ${res.status} on ${url}: ${body || res.statusText}`);
    }
    return (await res.json()) as T;
  };

  return {
    async listWriteBackMainRuns(maxRuns: number): Promise<WriteBackRunSummary[]> {
      const runs: WriteBackRunSummary[] = [];
      const perPage = Math.min(30, Math.max(1, maxRuns));
      let page = 1;
      while (runs.length < maxRuns && page <= 5) {
        const url = `https://api.github.com/repos/${repo}/actions/workflows/write-back.yml/runs?branch=main&per_page=${perPage}&page=${page}`;
        const data = await getJson<{ workflow_runs?: WriteBackRunSummary[] }>(url);
        const batch = Array.isArray(data.workflow_runs) ? data.workflow_runs : [];
        runs.push(...batch);
        if (batch.length < perPage) break;
        page += 1;
      }
      return runs.slice(0, maxRuns);
    },
    async listArtifactsForRun(runId: number): Promise<ActionsArtifactSummary[]> {
      const url = `https://api.github.com/repos/${repo}/actions/runs/${runId}/artifacts?per_page=30`;
      const data = await getJson<{ artifacts?: ActionsArtifactSummary[] }>(url);
      return Array.isArray(data.artifacts) ? data.artifacts : [];
    },
    async downloadArtifactZip(artifactId: number): Promise<Uint8Array> {
      const url = `https://api.github.com/repos/${repo}/actions/artifacts/${artifactId}/zip`;
      const res = await fetchImpl(url, { headers: githubReadHeaders(token), redirect: 'manual' });
      if (res.status >= 300 && res.status < 400) {
        const loc = res.headers.get('location');
        if (!loc) throw new Error(`Artifact ${artifactId} redirect missing Location header`);
        // Never send GitHub Authorization header to pre-signed blob URL
        const blobRes = await fetchImpl(loc, { headers: { 'User-Agent': 'reltroner-statistics-closed-loop-reconciler' } });
        if (!blobRes.ok) throw new Error(`Artifact ${artifactId} blob download failed with HTTP ${blobRes.status}`);
        return new Uint8Array(await blobRes.arrayBuffer());
      }
      if (!res.ok) {
        throw new Error(`Artifact ${artifactId} download failed with HTTP ${res.status}`);
      }
      return new Uint8Array(await res.arrayBuffer());
    },
  };
}

/**
 * Autonomously retrieve and cryptographically verify retained `.github/workflows/write-back.yml`
 * receipt artifacts from trusted `main` workflow runs.
 */
export async function retrieveRetainedWriteBackReceipts(opts: {
  reader: RetainedReceiptActionsReader;
  maxRuns?: number;
}): Promise<RetrievedRetainedReceiptsResult> {
  const maxRuns = Math.max(1, Math.min(50, opts.maxRuns ?? 20));
  let allRuns: WriteBackRunSummary[];
  try {
    allRuns = await opts.reader.listWriteBackMainRuns(maxRuns);
  } catch (err) {
    return {
      status: 'HISTORY_UNAVAILABLE',
      envelopes: [],
      runs_inspected: 0,
      artifacts_inspected: 0,
      expired_artifacts: [],
      detail: `Failed to list retained write-back.yml runs on main: ${err instanceof Error ? err.message : String(err)}`,
    };
  }

  const trustedRuns = allRuns.filter((r) =>
    r.path === WRITE_BACK_TRUSTED_WORKFLOW_PATH
    && r.head_branch === 'main'
    && r.status === 'completed'
    && (!r.event || ALLOWED_WRITE_BACK_EVENTS.has(r.event))
    && SHA_RE.test(r.head_sha),
  );

  if (trustedRuns.length === 0) {
    return {
      status: 'VERIFIED_EMPTY_HISTORY',
      envelopes: [],
      runs_inspected: 0,
      artifacts_inspected: 0,
      expired_artifacts: [],
      detail: 'Verified read-only GitHub Actions query found 0 completed trusted main runs of .github/workflows/write-back.yml.',
    };
  }

  const envelopes: VerifiedWriteBackReceiptEnvelope[] = [];
  const expiredArtifacts: ClosedLoopExpiredReceiptArtifact[] = [];
  const errors: string[] = [];
  let artifactsInspected = 0;

  for (const run of trustedRuns) {
    let arts: ActionsArtifactSummary[];
    try {
      arts = await opts.reader.listArtifactsForRun(run.id);
    } catch (err) {
      errors.push(`run ${run.id}: artifacts query failed (${err instanceof Error ? err.message : String(err)})`);
      continue;
    }

    const expectedExec = `write-back-execution-receipt-${run.id}`;
    const expectedVerify = `write-back-verify-receipt-${run.id}`;
    const matchedArts = arts.filter((a) => a.name === expectedExec || a.name === expectedVerify);

    for (const art of matchedArts) {
      artifactsInspected += 1;
      const artifactKind = art.name === expectedExec ? 'EXECUTION_RECEIPT' : 'VERIFY_RECEIPT';
      if (art.expired) {
        expiredArtifacts.push({
          run_id: run.id,
          artifact_id: art.id,
          name: art.name,
          expires_at: art.expires_at,
        });
        continue;
      }

      let zipBytes: Uint8Array;
      try {
        zipBytes = await opts.reader.downloadArtifactZip(art.id);
      } catch (err) {
        errors.push(`run ${run.id} artifact ${art.id}: download failed (${err instanceof Error ? err.message : String(err)})`);
        continue;
      }

      let entries: Record<string, Uint8Array>;
      try {
        entries = unzipSync(zipBytes, {
          filter: (f) => f.name === 'write-back-receipt.json' || f.name.endsWith('/write-back-receipt.json'),
        });
      } catch (err) {
        errors.push(`run ${run.id} artifact ${art.id}: unzip failed (${err instanceof Error ? err.message : String(err)})`);
        continue;
      }

      const receiptEntryKey = Object.keys(entries)[0];
      const receiptBytes = receiptEntryKey ? entries[receiptEntryKey] : undefined;
      if (!receiptBytes) {
        errors.push(`run ${run.id} artifact ${art.id}: missing write-back-receipt.json inside zip`);
        continue;
      }

      let parsedRaw: unknown;
      try {
        parsedRaw = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(receiptBytes));
      } catch {
        errors.push(`run ${run.id} artifact ${art.id}: invalid UTF-8 JSON in write-back-receipt.json`);
        continue;
      }

      const schemaRes = RetainedWriteBackExecutionReceiptSchema.safeParse(parsedRaw);
      if (!schemaRes.success) {
        errors.push(`run ${run.id} artifact ${art.id}: schema validation failed (${schemaRes.error.issues[0]?.message ?? 'invalid'})`);
        continue;
      }
      const receipt = schemaRes.data as RetainedWriteBackReceiptLike;

      // Bind receipt run_id and trusted_statistics_main_sha strictly to this GitHub Actions run!
      const expectedRunId = `gh-wb-${run.id}`;
      if (receipt.run_id !== expectedRunId) {
        errors.push(`run ${run.id} artifact ${art.id}: receipt run_id "${receipt.run_id}" != expected "${expectedRunId}"`);
        continue;
      }
      if (receipt.provenance.trusted_statistics_main_sha !== run.head_sha) {
        errors.push(`run ${run.id} artifact ${art.id}: receipt trusted_statistics_main_sha disagrees with run head_sha`);
        continue;
      }

      const digestOk = verifyWriteBackReceiptDigest(receipt);
      envelopes.push({
        receipt,
        provenance: {
          source_kind: 'GITHUB_ACTIONS_RETAINED_ARTIFACT',
          workflow_run_id: run.id,
          workflow_path: run.path,
          workflow_head_branch: run.head_branch,
          workflow_head_sha: run.head_sha,
          artifact_id: art.id,
          artifact_name: art.name,
          artifact_kind: artifactKind,
          receipt_sha256: sha256Hex(receiptBytes),
          semantic_digest_verified: digestOk,
        },
      });
    }
  }

  if (envelopes.length === 0) {
    if (expiredArtifacts.length > 0 && errors.length === 0) {
      return {
        status: 'HISTORY_EXPIRED',
        envelopes: [],
        runs_inspected: trustedRuns.length,
        artifacts_inspected: artifactsInspected,
        expired_artifacts: expiredArtifacts,
        detail: `All ${expiredArtifacts.length} retained write-back receipt artifact(s) across ${trustedRuns.length} main run(s) have expired.`,
      };
    }
    if (errors.length > 0) {
      return {
        status: 'HISTORY_UNAVAILABLE',
        envelopes: [],
        runs_inspected: trustedRuns.length,
        artifacts_inspected: artifactsInspected,
        expired_artifacts: expiredArtifacts,
        detail: `Unable to verify retained write-back receipts: ${errors.slice(0, 3).join('; ')}`,
      };
    }
    return {
      status: 'VERIFIED_EMPTY_HISTORY',
      envelopes: [],
      runs_inspected: trustedRuns.length,
      artifacts_inspected: artifactsInspected,
      expired_artifacts: expiredArtifacts,
      detail: `Inspected ${trustedRuns.length} trusted main run(s); no retained receipt artifacts were present.`,
    };
  }

  if (errors.length > 0) {
    return {
      status: 'HISTORY_UNAVAILABLE',
      envelopes,
      runs_inspected: trustedRuns.length,
      artifacts_inspected: artifactsInspected,
      expired_artifacts: expiredArtifacts,
      detail: `Retrieved ${envelopes.length} verified receipt(s), but ${errors.length} artifact(s) failed provenance/retrieval (${errors[0]}).`,
    };
  }

  return {
    status: 'VERIFIED_RECEIPTS_RETRIEVED',
    envelopes,
    runs_inspected: trustedRuns.length,
    artifacts_inspected: artifactsInspected,
    expired_artifacts: expiredArtifacts,
    detail: `Retrieved and verified ${envelopes.length} retained receipt artifact(s) across ${trustedRuns.length} trusted main run(s)${expiredArtifacts.length > 0 ? ` (${expiredArtifacts.length} older artifact(s) expired)` : ''}.`,
  };
}

/**
 * Strictly GET-only read-only GitHub PR & merge-ancestry reader against `Reltroner/reltroner-studio`.
 */
export function createReadOnlyStudioPrEvidenceReader(
  token: string | undefined,
  fetchImpl: typeof fetch = fetch,
): StudioReadOnlyPrEvidenceReader {
  const repo = WRITE_BACK_GOVERNANCE_POLICY.authorized_repository;

  const getJson = async <T>(apiPath: string): Promise<T | null> => {
    const res = await fetchImpl(`https://api.github.com${apiPath}`, { headers: githubReadHeaders(token) });
    if (res.status === 404) return null;
    if (!res.ok) {
      const body = (await res.text().catch(() => '')).slice(0, 200);
      throw new Error(`GitHub PR read API ${res.status} on ${apiPath}: ${body || res.statusText}`);
    }
    return (await res.json()) as T;
  };

  return {
    async getPullRequestEvidence(params): Promise<ClosedLoopPullRequestSnapshot | null> {
      const pr = await getJson<{
        number: number;
        html_url: string;
        state: 'open' | 'closed';
        merged?: boolean;
        merge_commit_sha?: string | null;
        merged_at?: string | null;
        draft?: boolean;
        body?: string | null;
        user?: { login?: string; type?: string } | null;
        head: { ref: string; sha: string; repo?: { full_name?: string } | null };
        base: { ref: string };
      }>(`/repos/${repo}/pulls/${params.prNumber}`);
      if (!pr) return null;

      const files = await getJson<Array<{ filename: string; sha?: string }>>(
        `/repos/${repo}/pulls/${params.prNumber}/files?per_page=100`,
      );
      const changedPaths = Array.isArray(files) ? files.map((f) => f.filename) : undefined;
      const targetFileEntry = Array.isArray(files) && params.targetPath
        ? files.find((f) => f.filename === params.targetPath)
        : undefined;

      const merged = Boolean(pr.merged);
      const mergeSha = merged && pr.merge_commit_sha && SHA_RE.test(pr.merge_commit_sha)
        ? pr.merge_commit_sha
        : null;

      let mergeIncluded: boolean | null = null;
      if (mergeSha && params.analyzedProductionSha && SHA_RE.test(params.analyzedProductionSha)) {
        if (mergeSha === params.analyzedProductionSha) {
          mergeIncluded = true;
        } else {
          const cmp = await getJson<{ status?: string }>(
            `/repos/${repo}/compare/${mergeSha}...${params.analyzedProductionSha}`,
          ).catch(() => null);
          if (cmp?.status === 'identical' || cmp?.status === 'ahead') {
            mergeIncluded = true;
          } else if (cmp?.status === 'behind' || cmp?.status === 'diverged') {
            mergeIncluded = false;
          }
        }
      }

      const rawType = pr.user?.type;
      const authorType: ClosedLoopPullRequestSnapshot['author_type'] =
        rawType === 'Bot' || rawType === 'User' || rawType === 'Organization' ? rawType : 'Unknown';

      return {
        number: pr.number,
        url: pr.html_url,
        state: pr.state,
        merged,
        merged_commit_sha: mergeSha,
        merged_at: pr.merged_at ?? null,
        draft: Boolean(pr.draft),
        head_ref: pr.head.ref,
        base_ref: pr.base.ref,
        author_login: pr.user?.login ?? '',
        author_type: authorType,
        head_repo_full_name: pr.head.repo?.full_name ?? '',
        body: pr.body ?? '',
        changed_paths: changedPaths,
        target_file_blob_sha: targetFileEntry?.sha && SHA_RE.test(targetFileEntry.sha) ? targetFileEntry.sha : null,
        merge_commit_included_in_analyzed_production: mergeIncluded,
      };
    },
  };
}

/**
 * Load and checksum/parity-verify an extracted analysis directory (`manifest.json`, `audit.json`,
 * `creative.json`, `lifecycle.json`, `patch-proposals.json`, optional `build-info.json`).
 */
export function loadVerifiedAnalysisBundleFromDir(
  dir: string,
  opts: { requireProductionBaseline: boolean },
): LoadedVerifiedAnalysisBundle {
  const emptyFail = (detail: string): LoadedVerifiedAnalysisBundle => ({
    ok: false,
    deployment_provenance: 'UNAVAILABLE',
    statistics_commit: null,
    verified_deployment_run_id: null,
    verified_artifact_id: null,
    manifest_sha256: null,
    manifest: null,
    build_info: null,
    audit: null,
    creative: null,
    lifecycle: null,
    patch_proposals: null,
    detail,
  });

  const baseRes = loadVerifiedBaselineFromDir(dir, {
    requireProductionBaseline: opts.requireProductionBaseline,
  });
  if (!baseRes.ok) return emptyFail(baseRes.reason);

  const manifestRaw = JSON.parse(fs.readFileSync(path.join(dir, 'manifest.json'), 'utf8'));
  const manifest = ArtifactManifestSchema.parse(manifestRaw);

  const readManifestChecked = (rel: string): { ok: true; text: string } | { ok: false; detail: string } => {
    const entry = manifest.files.find((f) => f.path === rel);
    if (!entry) return { ok: false, detail: `manifest.json does not declare ${rel}.` };
    const full = path.join(dir, rel);
    if (!fs.existsSync(full)) return { ok: false, detail: `Missing verified artifact ${rel} in ${dir}.` };
    const bytes = fs.readFileSync(full);
    if (bytes.byteLength !== entry.bytes || sha256Hex(bytes) !== entry.sha256) {
      return { ok: false, detail: `Manifest SHA-256/byte checksum mismatch for ${rel}.` };
    }
    return { ok: true, text: bytes.toString('utf8') };
  };

  const auditChecked = readManifestChecked('audit.json');
  if (!auditChecked.ok) return emptyFail(auditChecked.detail);
  const fullAudit = AuditSchema.parse(JSON.parse(auditChecked.text)) as Audit;

  const lcChecked = readManifestChecked('lifecycle.json');
  if (!lcChecked.ok) return emptyFail(lcChecked.detail);
  const lifecycle = FindingLifecycleArtifactSchema.parse(JSON.parse(lcChecked.text)) as FindingLifecycleArtifact;

  const ppChecked = readManifestChecked('patch-proposals.json');
  if (!ppChecked.ok) return emptyFail(ppChecked.detail);
  const patchProposals = PatchProposalArtifactSchema.parse(JSON.parse(ppChecked.text)) as PatchProposalArtifact;

  let buildInfo: ClosedLoopBuildInfoRef | null = null;
  const biPath = path.join(dir, 'build-info.json');
  if (fs.existsSync(biPath)) {
    const parsedBi = parseLiveBuildInfo(fs.readFileSync(biPath, 'utf8'));
    if (!parsedBi.ok) return emptyFail(`Malformed build-info.json: ${parsedBi.error}`);
    buildInfo = parsedBi.identity;
  }

  return {
    ok: true,
    deployment_provenance: baseRes.baseline.provenance === 'LIVE_PRODUCTION_DEPLOYED_BASELINE'
      ? 'LIVE_PRODUCTION_DEPLOYED_BASELINE'
      : 'LOCAL_VERIFIED_ARTIFACTS',
    statistics_commit: baseRes.baseline.statistics_commit,
    verified_deployment_run_id: baseRes.baseline.verified_deployment_run_id ?? null,
    verified_artifact_id: baseRes.baseline.verified_artifact_id ?? null,
    manifest_sha256: baseRes.baseline.manifest_sha256,
    manifest: {
      rules_version: manifest.rules_version,
      semantic_digest: manifest.semantic_digest,
      sources: {
        production: { commit_sha: manifest.sources.production.commit_sha },
        remodeling: { commit_sha: manifest.sources.remodeling.commit_sha },
      },
    },
    build_info: buildInfo,
    audit: fullAudit,
    creative: baseRes.baseline.creative,
    lifecycle,
    patch_proposals: patchProposals,
    detail: `Verified checksum & cross-file parity for ${baseRes.baseline.provenance} analysis bundle.`,
  };
}

/**
 * Retrieve the currently live deployed Statistics analysis bundle via Phase D.5
 * `retrieveVerifiedLiveBaseline` and verify `lifecycle.json` + `patch-proposals.json` parity.
 */
export async function retrieveVerifiedDeployedAnalysisBundle(opts: {
  siteUrl: string;
  cacheDir: string;
  token?: string;
  fetchLiveIdentity?: LiveIdentityFetcher;
  actionsReader?: GitHubActionsArtifactReader;
}): Promise<LoadedVerifiedAnalysisBundle> {
  const retrieved = await retrieveVerifiedLiveBaseline({
    siteUrl: opts.siteUrl,
    outDir: opts.cacheDir,
    fetchLiveIdentity: opts.fetchLiveIdentity ?? createLiveIdentityFetcher(),
    actionsReader: opts.actionsReader ?? createGitHubActionsArtifactReader(opts.token),
  });
  if (retrieved.status !== 'BASELINE_RETRIEVED' || !retrieved.baseline_dir) {
    return {
      ok: false,
      deployment_provenance: 'UNAVAILABLE',
      statistics_commit: retrieved.live_identity?.statistics_commit ?? null,
      verified_deployment_run_id: null,
      verified_artifact_id: null,
      manifest_sha256: null,
      manifest: null,
      build_info: retrieved.live_identity,
      audit: null,
      creative: null,
      lifecycle: null,
      patch_proposals: null,
      detail: `Verified deployed analysis bundle unavailable (${retrieved.status}): ${retrieved.reason}`,
    };
  }
  return loadVerifiedAnalysisBundleFromDir(retrieved.baseline_dir, { requireProductionBaseline: true });
}
