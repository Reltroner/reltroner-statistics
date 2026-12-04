/**
 * RS-AUTO-INTEGRITY-009 Phase E.1 — Deterministic Dry-Run Patch Proposal Contracts.
 *
 * Pure domain module: zero I/O, zero external dependencies.
 *
 * Core invariants:
 *  - Dry-run patch proposal generation ONLY. Never writes to Studio or Remodeling repositories,
 *    never creates automated PRs, never requires write credentials, and never ratifies canon.
 *  - Only fields with independently verified source-defined generated-field ownership and
 *    unambiguous input -> generated-output direction may emit a verified patch proposal.
 *  - Every emitted proposal MUST pass full in-memory round-trip simulation (`EXECUTED_FAIL` ->
 *    `EXECUTED_PASS`, issue resolved, zero new verified contradictions, unrelated bytes preserved,
 *    deterministic & idempotent).
 *  - Simulated source overlays are strictly tagged non-published (`simulated_only: true`,
 *    `simulated_commit_not_published: true`) and never masquerade as published GitHub commits.
 *  - Zero eligible real-corpus bundles produces a valid empty proposal set (`proposals: []`).
 */

export const PATCH_PROPOSAL_SCHEMA = 'reltroner-statistics-patch-proposals.v1' as const;

export const SUPPORTED_PATCH_RULE_IDS = Object.freeze([
  'PROFILE_ANCESTRY_DERIVED_HEADCOUNT',
  'PROFILE_HABITAT_DERIVED_RESIDENTS',
  'PROFILE_SURFACE_DERIVED_AREA',
  'NCCM_SPATIAL_KNOWN_AREA_SUM',
] as const);
export type SupportedPatchRuleId = (typeof SUPPORTED_PATCH_RULE_IDS)[number];

export const PATCH_REJECTION_REASONS = Object.freeze([
  'NOT_DETERMINISTIC_ELIGIBLE',
  'CREATOR_DECISION_REQUIRED',
  'INTENTIONAL_AMBIGUITY',
  'REMODELING_PROPOSAL_DIVERGENCE',
  'FORGED_BUNDLE_FLAG',
  'STALE_SOURCE_OR_BLOB',
  'STALE_EVIDENCE_REVISION',
  'COVERAGE_LOST_INELIGIBLE',
  'UNSUPPORTED_FIELD_LOCATOR',
  'AMBIGUOUS_INPUT_OUTPUT_DIRECTION',
  'RATIFIED_INPUT_MISMATCH',
  'ROUND_TRIP_NEW_CONTRADICTION',
  'ROUND_TRIP_INVARIANT_NOT_RESOLVED',
  'ROUND_TRIP_NOT_IDEMPOTENT',
  'UNSUPPORTED_RULE',
] as const);
export type PatchRejectionReason = (typeof PATCH_REJECTION_REASONS)[number];

export interface PatchTypedValue {
  type: 'number';
  value: number;
  raw_text: string;
  unit: string;
}

export interface PatchAuthoritativeInput {
  label: string;
  path: string;
  locator: string;
  commit_sha: string;
  blob_sha: string;
  value: number;
  unit: string;
}

export interface PatchDryRunVerification {
  simulated_only: true;
  simulated_commit_not_published: true;
  simulated_overlay_blob_sha: string;
  target_blob_matched: true;
  field_only_changed: true;
  unrelated_bytes_preserved: true;
  source_structure_valid: true;
  reextracted_value_matches: true;
  invariant_before: 'EXECUTED_FAIL';
  invariant_after: 'EXECUTED_PASS';
  issue_resolved_verified: true;
  new_verified_contradictions: 0;
  idempotent_second_pass_proposals: 0;
  deterministic: true;
  simulation_disclaimer: string;
}

export interface PatchProposal {
  proposal_id: string;
  source_bundle_id: string;
  issue_id: string;
  evidence_revision: string;
  target_repository: 'Reltroner/reltroner-studio';
  target_commit_sha: string;
  target_path: string;
  expected_original_blob_sha: string;
  field_locator: string;
  original_value: PatchTypedValue;
  replacement_value: PatchTypedValue;
  applicable_rule: string;
  patch_rule_id: SupportedPatchRuleId;
  source_defined_owner: string;
  authoritative_inputs: PatchAuthoritativeInput[];
  proposed_diff: string;
  validation_plan: string[];
  dry_run_verification: PatchDryRunVerification;
  write_back_status: {
    dry_run_only: true;
    source_writes_enabled: false;
    patch_applied_to_source: false;
    automated_pr_created: false;
    write_credentials_present: false;
    canon_ratified: false;
  };
}

export interface RejectedPatchCandidate {
  source_bundle_id: string;
  issue_id: string;
  applicable_rule: string;
  reason_code: PatchRejectionReason;
  detail: string;
}

export interface SupportedPatchRuleDescriptor {
  patch_rule_id: SupportedPatchRuleId;
  applicable_rule_prefix: string;
  source_defined_owner: string;
  target_field_scope: string;
  authoritative_input_sources: string[];
  formula: string;
}

export interface PatchProposalArtifact {
  schema_version: typeof PATCH_PROPOSAL_SCHEMA;
  rules_version: string;
  generated_at: string;
  sources: {
    production_commit_sha: string;
    remodeling_commit_sha: string;
  };
  write_back_boundary: {
    dry_run_only: true;
    source_writes_enabled: false;
    automated_pr_creation_enabled: false;
    write_credentials_required: false;
    phase_e1_scope: 'DRY_RUN_VERIFIED_PROPOSALS_ONLY';
    phase_e2_pr_automation: 'NOT_IMPLEMENTED_DEFERRED';
    phase_e3_canon_ratification: 'NOT_IMPLEMENTED_DEFERRED';
  };
  supported_rules: SupportedPatchRuleDescriptor[];
  summary: {
    total_bundles_inspected: number;
    eligible_bundles_evaluated: number;
    verified_proposals: number;
    rejected_candidates: number;
    empty_proposal_set_valid: boolean;
  };
  proposals: PatchProposal[];
  rejected_candidates: RejectedPatchCandidate[];
  limitations: string[];
  semantic_digest: string;
}
