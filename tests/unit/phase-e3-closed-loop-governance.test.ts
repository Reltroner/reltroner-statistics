/**
 * RS-AUTO-INTEGRITY-009 Phase E.3 & RS-WB-GOV-001 §6 — Read-Only Closed-Loop Reconciliation,
 * Emergency Suspension & Zero-Source-Write Governance Tests.
 *
 * Strictly read-only, deterministic, in-memory fixtures. Zero network calls, zero source
 * writes, zero real credentials, zero static secret literals.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import {
  ClosedLoopVerificationArtifactSchema,
  WriteBackExecutionReceiptSchema,
} from '../../src/contracts/schemas.ts';
import type { ClosedLoopPullRequestSnapshot } from '../../src/domain/closed-loop.ts';
import type { FindingLifecycleArtifact, FindingLifecycleTransition } from '../../src/domain/lifecycle.ts';
import type { PatchProposalArtifact } from '../../src/domain/patch-proposal.ts';
import {
  WRITE_BACK_ACTIVATION_VARIABLE,
  WRITE_BACK_POLICY_VERSION,
  WRITE_BACK_RECEIPT_SCHEMA,
  type WriteBackExecutionReceipt,
} from '../../src/domain/write-back.ts';
import { canonicalJson } from '../../src/engine/canonical.ts';
import {
  CLOSED_LOOP_POLICY_VERSION,
  CLOSED_LOOP_SCHEMA,
  evaluateWriteBackActivation,
  reconcileClosedLoopVerification,
  renderClosedLoopSummaryMarkdown,
} from '../../src/engine/creative-intelligence/index.ts';
import { sha256Hex } from '../../src/engine/git-objects.ts';

const ROOT = path.resolve(import.meta.dirname, '..', '..');
const SHA_STATS = '7'.repeat(40);
const SHA_STUDIO_1 = '1'.repeat(40);
const SHA_STUDIO_2 = '2'.repeat(40);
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
const GENERATED_AT = '2026-12-04T15:00:00Z';

function makeMetaBody(baseCommitSha = SHA_STUDIO_1): string {
  const meta = canonicalJson({
    policy_version: WRITE_BACK_POLICY_VERSION,
    plan_digest: PLAN_DIGEST,
    proposal_id: PROPOSAL_ID,
    issue_id: ISSUE_ID,
    evidence_revision: EVR_ID,
    semantic_correction_id: SEM_ID,
    target_repository: 'Reltroner/reltroner-studio',
    target_path: 'content/factions/alpha.md',
    field_locator: 'content/factions/alpha.md#L15:col[2]:depeisit',
    expected_base_commit_sha: baseCommitSha,
    expected_original_blob_sha: SHA_BLOB_ORIG,
    expected_patched_blob_sha: SHA_BLOB_NEW,
    replacement_bytes_sha256: 'e'.repeat(64),
  });
  return `## Controlled Generated-Field Correction\n<!-- STATISTICS_WRITE_BACK_META ${meta} -->`;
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
    ...(overrides.governance_preflight ? { governance_preflight: overrides.governance_preflight } : {}),
    plan_digest: overrides.plan_digest !== undefined ? overrides.plan_digest : (isCreated ? PLAN_DIGEST : null),
    token_provider_invoked: overrides.token_provider_invoked ?? isCreated,
    evaluated_proposal_id: overrides.evaluated_proposal_id !== undefined ? overrides.evaluated_proposal_id : (isCreated ? PROPOSAL_ID : null),
    issue_id: overrides.issue_id !== undefined ? overrides.issue_id : (isCreated ? ISSUE_ID : null),
    evidence_revision: overrides.evidence_revision !== undefined ? overrides.evidence_revision : (isCreated ? EVR_ID : null),
    semantic_correction_id: overrides.semantic_correction_id !== undefined ? overrides.semantic_correction_id : (isCreated ? SEM_ID : null),
    target_repository: overrides.target_repository !== undefined ? overrides.target_repository : (isCreated ? 'Reltroner/reltroner-studio' : null),
    target_path: overrides.target_path !== undefined ? overrides.target_path : (isCreated ? 'content/factions/alpha.md' : null),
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
    ...overrides,
  };
}

function makeLifecycle(
  transitions: FindingLifecycleTransition[],
  baselineStatus: 'BASELINE_VERIFIED' | 'BASELINE_UNAVAILABLE' = 'BASELINE_VERIFIED',
): FindingLifecycleArtifact {
  return {
    schema_version: 'reltroner-statistics-lifecycle.v1',
    rules_version: '2.5.0',
    generated_at: GENERATED_AT,
    baseline_status: baselineStatus,
    baseline_unavailable_reason: baselineStatus === 'BASELINE_VERIFIED' ? null : 'missing',
    current_snapshot: {
      statistics_commit: SHA_STATS,
      production_sha: SHA_STUDIO_2,
      remodeling_sha: SHA_REMOD_1,
      creative_rules_version: '2.5.0',
      p0r_rules_version: 'P0R-2.0.0',
      creative_semantic_digest: '1'.repeat(64),
      audit_semantic_digest: '2'.repeat(64),
      manifest_sha256: '3'.repeat(64),
    },
    baseline_snapshot: baselineStatus === 'BASELINE_VERIFIED' ? {
      statistics_commit: SHA_STATS,
      production_sha: SHA_STUDIO_1,
      remodeling_sha: SHA_REMOD_1,
      creative_rules_version: '2.5.0',
      p0r_rules_version: 'P0R-2.0.0',
      creative_semantic_digest: '4'.repeat(64),
      audit_semantic_digest: '5'.repeat(64),
      manifest_sha256: '6'.repeat(64),
    } : null,
    change_attribution: {
      production_source_changed: true,
      remodeling_source_changed: false,
      creative_rules_changed: false,
      p0r_rules_changed: false,
      snapshot_unchanged: false,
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
      verified_semantic_contradictions_current: 0,
      verified_semantic_contradictions_baseline: 1,
      verified_semantic_contradictions_delta: -1,
      coverage_delta: {
        inspected_documents_delta: 0,
        populated_fact_families_delta: 0,
        facts_extracted_delta: 0,
        pairs_compared_delta: 0,
        extraction_failures_delta: 0,
      },
    },
    transitions,
    verified_resolution_history: [],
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
  };
}

function makePatchArtifact(hasIssue: boolean): PatchProposalArtifact {
  return {
    schema_version: 'reltroner-statistics-patch-proposals.v1',
    rules_version: '2.5.0',
    generated_at: GENERATED_AT,
    sources: { production_commit_sha: SHA_STUDIO_2, remodeling_commit_sha: SHA_REMOD_1 },
    write_back_boundary: {
      dry_run_only: true,
      source_writes_enabled: false,
      automated_pr_creation_enabled: false,
      write_credentials_required: false,
      phase_e1_scope: 'DRY_RUN_VERIFIED_PROPOSALS_ONLY',
      phase_e2_pr_automation: 'NOT_IMPLEMENTED_DEFERRED',
      phase_e3_canon_ratification: 'NOT_IMPLEMENTED_DEFERRED',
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
    semantic_digest: '9'.repeat(64),
  };
}

// ------------------------------------------------------------------ E3-1: Empty & disabled receipts
test('E3-1: empty receipts and disabled/no-eligible receipts reconcile cleanly as NO_WRITE_BACK_ACTIONS_TO_RECONCILE', () => {
  const empty = reconcileClosedLoopVerification({
    generated_at: GENERATED_AT,
    statistics_commit: SHA_STATS,
    production_commit_sha: SHA_STUDIO_1,
    remodeling_commit_sha: SHA_REMOD_1,
    write_back_receipts: [],
    current_lifecycle: null,
    current_patch_proposals: makePatchArtifact(false),
  });
  ClosedLoopVerificationArtifactSchema.parse(empty);
  assert.equal(empty.schema_version, CLOSED_LOOP_SCHEMA);
  assert.equal(empty.policy_version, CLOSED_LOOP_POLICY_VERSION);
  assert.equal(empty.overall_status, 'NO_WRITE_BACK_ACTIONS_TO_RECONCILE');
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
    statistics_commit: SHA_STATS,
    production_commit_sha: SHA_STUDIO_1,
    remodeling_commit_sha: SHA_REMOD_1,
    write_back_receipts: [disabledReceipt, noEligibleReceipt, globalCapReceipt],
    current_lifecycle: null,
    current_patch_proposals: makePatchArtifact(false),
  });
  ClosedLoopVerificationArtifactSchema.parse(res);
  assert.equal(res.overall_status, 'NO_WRITE_BACK_ACTIONS_TO_RECONCILE');
  assert.equal(res.summary.receipts_inspected, 3);
  assert.equal(res.summary.actionable_records, 0);
  assert.equal(res.summary.no_write_back_actions, 3);
});

// ------------------------------------------------------------------ E3-2: Pending creator review
test('E3-2: open current authentic bot draft PR reconciles as PENDING_CREATOR_REVIEW', () => {
  const res = reconcileClosedLoopVerification({
    generated_at: GENERATED_AT,
    statistics_commit: SHA_STATS,
    production_commit_sha: SHA_STUDIO_1,
    remodeling_commit_sha: SHA_REMOD_1,
    write_back_receipts: [makeReceipt()],
    observed_pull_requests: [makePrSnapshot({ state: 'open', merged: false })],
    expected_bot_actor_login: BOT_ACTOR,
    current_lifecycle: makeLifecycle([makeTransition('PERSISTENT', 'UNCHANGED_SNAPSHOT')]),
    current_patch_proposals: makePatchArtifact(true),
  });
  ClosedLoopVerificationArtifactSchema.parse(res);
  assert.equal(res.overall_status, 'PENDING_CREATOR_REVIEW');
  assert.equal(res.records[0]?.status, 'PENDING_CREATOR_REVIEW');
  assert.equal(res.records[0]?.pr_authentic_bot_owned, true);
  assert.equal(res.records[0]?.verified_resolution_proven, false);
});

// ------------------------------------------------------------------ E3-3: Stale or superseded PR
test('E3-3: open bot PR behind current Studio main or closed unmerged reconciles as STALE_OR_SUPERSEDED', () => {
  const staleOpen = reconcileClosedLoopVerification({
    generated_at: GENERATED_AT,
    statistics_commit: SHA_STATS,
    production_commit_sha: SHA_STUDIO_2, // Studio main advanced past SHA_STUDIO_1!
    remodeling_commit_sha: SHA_REMOD_1,
    write_back_receipts: [makeReceipt()],
    observed_pull_requests: [makePrSnapshot({ state: 'open', merged: false })],
    expected_bot_actor_login: BOT_ACTOR,
    current_lifecycle: makeLifecycle([makeTransition('PERSISTENT', 'UNRELATED_SOURCE_CHANGE')]),
    current_patch_proposals: makePatchArtifact(true),
  });
  ClosedLoopVerificationArtifactSchema.parse(staleOpen);
  assert.equal(staleOpen.overall_status, 'ATTENTION_REQUIRED');
  assert.equal(staleOpen.records[0]?.status, 'STALE_OR_SUPERSEDED');

  const closedUnmerged = reconcileClosedLoopVerification({
    generated_at: GENERATED_AT,
    statistics_commit: SHA_STATS,
    production_commit_sha: SHA_STUDIO_1,
    remodeling_commit_sha: SHA_REMOD_1,
    write_back_receipts: [makeReceipt()],
    observed_pull_requests: [makePrSnapshot({ state: 'closed', merged: false })],
    expected_bot_actor_login: BOT_ACTOR,
    current_lifecycle: makeLifecycle([makeTransition('PERSISTENT', 'UNCHANGED_SNAPSHOT')]),
    current_patch_proposals: makePatchArtifact(true),
  });
  ClosedLoopVerificationArtifactSchema.parse(closedUnmerged);
  assert.equal(closedUnmerged.records[0]?.status, 'STALE_OR_SUPERSEDED');
});

// ------------------------------------------------------------------ E3-4: Closed verified resolved
test('E3-4: creator-merged bot PR + Phase D.5 RESOLVED_VERIFIED + 0 remaining proposals yields CLOSED_VERIFIED_RESOLVED', () => {
  const res = reconcileClosedLoopVerification({
    generated_at: GENERATED_AT,
    statistics_commit: SHA_STATS,
    production_commit_sha: SHA_STUDIO_2,
    remodeling_commit_sha: SHA_REMOD_1,
    write_back_receipts: [makeReceipt()],
    observed_pull_requests: [makePrSnapshot({ state: 'closed', merged: true, merged_commit_sha: SHA_STUDIO_2 })],
    expected_bot_actor_login: BOT_ACTOR,
    current_lifecycle: makeLifecycle([makeTransition('RESOLVED_VERIFIED', 'SOURCE_CORRECTION_VERIFIED')]),
    current_patch_proposals: makePatchArtifact(false),
  });
  ClosedLoopVerificationArtifactSchema.parse(res);
  assert.equal(res.overall_status, 'ALL_RECONCILED_VERIFIED');
  assert.equal(res.summary.closed_verified_resolved, 1);
  assert.equal(res.records[0]?.status, 'CLOSED_VERIFIED_RESOLVED');
  assert.equal(res.records[0]?.verified_resolution_proven, true);
});

// ------------------------------------------------------------------ E3-5: Coverage loss never promoted to resolved
test('E3-5: merged bot PR with COVERAGE_LOST or unavailable baseline reconciles as CLOSED_COVERAGE_LOST_UNVERIFIED', () => {
  const covLost = reconcileClosedLoopVerification({
    generated_at: GENERATED_AT,
    statistics_commit: SHA_STATS,
    production_commit_sha: SHA_STUDIO_2,
    remodeling_commit_sha: SHA_REMOD_1,
    write_back_receipts: [makeReceipt()],
    observed_pull_requests: [makePrSnapshot({ state: 'closed', merged: true, merged_commit_sha: SHA_STUDIO_2 })],
    expected_bot_actor_login: BOT_ACTOR,
    current_lifecycle: makeLifecycle([makeTransition('COVERAGE_LOST', 'EXTRACTION_FAILURE')]),
    current_patch_proposals: makePatchArtifact(false),
  });
  ClosedLoopVerificationArtifactSchema.parse(covLost);
  assert.equal(covLost.overall_status, 'ATTENTION_REQUIRED');
  assert.equal(covLost.records[0]?.status, 'CLOSED_COVERAGE_LOST_UNVERIFIED');
  assert.equal(covLost.records[0]?.verified_resolution_proven, false);

  const noBaseline = reconcileClosedLoopVerification({
    generated_at: GENERATED_AT,
    statistics_commit: SHA_STATS,
    production_commit_sha: SHA_STUDIO_2,
    remodeling_commit_sha: SHA_REMOD_1,
    write_back_receipts: [makeReceipt()],
    observed_pull_requests: [makePrSnapshot({ state: 'closed', merged: true, merged_commit_sha: SHA_STUDIO_2 })],
    expected_bot_actor_login: BOT_ACTOR,
    current_lifecycle: makeLifecycle([], 'BASELINE_UNAVAILABLE'),
    current_patch_proposals: makePatchArtifact(false),
  });
  ClosedLoopVerificationArtifactSchema.parse(noBaseline);
  assert.equal(noBaseline.records[0]?.status, 'CLOSED_COVERAGE_LOST_UNVERIFIED');
  assert.equal(noBaseline.records[0]?.verified_resolution_proven, false);
});

// ------------------------------------------------------------------ E3-6: Reopened regression
test('E3-6: merged bot PR whose issue reappears or transitions to REOPENED yields REOPENED_REGRESSION', () => {
  const reopened = reconcileClosedLoopVerification({
    generated_at: GENERATED_AT,
    statistics_commit: SHA_STATS,
    production_commit_sha: SHA_STUDIO_2,
    remodeling_commit_sha: SHA_REMOD_1,
    write_back_receipts: [makeReceipt()],
    observed_pull_requests: [makePrSnapshot({ state: 'closed', merged: true, merged_commit_sha: SHA_STUDIO_2 })],
    expected_bot_actor_login: BOT_ACTOR,
    current_lifecycle: makeLifecycle([makeTransition('REOPENED', 'REOPENED_AFTER_VERIFIED_RESOLUTION')]),
    current_patch_proposals: makePatchArtifact(true),
  });
  ClosedLoopVerificationArtifactSchema.parse(reopened);
  assert.equal(reopened.overall_status, 'ATTENTION_REQUIRED');
  assert.equal(reopened.summary.reopened_regression, 1);
  assert.equal(reopened.records[0]?.status, 'REOPENED_REGRESSION');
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
    statistics_commit: SHA_STATS,
    production_commit_sha: SHA_STUDIO_1,
    remodeling_commit_sha: SHA_REMOD_1,
    write_back_receipts: [partialReceipt],
    current_lifecycle: null,
    current_patch_proposals: makePatchArtifact(true),
  });
  ClosedLoopVerificationArtifactSchema.parse(resPartial);
  assert.equal(resPartial.records[0]?.status, 'PARTIAL_OPERATION_UNRESOLVED');

  // Spoofed human PR on bot branch -> PARTIAL_OPERATION_UNRESOLVED
  const resSpoofed = reconcileClosedLoopVerification({
    generated_at: GENERATED_AT,
    statistics_commit: SHA_STATS,
    production_commit_sha: SHA_STUDIO_1,
    remodeling_commit_sha: SHA_REMOD_1,
    write_back_receipts: [makeReceipt()],
    observed_pull_requests: [makePrSnapshot({ author_login: 'spoof-user', author_type: 'User' })],
    expected_bot_actor_login: BOT_ACTOR,
    current_lifecycle: null,
    current_patch_proposals: makePatchArtifact(true),
  });
  ClosedLoopVerificationArtifactSchema.parse(resSpoofed);
  assert.equal(resSpoofed.records[0]?.status, 'PARTIAL_OPERATION_UNRESOLVED');
  assert.equal(resSpoofed.records[0]?.pr_authentic_bot_owned, false);
});

// ------------------------------------------------------------------ E3-8: Determinism & markdown summary
test('E3-8: semantic_digest is deterministic across generated_at timestamps and summary markdown is sanitized', () => {
  const baseArgs = {
    statistics_commit: SHA_STATS,
    production_commit_sha: SHA_STUDIO_2,
    remodeling_commit_sha: SHA_REMOD_1,
    write_back_receipts: [makeReceipt()],
    observed_pull_requests: [makePrSnapshot({ state: 'closed', merged: true, merged_commit_sha: SHA_STUDIO_2 })],
    expected_bot_actor_login: BOT_ACTOR,
    current_lifecycle: makeLifecycle([makeTransition('RESOLVED_VERIFIED', 'SOURCE_CORRECTION_VERIFIED')]),
    current_patch_proposals: makePatchArtifact(false),
  };
  const a = reconcileClosedLoopVerification({ ...baseArgs, generated_at: '2026-12-04T15:00:00Z' });
  const b = reconcileClosedLoopVerification({ ...baseArgs, generated_at: '2026-12-04T16:30:00Z' });
  assert.equal(a.semantic_digest, b.semantic_digest);
  const md = renderClosedLoopSummaryMarkdown(a);
  assert.match(md, /CLOSED_VERIFIED_RESOLVED/);
  assert.match(md, /source_writes_performed=false/);
});

// ------------------------------------------------------------------ E3-9: Static zero-source-writes & isolation audit
test('E3-9: Phase E.3 closed-loop modules perform ZERO source writes and stay isolated from public REST/MCP', () => {
  const e3Files = [
    path.join(ROOT, 'src', 'domain', 'closed-loop.ts'),
    path.join(ROOT, 'src', 'engine', 'creative-intelligence', 'closed-loop.ts'),
    path.join(ROOT, 'scripts', 'reconcile-closed-loop.ts'),
  ];
  for (const fp of e3Files) {
    const src = fs.readFileSync(fp, 'utf8');
    assert.equal(
      /createGitHubRestWriteBackAdapter|STUDIO_WRITE_BACK_TOKEN|createBranch|commitSingleFileOnBotBranch|createDraftPullRequest|acquireInstallationToken|method:\s*['"](POST|PUT|PATCH|DELETE)['"]/i.test(src),
      false,
      `${path.basename(fp)} must NEVER perform source writes or touch write credentials`,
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
  // Verify ordinary CI/release workflows remain completely independent of STATISTICS_WRITE_BACK_ENABLED
  const ciWf = fs.readFileSync(path.join(ROOT, '.github', 'workflows', 'ci.yml'), 'utf8');
  assert.equal(/STATISTICS_WRITE_BACK_ENABLED|STUDIO_WRITE_BACK_TOKEN/.test(ciWf), false, 'ci.yml must never depend on write-back activation or write-back tokens');
  const releaseWf = fs.readFileSync(path.join(ROOT, '.github', 'workflows', 'release.yml'), 'utf8');
  assert.equal(/STATISTICS_WRITE_BACK_ENABLED|STUDIO_WRITE_BACK_TOKEN/.test(releaseWf), false, 'release.yml must never depend on write-back activation or write-back tokens');
  assert.match(releaseWf, /STATISTICS_AUTO_PUBLISH_ENABLED/, 'release.yml retains independent STATISTICS_AUTO_PUBLISH_ENABLED publication gate');
});
