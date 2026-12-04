/**
 * RS-AUTO-INTEGRITY-009 Phase D.6 — Structured Diagnostic Failure Contract.
 *
 * Pure domain module: zero I/O, zero external dependencies.
 *
 * Core invariants:
 *  - A structurally invalid dataset or integrity gate failure stops ordinary publication,
 *    preserves last-known-good local artifacts and live production deployment, and writes
 *    a separate sanitized diagnostic artifact strictly outside `artifacts/` and `dist/`.
 *  - Only genuinely available stage information is recorded; source SHAs, operands, and
 *    deployment status are NEVER fabricated.
 *  - Credentials, tokens, and authorization headers are NEVER included.
 *  - Diagnostic output NEVER authorizes deployment (`publication_eligibility` is always
 *    `BLOCKED_FOR_PUBLICATION`).
 */

export const DIAGNOSTIC_SCHEMA = 'reltroner-statistics-diagnostic.v1' as const;

export const DIAGNOSTIC_FAILURE_CATEGORIES = Object.freeze([
  'SOURCE_UNAVAILABLE',
  'SOURCE_IDENTITY_MISMATCH',
  'BLOB_INTEGRITY_MISMATCH',
  'UNSUPPORTED_SOURCE_CONTRACT',
  'MALFORMED_REQUIRED_DATA',
  'COMPOSITION_INVARIANT_VIOLATION',
  'EVIDENCE_VERIFICATION_FAILURE',
  'ARTIFACT_SCHEMA_FAILURE',
  'ANALYTICS_FAILURE',
  'BUILD_RUNTIME_VERIFICATION_FAILURE',
  'STALE_PUBLICATION_CANDIDATE',
  'INTERNAL_ENGINEERING_FAILURE',
] as const);
export type DiagnosticFailureCategory = (typeof DIAGNOSTIC_FAILURE_CATEGORIES)[number];

export const DIAGNOSTIC_FAILURE_STAGES = Object.freeze([
  'ingest',
  'deployment',
  'compare',
  'observations',
  'composition',
  'qa',
  'graph',
  'creative',
  'lifecycle',
  'remediation',
  'patch_proposals',
  'analytics',
  'decisions',
  'contracts',
  'build',
  'runtime',
  'freshness',
  'publish_eligibility',
] as const);
export type DiagnosticFailureStage = (typeof DIAGNOSTIC_FAILURE_STAGES)[number];

export interface DiagnosticVerifiedOperand {
  label: string;
  value: string;
  locator: string | null;
}

export interface DiagnosticReportArtifact {
  schema_version: typeof DIAGNOSTIC_SCHEMA;
  status: 'DEGRADED_RUN_BLOCKED';
  run_id: string;
  generated_at: string;
  statistics_commit: string | null;
  attempted_sources: {
    production_sha: string | null;
    remodeling_sha: string | null;
  };
  last_verified_sources: {
    production_sha: string | null;
    remodeling_sha: string | null;
    manifest_sha256: string | null;
    verified_at: string | null;
  };
  failure_stage: DiagnosticFailureStage;
  failure_code: string;
  failure_category: DiagnosticFailureCategory;
  applicable_rule: string | null;
  evidence_locator: string | null;
  sanitized_explanation: string;
  verified_operands: DiagnosticVerifiedOperand[];
  publication_eligibility: 'BLOCKED_FOR_PUBLICATION';
  last_known_good_preserved: {
    local_artifacts_intact: boolean;
    local_manifest_sha256: string | null;
    production_deployment_untouched: true;
    production_deployment_verification?: 'NOT_INDEPENDENTLY_VERIFIED_LOCAL_FAILURE_ONLY';
    limitation_note: string;
  };
  suggested_human_review_action: string;
  semantic_digest: string;
}
