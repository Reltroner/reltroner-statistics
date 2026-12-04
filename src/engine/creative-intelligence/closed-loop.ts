/**
 * RS-AUTO-INTEGRITY-009 Phase E.3 — Read-Only Closed-Loop Reconciliation Engine.
 *
 * Pure TypeScript (depends only on domain/ and engine/; zero filesystem/network I/O,
 * zero credentials, zero source writes, zero PR mutations).
 *
 * Correlates Phase E.2 write-back execution receipts with read-only GitHub PR state snapshots,
 * Phase D.5 verified finding lifecycle transitions, and current Phase E.1 deterministic patch
 * proposals to verify whether a creator-reviewed correction genuinely resolved the discrepancy
 * or whether coverage loss, staleness, partial failure, or regression occurred.
 */
import {
  CLOSED_LOOP_POLICY_VERSION,
  CLOSED_LOOP_SCHEMA,
  type ClosedLoopOverallStatus,
  type ClosedLoopPullRequestSnapshot,
  type ClosedLoopRecord,
  type ClosedLoopRecordStatus,
  type ClosedLoopVerificationArtifact,
} from '../../domain/closed-loop.ts';
import type { FindingLifecycleArtifact } from '../../domain/lifecycle.ts';
import type { PatchProposalArtifact } from '../../domain/patch-proposal.ts';
import type { WriteBackExecutionReceipt } from '../../domain/write-back.ts';
import { canonicalJson, codeUnitCompare } from '../canonical.ts';
import { sanitizeDiagnosticText } from '../diagnostics.ts';
import { sha256Hex } from '../git-objects.ts';
import { isAuthenticBotOwnedPr, parseBotPrMetadata } from './write-back.ts';

export interface ReconcileClosedLoopInput {
  generated_at: string;
  statistics_commit: string | null;
  production_commit_sha: string;
  remodeling_commit_sha: string;
  write_back_receipts: readonly WriteBackExecutionReceipt[];
  observed_pull_requests?: readonly ClosedLoopPullRequestSnapshot[];
  expected_bot_actor_login?: string | null;
  current_lifecycle: FindingLifecycleArtifact | null;
  current_patch_proposals: PatchProposalArtifact | null;
}

const NON_ACTION_DISPOSITIONS = new Set<WriteBackExecutionReceipt['disposition']>([
  'WRITE_BACK_DISABLED',
  'NO_ELIGIBLE_PROPOSALS',
  'CREDENTIAL_UNAVAILABLE',
  'POLICY_REJECTED',
  'VERIFICATION_FAILED',
  'PROPOSAL_STALE',
  'GLOBAL_OPEN_PR_LIMIT_REACHED',
]);

function makeRecordId(runId: string, issueId: string | null, prNumber: number | null): string {
  const digest = sha256Hex(`${runId}|${issueId ?? 'none'}|${prNumber ?? 'none'}`).slice(0, 12).toUpperCase();
  return `CLV-${digest}`;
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

/**
 * Deterministically reconcile Phase E.2 write-back receipts against current read-only
 * source lifecycle, patch proposals, and observed PR state without performing any writes.
 */
export function reconcileClosedLoopVerification(
  input: ReconcileClosedLoopInput,
): ClosedLoopVerificationArtifact {
  const prsByNumber = new Map<number, ClosedLoopPullRequestSnapshot>();
  for (const pr of input.observed_pull_requests ?? []) {
    prsByNumber.set(pr.number, pr);
  }
  const expectedBotLogin = input.expected_bot_actor_login ?? null;

  const sortedReceipts = [...input.write_back_receipts].sort((a, b) =>
    codeUnitCompare(`${a.run_id}|${a.issue_id ?? ''}|${a.disposition}`, `${b.run_id}|${b.issue_id ?? ''}|${b.disposition}`),
  );

  const records: ClosedLoopRecord[] = [];
  for (const receipt of sortedReceipts) {
    const issueId = receipt.issue_id;
    const prNumber = receipt.remote_action.pr_number ?? receipt.remote_action.existing_pr_number ?? null;
    const prUrl = receipt.remote_action.pr_url ?? receipt.remote_action.existing_pr_url ?? null;

    const lifecycleTransition = issueId && input.current_lifecycle
      ? input.current_lifecycle.transitions.find(
          (t) => t.current_issue_id === issueId || t.previous_issue_id === issueId,
        ) ?? null
      : null;

    const currentProposalStillPresent = Boolean(
      issueId && input.current_patch_proposals?.proposals.some((p) => p.issue_id === issueId),
    );

    let status: ClosedLoopRecordStatus;
    let verifiedResolutionProven = false;
    let prAuthenticBotOwned = false;
    let explanation: string;
    let recommendedAction: string;

    // Case 1: Receipt performed no remote write-back action (disabled, empty, policy/stale/credential blocked)
    if (
      NON_ACTION_DISPOSITIONS.has(receipt.disposition)
      && !receipt.remote_action.branch_created
      && prNumber === null
    ) {
      status = 'NO_WRITE_BACK_ACTIONS_TO_RECONCILE';
      explanation = `Receipt ${receipt.run_id} ended with ${receipt.disposition} and performed zero remote write-back actions.`;
      recommendedAction = 'No reconciliation action required.';
    } else if (
      receipt.disposition === 'PARTIAL_OPERATION_REQUIRES_REVIEW'
      || (receipt.remote_action.branch_created && prNumber === null)
    ) {
      // Case 2: Unconfirmed or partial remote write operation without a confirmed draft PR
      status = 'PARTIAL_OPERATION_UNRESOLVED';
      explanation = `Receipt ${receipt.run_id} recorded partial/unconfirmed remote state (${receipt.disposition}, branch=${receipt.remote_action.branch_name ?? 'unknown'}); manual creator inspection required.`;
      recommendedAction = 'Inspect the bot branch in Reltroner/reltroner-studio manually, verify whether any partial commit landed, and delete the orphaned bot branch if unneeded.';
    } else {
      // Case 3: Receipt references a created or existing draft PR
      const pr = prNumber !== null ? (prsByNumber.get(prNumber) ?? null) : null;
      prAuthenticBotOwned = pr ? isAuthenticSnapshotBotPr(pr, expectedBotLogin) : false;

      if (!pr) {
        if (lifecycleTransition?.state === 'REOPENED') {
          status = 'REOPENED_REGRESSION';
          explanation = `Issue ${issueId ?? 'unknown'} transitioned to REOPENED in Phase D.5 lifecycle while PR #${prNumber ?? 'unknown'} snapshot was unavailable.`;
          recommendedAction = 'Inspect Reltroner/reltroner-studio commit history and review why the discrepancy recurred.';
        } else if (lifecycleTransition?.state === 'COVERAGE_LOST') {
          status = 'CLOSED_COVERAGE_LOST_UNVERIFIED';
          explanation = `PR #${prNumber ?? 'unknown'} state was unavailable and lifecycle reported COVERAGE_LOST for ${issueId ?? 'unknown'}; resolution cannot be claimed.`;
          recommendedAction = 'Restore extractor/document coverage before treating this discrepancy as resolved.';
        } else {
          status = 'PARTIAL_OPERATION_UNRESOLVED';
          explanation = `PR #${prNumber ?? 'unknown'} referenced by receipt ${receipt.run_id} could not be independently observed in read-only PR snapshots.`;
          recommendedAction = 'Fetch current read-only PR metadata for Reltroner/reltroner-studio and re-run closed-loop reconciliation.';
        }
      } else if (!prAuthenticBotOwned) {
        status = 'PARTIAL_OPERATION_UNRESOLVED';
        explanation = `Observed PR #${pr.number} (${pr.head_ref}) failed authentic bot-actor ownership verification (author=${pr.author_login}, type=${pr.author_type}, head_repo=${pr.head_repo_full_name}).`;
        recommendedAction = 'Review PR ownership manually; never treat a non-bot or fork PR as an automated write-back correction.';
      } else if (
        lifecycleTransition?.state === 'REOPENED'
        || (pr.merged && (
          currentProposalStillPresent
          || lifecycleTransition?.state === 'NEW'
          || lifecycleTransition?.state === 'PERSISTENT'
          || lifecycleTransition?.state === 'CHANGED'
        ))
      ) {
        status = 'REOPENED_REGRESSION';
        explanation = `Bot PR #${pr.number} was merged, yet issue ${issueId ?? 'unknown'} is still active or REOPENED (lifecycle=${lifecycleTransition?.state ?? 'none'}, proposal_present=${currentProposalStillPresent}).`;
        recommendedAction = 'Investigate upstream source edits or generator drift causing the discrepancy to persist or recur.';
      } else if (pr.state === 'closed' && pr.merged) {
        if (
          input.current_lifecycle?.baseline_status === 'BASELINE_VERIFIED'
          && lifecycleTransition?.state === 'RESOLVED_VERIFIED'
          && lifecycleTransition.transition_basis === 'SOURCE_CORRECTION_VERIFIED'
          && !currentProposalStillPresent
        ) {
          status = 'CLOSED_VERIFIED_RESOLVED';
          verifiedResolutionProven = true;
          explanation = `Creator merged bot draft PR #${pr.number} (commit ${pr.merged_commit_sha?.slice(0, 12) ?? 'verified'}), Phase D.5 lifecycle confirmed RESOLVED_VERIFIED (SOURCE_CORRECTION_VERIFIED) with intact coverage, and 0 proposals remain for ${issueId ?? 'unknown'}.`;
          recommendedAction = 'Closed cleanly; no further action required.';
        } else {
          status = 'CLOSED_COVERAGE_LOST_UNVERIFIED';
          explanation = `Bot PR #${pr.number} was merged, but independent Phase D.5 verification could not prove RESOLVED_VERIFIED (baseline=${input.current_lifecycle?.baseline_status ?? 'unavailable'}, lifecycle=${lifecycleTransition?.state ?? 'absent'}, basis=${lifecycleTransition?.transition_basis ?? 'none'}).`;
          recommendedAction = 'Verify baseline provenance and document/rule coverage on the next converged Statistics build before closing operationally.';
        }
      } else if (pr.state === 'closed' && !pr.merged) {
        status = 'STALE_OR_SUPERSEDED';
        explanation = `Bot draft PR #${pr.number} was closed without merging (superseded or declined by creator).`;
        recommendedAction = 'Confirm whether the creator intentionally declined or superseded the correction in Reltroner/reltroner-studio.';
      } else {
        // Open authentic bot draft PR
        const meta = parseBotPrMetadata(pr.body);
        const baseAdvanced = Boolean(
          meta?.expected_base_commit_sha && meta.expected_base_commit_sha !== input.production_commit_sha,
        );
        const issueAlreadyResolved = lifecycleTransition?.state === 'RESOLVED_VERIFIED';
        if (baseAdvanced || receipt.remote_action.existing_pr_status === 'OPEN_STALE' || issueAlreadyResolved) {
          status = 'STALE_OR_SUPERSEDED';
          explanation = issueAlreadyResolved
            ? `Open bot draft PR #${pr.number} is superseded because ${issueId ?? 'unknown'} is already RESOLVED_VERIFIED on current Studio main.`
            : `Open bot draft PR #${pr.number} targets Studio base ${meta?.expected_base_commit_sha?.slice(0, 12) ?? 'unknown'}, which is behind current Studio main ${input.production_commit_sha.slice(0, 12)}.`;
          recommendedAction = 'Close the stale draft PR manually after review; never auto-rebase or force-push.';
        } else {
          status = 'PENDING_CREATOR_REVIEW';
          explanation = `Authentic bot draft PR #${pr.number} (${pr.head_ref}) is open and current against Studio main ${input.production_commit_sha.slice(0, 12)}, awaiting explicit creator review.`;
          recommendedAction = 'Creator reviews the draft PR diff and authoritative inputs, then approves/merges or closes manually.';
        }
      }
    }

    records.push({
      record_id: makeRecordId(receipt.run_id, issueId, prNumber),
      source_receipt_run_id: receipt.run_id,
      source_receipt_disposition: receipt.disposition,
      issue_id: issueId,
      proposal_id: receipt.evaluated_proposal_id,
      semantic_correction_id: receipt.semantic_correction_id,
      plan_digest: receipt.plan_digest ?? null,
      target_repository: receipt.target_repository,
      target_path: receipt.target_path,
      pr_number: prNumber,
      pr_url: prUrl,
      pr_authentic_bot_owned: prAuthenticBotOwned,
      status,
      lifecycle_state: lifecycleTransition?.state ?? null,
      lifecycle_transition_basis: lifecycleTransition?.transition_basis ?? null,
      current_patch_proposal_still_present: currentProposalStillPresent,
      verified_resolution_proven: verifiedResolutionProven,
      explanation: sanitizeDiagnosticText(explanation, 600),
      recommended_human_action: sanitizeDiagnosticText(recommendedAction, 400),
    });
  }

  const count = (s: ClosedLoopRecordStatus) => records.filter((r) => r.status === s).length;
  const summary = {
    receipts_inspected: sortedReceipts.length,
    actionable_records: records.filter((r) => r.status !== 'NO_WRITE_BACK_ACTIONS_TO_RECONCILE').length,
    no_write_back_actions: count('NO_WRITE_BACK_ACTIONS_TO_RECONCILE'),
    pending_creator_review: count('PENDING_CREATOR_REVIEW'),
    stale_or_superseded: count('STALE_OR_SUPERSEDED'),
    closed_verified_resolved: count('CLOSED_VERIFIED_RESOLVED'),
    closed_coverage_lost_unverified: count('CLOSED_COVERAGE_LOST_UNVERIFIED'),
    reopened_regression: count('REOPENED_REGRESSION'),
    partial_operation_unresolved: count('PARTIAL_OPERATION_UNRESOLVED'),
  };

  let overall_status: ClosedLoopOverallStatus;
  if (
    summary.reopened_regression > 0
    || summary.partial_operation_unresolved > 0
    || summary.closed_coverage_lost_unverified > 0
    || summary.stale_or_superseded > 0
  ) {
    overall_status = 'ATTENTION_REQUIRED';
  } else if (summary.pending_creator_review > 0) {
    overall_status = 'PENDING_CREATOR_REVIEW';
  } else if (summary.closed_verified_resolved > 0) {
    overall_status = 'ALL_RECONCILED_VERIFIED';
  } else {
    overall_status = 'NO_WRITE_BACK_ACTIONS_TO_RECONCILE';
  }

  const core = {
    schema_version: CLOSED_LOOP_SCHEMA,
    policy_version: CLOSED_LOOP_POLICY_VERSION,
    sources: {
      statistics_commit: input.statistics_commit,
      production_commit_sha: input.production_commit_sha,
      remodeling_commit_sha: input.remodeling_commit_sha,
    },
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
      'CLOSED_VERIFIED_RESOLVED requires both creator-merged PR confirmation and independent Phase D.5 RESOLVED_VERIFIED (SOURCE_CORRECTION_VERIFIED) lifecycle evidence; coverage loss is never promoted to verified resolution.',
      'Reconciliation runs statelessly over supplied receipts, artifacts, and read-only PR snapshots without introducing any external database or persistent service.',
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
    `- **Policy version:** \`${artifact.policy_version}\` | **Boundary:** \`read_only_reconciliation=true\`, \`source_writes_performed=false\``,
    `- **Sources:** Statistics=\`${artifact.sources.statistics_commit ?? 'null'}\`, Studio=\`${artifact.sources.production_commit_sha}\`, Remodeling=\`${artifact.sources.remodeling_commit_sha}\``,
    `- **Receipts inspected:** \`${s.receipts_inspected}\` (actionable=\`${s.actionable_records}\`, no-op=\`${s.no_write_back_actions}\`)`,
    `- **Dispositions:** verified_resolved=\`${s.closed_verified_resolved}\`, pending_review=\`${s.pending_creator_review}\`, stale_or_superseded=\`${s.stale_or_superseded}\`, coverage_lost=\`${s.closed_coverage_lost_unverified}\`, reopened=\`${s.reopened_regression}\`, partial_unresolved=\`${s.partial_operation_unresolved}\``,
  ];
  for (const r of artifact.records.slice(0, 10)) {
    lines.push(`- \`${r.record_id}\` [\`${r.status}\`] run=\`${r.source_receipt_run_id}\` issue=\`${r.issue_id ?? 'none'}\` pr=\`${r.pr_number ?? 'none'}\` — ${r.explanation}`);
  }
  return sanitizeDiagnosticText(lines.join('\n'), 6000);
}
