/**
 * RS-AUTO-INTEGRITY-009 Phase D.5 — Finding Lifecycle, Evidence Revision, Coverage Telemetry,
 * and Bounded Trend Tracking Domain Contracts.
 *
 * Pure domain module: zero I/O, zero external dependencies, deterministic ordering.
 *
 * Core invariants:
 *  - Stable `issue_id` (`ISS-<12-HEX>`) tracks underlying issue lineage independently of
 *    mutable public `finding_id` (`NAF-...`), classification changes, conflicting value edits,
 *    line numbers, blob SHAs, timestamps, and display titles.
 *  - `RESOLVED_VERIFIED` requires verified re-evaluation with compatible claims or explicit
 *    authoritative correction; disappearance alone NEVER equals resolution.
 *  - Missing/deleted docs, unsupported formats, extraction failures, and rule retirement emit
 *    `COVERAGE_LOST` with explicit transition basis.
 *  - `REOPENED` is emitted ONLY when verified historical evidence proves prior `RESOLVED_VERIFIED`.
 *  - Missing or invalid baseline degrades cleanly to `BASELINE_UNAVAILABLE` without blocking
 *    ordinary valid publication.
 *  - Trend summaries separate P0R drift from verified semantic contradictions, separate coverage
 *    expansion from canon inconsistency, separate source changes from engine changes, and NEVER
 *    fabricate a canon health percentage.
 */
import type { NarrativeAuditCategory, NarrativeFindingClassification } from './creative.ts';

export const LIFECYCLE_SCHEMA = 'reltroner-statistics-lifecycle.v1' as const;

export const FINDING_LIFECYCLE_STATES = Object.freeze([
  'NEW',
  'PERSISTENT',
  'CHANGED',
  'RESOLVED_VERIFIED',
  'COVERAGE_LOST',
  'RECLASSIFIED',
  'REOPENED',
  'BASELINE_UNAVAILABLE',
] as const);
export type FindingLifecycleState = (typeof FINDING_LIFECYCLE_STATES)[number];

export const LIFECYCLE_TRANSITION_BASES = Object.freeze([
  'UNCHANGED_SNAPSHOT',
  'UNRELATED_SOURCE_CHANGE',
  'NEW_ISSUE_DETECTED',
  'CONFLICTING_VALUES_CHANGED',
  'CLASSIFICATION_CHANGED',
  'RULE_BEHAVIOR_CHANGE',
  'SOURCE_CORRECTION_VERIFIED',
  'SOURCE_DELETED',
  'DOCUMENT_RELOCATION_VERIFIED',
  'AMBIGUOUS_RELOCATION',
  'ENTITY_RECLASSIFICATION',
  'UNSUPPORTED_SOURCE_FORMAT',
  'EXTRACTION_FAILURE',
  'RULE_RETIRED',
  'EVIDENCE_INACCESSIBLE',
  'RE_EVALUATION_UNVERIFIED',
  'REOPENED_AFTER_VERIFIED_RESOLUTION',
  'BASELINE_MISSING_OR_INVALID',
] as const);
export type LifecycleTransitionBasis = (typeof LIFECYCLE_TRANSITION_BASES)[number];

export const LIFECYCLE_COVERAGE_STATUSES = Object.freeze([
  'VERIFIED_COVERED',
  'COVERAGE_LOST',
  'RULE_VERSION_CHANGED',
  'RELOCATED_COVERED',
  'UNAVAILABLE',
] as const);
export type LifecycleCoverageStatus = (typeof LIFECYCLE_COVERAGE_STATUSES)[number];

export const REOPENING_STATUSES = Object.freeze([
  'VERIFIED_REOPENED',
  'NOT_REOPENED',
  'UNKNOWN_NO_VERIFIED_HISTORY',
] as const);
export type ReopeningStatus = (typeof REOPENING_STATUSES)[number];

export const CLAIM_SLOT_STATUSES = Object.freeze([
  'COMPATIBLE',
  'CONFLICT',
  'INSUFFICIENT',
  'PROPOSAL',
  'EXTRACTED_ONLY',
] as const);
export type ClaimSlotStatus = (typeof CLAIM_SLOT_STATUSES)[number];

export const LIFECYCLE_BASELINE_PROVENANCES = Object.freeze([
  'LIVE_PRODUCTION_DEPLOYED_BASELINE',
  'VERIFIED_HISTORICAL_ARTIFACT',
  'LOCAL_ANALYSIS_BASELINE',
  'UNAVAILABLE',
] as const);
export type LifecycleBaselineProvenance = (typeof LIFECYCLE_BASELINE_PROVENANCES)[number];

export const INVARIANT_EVALUATION_STATUSES = Object.freeze([
  'EXECUTED_PASS',
  'EXECUTED_FAIL',
  'SKIPPED',
  'UNSUPPORTED_INPUT',
  'MISSING_OPERAND',
  'EXTRACTION_FAILURE',
  'RULE_RETIRED',
  'APPLICABILITY_CHANGED',
] as const);
export type InvariantEvaluationStatus = (typeof INVARIANT_EVALUATION_STATUSES)[number];

export const RULE_EXECUTION_STATUSES = Object.freeze([
  'EXECUTED',
  'SKIPPED',
  'NOT_APPLICABLE',
  'FAILED',
] as const);
export type RuleExecutionStatus = (typeof RULE_EXECUTION_STATUSES)[number];

export interface ClaimOperandRef {
  side: 'production' | 'remodeling';
  path: string;
  slot: string;
  rule_id: string | null;
  unit: string;
  denominator: string | null;
  measurement_context: string | null;
  authority: string | null;
}

export interface EvaluatedClaimPair {
  entity_id: string;
  predicate: string;
  scope: string;
  temporal_ref: string;
  operand_a: ClaimOperandRef;
  operand_b: ClaimOperandRef;
  outcome: string;
}

export interface InvariantEvaluationRecord {
  rule_id: string;
  side: 'production' | 'remodeling';
  entity_id: string | null;
  path: string;
  locator: string;
  status: InvariantEvaluationStatus;
  detail: string;
  /** Exact parsed numeric value observed at the evaluated target field, when available. */
  observed_value?: number | null;
  /** Exact raw numeric token text observed at the evaluated target field, when available. */
  observed_raw?: string | null;
  /** Exact expected numeric value computed under the invariant rule, when available. */
  expected_value?: number | null;
  /** Deterministic semantic operand signature binding pre-patch and post-patch evaluations. */
  operand_signature?: string | null;
  /** Structural scope context (e.g. NCCM_V6_5_CANON_C_AUTOGENERATED vs OUTSIDE_AUTOGENERATED_BLOCK). */
  context_scope?: string | null;
}

export interface RuleExecutionRecord {
  rule_id: string;
  family: string;
  status: RuleExecutionStatus;
  facts_extracted: number;
  checks_evaluated: number;
  reason: string | null;
}

export interface PublishedExtractionFailure {
  entity_id: string;
  entity_label: string;
  predicate: string;
  path: string;
  line: number | null;
  locator: string;
  quote: string;
  reason: string;
}

export interface EvaluatedClaimSlot {
  entity_id: string;
  predicate: string;
  scope: string;
  temporal_ref: string;
  paths: string[];
  status: ClaimSlotStatus;
}

/**
 * Schema-validated, manifest-protected fact-audit coverage telemetry persisted inside `CreativeArtifact`.
 * Reuses the existing `runFactConsistencyAudit()` computation (zero duplicate extraction pipeline).
 */
export interface PublishedFactAuditCoverage {
  rules_executed: string[];
  supported_fact_families: string[];
  populated_fact_families: string[];
  populated_assigned_fact_families: string[];
  total_corpus_documents: number;
  eligible_documents: number;
  inspected_documents: number;
  inspected_document_paths: string[];
  claims_inspected: number;
  facts_extracted: number;
  extracted_production_facts: number;
  extracted_remodeling_facts: number;
  extracted_assigned_facts: number;
  extracted_unknown_facts: number;
  facts_by_predicate: Record<string, number>;
  pairs_compared: number;
  comparisons_by_outcome: {
    compatible_agreement: number;
    exact_agreement: number;
    rounded_agreement: number;
    verified_contradiction: number;
    potential_inconsistency: number;
    remodeling_proposal: number;
    incompatible_scope_or_unit: number;
    historical_variation: number;
    scenario_or_estimate: number;
    insufficient_evidence: number;
  };
  missing_source_documents: string[];
  extraction_failures: PublishedExtractionFailure[];
  unsupported_formats: string[];
  evaluated_claim_slots: EvaluatedClaimSlot[];
  /** Phase D.5 acceptance: exact claim-pair re-evaluation records preventing false aggregate-slot resolutions. */
  evaluated_claim_pairs?: EvaluatedClaimPair[];
  /** Phase D.5 acceptance: positive invariant evaluation status records distinguishing PASS/FAIL/SKIPPED/MISSING_OPERAND. */
  invariant_evaluations?: InvariantEvaluationRecord[];
  /** Phase D.5 acceptance: explicit rule execution status distinguishing executed-with-0-facts vs skipped/not-applicable. */
  rule_executions?: RuleExecutionRecord[];
}

export interface SnapshotLifecycleIdentity {
  statistics_commit: string | null;
  production_sha: string;
  remodeling_sha: string;
  creative_rules_version: string;
  p0r_rules_version: string;
  creative_semantic_digest: string;
  audit_semantic_digest: string;
  /** SHA-256 of the verified baseline `manifest.json` (null for the in-progress current snapshot before manifest write). */
  manifest_sha256: string | null;
  /** Provenance class of the verified snapshot (never conflates local artifacts with verified live deployments). */
  provenance?: LifecycleBaselineProvenance;
  verified_deployment_run_id?: number | null;
  verified_artifact_id?: number | null;
  verified_artifact_name?: string | null;
  verified_deployment_job?: string | null;
}

export interface FindingLifecycleTransition {
  previous_issue_id: string | null;
  current_issue_id: string | null;
  previous_finding_id: string | null;
  current_finding_id: string | null;
  state: FindingLifecycleState;
  previous_classification: NarrativeFindingClassification | null;
  current_classification: NarrativeFindingClassification | null;
  previous_evidence_revision: string | null;
  current_evidence_revision: string | null;
  previous_sources: { production_sha: string; remodeling_sha: string } | null;
  current_sources: { production_sha: string; remodeling_sha: string };
  previous_rules_version: string | null;
  current_rules_version: string;
  rule_id: string | null;
  category: NarrativeAuditCategory;
  title: string;
  affected_entities: string[];
  transition_basis: LifecycleTransitionBasis;
  coverage_status: LifecycleCoverageStatus;
  reopening_status: ReopeningStatus;
  lineage_relocated_from?: string | null;
  supporting_evidence: string[];
  explanation: string;
}

export interface VerifiedResolutionHistoryEntry {
  issue_id: string;
  resolved_in_production_sha: string;
  resolved_in_remodeling_sha: string;
  resolved_in_rules_version: string;
  resolved_in_creative_digest: string;
  resolved_evidence_revision: string | null;
  transition_basis: 'SOURCE_CORRECTION_VERIFIED';
}

export interface LifecycleTrendSummary {
  total_current_findings: number;
  new_findings: number;
  persistent_findings: number;
  changed_findings: number;
  verified_resolutions: number;
  coverage_loss_events: number;
  reclassified_findings: number;
  rule_driven_reclassifications: number;
  reopened_issues: number;
  baseline_unavailable_findings: number;
  p0r_drift_findings_current: number;
  p0r_drift_findings_baseline: number | null;
  p0r_drift_delta: number | null;
  verified_semantic_contradictions_current: number;
  verified_semantic_contradictions_baseline: number | null;
  verified_semantic_contradictions_delta: number | null;
  coverage_delta: {
    inspected_documents_delta: number | null;
    populated_fact_families_delta: number | null;
    facts_extracted_delta: number | null;
    pairs_compared_delta: number | null;
    extraction_failures_delta: number | null;
  };
}

export interface FindingLifecycleArtifact {
  schema_version: typeof LIFECYCLE_SCHEMA;
  rules_version: string;
  generated_at: string;
  baseline_status: 'BASELINE_VERIFIED' | 'BASELINE_UNAVAILABLE';
  baseline_provenance?: LifecycleBaselineProvenance;
  baseline_unavailable_reason: string | null;
  current_snapshot: SnapshotLifecycleIdentity;
  baseline_snapshot: SnapshotLifecycleIdentity | null;
  change_attribution: {
    production_source_changed: boolean;
    remodeling_source_changed: boolean;
    creative_rules_changed: boolean;
    p0r_rules_changed: boolean;
    snapshot_unchanged: boolean;
  };
  reopening_history_status: 'VERIFIED_HISTORY_AVAILABLE' | 'HISTORY_UNAVAILABLE';
  summary: LifecycleTrendSummary;
  transitions: FindingLifecycleTransition[];
  verified_resolution_history: VerifiedResolutionHistoryEntry[];
  retention_policy: {
    mechanism: string;
    local_retention: string;
    ci_artifact_retention_days: number;
    release_artifact_retention_days: number;
    git_commit_state_storage: false;
    limitations: string[];
  };
  interpretation_notes: string[];
  semantic_digest: string;
}

export interface LifecycleBaselineStalenessResult {
  stale: boolean;
  status: 'BASELINE_CURRENT' | 'LIFECYCLE_BASELINE_STALE' | 'BASELINE_UNAVAILABLE';
  reason: string;
  baseline_live_anchor: {
    statistics_commit: string | null;
    production_sha: string;
    remodeling_sha: string;
    p0r_rules_version: string;
  } | null;
  current_live_published: {
    statistics_commit: string;
    production_sha: string;
    remodeling_sha: string;
    rules_version: string;
  } | null;
  changed_fields: string[];
}
