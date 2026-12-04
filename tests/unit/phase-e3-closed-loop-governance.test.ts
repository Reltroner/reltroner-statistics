/**
 * RS-AUTO-INTEGRITY-009 Phase E.3 (Slice 13.1) & RS-WB-GOV-001 §6 — Autonomous Read-Only
 * Closed-Loop Reconciliation, Provenance, Lineages, Invariant Proof, Output Isolation,
 * Emergency Suspension & Zero-Source-Write Governance Tests.
 *
 * Strictly read-only, deterministic, in-memory fixtures. Zero live network calls, zero source
 * writes, zero real credentials, zero static secret literals.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { zipSync } from 'fflate';
import {
  assertIsolatedOutputDirectory,
  writeIsolatedJsonAndMarkdown,
} from '../../src/adapters/diagnostic-writer.ts';
import {
  ClosedLoopVerificationArtifactSchema,
  RetainedWriteBackExecutionReceiptSchema,
  WriteBackExecutionReceiptSchema,
} from '../../src/contracts/schemas.ts';
import type { ClosedLoopPullRequestSnapshot } from '../../src/domain/closed-loop.ts';
import type { CreativeArtifact } from '../../src/domain/creative.ts';
import type {
  FindingLifecycleArtifact,
  FindingLifecycleTransition,
  InvariantEvaluationStatus,
  VerifiedResolutionHistoryEntry,
} from '../../src/domain/lifecycle.ts';
import type { PatchProposalArtifact } from '../../src/domain/patch-proposal.ts';
import {
  WRITE_BACK_ACTIVATION_VARIABLE,
  WRITE_BACK_POLICY_VERSION,
  WRITE_BACK_PREFLIGHT_CHECK_IDS,
  WRITE_BACK_RECEIPT_SCHEMA,
  WRITE_BACK_TRUSTED_WORKFLOW_PATH,
  type WriteBackExecutionReceipt,
} from '../../src/domain/write-back.ts';
import { canonicalJson } from '../../src/engine/canonical.ts';
import {
  CLOSED_LOOP_POLICY_VERSION,
  CLOSED_LOOP_SCHEMA,
  deduplicateWriteBackReceipts,
  evaluateWriteBackActivation,
  reconcileClosedLoopVerification,
  renderClosedLoopSummaryMarkdown,
  verifyClosedLoopAnalysisParity,
  verifyWriteBackReceiptDigest,
  type RetainedWriteBackReceiptLike,
  type VerifiedWriteBackReceiptEnvelope,
} from '../../src/engine/creative-intelligence/index.ts';
import { sha256Hex } from '../../src/engine/git-objects.ts';
import {
  createReadOnlyStudioPrEvidenceReader,
  retrieveRetainedWriteBackReceipts,
  type RetainedReceiptActionsReader,
} from '../../scripts/lib/closed-loop-retrieval.ts';

const ROOT = path.resolve(import.meta.dirname, '..', '..');
const SHA_STATS = '7'.repeat(40);
const SHA_STUDIO_1 = '1'.repeat(40);
const SHA_STUDIO_2 = '2'.repeat(40);
const SHA_STUDIO_3 = '6'.repeat(40);
const SHA_REMOD_1 = 'b'.repeat(40);
const SHA_BLOB_ORIG = '3'.repeat(40);
const SHA_BLOB_NEW = '4'.repeat(40);
const ISSUE_ID = 'ISS-AABBCCDD1122';
const PROPOSAL_ID = 'PCH-112233445566';
const EVR_ID = 'EVR-998877665544';
const SEM_ID = 'a'.repeat(64);
const PLAN_DIGEST = 'd'.repeat(64);
const BOT_ACTOR = 'reltroner-statistics-write-back[bot]';
const BOT_BRANCH = 'bot/statistics-generated-fix/iss-aabbccdd1122-aaaaaaaaaaaa';
const TARGET_PATH = 'content/factions/alpha.md';
const FIELD_LOCATOR = 'content/factions/alpha.md#L15:col[2]:depeisit';
const GENERATED_AT = '2026-12-04T15:00:00Z';

function makeMetaBody(
  baseCommitSha = SHA_STUDIO_1,
  overrides: Partial<Record<string, string>> = {},
): string {
  const meta = canonicalJson({
    policy_version: WRITE_BACK_POLICY_VERSION,
    plan_digest: PLAN_DIGEST,
    proposal_id: PROPOSAL_ID,
    issue_id: ISSUE_ID,
    evidence_revision: EVR_ID,
    semantic_correction_id: SEM_ID,
    target_repository: 'Reltroner/reltroner-studio',
    target_path: TARGET_PATH,
    field_locator: FIELD_LOCATOR,
    expected_base_commit_sha: baseCommitSha,
    expected_original_blob_sha: SHA_BLOB_ORIG,
    expected_patched_blob_sha: SHA_BLOB_NEW,
    replacement_bytes_sha256: 'e'.repeat(64),
    ...overrides,
  });
  return `## Controlled Generated-Field Correction\n<!-- STATISTICS_WRITE_BACK_META ${meta} -->`;
}

function makeAllPassPreflight(): NonNullable<WriteBackExecutionReceipt['governance_preflight']> {
  return {
    all_required_passed: true,
    blocking_check_ids: [],
    unverifiable_check_ids: [],
    checks: WRITE_BACK_PREFLIGHT_CHECK_IDS.map((id) => ({ id, status: 'PASS', detail: 'fixture pass' })),
  };
}

function makeReceipt(overrides: Partial<WriteBackExecutionReceipt> = {}): WriteBackExecutionReceipt {
  const disposition = overrides.disposition ?? 'DRAFT_PR_CREATED';
  const isCreated = disposition === 'DRAFT_PR_CREATED';
  const baseCore = {
    schema_version: WRITE_BACK_RECEIPT_SCHEMA,
    policy_version: WRITE_BACK_POLICY_VERSION,
    run_id: overrides.run_id ?? 'run-e3-001',
    disposition,
    activation: overrides.activation ?? {
      config_variable: WRITE_BACK_ACTIVATION_VARIABLE,
      raw_value_present: true,
      malformed_value: false,
      enabled: disposition !== 'WRITE_BACK_DISABLED',
      auto_publish_var_ignored: true as const,
      reason: 'fixture',
    },
    provenance: overrides.provenance ?? {
      trusted_statistics_main_sha: SHA_STATS,
      published_statistics_commit_sha: SHA_STATS,
      artifact_provenance_verified: disposition !== 'WRITE_BACK_DISABLED',
      manifest_sha256: 'f'.repeat(64),
      patch_proposals_digest: 'c'.repeat(64),
      current_studio_main_sha: SHA_STUDIO_1,
      current_remodeling_main_sha: SHA_REMOD_1,
    },
    ...(overrides.governance_preflight
      ? { governance_preflight: overrides.governance_preflight }
      : isCreated
        ? { governance_preflight: makeAllPassPreflight() }
        : {}),
    plan_digest: overrides.plan_digest !== undefined ? overrides.plan_digest : (isCreated ? PLAN_DIGEST : null),
    token_provider_invoked: overrides.token_provider_invoked ?? isCreated,
    evaluated_proposal_id: overrides.evaluated_proposal_id !== undefined ? overrides.evaluated_proposal_id : (isCreated ? PROPOSAL_ID : null),
    issue_id: overrides.issue_id !== undefined ? overrides.issue_id : (isCreated ? ISSUE_ID : null),
    evidence_revision: overrides.evidence_revision !== undefined ? overrides.evidence_revision : (isCreated ? EVR_ID : null),
    semantic_correction_id: overrides.semantic_correction_id !== undefined ? overrides.semantic_correction_id : (isCreated ? SEM_ID : null),
    target_repository: overrides.target_repository !== undefined ? overrides.target_repository : (isCreated ? 'Reltroner/reltroner-studio' : null),
    target_path: overrides.target_path !== undefined ? overrides.target_path : (isCreated ? TARGET_PATH : null),
    expected_original_blob_sha: overrides.expected_original_blob_sha !== undefined ? overrides.expected_original_blob_sha : (isCreated ? SHA_BLOB_ORIG : null),
    expected_patched_blob_sha: overrides.expected_patched_blob_sha !== undefined ? overrides.expected_patched_blob_sha : (isCreated ? SHA_BLOB_NEW : null),
    remote_action: overrides.remote_action ?? {
      attempted: isCreated,
      branch_name: isCreated ? BOT_BRANCH : null,
      branch_created: isCreated,
      commit_sha: isCreated ? '5'.repeat(40) : null,
      pr_number: isCreated ? 101 : null,
      pr_url: isCreated ? 'https://github.com/Reltroner/reltroner-studio/pull/101' : null,
      pr_draft: isCreated ? true : null,
      existing_pr_number: null,
      existing_pr_url: null,
      existing_pr_status: null,
      reconciliation_performed: false,
    },
    limits: overrides.limits ?? {
      max_prs_per_run: 1 as const,
      prs_created_this_run: isCreated ? 1 : 0,
      max_open_bot_prs_global: 1 as const,
      observed_open_bot_prs_global: isCreated ? 0 : null,
      open_bot_pr_discovery_complete: isCreated ? true : null,
      open_bot_pr_numbers: [],
    },
    reason: overrides.reason ?? 'Fixture receipt',
    limitations: overrides.limitations ?? ['Fixture limitation'],
  };
  return {
    ...baseCore,
    executed_at: overrides.executed_at ?? GENERATED_AT,
    semantic_digest: sha256Hex(canonicalJson(baseCore)),
  };
}

function makeHistoricalE2110DisabledReceipt(runId: string, headSha: string): RetainedWriteBackReceiptLike {
  const core = {
    schema_version: WRITE_BACK_RECEIPT_SCHEMA,
    policy_version: 'E2-1.1.0-RS-WB-GOV-001',
    run_id: runId,
    disposition: 'WRITE_BACK_DISABLED' as const,
    activation: {
      config_variable: WRITE_BACK_ACTIVATION_VARIABLE,
      raw_value_present: false,
      malformed_value: false,
      enabled: false,
      auto_publish_var_ignored: true as const,
      reason: 'STATISTICS_WRITE_BACK_ENABLED is absent; standing default disabled.',
    },
    provenance: {
      trusted_statistics_main_sha: headSha,
      published_statistics_commit_sha: headSha,
      artifact_provenance_verified: false,
      manifest_sha256: null,
      patch_proposals_digest: null,
      current_studio_main_sha: null,
      current_remodeling_main_sha: null,
    },
    plan_digest: null,
    token_provider_invoked: false,
    evaluated_proposal_id: null,
    issue_id: null,
    evidence_revision: null,
    semantic_correction_id: null,
    target_repository: null,
    target_path: null,
    expected_original_blob_sha: null,
    expected_patched_blob_sha: null,
    remote_action: {
      attempted: false,
      branch_name: null,
      branch_created: false,
      commit_sha: null,
      pr_number: null,
      pr_url: null,
      pr_draft: null,
      existing_pr_number: null,
      existing_pr_url: null,
      existing_pr_status: null,
      reconciliation_performed: false,
    },
    limits: {
      max_prs_per_run: 1 as const,
      prs_created_this_run: 0,
    },
    reason: 'Write-back disabled in pre-WB-G09 run.',
    limitations: ['Historical E2-1.1.0 receipt'],
  };
  return {
    ...core,
    executed_at: GENERATED_AT,
    semantic_digest: sha256Hex(canonicalJson(core)),
  };
}

function makePrSnapshot(overrides: Partial<ClosedLoopPullRequestSnapshot> = {}): ClosedLoopPullRequestSnapshot {
  return {
    number: 101,
    url: 'https://github.com/Reltroner/reltroner-studio/pull/101',
    state: 'open',
    merged: false,
    merged_commit_sha: null,
    draft: true,
    head_ref: BOT_BRANCH,
    base_ref: 'main',
    author_login: BOT_ACTOR,
    author_type: 'Bot',
    head_repo_full_name: 'Reltroner/reltroner-studio',
    body: makeMetaBody(SHA_STUDIO_1),
    changed_paths: [TARGET_PATH],
    target_file_blob_sha: SHA_BLOB_NEW,
    ...overrides,
  };
}

function makeCreativeStub(opts: {
  productionSha?: string;
  remodelingSha?: string;
  creativeDigest?: string;
  invariantStatus?: InvariantEvaluationStatus | null;
  activeIssuePresent?: boolean;
} = {}): CreativeArtifact {
  const prodSha = opts.productionSha ?? SHA_STUDIO_2;
  const remodSha = opts.remodelingSha ?? SHA_REMOD_1;
  return {
    schema_version: 'reltroner-statistics-creative.v1',
    rules_version: '2.5.0',
    generated_at: GENERATED_AT,
    sources: {
      production_commit_sha: prodSha,
      remodeling_commit_sha: remodSha,
    },
    semantic_digest: opts.creativeDigest ?? '1'.repeat(64),
    audit_findings: opts.activeIssuePresent
      ? [{ issue_id: ISSUE_ID, classification: 'VERIFIED_CONTRADICTION' } as unknown as CreativeArtifact['audit_findings'][number]]
      : [],
    coverage: {
      invariant_evaluations: opts.invariantStatus
        ? [{
          invariant_id: 'profile-ancestry-derived:country:alpha:depeisit',
          rule_id: 'PROFILE_ANCESTRY_DERIVED_HEADCOUNT',
          entity_id: 'country:alpha',
          side: 'production',
          path: TARGET_PATH,
          locator: FIELD_LOCATOR,
          status: opts.invariantStatus,
          detail: `fixture invariant ${opts.invariantStatus}`,
        }]
        : [],
    },
  } as unknown as CreativeArtifact;
}

function makeLifecycle(
  transitions: FindingLifecycleTransition[],
  opts: {
    baselineStatus?: 'BASELINE_VERIFIED' | 'BASELINE_UNAVAILABLE';
    productionSha?: string;
    remodelingSha?: string;
    creativeDigest?: string;
    history?: VerifiedResolutionHistoryEntry[];
  } = {},
): FindingLifecycleArtifact {
  const baselineStatus = opts.baselineStatus ?? 'BASELINE_VERIFIED';
  const prodSha = opts.productionSha ?? SHA_STUDIO_2;
  const remodSha = opts.remodelingSha ?? SHA_REMOD_1;
  const creativeDigest = opts.creativeDigest ?? '1'.repeat(64);
  return {
    schema_version: 'reltroner-statistics-lifecycle.v1',
    rules_version: '2.5.0',
    generated_at: GENERATED_AT,
    baseline_status: baselineStatus,
    baseline_unavailable_reason: baselineStatus === 'BASELINE_VERIFIED' ? null : 'missing',
    current_snapshot: {
      statistics_commit: SHA_STATS,
      production_sha: prodSha,
      remodeling_sha: remodSha,
      creative_rules_version: '2.5.0',
      p0r_rules_version: 'P0R-2.0.0',
      creative_semantic_digest: creativeDigest,
      audit_semantic_digest: '2'.repeat(64),
      manifest_sha256: '3'.repeat(64),
    },
    baseline_snapshot: baselineStatus === 'BASELINE_VERIFIED' ? {
      statistics_commit: SHA_STATS,
      production_sha: SHA_STUDIO_1,
      remodeling_sha: remodSha,
      creative_rules_version: '2.5.0',
      p0r_rules_version: 'P0R-2.0.0',
      creative_semantic_digest: '4'.repeat(64),
      audit_semantic_digest: '5'.repeat(64),
      manifest_sha256: '6'.repeat(64),
    } : null,
    change_attribution: {
      production_source_changed: prodSha !== SHA_STUDIO_1,
      remodeling_source_changed: false,
      creative_rules_changed: false,
      p0r_rules_changed: false,
      snapshot_unchanged: prodSha === SHA_STUDIO_1,
    },
    reopening_history_status: 'VERIFIED_HISTORY_AVAILABLE',
    summary: {
      total_current_findings: transitions.filter((t) => t.current_issue_id !== null).length,
      new_findings: transitions.filter((t) => t.state === 'NEW').length,
      persistent_findings: transitions.filter((t) => t.state === 'PERSISTENT').length,
      changed_findings: transitions.filter((t) => t.state === 'CHANGED').length,
      verified_resolutions: transitions.filter((t) => t.state === 'RESOLVED_VERIFIED').length,
      coverage_loss_events: transitions.filter((t) => t.state === 'COVERAGE_LOST').length,
      reclassified_findings: transitions.filter((t) => t.state === 'RECLASSIFIED').length,
      rule_driven_reclassifications: 0,
      reopened_issues: transitions.filter((t) => t.state === 'REOPENED').length,
      baseline_unavailable_findings: 0,
      p0r_drift_findings_current: 0,
      p0r_drift_findings_baseline: 0,
      p0r_drift_delta: 0,
      verified_semantic_contradictions_current: transitions.filter((t) => t.current_issue_id !== null).length,
      verified_semantic_contradictions_baseline: 1,
      verified_semantic_contradictions_delta: transitions.filter((t) => t.current_issue_id !== null).length - 1,
      coverage_delta: {
        inspected_documents_delta: 0,
        populated_fact_families_delta: 0,
        facts_extracted_delta: 0,
        pairs_compared_delta: 0,
        extraction_failures_delta: 0,
      },
    },
    transitions,
    verified_resolution_history: opts.history ?? [],
    retention_policy: {
      mechanism: 'fixture',
      local_retention: 'fixture',
      ci_artifact_retention_days: 14,
      release_artifact_retention_days: 90,
      git_commit_state_storage: false,
      limitations: [],
    },
    interpretation_notes: [],
    semantic_digest: '8'.repeat(64),
  };
}

function makeTransition(
  state: FindingLifecycleTransition['state'],
  basis: FindingLifecycleTransition['transition_basis'],
  overrides: Partial<FindingLifecycleTransition> = {},
): FindingLifecycleTransition {
  const isClosed = state === 'RESOLVED_VERIFIED' || state === 'COVERAGE_LOST';
  return {
    previous_issue_id: ISSUE_ID,
    current_issue_id: isClosed ? null : ISSUE_ID,
    previous_finding_id: 'NAF-AABBCCDD1122',
    current_finding_id: isClosed ? null : 'NAF-AABBCCDD1122',
    state,
    previous_classification: 'VERIFIED_CONTRADICTION',
    current_classification: isClosed ? null : 'VERIFIED_CONTRADICTION',
    previous_evidence_revision: EVR_ID,
    current_evidence_revision: isClosed ? null : EVR_ID,
    previous_sources: { production_sha: SHA_STUDIO_1, remodeling_sha: SHA_REMOD_1 },
    current_sources: { production_sha: SHA_STUDIO_2, remodeling_sha: SHA_REMOD_1 },
    previous_rules_version: '2.5.0',
    current_rules_version: '2.5.0',
    rule_id: 'PROFILE_ANCESTRY_DERIVED_HEADCOUNT',
    category: 'CONFLICTING_EXPLICIT_FACTS',
    title: 'Fixture ancestry derived headcount',
    affected_entities: ['country:alpha'],
    transition_basis: basis,
    coverage_status: state === 'COVERAGE_LOST' ? 'COVERAGE_LOST' : 'VERIFIED_COVERED',
    reopening_status: state === 'REOPENED' ? 'VERIFIED_REOPENED' : 'NOT_REOPENED',
    supporting_evidence: ['fixture'],
    explanation: 'fixture transition',
    ...overrides,
  };
}

function makePatchArtifact(
  hasIssue: boolean,
  opts: { productionSha?: string; remodelingSha?: string } = {},
): PatchProposalArtifact {
  const core = {
    schema_version: 'reltroner-statistics-patch-proposals.v1' as const,
    rules_version: '2.5.0',
    sources: {
      production_commit_sha: opts.productionSha ?? SHA_STUDIO_2,
      remodeling_commit_sha: opts.remodelingSha ?? SHA_REMOD_1,
    },
    write_back_boundary: {
      dry_run_only: true as const,
      source_writes_enabled: false as const,
      automated_pr_creation_enabled: false as const,
      write_credentials_required: false as const,
      phase_e1_scope: 'DRY_RUN_VERIFIED_PROPOSALS_ONLY' as const,
      phase_e2_pr_automation: 'NOT_IMPLEMENTED_DEFERRED' as const,
      phase_e3_canon_ratification: 'NOT_IMPLEMENTED_DEFERRED' as const,
    },
    supported_rules: [],
    deferred_rules: [],
    summary: {
      total_bundles_inspected: hasIssue ? 1 : 0,
      eligible_bundles_evaluated: hasIssue ? 1 : 0,
      verified_proposals: hasIssue ? 1 : 0,
      rejected_candidates: 0,
      empty_proposal_set_valid: true,
    },
    proposals: hasIssue ? [{ issue_id: ISSUE_ID } as unknown as PatchProposalArtifact['proposals'][number]] : [],
    rejected_candidates: [],
    limitations: ['fixture'],
  };
  return {
    ...core,
    generated_at: GENERATED_AT,
    semantic_digest: sha256Hex(canonicalJson(core)),
  };
}

// ------------------------------------------------------------------ E3-1: Empty vs disabled/no-action receipts
test('E3-1: empty verified history yields VERIFIED_EMPTY_HISTORY while disabled/no-eligible/pre-branch cap receipts yield NO_WRITE_BACK_ACTIONS_TO_RECONCILE', () => {
  const empty = reconcileClosedLoopVerification({
    generated_at: GENERATED_AT,
    reconciliation_mode: 'SYNTHETIC_FIXTURE_RECONCILIATION',
    statistics_commit: SHA_STATS,
    production_commit_sha: SHA_STUDIO_1,
    remodeling_commit_sha: SHA_REMOD_1,
    write_back_receipts: [],
    current_creative: makeCreativeStub({ productionSha: SHA_STUDIO_1 }),
    current_lifecycle: makeLifecycle([], { productionSha: SHA_STUDIO_1 }),
    current_patch_proposals: makePatchArtifact(false, { productionSha: SHA_STUDIO_1 }),
  });
  ClosedLoopVerificationArtifactSchema.parse(empty);
  assert.equal(empty.schema_version, CLOSED_LOOP_SCHEMA);
  assert.equal(empty.policy_version, CLOSED_LOOP_POLICY_VERSION);
  assert.equal(empty.reconciliation_mode, 'SYNTHETIC_FIXTURE_RECONCILIATION');
  assert.equal(empty.overall_status, 'VERIFIED_EMPTY_HISTORY');
  assert.equal(empty.receipt_history.status, 'VERIFIED_EMPTY_HISTORY');
  assert.equal(empty.sources.analysis_parity_verified, true);
  assert.equal(empty.boundary.read_only_reconciliation, true);
  assert.equal(empty.boundary.source_writes_performed, false);
  assert.equal(empty.boundary.persistent_database_used, false);
  assert.equal(empty.records.length, 0);

  const disabledReceipt = makeReceipt({ run_id: 'gh-wb-disabled', disposition: 'WRITE_BACK_DISABLED' });
  WriteBackExecutionReceiptSchema.parse(disabledReceipt);
  const noEligibleReceipt = makeReceipt({ run_id: 'gh-wb-empty', disposition: 'NO_ELIGIBLE_PROPOSALS' });
  WriteBackExecutionReceiptSchema.parse(noEligibleReceipt);
  const globalCapReceipt = makeReceipt({
    run_id: 'gh-wb-cap',
    disposition: 'GLOBAL_OPEN_PR_LIMIT_REACHED',
    remote_action: {
      attempted: false,
      branch_name: null,
      branch_created: false,
      commit_sha: null,
      pr_number: null,
      pr_url: null,
      pr_draft: null,
      existing_pr_number: 95,
      existing_pr_url: 'https://github.com/Reltroner/reltroner-studio/pull/95',
      existing_pr_status: 'OPEN_CURRENT',
      reconciliation_performed: false,
    },
    limits: {
      max_prs_per_run: 1,
      prs_created_this_run: 0,
      max_open_bot_prs_global: 1,
      observed_open_bot_prs_global: 1,
      open_bot_pr_discovery_complete: true,
      open_bot_pr_numbers: [95],
    },
  });
  WriteBackExecutionReceiptSchema.parse(globalCapReceipt);
  const res = reconcileClosedLoopVerification({
    generated_at: GENERATED_AT,
    reconciliation_mode: 'SYNTHETIC_FIXTURE_RECONCILIATION',
    statistics_commit: SHA_STATS,
    production_commit_sha: SHA_STUDIO_1,
    remodeling_commit_sha: SHA_REMOD_1,
    write_back_receipts: [disabledReceipt, noEligibleReceipt, globalCapReceipt],
    current_creative: makeCreativeStub({ productionSha: SHA_STUDIO_1 }),
    current_lifecycle: makeLifecycle([], { productionSha: SHA_STUDIO_1 }),
    current_patch_proposals: makePatchArtifact(false, { productionSha: SHA_STUDIO_1 }),
  });
  ClosedLoopVerificationArtifactSchema.parse(res);
  assert.equal(res.overall_status, 'NO_WRITE_BACK_ACTIONS_TO_RECONCILE');
  assert.equal(res.summary.receipts_inspected, 3);
  assert.equal(res.summary.actionable_records, 0);
  assert.equal(res.summary.no_write_back_actions, 3);
  const capRec = res.records.find((r) => r.source_receipt_run_id === 'gh-wb-cap');
  assert.equal(capRec?.pr_number, null);
  assert.equal(capRec?.blocking_pr_number, 95);
});

// ------------------------------------------------------------------ E3-2: Pending creator review
test('E3-2: open current authentic bot draft PR reconciles as PENDING_CREATOR_REVIEW', () => {
  const res = reconcileClosedLoopVerification({
    generated_at: GENERATED_AT,
    reconciliation_mode: 'SYNTHETIC_FIXTURE_RECONCILIATION',
    statistics_commit: SHA_STATS,
    production_commit_sha: SHA_STUDIO_1,
    remodeling_commit_sha: SHA_REMOD_1,
    write_back_receipts: [makeReceipt()],
    observed_pull_requests: [makePrSnapshot({ state: 'open', merged: false })],
    expected_bot_actor_login: BOT_ACTOR,
    current_creative: makeCreativeStub({ productionSha: SHA_STUDIO_1, invariantStatus: 'EXECUTED_FAIL', activeIssuePresent: true }),
    current_lifecycle: makeLifecycle([makeTransition('PERSISTENT', 'UNCHANGED_SNAPSHOT')], { productionSha: SHA_STUDIO_1 }),
    current_patch_proposals: makePatchArtifact(true, { productionSha: SHA_STUDIO_1 }),
  });
  ClosedLoopVerificationArtifactSchema.parse(res);
  assert.equal(res.overall_status, 'PENDING_CREATOR_REVIEW');
  assert.equal(res.records[0]?.status, 'PENDING_CREATOR_REVIEW');
  assert.equal(res.records[0]?.pr_authentic_bot_owned, true);
  assert.equal(res.records[0]?.lineage_verified, true);
  assert.equal(res.records[0]?.verified_resolution_proven, false);
});

// ------------------------------------------------------------------ E3-3: Stale or superseded PR
test('E3-3: open bot PR behind current Studio main or closed unmerged reconciles as STALE_OR_SUPERSEDED', () => {
  const staleOpen = reconcileClosedLoopVerification({
    generated_at: GENERATED_AT,
    reconciliation_mode: 'SYNTHETIC_FIXTURE_RECONCILIATION',
    statistics_commit: SHA_STATS,
    production_commit_sha: SHA_STUDIO_2,
    remodeling_commit_sha: SHA_REMOD_1,
    write_back_receipts: [makeReceipt()],
    observed_pull_requests: [makePrSnapshot({ state: 'open', merged: false })],
    expected_bot_actor_login: BOT_ACTOR,
    current_creative: makeCreativeStub({ productionSha: SHA_STUDIO_2, invariantStatus: 'EXECUTED_FAIL', activeIssuePresent: true }),
    current_lifecycle: makeLifecycle([makeTransition('PERSISTENT', 'UNRELATED_SOURCE_CHANGE')], { productionSha: SHA_STUDIO_2 }),
    current_patch_proposals: makePatchArtifact(true, { productionSha: SHA_STUDIO_2 }),
  });
  ClosedLoopVerificationArtifactSchema.parse(staleOpen);
  assert.equal(staleOpen.overall_status, 'ATTENTION_REQUIRED');
  assert.equal(staleOpen.records[0]?.status, 'STALE_OR_SUPERSEDED');

  const closedUnmerged = reconcileClosedLoopVerification({
    generated_at: GENERATED_AT,
    reconciliation_mode: 'SYNTHETIC_FIXTURE_RECONCILIATION',
    statistics_commit: SHA_STATS,
    production_commit_sha: SHA_STUDIO_1,
    remodeling_commit_sha: SHA_REMOD_1,
    write_back_receipts: [makeReceipt()],
    observed_pull_requests: [makePrSnapshot({ state: 'closed', merged: false })],
    expected_bot_actor_login: BOT_ACTOR,
    current_creative: makeCreativeStub({ productionSha: SHA_STUDIO_1, invariantStatus: 'EXECUTED_FAIL', activeIssuePresent: true }),
    current_lifecycle: makeLifecycle([makeTransition('PERSISTENT', 'UNCHANGED_SNAPSHOT')], { productionSha: SHA_STUDIO_1 }),
    current_patch_proposals: makePatchArtifact(true, { productionSha: SHA_STUDIO_1 }),
  });
  ClosedLoopVerificationArtifactSchema.parse(closedUnmerged);
  assert.equal(closedUnmerged.records[0]?.status, 'STALE_OR_SUPERSEDED');
});

// ------------------------------------------------------------------ E3-4: Closed verified resolved
test('E3-4: creator-merged bot PR + verified commit ancestry + lineage + invariant EXECUTED_PASS + Phase D.5 RESOLVED_VERIFIED yields CLOSED_VERIFIED_RESOLVED', () => {
  const res = reconcileClosedLoopVerification({
    generated_at: GENERATED_AT,
    reconciliation_mode: 'SYNTHETIC_FIXTURE_RECONCILIATION',
    statistics_commit: SHA_STATS,
    production_commit_sha: SHA_STUDIO_2,
    remodeling_commit_sha: SHA_REMOD_1,
    write_back_receipts: [makeReceipt()],
    observed_pull_requests: [
      makePrSnapshot({
        state: 'closed',
        merged: true,
        merged_commit_sha: SHA_STUDIO_2,
        merge_commit_included_in_analyzed_production: true,
      }),
    ],
    expected_bot_actor_login: BOT_ACTOR,
    current_creative: makeCreativeStub({ productionSha: SHA_STUDIO_2, invariantStatus: 'EXECUTED_PASS', activeIssuePresent: false }),
    current_lifecycle: makeLifecycle([makeTransition('RESOLVED_VERIFIED', 'SOURCE_CORRECTION_VERIFIED')], { productionSha: SHA_STUDIO_2 }),
    current_patch_proposals: makePatchArtifact(false, { productionSha: SHA_STUDIO_2 }),
  });
  ClosedLoopVerificationArtifactSchema.parse(res);
  assert.equal(res.overall_status, 'ALL_RECONCILED_VERIFIED');
  assert.equal(res.summary.closed_verified_resolved, 1);
  assert.equal(res.records[0]?.status, 'CLOSED_VERIFIED_RESOLVED');
  assert.equal(res.records[0]?.lineage_verified, true);
  assert.equal(res.records[0]?.target_field_invariant_status, 'EXECUTED_PASS');
  assert.equal(res.records[0]?.merge_commit_included_in_analyzed_production, true);
  assert.equal(res.records[0]?.verified_resolution_proven, true);
});

// ------------------------------------------------------------------ E3-5: Coverage loss never promoted to resolved
test('E3-5: merged bot PR with COVERAGE_LOST or unavailable baseline reconciles as CLOSED_COVERAGE_LOST_UNVERIFIED', () => {
  const covLost = reconcileClosedLoopVerification({
    generated_at: GENERATED_AT,
    reconciliation_mode: 'SYNTHETIC_FIXTURE_RECONCILIATION',
    statistics_commit: SHA_STATS,
    production_commit_sha: SHA_STUDIO_2,
    remodeling_commit_sha: SHA_REMOD_1,
    write_back_receipts: [makeReceipt()],
    observed_pull_requests: [
      makePrSnapshot({
        state: 'closed',
        merged: true,
        merged_commit_sha: SHA_STUDIO_2,
        merge_commit_included_in_analyzed_production: true,
      }),
    ],
    expected_bot_actor_login: BOT_ACTOR,
    current_creative: makeCreativeStub({ productionSha: SHA_STUDIO_2, invariantStatus: null }),
    current_lifecycle: makeLifecycle([makeTransition('COVERAGE_LOST', 'EXTRACTION_FAILURE')], { productionSha: SHA_STUDIO_2 }),
    current_patch_proposals: makePatchArtifact(false, { productionSha: SHA_STUDIO_2 }),
  });
  ClosedLoopVerificationArtifactSchema.parse(covLost);
  assert.equal(covLost.overall_status, 'ATTENTION_REQUIRED');
  assert.equal(covLost.records[0]?.status, 'CLOSED_COVERAGE_LOST_UNVERIFIED');
  assert.equal(covLost.records[0]?.verified_resolution_proven, false);

  const noBaseline = reconcileClosedLoopVerification({
    generated_at: GENERATED_AT,
    reconciliation_mode: 'SYNTHETIC_FIXTURE_RECONCILIATION',
    statistics_commit: SHA_STATS,
    production_commit_sha: SHA_STUDIO_2,
    remodeling_commit_sha: SHA_REMOD_1,
    write_back_receipts: [makeReceipt()],
    observed_pull_requests: [
      makePrSnapshot({
        state: 'closed',
        merged: true,
        merged_commit_sha: SHA_STUDIO_2,
        merge_commit_included_in_analyzed_production: true,
      }),
    ],
    expected_bot_actor_login: BOT_ACTOR,
    current_creative: makeCreativeStub({ productionSha: SHA_STUDIO_2, invariantStatus: 'EXECUTED_PASS' }),
    current_lifecycle: makeLifecycle([], { baselineStatus: 'BASELINE_UNAVAILABLE', productionSha: SHA_STUDIO_2 }),
    current_patch_proposals: makePatchArtifact(false, { productionSha: SHA_STUDIO_2 }),
  });
  ClosedLoopVerificationArtifactSchema.parse(noBaseline);
  assert.equal(noBaseline.records[0]?.status, 'CLOSED_COVERAGE_LOST_UNVERIFIED');
  assert.equal(noBaseline.records[0]?.verified_resolution_proven, false);
});

// ------------------------------------------------------------------ E3-6: Reopened regression
test('E3-6: merged bot PR whose issue recurs AFTER proven prior verified resolution yields REOPENED_REGRESSION', () => {
  const reopened = reconcileClosedLoopVerification({
    generated_at: GENERATED_AT,
    reconciliation_mode: 'SYNTHETIC_FIXTURE_RECONCILIATION',
    statistics_commit: SHA_STATS,
    production_commit_sha: SHA_STUDIO_3,
    remodeling_commit_sha: SHA_REMOD_1,
    write_back_receipts: [makeReceipt()],
    observed_pull_requests: [
      makePrSnapshot({
        state: 'closed',
        merged: true,
        merged_commit_sha: SHA_STUDIO_2,
        merge_commit_included_in_analyzed_production: true,
      }),
    ],
    expected_bot_actor_login: BOT_ACTOR,
    current_creative: makeCreativeStub({ productionSha: SHA_STUDIO_3, invariantStatus: 'EXECUTED_FAIL', activeIssuePresent: true }),
    current_lifecycle: makeLifecycle(
      [makeTransition('REOPENED', 'REOPENED_AFTER_VERIFIED_RESOLUTION')],
      {
        productionSha: SHA_STUDIO_3,
        history: [{
          issue_id: ISSUE_ID,
          resolved_in_production_sha: SHA_STUDIO_2,
          resolved_in_remodeling_sha: SHA_REMOD_1,
          resolved_in_rules_version: '2.5.0',
          resolved_in_creative_digest: '1'.repeat(64),
          resolved_evidence_revision: EVR_ID,
          transition_basis: 'SOURCE_CORRECTION_VERIFIED',
        }],
      },
    ),
    current_patch_proposals: makePatchArtifact(true, { productionSha: SHA_STUDIO_3 }),
  });
  ClosedLoopVerificationArtifactSchema.parse(reopened);
  assert.equal(reopened.overall_status, 'ATTENTION_REQUIRED');
  assert.equal(reopened.summary.reopened_regression, 1);
  assert.equal(reopened.records[0]?.status, 'REOPENED_REGRESSION');
  assert.equal(reopened.records[0]?.prior_verified_resolution_present, true);
  assert.equal(reopened.records[0]?.verified_resolution_proven, false);
});

// ------------------------------------------------------------------ E3-7: Partial operation & spoofed PR ownership
test('E3-7: partial write-back failure or spoofed non-bot PR reconciles as PARTIAL_OPERATION_UNRESOLVED', () => {
  const partialReceipt = makeReceipt({
    run_id: 'run-partial',
    disposition: 'PARTIAL_OPERATION_REQUIRES_REVIEW',
    remote_action: {
      attempted: true,
      branch_name: BOT_BRANCH,
      branch_created: true,
      commit_sha: '5'.repeat(40),
      pr_number: null,
      pr_url: null,
      pr_draft: null,
      existing_pr_number: null,
      existing_pr_url: null,
      existing_pr_status: null,
      reconciliation_performed: true,
    },
    limits: {
      max_prs_per_run: 1,
      prs_created_this_run: 0,
      max_open_bot_prs_global: 1,
      observed_open_bot_prs_global: 0,
      open_bot_pr_discovery_complete: true,
      open_bot_pr_numbers: [],
    },
  });
  const resPartial = reconcileClosedLoopVerification({
    generated_at: GENERATED_AT,
    reconciliation_mode: 'SYNTHETIC_FIXTURE_RECONCILIATION',
    statistics_commit: SHA_STATS,
    production_commit_sha: SHA_STUDIO_1,
    remodeling_commit_sha: SHA_REMOD_1,
    write_back_receipts: [partialReceipt],
    current_creative: makeCreativeStub({ productionSha: SHA_STUDIO_1 }),
    current_lifecycle: makeLifecycle([], { productionSha: SHA_STUDIO_1 }),
    current_patch_proposals: makePatchArtifact(true, { productionSha: SHA_STUDIO_1 }),
  });
  ClosedLoopVerificationArtifactSchema.parse(resPartial);
  assert.equal(resPartial.records[0]?.status, 'PARTIAL_OPERATION_UNRESOLVED');

  const resSpoofed = reconcileClosedLoopVerification({
    generated_at: GENERATED_AT,
    reconciliation_mode: 'SYNTHETIC_FIXTURE_RECONCILIATION',
    statistics_commit: SHA_STATS,
    production_commit_sha: SHA_STUDIO_1,
    remodeling_commit_sha: SHA_REMOD_1,
    write_back_receipts: [makeReceipt()],
    observed_pull_requests: [makePrSnapshot({ author_login: 'spoof-user', author_type: 'User' })],
    expected_bot_actor_login: BOT_ACTOR,
    current_creative: makeCreativeStub({ productionSha: SHA_STUDIO_1 }),
    current_lifecycle: makeLifecycle([], { productionSha: SHA_STUDIO_1 }),
    current_patch_proposals: makePatchArtifact(true, { productionSha: SHA_STUDIO_1 }),
  });
  ClosedLoopVerificationArtifactSchema.parse(resSpoofed);
  assert.equal(resSpoofed.records[0]?.status, 'PARTIAL_OPERATION_UNRESOLVED');
  assert.equal(resSpoofed.records[0]?.pr_authentic_bot_owned, false);
});

// ------------------------------------------------------------------ E3-8: Determinism & markdown summary
test('E3-8: semantic_digest is deterministic across generated_at timestamps and summary markdown is sanitized', () => {
  const baseArgs = {
    reconciliation_mode: 'SYNTHETIC_FIXTURE_RECONCILIATION' as const,
    statistics_commit: SHA_STATS,
    production_commit_sha: SHA_STUDIO_2,
    remodeling_commit_sha: SHA_REMOD_1,
    write_back_receipts: [makeReceipt()],
    observed_pull_requests: [
      makePrSnapshot({
        state: 'closed',
        merged: true,
        merged_commit_sha: SHA_STUDIO_2,
        merge_commit_included_in_analyzed_production: true,
      }),
    ],
    expected_bot_actor_login: BOT_ACTOR,
    current_creative: makeCreativeStub({ productionSha: SHA_STUDIO_2, invariantStatus: 'EXECUTED_PASS' }),
    current_lifecycle: makeLifecycle([makeTransition('RESOLVED_VERIFIED', 'SOURCE_CORRECTION_VERIFIED')], { productionSha: SHA_STUDIO_2 }),
    current_patch_proposals: makePatchArtifact(false, { productionSha: SHA_STUDIO_2 }),
  };
  const a = reconcileClosedLoopVerification({ ...baseArgs, generated_at: '2026-12-04T15:00:00Z' });
  const b = reconcileClosedLoopVerification({ ...baseArgs, generated_at: '2026-12-04T16:30:00Z' });
  assert.equal(a.semantic_digest, b.semantic_digest);
  const md = renderClosedLoopSummaryMarkdown(a);
  assert.match(md, /CLOSED_VERIFIED_RESOLVED/);
  assert.match(md, /source_writes_performed=false/);
  assert.match(md, /SYNTHETIC_FIXTURE_RECONCILIATION/);
});

// ------------------------------------------------------------------ E3-9: Static zero-source-writes & isolation audit
test('E3-9: Phase E.3 closed-loop modules perform ZERO source writes and stay isolated from public REST/MCP', () => {
  const e3Files = [
    path.join(ROOT, 'src', 'domain', 'closed-loop.ts'),
    path.join(ROOT, 'src', 'engine', 'creative-intelligence', 'closed-loop.ts'),
    path.join(ROOT, 'scripts', 'lib', 'closed-loop-retrieval.ts'),
    path.join(ROOT, 'scripts', 'reconcile-closed-loop.ts'),
  ];
  for (const fp of e3Files) {
    const src = fs.readFileSync(fp, 'utf8');
    assert.equal(
      /createGitHubRestWriteBackAdapter|createBranch|commitSingleFileOnBotBranch|createDraftPullRequest|acquireInstallationToken|method:\s*['"](POST|PUT|PATCH|DELETE)['"]/i.test(src),
      false,
      `${path.basename(fp)} must NEVER perform source writes or touch write adapters/methods`,
    );
    assert.equal(
      /process\.env\.STUDIO_WRITE_BACK_TOKEN|WRITE_BACK_GITHUB_APP_PRIVATE_KEY/.test(src),
      false,
      `${path.basename(fp)} must NEVER read write-back credentials`,
    );
  }
  const publicDirs = [path.join(ROOT, 'src', 'api'), path.join(ROOT, 'functions')];
  const walk = (dir: string): string[] => fs.readdirSync(dir, { withFileTypes: true }).flatMap((d) =>
    d.isDirectory() ? walk(path.join(dir, d.name)) : [path.join(dir, d.name)],
  );
  for (const dir of publicDirs) {
    for (const file of walk(dir)) {
      const src = fs.readFileSync(file, 'utf8');
      assert.equal(/closed-loop|reconcile-closed-loop/i.test(src), false, `${path.relative(ROOT, file)} must stay isolated from internal E.3 reconciliation`);
    }
  }
});

// ------------------------------------------------------------------ E3-10: Emergency suspension preserves read-only analysis
test('E3-10: all emergency suspension settings halt write-back while preserving read-only analysis and STATISTICS_AUTO_PUBLISH_ENABLED independence', () => {
  for (const suspendedValue of [undefined, null, '', 'false', '0', 'SUSPENDED']) {
    const gate = evaluateWriteBackActivation(suspendedValue);
    assert.equal(gate.enabled, false);
    assert.equal(gate.auto_publish_var_ignored, true);
  }
  const ciWf = fs.readFileSync(path.join(ROOT, '.github', 'workflows', 'ci.yml'), 'utf8');
  assert.equal(/STATISTICS_WRITE_BACK_ENABLED|STUDIO_WRITE_BACK_TOKEN/.test(ciWf), false);
  const releaseWf = fs.readFileSync(path.join(ROOT, '.github', 'workflows', 'release.yml'), 'utf8');
  assert.equal(/STATISTICS_WRITE_BACK_ENABLED|STUDIO_WRITE_BACK_TOKEN/.test(releaseWf), false);
  assert.match(releaseWf, /STATISTICS_AUTO_PUBLISH_ENABLED/);
});

// ------------------------------------------------------------------ E3-11: MERGED_AWAITING_ANALYSIS vs MERGED_NOT_RESOLVED
test('E3-11: distinguishes MERGED_AWAITING_ANALYSIS (pre-merge analyzed snapshot) from MERGED_NOT_RESOLVED (post-merge persistence without prior verified resolution)', () => {
  const awaiting = reconcileClosedLoopVerification({
    generated_at: GENERATED_AT,
    reconciliation_mode: 'SYNTHETIC_FIXTURE_RECONCILIATION',
    statistics_commit: SHA_STATS,
    production_commit_sha: SHA_STUDIO_1,
    remodeling_commit_sha: SHA_REMOD_1,
    write_back_receipts: [makeReceipt()],
    observed_pull_requests: [
      makePrSnapshot({
        state: 'closed',
        merged: true,
        merged_commit_sha: SHA_STUDIO_2,
        merge_commit_included_in_analyzed_production: false,
      }),
    ],
    expected_bot_actor_login: BOT_ACTOR,
    current_creative: makeCreativeStub({ productionSha: SHA_STUDIO_1, invariantStatus: 'EXECUTED_FAIL', activeIssuePresent: true }),
    current_lifecycle: makeLifecycle([makeTransition('PERSISTENT', 'UNCHANGED_SNAPSHOT')], { productionSha: SHA_STUDIO_1 }),
    current_patch_proposals: makePatchArtifact(true, { productionSha: SHA_STUDIO_1 }),
  });
  ClosedLoopVerificationArtifactSchema.parse(awaiting);
  assert.equal(awaiting.overall_status, 'PENDING_CREATOR_REVIEW');
  assert.equal(awaiting.summary.merged_awaiting_analysis, 1);
  assert.equal(awaiting.records[0]?.status, 'MERGED_AWAITING_ANALYSIS');
  assert.equal(awaiting.records[0]?.verified_resolution_proven, false);

  // Now Studio main HAS been analyzed post-merge, yet discrepancy still persists with NO prior verified resolution
  const notResolved = reconcileClosedLoopVerification({
    generated_at: GENERATED_AT,
    reconciliation_mode: 'SYNTHETIC_FIXTURE_RECONCILIATION',
    statistics_commit: SHA_STATS,
    production_commit_sha: SHA_STUDIO_2,
    remodeling_commit_sha: SHA_REMOD_1,
    write_back_receipts: [makeReceipt()],
    observed_pull_requests: [
      makePrSnapshot({
        state: 'closed',
        merged: true,
        merged_commit_sha: SHA_STUDIO_2,
        merge_commit_included_in_analyzed_production: true,
      }),
    ],
    expected_bot_actor_login: BOT_ACTOR,
    current_creative: makeCreativeStub({ productionSha: SHA_STUDIO_2, invariantStatus: 'EXECUTED_FAIL', activeIssuePresent: true }),
    current_lifecycle: makeLifecycle([makeTransition('PERSISTENT', 'UNRELATED_SOURCE_CHANGE')], { productionSha: SHA_STUDIO_2 }),
    current_patch_proposals: makePatchArtifact(true, { productionSha: SHA_STUDIO_2 }),
  });
  ClosedLoopVerificationArtifactSchema.parse(notResolved);
  assert.equal(notResolved.overall_status, 'ATTENTION_REQUIRED');
  assert.equal(notResolved.summary.merged_not_resolved, 1);
  assert.equal(notResolved.summary.reopened_regression, 0);
  assert.equal(notResolved.records[0]?.status, 'MERGED_NOT_RESOLVED');
  assert.equal(notResolved.records[0]?.prior_verified_resolution_present, false);
});

// ------------------------------------------------------------------ E3-12: Disappearance without invariant EXECUTED_PASS or lineage proof
test('E3-12: finding disappearance without target-field invariant EXECUTED_PASS or exact single-file lineage NEVER yields CLOSED_VERIFIED_RESOLVED', () => {
  // Case A: RESOLVED_VERIFIED in lifecycle, but invariant_evaluations missing or NOT_EXECUTED
  const missingInvariant = reconcileClosedLoopVerification({
    generated_at: GENERATED_AT,
    reconciliation_mode: 'SYNTHETIC_FIXTURE_RECONCILIATION',
    statistics_commit: SHA_STATS,
    production_commit_sha: SHA_STUDIO_2,
    remodeling_commit_sha: SHA_REMOD_1,
    write_back_receipts: [makeReceipt()],
    observed_pull_requests: [
      makePrSnapshot({
        state: 'closed',
        merged: true,
        merged_commit_sha: SHA_STUDIO_2,
        merge_commit_included_in_analyzed_production: true,
      }),
    ],
    expected_bot_actor_login: BOT_ACTOR,
    current_creative: makeCreativeStub({ productionSha: SHA_STUDIO_2, invariantStatus: 'SKIPPED', activeIssuePresent: false }),
    current_lifecycle: makeLifecycle([makeTransition('RESOLVED_VERIFIED', 'SOURCE_CORRECTION_VERIFIED')], { productionSha: SHA_STUDIO_2 }),
    current_patch_proposals: makePatchArtifact(false, { productionSha: SHA_STUDIO_2 }),
  });
  ClosedLoopVerificationArtifactSchema.parse(missingInvariant);
  assert.equal(missingInvariant.records[0]?.status, 'CLOSED_COVERAGE_LOST_UNVERIFIED');
  assert.equal(missingInvariant.records[0]?.verified_resolution_proven, false);
  assert.match(missingInvariant.records[0]!.explanation, /invariant_not_EXECUTED_PASS/);

  // Case B: PR touched an extra unrelated file (lineage_verified = false)
  const extraFileLineageFail = reconcileClosedLoopVerification({
    generated_at: GENERATED_AT,
    reconciliation_mode: 'SYNTHETIC_FIXTURE_RECONCILIATION',
    statistics_commit: SHA_STATS,
    production_commit_sha: SHA_STUDIO_2,
    remodeling_commit_sha: SHA_REMOD_1,
    write_back_receipts: [makeReceipt()],
    observed_pull_requests: [
      makePrSnapshot({
        state: 'closed',
        merged: true,
        merged_commit_sha: SHA_STUDIO_2,
        merge_commit_included_in_analyzed_production: true,
        changed_paths: [TARGET_PATH, 'content/factions/other.md'],
      }),
    ],
    expected_bot_actor_login: BOT_ACTOR,
    current_creative: makeCreativeStub({ productionSha: SHA_STUDIO_2, invariantStatus: 'EXECUTED_PASS', activeIssuePresent: false }),
    current_lifecycle: makeLifecycle([makeTransition('RESOLVED_VERIFIED', 'SOURCE_CORRECTION_VERIFIED')], { productionSha: SHA_STUDIO_2 }),
    current_patch_proposals: makePatchArtifact(false, { productionSha: SHA_STUDIO_2 }),
  });
  ClosedLoopVerificationArtifactSchema.parse(extraFileLineageFail);
  assert.equal(extraFileLineageFail.records[0]?.lineage_verified, false);
  assert.equal(extraFileLineageFail.records[0]?.status, 'CLOSED_COVERAGE_LOST_UNVERIFIED');
  assert.equal(extraFileLineageFail.records[0]?.verified_resolution_proven, false);

  // Case C: Merge commit ancestry unverified (null)
  const unverifiedAncestry = reconcileClosedLoopVerification({
    generated_at: GENERATED_AT,
    reconciliation_mode: 'SYNTHETIC_FIXTURE_RECONCILIATION',
    statistics_commit: SHA_STATS,
    production_commit_sha: SHA_STUDIO_3,
    remodeling_commit_sha: SHA_REMOD_1,
    write_back_receipts: [makeReceipt()],
    observed_pull_requests: [
      makePrSnapshot({
        state: 'closed',
        merged: true,
        merged_commit_sha: SHA_STUDIO_2,
        merge_commit_included_in_analyzed_production: null,
      }),
    ],
    expected_bot_actor_login: BOT_ACTOR,
    current_creative: makeCreativeStub({ productionSha: SHA_STUDIO_3, invariantStatus: 'EXECUTED_PASS', activeIssuePresent: false }),
    current_lifecycle: makeLifecycle([makeTransition('RESOLVED_VERIFIED', 'SOURCE_CORRECTION_VERIFIED')], { productionSha: SHA_STUDIO_3 }),
    current_patch_proposals: makePatchArtifact(false, { productionSha: SHA_STUDIO_3 }),
  });
  ClosedLoopVerificationArtifactSchema.parse(unverifiedAncestry);
  assert.equal(unverifiedAncestry.records[0]?.status, 'CLOSED_COVERAGE_LOST_UNVERIFIED');
  assert.equal(unverifiedAncestry.records[0]?.verified_resolution_proven, false);
});

// ------------------------------------------------------------------ E3-13: REOPENED_REGRESSION requires prior verified resolution
test('E3-13: REOPENED_REGRESSION strictly requires prior verified resolution history (both engine and schema)', () => {
  // Lifecycle claims REOPENED state WITHOUT VERIFIED_REOPENED or verified_resolution_history -> fails closed to MERGED_NOT_RESOLVED
  const withoutPriorProof = reconcileClosedLoopVerification({
    generated_at: GENERATED_AT,
    reconciliation_mode: 'SYNTHETIC_FIXTURE_RECONCILIATION',
    statistics_commit: SHA_STATS,
    production_commit_sha: SHA_STUDIO_2,
    remodeling_commit_sha: SHA_REMOD_1,
    write_back_receipts: [makeReceipt()],
    observed_pull_requests: [
      makePrSnapshot({
        state: 'closed',
        merged: true,
        merged_commit_sha: SHA_STUDIO_2,
        merge_commit_included_in_analyzed_production: true,
      }),
    ],
    expected_bot_actor_login: BOT_ACTOR,
    current_creative: makeCreativeStub({ productionSha: SHA_STUDIO_2, invariantStatus: 'EXECUTED_FAIL', activeIssuePresent: true }),
    current_lifecycle: makeLifecycle(
      [makeTransition('REOPENED', 'REOPENED_AFTER_VERIFIED_RESOLUTION', { reopening_status: 'UNKNOWN_NO_VERIFIED_HISTORY' })],
      { productionSha: SHA_STUDIO_2, history: [] },
    ),
    current_patch_proposals: makePatchArtifact(true, { productionSha: SHA_STUDIO_2 }),
  });
  ClosedLoopVerificationArtifactSchema.parse(withoutPriorProof);
  assert.equal(withoutPriorProof.records[0]?.prior_verified_resolution_present, false);
  assert.equal(withoutPriorProof.records[0]?.status, 'MERGED_NOT_RESOLVED');

  // Schema itself forbids REOPENED_REGRESSION with prior_verified_resolution_present=false
  const tampered = structuredClone(withoutPriorProof);
  tampered.records[0]!.status = 'REOPENED_REGRESSION';
  tampered.summary.merged_not_resolved = 0;
  tampered.summary.reopened_regression = 1;
  assert.throws(() => ClosedLoopVerificationArtifactSchema.parse(tampered), /REOPENED_REGRESSION requires prior_verified_resolution_present=true/);
});

// ------------------------------------------------------------------ E3-14: VERIFIED_EMPTY_HISTORY vs HISTORY_UNAVAILABLE vs HISTORY_EXPIRED
test('E3-14: cleanly distinguishes HISTORY_UNAVAILABLE and HISTORY_EXPIRED from VERIFIED_EMPTY_HISTORY', () => {
  const unavailable = reconcileClosedLoopVerification({
    generated_at: GENERATED_AT,
    reconciliation_mode: 'LIVE_VERIFIED_RECONCILIATION',
    statistics_commit: SHA_STATS,
    production_commit_sha: SHA_STUDIO_1,
    remodeling_commit_sha: SHA_REMOD_1,
    receipt_envelopes: [],
    receipt_history: {
      status: 'HISTORY_UNAVAILABLE',
      runs_inspected: 0,
      artifacts_inspected: 0,
      detail: 'GitHub Actions API unreachable (HTTP 503).',
    },
    current_creative: makeCreativeStub({ productionSha: SHA_STUDIO_1 }),
    current_lifecycle: makeLifecycle([], { productionSha: SHA_STUDIO_1 }),
    current_patch_proposals: makePatchArtifact(false, { productionSha: SHA_STUDIO_1 }),
  });
  ClosedLoopVerificationArtifactSchema.parse(unavailable);
  assert.equal(unavailable.overall_status, 'HISTORY_UNAVAILABLE');
  assert.equal(unavailable.receipt_history.status, 'HISTORY_UNAVAILABLE');

  const expired = reconcileClosedLoopVerification({
    generated_at: GENERATED_AT,
    reconciliation_mode: 'LIVE_VERIFIED_RECONCILIATION',
    statistics_commit: SHA_STATS,
    production_commit_sha: SHA_STUDIO_1,
    remodeling_commit_sha: SHA_REMOD_1,
    receipt_envelopes: [],
    receipt_history: {
      status: 'HISTORY_EXPIRED',
      runs_inspected: 2,
      artifacts_inspected: 2,
      expired_artifacts: [{ run_id: 9001, artifact_id: 7001, name: 'write-back-verify-receipt-9001', expires_at: '2026-11-01T00:00:00Z' }],
      detail: 'All retained receipts expired.',
    },
    current_creative: makeCreativeStub({ productionSha: SHA_STUDIO_1 }),
    current_lifecycle: makeLifecycle([], { productionSha: SHA_STUDIO_1 }),
    current_patch_proposals: makePatchArtifact(false, { productionSha: SHA_STUDIO_1 }),
  });
  ClosedLoopVerificationArtifactSchema.parse(expired);
  assert.equal(expired.overall_status, 'HISTORY_UNAVAILABLE');
  assert.equal(expired.receipt_history.status, 'HISTORY_EXPIRED');
  assert.equal(expired.receipt_history.expired_artifacts.length, 1);
});

// ------------------------------------------------------------------ E3-15: Deterministic receipt deduplication
test('E3-15: deduplicateWriteBackReceipts collapses duplicate receipts and prefers EXECUTION_RECEIPT over VERIFY_RECEIPT for same run_id', () => {
  const verifyRec = makeReceipt({ run_id: 'gh-wb-500', disposition: 'CREDENTIAL_UNAVAILABLE' });
  const execRec = makeReceipt({ run_id: 'gh-wb-500', disposition: 'DRAFT_PR_CREATED' });
  const dupExec = structuredClone(execRec);

  const makeEnv = (
    receipt: RetainedWriteBackReceiptLike,
    artifactKind: 'VERIFY_RECEIPT' | 'EXECUTION_RECEIPT',
    artifactId: number,
  ): VerifiedWriteBackReceiptEnvelope => ({
    receipt,
    provenance: {
      source_kind: 'GITHUB_ACTIONS_RETAINED_ARTIFACT',
      workflow_run_id: 500,
      workflow_path: WRITE_BACK_TRUSTED_WORKFLOW_PATH,
      workflow_head_branch: 'main',
      workflow_head_sha: SHA_STATS,
      artifact_id: artifactId,
      artifact_name: artifactKind === 'EXECUTION_RECEIPT' ? 'write-back-execution-receipt-500' : 'write-back-verify-receipt-500',
      artifact_kind: artifactKind,
      receipt_sha256: sha256Hex(canonicalJson(receipt)),
      semantic_digest_verified: verifyWriteBackReceiptDigest(receipt),
    },
  });

  const { deduplicated, duplicates_deduplicated } = deduplicateWriteBackReceipts([
    makeEnv(verifyRec, 'VERIFY_RECEIPT', 10),
    makeEnv(execRec, 'EXECUTION_RECEIPT', 11),
    makeEnv(dupExec, 'EXECUTION_RECEIPT', 12),
  ]);
  assert.equal(deduplicated.length, 1);
  assert.equal(duplicates_deduplicated, 2);
  assert.equal(deduplicated[0]?.provenance.artifact_kind, 'EXECUTION_RECEIPT');
  assert.equal(deduplicated[0]?.receipt.disposition, 'DRAFT_PR_CREATED');
});

// ------------------------------------------------------------------ E3-16: WB-G09 post-branch / post-commit partial-operation preservation
test('E3-16: WB-G09 GLOBAL_OPEN_PR_LIMIT_REACHED after branch or commit creation is preserved as PARTIAL_OPERATION_UNRESOLVED', () => {
  const postBranchCapReceipt = makeReceipt({
    run_id: 'gh-wb-cap-post-branch',
    disposition: 'GLOBAL_OPEN_PR_LIMIT_REACHED',
    evaluated_proposal_id: PROPOSAL_ID,
    issue_id: ISSUE_ID,
    evidence_revision: EVR_ID,
    semantic_correction_id: SEM_ID,
    target_repository: 'Reltroner/reltroner-studio',
    target_path: TARGET_PATH,
    remote_action: {
      attempted: true,
      branch_name: BOT_BRANCH,
      branch_created: true,
      commit_sha: '5'.repeat(40),
      pr_number: null,
      pr_url: null,
      pr_draft: null,
      existing_pr_number: 88,
      existing_pr_url: 'https://github.com/Reltroner/reltroner-studio/pull/88',
      existing_pr_status: 'OPEN_CURRENT',
      reconciliation_performed: false,
    },
    limits: {
      max_prs_per_run: 1,
      prs_created_this_run: 0,
      max_open_bot_prs_global: 1,
      observed_open_bot_prs_global: 1,
      open_bot_pr_discovery_complete: true,
      open_bot_pr_numbers: [88],
    },
  });
  WriteBackExecutionReceiptSchema.parse(postBranchCapReceipt);

  const res = reconcileClosedLoopVerification({
    generated_at: GENERATED_AT,
    reconciliation_mode: 'SYNTHETIC_FIXTURE_RECONCILIATION',
    statistics_commit: SHA_STATS,
    production_commit_sha: SHA_STUDIO_1,
    remodeling_commit_sha: SHA_REMOD_1,
    write_back_receipts: [postBranchCapReceipt],
    current_creative: makeCreativeStub({ productionSha: SHA_STUDIO_1 }),
    current_lifecycle: makeLifecycle([], { productionSha: SHA_STUDIO_1 }),
    current_patch_proposals: makePatchArtifact(true, { productionSha: SHA_STUDIO_1 }),
  });
  ClosedLoopVerificationArtifactSchema.parse(res);
  assert.equal(res.overall_status, 'ATTENTION_REQUIRED');
  assert.equal(res.summary.partial_operation_unresolved, 1);
  assert.equal(res.summary.no_write_back_actions, 0);
  assert.equal(res.records[0]?.status, 'PARTIAL_OPERATION_UNRESOLVED');
  assert.equal(res.records[0]?.pr_number, null);
  assert.equal(res.records[0]?.blocking_pr_number, 88);
  assert.equal(res.records[0]?.branch_name, BOT_BRANCH);
  assert.equal(res.records[0]?.commit_sha, '5'.repeat(40));
});

// ------------------------------------------------------------------ E3-17: Cross-file parity mismatch & zero-SHA rejection
test('E3-17: cross-file SHA/digest mismatch and zero-SHA fallback fail closed (analysis_parity_verified=false, zero-SHA forbidden by schema)', () => {
  const zeroShaParity = verifyClosedLoopAnalysisParity({
    statistics_commit: SHA_STATS,
    production_commit_sha: '0'.repeat(40),
    remodeling_commit_sha: SHA_REMOD_1,
    current_lifecycle: makeLifecycle([], { productionSha: SHA_STUDIO_1 }),
    current_patch_proposals: makePatchArtifact(false, { productionSha: SHA_STUDIO_1 }),
  });
  assert.equal(zeroShaParity.verified, false);
  assert.equal(zeroShaParity.production_commit_sha, null);
  assert.match(zeroShaParity.detail, /zero-SHA/);

  // Cross-file SHA mismatch between lifecycle.json (SHA_STUDIO_1) and patch-proposals.json (SHA_STUDIO_2)
  const mismatchReport = reconcileClosedLoopVerification({
    generated_at: GENERATED_AT,
    reconciliation_mode: 'LOCAL_ARTIFACT_RECONCILIATION',
    statistics_commit: SHA_STATS,
    write_back_receipts: [],
    current_creative: makeCreativeStub({ productionSha: SHA_STUDIO_1 }),
    current_lifecycle: makeLifecycle([], { productionSha: SHA_STUDIO_1 }),
    current_patch_proposals: makePatchArtifact(false, { productionSha: SHA_STUDIO_2 }),
  });
  ClosedLoopVerificationArtifactSchema.parse(mismatchReport);
  assert.equal(mismatchReport.sources.analysis_parity_verified, false);
  assert.equal(mismatchReport.sources.production_commit_sha, null);
  assert.equal(mismatchReport.sources.deployment_provenance, 'UNAVAILABLE');
  assert.equal(mismatchReport.overall_status, 'HISTORY_UNAVAILABLE');

  // Schema explicitly rejects placeholder zero-SHA in sources
  const zeroTampered = structuredClone(mismatchReport);
  zeroTampered.sources.production_commit_sha = '0'.repeat(40);
  assert.throws(() => ClosedLoopVerificationArtifactSchema.parse(zeroTampered), /placeholder zero-SHA forbidden/);
});

// ------------------------------------------------------------------ E3-18: Autonomous retained receipt retrieval & provenance verification
test('E3-18: retrieveRetainedWriteBackReceipts verifies trusted main runs, accepts historical E2-1.1.0 & E2-1.2.0 receipts, rejects PR/tampered runs, and distinguishes expired vs empty history', async () => {
  const histReceipt = makeHistoricalE2110DisabledReceipt('gh-wb-47357394328', SHA_STATS);
  RetainedWriteBackExecutionReceiptSchema.parse(histReceipt);
  const currentReceipt = makeReceipt({ run_id: 'gh-wb-47400000001', disposition: 'NO_ELIGIBLE_PROPOSALS' });
  const wrongRunIdReceipt = makeReceipt({ run_id: 'gh-wb-99999999', disposition: 'WRITE_BACK_DISABLED' });
  const tamperedReceipt = { ...makeReceipt({ run_id: 'gh-wb-47400000002', disposition: 'WRITE_BACK_DISABLED' }), reason: 'TAMPERED_REASON' };

  const packReceiptZip = (obj: unknown): Uint8Array =>
    zipSync({ 'write-back-receipt.json': new TextEncoder().encode(JSON.stringify(obj)) });

  const zipByArtifactId = new Map<number, Uint8Array>([
    [1001, packReceiptZip(histReceipt)],
    [1002, packReceiptZip(currentReceipt)],
    [1003, packReceiptZip(wrongRunIdReceipt)],
    [1004, packReceiptZip(tamperedReceipt)],
  ]);

  const reader: RetainedReceiptActionsReader = {
    async listWriteBackMainRuns() {
      return [
        // Trusted historical E2-1.1.0 run
        { id: 47357394328, path: WRITE_BACK_TRUSTED_WORKFLOW_PATH, head_branch: 'main', head_sha: SHA_STATS, status: 'completed', conclusion: 'success', created_at: '2026-12-04T14:35:00Z', event: 'workflow_dispatch' },
        // Trusted current E2-1.2.0 run
        { id: 47400000001, path: WRITE_BACK_TRUSTED_WORKFLOW_PATH, head_branch: 'main', head_sha: SHA_STATS, status: 'completed', conclusion: 'success', created_at: '2026-12-04T15:00:00Z', event: 'schedule' },
        // Untrusted PR run (MUST be ignored!)
        { id: 88800000001, path: WRITE_BACK_TRUSTED_WORKFLOW_PATH, head_branch: 'feat/untrusted', head_sha: SHA_STATS, status: 'completed', conclusion: 'success', created_at: '2026-12-04T15:05:00Z', event: 'pull_request' },
        // Untrusted workflow path (MUST be ignored!)
        { id: 88800000002, path: '.github/workflows/ci.yml', head_branch: 'main', head_sha: SHA_STATS, status: 'completed', conclusion: 'success', created_at: '2026-12-04T15:06:00Z', event: 'push' },
      ];
    },
    async listArtifactsForRun(runId) {
      if (runId === 47357394328) {
        return [{ id: 1001, name: 'write-back-verify-receipt-47357394328', expired: false, expires_at: '2026-12-18T14:35:00Z', size_in_bytes: 1200 }];
      }
      if (runId === 47400000001) {
        return [{ id: 1002, name: 'write-back-verify-receipt-47400000001', expired: false, expires_at: '2026-12-18T15:00:00Z', size_in_bytes: 1400 }];
      }
      return [];
    },
    async downloadArtifactZip(artifactId) {
      const z = zipByArtifactId.get(artifactId);
      if (!z) throw new Error(`missing zip ${artifactId}`);
      return z;
    },
  };

  const okRes = await retrieveRetainedWriteBackReceipts({ reader, maxRuns: 10 });
  assert.equal(okRes.status, 'VERIFIED_RECEIPTS_RETRIEVED');
  assert.equal(okRes.runs_inspected, 2);
  assert.equal(okRes.envelopes.length, 2);
  assert.equal(okRes.envelopes[0]?.provenance.semantic_digest_verified, true);
  assert.equal(okRes.envelopes[1]?.provenance.semantic_digest_verified, true);

  // Tampered receipt digest must be flagged semantic_digest_verified=false -> PARTIAL_OPERATION_UNRESOLVED in reconciler
  const tamperedReader: RetainedReceiptActionsReader = {
    async listWriteBackMainRuns() {
      return [{ id: 47400000002, path: WRITE_BACK_TRUSTED_WORKFLOW_PATH, head_branch: 'main', head_sha: SHA_STATS, status: 'completed', conclusion: 'success', created_at: '2026-12-04T15:10:00Z', event: 'workflow_dispatch' }];
    },
    async listArtifactsForRun() {
      return [{ id: 1004, name: 'write-back-verify-receipt-47400000002', expired: false, expires_at: null, size_in_bytes: 1200 }];
    },
    async downloadArtifactZip(id) {
      return zipByArtifactId.get(id)!;
    },
  };
  const tamperedRes = await retrieveRetainedWriteBackReceipts({ reader: tamperedReader });
  assert.equal(tamperedRes.envelopes[0]?.provenance.semantic_digest_verified, false);
  const reconciledTampered = reconcileClosedLoopVerification({
    generated_at: GENERATED_AT,
    reconciliation_mode: 'LIVE_VERIFIED_RECONCILIATION',
    statistics_commit: SHA_STATS,
    production_commit_sha: SHA_STUDIO_1,
    remodeling_commit_sha: SHA_REMOD_1,
    receipt_envelopes: tamperedRes.envelopes,
    current_creative: makeCreativeStub({ productionSha: SHA_STUDIO_1 }),
    current_lifecycle: makeLifecycle([], { productionSha: SHA_STUDIO_1 }),
    current_patch_proposals: makePatchArtifact(false, { productionSha: SHA_STUDIO_1 }),
  });
  assert.equal(reconciledTampered.overall_status, 'ATTENTION_REQUIRED');
  assert.equal(reconciledTampered.records[0]?.status, 'PARTIAL_OPERATION_UNRESOLVED');

  // Mismatched run_id binding must be rejected -> HISTORY_UNAVAILABLE
  const mismatchedReader: RetainedReceiptActionsReader = {
    async listWriteBackMainRuns() {
      return [{ id: 47400000003, path: WRITE_BACK_TRUSTED_WORKFLOW_PATH, head_branch: 'main', head_sha: SHA_STATS, status: 'completed', conclusion: 'success', created_at: '2026-12-04T15:10:00Z', event: 'workflow_dispatch' }];
    },
    async listArtifactsForRun() {
      return [{ id: 1003, name: 'write-back-verify-receipt-47400000003', expired: false, expires_at: null, size_in_bytes: 1200 }];
    },
    async downloadArtifactZip(id) {
      return zipByArtifactId.get(id)!;
    },
  };
  const mismatchedRes = await retrieveRetainedWriteBackReceipts({ reader: mismatchedReader });
  assert.equal(mismatchedRes.status, 'HISTORY_UNAVAILABLE');
  assert.equal(mismatchedRes.envelopes.length, 0);

  // All expired artifacts -> HISTORY_EXPIRED
  const expiredReader: RetainedReceiptActionsReader = {
    async listWriteBackMainRuns() {
      return [{ id: 47000000001, path: WRITE_BACK_TRUSTED_WORKFLOW_PATH, head_branch: 'main', head_sha: SHA_STATS, status: 'completed', conclusion: 'success', created_at: '2026-11-01T15:10:00Z', event: 'schedule' }];
    },
    async listArtifactsForRun() {
      return [{ id: 1099, name: 'write-back-verify-receipt-47000000001', expired: true, expires_at: '2026-11-15T15:10:00Z', size_in_bytes: 1200 }];
    },
    async downloadArtifactZip() {
      throw new Error('must not download expired artifact');
    },
  };
  const expiredRes = await retrieveRetainedWriteBackReceipts({ reader: expiredReader });
  assert.equal(expiredRes.status, 'HISTORY_EXPIRED');
  assert.equal(expiredRes.expired_artifacts.length, 1);

  // Zero completed trusted main runs -> VERIFIED_EMPTY_HISTORY
  const emptyReader: RetainedReceiptActionsReader = {
    async listWriteBackMainRuns() { return []; },
    async listArtifactsForRun() { return []; },
    async downloadArtifactZip() { throw new Error('unused'); },
  };
  const emptyRes = await retrieveRetainedWriteBackReceipts({ reader: emptyReader });
  assert.equal(emptyRes.status, 'VERIFIED_EMPTY_HISTORY');
});

// ------------------------------------------------------------------ E3-19: Read-only Studio PR & merge-ancestry reader
test('E3-19: createReadOnlyStudioPrEvidenceReader issues GET-only requests and verifies changed files and merge commit ancestry inclusion', async () => {
  const seenRequests: Array<{ url: string; method: string }> = [];
  const mockFetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    const method = init?.method ?? 'GET';
    seenRequests.push({ url, method });
    if (url.endsWith('/repos/Reltroner/reltroner-studio/pulls/101')) {
      return new Response(JSON.stringify({
        number: 101,
        html_url: 'https://github.com/Reltroner/reltroner-studio/pull/101',
        state: 'closed',
        merged: true,
        merge_commit_sha: SHA_STUDIO_2,
        merged_at: '2026-12-04T14:50:00Z',
        draft: false,
        body: makeMetaBody(SHA_STUDIO_1),
        user: { login: BOT_ACTOR, type: 'Bot' },
        head: { ref: BOT_BRANCH, sha: '5'.repeat(40), repo: { full_name: 'Reltroner/reltroner-studio' } },
        base: { ref: 'main' },
      }), { status: 200, headers: { 'content-type': 'application/json' } });
    }
    if (url.endsWith('/repos/Reltroner/reltroner-studio/pulls/101/files?per_page=100')) {
      return new Response(JSON.stringify([
        { filename: TARGET_PATH, sha: SHA_BLOB_NEW },
      ]), { status: 200, headers: { 'content-type': 'application/json' } });
    }
    if (url.endsWith(`/repos/Reltroner/reltroner-studio/compare/${SHA_STUDIO_2}...${SHA_STUDIO_3}`)) {
      return new Response(JSON.stringify({ status: 'ahead' }), { status: 200, headers: { 'content-type': 'application/json' } });
    }
    if (url.endsWith(`/repos/Reltroner/reltroner-studio/compare/${SHA_STUDIO_2}...${SHA_STUDIO_1}`)) {
      return new Response(JSON.stringify({ status: 'behind' }), { status: 200, headers: { 'content-type': 'application/json' } });
    }
    return new Response('not found', { status: 404 });
  }) as unknown as typeof fetch;

  const reader = createReadOnlyStudioPrEvidenceReader(undefined, mockFetch);
  const included = await reader.getPullRequestEvidence({
    prNumber: 101,
    targetPath: TARGET_PATH,
    analyzedProductionSha: SHA_STUDIO_3,
  });
  assert.ok(included);
  assert.equal(included.merged, true);
  assert.equal(included.merged_commit_sha, SHA_STUDIO_2);
  assert.deepEqual(included.changed_paths, [TARGET_PATH]);
  assert.equal(included.target_file_blob_sha, SHA_BLOB_NEW);
  assert.equal(included.merge_commit_included_in_analyzed_production, true);

  const awaiting = await reader.getPullRequestEvidence({
    prNumber: 101,
    targetPath: TARGET_PATH,
    analyzedProductionSha: SHA_STUDIO_1,
  });
  assert.equal(awaiting?.merge_commit_included_in_analyzed_production, false);
  assert.equal(seenRequests.every((r) => r.method === 'GET'), true);
});

// ------------------------------------------------------------------ E3-20: Realpath-aware output isolation
test('E3-20: realpath-aware output isolation blocks writes inside artifacts, artifacts.previous, and dist while allowing isolated directories', () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'e3-iso-'));
  try {
    const artifactsDir = path.join(tmpRoot, 'artifacts');
    const previousArtifactsDir = path.join(tmpRoot, 'artifacts.previous');
    const distDir = path.join(tmpRoot, 'dist');
    const safeOut = path.join(tmpRoot, 'diagnostics', 'closed-loop');
    fs.mkdirSync(artifactsDir, { recursive: true });
    fs.mkdirSync(previousArtifactsDir, { recursive: true });
    fs.mkdirSync(distDir, { recursive: true });

    for (const forbidden of [
      artifactsDir,
      path.join(artifactsDir, 'nested'),
      previousArtifactsDir,
      distDir,
      path.join(distDir, 'sub'),
    ]) {
      assert.throws(
        () => assertIsolatedOutputDirectory({ outputDir: forbidden, artifactsDir, previousArtifactsDir, distDir }),
        /strictly isolated outside/,
      );
    }

    // Attempt symlink/junction escape into distDir if OS allows creating directory junction
    const junctionPath = path.join(tmpRoot, 'sneaky-link');
    let linkCreated = false;
    try {
      fs.symlinkSync(distDir, junctionPath, process.platform === 'win32' ? 'junction' : 'dir');
      linkCreated = true;
    } catch {
      linkCreated = false;
    }
    if (linkCreated) {
      assert.throws(
        () => assertIsolatedOutputDirectory({ outputDir: path.join(junctionPath, 'out'), artifactsDir, previousArtifactsDir, distDir }),
        /strictly isolated outside/,
      );
    }

    const written = writeIsolatedJsonAndMarkdown({
      outputDir: safeOut,
      artifactsDir,
      previousArtifactsDir,
      distDir,
      jsonFilename: 'closed-loop-verification.json',
      markdownFilename: 'closed-loop-summary.md',
      jsonContent: '{"ok":true}\n',
      markdownContent: '# ok\n',
    });
    assert.equal(fs.existsSync(written.jsonPath), true);
    assert.equal(fs.existsSync(written.markdownPath), true);
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

// ------------------------------------------------------------------ E3-21: Autonomous read-only workflow governance audit
test('E3-21: .github/workflows/closed-loop-reconcile.yml is strictly read-only, bounded, credential-free, and operational while write-back is disabled', () => {
  const wfPath = path.join(ROOT, '.github', 'workflows', 'closed-loop-reconcile.yml');
  assert.equal(fs.existsSync(wfPath), true, 'closed-loop-reconcile.yml must exist');
  const wf = fs.readFileSync(wfPath, 'utf8');
  const activeYaml = wf.split(/\r?\n/).filter((line) => !line.trimStart().startsWith('#')).join('\n');

  // Strict minimal read-only permissions
  assert.match(activeYaml, /contents:\s*read/);
  assert.match(activeYaml, /actions:\s*read/);
  assert.equal(/:\s*write\b/.test(activeYaml), false, 'closed-loop-reconcile.yml must have ZERO write permissions');

  // Zero privileged environments or write credentials
  assert.equal(/statistics-write-back|STUDIO_WRITE_BACK_TOKEN|WRITE_BACK_GITHUB_APP|CLOUDFLARE_|environment:/.test(activeYaml), false);

  // Zero untrusted PR/dispatch triggers or silent error suppression
  assert.equal(/pull_request|pull_request_target|repository_dispatch/.test(activeYaml), false);
  assert.equal(/continue-on-error|\|\|\s*true/.test(activeYaml), false);

  // Bounded triggers, live mode, isolated upload, independent of STATISTICS_WRITE_BACK_ENABLED
  assert.match(activeYaml, /schedule:/);
  assert.match(activeYaml, /workflow_dispatch:/);
  assert.match(activeYaml, /node scripts\/reconcile-closed-loop\.ts[\s\S]*--mode live/);
  assert.match(activeYaml, /closed-loop-reconciliation-\$\{\{\s*github\.run_id\s*\}\}/);
  assert.equal(/STATISTICS_WRITE_BACK_ENABLED/.test(activeYaml), false, 'workflow must remain operational even while write-back is disabled');
});
