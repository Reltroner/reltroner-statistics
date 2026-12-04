/**
 * RS-AUTO-INTEGRITY-009 Phase D.5 — Pure Deterministic Finding Lifecycle, Evidence Revision,
 * Coverage Telemetry & Bounded Trend Tracking Engine.
 *
 * Pure TypeScript (depends only on domain/ and engine/). Zero I/O, zero wall-clock reads,
 * zero external dependencies, deterministic code-unit ordering.
 */
import type {
  CreativeArtifact,
  NarrativeAuditFinding,
  NarrativePassageRef,
} from '../../domain/creative.ts';
import type { Audit } from '../../domain/finding.ts';
import {
  LIFECYCLE_SCHEMA,
  type ClaimOperandRef,
  type ClaimSlotStatus,
  type EvaluatedClaimPair,
  type EvaluatedClaimSlot,
  type FindingLifecycleArtifact,
  type FindingLifecycleState,
  type FindingLifecycleTransition,
  type InvariantEvaluationRecord,
  type LifecycleBaselineProvenance,
  type LifecycleBaselineStalenessResult,
  type LifecycleCoverageStatus,
  type LifecycleTransitionBasis,
  type PublishedFactAuditCoverage,
  type ReopeningStatus,
  type RuleExecutionRecord,
  type SnapshotLifecycleIdentity,
  type VerifiedResolutionHistoryEntry,
} from '../../domain/lifecycle.ts';
import { canonicalJson, codeUnitCompare } from '../canonical.ts';
import { sha256Hex } from '../git-objects.ts';
import type { ComparableFact, FactConsistencyAuditOutput } from './fact-consistency.ts';

function structuralLocator(p: NarrativePassageRef): string {
  if (p.path.endsWith('.json')) return p.locator.trim();
  // Strip line-number suffix (`path#L123`) so unrelated line shifts never churn identity or revision
  const stripped = p.locator.replace(/#L\d+$/i, '').trim();
  return stripped || p.path;
}

function passageSlotToken(p: NarrativePassageRef): string {
  if (p.path.endsWith('.json')) return `${p.side}:${p.path}#${p.locator.trim()}`;
  const semanticSlot = p.claim_context?.slot ?? p.claim_context?.rule_id;
  return `${p.side}:${p.path}#${semanticSlot ? semanticSlot.trim() : structuralLocator(p)}`;
}

function factToOperandRef(f: ComparableFact): ClaimOperandRef {
  const slot = f.claim_slot ?? (f.path.endsWith('.json') ? f.locator.trim() : f.rule_id);
  const unit = f.normalized_unit ?? f.unit;
  return {
    side: f.source_side,
    path: f.path,
    slot,
    rule_id: f.rule_id || null,
    unit,
    denominator: f.denominator ?? null,
    measurement_context: f.price_basis ?? f.metric_id ?? null,
    authority: f.canon_status ?? null,
  };
}

function passageToOperandRef(p: NarrativePassageRef): ClaimOperandRef {
  const ctx = p.claim_context;
  const slot = p.path.endsWith('.json')
    ? p.locator.trim()
    : (ctx?.slot ?? ctx?.rule_id ?? structuralLocator(p));
  return {
    side: p.side,
    path: p.path,
    slot,
    rule_id: ctx?.rule_id ?? null,
    unit: ctx?.unit ?? '',
    denominator: ctx?.denominator ?? null,
    measurement_context: ctx?.measurement_context ?? null,
    authority: ctx?.authority ?? null,
  };
}

function operandSortKey(op: ClaimOperandRef): string {
  return `${op.side}|${op.path}|${op.slot}|${op.rule_id ?? ''}|${op.unit}|${op.denominator ?? ''}|${op.measurement_context ?? ''}|${op.authority ?? ''}`;
}

function operandMatches(expected: ClaimOperandRef, actual: ClaimOperandRef): boolean {
  if (expected.side !== actual.side || expected.path !== actual.path) return false;
  // Require matching structural slot when the expected operand recorded one (not just raw markdown path)
  const expectedHasSpecificSlot = expected.path.endsWith('.json') || expected.slot !== expected.path;
  if (expectedHasSpecificSlot && actual.slot && expected.slot !== actual.slot) {
    // Allow legacy rule_id-only slot to match new `rule_id@heading:label` slot on the same path
    if (!(actual.slot.startsWith(`${expected.slot}@`) || expected.slot.startsWith(`${actual.slot}@`))) {
      return false;
    }
  }
  if (expected.rule_id && actual.rule_id && expected.rule_id !== actual.rule_id) return false;
  if (expected.denominator && actual.denominator && expected.denominator !== actual.denominator) return false;
  if (expected.measurement_context && actual.measurement_context && expected.measurement_context !== actual.measurement_context) return false;
  return true;
}

/**
 * Derive a concise, stable rule family identifier from a narrative audit finding key.
 */
export function deriveFindingRuleId(key: string, finding: Pick<NarrativeAuditFinding, 'category' | 'passages'>): string {
  if (key.startsWith('fact-conflict:')) {
    const pred = key.split(':')[1] ?? 'fact';
    return `fact-conflict:${pred}`;
  }
  if (key.startsWith('extraction-coverage:')) {
    const pred = key.split(':')[1] ?? 'extraction';
    return `extraction-coverage:${pred}`;
  }
  if (
    key.startsWith('nccm-sdi-components:')
    || key.startsWith('nccm-spatial-surface-sum:')
    || key.startsWith('nccm-spatial-habitat-sum:')
    || key === 'nccm-spatial-known-area-sum'
    || key === 'nccm-spatial-envelope-sum'
    || key.startsWith('profile-ancestry-derived:')
    || key.startsWith('profile-surface-derived:')
    || key.startsWith('profile-habitat-derived:')
    || key.startsWith('profile-ancestry-sum:')
    || key.startsWith('profile-surface-sum:')
    || key.startsWith('profile-habitat-sum:')
  ) {
    return key;
  }
  if (key.startsWith('inst-rule-conflict:')) return 'inst-rule-conflict';
  if (key.startsWith('tech-capability-usage-conflict:')) return 'tech-capability-usage-conflict';
  if (key.startsWith('exclusive-office-conflict:')) return 'exclusive-office-conflict';
  if (key.startsWith('chrono-inverted-interval:') || key.startsWith('chrono-inverted:')) return 'chrono-inverted-interval';
  if (key.startsWith('timeline-inverted-heading:')) return 'timeline-inverted-heading';
  if (key.startsWith('pre-foundation-ancestral:') || key.startsWith('event-before-foundation:') || key.startsWith('event-before-foundation-review:')) {
    return 'pre-foundation-event-ordering';
  }
  if (key.startsWith('chrono-treaty-sequence:')) return 'chrono-treaty-sequence';
  if (key.startsWith('chrono-prerequisite:')) return 'chrono-prerequisite';
  if (key.startsWith('chrono-strict-cycle:')) return 'chrono-strict-cycle';
  if (key.startsWith('chrono-institution-')) return 'chrono-institution-boundary';
  if (key.startsWith('qa-fail:')) return `qa-invariant:${key.split(':')[2] ?? 'check'}`;
  if (key.startsWith('duplicate-def:')) return 'duplicate-entity-definition';
  if (key.startsWith('missing-source-doc:')) return 'missing-source-document';
  if (key.startsWith('unreliable-narrator:')) return 'unreliable-narrator-guard';
  if (key.startsWith('intentional-ambiguity:')) return 'intentional-ambiguity-guard';
  if (key.startsWith('draft-divergence:')) return 'draft-production-divergence';
  const preds = [...new Set(finding.passages.map((p) => p.claim_context?.predicate).filter((x): x is string => Boolean(x)))].sort(codeUnitCompare);
  return preds.length > 0 ? `audit:${finding.category.toLowerCase()}:${preds.join('+')}` : `audit:${finding.category.toLowerCase()}`;
}

/**
 * Compute a stable underlying issue lineage ID (`ISS-<12-HEX>`).
 *
 * Derived strictly from structural finding semantics so it is:
 *  - independent of `classification` (reclassifications preserve lineage),
 *  - independent of conflicting claim values (value edits preserve lineage),
 *  - independent of line numbers, blob SHAs, commit SHAs, timestamps, and display titles,
 *  - backwards-compatible with Phase D.4 baseline findings that did not persist `issue_id`,
 *  - discriminating between distinct issues sharing the same Markdown documents, entity,
 *    predicate, scope, and period via stable structural claim-slot discriminators.
 */
export function computeStableIssueId(
  finding: Pick<NarrativeAuditFinding, 'category' | 'affected_entities' | 'passages' | 'id' | 'rule_id'>,
  semanticKey?: string,
): string {
  const ctxs = finding.passages
    .map((p) => p.claim_context)
    .filter((c): c is NonNullable<NarrativePassageRef['claim_context']> => Boolean(c));

  // Bucket 1: Context-grounded findings (cross-document fact contradictions, numerical,
  // chronology, treaty/institution/prerequisite/cycle, continuity, and pre-foundation checks).
  if (ctxs.length > 0) {
    const entities = [...new Set(ctxs.map((c) => c.entity_id))].sort(codeUnitCompare);
    const preds = [...new Set(ctxs.map((c) => c.predicate))].sort(codeUnitCompare);
    const scopes = [...new Set(ctxs.map((c) => c.scope))].sort(codeUnitCompare);
    const periods = [...new Set(ctxs.map((c) => c.temporal_ref))].sort(codeUnitCompare);
    const slots = finding.passages.map(passageSlotToken).sort(codeUnitCompare);
    const basis = `issue:ctx|${finding.category}|${entities.join(',')}|${preds.join(',')}|${scopes.join(',')}|${periods.join(',')}|${slots.join('|')}`;
    return `ISS-${sha256Hex(basis).slice(0, 12).toUpperCase()}`;
  }

  // Bucket 2: Structural / boundary / QA / coverage findings without passage claim_context.
  if (finding.category === 'DRAFT_PRODUCTION_DIVERGENCE') {
    return `ISS-${sha256Hex('issue:struct|DRAFT_PRODUCTION_DIVERGENCE').slice(0, 12).toUpperCase()}`;
  }
  const slots = finding.passages
    .map((p) => `${p.side}:${p.path}#${structuralLocator(p)}`)
    .sort(codeUnitCompare);
  const entities = [...finding.affected_entities].sort(codeUnitCompare);
  let extraDisc = '';
  if (semanticKey?.startsWith('extraction-coverage:')) {
    extraDisc = semanticKey.replace(/:\d+$/, '');
  } else if (finding.rule_id?.startsWith('extraction-coverage:')) {
    extraDisc = finding.rule_id;
  } else if (semanticKey?.startsWith('qa-fail:')) {
    extraDisc = semanticKey;
  } else if (finding.rule_id?.startsWith('qa-invariant:')) {
    extraDisc = finding.rule_id;
  } else if (semanticKey?.startsWith('timeline-inverted-heading:')) {
    const parts = semanticKey.split(':');
    extraDisc = `${parts[0]}:${parts[1] ?? ''}:${parts.slice(4).join(':')}`;
  } else if (semanticKey?.startsWith('nccm-') || semanticKey?.startsWith('profile-')) {
    extraDisc = semanticKey;
  } else if (finding.rule_id?.startsWith('nccm-') || finding.rule_id?.startsWith('profile-')) {
    extraDisc = finding.rule_id;
  }

  const basis = extraDisc
    ? `issue:struct|${finding.category}|${entities.join(',')}|${slots.join('|')}|${extraDisc}`
    : `issue:struct|${finding.category}|${entities.join(',')}|${slots.join('|')}`;
  return `ISS-${sha256Hex(basis).slice(0, 12).toUpperCase()}`;
}

/**
 * Compute a deterministic evidence revision digest (`EVR-<12-HEX>`) capturing current
 * classification, defect status, and canonical passage evidence WITHOUT line numbers,
 * blob SHAs, commit SHAs, or timestamps.
 */
export function computeEvidenceRevision(
  finding: Pick<NarrativeAuditFinding, 'category' | 'classification' | 'is_defect' | 'passages'>,
): string {
  const normalizedPassages = finding.passages
    .map((p) => ({
      side: p.side,
      path: p.path,
      locator: structuralLocator(p),
      quote: p.quote.trim(),
      claim_context: p.claim_context ?? null,
    }))
    .sort((a, b) =>
      codeUnitCompare(
        `${a.side}|${a.path}|${a.locator}|${a.quote}`,
        `${b.side}|${b.path}|${b.locator}|${b.quote}`,
      ),
    );
  const payload = {
    category: finding.category,
    classification: finding.classification,
    is_defect: finding.is_defect,
    passages: normalizedPassages,
  };
  return `EVR-${sha256Hex(canonicalJson(payload)).slice(0, 12).toUpperCase()}`;
}

/**
 * Convert the existing `runFactConsistencyAudit()` output into the compact, schema-validated,
 * manifest-protected `PublishedFactAuditCoverage` persisted in `CreativeArtifact` (zero duplicate extraction).
 */
export function buildPublishedFactAuditCoverage(
  factAudit: FactConsistencyAuditOutput,
  extraRulesExecuted: readonly string[] = [],
  invariantsEvaluated: readonly InvariantEvaluationRecord[] = [],
  ruleExecutionsInput: readonly RuleExecutionRecord[] = [],
): PublishedFactAuditCoverage {
  const cov = factAudit.coverage;
  const inspectedDocsSet = new Set<string>();

  for (const f of factAudit.facts) {
    inspectedDocsSet.add(`${f.source_side}:${f.path}`);
  }
  for (const fail of cov.extraction_failures) {
    inspectedDocsSet.add(`production:${fail.path}`);
  }
  if (cov.inspected_document_paths) {
    for (const dp of cov.inspected_document_paths) inspectedDocsSet.add(dp);
  }

  // Deduplicate and merge rule execution telemetry (never equates observed fact rule IDs alone with execution status)
  const ruleExecMap = new Map<string, RuleExecutionRecord>();
  const addRuleExec = (rec: RuleExecutionRecord) => {
    const existing = ruleExecMap.get(rec.rule_id);
    if (!existing) {
      ruleExecMap.set(rec.rule_id, { ...rec });
    } else {
      // Preserve EXECUTED/FAILED precedence over SKIPPED/NOT_APPLICABLE when merged
      const rank = (s: RuleExecutionRecord['status']) => (s === 'FAILED' ? 3 : s === 'EXECUTED' ? 2 : s === 'SKIPPED' ? 1 : 0);
      if (rank(rec.status) > rank(existing.status)) existing.status = rec.status;
      existing.facts_extracted = Math.max(existing.facts_extracted, rec.facts_extracted);
      existing.checks_evaluated = Math.max(existing.checks_evaluated, rec.checks_evaluated);
      if (!existing.reason && rec.reason) existing.reason = rec.reason;
    }
  };
  for (const r of factAudit.rule_executions ?? []) addRuleExec(r);
  for (const r of ruleExecutionsInput) addRuleExec(r);
  for (const rid of extraRulesExecuted) {
    if (!ruleExecMap.has(rid)) {
      ruleExecMap.set(rid, {
        rule_id: rid,
        family: 'audit',
        status: 'EXECUTED',
        facts_extracted: 0,
        checks_evaluated: 1,
        reason: null,
      });
    }
  }
  const rule_executions = [...ruleExecMap.values()].sort((a, b) => codeUnitCompare(a.rule_id, b.rule_id));
  const rules_executed = rule_executions
    .filter((r) => r.status === 'EXECUTED')
    .map((r) => r.rule_id);

  // Aggregate claim slots (kept for backwards compatibility) AND exact evaluated claim pairs (§3.1)
  const slotMap = new Map<string, {
    entity_id: string;
    predicate: string;
    scope: string;
    temporal_ref: string;
    paths: Set<string>;
    outcomes: Set<string>;
  }>();

  const ensureSlot = (entity_id: string, predicate: string, scope: string, temporal_ref: string) => {
    const k = `${entity_id}|${predicate}|${scope}|${temporal_ref}`;
    let slot = slotMap.get(k);
    if (!slot) {
      slot = { entity_id, predicate, scope, temporal_ref, paths: new Set<string>(), outcomes: new Set<string>() };
      slotMap.set(k, slot);
    }
    return slot;
  };

  for (const f of factAudit.facts) {
    if (f.source_side !== 'production') continue;
    const slot = ensureSlot(f.entity_id, f.predicate, f.scope, f.temporal_ref);
    slot.paths.add(f.path);
  }

  const pairMap = new Map<string, EvaluatedClaimPair>();
  for (const cmp of factAudit.comparisons) {
    if (cmp.a.source_side === 'production' && cmp.b.source_side === 'production' && cmp.a.scope === cmp.b.scope && cmp.a.temporal_ref === cmp.b.temporal_ref) {
      const slot = ensureSlot(cmp.a.entity_id, cmp.a.predicate, cmp.a.scope, cmp.a.temporal_ref);
      slot.paths.add(cmp.a.path);
      slot.paths.add(cmp.b.path);
      slot.outcomes.add(cmp.outcome);
    }

    // Persist exact claim-pair comparison evidence for every same-entity production comparison
    if (cmp.a.source_side === 'production' && cmp.b.source_side === 'production') {
      const refA = factToOperandRef(cmp.a);
      const refB = factToOperandRef(cmp.b);
      const [operand_a, operand_b] = codeUnitCompare(operandSortKey(refA), operandSortKey(refB)) <= 0
        ? [refA, refB]
        : [refB, refA];
      const pairKey = `${cmp.a.entity_id}|${cmp.a.predicate}|${cmp.a.scope}|${cmp.a.temporal_ref}|${operandSortKey(operand_a)}|${operandSortKey(operand_b)}|${cmp.outcome}`;
      if (!pairMap.has(pairKey)) {
        pairMap.set(pairKey, {
          entity_id: cmp.a.entity_id,
          predicate: cmp.a.predicate,
          scope: cmp.a.scope,
          temporal_ref: cmp.a.temporal_ref,
          operand_a,
          operand_b,
          outcome: cmp.outcome,
        });
      }
    }
  }

  const evaluated_claim_slots: EvaluatedClaimSlot[] = [...slotMap.entries()]
    .sort(([a], [b]) => codeUnitCompare(a, b))
    .map(([, s]) => {
      let status: ClaimSlotStatus = 'EXTRACTED_ONLY';
      if (s.outcomes.has('VERIFIED_CONTRADICTION') || s.outcomes.has('POTENTIAL_INCONSISTENCY')) {
        status = 'CONFLICT';
      } else if (s.outcomes.has('COMPATIBLE_AGREEMENT') && !s.outcomes.has('INSUFFICIENT_EVIDENCE')) {
        status = 'COMPATIBLE';
      } else if (s.outcomes.has('INSUFFICIENT_EVIDENCE')) {
        status = 'INSUFFICIENT';
      } else if (s.outcomes.has('REMODELING_PROPOSAL')) {
        status = 'PROPOSAL';
      }
      return {
        entity_id: s.entity_id,
        predicate: s.predicate,
        scope: s.scope,
        temporal_ref: s.temporal_ref,
        paths: [...s.paths].sort(codeUnitCompare),
        status,
      };
    });

  const evaluated_claim_pairs = [...pairMap.entries()]
    .sort(([a], [b]) => codeUnitCompare(a, b))
    .map(([, p]) => p);

  // Deduplicate and sort positive invariant evaluations (§3.2)
  const invMap = new Map<string, InvariantEvaluationRecord>();
  for (const rec of [...(factAudit.invariants_evaluated ?? []), ...invariantsEvaluated]) {
    const k = `${rec.side}|${rec.rule_id}|${rec.path}|${rec.locator}|${rec.entity_id ?? ''}`;
    if (!invMap.has(k)) invMap.set(k, rec);
  }
  const invariant_evaluations = [...invMap.entries()]
    .sort(([a], [b]) => codeUnitCompare(a, b))
    .map(([, r]) => r);

  const sortedFactsByPred: Record<string, number> = {};
  for (const k of Object.keys(cov.facts_by_predicate).sort(codeUnitCompare)) {
    sortedFactsByPred[k] = cov.facts_by_predicate[k]!;
  }

  return {
    rules_executed,
    supported_fact_families: [...cov.supported_fact_families],
    populated_fact_families: [...cov.populated_fact_families],
    populated_assigned_fact_families: [...cov.populated_assigned_fact_families],
    total_corpus_documents: cov.total_corpus_documents,
    eligible_documents: cov.eligible_documents,
    inspected_documents: cov.inspected_documents,
    inspected_document_paths: [...inspectedDocsSet].sort(codeUnitCompare),
    claims_inspected: cov.facts_extracted + cov.extraction_failures.length,
    facts_extracted: cov.facts_extracted,
    extracted_production_facts: cov.extracted_production_facts,
    extracted_remodeling_facts: cov.extracted_remodeling_facts,
    extracted_assigned_facts: cov.extracted_assigned_facts,
    extracted_unknown_facts: cov.extracted_unknown_facts,
    facts_by_predicate: sortedFactsByPred,
    pairs_compared: cov.pairs_compared,
    comparisons_by_outcome: {
      compatible_agreement: cov.agreements,
      exact_agreement: cov.exact_agreements,
      rounded_agreement: cov.rounded_agreements,
      verified_contradiction: cov.contradictions,
      potential_inconsistency: cov.potential_inconsistencies,
      remodeling_proposal: cov.proposal_comparisons,
      incompatible_scope_or_unit: cov.incompatible_scope_or_units,
      historical_variation: cov.historical_variation,
      scenario_or_estimate: cov.scenario_or_estimate,
      insufficient_evidence: cov.insufficient_evidence,
    },
    missing_source_documents: [...cov.missing_source_documents].sort(codeUnitCompare),
    extraction_failures: cov.extraction_failures
      .map((fail) => ({
        entity_id: fail.entity_id,
        entity_label: fail.entity_label,
        predicate: fail.predicate,
        path: fail.path,
        line: fail.line,
        locator: fail.locator,
        quote: fail.quote,
        reason: fail.reason,
      }))
      .sort((a, b) => codeUnitCompare(`${a.path}|${a.predicate}|${a.entity_id}|${a.line ?? 0}`, `${b.path}|${b.predicate}|${b.entity_id}|${b.line ?? 0}`)),
    unsupported_formats: [...cov.unsupported_formats],
    evaluated_claim_slots,
    evaluated_claim_pairs,
    invariant_evaluations,
    rule_executions,
  };
}

export interface LifecycleSnapshotInput {
  statistics_commit: string | null;
  creative: CreativeArtifact;
  audit: Pick<Audit, 'rules_version' | 'semantic_digest' | 'summary'>;
  manifest_sha256: string | null;
  /** Provenance class of this snapshot (distinguishes verified live deployment vs local/historical artifact). */
  provenance?: LifecycleBaselineProvenance;
  verified_deployment_run_id?: number | null;
  verified_artifact_id?: number | null;
  verified_artifact_name?: string | null;
  verified_deployment_job?: string | null;
  /** Optional verified prior resolution history from a previously verified `lifecycle.json`. */
  verified_resolution_history?: readonly VerifiedResolutionHistoryEntry[];
}

export interface ComputeFindingLifecycleInput {
  current: LifecycleSnapshotInput;
  baseline: LifecycleSnapshotInput | null;
  baseline_unavailable_reason?: string | null;
  generated_at?: string;
}

const DEFAULT_RETENTION_POLICY: FindingLifecycleArtifact['retention_policy'] = {
  mechanism: 'Explicit bounded snapshot comparison anchored to verified live-deployment GitHub Actions artifacts (site-<sha> / analysis-release-<run_id>) or explicitly verified local/historical artifacts (no external database, server, event bus, or Git-committed lifecycle state).',
  local_retention: 'Single immediate previous verified build retained in local artifacts.previous/ across pipeline swaps.',
  ci_artifact_retention_days: 14,
  release_artifact_retention_days: 90,
  git_commit_state_storage: false,
  limitations: [
    'Multi-step reopening history beyond the immediate baseline requires passing an explicitly verified prior lifecycle artifact.',
    'Fresh CI/release runners retrieve retained verified deployment artifacts anchored to live build-info.json; if expired or unavailable, they legitimately emit BASELINE_UNAVAILABLE without blocking publication.',
    'GitHub Actions release artifacts expire after 90 days (14 days for CI site artifacts); durable multi-year history is not claimed.',
  ],
};

const DEFAULT_INTERPRETATION_NOTES: string[] = [
  'P0R cross-repository drift findings (audit.json) and verified semantic contradictions (creative.json) are tracked and reported separately.',
  'No canon health percentage is computed; fewer findings never implies higher canon quality.',
  'Increased detection coverage (new rules, newly inspected documents, or expanded fact families) is distinguished from increased actual canon inconsistency.',
  'Source repository changes (Studio / Remodeling SHAs) are separated from analysis engine changes (Creative / P0R rules versions).',
  'A finding absent from the current snapshot becomes RESOLVED_VERIFIED only when exact conflicting claim-pair re-evaluation confirms COMPATIBLE_AGREEMENT or an applicable invariant positively records EXECUTED_PASS; missing documents, unsupported formats, missing operands, extraction failures, ambiguous relocations, or retired rules emit COVERAGE_LOST.',
];

function issueIdOf(f: NarrativeAuditFinding): string {
  return f.issue_id ?? computeStableIssueId(f);
}

function evidenceRevOf(f: NarrativeAuditFinding): string {
  return f.evidence_revision ?? computeEvidenceRevision(f);
}

function ruleIdOf(f: NarrativeAuditFinding): string {
  if (f.rule_id) return f.rule_id;
  const preds = [...new Set(f.passages.map((p) => p.claim_context?.predicate).filter((x): x is string => Boolean(x)))].sort(codeUnitCompare);
  return preds.length > 0 ? `fact-conflict:${preds[0]}` : `audit:${f.category.toLowerCase()}`;
}

function primaryClaimSignature(f: NarrativeAuditFinding): {
  entity_id: string;
  predicate: string;
  scope: string;
  temporal_ref: string;
  paths: string[];
  operands: ClaimOperandRef[];
} | null {
  const ctxs = f.passages.map((p) => p.claim_context).filter((c): c is NonNullable<NarrativePassageRef['claim_context']> => Boolean(c));
  if (ctxs.length === 0) return null;
  const first = ctxs[0]!;
  if (!ctxs.every((c) => c.entity_id === first.entity_id && c.predicate === first.predicate && c.scope === first.scope && c.temporal_ref === first.temporal_ref)) {
    return null;
  }
  return {
    entity_id: first.entity_id,
    predicate: first.predicate,
    scope: first.scope,
    temporal_ref: first.temporal_ref,
    paths: [...new Set(f.passages.map((p) => p.path))].sort(codeUnitCompare),
    operands: f.passages.map(passageToOperandRef),
  };
}

function toSnapshotIdentity(snap: LifecycleSnapshotInput): SnapshotLifecycleIdentity {
  return {
    statistics_commit: snap.statistics_commit,
    production_sha: snap.creative.sources.production_commit_sha,
    remodeling_sha: snap.creative.sources.remodeling_commit_sha,
    creative_rules_version: snap.creative.rules_version,
    p0r_rules_version: snap.audit.rules_version,
    creative_semantic_digest: snap.creative.semantic_digest,
    audit_semantic_digest: snap.audit.semantic_digest,
    manifest_sha256: snap.manifest_sha256,
    ...(snap.provenance ? { provenance: snap.provenance } : {}),
    ...(snap.verified_deployment_run_id !== undefined ? { verified_deployment_run_id: snap.verified_deployment_run_id } : {}),
    ...(snap.verified_artifact_id !== undefined ? { verified_artifact_id: snap.verified_artifact_id } : {}),
    ...(snap.verified_artifact_name !== undefined ? { verified_artifact_name: snap.verified_artifact_name } : {}),
    ...(snap.verified_deployment_job !== undefined ? { verified_deployment_job: snap.verified_deployment_job } : {}),
  };
}

function verifiedContradictionCount(creative: CreativeArtifact): number {
  return creative.audit_findings.filter((f) => !f.synthetic && f.classification === 'VERIFIED_CONTRADICTION').length;
}

/**
 * Pure deterministic lifecycle & trend comparator between a current verified analysis snapshot
 * and an explicit verified baseline snapshot (or `null` when unavailable).
 */
export function computeFindingLifecycle(input: ComputeFindingLifecycleInput): FindingLifecycleArtifact {
  const generated_at = input.generated_at ?? input.current.creative.generated_at;
  const curSnap = toSnapshotIdentity(input.current);
  const curFindings = input.current.creative.audit_findings.filter((f) => !f.synthetic);
  const curCov = input.current.creative.coverage ?? null;

  // Baseline unavailable: degrade cleanly without fabricating history or blocking publication
  if (!input.baseline) {
    const reason = input.baseline_unavailable_reason ?? 'No verified baseline snapshot was provided or available.';
    const transitions: FindingLifecycleTransition[] = curFindings
      .map((f) => {
        const iid = issueIdOf(f);
        const evr = evidenceRevOf(f);
        return {
          previous_issue_id: null,
          current_issue_id: iid,
          previous_finding_id: null,
          current_finding_id: f.id,
          state: 'BASELINE_UNAVAILABLE' as FindingLifecycleState,
          previous_classification: null,
          current_classification: f.classification,
          previous_evidence_revision: null,
          current_evidence_revision: evr,
          previous_sources: null,
          current_sources: { production_sha: curSnap.production_sha, remodeling_sha: curSnap.remodeling_sha },
          previous_rules_version: null,
          current_rules_version: curSnap.creative_rules_version,
          rule_id: ruleIdOf(f),
          category: f.category,
          title: f.title,
          affected_entities: [...f.affected_entities].sort(codeUnitCompare),
          transition_basis: 'BASELINE_MISSING_OR_INVALID' as LifecycleTransitionBasis,
          coverage_status: 'UNAVAILABLE' as LifecycleCoverageStatus,
          reopening_status: 'UNKNOWN_NO_VERIFIED_HISTORY' as ReopeningStatus,
          supporting_evidence: [reason],
          explanation: `Current issue ${iid} (${f.classification}) cannot be compared to a prior snapshot because no verified baseline is available.`,
        };
      })
      .sort((a, b) => codeUnitCompare(`${a.current_issue_id ?? ''}|${a.current_finding_id ?? ''}`, `${b.current_issue_id ?? ''}|${b.current_finding_id ?? ''}`));

    const core = {
      schema_version: LIFECYCLE_SCHEMA,
      rules_version: curSnap.creative_rules_version,
      baseline_status: 'BASELINE_UNAVAILABLE' as const,
      baseline_provenance: 'UNAVAILABLE' as LifecycleBaselineProvenance,
      baseline_unavailable_reason: reason,
      current_snapshot: curSnap,
      baseline_snapshot: null,
      change_attribution: {
        production_source_changed: false,
        remodeling_source_changed: false,
        creative_rules_changed: false,
        p0r_rules_changed: false,
        snapshot_unchanged: false,
      },
      reopening_history_status: 'HISTORY_UNAVAILABLE' as const,
      summary: {
        total_current_findings: curFindings.length,
        new_findings: 0,
        persistent_findings: 0,
        changed_findings: 0,
        verified_resolutions: 0,
        coverage_loss_events: 0,
        reclassified_findings: 0,
        rule_driven_reclassifications: 0,
        reopened_issues: 0,
        baseline_unavailable_findings: curFindings.length,
        p0r_drift_findings_current: input.current.audit.summary.findings_total,
        p0r_drift_findings_baseline: null,
        p0r_drift_delta: null,
        verified_semantic_contradictions_current: verifiedContradictionCount(input.current.creative),
        verified_semantic_contradictions_baseline: null,
        verified_semantic_contradictions_delta: null,
        coverage_delta: {
          inspected_documents_delta: null,
          populated_fact_families_delta: null,
          facts_extracted_delta: null,
          pairs_compared_delta: null,
          extraction_failures_delta: null,
        },
      },
      transitions,
      verified_resolution_history: [] as VerifiedResolutionHistoryEntry[],
      retention_policy: DEFAULT_RETENTION_POLICY,
      interpretation_notes: DEFAULT_INTERPRETATION_NOTES,
    };
    return { ...core, generated_at, semantic_digest: sha256Hex(canonicalJson(core)) };
  }

  // Verified baseline present
  const baseSnap = toSnapshotIdentity(input.baseline);
  const baselineProvenance: LifecycleBaselineProvenance = input.baseline.provenance ?? 'LOCAL_ANALYSIS_BASELINE';
  const baseFindings = input.baseline.creative.audit_findings.filter((f) => !f.synthetic);
  const baseCov = input.baseline.creative.coverage ?? null;

  const prodChanged = baseSnap.production_sha !== curSnap.production_sha;
  const remodChanged = baseSnap.remodeling_sha !== curSnap.remodeling_sha;
  const creativeRulesChanged = baseSnap.creative_rules_version !== curSnap.creative_rules_version;
  const p0rRulesChanged = baseSnap.p0r_rules_version !== curSnap.p0r_rules_version;
  const snapshotUnchanged = !prodChanged && !remodChanged && !creativeRulesChanged && !p0rRulesChanged;

  const rawHistory = input.baseline.verified_resolution_history;
  const hasVerifiedHistory = Array.isArray(rawHistory);
  const historyMap = new Map<string, VerifiedResolutionHistoryEntry>();
  if (hasVerifiedHistory) {
    for (const h of rawHistory) {
      historyMap.set(h.issue_id, h);
    }
  }

  // Collision-safe indexed entries (§3.3): NEVER silently overwrite distinct findings in a Map!
  interface IndexedFinding {
    idx: number;
    iid: string;
    finding: NarrativeAuditFinding;
  }
  const baseEntries: IndexedFinding[] = baseFindings
    .map((finding, idx) => ({ idx, iid: issueIdOf(finding), finding }))
    .sort((a, b) => codeUnitCompare(`${a.iid}|${a.finding.id}`, `${b.iid}|${b.finding.id}`));
  const curEntries: IndexedFinding[] = curFindings
    .map((finding, idx) => ({ idx, iid: issueIdOf(finding), finding }))
    .sort((a, b) => codeUnitCompare(`${a.iid}|${a.finding.id}`, `${b.iid}|${b.finding.id}`));

  const baseGroups = new Map<string, IndexedFinding[]>();
  for (const e of baseEntries) {
    const arr = baseGroups.get(e.iid) ?? [];
    arr.push(e);
    baseGroups.set(e.iid, arr);
  }
  const curGroups = new Map<string, IndexedFinding[]>();
  for (const e of curEntries) {
    const arr = curGroups.get(e.iid) ?? [];
    arr.push(e);
    curGroups.set(e.iid, arr);
  }

  const curInspectedDocs = new Set<string>(curCov?.inspected_document_paths ?? []);
  const baseInspectedDocs = new Set<string>(baseCov?.inspected_document_paths ?? []);
  const curRulesExecuted = new Set<string>(curCov?.rules_executed ?? []);
  const curSupportedFamilies = new Set<string>(curCov?.supported_fact_families ?? []);
  const curSlotIndex = new Map<string, EvaluatedClaimSlot>();
  for (const slot of curCov?.evaluated_claim_slots ?? []) {
    curSlotIndex.set(`${slot.entity_id}|${slot.predicate}|${slot.scope}|${slot.temporal_ref}`, slot);
  }
  const curPairs = curCov?.evaluated_claim_pairs ?? null;
  const curInvariants = curCov?.invariant_evaluations ?? null;

  const curEntityById = new Map(input.current.creative.entities.map((e) => [e.id, e]));
  const baseEntities = input.baseline.creative.entities;
  const baseEntityById = new Map(baseEntities.map((e) => [e.id, e]));

  const transitions: FindingLifecycleTransition[] = [];
  const matchedBaseIdx = new Set<number>();
  const matchedCurIdx = new Set<number>();

  const emitMatched = (iid: string, prev: NarrativeAuditFinding, curr: NarrativeAuditFinding) => {
    const prevRev = evidenceRevOf(prev);
    const curRev = evidenceRevOf(curr);
    const clsChanged = prev.classification !== curr.classification;
    const revChanged = prevRev !== curRev;

    let state: FindingLifecycleState;
    let basis: LifecycleTransitionBasis;
    const coverageStatus: LifecycleCoverageStatus = creativeRulesChanged ? 'RULE_VERSION_CHANGED' : 'VERIFIED_COVERED';
    let explanation: string;
    const evidence: string[] = [];

    if (clsChanged) {
      state = 'RECLASSIFIED';
      basis = creativeRulesChanged && !prodChanged && !remodChanged ? 'RULE_BEHAVIOR_CHANGE' : 'CLASSIFICATION_CHANGED';
      evidence.push(`classification: ${prev.classification} -> ${curr.classification}`);
      if (creativeRulesChanged) evidence.push(`creative_rules_version: ${baseSnap.creative_rules_version} -> ${curSnap.creative_rules_version}`);
      explanation = `Issue ${iid} preserved lineage across classification change (${prev.classification} -> ${curr.classification}).`;
    } else if (revChanged) {
      state = 'CHANGED';
      basis = creativeRulesChanged && !prodChanged && !remodChanged ? 'RULE_BEHAVIOR_CHANGE' : 'CONFLICTING_VALUES_CHANGED';
      evidence.push(`evidence_revision: ${prevRev} -> ${curRev}`);
      if (prev.id !== curr.id) evidence.push(`finding_id: ${prev.id} -> ${curr.id}`);
      explanation = `Issue ${iid} remains active (${curr.classification}) with updated evidence revision (${prevRev} -> ${curRev}).`;
    } else {
      state = 'PERSISTENT';
      basis = snapshotUnchanged ? 'UNCHANGED_SNAPSHOT' : creativeRulesChanged && !prodChanged && !remodChanged ? 'RULE_BEHAVIOR_CHANGE' : 'UNRELATED_SOURCE_CHANGE';
      evidence.push(`evidence_revision unchanged: ${curRev}`);
      if (prev.passages[0]?.line !== curr.passages[0]?.line || prev.passages[0]?.blob_sha !== curr.passages[0]?.blob_sha) {
        evidence.push('stable identity preserved across line-number/blob-SHA edits');
      }
      explanation = snapshotUnchanged
        ? `Issue ${iid} persists unchanged across identical snapshots.`
        : `Issue ${iid} persists with identical semantic evidence despite intervening source or engine updates.`;
    }

    transitions.push({
      previous_issue_id: iid,
      current_issue_id: iid,
      previous_finding_id: prev.id,
      current_finding_id: curr.id,
      state,
      previous_classification: prev.classification,
      current_classification: curr.classification,
      previous_evidence_revision: prevRev,
      current_evidence_revision: curRev,
      previous_sources: { production_sha: baseSnap.production_sha, remodeling_sha: baseSnap.remodeling_sha },
      current_sources: { production_sha: curSnap.production_sha, remodeling_sha: curSnap.remodeling_sha },
      previous_rules_version: baseSnap.creative_rules_version,
      current_rules_version: curSnap.creative_rules_version,
      rule_id: ruleIdOf(curr),
      category: curr.category,
      title: curr.title,
      affected_entities: [...curr.affected_entities].sort(codeUnitCompare),
      transition_basis: basis,
      coverage_status: coverageStatus,
      reopening_status: 'NOT_REOPENED',
      supporting_evidence: evidence,
      explanation,
    });
  };

  // Step 1: Exact `issue_id` matches (collision-safe 1-to-1 or disambiguated pairing)
  for (const iid of [...curGroups.keys()].sort(codeUnitCompare)) {
    const bList = baseGroups.get(iid);
    if (!bList || bList.length === 0) continue;
    const cList = curGroups.get(iid)!;

    // Pass 1a: Exact `finding.id` match inside the issue group
    for (const cEntry of cList) {
      if (matchedCurIdx.has(cEntry.idx)) continue;
      const bExact = bList.find((b) => !matchedBaseIdx.has(b.idx) && b.finding.id === cEntry.finding.id);
      if (bExact) {
        matchedBaseIdx.add(bExact.idx);
        matchedCurIdx.add(cEntry.idx);
        emitMatched(iid, bExact.finding, cEntry.finding);
      }
    }
    // Pass 1b: Remaining unpaired items within the same issue group paired deterministically by slot/order
    const remB = bList.filter((b) => !matchedBaseIdx.has(b.idx));
    const remC = cList.filter((c) => !matchedCurIdx.has(c.idx));
    const pairCount = Math.min(remB.length, remC.length);
    for (let i = 0; i < pairCount; i++) {
      matchedBaseIdx.add(remB[i]!.idx);
      matchedCurIdx.add(remC[i]!.idx);
      emitMatched(iid, remB[i]!.finding, remC[i]!.finding);
    }
  }

  // Step 2: Strict verified document relocation continuity (§3.3)
  // Requires verifiable entity identity continuity (entity canonical source_path moved oldPath -> newPath)
  // AND rejects ambiguous multi-candidate relocations (NEVER picks the first candidate!).
  const unmatchedBase = baseEntries.filter((e) => !matchedBaseIdx.has(e.idx));
  const unmatchedCur = curEntries.filter((e) => !matchedCurIdx.has(e.idx));
  const ambiguousRelocationByBaseIdx = new Map<number, string[]>();

  const hasVerifiableRelocationContinuity = (
    prev: NarrativeAuditFinding,
    entityId: string,
    oldPath: string,
    newPath: string,
  ): boolean => {
    const candidateEntityIds = new Set<string>(prev.affected_entities);
    if (entityId.startsWith('country:')) candidateEntityIds.add(`nar:nation:${entityId.slice('country:'.length)}`);
    else candidateEntityIds.add(entityId);

    for (const eid of candidateEntityIds) {
      const bEnt = baseEntityById.get(eid);
      const cEnt = curEntityById.get(eid);
      if (bEnt && cEnt && bEnt.source_path === oldPath && cEnt.source_path === newPath) {
        return true;
      }
    }
    // Also verify if any baseline entity owned `oldPath` and a current entity with the same canonical ID or related_country_id owns `newPath`
    for (const bEnt of baseEntities) {
      if (bEnt.source_path !== oldPath) continue;
      if (!candidateEntityIds.has(bEnt.id) && (!bEnt.related_country_id || bEnt.related_country_id !== entityId)) continue;
      const cEnt = curEntityById.get(bEnt.id);
      if (cEnt && cEnt.source_path === newPath) return true;
    }
    return false;
  };

  for (const bEntry of unmatchedBase) {
    if (matchedBaseIdx.has(bEntry.idx)) continue;
    const prev = bEntry.finding;
    const prevSig = primaryClaimSignature(prev);
    if (!prevSig || !curCov) continue;
    const missingPaths = prev.passages
      .filter((p) => !curInspectedDocs.has(`${p.side}:${p.path}`))
      .map((p) => p.path);
    const retainedPaths = prev.passages
      .filter((p) => curInspectedDocs.has(`${p.side}:${p.path}`))
      .map((p) => p.path);
    if (missingPaths.length !== 1 || retainedPaths.length === 0) continue;
    const oldPath = missingPaths[0]!;
    const side = prev.passages.find((p) => p.path === oldPath)?.side ?? 'production';

    const allCandidates = unmatchedCur
      .filter((cEntry) => {
        if (matchedCurIdx.has(cEntry.idx)) return false;
        const curr = cEntry.finding;
        if (curr.category !== prev.category) return false;
        const curSig = primaryClaimSignature(curr);
        if (!curSig) return false;
        if (
          curSig.entity_id !== prevSig.entity_id
          || curSig.predicate !== prevSig.predicate
          || curSig.scope !== prevSig.scope
          || curSig.temporal_ref !== prevSig.temporal_ref
        ) return false;
        if (!retainedPaths.every((rp) => curSig.paths.includes(rp))) return false;
        const newPaths = curSig.paths.filter((cp) => !retainedPaths.includes(cp));
        if (newPaths.length !== 1) return false;
        const newPath = newPaths[0]!;
        return newPath !== oldPath && (!baseCov || !baseInspectedDocs.has(`${side}:${newPath}`));
      })
      .map((cEntry) => ({
        cEntry,
        newPath: primaryClaimSignature(cEntry.finding)!.paths.find((cp) => !retainedPaths.includes(cp))!,
      }));

    if (allCandidates.length === 0) continue;

    // Multiple candidate paths -> AMBIGUOUS! Never select the first candidate!
    if (allCandidates.length > 1) {
      const verifiedSub = allCandidates.filter((c) => hasVerifiableRelocationContinuity(prev, prevSig.entity_id, oldPath, c.newPath));
      if (verifiedSub.length !== 1) {
        ambiguousRelocationByBaseIdx.set(
          bEntry.idx,
          [...new Set(allCandidates.map((c) => c.newPath))].sort(codeUnitCompare),
        );
        continue;
      }
      // Exactly one candidate carries verifiable canonical entity identity continuity
      const chosen = verifiedSub[0]!;
      matchedBaseIdx.add(bEntry.idx);
      matchedCurIdx.add(chosen.cEntry.idx);
      const curr = chosen.cEntry.finding;
      const clsChanged = prev.classification !== curr.classification;
      transitions.push({
        previous_issue_id: bEntry.iid,
        current_issue_id: chosen.cEntry.iid,
        previous_finding_id: prev.id,
        current_finding_id: curr.id,
        state: clsChanged ? 'RECLASSIFIED' : 'CHANGED',
        previous_classification: prev.classification,
        current_classification: curr.classification,
        previous_evidence_revision: evidenceRevOf(prev),
        current_evidence_revision: evidenceRevOf(curr),
        previous_sources: { production_sha: baseSnap.production_sha, remodeling_sha: baseSnap.remodeling_sha },
        current_sources: { production_sha: curSnap.production_sha, remodeling_sha: curSnap.remodeling_sha },
        previous_rules_version: baseSnap.creative_rules_version,
        current_rules_version: curSnap.creative_rules_version,
        rule_id: ruleIdOf(curr),
        category: curr.category,
        title: curr.title,
        affected_entities: [...curr.affected_entities].sort(codeUnitCompare),
        transition_basis: 'DOCUMENT_RELOCATION_VERIFIED',
        coverage_status: 'RELOCATED_COVERED',
        reopening_status: 'NOT_REOPENED',
        lineage_relocated_from: oldPath,
        supporting_evidence: [
          `relocated_path: ${oldPath} -> ${chosen.newPath}`,
          `canonical_entity_continuity_verified: ${prevSig.entity_id}`,
          `counterpart_retained: ${retainedPaths.join(', ')}`,
        ],
        explanation: `Issue lineage continued across verified document relocation (${oldPath} -> ${chosen.newPath}) with canonical entity continuity for ${prevSig.entity_id}.`,
      });
      continue;
    }

    // Single candidate: still require verifiable identity continuity (never infer relocation from similar path alone!)
    const only = allCandidates[0]!;
    if (!hasVerifiableRelocationContinuity(prev, prevSig.entity_id, oldPath, only.newPath)) {
      continue;
    }
    matchedBaseIdx.add(bEntry.idx);
    matchedCurIdx.add(only.cEntry.idx);
    const curr = only.cEntry.finding;
    const clsChanged = prev.classification !== curr.classification;
    transitions.push({
      previous_issue_id: bEntry.iid,
      current_issue_id: only.cEntry.iid,
      previous_finding_id: prev.id,
      current_finding_id: curr.id,
      state: clsChanged ? 'RECLASSIFIED' : 'CHANGED',
      previous_classification: prev.classification,
      current_classification: curr.classification,
      previous_evidence_revision: evidenceRevOf(prev),
      current_evidence_revision: evidenceRevOf(curr),
      previous_sources: { production_sha: baseSnap.production_sha, remodeling_sha: baseSnap.remodeling_sha },
      current_sources: { production_sha: curSnap.production_sha, remodeling_sha: curSnap.remodeling_sha },
      previous_rules_version: baseSnap.creative_rules_version,
      current_rules_version: curSnap.creative_rules_version,
      rule_id: ruleIdOf(curr),
      category: curr.category,
      title: curr.title,
      affected_entities: [...curr.affected_entities].sort(codeUnitCompare),
      transition_basis: 'DOCUMENT_RELOCATION_VERIFIED',
      coverage_status: 'RELOCATED_COVERED',
      reopening_status: 'NOT_REOPENED',
      lineage_relocated_from: oldPath,
      supporting_evidence: [
        `relocated_path: ${oldPath} -> ${only.newPath}`,
        `canonical_entity_continuity_verified: ${prevSig.entity_id}`,
        `shared_claim: ${prevSig.entity_id}/${prevSig.predicate}/${prevSig.scope}/${prevSig.temporal_ref}`,
        `counterpart_retained: ${retainedPaths.join(', ')}`,
      ],
      explanation: `Issue lineage continued across verified document relocation (${oldPath} -> ${only.newPath}) for ${prevSig.entity_id} ${prevSig.predicate}.`,
    });
  }

  // Step 3: Remaining unmatched current issues -> REOPENED (only if verified history proves prior RESOLVED_VERIFIED) or NEW
  for (const cEntry of curEntries) {
    if (matchedCurIdx.has(cEntry.idx)) continue;
    const curId = cEntry.iid;
    const curr = cEntry.finding;
    const priorRes = historyMap.get(curId);
    const isReopened = Boolean(priorRes);
    const reopeningStatus: ReopeningStatus = isReopened
      ? 'VERIFIED_REOPENED'
      : hasVerifiedHistory
        ? 'NOT_REOPENED'
        : 'UNKNOWN_NO_VERIFIED_HISTORY';
    transitions.push({
      previous_issue_id: isReopened ? curId : null,
      current_issue_id: curId,
      previous_finding_id: null,
      current_finding_id: curr.id,
      state: isReopened ? 'REOPENED' : 'NEW',
      previous_classification: null,
      current_classification: curr.classification,
      previous_evidence_revision: priorRes?.resolved_evidence_revision ?? null,
      current_evidence_revision: evidenceRevOf(curr),
      previous_sources: { production_sha: baseSnap.production_sha, remodeling_sha: baseSnap.remodeling_sha },
      current_sources: { production_sha: curSnap.production_sha, remodeling_sha: curSnap.remodeling_sha },
      previous_rules_version: baseSnap.creative_rules_version,
      current_rules_version: curSnap.creative_rules_version,
      rule_id: ruleIdOf(curr),
      category: curr.category,
      title: curr.title,
      affected_entities: [...curr.affected_entities].sort(codeUnitCompare),
      transition_basis: isReopened
        ? 'REOPENED_AFTER_VERIFIED_RESOLUTION'
        : creativeRulesChanged && !prodChanged && !remodChanged
          ? 'RULE_BEHAVIOR_CHANGE'
          : 'NEW_ISSUE_DETECTED',
      coverage_status: creativeRulesChanged ? 'RULE_VERSION_CHANGED' : 'VERIFIED_COVERED',
      reopening_status: reopeningStatus,
      supporting_evidence: isReopened && priorRes
        ? [
          `prior_verified_resolution_prod: ${priorRes.resolved_in_production_sha}`,
          `prior_verified_resolution_digest: ${priorRes.resolved_in_creative_digest}`,
        ]
        : [
          ...(creativeRulesChanged ? [`creative_rules_version: ${baseSnap.creative_rules_version} -> ${curSnap.creative_rules_version}`] : []),
          ...(hasVerifiedHistory ? ['absent from verified resolution history'] : ['no verified historical resolution chain available; reopening status unknown']),
        ],
      explanation: isReopened
        ? `Issue ${curId} reappeared after a previously verified resolution (${priorRes!.resolved_in_production_sha.slice(0, 12)}).`
        : hasVerifiedHistory
          ? `New issue ${curId} (${curr.classification}) detected in current snapshot.`
          : `New issue ${curId} (${curr.classification}) detected; reopening status is unknown because multi-snapshot verified resolution history is unavailable.`,
    });
  }

  // Step 4: Remaining unmatched previous issues -> strict RESOLVED_VERIFIED vs COVERAGE_LOST (§3.1 & §3.2)
  const newVerifiedResolutions: VerifiedResolutionHistoryEntry[] = [];
  for (const bEntry of baseEntries) {
    if (matchedBaseIdx.has(bEntry.idx)) continue;
    const prevId = bEntry.iid;
    const prev = bEntry.finding;
    const sig = primaryClaimSignature(prev);
    const prevRule = ruleIdOf(prev);

    const makeGone = (
      state: 'RESOLVED_VERIFIED' | 'COVERAGE_LOST',
      basis: LifecycleTransitionBasis,
      coverageStatus: LifecycleCoverageStatus,
      supporting: string[],
      explanation: string,
    ) => {
      transitions.push({
        previous_issue_id: prevId,
        current_issue_id: null,
        previous_finding_id: prev.id,
        current_finding_id: null,
        state,
        previous_classification: prev.classification,
        current_classification: null,
        previous_evidence_revision: evidenceRevOf(prev),
        current_evidence_revision: null,
        previous_sources: { production_sha: baseSnap.production_sha, remodeling_sha: baseSnap.remodeling_sha },
        current_sources: { production_sha: curSnap.production_sha, remodeling_sha: curSnap.remodeling_sha },
        previous_rules_version: baseSnap.creative_rules_version,
        current_rules_version: curSnap.creative_rules_version,
        rule_id: prevRule,
        category: prev.category,
        title: prev.title,
        affected_entities: [...prev.affected_entities].sort(codeUnitCompare),
        transition_basis: basis,
        coverage_status: coverageStatus,
        reopening_status: 'NOT_REOPENED',
        supporting_evidence: supporting,
        explanation,
      });
      if (state === 'RESOLVED_VERIFIED' && basis === 'SOURCE_CORRECTION_VERIFIED') {
        newVerifiedResolutions.push({
          issue_id: prevId,
          resolved_in_production_sha: curSnap.production_sha,
          resolved_in_remodeling_sha: curSnap.remodeling_sha,
          resolved_in_rules_version: curSnap.creative_rules_version,
          resolved_in_creative_digest: curSnap.creative_semantic_digest,
          resolved_evidence_revision: evidenceRevOf(prev),
          transition_basis: 'SOURCE_CORRECTION_VERIFIED',
        });
      }
    };

    // 4a. Ambiguous multi-candidate relocation detected in Step 2 -> NEVER guess first candidate!
    const ambPaths = ambiguousRelocationByBaseIdx.get(bEntry.idx);
    if (ambPaths) {
      makeGone(
        'COVERAGE_LOST',
        'AMBIGUOUS_RELOCATION',
        'COVERAGE_LOST',
        [`ambiguous_relocation_candidates: ${ambPaths.join(', ')}`],
        `Issue ${prevId} could not be mapped cleanly after document removal because multiple relocation candidates matched [${ambPaths.join(', ')}] without unique canonical identity continuity.`,
      );
      continue;
    }

    // 4b. Without current coverage telemetry, disappearance can NEVER be claimed as verified resolution
    if (!curCov) {
      makeGone(
        'COVERAGE_LOST',
        'EVIDENCE_INACCESSIBLE',
        'UNAVAILABLE',
        ['Current artifact lacks persisted coverage telemetry required to verify re-evaluation.'],
        `Issue ${prevId} is absent from current findings, but coverage telemetry is unavailable; cannot verify resolution.`,
      );
      continue;
    }

    // 4c. Check whether any cited source document was deleted / became inaccessible (NEVER automatic resolution!)
    const missingDocs = prev.passages.filter((p) => !curInspectedDocs.has(`${p.side}:${p.path}`));
    if (missingDocs.length > 0) {
      makeGone(
        'COVERAGE_LOST',
        'SOURCE_DELETED',
        'COVERAGE_LOST',
        missingDocs.map((p) => `missing_inspected_doc: ${p.side}:${p.path}`),
        `Issue ${prevId} disappeared after cited source document(s) [${missingDocs.map((p) => p.path).join(', ')}] were removed or became uninspected; deletion is NOT verified resolution.`,
      );
      continue;
    }

    // 4d. Check whether the predicate family was retired
    if (sig && !curSupportedFamilies.has(sig.predicate)) {
      makeGone(
        'COVERAGE_LOST',
        'RULE_RETIRED',
        creativeRulesChanged ? 'RULE_VERSION_CHANGED' : 'COVERAGE_LOST',
        [`predicate_not_supported: ${sig.predicate}`, `creative_rules_version: ${baseSnap.creative_rules_version} -> ${curSnap.creative_rules_version}`],
        `Issue ${prevId} disappeared because fact family "${sig.predicate}" is no longer executed in rules ${curSnap.creative_rules_version}; not verified canon resolution.`,
      );
      continue;
    }

    // 4e. Check for extraction failures on any affected entity/predicate/document
    const prevPaths = new Set(prev.passages.map((p) => p.path));
    const matchingFailure = curCov.extraction_failures.find((fail) =>
      prevPaths.has(fail.path)
      && (!sig || fail.predicate === sig.predicate)
      && (!sig || fail.entity_id === sig.entity_id),
    );
    if (matchingFailure) {
      makeGone(
        'COVERAGE_LOST',
        'EXTRACTION_FAILURE',
        'COVERAGE_LOST',
        [`extraction_failure: ${matchingFailure.path}#L${matchingFailure.line ?? 0} (${matchingFailure.reason})`],
        `Issue ${prevId} disappeared while extraction failed on ${matchingFailure.path} (${matchingFailure.reason}); extraction failure is NEVER verified resolution.`,
      );
      continue;
    }

    // 4f. Check for entity reclassification
    const reclassifiedEnt = prev.affected_entities.find((eid) => {
      if (curEntityById.has(eid)) return false;
      const oldEnt = baseEntityById.get(eid);
      if (!oldEnt) return false;
      return input.current.creative.entities.some((ce) => ce.source_path === oldEnt.source_path && ce.kind !== oldEnt.kind);
    });
    if (reclassifiedEnt && !sig) {
      const oldEnt = baseEntityById.get(reclassifiedEnt)!;
      const newEnt = input.current.creative.entities.find((ce) => ce.source_path === oldEnt.source_path)!;
      makeGone(
        'COVERAGE_LOST',
        'ENTITY_RECLASSIFICATION',
        creativeRulesChanged ? 'RULE_VERSION_CHANGED' : 'COVERAGE_LOST',
        [`entity_reclassified: ${oldEnt.id} (${oldEnt.kind}) -> ${newEnt.id} (${newEnt.kind}) at ${oldEnt.source_path}`],
        `Issue ${prevId} disappeared following entity reclassification (${oldEnt.id} -> ${newEnt.id}); attributed to reclassification rather than unverified source correction.`,
      );
      continue;
    }

    // 4g. Different rules version with UNCHANGED source SHAs -> rule behavior change, NOT canon correction!
    if (creativeRulesChanged && !prodChanged && !remodChanged) {
      makeGone(
        'COVERAGE_LOST',
        'RULE_BEHAVIOR_CHANGE',
        'RULE_VERSION_CHANGED',
        [
          `creative_rules_version: ${baseSnap.creative_rules_version} -> ${curSnap.creative_rules_version}`,
          `sources_unchanged: prod=${curSnap.production_sha.slice(0, 12)}, remod=${curSnap.remodeling_sha.slice(0, 12)}`,
        ],
        `Issue ${prevId} disappeared across a creative rules change (${baseSnap.creative_rules_version} -> ${curSnap.creative_rules_version}) with identical source commits; attributed to rule behavior change rather than canon correction.`,
      );
      continue;
    }

    // 4h. Cross-claim factual contradiction (§3.1): REQUIRE exact claim-pair re-evaluation evidence!
    // A compatible A/C pair NEVER proves resolution of a previously conflicting A/B pair!
    if (sig) {
      // Side-specific guard: a remodeling-only change cannot resolve a pure production contradiction
      const allProductionPassages = prev.passages.every((p) => p.side === 'production');
      if (allProductionPassages && !prodChanged) {
        makeGone(
          'COVERAGE_LOST',
          creativeRulesChanged ? 'RULE_BEHAVIOR_CHANGE' : 'RE_EVALUATION_UNVERIFIED',
          creativeRulesChanged ? 'RULE_VERSION_CHANGED' : 'COVERAGE_LOST',
          [`production_source_unchanged: ${curSnap.production_sha.slice(0, 12)}`],
          `Production contradiction ${prevId} disappeared without any production source change; cannot attribute to verified canon correction.`,
        );
        continue;
      }

      if (curPairs !== null && sig.operands.length >= 2) {
        const expA = sig.operands[0]!;
        const expB = sig.operands[1]!;
        const matchingPairs = curPairs.filter((cp) => {
          if (
            cp.entity_id !== sig.entity_id
            || cp.predicate !== sig.predicate
            || cp.scope !== sig.scope
            || cp.temporal_ref !== sig.temporal_ref
          ) return false;
          return (
            (operandMatches(expA, cp.operand_a) && operandMatches(expB, cp.operand_b))
            || (operandMatches(expA, cp.operand_b) && operandMatches(expB, cp.operand_a))
          );
        });

        if (matchingPairs.length === 0) {
          makeGone(
            'COVERAGE_LOST',
            'UNSUPPORTED_SOURCE_FORMAT',
            'COVERAGE_LOST',
            [
              `missing_exact_pair_reevaluation: (${expA.side}:${expA.path}#${expA.slot}) <-> (${expB.side}:${expB.path}#${expB.slot})`,
              `claim_slot: ${sig.entity_id}|${sig.predicate}|${sig.scope}|${sig.temporal_ref}`,
            ],
            `Issue ${prevId} disappeared without exact claim-pair re-evaluation between ${expA.path} and ${expB.path} (an operand likely became unextractable or changed format); unrelated compatible documents do NOT prove resolution.`,
          );
          continue;
        }

        const hasCompatible = matchingPairs.some((cp) => cp.outcome === 'COMPATIBLE_AGREEMENT');
        const hasBlockingOutcome = matchingPairs.some((cp) =>
          cp.outcome === 'VERIFIED_CONTRADICTION'
          || cp.outcome === 'POTENTIAL_INCONSISTENCY'
          || cp.outcome === 'INSUFFICIENT_EVIDENCE'
          || cp.outcome === 'INCOMPATIBLE_UNIT'
          || cp.outcome === 'INCOMPATIBLE_SCOPE'
          || cp.outcome === 'INCOMPATIBLE_MEASUREMENT',
        );

        if (hasCompatible && !hasBlockingOutcome) {
          makeGone(
            'RESOLVED_VERIFIED',
            'SOURCE_CORRECTION_VERIFIED',
            creativeRulesChanged ? 'RULE_VERSION_CHANGED' : 'VERIFIED_COVERED',
            [
              `exact_pair_verified_compatible: (${expA.path}#${expA.slot}) <-> (${expB.path}#${expB.slot})`,
              `claim_context: ${sig.entity_id}|${sig.predicate}|${sig.scope}|${sig.temporal_ref}`,
              ...(creativeRulesChanged ? [`note: creative_rules_version also changed (${baseSnap.creative_rules_version} -> ${curSnap.creative_rules_version})`] : []),
            ],
            `Issue ${prevId} verified resolved: exact conflicting claim pair (${expA.path} <-> ${expB.path}) for ${sig.entity_id} ${sig.predicate} was re-evaluated as COMPATIBLE_AGREEMENT.`,
          );
          continue;
        }

        const observedOutcomes = [...new Set(matchingPairs.map((cp) => cp.outcome))].sort(codeUnitCompare);
        makeGone(
          'COVERAGE_LOST',
          'RE_EVALUATION_UNVERIFIED',
          'COVERAGE_LOST',
          [
            `exact_pair_outcomes: ${observedOutcomes.join(', ')}`,
            `operands: (${expA.path}#${expA.slot}) <-> (${expB.path}#${expB.slot})`,
          ],
          `Issue ${prevId} cannot be marked RESOLVED_VERIFIED because exact pair re-evaluation returned [${observedOutcomes.join(', ')}] rather than unambiguous COMPATIBLE_AGREEMENT.`,
        );
        continue;
      }

      // Legacy fallback only when baseline/current predates `evaluated_claim_pairs`
      const slot = curSlotIndex.get(`${sig.entity_id}|${sig.predicate}|${sig.scope}|${sig.temporal_ref}`);
      const allPathsReEvaluated = slot ? sig.paths.every((p) => slot.paths.includes(p)) : false;
      if (!slot || !allPathsReEvaluated) {
        const missingSlotPaths = sig.paths.filter((p) => !slot || !slot.paths.includes(p));
        makeGone(
          'COVERAGE_LOST',
          'UNSUPPORTED_SOURCE_FORMAT',
          'COVERAGE_LOST',
          [`inspected_but_no_extracted_claim: ${missingSlotPaths.join(', ')}`],
          `Issue ${prevId} disappeared without extractable claims in ${missingSlotPaths.join(', ')}; reported as COVERAGE_LOST.`,
        );
        continue;
      }
      makeGone(
        'COVERAGE_LOST',
        'RE_EVALUATION_UNVERIFIED',
        'COVERAGE_LOST',
        [`exact_pair_evidence_unavailable; aggregate_slot_status=${slot.status}`],
        `Issue ${prevId} lacks exact claim-pair re-evaluation telemetry; aggregate slot status (${slot.status}) is insufficient to claim RESOLVED_VERIFIED.`,
      );
      continue;
    }

    // 4i. Single-record invariants (§3.2): REQUIRE positive EXECUTED_PASS evaluation + side-specific source change!
    if (prev.evidence_mode === 'SINGLE_RECORD_INVARIANT') {
      const prevSide = prev.passages[0]?.side ?? 'production';
      const relevantSourceChanged = prevSide === 'production' ? prodChanged : remodChanged;
      if (!relevantSourceChanged) {
        makeGone(
          'COVERAGE_LOST',
          creativeRulesChanged ? 'RULE_BEHAVIOR_CHANGE' : 'RE_EVALUATION_UNVERIFIED',
          creativeRulesChanged ? 'RULE_VERSION_CHANGED' : 'COVERAGE_LOST',
          [`side_source_unchanged: ${prevSide} (${prevSide === 'production' ? curSnap.production_sha.slice(0, 12) : curSnap.remodeling_sha.slice(0, 12)})`],
          `Single-record invariant ${prevId} on ${prevSide} disappeared without a ${prevSide} source change; a remodeling-only edit cannot resolve an unchanged production invariant.`,
        );
        continue;
      }

      const prevLocators = new Set(prev.passages.map((p) => structuralLocator(p)));
      const matchingInv = (curInvariants ?? []).find((inv) =>
        inv.side === prevSide
        && inv.rule_id === prevRule
        && prevPaths.has(inv.path)
        && (prevLocators.has(inv.locator) || prevRule.startsWith('qa-invariant:') || prevRule.startsWith('nccm-') || prevRule.startsWith('profile-')),
      );

      if (!matchingInv) {
        const ruleRec = (curCov.rule_executions ?? []).find((r) => r.rule_id === prevRule);
        const retired = ruleRec?.status === 'SKIPPED' || ruleRec?.status === 'NOT_APPLICABLE' || !curRulesExecuted.has(prevRule);
        makeGone(
          'COVERAGE_LOST',
          retired ? 'RULE_RETIRED' : 'RE_EVALUATION_UNVERIFIED',
          creativeRulesChanged ? 'RULE_VERSION_CHANGED' : 'COVERAGE_LOST',
          [`no_positive_invariant_evaluation: ${prevRule} (${prevSide})`],
          `Single-record invariant ${prevId} (${prevRule}) disappeared without positive re-evaluation evidence; reported as COVERAGE_LOST.`,
        );
        continue;
      }

      if (matchingInv.status === 'EXECUTED_PASS') {
        makeGone(
          'RESOLVED_VERIFIED',
          'SOURCE_CORRECTION_VERIFIED',
          creativeRulesChanged ? 'RULE_VERSION_CHANGED' : 'VERIFIED_COVERED',
          [
            `invariant_evaluation_pass: ${matchingInv.rule_id} (${matchingInv.side}:${matchingInv.path}#${matchingInv.locator})`,
            `detail: ${matchingInv.detail}`,
          ],
          `Single-record invariant ${prevId} verified resolved: rule ${matchingInv.rule_id} positively executed and passed (${matchingInv.detail}).`,
        );
        continue;
      }

      const basisByStatus: Record<InvariantEvaluationRecord['status'], LifecycleTransitionBasis> = {
        EXECUTED_PASS: 'SOURCE_CORRECTION_VERIFIED',
        EXECUTED_FAIL: 'RE_EVALUATION_UNVERIFIED',
        SKIPPED: 'RE_EVALUATION_UNVERIFIED',
        UNSUPPORTED_INPUT: 'UNSUPPORTED_SOURCE_FORMAT',
        MISSING_OPERAND: 'RE_EVALUATION_UNVERIFIED',
        EXTRACTION_FAILURE: 'EXTRACTION_FAILURE',
        RULE_RETIRED: 'RULE_RETIRED',
        APPLICABILITY_CHANGED: 'RULE_BEHAVIOR_CHANGE',
      };
      makeGone(
        'COVERAGE_LOST',
        basisByStatus[matchingInv.status],
        matchingInv.status === 'APPLICABILITY_CHANGED' || matchingInv.status === 'RULE_RETIRED'
          ? (creativeRulesChanged ? 'RULE_VERSION_CHANGED' : 'COVERAGE_LOST')
          : 'COVERAGE_LOST',
        [
          `invariant_evaluation_status: ${matchingInv.status} (${matchingInv.rule_id})`,
          `detail: ${matchingInv.detail}`,
        ],
        `Single-record invariant ${prevId} (${matchingInv.rule_id}) did not positively pass (status=${matchingInv.status}: ${matchingInv.detail}); reported as COVERAGE_LOST.`,
      );
      continue;
    }

    // 4j. Any other disappearance without explicit compatible re-evaluation -> fail closed as COVERAGE_LOST
    makeGone(
      'COVERAGE_LOST',
      curRulesExecuted.size === 0 ? 'RULE_RETIRED' : 'RE_EVALUATION_UNVERIFIED',
      creativeRulesChanged ? 'RULE_VERSION_CHANGED' : 'COVERAGE_LOST',
      [`unverified_absence: ${prevRule}`],
      `Issue ${prevId} is absent from current findings without positive compatible re-evaluation proof; reported as COVERAGE_LOST.`,
    );
  }

  transitions.sort((a, b) =>
    codeUnitCompare(
      `${a.state}|${a.current_issue_id ?? ''}|${a.previous_issue_id ?? ''}|${a.current_finding_id ?? ''}|${a.previous_finding_id ?? ''}`,
      `${b.state}|${b.current_issue_id ?? ''}|${b.previous_issue_id ?? ''}|${b.current_finding_id ?? ''}|${b.previous_finding_id ?? ''}`,
    ),
  );

  // Merge verified resolution history (remove entries that just REOPENED, keep prior entries, add new verified resolutions)
  const mergedHistory = new Map<string, VerifiedResolutionHistoryEntry>();
  for (const [id, entry] of historyMap) mergedHistory.set(id, entry);
  for (const t of transitions) {
    if (t.state === 'REOPENED' && t.current_issue_id) mergedHistory.delete(t.current_issue_id);
  }
  for (const entry of newVerifiedResolutions) {
    mergedHistory.set(entry.issue_id, entry);
  }
  const verified_resolution_history = [...mergedHistory.values()].sort((a, b) => codeUnitCompare(a.issue_id, b.issue_id));

  const countState = (s: FindingLifecycleState) => transitions.filter((t) => t.state === s).length;
  const ruleDrivenReclassifications = transitions.filter(
    (t) => t.state === 'RECLASSIFIED' && (t.transition_basis === 'RULE_BEHAVIOR_CHANGE' || creativeRulesChanged),
  ).length;

  const p0rCur = input.current.audit.summary.findings_total;
  const p0rBase = input.baseline.audit.summary.findings_total;
  const semCur = verifiedContradictionCount(input.current.creative);
  const semBase = verifiedContradictionCount(input.baseline.creative);

  const core = {
    schema_version: LIFECYCLE_SCHEMA,
    rules_version: curSnap.creative_rules_version,
    baseline_status: 'BASELINE_VERIFIED' as const,
    baseline_provenance: baselineProvenance,
    baseline_unavailable_reason: null,
    current_snapshot: curSnap,
    baseline_snapshot: { ...baseSnap, provenance: baselineProvenance },
    change_attribution: {
      production_source_changed: prodChanged,
      remodeling_source_changed: remodChanged,
      creative_rules_changed: creativeRulesChanged,
      p0r_rules_changed: p0rRulesChanged,
      snapshot_unchanged: snapshotUnchanged,
    },
    reopening_history_status: (hasVerifiedHistory ? 'VERIFIED_HISTORY_AVAILABLE' : 'HISTORY_UNAVAILABLE') as 'VERIFIED_HISTORY_AVAILABLE' | 'HISTORY_UNAVAILABLE',
    summary: {
      total_current_findings: curFindings.length,
      new_findings: countState('NEW'),
      persistent_findings: countState('PERSISTENT'),
      changed_findings: countState('CHANGED'),
      verified_resolutions: countState('RESOLVED_VERIFIED'),
      coverage_loss_events: countState('COVERAGE_LOST'),
      reclassified_findings: countState('RECLASSIFIED'),
      rule_driven_reclassifications: ruleDrivenReclassifications,
      reopened_issues: countState('REOPENED'),
      baseline_unavailable_findings: 0,
      p0r_drift_findings_current: p0rCur,
      p0r_drift_findings_baseline: p0rBase,
      p0r_drift_delta: p0rCur - p0rBase,
      verified_semantic_contradictions_current: semCur,
      verified_semantic_contradictions_baseline: semBase,
      verified_semantic_contradictions_delta: semCur - semBase,
      coverage_delta: {
        inspected_documents_delta: curCov && baseCov ? curCov.inspected_documents - baseCov.inspected_documents : null,
        populated_fact_families_delta: curCov && baseCov ? curCov.populated_fact_families.length - baseCov.populated_fact_families.length : null,
        facts_extracted_delta: curCov && baseCov ? curCov.facts_extracted - baseCov.facts_extracted : null,
        pairs_compared_delta: curCov && baseCov ? curCov.pairs_compared - baseCov.pairs_compared : null,
        extraction_failures_delta: curCov && baseCov ? curCov.extraction_failures.length - baseCov.extraction_failures.length : null,
      },
    },
    transitions,
    verified_resolution_history,
    retention_policy: DEFAULT_RETENTION_POLICY,
    interpretation_notes: DEFAULT_INTERPRETATION_NOTES,
  };

  return { ...core, generated_at, semantic_digest: sha256Hex(canonicalJson(core)) };
}

/**
 * Check whether a candidate lifecycle artifact's baseline became stale before publication because
 * the live published deployment advanced to a newer identity while the candidate was being built.
 *
 * §3.4 invariant: NEVER bypass live Statistics commit verification when `statistics_commit` is null!
 */
export function checkLifecycleBaselineStaleness(
  lifecycle: Pick<FindingLifecycleArtifact, 'baseline_status' | 'baseline_snapshot' | 'baseline_provenance'>,
  livePublished: {
    statistics_commit: string;
    production_sha: string;
    remodeling_sha: string;
    rules_version: string;
  } | null,
  opts?: { requireLiveProvenance?: boolean },
): LifecycleBaselineStalenessResult {
  if (lifecycle.baseline_status !== 'BASELINE_VERIFIED' || !lifecycle.baseline_snapshot) {
    return {
      stale: false,
      status: 'BASELINE_UNAVAILABLE',
      reason: 'Lifecycle artifact already carries BASELINE_UNAVAILABLE; no live baseline anchor can become stale.',
      baseline_live_anchor: null,
      current_live_published: livePublished,
      changed_fields: [],
    };
  }
  const base = lifecycle.baseline_snapshot;
  const anchor = {
    statistics_commit: base.statistics_commit,
    production_sha: base.production_sha,
    remodeling_sha: base.remodeling_sha,
    p0r_rules_version: base.p0r_rules_version,
  };
  if (!livePublished) {
    return {
      stale: false,
      status: 'BASELINE_UNAVAILABLE',
      reason: 'Current live published identity unavailable; cannot verify baseline freshness against live deployment.',
      baseline_live_anchor: anchor,
      current_live_published: null,
      changed_fields: [],
    };
  }

  const changed: string[] = [];
  if (base.statistics_commit === null) {
    changed.push('statistics_commit_missing');
  } else if (base.statistics_commit !== livePublished.statistics_commit) {
    changed.push('statistics_commit');
  }
  if (base.production_sha !== livePublished.production_sha) changed.push('production_sha');
  if (base.remodeling_sha !== livePublished.remodeling_sha) changed.push('remodeling_sha');
  if (base.p0r_rules_version !== livePublished.rules_version) changed.push('p0r_rules_version');

  const prov = lifecycle.baseline_provenance ?? base.provenance;
  if (opts?.requireLiveProvenance && prov !== 'LIVE_PRODUCTION_DEPLOYED_BASELINE') {
    changed.push('baseline_provenance_not_live_production');
  }

  if (changed.length > 0) {
    return {
      stale: true,
      status: 'LIFECYCLE_BASELINE_STALE',
      reason: `Lifecycle baseline failed live-production anchor check in [${changed.join(', ')}].`,
      baseline_live_anchor: anchor,
      current_live_published: livePublished,
      changed_fields: changed,
    };
  }
  return {
    stale: false,
    status: 'BASELINE_CURRENT',
    reason: 'Lifecycle baseline identity still matches the currently published live snapshot.',
    baseline_live_anchor: anchor,
    current_live_published: livePublished,
    changed_fields: [],
  };
}
