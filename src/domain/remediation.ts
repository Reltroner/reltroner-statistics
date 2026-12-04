/**
 * RS-AUTO-INTEGRITY-009 Phase D.6 — Remediation Evidence Bundle & Eligibility Contracts.
 *
 * Pure domain module: zero I/O, zero external dependencies.
 *
 * Core invariants:
 *  - Deterministic, schema-validated, evidence-backed remediation readiness WITHOUT
 *    generating patch text, choosing between equally authoritative canon statements,
 *    or performing any write to Studio or Remodeling repositories.
 *  - Clearly distinguishes deterministically remediable generated-data discrepancies from
 *    verified conflicts requiring creator decision, intentional ambiguity, remodeling
 *    proposals, insufficient evidence, coverage-lost issues, and infrastructure failures.
 *  - Enforces strict dependency-impact boundaries: direct evidence and explicit verified
 *    dependencies are never conflated with transitive reachability or unverified causation.
 */
import type { NarrativeAuditCategory, NarrativeFindingClassification } from './creative.ts';
import type { FindingLifecycleState } from './lifecycle.ts';

export const REMEDIATION_SCHEMA = 'reltroner-statistics-remediation.v1' as const;

export const REMEDIATION_ELIGIBILITY_STATUSES = Object.freeze([
  'DETERMINISTIC_GENERATED_DATA_DISCREPANCY',
  'CREATOR_DECISION_REQUIRED',
  'INSUFFICIENT_EVIDENCE',
  'INTENTIONAL_NARRATIVE_AMBIGUITY',
  'REMODELING_PROPOSAL_DIVERGENCE',
  'HISTORICAL_OR_SUPERSEDED_VARIATION',
  'UNSUPPORTED_SOURCE_FORMAT',
  'STRUCTURALLY_INVALID_SOURCE_DATASET',
  'ENGINEERING_OR_INFRASTRUCTURE_FAILURE',
] as const);
export type RemediationEligibilityStatus = (typeof REMEDIATION_ELIGIBILITY_STATUSES)[number];

export interface RemediationSourceLocator {
  side: 'production' | 'remodeling';
  repository: string;
  commit_sha: string;
  path: string;
  blob_sha: string;
  line: number | null;
  locator: string;
  quote: string;
}

export interface RemediationClaimOperand {
  side: 'production' | 'remodeling';
  path: string;
  locator: string;
  entity_id: string | null;
  predicate: string | null;
  scope: string | null;
  unit: string | null;
  temporal_ref: string | null;
  denominator: string | null;
  measurement_context: string | null;
  authority: string | null;
  excerpt: string;
}

export interface RemediationDependencyImpact {
  direct_evidence_paths: string[];
  explicit_verified_dependencies: Array<{
    edge_type: string;
    source_id: string;
    target_id: string;
    status: 'VERIFIED' | 'DECLARED';
    evidence: string;
  }>;
  derived_potential_impact_nodes: string[];
  excluded_non_transitive_or_candidate_edges: number;
  unknown_downstream_dependencies: string[];
  impact_scope_note: string;
}

export interface RemediationEvidenceBundle {
  bundle_id: string;
  issue_id: string;
  finding_id: string;
  evidence_revision: string;
  category: NarrativeAuditCategory;
  classification: NarrativeFindingClassification;
  lifecycle_state: FindingLifecycleState | null;
  title: string;
  affected_entities: string[];
  applicable_rule: string;
  authority_classification: 'PRODUCTION_CANON' | 'REMODELING_PROPOSAL' | 'MIXED_OR_REVIEW';
  eligibility: RemediationEligibilityStatus;
  deterministic_candidate: boolean;
  requires_creator_decision: boolean;
  eligibility_rationale: string;
  source_locators: RemediationSourceLocator[];
  claim_operands: RemediationClaimOperand[];
  context_summary: {
    measurement_units: string[];
    denominators: string[];
    temporal_refs: string[];
    scopes: string[];
  };
  dependency_impact: RemediationDependencyImpact;
  required_post_correction_verification: string[];
  patch_generated: false;
  source_write_performed: false;
  auto_remediation_authorized: false;
}

export type EvidenceFreshnessStatus =
  | 'FRESH_EVIDENCE'
  | 'STALE_EVIDENCE_REVISION'
  | 'ISSUE_NO_LONGER_ACTIVE'
  | 'COVERAGE_LOST_INELIGIBLE'
  | 'SOURCE_COMMIT_MISMATCH'
  | 'SOURCE_BLOB_MISMATCH';

export interface RemediationBundleFreshnessResult {
  /** True ONLY when evidence is fresh AND live re-assessment proves deterministic eligibility (never trusts caller booleans). */
  valid: boolean;
  /** Separate evidence freshness flag (independent of deterministic patch eligibility or write authorization). */
  evidence_fresh: boolean;
  evidence_freshness_status: EvidenceFreshnessStatus;
  /** Eligibility recomputed live from current authoritative finding & source ownership (never trusted from caller bundle). */
  reassessed_eligibility: RemediationEligibilityStatus | null;
  /** True ONLY when live re-assessment confirms an unambiguous source-defined generated-field discrepancy. */
  deterministic_eligible: boolean;
  /** Write authorization is strictly separate from freshness & eligibility and always false in D.6 and E.1 dry-run. */
  write_authorized: false;
  status:
    | 'FRESH_ELIGIBLE'
    | 'FRESH_INELIGIBLE_NON_DETERMINISTIC'
    | 'FORGED_BUNDLE_ELIGIBILITY_REJECTED'
    | 'STALE_EVIDENCE_REVISION'
    | 'ISSUE_NO_LONGER_ACTIVE'
    | 'COVERAGE_LOST_INELIGIBLE'
    | 'SOURCE_COMMIT_MISMATCH'
    | 'SOURCE_BLOB_MISMATCH';
  reason: string;
  bundle_issue_id: string;
  bundle_evidence_revision: string;
  current_evidence_revision: string | null;
}

export interface RemediationEvidenceArtifact {
  schema_version: typeof REMEDIATION_SCHEMA;
  rules_version: string;
  generated_at: string;
  sources: {
    production_commit_sha: string;
    remodeling_commit_sha: string;
  };
  write_back_boundary: {
    source_writes_enabled: false;
    patch_generation_enabled: false;
    automated_pr_creation_enabled: false;
    phase_e_status: 'NOT_IMPLEMENTED_DEFERRED';
  };
  summary: {
    total_bundles: number;
    deterministic_generated_data_discrepancies: number;
    creator_decisions_required: number;
    insufficient_evidence: number;
    intentional_narrative_ambiguity: number;
    remodeling_proposal_divergence: number;
    historical_or_superseded_variation: number;
    unsupported_source_format: number;
    structurally_invalid_source_dataset: number;
    engineering_or_infrastructure_failure: number;
    coverage_lost_excluded: number;
  };
  bundles: RemediationEvidenceBundle[];
  coverage_lost_exclusions: Array<{
    issue_id: string;
    previous_finding_id: string | null;
    transition_basis: string;
    eligibility: 'UNSUPPORTED_SOURCE_FORMAT' | 'INSUFFICIENT_EVIDENCE';
    rationale: string;
  }>;
  limitations: string[];
  semantic_digest: string;
}
