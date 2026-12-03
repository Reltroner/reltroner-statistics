/**
 * RS-AUTO-INTEGRITY-009 Phase D.6 — Deterministic Remediation Evidence Bundle & Eligibility Engine.
 *
 * Pure TypeScript (depends only on domain/ and engine/). Zero I/O, zero patch generation,
 * zero source writes, deterministic code-unit ordering.
 *
 * Strictly distinguishes:
 *  - Deterministically remediable generated-data discrepancies (unambiguous ratified source formula)
 *  - Verified canon contradictions requiring creator decision
 *  - Intentional narrative ambiguity / unreliable narration / review aids
 *  - Remodeling proposal divergences (never silently promoted)
 *  - Insufficient evidence / coverage-lost issues (never automatically remediable)
 *  - Explicit verified 1-hop graph dependencies vs excluded non-transitive/candidate edges
 */
import type { CreativeArtifact, NarrativeAuditFinding } from '../../domain/creative.ts';
import type { KnowledgeGraph } from '../../domain/graph.ts';
import type { FindingLifecycleArtifact } from '../../domain/lifecycle.ts';
import {
  REMEDIATION_SCHEMA,
  type RemediationBundleFreshnessResult,
  type RemediationClaimOperand,
  type RemediationDependencyImpact,
  type RemediationEligibilityStatus,
  type RemediationEvidenceArtifact,
  type RemediationEvidenceBundle,
} from '../../domain/remediation.ts';
import { canonicalJson, codeUnitCompare } from '../canonical.ts';
import { sha256Hex } from '../git-objects.ts';
import { computeEvidenceRevision, computeStableIssueId } from './lifecycle.ts';

/**
 * Exact allowlist of single-record deterministic derived-data formula rules where the intended
 * derived total/ratio is uniquely established from ratified source inputs without any creator
 * editorial judgment (still ZERO patch generation in Phase D.6!).
 */
const DETERMINISTIC_DERIVED_DATA_RULE_PREFIXES: readonly string[] = Object.freeze([
  'nccm-sdi-components:',
  'nccm-spatial-known-area-sum',
  'nccm-spatial-envelope-sum',
  'profile-ancestry-derived:',
  'profile-surface-derived:',
  'profile-habitat-derived:',
  'qa-invariant:QA-GDP-IDENTITY',
  'qa-invariant:QA-GDP-PER-CAPITA',
  'qa-invariant:QA-POPULATION-TOTAL',
  'qa-invariant:QA-SDI-WEIGHTED',
  'qa-invariant:QA-TFR-WEIGHTED',
  'qa-invariant:QA-GROWTH-WEIGHTED',
  'qa-invariant:QA-GNI-PROXY',
]);

const EXPLICIT_DEPENDENCY_EDGE_TYPES = new Set([
  'DEPENDS_ON',
  'VALIDATES',
  'DERIVED_FROM',
  'CONSTRAINS',
  'CALCULATED_FROM',
]);

function isDeterministicDerivedRule(ruleId: string): boolean {
  return DETERMINISTIC_DERIVED_DATA_RULE_PREFIXES.some((prefix) =>
    prefix.endsWith(':') ? ruleId.startsWith(prefix) : ruleId === prefix,
  );
}

function classifyAuthority(f: NarrativeAuditFinding): 'PRODUCTION_CANON' | 'REMODELING_PROPOSAL' | 'MIXED_OR_REVIEW' {
  const sides = new Set(f.passages.map((p) => p.side));
  if (sides.size === 1 && sides.has('remodeling')) return 'REMODELING_PROPOSAL';
  if (sides.has('remodeling') && sides.has('production')) return 'REMODELING_PROPOSAL';
  if (f.category === 'DRAFT_PRODUCTION_DIVERGENCE') return 'REMODELING_PROPOSAL';
  if (sides.size === 1 && sides.has('production') && f.classification === 'VERIFIED_CONTRADICTION') {
    return 'PRODUCTION_CANON';
  }
  return 'MIXED_OR_REVIEW';
}

function assessEligibility(
  f: NarrativeAuditFinding,
  ruleId: string,
  authority: 'PRODUCTION_CANON' | 'REMODELING_PROPOSAL' | 'MIXED_OR_REVIEW',
): {
  eligibility: RemediationEligibilityStatus;
  deterministic_candidate: boolean;
  requires_creator_decision: boolean;
  rationale: string;
  verification: string[];
} {
  // 1. Explicit intentional storytelling ambiguity and unreliable narration are NEVER correction candidates
  if (
    f.classification === 'INTENTIONAL_AMBIGUITY'
    || f.classification === 'UNRELIABLE_NARRATOR_POSSIBILITY'
  ) {
    return {
      eligibility: 'INTENTIONAL_NARRATIVE_AMBIGUITY',
      deterministic_candidate: false,
      requires_creator_decision: false,
      rationale: `Classified as ${f.classification} (declared storytelling ambiguity or perspective boundary); never a correction candidate.`,
      verification: ['No automated edit required; preserve declared narrative ambiguity and perspective boundaries.'],
    };
  }

  // 2. Remodeling proposal divergence is NEVER silently promoted or remediated as production canon
  if (authority === 'REMODELING_PROPOSAL' || f.category === 'DRAFT_PRODUCTION_DIVERGENCE') {
    return {
      eligibility: 'REMODELING_PROPOSAL_DIVERGENCE',
      deterministic_candidate: false,
      requires_creator_decision: true,
      rationale: 'Involves remodeling proposal content; draft differences are never silently promoted into authoritative production canon.',
      verification: ['Review drift diff between production and remodeling before any creator-ratified adoption.'],
    };
  }

  // 3. Non-defect creative review boundary / confirmation notes
  if (f.classification === 'CREATIVE_REVIEW_CANDIDATE' && !f.is_defect) {
    return {
      eligibility: 'INTENTIONAL_NARRATIVE_AMBIGUITY',
      deterministic_candidate: false,
      requires_creator_decision: false,
      rationale: `Classified as non-defect ${f.classification} (epistemic boundary or documented review context); never a correction candidate.`,
      verification: ['No automated edit required; preserve documented canon boundary.'],
    };
  }

  // 3. Insufficient evidence / extraction coverage gaps
  if (f.classification === 'INSUFFICIENT_EVIDENCE' || ruleId.startsWith('extraction-coverage:')) {
    const isFormatGap = ruleId.startsWith('extraction-coverage:');
    return {
      eligibility: isFormatGap ? 'UNSUPPORTED_SOURCE_FORMAT' : 'INSUFFICIENT_EVIDENCE',
      deterministic_candidate: false,
      requires_creator_decision: false,
      rationale: isFormatGap
        ? 'Extraction coverage failed on an unparseable or unsupported source table/prose format; inspect source structure manually.'
        : 'Source declares unknowns or lacks sufficient authoritative evidence; never interpolate or fabricate canon values.',
      verification: ['Verify whether source format should be normalized or unknowns intentionally remain open.'],
    };
  }

  // 4. Deterministic generated-data / derived-value discrepancy on PRODUCTION_MAIN
  if (
    f.classification === 'VERIFIED_CONTRADICTION'
    && f.is_defect
    && authority === 'PRODUCTION_CANON'
    && f.evidence_mode === 'SINGLE_RECORD_INVARIANT'
    && isDeterministicDerivedRule(ruleId)
  ) {
    return {
      eligibility: 'DETERMINISTIC_GENERATED_DATA_DISCREPANCY',
      deterministic_candidate: true,
      requires_creator_decision: false,
      rationale: `Single-record production mathematical identity (${ruleId}) disagrees with its ratified source formula and operands; eligible as a deterministic derived-value evidence bundle (no patch generated in Phase D.6).`,
      verification: [
        `Re-execute ${ruleId} on pinned production snapshot and confirm invariant status transitions to EXECUTED_PASS.`,
        'Re-run npm run verify:baseline, pinned read-only pipeline, verifyCreativeEvidence, and lifecycle comparison to confirm RESOLVED_VERIFIED.',
      ],
    };
  }

  // 5. Verified canon contradiction or potential inconsistency between authoritative statements -> CREATOR_DECISION_REQUIRED!
  if (f.classification === 'VERIFIED_CONTRADICTION' || f.classification === 'POTENTIAL_INCONSISTENCY') {
    return {
      eligibility: 'CREATOR_DECISION_REQUIRED',
      deterministic_candidate: false,
      requires_creator_decision: true,
      rationale: `Authoritative canon claims or structural definitions conflict under ${ruleId}; Statistics never automatically chooses which canon statement prevails without explicit creator ratification.`,
      verification: [
        'Creator ratifies the authoritative intended value or resolution in Studio.',
        'Re-run pinned read-only pipeline and confirm exact claim-pair re-evaluation produces COMPATIBLE_AGREEMENT and RESOLVED_VERIFIED.',
      ],
    };
  }

  return {
    eligibility: 'INSUFFICIENT_EVIDENCE',
    deterministic_candidate: false,
    requires_creator_decision: true,
    rationale: 'Finding lacks deterministic remediation criteria; route for human review.',
    verification: ['Inspect cited evidence passages manually.'],
  };
}

/**
 * Bounded dependency-impact analysis strictly reusing existing KnowledgeGraph edges (§15).
 * NEVER promotes MENTIONS, CANDIDATE, or transitive reachability into verified causation,
 * jurisdiction, ownership, or control!
 */
function buildDependencyImpact(
  finding: NarrativeAuditFinding,
  graph: KnowledgeGraph,
): RemediationDependencyImpact {
  const directPaths = [...new Set(finding.passages.map((p) => p.path))].sort(codeUnitCompare);

  // Map affected entity IDs and cited file paths to exact KnowledgeGraph node IDs
  const seedNodes = new Set<string>();
  const graphNodeIds = new Set(graph.nodes.map((n) => n.id));
  for (const eid of finding.affected_entities) {
    if (graphNodeIds.has(eid)) seedNodes.add(eid);
    const prefixed = `entity:${eid}`;
    if (graphNodeIds.has(prefixed)) seedNodes.add(prefixed);
    if (eid.startsWith('nar:nation:')) {
      const slug = eid.slice('nar:nation:'.length);
      for (const candidate of [`country:${slug}`, `entity:country:${slug}`]) {
        if (graphNodeIds.has(candidate)) seedNodes.add(candidate);
      }
    }
  }
  const directPathSet = new Set(directPaths);
  for (const p of directPaths) {
    for (const candidate of [`document:${p}`, `dataset:${p}`, `file:${p}`]) {
      if (graphNodeIds.has(candidate)) seedNodes.add(candidate);
    }
  }
  for (const node of graph.nodes) {
    if (typeof node.attrs?.path === 'string' && directPathSet.has(node.attrs.path)) {
      seedNodes.add(node.id);
    }
  }

  const explicitDeps: RemediationDependencyImpact['explicit_verified_dependencies'] = [];
  const verifiedHop1Targets = new Set<string>();
  let excludedCount = 0;

  for (const edge of graph.edges) {
    const touchesSeed = seedNodes.has(edge.source) || seedNodes.has(edge.target);
    if (!touchesSeed) continue;
    const isExplicitDepType = EXPLICIT_DEPENDENCY_EDGE_TYPES.has(edge.type);

    if (isExplicitDepType && (edge.status === 'VERIFIED' || edge.status === 'DECLARED')) {
      explicitDeps.push({
        edge_type: edge.type,
        source_id: edge.source,
        target_id: edge.target,
        status: edge.status,
        evidence: edge.evidence,
      });
      const neighbor = seedNodes.has(edge.source) ? edge.target : edge.source;
      if (!seedNodes.has(neighbor)) verifiedHop1Targets.add(neighbor);
    } else {
      // MENTIONS, CANDIDATE, and non-dependency edges are strictly excluded from verified impact!
      excludedCount++;
    }
  }

  // Bounded 2-hop potential (unverified) downstream nodes ONLY via verified dependency edges — explicitly separated!
  const potentialHop2 = new Set<string>();
  for (const edge of graph.edges) {
    if (!EXPLICIT_DEPENDENCY_EDGE_TYPES.has(edge.type) || edge.status === 'CANDIDATE') continue;
    if (verifiedHop1Targets.has(edge.source) && !seedNodes.has(edge.target) && !verifiedHop1Targets.has(edge.target)) {
      potentialHop2.add(edge.target);
    } else if (verifiedHop1Targets.has(edge.target) && !seedNodes.has(edge.source) && !verifiedHop1Targets.has(edge.source)) {
      potentialHop2.add(edge.source);
    }
  }

  explicitDeps.sort((a, b) =>
    codeUnitCompare(`${a.edge_type}|${a.source_id}|${a.target_id}`, `${b.edge_type}|${b.source_id}|${b.target_id}`),
  );

  const unknownDownstream = [
    'Unstructured narrative prose cross-references outside verified KnowledgeGraph DEPENDS_ON/VALIDATES edges are not exhaustively enumerated.',
    'Transitive graph reachability is never promoted to verified causation, legal jurisdiction, ownership, or institutional control.',
  ];
  if (seedNodes.size === 0) {
    unknownDownstream.push('Affected entities/documents had no direct node anchor in the current KnowledgeGraph; downstream impact is unknown.');
  }

  return {
    direct_evidence_paths: directPaths,
    explicit_verified_dependencies: explicitDeps.slice(0, 25),
    derived_potential_impact_nodes: [...potentialHop2].sort(codeUnitCompare).slice(0, 25),
    excluded_non_transitive_or_candidate_edges: excludedCount,
    unknown_downstream_dependencies: unknownDownstream,
    impact_scope_note: 'Bounded to direct evidence files, verified/declared 1-hop structural dependencies, and clearly labeled 2-hop potential impact nodes; non-transitive and candidate/co-occurrence edges are excluded.',
  };
}

export interface BuildRemediationEvidenceInput {
  creative: CreativeArtifact;
  graph: KnowledgeGraph;
  lifecycle: FindingLifecycleArtifact | null;
  generated_at?: string;
}

/**
 * Deterministically build schema-validated remediation evidence bundles and eligibility
 * assessments from verified Creative, KnowledgeGraph, and FindingLifecycle artifacts.
 */
export function buildRemediationEvidenceArtifact(input: BuildRemediationEvidenceInput): RemediationEvidenceArtifact {
  const { creative, graph, lifecycle } = input;
  const generated_at = input.generated_at ?? creative.generated_at;
  const realFindings = creative.audit_findings.filter((f) => !f.synthetic);

  const lifecycleByFindingId = new Map<string, FindingLifecycleArtifact['transitions'][number]>();
  if (lifecycle) {
    for (const tr of lifecycle.transitions) {
      if (tr.current_finding_id) lifecycleByFindingId.set(tr.current_finding_id, tr);
    }
  }

  const bundles: RemediationEvidenceBundle[] = realFindings
    .map((f) => {
      const issue_id = f.issue_id ?? computeStableIssueId(f);
      const evidence_revision = f.evidence_revision ?? computeEvidenceRevision(f);
      const applicable_rule = f.rule_id ?? `audit:${f.category.toLowerCase()}`;
      const authority_classification = classifyAuthority(f);
      const assessment = assessEligibility(f, applicable_rule, authority_classification);
      const tr = lifecycleByFindingId.get(f.id) ?? null;

      const claim_operands: RemediationClaimOperand[] = f.passages.map((p) => ({
        side: p.side,
        path: p.path,
        locator: p.locator,
        entity_id: p.claim_context?.entity_id ?? null,
        predicate: p.claim_context?.predicate ?? null,
        scope: p.claim_context?.scope ?? null,
        unit: p.claim_context?.unit ?? null,
        temporal_ref: p.claim_context?.temporal_ref ?? null,
        denominator: p.claim_context?.denominator ?? null,
        measurement_context: p.claim_context?.measurement_context ?? null,
        authority: p.claim_context?.authority ?? null,
        excerpt: p.quote,
      }));

      const uniq = (vals: Array<string | null>) =>
        [...new Set(vals.filter((v): v is string => Boolean(v)))].sort(codeUnitCompare);

      const bundle_id = `REM-${sha256Hex(`${issue_id}|${evidence_revision}|${creative.sources.production_commit_sha}|${creative.sources.remodeling_commit_sha}`).slice(0, 12).toUpperCase()}`;

      return {
        bundle_id,
        issue_id,
        finding_id: f.id,
        evidence_revision,
        category: f.category,
        classification: f.classification,
        lifecycle_state: tr?.state ?? null,
        title: f.title,
        affected_entities: [...f.affected_entities].sort(codeUnitCompare),
        applicable_rule,
        authority_classification,
        eligibility: assessment.eligibility,
        deterministic_candidate: assessment.deterministic_candidate,
        requires_creator_decision: assessment.requires_creator_decision,
        eligibility_rationale: assessment.rationale,
        source_locators: f.passages.map((p) => ({
          side: p.side,
          repository: p.repository,
          commit_sha: p.commit_sha,
          path: p.path,
          blob_sha: p.blob_sha,
          line: p.line,
          locator: p.locator,
          quote: p.quote,
        })),
        claim_operands,
        context_summary: {
          measurement_units: uniq(claim_operands.map((o) => o.unit)),
          denominators: uniq(claim_operands.map((o) => o.denominator)),
          temporal_refs: uniq(claim_operands.map((o) => o.temporal_ref)),
          scopes: uniq(claim_operands.map((o) => o.scope)),
        },
        dependency_impact: buildDependencyImpact(f, graph),
        required_post_correction_verification: assessment.verification,
        patch_generated: false as const,
        source_write_performed: false as const,
        auto_remediation_authorized: false as const,
      };
    })
    .sort((a, b) => codeUnitCompare(`${a.issue_id}|${a.finding_id}`, `${b.issue_id}|${b.finding_id}`));

  // Explicitly record COVERAGE_LOST lifecycle transitions as NON-remediable exclusions (Scenario 16!)
  const coverage_lost_exclusions = (lifecycle?.transitions ?? [])
    .filter((t) => t.state === 'COVERAGE_LOST' && t.previous_issue_id !== null)
    .map((t) => ({
      issue_id: t.previous_issue_id!,
      previous_finding_id: t.previous_finding_id,
      transition_basis: t.transition_basis,
      eligibility: (t.transition_basis === 'UNSUPPORTED_SOURCE_FORMAT' ? 'UNSUPPORTED_SOURCE_FORMAT' : 'INSUFFICIENT_EVIDENCE') as 'UNSUPPORTED_SOURCE_FORMAT' | 'INSUFFICIENT_EVIDENCE',
      rationale: `Issue lost verification coverage (${t.transition_basis}) and is strictly excluded from automatic remediation eligibility.`,
    }))
    .sort((a, b) => codeUnitCompare(a.issue_id, b.issue_id));

  const countElig = (s: RemediationEligibilityStatus) => bundles.filter((b) => b.eligibility === s).length;

  const core = {
    schema_version: REMEDIATION_SCHEMA,
    rules_version: creative.rules_version,
    sources: {
      production_commit_sha: creative.sources.production_commit_sha,
      remodeling_commit_sha: creative.sources.remodeling_commit_sha,
    },
    write_back_boundary: {
      source_writes_enabled: false as const,
      patch_generation_enabled: false as const,
      automated_pr_creation_enabled: false as const,
      phase_e_status: 'NOT_IMPLEMENTED_DEFERRED' as const,
    },
    summary: {
      total_bundles: bundles.length,
      deterministic_generated_data_discrepancies: countElig('DETERMINISTIC_GENERATED_DATA_DISCREPANCY'),
      creator_decisions_required: countElig('CREATOR_DECISION_REQUIRED'),
      insufficient_evidence: countElig('INSUFFICIENT_EVIDENCE'),
      intentional_narrative_ambiguity: countElig('INTENTIONAL_NARRATIVE_AMBIGUITY'),
      remodeling_proposal_divergence: countElig('REMODELING_PROPOSAL_DIVERGENCE'),
      historical_or_superseded_variation: countElig('HISTORICAL_OR_SUPERSEDED_VARIATION'),
      unsupported_source_format: countElig('UNSUPPORTED_SOURCE_FORMAT'),
      structurally_invalid_source_dataset: countElig('STRUCTURALLY_INVALID_SOURCE_DATASET'),
      engineering_or_infrastructure_failure: countElig('ENGINEERING_OR_INFRASTRUCTURE_FAILURE'),
      coverage_lost_excluded: coverage_lost_exclusions.length,
    },
    bundles,
    coverage_lost_exclusions,
    limitations: [
      'Phase D.6 emits evidence bundles and eligibility classifications only; no patch text, source writes, or Studio/Remodeling PRs are generated.',
      'Verified canon contradictions between equally authoritative sources always classify as CREATOR_DECISION_REQUIRED.',
      'Evidence bundles become ineligible automatically if the underlying issue evidence_revision or pinned source commit changes.',
      'Dependency impact excludes MENTIONS, CANDIDATE, and unsupported transitive edges; complete prose downstream coverage is not claimed.',
    ],
  };

  return {
    ...core,
    generated_at,
    semantic_digest: sha256Hex(canonicalJson(core)),
  };
}

/**
 * Verify that a previously generated remediation evidence bundle is still fresh and eligible
 * against the current verified CreativeArtifact and optional FindingLifecycleArtifact (Scenario 17!).
 */
export function validateRemediationBundleFreshness(
  bundle: Pick<RemediationEvidenceBundle, 'issue_id' | 'evidence_revision' | 'source_locators' | 'deterministic_candidate'>,
  currentCreative: CreativeArtifact,
  currentLifecycle?: FindingLifecycleArtifact | null,
): RemediationBundleFreshnessResult {
  // Check source commit match first
  for (const loc of bundle.source_locators) {
    const expectedSha = loc.side === 'production'
      ? currentCreative.sources.production_commit_sha
      : currentCreative.sources.remodeling_commit_sha;
    if (loc.commit_sha !== expectedSha) {
      return {
        valid: false,
        status: 'SOURCE_COMMIT_MISMATCH',
        reason: `Bundle cites ${loc.side} commit ${loc.commit_sha.slice(0, 12)}, but current snapshot is at ${expectedSha.slice(0, 12)}.`,
        bundle_issue_id: bundle.issue_id,
        bundle_evidence_revision: bundle.evidence_revision,
        current_evidence_revision: null,
      };
    }
  }

  // Check if issue transitioned to COVERAGE_LOST
  if (currentLifecycle?.transitions.some((t) => t.previous_issue_id === bundle.issue_id && t.state === 'COVERAGE_LOST')) {
    return {
      valid: false,
      status: 'COVERAGE_LOST_INELIGIBLE',
      reason: `Issue ${bundle.issue_id} transitioned to COVERAGE_LOST and is no longer eligible for remediation.`,
      bundle_issue_id: bundle.issue_id,
      bundle_evidence_revision: bundle.evidence_revision,
      current_evidence_revision: null,
    };
  }

  const currentFinding = currentCreative.audit_findings.find(
    (f) => !f.synthetic && (f.issue_id ?? computeStableIssueId(f)) === bundle.issue_id,
  );
  if (!currentFinding) {
    return {
      valid: false,
      status: 'ISSUE_NO_LONGER_ACTIVE',
      reason: `Issue ${bundle.issue_id} is no longer active in the current creative artifact.`,
      bundle_issue_id: bundle.issue_id,
      bundle_evidence_revision: bundle.evidence_revision,
      current_evidence_revision: null,
    };
  }

  const curRev = currentFinding.evidence_revision ?? computeEvidenceRevision(currentFinding);
  if (curRev !== bundle.evidence_revision) {
    return {
      valid: false,
      status: 'STALE_EVIDENCE_REVISION',
      reason: `Bundle evidence_revision (${bundle.evidence_revision}) is stale compared to current evidence_revision (${curRev}).`,
      bundle_issue_id: bundle.issue_id,
      bundle_evidence_revision: bundle.evidence_revision,
      current_evidence_revision: curRev,
    };
  }

  return {
    valid: true,
    status: 'FRESH_ELIGIBLE',
    reason: `Bundle matches active issue ${bundle.issue_id} at exact evidence_revision ${curRev}.`,
    bundle_issue_id: bundle.issue_id,
    bundle_evidence_revision: bundle.evidence_revision,
    current_evidence_revision: curRev,
  };
}
