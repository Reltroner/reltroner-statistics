/**
 * RS-AUTO-INTEGRITY-009 Phase E.3 — Read-Only Closed-Loop Verification Contracts.
 *
 * Pure domain module: zero I/O, zero credentials, zero external dependencies.
 *
 * Governance guarantees:
 *  - Strictly read-only reconciliation: ZERO source writes, ZERO PR mutations, ZERO canon ratification.
 *  - Never introduces a persistent database, background service, event bus, or additional worktree.
 *  - Distinguishes true creator-merged verified resolution (`CLOSED_VERIFIED_RESOLVED`) from
 *    unverified coverage loss (`CLOSED_COVERAGE_LOST_UNVERIFIED`), regression (`REOPENED_REGRESSION`),
 *    stale/superseded PRs (`STALE_OR_SUPERSEDED`), pending creator review (`PENDING_CREATOR_REVIEW`),
 *    unresolved partial operations (`PARTIAL_OPERATION_UNRESOLVED`), and clean disabled/no-op runs
 *    (`NO_WRITE_BACK_ACTIONS_TO_RECONCILE`).
 */
import type { FindingLifecycleState, LifecycleTransitionBasis } from './lifecycle.ts';
import type { WriteBackDisposition } from './write-back.ts';

export const CLOSED_LOOP_SCHEMA = 'reltroner-statistics-closed-loop.v1' as const;
export const CLOSED_LOOP_POLICY_VERSION = 'E3-1.0.0-RS-WB-GOV-001' as const;

export const CLOSED_LOOP_RECORD_STATUSES = Object.freeze([
  'NO_WRITE_BACK_ACTIONS_TO_RECONCILE',
  'PENDING_CREATOR_REVIEW',
  'STALE_OR_SUPERSEDED',
  'CLOSED_VERIFIED_RESOLVED',
  'CLOSED_COVERAGE_LOST_UNVERIFIED',
  'REOPENED_REGRESSION',
  'PARTIAL_OPERATION_UNRESOLVED',
] as const);
export type ClosedLoopRecordStatus = (typeof CLOSED_LOOP_RECORD_STATUSES)[number];

export const CLOSED_LOOP_OVERALL_STATUSES = Object.freeze([
  'NO_WRITE_BACK_ACTIONS_TO_RECONCILE',
  'ALL_RECONCILED_VERIFIED',
  'PENDING_CREATOR_REVIEW',
  'ATTENTION_REQUIRED',
] as const);
export type ClosedLoopOverallStatus = (typeof CLOSED_LOOP_OVERALL_STATUSES)[number];

export interface ClosedLoopPullRequestSnapshot {
  number: number;
  url: string;
  state: 'open' | 'closed';
  merged: boolean;
  merged_commit_sha: string | null;
  draft: boolean;
  head_ref: string;
  base_ref: string;
  author_login: string;
  author_type: 'Bot' | 'User' | 'Organization' | 'Unknown';
  head_repo_full_name: string;
  body: string;
}

export interface ClosedLoopRecord {
  record_id: string;
  source_receipt_run_id: string;
  source_receipt_disposition: WriteBackDisposition;
  issue_id: string | null;
  proposal_id: string | null;
  semantic_correction_id: string | null;
  plan_digest: string | null;
  target_repository: string | null;
  target_path: string | null;
  pr_number: number | null;
  pr_url: string | null;
  pr_authentic_bot_owned: boolean;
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
  generated_at: string;
  sources: {
    statistics_commit: string | null;
    production_commit_sha: string;
    remodeling_commit_sha: string;
  };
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
    actionable_records: number;
    no_write_back_actions: number;
    pending_creator_review: number;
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
