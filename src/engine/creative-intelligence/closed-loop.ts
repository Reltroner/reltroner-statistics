/**
 * RS-AUTO-INTEGRITY-009 Phase E.3 (Slice 13.1) — Read-Only Closed-Loop Reconciliation Engine.
 *
 * Pure TypeScript (depends only on domain/ and engine/; zero filesystem/network I/O,
 * zero credentials, zero source writes, zero PR mutations).
 *
 * Correlates verified Phase E.2 write-back execution receipts with read-only GitHub PR & merge
 * evidence, verified deployed Phase D.5 lifecycle transitions, current creative invariant
 * evaluations, and current Phase E.1 deterministic patch proposals to verify whether a
 * creator-reviewed correction genuinely resolved the discrepancy or whether analysis is pending,
 * resolution failed, coverage was lost, partial failure occurred, or a verified resolution reopened.
 */
import {
  CLOSED_LOOP_POLICY_VERSION,
  CLOSED_LOOP_SCHEMA,
  type ClosedLoopDeploymentProvenance,
  type ClosedLoopExpiredReceiptArtifact,
  type ClosedLoopOverallStatus,
  type ClosedLoopPullRequestSnapshot,
  type ClosedLoopReceiptHistoryStatus,
  type ClosedLoopReceiptHistorySummary,
  type ClosedLoopReconciliationMode,
  type ClosedLoopRecord,
  type ClosedLoopRecordStatus,
  type ClosedLoopVerificationArtifact,
  type RetainedReceiptProvenance,
} from '../../domain/closed-loop.ts';
import type { CreativeArtifact } from '../../domain/creative.ts';
import type { Audit } from '../../domain/finding.ts';
import type { FindingLifecycleArtifact, InvariantEvaluationStatus } from '../../domain/lifecycle.ts';
import type { PatchProposalArtifact } from '../../domain/patch-proposal.ts';
import { SHA_RE } from '../../domain/source.ts';
import type { WriteBackDisposition, WriteBackExecutionReceipt } from '../../domain/write-back.ts';
import { canonicalJson, codeUnitCompare } from '../canonical.ts';
import { sanitizeDiagnosticText } from '../diagnostics.ts';
import { sha256Hex } from '../git-objects.ts';
import { isAuthenticBotOwnedPr, parseBotPrMetadata } from './write-back.ts';

const SHA256_RE = /^[0-9a-f]{64}$/;
const ZERO_SHA = '0'.repeat(40);

/**
 * Retained receipt shape supporting both historical `E2-1.1.0-RS-WB-GOV-001` receipts (pre-WB-G09)
 * and current `E2-1.2.0-RS-WB-GOV-001-WBG09` receipts.
 */
export type RetainedWriteBackReceiptLike = Omit<WriteBackExecutionReceipt, 'policy_version' | 'limits'> & {
  policy_version: string;
  limits: {
    max_prs_per_run: 1;
    prs_created_this_run: number;
    max_open_bot_prs_global?: 1;
    observed_open_bot_prs_global?: number | null;
    open_bot_pr_discovery_complete?: boolean | null;
    open_bot_pr_numbers?: number[];
  };
};

export interface VerifiedWriteBackReceiptEnvelope {
  receipt: RetainedWriteBackReceiptLike;
  provenance: RetainedReceiptProvenance;
}

export interface ClosedLoopAnalysisManifestRef {
  rules_version: string;
  semantic_digest: string;
  sources: {
    production: { commit_sha: string };
    remodeling: { commit_sha: string };
  };
}

export interface ClosedLoopBuildInfoRef {
  statistics_commit: string;
  production_sha: string;
  remodeling_sha: string;
  rules_version: string;
  semantic_digest: string;
}

export interface ClosedLoopAnalysisParityResult {
  verified: boolean;
  production_commit_sha: string | null;
  remodeling_commit_sha: string | null;
  statistics_commit: string | null;
  detail: string;
}

export interface ReconcileClosedLoopInput {
  generated_at: string;
  reconciliation_mode: ClosedLoopReconciliationMode;
  statistics_commit: string | null;
  /** Optional explicit production/remodeling SHAs; cross-checked against supplied artifacts, NEVER zero-SHA. */
  production_commit_sha?: string | null;
  remodeling_commit_sha?: string | null;
  deployment_provenance?: ClosedLoopDeploymentProvenance;
  verified_deployment_run_id?: number | null;
  verified_artifact_id?: number | null;
  manifest_sha256?: string | null;
  /** Verified receipt envelopes (preferred; retains artifact & digest provenance). */
  receipt_envelopes?: readonly VerifiedWriteBackReceiptEnvelope[];
  /** Legacy shorthand for synthetic tests; automatically wrapped with synthetic/local provenance. */
  write_back_receipts?: readonly RetainedWriteBackReceiptLike[];
  receipt_history?: {
    status: ClosedLoopReceiptHistoryStatus;
    runs_inspected: number;
    artifacts_inspected: number;
    expired_artifacts?: readonly ClosedLoopExpiredReceiptArtifact[];
    detail: string;
  };
  observed_pull_requests?: readonly ClosedLoopPullRequestSnapshot[];
  expected_bot_actor_login?: string | null;
  current_manifest?: ClosedLoopAnalysisManifestRef | null;
  current_build_info?: ClosedLoopBuildInfoRef | null;
  current_audit?: Audit | null;
  current_creative?: CreativeArtifact | null;
  current_lifecycle: FindingLifecycleArtifact | null;
  current_patch_proposals: PatchProposalArtifact | null;
}

const NON_ACTION_DISPOSITIONS = new Set<WriteBackDisposition>([
  'WRITE_BACK_DISABLED',
  'NO_ELIGIBLE_PROPOSALS',
  'CREDENTIAL_UNAVAILABLE',
  'POLICY_REJECTED',
  'VERIFICATION_FAILED',
  'PROPOSAL_STALE',
  'GLOBAL_OPEN_PR_LIMIT_REACHED',
]);

function isValidCommitSha(sha: string | null | undefined): sha is string {
  return typeof sha === 'string' && SHA_RE.test(sha) && sha !== ZERO_SHA;
}

/**
 * Independently verify the canonical `semantic_digest` of a retained write-back receipt.
 * Catches any forged or tampered receipt fields across both E2-1.1.0 and E2-1.2.0 formats.
 */
export function verifyWriteBackReceiptDigest(receipt: RetainedWriteBackReceiptLike): boolean {
  if (!receipt || typeof receipt.semantic_digest !== 'string' || !SHA256_RE.test(receipt.semantic_digest)) {
    return false;
  }
  const { executed_at: _ea, semantic_digest: claimed, ...core } = receipt;
  return sha256Hex(canonicalJson(core)) === claimed;
}

/**
 * Verify exact cross-file source identity and digest parity across manifest, build-info,
 * audit, creative, lifecycle, and patch-proposals artifacts. Fails closed on any disagreement
 * or misleading zero-SHA fallback.
 */
export function verifyClosedLoopAnalysisParity(input: {
  statistics_commit: string | null;
  production_commit_sha?: string | null;
  remodeling_commit_sha?: string | null;
  current_manifest?: ClosedLoopAnalysisManifestRef | null;
  current_build_info?: ClosedLoopBuildInfoRef | null;
  current_audit?: Audit | null;
  current_creative?: CreativeArtifact | null;
  current_lifecycle: FindingLifecycleArtifact | null;
  current_patch_proposals: PatchProposalArtifact | null;
}): ClosedLoopAnalysisParityResult {
  const prodCandidates: Array<{ src: string; sha: string }> = [];
  const remodCandidates: Array<{ src: string; sha: string }> = [];
  const statsCandidates: Array<{ src: string; sha: string }> = [];

  const recordSha = (
    list: Array<{ src: string; sha: string }>,
    src: string,
    sha: string | null | undefined,
  ): string | null => {
    if (sha === null || sha === undefined) return null;
    if (!isValidCommitSha(sha)) {
      return `Invalid or placeholder zero-SHA in ${src} (${String(sha).slice(0, 12)}).`;
    }
    list.push({ src, sha });
    return null;
  };

  for (const err of [
    recordSha(prodCandidates, 'input.production_commit_sha', input.production_commit_sha),
    recordSha(remodCandidates, 'input.remodeling_commit_sha', input.remodeling_commit_sha),
    recordSha(statsCandidates, 'input.statistics_commit', input.statistics_commit),
    recordSha(prodCandidates, 'manifest.json', input.current_manifest?.sources.production.commit_sha),
    recordSha(remodCandidates, 'manifest.json', input.current_manifest?.sources.remodeling.commit_sha),
    recordSha(prodCandidates, 'build-info.json', input.current_build_info?.production_sha),
    recordSha(remodCandidates, 'build-info.json', input.current_build_info?.remodeling_sha),
    recordSha(statsCandidates, 'build-info.json', input.current_build_info?.statistics_commit),
    recordSha(prodCandidates, 'audit.json', input.current_audit?.sources.production.commit_sha),
    recordSha(remodCandidates, 'audit.json', input.current_audit?.sources.remodeling.commit_sha),
    recordSha(prodCandidates, 'creative.json', input.current_creative?.sources.production_commit_sha),
    recordSha(remodCandidates, 'creative.json', input.current_creative?.sources.remodeling_commit_sha),
    recordSha(prodCandidates, 'lifecycle.json', input.current_lifecycle?.current_snapshot.production_sha),
    recordSha(remodCandidates, 'lifecycle.json', input.current_lifecycle?.current_snapshot.remodeling_sha),
    recordSha(statsCandidates, 'lifecycle.json', input.current_lifecycle?.current_snapshot.statistics_commit),
    recordSha(prodCandidates, 'patch-proposals.json', input.current_patch_proposals?.sources.production_commit_sha),
    recordSha(remodCandidates, 'patch-proposals.json', input.current_patch_proposals?.sources.remodeling_commit_sha),
  ]) {
    if (err) {
      return { verified: false, production_commit_sha: null, remodeling_commit_sha: null, statistics_commit: null, detail: err };
    }
  }

  if (prodCandidates.length === 0 || remodCandidates.length === 0) {
    return {
      verified: false,
      production_commit_sha: null,
      remodeling_commit_sha: null,
      statistics_commit: statsCandidates[0]?.sha ?? null,
      detail: 'Pinned production or remodeling commit SHA is unavailable (refusing zero-SHA fallback).',
    };
  }

  const prodSha = prodCandidates[0]!.sha;
  const prodMismatch = prodCandidates.find((c) => c.sha !== prodSha);
  if (prodMismatch) {
    return {
      verified: false,
      production_commit_sha: null,
      remodeling_commit_sha: null,
      statistics_commit: null,
      detail: `Cross-file production_commit_sha mismatch: ${prodCandidates[0]!.src}=${prodSha.slice(0, 12)} vs ${prodMismatch.src}=${prodMismatch.sha.slice(0, 12)}.`,
    };
  }

  const remodSha = remodCandidates[0]!.sha;
  const remodMismatch = remodCandidates.find((c) => c.sha !== remodSha);
  if (remodMismatch) {
    return {
      verified: false,
      production_commit_sha: null,
      remodeling_commit_sha: null,
      statistics_commit: null,
      detail: `Cross-file remodeling_commit_sha mismatch: ${remodCandidates[0]!.src}=${remodSha.slice(0, 12)} vs ${remodMismatch.src}=${remodMismatch.sha.slice(0, 12)}.`,
    };
  }

  const statsSha = statsCandidates[0]?.sha ?? null;
  if (statsSha) {
    const statsMismatch = statsCandidates.find((c) => c.sha !== statsSha);
    if (statsMismatch) {
      return {
        verified: false,
        production_commit_sha: prodSha,
        remodeling_commit_sha: remodSha,
        statistics_commit: null,
        detail: `Cross-file statistics_commit mismatch: ${statsCandidates[0]!.src}=${statsSha.slice(0, 12)} vs ${statsMismatch.src}=${statsMismatch.sha.slice(0, 12)}.`,
      };
    }
  }

  // Verify semantic digests across sibling artifacts
  if (input.current_manifest && input.current_audit) {
    if (
      input.current_manifest.semantic_digest !== input.current_audit.semantic_digest
      || input.current_manifest.rules_version !== input.current_audit.rules_version
    ) {
      return {
        verified: false,
        production_commit_sha: prodSha,
        remodeling_commit_sha: remodSha,
        statistics_commit: statsSha,
        detail: 'manifest.json and audit.json disagree on semantic_digest or rules_version.',
      };
    }
  }
  if (input.current_build_info && input.current_manifest) {
    if (
      input.current_build_info.semantic_digest !== input.current_manifest.semantic_digest
      || input.current_build_info.rules_version !== input.current_manifest.rules_version
    ) {
      return {
        verified: false,
        production_commit_sha: prodSha,
        remodeling_commit_sha: remodSha,
        statistics_commit: statsSha,
        detail: 'build-info.json and manifest.json disagree on semantic_digest or rules_version.',
      };
    }
  }
  if (input.current_lifecycle && input.current_audit) {
    if (
      input.current_lifecycle.current_snapshot.audit_semantic_digest !== input.current_audit.semantic_digest
      || input.current_lifecycle.current_snapshot.p0r_rules_version !== input.current_audit.rules_version
    ) {
      return {
        verified: false,
        production_commit_sha: prodSha,
        remodeling_commit_sha: remodSha,
        statistics_commit: statsSha,
        detail: 'lifecycle.json disagrees with audit.json on audit_semantic_digest or p0r_rules_version.',
      };
    }
  }
  if (input.current_lifecycle && input.current_creative) {
    if (
      input.current_lifecycle.current_snapshot.creative_semantic_digest !== input.current_creative.semantic_digest
      || input.current_lifecycle.current_snapshot.creative_rules_version !== input.current_creative.rules_version
    ) {
      return {
        verified: false,
        production_commit_sha: prodSha,
        remodeling_commit_sha: remodSha,
        statistics_commit: statsSha,
        detail: 'lifecycle.json disagrees with creative.json on creative_semantic_digest or creative_rules_version.',
      };
    }
  }
  if (input.current_patch_proposals) {
    const { generated_at: _ga, semantic_digest: claimed, ...core } = input.current_patch_proposals;
    if (sha256Hex(canonicalJson(core)) !== claimed) {
      return {
        verified: false,
        production_commit_sha: prodSha,
        remodeling_commit_sha: remodSha,
        statistics_commit: statsSha,
        detail: 'patch-proposals.json semantic_digest failed independent recomputation.',
      };
    }
  }

  const missingCore: string[] = [];
  if (!input.current_lifecycle) missingCore.push('lifecycle.json');
  if (!input.current_patch_proposals) missingCore.push('patch-proposals.json');
  if (missingCore.length > 0) {
    return {
      verified: false,
      production_commit_sha: prodSha,
      remodeling_commit_sha: remodSha,
      statistics_commit: statsSha,
      detail: `Incomplete analysis set: missing ${missingCore.join(', ')}.`,
    };
  }

  return {
    verified: true,
    production_commit_sha: prodSha,
    remodeling_commit_sha: remodSha,
    statistics_commit: statsSha,
    detail: `Verified cross-file source SHA and digest parity (Studio=${prodSha.slice(0, 12)}, Remodeling=${remodSha.slice(0, 12)}).`,
  };
}

/**
 * Deterministically deduplicate repeated verified receipts:
 *  - Collapses identical `(run_id, semantic_digest)` duplicates.
 *  - When the same `run_id` has both a `VERIFY_RECEIPT` and an `EXECUTION_RECEIPT`, retains the
 *    authoritative `EXECUTION_RECEIPT` and increments `duplicates_deduplicated`.
 */
export function deduplicateWriteBackReceipts(
  envelopes: readonly VerifiedWriteBackReceiptEnvelope[],
): { deduplicated: VerifiedWriteBackReceiptEnvelope[]; duplicates_deduplicated: number } {
  const sorted = [...envelopes].sort((a, b) =>
    codeUnitCompare(
      `${a.receipt.run_id}|${a.provenance.artifact_kind}|${a.receipt.semantic_digest}|${a.provenance.artifact_id ?? 0}`,
      `${b.receipt.run_id}|${b.provenance.artifact_kind}|${b.receipt.semantic_digest}|${b.provenance.artifact_id ?? 0}`,
    ),
  );

  // Step 1: exact (run_id, semantic_digest) deduplication
  const byRunAndDigest = new Map<string, VerifiedWriteBackReceiptEnvelope>();
  let dropped = 0;
  for (const env of sorted) {
    const key = `${env.receipt.run_id}|${env.receipt.semantic_digest}`;
    const existing = byRunAndDigest.get(key);
    if (!existing) {
      byRunAndDigest.set(key, env);
    } else {
      dropped += 1;
      // Prefer EXECUTION_RECEIPT metadata if same digest appeared under both artifact kinds
      if (existing.provenance.artifact_kind !== 'EXECUTION_RECEIPT' && env.provenance.artifact_kind === 'EXECUTION_RECEIPT') {
        byRunAndDigest.set(key, env);
      }
    }
  }

  // Step 2: if a run_id has BOTH a verify-only receipt AND an execution receipt, retain the execution receipt
  const byRun = new Map<string, VerifiedWriteBackReceiptEnvelope[]>();
  for (const env of byRunAndDigest.values()) {
    const arr = byRun.get(env.receipt.run_id) ?? [];
    arr.push(env);
    byRun.set(env.receipt.run_id, arr);
  }

  const out: VerifiedWriteBackReceiptEnvelope[] = [];
  for (const group of byRun.values()) {
    const execs = group.filter((e) => e.provenance.artifact_kind === 'EXECUTION_RECEIPT');
    const verifies = group.filter((e) => e.provenance.artifact_kind === 'VERIFY_RECEIPT');
    if (execs.length > 0 && verifies.length > 0) {
      out.push(...execs);
      dropped += verifies.length;
    } else {
      out.push(...group);
    }
  }

  out.sort((a, b) =>
    codeUnitCompare(
      `${a.receipt.run_id}|${a.receipt.issue_id ?? ''}|${a.receipt.disposition}|${a.receipt.semantic_digest}`,
      `${b.receipt.run_id}|${b.receipt.issue_id ?? ''}|${b.receipt.disposition}|${b.receipt.semantic_digest}`,
    ),
  );
  return { deduplicated: out, duplicates_deduplicated: dropped };
}

function makeRecordId(runId: string, issueId: string | null, prNumber: number | null, digest: string): string {
  const h = sha256Hex(`${runId}|${issueId ?? 'none'}|${prNumber ?? 'none'}|${digest}`).slice(0, 12).toUpperCase();
  return `CLV-${h}`;
}

function isAuthenticSnapshotBotPr(
  pr: ClosedLoopPullRequestSnapshot,
  expectedBotActorLogin: string | null,
): boolean {
  return isAuthenticBotOwnedPr(
    {
      number: pr.number,
      url: pr.url,
      state: pr.state,
      draft: pr.draft,
      title: '',
      body: pr.body,
      head_ref: pr.head_ref,
      head_sha: pr.merged_commit_sha ?? '',
      base_ref: pr.base_ref,
      author_login: pr.author_login,
      author_type: pr.author_type,
      head_repo_full_name: pr.head_repo_full_name,
    },
    expectedBotActorLogin,
  );
}

function verifyPrLineage(
  receipt: RetainedWriteBackReceiptLike,
  pr: ClosedLoopPullRequestSnapshot,
  meta: ReturnType<typeof parseBotPrMetadata>,
  prAuthenticBotOwned: boolean,
): { ok: boolean; detail: string } {
  if (!prAuthenticBotOwned) return { ok: false, detail: 'PR failed authentic bot-actor ownership verification.' };
  if (!meta) return { ok: false, detail: 'PR body lacks parseable STATISTICS_WRITE_BACK_META lineage block.' };
  if (receipt.issue_id && meta.issue_id !== receipt.issue_id) {
    return { ok: false, detail: `PR metadata issue_id (${meta.issue_id}) disagrees with receipt (${receipt.issue_id}).` };
  }
  if (receipt.semantic_correction_id && meta.semantic_correction_id !== receipt.semantic_correction_id) {
    return { ok: false, detail: 'PR metadata semantic_correction_id disagrees with receipt.' };
  }
  if (receipt.plan_digest && meta.plan_digest && meta.plan_digest !== receipt.plan_digest) {
    return { ok: false, detail: 'PR metadata plan_digest disagrees with verified receipt plan_digest.' };
  }
  if (receipt.target_repository && pr.head_repo_full_name !== receipt.target_repository) {
    return { ok: false, detail: `PR head repository (${pr.head_repo_full_name}) disagrees with receipt (${receipt.target_repository}).` };
  }
  if (receipt.target_path && meta.target_path !== receipt.target_path) {
    return { ok: false, detail: `PR metadata target_path (${meta.target_path}) disagrees with receipt (${receipt.target_path}).` };
  }
  if (!meta.field_locator) {
    return { ok: false, detail: 'PR metadata lacks target field_locator.' };
  }
  if (receipt.expected_original_blob_sha && meta.expected_original_blob_sha !== receipt.expected_original_blob_sha) {
    return { ok: false, detail: 'PR metadata expected_original_blob_sha disagrees with receipt.' };
  }
  if (receipt.expected_patched_blob_sha && meta.expected_patched_blob_sha !== receipt.expected_patched_blob_sha) {
    return { ok: false, detail: 'PR metadata expected_patched_blob_sha disagrees with receipt.' };
  }
  if (!Array.isArray(pr.changed_paths) || !receipt.target_path || pr.changed_paths.length !== 1 || pr.changed_paths[0] !== receipt.target_path) {
    return {
      ok: false,
      detail: `PR changed files [${Array.isArray(pr.changed_paths) ? pr.changed_paths.join(', ') : 'unverified'}] do not match exact single-file target ${receipt.target_path ?? 'unknown'}.`,
    };
  }
  if (pr.target_file_blob_sha && receipt.expected_patched_blob_sha && pr.target_file_blob_sha !== receipt.expected_patched_blob_sha) {
    return {
      ok: false,
      detail: `PR merged file blob SHA (${pr.target_file_blob_sha.slice(0, 12)}) differs from expected patched blob (${receipt.expected_patched_blob_sha.slice(0, 12)}).`,
    };
  }
  return { ok: true, detail: 'Exact correction lineage verified.' };
}

/**
 * Deterministically reconcile verified Phase E.2 write-back receipts against verified current
 * deployed lifecycle, creative invariant evaluations, patch proposals, and read-only PR & merge
 * evidence without performing any source writes or PR mutations.
 */
export function reconcileClosedLoopVerification(
  input: ReconcileClosedLoopInput,
): ClosedLoopVerificationArtifact {
  const parity = verifyClosedLoopAnalysisParity({
    statistics_commit: input.statistics_commit,
    production_commit_sha: input.production_commit_sha,
    remodeling_commit_sha: input.remodeling_commit_sha,
    current_manifest: input.current_manifest,
    current_build_info: input.current_build_info,
    current_audit: input.current_audit,
    current_creative: input.current_creative,
    current_lifecycle: input.current_lifecycle,
    current_patch_proposals: input.current_patch_proposals,
  });

  const rawEnvelopes: VerifiedWriteBackReceiptEnvelope[] = input.receipt_envelopes
    ? [...input.receipt_envelopes]
    : (input.write_back_receipts ?? []).map((r) => ({
      receipt: r,
      provenance: {
        source_kind: input.reconciliation_mode === 'SYNTHETIC_FIXTURE_RECONCILIATION'
          ? 'SYNTHETIC_FIXTURE'
          : 'LOCAL_FILE',
        workflow_run_id: null,
        workflow_path: null,
        workflow_head_branch: null,
        workflow_head_sha: r.provenance.trusted_statistics_main_sha,
        artifact_id: null,
        artifact_name: null,
        artifact_kind: r.disposition === 'CREDENTIAL_UNAVAILABLE' ? 'VERIFY_RECEIPT' : 'EXECUTION_RECEIPT',
        receipt_sha256: null,
        semantic_digest_verified: verifyWriteBackReceiptDigest(r),
      },
    }));

  const { deduplicated, duplicates_deduplicated } = deduplicateWriteBackReceipts(rawEnvelopes);

  const defaultHistoryStatus: ClosedLoopReceiptHistoryStatus = deduplicated.length > 0
    ? 'VERIFIED_RECEIPTS_RETRIEVED'
    : 'VERIFIED_EMPTY_HISTORY';
  const receiptHistory: ClosedLoopReceiptHistorySummary = {
    status: input.receipt_history?.status ?? defaultHistoryStatus,
    runs_inspected: input.receipt_history?.runs_inspected ?? deduplicated.length,
    artifacts_inspected: input.receipt_history?.artifacts_inspected ?? rawEnvelopes.length,
    duplicates_deduplicated,
    expired_artifacts: [...(input.receipt_history?.expired_artifacts ?? [])],
    detail: sanitizeDiagnosticText(
      input.receipt_history?.detail ?? (
        deduplicated.length > 0
          ? `Inspected ${deduplicated.length} deduplicated receipt(s) (${duplicates_deduplicated} duplicate(s) collapsed).`
          : 'Verified empty write-back receipt history.'
      ),
      400,
    ),
  };

  const prsByNumber = new Map<number, ClosedLoopPullRequestSnapshot>();
  for (const pr of input.observed_pull_requests ?? []) {
    prsByNumber.set(pr.number, pr);
  }
  const expectedBotLogin = input.expected_bot_actor_login ?? null;
  const prodSha = parity.production_commit_sha;

  const records: ClosedLoopRecord[] = [];
  for (const envelope of deduplicated) {
    const receipt = envelope.receipt;
    const prov = envelope.provenance;
    const digestValid = prov.semantic_digest_verified && verifyWriteBackReceiptDigest(receipt);

    const issueId = receipt.issue_id;
    const branchName = receipt.remote_action.branch_name ?? null;
    const commitSha = receipt.remote_action.commit_sha ?? null;

    // Crucial WB-G09 distinction: for GLOBAL_OPEN_PR_LIMIT_REACHED, existing_pr_number is the BLOCKING
    // other bot PR — NEVER this run's created PR!
    const isGlobalCapDisposition = receipt.disposition === 'GLOBAL_OPEN_PR_LIMIT_REACHED';
    const blockingPrNumber = isGlobalCapDisposition
      ? (receipt.remote_action.existing_pr_number ?? receipt.limits.open_bot_pr_numbers?.[0] ?? null)
      : null;
    const prNumber = isGlobalCapDisposition
      ? receipt.remote_action.pr_number
      : (receipt.remote_action.pr_number ?? receipt.remote_action.existing_pr_number ?? null);
    const prUrl = isGlobalCapDisposition
      ? receipt.remote_action.pr_url
      : (receipt.remote_action.pr_url ?? receipt.remote_action.existing_pr_url ?? null);

    const lifecycleTransition = issueId && input.current_lifecycle
      ? input.current_lifecycle.transitions.find(
        (t) => t.current_issue_id === issueId || t.previous_issue_id === issueId,
      ) ?? null
      : null;

    const priorVerifiedResolutionPresent = Boolean(
      issueId && (
        lifecycleTransition?.reopening_status === 'VERIFIED_REOPENED'
        || input.current_lifecycle?.verified_resolution_history.some(
          (h) => h.issue_id === issueId && h.transition_basis === 'SOURCE_CORRECTION_VERIFIED',
        )
      ),
    );

    const currentProposalStillPresent = Boolean(
      issueId && input.current_patch_proposals?.proposals.some((p) => p.issue_id === issueId),
    );
    const activeFindingPresent = Boolean(
      issueId && input.current_creative?.audit_findings.some(
        (f) => f.issue_id === issueId && f.classification === 'VERIFIED_CONTRADICTION',
      ),
    );

    let status: ClosedLoopRecordStatus;
    let verifiedResolutionProven = false;
    let prAuthenticBotOwned = false;
    let lineageVerified = false;
    let fieldLocator: string | null = null;
    let mergedCommitSha: string | null = null;
    let mergeIncludedInProd: boolean | null = null;
    let targetInvariantStatus: InvariantEvaluationStatus | null = null;
    let explanation: string;
    let recommendedAction: string;

    if (!digestValid) {
      status = 'PARTIAL_OPERATION_UNRESOLVED';
      explanation = `Receipt ${receipt.run_id} failed independent semantic_digest verification; rejecting unverified receipt fail-closed.`;
      recommendedAction = 'Inspect the retained GitHub Actions artifact integrity before trusting this receipt.';
    } else if (
      isGlobalCapDisposition
      && (receipt.remote_action.branch_created || commitSha !== null)
    ) {
      // Section 4: WB-G09 halt AFTER a branch or commit was created MUST preserve partial-operation evidence!
      status = 'PARTIAL_OPERATION_UNRESOLVED';
      explanation = `WB-G09 global open-PR cap (blocking PR #${blockingPrNumber ?? 'unknown'}) halted run ${receipt.run_id} AFTER remote branch=${branchName ?? 'unknown'}${commitSha ? ` and commit=${commitSha.slice(0, 12)}` : ''} were created; partial remote state preserved for manual review.`;
      recommendedAction = 'Inspect the orphaned bot branch in Reltroner/reltroner-studio and remove it manually if no longer needed after reviewing the blocking open PR.';
    } else if (
      NON_ACTION_DISPOSITIONS.has(receipt.disposition)
      && !receipt.remote_action.branch_created
      && commitSha === null
      && prNumber === null
    ) {
      status = 'NO_WRITE_BACK_ACTIONS_TO_RECONCILE';
      explanation = isGlobalCapDisposition
        ? `Receipt ${receipt.run_id} halted pre-write under WB-G09 global cap (blocking open bot PR #${blockingPrNumber ?? 'unknown'}) with zero branches or commits created.`
        : `Receipt ${receipt.run_id} ended with ${receipt.disposition} and performed zero remote write-back actions.`;
      recommendedAction = isGlobalCapDisposition
        ? 'Review and resolve the blocking open bot PR in Reltroner/reltroner-studio before expecting new draft PRs.'
        : 'No reconciliation action required.';
    } else if (
      receipt.disposition === 'PARTIAL_OPERATION_REQUIRES_REVIEW'
      || (receipt.remote_action.branch_created && prNumber === null)
    ) {
      status = 'PARTIAL_OPERATION_UNRESOLVED';
      explanation = `Receipt ${receipt.run_id} recorded partial/unconfirmed remote state (${receipt.disposition}, branch=${branchName ?? 'unknown'}, commit=${commitSha?.slice(0, 12) ?? 'none'}); manual creator inspection required.`;
      recommendedAction = 'Inspect the bot branch in Reltroner/reltroner-studio manually, verify whether any partial commit landed, and remove the orphaned branch if unneeded.';
    } else {
      // Actionable receipt referencing a created or duplicate draft PR
      const pr = prNumber !== null ? (prsByNumber.get(prNumber) ?? null) : null;
      prAuthenticBotOwned = pr ? isAuthenticSnapshotBotPr(pr, expectedBotLogin) : false;
      const meta = pr ? parseBotPrMetadata(pr.body) : null;
      fieldLocator = meta?.field_locator ?? null;

      if (receipt.target_path && input.current_creative?.coverage?.invariant_evaluations) {
        const matchedInv = input.current_creative.coverage.invariant_evaluations.find(
          (ev) =>
            ev.side === 'production'
            && ev.path === receipt.target_path
            && (fieldLocator ? ev.locator === fieldLocator : true),
        );
        targetInvariantStatus = matchedInv?.status ?? null;
      }

      if (!pr) {
        if (priorVerifiedResolutionPresent && lifecycleTransition?.state === 'REOPENED') {
          status = 'REOPENED_REGRESSION';
          explanation = `Issue ${issueId ?? 'unknown'} transitioned to REOPENED after prior verified resolution while PR #${prNumber ?? 'unknown'} snapshot was unavailable.`;
          recommendedAction = 'Inspect Reltroner/reltroner-studio commit history and review why the previously resolved discrepancy recurred.';
        } else if (lifecycleTransition?.state === 'COVERAGE_LOST') {
          status = 'CLOSED_COVERAGE_LOST_UNVERIFIED';
          explanation = `PR #${prNumber ?? 'unknown'} state was unavailable and lifecycle reported COVERAGE_LOST for ${issueId ?? 'unknown'}; resolution cannot be claimed.`;
          recommendedAction = 'Restore extractor/document coverage before treating this discrepancy as resolved.';
        } else {
          status = 'PARTIAL_OPERATION_UNRESOLVED';
          explanation = `PR #${prNumber ?? 'unknown'} referenced by receipt ${receipt.run_id} could not be independently observed via read-only GitHub PR retrieval.`;
          recommendedAction = 'Re-run closed-loop reconciliation with read-only GitHub PR access to inspect PR status.';
        }
      } else if (!prAuthenticBotOwned) {
        status = 'PARTIAL_OPERATION_UNRESOLVED';
        explanation = `Observed PR #${pr.number} (${pr.head_ref}) failed authentic bot-actor ownership verification (author=${pr.author_login}, type=${pr.author_type}, head_repo=${pr.head_repo_full_name}).`;
        recommendedAction = 'Review PR ownership manually; never treat a non-bot or fork PR as an automated write-back correction.';
      } else {
        const lineage = verifyPrLineage(receipt, pr, meta, prAuthenticBotOwned);
        lineageVerified = lineage.ok;
        mergedCommitSha = pr.merged ? pr.merged_commit_sha : null;

        if (pr.state === 'closed' && !pr.merged) {
          status = 'STALE_OR_SUPERSEDED';
          explanation = `Bot draft PR #${pr.number} was closed without merging (superseded or declined by creator).`;
          recommendedAction = 'Confirm whether the creator intentionally declined or superseded the correction in Reltroner/reltroner-studio.';
        } else if (pr.state === 'open') {
          const baseAdvanced = Boolean(
            meta?.expected_base_commit_sha && prodSha && meta.expected_base_commit_sha !== prodSha,
          );
          const issueAlreadyResolved = lifecycleTransition?.state === 'RESOLVED_VERIFIED';
          if (baseAdvanced || receipt.remote_action.existing_pr_status === 'OPEN_STALE' || issueAlreadyResolved) {
            status = 'STALE_OR_SUPERSEDED';
            explanation = issueAlreadyResolved
              ? `Open bot draft PR #${pr.number} is superseded because ${issueId ?? 'unknown'} is already RESOLVED_VERIFIED on current Studio main.`
              : `Open bot draft PR #${pr.number} targets Studio base ${meta?.expected_base_commit_sha?.slice(0, 12) ?? 'unknown'}, behind current analyzed Studio main ${prodSha?.slice(0, 12) ?? 'unknown'}.`;
            recommendedAction = 'Close the stale draft PR manually after review; never auto-rebase or force-push.';
          } else {
            status = 'PENDING_CREATOR_REVIEW';
            explanation = `Authentic bot draft PR #${pr.number} (${pr.head_ref}) is open and current against analyzed Studio main ${prodSha?.slice(0, 12) ?? 'unknown'}, awaiting explicit creator review.`;
            recommendedAction = 'Creator reviews the draft PR diff and authoritative inputs, then approves/merges or closes manually.';
          }
        } else {
          // Closed and merged authentic bot PR (`pr.state === 'closed' && pr.merged === true`)
          mergeIncludedInProd = pr.merge_commit_included_in_analyzed_production !== undefined
            ? pr.merge_commit_included_in_analyzed_production
            : (
              mergedCommitSha && prodSha && mergedCommitSha === prodSha
                ? true
                : (meta?.expected_base_commit_sha && prodSha && meta.expected_base_commit_sha === prodSha ? false : null)
            );

          const discrepancyStillActive = Boolean(
            activeFindingPresent
            || currentProposalStillPresent
            || targetInvariantStatus === 'EXECUTED_FAIL'
            || lifecycleTransition?.state === 'REOPENED'
            || lifecycleTransition?.state === 'PERSISTENT'
            || lifecycleTransition?.state === 'CHANGED'
            || lifecycleTransition?.state === 'NEW',
          );

          if (!parity.verified || !prodSha) {
            status = 'CLOSED_COVERAGE_LOST_UNVERIFIED';
            explanation = `Bot PR #${pr.number} was merged, but current analysis cross-file parity could not be verified (${parity.detail}); resolution cannot be claimed.`;
            recommendedAction = 'Re-run closed-loop reconciliation against a parity-verified deployed Statistics analysis bundle.';
          } else if (mergeIncludedInProd === false) {
            status = 'MERGED_AWAITING_ANALYSIS';
            explanation = `Creator merged bot PR #${pr.number} (merge commit ${mergedCommitSha?.slice(0, 12) ?? 'unknown'}), which is not yet included in the currently analyzed Studio snapshot (${prodSha.slice(0, 12)}); awaiting next Statistics analysis cycle.`;
            recommendedAction = 'Wait for the next deployed Statistics analysis covering the merged Studio commit, then re-verify.';
          } else if (priorVerifiedResolutionPresent && discrepancyStillActive) {
            status = 'REOPENED_REGRESSION';
            explanation = `Issue ${issueId ?? 'unknown'} recurred after prior verified resolution (lifecycle=${lifecycleTransition?.state ?? 'none'}, invariant=${targetInvariantStatus ?? 'none'}, proposal_present=${currentProposalStillPresent}).`;
            recommendedAction = 'Investigate upstream source edits or generator drift causing this previously resolved discrepancy to recur.';
          } else if (discrepancyStillActive) {
            if (mergeIncludedInProd === true) {
              status = 'MERGED_NOT_RESOLVED';
              explanation = `Bot PR #${pr.number} was merged and included in analyzed Studio ${prodSha.slice(0, 12)}, yet discrepancy ${issueId ?? 'unknown'} still persists with no prior verified resolution (lifecycle=${lifecycleTransition?.state ?? 'none'}, invariant=${targetInvariantStatus ?? 'none'}, proposal_present=${currentProposalStillPresent}).`;
              recommendedAction = 'Inspect the merged Studio commit and authoritative inputs; the merged PR did not resolve the discrepancy.';
            } else {
              status = 'MERGED_AWAITING_ANALYSIS';
              explanation = `Bot PR #${pr.number} was merged, but inclusion of merge commit ${mergedCommitSha?.slice(0, 12) ?? 'unknown'} in analyzed Studio ${prodSha.slice(0, 12)} could not be independently confirmed while discrepancy remains visible.`;
              recommendedAction = 'Verify whether Statistics has analyzed the post-merge Studio commit and re-run reconciliation.';
            }
          } else {
            // Finding disappeared after merge — require full independent proof (NEVER equate disappearance with resolution!)
            const hasInvariantProof = targetInvariantStatus === 'EXECUTED_PASS';
            const hasLifecycleProof = input.current_lifecycle?.baseline_status === 'BASELINE_VERIFIED'
              && lifecycleTransition?.state === 'RESOLVED_VERIFIED'
              && lifecycleTransition.transition_basis === 'SOURCE_CORRECTION_VERIFIED'
              && lifecycleTransition.coverage_status === 'VERIFIED_COVERED';
            if (mergeIncludedInProd === true && lineageVerified && hasLifecycleProof && hasInvariantProof) {
              status = 'CLOSED_VERIFIED_RESOLVED';
              verifiedResolutionProven = true;
              explanation = `Creator merged bot PR #${pr.number} (commit ${mergedCommitSha?.slice(0, 12) ?? 'verified'} included in Studio ${prodSha.slice(0, 12)}), exact lineage verified, target-field invariant passed (EXECUTED_PASS), Phase D.5 confirmed RESOLVED_VERIFIED (SOURCE_CORRECTION_VERIFIED), and 0 proposals remain.`;
              recommendedAction = 'Closed cleanly; no further action required.';
            } else {
              const missingProofs: string[] = [];
              if (mergeIncludedInProd !== true) missingProofs.push('merge_commit_ancestry_unverified');
              if (!lineageVerified) missingProofs.push(`lineage_unverified(${lineage.detail})`);
              if (!hasLifecycleProof) {
                missingProofs.push(`lifecycle_unverified(baseline=${input.current_lifecycle?.baseline_status ?? 'none'},state=${lifecycleTransition?.state ?? 'absent'},basis=${lifecycleTransition?.transition_basis ?? 'none'},coverage=${lifecycleTransition?.coverage_status ?? 'none'})`);
              }
              if (!hasInvariantProof) missingProofs.push(`invariant_not_EXECUTED_PASS(observed=${targetInvariantStatus ?? 'absent'})`);
              status = 'CLOSED_COVERAGE_LOST_UNVERIFIED';
              explanation = `Bot PR #${pr.number} was merged and finding is absent, but actual resolution is unproven (disappearance alone != resolution): ${missingProofs.join('; ')}.`;
              recommendedAction = 'Verify document/extractor coverage, invariant execution, and verified lifecycle baseline before closing operationally.';
            }
          }
        }
      }
    }

    records.push({
      record_id: makeRecordId(receipt.run_id, issueId, prNumber, receipt.semantic_digest),
      source_receipt_run_id: receipt.run_id,
      source_receipt_disposition: receipt.disposition,
      receipt_provenance: prov,
      issue_id: issueId,
      proposal_id: receipt.evaluated_proposal_id,
      semantic_correction_id: receipt.semantic_correction_id,
      plan_digest: receipt.plan_digest ?? null,
      target_repository: receipt.target_repository,
      target_path: receipt.target_path,
      field_locator: fieldLocator,
      branch_name: branchName,
      commit_sha: commitSha,
      pr_number: prNumber,
      pr_url: prUrl,
      blocking_pr_number: blockingPrNumber,
      pr_authentic_bot_owned: prAuthenticBotOwned,
      merged_commit_sha: mergedCommitSha,
      merge_commit_included_in_analyzed_production: mergeIncludedInProd,
      lineage_verified: lineageVerified,
      target_field_invariant_status: targetInvariantStatus,
      prior_verified_resolution_present: priorVerifiedResolutionPresent,
      status,
      lifecycle_state: lifecycleTransition?.state ?? null,
      lifecycle_transition_basis: lifecycleTransition?.transition_basis ?? null,
      current_patch_proposal_still_present: currentProposalStillPresent,
      verified_resolution_proven: verifiedResolutionProven,
      explanation: sanitizeDiagnosticText(explanation, 650),
      recommended_human_action: sanitizeDiagnosticText(recommendedAction, 400),
    });
  }

  const count = (s: ClosedLoopRecordStatus) => records.filter((r) => r.status === s).length;
  const summary = {
    receipts_inspected: records.length,
    duplicates_deduplicated,
    actionable_records: records.filter((r) => r.status !== 'NO_WRITE_BACK_ACTIONS_TO_RECONCILE').length,
    no_write_back_actions: count('NO_WRITE_BACK_ACTIONS_TO_RECONCILE'),
    pending_creator_review: count('PENDING_CREATOR_REVIEW'),
    merged_awaiting_analysis: count('MERGED_AWAITING_ANALYSIS'),
    merged_not_resolved: count('MERGED_NOT_RESOLVED'),
    stale_or_superseded: count('STALE_OR_SUPERSEDED'),
    closed_verified_resolved: count('CLOSED_VERIFIED_RESOLVED'),
    closed_coverage_lost_unverified: count('CLOSED_COVERAGE_LOST_UNVERIFIED'),
    reopened_regression: count('REOPENED_REGRESSION'),
    partial_operation_unresolved: count('PARTIAL_OPERATION_UNRESOLVED'),
  };

  const hasAttention =
    summary.reopened_regression > 0
    || summary.merged_not_resolved > 0
    || summary.partial_operation_unresolved > 0
    || summary.closed_coverage_lost_unverified > 0
    || summary.stale_or_superseded > 0;
  const historyUnavailable =
    receiptHistory.status === 'HISTORY_UNAVAILABLE'
    || receiptHistory.status === 'HISTORY_EXPIRED'
    || !parity.verified;

  let overall_status: ClosedLoopOverallStatus;
  if (hasAttention) {
    overall_status = 'ATTENTION_REQUIRED';
  } else if (historyUnavailable) {
    overall_status = 'HISTORY_UNAVAILABLE';
  } else if (summary.pending_creator_review > 0 || summary.merged_awaiting_analysis > 0) {
    overall_status = 'PENDING_CREATOR_REVIEW';
  } else if (summary.closed_verified_resolved > 0) {
    overall_status = 'ALL_RECONCILED_VERIFIED';
  } else if (records.length === 0 && receiptHistory.status === 'VERIFIED_EMPTY_HISTORY') {
    overall_status = 'VERIFIED_EMPTY_HISTORY';
  } else {
    overall_status = 'NO_WRITE_BACK_ACTIONS_TO_RECONCILE';
  }

  const deploymentProvenance: ClosedLoopDeploymentProvenance = input.deployment_provenance ?? (
    !parity.verified
      ? 'UNAVAILABLE'
      : input.reconciliation_mode === 'LIVE_VERIFIED_RECONCILIATION'
        ? 'LIVE_PRODUCTION_DEPLOYED_BASELINE'
        : input.reconciliation_mode === 'LOCAL_ARTIFACT_RECONCILIATION'
          ? 'LOCAL_VERIFIED_ARTIFACTS'
          : 'SYNTHETIC_TEST_FIXTURE'
  );

  const core = {
    schema_version: CLOSED_LOOP_SCHEMA,
    policy_version: CLOSED_LOOP_POLICY_VERSION,
    reconciliation_mode: input.reconciliation_mode,
    sources: {
      statistics_commit: parity.statistics_commit,
      production_commit_sha: parity.production_commit_sha,
      remodeling_commit_sha: parity.remodeling_commit_sha,
      analysis_parity_verified: parity.verified,
      analysis_parity_detail: sanitizeDiagnosticText(parity.detail, 400),
      deployment_provenance: deploymentProvenance,
      verified_deployment_run_id: input.verified_deployment_run_id ?? null,
      verified_artifact_id: input.verified_artifact_id ?? null,
      manifest_sha256: input.manifest_sha256 ?? null,
    },
    receipt_history: receiptHistory,
    boundary: {
      read_only_reconciliation: true as const,
      source_writes_performed: false as const,
      persistent_database_used: false as const,
      automatic_pr_mutation_performed: false as const,
      canon_ratified: false as const,
    },
    overall_status,
    summary,
    records,
    limitations: [
      'Phase E.3 closed-loop reconciliation is strictly read-only: it never writes to Reltroner/reltroner-studio or Reltroner/reltroner-studio-remodeling and never closes, rebases, or merges pull requests.',
      'CLOSED_VERIFIED_RESOLVED requires creator-merged PR confirmation, verified post-merge Studio commit inclusion, exact lineage, target-field invariant EXECUTED_PASS, and Phase D.5 RESOLVED_VERIFIED (SOURCE_CORRECTION_VERIFIED, VERIFIED_COVERED); finding disappearance alone is never promoted to verified resolution.',
      'REOPENED_REGRESSION requires proven prior verified resolution history; post-merge persistence without prior resolution is classified as MERGED_NOT_RESOLVED, and pre-merge analysis lag is classified as MERGED_AWAITING_ANALYSIS.',
      'Retained GitHub Actions write-back receipts expire after workflow retention limits (14d verify / 30d execution) because no external database is introduced; expired or inaccessible history is explicitly reported as HISTORY_UNAVAILABLE.',
    ],
  };

  return {
    ...core,
    generated_at: input.generated_at,
    semantic_digest: sha256Hex(canonicalJson(core)),
  };
}

export function renderClosedLoopSummaryMarkdown(artifact: ClosedLoopVerificationArtifact): string {
  const s = artifact.summary;
  const lines = [
    `### Phase E.3 Read-Only Closed-Loop Reconciliation — \`${artifact.overall_status}\``,
    `- **Mode:** \`${artifact.reconciliation_mode}\` | **Policy:** \`${artifact.policy_version}\` | **Boundary:** \`read_only_reconciliation=true\`, \`source_writes_performed=false\``,
    `- **Sources:** Statistics=\`${artifact.sources.statistics_commit ?? 'null'}\`, Studio=\`${artifact.sources.production_commit_sha ?? 'null'}\`, Remodeling=\`${artifact.sources.remodeling_commit_sha ?? 'null'}\``,
    `- **Analysis parity:** \`${artifact.sources.analysis_parity_verified}\` (\`${artifact.sources.deployment_provenance}\`) — ${artifact.sources.analysis_parity_detail}`,
    `- **Receipt history:** \`${artifact.receipt_history.status}\` (runs=\`${artifact.receipt_history.runs_inspected}\`, artifacts=\`${artifact.receipt_history.artifacts_inspected}\`, deduplicated=\`${artifact.receipt_history.duplicates_deduplicated}\`, expired=\`${artifact.receipt_history.expired_artifacts.length}\`)`,
    `- **Dispositions:** verified_resolved=\`${s.closed_verified_resolved}\`, pending_review=\`${s.pending_creator_review}\`, awaiting_analysis=\`${s.merged_awaiting_analysis}\`, merged_not_resolved=\`${s.merged_not_resolved}\`, stale_or_superseded=\`${s.stale_or_superseded}\`, coverage_lost=\`${s.closed_coverage_lost_unverified}\`, reopened=\`${s.reopened_regression}\`, partial_unresolved=\`${s.partial_operation_unresolved}\`, no_op=\`${s.no_write_back_actions}\``,
  ];
  for (const r of artifact.records.slice(0, 15)) {
    lines.push(`- \`${r.record_id}\` [\`${r.status}\`] run=\`${r.source_receipt_run_id}\` issue=\`${r.issue_id ?? 'none'}\` pr=\`${r.pr_number ?? 'none'}\` — ${r.explanation}`);
  }
  return sanitizeDiagnosticText(lines.join('\n'), 6000);
}
