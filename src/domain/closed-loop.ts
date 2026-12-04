/**
 * RS-AUTO-INTEGRITY-009 Phase E.3 (Slice 13.1) — Read-Only Closed-Loop Verification Contracts.
 *
 * Pure domain module: zero I/O, zero credentials, zero external dependencies.
 *
 * Governance guarantees:
 *  - Strictly read-only reconciliation: ZERO source writes, ZERO PR mutations, ZERO canon ratification.
 *  - Never introduces a persistent database, background service, event bus, or additional worktree.
 *  - Explicitly separates live verified reconciliation from local and synthetic fixture reconciliation.
 *  - Removes zero-SHA fallbacks: unavailable commit identities remain `null`.
 *  - Distinguishes:
 *      - `CLOSED_VERIFIED_RESOLVED` (creator-merged + post-merge analyzed + exact lineage & invariant PASS + `RESOLVED_VERIFIED`)
 *      - `MERGED_AWAITING_ANALYSIS` (creator-merged PR whose merge commit is not yet included in the analyzed Studio snapshot)
 *      - `MERGED_NOT_RESOLVED` (creator-merged PR included in the analyzed Studio snapshot, yet discrepancy still persists with no prior verified resolution)
 *      - `CLOSED_COVERAGE_LOST_UNVERIFIED` (merged PR whose finding disappeared without verified `RESOLVED_VERIFIED` + invariant `EXECUTED_PASS` proof)
 *      - `REOPENED_REGRESSION` (discrepancy recurred ONLY after proven prior `RESOLVED_VERIFIED` history)
 *      - `STALE_OR_SUPERSEDED` (open stale PR or closed-unmerged PR)
 *      - `PENDING_CREATOR_REVIEW` (open current authentic bot draft PR awaiting creator decision)
 *      - `PARTIAL_OPERATION_UNRESOLVED` (unconfirmed/partial write-back OR WB-G09 halt after branch/commit creation OR unauthentic PR ownership)
 *      - `NO_WRITE_BACK_ACTIONS_TO_RECONCILE` (clean disabled / no-eligible / pre-branch blocked receipt with zero remote writes)
 *  - Distinguishes `VERIFIED_EMPTY_HISTORY`, `NO_WRITE_BACK_ACTIONS_TO_RECONCILE`, and `HISTORY_UNAVAILABLE`.
 */
import type { FindingLifecycleState, InvariantEvaluationStatus, LifecycleTransitionBasis } from './lifecycle.ts';
import type { WriteBackDisposition } from './write-back.ts';

export const CLOSED_LOOP_SCHEMA = 'reltroner-statistics-closed-loop.v1' as const;
export const CLOSED_LOOP_POLICY_VERSION = 'E3-1.1.0-RS-WB-GOV-001' as const;

export const CLOSED_LOOP_RECONCILIATION_MODES = Object.freeze([
  'LIVE_VERIFIED_RECONCILIATION',
  'LOCAL_ARTIFACT_RECONCILIATION',
  'SYNTHETIC_FIXTURE_RECONCILIATION',
] as const);
export type ClosedLoopReconciliationMode = (typeof CLOSED_LOOP_RECONCILIATION_MODES)[number];

export const CLOSED_LOOP_DEPLOYMENT_PROVENANCES = Object.freeze([
  'LIVE_PRODUCTION_DEPLOYED_BASELINE',
  'LOCAL_VERIFIED_ARTIFACTS',
  'SYNTHETIC_TEST_FIXTURE',
  'UNAVAILABLE',
] as const);
export type ClosedLoopDeploymentProvenance = (typeof CLOSED_LOOP_DEPLOYMENT_PROVENANCES)[number];

export const CLOSED_LOOP_RECEIPT_HISTORY_STATUSES = Object.freeze([
  'VERIFIED_RECEIPTS_RETRIEVED',
  'VERIFIED_EMPTY_HISTORY',
  'HISTORY_EXPIRED',
  'HISTORY_UNAVAILABLE',
] as const);
export type ClosedLoopReceiptHistoryStatus = (typeof CLOSED_LOOP_RECEIPT_HISTORY_STATUSES)[number];

export const CLOSED_LOOP_RECORD_STATUSES = Object.freeze([
  'NO_WRITE_BACK_ACTIONS_TO_RECONCILE',
  'PENDING_CREATOR_REVIEW',
  'MERGED_AWAITING_ANALYSIS',
  'MERGED_NOT_RESOLVED',
  'STALE_OR_SUPERSEDED',
  'CLOSED_VERIFIED_RESOLVED',
  'CLOSED_COVERAGE_LOST_UNVERIFIED',
  'REOPENED_REGRESSION',
  'PARTIAL_OPERATION_UNRESOLVED',
] as const);
export type ClosedLoopRecordStatus = (typeof CLOSED_LOOP_RECORD_STATUSES)[number];

export const CLOSED_LOOP_OVERALL_STATUSES = Object.freeze([
  'VERIFIED_EMPTY_HISTORY',
  'NO_WRITE_BACK_ACTIONS_TO_RECONCILE',
  'HISTORY_UNAVAILABLE',
  'ALL_RECONCILED_VERIFIED',
  'PENDING_CREATOR_REVIEW',
  'ATTENTION_REQUIRED',
] as const);
export type ClosedLoopOverallStatus = (typeof CLOSED_LOOP_OVERALL_STATUSES)[number];

export interface RetainedReceiptProvenance {
  source_kind: 'GITHUB_ACTIONS_RETAINED_ARTIFACT' | 'LOCAL_FILE' | 'SYNTHETIC_FIXTURE';
  workflow_run_id: number | null;
  workflow_path: string | null;
  workflow_head_branch: string | null;
  workflow_head_sha: string | null;
  artifact_id: number | null;
  artifact_name: string | null;
  artifact_kind: 'EXECUTION_RECEIPT' | 'VERIFY_RECEIPT' | 'UNKNOWN';
  receipt_sha256: string | null;
  semantic_digest_verified: boolean;
}

export interface ClosedLoopPullRequestSnapshot {
  number: number;
  url: string;
  state: 'open' | 'closed';
  merged: boolean;
  merged_commit_sha: string | null;
  merged_at?: string | null;
  draft: boolean;
  head_ref: string;
  base_ref: string;
  author_login: string;
  author_type: 'Bot' | 'User' | 'Organization' | 'Unknown';
  head_repo_full_name: string;
  body: string;
  /** Read-only list of file paths modified by this PR (from GET /pulls/{n}/files). */
  changed_paths?: string[];
  /** Read-only blob SHA of the target file in this PR when observed. */
  target_file_blob_sha?: string | null;
  /**
   * Independent read-only git ancestry verification: whether `merged_commit_sha` is included in
   * the currently analyzed Studio `production_commit_sha` (`compare/{merge}...{prod}` -> ahead/identical).
   * Null when unknown/unverified (NEVER guessed!).
   */
  merge_commit_included_in_analyzed_production?: boolean | null;
}

export interface ClosedLoopExpiredReceiptArtifact {
  run_id: number;
  artifact_id: number;
  name: string;
  expires_at: string | null;
}

export interface ClosedLoopReceiptHistorySummary {
  status: ClosedLoopReceiptHistoryStatus;
  runs_inspected: number;
  artifacts_inspected: number;
  duplicates_deduplicated: number;
  expired_artifacts: ClosedLoopExpiredReceiptArtifact[];
  detail: string;
}

export interface ClosedLoopRecord {
  record_id: string;
  source_receipt_run_id: string;
  source_receipt_disposition: WriteBackDisposition;
  receipt_provenance: RetainedReceiptProvenance;
  issue_id: string | null;
  proposal_id: string | null;
  semantic_correction_id: string | null;
  plan_digest: string | null;
  target_repository: string | null;
  target_path: string | null;
  field_locator: string | null;
  branch_name: string | null;
  commit_sha: string | null;
  pr_number: number | null;
  pr_url: string | null;
  blocking_pr_number: number | null;
  pr_authentic_bot_owned: boolean;
  merged_commit_sha: string | null;
  merge_commit_included_in_analyzed_production: boolean | null;
  lineage_verified: boolean;
  target_field_invariant_status: InvariantEvaluationStatus | null;
  prior_verified_resolution_present: boolean;
  status: ClosedLoopRecordStatus;
  lifecycle_state: FindingLifecycleState | null;
  lifecycle_transition_basis: LifecycleTransitionBasis | null;
  current_patch_proposal_still_present: boolean;
  verified_resolution_proven: boolean;
  explanation: string;
  recommended_human_action: string;
}

export interface ClosedLoopVerificationArtifact {
  schema_version: typeof CLOSED_LOOP_SCHEMA;
  policy_version: typeof CLOSED_LOOP_POLICY_VERSION;
  reconciliation_mode: ClosedLoopReconciliationMode;
  generated_at: string;
  sources: {
    statistics_commit: string | null;
    production_commit_sha: string | null;
    remodeling_commit_sha: string | null;
    analysis_parity_verified: boolean;
    analysis_parity_detail: string;
    deployment_provenance: ClosedLoopDeploymentProvenance;
    verified_deployment_run_id: number | null;
    verified_artifact_id: number | null;
    manifest_sha256: string | null;
  };
  receipt_history: ClosedLoopReceiptHistorySummary;
  boundary: {
    read_only_reconciliation: true;
    source_writes_performed: false;
    persistent_database_used: false;
    automatic_pr_mutation_performed: false;
    canon_ratified: false;
  };
  overall_status: ClosedLoopOverallStatus;
  summary: {
    receipts_inspected: number;
    duplicates_deduplicated: number;
    actionable_records: number;
    no_write_back_actions: number;
    pending_creator_review: number;
    merged_awaiting_analysis: number;
    merged_not_resolved: number;
    stale_or_superseded: number;
    closed_verified_resolved: number;
    closed_coverage_lost_unverified: number;
    reopened_regression: number;
    partial_operation_unresolved: number;
  };
  records: ClosedLoopRecord[];
  limitations: string[];
  semantic_digest: string;
}
