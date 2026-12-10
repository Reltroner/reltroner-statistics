/**
 * Creative Intelligence orchestrator. Builds the deterministic `CreativeArtifact` from the pinned
 * production and remodeling snapshots, the drift audit, the observations, QA and the graph.
 *
 * The artifact is published only after `verifyCreativeEvidence` finds no violation: every quoted
 * passage must occur at its cited line of its cited blob, every blob SHA must be the snapshot's
 * blob for that path, every referenced entity must exist, and nothing from remodeling may carry
 * a canon status.
 */

import type { Audit } from '../../domain/finding.ts';
import type { KnowledgeGraph } from '../../domain/graph.ts';
import type { StatisticsDataset } from '../../domain/observation.ts';
import type { CreativeArtifact, NarrativePassageRef } from '../../domain/creative.ts';
import type { QaCheck } from '../qa.ts';
import type { SourceSnapshot } from '../comparator.ts';
import { canonicalJson } from '../canonical.ts';
import { readJsonBlob, readLines, verifyJsonCitation, verifyPassage, type JsonCitationMode } from '../evidence.ts';
import { sha256Hex } from '../git-objects.ts';
import { extractNarrativeKnowledge } from './extractor.ts';
import { CUTTER_RECORD_PATH, parseHistoricalRecord, verifyHistoricalAttribution } from './historical-record.ts';
import { classifyPreFoundationEventRole, runNarrativeAudit, runNarrativeAuditWithCoverage } from './audit-engine.ts';
import {
  buildPublishedFactAuditCoverage,
  checkLifecycleBaselineStaleness,
  computeEvidenceRevision,
  computeFindingLifecycle,
  computeStableIssueId,
  deriveFindingRuleId,
  type ComputeFindingLifecycleInput,
  type LifecycleSnapshotInput,
} from './lifecycle.ts';
import {
  CLAIM_SLOT_STATUSES,
  FINDING_LIFECYCLE_STATES,
  INVARIANT_EVALUATION_STATUSES,
  LIFECYCLE_BASELINE_PROVENANCES,
  LIFECYCLE_COVERAGE_STATUSES,
  LIFECYCLE_SCHEMA,
  LIFECYCLE_TRANSITION_BASES,
  REOPENING_STATUSES,
  RULE_EXECUTION_STATUSES,
  type ClaimOperandRef,
  type ClaimSlotStatus,
  type EvaluatedClaimPair,
  type EvaluatedClaimSlot,
  type FindingLifecycleArtifact,
  type FindingLifecycleState,
  type FindingLifecycleTransition,
  type InvariantEvaluationRecord,
  type InvariantEvaluationStatus,
  type LifecycleBaselineProvenance,
  type LifecycleBaselineStalenessResult,
  type LifecycleCoverageStatus,
  type LifecycleTransitionBasis,
  type LifecycleTrendSummary,
  type PublishedExtractionFailure,
  type PublishedFactAuditCoverage,
  type ReopeningStatus,
  type RuleExecutionRecord,
  type RuleExecutionStatus,
  type SnapshotLifecycleIdentity,
  type VerifiedResolutionHistoryEntry,
} from '../../domain/lifecycle.ts';
import {
  EXPLICITLY_UNSUPPORTED_FORMATS,
  PHASE_D2_FACT_FAMILIES,
  PHASE_D3_FACT_FAMILIES,
  PHASE_D3_TEMPORAL_FAMILIES,
  PHASE_D4_CONTINUITY_FAMILIES,
  PHASE_D4_FACT_FAMILIES,
  compareComparableFacts,
  extractNccmFacts,
  runFactConsistencyAudit,
  type ComparableFact,
  type FactComparisonOutcome,
  type FactComparisonResult,
  type FactConsistencyAuditOutput,
  type FactExtractionCoverage,
  type FactPredicate,
  type ToleranceBasis,
} from './fact-consistency.ts';
import { FLOAT_ABS_EPS, FLOAT_REL_EPS, inferSourcePrecision, normalizeNumericFact, withinJustifiedTolerance } from './numerical-contracts.ts';
import {
  ASTHORTERAN_MONTH_TABLE,
  EXPLICITLY_UNSUPPORTED_TEMPORAL_FORMATS,
  acYearToAxis,
  authoritativeHardBounds,
  bacYearToAxis,
  checkTemporalOverlap,
  classifyTemporalVsCausalLink,
  compareNormalizedTemporalValues,
  detectStrictTemporalCycles,
  evaluateStrictPrecedence,
  formatAxisYear,
  formatTemporalValue,
  hasExplicitCausalStatement,
  normalizeCalendar,
  parseBacAcExpression,
  verifyCausalAttribution,
  type EpistemicRelationCategory,
  type NormalizedTemporalValue,
  type StrictTemporalEdge,
  type TemporalCalendar,
  type TemporalComparisonKind,
  type TemporalComparisonResult,
  type TemporalCycle,
  type TemporalFactPredicate,
  type TemporalOverlapKind,
  type TemporalPrecision,
} from './temporal-contracts.ts';
import { extractChronologyFacts, runChronologicalIntegrityChecks } from './chronology-checks.ts';
import {
  AUTHORITY_SEMANTIC_KINDS,
  DISTINCT_SEMANTIC_PAIRS,
  EXPLICITLY_UNSUPPORTED_CONTINUITY_FORMATS,
  areAuthoritySemanticsDistinct,
  areLinkedAspectDossiers,
  buildEntityIdentityRegistry,
  checkTechCapabilityCompatibility,
  classifyIdentityEvidenceAuthority,
  evaluateDerivedPathInference,
  resolveEntityIdentity,
  verifyRelationshipAttribution,
  type AspectDossierLink,
  type AttributionEntityRef,
  type AuthoritySemanticKind,
  type CategoricalExclusivity,
  type CategoricalFactValue,
  type CategoricalPolarity,
  type ContinuityFactPredicate,
  type DerivedPathStep,
  type DerivedRelationClaimKind,
  type EntityIdentityRecord,
  type EntityIdentityRegistry,
  type EntityResolutionOptions,
  type EntityResolutionResult,
  type EntityResolutionStatus,
  type ExplicitAliasEvidence,
  type HistoricalNameEvidence,
  type IdentityEvidenceAuthority,
  type IdentityFactInput,
  type PathEdgeSemantic,
  type RelationshipAttributionContext,
  type TechCompatibilityResult,
  type TransitiveInferenceAssessment,
} from './continuity-contracts.ts';
import { extractContinuityFacts, resolveDocCanonicalEntity, runContinuityIntegrityChecks } from './continuity-checks.ts';
import {
  buildRemediationEvidenceArtifact,
  validateRemediationBundleFreshness,
  type BuildRemediationEvidenceInput,
} from './remediation.ts';
import {
  REMEDIATION_ELIGIBILITY_STATUSES,
  REMEDIATION_SCHEMA,
  type RemediationBundleFreshnessResult,
  type RemediationClaimOperand,
  type RemediationDependencyImpact,
  type RemediationEligibilityStatus,
  type RemediationEvidenceArtifact,
  type RemediationEvidenceBundle,
  type RemediationSourceLocator,
} from '../../domain/remediation.ts';
import { discoverCreativeOpportunities } from './opportunity-engine.ts';
import { buildRefactoringPlans } from './refactor-engine.ts';
import { buildRemodelingScenarios, buildSeedProposals, simulateNarrativeImpact } from './remodel-engine.ts';
import { getAiAdapterStatus, generateDeterministicIdeation } from './ai-adapter.ts';

/**
 * 2.0.0: citations are resolved from pinned blobs; name co-occurrence yields candidate links only.
 * 2.1.0: Phase D.1 + D.1a generalized cross-document fact consistency checks, pre-foundation temporal semantics,
 *        RVD foundation conflict fix, strict JSON pointer + claimed value verification, and stable finding IDs.
 * 2.2.0: Phase D.2 extended cross-domain numerical integrity (GDP, GDP/capita, GDP share, SDI + components,
 *        Gini, real GDP growth, TFR, life expectancy/mortality, primary ancestry shares, terrestrial surface
 *        shares, principal habitat shares, spatial volume, source-precision rounding tolerances, and
 *        complementary composition/macro invariants).
 * 2.3.0: Phase D.3 chronology and causal timeline integrity (BAC/AC calendar normalization, approximate/bounded/
 *        unknown temporal precision, incompatible calendar isolation, treaty signing/ratification/effective sequence,
 *        institutional establishment/predecessor/dissolution checks, verified before/after prerequisites, strict
 *        temporal ordering cycle detection, and strict temporal-vs-causal relationship governance).
 * 2.4.0: Phase D.4 entity identity resolution, institutional/geopolitical/character continuity (explicit aliases,
 *        historical names, multi-aspect dossiers, homonym ambiguity preservation, Section 10 authority & relationship
 *        semantic boundaries, law jurisdiction/exemption checks, technology capability-vs-usage checks, exclusive
 *        officeholder tenure checks, non-transitive dependency-path inference guard, and relationship attribution).
 * 2.5.0: Phase D.5 finding lifecycle & bounded trend tracking (stable issue_id & evidence_revision contracts,
 *        persisted schema-validated coverage telemetry on CreativeArtifact, verified resolution vs coverage-loss
 *        distinction, document relocation continuity, and explicit manifest-verified baseline comparison).
 */
export const CREATIVE_RULES_VERSION = '2.5.0';

export {
  AUTHORITY_SEMANTIC_KINDS,
  CLAIM_SLOT_STATUSES,
  DISTINCT_SEMANTIC_PAIRS,
  EXPLICITLY_UNSUPPORTED_CONTINUITY_FORMATS,
  EXPLICITLY_UNSUPPORTED_FORMATS,
  EXPLICITLY_UNSUPPORTED_TEMPORAL_FORMATS,
  FINDING_LIFECYCLE_STATES,
  INVARIANT_EVALUATION_STATUSES,
  LIFECYCLE_BASELINE_PROVENANCES,
  LIFECYCLE_COVERAGE_STATUSES,
  LIFECYCLE_SCHEMA,
  LIFECYCLE_TRANSITION_BASES,
  PHASE_D2_FACT_FAMILIES,
  PHASE_D3_FACT_FAMILIES,
  PHASE_D3_TEMPORAL_FAMILIES,
  PHASE_D4_CONTINUITY_FAMILIES,
  PHASE_D4_FACT_FAMILIES,
  REMEDIATION_ELIGIBILITY_STATUSES,
  REMEDIATION_SCHEMA,
  REOPENING_STATUSES,
  RULE_EXECUTION_STATUSES,
  extractNarrativeKnowledge,
  runNarrativeAudit,
  runNarrativeAuditWithCoverage,
  buildPublishedFactAuditCoverage,
  buildRemediationEvidenceArtifact,
  checkLifecycleBaselineStaleness,
  computeEvidenceRevision,
  computeFindingLifecycle,
  computeStableIssueId,
  deriveFindingRuleId,
  validateRemediationBundleFreshness,
  classifyPreFoundationEventRole,
  compareComparableFacts,
  extractNccmFacts,
  extractChronologyFacts,
  runChronologicalIntegrityChecks,
  extractContinuityFacts,
  resolveDocCanonicalEntity,
  runContinuityIntegrityChecks,
  areAuthoritySemanticsDistinct,
  areLinkedAspectDossiers,
  buildEntityIdentityRegistry,
  checkTechCapabilityCompatibility,
  classifyIdentityEvidenceAuthority,
  evaluateDerivedPathInference,
  resolveEntityIdentity,
  verifyRelationshipAttribution,
  runFactConsistencyAudit,
  inferSourcePrecision,
  normalizeNumericFact,
  withinJustifiedTolerance,
  FLOAT_ABS_EPS,
  FLOAT_REL_EPS,
  acYearToAxis,
  ASTHORTERAN_MONTH_TABLE,
  authoritativeHardBounds,
  bacYearToAxis,
  checkTemporalOverlap,
  classifyTemporalVsCausalLink,
  compareNormalizedTemporalValues,
  detectStrictTemporalCycles,
  evaluateStrictPrecedence,
  formatAxisYear,
  formatTemporalValue,
  hasExplicitCausalStatement,
  normalizeCalendar,
  parseBacAcExpression,
  verifyCausalAttribution,
  discoverCreativeOpportunities,
  buildRefactoringPlans,
  buildRemodelingScenarios,
  buildSeedProposals,
  simulateNarrativeImpact,
  getAiAdapterStatus,
  generateDeterministicIdeation,
};
export {
  PHASE_E1_DEFERRED_RULES,
  PHASE_E1_SUPPORTED_RULES,
  PHASE_E1_VERIFICATION_SCOPE,
  PROFILE_GENERATOR_PATH,
  createSimulatedSnapshotOverlay,
  generateVerifiedDryRunPatchProposals,
  indexStrictUtf8Lines,
  verifySimulatedRoundTripOutcome,
  verifySourceGeneratorContract,
  type GeneratePatchProposalsInput,
  type SimulatedRoundTripCheckInput,
  type SimulatedRoundTripCheckResult,
} from './patch-generator.ts';
export {
  buildBotBranchName,
  computeSemanticCorrectionId,
  computeWriteBackPlanDigest,
  evaluateWriteBackActivation,
  evaluateWriteBackGovernancePreflight,
  executeControlledWriteBack,
  isAuthenticBotOwnedPr,
  isAuthenticStatisticsBotCorrectionPr,
  parseBotPrMetadata,
  renderWriteBackReceiptMarkdown,
  verifyOpenPrDiscoveryAndCountBotPrs,
  type ExecuteControlledWriteBackInput,
  type PublishedArtifactProvenanceInput,
  type VerifiedOpenPrDiscoveryResult,
  type WriteBackTrustedWorkflowContext,
} from './write-back.ts';
export {
  AUTHORIZED_STUDIO_PROFILE_PATH_RE,
  BOT_BRANCH_NAME_RE,
  FORBIDDEN_GITHUB_APP_PERMISSIONS,
  MINIMUM_GITHUB_APP_PERMISSIONS,
  WRITE_BACK_ACTIVATION_VARIABLE,
  WRITE_BACK_DISPOSITIONS,
  WRITE_BACK_ENVIRONMENT_NAME,
  WRITE_BACK_GOVERNANCE_POLICY,
  WRITE_BACK_POLICY_VERSION,
  WRITE_BACK_PREFLIGHT_CHECK_IDS,
  WRITE_BACK_PREFLIGHT_STATUSES,
  WRITE_BACK_PROPOSED_APP_NAME,
  WRITE_BACK_RECEIPT_SCHEMA,
  WRITE_BACK_TRUSTED_WORKFLOW_PATH,
  WriteBackGitHubApiError,
  validateGitHubAppTokenGrant,
  type CommitSingleFileParams,
  type CreateDraftPrParams,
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
  type WriteBackPreflightCheckStatus,
  type WriteBackProvenanceRecord,
  type WriteBackRemoteActionRecord,
  type WriteBackTokenGrant,
  type WriteBackTokenProvider,
} from '../../domain/write-back.ts';
export {
  deduplicateWriteBackReceipts,
  reconcileClosedLoopVerification,
  renderClosedLoopSummaryMarkdown,
  verifyClosedLoopAnalysisParity,
  verifyWriteBackReceiptDigest,
  type ClosedLoopAnalysisManifestRef,
  type ClosedLoopAnalysisParityResult,
  type ClosedLoopBuildInfoRef,
  type ReconcileClosedLoopInput,
  type RetainedWriteBackReceiptLike,
  type VerifiedWriteBackReceiptEnvelope,
} from './closed-loop.ts';
export {
  CLOSED_LOOP_DEPLOYMENT_PROVENANCES,
  CLOSED_LOOP_OVERALL_STATUSES,
  CLOSED_LOOP_POLICY_VERSION,
  CLOSED_LOOP_RECEIPT_HISTORY_STATUSES,
  CLOSED_LOOP_RECONCILIATION_MODES,
  CLOSED_LOOP_RECORD_STATUSES,
  CLOSED_LOOP_SCHEMA,
  type ClosedLoopDeploymentProvenance,
  type ClosedLoopExpiredReceiptArtifact,
  type ClosedLoopOverallStatus,
  type ClosedLoopPullRequestSnapshot,
  type ClosedLoopReceiptHistoryStatus,
  type ClosedLoopReceiptHistorySummary,
  type ClosedLoopReconciliationMode,
  type ClosedLoopRecord,
  type ClosedLoopRecordStatus,
  type ClosedLoopVerificationArtifact,
  type RetainedReceiptProvenance,
} from '../../domain/closed-loop.ts';
export {
  SOURCE_DEFINED_GENERATED_FIELD_RULES,
  resolveSourceDefinedGeneratedRule,
  type SourceDefinedGeneratedFieldRule,
} from './remediation.ts';
export {
  DEFERRED_PATCH_RULE_IDS,
  PATCH_PROPOSAL_SCHEMA,
  PATCH_REJECTION_REASONS,
  SUPPORTED_PATCH_RULE_IDS,
  type DeferredPatchRuleDescriptor,
  type DeferredPatchRuleId,
  type PatchAuthoritativeInput,
  type PatchDryRunVerification,
  type PatchGeneratorContractProvenance,
  type PatchProposal,
  type PatchProposalArtifact,
  type PatchRejectionReason,
  type PatchTypedValue,
  type PatchVerificationScope,
  type RejectedPatchCandidate,
  type SupportedPatchRuleDescriptor,
  type SupportedPatchRuleId,
} from '../../domain/patch-proposal.ts';
export type {
  AspectDossierLink,
  AttributionEntityRef,
  AuthoritySemanticKind,
  BuildRemediationEvidenceInput,
  CategoricalExclusivity,
  CategoricalFactValue,
  CategoricalPolarity,
  ClaimOperandRef,
  ClaimSlotStatus,
  ComparableFact,
  ComputeFindingLifecycleInput,
  ContinuityFactPredicate,
  DerivedPathStep,
  DerivedRelationClaimKind,
  EntityIdentityRecord,
  EntityIdentityRegistry,
  EntityResolutionOptions,
  EntityResolutionResult,
  EntityResolutionStatus,
  EpistemicRelationCategory,
  EvaluatedClaimPair,
  EvaluatedClaimSlot,
  ExplicitAliasEvidence,
  FactComparisonOutcome,
  FactComparisonResult,
  FactConsistencyAuditOutput,
  FactExtractionCoverage,
  FactPredicate,
  FindingLifecycleArtifact,
  FindingLifecycleState,
  FindingLifecycleTransition,
  HistoricalNameEvidence,
  IdentityEvidenceAuthority,
  IdentityFactInput,
  InvariantEvaluationRecord,
  InvariantEvaluationStatus,
  LifecycleBaselineProvenance,
  LifecycleBaselineStalenessResult,
  LifecycleCoverageStatus,
  LifecycleSnapshotInput,
  LifecycleTransitionBasis,
  LifecycleTrendSummary,
  NormalizedTemporalValue,
  PathEdgeSemantic,
  PublishedExtractionFailure,
  PublishedFactAuditCoverage,
  RelationshipAttributionContext,
  RemediationBundleFreshnessResult,
  RemediationClaimOperand,
  RemediationDependencyImpact,
  RemediationEligibilityStatus,
  RemediationEvidenceArtifact,
  RemediationEvidenceBundle,
  RemediationSourceLocator,
  ReopeningStatus,
  RuleExecutionRecord,
  RuleExecutionStatus,
  SnapshotLifecycleIdentity,
  StrictTemporalEdge,
  TechCompatibilityResult,
  TemporalCalendar,
  TemporalComparisonKind,
  TemporalComparisonResult,
  TemporalCycle,
  TemporalFactPredicate,
  TemporalOverlapKind,
  TemporalPrecision,
  ToleranceBasis,
  TransitiveInferenceAssessment,
  VerifiedResolutionHistoryEntry,
};

export interface EvidenceViolation {
  code:
    | 'SOURCE_MISSING'
    | 'BLOB_MISMATCH'
    | 'LINE_OUT_OF_RANGE'
    | 'QUOTE_NOT_AT_LINE'
    | 'COMMIT_MISMATCH'
    | 'REPOSITORY_MISMATCH'
    | 'JSON_LINE_QUOTE'
    | 'JSON_POINTER_UNRESOLVED'
    | 'JSON_POINTER_AMBIGUOUS'
    | 'JSON_VALUE_MISMATCH'
    | 'MISSING_COUNTERCLAIM_EVIDENCE'
    | 'INCOMPATIBLE_CLAIM_CONTEXT'
    | 'DANGLING_REFERENCE'
    | 'AUTHORITY_PROMOTION'
    | 'UNSUPPORTED_VERIFIED_LINK';
  where: string;
  detail: string;
}

export interface EvidenceIntegrity {
  citations_checked: number;
  references_checked: number;
  violations: EvidenceViolation[];
}

type CreativeCore = Pick<CreativeArtifact, 'entities' | 'relationships' | 'audit_findings' | 'opportunities' | 'refactoring_plans' | 'scenarios' | 'seed_proposals'>;

/**
 * Re-check every citation and reference of a creative artifact against the pinned snapshots.
 * Prose citations are verified by text; dataset citations (JSON) are verified by blob identity
 * and must not carry a line, because a JSON pointer is not a quotation of a line.
 */
export async function verifyCreativeEvidence(
  creative: CreativeCore,
  ctx: { production: SourceSnapshot; remodeling: SourceSnapshot; graph: KnowledgeGraph; stats: StatisticsDataset },
): Promise<EvidenceIntegrity> {
  const { production, remodeling, graph, stats } = ctx;
  const violations: EvidenceViolation[] = [];
  let citations = 0;
  let references = 0;
  const known = new Set([...creative.entities.map((e) => e.id), ...graph.nodes.map((n) => n.id), ...stats.entities.map((e) => e.id)]);
  const sideOfCommit = (sha: string) => (sha === production.identity.commit_sha ? 'production' : sha === remodeling.identity.commit_sha ? 'remodeling' : null);

  const citation = async (
    where: string,
    ref: {
      side: 'production' | 'remodeling' | null;
      repository?: string | null;
      commit_sha: string;
      path: string;
      blob_sha: string | null;
      line: number | null;
      locator?: string | null;
      quote: string;
    },
    jsonMode: JsonCitationMode = 'DOCUMENT_REFERENCE',
  ) => {
    citations++;
    const side = ref.side ?? sideOfCommit(ref.commit_sha);
    if (!side || ref.commit_sha !== (side === 'production' ? production : remodeling).identity.commit_sha) {
      violations.push({ code: 'COMMIT_MISMATCH', where, detail: `${ref.path}: commit ${ref.commit_sha.slice(0, 12)} is not the pinned ${side ?? 'source'} commit` });
      return;
    }
    const snap = side === 'production' ? production : remodeling;
    if (ref.repository && ref.repository !== snap.identity.repository) {
      violations.push({
        code: 'REPOSITORY_MISMATCH',
        where,
        detail: `${ref.path}: repository "${ref.repository}" does not match pinned ${side} repository "${snap.identity.repository}"`,
      });
      return;
    }
    if (ref.path.endsWith('.json')) {
      const check = await verifyJsonCitation(snap, ref, jsonMode);
      if (check !== 'VERIFIED') {
        violations.push({
          code: check,
          where,
          detail: `${ref.path}${ref.locator ? ` (${ref.locator})` : ''}${ref.line !== null ? `:${ref.line}` : ''} “${ref.quote.slice(0, 80)}”`,
        });
      }
      return;
    }
    const check = await verifyPassage(snap, ref);
    if (check !== 'VERIFIED') violations.push({ code: check, where, detail: `${ref.path}${ref.line ? `:${ref.line}` : ''} “${ref.quote.slice(0, 80)}”` });
  };
  const reference = (where: string, ids: readonly string[]) => {
    for (const id of ids) {
      references++;
      if (!known.has(id)) violations.push({ code: 'DANGLING_REFERENCE', where, detail: id });
    }
  };
  const side = (s: 'production' | 'remodeling' | 'both') => (s === 'remodeling' ? 'remodeling' : 'production');

  for (const e of creative.entities) {
    await citation(`entity ${e.id}`, { side: side(e.source_side), commit_sha: e.commit_sha, path: e.source_path, blob_sha: e.blob_sha, line: e.evidence_line, locator: e.evidence_locator, quote: e.evidence_quote });
    if (e.source_side === 'remodeling' && (e.canon_status === 'CANON_OBSERVED' || e.canon_status === 'CANON_DERIVED')) violations.push({ code: 'AUTHORITY_PROMOTION', where: `entity ${e.id}`, detail: 'A remodeling-only entity carries a canon status' });
  }
  const entityById = new Map(creative.entities.map((e) => [e.id, e]));
  const entityIds = new Set(entityById.keys());
  // Collect strictly same-dossier affiliated subject names (e.g. a faction dossier's documented political architect heading)
  // so legitimate dossier-internal actor attribution is preserved without loosening single-endpoint verification.
  const affiliatedNamesByPath = new Map<string, string[]>();
  const historicalRecords = new Map<SourceSnapshot, ReturnType<typeof parseHistoricalRecord>>();
  for (const e of creative.entities) {
    const heading = typeof e.attributes?.political_architect_heading === 'string' ? e.attributes.political_architect_heading : null;
    if (!heading) continue;
    const names = affiliatedNamesByPath.get(e.source_path) ?? [];
    const beforeDash = heading.split(/\s+[—–-]\s+/)[0] ?? '';
    for (const part of beforeDash.split('/')) {
      const clean = part.trim();
      if (clean.length >= 3 && !names.includes(clean)) names.push(clean);
      const firstWord = clean.split(/\s+/)[0]?.trim() ?? '';
      if (firstWord.length >= 4 && !names.includes(firstWord)) names.push(firstWord);
    }
    affiliatedNamesByPath.set(e.source_path, names);
  }
  for (const r of creative.relationships) {
    await citation(`relationship ${r.id}`, { side: side(r.source_side), commit_sha: r.commit_sha, path: r.source_path, blob_sha: r.blob_sha, line: r.evidence_line, quote: r.evidence_quote });
    references += 2;
    for (const id of [r.source_id, r.target_id]) if (!entityIds.has(id)) violations.push({ code: 'DANGLING_REFERENCE', where: `relationship ${r.id}`, detail: id });
    if (r.source_side === 'remodeling' && r.verification === 'VERIFIED_SOURCE_GROUNDED') violations.push({ code: 'AUTHORITY_PROMOTION', where: `relationship ${r.id}`, detail: 'A remodeling-only relationship is marked source-verified canon' });
    if (r.verification !== 'CANDIDATE_HYPOTHESIS' && (r.type === 'CAUSES_CANDIDATE' || r.causal_class === 'CO_OCCURRENCE_ONLY') && r.type !== 'APPEARS_IN') violations.push({ code: 'UNSUPPORTED_VERIFIED_LINK', where: `relationship ${r.id}`, detail: `${r.type} from a co-occurrence cannot be verified` });
    if (r.source_path === CUTTER_RECORD_PATH &&
        (r.causal_class === 'HISTORICAL_CONTEXT' || (r.type === 'PRECEDES' && r.causal_class === 'CHRONOLOGICAL'))) {
      const snapshot = side(r.source_side) === 'remodeling' ? remodeling : production;
      let record = historicalRecords.get(snapshot);
      if (!record) {
        const lines = await readLines(snapshot, CUTTER_RECORD_PATH);
        if (lines) {
          record = parseHistoricalRecord(lines);
          historicalRecords.set(snapshot, record);
        }
      }
      const matchedMirror = r.source_side !== 'both' || remodeling.entries.get(CUTTER_RECORD_PATH)?.sha === r.blob_sha;
      if (!record || !matchedMirror || !verifyHistoricalAttribution(r, record)) {
        violations.push({ code: 'UNSUPPORTED_VERIFIED_LINK', where: `relationship ${r.id}`, detail: 'Historical endpoints or role differ from the pinned table.' });
      }
      continue;
    }
    const causalEval = classifyTemporalVsCausalLink(r);
    if (!causalEval.valid) {
      violations.push({
        code: 'UNSUPPORTED_VERIFIED_LINK',
        where: `relationship ${r.id}`,
        detail: causalEval.violation_reason ?? `${r.type} violates temporal/causal epistemic governance`,
      });
    } else if (r.type === 'CAUSES' && r.verification !== 'CANDIDATE_HYPOTHESIS') {
      const attrEval = verifyCausalAttribution(r, entityById.get(r.source_id), entityById.get(r.target_id));
      if (!attrEval.valid) {
        violations.push({
          code: 'UNSUPPORTED_VERIFIED_LINK',
          where: `relationship ${r.id}`,
          detail: attrEval.violation_reason ?? 'Verified CAUSES relationship lacks verifiable source/target causal attribution',
        });
      }
    } else if (r.verification !== 'CANDIDATE_HYPOTHESIS') {
      const srcEnt = entityById.get(r.source_id);
      const tgtEnt = entityById.get(r.target_id);
      let jsonDoc: unknown = undefined;
      if (r.source_path.endsWith('.json')) {
        const relSnap = side(r.source_side) === 'remodeling' ? remodeling : production;
        const parsedJson = await readJsonBlob(relSnap, r.source_path);
        if (parsedJson.ok) jsonDoc = parsedJson.value;
      }
      const sourceAffiliatedNames = srcEnt && srcEnt.source_path === r.source_path
        ? affiliatedNamesByPath.get(srcEnt.source_path)
        : undefined;
      const targetAffiliatedNames = tgtEnt && tgtEnt.source_path === r.source_path
        ? affiliatedNamesByPath.get(tgtEnt.source_path)
        : undefined;
      const relAttr = verifyRelationshipAttribution(r, srcEnt, tgtEnt, {
        ...(jsonDoc !== undefined ? { jsonDoc } : {}),
        ...(sourceAffiliatedNames ? { sourceAffiliatedNames } : {}),
        ...(targetAffiliatedNames ? { targetAffiliatedNames } : {}),
      });
      if (!relAttr.valid) {
        violations.push({
          code: 'UNSUPPORTED_VERIFIED_LINK',
          where: `relationship ${r.id}`,
          detail: relAttr.violation_reason ?? 'Verified relationship lacks valid entity attribution or relies on unsupported transitive inference',
        });
      }
    }
  }
  const claimSlot = (p: NarrativePassageRef): string => (
    p.path.endsWith('.json')
      ? `${p.side}|${p.path}|${p.locator.trim()}`
      : `${p.side}|${p.path}|${p.line ?? ''}|${p.locator.trim()}|${p.quote.trim()}`
  );

  for (const f of creative.audit_findings) {
    if (f.synthetic) continue;
    const isCrossClaim = f.classification === 'VERIFIED_CONTRADICTION' && f.evidence_mode !== 'SINGLE_RECORD_INVARIANT';
    if (f.classification === 'VERIFIED_CONTRADICTION') {
      for (const [i, p] of f.passages.entries()) {
        if (p.side === 'remodeling') {
          violations.push({
            code: 'AUTHORITY_PROMOTION',
            where: `finding ${f.id} passage ${i}`,
            detail: 'Remodeling evidence cannot support a verified production canon contradiction',
          });
        }
      }
    }
    if (isCrossClaim) {
      if (f.passages.length < 2) {
        violations.push({
          code: 'MISSING_COUNTERCLAIM_EVIDENCE',
          where: `finding ${f.id}`,
          detail: 'A verified cross-claim contradiction must cite independently resolvable evidence for both claims',
        });
      } else if (new Set(f.passages.map(claimSlot)).size < 2) {
        violations.push({
          code: 'MISSING_COUNTERCLAIM_EVIDENCE',
          where: `finding ${f.id}`,
          detail: 'Duplicate passage presented as an independent counterclaim',
        });
      }
      const contexts = f.passages.map((p) => p.claim_context).filter((c): c is NonNullable<NarrativePassageRef['claim_context']> => !!c);
      if (contexts.length >= 2) {
        const firstCtx = contexts[0]!;
        const isBacUnit = (u: string) => u === 'BAC' || u === 'BAC_AC';
        const isTemporalPred = (p: string) => (PHASE_D3_TEMPORAL_FAMILIES as readonly string[]).includes(p);
        const EVENT_PREDS = new Set(['event_date_bac', 'event_commencement', 'event_conclusion', 'event_interval']);
        const ANCHOR_PREDS = new Set([
          'sovereign_foundation_year',
          'event_date_bac',
          'event_commencement',
          'event_conclusion',
          'event_interval',
          'treaty_signing_date',
          'treaty_ratification_date',
          'treaty_effective_date',
          'institution_establishment',
          'institution_dissolution',
        ]);
        const isValidSameEntityRelational = (): boolean => {
          if (!contexts.every((c) => c.entity_id === firstCtx.entity_id)) return false;
          const preds = new Set(contexts.map((c) => c.predicate));
          // Treaty sequence: signing paired with ratification or effective date
          if (preds.has('treaty_signing_date') && (preds.has('treaty_ratification_date') || preds.has('treaty_effective_date')) && preds.size === 2) {
            return true;
          }
          // Institutional boundary: establishment or dissolution paired with an institutional event
          if ((preds.has('institution_establishment') || preds.has('institution_dissolution')) && [...preds].every((p) => p === 'institution_establishment' || p === 'institution_dissolution' || EVENT_PREDS.has(p)) && [...preds].some((p) => EVENT_PREDS.has(p))) {
            return true;
          }
          // Sovereign foundation vs event ordering
          if (preds.has('sovereign_foundation_year') && [...preds].every((p) => p === 'sovereign_foundation_year' || EVENT_PREDS.has(p)) && [...preds].some((p) => EVENT_PREDS.has(p))) {
            return true;
          }
          return false;
        };
        const isValidPrerequisiteRelational = (): boolean => {
          const prereqCtxs = contexts.filter((c) => c.predicate === 'temporal_prerequisite');
          if (prereqCtxs.length === 0) return false;
          // Strict cycle: every passage is a temporal_prerequisite sharing the same `cycle:<n1>-><n2>...` entity_id
          if (prereqCtxs.length === contexts.length) {
            return prereqCtxs.every((c) => c.entity_id.startsWith('cycle:') && c.entity_id === prereqCtxs[0]!.entity_id && c.scope === 'strict_temporal_before');
          }
          // Pairwise prerequisite violation: prerequisite `earlier->later` must match BOTH dated operand entities, with no extraneous unrelated entities
          if (prereqCtxs.length !== 1) return false;
          const arrowParts = prereqCtxs[0]!.entity_id.split('->');
          if (arrowParts.length !== 2 || !arrowParts[0] || !arrowParts[1]) return false;
          const [earlierId, laterId] = arrowParts;
          const operandCtxs = contexts.filter((c) => c.predicate !== 'temporal_prerequisite');
          if (operandCtxs.length < 2) return false;
          const allowedOperandIds = new Set([earlierId, laterId]);
          if (!operandCtxs.every((c) => allowedOperandIds.has(c.entity_id) && ANCHOR_PREDS.has(c.predicate))) return false;
          return operandCtxs.some((c) => c.entity_id === earlierId) && operandCtxs.some((c) => c.entity_id === laterId);
        };
        const isRelationalEventOrder = f.category === 'IMPOSSIBLE_EVENT_ORDERING'
          && contexts.length === f.passages.length
          && contexts.every((c) => isBacUnit(c.unit) && isTemporalPred(c.predicate))
          && (isValidSameEntityRelational() || isValidPrerequisiteRelational());
        const sameComparableContext = contexts.every(
          (c) =>
            c.entity_id === firstCtx.entity_id
            && c.predicate === firstCtx.predicate
            && c.scope === firstCtx.scope
            && c.unit === firstCtx.unit
            && c.temporal_ref === firstCtx.temporal_ref,
        );
        if (!sameComparableContext && !isRelationalEventOrder) {
          violations.push({
            code: 'INCOMPATIBLE_CLAIM_CONTEXT',
            where: `finding ${f.id}`,
            detail: 'Cross-claim contradiction passages do not share comparable entity, predicate, scope, unit, and temporal context',
          });
        }
      }
    }
    for (const [i, p] of f.passages.entries()) {
      const jsonMode: JsonCitationMode = p.verification_mode ?? (isCrossClaim ? 'EXACT_VALUE' : 'DOCUMENT_REFERENCE');
      await citation(`finding ${f.id} passage ${i}`, { side: p.side, repository: p.repository, commit_sha: p.commit_sha, path: p.path, blob_sha: p.blob_sha, line: p.line, locator: p.locator, quote: p.quote }, jsonMode);
    }
    reference(`finding ${f.id}`, f.affected_entities);
  }
  for (const o of creative.opportunities) {
    for (const [i, a] of o.canon_anchors.entries()) await citation(`opportunity ${o.id} anchor ${i}`, { side: null, commit_sha: a.commit_sha, path: a.path, blob_sha: a.blob_sha, line: a.line, quote: a.quote });
    reference(`opportunity ${o.id}`, [...o.affected_entities, ...o.canon_anchors.map((a) => a.entity_id).filter((id): id is string => id !== null)]);
  }
  for (const p of creative.refactoring_plans) {
    for (const d of p.affected_documents) await citation(`plan ${p.id} document`, { side: d.side, commit_sha: d.commit_sha, path: d.path, blob_sha: d.blob_sha, line: null, quote: d.path });
    reference(`plan ${p.id}`, [...p.affected_entities, ...p.dependency_impact.direct_nodes, ...p.dependency_impact.transitive_nodes]);
  }
  for (const s of creative.scenarios) {
    for (const [i, a] of s.production_baseline.anchors.entries()) {
      await citation(`scenario ${s.id} anchor ${i}`, { side: 'production', commit_sha: a.commit_sha, path: a.path, blob_sha: a.blob_sha, line: a.line, quote: a.value });
      if (a.status === 'PROPOSED') violations.push({ code: 'AUTHORITY_PROMOTION', where: `scenario ${s.id} anchor ${i}`, detail: 'A production baseline anchor cannot be a proposal' });
    }
    for (const [i, p] of s.perspectives.entries()) {
      await citation(`scenario ${s.id} perspective ${i} stance`, { side: null, commit_sha: p.commit_sha, path: p.source_path, blob_sha: p.blob_sha, line: p.evidence_line, quote: p.evidence_quote });
      await citation(`scenario ${s.id} perspective ${i} constraint`, { side: null, commit_sha: p.commit_sha, path: p.source_path, blob_sha: p.blob_sha, line: p.constraint_line, quote: p.fear_or_constraint });
    }
    reference(`scenario ${s.id}`, [...s.focus_entities, ...s.perspectives.map((p) => p.actor_id), ...s.impact_dimensions.flatMap((d) => d.affected_nodes)]);
  }
  for (const p of creative.seed_proposals) {
    for (const [i, r] of p.source_references.entries()) await citation(`proposal ${p.proposal_id} reference ${i}`, { side: r.side, repository: r.repository, commit_sha: r.commit_sha, path: r.path, blob_sha: r.blob_sha, line: r.line, quote: r.quote });
    reference(`proposal ${p.proposal_id}`, [...p.originating_entities, ...p.potential_impacts.map((i) => i.target_id)]);
    if (p.canon_status === 'CANON_OBSERVED' && !p.ratification_evidence?.verified) violations.push({ code: 'AUTHORITY_PROMOTION', where: `proposal ${p.proposal_id}`, detail: 'Canon status without verified ratification evidence' });
  }
  return { citations_checked: citations, references_checked: references, violations };
}

export async function buildCreativeIntelligenceArtifact(input: {
  production: SourceSnapshot;
  remodeling: SourceSnapshot;
  audit: Audit;
  stats: StatisticsDataset;
  qaProduction: QaCheck[];
  qaRemodeling: QaCheck[];
  graph: KnowledgeGraph;
  generatedAt?: string;
}): Promise<CreativeArtifact> {
  const { production, remodeling, audit, stats, qaProduction, qaRemodeling, graph } = input;
  const generated_at = input.generatedAt ?? production.identity.committed_at ?? '1970-01-01T00:00:00Z';

  const { entities, relationships } = await extractNarrativeKnowledge({ audit, stats, production, remodeling });
  const { findings: audit_findings, factAudit, rulesExecuted, invariantsEvaluated, ruleExecutions } = await runNarrativeAuditWithCoverage({
    production,
    remodeling,
    audit,
    stats,
    qaProduction,
    qaRemodeling,
    entities,
    relationships,
  });
  const coverage = buildPublishedFactAuditCoverage(factAudit, rulesExecuted, invariantsEvaluated, ruleExecutions);
  const opportunities = await discoverCreativeOpportunities({ production, remodeling, stats, entities, relationships });
  const refactoring_plans = await buildRefactoringPlans({ graph, entities, audit, stats, production, remodeling });
  const scenarios = await buildRemodelingScenarios({ audit, stats, qaProduction, qaRemodeling, graph, entities, relationships, production, remodeling });
  const seed_proposals = buildSeedProposals({ scenarios, opportunities, refactoringPlans: refactoring_plans, auditFindings: audit_findings, production, remodeling });

  const tally = <T,>(items: readonly T[], key: (t: T) => string): Record<string, number> => {
    const out: Record<string, number> = {};
    for (const it of items) out[key(it)] = (out[key(it)] ?? 0) + 1;
    return out;
  };
  const integrity = await verifyCreativeEvidence({ entities, relationships, audit_findings, opportunities, refactoring_plans, scenarios, seed_proposals }, { production, remodeling, graph, stats });
  if (integrity.violations.length) {
    const byCode = Object.entries(tally(integrity.violations, (v) => v.code)).map(([k, n]) => `${k}×${n}`).join(', ');
    throw new Error(`Creative evidence integrity gate failed with ${integrity.violations.length} violation(s) [${byCode}]: ${integrity.violations.slice(0, 8).map((v) => `${v.code} at ${v.where} (${v.detail})`).join('; ')}`);
  }

  const ai_adapter = getAiAdapterStatus();
  const summary: CreativeArtifact['summary'] = {
    entities_total: entities.length,
    entities_by_kind: tally(entities, (e) => e.kind),
    relationships_total: relationships.length,
    relationships_by_type: tally(relationships, (r) => r.type),
    relationships_by_verification: tally(relationships, (r) => r.verification),
    audit_findings_total: audit_findings.length,
    audit_by_classification: tally(audit_findings, (f) => f.classification),
    opportunities_total: opportunities.length,
    refactoring_plans_total: refactoring_plans.length,
    scenarios_total: scenarios.length,
    seed_proposals_total: seed_proposals.length,
    citations_verified: integrity.citations_checked,
    references_verified: integrity.references_checked,
  };
  const core = {
    schema_version: 'reltroner-statistics-creative.v1' as const,
    rules_version: CREATIVE_RULES_VERSION,
    sources: { production_commit_sha: production.identity.commit_sha, remodeling_commit_sha: remodeling.identity.commit_sha },
    ai_adapter,
    summary,
    coverage,
    entities,
    relationships,
    audit_findings,
    opportunities,
    refactoring_plans,
    scenarios,
    seed_proposals,
  };
  return { ...core, generated_at, semantic_digest: sha256Hex(canonicalJson(core)) };
}
