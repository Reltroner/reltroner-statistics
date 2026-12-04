/**
 * RS-AUTO-INTEGRITY-009 Phase E.2 — Controlled Autonomous Write-Back Orchestrator & Policy Engine.
 *
 * Pure TypeScript (depends only on domain/, engine/, and typed adapter interfaces; zero direct fs/network I/O).
 *
 * Security & Governance Guarantees:
 *  - Default-disabled (`STATISTICS_WRITE_BACK_ENABLED === 'true'` exact match ONLY; absent/false/malformed -> `WRITE_BACK_DISABLED`).
 *  - Completely independent of `STATISTICS_AUTO_PUBLISH_ENABLED`.
 *  - Executes ONLY on trusted `refs/heads/main` with verified published Statistics artifact provenance
 *    (manifest SHA-256 + schema validation + recomputed semantic digest); untrusted PR artifacts and
 *    arbitrary `repository_dispatch` payloads are structurally rejected.
 *  - Never trusts published `patch-proposals.json` alone: independently regenerates and round-trip verifies
 *    the exact patch from current pinned authoritative `production` + `remodeling` `SourceSnapshot`s.
 *  - Enforces narrow policy allowlist (`Reltroner/reltroner-studio`, `content/factions/*.md`, verified E.1 rules,
 *    max 1 draft PR per run, bot-owned branch only, zero direct `main` writes, zero auto-merge).
 *  - Idempotent & concurrency-safe: inspects open bot-owned PRs by full `semantic_correction_id` / issue metadata
 *    (never touching unrelated owner branches/PRs), handles concurrent branch races, re-checks `main` immediately
 *    before AND after branch creation, uses compare-and-swap blob SHA, and reconciles remote state on ambiguous
 *    network failures instead of blindly repeating writes.
 *  - Sanitizes all error/reason text so secrets never appear in receipts, logs, or PR metadata.
 */
import type { CreativeArtifact } from '../../domain/creative.ts';
import type { Audit } from '../../domain/finding.ts';
import type { KnowledgeGraph } from '../../domain/graph.ts';
import type { FindingLifecycleArtifact } from '../../domain/lifecycle.ts';
import type { PatchProposal, PatchProposalArtifact } from '../../domain/patch-proposal.ts';
import { SUPPORTED_PATCH_RULE_IDS } from '../../domain/patch-proposal.ts';
import { SHA_RE } from '../../domain/source.ts';
import {
  AUTHORIZED_STUDIO_PROFILE_PATH_RE,
  WRITE_BACK_ACTIVATION_VARIABLE,
  WRITE_BACK_ENVIRONMENT_NAME,
  WRITE_BACK_GOVERNANCE_POLICY,
  WRITE_BACK_POLICY_VERSION,
  WRITE_BACK_RECEIPT_SCHEMA,
  WRITE_BACK_TRUSTED_WORKFLOW_PATH,
  WriteBackGitHubApiError,
  validateGitHubAppTokenGrant,
  type ExistingPullRequestSummary,
  type OpenPullRequestDiscoveryResult,
  type WriteBackActivationStatus,
  type WriteBackDisposition,
  type WriteBackExecutionPlan,
  type WriteBackExecutionReceipt,
  type WriteBackGitHubAdapter,
  type WriteBackGovernanceEnvironmentEvidence,
  type WriteBackGovernancePreflightReport,
  type WriteBackPreflightCheckId,
  type WriteBackPreflightCheckRecord,
  type WriteBackProvenanceRecord,
  type WriteBackRemoteActionRecord,
  type WriteBackTokenGrant,
  type WriteBackTokenProvider,
} from '../../domain/write-back.ts';
import { canonicalJson, codeUnitCompare } from '../canonical.ts';
import { compareSources, type SourceSnapshot } from '../comparator.ts';
import { buildComposition } from '../composition.ts';
import { sanitizeDiagnosticText } from '../diagnostics.ts';
import { gitBlobSha, sha256Hex } from '../git-objects.ts';
import { buildKnowledgeGraph } from '../graph-builder.ts';
import { extractStatistics, NCCM_DATASET_PATH } from '../observations.ts';
import { runQa } from '../qa.ts';
import { buildCreativeIntelligenceArtifact } from './index.ts';
import {
  generateVerifiedDryRunPatchProposals,
  indexStrictUtf8Lines,
} from './patch-generator.ts';
import { buildRemediationEvidenceArtifact } from './remediation.ts';

const textEncoder = new TextEncoder();
const strictUtf8Decoder = new TextDecoder('utf-8', { fatal: true });

export interface WriteBackTrustedWorkflowContext {
  event_name: string;
  git_ref: string;
  trusted_statistics_main_sha: string | null;
  published_statistics_commit_sha: string | null;
  artifact_source: 'VERIFIED_MAIN_PRODUCTION' | 'PULL_REQUEST_UNTRUSTED' | 'LOCAL_UNVERIFIED';
  /** Optional raw event payload (e.g. from repository_dispatch) — MUST NOT carry arbitrary write instructions. */
  event_payload?: Record<string, unknown> | null;
}

export interface PublishedArtifactProvenanceInput {
  /** Raw UTF-8 bytes of manifest.json as fetched from the verified production artifact/site */
  manifest_bytes: Uint8Array | null;
  /** Raw UTF-8 bytes of patch-proposals.json as fetched from the verified production artifact/site */
  patch_proposals_bytes: Uint8Array | null;
  /** Parsed schema-validated PatchProposalArtifact (optional; re-parsed from raw bytes when provided) */
  patch_proposals_parsed?: PatchProposalArtifact | null;
  /** Expected SHA-256 of patch-proposals.json recorded in manifest.json */
  manifest_expected_patch_proposals_sha256?: string | null;
}

export interface ExecuteControlledWriteBackInput {
  run_id: string;
  executed_at: string;
  /** Raw value of repository variable STATISTICS_WRITE_BACK_ENABLED (exact 'true' required). */
  write_back_enabled_raw: string | undefined | null;
  /** Optional raw value of STATISTICS_AUTO_PUBLISH_ENABLED (explicitly ignored by activation gate!). */
  auto_publish_enabled_raw?: string | undefined | null;
  workflow: WriteBackTrustedWorkflowContext;
  published_artifacts: PublishedArtifactProvenanceInput;
  /** Current read-only pinned snapshots of Studio main and Remodeling main for independent regeneration. */
  current_production_snapshot: SourceSnapshot | null;
  current_remodeling_snapshot: SourceSnapshot | null;
  /** Optional pre-computed live creative/audit/graph/lifecycle on current snapshots (avoids redundant work in tests). */
  precomputed_current?: {
    audit: Audit;
    creative: CreativeArtifact;
    graph: KnowledgeGraph;
    lifecycle: FindingLifecycleArtifact | null;
  } | null;
  /** Exact approved execution plan digest from credential-free Phase C/verify step (Phase D binding). */
  expected_plan_digest?: string | null;
  /** Independently observed read-only governance posture supplied to the 15-point fail-closed preflight (Phase E). */
  governance_evidence?: WriteBackGovernanceEnvironmentEvidence | null;
  /** Short-lived repository-scoped GitHub App token provider (Phase F; NEVER invoked on disabled/empty/blocked paths). */
  token_provider?: WriteBackTokenProvider | null;
  /** Optional adapter factory invoked with the verified short-lived token grant (Phase F -> G). */
  adapter_factory?: ((grant: WriteBackTokenGrant) => WriteBackGitHubAdapter) | null;
  /** Privileged adapter; null when credential is absent or running in verify-only mode. */
  write_adapter: WriteBackGitHubAdapter | null;
  /** When true, stops after verification without invoking any privileged token acquisition or write API calls. */
  verify_only?: boolean;
}

/**
 * Evaluate the default-disabled write-back activation gate (`STATISTICS_WRITE_BACK_ENABLED`).
 * ONLY exact lowercase `'true'` enables execution. Absent, `'false'`, or malformed values
 * cleanly disable write-back. `STATISTICS_AUTO_PUBLISH_ENABLED` is strictly ignored.
 */
export function evaluateWriteBackActivation(rawValue: string | undefined | null): WriteBackActivationStatus {
  if (rawValue === undefined || rawValue === null || rawValue === '') {
    return {
      config_variable: WRITE_BACK_ACTIVATION_VARIABLE,
      raw_value_present: false,
      malformed_value: false,
      enabled: false,
      auto_publish_var_ignored: true,
      reason: `${WRITE_BACK_ACTIVATION_VARIABLE} is unset; controlled write-back defaults to disabled.`,
    };
  }
  if (rawValue === 'true') {
    return {
      config_variable: WRITE_BACK_ACTIVATION_VARIABLE,
      raw_value_present: true,
      malformed_value: false,
      enabled: true,
      auto_publish_var_ignored: true,
      reason: `${WRITE_BACK_ACTIVATION_VARIABLE} is explicitly set to exact "true".`,
    };
  }
  if (rawValue === 'false') {
    return {
      config_variable: WRITE_BACK_ACTIVATION_VARIABLE,
      raw_value_present: true,
      malformed_value: false,
      enabled: false,
      auto_publish_var_ignored: true,
      reason: `${WRITE_BACK_ACTIVATION_VARIABLE} is explicitly "false"; controlled write-back disabled.`,
    };
  }
  return {
    config_variable: WRITE_BACK_ACTIVATION_VARIABLE,
    raw_value_present: true,
    malformed_value: true,
    enabled: false,
    auto_publish_var_ignored: true,
    reason: `${WRITE_BACK_ACTIVATION_VARIABLE} has malformed value (must be exact lowercase "true" or "false"); failing closed as disabled.`,
  };
}

/**
 * Stable full-length semantic correction identity (SHA-256 hex) used for idempotency & duplicate PR detection.
 * Never relies solely on PR titles or short hash prefixes.
 */
export function computeSemanticCorrectionId(params: {
  target_repository: string;
  target_path: string;
  field_locator: string;
  applicable_rule: string;
  original_value_raw: string;
  replacement_value_raw: string;
}): string {
  return sha256Hex(canonicalJson({
    target_repository: params.target_repository,
    target_path: params.target_path,
    field_locator: params.field_locator,
    applicable_rule: params.applicable_rule,
    original_value_raw: params.original_value_raw,
    replacement_value_raw: params.replacement_value_raw,
  }));
}

/**
 * Deterministic bot-owned branch name scoped strictly under `bot/statistics-generated-fix/`.
 */
export function buildBotBranchName(issueId: string, semanticCorrectionId: string): string {
  const issueSlug = issueId.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 20);
  const semSuffix = semanticCorrectionId.slice(0, 12).toLowerCase();
  return `${WRITE_BACK_GOVERNANCE_POLICY.bot_branch_prefix}${issueSlug}-${semSuffix}`;
}

interface ParsedBotPrMetadata {
  plan_digest: string | null;
  semantic_correction_id: string | null;
  issue_id: string | null;
  evidence_revision: string | null;
  expected_base_commit_sha: string | null;
  expected_original_blob_sha: string | null;
  expected_patched_blob_sha: string | null;
  target_path: string | null;
  field_locator: string | null;
}

const META_BLOCK_RE = /<!--\s*STATISTICS_WRITE_BACK_META\s+(\{[\s\S]*?\})\s*-->/;

export function parseBotPrMetadata(prBody: string): ParsedBotPrMetadata | null {
  const m = META_BLOCK_RE.exec(prBody);
  if (!m) return null;
  try {
    const obj = JSON.parse(m[1]!) as Record<string, unknown>;
    const strOrNull = (k: string) => (typeof obj[k] === 'string' ? (obj[k] as string) : null);
    return {
      plan_digest: strOrNull('plan_digest'),
      semantic_correction_id: strOrNull('semantic_correction_id'),
      issue_id: strOrNull('issue_id'),
      evidence_revision: strOrNull('evidence_revision'),
      expected_base_commit_sha: strOrNull('expected_base_commit_sha'),
      expected_original_blob_sha: strOrNull('expected_original_blob_sha'),
      expected_patched_blob_sha: strOrNull('expected_patched_blob_sha'),
      target_path: strOrNull('target_path'),
      field_locator: strOrNull('field_locator'),
    };
  } catch {
    return null;
  }
}

/**
 * Deterministic SHA-256 execution-plan digest binding credential-free verification (Phase C)
 * to separately authorized draft-PR submission (Phase D/G).
 */
export function computeWriteBackPlanDigest(
  planCore: Omit<WriteBackExecutionPlan, 'plan_digest' | 'pr_body'>,
): string {
  return sha256Hex(canonicalJson(planCore));
}

/**
 * Authentic bot-ownership predicate (RS-WB-GOV-001 WB-G07).
 * Never treats branch-name prefix or mutable PR body metadata alone as proof of bot ownership.
 */
export function isAuthenticBotOwnedPr(
  pr: ExistingPullRequestSummary,
  expectedBotActorLogin: string | null,
): boolean {
  if (!pr.head_ref.startsWith(WRITE_BACK_GOVERNANCE_POLICY.bot_branch_prefix)) return false;
  if (pr.base_ref !== WRITE_BACK_GOVERNANCE_POLICY.authorized_base_branch) return false;
  if (pr.author_type !== 'Bot') return false;
  if (pr.head_repo_full_name !== WRITE_BACK_GOVERNANCE_POLICY.authorized_repository) return false;
  if (!pr.author_login || !pr.author_login.endsWith('[bot]')) return false;
  if (expectedBotActorLogin && pr.author_login !== expectedBotActorLogin) return false;
  return true;
}

/**
 * Owner-ratified WB-G09 global open bot correction PR ownership predicate.
 * Counts ALL authentic open Statistics-owned correction PRs inside Reltroner/reltroner-studio
 * regardless of issue, country, patch rule, draft status, base branch, or staleness.
 */
export function isAuthenticStatisticsBotCorrectionPr(
  pr: ExistingPullRequestSummary,
  expectedBotActorLogin: string | null,
): boolean {
  if (pr.state !== 'open') return false;
  if (!pr.head_ref.startsWith(WRITE_BACK_GOVERNANCE_POLICY.bot_branch_prefix)) return false;
  if (pr.author_type !== 'Bot') return false;
  if (pr.head_repo_full_name !== WRITE_BACK_GOVERNANCE_POLICY.authorized_repository) return false;
  if (!pr.author_login || !pr.author_login.endsWith('[bot]')) return false;
  if (!expectedBotActorLogin || pr.author_login !== expectedBotActorLogin) return false;
  return true;
}

export type VerifiedOpenPrDiscoveryResult =
  | {
    ok: true;
    pull_requests: ExistingPullRequestSummary[];
    bot_prs: ExistingPullRequestSummary[];
    observed_count: number;
    bot_pr_numbers: number[];
    pages_fetched: number;
  }
  | {
    ok: false;
    reason: string;
    pages_fetched: number;
  };

/**
 * Fail-closed paginated PR discovery & authentic bot ownership verifier (WB-G09).
 * Rejects incomplete pagination, missing expected bot identity, or unverifiable PR ownership metadata.
 */
export function verifyOpenPrDiscoveryAndCountBotPrs(
  discovery: OpenPullRequestDiscoveryResult,
  expectedBotActorLogin: string | null,
): VerifiedOpenPrDiscoveryResult {
  if (!discovery || !discovery.complete || !Array.isArray(discovery.pull_requests)) {
    return {
      ok: false,
      reason: `Open PR discovery on ${WRITE_BACK_GOVERNANCE_POLICY.authorized_repository} was incomplete (${discovery?.incomplete_reason ?? 'unverified pagination'}); failing closed under WB-G09.`,
      pages_fetched: discovery?.pages_fetched ?? 0,
    };
  }
  if (!expectedBotActorLogin || !expectedBotActorLogin.endsWith('[bot]')) {
    return {
      ok: false,
      reason: 'Expected GitHub App bot actor login is unavailable; cannot verify authentic bot PR ownership (WB-G09 fail-closed).',
      pages_fetched: discovery.pages_fetched,
    };
  }
  const openPrs = discovery.pull_requests.filter((p) => p.state === 'open');
  for (const pr of openPrs) {
    if (!pr.author_login || !pr.author_login.trim() || !pr.author_type || pr.author_type === 'Unknown') {
      return {
        ok: false,
        reason: `Ownership verification incomplete for open PR #${pr.number} (${pr.head_ref}): author_login or author_type is missing/Unknown; failing closed under WB-G09.`,
        pages_fetched: discovery.pages_fetched,
      };
    }
    if (
      (pr.author_type === 'Bot' || pr.head_ref.startsWith(WRITE_BACK_GOVERNANCE_POLICY.bot_branch_prefix))
      && (!pr.head_repo_full_name || !pr.head_repo_full_name.trim())
    ) {
      return {
        ok: false,
        reason: `Ownership verification incomplete for open PR #${pr.number} (${pr.head_ref}): head_repo_full_name is missing; failing closed under WB-G09.`,
        pages_fetched: discovery.pages_fetched,
      };
    }
  }
  const botPrs = openPrs.filter((pr) => isAuthenticStatisticsBotCorrectionPr(pr, expectedBotActorLogin));
  const botPrNumbers = botPrs.map((p) => p.number).sort((a, b) => a - b);
  return {
    ok: true,
    pull_requests: openPrs,
    bot_prs: botPrs,
    observed_count: botPrs.length,
    bot_pr_numbers: botPrNumbers,
    pages_fetched: discovery.pages_fetched,
  };
}

const ALLOWED_WRITE_BACK_EVENTS = new Set(['workflow_dispatch', 'schedule', 'push']);

/**
 * Mandatory 15-point fail-closed RS-WB-GOV-001 §4 governance preflight.
 * Any missing or unverifiable condition MUST prohibit privileged execution; configuration
 * presence alone is never promoted to PASS.
 */
export function evaluateWriteBackGovernancePreflight(params: {
  activation: WriteBackActivationStatus;
  workflow: WriteBackTrustedWorkflowContext;
  provenance: WriteBackProvenanceRecord;
  plan: WriteBackExecutionPlan;
  expected_plan_digest?: string | null;
  governance_evidence?: WriteBackGovernanceEnvironmentEvidence | null;
  token_grant?: WriteBackTokenGrant | null;
  executed_at: string;
  verify_only?: boolean;
}): WriteBackGovernancePreflightReport {
  const { activation, workflow, provenance, plan, governance_evidence: env, token_grant: grant } = params;
  const checks: WriteBackPreflightCheckRecord[] = [];
  const add = (id: WriteBackPreflightCheckId, status: WriteBackPreflightCheckRecord['status'], detail: string) => {
    checks.push({ id, status, detail: sanitizeDiagnosticText(detail, 400) });
  };

  // 1. Approved repository identity
  const repoOk = plan.target_repository === WRITE_BACK_GOVERNANCE_POLICY.authorized_repository
    && AUTHORIZED_STUDIO_PROFILE_PATH_RE.test(plan.target_path)
    && !plan.target_path.includes('..');
  add(
    'approved_repository_identity',
    repoOk ? 'PASS' : 'FAIL',
    repoOk
      ? `Target ${plan.target_repository}:${plan.target_path} is within WB-G01 allowlist.`
      : `Target ${plan.target_repository}:${plan.target_path} violates WB-G01 scope.`,
  );

  // 2. Approved generated-field rule
  const ruleOk = (SUPPORTED_PATCH_RULE_IDS as readonly string[]).includes(plan.patch_rule_id);
  add(
    'approved_generated_field_rule',
    ruleOk ? 'PASS' : 'FAIL',
    ruleOk
      ? `Rule ${plan.patch_rule_id} is in WB-G02 approved generated-field allowlist.`
      : `Rule ${plan.patch_rule_id} is outside WB-G02 allowlist.`,
  );

  // 3. Trusted Statistics main and workflow identity
  const dispatchIssue = hasUntrustedDispatchInstructions(workflow.event_payload);
  if (
    workflow.git_ref !== 'refs/heads/main'
    || !ALLOWED_WRITE_BACK_EVENTS.has(workflow.event_name)
    || dispatchIssue !== null
    || !workflow.trusted_statistics_main_sha
    || !SHA_RE.test(workflow.trusted_statistics_main_sha)
  ) {
    add('trusted_statistics_main_and_workflow', 'FAIL', `Untrusted ref/event/payload (${workflow.git_ref}, ${workflow.event_name}).`);
  } else if (env?.workflow_path && env.workflow_path !== WRITE_BACK_TRUSTED_WORKFLOW_PATH) {
    add('trusted_statistics_main_and_workflow', 'FAIL', `Workflow path "${env.workflow_path}" does not match trusted "${WRITE_BACK_TRUSTED_WORKFLOW_PATH}".`);
  } else if (!env?.workflow_path) {
    add('trusted_statistics_main_and_workflow', 'UNVERIFIABLE_REQUIRES_OWNER_ACCEPTANCE', 'Trusted workflow path identity was not independently provided at runtime.');
  } else {
    add('trusted_statistics_main_and_workflow', 'PASS', `Trusted refs/heads/main (${workflow.trusted_statistics_main_sha.slice(0, 12)}) via ${env.workflow_path} (${workflow.event_name}).`);
  }

  // 4. Actual verified production deployment
  const deployOk = workflow.artifact_source === 'VERIFIED_MAIN_PRODUCTION'
    && !!workflow.trusted_statistics_main_sha
    && SHA_RE.test(workflow.trusted_statistics_main_sha)
    && !!workflow.published_statistics_commit_sha
    && SHA_RE.test(workflow.published_statistics_commit_sha)
    && workflow.trusted_statistics_main_sha === workflow.published_statistics_commit_sha;
  add(
    'actual_verified_production_deployment',
    deployOk ? 'PASS' : 'FAIL',
    deployOk
      ? `Live deployment commit matches trusted Statistics main (${workflow.published_statistics_commit_sha!.slice(0, 12)}).`
      : 'Published production deployment commit does not match trusted Statistics main.',
  );

  // 5. Verified artifact provenance
  const provOk = provenance.artifact_provenance_verified
    && !!provenance.manifest_sha256
    && /^[0-9a-f]{64}$/.test(provenance.manifest_sha256)
    && !!provenance.patch_proposals_digest
    && /^[0-9a-f]{64}$/.test(provenance.patch_proposals_digest);
  add(
    'verified_artifact_provenance',
    provOk ? 'PASS' : 'FAIL',
    provOk
      ? `Manifest (${provenance.manifest_sha256!.slice(0, 12)}) and patch-proposals semantic digest verified.`
      : 'Published manifest or patch-proposals provenance verification did not pass.',
  );

  // 6. Current Studio main identity
  const studioOk = !!provenance.current_studio_main_sha
    && SHA_RE.test(provenance.current_studio_main_sha)
    && provenance.current_studio_main_sha === plan.expected_base_commit_sha;
  add(
    'current_studio_main_identity',
    studioOk ? 'PASS' : 'FAIL',
    studioOk
      ? `Current Studio main matches plan base commit (${plan.expected_base_commit_sha.slice(0, 12)}).`
      : 'Current Studio main SHA does not match execution plan base commit.',
  );

  // 7. Current Remodeling generator identity
  const remodOk = plan.generator_contract.compatible === true
    && !!provenance.current_remodeling_main_sha
    && SHA_RE.test(provenance.current_remodeling_main_sha)
    && (
      plan.generator_contract.owner_repository !== 'Reltroner/reltroner-studio-remodeling'
      || plan.generator_contract.owner_commit_sha === provenance.current_remodeling_main_sha
    );
  add(
    'current_remodeling_generator_identity',
    remodOk ? 'PASS' : 'FAIL',
    remodOk
      ? `Verified Remodeling generator contract (${plan.generator_contract.generator_blob_sha.slice(0, 12)}) at ${provenance.current_remodeling_main_sha!.slice(0, 12)}.`
      : 'Remodeling generator identity or compatibility verification failed.',
  );

  // 8. Effective Studio main protection
  if (env?.studio_main_protected === false || env?.studio_direct_push_blocked === false || env?.studio_force_push_blocked === false) {
    add('effective_studio_main_protection', 'FAIL', 'Studio main lacks effective branch/ruleset protection against direct pushes or force-pushes (WB-G04).');
  } else if (env?.studio_main_protected === true && env?.studio_direct_push_blocked === true && env?.studio_force_push_blocked === true) {
    add('effective_studio_main_protection', 'PASS', 'Effective Studio main protection (direct push & force-push blocked) verified.');
  } else {
    add('effective_studio_main_protection', 'UNVERIFIABLE_REQUIRES_OWNER_ACCEPTANCE', 'Effective Studio main protection cannot be independently verified at runtime; owner governance verification required before activation.');
  }

  // 9. Effective trusted-workflow protection
  if (env?.statistics_main_protected === false || env?.workflow_isolated_from_pr === false) {
    add('effective_trusted_workflow_protection', 'FAIL', 'Statistics main or trusted write-back workflow lacks required PR-isolation protection (WB-G04).');
  } else if (env?.statistics_main_protected === true && env?.workflow_isolated_from_pr === true) {
    add('effective_trusted_workflow_protection', 'PASS', 'Statistics main protection and PR workflow isolation verified.');
  } else {
    add('effective_trusted_workflow_protection', 'UNVERIFIABLE_REQUIRES_OWNER_ACCEPTANCE', 'Statistics main / trusted-workflow protection cannot be independently verified at runtime; owner governance verification required.');
  }

  // 10. Approved protected environment
  if (env?.environment_name && env.environment_name !== WRITE_BACK_ENVIRONMENT_NAME) {
    add('approved_protected_environment', 'FAIL', `Environment "${env.environment_name}" does not match approved "${WRITE_BACK_ENVIRONMENT_NAME}" (WB-G05).`);
  } else if (env?.environment_verified === false) {
    add('approved_protected_environment', 'FAIL', `Protected environment "${WRITE_BACK_ENVIRONMENT_NAME}" verification failed.`);
  } else if (env?.environment_name === WRITE_BACK_ENVIRONMENT_NAME && env?.environment_verified === true) {
    add('approved_protected_environment', 'PASS', `Approved protected environment "${WRITE_BACK_ENVIRONMENT_NAME}" verified.`);
  } else {
    add('approved_protected_environment', 'UNVERIFIABLE_REQUIRES_OWNER_ACCEPTANCE', `Protected environment "${WRITE_BACK_ENVIRONMENT_NAME}" presence/protection is unverified (configuration name alone is insufficient).`);
  }

  // 11. Approved GitHub App installation identity & 12. Repository-limited token scope
  if (!env?.approved_app_id || !env?.approved_installation_id) {
    add('approved_github_app_installation_identity', 'UNVERIFIABLE_REQUIRES_OWNER_ACCEPTANCE', 'Owner-approved GitHub App ID and installation ID are not configured/verified (WB-G03).');
    add('repository_limited_token_scope', 'UNVERIFIABLE_REQUIRES_OWNER_ACCEPTANCE', 'Repository-limited installation token scope cannot be verified without an approved GitHub App grant.');
  } else if (!grant) {
    add('approved_github_app_installation_identity', 'UNVERIFIABLE_REQUIRES_OWNER_ACCEPTANCE', 'Short-lived GitHub App installation token grant has not been acquired and verified yet.');
    add('repository_limited_token_scope', 'UNVERIFIABLE_REQUIRES_OWNER_ACCEPTANCE', 'Installation token repository/permission scope has not been verified yet.');
  } else {
    const grantRes = validateGitHubAppTokenGrant(grant, env, params.executed_at);
    if (grantRes.ok) {
      add('approved_github_app_installation_identity', 'PASS', `Verified GitHub App ${grant.app_slug} (app=${grant.app_id}, installation=${grant.installation_id}, actor=${grant.bot_actor_login}).`);
      add('repository_limited_token_scope', 'PASS', `Verified single-repository token scoped strictly to ${WRITE_BACK_GOVERNANCE_POLICY.authorized_repository} with exact minimum permissions.`);
    } else if (grantRes.check === 'approved_github_app_installation_identity') {
      add('approved_github_app_installation_identity', 'FAIL', grantRes.detail);
      add('repository_limited_token_scope', 'UNVERIFIABLE_REQUIRES_OWNER_ACCEPTANCE', 'Deferred because GitHub App installation identity check failed.');
    } else {
      add('approved_github_app_installation_identity', 'PASS', `Verified GitHub App ${grant.app_slug} (app=${grant.app_id}, installation=${grant.installation_id}).`);
      add('repository_limited_token_scope', 'FAIL', grantRes.detail);
    }
  }

  // 13. Absence of bot bypass permissions
  if (env?.bot_can_bypass_main_protection === true) {
    add('absence_of_bot_bypass_permissions', 'FAIL', 'GitHub App / bot actor has bypass permission on protected main branch; prohibited by WB-G04.');
  } else if (env?.bot_can_bypass_main_protection === false) {
    add('absence_of_bot_bypass_permissions', 'PASS', 'Confirmed zero bot bypass permissions on Studio main.');
  } else {
    add('absence_of_bot_bypass_permissions', 'UNVERIFIABLE_REQUIRES_OWNER_ACCEPTANCE', 'Absence of bot bypass permission on Studio main could not be independently verified at runtime.');
  }

  // 14. Exact approved execution-plan digest
  if (params.expected_plan_digest !== undefined && params.expected_plan_digest !== null && params.expected_plan_digest !== '') {
    const digestOk = /^[0-9a-f]{64}$/.test(params.expected_plan_digest) && params.expected_plan_digest === plan.plan_digest;
    add(
      'exact_approved_execution_plan_digest',
      digestOk ? 'PASS' : 'FAIL',
      digestOk
        ? `Regenerated plan_digest (${plan.plan_digest.slice(0, 16)}) matches exact approved plan_digest.`
        : `Regenerated plan_digest (${plan.plan_digest.slice(0, 16)}) disagrees with expected_plan_digest (${params.expected_plan_digest.slice(0, 16)}).`,
    );
  } else if (params.verify_only) {
    add('exact_approved_execution_plan_digest', 'PASS', `Canonical plan_digest (${plan.plan_digest.slice(0, 16)}) computed in verify-only phase for privileged binding.`);
  } else {
    add('exact_approved_execution_plan_digest', 'UNVERIFIABLE_REQUIRES_OWNER_ACCEPTANCE', 'Missing expected_plan_digest binding from credential-free verification phase (WB-G05).');
  }

  // 15. Current activation and execution limits (WB-G07 + owner-ratified WB-G09)
  const globalCapOverrideValid = env?.max_open_bot_prs_global === undefined
    || env?.max_open_bot_prs_global === null
    || env.max_open_bot_prs_global === WRITE_BACK_GOVERNANCE_POLICY.max_open_bot_prs_global;
  const limitsOk = activation.enabled === true
    && activation.auto_publish_var_ignored === true
    && WRITE_BACK_GOVERNANCE_POLICY.max_prs_per_run === 1
    && WRITE_BACK_GOVERNANCE_POLICY.max_open_bot_prs_global === 1
    && plan.draft === true
    && plan.auto_merge === false
    && plan.direct_main_write === false
    && globalCapOverrideValid;
  add(
    'current_activation_and_execution_limits',
    limitsOk ? 'PASS' : 'FAIL',
    limitsOk
      ? 'Independent activation=true, max_prs_per_run=1, ratified max_open_bot_prs_global=1 (WB-G09), draft_only=true, auto_merge=false, direct_main_write=false.'
      : !globalCapOverrideValid
        ? `Ratified WB-G09 policy mandates max_open_bot_prs_global=1; requested override (${env?.max_open_bot_prs_global}) is prohibited.`
        : 'Activation gate or execution limit invariants are violated.',
  );

  const blocking_check_ids = checks.filter((c) => c.status !== 'PASS').map((c) => c.id);
  const unverifiable_check_ids = checks.filter((c) => c.status === 'UNVERIFIABLE_REQUIRES_OWNER_ACCEPTANCE').map((c) => c.id);
  return {
    all_required_passed: blocking_check_ids.length === 0,
    blocking_check_ids,
    unverifiable_check_ids,
    checks,
  };
}

const FORBIDDEN_DISPATCH_KEYS = new Set([
  'patch', 'diff', 'script', 'command', 'cmd', 'shell', 'content', 'bytes', 'file_content',
  'target_path', 'target_repo', 'target_repository', 'branch', 'commit_message', 'replacement',
  'override_policy', 'auto_merge', 'direct_push',
]);

function hasUntrustedDispatchInstructions(payload: Record<string, unknown> | null | undefined): string | null {
  if (!payload || typeof payload !== 'object') return null;
  const checkObj = (obj: Record<string, unknown>, depth: number): string | null => {
    if (depth > 4) return 'nested payload exceeds safe depth';
    for (const [k, v] of Object.entries(obj)) {
      if (FORBIDDEN_DISPATCH_KEYS.has(k.toLowerCase())) {
        return `disallowed dispatch payload key "${k}"`;
      }
      if (v && typeof v === 'object' && !Array.isArray(v)) {
        const inner = checkObj(v as Record<string, unknown>, depth + 1);
        if (inner) return inner;
      }
    }
    return null;
  };
  return checkObj(payload, 0);
}

/**
 * Compute exact single-field patched raw bytes from the verified target snapshot and proposal
 * using strict UTF-8 byte indexing (identical to E.1 raw-byte preservation).
 */
async function computeExactReplacementBytes(
  production: SourceSnapshot,
  proposal: PatchProposal,
): Promise<{ ok: true; patchedBytes: Uint8Array } | { ok: false; detail: string }> {
  const entry = production.entries.get(proposal.target_path);
  if (!entry || entry.type !== 'blob' || entry.sha !== proposal.expected_original_blob_sha) {
    return { ok: false, detail: `Snapshot blob mismatch for ${proposal.target_path}.` };
  }
  const rawBytes = await production.readBlob(entry.sha);
  if (gitBlobSha(rawBytes) !== entry.sha) {
    return { ok: false, detail: `Blob SHA-1 integrity mismatch for ${proposal.target_path}.` };
  }
  const indexed = indexStrictUtf8Lines(rawBytes);
  if (!indexed.ok) return { ok: false, detail: indexed.detail };

  const lineMatch = /#L(\d+):col\[2\]:/.exec(proposal.field_locator);
  if (!lineMatch) return { ok: false, detail: `Unparseable field_locator "${proposal.field_locator}".` };
  const lineNo = Number(lineMatch[1]);
  const span = indexed.lines[lineNo - 1];
  if (!span) return { ok: false, detail: `Line ${lineNo} out of bounds in ${proposal.target_path}.` };

  const rawCells = span.text.split('|');
  if (rawCells.length !== 5) return { ok: false, detail: `Expected 3-column table row at L${lineNo}.` };
  const cellMatch = /^(\s*(?:\*\*)?)(\d[\d,]*(?:\.\d+)?)((?:\*\*)?\s*)$/.exec(rawCells[3]!);
  if (!cellMatch || cellMatch[2] !== proposal.original_value.raw_text) {
    return { ok: false, detail: `Target cell value at L${lineNo} no longer equals "${proposal.original_value.raw_text}".` };
  }
  const linePrefix = `${rawCells[0]}|${rawCells[1]}|${rawCells[2]}|${cellMatch[1]}`;
  const startByte = span.startByte + textEncoder.encode(linePrefix).byteLength;
  const endByte = startByte + textEncoder.encode(cellMatch[2]).byteLength;
  const repBytes = textEncoder.encode(proposal.replacement_value.raw_text);
  const patchedBytes = new Uint8Array(startByte + repBytes.byteLength + (rawBytes.byteLength - endByte));
  patchedBytes.set(rawBytes.subarray(0, startByte), 0);
  patchedBytes.set(repBytes, startByte);
  patchedBytes.set(rawBytes.subarray(endByte), startByte + repBytes.byteLength);

  if (gitBlobSha(patchedBytes) !== proposal.dry_run_verification.simulated_overlay_blob_sha) {
    return {
      ok: false,
      detail: `Recomputed patched blob SHA (${gitBlobSha(patchedBytes).slice(0, 12)}) does not match verified simulated_overlay_blob_sha (${proposal.dry_run_verification.simulated_overlay_blob_sha.slice(0, 12)}).`,
    };
  }
  return { ok: true, patchedBytes };
}

function buildDraftPrBody(plan: {
  proposal: PatchProposal;
  plan_digest: string;
  semantic_correction_id: string;
  trusted_statistics_main_sha: string;
  remodeling_commit_sha: string;
  replacement_bytes_sha256: string;
}): string {
  const { proposal, plan_digest, semantic_correction_id, trusted_statistics_main_sha, remodeling_commit_sha, replacement_bytes_sha256 } = plan;
  const metaJson = canonicalJson({
    policy_version: WRITE_BACK_POLICY_VERSION,
    plan_digest,
    proposal_id: proposal.proposal_id,
    issue_id: proposal.issue_id,
    evidence_revision: proposal.evidence_revision,
    semantic_correction_id,
    target_repository: proposal.target_repository,
    target_path: proposal.target_path,
    field_locator: proposal.field_locator,
    expected_base_commit_sha: proposal.target_commit_sha,
    expected_original_blob_sha: proposal.expected_original_blob_sha,
    expected_patched_blob_sha: proposal.dry_run_verification.simulated_overlay_blob_sha,
    replacement_bytes_sha256,
  });

  const operandLines = proposal.authoritative_inputs.map(
    (inp) => `- **${inp.label}:** \`${inp.value} ${inp.unit}\` (\`${inp.path}#${inp.locator}\`, commit \`${inp.commit_sha.slice(0, 12)}\`, blob \`${inp.blob_sha.slice(0, 12)}\`)`,
  );

  return sanitizeDiagnosticText(
    [
      '## Controlled Generated-Field Correction (Draft — Creator Review Mandatory)',
      '',
      '> **Governance boundary:** This draft pull request was prepared automatically by Reltroner Statistics Phase E.2 for a single verified source-defined generated field. It does **not** ratify canon, does **not** modify ratified inputs, and will **never** auto-merge. Explicit creator review and approval are mandatory.',
      '',
      '### 1. Exact Discrepancy',
      `- **Proposal ID:** \`${proposal.proposal_id}\``,
      `- **Stable Issue ID:** \`${proposal.issue_id}\``,
      `- **Evidence Revision:** \`${proposal.evidence_revision}\``,
      `- **Semantic Correction ID:** \`${semantic_correction_id}\``,
      `- **Target File & Locator:** \`${proposal.target_path}\` (\`${proposal.field_locator}\`)`,
      `- **Before Value:** \`${proposal.original_value.raw_text}\` (${proposal.original_value.unit})`,
      `- **After Value:** \`${proposal.replacement_value.raw_text}\` (${proposal.replacement_value.unit})`,
      '',
      '### 2. Applicable Source-Defined Generated-Data Rule',
      `- **Patch Rule ID:** \`${proposal.patch_rule_id}\``,
      `- **Applicable Invariant:** \`${proposal.applicable_rule}\``,
      `- **Generator Contract:** \`${proposal.generator_contract.owner_repository}:${proposal.generator_contract.generator_path}\` (commit \`${proposal.generator_contract.owner_commit_sha.slice(0, 12)}\`, blob \`${proposal.generator_contract.generator_blob_sha.slice(0, 12)}\`, version \`${proposal.generator_contract.contract_version}\`)`,
      `- **Formula / Precision:** \`${proposal.generator_contract.formula}\` (canon status \`${proposal.generator_contract.canon_status}\`, denominator \`${proposal.generator_contract.denominator}\`)`,
      '',
      '### 3. Authoritative Inputs (Unmodified)',
      ...operandLines,
      '',
      '### 4. Simulated Verification Results & Coverage Limitations',
      `- **Verification Scope:** \`${proposal.dry_run_verification.verification_scope.scope_kind}\` (in-memory Statistics subset only — **not** a native Studio repository build or published canon resolution).`,
      `- **Invariant Transition:** \`${proposal.dry_run_verification.invariant_before}\` -> \`${proposal.dry_run_verification.invariant_after}\` (re-extracted raw value \`${proposal.dry_run_verification.reextracted_observed_raw}\`, exact operand signature matched).`,
      `- **Simulated Lifecycle Transition:** \`${proposal.dry_run_verification.simulated_lifecycle_transition}\``,
      `- **Byte Isolation:** raw prefix & suffix bytes preserved identically; new verified contradictions = \`0\`; new extraction failure identities = \`0\`; new QA/composition failures = \`0\`; second-pass idempotency proposals = \`0\`.`,
      `- **Not Executed Here:** ${proposal.dry_run_verification.verification_scope.not_executed_checks.join(', ')}.`,
      '',
      '### 5. Source Provenance',
      `- **Trusted Statistics Main SHA:** \`${trusted_statistics_main_sha}\``,
      `- **Studio Base Commit SHA:** \`${proposal.target_commit_sha}\` (original blob \`${proposal.expected_original_blob_sha}\`, patched blob \`${proposal.dry_run_verification.simulated_overlay_blob_sha}\`)`,
      `- **Remodeling Pinned Commit SHA:** \`${remodeling_commit_sha}\``,
      '',
      '### 6. Required Creator Review & Post-Change Verification',
      ...proposal.validation_plan.map((v) => `- ${v}`),
      '- Creator confirms that the ratified inputs are intended and approves merging this draft PR.',
      '',
      `<!-- STATISTICS_WRITE_BACK_META ${metaJson} -->`,
    ].join('\n'),
    12000,
  );
}

/**
 * Independently verify the manifest-protected published `patch-proposals.json` artifact bytes
 * (never trusts a public JSON response solely because it parses!).
 */
function verifyPublishedPatchArtifact(
  pub: PublishedArtifactProvenanceInput,
): { ok: true; manifestSha256: string; artifact: PatchProposalArtifact } | { ok: false; detail: string } {
  if (!pub.manifest_bytes || !pub.patch_proposals_bytes) {
    return { ok: false, detail: 'Missing manifest.json or patch-proposals.json raw bytes for provenance verification.' };
  }
  const manifestSha256 = sha256Hex(pub.manifest_bytes);
  let manifestObj: Record<string, unknown>;
  try {
    manifestObj = JSON.parse(strictUtf8Decoder.decode(pub.manifest_bytes)) as Record<string, unknown>;
  } catch {
    return { ok: false, detail: 'Published manifest.json is not valid UTF-8 JSON.' };
  }

  // Locate patch-proposals.json SHA-256 inside manifest.files
  const files = Array.isArray(manifestObj.files) ? (manifestObj.files as Array<Record<string, unknown>>) : [];
  const listed = files.find((f) => f && f.path === 'patch-proposals.json');
  const expectedSha = pub.manifest_expected_patch_proposals_sha256
    ?? (typeof listed?.sha256 === 'string' ? listed.sha256 : null);
  if (!expectedSha || !/^[0-9a-f]{64}$/.test(expectedSha)) {
    return { ok: false, detail: 'Published manifest.json does not declare a valid SHA-256 checksum for patch-proposals.json.' };
  }
  const actualSha = sha256Hex(pub.patch_proposals_bytes);
  if (actualSha !== expectedSha) {
    return {
      ok: false,
      detail: `Manifest checksum mismatch for patch-proposals.json: expected ${expectedSha.slice(0, 16)}, actual ${actualSha.slice(0, 16)}.`,
    };
  }

  let parsed: PatchProposalArtifact;
  try {
    parsed = JSON.parse(strictUtf8Decoder.decode(pub.patch_proposals_bytes)) as PatchProposalArtifact;
  } catch {
    return { ok: false, detail: 'Published patch-proposals.json is not valid UTF-8 JSON.' };
  }

  // Independently recompute semantic_digest over canonical core (catches any forged/modified proposal fields!)
  if (parsed.schema_version !== 'reltroner-statistics-patch-proposals.v1' || typeof parsed.semantic_digest !== 'string') {
    return { ok: false, detail: 'Published patch-proposals.json has invalid schema_version or missing semantic_digest.' };
  }
  const { generated_at: _ga, semantic_digest: claimedDigest, ...core } = parsed;
  const recomputedDigest = sha256Hex(canonicalJson(core));
  if (recomputedDigest !== claimedDigest) {
    return {
      ok: false,
      detail: `Published patch-proposals.json semantic_digest mismatch (claimed ${claimedDigest.slice(0, 16)}, recomputed ${recomputedDigest.slice(0, 16)}); rejecting tampered/forged artifact.`,
    };
  }

  // Verify summary counts match arrays
  if (
    !parsed.summary
    || !Array.isArray(parsed.proposals)
    || !Array.isArray(parsed.rejected_candidates)
    || parsed.summary.verified_proposals !== parsed.proposals.length
    || parsed.summary.rejected_candidates !== parsed.rejected_candidates.length
  ) {
    return { ok: false, detail: 'Published patch-proposals.json summary counts disagree with proposal arrays.' };
  }

  return { ok: true, manifestSha256, artifact: parsed };
}

function finalizeReceipt(params: {
  run_id: string;
  executed_at: string;
  disposition: WriteBackDisposition;
  activation: WriteBackActivationStatus;
  provenance: WriteBackProvenanceRecord;
  governance_preflight?: WriteBackGovernancePreflightReport | null;
  token_provider_invoked?: boolean;
  plan?: WriteBackExecutionPlan | null;
  candidate?: {
    proposal_id: string | null;
    issue_id: string | null;
    evidence_revision: string | null;
    semantic_correction_id: string | null;
    target_repository: string | null;
    target_path: string | null;
    expected_original_blob_sha: string | null;
    expected_patched_blob_sha: string | null;
  } | null;
  remote_action?: Partial<WriteBackRemoteActionRecord>;
  prs_created_this_run?: number;
  observed_open_bot_prs_global?: number | null;
  open_bot_pr_discovery_complete?: boolean | null;
  open_bot_pr_numbers?: number[];
  reason: string;
  extra_limitations?: string[];
}): WriteBackExecutionReceipt {
  const remote_action: WriteBackRemoteActionRecord = {
    attempted: params.remote_action?.attempted ?? false,
    branch_name: params.remote_action?.branch_name ?? null,
    branch_created: params.remote_action?.branch_created ?? false,
    commit_sha: params.remote_action?.commit_sha ?? null,
    pr_number: params.remote_action?.pr_number ?? null,
    pr_url: params.remote_action?.pr_url ?? null,
    pr_draft: params.remote_action?.pr_draft ?? null,
    existing_pr_number: params.remote_action?.existing_pr_number ?? null,
    existing_pr_url: params.remote_action?.existing_pr_url ?? null,
    existing_pr_status: params.remote_action?.existing_pr_status ?? null,
    reconciliation_performed: params.remote_action?.reconciliation_performed ?? false,
  };

  const baseLimitations = [
    'Phase E.2 controlled write-back targets Reltroner/reltroner-studio generated country profile fields only; Reltroner/reltroner-studio-remodeling remains read-only.',
    'Write-back never writes directly to main, never force-pushes, never auto-merges, never auto-closes/overwrites existing PRs, and never ratifies canon; explicit creator review is always mandatory.',
    'At most 1 draft pull request may be created per authorized execution and at most 1 authentic Statistics-owned correction PR may remain open globally in Reltroner/reltroner-studio (WB-G07, WB-G09).',
    ...(params.extra_limitations ?? []),
  ];

  const core = {
    schema_version: WRITE_BACK_RECEIPT_SCHEMA,
    policy_version: WRITE_BACK_POLICY_VERSION,
    run_id: params.run_id,
    disposition: params.disposition,
    activation: params.activation,
    provenance: params.provenance,
    ...(params.governance_preflight ? { governance_preflight: params.governance_preflight } : {}),
    plan_digest: params.plan?.plan_digest ?? null,
    token_provider_invoked: params.token_provider_invoked ?? false,
    evaluated_proposal_id: params.plan?.proposal_id ?? params.candidate?.proposal_id ?? null,
    issue_id: params.plan?.issue_id ?? params.candidate?.issue_id ?? null,
    evidence_revision: params.plan?.evidence_revision ?? params.candidate?.evidence_revision ?? null,
    semantic_correction_id: params.plan?.semantic_correction_id ?? params.candidate?.semantic_correction_id ?? null,
    target_repository: params.plan?.target_repository ?? params.candidate?.target_repository ?? null,
    target_path: params.plan?.target_path ?? params.candidate?.target_path ?? null,
    expected_original_blob_sha: params.plan?.expected_original_blob_sha ?? params.candidate?.expected_original_blob_sha ?? null,
    expected_patched_blob_sha: params.plan?.expected_patched_blob_sha ?? params.candidate?.expected_patched_blob_sha ?? null,
    remote_action,
    limits: {
      max_prs_per_run: 1 as const,
      prs_created_this_run: params.prs_created_this_run ?? 0,
      max_open_bot_prs_global: 1 as const,
      observed_open_bot_prs_global: params.observed_open_bot_prs_global ?? null,
      open_bot_pr_discovery_complete: params.open_bot_pr_discovery_complete ?? null,
      open_bot_pr_numbers: [...(params.open_bot_pr_numbers ?? [])],
    },
    reason: sanitizeDiagnosticText(params.reason, 1200),
    limitations: baseLimitations,
  };

  return {
    ...core,
    executed_at: params.executed_at,
    semantic_digest: sha256Hex(canonicalJson(core)),
  };
}

type BotPrMatchResult =
  | { kind: 'AUTHENTIC_BOT_PR'; pr: ExistingPullRequestSummary; status: 'OPEN_CURRENT' | 'OPEN_STALE' }
  | { kind: 'NON_BOT_BRANCH_COLLISION'; pr: ExistingPullRequestSummary }
  | null;

function findMatchingBotPr(
  openPrs: ExistingPullRequestSummary[],
  plan: WriteBackExecutionPlan,
  expectedBotActorLogin: string | null,
): BotPrMatchResult {
  // First pass: check genuine bot-owned PRs only (WB-G07: never trust branch prefix or mutable PR body alone!)
  for (const pr of openPrs) {
    if (!isAuthenticBotOwnedPr(pr, expectedBotActorLogin)) continue;
    const meta = parseBotPrMetadata(pr.body);
    const sameSemanticId = meta?.semantic_correction_id === plan.semantic_correction_id;
    const sameBranch = pr.head_ref === plan.bot_branch_name;
    const sameIssueAndLocator =
      meta?.issue_id === plan.issue_id
      && meta?.target_path === plan.target_path
      && meta?.field_locator === plan.field_locator;

    if (!sameSemanticId && !sameBranch && !sameIssueAndLocator) continue;

    const isCurrent =
      meta?.expected_base_commit_sha === plan.expected_base_commit_sha
      && meta?.expected_original_blob_sha === plan.expected_original_blob_sha
      && meta?.expected_patched_blob_sha === plan.expected_patched_blob_sha;
    return { kind: 'AUTHENTIC_BOT_PR', pr, status: isCurrent ? 'OPEN_CURRENT' : 'OPEN_STALE' };
  }
  // Second pass: detect if an unverified / human PR in the authorized repo occupies the exact target bot branch name
  // so we never collide with or treat a non-bot PR as bot-owned.
  for (const pr of openPrs) {
    if (
      pr.head_repo_full_name === WRITE_BACK_GOVERNANCE_POLICY.authorized_repository
      && pr.head_ref === plan.bot_branch_name
      && !isAuthenticBotOwnedPr(pr, expectedBotActorLogin)
    ) {
      return { kind: 'NON_BOT_BRANCH_COLLISION', pr };
    }
  }
  return null;
}

/**
 * Execute the full controlled Phase E.2 write-back pipeline and emit a schema-validated receipt.
 */
export async function executeControlledWriteBack(
  input: ExecuteControlledWriteBackInput,
): Promise<{ receipt: WriteBackExecutionReceipt; plan: WriteBackExecutionPlan | null }> {
  const activation = evaluateWriteBackActivation(input.write_back_enabled_raw);
  const provenance: WriteBackProvenanceRecord = {
    trusted_statistics_main_sha: input.workflow.trusted_statistics_main_sha,
    published_statistics_commit_sha: input.workflow.published_statistics_commit_sha,
    artifact_provenance_verified: false,
    manifest_sha256: null,
    patch_proposals_digest: null,
    current_studio_main_sha: input.current_production_snapshot?.identity.commit_sha ?? null,
    current_remodeling_main_sha: input.current_remodeling_snapshot?.identity.commit_sha ?? null,
  };

  // Gate 1: Default-disabled activation check (completely ignores STATISTICS_AUTO_PUBLISH_ENABLED)
  if (!activation.enabled) {
    return {
      plan: null,
      receipt: finalizeReceipt({
        run_id: input.run_id,
        executed_at: input.executed_at,
        disposition: 'WRITE_BACK_DISABLED',
        activation,
        provenance,
        reason: activation.reason,
      }),
    };
  }

  // Gate 2: Trusted workflow boundary (§10) — trusted main code only, no untrusted PR artifacts or arbitrary dispatch payloads!
  const allowedEvents = new Set(['workflow_dispatch', 'schedule', 'push']);
  if (!allowedEvents.has(input.workflow.event_name)) {
    return {
      plan: null,
      receipt: finalizeReceipt({
        run_id: input.run_id,
        executed_at: input.executed_at,
        disposition: 'POLICY_REJECTED',
        activation,
        provenance,
        reason: `Trigger event "${input.workflow.event_name}" is not authorized for privileged write-back (PR/arbitrary repository_dispatch triggers are prohibited).`,
      }),
    };
  }
  const dispatchViolation = hasUntrustedDispatchInstructions(input.workflow.event_payload);
  if (dispatchViolation) {
    return {
      plan: null,
      receipt: finalizeReceipt({
        run_id: input.run_id,
        executed_at: input.executed_at,
        disposition: 'POLICY_REJECTED',
        activation,
        provenance,
        reason: `Rejected untrusted event payload (${dispatchViolation}); write-back never executes arbitrary payload instructions.`,
      }),
    };
  }
  if (input.workflow.git_ref !== 'refs/heads/main') {
    return {
      plan: null,
      receipt: finalizeReceipt({
        run_id: input.run_id,
        executed_at: input.executed_at,
        disposition: 'POLICY_REJECTED',
        activation,
        provenance,
        reason: `Write-back requires trusted refs/heads/main execution; received "${input.workflow.git_ref}".`,
      }),
    };
  }
  if (input.workflow.artifact_source !== 'VERIFIED_MAIN_PRODUCTION') {
    return {
      plan: null,
      receipt: finalizeReceipt({
        run_id: input.run_id,
        executed_at: input.executed_at,
        disposition: 'POLICY_REJECTED',
        activation,
        provenance,
        reason: `Artifact provenance source "${input.workflow.artifact_source}" is not VERIFIED_MAIN_PRODUCTION; untrusted PR/local build artifacts are rejected.`,
      }),
    };
  }
  if (
    !input.workflow.trusted_statistics_main_sha
    || !SHA_RE.test(input.workflow.trusted_statistics_main_sha)
    || !input.workflow.published_statistics_commit_sha
    || !SHA_RE.test(input.workflow.published_statistics_commit_sha)
    || input.workflow.trusted_statistics_main_sha !== input.workflow.published_statistics_commit_sha
  ) {
    return {
      plan: null,
      receipt: finalizeReceipt({
        run_id: input.run_id,
        executed_at: input.executed_at,
        disposition: 'PROPOSAL_STALE',
        activation,
        provenance,
        reason: 'Published Statistics commit SHA does not match trusted Statistics main SHA; refusing write-back until production converges.',
      }),
    };
  }

  // Gate 3: Manifest-protected artifact provenance & tamper check (§12)
  const artCheck = verifyPublishedPatchArtifact(input.published_artifacts);
  if (!artCheck.ok) {
    return {
      plan: null,
      receipt: finalizeReceipt({
        run_id: input.run_id,
        executed_at: input.executed_at,
        disposition: 'VERIFICATION_FAILED',
        activation,
        provenance,
        reason: artCheck.detail,
      }),
    };
  }
  provenance.artifact_provenance_verified = true;
  provenance.manifest_sha256 = artCheck.manifestSha256;
  provenance.patch_proposals_digest = artCheck.artifact.semantic_digest;

  // Gate 4: Zero eligible proposals is a valid no-op (§15)
  if (artCheck.artifact.proposals.length === 0) {
    return {
      plan: null,
      receipt: finalizeReceipt({
        run_id: input.run_id,
        executed_at: input.executed_at,
        disposition: 'NO_ELIGIBLE_PROPOSALS',
        activation,
        provenance,
        reason: 'Verified published patch-proposals.json contains 0 eligible deterministic proposals; clean no-op with zero source writes.',
      }),
    };
  }

  // Deterministically select the first proposal under bounded per-run limit (max_prs_per_run = 1)
  const sortedProposals = [...artCheck.artifact.proposals].sort((a, b) =>
    codeUnitCompare(`${a.issue_id}|${a.proposal_id}`, `${b.issue_id}|${b.proposal_id}`),
  );
  const publishedProposal = sortedProposals[0]!;
  const candidateMeta = {
    proposal_id: publishedProposal.proposal_id,
    issue_id: publishedProposal.issue_id,
    evidence_revision: publishedProposal.evidence_revision,
    semantic_correction_id: computeSemanticCorrectionId({
      target_repository: publishedProposal.target_repository,
      target_path: publishedProposal.target_path,
      field_locator: publishedProposal.field_locator,
      applicable_rule: publishedProposal.applicable_rule,
      original_value_raw: publishedProposal.original_value.raw_text,
      replacement_value_raw: publishedProposal.replacement_value.raw_text,
    }),
    target_repository: publishedProposal.target_repository,
    target_path: publishedProposal.target_path,
    expected_original_blob_sha: publishedProposal.expected_original_blob_sha,
    expected_patched_blob_sha: publishedProposal.dry_run_verification?.simulated_overlay_blob_sha ?? null,
  };

  // Gate 5: Strict Governance Policy Check (§8)
  if ((publishedProposal.target_repository as string) !== WRITE_BACK_GOVERNANCE_POLICY.authorized_repository) {
    return {
      plan: null,
      receipt: finalizeReceipt({
        run_id: input.run_id,
        executed_at: input.executed_at,
        disposition: 'POLICY_REJECTED',
        activation,
        provenance,
        candidate: candidateMeta,
        reason: `Target repository "${publishedProposal.target_repository}" is not authorized (only ${WRITE_BACK_GOVERNANCE_POLICY.authorized_repository} is permitted).`,
      }),
    };
  }
  if (!AUTHORIZED_STUDIO_PROFILE_PATH_RE.test(publishedProposal.target_path) || publishedProposal.target_path.includes('..')) {
    return {
      plan: null,
      receipt: finalizeReceipt({
        run_id: input.run_id,
        executed_at: input.executed_at,
        disposition: 'POLICY_REJECTED',
        activation,
        provenance,
        candidate: candidateMeta,
        reason: `Target path "${publishedProposal.target_path}" is outside authorized generated country profile scope (content/factions/*.md).`,
      }),
    };
  }
  if (!(SUPPORTED_PATCH_RULE_IDS as readonly string[]).includes(publishedProposal.patch_rule_id)) {
    return {
      plan: null,
      receipt: finalizeReceipt({
        run_id: input.run_id,
        executed_at: input.executed_at,
        disposition: 'POLICY_REJECTED',
        activation,
        provenance,
        candidate: candidateMeta,
        reason: `Patch rule "${publishedProposal.patch_rule_id}" is not in the authorized Phase E.2 generated-field allowlist.`,
      }),
    };
  }

  // Gate 6: Current Studio & Remodeling source freshness check (§12)
  const production = input.current_production_snapshot;
  const remodeling = input.current_remodeling_snapshot;
  if (!production || !remodeling) {
    return {
      plan: null,
      receipt: finalizeReceipt({
        run_id: input.run_id,
        executed_at: input.executed_at,
        disposition: 'VERIFICATION_FAILED',
        activation,
        provenance,
        candidate: candidateMeta,
        reason: 'Current pinned Studio and Remodeling read-only snapshots are required for independent patch regeneration.',
      }),
    };
  }

  if (publishedProposal.target_commit_sha !== production.identity.commit_sha) {
    return {
      plan: null,
      receipt: finalizeReceipt({
        run_id: input.run_id,
        executed_at: input.executed_at,
        disposition: 'PROPOSAL_STALE',
        activation,
        provenance,
        candidate: candidateMeta,
        reason: `Proposal targets Studio commit ${publishedProposal.target_commit_sha.slice(0, 12)}, but current Studio main is ${production.identity.commit_sha.slice(0, 12)}; refusing stale application without silent rebasing.`,
      }),
    };
  }
  if (
    publishedProposal.generator_contract.owner_repository === 'Reltroner/reltroner-studio-remodeling'
    && publishedProposal.generator_contract.owner_commit_sha !== remodeling.identity.commit_sha
  ) {
    return {
      plan: null,
      receipt: finalizeReceipt({
        run_id: input.run_id,
        executed_at: input.executed_at,
        disposition: 'PROPOSAL_STALE',
        activation,
        provenance,
        candidate: candidateMeta,
        reason: `Proposal generator contract references Remodeling commit ${publishedProposal.generator_contract.owner_commit_sha.slice(0, 12)}, but current Remodeling main is ${remodeling.identity.commit_sha.slice(0, 12)}.`,
      }),
    };
  }

  const currentTargetEntry = production.entries.get(publishedProposal.target_path);
  if (!currentTargetEntry || currentTargetEntry.type !== 'blob' || currentTargetEntry.sha !== publishedProposal.expected_original_blob_sha) {
    return {
      plan: null,
      receipt: finalizeReceipt({
        run_id: input.run_id,
        executed_at: input.executed_at,
        disposition: 'PROPOSAL_STALE',
        activation,
        provenance,
        candidate: candidateMeta,
        reason: `Target blob SHA for ${publishedProposal.target_path} changed (expected ${publishedProposal.expected_original_blob_sha.slice(0, 12)}, current ${currentTargetEntry?.sha.slice(0, 12) ?? 'missing'}).`,
      }),
    };
  }

  // Gate 7: Independently regenerate and round-trip verify from current pinned authoritative inputs (§10, §12)!
  // NEVER trust published patch-proposals.json alone!
  let regenArtifact: PatchProposalArtifact;
  try {
    const generatedAt = input.executed_at;
    const nccmEntry = production.entries.get(NCCM_DATASET_PATH);
    const nccmProdDoc = nccmEntry ? JSON.parse(strictUtf8Decoder.decode(await production.readBlob(nccmEntry.sha))) : null;
    const remNccmEntry = remodeling.entries.get(NCCM_DATASET_PATH);
    const nccmRemDoc = remNccmEntry ? JSON.parse(strictUtf8Decoder.decode(await remodeling.readBlob(remNccmEntry.sha))) : null;
    const qaProd = runQa(nccmProdDoc, 'PRODUCTION_MAIN');
    const qaRem = runQa(nccmRemDoc, 'REMODELING_MAIN');
    const composition = await buildComposition(production, remodeling);

    let audit: Audit;
    let creative: CreativeArtifact;
    let graph: KnowledgeGraph;
    let lifecycle: FindingLifecycleArtifact | null;
    if (input.precomputed_current) {
      audit = input.precomputed_current.audit;
      creative = input.precomputed_current.creative;
      graph = input.precomputed_current.graph;
      lifecycle = input.precomputed_current.lifecycle;
    } else {
      audit = await compareSources(production, remodeling, {
        deployment: { status: 'DEPLOYMENT_UNVERIFIED', deployed_sha: null, evidence: [], summary: 'Read-only write-back verification' },
        generatedAt,
      });
      const stats = await extractStatistics(production, remodeling);
      graph = await buildKnowledgeGraph({ audit, stats, qa: qaProd, production, remodeling });
      creative = await buildCreativeIntelligenceArtifact({
        production,
        remodeling,
        audit,
        stats,
        qaProduction: qaProd,
        qaRemodeling: qaRem,
        graph,
        generatedAt,
      });
      lifecycle = null;
    }

    const remediation = buildRemediationEvidenceArtifact({ creative, graph, lifecycle, generated_at: generatedAt });
    regenArtifact = await generateVerifiedDryRunPatchProposals({
      production,
      remodeling,
      audit,
      creative,
      remediation,
      lifecycle,
      qaRemodeling: qaRem,
      qaProduction: qaProd,
      composition,
      generated_at: generatedAt,
    });
  } catch (err) {
    return {
      plan: null,
      receipt: finalizeReceipt({
        run_id: input.run_id,
        executed_at: input.executed_at,
        disposition: 'VERIFICATION_FAILED',
        activation,
        provenance,
        candidate: candidateMeta,
        reason: `Independent regeneration failed on current snapshots: ${err instanceof Error ? err.message : String(err)}`,
      }),
    };
  }

  const regenMatch = regenArtifact.proposals.find(
    (p) =>
      p.issue_id === publishedProposal.issue_id
      && p.evidence_revision === publishedProposal.evidence_revision
      && p.target_path === publishedProposal.target_path
      && p.field_locator === publishedProposal.field_locator
      && p.applicable_rule === publishedProposal.applicable_rule
      && p.expected_original_blob_sha === publishedProposal.expected_original_blob_sha
      && p.original_value.raw_text === publishedProposal.original_value.raw_text
      && p.replacement_value.raw_text === publishedProposal.replacement_value.raw_text
      && p.generator_contract.generator_blob_sha === publishedProposal.generator_contract.generator_blob_sha
      && p.dry_run_verification.simulated_overlay_blob_sha === publishedProposal.dry_run_verification.simulated_overlay_blob_sha,
  );
  if (!regenMatch) {
    const rejDetail = regenArtifact.rejected_candidates.find((r) => r.issue_id === publishedProposal.issue_id);
    const isStaleContract = rejDetail?.reason_code === 'GENERATOR_CONTRACT_INCOMPATIBLE'
      || rejDetail?.reason_code === 'UNVERIFIED_GENERATED_FIELD_AUTHORITY'
      || rejDetail?.reason_code === 'STALE_SOURCE_OR_BLOB'
      || rejDetail?.reason_code === 'STALE_EVIDENCE_REVISION';
    return {
      plan: null,
      receipt: finalizeReceipt({
        run_id: input.run_id,
        executed_at: input.executed_at,
        disposition: isStaleContract ? 'PROPOSAL_STALE' : 'VERIFICATION_FAILED',
        activation,
        provenance,
        candidate: candidateMeta,
        reason: rejDetail
          ? `Independent regeneration rejected candidate (${rejDetail.reason_code}): ${rejDetail.detail}`
          : `Independent regeneration did not reproduce an exact verified match for proposal ${publishedProposal.proposal_id} (${publishedProposal.issue_id}).`,
      }),
    };
  }

  // Compute exact replacement bytes and verify SHA-1 matches regenerated overlay blob SHA
  const bytesRes = await computeExactReplacementBytes(production, regenMatch);
  if (!bytesRes.ok) {
    return {
      plan: null,
      receipt: finalizeReceipt({
        run_id: input.run_id,
        executed_at: input.executed_at,
        disposition: 'VERIFICATION_FAILED',
        activation,
        provenance,
        candidate: candidateMeta,
        reason: bytesRes.detail,
      }),
    };
  }
  const replacementBytes = bytesRes.patchedBytes;
  const replacementBytesSha256 = sha256Hex(replacementBytes);
  const semanticCorrectionId = candidateMeta.semantic_correction_id;
  const botBranchName = buildBotBranchName(regenMatch.issue_id, semanticCorrectionId);
  const planId = `WBP-${sha256Hex(`${regenMatch.proposal_id}|${semanticCorrectionId}|${production.identity.commit_sha}`).slice(0, 12).toUpperCase()}`;

  // Phase C: Canonical execution-plan construction with deterministic plan_digest
  const planCore: Omit<WriteBackExecutionPlan, 'plan_digest' | 'pr_body'> = {
    plan_id: planId,
    proposal_id: regenMatch.proposal_id,
    issue_id: regenMatch.issue_id,
    evidence_revision: regenMatch.evidence_revision,
    semantic_correction_id: semanticCorrectionId,
    target_repository: 'Reltroner/reltroner-studio',
    base_branch: 'main',
    expected_base_commit_sha: production.identity.commit_sha,
    target_path: regenMatch.target_path,
    expected_original_blob_sha: regenMatch.expected_original_blob_sha,
    expected_patched_blob_sha: regenMatch.dry_run_verification.simulated_overlay_blob_sha,
    replacement_bytes_sha256: replacementBytesSha256,
    patch_rule_id: regenMatch.patch_rule_id,
    applicable_rule: regenMatch.applicable_rule,
    field_locator: regenMatch.field_locator,
    original_value_raw: regenMatch.original_value.raw_text,
    replacement_value_raw: regenMatch.replacement_value.raw_text,
    generator_contract: regenMatch.generator_contract,
    bot_branch_name: botBranchName,
    commit_message: `fix(generated-canon): update derived field in ${regenMatch.target_path} (${regenMatch.proposal_id})`,
    pr_title: `[Draft] Generated field sync (${regenMatch.patch_rule_id}): ${regenMatch.target_path} (${regenMatch.original_value.raw_text} -> ${regenMatch.replacement_value.raw_text})`,
    draft: true,
    auto_merge: false,
    direct_main_write: false,
    required_post_change_verification: [...regenMatch.validation_plan],
  };
  const planDigest = computeWriteBackPlanDigest(planCore);
  const executionPlan: WriteBackExecutionPlan = {
    ...planCore,
    plan_digest: planDigest,
    pr_body: buildDraftPrBody({
      proposal: regenMatch,
      plan_digest: planDigest,
      semantic_correction_id: semanticCorrectionId,
      trusted_statistics_main_sha: input.workflow.trusted_statistics_main_sha,
      remodeling_commit_sha: remodeling.identity.commit_sha,
      replacement_bytes_sha256: replacementBytesSha256,
    }),
  };

  // Phase D & E: Exact plan-digest verification and fail-closed 15-point governance preflight BEFORE credential acquisition!
  const preCredentialPreflight = evaluateWriteBackGovernancePreflight({
    activation,
    workflow: input.workflow,
    provenance,
    plan: executionPlan,
    expected_plan_digest: input.expected_plan_digest,
    governance_evidence: input.governance_evidence,
    token_grant: null,
    executed_at: input.executed_at,
    verify_only: input.verify_only,
  });

  // If verify_only mode requested, stop strictly before Phase F (ZERO token acquisition or privileged writes)!
  if (input.verify_only) {
    const digestCheck = preCredentialPreflight.checks.find((c) => c.id === 'exact_approved_execution_plan_digest');
    if (digestCheck?.status === 'FAIL') {
      return {
        plan: executionPlan,
        receipt: finalizeReceipt({
          run_id: input.run_id,
          executed_at: input.executed_at,
          disposition: 'VERIFICATION_FAILED',
          activation,
          provenance,
          governance_preflight: preCredentialPreflight,
          token_provider_invoked: false,
          plan: executionPlan,
          reason: digestCheck.detail,
        }),
      };
    }
    return {
      plan: executionPlan,
      receipt: finalizeReceipt({
        run_id: input.run_id,
        executed_at: input.executed_at,
        disposition: 'CREDENTIAL_UNAVAILABLE',
        activation,
        provenance,
        governance_preflight: preCredentialPreflight,
        token_provider_invoked: false,
        plan: executionPlan,
        reason: `Credential-free verification succeeded (plan_digest=${executionPlan.plan_digest.slice(0, 16)}); privileged token acquisition and submission skipped in verify-only mode.`,
      }),
    };
  }

  // Phase D hard gate: mismatched expected_plan_digest rejects BEFORE Phase F credential acquisition!
  const planDigestCheck = preCredentialPreflight.checks.find((c) => c.id === 'exact_approved_execution_plan_digest');
  if (planDigestCheck?.status === 'FAIL') {
    return {
      plan: executionPlan,
      receipt: finalizeReceipt({
        run_id: input.run_id,
        executed_at: input.executed_at,
        disposition: 'VERIFICATION_FAILED',
        activation,
        provenance,
        governance_preflight: preCredentialPreflight,
        token_provider_invoked: false,
        plan: executionPlan,
        reason: planDigestCheck.detail,
      }),
    };
  }

  // Phase E hard gate: ALL 13 pre-credential governance checks (everything except post-mint App grant checks 11 & 12)
  // MUST PASS before Phase F may even request a short-lived installation token!
  const postMintOnlyIds = new Set<WriteBackPreflightCheckId>([
    'approved_github_app_installation_identity',
    'repository_limited_token_scope',
  ]);
  const preCredentialBlockers = preCredentialPreflight.checks.filter(
    (c) => !postMintOnlyIds.has(c.id) && c.status !== 'PASS',
  );
  if (preCredentialBlockers.length > 0) {
    return {
      plan: executionPlan,
      receipt: finalizeReceipt({
        run_id: input.run_id,
        executed_at: input.executed_at,
        disposition: 'POLICY_REJECTED',
        activation,
        provenance,
        governance_preflight: preCredentialPreflight,
        token_provider_invoked: false,
        plan: executionPlan,
        reason: `Fail-closed RS-WB-GOV-001 governance preflight blocked privileged execution before token acquisition: ${preCredentialBlockers.map((c) => `${c.id}=${c.status}`).join(', ')}.`,
      }),
    };
  }

  // Phase F: Separately authorized short-lived GitHub App installation token acquisition (WB-G03)
  if (!input.token_provider) {
    if (!input.write_adapter) {
      return {
        plan: executionPlan,
        receipt: finalizeReceipt({
          run_id: input.run_id,
          executed_at: input.executed_at,
          disposition: 'CREDENTIAL_UNAVAILABLE',
          activation,
          provenance,
          governance_preflight: preCredentialPreflight,
          token_provider_invoked: false,
          plan: executionPlan,
          reason: 'Verified execution plan and pre-credential governance checks passed, but no least-privilege GitHub App token provider is provisioned; zero writes attempted.',
        }),
      };
    }
    return {
      plan: executionPlan,
      receipt: finalizeReceipt({
        run_id: input.run_id,
        executed_at: input.executed_at,
        disposition: 'POLICY_REJECTED',
        activation,
        provenance,
        governance_preflight: preCredentialPreflight,
        token_provider_invoked: false,
        plan: executionPlan,
        reason: 'Refusing privileged write-back without a GitHub App token provider verifying installation identity and repository-limited token scope (WB-G03).',
      }),
    };
  }

  if (!input.governance_evidence?.approved_app_id || !input.governance_evidence?.approved_installation_id) {
    return {
      plan: executionPlan,
      receipt: finalizeReceipt({
        run_id: input.run_id,
        executed_at: input.executed_at,
        disposition: 'POLICY_REJECTED',
        activation,
        provenance,
        governance_preflight: preCredentialPreflight,
        token_provider_invoked: false,
        plan: executionPlan,
        reason: 'Owner-approved GitHub App ID and installation ID are not configured; refusing to request a privileged token (WB-G03).',
      }),
    };
  }

  let tokenGrant: WriteBackTokenGrant | null;
  try {
    tokenGrant = await input.token_provider.acquireInstallationToken({
      target_repository: executionPlan.target_repository,
      plan_digest: executionPlan.plan_digest,
      run_id: input.run_id,
    });
  } catch (err) {
    return {
      plan: executionPlan,
      receipt: finalizeReceipt({
        run_id: input.run_id,
        executed_at: input.executed_at,
        disposition: 'CREDENTIAL_UNAVAILABLE',
        activation,
        provenance,
        governance_preflight: preCredentialPreflight,
        token_provider_invoked: true,
        plan: executionPlan,
        reason: `Short-lived GitHub App token acquisition failed: ${err instanceof Error ? err.message : String(err)}`,
      }),
    };
  }

  if (!tokenGrant) {
    return {
      plan: executionPlan,
      receipt: finalizeReceipt({
        run_id: input.run_id,
        executed_at: input.executed_at,
        disposition: 'CREDENTIAL_UNAVAILABLE',
        activation,
        provenance,
        governance_preflight: preCredentialPreflight,
        token_provider_invoked: true,
        plan: executionPlan,
        reason: 'GitHub App token provider returned no installation token; zero writes attempted.',
      }),
    };
  }

  // Finalize all 15 preflight checks with the acquired short-lived token grant (checks 11 & 12!)
  const governancePreflight = evaluateWriteBackGovernancePreflight({
    activation,
    workflow: input.workflow,
    provenance,
    plan: executionPlan,
    expected_plan_digest: input.expected_plan_digest,
    governance_evidence: input.governance_evidence,
    token_grant: tokenGrant,
    executed_at: input.executed_at,
    verify_only: false,
  });

  if (!governancePreflight.all_required_passed) {
    return {
      plan: executionPlan,
      receipt: finalizeReceipt({
        run_id: input.run_id,
        executed_at: input.executed_at,
        disposition: 'POLICY_REJECTED',
        activation,
        provenance,
        governance_preflight: governancePreflight,
        token_provider_invoked: true,
        plan: executionPlan,
        reason: `Acquired GitHub App token failed RS-WB-GOV-001 scope/identity verification (${governancePreflight.blocking_check_ids.join(', ')}); zero source writes executed.`,
      }),
    };
  }

  const adapter = input.adapter_factory ? input.adapter_factory(tokenGrant) : input.write_adapter;
  if (!adapter) {
    return {
      plan: executionPlan,
      receipt: finalizeReceipt({
        run_id: input.run_id,
        executed_at: input.executed_at,
        disposition: 'CREDENTIAL_UNAVAILABLE',
        activation,
        provenance,
        governance_preflight: governancePreflight,
        token_provider_invoked: true,
        plan: executionPlan,
        reason: 'No privileged GitHub write adapter bound to verified installation token; zero writes attempted.',
      }),
    };
  }
  const verifiedBotActorLogin = tokenGrant.bot_actor_login;

  // Phase G: Bounded draft PR submission — Gate 9: Complete paginated PR discovery, authentic bot ownership & mandatory WB-G09 global cap
  let initialDiscovery: OpenPullRequestDiscoveryResult;
  try {
    initialDiscovery = await adapter.listOpenPullRequests(executionPlan.target_repository);
  } catch (err) {
    return {
      plan: executionPlan,
      receipt: finalizeReceipt({
        run_id: input.run_id,
        executed_at: input.executed_at,
        disposition: 'VERIFICATION_FAILED',
        activation,
        provenance,
        governance_preflight: governancePreflight,
        token_provider_invoked: true,
        open_bot_pr_discovery_complete: false,
        observed_open_bot_prs_global: null,
        plan: executionPlan,
        reason: `Failed to inspect existing open PRs on ${executionPlan.target_repository}: ${err instanceof Error ? err.message : String(err)}`,
      }),
    };
  }

  const verifiedDiscovery = verifyOpenPrDiscoveryAndCountBotPrs(initialDiscovery, verifiedBotActorLogin);
  if (!verifiedDiscovery.ok) {
    return {
      plan: executionPlan,
      receipt: finalizeReceipt({
        run_id: input.run_id,
        executed_at: input.executed_at,
        disposition: 'VERIFICATION_FAILED',
        activation,
        provenance,
        governance_preflight: governancePreflight,
        token_provider_invoked: true,
        open_bot_pr_discovery_complete: false,
        observed_open_bot_prs_global: null,
        plan: executionPlan,
        reason: verifiedDiscovery.reason,
      }),
    };
  }

  const openPrs = verifiedDiscovery.pull_requests;
  const existingMatch = findMatchingBotPr(openPrs, executionPlan, verifiedBotActorLogin);
  if (existingMatch?.kind === 'NON_BOT_BRANCH_COLLISION') {
    return {
      plan: executionPlan,
      receipt: finalizeReceipt({
        run_id: input.run_id,
        executed_at: input.executed_at,
        disposition: 'PARTIAL_OPERATION_REQUIRES_REVIEW',
        activation,
        provenance,
        governance_preflight: governancePreflight,
        token_provider_invoked: true,
        open_bot_pr_discovery_complete: true,
        observed_open_bot_prs_global: verifiedDiscovery.observed_count,
        open_bot_pr_numbers: verifiedDiscovery.bot_pr_numbers,
        plan: executionPlan,
        remote_action: {
          attempted: false,
          branch_name: existingMatch.pr.head_ref,
          existing_pr_number: existingMatch.pr.number,
          existing_pr_url: existingMatch.pr.url,
          reconciliation_performed: true,
        },
        reason: `Open PR #${existingMatch.pr.number} occupies ${existingMatch.pr.head_ref} but failed authentic bot-actor ownership verification (author=${existingMatch.pr.author_login || 'unknown'}, type=${existingMatch.pr.author_type || 'Unknown'}); refusing to trust branch prefix alone or collide with non-bot PR.`,
      }),
    };
  }
  if (existingMatch?.kind === 'AUTHENTIC_BOT_PR') {
    return {
      plan: executionPlan,
      receipt: finalizeReceipt({
        run_id: input.run_id,
        executed_at: input.executed_at,
        disposition: 'DUPLICATE_PR_EXISTS',
        activation,
        provenance,
        governance_preflight: governancePreflight,
        token_provider_invoked: true,
        open_bot_pr_discovery_complete: true,
        observed_open_bot_prs_global: verifiedDiscovery.observed_count,
        open_bot_pr_numbers: verifiedDiscovery.bot_pr_numbers,
        plan: executionPlan,
        remote_action: {
          attempted: false,
          branch_name: existingMatch.pr.head_ref,
          existing_pr_number: existingMatch.pr.number,
          existing_pr_url: existingMatch.pr.url,
          existing_pr_status: existingMatch.status,
        },
        reason: existingMatch.status === 'OPEN_STALE'
          ? `Matching bot-owned PR #${existingMatch.pr.number} (${existingMatch.pr.head_ref}) already exists and is OPEN_STALE relative to current main; refusing to silently overwrite or rebase it.`
          : `Matching bot-owned PR #${existingMatch.pr.number} (${existingMatch.pr.head_ref}) is already open and current; no duplicate branch or PR created.`,
      }),
    };
  }

  // Mandatory owner-ratified WB-G09 global open bot PR cap (max_open_bot_prs_global = 1):
  // Counts ALL authentic open Statistics-owned correction PRs regardless of issue, country, rule, draft status, or staleness.
  if (verifiedDiscovery.observed_count >= WRITE_BACK_GOVERNANCE_POLICY.max_open_bot_prs_global) {
    const blockingPr = verifiedDiscovery.bot_prs[0]!;
    return {
      plan: executionPlan,
      receipt: finalizeReceipt({
        run_id: input.run_id,
        executed_at: input.executed_at,
        disposition: 'GLOBAL_OPEN_PR_LIMIT_REACHED',
        activation,
        provenance,
        governance_preflight: governancePreflight,
        token_provider_invoked: true,
        open_bot_pr_discovery_complete: true,
        observed_open_bot_prs_global: verifiedDiscovery.observed_count,
        open_bot_pr_numbers: verifiedDiscovery.bot_pr_numbers,
        plan: executionPlan,
        remote_action: {
          attempted: false,
          existing_pr_number: blockingPr.number,
          existing_pr_url: blockingPr.url,
        },
        reason: `Owner-ratified WB-G09 global cap max_open_bot_prs_global=${WRITE_BACK_GOVERNANCE_POLICY.max_open_bot_prs_global} reached (${verifiedDiscovery.observed_count} authentic open Statistics-owned PR(s): #${verifiedDiscovery.bot_pr_numbers.join(', #')}); prohibiting additional PR creation without closing or modifying existing PRs.`,
      }),
    };
  }

  // Gate 10: Immediate pre-write Studio main freshness check (§12)
  let liveMainBefore: { sha: string } | null;
  try {
    liveMainBefore = await adapter.getBranchHead(executionPlan.target_repository, 'main');
  } catch (err) {
    return {
      plan: executionPlan,
      receipt: finalizeReceipt({
        run_id: input.run_id,
        executed_at: input.executed_at,
        disposition: 'VERIFICATION_FAILED',
        activation,
        provenance,
        governance_preflight: governancePreflight,
        token_provider_invoked: true,
        open_bot_pr_discovery_complete: true,
        observed_open_bot_prs_global: verifiedDiscovery.observed_count,
        open_bot_pr_numbers: verifiedDiscovery.bot_pr_numbers,
        plan: executionPlan,
        reason: `Failed pre-write freshness check on ${executionPlan.target_repository}@main: ${err instanceof Error ? err.message : String(err)}`,
      }),
    };
  }
  if (!liveMainBefore || liveMainBefore.sha !== executionPlan.expected_base_commit_sha) {
    provenance.current_studio_main_sha = liveMainBefore?.sha ?? provenance.current_studio_main_sha;
    return {
      plan: executionPlan,
      receipt: finalizeReceipt({
        run_id: input.run_id,
        executed_at: input.executed_at,
        disposition: 'PROPOSAL_STALE',
        activation,
        provenance,
        governance_preflight: governancePreflight,
        token_provider_invoked: true,
        open_bot_pr_discovery_complete: true,
        observed_open_bot_prs_global: verifiedDiscovery.observed_count,
        open_bot_pr_numbers: verifiedDiscovery.bot_pr_numbers,
        plan: executionPlan,
        reason: `Studio main advanced before branch creation (expected ${executionPlan.expected_base_commit_sha.slice(0, 12)}, observed ${liveMainBefore?.sha.slice(0, 12) ?? 'missing'}); write aborted.`,
      }),
    };
  }

  // Gate 11: Create bot-owned correction branch (with concurrent race reconciliation)
  let branchCreated = false;
  try {
    await adapter.createBranch(
      executionPlan.target_repository,
      executionPlan.bot_branch_name,
      executionPlan.expected_base_commit_sha,
    );
    branchCreated = true;
  } catch (err) {
    // Reconcile remote state on 422 (already exists / concurrent run) or ambiguous network error!
    const reconciledDiscovery = await adapter.listOpenPullRequests(executionPlan.target_repository).catch(() => null);
    const reconciledVerified = reconciledDiscovery
      ? verifyOpenPrDiscoveryAndCountBotPrs(reconciledDiscovery, verifiedBotActorLogin)
      : null;
    const reconciledPrs = reconciledVerified?.ok ? reconciledVerified.pull_requests : [];
    const matched = findMatchingBotPr(reconciledPrs, executionPlan, verifiedBotActorLogin);
    if (matched?.kind === 'AUTHENTIC_BOT_PR') {
      return {
        plan: executionPlan,
        receipt: finalizeReceipt({
          run_id: input.run_id,
          executed_at: input.executed_at,
          disposition: 'DUPLICATE_PR_EXISTS',
          activation,
          provenance,
          governance_preflight: governancePreflight,
          token_provider_invoked: true,
          open_bot_pr_discovery_complete: reconciledVerified?.ok ?? false,
          observed_open_bot_prs_global: reconciledVerified?.ok ? reconciledVerified.observed_count : null,
          open_bot_pr_numbers: reconciledVerified?.ok ? reconciledVerified.bot_pr_numbers : [],
          plan: executionPlan,
          remote_action: {
            attempted: true,
            branch_name: matched.pr.head_ref,
            existing_pr_number: matched.pr.number,
            existing_pr_url: matched.pr.url,
            existing_pr_status: matched.status,
            reconciliation_performed: true,
          },
          reason: `Concurrent execution already created matching bot-owned PR #${matched.pr.number}; reconciled without creating duplicate branch or PR.`,
        }),
      };
    }
    const existingBranch = await adapter.getBranchHead(executionPlan.target_repository, executionPlan.bot_branch_name).catch(() => null);
    if (existingBranch) {
      return {
        plan: executionPlan,
        receipt: finalizeReceipt({
          run_id: input.run_id,
          executed_at: input.executed_at,
          disposition: 'PARTIAL_OPERATION_REQUIRES_REVIEW',
          activation,
          provenance,
          governance_preflight: governancePreflight,
          token_provider_invoked: true,
          open_bot_pr_discovery_complete: reconciledVerified?.ok ?? false,
          observed_open_bot_prs_global: reconciledVerified?.ok ? reconciledVerified.observed_count : null,
          open_bot_pr_numbers: reconciledVerified?.ok ? reconciledVerified.bot_pr_numbers : [],
          plan: executionPlan,
          remote_action: {
            attempted: true,
            branch_name: executionPlan.bot_branch_name,
            branch_created: true,
            reconciliation_performed: true,
          },
          reason: `Bot-owned branch ${executionPlan.bot_branch_name} already exists (head ${existingBranch.sha.slice(0, 12)}) without an open matching PR; manual review required instead of blind retry.`,
        }),
      };
    }
    return {
      plan: executionPlan,
      receipt: finalizeReceipt({
        run_id: input.run_id,
        executed_at: input.executed_at,
        disposition: err instanceof WriteBackGitHubApiError && err.ambiguous_network_failure
          ? 'PARTIAL_OPERATION_REQUIRES_REVIEW'
          : 'VERIFICATION_FAILED',
        activation,
        provenance,
        governance_preflight: governancePreflight,
        token_provider_invoked: true,
        open_bot_pr_discovery_complete: reconciledVerified?.ok ?? false,
        observed_open_bot_prs_global: reconciledVerified?.ok ? reconciledVerified.observed_count : null,
        open_bot_pr_numbers: reconciledVerified?.ok ? reconciledVerified.bot_pr_numbers : [],
        plan: executionPlan,
        remote_action: {
          attempted: true,
          branch_name: executionPlan.bot_branch_name,
          reconciliation_performed: true,
        },
        reason: `Branch creation failed for ${executionPlan.bot_branch_name}: ${err instanceof Error ? err.message : String(err)}`,
      }),
    };
  }

  // Gate 12: Re-check Studio main AFTER branch creation AND revalidate WB-G09 global cap inside serialized privileged boundary before commit!
  try {
    const liveMainAfterBranch = await adapter.getBranchHead(executionPlan.target_repository, 'main');
    if (!liveMainAfterBranch || liveMainAfterBranch.sha !== executionPlan.expected_base_commit_sha) {
      provenance.current_studio_main_sha = liveMainAfterBranch?.sha ?? provenance.current_studio_main_sha;
      return {
        plan: executionPlan,
        receipt: finalizeReceipt({
          run_id: input.run_id,
          executed_at: input.executed_at,
          disposition: 'PROPOSAL_STALE',
          activation,
          provenance,
          governance_preflight: governancePreflight,
          token_provider_invoked: true,
          open_bot_pr_discovery_complete: true,
          observed_open_bot_prs_global: verifiedDiscovery.observed_count,
          open_bot_pr_numbers: verifiedDiscovery.bot_pr_numbers,
          plan: executionPlan,
          remote_action: {
            attempted: true,
            branch_name: executionPlan.bot_branch_name,
            branch_created: branchCreated,
          },
          reason: `Studio main advanced after bot branch creation (expected ${executionPlan.expected_base_commit_sha.slice(0, 12)}, observed ${liveMainAfterBranch?.sha.slice(0, 12) ?? 'missing'}); halted commit and PR creation cleanly.`,
        }),
      };
    }

    const preCommitDiscovery = await adapter.listOpenPullRequests(executionPlan.target_repository);
    const preCommitVerified = verifyOpenPrDiscoveryAndCountBotPrs(preCommitDiscovery, verifiedBotActorLogin);
    if (!preCommitVerified.ok) {
      return {
        plan: executionPlan,
        receipt: finalizeReceipt({
          run_id: input.run_id,
          executed_at: input.executed_at,
          disposition: 'PARTIAL_OPERATION_REQUIRES_REVIEW',
          activation,
          provenance,
          governance_preflight: governancePreflight,
          token_provider_invoked: true,
          open_bot_pr_discovery_complete: false,
          observed_open_bot_prs_global: null,
          plan: executionPlan,
          remote_action: {
            attempted: true,
            branch_name: executionPlan.bot_branch_name,
            branch_created: branchCreated,
            reconciliation_performed: true,
          },
          reason: `Pre-commit WB-G09 global-cap revalidation failed closed: ${preCommitVerified.reason}`,
        }),
      };
    }
    if (preCommitVerified.observed_count >= WRITE_BACK_GOVERNANCE_POLICY.max_open_bot_prs_global) {
      const blockingPr = preCommitVerified.bot_prs[0]!;
      return {
        plan: executionPlan,
        receipt: finalizeReceipt({
          run_id: input.run_id,
          executed_at: input.executed_at,
          disposition: 'GLOBAL_OPEN_PR_LIMIT_REACHED',
          activation,
          provenance,
          governance_preflight: governancePreflight,
          token_provider_invoked: true,
          open_bot_pr_discovery_complete: true,
          observed_open_bot_prs_global: preCommitVerified.observed_count,
          open_bot_pr_numbers: preCommitVerified.bot_pr_numbers,
          plan: executionPlan,
          remote_action: {
            attempted: true,
            branch_name: executionPlan.bot_branch_name,
            branch_created: branchCreated,
            existing_pr_number: blockingPr.number,
            existing_pr_url: blockingPr.url,
            reconciliation_performed: true,
          },
          reason: `Serialized pre-commit WB-G09 revalidation detected open authentic bot PR #${blockingPr.number} (${preCommitVerified.observed_count}/${WRITE_BACK_GOVERNANCE_POLICY.max_open_bot_prs_global}); halted commit and PR creation without modifying existing PRs.`,
        }),
      };
    }
  } catch (err) {
    return {
      plan: executionPlan,
      receipt: finalizeReceipt({
        run_id: input.run_id,
        executed_at: input.executed_at,
        disposition: 'PARTIAL_OPERATION_REQUIRES_REVIEW',
        activation,
        provenance,
        governance_preflight: governancePreflight,
        token_provider_invoked: true,
        open_bot_pr_discovery_complete: false,
        observed_open_bot_prs_global: null,
        plan: executionPlan,
        remote_action: {
          attempted: true,
          branch_name: executionPlan.bot_branch_name,
          branch_created: branchCreated,
        },
        reason: `Could not verify Studio main freshness or WB-G09 global cap after branch creation: ${err instanceof Error ? err.message : String(err)}`,
      }),
    };
  }

  // Gate 13: Commit single file on bot-owned branch with compare-and-swap blob SHA (reconcile on ambiguous error!)
  let commitSha: string;
  try {
    const committed = await adapter.commitSingleFileOnBotBranch({
      repository: executionPlan.target_repository,
      branch: executionPlan.bot_branch_name,
      path: executionPlan.target_path,
      expected_original_blob_sha: executionPlan.expected_original_blob_sha,
      content_bytes: replacementBytes,
      commit_message: executionPlan.commit_message,
    });
    if (committed.content_blob_sha !== executionPlan.expected_patched_blob_sha) {
      return {
        plan: executionPlan,
        receipt: finalizeReceipt({
          run_id: input.run_id,
          executed_at: input.executed_at,
          disposition: 'PARTIAL_OPERATION_REQUIRES_REVIEW',
          activation,
          provenance,
          governance_preflight: governancePreflight,
          token_provider_invoked: true,
          open_bot_pr_discovery_complete: true,
          observed_open_bot_prs_global: verifiedDiscovery.observed_count,
          open_bot_pr_numbers: verifiedDiscovery.bot_pr_numbers,
          plan: executionPlan,
          remote_action: {
            attempted: true,
            branch_name: executionPlan.bot_branch_name,
            branch_created: true,
            commit_sha: committed.commit_sha,
          },
          reason: `Committed blob SHA (${committed.content_blob_sha.slice(0, 12)}) disagreed with expected patched blob SHA (${executionPlan.expected_patched_blob_sha.slice(0, 12)}); halted before PR creation.`,
        }),
      };
    }
    commitSha = committed.commit_sha;
  } catch (err) {
    // Reconcile remote state on ambiguous failure or 409 conflict instead of blindly retrying!
    const remoteBlob = await adapter.getFileBlobSha(
      executionPlan.target_repository,
      executionPlan.target_path,
      executionPlan.bot_branch_name,
    ).catch(() => null);
    const remoteBranchHead = await adapter.getBranchHead(
      executionPlan.target_repository,
      executionPlan.bot_branch_name,
    ).catch(() => null);
    const isConflict = err instanceof WriteBackGitHubApiError && err.status === 409;
    return {
      plan: executionPlan,
      receipt: finalizeReceipt({
        run_id: input.run_id,
        executed_at: input.executed_at,
        disposition: isConflict && remoteBlob?.blob_sha !== executionPlan.expected_patched_blob_sha
          ? 'PROPOSAL_STALE'
          : 'PARTIAL_OPERATION_REQUIRES_REVIEW',
        activation,
        provenance,
        governance_preflight: governancePreflight,
        token_provider_invoked: true,
        open_bot_pr_discovery_complete: true,
        observed_open_bot_prs_global: verifiedDiscovery.observed_count,
        open_bot_pr_numbers: verifiedDiscovery.bot_pr_numbers,
        plan: executionPlan,
        remote_action: {
          attempted: true,
          branch_name: executionPlan.bot_branch_name,
          branch_created: true,
          commit_sha: remoteBranchHead && remoteBranchHead.sha !== executionPlan.expected_base_commit_sha
            ? remoteBranchHead.sha
            : null,
          reconciliation_performed: true,
        },
        reason: `File commit on ${executionPlan.bot_branch_name} did not return clean confirmation (reconciled remote blob=${remoteBlob?.blob_sha.slice(0, 12) ?? 'unknown'}): ${err instanceof Error ? err.message : String(err)}; no blind retry performed.`,
      }),
    };
  }

  // Gate 13b: Final serialized WB-G09 global-cap revalidation immediately before draft PR creation!
  let prePrVerifiedCount = verifiedDiscovery.observed_count;
  try {
    const prePrDiscovery = await adapter.listOpenPullRequests(executionPlan.target_repository);
    const prePrVerified = verifyOpenPrDiscoveryAndCountBotPrs(prePrDiscovery, verifiedBotActorLogin);
    if (!prePrVerified.ok) {
      return {
        plan: executionPlan,
        receipt: finalizeReceipt({
          run_id: input.run_id,
          executed_at: input.executed_at,
          disposition: 'PARTIAL_OPERATION_REQUIRES_REVIEW',
          activation,
          provenance,
          governance_preflight: governancePreflight,
          token_provider_invoked: true,
          open_bot_pr_discovery_complete: false,
          observed_open_bot_prs_global: null,
          plan: executionPlan,
          remote_action: {
            attempted: true,
            branch_name: executionPlan.bot_branch_name,
            branch_created: true,
            commit_sha: commitSha,
            reconciliation_performed: true,
          },
          reason: `Pre-PR WB-G09 global-cap revalidation failed closed: ${prePrVerified.reason}`,
        }),
      };
    }
    prePrVerifiedCount = prePrVerified.observed_count;
    if (prePrVerified.observed_count >= WRITE_BACK_GOVERNANCE_POLICY.max_open_bot_prs_global) {
      const blockingPr = prePrVerified.bot_prs[0]!;
      return {
        plan: executionPlan,
        receipt: finalizeReceipt({
          run_id: input.run_id,
          executed_at: input.executed_at,
          disposition: 'GLOBAL_OPEN_PR_LIMIT_REACHED',
          activation,
          provenance,
          governance_preflight: governancePreflight,
          token_provider_invoked: true,
          open_bot_pr_discovery_complete: true,
          observed_open_bot_prs_global: prePrVerified.observed_count,
          open_bot_pr_numbers: prePrVerified.bot_pr_numbers,
          plan: executionPlan,
          remote_action: {
            attempted: true,
            branch_name: executionPlan.bot_branch_name,
            branch_created: true,
            commit_sha: commitSha,
            existing_pr_number: blockingPr.number,
            existing_pr_url: blockingPr.url,
            reconciliation_performed: true,
          },
          reason: `Serialized pre-PR WB-G09 revalidation detected open authentic bot PR #${blockingPr.number} (${prePrVerified.observed_count}/${WRITE_BACK_GOVERNANCE_POLICY.max_open_bot_prs_global}); halted draft PR creation without closing or modifying existing PRs.`,
        }),
      };
    }
  } catch (err) {
    return {
      plan: executionPlan,
      receipt: finalizeReceipt({
        run_id: input.run_id,
        executed_at: input.executed_at,
        disposition: 'PARTIAL_OPERATION_REQUIRES_REVIEW',
        activation,
        provenance,
        governance_preflight: governancePreflight,
        token_provider_invoked: true,
        open_bot_pr_discovery_complete: false,
        observed_open_bot_prs_global: null,
        plan: executionPlan,
        remote_action: {
          attempted: true,
          branch_name: executionPlan.bot_branch_name,
          branch_created: true,
          commit_sha: commitSha,
          reconciliation_performed: true,
        },
        reason: `Pre-PR WB-G09 revalidation failed: ${err instanceof Error ? err.message : String(err)}`,
      }),
    };
  }

  // Gate 14: Create DRAFT pull request (draft: true, base: main, auto_merge: false) with reconciliation on ambiguous network failure!
  try {
    const createdPr = await adapter.createDraftPullRequest({
      repository: executionPlan.target_repository,
      head_branch: executionPlan.bot_branch_name,
      base_branch: 'main',
      title: executionPlan.pr_title,
      body: executionPlan.pr_body,
      draft: true,
    });
    return {
      plan: executionPlan,
      receipt: finalizeReceipt({
        run_id: input.run_id,
        executed_at: input.executed_at,
        disposition: 'DRAFT_PR_CREATED',
        activation,
        provenance,
        governance_preflight: governancePreflight,
        token_provider_invoked: true,
        open_bot_pr_discovery_complete: true,
        observed_open_bot_prs_global: prePrVerifiedCount,
        open_bot_pr_numbers: [],
        plan: executionPlan,
        remote_action: {
          attempted: true,
          branch_name: executionPlan.bot_branch_name,
          branch_created: true,
          commit_sha: commitSha,
          pr_number: createdPr.number,
          pr_url: createdPr.url,
          pr_draft: createdPr.draft,
        },
        prs_created_this_run: 1,
        reason: `Created draft PR #${createdPr.number} on ${executionPlan.target_repository} from bot-owned branch ${executionPlan.bot_branch_name} (commit ${commitSha.slice(0, 12)}); creator review mandatory.`,
      }),
    };
  } catch (err) {
    // Reconcile remote PR list on ambiguous failure — NEVER blindly repeat PR creation!
    const reconciledDiscovery = await adapter.listOpenPullRequests(executionPlan.target_repository).catch(() => null);
    const reconciledVerified = reconciledDiscovery
      ? verifyOpenPrDiscoveryAndCountBotPrs(reconciledDiscovery, verifiedBotActorLogin)
      : null;
    const reconciledPrs = reconciledVerified?.ok ? reconciledVerified.pull_requests : [];
    const matched = findMatchingBotPr(reconciledPrs, executionPlan, verifiedBotActorLogin);
    if (matched?.kind === 'AUTHENTIC_BOT_PR' && matched.pr.draft) {
      return {
        plan: executionPlan,
        receipt: finalizeReceipt({
          run_id: input.run_id,
          executed_at: input.executed_at,
          disposition: 'DRAFT_PR_CREATED',
          activation,
          provenance,
          governance_preflight: governancePreflight,
          token_provider_invoked: true,
          open_bot_pr_discovery_complete: true,
          observed_open_bot_prs_global: prePrVerifiedCount,
          open_bot_pr_numbers: [],
          plan: executionPlan,
          remote_action: {
            attempted: true,
            branch_name: executionPlan.bot_branch_name,
            branch_created: true,
            commit_sha: commitSha,
            pr_number: matched.pr.number,
            pr_url: matched.pr.url,
            pr_draft: matched.pr.draft,
            reconciliation_performed: true,
          },
          prs_created_this_run: 1,
          reason: `Reconciled after ambiguous network response: draft PR #${matched.pr.number} exists on ${executionPlan.target_repository} (${executionPlan.bot_branch_name}); no duplicate retry issued.`,
        }),
      };
    }
    return {
      plan: executionPlan,
      receipt: finalizeReceipt({
        run_id: input.run_id,
        executed_at: input.executed_at,
        disposition: 'PARTIAL_OPERATION_REQUIRES_REVIEW',
        activation,
        provenance,
        governance_preflight: governancePreflight,
        token_provider_invoked: true,
        open_bot_pr_discovery_complete: reconciledVerified?.ok ?? false,
        observed_open_bot_prs_global: reconciledVerified?.ok ? reconciledVerified.observed_count : null,
        open_bot_pr_numbers: reconciledVerified?.ok ? reconciledVerified.bot_pr_numbers : [],
        plan: executionPlan,
        remote_action: {
          attempted: true,
          branch_name: executionPlan.bot_branch_name,
          branch_created: true,
          commit_sha: commitSha,
          reconciliation_performed: true,
        },
        reason: `Commit ${commitSha.slice(0, 12)} landed on ${executionPlan.bot_branch_name}, but draft PR creation failed or remained unconfirmed after reconciliation: ${err instanceof Error ? err.message : String(err)}`,
      }),
    };
  }
}

export function renderWriteBackReceiptMarkdown(receipt: WriteBackExecutionReceipt): string {
  const preflightSummary = receipt.governance_preflight
    ? `all_required_passed=${receipt.governance_preflight.all_required_passed} (blocking=${receipt.governance_preflight.blocking_check_ids.length}, unverifiable=${receipt.governance_preflight.unverifiable_check_ids.length})`
    : 'not_evaluated';
  const lines = [
    `### Controlled Write-Back Receipt — \`${receipt.disposition}\``,
    `- **Policy version:** \`${receipt.policy_version}\` | **Run ID:** \`${receipt.run_id}\``,
    `- **Activation gate (\`${receipt.activation.config_variable}\`):** \`enabled=${receipt.activation.enabled}\` (\`auto_publish_var_ignored=true\`)`,
    `- **Governance preflight (RS-WB-GOV-001):** \`${preflightSummary}\` | **Token provider invoked:** \`${receipt.token_provider_invoked ?? false}\``,
    `- **Execution plan digest:** \`${receipt.plan_digest ? receipt.plan_digest.slice(0, 16) : 'none'}\``,
    `- **Trusted Statistics main:** \`${receipt.provenance.trusted_statistics_main_sha ?? 'null'}\` | **Published commit:** \`${receipt.provenance.published_statistics_commit_sha ?? 'null'}\``,
    `- **Studio main:** \`${receipt.provenance.current_studio_main_sha ?? 'null'}\` | **Remodeling main:** \`${receipt.provenance.current_remodeling_main_sha ?? 'null'}\``,
    `- **Evaluated proposal:** \`${receipt.evaluated_proposal_id ?? 'none'}\` | **Limits (WB-G07/WB-G09):** per_run=\`${receipt.limits.prs_created_this_run}/${receipt.limits.max_prs_per_run}\`, global_open_bot_prs=\`${receipt.limits.observed_open_bot_prs_global ?? 'not_evaluated'}/${receipt.limits.max_open_bot_prs_global}\` (discovery_complete=\`${receipt.limits.open_bot_pr_discovery_complete ?? 'not_evaluated'}\`)`,
    `- **Remote action:** attempted=\`${receipt.remote_action.attempted}\`, branch=\`${receipt.remote_action.branch_name ?? 'none'}\`, PR=\`${receipt.remote_action.pr_number ?? receipt.remote_action.existing_pr_number ?? 'none'}\``,
    `- **Reason:** ${receipt.reason}`,
  ];
  return sanitizeDiagnosticText(lines.join('\n'), 4000);
}
