/**
 * RS-AUTO-INTEGRITY-009 Phases D.1 + D.2 — Reusable Cross-Document Fact Comparison Engine.
 *
 * Extracts explicitly identifiable, source-grounded facts from pinned production (and optionally
 * remodeling) snapshots across Phase D.1 + Phase D.2 fact families:
 *  - Chronology & references: sovereign foundation years, event dates/intervals, structured source refs
 *  - Demography: national/planetary population, fertility (TFR), population growth, mortality/life expectancy
 *  - Macroeconomics & development: nominal GDP, GDP per capita, planetary GDP share, SDI (+ components),
 *    income Gini, Year 0 real GDP growth
 *  - Composition & Spatial 3D: terrestrial land area, primary ancestry shares, terrestrial surface shares,
 *    principal home habitat shares, and explicitly assigned spatial volume (km³)
 *
 * Pure TypeScript (depends only on domain/ and engine/). Zero I/O, zero external dependencies,
 * deterministic code-unit ordering, stable semantic finding identities, source-precision rounding
 * tolerances, and strict authority/scope/currency/denominator/narrative-framing separation.
 */

import type { StatisticsDataset } from '../../domain/observation.ts';
import type { EpistemicStatus } from '../../domain/status.ts';
import { ANCESTRIES, HABITATS, SHARE_TOLERANCE, SURFACES } from '../../domain/composition.ts';
import type {
  NarrativeAuditCategory,
  NarrativeAuditFinding,
  NarrativeEntity,
  NarrativeFindingClassification,
  NarrativePassageRef,
  NarrativeRelationship,
} from '../../domain/creative.ts';
import type { InvariantEvaluationRecord, RuleExecutionRecord } from '../../domain/lifecycle.ts';
import type { SourceSnapshot } from '../comparator.ts';
import { codeUnitCompare } from '../canonical.ts';
import { plainText, readJsonBlob, readLines } from '../evidence.ts';
import { NCCM_DATASET_PATH, slug } from '../observations.ts';
import {
  EXPLICITLY_UNSUPPORTED_FORMATS,
  PHASE_D2_FACT_FAMILIES,
  PHASE_D3_FACT_FAMILIES,
  PHASE_D3_TEMPORAL_FAMILIES,
  PHASE_D4_CONTINUITY_FAMILIES,
  PHASE_D4_FACT_FAMILIES,
  inferSourcePrecision,
  normUnitKey,
  normalizeNumericFact,
  withinJustifiedTolerance,
  type ExtendedFactPredicate,
  type ToleranceBasis,
} from './numerical-contracts.ts';
import {
  compareNormalizedTemporalValues,
  formatTemporalValue,
  isCandidateCausalRelationship,
  isVerifiedCausalRelationship,
  isVerifiedTemporalRelationship,
  normalizeCalendar,
  type NormalizedTemporalValue,
  type TemporalCalendar,
  type TemporalPrecision,
} from './temporal-contracts.ts';
import { extractChronologyFacts, runChronologicalIntegrityChecks } from './chronology-checks.ts';
import {
  areAuthoritySemanticsDistinct,
  buildEntityIdentityRegistry,
  checkTechCapabilityCompatibility,
  normalizeNameKey,
  resolveEntityIdentity,
  type CategoricalFactValue,
  type EntityIdentityRegistry,
} from './continuity-contracts.ts';
import { extractContinuityFacts, runContinuityIntegrityChecks } from './continuity-checks.ts';

export type FactPredicate = ExtendedFactPredicate;
export {
  EXPLICITLY_UNSUPPORTED_FORMATS,
  PHASE_D2_FACT_FAMILIES,
  PHASE_D3_FACT_FAMILIES,
  PHASE_D3_TEMPORAL_FAMILIES,
  PHASE_D4_CONTINUITY_FAMILIES,
  PHASE_D4_FACT_FAMILIES,
};
export type { ToleranceBasis };

export type FactValue =
  | { type: 'integer_bac'; value: number }
  | { type: 'bac_interval'; start_bac: number; end_bac: number }
  | { type: 'temporal'; temporal: NormalizedTemporalValue }
  | { type: 'temporal_ordering'; earlier_entity_id: string; earlier_label: string; later_entity_id: string; later_label: string; strict: boolean }
  | CategoricalFactValue
  | { type: 'number'; value: number }
  | { type: 'path'; value: string }
  | { type: 'null_or_missing'; state: 'NULL' | 'MISSING' };

export type FactNarrativeFraming =
  | 'AUTHORITATIVE'
  | 'INTENTIONAL_AMBIGUITY'
  | 'UNRELIABLE_NARRATION'
  | 'COMPETING_VIEWPOINT'
  | 'HISTORICAL_SUPERSEDED';

export interface ComparableFact {
  /** Stable canonical entity identity (e.g. country:reltronland). Never match facts by display label alone. */
  entity_id: string;
  /** Human-readable label for display only. */
  entity_label: string;
  predicate: FactPredicate;
  value: FactValue;
  unit: string;
  /** Denominator or measurement scope (e.g. national_resident_sentients, national_terrestrial_land_area). */
  scope: string;
  /** Temporal reference (e.g. Year 0, 1010 BAC, SOVEREIGN_FOUNDATION, HISTORICAL_EVENT). */
  temporal_ref: string;
  calendar: 'BAC' | TemporalCalendar;
  canon_status: EpistemicStatus;
  source_side: 'production' | 'remodeling';
  repository: string;
  commit_sha: string;
  path: string;
  blob_sha: string;
  line: number | null;
  locator: string;
  quote: string;
  rule_id: string;
  narrative_framing?: FactNarrativeFraming;
  /** Phase D.2 canonical metric & normalization metadata (optional for backwards compatibility). */
  metric_id?: string;
  denominator?: string;
  currency?: string;
  price_basis?: string;
  source_decimals?: number | null;
  source_sci_exp?: number;
  original_value?: number | null;
  original_unit?: string;
  normalized_value?: number | null;
  normalized_unit?: string;
  /** Phase D.3 temporal precision, provenance, and institutional continuity metadata (optional). */
  temporal_precision?: TemporalPrecision;
  original_date?: string;
  temporal_actor_role?:
  | 'PRE_FOUNDATION_ANCESTRAL'
  | 'SOVEREIGN_STATE_ACTION'
  | 'INSTITUTIONAL_ACTION'
  | 'PREDECESSOR_INSTITUTION'
  | 'SUCCESSOR_INSTITUTION'
  | 'UNCERTAIN';
  predecessor_entity_id?: string;
  successor_entity_id?: string;
  /** Phase D.5 acceptance: stable structural claim slot (value-free, line-free) for collision-free issue lineage. */
  claim_slot?: string;
}

export type FactComparisonOutcome =
  | 'VERIFIED_CONTRADICTION'
  | 'POTENTIAL_INCONSISTENCY'
  | 'COMPATIBLE_AGREEMENT'
  | 'REMODELING_PROPOSAL'
  | 'HISTORICAL_VARIATION'
  | 'HISTORICAL_SUPERSEDED'
  | 'SCENARIO_OR_ESTIMATE'
  | 'INTENTIONAL_AMBIGUITY'
  | 'UNRELIABLE_NARRATION'
  | 'INSUFFICIENT_EVIDENCE'
  | 'INCOMPATIBLE_SCOPE'
  | 'INCOMPATIBLE_UNIT'
  | 'INCOMPATIBLE_MEASUREMENT'
  | 'NOT_COMPARABLE'
  | 'SAME_CLAIM';

export interface FactComparisonResult {
  outcome: FactComparisonOutcome;
  reason: string;
  a: ComparableFact;
  b: ComparableFact;
  normalized_a?: string;
  normalized_b?: string;
  tolerance_basis?: ToleranceBasis;
}

export interface FactExtractionIssue {
  entity_id: string;
  entity_label: string;
  predicate: FactPredicate;
  path: string;
  line: number | null;
  locator: string;
  quote: string;
  reason: string;
  blob_sha: string;
}

export interface FactExtractionCoverage {
  total_corpus_documents: number;
  eligible_documents: number;
  inspected_documents: number;
  inspected_document_paths: string[];
  temporal_eligible_documents: number;
  temporal_inspected_documents: number;
  continuity_eligible_documents: number;
  continuity_inspected_documents: number;
  supported_fact_families: readonly FactPredicate[];
  supported_temporal_fact_families: readonly FactPredicate[];
  supported_continuity_fact_families: readonly FactPredicate[];
  populated_fact_families: readonly FactPredicate[];
  populated_assigned_fact_families: readonly FactPredicate[];
  extracted_production_facts: number;
  extracted_remodeling_facts: number;
  extracted_assigned_facts: number;
  extracted_unknown_facts: number;
  temporal_facts_by_precision: {
    exact: number;
    approximate: number;
    bounded_range: number;
    unknown: number;
  };
  identity_resolution: {
    canonical_entities: number;
    resolved_identities: number;
    ambiguous_identities: number;
    unresolved_identities: number;
    explicit_aliases: number;
    historical_names: number;
    multi_aspect_links: number;
    undisclosed_lineages: number;
  };
  verified_temporal_relationships: number;
  declared_causal_relationships: number;
  candidate_causal_relationships: number;
  explicit_source_backed_relationships: number;
  candidate_only_relationships: number;
  facts_by_predicate: Record<string, number>;
  assigned_facts_by_predicate: Record<string, number>;
  unknown_facts_by_predicate: Record<string, number>;
  facts_extracted: number;
  pairs_compared: number;
  agreements: number;
  exact_agreements: number;
  rounded_agreements: number;
  proposal_comparisons: number;
  proposal_divergences: number;
  contradictions: number;
  potential_inconsistencies: number;
  incompatible_scope_or_units: number;
  historical_variation: number;
  scenario_or_estimate: number;
  insufficient_evidence: number;
  missing_source_documents: string[];
  extraction_failures: FactExtractionIssue[];
  unsupported_formats: readonly string[];
}

export interface FactConsistencyAuditOutput {
  facts: ComparableFact[];
  comparisons: FactComparisonResult[];
  findings: Array<Omit<NarrativeAuditFinding, 'id'> & { key: string }>;
  coverage: FactExtractionCoverage;
  identityRegistry: EntityIdentityRegistry;
  invariants_evaluated: InvariantEvaluationRecord[];
  rule_executions: RuleExecutionRecord[];
  /** True when reltronland-vs-depcutland.md had a mismatching foundation year (suppresses false agreement title). */
  rvdFoundationConflict: boolean;
}

function normalizeNumeric(val: number, unit: string, predicate: FactPredicate, currency?: string) {
  return normalizeNumericFact(val, unit, predicate, currency);
}

function isAuthoritativeProductionCanon(f: ComparableFact): boolean {
  return f.source_side === 'production'
    && (f.canon_status === 'CANON_OBSERVED' || f.canon_status === 'CANON_DERIVED')
    && (!f.narrative_framing || f.narrative_framing === 'AUTHORITATIVE');
}

function formatFactValue(f: ComparableFact): string {
  switch (f.value.type) {
    case 'integer_bac': return `${f.value.value} BAC`;
    case 'bac_interval': return `${f.value.start_bac}–${f.value.end_bac} BAC`;
    case 'temporal': return formatTemporalValue(f.value.temporal);
    case 'temporal_ordering': return `${f.value.earlier_label} ${f.value.strict ? '<' : '≤'} ${f.value.later_label}`;
    case 'categorical': return `${f.value.polarity && f.value.polarity !== 'AFFIRMED' ? `[${f.value.polarity}] ` : ''}${f.value.value}`;
    case 'number': return `${f.value.value} ${f.unit}`.trim();
    case 'path': return f.value.value;
    case 'null_or_missing': return f.value.state;
  }
}

function factToTemporal(f: ComparableFact): NormalizedTemporalValue | null {
  if (f.value.type === 'temporal') return f.value.temporal;
  if (f.value.type === 'integer_bac') {
    const axis = f.value.value === 0 ? 0 : -f.value.value;
    return {
      calendar: normalizeCalendar(f.calendar),
      precision: 'EXACT',
      start_axis: axis,
      end_axis: axis,
      original_date: `${f.value.value} BAC`,
    };
  }
  if (f.value.type === 'bac_interval') {
    const inv = f.value.start_bac < f.value.end_bac;
    return {
      calendar: normalizeCalendar(f.calendar),
      precision: 'EXACT',
      start_axis: -(inv ? f.value.end_bac : f.value.start_bac),
      end_axis: -(inv ? f.value.start_bac : f.value.end_bac),
      original_date: `${f.value.start_bac}–${f.value.end_bac} BAC`,
      ...(inv ? { inverted: true } : {}),
    };
  }
  return null;
}

const REQUIRES_MONETARY_CONTEXT = new Set<FactPredicate>(['gdp_annual', 'gdp_per_capita']);
const REQUIRES_DENOMINATOR_CONTEXT = new Set<FactPredicate>([
  'gdp_per_capita',
  'gdp_planet_share',
  'primary_ancestry_share',
  'terrestrial_surface_share',
  'principal_habitat_share',
]);
const UNKNOWN_CONTEXT_RE = /^(?:unknown|unspecified|unassigned|n\/a|none|tbd)$/i;

function hasValidContext(v: string | undefined): boolean {
  if (!v) return false;
  const t = v.trim();
  return t.length > 0 && !UNKNOWN_CONTEXT_RE.test(t);
}

function resolvedCurrency(f: ComparableFact): string | null {
  if (hasValidContext(f.currency)) return f.currency!.trim().toUpperCase();
  const unitKey = normUnitKey(f.unit);
  if (/\busd\b/.test(unitKey)) return 'USD';
  return null;
}

/**
 * Pure deterministic comparator for two source-grounded facts.
 * Enforces identity, calendar, temporal, denominator/scope, currency, valuation basis, unit
 * normalization, epistemic authority, and narrative framing distinctions without fabricating or
 * silently overriding canon. Where required context is omitted on either side, returns
 * `INSUFFICIENT_EVIDENCE` rather than producing a falsely verified comparison.
 */
export function compareComparableFacts(
  a: ComparableFact,
  b: ComparableFact,
  opts?: { registry?: EntityIdentityRegistry },
): FactComparisonResult {
  if (a.entity_id !== b.entity_id || a.predicate !== b.predicate) {
    return { outcome: 'NOT_COMPARABLE', reason: 'Facts refer to different canonical entities or predicates.', a, b };
  }
  if (a.source_side === b.source_side && a.path === b.path && a.locator === b.locator) {
    return { outcome: 'SAME_CLAIM', reason: 'Both facts cite the exact same source location.', a, b };
  }
  if (a.value.type === 'null_or_missing' || b.value.type === 'null_or_missing' || a.canon_status === 'INSUFFICIENT_DATA' || b.canon_status === 'INSUFFICIENT_DATA') {
    return { outcome: 'INSUFFICIENT_EVIDENCE', reason: 'At least one claim is unassigned, null or missing; absence is never treated as zero or a contradiction.', a, b };
  }
  if (
    (a.value.type === 'temporal' && a.value.temporal.precision === 'UNKNOWN')
    || (b.value.type === 'temporal' && b.value.temporal.precision === 'UNKNOWN')
  ) {
    return { outcome: 'INSUFFICIENT_EVIDENCE', reason: 'At least one temporal claim has unknown or mythic/undated precision; absence of a date is never a contradiction.', a, b };
  }
  if (a.predicate !== 'source_document_reference' && (!hasValidContext(a.temporal_ref) || !hasValidContext(b.temporal_ref))) {
    return { outcome: 'INSUFFICIENT_EVIDENCE', reason: 'Missing or unspecified temporal context on at least one claim; time-bound facts cannot be verified without a reference period.', a, b };
  }
  const calA = normalizeCalendar(a.calendar);
  const calB = normalizeCalendar(b.calendar);
  if (calA !== calB) {
    return { outcome: 'INCOMPATIBLE_MEASUREMENT', reason: `Incompatible calendar systems (${a.calendar} vs ${b.calendar}).`, a, b };
  }
  if (a.temporal_ref !== b.temporal_ref) {
    return { outcome: 'HISTORICAL_VARIATION', reason: `Different reference periods (${a.temporal_ref} vs ${b.temporal_ref}); historical variation is not a contradiction.`, a, b };
  }
  if (a.scope !== b.scope) {
    return { outcome: 'INCOMPATIBLE_SCOPE', reason: `Incompatible measurement scopes/denominators (${a.scope} vs ${b.scope}).`, a, b };
  }

  // Denominator completeness & compatibility guard
  const aDen = hasValidContext(a.denominator) ? a.denominator!.trim() : null;
  const bDen = hasValidContext(b.denominator) ? b.denominator!.trim() : null;
  if (aDen && bDen) {
    if (aDen !== bDen) {
      return { outcome: 'INCOMPATIBLE_SCOPE', reason: `Incompatible denominators (${aDen} vs ${bDen}).`, a, b };
    }
  } else if (REQUIRES_DENOMINATOR_CONTEXT.has(a.predicate) || aDen || bDen) {
    return { outcome: 'INSUFFICIENT_EVIDENCE', reason: 'Missing required denominator context on at least one claim; cannot verify ratio/per-capita/share equivalence without both denominators.', a, b };
  }

  // Monetary currency & valuation-basis completeness & compatibility guards
  const aCur = resolvedCurrency(a);
  const bCur = resolvedCurrency(b);
  if (aCur && bCur) {
    if (aCur !== bCur) {
      return { outcome: 'INCOMPATIBLE_UNIT', reason: `Incompatible currencies (${aCur} vs ${bCur}); never equate nominal amounts across currencies.`, a, b };
    }
  } else if (REQUIRES_MONETARY_CONTEXT.has(a.predicate) || aCur || bCur) {
    return { outcome: 'INSUFFICIENT_EVIDENCE', reason: 'Missing required currency context on at least one monetary claim.', a, b };
  }

  const aBasis = hasValidContext(a.price_basis) ? a.price_basis!.trim() : null;
  const bBasis = hasValidContext(b.price_basis) ? b.price_basis!.trim() : null;
  if (aBasis && bBasis) {
    if (aBasis !== bBasis) {
      return { outcome: 'INCOMPATIBLE_MEASUREMENT', reason: `Incompatible economic/valuation definitions (${aBasis} vs ${bBasis}).`, a, b };
    }
  } else if (REQUIRES_MONETARY_CONTEXT.has(a.predicate) || aBasis || bBasis) {
    return { outcome: 'INSUFFICIENT_EVIDENCE', reason: 'Missing required valuation/price basis context (e.g. nominal vs PPP/real) on at least one monetary claim.', a, b };
  }

  // Authority & storytelling framing guards take precedence over raw value divergence.
  if (a.narrative_framing === 'INTENTIONAL_AMBIGUITY' || b.narrative_framing === 'INTENTIONAL_AMBIGUITY') {
    return { outcome: 'INTENTIONAL_AMBIGUITY', reason: 'Source explicitly frames at least one claim as intentional storytelling ambiguity.', a, b };
  }
  if (a.narrative_framing === 'UNRELIABLE_NARRATION' || b.narrative_framing === 'UNRELIABLE_NARRATION' || a.narrative_framing === 'COMPETING_VIEWPOINT' || b.narrative_framing === 'COMPETING_VIEWPOINT') {
    return { outcome: 'UNRELIABLE_NARRATION', reason: 'Source frames at least one claim as an in-world viewpoint or potentially unreliable narration.', a, b };
  }
  if (a.canon_status === 'ARCHIVED' || b.canon_status === 'ARCHIVED' || a.narrative_framing === 'HISTORICAL_SUPERSEDED' || b.narrative_framing === 'HISTORICAL_SUPERSEDED') {
    return { outcome: 'HISTORICAL_SUPERSEDED', reason: 'At least one claim is an archived or superseded vintage, not active production canon.', a, b };
  }
  if (a.source_side === 'remodeling' || b.source_side === 'remodeling' || a.canon_status === 'PROPOSED' || b.canon_status === 'PROPOSED') {
    return { outcome: 'REMODELING_PROPOSAL', reason: 'At least one claim belongs to the remodeling proposal workspace rather than ratified production canon.', a, b };
  }
  if (a.canon_status === 'SCENARIO' || b.canon_status === 'SCENARIO' || a.canon_status === 'MODEL_ESTIMATE' || b.canon_status === 'MODEL_ESTIMATE') {
    return { outcome: 'SCENARIO_OR_ESTIMATE', reason: 'At least one claim is a conditional scenario or model estimate, not ratified canon.', a, b };
  }

  // Value comparison with safe unit normalization.
  if (a.value.type === 'integer_bac' && b.value.type === 'integer_bac') {
    if (normUnitKey(a.unit) !== 'bac' || normUnitKey(b.unit) !== 'bac') {
      return { outcome: 'INCOMPATIBLE_UNIT', reason: `Incompatible BAC units (${a.unit} vs ${b.unit}).`, a, b };
    }
    if (a.value.value === b.value.value) {
      return {
        outcome: 'COMPATIBLE_AGREEMENT',
        reason: `Both sources record ${a.value.value} BAC.`,
        a, b, normalized_a: `${a.value.value} BAC`, normalized_b: `${b.value.value} BAC`,
        tolerance_basis: 'EXACT_OR_FLOAT_EPSILON',
      };
    }
    return {
      outcome: isAuthoritativeProductionCanon(a) && isAuthoritativeProductionCanon(b) ? 'VERIFIED_CONTRADICTION' : 'POTENTIAL_INCONSISTENCY',
      reason: `Authoritative sources disagree on BAC year: ${a.value.value} BAC vs ${b.value.value} BAC.`,
      a, b, normalized_a: `${a.value.value} BAC`, normalized_b: `${b.value.value} BAC`,
    };
  }

  if (a.value.type === 'bac_interval' && b.value.type === 'bac_interval') {
    if (a.value.start_bac === b.value.start_bac && a.value.end_bac === b.value.end_bac) {
      return {
        outcome: 'COMPATIBLE_AGREEMENT',
        reason: `Both sources record ${a.value.start_bac}–${a.value.end_bac} BAC.`,
        a, b, normalized_a: `${a.value.start_bac}–${a.value.end_bac} BAC`, normalized_b: `${b.value.start_bac}–${b.value.end_bac} BAC`,
        tolerance_basis: 'EXACT_OR_FLOAT_EPSILON',
      };
    }
    return {
      outcome: isAuthoritativeProductionCanon(a) && isAuthoritativeProductionCanon(b) ? 'VERIFIED_CONTRADICTION' : 'POTENTIAL_INCONSISTENCY',
      reason: `Authoritative sources disagree on BAC interval: ${a.value.start_bac}–${a.value.end_bac} BAC vs ${b.value.start_bac}–${b.value.end_bac} BAC.`,
      a, b, normalized_a: `${a.value.start_bac}–${a.value.end_bac} BAC`, normalized_b: `${b.value.start_bac}–${b.value.end_bac} BAC`,
    };
  }

  if ((a.value.type === 'integer_bac' && b.value.type === 'bac_interval') || (a.value.type === 'bac_interval' && b.value.type === 'integer_bac')) {
    const point = a.value.type === 'integer_bac' ? a.value.value : (b.value as { type: 'integer_bac'; value: number }).value;
    const span = a.value.type === 'bac_interval' ? a.value : (b.value as { type: 'bac_interval'; start_bac: number; end_bac: number });
    if (span.start_bac === point && span.end_bac === point) {
      return { outcome: 'COMPATIBLE_AGREEMENT', reason: `Point year ${point} BAC matches degenerate interval.`, a, b, tolerance_basis: 'EXACT_OR_FLOAT_EPSILON' };
    }
    return {
      outcome: isAuthoritativeProductionCanon(a) && isAuthoritativeProductionCanon(b) ? 'VERIFIED_CONTRADICTION' : 'POTENTIAL_INCONSISTENCY',
      reason: `Point year ${point} BAC conflicts with multi-year interval ${span.start_bac}–${span.end_bac} BAC.`,
      a, b, normalized_a: formatFactValue(a), normalized_b: formatFactValue(b),
    };
  }

  // Temporal values (Phase D.3 normalized BAC/AC, approximate, bounded ranges, and cross-compat with legacy integer_bac/bac_interval)
  if (a.value.type === 'temporal' || b.value.type === 'temporal') {
    const ta = factToTemporal(a);
    const tb = factToTemporal(b);
    if (!ta || !tb) {
      return { outcome: 'INCOMPATIBLE_MEASUREMENT', reason: `Incompatible temporal representations (${a.value.type} vs ${b.value.type}).`, a, b };
    }
    const cmp = compareNormalizedTemporalValues(ta, tb);
    const na = formatTemporalValue(ta);
    const nb = formatTemporalValue(tb);
    if (cmp.kind === 'INCOMPATIBLE_CALENDAR') {
      return { outcome: 'INCOMPATIBLE_MEASUREMENT', reason: cmp.reason, a, b, normalized_a: na, normalized_b: nb };
    }
    if (cmp.kind === 'INSUFFICIENT_EVIDENCE') {
      return { outcome: 'INSUFFICIENT_EVIDENCE', reason: cmp.reason, a, b, normalized_a: na, normalized_b: nb };
    }
    if (cmp.kind === 'EXACT_AGREEMENT') {
      return {
        outcome: 'COMPATIBLE_AGREEMENT',
        reason: cmp.reason,
        a, b, normalized_a: na, normalized_b: nb,
        tolerance_basis: 'EXACT_OR_FLOAT_EPSILON',
      };
    }
    if (cmp.kind === 'APPROXIMATE_COMPATIBLE') {
      return {
        outcome: 'COMPATIBLE_AGREEMENT',
        reason: cmp.reason,
        a, b, normalized_a: na, normalized_b: nb,
        tolerance_basis: 'APPROXIMATE_TEMPORAL_ENVELOPE',
      };
    }
    return {
      outcome: isAuthoritativeProductionCanon(a) && isAuthoritativeProductionCanon(b) ? 'VERIFIED_CONTRADICTION' : 'POTENTIAL_INCONSISTENCY',
      reason: cmp.reason,
      a, b, normalized_a: na, normalized_b: nb,
    };
  }

  if (a.value.type === 'number' && b.value.type === 'number') {
    const na = normalizeNumeric(a.value.value, a.unit, a.predicate, aCur ?? undefined);
    const nb = normalizeNumeric(b.value.value, b.unit, b.predicate, bCur ?? undefined);
    if (!na || !nb || na.canonicalUnit !== nb.canonicalUnit) {
      return { outcome: 'INCOMPATIBLE_UNIT', reason: `Incompatible or unsupported units (${a.unit} vs ${b.unit}).`, a, b };
    }
    const cmp = withinJustifiedTolerance(na, nb, a.source_decimals, b.source_decimals, a.source_sci_exp ?? 0, b.source_sci_exp ?? 0);
    if (cmp.equal) {
      return {
        outcome: 'COMPATIBLE_AGREEMENT',
        reason: `Equivalent values within justified source tolerance (${na.value} ${na.canonicalUnit} vs ${nb.value} ${nb.canonicalUnit}; basis=${cmp.basis}, tol=${cmp.tolerance}).`,
        a, b, normalized_a: `${na.value} ${na.canonicalUnit}`, normalized_b: `${nb.value} ${nb.canonicalUnit}`,
        tolerance_basis: cmp.basis,
      };
    }
    return {
      outcome: isAuthoritativeProductionCanon(a) && isAuthoritativeProductionCanon(b) ? 'VERIFIED_CONTRADICTION' : 'POTENTIAL_INCONSISTENCY',
      reason: `Authoritative sources disagree beyond justified tolerance (${cmp.basis}, tol=${cmp.tolerance}): ${na.value} ${na.canonicalUnit} vs ${nb.value} ${nb.canonicalUnit}.`,
      a, b, normalized_a: `${na.value} ${na.canonicalUnit}`, normalized_b: `${nb.value} ${nb.canonicalUnit}`,
      tolerance_basis: cmp.basis,
    };
  }

  if (a.value.type === 'path' && b.value.type === 'path') {
    if (a.value.value === b.value.value) return { outcome: 'COMPATIBLE_AGREEMENT', reason: `Both cite ${a.value.value}.`, a, b, tolerance_basis: 'EXACT_OR_FLOAT_EPSILON' };
    return {
      outcome: isAuthoritativeProductionCanon(a) && isAuthoritativeProductionCanon(b) ? 'VERIFIED_CONTRADICTION' : 'POTENTIAL_INCONSISTENCY',
      reason: `Conflicting declared paths (${a.value.value} vs ${b.value.value}).`,
      a, b,
    };
  }

  // Phase D.4 categorical continuity facts (identity, legal standing, authority semantics, offices, jurisdiction, tech rules, lineage)
  if (a.value.type === 'categorical' && b.value.type === 'categorical') {
    const ca = a.value;
    const cb = b.value;
    if (ca.polarity === 'UNDISCLOSED' || cb.polarity === 'UNDISCLOSED') {
      return {
        outcome: 'INTENTIONAL_AMBIGUITY',
        reason: 'At least one claim marks an intentionally undisclosed identity or family lineage; never treated as a contradiction.',
        a, b,
      };
    }
    // Check jurisdiction BEFORE exemption matching so cross-jurisdiction exemptions never apply!
    const jurA = ca.jurisdiction ? normalizeNameKey(ca.jurisdiction) : '';
    const jurB = cb.jurisdiction ? normalizeNameKey(cb.jurisdiction) : '';
    if (jurA && jurB && jurA !== jurB) {
      return {
        outcome: 'INCOMPATIBLE_SCOPE',
        reason: `Incompatible jurisdictions (${ca.jurisdiction} vs ${cb.jurisdiction}); laws or institutional authorities limited to distinct jurisdictions do not contradict one another.`,
        a, b,
      };
    }
    if (
      (jurA !== jurB)
      && (a.predicate === 'law_applicability_rule' || a.predicate === 'institutional_leadership_office' || a.predicate === 'technology_capability_rule')
    ) {
      return {
        outcome: 'INSUFFICIENT_EVIDENCE',
        reason: `Jurisdiction specificity mismatch (${ca.jurisdiction ?? 'unspecified'} vs ${cb.jurisdiction ?? 'unspecified'}); cannot verify conflict without matching jurisdiction.`,
        a, b,
      };
    }
    // Legal exemption applies ONLY when its declared target matches this entity (same rule scope, jurisdiction, and period already matched above)
    const exemptionApplies = (exVal: CategoricalFactValue, entityId: string): boolean => {
      if (!exVal.exemption_target) return false;
      if (exVal.exemption_target === entityId) return true;
      if (opts?.registry) {
        const resA = resolveEntityIdentity(opts.registry, exVal.exemption_target, { followAspectLink: true });
        const resB = resolveEntityIdentity(opts.registry, entityId, { followAspectLink: true });
        if (resA.status === 'RESOLVED' && resB.status === 'RESOLVED' && resA.canonical_id === resB.canonical_id) return true;
      }
      return false;
    };
    if (exemptionApplies(ca, b.entity_id) || exemptionApplies(cb, a.entity_id)) {
      return {
        outcome: 'COMPATIBLE_AGREEMENT',
        reason: 'An explicit source-documented legal exemption applies to this entity, rule, jurisdiction, and period; exempt case does not contradict the general rule.',
        a, b,
      };
    }
    if (ca.exemption_target || cb.exemption_target) {
      return {
        outcome: 'INCOMPATIBLE_SCOPE',
        reason: 'Legal exemption targets a different entity and does not apply to this claim.',
        a, b,
      };
    }
    if (areAuthoritySemanticsDistinct(ca.semantic_kind, cb.semantic_kind)) {
      return {
        outcome: 'INCOMPATIBLE_SCOPE',
        reason: `Distinct institutional/authority concepts (${ca.semantic_kind} vs ${cb.semantic_kind}); distinct relationship dimensions never conflate into a contradiction.`,
        a, b,
      };
    }
    const normA = normalizeNameKey(ca.value);
    const normB = normalizeNameKey(cb.value);
    const polA = ca.polarity ?? 'AFFIRMED';
    const polB = cb.polarity ?? 'AFFIRMED';
    const isNeg = (p: string) => p === 'DENIED' || p === 'PROHIBITED';
    const isPos = (p: string) => p === 'AFFIRMED' || p === 'USED_OR_CLAIMED';

    // Additive identity metadata (aliases, historical names, multi-aspect dossier links) never collide when distinct
    if (a.predicate === 'entity_explicit_alias' || a.predicate === 'entity_historical_name' || a.predicate === 'entity_aspect_link') {
      return {
        outcome: normA === normB ? 'COMPATIBLE_AGREEMENT' : 'INCOMPATIBLE_SCOPE',
        reason: normA === normB
          ? `Both sources agree on ${ca.value}.`
          : `Additive entity identity attributes (${ca.value} vs ${cb.value}) are distinct non-conflicting descriptors.`,
        a, b, normalized_a: ca.value, normalized_b: cb.value,
      };
    }

    // Roles & offices: resolve explicitly documented aliases (production-authoritative only) BEFORE treating
    // differently written officeholder names as distinct people; require explicit exclusivity for conflict.
    if (a.predicate === 'character_role_or_title' || a.predicate === 'institutional_leadership_office') {
      let sameHolder = normA === normB;
      let holderAmbiguous = false;
      if (!sameHolder && opts?.registry && a.predicate === 'institutional_leadership_office') {
        const rA = resolveEntityIdentity(opts.registry, ca.value, { temporalRef: a.temporal_ref, followAspectLink: true });
        const rB = resolveEntityIdentity(opts.registry, cb.value, { temporalRef: b.temporal_ref, followAspectLink: true });
        if (rA.status === 'RESOLVED' && rB.status === 'RESOLVED' && rA.canonical_id === rB.canonical_id) {
          sameHolder = true;
        } else if (rA.status === 'AMBIGUOUS' || rB.status === 'AMBIGUOUS') {
          holderAmbiguous = true;
        }
      }
      if (sameHolder && isPos(polA) === isPos(polB)) {
        return {
          outcome: 'COMPATIBLE_AGREEMENT',
          reason: normA === normB
            ? `Both sources record compatible role/office value "${ca.value}".`
            : `Both sources refer to the same canonical officeholder ("${ca.value}" and "${cb.value}") via explicit documented alias.`,
          a, b, normalized_a: ca.value, normalized_b: cb.value, tolerance_basis: 'EXACT_OR_FLOAT_EPSILON',
        };
      }
      if (sameHolder && ((isPos(polA) && isNeg(polB)) || (isNeg(polA) && isPos(polB)))) {
        return {
          outcome: isAuthoritativeProductionCanon(a) && isAuthoritativeProductionCanon(b) ? 'VERIFIED_CONTRADICTION' : 'POTENTIAL_INCONSISTENCY',
          reason: `Authoritative sources directly contradict polarity for role/office "${ca.value}" (${polA} vs ${polB}).`,
          a, b, normalized_a: `${polA}:${ca.value}`, normalized_b: `${polB}:${cb.value}`,
        };
      }
      if (ca.exclusivity === 'EXCLUSIVE_SINGLE_HOLDER' || cb.exclusivity === 'EXCLUSIVE_SINGLE_HOLDER') {
        if (holderAmbiguous) {
          return {
            outcome: 'INSUFFICIENT_EVIDENCE',
            reason: `At least one officeholder name ("${ca.value}" vs "${cb.value}") is identity-ambiguous; cannot verify exclusive office conflict without disambiguation.`,
            a, b, normalized_a: ca.value, normalized_b: cb.value,
          };
        }
        return {
          outcome: isAuthoritativeProductionCanon(a) && isAuthoritativeProductionCanon(b) ? 'VERIFIED_CONTRADICTION' : 'POTENTIAL_INCONSISTENCY',
          reason: `Explicitly exclusive office (${a.scope}, period ${a.temporal_ref}) has conflicting holders: "${ca.value}" vs "${cb.value}".`,
          a, b, normalized_a: ca.value, normalized_b: cb.value,
        };
      }
      return {
        outcome: 'COMPATIBLE_AGREEMENT',
        reason: `Multiple compatible roles or non-exclusive offices (${ca.value} and ${cb.value}) may legitimately coexist without explicit exclusivity.`,
        a, b, normalized_a: ca.value, normalized_b: cb.value,
      };
    }

    // Technology capability restriction vs documented usage (only when version, applicability, and operating context are compatible)
    if (a.predicate === 'technology_capability_rule') {
      const capVsUse =
        (ca.semantic_kind === 'TECHNOLOGY_CAPABILITY' && isNeg(polA) && cb.semantic_kind === 'TECHNOLOGY_USAGE' && isPos(polB))
        || (cb.semantic_kind === 'TECHNOLOGY_CAPABILITY' && isNeg(polB) && ca.semantic_kind === 'TECHNOLOGY_USAGE' && isPos(polA));
      if (capVsUse) {
        const compat = checkTechCapabilityCompatibility(ca, cb, a.entity_id);
        if (!compat.compatible) {
          return {
            outcome: compat.outcome,
            reason: compat.reason,
            a, b, normalized_a: `${polA}:${ca.value}`, normalized_b: `${polB}:${cb.value}`,
          };
        }
        return {
          outcome: isAuthoritativeProductionCanon(a) && isAuthoritativeProductionCanon(b) ? 'VERIFIED_CONTRADICTION' : 'POTENTIAL_INCONSISTENCY',
          reason: `Documented technology usage conflicts with authoritative capability restriction (${ca.value} vs ${cb.value}).`,
          a, b, normalized_a: `${polA}:${ca.value}`, normalized_b: `${polB}:${cb.value}`,
        };
      }
    }

    // Same normalized value: check polarity compatibility
    if (normA === normB) {
      if ((isPos(polA) && isNeg(polB)) || (isNeg(polA) && isPos(polB))) {
        return {
          outcome: isAuthoritativeProductionCanon(a) && isAuthoritativeProductionCanon(b) ? 'VERIFIED_CONTRADICTION' : 'POTENTIAL_INCONSISTENCY',
          reason: `Authoritative sources state opposite polarity (${polA} vs ${polB}) for ${a.predicate} (${ca.value}).`,
          a, b, normalized_a: `${polA}:${ca.value}`, normalized_b: `${polB}:${cb.value}`,
        };
      }
      return {
        outcome: 'COMPATIBLE_AGREEMENT',
        reason: `Both sources agree on ${a.predicate} = ${ca.value}.`,
        a, b, normalized_a: ca.value, normalized_b: cb.value, tolerance_basis: 'EXACT_OR_FLOAT_EPSILON',
      };
    }

    // Opposite polarity on same rule/relation scope (e.g. ALLOWED vs PROHIBITED)
    if ((isPos(polA) && isNeg(polB)) || (isNeg(polA) && isPos(polB))) {
      return {
        outcome: isAuthoritativeProductionCanon(a) && isAuthoritativeProductionCanon(b) ? 'VERIFIED_CONTRADICTION' : 'POTENTIAL_INCONSISTENCY',
        reason: `Authoritative sources state incompatible polarity (${polA}: ${ca.value} vs ${polB}: ${cb.value}) for ${a.predicate} in scope ${a.scope}.`,
        a, b, normalized_a: `${polA}:${ca.value}`, normalized_b: `${polB}:${cb.value}`,
      };
    }

    // Single-valued canonical standing / residence / lineage disagreement in same scope & period
    if (a.predicate === 'entity_legal_standing' || a.predicate === 'character_affiliation' || a.predicate === 'character_family_lineage') {
      return {
        outcome: isAuthoritativeProductionCanon(a) && isAuthoritativeProductionCanon(b) ? 'VERIFIED_CONTRADICTION' : 'POTENTIAL_INCONSISTENCY',
        reason: `Authoritative sources disagree on ${a.predicate} for ${a.entity_label}: "${ca.value}" vs "${cb.value}".`,
        a, b, normalized_a: ca.value, normalized_b: cb.value,
      };
    }

    return {
      outcome: 'POTENTIAL_INCONSISTENCY',
      reason: `Distinct categorical claims for ${a.predicate} (${ca.value} vs ${cb.value}) require creator review.`,
      a, b, normalized_a: ca.value, normalized_b: cb.value,
    };
  }

  return { outcome: 'INCOMPATIBLE_MEASUREMENT', reason: `Incompatible value representations (${a.value.type} vs ${b.value.type}).`, a, b };
}

type Json = Record<string, unknown>;
const isObj = (v: unknown): v is Json => !!v && typeof v === 'object' && !Array.isArray(v);
const NON_CANON_STATUS_RE = /(?:^|[^a-z])(provisional|deprecated|superseded|archived|proposed|draft|unratified|scenario|tentative)(?:$|[^a-z])/i;
const isCanonLabel = (v: unknown): boolean => typeof v === 'string' && !NON_CANON_STATUS_RE.test(v) && /^C(\b|_|$)/.test(v);

function canonicalUnitForFact(f: ComparableFact): string {
  if (f.value.type === 'number') {
    const norm = normalizeNumeric(f.value.value, f.unit, f.predicate, f.currency);
    return norm ? norm.canonicalUnit : normUnitKey(f.unit);
  }
  if (f.value.type === 'integer_bac' || f.value.type === 'bac_interval' || f.value.type === 'temporal' || f.value.type === 'temporal_ordering') {
    return normalizeCalendar(f.calendar);
  }
  return f.unit;
}

function canonicalClaimToken(f: ComparableFact): string {
  const slot = f.path.endsWith('.json') ? f.locator : f.rule_id;
  let valToken: string;
  if (f.value.type === 'integer_bac') valToken = `${f.value.value}BAC`;
  else if (f.value.type === 'bac_interval') valToken = `${f.value.start_bac}-${f.value.end_bac}BAC`;
  else if (f.value.type === 'temporal') valToken = `${f.value.temporal.calendar}:${f.value.temporal.precision}:${f.value.temporal.start_axis ?? 'null'}..${f.value.temporal.end_axis ?? 'null'}${typeof f.value.temporal.subyear_day_of_year === 'number' ? `:d${f.value.temporal.subyear_day_of_year}` : ''}`;
  else if (f.value.type === 'temporal_ordering') valToken = `${f.value.earlier_entity_id}${f.value.strict ? '<' : '<='}${f.value.later_entity_id}`;
  else if (f.value.type === 'categorical') valToken = `${f.value.polarity ?? 'AFFIRMED'}:${normalizeNameKey(f.value.value)}`;
  else if (f.value.type === 'number') {
    const norm = normalizeNumeric(f.value.value, f.unit, f.predicate, f.currency);
    valToken = norm ? `${Number(norm.value.toPrecision(10))}|${norm.canonicalUnit}` : `${f.value.value}|${normUnitKey(f.unit)}`;
  } else if (f.value.type === 'path') {
    valToken = f.value.value;
  } else {
    valToken = f.value.state;
  }
  return `${f.path}#${slot}=${valToken}`;
}

function passageFromFact(f: ComparableFact): NarrativePassageRef {
  const slot = f.claim_slot ?? (f.path.endsWith('.json') ? f.locator : f.rule_id);
  const measurementContext = f.price_basis ?? f.metric_id;
  return {
    side: f.source_side,
    repository: f.repository,
    commit_sha: f.commit_sha,
    path: f.path,
    blob_sha: f.blob_sha,
    line: f.line,
    locator: f.locator,
    quote: f.quote,
    verification_mode: 'EXACT_VALUE',
    claim_context: {
      entity_id: f.entity_id,
      predicate: f.predicate,
      scope: f.scope,
      unit: canonicalUnitForFact(f),
      temporal_ref: f.temporal_ref,
      rule_id: f.rule_id,
      slot,
      ...(f.denominator ? { denominator: f.denominator } : {}),
      ...(measurementContext ? { measurement_context: measurementContext } : {}),
      authority: f.canon_status,
    },
  };
}

function classifyHeadingContext(heading: string): { status: EpistemicStatus; framing: FactNarrativeFraming } {
  const h = heading.toLowerCase();
  if (/\b(?:archived|superseded|legacy|pre-rebase|retired|historical snapshot|nccm\s*v[234])\b/.test(h)) {
    return { status: 'ARCHIVED', framing: 'HISTORICAL_SUPERSEDED' };
  }
  if (/\b(?:remodeling|proposal|provisional|working draft|unratified)\b/.test(h)) {
    return { status: 'PROPOSED', framing: 'AUTHORITATIVE' };
  }
  if (/\b(?:scenario|hypothetical|what-if|simulation|estimate|projection)\b/.test(h)) {
    return { status: 'SCENARIO', framing: 'AUTHORITATIVE' };
  }
  if (/\b(?:deliberately mysterious|intentional ambiguity|open canon|unestablished)\b/.test(h)) {
    return { status: 'CANON_OBSERVED', framing: 'INTENTIONAL_AMBIGUITY' };
  }
  if (/\b(?:unreliable|propaganda|in-world perspective|competing accounts|rumor)\b/.test(h)) {
    return { status: 'CANON_OBSERVED', framing: 'UNRELIABLE_NARRATION' };
  }
  return { status: 'CANON_OBSERVED', framing: 'AUTHORITATIVE' };
}

function lineFramingOverride(line: string, current: { status: EpistemicStatus; framing: FactNarrativeFraming }): { status: EpistemicStatus; framing: FactNarrativeFraming } {
  const low = line.toLowerCase();
  if (/\b(?:superseded|archived|former vintage|retired)\b/.test(low)) return { status: 'ARCHIVED', framing: 'HISTORICAL_SUPERSEDED' };
  if (/\b(?:deliberately mysterious|intentionally ambiguous|not fully established)\b/.test(low)) return { status: current.status, framing: 'INTENTIONAL_AMBIGUITY' };
  if (/\b(?:unreliable narrator|in-world perspective|propaganda|disputed rumor)\b/.test(low)) return { status: current.status, framing: 'UNRELIABLE_NARRATION' };
  if (/\b(?:remodeling proposal|provisional candidate|unratified proposal)\b/.test(low)) return { status: 'PROPOSED', framing: current.framing };
  if (/\b(?:conditional scenario|hypothetical scenario|simulation v\d+)\b/.test(low)) return { status: 'SCENARIO', framing: current.framing };
  return current;
}

function parseNumberLiteral(raw: string): number | null {
  const cleaned = raw.replace(/,/g, '').trim();
  const v = Number(cleaned);
  return Number.isFinite(v) ? v : null;
}

const UNKNOWN_CELL_RE = /\b(?:not assigned|unassigned|unknown|not enumerated|tbd|n\/a|pending ratification)\b/i;

/** Extract structured canonical facts from NCCM JSON on one snapshot. */
export function extractNccmFacts(
  snapshot: SourceSnapshot,
  datasetPath: string,
  doc: Json,
  blobSha: string,
): { facts: ComparableFact[]; countryCollections: Map<string, 'countries_14' | 'countries_5'> } {
  const facts: ComparableFact[] = [];
  const countryCollections = new Map<string, 'countries_14' | 'countries_5'>();
  const isRemod = snapshot.identity.side === 'remodeling';
  const datasetCanon = isCanonLabel((doc.canon_ratification as Json | undefined)?.status);
  const base = {
    source_side: snapshot.identity.side,
    repository: snapshot.identity.repository,
    commit_sha: snapshot.identity.commit_sha,
    path: datasetPath,
    blob_sha: blobSha,
    line: null as number | null,
    narrative_framing: 'AUTHORITATIVE' as const,
  };

  for (const collection of ['countries_14', 'countries_5'] as const) {
    const list = doc[collection];
    if (!Array.isArray(list)) continue;
    for (const raw of list) {
      if (!isObj(raw) || typeof raw.name !== 'string') continue;
      const name = raw.name;
      const entityId = `country:${slug(name)}`;
      countryCollections.set(entityId, collection);
      const recCanon = isCanonLabel(raw.canon_status);
      const statusFor = (assigned: boolean): EpistemicStatus => (isRemod ? 'PROPOSED' : !assigned ? 'INSUFFICIENT_DATA' : recCanon ? 'CANON_OBSERVED' : 'PROPOSED');

      // Population (Year 0, resident sentients)
      const pop = raw.population_billion;
      const popLoc = `${collection}[${name}].population_billion`;
      if (typeof pop === 'number' && Number.isFinite(pop)) {
        facts.push({
          ...base, entity_id: entityId, entity_label: name, predicate: 'national_population',
          value: { type: 'number', value: pop }, unit: 'billion sentients', scope: 'national_resident_sentients',
          temporal_ref: 'Year 0', calendar: 'BAC', canon_status: statusFor(true),
          locator: popLoc, quote: `${popLoc} = ${pop} billion sentients`, rule_id: 'FACT-NCCM-POPULATION',
        });
      } else if (pop === null || !('population_billion' in raw)) {
        const state = pop === null ? 'NULL' : 'MISSING';
        facts.push({
          ...base, entity_id: entityId, entity_label: name, predicate: 'national_population',
          value: { type: 'null_or_missing', state }, unit: 'billion sentients', scope: 'national_resident_sentients',
          temporal_ref: 'Year 0', calendar: 'BAC', canon_status: 'INSUFFICIENT_DATA',
          locator: popLoc, quote: `${popLoc} = ${state.toLowerCase()}`, rule_id: 'FACT-NCCM-POPULATION',
        });
      }

      // Terrestrial land area (Year 0, million km2)
      const area = raw.land_area_million_km2;
      const areaLoc = `${collection}[${name}].land_area_million_km2`;
      if (typeof area === 'number' && Number.isFinite(area)) {
        facts.push({
          ...base, entity_id: entityId, entity_label: name, predicate: 'national_land_area',
          value: { type: 'number', value: area }, unit: 'million km²', scope: 'national_terrestrial_land_area',
          temporal_ref: 'Year 0', calendar: 'BAC', canon_status: statusFor(true),
          locator: areaLoc, quote: `${areaLoc} = ${area} million km²`, rule_id: 'FACT-NCCM-LAND-AREA',
        });
      } else if (area === null || !('land_area_million_km2' in raw)) {
        const state = area === null ? 'NULL' : 'MISSING';
        facts.push({
          ...base, entity_id: entityId, entity_label: name, predicate: 'national_land_area',
          value: { type: 'null_or_missing', state }, unit: 'million km²', scope: 'national_terrestrial_land_area',
          temporal_ref: 'Year 0', calendar: 'BAC', canon_status: 'INSUFFICIENT_DATA',
          locator: areaLoc, quote: `${areaLoc} = ${state.toLowerCase()}`, rule_id: 'FACT-NCCM-LAND-AREA',
        });
      }

      // Explicit structured country source-document reference
      if (typeof raw.source === 'string' && raw.source.trim()) {
        const srcLoc = `${collection}[${name}].source`;
        facts.push({
          ...base, entity_id: entityId, entity_label: name, predicate: 'source_document_reference',
          value: { type: 'path', value: raw.source.trim() }, unit: 'repo_path', scope: 'declared_source_document',
          temporal_ref: 'CURRENT_SNAPSHOT', calendar: 'NONE', canon_status: statusFor(true),
          locator: srcLoc, quote: `${srcLoc} = "${raw.source.trim()}"`, rule_id: 'FACT-NCCM-COUNTRY-SOURCE',
        });
      }

      const pushNumOrNull = (opts: {
        field: string;
        val: unknown;
        present: boolean;
        predicate: FactPredicate;
        unit: string;
        scope: string;
        rule_id: string;
        metric_id: string;
        temporal_ref?: string;
        denominator?: string;
        currency?: string;
        price_basis?: string;
        statusOverride?: EpistemicStatus;
        framingOverride?: FactNarrativeFraming;
      }) => {
        const loc = `${collection}[${name}].${opts.field}`;
        const temporal_ref = opts.temporal_ref ?? 'Year 0';
        const framing = opts.framingOverride ?? 'AUTHORITATIVE';
        if (typeof opts.val === 'number' && Number.isFinite(opts.val)) {
          const norm = normalizeNumeric(opts.val, opts.unit, opts.predicate, opts.currency);
          facts.push({
            ...base, entity_id: entityId, entity_label: name, predicate: opts.predicate,
            value: { type: 'number', value: opts.val }, unit: opts.unit, scope: opts.scope,
            temporal_ref, calendar: 'BAC', canon_status: opts.statusOverride ?? statusFor(true),
            narrative_framing: framing, locator: loc, quote: `${loc} = ${opts.val} ${opts.unit}`,
            rule_id: opts.rule_id, metric_id: opts.metric_id, denominator: opts.denominator,
            currency: opts.currency, price_basis: opts.price_basis,
            original_value: opts.val, original_unit: opts.unit,
            normalized_value: norm?.value ?? null, normalized_unit: norm?.canonicalUnit,
          });
        } else if (opts.val === null || !opts.present) {
          const state = opts.val === null ? 'NULL' : 'MISSING';
          facts.push({
            ...base, entity_id: entityId, entity_label: name, predicate: opts.predicate,
            value: { type: 'null_or_missing', state }, unit: opts.unit, scope: opts.scope,
            temporal_ref, calendar: 'BAC', canon_status: 'INSUFFICIENT_DATA',
            narrative_framing: framing, locator: loc, quote: `${loc} = ${state.toLowerCase()}`,
            rule_id: opts.rule_id, metric_id: opts.metric_id, denominator: opts.denominator,
            currency: opts.currency, price_basis: opts.price_basis,
          });
        }
      };

      // Phase D.2 macroeconomic & development indicators
      pushNumOrNull({
        field: 'gdp_usd_annual_V6', val: raw.gdp_usd_annual_V6, present: 'gdp_usd_annual_V6' in raw,
        predicate: 'gdp_annual', unit: 'USD', scope: 'nominal_usd_v6_annual',
        rule_id: 'FACT-NCCM-GDP-ANNUAL', metric_id: 'gdp_usd_annual_V6', currency: 'USD', price_basis: 'nominal_v6',
      });
      pushNumOrNull({
        field: 'gdp_per_capita_usd_V6', val: raw.gdp_per_capita_usd_V6, present: 'gdp_per_capita_usd_V6' in raw,
        predicate: 'gdp_per_capita', unit: 'USD per sentient', scope: 'nominal_usd_v6_per_resident',
        rule_id: 'FACT-NCCM-GDP-PER-CAPITA', metric_id: 'gdp_per_capita_usd_V6', currency: 'USD', price_basis: 'nominal_v6',
        denominator: 'national_resident_sentients',
      });
      pushNumOrNull({
        field: 'gdp_planet_share', val: raw.gdp_planet_share, present: 'gdp_planet_share' in raw,
        predicate: 'gdp_planet_share', unit: 'ratio of planetary GDP', scope: 'share_of_planetary_nominal_gdp_v6',
        rule_id: 'FACT-NCCM-GDP-SHARE', metric_id: 'gdp_planet_share', denominator: 'planetary_nominal_gdp_v6',
      });
      pushNumOrNull({
        field: 'sdi', val: raw.sdi, present: 'sdi' in raw,
        predicate: 'sdi', unit: 'scale 0–1', scope: 'national_sdi_composite',
        rule_id: 'FACT-NCCM-SDI', metric_id: 'sdi',
      });
      if ('sdi_individual_component' in raw) {
        pushNumOrNull({
          field: 'sdi_individual_component', val: raw.sdi_individual_component, present: true,
          predicate: 'sdi', unit: 'scale 0–1', scope: 'sdi_individual_component',
          rule_id: 'FACT-NCCM-SDI-INDIVIDUAL', metric_id: 'sdi_individual_component',
        });
      }
      if ('sdi_institution_component' in raw) {
        pushNumOrNull({
          field: 'sdi_institution_component', val: raw.sdi_institution_component, present: true,
          predicate: 'sdi', unit: 'scale 0–1', scope: 'sdi_institution_component',
          rule_id: 'FACT-NCCM-SDI-INSTITUTION', metric_id: 'sdi_institution_component',
        });
      }
      if ('income_gini' in raw) {
        pushNumOrNull({
          field: 'income_gini', val: raw.income_gini, present: true,
          predicate: 'income_gini', unit: 'coefficient 0–1', scope: 'national_income_gini',
          rule_id: 'FACT-NCCM-GINI', metric_id: 'income_gini',
        });
      }
      pushNumOrNull({
        field: 'real_gdp_growth', val: raw.real_gdp_growth, present: 'real_gdp_growth' in raw,
        predicate: 'real_gdp_growth', unit: 'ratio per year', scope: 'annual_real_gdp_growth_v65',
        rule_id: 'FACT-NCCM-REAL-GROWTH', metric_id: 'real_gdp_growth',
      });
      const tfrField = 'tfr_candidate' in raw ? 'tfr_candidate' : 'tfr';
      if (tfrField in raw) {
        pushNumOrNull({
          field: tfrField, val: raw[tfrField], present: true,
          predicate: 'fertility_tfr', unit: 'children per woman', scope: 'national_tfr_proxy_v65',
          rule_id: 'FACT-NCCM-TFR', metric_id: 'tfr',
        });
      }
      if ('life_expectancy_years' in raw) {
        pushNumOrNull({
          field: 'life_expectancy_years', val: raw.life_expectancy_years, present: true,
          predicate: 'mortality_metric', unit: 'years', scope: 'period_life_expectancy',
          rule_id: 'FACT-NCCM-LIFE-EXPECTANCY', metric_id: 'life_expectancy_years',
        });
      }
      if ('tfr_pre_rebase_v64' in raw && typeof raw.tfr_pre_rebase_v64 === 'number') {
        pushNumOrNull({
          field: 'tfr_pre_rebase_v64', val: raw.tfr_pre_rebase_v64, present: true,
          predicate: 'fertility_tfr', unit: 'children per woman', scope: 'national_tfr_proxy_v65',
          rule_id: 'FACT-NCCM-TFR-ARCHIVED-V64', metric_id: 'tfr',
          statusOverride: 'ARCHIVED', framingOverride: 'HISTORICAL_SUPERSEDED',
        });
      }
      if ('real_gdp_growth_pre_rebase_v64' in raw && typeof raw.real_gdp_growth_pre_rebase_v64 === 'number') {
        pushNumOrNull({
          field: 'real_gdp_growth_pre_rebase_v64', val: raw.real_gdp_growth_pre_rebase_v64, present: true,
          predicate: 'real_gdp_growth', unit: 'ratio per year', scope: 'annual_real_gdp_growth_v65',
          rule_id: 'FACT-NCCM-GROWTH-ARCHIVED-V64', metric_id: 'real_gdp_growth',
          statusOverride: 'ARCHIVED', framingOverride: 'HISTORICAL_SUPERSEDED',
        });
      }

      // Phase D.2 Primary Ancestry 6-class shares (distinct from biological species!)
      if (isObj(raw.ancestry_primary_pct)) {
        const anc = raw.ancestry_primary_pct;
        for (const k of Object.keys(anc).sort(codeUnitCompare)) {
          pushNumOrNull({
            field: `ancestry_primary_pct.${k}`, val: anc[k], present: true,
            predicate: 'primary_ancestry_share', unit: 'percent of national residents',
            scope: `primary_ancestry:${k}:national_residents`,
            rule_id: 'FACT-NCCM-ANCESTRY-SHARE', metric_id: `ancestry_primary_pct.${k}`,
            denominator: 'national_resident_sentients',
          });
        }
      } else if (raw.ancestry_primary_pct === null) {
        for (const cls of ANCESTRIES) {
          pushNumOrNull({
            field: 'ancestry_primary_pct', val: null, present: true,
            predicate: 'primary_ancestry_share', unit: 'percent of national residents',
            scope: `primary_ancestry:${cls.key}:national_residents`,
            rule_id: 'FACT-NCCM-ANCESTRY-SHARE', metric_id: `ancestry_primary_pct.${cls.key}`,
            denominator: 'national_resident_sentients',
          });
        }
      }

      // Phase D.2 Spatial 3D surface shares, principal habitat shares, and volume metrics (only where present/null)
      if (isObj(raw.spatial_3d_canon)) {
        const sp = raw.spatial_3d_canon;
        const spCanon = !isRemod && isCanonLabel(sp.status);
        const spStatus = (assigned: boolean): EpistemicStatus => (isRemod ? 'PROPOSED' : !assigned ? 'INSUFFICIENT_DATA' : spCanon ? 'CANON_OBSERVED' : 'PROPOSED');
        if (isObj(sp.land_surface_pct)) {
          for (const surf of SURFACES) {
            if (surf.key in sp.land_surface_pct) {
              pushNumOrNull({
                field: `spatial_3d_canon.land_surface_pct.${surf.key}`,
                val: sp.land_surface_pct[surf.key], present: true,
                predicate: 'terrestrial_surface_share', unit: 'percent of terrestrial land area',
                scope: `terrestrial_surface:${surf.key}:national_terrestrial_land_area`,
                rule_id: 'FACT-NCCM-SPATIAL-SURFACE-SHARE', metric_id: `land_surface_pct.${surf.key}`,
                denominator: 'national_terrestrial_land_area',
                statusOverride: spStatus(typeof sp.land_surface_pct[surf.key] === 'number'),
              });
            }
          }
        }
        if (isObj(sp.principal_habitat_pct)) {
          for (const hab of HABITATS) {
            if (hab.key in sp.principal_habitat_pct) {
              pushNumOrNull({
                field: `spatial_3d_canon.principal_habitat_pct.${hab.key}`,
                val: sp.principal_habitat_pct[hab.key], present: true,
                predicate: 'principal_habitat_share', unit: 'percent of unique usual residents',
                scope: `principal_habitat:${hab.key}:unique_usual_residents`,
                rule_id: 'FACT-NCCM-SPATIAL-HABITAT-SHARE', metric_id: `principal_habitat_pct.${hab.key}`,
                denominator: 'unique_usual_residents',
                statusOverride: spStatus(typeof sp.principal_habitat_pct[hab.key] === 'number'),
              });
            }
          }
        }
        for (const volField of ['constructed_volume_km3', 'habitable_volume_km3'] as const) {
          if (volField in sp) {
            pushNumOrNull({
              field: `spatial_3d_canon.${volField}`,
              val: sp[volField], present: true,
              predicate: 'spatial_volume', unit: 'km³',
              scope: `spatial_volume:${volField}`,
              rule_id: 'FACT-NCCM-SPATIAL-VOLUME', metric_id: volField,
              statusOverride: spStatus(typeof sp[volField] === 'number'),
            });
          }
        }
      }
    }
  }

  // Planetary-level NCCM Year 0 & 1010 BAC anchors
  const planet = isObj(doc.planet) ? doc.planet : null;
  if (planet) {
    const pStatus = (assigned: boolean): EpistemicStatus => (isRemod ? 'PROPOSED' : !assigned ? 'INSUFFICIENT_DATA' : datasetCanon ? 'CANON_OBSERVED' : 'PROPOSED');
    const pushPlanet = (opts: {
      locator: string; val: unknown; predicate: FactPredicate; unit: string; scope: string;
      rule_id: string; metric_id: string; temporal_ref?: string; denominator?: string; currency?: string; price_basis?: string;
    }) => {
      if (typeof opts.val !== 'number' || !Number.isFinite(opts.val)) return;
      const norm = normalizeNumeric(opts.val, opts.unit, opts.predicate, opts.currency);
      facts.push({
        ...base, entity_id: 'planet:asthortera', entity_label: 'Asthortera', predicate: opts.predicate,
        value: { type: 'number', value: opts.val }, unit: opts.unit, scope: opts.scope,
        temporal_ref: opts.temporal_ref ?? 'Year 0', calendar: 'BAC', canon_status: pStatus(true),
        locator: opts.locator, quote: `${opts.locator} = ${opts.val} ${opts.unit}`,
        rule_id: opts.rule_id, metric_id: opts.metric_id, denominator: opts.denominator,
        currency: opts.currency, price_basis: opts.price_basis,
        original_value: opts.val, original_unit: opts.unit,
        normalized_value: norm?.value ?? null, normalized_unit: norm?.canonicalUnit,
      });
    };
    pushPlanet({ locator: 'planet.population_billion', val: planet.population_billion, predicate: 'national_population', unit: 'billion sentients', scope: 'planetary_resident_sentients', rule_id: 'FACT-NCCM-PLANET-POPULATION', metric_id: 'planet.population_billion' });
    pushPlanet({ locator: 'planet.land_area_million_km2', val: planet.land_area_million_km2, predicate: 'national_land_area', unit: 'million km²', scope: 'planetary_terrestrial_land_area', rule_id: 'FACT-NCCM-PLANET-LAND-AREA', metric_id: 'planet.land_area_million_km2' });
    pushPlanet({ locator: 'planet.sdi', val: planet.sdi, predicate: 'sdi', unit: 'scale 0–1', scope: 'planetary_sdi_composite', rule_id: 'FACT-NCCM-PLANET-SDI', metric_id: 'planet.sdi' });
    const py0 = isObj(planet.year0) ? planet.year0 : null;
    if (py0) {
      pushPlanet({ locator: 'planet.year0.tfr', val: py0.tfr, predicate: 'fertility_tfr', unit: 'children per woman', scope: 'planetary_tfr_proxy_v65', rule_id: 'FACT-NCCM-PLANET-TFR', metric_id: 'planet.year0.tfr' });
      pushPlanet({ locator: 'planet.year0.real_gdp_growth', val: py0.real_gdp_growth, predicate: 'real_gdp_growth', unit: 'ratio per year', scope: 'planetary_real_gdp_growth_v65', rule_id: 'FACT-NCCM-PLANET-GROWTH', metric_id: 'planet.year0.real_gdp_growth' });
      pushPlanet({ locator: 'planet.year0.gdp_usd_annual_V6', val: py0.gdp_usd_annual_V6, predicate: 'gdp_annual', unit: 'USD', scope: 'nominal_usd_v6_annual', rule_id: 'FACT-NCCM-PLANET-GDP', metric_id: 'planet.year0.gdp_usd_annual_V6', currency: 'USD', price_basis: 'nominal_v6' });
      pushPlanet({ locator: 'planet.year0.gdp_per_capita_usd_V6', val: py0.gdp_per_capita_usd_V6, predicate: 'gdp_per_capita', unit: 'USD per sentient', scope: 'nominal_usd_v6_per_resident', rule_id: 'FACT-NCCM-PLANET-GDP-PER-CAPITA', metric_id: 'planet.year0.gdp_per_capita_usd_V6', currency: 'USD', price_basis: 'nominal_v6', denominator: 'planetary_resident_sentients' });
      pushPlanet({ locator: 'planet.year0.life_expectancy_years', val: py0.life_expectancy_years, predicate: 'mortality_metric', unit: 'years', scope: 'period_life_expectancy', rule_id: 'FACT-NCCM-PLANET-LIFE-EXPECTANCY', metric_id: 'planet.year0.life_expectancy_years' });
    }
    const phist = isObj(planet.historical_1010_BAC) ? planet.historical_1010_BAC : null;
    if (phist) {
      pushPlanet({ locator: 'planet.historical_1010_BAC.life_expectancy_years', val: phist.life_expectancy_years, predicate: 'mortality_metric', unit: 'years', scope: 'period_life_expectancy', temporal_ref: '1010 BAC', rule_id: 'FACT-NCCM-PLANET-LIFE-EXPECTANCY-1010', metric_id: 'planet.historical_1010_BAC.life_expectancy_years' });
    }
    if (isObj(planet.ancestry_primary_pct_representative_14_country_weighted)) {
      const panc = planet.ancestry_primary_pct_representative_14_country_weighted;
      for (const cls of ANCESTRIES) {
        if (typeof panc[cls.key] === 'number') {
          pushPlanet({
            locator: `planet.ancestry_primary_pct_representative_14_country_weighted.${cls.key}`,
            val: panc[cls.key], predicate: 'primary_ancestry_share', unit: 'percent of planetary residents',
            scope: `primary_ancestry:${cls.key}:planetary_benchmark`,
            rule_id: 'FACT-NCCM-PLANET-ANCESTRY-SHARE', metric_id: `planet.ancestry_primary_pct.${cls.key}`,
            denominator: 'planetary_proxy_3288B_benchmark',
          });
        }
      }
    }
  }

  // Deferred 18-nation combined residual aggregate (strictly ONE combined entity, never 18 countries)
  const agg = isObj(doc.aggregate_remaining_18) ? doc.aggregate_remaining_18 : null;
  if (agg) {
    const aggCanon = !isRemod && isCanonLabel(agg.canon_status);
    const aggStatus: EpistemicStatus = isRemod ? 'PROPOSED' : aggCanon ? 'CANON_DERIVED' : 'PROPOSED';
    const pushAgg = (opts: {
      field: string; val: unknown; predicate: FactPredicate; unit: string; scope: string;
      rule_id: string; metric_id: string; denominator?: string; currency?: string; price_basis?: string;
    }) => {
      if (typeof opts.val !== 'number' || !Number.isFinite(opts.val)) return;
      const loc = `aggregate_remaining_18.${opts.field}`;
      const norm = normalizeNumeric(opts.val, opts.unit, opts.predicate, opts.currency);
      facts.push({
        ...base, entity_id: 'aggregate:deferred-18', entity_label: 'Deferred 18 states (combined residual)',
        predicate: opts.predicate, value: { type: 'number', value: opts.val }, unit: opts.unit, scope: opts.scope,
        temporal_ref: 'Year 0', calendar: 'BAC', canon_status: aggStatus,
        locator: loc, quote: `${loc} = ${opts.val} ${opts.unit}`,
        rule_id: opts.rule_id, metric_id: opts.metric_id, denominator: opts.denominator,
        currency: opts.currency, price_basis: opts.price_basis,
        original_value: opts.val, original_unit: opts.unit,
        normalized_value: norm?.value ?? null, normalized_unit: norm?.canonicalUnit,
      });
    };
    pushAgg({ field: 'population_billion', val: agg.population_billion, predicate: 'national_population', unit: 'billion sentients', scope: 'deferred_18_resident_sentients', rule_id: 'FACT-NCCM-AGG18-POPULATION', metric_id: 'aggregate_remaining_18.population_billion' });
    pushAgg({ field: 'sdi_population_weighted_required', val: agg.sdi_population_weighted_required, predicate: 'sdi', unit: 'scale 0–1', scope: 'deferred_18_sdi_weighted', rule_id: 'FACT-NCCM-AGG18-SDI', metric_id: 'aggregate_remaining_18.sdi' });
    pushAgg({ field: 'tfr_population_weighted_proxy_required', val: agg.tfr_population_weighted_proxy_required, predicate: 'fertility_tfr', unit: 'children per woman', scope: 'deferred_18_tfr_proxy', rule_id: 'FACT-NCCM-AGG18-TFR', metric_id: 'aggregate_remaining_18.tfr' });
    pushAgg({ field: 'real_gdp_growth_gdp_weighted_required', val: agg.real_gdp_growth_gdp_weighted_required, predicate: 'real_gdp_growth', unit: 'ratio per year', scope: 'deferred_18_real_gdp_growth', rule_id: 'FACT-NCCM-AGG18-GROWTH', metric_id: 'aggregate_remaining_18.real_gdp_growth' });
    pushAgg({ field: 'gdp_usd_annual_V6', val: agg.gdp_usd_annual_V6, predicate: 'gdp_annual', unit: 'USD', scope: 'nominal_usd_v6_annual', rule_id: 'FACT-NCCM-AGG18-GDP', metric_id: 'aggregate_remaining_18.gdp_usd_annual_V6', currency: 'USD', price_basis: 'nominal_v6' });
    pushAgg({ field: 'gdp_per_capita_usd_V6', val: agg.gdp_per_capita_usd_V6, predicate: 'gdp_per_capita', unit: 'USD per sentient', scope: 'nominal_usd_v6_per_resident', rule_id: 'FACT-NCCM-AGG18-GDP-PER-CAPITA', metric_id: 'aggregate_remaining_18.gdp_per_capita_usd_V6', currency: 'USD', price_basis: 'nominal_v6', denominator: 'deferred_18_resident_sentients' });
    pushAgg({ field: 'gdp_planet_share', val: agg.gdp_planet_share, predicate: 'gdp_planet_share', unit: 'ratio of planetary GDP', scope: 'share_of_planetary_nominal_gdp_v6', rule_id: 'FACT-NCCM-AGG18-GDP-SHARE', metric_id: 'aggregate_remaining_18.gdp_planet_share', denominator: 'planetary_nominal_gdp_v6' });
  }

  const hf = isObj(doc.historical_foundations) ? doc.historical_foundations : null;
  if (hf && Array.isArray(hf.ordered_core)) {
    for (const raw of hf.ordered_core) {
      if (!isObj(raw) || typeof raw.name !== 'string' || typeof raw.bac !== 'number' || !Number.isInteger(raw.bac)) continue;
      const name = raw.name;
      const loc = `historical_foundations.ordered_core[${name}].bac`;
      facts.push({
        ...base, entity_id: `country:${slug(name)}`, entity_label: name, predicate: 'sovereign_foundation_year',
        value: { type: 'integer_bac', value: raw.bac }, unit: 'BAC', scope: 'sovereign_foundation',
        temporal_ref: 'SOVEREIGN_FOUNDATION', calendar: 'BAC',
        canon_status: isRemod ? 'PROPOSED' : datasetCanon ? 'CANON_OBSERVED' : 'PROPOSED',
        locator: loc, quote: `${loc} = ${raw.bac} BAC`, rule_id: 'FACT-NCCM-FOUNDATION',
      });
    }
  }

  if (hf && isObj(hf.related_events)) {
    for (const [key, v] of Object.entries(hf.related_events).sort(([a], [b]) => codeUnitCompare(a, b))) {
      const loc = `historical_foundations.related_events.${key}`;
      const label = key.replace(/_bac$/, '').replace(/_/g, ' ');
      const entityId = `event:${slug(key)}`;
      if (typeof v === 'number' && Number.isInteger(v)) {
        facts.push({
          ...base, entity_id: entityId, entity_label: label, predicate: 'event_date_bac',
          value: { type: 'integer_bac', value: v }, unit: 'BAC', scope: 'historical_event_date',
          temporal_ref: 'HISTORICAL_EVENT', calendar: 'BAC',
          canon_status: isRemod ? 'PROPOSED' : datasetCanon ? 'CANON_OBSERVED' : 'PROPOSED',
          locator: loc, quote: `${loc} = ${v} BAC`, rule_id: 'FACT-NCCM-RELATED-EVENT',
        });
      } else if (Array.isArray(v) && v.length === 2 && v.every((x) => typeof x === 'number' && Number.isInteger(x))) {
        const rawStart = v[0] as number;
        const rawEnd = v[1] as number;
        facts.push({
          ...base, entity_id: entityId, entity_label: label, predicate: 'event_date_bac',
          value: { type: 'bac_interval', start_bac: rawStart, end_bac: rawEnd }, unit: 'BAC', scope: 'historical_event_date',
          temporal_ref: 'HISTORICAL_EVENT', calendar: 'BAC',
          canon_status: isRemod ? 'PROPOSED' : datasetCanon ? 'CANON_OBSERVED' : 'PROPOSED',
          locator: loc, quote: `${loc} = ${rawStart}–${rawEnd} BAC`, rule_id: 'FACT-NCCM-RELATED-EVENT',
        });
      }
    }
  }

  // Structured dataset provenance & companion dataset references
  const prov = isObj(doc.provenance) ? doc.provenance : null;
  for (const key of ['previous_source', 'previous_14_source'] as const) {
    const val = prov?.[key];
    if (typeof val === 'string' && val.trim()) {
      const loc = `provenance.${key}`;
      facts.push({
        ...base, entity_id: `dataset:${datasetPath}`, entity_label: datasetPath, predicate: 'source_document_reference',
        value: { type: 'path', value: val.trim() }, unit: 'repo_path', scope: 'declared_source_document',
        temporal_ref: 'CURRENT_SNAPSHOT', calendar: 'NONE',
        canon_status: isRemod ? 'PROPOSED' : datasetCanon ? 'CANON_OBSERVED' : 'PROPOSED',
        locator: loc, quote: `${loc} = "${val.trim()}"`, rule_id: 'FACT-NCCM-PROVENANCE-SOURCE',
      });
    }
  }
  const kalgCons = isObj(doc.kalgered_year0_private_consumption) ? doc.kalgered_year0_private_consumption : null;
  if (typeof kalgCons?.dataset === 'string' && kalgCons.dataset.trim()) {
    const loc = 'kalgered_year0_private_consumption.dataset';
    facts.push({
      ...base, entity_id: 'country:kalgered', entity_label: 'Kalgered', predicate: 'source_document_reference',
      value: { type: 'path', value: kalgCons.dataset.trim() }, unit: 'repo_path', scope: 'declared_source_document',
      temporal_ref: 'CURRENT_SNAPSHOT', calendar: 'NONE',
      canon_status: isRemod ? 'PROPOSED' : datasetCanon ? 'CANON_OBSERVED' : 'PROPOSED',
      locator: loc, quote: `${loc} = "${kalgCons.dataset.trim()}"`, rule_id: 'FACT-NCCM-PROVENANCE-SOURCE',
    });
  }

  return { facts, countryCollections };
}

const ANCESTRY_LABEL_TO_KEY: ReadonlyArray<{ key: string; re: RegExp }> = Object.freeze([
  { key: 'depeisit', re: /^Depeisit$/i },
  { key: 'cistheta', re: /^Cistheta$/i },
  { key: 'cosmeilian', re: /^Cosmeilian$/i },
  { key: 'native', re: /^Native(?:\s+Asthorteran)?$/i },
  { key: 'phantomkind', re: /^Phantomkind(?:\s*\/\s*Spiritual\s+Hybrid)?$/i },
  { key: 'other', re: /^Other$/i },
]);

const SURFACE_LABEL_TO_KEY: ReadonlyArray<{ key: string; re: RegExp }> = Object.freeze([
  { key: 'nature_minimal_intervention', re: /^Natural\s+low-intervention$/i },
  { key: 'urban_active', re: /^Active\s+built\s+urban$/i },
  { key: 'urban_operational_low_or_biological_zero', re: /^Operational\s+low\s*\/\s*biological-zero\s+built\s+urban$/i },
  { key: 'urban_dormant', re: /^Dormant\s+built\s+urban$/i },
]);

const HABITAT_LABEL_TO_KEY: ReadonlyArray<{ key: string; re: RegExp }> = Object.freeze([
  { key: 'surface_land', re: /^Land\s+surface$/i },
  { key: 'underground', re: /^Underground$/i },
  { key: 'underwater', re: /^Underwater$/i },
  { key: 'floating', re: /^Floating$/i },
]);

interface ProfileTableInvariantIssue {
  key: string;
  category: NarrativeAuditCategory;
  title: string;
  line: number;
  quote: string;
  operands: Array<{ line: number; quote: string }>;
  hypothesis: string;
  guidance: string;
}

/**
 * Generalized country profile Markdown extractor. Bound by canonical entity_id via declared
 * source_document (never display-name-only). Works for every country in countries_14/countries_5,
 * including newly introduced nations never hardcoded into the engine.
 */
function extractCountryProfileFacts(
  snapshot: SourceSnapshot,
  entity: { id: string; name: string; source_document: string },
  lines: string[],
  blobSha: string,
): { facts: ComparableFact[]; failures: FactExtractionIssue[]; invariants: ProfileTableInvariantIssue[]; evaluations: InvariantEvaluationRecord[] } {
  const facts: ComparableFact[] = [];
  const failures: FactExtractionIssue[] = [];
  const invariants: ProfileTableInvariantIssue[] = [];
  const evaluations: InvariantEvaluationRecord[] = [];
  const path = entity.source_document;
  const headingStack: Array<{ level: number; status: EpistemicStatus; framing: FactNarrativeFraming; headingSlug: string }> = [
    { level: 0, status: 'CANON_OBSERVED', framing: 'AUTHORITATIVE', headingSlug: 'root' },
  ];
  let sectionCtx: { status: EpistemicStatus; framing: FactNarrativeFraming } = { status: 'CANON_OBSERVED', framing: 'AUTHORITATIVE' };
  const currentHeadingSlug = () => headingStack[headingStack.length - 1]?.headingSlug ?? 'root';
  const ctxRank = (s: EpistemicStatus) => (s === 'ARCHIVED' ? 3 : s === 'PROPOSED' ? 2 : s === 'SCENARIO' || s === 'MODEL_ESTIMATE' ? 1 : 0);
  let inNccmBlock = false;
  let nccmBlockHeaderLine: number | null = null;
  let nccmBlockHeaderQuote = '';
  let sawNccmPop = false;
  let sawNccmArea = false;
  let profilePopBillion: number | null = null;
  let profilePopSource: { line: number; quote: string } | null = null;
  let profileLandMillionKm2: number | null = null;
  let profileLandSource: { line: number; quote: string } | null = null;
  let tableKind: 'NONE' | 'MACRO' | 'ANCESTRY' | 'SURFACE' | 'HABITAT' = 'NONE';
  let tableRows: Array<{ label: string; key: string; pct: number; derived?: number | null; derivedRaw?: string | null; derivedDecimals?: number | null; line: number; quote: string }> = [];
  let tableTotalRow: { line: number; quote: string } | null = null;

  const isEligibleCanonTable = (): boolean =>
    snapshot.identity.side === 'production'
    && (sectionCtx.status === 'CANON_OBSERVED' || sectionCtx.status === 'CANON_DERIVED')
    && sectionCtx.framing === 'AUTHORITATIVE';

  const flushCompositionTable = () => {
    if (!isEligibleCanonTable()) {
      tableKind = 'NONE';
      tableRows = [];
      tableTotalRow = null;
      return;
    }
    if (tableKind === 'ANCESTRY' && tableRows.length === 6) {
      const sum = tableRows.reduce((s, r) => s + r.pct, 0);
      const anchor = tableTotalRow ?? tableRows[0]!;
      const sumOperands = [
        ...tableRows.map((r) => ({ line: r.line, quote: r.quote })),
        ...(tableTotalRow ? [tableTotalRow] : []),
      ];
      if (Math.abs(sum - 100) > SHARE_TOLERANCE) {
        invariants.push({
          key: `profile-ancestry-sum:${entity.id}:${path}`,
          category: 'STATISTICAL_STORY_MISMATCH',
          title: `Primary ancestry shares in ${path} for ${entity.name} sum to ${Number(sum.toFixed(4))}%, expected 100%`,
          line: anchor.line,
          quote: anchor.quote,
          operands: sumOperands,
          hypothesis: `Rule Σ ancestry_primary_pct = 100% (±${SHARE_TOLERANCE}): six mutually exclusive primary ancestry shares (${tableRows.map((r) => `${r.key}=${r.pct}%`).join(' + ')}) sum to ${sum}%.`,
          guidance: `Reconcile the six primary ancestry shares in ${path} so they close to 100%.`,
        });
      }
      if (profilePopBillion !== null && profilePopSource) {
        for (const r of tableRows) {
          if (r.derived === undefined || r.derived === null) continue;
          const expected = (profilePopBillion * r.pct) / 100;
          const expectedRounded = Number(expected.toFixed(3));
          const tol = Math.max(1e-4, 0.5005 * Math.pow(10, -(r.derivedDecimals ?? 3)));
          const ruleKey = `profile-ancestry-derived:${entity.id}:${r.key}:${path}`;
          const operandSig = `pop=${profilePopBillion}|share=${r.pct}|class=${r.key}|unit=billion_residents|base_line=${profilePopSource.line}`;
          const ctxScope = inNccmBlock ? 'NCCM_V6_5_CANON_C_AUTOGENERATED' : 'OUTSIDE_AUTOGENERATED_BLOCK';
          if (Math.abs(r.derived - expected) > tol) {
            evaluations.push({
              rule_id: ruleKey,
              side: snapshot.identity.side,
              entity_id: entity.id,
              path,
              locator: `${path}#L${r.line}`,
              status: 'EXECUTED_FAIL',
              detail: `observed=${r.derived}B, expected=${expected.toFixed(3)}B (tol=±${tol})`,
              observed_value: r.derived,
              observed_raw: r.derivedRaw ?? String(r.derived),
              expected_value: expectedRounded,
              operand_signature: operandSig,
              context_scope: ctxScope,
            });
            invariants.push({
              key: ruleKey,
              category: 'STATISTICAL_STORY_MISMATCH',
              title: `Derived primary ancestry headcount mismatch for ${entity.name} (${r.label}) in ${path}: ${r.derived}B vs expected ${expected.toFixed(3)}B`,
              line: r.line,
              quote: r.quote,
              operands: [profilePopSource, { line: r.line, quote: r.quote }],
              hypothesis: `Rule derived_headcount = population × share / 100${inNccmBlock ? ' [NCCM_V6_5_CANON_C_AUTOGENERATED]' : ''}: stated ${r.derived}B disagrees with ${profilePopBillion}B × ${r.pct}% = ${expected.toFixed(4)}B beyond display rounding (±${tol}).`,
              guidance: `Synchronize derived resident headcounts with ${entity.name}'s Year 0 population and primary ancestry shares.`,
            });
          } else {
            evaluations.push({
              rule_id: ruleKey,
              side: snapshot.identity.side,
              entity_id: entity.id,
              path,
              locator: `${path}#L${r.line}`,
              status: 'EXECUTED_PASS',
              detail: `observed=${r.derived}B matches expected=${expected.toFixed(3)}B (within ±${tol})`,
              observed_value: r.derived,
              observed_raw: r.derivedRaw ?? String(r.derived),
              expected_value: expectedRounded,
              operand_signature: operandSig,
              context_scope: ctxScope,
            });
          }
        }
      }
    } else if (tableKind === 'SURFACE' && tableRows.length === 4) {
      const sum = tableRows.reduce((s, r) => s + r.pct, 0);
      const anchor = tableTotalRow ?? tableRows[0]!;
      const sumOperands = [
        ...tableRows.map((r) => ({ line: r.line, quote: r.quote })),
        ...(tableTotalRow ? [tableTotalRow] : []),
      ];
      if (Math.abs(sum - 100) > SHARE_TOLERANCE) {
        invariants.push({
          key: `profile-surface-sum:${entity.id}:${path}`,
          category: 'GEOGRAPHICAL_INCONSISTENCY',
          title: `Terrestrial surface footprint shares in ${path} for ${entity.name} sum to ${Number(sum.toFixed(4))}%, expected 100%`,
          line: anchor.line,
          quote: anchor.quote,
          operands: sumOperands,
          hypothesis: `Rule Σ land_surface_pct = 100% (±${SHARE_TOLERANCE}): four terrestrial surface footprint classes (${tableRows.map((r) => `${r.key}=${r.pct}%`).join(' + ')}) sum to ${sum}%.`,
          guidance: `Reconcile the terrestrial surface shares in ${path} so they close to 100%.`,
        });
      }
      if (profileLandMillionKm2 !== null && profileLandSource) {
        for (const r of tableRows) {
          if (r.derived === undefined || r.derived === null) continue;
          const expected = (profileLandMillionKm2 * r.pct) / 100;
          const expectedRounded = Number(expected.toFixed(2));
          const tol = Math.max(1e-4, 0.5005 * Math.pow(10, -(r.derivedDecimals ?? 2)));
          const ruleKey = `profile-surface-derived:${entity.id}:${r.key}:${path}`;
          const operandSig = `land=${profileLandMillionKm2}|share=${r.pct}|class=${r.key}|unit=million_km2|base_line=${profileLandSource.line}`;
          const ctxScope = inNccmBlock ? 'NCCM_V6_5_CANON_C_AUTOGENERATED' : 'OUTSIDE_AUTOGENERATED_BLOCK';
          if (Math.abs(r.derived - expected) > tol) {
            evaluations.push({
              rule_id: ruleKey,
              side: snapshot.identity.side,
              entity_id: entity.id,
              path,
              locator: `${path}#L${r.line}`,
              status: 'EXECUTED_FAIL',
              detail: `observed=${r.derived}M km², expected=${expected.toFixed(2)}M km² (tol=±${tol})`,
              observed_value: r.derived,
              observed_raw: r.derivedRaw ?? String(r.derived),
              expected_value: expectedRounded,
              operand_signature: operandSig,
              context_scope: ctxScope,
            });
            invariants.push({
              key: ruleKey,
              category: 'GEOGRAPHICAL_INCONSISTENCY',
              title: `Derived terrestrial surface area mismatch for ${entity.name} (${r.label}) in ${path}: ${r.derived}M km² vs expected ${expected.toFixed(2)}M km²`,
              line: r.line,
              quote: r.quote,
              operands: [profileLandSource, { line: r.line, quote: r.quote }],
              hypothesis: `Rule derived_surface_area = land_area × share / 100${inNccmBlock ? ' [NCCM_V6_5_CANON_C_AUTOGENERATED]' : ''}: stated ${r.derived}M km² disagrees with ${profileLandMillionKm2}M km² × ${r.pct}% = ${expected.toFixed(4)}M km² beyond display rounding (±${tol}).`,
              guidance: `Synchronize derived surface areas with ${entity.name}'s terrestrial land area.`,
            });
          } else {
            evaluations.push({
              rule_id: ruleKey,
              side: snapshot.identity.side,
              entity_id: entity.id,
              path,
              locator: `${path}#L${r.line}`,
              status: 'EXECUTED_PASS',
              detail: `observed=${r.derived}M km² matches expected=${expected.toFixed(2)}M km² (within ±${tol})`,
              observed_value: r.derived,
              observed_raw: r.derivedRaw ?? String(r.derived),
              expected_value: expectedRounded,
              operand_signature: operandSig,
              context_scope: ctxScope,
            });
          }
        }
      }
    } else if (tableKind === 'HABITAT' && tableRows.length === 4) {
      const sum = tableRows.reduce((s, r) => s + r.pct, 0);
      const anchor = tableTotalRow ?? tableRows[0]!;
      const sumOperands = [
        ...tableRows.map((r) => ({ line: r.line, quote: r.quote })),
        ...(tableTotalRow ? [tableTotalRow] : []),
      ];
      if (Math.abs(sum - 100) > SHARE_TOLERANCE) {
        invariants.push({
          key: `profile-habitat-sum:${entity.id}:${path}`,
          category: 'GEOGRAPHICAL_INCONSISTENCY',
          title: `Principal home habitat shares in ${path} for ${entity.name} sum to ${Number(sum.toFixed(4))}%, expected 100%`,
          line: anchor.line,
          quote: anchor.quote,
          operands: sumOperands,
          hypothesis: `Rule Σ principal_habitat_pct = 100% (±${SHARE_TOLERANCE}): four principal home habitat classes (${tableRows.map((r) => `${r.key}=${r.pct}%`).join(' + ')}) sum to ${sum}%.`,
          guidance: `Reconcile the principal habitat shares in ${path} so they close to 100%.`,
        });
      }
      if (profilePopBillion !== null && profilePopSource) {
        for (const r of tableRows) {
          if (r.derived === undefined || r.derived === null) continue;
          const expected = (profilePopBillion * r.pct) / 100;
          const expectedRounded = Number(expected.toFixed(2));
          const tol = Math.max(1e-4, 0.5005 * Math.pow(10, -(r.derivedDecimals ?? 2)));
          const ruleKey = `profile-habitat-derived:${entity.id}:${r.key}:${path}`;
          const operandSig = `pop=${profilePopBillion}|share=${r.pct}|class=${r.key}|unit=billion_residents|base_line=${profilePopSource.line}`;
          const ctxScope = inNccmBlock ? 'NCCM_V6_5_CANON_C_AUTOGENERATED' : 'OUTSIDE_AUTOGENERATED_BLOCK';
          if (Math.abs(r.derived - expected) > tol) {
            evaluations.push({
              rule_id: ruleKey,
              side: snapshot.identity.side,
              entity_id: entity.id,
              path,
              locator: `${path}#L${r.line}`,
              status: 'EXECUTED_FAIL',
              detail: `observed=${r.derived}B, expected=${expected.toFixed(2)}B (tol=±${tol})`,
              observed_value: r.derived,
              observed_raw: r.derivedRaw ?? String(r.derived),
              expected_value: expectedRounded,
              operand_signature: operandSig,
              context_scope: ctxScope,
            });
            invariants.push({
              key: ruleKey,
              category: 'GEOGRAPHICAL_INCONSISTENCY',
              title: `Derived principal habitat residents mismatch for ${entity.name} (${r.label}) in ${path}: ${r.derived}B vs expected ${expected.toFixed(2)}B`,
              line: r.line,
              quote: r.quote,
              operands: [profilePopSource, { line: r.line, quote: r.quote }],
              hypothesis: `Rule derived_habitat_residents = unique_usual_residents × share / 100${inNccmBlock ? ' [NCCM_V6_5_CANON_C_AUTOGENERATED]' : ''}: stated ${r.derived}B disagrees with ${profilePopBillion}B × ${r.pct}% = ${expected.toFixed(4)}B beyond display rounding (±${tol}).`,
              guidance: `Synchronize derived habitat resident counts with ${entity.name}'s Year 0 population and principal habitat shares.`,
            });
          } else {
            evaluations.push({
              rule_id: ruleKey,
              side: snapshot.identity.side,
              entity_id: entity.id,
              path,
              locator: `${path}#L${r.line}`,
              status: 'EXECUTED_PASS',
              detail: `observed=${r.derived}B matches expected=${expected.toFixed(2)}B (within ±${tol})`,
              observed_value: r.derived,
              observed_raw: r.derivedRaw ?? String(r.derived),
              expected_value: expectedRounded,
              operand_signature: operandSig,
              context_scope: ctxScope,
            });
          }
        }
      }
    }
    tableKind = 'NONE';
    tableRows = [];
    tableTotalRow = null;
  };

  const baseFor = (lineNo: number, quote: string, ctx: { status: EpistemicStatus; framing: FactNarrativeFraming }) => ({
    entity_id: entity.id,
    entity_label: entity.name,
    source_side: snapshot.identity.side,
    repository: snapshot.identity.repository,
    commit_sha: snapshot.identity.commit_sha,
    path,
    blob_sha: blobSha,
    line: lineNo,
    locator: `${path}#L${lineNo}`,
    quote,
    canon_status: snapshot.identity.side === 'remodeling' ? 'PROPOSED' as const : ctx.status,
    narrative_framing: ctx.framing,
  });

  for (let i = 0; i < lines.length; i++) {
    const raw = lines[i]!;
    const lineNo = i + 1;
    if (raw.includes('BEGIN NCCM_V6_5_CANON_C_AUTOGENERATED')) {
      flushCompositionTable();
      inNccmBlock = true;
      nccmBlockHeaderLine = lineNo;
      nccmBlockHeaderQuote = '';
      for (let k = i + 1; k < Math.min(lines.length, i + 6); k++) {
        const pt = plainText(lines[k]!);
        if (pt) {
          nccmBlockHeaderLine = k + 1;
          nccmBlockHeaderQuote = pt;
          break;
        }
      }
      continue;
    }
    if (raw.includes('END NCCM_V6_5_CANON_C_AUTOGENERATED')) {
      flushCompositionTable();
      if (nccmBlockHeaderLine !== null && nccmBlockHeaderQuote) {
        if (!sawNccmPop) {
          failures.push({
            entity_id: entity.id, entity_label: entity.name, predicate: 'national_population',
            path, line: nccmBlockHeaderLine, locator: `${path}#L${nccmBlockHeaderLine}`, quote: nccmBlockHeaderQuote, blob_sha: blobSha,
            reason: `Declared NCCM Year 0 national data block in ${path} omitted a parseable Resident sentients row.`,
          });
        }
        if (!sawNccmArea) {
          failures.push({
            entity_id: entity.id, entity_label: entity.name, predicate: 'national_land_area',
            path, line: nccmBlockHeaderLine, locator: `${path}#L${nccmBlockHeaderLine}`, quote: nccmBlockHeaderQuote, blob_sha: blobSha,
            reason: `Declared NCCM Year 0 national data block in ${path} omitted a parseable Land area row.`,
          });
        }
      }
      inNccmBlock = false;
      continue;
    }

    const headingMatch = /^(#{1,6})\s+/.exec(raw);
    if (headingMatch) {
      flushCompositionTable();
      const level = headingMatch[1]!.length;
      while (headingStack.length > 1 && headingStack[headingStack.length - 1]!.level >= level) {
        headingStack.pop();
      }
      const parent = headingStack[headingStack.length - 1]!;
      const local = classifyHeadingContext(plainText(raw));
      const merged: { status: EpistemicStatus; framing: FactNarrativeFraming } = {
        status: ctxRank(local.status) > ctxRank(parent.status) ? local.status : parent.status,
        framing: parent.framing !== 'AUTHORITATIVE'
          ? (local.framing === 'HISTORICAL_SUPERSEDED' ? 'HISTORICAL_SUPERSEDED' : parent.framing)
          : local.framing,
      };
      headingStack.push({ level, ...merged, headingSlug: slug(plainText(raw)) || 'section' });
      sectionCtx = merged;
      if (!inNccmBlock && /NCCM V6\.5.*Ratified Year 0 National Data/i.test(plainText(raw))) {
        nccmBlockHeaderLine = lineNo;
        nccmBlockHeaderQuote = plainText(raw);
      }
      continue;
    }

    if (!raw.trim().startsWith('|')) {
      if (tableKind !== 'NONE') flushCompositionTable();
      continue;
    }
    const cells = raw.trim().split('|').slice(1, -1).map((c) => plainText(c));
    if (cells.length < 2) continue;
    const labelCell = cells[0]!;
    const valCell = cells[1]!;
    if (!labelCell || !valCell || /^[-:]+$/.test(labelCell)) continue;

    // Detect canonical table headers
    if (/^Canonical Year 0 indicator$/i.test(labelCell)) {
      flushCompositionTable();
      tableKind = 'MACRO';
      continue;
    }
    if (/^Ancestry class$/i.test(labelCell) && /share/i.test(valCell)) {
      flushCompositionTable();
      tableKind = 'ANCESTRY';
      continue;
    }
    if (/^Surface class$/i.test(labelCell) && /share/i.test(valCell)) {
      flushCompositionTable();
      tableKind = 'SURFACE';
      continue;
    }
    if (/^Home habitat$/i.test(labelCell) && /share/i.test(valCell)) {
      flushCompositionTable();
      tableKind = 'HABITAT';
      continue;
    }

    const quote = plainText(raw);
    const ctx = lineFramingOverride(`${labelCell} ${valCell}`, sectionCtx);

    // Composition tables (Primary Ancestry, Spatial 3D Terrestrial Surface, Spatial 3D Principal Habitat)
    if (tableKind === 'ANCESTRY') {
      if (/^Total/i.test(labelCell)) { tableTotalRow = { line: lineNo, quote }; continue; }
      const matchCls = ANCESTRY_LABEL_TO_KEY.find((c) => c.re.test(labelCell));
      if (!matchCls) continue;
      if (UNKNOWN_CELL_RE.test(valCell)) {
        facts.push({
          ...baseFor(lineNo, quote, { ...ctx, status: 'INSUFFICIENT_DATA' }),
          predicate: 'primary_ancestry_share', value: { type: 'null_or_missing', state: 'NULL' },
          unit: 'percent of national residents', scope: `primary_ancestry:${matchCls.key}:national_residents`,
          temporal_ref: 'Year 0', calendar: 'BAC', rule_id: 'FACT-PROFILE-ANCESTRY-SHARE',
          metric_id: `ancestry_primary_pct.${matchCls.key}`, denominator: 'national_resident_sentients',
        });
        continue;
      }
      const pm = /^(\d[\d,]*(?:\.\d+)?)%$/.exec(valCell.trim());
      const pctVal = pm ? parseNumberLiteral(pm[1]!) : null;
      if (pm && pctVal !== null) {
        const prec = inferSourcePrecision(pm[1]!);
        facts.push({
          ...baseFor(lineNo, quote, ctx),
          predicate: 'primary_ancestry_share', value: { type: 'number', value: pctVal },
          unit: 'percent of national residents', scope: `primary_ancestry:${matchCls.key}:national_residents`,
          temporal_ref: 'Year 0', calendar: 'BAC', rule_id: 'FACT-PROFILE-ANCESTRY-SHARE',
          metric_id: `ancestry_primary_pct.${matchCls.key}`, denominator: 'national_resident_sentients',
          source_decimals: prec?.decimals ?? null, original_value: pctVal, original_unit: '%',
          normalized_value: pctVal, normalized_unit: 'percent of residents',
        });
        const derivedCell = cells[2]?.trim() ?? '';
        const dm = derivedCell && !UNKNOWN_CELL_RE.test(derivedCell) ? /^(\d[\d,]*(?:\.\d+)?)$/.exec(derivedCell) : null;
        const derivedVal = dm ? parseNumberLiteral(dm[1]!) : null;
        const dPrec = dm ? inferSourcePrecision(dm[1]!) : null;
        tableRows.push({ label: labelCell, key: matchCls.key, pct: pctVal, derived: derivedVal, derivedRaw: dm?.[1] ?? null, derivedDecimals: dPrec?.decimals ?? null, line: lineNo, quote });
      } else {
        failures.push({
          entity_id: entity.id, entity_label: entity.name, predicate: 'primary_ancestry_share',
          path, line: lineNo, locator: `${path}#L${lineNo}`, quote, blob_sha: blobSha,
          reason: `Could not parse primary ancestry share percentage from table cell "${valCell}".`,
        });
      }
      continue;
    }

    if (tableKind === 'SURFACE') {
      if (/^Total/i.test(labelCell)) { tableTotalRow = { line: lineNo, quote }; continue; }
      const matchSurf = SURFACE_LABEL_TO_KEY.find((c) => c.re.test(labelCell));
      if (!matchSurf) continue;
      if (UNKNOWN_CELL_RE.test(valCell)) {
        facts.push({
          ...baseFor(lineNo, quote, { ...ctx, status: 'INSUFFICIENT_DATA' }),
          predicate: 'terrestrial_surface_share', value: { type: 'null_or_missing', state: 'NULL' },
          unit: 'percent of terrestrial land area', scope: `terrestrial_surface:${matchSurf.key}:national_terrestrial_land_area`,
          temporal_ref: 'Year 0', calendar: 'BAC', rule_id: 'FACT-PROFILE-SPATIAL-SURFACE-SHARE',
          metric_id: `land_surface_pct.${matchSurf.key}`, denominator: 'national_terrestrial_land_area',
        });
        continue;
      }
      const pm = /^(\d[\d,]*(?:\.\d+)?)%$/.exec(valCell.trim());
      const pctVal = pm ? parseNumberLiteral(pm[1]!) : null;
      if (pm && pctVal !== null) {
        const prec = inferSourcePrecision(pm[1]!);
        facts.push({
          ...baseFor(lineNo, quote, ctx),
          predicate: 'terrestrial_surface_share', value: { type: 'number', value: pctVal },
          unit: 'percent of terrestrial land area', scope: `terrestrial_surface:${matchSurf.key}:national_terrestrial_land_area`,
          temporal_ref: 'Year 0', calendar: 'BAC', rule_id: 'FACT-PROFILE-SPATIAL-SURFACE-SHARE',
          metric_id: `land_surface_pct.${matchSurf.key}`, denominator: 'national_terrestrial_land_area',
          source_decimals: prec?.decimals ?? null, original_value: pctVal, original_unit: '%',
          normalized_value: pctVal, normalized_unit: 'percent of terrestrial land area',
        });
        const derivedCell = cells[2]?.trim() ?? '';
        const dm = derivedCell && !UNKNOWN_CELL_RE.test(derivedCell) ? /^(\d[\d,]*(?:\.\d+)?)$/.exec(derivedCell) : null;
        const derivedVal = dm ? parseNumberLiteral(dm[1]!) : null;
        const dPrec = dm ? inferSourcePrecision(dm[1]!) : null;
        tableRows.push({ label: labelCell, key: matchSurf.key, pct: pctVal, derived: derivedVal, derivedRaw: dm?.[1] ?? null, derivedDecimals: dPrec?.decimals ?? null, line: lineNo, quote });
      } else {
        failures.push({
          entity_id: entity.id, entity_label: entity.name, predicate: 'terrestrial_surface_share',
          path, line: lineNo, locator: `${path}#L${lineNo}`, quote, blob_sha: blobSha,
          reason: `Could not parse terrestrial surface share percentage from table cell "${valCell}".`,
        });
      }
      continue;
    }

    if (tableKind === 'HABITAT') {
      if (/^Total/i.test(labelCell)) { tableTotalRow = { line: lineNo, quote }; continue; }
      const matchHab = HABITAT_LABEL_TO_KEY.find((c) => c.re.test(labelCell));
      if (!matchHab) continue;
      if (UNKNOWN_CELL_RE.test(valCell)) {
        facts.push({
          ...baseFor(lineNo, quote, { ...ctx, status: 'INSUFFICIENT_DATA' }),
          predicate: 'principal_habitat_share', value: { type: 'null_or_missing', state: 'NULL' },
          unit: 'percent of unique usual residents', scope: `principal_habitat:${matchHab.key}:unique_usual_residents`,
          temporal_ref: 'Year 0', calendar: 'BAC', rule_id: 'FACT-PROFILE-SPATIAL-HABITAT-SHARE',
          metric_id: `principal_habitat_pct.${matchHab.key}`, denominator: 'unique_usual_residents',
        });
        continue;
      }
      const pm = /^(\d[\d,]*(?:\.\d+)?)%$/.exec(valCell.trim());
      const pctVal = pm ? parseNumberLiteral(pm[1]!) : null;
      if (pm && pctVal !== null) {
        const prec = inferSourcePrecision(pm[1]!);
        facts.push({
          ...baseFor(lineNo, quote, ctx),
          predicate: 'principal_habitat_share', value: { type: 'number', value: pctVal },
          unit: 'percent of unique usual residents', scope: `principal_habitat:${matchHab.key}:unique_usual_residents`,
          temporal_ref: 'Year 0', calendar: 'BAC', rule_id: 'FACT-PROFILE-SPATIAL-HABITAT-SHARE',
          metric_id: `principal_habitat_pct.${matchHab.key}`, denominator: 'unique_usual_residents',
          source_decimals: prec?.decimals ?? null, original_value: pctVal, original_unit: '%',
          normalized_value: pctVal, normalized_unit: 'percent of unique usual residents',
        });
        const derivedCell = cells[2]?.trim() ?? '';
        const dm = derivedCell && !UNKNOWN_CELL_RE.test(derivedCell) ? /^(\d[\d,]*(?:\.\d+)?)$/.exec(derivedCell) : null;
        const derivedVal = dm ? parseNumberLiteral(dm[1]!) : null;
        const dPrec = dm ? inferSourcePrecision(dm[1]!) : null;
        tableRows.push({ label: labelCell, key: matchHab.key, pct: pctVal, derived: derivedVal, derivedRaw: dm?.[1] ?? null, derivedDecimals: dPrec?.decimals ?? null, line: lineNo, quote });
      } else {
        failures.push({
          entity_id: entity.id, entity_label: entity.name, predicate: 'principal_habitat_share',
          path, line: lineNo, locator: `${path}#L${lineNo}`, quote, blob_sha: blobSha,
          reason: `Could not parse principal habitat share percentage from table cell "${valCell}".`,
        });
      }
      continue;
    }

    // 1. Population row
    if (/^(?:Resident sentients|Population(?:\s*\([^)]*\))?)$/i.test(labelCell)) {
      if (inNccmBlock) sawNccmPop = true;
      const yearMatch = /\b(\d{1,5})\s*BAC\b/i.exec(`${labelCell} ${valCell}`);
      const temporal_ref = yearMatch ? `${yearMatch[1]} BAC` : 'Year 0';
      const subsetScope = /\b(?:urban|rural|surface|underground|underwater|floating|ancestry|citizen-only|working-age|metropolitan|capital)\b/i.exec(`${labelCell} ${valCell}`);
      const scope = subsetScope ? `subset:${subsetScope[0].toLowerCase()}` : 'national_resident_sentients';

      if (UNKNOWN_CELL_RE.test(valCell)) {
        facts.push({
          ...baseFor(lineNo, quote, { ...ctx, status: 'INSUFFICIENT_DATA' }),
          predicate: 'national_population', value: { type: 'null_or_missing', state: 'NULL' },
          unit: 'billion sentients', scope, temporal_ref, calendar: 'BAC', rule_id: 'FACT-PROFILE-POPULATION',
          claim_slot: `FACT-PROFILE-POPULATION@${currentHeadingSlug()}:${slug(labelCell) || 'row'}`,
        });
        continue;
      }
      const m = /\b(\d[\d,]*(?:\.\d+)?)\s*(trillion|billion|million|sentients|residents|people|inhabitants)\b/i.exec(valCell);
      const parsed = m ? parseNumberLiteral(m[1]!) : null;
      if (m && parsed !== null) {
        const unitToken = m[2]!.toLowerCase();
        const unit = ['billion', 'million', 'trillion'].includes(unitToken) ? `${unitToken} sentients` : unitToken;
        const norm = normalizeNumeric(parsed, unit, 'national_population');
        if ((inNccmBlock || tableKind === 'MACRO') && temporal_ref === 'Year 0' && scope === 'national_resident_sentients' && norm) {
          profilePopBillion = norm.value;
          profilePopSource = { line: lineNo, quote };
        }
        facts.push({
          ...baseFor(lineNo, quote, ctx),
          predicate: 'national_population', value: { type: 'number', value: parsed },
          unit, scope, temporal_ref, calendar: 'BAC', rule_id: 'FACT-PROFILE-POPULATION',
          claim_slot: `FACT-PROFILE-POPULATION@${currentHeadingSlug()}:${slug(labelCell) || 'row'}`,
          original_value: parsed, original_unit: unit, normalized_value: norm?.value ?? null, normalized_unit: norm?.canonicalUnit,
        });
      } else {
        failures.push({
          entity_id: entity.id, entity_label: entity.name, predicate: 'national_population',
          path, line: lineNo, locator: `${path}#L${lineNo}`, quote, blob_sha: blobSha,
          reason: `Could not parse structured population figure from table cell "${valCell}".`,
        });
      }
      continue;
    }

    // 2. Terrestrial land area row
    if (/^(?:Terrestrial\s+)?Land area(?:\s*\([^)]*\))?$/i.test(labelCell)) {
      if (inNccmBlock) sawNccmArea = true;
      const yearMatch = /\b(\d{1,5})\s*BAC\b/i.exec(`${labelCell} ${valCell}`);
      const temporal_ref = yearMatch ? `${yearMatch[1]} BAC` : 'Year 0';

      if (UNKNOWN_CELL_RE.test(valCell)) {
        facts.push({
          ...baseFor(lineNo, quote, { ...ctx, status: 'INSUFFICIENT_DATA' }),
          predicate: 'national_land_area', value: { type: 'null_or_missing', state: 'NULL' },
          unit: 'million km²', scope: 'national_terrestrial_land_area', temporal_ref, calendar: 'BAC', rule_id: 'FACT-PROFILE-LAND-AREA',
        });
        continue;
      }
      if (/km[³3]|\b(?:volumetric|maritime|oceanic|underwater zone|total sphere)\b/i.test(`${labelCell} ${valCell}`)) {
        const m = /\b(\d[\d,]*(?:\.\d+)?)\s*(million\s*km[³3]|km[³3]|million\s*km[²2]|km[²2])(?![A-Za-z0-9²³])/i.exec(valCell);
        const parsed = m ? parseNumberLiteral(m[1]!) : null;
        if (m && parsed !== null) {
          facts.push({
            ...baseFor(lineNo, quote, ctx),
            predicate: 'national_land_area', value: { type: 'number', value: parsed },
            unit: m[2]!.trim(), scope: 'volumetric_or_maritime', temporal_ref, calendar: 'BAC', rule_id: 'FACT-PROFILE-LAND-AREA',
          });
        }
        continue;
      }
      const m = /\b(\d[\d,]*(?:\.\d+)?)\s*(million\s*(?:km[²2]|sq\s*km)|thousand\s*(?:km[²2]|sq\s*km)|km[²2]|sq\s*km)(?![A-Za-z0-9²³])/i.exec(valCell);
      const parsed = m ? parseNumberLiteral(m[1]!) : null;
      if (m && parsed !== null) {
        const unit = m[2]!.replace(/\s+/g, ' ').trim();
        const norm = normalizeNumeric(parsed, unit, 'national_land_area');
        if ((inNccmBlock || tableKind === 'MACRO') && temporal_ref === 'Year 0' && norm) {
          profileLandMillionKm2 = norm.value;
          profileLandSource = { line: lineNo, quote };
        }
        facts.push({
          ...baseFor(lineNo, quote, ctx),
          predicate: 'national_land_area', value: { type: 'number', value: parsed },
          unit, scope: 'national_terrestrial_land_area',
          temporal_ref, calendar: 'BAC', rule_id: 'FACT-PROFILE-LAND-AREA',
          claim_slot: `FACT-PROFILE-LAND-AREA@${currentHeadingSlug()}:${slug(labelCell) || 'row'}`,
          original_value: parsed, original_unit: unit, normalized_value: norm?.value ?? null, normalized_unit: norm?.canonicalUnit,
        });
      } else {
        failures.push({
          entity_id: entity.id, entity_label: entity.name, predicate: 'national_land_area',
          path, line: lineNo, locator: `${path}#L${lineNo}`, quote, blob_sha: blobSha,
          reason: `Could not parse terrestrial land area from table cell "${valCell}".`,
        });
      }
      continue;
    }

    // 3. Sovereign foundation year row
    if (/^(?:Sovereign\s+)?Foundation(?:\s*year)?$/i.test(labelCell)) {
      if (UNKNOWN_CELL_RE.test(valCell)) {
        facts.push({
          ...baseFor(lineNo, quote, { ...ctx, status: 'INSUFFICIENT_DATA' }),
          predicate: 'sovereign_foundation_year', value: { type: 'null_or_missing', state: 'NULL' },
          unit: 'BAC', scope: 'sovereign_foundation', temporal_ref: 'SOVEREIGN_FOUNDATION', calendar: 'BAC',
          rule_id: 'FACT-PROFILE-FOUNDATION',
        });
        continue;
      }
      const m = /\b(\d{1,5})\s*BAC\b/.exec(valCell);
      if (m) {
        facts.push({
          ...baseFor(lineNo, quote, ctx),
          predicate: 'sovereign_foundation_year', value: { type: 'integer_bac', value: Number(m[1]) },
          unit: 'BAC', scope: 'sovereign_foundation', temporal_ref: 'SOVEREIGN_FOUNDATION', calendar: 'BAC',
          rule_id: 'FACT-PROFILE-FOUNDATION',
          claim_slot: `FACT-PROFILE-FOUNDATION@${currentHeadingSlug()}:${slug(labelCell) || 'row'}`,
        });
      } else {
        failures.push({
          entity_id: entity.id, entity_label: entity.name, predicate: 'sovereign_foundation_year',
          path, line: lineNo, locator: `${path}#L${lineNo}`, quote, blob_sha: blobSha,
          reason: `Could not parse BAC foundation year from table cell "${valCell}".`,
        });
      }
      continue;
    }

    // 4. Phase D.2 deterministic macro/demographic/spatial-volume rows inside canonical Year 0 table/block
    if (!inNccmBlock && tableKind !== 'MACRO') continue;

    const pushProfileScalar = (opts: {
      predicate: FactPredicate;
      unit: string;
      scope: string;
      rule_id: string;
      metric_id: string;
      rawMatch: string | null;
      denominator?: string;
      currency?: string;
      price_basis?: string;
    }) => {
      if (UNKNOWN_CELL_RE.test(valCell)) {
        facts.push({
          ...baseFor(lineNo, quote, { ...ctx, status: 'INSUFFICIENT_DATA' }),
          predicate: opts.predicate, value: { type: 'null_or_missing', state: 'NULL' },
          unit: opts.unit, scope: opts.scope, temporal_ref: 'Year 0', calendar: 'BAC',
          rule_id: opts.rule_id, metric_id: opts.metric_id,
          denominator: opts.denominator, currency: opts.currency, price_basis: opts.price_basis,
        });
        return;
      }
      const parsed = opts.rawMatch !== null ? parseNumberLiteral(opts.rawMatch) : null;
      if (opts.rawMatch !== null && parsed !== null) {
        const prec = inferSourcePrecision(opts.rawMatch);
        const norm = normalizeNumeric(parsed, opts.unit, opts.predicate, opts.currency);
        facts.push({
          ...baseFor(lineNo, quote, ctx),
          predicate: opts.predicate, value: { type: 'number', value: parsed },
          unit: opts.unit, scope: opts.scope, temporal_ref: 'Year 0', calendar: 'BAC',
          rule_id: opts.rule_id, metric_id: opts.metric_id,
          claim_slot: `${opts.rule_id}@${currentHeadingSlug()}:${slug(labelCell) || 'row'}`,
          denominator: opts.denominator, currency: opts.currency, price_basis: opts.price_basis,
          source_decimals: prec?.decimals ?? null, source_sci_exp: prec?.scientificExp ?? 0,
          original_value: parsed, original_unit: opts.unit,
          normalized_value: norm?.value ?? null, normalized_unit: norm?.canonicalUnit,
        });
      } else {
        failures.push({
          entity_id: entity.id, entity_label: entity.name, predicate: opts.predicate,
          path, line: lineNo, locator: `${path}#L${lineNo}`, quote, blob_sha: blobSha,
          reason: `Could not parse ${opts.metric_id} from canonical table cell "${valCell}".`,
        });
      }
    };

    if (/^National SDI$/i.test(labelCell)) {
      const m = /^(\d+(?:\.\d+)?)$/.exec(valCell.trim());
      pushProfileScalar({ predicate: 'sdi', unit: 'scale 0–1', scope: 'national_sdi_composite', rule_id: 'FACT-PROFILE-SDI', metric_id: 'sdi', rawMatch: m?.[1] ?? null });
    } else if (/^SDI individual capability component$/i.test(labelCell)) {
      const m = /^(\d+(?:\.\d+)?)$/.exec(valCell.trim());
      pushProfileScalar({ predicate: 'sdi', unit: 'scale 0–1', scope: 'sdi_individual_component', rule_id: 'FACT-PROFILE-SDI-INDIVIDUAL', metric_id: 'sdi_individual_component', rawMatch: m?.[1] ?? null });
    } else if (/^SDI institutional quality component$/i.test(labelCell)) {
      const m = /^(\d+(?:\.\d+)?)$/.exec(valCell.trim());
      pushProfileScalar({ predicate: 'sdi', unit: 'scale 0–1', scope: 'sdi_institution_component', rule_id: 'FACT-PROFILE-SDI-INSTITUTION', metric_id: 'sdi_institution_component', rawMatch: m?.[1] ?? null });
    } else if (/^Total fertility rate/i.test(labelCell)) {
      const m = /^(\d+(?:\.\d+)?)\b/.exec(valCell.trim());
      pushProfileScalar({ predicate: 'fertility_tfr', unit: 'children per woman', scope: 'national_tfr_proxy_v65', rule_id: 'FACT-PROFILE-TFR', metric_id: 'tfr', rawMatch: m?.[1] ?? null });
    } else if (/^Real GDP growth/i.test(labelCell)) {
      const m = /^(-?\d+(?:\.\d+)?)%/.exec(valCell.trim());
      pushProfileScalar({ predicate: 'real_gdp_growth', unit: 'percent per year', scope: 'annual_real_gdp_growth_v65', rule_id: 'FACT-PROFILE-REAL-GROWTH', metric_id: 'real_gdp_growth', rawMatch: m?.[1] ?? null });
    } else if (/^Annual nominal GDP/i.test(labelCell)) {
      const m = /^([A-Z]{3})\s+(-?\d[\d,]*(?:\.\d+)?(?:e[+-]?\d+)?)(?:\s+(million|billion|trillion|quadrillion|quintillion|sextillion))?/i.exec(valCell.trim());
      const cur = m?.[1]?.toUpperCase() ?? 'USD';
      const scaleWord = m?.[3]?.toLowerCase();
      const unit = scaleWord ? `${cur} ${scaleWord}` : cur;
      pushProfileScalar({
        predicate: 'gdp_annual', unit, scope: 'nominal_usd_v6_annual',
        rule_id: 'FACT-PROFILE-GDP-ANNUAL', metric_id: 'gdp_usd_annual_V6',
        rawMatch: m?.[2] ?? null, currency: cur, price_basis: 'nominal_v6',
      });
    } else if (/^National share of planetary GDP$/i.test(labelCell)) {
      const m = /^(\d+(?:\.\d+)?)%/.exec(valCell.trim());
      pushProfileScalar({
        predicate: 'gdp_planet_share', unit: 'percent of planetary GDP', scope: 'share_of_planetary_nominal_gdp_v6',
        rule_id: 'FACT-PROFILE-GDP-SHARE', metric_id: 'gdp_planet_share',
        rawMatch: m?.[1] ?? null, denominator: 'planetary_nominal_gdp_v6',
      });
    } else if (/^GDP per resident per year$/i.test(labelCell)) {
      const m = /^([A-Z]{3})\s+(-?\d[\d,]*(?:\.\d+)?(?:e[+-]?\d+)?)(?:\s+(thousand|million|billion))?/i.exec(valCell.trim());
      const cur = m?.[1]?.toUpperCase() ?? 'USD';
      const scaleWord = m?.[3]?.toLowerCase();
      const unit = scaleWord ? `${cur} ${scaleWord} per resident` : `${cur} per resident`;
      pushProfileScalar({
        predicate: 'gdp_per_capita', unit, scope: 'nominal_usd_v6_per_resident',
        rule_id: 'FACT-PROFILE-GDP-PER-CAPITA', metric_id: 'gdp_per_capita_usd_V6',
        rawMatch: m?.[2] ?? null, currency: cur, price_basis: 'nominal_v6', denominator: 'national_resident_sentients',
      });
    } else if (/^Income Gini$/i.test(labelCell)) {
      const m = /^(\d+(?:\.\d+)?)$/.exec(valCell.trim());
      pushProfileScalar({ predicate: 'income_gini', unit: 'coefficient 0–1', scope: 'national_income_gini', rule_id: 'FACT-PROFILE-GINI', metric_id: 'income_gini', rawMatch: m?.[1] ?? null });
    } else if (/^Period life expectancy$/i.test(labelCell)) {
      const m = /^(\d[\d,]*(?:\.\d+)?)\s*years?\b/i.exec(valCell.trim());
      pushProfileScalar({ predicate: 'mortality_metric', unit: 'years', scope: 'period_life_expectancy', rule_id: 'FACT-PROFILE-LIFE-EXPECTANCY', metric_id: 'life_expectancy_years', rawMatch: m?.[1] ?? null });
    } else if (/^(Constructed|Habitable)\s+volume/i.test(labelCell)) {
      const volKey = /^Constructed/i.test(labelCell) ? 'constructed_volume_km3' : 'habitable_volume_km3';
      const m = /^(\d[\d,]*(?:\.\d+)?)\s*(million\s*km[³3]|thousand\s*km[³3]|km[³3])(?![A-Za-z0-9²³])/i.exec(valCell.trim());
      pushProfileScalar({
        predicate: 'spatial_volume', unit: m?.[2]?.replace(/\s+/g, ' ').trim() ?? 'km³',
        scope: `spatial_volume:${volKey}`, rule_id: 'FACT-PROFILE-SPATIAL-VOLUME', metric_id: volKey,
        rawMatch: m?.[1] ?? null,
      });
    }
  }

  flushCompositionTable();
  return { facts, failures, invariants, evaluations };
}

const TIMELINE_DOC_PATH = 'content/events/history-timeline.md';
const SDI_REPORT_PATH = 'content/statistics/sdi-report-asthortera.md';
const RVD_DOC_PATH = 'content/factions/reltronland-vs-depcutland.md';
const SENTIENT_POP_PATH = 'content/statistics/sentient-population.md';
const PLANETARY_CONCORDANCE_PATHS = Object.freeze([
  'content/statistics/asthortera_identity.md',
  'content/statistics/asthortera-vs-earth.md',
  'content/philosophies/why-immigrants-choose-asthortera.md',
]);

const EVENT_HEADING_MATCHERS: ReadonlyArray<{ key: string; pattern: RegExp }> = Object.freeze([
  { key: 'cistheta_emissaries_bac', pattern: /\bCistheta\b.*\b(?:Arrives|Emissaries)\b/i },
  { key: 'depeisit_colonization_first_wave_bac', pattern: /\bFirst\s+Depeisit\s+Wave\b/i },
  { key: 'scenrepolia_taramistry_patent_dispute_bac', pattern: /\bScenrepolia\b.*\bTaramistry\b.*\bPatent\s+Dispute\b/i },
  { key: 'calespia_taramistry_botanical_dispute_bac', pattern: /\bCalespia\b.*\bTaramistry\b.*\bBotanical\b.*\bDispute\b/i },
]);

/** Extract foundation-table facts and explicit related-event BAC headings from history-timeline.md. */
function extractTimelineDocumentFacts(
  snapshot: SourceSnapshot,
  stats: StatisticsDataset,
  lines: string[],
  blobSha: string,
  relatedEventKeys: ReadonlySet<string>,
): { facts: ComparableFact[]; invertedHeadings: Array<{ line: number; start: number; end: number; quote: string }> } {
  const facts: ComparableFact[] = [];
  const invertedHeadings: Array<{ line: number; start: number; end: number; quote: string }> = [];
  const countryByName = new Map(stats.entities.filter((e) => e.kind === 'country').map((e) => [e.name, e]));
  const headingStack: Array<{ level: number; status: EpistemicStatus; framing: FactNarrativeFraming; headingSlug: string }> = [
    { level: 0, status: 'CANON_OBSERVED', framing: 'AUTHORITATIVE', headingSlug: 'root' },
  ];
  let sectionCtx: { status: EpistemicStatus; framing: FactNarrativeFraming } = { status: 'CANON_OBSERVED', framing: 'AUTHORITATIVE' };
  const ctxRank = (s: EpistemicStatus) => (s === 'ARCHIVED' ? 3 : s === 'PROPOSED' ? 2 : s === 'SCENARIO' || s === 'MODEL_ESTIMATE' ? 1 : 0);
  let inFoundationTable = false;
  const seenFoundationYears = new Map<string, Set<number>>();

  for (let i = 0; i < lines.length; i++) {
    const raw = lines[i]!;
    const lineNo = i + 1;
    const text = plainText(raw);

    const tlHeading = /^(#{1,6})\s+/.exec(raw);
    if (tlHeading) {
      const level = tlHeading[1]!.length;
      while (headingStack.length > 1 && headingStack[headingStack.length - 1]!.level >= level) {
        headingStack.pop();
      }
      const parent = headingStack[headingStack.length - 1]!;
      const local = classifyHeadingContext(text);
      const merged: { status: EpistemicStatus; framing: FactNarrativeFraming } = {
        status: ctxRank(local.status) > ctxRank(parent.status) ? local.status : parent.status,
        framing: parent.framing !== 'AUTHORITATIVE'
          ? (local.framing === 'HISTORICAL_SUPERSEDED' ? 'HISTORICAL_SUPERSEDED' : parent.framing)
          : local.framing,
      };
      headingStack.push({ level, ...merged, headingSlug: slug(plainText(raw)) || 'section' });
      sectionCtx = merged;
      inFoundationTable = false;
      if (level < 2 || level > 3) continue;

      // Check BAC interval headings for inverted countdown ordering and related_events parity.
      const spanHeading = /^(\d{1,5})\s*[–-]\s*(\d{1,5})\s*BAC\s*[—–-]\s*(.+)$/.exec(text);
      if (spanHeading) {
        const y1 = Number(spanHeading[1]);
        const y2 = Number(spanHeading[2]);
        const title = spanHeading[3]!;
        if (y1 < y2) invertedHeadings.push({ line: lineNo, start: y1, end: y2, quote: text });
        for (const matcher of EVENT_HEADING_MATCHERS) {
          if (relatedEventKeys.has(matcher.key) && matcher.pattern.test(title)) {
            facts.push({
              entity_id: `event:${slug(matcher.key)}`, entity_label: title, predicate: 'event_date_bac',
              value: { type: 'bac_interval', start_bac: Math.max(y1, y2), end_bac: Math.min(y1, y2) },
              unit: 'BAC', scope: 'historical_event_date', temporal_ref: 'HISTORICAL_EVENT', calendar: 'BAC',
              canon_status: sectionCtx.status, narrative_framing: sectionCtx.framing,
              source_side: snapshot.identity.side, repository: snapshot.identity.repository,
              commit_sha: snapshot.identity.commit_sha, path: TIMELINE_DOC_PATH, blob_sha: blobSha,
              line: lineNo, locator: `${TIMELINE_DOC_PATH}#L${lineNo}`, quote: text, rule_id: 'FACT-TIMELINE-EVENT-HEADING',
            });
          }
        }
        continue;
      }

      const pointHeading = /^(\d{1,5})\s*BAC\s*[—–-]\s*(.+)$/.exec(text);
      if (pointHeading) {
        const y = Number(pointHeading[1]);
        const title = pointHeading[2]!;
        for (const matcher of EVENT_HEADING_MATCHERS) {
          if (relatedEventKeys.has(matcher.key) && matcher.pattern.test(title)) {
            facts.push({
              entity_id: `event:${slug(matcher.key)}`, entity_label: title, predicate: 'event_date_bac',
              value: { type: 'integer_bac', value: y },
              unit: 'BAC', scope: 'historical_event_date', temporal_ref: 'HISTORICAL_EVENT', calendar: 'BAC',
              canon_status: sectionCtx.status, narrative_framing: sectionCtx.framing,
              source_side: snapshot.identity.side, repository: snapshot.identity.repository,
              commit_sha: snapshot.identity.commit_sha, path: TIMELINE_DOC_PATH, blob_sha: blobSha,
              line: lineNo, locator: `${TIMELINE_DOC_PATH}#L${lineNo}`, quote: text, rule_id: 'FACT-TIMELINE-EVENT-HEADING',
            });
          }
        }
      }
      continue;
    }

    if (/^\|\s*Date\s*\|\s*State\s*\|/i.test(raw.trim())) {
      inFoundationTable = true;
      continue;
    }
    if (inFoundationTable && !raw.trim().startsWith('|')) {
      inFoundationTable = false;
      continue;
    }
    if (!inFoundationTable) continue;

    const cells = raw.trim().split('|').slice(1, -1).map((c) => plainText(c));
    if (cells.length < 2) continue;
    const dateMatch = /^(\d{1,5})\s*BAC$/.exec(cells[0]!);
    const ent = countryByName.get(cells[1]!);
    if (!dateMatch || !ent) continue;

    const year = Number(dateMatch[1]);
    let seen = seenFoundationYears.get(ent.id);
    if (!seen) seenFoundationYears.set(ent.id, (seen = new Set()));
    if (seen.has(year)) continue; // deduplicate repeated identical tables in history-timeline.md
    seen.add(year);

    const ctx = lineFramingOverride(text, sectionCtx);
    facts.push({
      entity_id: ent.id, entity_label: ent.name, predicate: 'sovereign_foundation_year',
      value: { type: 'integer_bac', value: year }, unit: 'BAC', scope: 'sovereign_foundation',
      temporal_ref: 'SOVEREIGN_FOUNDATION', calendar: 'BAC',
      canon_status: ctx.status, narrative_framing: ctx.framing,
      source_side: snapshot.identity.side, repository: snapshot.identity.repository,
      commit_sha: snapshot.identity.commit_sha, path: TIMELINE_DOC_PATH, blob_sha: blobSha,
      line: lineNo, locator: `${TIMELINE_DOC_PATH}#L${lineNo}`, quote: text, rule_id: 'FACT-TIMELINE-FOUNDATION-TABLE',
    });
  }

  return { facts, invertedHeadings };
}

/** Extract Year 0 population, SDI, TFR, and real GDP growth rows from content/statistics/sdi-report-asthortera.md. */
function extractStatisticsTableFacts(
  snapshot: SourceSnapshot,
  stats: StatisticsDataset,
  lines: string[],
  blobSha: string,
): ComparableFact[] {
  const facts: ComparableFact[] = [];
  const countryByName = new Map(stats.entities.filter((e) => e.kind === 'country').map((e) => [e.name, e]));
  const headingStack: Array<{ level: number; status: EpistemicStatus; framing: FactNarrativeFraming; headingSlug: string }> = [
    { level: 0, status: 'CANON_OBSERVED', framing: 'AUTHORITATIVE', headingSlug: 'root' },
  ];
  let sectionCtx: { status: EpistemicStatus; framing: FactNarrativeFraming } = { status: 'CANON_OBSERVED', framing: 'AUTHORITATIVE' };
  const ctxRank = (s: EpistemicStatus) => (s === 'ARCHIVED' ? 3 : s === 'PROPOSED' ? 2 : s === 'SCENARIO' || s === 'MODEL_ESTIMATE' ? 1 : 0);
  let inSdiTable = false;

  for (let i = 0; i < lines.length; i++) {
    const raw = lines[i]!;
    const lineNo = i + 1;
    const text = plainText(raw);

    const sdiHeading = /^(#{1,6})\s+/.exec(raw);
    if (sdiHeading) {
      const level = sdiHeading[1]!.length;
      while (headingStack.length > 1 && headingStack[headingStack.length - 1]!.level >= level) {
        headingStack.pop();
      }
      const parent = headingStack[headingStack.length - 1]!;
      const local = classifyHeadingContext(text);
      const merged: { status: EpistemicStatus; framing: FactNarrativeFraming } = {
        status: ctxRank(local.status) > ctxRank(parent.status) ? local.status : parent.status,
        framing: parent.framing !== 'AUTHORITATIVE'
          ? (local.framing === 'HISTORICAL_SUPERSEDED' ? 'HISTORICAL_SUPERSEDED' : parent.framing)
          : local.framing,
      };
      headingStack.push({ level, ...merged, headingSlug: slug(plainText(raw)) || 'section' });
      sectionCtx = merged;
      inSdiTable = false;
      continue;
    }
    if (/^\|\s*Nation\s*\|\s*Population\s*\(billions\)\s*\|/i.test(raw.trim())) {
      inSdiTable = true;
      continue;
    }
    if (inSdiTable && !raw.trim().startsWith('|')) {
      inSdiTable = false;
      continue;
    }
    if (!inSdiTable) continue;

    const cells = raw.trim().split('|').slice(1, -1).map((c) => plainText(c));
    if (cells.length < 2) continue;
    const isResidual18 = /^Remaining\s+18\s+nations/i.test(cells[0]!);
    const ent = isResidual18
      ? { id: 'aggregate:deferred-18', name: 'Deferred 18 states (combined residual)' }
      : countryByName.get(cells[0]!);
    if (!ent) continue;

    const ctx = lineFramingOverride(text, sectionCtx);
    const baseRow = {
      entity_id: ent.id, entity_label: ent.name, temporal_ref: 'Year 0', calendar: 'BAC' as const,
      canon_status: isResidual18 ? ('CANON_DERIVED' as const) : ctx.status, narrative_framing: ctx.framing,
      source_side: snapshot.identity.side, repository: snapshot.identity.repository,
      commit_sha: snapshot.identity.commit_sha, path: SDI_REPORT_PATH, blob_sha: blobSha,
      line: lineNo, locator: `${SDI_REPORT_PATH}#L${lineNo}`, quote: text,
    };

    const popRaw = cells[1]!;
    const pop = parseNumberLiteral(popRaw);
    if (pop !== null) {
      const prec = inferSourcePrecision(popRaw);
      facts.push({
        ...baseRow, predicate: 'national_population', value: { type: 'number', value: pop },
        unit: 'billion sentients', scope: isResidual18 ? 'deferred_18_resident_sentients' : 'national_resident_sentients',
        rule_id: 'FACT-SDI-REPORT-POPULATION', metric_id: 'population_billion',
        source_decimals: prec?.decimals ?? null, original_value: pop, original_unit: 'billion sentients',
        normalized_value: pop, normalized_unit: 'billion sentients',
      });
    }
    if (cells.length >= 3) {
      const sdiRaw = cells[2]!;
      const sdiVal = parseNumberLiteral(sdiRaw);
      if (sdiVal !== null) {
        const prec = inferSourcePrecision(sdiRaw);
        facts.push({
          ...baseRow, predicate: 'sdi', value: { type: 'number', value: sdiVal },
          unit: 'scale 0–1', scope: isResidual18 ? 'deferred_18_sdi_weighted' : 'national_sdi_composite',
          rule_id: 'FACT-SDI-REPORT-SDI', metric_id: 'sdi',
          source_decimals: prec?.decimals ?? null, original_value: sdiVal, original_unit: 'scale 0–1',
          normalized_value: sdiVal, normalized_unit: 'scale 0–1',
        });
      }
    }
    if (cells.length >= 4) {
      const tfrRaw = cells[3]!;
      const tfrVal = parseNumberLiteral(tfrRaw);
      if (tfrVal !== null) {
        const prec = inferSourcePrecision(tfrRaw);
        facts.push({
          ...baseRow, predicate: 'fertility_tfr', value: { type: 'number', value: tfrVal },
          unit: 'children per woman', scope: isResidual18 ? 'deferred_18_tfr_proxy' : 'national_tfr_proxy_v65',
          rule_id: 'FACT-SDI-REPORT-TFR', metric_id: 'tfr',
          source_decimals: prec?.decimals ?? null, original_value: tfrVal, original_unit: 'children per woman',
          normalized_value: tfrVal, normalized_unit: 'children per woman',
        });
      }
    }
    if (cells.length >= 5) {
      const gMatch = /^(-?\d+(?:\.\d+)?)%$/.exec(cells[4]!.trim());
      const gVal = gMatch ? parseNumberLiteral(gMatch[1]!) : null;
      if (gMatch && gVal !== null) {
        const prec = inferSourcePrecision(gMatch[1]!);
        facts.push({
          ...baseRow, predicate: 'real_gdp_growth', value: { type: 'number', value: gVal },
          unit: 'percent per year', scope: isResidual18 ? 'deferred_18_real_gdp_growth' : 'annual_real_gdp_growth_v65',
          rule_id: 'FACT-SDI-REPORT-GROWTH', metric_id: 'real_gdp_growth',
          source_decimals: prec?.decimals ?? null, original_value: gVal, original_unit: '%',
          normalized_value: gVal, normalized_unit: 'percent per year',
        });
      }
    }
  }

  return facts;
}

/**
 * Extract planetary invariants, 19-country + residual-18 Year 0 macro anchors, and 6-class primary
 * ancestry tables from explicit `NCCM_V65_PLANETARY_CROSSDOC` deterministic concordance blocks.
 */
function extractPlanetaryConcordanceFacts(
  snapshot: SourceSnapshot,
  stats: StatisticsDataset,
  docPath: string,
  lines: string[],
  blobSha: string,
): ComparableFact[] {
  const facts: ComparableFact[] = [];
  const countryByName = new Map(stats.entities.filter((e) => e.kind === 'country').map((e) => [e.name, e]));
  let inBlock = false;
  let tableMode: 'NONE' | 'PLANET_INV' | 'PLANET_ANC' | 'COUNTRY_MACRO' | 'COUNTRY_ANC' = 'NONE';

  const makeBase = (entity_id: string, entity_label: string, lineNo: number, quote: string, status: EpistemicStatus = 'CANON_OBSERVED') => ({
    entity_id, entity_label, temporal_ref: 'Year 0', calendar: 'BAC' as const,
    canon_status: snapshot.identity.side === 'remodeling' ? ('PROPOSED' as const) : status,
    narrative_framing: 'AUTHORITATIVE' as const,
    source_side: snapshot.identity.side, repository: snapshot.identity.repository,
    commit_sha: snapshot.identity.commit_sha, path: docPath, blob_sha: blobSha,
    line: lineNo, locator: `${docPath}#L${lineNo}`, quote,
  });

  for (let i = 0; i < lines.length; i++) {
    const raw = lines[i]!;
    const lineNo = i + 1;
    if (raw.includes('BEGIN NCCM_V65_PLANETARY_CROSSDOC')) { inBlock = true; tableMode = 'NONE'; continue; }
    if (raw.includes('END NCCM_V65_PLANETARY_CROSSDOC')) { inBlock = false; tableMode = 'NONE'; continue; }
    if (!inBlock) continue;

    if (!raw.trim().startsWith('|')) { tableMode = 'NONE'; continue; }
    const cells = raw.trim().split('|').slice(1, -1).map((c) => plainText(c));
    if (cells.length < 2) continue;
    const c0 = cells[0]!;
    const c1 = cells[1]!;
    if (!c0 || /^[-:]+$/.test(c0)) continue;

    if (/^Model invariant$/i.test(c0)) { tableMode = 'PLANET_INV'; continue; }
    if (/^Exclusive class$/i.test(c0) && /^Share$/i.test(c1)) { tableMode = 'PLANET_ANC'; continue; }
    if (/^Country$/i.test(c0) && /^Residents B$/i.test(c1)) { tableMode = 'COUNTRY_MACRO'; continue; }
    if (/^Nation$/i.test(c0) && /^Residents B$/i.test(c1)) { tableMode = 'COUNTRY_ANC'; continue; }

    const quote = plainText(raw);

    if (tableMode === 'PLANET_INV') {
      const b = makeBase('planet:asthortera', 'Asthortera', lineNo, quote);
      if (/^Planet SDI$/i.test(c0)) {
        const v = parseNumberLiteral(c1);
        if (v !== null) facts.push({ ...b, predicate: 'sdi', value: { type: 'number', value: v }, unit: 'scale 0–1', scope: 'planetary_sdi_composite', rule_id: 'FACT-CONCORDANCE-PLANET-SDI', metric_id: 'planet.sdi', source_decimals: inferSourcePrecision(c1)?.decimals ?? null });
      } else if (/^Planet TFR/i.test(c0)) {
        const v = parseNumberLiteral(c1);
        if (v !== null) facts.push({ ...b, predicate: 'fertility_tfr', value: { type: 'number', value: v }, unit: 'children per woman', scope: 'planetary_tfr_proxy_v65', rule_id: 'FACT-CONCORDANCE-PLANET-TFR', metric_id: 'planet.year0.tfr', source_decimals: inferSourcePrecision(c1)?.decimals ?? null });
      } else if (/^Planet real GDP growth/i.test(c0)) {
        const m = /^(-?\d+(?:\.\d+)?)%$/.exec(c1.trim());
        const v = m ? parseNumberLiteral(m[1]!) : null;
        if (m && v !== null) facts.push({ ...b, predicate: 'real_gdp_growth', value: { type: 'number', value: v }, unit: 'percent per year', scope: 'planetary_real_gdp_growth_v65', rule_id: 'FACT-CONCORDANCE-PLANET-GROWTH', metric_id: 'planet.year0.real_gdp_growth', source_decimals: inferSourcePrecision(m[1]!)?.decimals ?? null });
      } else if (/^Year 0 nominal GDP, USD$/i.test(c0)) {
        const m = /^(-?\d[\d,]*(?:\.\d+)?(?:e[+-]?\d+)?)$/i.exec(c1.trim());
        const v = m ? parseNumberLiteral(m[1]!) : null;
        if (m && v !== null) {
          const prec = inferSourcePrecision(m[1]!);
          facts.push({ ...b, predicate: 'gdp_annual', value: { type: 'number', value: v }, unit: 'USD', scope: 'nominal_usd_v6_annual', rule_id: 'FACT-CONCORDANCE-PLANET-GDP', metric_id: 'planet.year0.gdp_usd_annual_V6', currency: 'USD', price_basis: 'nominal_v6', source_decimals: prec?.decimals ?? null, source_sci_exp: prec?.scientificExp ?? 0 });
        }
      }
      continue;
    }

    if (tableMode === 'PLANET_ANC') {
      if (/^Total/i.test(c0)) continue;
      const cls = ANCESTRY_LABEL_TO_KEY.find((a) => a.re.test(c0));
      const m = /^(\d+(?:\.\d+)?)%$/.exec(c1.trim());
      const v = m ? parseNumberLiteral(m[1]!) : null;
      if (cls && m && v !== null) {
        const b = makeBase('planet:asthortera', 'Asthortera', lineNo, quote);
        facts.push({
          ...b, predicate: 'primary_ancestry_share', value: { type: 'number', value: v },
          unit: 'percent of planetary residents', scope: `primary_ancestry:${cls.key}:planetary_benchmark`,
          rule_id: 'FACT-CONCORDANCE-PLANET-ANCESTRY', metric_id: `planet.ancestry_primary_pct.${cls.key}`,
          denominator: 'planetary_proxy_3288B_benchmark', source_decimals: inferSourcePrecision(m[1]!)?.decimals ?? null,
        });
      }
      continue;
    }

    if (tableMode === 'COUNTRY_MACRO' && cells.length >= 7) {
      const isRes = /^Residual\s+18/i.test(c0);
      const ent = isRes ? { id: 'aggregate:deferred-18', name: 'Deferred 18 states (combined residual)' } : countryByName.get(c0);
      if (!ent) continue;
      const b = makeBase(ent.id, ent.name, lineNo, quote, isRes ? 'CANON_DERIVED' : 'CANON_OBSERVED');

      const popVal = parseNumberLiteral(cells[1]!);
      if (popVal !== null) {
        facts.push({ ...b, predicate: 'national_population', value: { type: 'number', value: popVal }, unit: 'billion sentients', scope: isRes ? 'deferred_18_resident_sentients' : 'national_resident_sentients', rule_id: 'FACT-CONCORDANCE-POPULATION', metric_id: 'population_billion', source_decimals: inferSourcePrecision(cells[1]!)?.decimals ?? null });
      }
      const sdiVal = parseNumberLiteral(cells[3]!);
      if (sdiVal !== null) {
        facts.push({ ...b, predicate: 'sdi', value: { type: 'number', value: sdiVal }, unit: 'scale 0–1', scope: isRes ? 'deferred_18_sdi_weighted' : 'national_sdi_composite', rule_id: 'FACT-CONCORDANCE-SDI', metric_id: 'sdi', source_decimals: inferSourcePrecision(cells[3]!)?.decimals ?? null });
      }
      const tfrVal = parseNumberLiteral(cells[4]!);
      if (tfrVal !== null) {
        facts.push({ ...b, predicate: 'fertility_tfr', value: { type: 'number', value: tfrVal }, unit: 'children per woman', scope: isRes ? 'deferred_18_tfr_proxy' : 'national_tfr_proxy_v65', rule_id: 'FACT-CONCORDANCE-TFR', metric_id: 'tfr', source_decimals: inferSourcePrecision(cells[4]!)?.decimals ?? null });
      }
      const gm = /^(-?\d+(?:\.\d+)?)%$/.exec(cells[5]!.trim());
      const gVal = gm ? parseNumberLiteral(gm[1]!) : null;
      if (gm && gVal !== null) {
        facts.push({ ...b, predicate: 'real_gdp_growth', value: { type: 'number', value: gVal }, unit: 'percent per year', scope: isRes ? 'deferred_18_real_gdp_growth' : 'annual_real_gdp_growth_v65', rule_id: 'FACT-CONCORDANCE-GROWTH', metric_id: 'real_gdp_growth', source_decimals: inferSourcePrecision(gm[1]!)?.decimals ?? null });
      }
      const gdpVal = parseNumberLiteral(cells[6]!);
      if (gdpVal !== null) {
        const prec = inferSourcePrecision(cells[6]!);
        const norm = normalizeNumeric(gdpVal, 'USD 10^21', 'gdp_annual', 'USD');
        facts.push({
          ...b, predicate: 'gdp_annual', value: { type: 'number', value: gdpVal },
          unit: 'USD 10^21', scope: 'nominal_usd_v6_annual',
          rule_id: 'FACT-CONCORDANCE-GDP', metric_id: 'gdp_usd_annual_V6',
          currency: 'USD', price_basis: 'nominal_v6',
          source_decimals: prec?.decimals ?? null, original_value: gdpVal, original_unit: 'USD 10^21',
          normalized_value: norm?.value ?? null, normalized_unit: norm?.canonicalUnit,
        });
      }
      continue;
    }

    if (tableMode === 'COUNTRY_ANC' && cells.length >= 8) {
      const ent = countryByName.get(c0);
      if (!ent) continue;
      const b = makeBase(ent.id, ent.name, lineNo, quote);
      for (let k = 0; k < ANCESTRIES.length; k++) {
        const cls = ANCESTRIES[k]!;
        const rawCell = cells[k + 2]!.trim();
        if (rawCell === '—' || rawCell === '-' || UNKNOWN_CELL_RE.test(rawCell)) {
          facts.push({
            ...b, canon_status: 'INSUFFICIENT_DATA', predicate: 'primary_ancestry_share',
            value: { type: 'null_or_missing', state: 'NULL' }, unit: 'percent of national residents',
            scope: `primary_ancestry:${cls.key}:national_residents`, rule_id: 'FACT-CONCORDANCE-COUNTRY-ANCESTRY',
            metric_id: `ancestry_primary_pct.${cls.key}`, denominator: 'national_resident_sentients',
          });
          continue;
        }
        const m = /^(\d+(?:\.\d+)?)%$/.exec(rawCell);
        const v = m ? parseNumberLiteral(m[1]!) : null;
        if (m && v !== null) {
          facts.push({
            ...b, predicate: 'primary_ancestry_share', value: { type: 'number', value: v },
            unit: 'percent of national residents', scope: `primary_ancestry:${cls.key}:national_residents`,
            rule_id: 'FACT-CONCORDANCE-COUNTRY-ANCESTRY', metric_id: `ancestry_primary_pct.${cls.key}`,
            denominator: 'national_resident_sentients', source_decimals: inferSourcePrecision(m[1]!)?.decimals ?? null,
          });
        }
      }
    }
  }

  return facts;
}

/** Extract Asthortera planetary 6-class primary ancestry shares from content/statistics/sentient-population.md. */
function extractSentientPopulationFacts(
  snapshot: SourceSnapshot,
  lines: string[],
  blobSha: string,
): ComparableFact[] {
  const facts: ComparableFact[] = [];
  let inPlanetBlock = false;
  for (let i = 0; i < lines.length; i++) {
    const raw = lines[i]!;
    const lineNo = i + 1;
    const text = plainText(raw);
    if (/^#{2,3}\s+/.test(raw)) { inPlanetBlock = false; continue; }
    if (/NCCM V6\.5 Canon C:\s*six mutually exclusive planetary primary ancestry classes/i.test(text)) {
      inPlanetBlock = true;
      continue;
    }
    if (!inPlanetBlock) continue;
    if (!raw.trim().startsWith('-') || /^-\s*\*\*/.test(raw.trim())) {
      if (facts.length > 0) inPlanetBlock = false;
      continue;
    }
    const cleaned = text.replace(/^-\s*/, '').trim();
    const m = /^([A-Za-z /]+?)\s+(\d+(?:\.\d+)?)%$/.exec(cleaned);
    if (!m) continue;
    const cls = ANCESTRY_LABEL_TO_KEY.find((a) => a.re.test(m[1]!.trim()));
    const v = parseNumberLiteral(m[2]!);
    if (!cls || v === null) continue;
    facts.push({
      entity_id: 'planet:asthortera', entity_label: 'Asthortera', predicate: 'primary_ancestry_share',
      value: { type: 'number', value: v }, unit: 'percent of planetary residents',
      scope: `primary_ancestry:${cls.key}:planetary_benchmark`, temporal_ref: 'Year 0', calendar: 'BAC',
      canon_status: snapshot.identity.side === 'remodeling' ? 'PROPOSED' : 'CANON_OBSERVED',
      narrative_framing: 'AUTHORITATIVE', source_side: snapshot.identity.side,
      repository: snapshot.identity.repository, commit_sha: snapshot.identity.commit_sha,
      path: SENTIENT_POP_PATH, blob_sha: blobSha, line: lineNo,
      locator: `${SENTIENT_POP_PATH}#L${lineNo}`, quote: text,
      rule_id: 'FACT-SENTIENT-POP-PLANET-ANCESTRY', metric_id: `planet.ancestry_primary_pct.${cls.key}`,
      denominator: 'planetary_proxy_3288B_benchmark', source_decimals: inferSourcePrecision(m[2]!)?.decimals ?? null,
    });
  }
  return facts;
}

/**
 * Complementary production-only NCCM mathematical invariants not already covered by `runQa()`
 * (reuses QA checks for population/GDP/GNI/ancestry/SDI-planet/growth/TFR/migration without duplication).
 *
 * Governance guarantees:
 *  - Strictly production-only: never mixes production and remodeling records.
 *  - Canonical eligibility: excludes archived, superseded, provisional, proposed, draft, and scenario records.
 *  - Complete operand evidence: every emitted verified invariant failure cites ALL input operands and
 *    applicable source rule anchor in `verification_mode: 'EXACT_VALUE'` so every operand is independently
 *    verified against the pinned JSON blob.
 *  - Unknown is never zero: unassigned/null fields are excluded from assigned-only sums and labeled explicitly.
 */
function runComplementaryNccmInvariants(
  production: SourceSnapshot,
  datasetPath: string,
  doc: Json,
  blobSha: string,
  entities: readonly NarrativeEntity[],
  stats: StatisticsDataset,
  evaluationsOut?: InvariantEvaluationRecord[],
): Array<Omit<NarrativeAuditFinding, 'id'> & { key: string }> {
  const out: Array<Omit<NarrativeAuditFinding, 'id'> & { key: string }> = [];
  if (production.identity.side !== 'production') return out;
  const schemaVer = typeof doc.schema_version === 'string' ? doc.schema_version : '';
  const isV65Canon = /^NCCM-V6\.5/i.test(schemaVer);
  const datasetRatStatus = (doc.canon_ratification as Json | undefined)?.status;
  const datasetCanonEligible = datasetRatStatus === undefined ? true : isCanonLabel(datasetRatStatus);
  if (!datasetCanonEligible) {
    evaluationsOut?.push({
      rule_id: 'nccm-complementary-invariants',
      side: 'production',
      entity_id: null,
      path: datasetPath,
      locator: 'canon_ratification.status',
      status: 'APPLICABILITY_CHANGED',
      detail: 'Dataset canon_ratification.status is not eligible production canon; complementary invariants skipped.',
    });
    return out;
  }

  const jsonExactPassage = (locator: string, value: unknown, unitSuffix = ''): NarrativePassageRef => ({
    side: 'production',
    repository: production.identity.repository,
    commit_sha: production.identity.commit_sha,
    path: datasetPath,
    blob_sha: blobSha,
    line: null,
    locator,
    quote: typeof value === 'string'
      ? `${locator} = "${value}"`
      : `${locator} = ${value}${unitSuffix ? ` ${unitSuffix}` : ''}`,
    verification_mode: 'EXACT_VALUE',
  });

  const allCountries: Array<{ rec: Json; name: string; coll: 'countries_14' | 'countries_5'; canonicalEligible: boolean }> = [];
  for (const coll of ['countries_14', 'countries_5'] as const) {
    const list = doc[coll];
    if (!Array.isArray(list)) continue;
    for (const raw of list) {
      if (isObj(raw) && typeof raw.name === 'string') {
        const recStatus = raw.canon_status;
        const canonicalEligible = recStatus === undefined ? true : isCanonLabel(recStatus);
        allCountries.push({ rec: raw, name: raw.name, coll, canonicalEligible });
      }
    }
  }

  const svc = isObj(doc.spatial_volumetric_canon) ? doc.spatial_volumetric_canon : null;
  const datasetSpatialCanonEligible = svc && svc.status !== undefined ? isCanonLabel(svc.status) : true;

  for (const { rec, name, coll, canonicalEligible } of allCountries) {
    if (!canonicalEligible) continue;
    const entityId = `country:${slug(name)}`;
    // 1. National SDI 60% individual / 40% institutional composite invariant (only when NCCM V6.5 60/40 model applies).
    const sdiLocBase = `${coll}[${name}].sdi`;
    if (!isV65Canon) {
      evaluationsOut?.push({
        rule_id: `nccm-sdi-components:${entityId}`,
        side: 'production',
        entity_id: entityId,
        path: datasetPath,
        locator: sdiLocBase,
        status: 'APPLICABILITY_CHANGED',
        detail: `schema_version "${schemaVer || 'unknown'}" is not NCCM-V6.5; 60/40 SDI weighting rule not applicable.`,
      });
    } else if (
      typeof rec.sdi === 'number' && Number.isFinite(rec.sdi)
      && typeof rec.sdi_individual_component === 'number' && Number.isFinite(rec.sdi_individual_component)
      && typeof rec.sdi_institution_component === 'number' && Number.isFinite(rec.sdi_institution_component)
    ) {
      const expected = rec.sdi_individual_component * 0.6 + rec.sdi_institution_component * 0.4;
      // Source contract: national SDI composite is stated to 3 decimal places (half-ULP = 0.0005).
      if (Math.abs(rec.sdi - expected) > 5e-4) {
        const sdiLoc = sdiLocBase;
        const indLoc = `${coll}[${name}].sdi_individual_component`;
        const instLoc = `${coll}[${name}].sdi_institution_component`;
        evaluationsOut?.push({
          rule_id: `nccm-sdi-components:${entityId}`,
          side: 'production',
          entity_id: entityId,
          path: datasetPath,
          locator: sdiLoc,
          status: 'EXECUTED_FAIL',
          detail: `observed=${rec.sdi}, expected=${expected.toFixed(4)}`,
        });
        out.push({
          key: `nccm-sdi-components:${entityId}`,
          category: 'STATISTICAL_STORY_MISMATCH',
          classification: 'VERIFIED_CONTRADICTION',
          severity: 'HIGH',
          title: `National SDI composite mismatch for ${name}: ${rec.sdi} vs 0.6×${rec.sdi_individual_component} + 0.4×${rec.sdi_institution_component} = ${expected.toFixed(4)}`,
          affected_entities: resolveAffectedEntity(entityId, entities, stats),
          passages: [
            jsonExactPassage(sdiLoc, rec.sdi, 'scale 0–1'),
            jsonExactPassage(indLoc, rec.sdi_individual_component, 'scale 0–1'),
            jsonExactPassage(instLoc, rec.sdi_institution_component, 'scale 0–1'),
            jsonExactPassage('schema_version', schemaVer),
          ],
          conflict_hypothesis: `Rule (NCCM V6.5 60/40 SDI weighting, ±0.0005 3-decimal rounding): 0.6 × ${indLoc} (${rec.sdi_individual_component}) + 0.4 × ${instLoc} (${rec.sdi_institution_component}) = ${expected.toFixed(4)}, disagreeing with ${sdiLoc} (${rec.sdi}).`,
          storytelling_context: 'Deterministic within-source mathematical model invariant with all input operands cited.',
          review_guidance: `Reconcile ${name}'s SDI components and composite score in ${datasetPath}.`,
          is_defect: true,
          evidence_mode: 'SINGLE_RECORD_INVARIANT',
        });
      } else {
        evaluationsOut?.push({
          rule_id: `nccm-sdi-components:${entityId}`,
          side: 'production',
          entity_id: entityId,
          path: datasetPath,
          locator: sdiLocBase,
          status: 'EXECUTED_PASS',
          detail: `observed=${rec.sdi}, expected=${expected.toFixed(4)} (within ±0.0005)`,
        });
      }
    } else {
      evaluationsOut?.push({
        rule_id: `nccm-sdi-components:${entityId}`,
        side: 'production',
        entity_id: entityId,
        path: datasetPath,
        locator: sdiLocBase,
        status: 'MISSING_OPERAND',
        detail: `One or more SDI operands (sdi, sdi_individual_component, sdi_institution_component) are null/missing for ${name}.`,
      });
    }

    // 2. Spatial 3D terrestrial surface and principal habitat 100% share closure invariants.
    if (datasetSpatialCanonEligible && isObj(rec.spatial_3d_canon) && isCanonLabel(rec.spatial_3d_canon.status)) {
      const sp = rec.spatial_3d_canon;
      if (isObj(sp.land_surface_pct)) {
        const loc = `${coll}[${name}].spatial_3d_canon.land_surface_pct`;
        const entries = SURFACES.map((s) => {
          const val = (sp.land_surface_pct as Json)[s.key];
          return { key: s.key, val: typeof val === 'number' && Number.isFinite(val) ? val : null };
        });
        // Never coerce null/missing share components to zero; evaluate closure only when all 4 classes are assigned.
        if (entries.every((e) => e.val !== null)) {
          const sum = entries.reduce((a, e) => a + (e.val as number), 0);
          if (Math.abs(sum - 100) > SHARE_TOLERANCE) {
            evaluationsOut?.push({
              rule_id: `nccm-spatial-surface-sum:${entityId}`,
              side: 'production',
              entity_id: entityId,
              path: datasetPath,
              locator: loc,
              status: 'EXECUTED_FAIL',
              detail: `sum=${sum}%, expected=100%`,
            });
            out.push({
              key: `nccm-spatial-surface-sum:${entityId}`,
              category: 'GEOGRAPHICAL_INCONSISTENCY',
              classification: 'VERIFIED_CONTRADICTION',
              severity: 'HIGH',
              title: `Spatial 3D terrestrial surface shares for ${name} sum to ${Number(sum.toFixed(4))}%, expected 100%`,
              affected_entities: resolveAffectedEntity(entityId, entities, stats),
              passages: entries.map((e) => jsonExactPassage(`${loc}.${e.key}`, e.val, '%')),
              conflict_hypothesis: `Rule Σ land_surface_pct = 100% (±${SHARE_TOLERANCE}): ${entries.map((e) => `${e.key}=${e.val}%`).join(' + ')} = ${sum}%.`,
              storytelling_context: 'Deterministic terrestrial land-area composition invariant with all 4 operand shares cited.',
              review_guidance: `Reconcile land_surface_pct shares for ${name} so they sum to 100%.`,
              is_defect: true,
              evidence_mode: 'SINGLE_RECORD_INVARIANT',
            });
          } else {
            evaluationsOut?.push({
              rule_id: `nccm-spatial-surface-sum:${entityId}`,
              side: 'production',
              entity_id: entityId,
              path: datasetPath,
              locator: loc,
              status: 'EXECUTED_PASS',
              detail: `sum=${sum}% (closed to 100%)`,
            });
          }
        } else {
          evaluationsOut?.push({
            rule_id: `nccm-spatial-surface-sum:${entityId}`,
            side: 'production',
            entity_id: entityId,
            path: datasetPath,
            locator: loc,
            status: 'MISSING_OPERAND',
            detail: `Incomplete land_surface_pct operands for ${name}.`,
          });
        }
      }
      if (isObj(sp.principal_habitat_pct)) {
        const loc = `${coll}[${name}].spatial_3d_canon.principal_habitat_pct`;
        const entries = HABITATS.map((h) => {
          const val = (sp.principal_habitat_pct as Json)[h.key];
          return { key: h.key, val: typeof val === 'number' && Number.isFinite(val) ? val : null };
        });
        // Never coerce null/missing habitat share components to zero.
        if (entries.every((e) => e.val !== null)) {
          const sum = entries.reduce((a, e) => a + (e.val as number), 0);
          if (Math.abs(sum - 100) > SHARE_TOLERANCE) {
            evaluationsOut?.push({
              rule_id: `nccm-spatial-habitat-sum:${entityId}`,
              side: 'production',
              entity_id: entityId,
              path: datasetPath,
              locator: loc,
              status: 'EXECUTED_FAIL',
              detail: `sum=${sum}%, expected=100%`,
            });
            out.push({
              key: `nccm-spatial-habitat-sum:${entityId}`,
              category: 'GEOGRAPHICAL_INCONSISTENCY',
              classification: 'VERIFIED_CONTRADICTION',
              severity: 'HIGH',
              title: `Spatial 3D principal habitat shares for ${name} sum to ${Number(sum.toFixed(4))}%, expected 100%`,
              affected_entities: resolveAffectedEntity(entityId, entities, stats),
              passages: entries.map((e) => jsonExactPassage(`${loc}.${e.key}`, e.val, '%')),
              conflict_hypothesis: `Rule Σ principal_habitat_pct = 100% (±${SHARE_TOLERANCE}): ${entries.map((e) => `${e.key}=${e.val}%`).join(' + ')} = ${sum}%.`,
              storytelling_context: 'Deterministic unique-resident habitat composition invariant with all 4 operand shares cited.',
              review_guidance: `Reconcile principal_habitat_pct shares for ${name} so they sum to 100%.`,
              is_defect: true,
              evidence_mode: 'SINGLE_RECORD_INVARIANT',
            });
          } else {
            evaluationsOut?.push({
              rule_id: `nccm-spatial-habitat-sum:${entityId}`,
              side: 'production',
              entity_id: entityId,
              path: datasetPath,
              locator: loc,
              status: 'EXECUTED_PASS',
              detail: `sum=${sum}% (closed to 100%)`,
            });
          }
        } else {
          evaluationsOut?.push({
            rule_id: `nccm-spatial-habitat-sum:${entityId}`,
            side: 'production',
            entity_id: entityId,
            path: datasetPath,
            locator: loc,
            status: 'MISSING_OPERAND',
            detail: `Incomplete principal_habitat_pct operands for ${name}.`,
          });
        }
      }
    }
  }

  // 3. Planetary terrestrial land area envelope accounting (strictly assigned canonical records; null/unassigned excluded, never treated as zero).
  const planet = isObj(doc.planet) ? doc.planet : null;
  if (
    svc && datasetSpatialCanonEligible && planet
    && typeof svc.terrestrial_known_area_million_km2 === 'number' && Number.isFinite(svc.terrestrial_known_area_million_km2)
    && typeof svc.unallocated_terrestrial_envelope_million_km2 === 'number' && Number.isFinite(svc.unallocated_terrestrial_envelope_million_km2)
    && typeof planet.land_area_million_km2 === 'number' && Number.isFinite(planet.land_area_million_km2)
  ) {
    const canonicalCountries = allCountries.filter((c) => c.canonicalEligible);
    const assignedCountries = canonicalCountries.filter((c) => typeof c.rec.land_area_million_km2 === 'number' && Number.isFinite(c.rec.land_area_million_km2));
    const unassignedCount = canonicalCountries.length - assignedCountries.length;
    const assignedSum = assignedCountries.reduce((s, c) => s + (c.rec.land_area_million_km2 as number), 0);
    const areaFloatTol = 1e-9 * Math.max(1, Math.abs(svc.terrestrial_known_area_million_km2), Math.abs(assignedSum));
    if (assignedCountries.length > 0 && Math.abs(assignedSum - svc.terrestrial_known_area_million_km2) > areaFloatTol) {
      evaluationsOut?.push({
        rule_id: 'nccm-spatial-known-area-sum',
        side: 'production',
        entity_id: 'nar:world:asthortera',
        path: datasetPath,
        locator: 'spatial_volumetric_canon.terrestrial_known_area_million_km2',
        status: 'EXECUTED_FAIL',
        detail: `computed=${assignedSum}M km², stated=${svc.terrestrial_known_area_million_km2}M km²`,
      });
      out.push({
        key: 'nccm-spatial-known-area-sum',
        category: 'GEOGRAPHICAL_INCONSISTENCY',
        classification: 'VERIFIED_CONTRADICTION',
        severity: 'HIGH',
        title: `Assigned-only canonical national land areas (${assignedCountries.length} of ${canonicalCountries.length} assigned; ${unassignedCount} unassigned/null excluded) sum to ${assignedSum}M km², disagreeing with terrestrial_known_area_million_km2 (${svc.terrestrial_known_area_million_km2}M km²)`,
        affected_entities: resolveAffectedEntity('nar:world:asthortera', entities, stats),
        passages: [
          jsonExactPassage('spatial_volumetric_canon.terrestrial_known_area_million_km2', svc.terrestrial_known_area_million_km2, 'million km²'),
          ...assignedCountries.map((c) => jsonExactPassage(`${c.coll}[${c.name}].land_area_million_km2`, c.rec.land_area_million_km2, 'million km²')),
        ],
        conflict_hypothesis: `Rule Σ land_area_million_km2 (assigned canonical nations only; ${assignedCountries.length} assigned, ${unassignedCount} null/unassigned excluded and not treated as zero) = spatial_volumetric_canon.terrestrial_known_area_million_km2: computed sum ${assignedSum}M km² vs stated ${svc.terrestrial_known_area_million_km2}M km².`,
        storytelling_context: 'Deterministic assigned-only planetary terrestrial land accounting invariant with every contributing nation operand cited.',
        review_guidance: 'Reconcile assigned national land areas and spatial_volumetric_canon.terrestrial_known_area_million_km2.',
        is_defect: true,
        evidence_mode: 'SINGLE_RECORD_INVARIANT',
      });
    } else if (assignedCountries.length > 0) {
      evaluationsOut?.push({
        rule_id: 'nccm-spatial-known-area-sum',
        side: 'production',
        entity_id: 'nar:world:asthortera',
        path: datasetPath,
        locator: 'spatial_volumetric_canon.terrestrial_known_area_million_km2',
        status: 'EXECUTED_PASS',
        detail: `computed=${assignedSum}M km² matches stated=${svc.terrestrial_known_area_million_km2}M km²`,
      });
    }
    const envTotal = svc.terrestrial_known_area_million_km2 + svc.unallocated_terrestrial_envelope_million_km2;
    const envFloatTol = 1e-9 * Math.max(1, Math.abs(planet.land_area_million_km2), Math.abs(envTotal));
    if (Math.abs(envTotal - planet.land_area_million_km2) > envFloatTol) {
      evaluationsOut?.push({
        rule_id: 'nccm-spatial-envelope-sum',
        side: 'production',
        entity_id: 'nar:world:asthortera',
        path: datasetPath,
        locator: 'planet.land_area_million_km2',
        status: 'EXECUTED_FAIL',
        detail: `envelope=${envTotal}M km², planet=${planet.land_area_million_km2}M km²`,
      });
      out.push({
        key: 'nccm-spatial-envelope-sum',
        category: 'GEOGRAPHICAL_INCONSISTENCY',
        classification: 'VERIFIED_CONTRADICTION',
        severity: 'HIGH',
        title: `Terrestrial land envelope (${svc.terrestrial_known_area_million_km2} + ${svc.unallocated_terrestrial_envelope_million_km2} = ${envTotal}M km²) disagrees with planet.land_area_million_km2 (${planet.land_area_million_km2}M km²)`,
        affected_entities: resolveAffectedEntity('nar:world:asthortera', entities, stats),
        passages: [
          jsonExactPassage('spatial_volumetric_canon.terrestrial_known_area_million_km2', svc.terrestrial_known_area_million_km2, 'million km²'),
          jsonExactPassage('spatial_volumetric_canon.unallocated_terrestrial_envelope_million_km2', svc.unallocated_terrestrial_envelope_million_km2, 'million km²'),
          jsonExactPassage('planet.land_area_million_km2', planet.land_area_million_km2, 'million km²'),
        ],
        conflict_hypothesis: `Rule terrestrial_known_area_million_km2 (${svc.terrestrial_known_area_million_km2}M km²) + unallocated_terrestrial_envelope_million_km2 (${svc.unallocated_terrestrial_envelope_million_km2}M km²) = planet.land_area_million_km2 (${planet.land_area_million_km2}M km²): computed sum ${envTotal}M km² disagrees.`,
        storytelling_context: 'Deterministic planetary terrestrial area closure invariant with all three operands cited.',
        review_guidance: 'Reconcile spatial_volumetric_canon terrestrial envelope against planet.land_area_million_km2.',
        is_defect: true,
        evidence_mode: 'SINGLE_RECORD_INVARIANT',
      });
    } else {
      evaluationsOut?.push({
        rule_id: 'nccm-spatial-envelope-sum',
        side: 'production',
        entity_id: 'nar:world:asthortera',
        path: datasetPath,
        locator: 'planet.land_area_million_km2',
        status: 'EXECUTED_PASS',
        detail: `envelope=${envTotal}M km² matches planet=${planet.land_area_million_km2}M km²`,
      });
    }
  } else {
    evaluationsOut?.push({
      rule_id: 'nccm-spatial-known-area-sum',
      side: 'production',
      entity_id: 'nar:world:asthortera',
      path: datasetPath,
      locator: 'spatial_volumetric_canon.terrestrial_known_area_million_km2',
      status: 'MISSING_OPERAND',
      detail: 'spatial_volumetric_canon.terrestrial_known_area_million_km2 or planet operands absent or non-canonical.',
    });
    evaluationsOut?.push({
      rule_id: 'nccm-spatial-envelope-sum',
      side: 'production',
      entity_id: 'nar:world:asthortera',
      path: datasetPath,
      locator: 'planet.land_area_million_km2',
      status: 'MISSING_OPERAND',
      detail: 'spatial_volumetric_canon or planet.land_area_million_km2 operands absent or non-canonical.',
    });
  }

  return out;
}

const RVD_FOUNDATION_RE = /Reltronland \((\d{1,5}) BAC; [^)]+\) and Depcutland \((\d{1,5}) BAC; [^)]+\) were independent before the (\d{1,5}) BAC Depeisit Economic Crisis\./;

/** Extract sovereign foundation years stated in reltronland-vs-depcutland.md. */
function extractBilateralFoundationFacts(
  snapshot: SourceSnapshot,
  lines: string[],
  blobSha: string,
): ComparableFact[] {
  const facts: ComparableFact[] = [];
  for (let i = 0; i < lines.length; i++) {
    const text = plainText(lines[i]!);
    const m = RVD_FOUNDATION_RE.exec(text);
    if (!m) continue;
    const lineNo = i + 1;
    const quote = m[0];
    const entries: Array<[string, string, number]> = [
      ['country:reltronland', 'Reltronland', Number(m[1])],
      ['country:depcutland', 'Depcutland', Number(m[2])],
    ];
    for (const [entity_id, entity_label, year] of entries) {
      facts.push({
        entity_id, entity_label, predicate: 'sovereign_foundation_year',
        value: { type: 'integer_bac', value: year }, unit: 'BAC', scope: 'sovereign_foundation',
        temporal_ref: 'SOVEREIGN_FOUNDATION', calendar: 'BAC',
        canon_status: snapshot.identity.side === 'remodeling' ? 'PROPOSED' : 'CANON_OBSERVED',
        narrative_framing: 'AUTHORITATIVE',
        source_side: snapshot.identity.side, repository: snapshot.identity.repository,
        commit_sha: snapshot.identity.commit_sha, path: RVD_DOC_PATH, blob_sha: blobSha,
        line: lineNo, locator: `${RVD_DOC_PATH}#L${lineNo}`, quote, rule_id: 'FACT-RVD-FOUNDATION',
      });
    }
    break;
  }
  return facts;
}

function categoryForPredicate(predicate: FactPredicate): NarrativeAuditCategory {
  switch (predicate) {
    case 'sovereign_foundation_year':
    case 'event_date_bac':
    case 'predecessor_institutional_formation':
    case 'event_commencement':
    case 'event_conclusion':
    case 'event_interval':
    case 'treaty_signing_date':
    case 'treaty_ratification_date':
    case 'treaty_effective_date':
    case 'institution_establishment':
    case 'institution_dissolution':
    case 'institution_succession':
    case 'era_boundary':
      return 'CHRONOLOGICAL_CONTRADICTION';
    case 'temporal_prerequisite':
      return 'IMPOSSIBLE_EVENT_ORDERING';
    case 'national_land_area':
    case 'terrestrial_surface_share':
    case 'principal_habitat_share':
    case 'spatial_volume':
      return 'GEOGRAPHICAL_INCONSISTENCY';
    case 'source_document_reference':
      return 'NARRATIVE_DEPENDENCY_CONFLICT';
    case 'entity_explicit_alias':
    case 'entity_historical_name':
    case 'entity_aspect_link':
    case 'character_family_lineage':
      return 'ENTITY_IDENTITY_MISMATCH';
    case 'entity_legal_standing':
    case 'law_applicability_rule':
      return 'INSTITUTIONAL_RULE_CONTRADICTION';
    case 'institutional_leadership_office':
    case 'institutional_authority_relation':
    case 'character_role_or_title':
    case 'character_affiliation':
      return 'RELATIONSHIP_INCONSISTENCY';
    case 'technology_capability_rule':
      return 'TECHNOLOGY_CAPABILITY_CONTRADICTION';
    default:
      return 'STATISTICAL_STORY_MISMATCH';
  }
}

function predicateLabel(predicate: FactPredicate): string {
  switch (predicate) {
    case 'sovereign_foundation_year': return 'sovereign foundation year';
    case 'event_date_bac': return 'historical event date';
    case 'predecessor_institutional_formation': return 'predecessor institutional formation date';
    case 'event_commencement': return 'historical event commencement date';
    case 'event_conclusion': return 'historical event conclusion date';
    case 'event_interval': return 'historical event interval';
    case 'treaty_signing_date': return 'treaty signing date';
    case 'treaty_ratification_date': return 'treaty ratification date';
    case 'treaty_effective_date': return 'treaty effective date';
    case 'institution_establishment': return 'institutional establishment date';
    case 'institution_dissolution': return 'institutional dissolution date';
    case 'institution_succession': return 'institutional succession date';
    case 'era_boundary': return 'historical era boundary';
    case 'temporal_prerequisite': return 'chronological prerequisite';
    case 'national_population': return 'Year 0 national population';
    case 'national_land_area': return 'national terrestrial land area';
    case 'source_document_reference': return 'declared source document';
    case 'gdp_annual': return 'annual nominal GDP';
    case 'gdp_per_capita': return 'GDP per resident';
    case 'gdp_planet_share': return 'share of planetary GDP';
    case 'sdi': return 'Sentient Development Index (SDI)';
    case 'income_gini': return 'income Gini coefficient';
    case 'real_gdp_growth': return 'Year 0 real GDP growth';
    case 'population_growth_rate': return 'annual population growth rate';
    case 'fertility_tfr': return 'total fertility rate (TFR)';
    case 'mortality_metric': return 'mortality / life expectancy metric';
    case 'primary_ancestry_share': return 'primary ancestry share';
    case 'terrestrial_surface_share': return 'terrestrial surface footprint share';
    case 'principal_habitat_share': return 'principal home habitat share';
    case 'spatial_volume': return 'spatial volume (km³)';
    case 'entity_explicit_alias': return 'explicit documented alias';
    case 'entity_historical_name': return 'historical entity name';
    case 'entity_aspect_link': return 'multi-aspect dossier link';
    case 'entity_legal_standing': return 'entity legal standing';
    case 'institutional_leadership_office': return 'institutional officeholder';
    case 'institutional_authority_relation': return 'institutional authority relationship';
    case 'law_applicability_rule': return 'law jurisdiction / applicability rule';
    case 'technology_capability_rule': return 'technology capability / usage rule';
    case 'character_role_or_title': return 'character role or title';
    case 'character_family_lineage': return 'character family lineage';
    case 'character_affiliation': return 'character affiliation or residence';
  }
}

function resolveAffectedEntity(entityId: string, entities: readonly NarrativeEntity[], stats: StatisticsDataset): string[] {
  if (entityId.startsWith('country:')) {
    const nar = `nar:nation:${entityId.replace(/^country:/, '')}`;
    if (entities.some((e) => e.id === nar)) return [nar];
    if (stats.entities.some((e) => e.id === entityId)) return [entityId];
  }
  if (entityId.startsWith('event:')) {
    const nar = `nar:event:evt-${entityId.replace(/^event:/, '')}`;
    if (entities.some((e) => e.id === nar)) return [nar];
  }
  if (entities.some((e) => e.id === entityId)) return [entityId];
  if (stats.entities.some((e) => e.id === entityId)) return [entityId];
  return entities.some((e) => e.id === 'nar:world:asthortera') ? ['nar:world:asthortera'] : [];
}

/**
 * Run generalized cross-document fact consistency checks over the pinned production snapshot
 * (and optional remodeling snapshot for non-defect proposal separation).
 */
export async function runFactConsistencyAudit(input: {
  production: SourceSnapshot;
  remodeling?: SourceSnapshot | null;
  stats: StatisticsDataset;
  entities: readonly NarrativeEntity[];
  relationships?: readonly NarrativeRelationship[];
}): Promise<FactConsistencyAuditOutput> {
  const { production, stats, entities } = input;
  const datasetPath = stats.dataset_path || NCCM_DATASET_PATH;
  const facts: ComparableFact[] = [];
  const findings: Array<Omit<NarrativeAuditFinding, 'id'> & { key: string }> = [];
  const missingDocs: string[] = [];
  const extractionFailures: FactExtractionIssue[] = [];
  const invariantsEvaluated: InvariantEvaluationRecord[] = [];
  const ruleExecutions: RuleExecutionRecord[] = [];
  const countryCollections = new Map<string, 'countries_14' | 'countries_5'>();
  const eligibleDocs = new Set<string>();
  const inspectedDocs = new Set<string>();
  const temporalEligibleDocs = new Set<string>();
  const temporalInspectedDocs = new Set<string>();
  const continuityEligibleDocs = new Set<string>();
  const continuityInspectedDocs = new Set<string>();

  // 1. Structured NCCM JSON anchors from production snapshot (and remodeling as PROPOSED for non-defect comparison).
  const prodNccmEntry = production.entries.get(datasetPath);
  if (prodNccmEntry) eligibleDocs.add(`production:${datasetPath}`);
  const prodNccmParsed = prodNccmEntry ? await readJsonBlob(production, datasetPath) : { ok: false as const };
  if (prodNccmEntry && prodNccmParsed.ok && isObj(prodNccmParsed.value)) {
    inspectedDocs.add(`production:${datasetPath}`);
    const extracted = extractNccmFacts(production, datasetPath, prodNccmParsed.value, prodNccmEntry.sha);
    facts.push(...extracted.facts);
    for (const [k, v] of extracted.countryCollections) countryCollections.set(k, v);
    const invBefore = invariantsEvaluated.length;
    findings.push(...runComplementaryNccmInvariants(production, datasetPath, prodNccmParsed.value, prodNccmEntry.sha, entities, stats, invariantsEvaluated));
    ruleExecutions.push({
      rule_id: 'extractor:nccm-json-production',
      family: 'nccm_structured_json',
      status: 'EXECUTED',
      facts_extracted: extracted.facts.length,
      checks_evaluated: invariantsEvaluated.length - invBefore,
      reason: null,
    });
  } else {
    ruleExecutions.push({
      rule_id: 'extractor:nccm-json-production',
      family: 'nccm_structured_json',
      status: prodNccmEntry ? 'FAILED' : 'SKIPPED',
      facts_extracted: 0,
      checks_evaluated: 0,
      reason: prodNccmEntry ? `Failed to parse production ${datasetPath}` : `Production ${datasetPath} absent`,
    });
  }
  if (input.remodeling) {
    const remodNccmEntry = input.remodeling.entries.get(datasetPath);
    if (remodNccmEntry) eligibleDocs.add(`remodeling:${datasetPath}`);
    const remodNccmParsed = remodNccmEntry ? await readJsonBlob(input.remodeling, datasetPath) : { ok: false as const };
    if (remodNccmEntry && remodNccmParsed.ok && isObj(remodNccmParsed.value)) {
      inspectedDocs.add(`remodeling:${datasetPath}`);
      facts.push(...extractNccmFacts(input.remodeling, datasetPath, remodNccmParsed.value, remodNccmEntry.sha).facts);
    }
  }

  // 2. Generalized country profile Markdown extraction for every country in stats.entities.
  for (const ent of stats.entities) {
    if (ent.kind !== 'country' || !ent.source_document) continue;
    eligibleDocs.add(`production:${ent.source_document}`);
    const entry = production.entries.get(ent.source_document);
    if (!entry || entry.type !== 'blob') {
      missingDocs.push(ent.source_document);
      const coll = countryCollections.get(ent.id) ?? (ent.cohort === 'DEVELOPMENT_5' ? 'countries_5' : 'countries_14');
      const locator = `${coll}[${ent.name}].source`;
      if (stats.production) {
        findings.push({
          key: `missing-source-doc:${ent.id}:${ent.source_document}`,
          category: 'NARRATIVE_DEPENDENCY_CONFLICT',
          classification: 'POTENTIAL_INCONSISTENCY',
          severity: 'MEDIUM',
          title: `Declared source document "${ent.source_document}" for ${ent.name} is absent from production tree`,
          affected_entities: resolveAffectedEntity(ent.id, entities, stats),
          passages: [{
            side: 'production',
            repository: production.identity.repository,
            commit_sha: production.identity.commit_sha,
            path: datasetPath,
            blob_sha: stats.production.blob_sha,
            line: null,
            locator,
            quote: `${locator} = "${ent.source_document}"`,
            verification_mode: 'EXACT_VALUE',
          }],
          conflict_hypothesis: `Entity ${ent.name} cites ${ent.source_document} as its canonical profile document, but that path was not found in the pinned production snapshot.`,
          storytelling_context: 'Broken source-reference integrity defect (not an objective narrative contradiction): provenance traversal from the structured record to the profile document cannot complete.',
          review_guidance: 'Restore the referenced markdown path or update the source pointer in the dataset.',
          is_defect: true,
        });
      }
      continue;
    }
    const lines = await readLines(production, ent.source_document);
    if (!lines) continue;
    inspectedDocs.add(`production:${ent.source_document}`);
    const prof = extractCountryProfileFacts(production, { id: ent.id, name: ent.name, source_document: ent.source_document }, lines, entry.sha);
    facts.push(...prof.facts);
    extractionFailures.push(...prof.failures);
    invariantsEvaluated.push(...prof.evaluations);
    const docPath = ent.source_document;
    for (const inv of prof.invariants) {
      const opPassages = (inv.operands.length > 0 ? inv.operands : [{ line: inv.line, quote: inv.quote }]).map((op) => ({
        side: 'production' as const,
        repository: production.identity.repository,
        commit_sha: production.identity.commit_sha,
        path: docPath,
        blob_sha: entry.sha,
        line: op.line,
        locator: `${docPath}#L${op.line}`,
        quote: op.quote,
      }));
      findings.push({
        key: inv.key,
        category: inv.category,
        classification: 'VERIFIED_CONTRADICTION',
        severity: 'HIGH',
        title: inv.title,
        affected_entities: resolveAffectedEntity(ent.id, entities, stats),
        passages: opPassages,
        conflict_hypothesis: inv.hypothesis,
        storytelling_context: 'Deterministic within-document composition arithmetic invariant (strictly same-source, all input operands cited, never mixed with remodeling).',
        review_guidance: inv.guidance,
        is_defect: true,
        evidence_mode: 'SINGLE_RECORD_INVARIANT',
      });
    }
  }

  // 2b. Verify non-country structured source-document references declared in production NCCM (e.g. provenance.*).
  // Never evaluate remodeling-only dataset pointers against the production tree.
  for (const refFact of facts.filter((f) => f.source_side === 'production' && f.predicate === 'source_document_reference' && f.rule_id === 'FACT-NCCM-PROVENANCE-SOURCE' && f.value.type === 'path')) {
    const targetPath = (refFact.value as { type: 'path'; value: string }).value;
    if (!production.entries.has(targetPath)) {
      missingDocs.push(targetPath);
      findings.push({
        key: `missing-source-doc:${refFact.locator}:${targetPath}`,
        category: 'NARRATIVE_DEPENDENCY_CONFLICT',
        classification: 'POTENTIAL_INCONSISTENCY',
        severity: 'MEDIUM',
        title: `Declared provenance reference "${targetPath}" (${refFact.locator}) is absent from production tree`,
        affected_entities: resolveAffectedEntity(refFact.entity_id, entities, stats),
        passages: [passageFromFact(refFact)],
        conflict_hypothesis: `${datasetPath} (${refFact.locator}) references "${targetPath}", which does not exist in the pinned production snapshot.`,
        storytelling_context: 'Broken structured reference integrity defect (distinct from an objective lore contradiction).',
        review_guidance: 'Restore the referenced provenance artifact or correct the dataset reference path.',
        is_defect: true,
      });
    }
  }

  // 3. Historical timeline document extraction (foundation table + related_events headings).
  const relatedEventKeys = new Set(
    facts.filter((f) => f.rule_id === 'FACT-NCCM-RELATED-EVENT').map((f) => f.locator.replace(/^historical_foundations\.related_events\./, '')),
  );
  const tlEntry = production.entries.get(TIMELINE_DOC_PATH);
  if (tlEntry && tlEntry.type === 'blob') {
    eligibleDocs.add(`production:${TIMELINE_DOC_PATH}`);
    const tlLines = await readLines(production, TIMELINE_DOC_PATH);
    if (tlLines) {
      inspectedDocs.add(`production:${TIMELINE_DOC_PATH}`);
      const tl = extractTimelineDocumentFacts(production, stats, tlLines, tlEntry.sha, relatedEventKeys);
      facts.push(...tl.facts);
      for (const inv of tl.invertedHeadings) {
        findings.push({
          key: `timeline-inverted-heading:${TIMELINE_DOC_PATH}:${inv.start}:${inv.end}:${slug(inv.quote).slice(0, 32)}`,
          category: 'CHRONOLOGICAL_CONTRADICTION',
          classification: 'VERIFIED_CONTRADICTION',
          severity: 'HIGH',
          title: `Inverted BAC interval heading in ${TIMELINE_DOC_PATH}: ${inv.start}–${inv.end} BAC`,
          affected_entities: resolveAffectedEntity('nar:world:asthortera', entities, stats),
          passages: [{
            side: 'production',
            repository: production.identity.repository,
            commit_sha: production.identity.commit_sha,
            path: TIMELINE_DOC_PATH,
            blob_sha: tlEntry.sha,
            line: inv.line,
            locator: `${TIMELINE_DOC_PATH}#L${inv.line}`,
            quote: inv.quote,
          }],
          conflict_hypothesis: `In the BAC countdown calendar, start year (${inv.start} BAC) must be greater than or equal to end year (${inv.end} BAC).`,
          storytelling_context: 'Deterministic calendar arithmetic rule; not a narrative perspective choice.',
          review_guidance: 'Correct the BAC interval ordering in the timeline heading.',
          is_defect: true,
          evidence_mode: 'SINGLE_RECORD_INVARIANT',
        });
      }
    }
  }

  // 4. SDI report 19-country + residual-18 table extraction (Population, SDI, TFR, Year 0 real GDP growth).
  const sdiEntry = production.entries.get(SDI_REPORT_PATH);
  if (sdiEntry && sdiEntry.type === 'blob') {
    eligibleDocs.add(`production:${SDI_REPORT_PATH}`);
    const sdiLines = await readLines(production, SDI_REPORT_PATH);
    if (sdiLines) {
      inspectedDocs.add(`production:${SDI_REPORT_PATH}`);
      facts.push(...extractStatisticsTableFacts(production, stats, sdiLines, sdiEntry.sha));
    }
  }

  // 5. Bilateral dossier foundation years (Reltronland & Depcutland).
  const rvdEntry = production.entries.get(RVD_DOC_PATH);
  if (rvdEntry && rvdEntry.type === 'blob') {
    eligibleDocs.add(`production:${RVD_DOC_PATH}`);
    const rvdLines = await readLines(production, RVD_DOC_PATH);
    if (rvdLines) {
      inspectedDocs.add(`production:${RVD_DOC_PATH}`);
      facts.push(...extractBilateralFoundationFacts(production, rvdLines, rvdEntry.sha));
    }
  }

  // 5b. Planetary concordance documents (`NCCM_V65_PLANETARY_CROSSDOC` deterministic blocks).
  for (const concPath of PLANETARY_CONCORDANCE_PATHS) {
    const concEntry = production.entries.get(concPath);
    if (concEntry && concEntry.type === 'blob') {
      eligibleDocs.add(`production:${concPath}`);
      const concLines = await readLines(production, concPath);
      if (concLines) {
        inspectedDocs.add(`production:${concPath}`);
        facts.push(...extractPlanetaryConcordanceFacts(production, stats, concPath, concLines, concEntry.sha));
      }
    }
  }

  // 5c. Sentient population reference planetary primary ancestry list.
  const spopEntry = production.entries.get(SENTIENT_POP_PATH);
  if (spopEntry && spopEntry.type === 'blob') {
    eligibleDocs.add(`production:${SENTIENT_POP_PATH}`);
    const spopLines = await readLines(production, SENTIENT_POP_PATH);
    if (spopLines) {
      inspectedDocs.add(`production:${SENTIENT_POP_PATH}`);
      facts.push(...extractSentientPopulationFacts(production, spopLines, spopEntry.sha));
    }
  }

  // 5d. Phase D.3 historical chronology extraction (timeline epochs, wars, treaties, institutions, prerequisites)
  // across production and optional remodeling snapshots. Deduplicate facts citing identical (side, path, locator, entity, predicate, scope).
  const existingFactSlots = new Set(facts.map((f) => `${f.source_side}|${f.path}|${f.locator}|${f.entity_id}|${f.predicate}|${f.scope}`));
  const addChronology = (res: { facts: ComparableFact[]; eligibleDocs: string[]; inspectedDocs: string[] }) => {
    for (const d of res.eligibleDocs) { eligibleDocs.add(d); temporalEligibleDocs.add(d); }
    for (const d of res.inspectedDocs) { inspectedDocs.add(d); temporalInspectedDocs.add(d); }
    for (const f of res.facts) {
      const slot = `${f.source_side}|${f.path}|${f.locator}|${f.entity_id}|${f.predicate}|${f.scope}`;
      if (existingFactSlots.has(slot)) continue;
      existingFactSlots.add(slot);
      facts.push(f);
    }
  };
  addChronology(await extractChronologyFacts(production, stats));
  if (input.remodeling) {
    addChronology(await extractChronologyFacts(input.remodeling, stats));
  }
  // 5e. Phase D.3 relational chronology checks (inverted intervals, treaty sequence, before/after prerequisites,
  // strict temporal ordering cycles, and institutional establishment/dissolution boundaries).
  // Filter out duplicate inverted-heading findings already emitted by step 3 for TIMELINE_DOC_PATH.
  const existingInvKeys = new Set(findings.filter((f) => f.key.startsWith('timeline-inverted-heading:')).map((f) => f.passages[0]?.locator ?? ''));
  for (const cf of runChronologicalIntegrityChecks({ facts, entities, stats })) {
    if (cf.key.startsWith('chrono-inverted-interval:') && existingInvKeys.has(cf.passages[0]?.locator ?? '')) continue;
    findings.push(cf);
  }

  // 5f. Phase D.4 entity identity, institutional, geopolitical, technology & character continuity extraction.
  const addContinuity = (res: { facts: ComparableFact[]; eligibleDocs: string[]; inspectedDocs: string[] }) => {
    for (const d of res.eligibleDocs) { eligibleDocs.add(d); continuityEligibleDocs.add(d); }
    for (const d of res.inspectedDocs) { inspectedDocs.add(d); continuityInspectedDocs.add(d); }
    for (const f of res.facts) {
      const slot = `${f.source_side}|${f.path}|${f.locator}|${f.entity_id}|${f.predicate}|${f.scope}`;
      if (existingFactSlots.has(slot)) continue;
      existingFactSlots.add(slot);
      facts.push(f);
    }
  };
  addContinuity(await extractContinuityFacts(production, stats, entities));
  if (input.remodeling) {
    addContinuity(await extractContinuityFacts(input.remodeling, stats, entities));
  }
  const identityRegistry = buildEntityIdentityRegistry({ entities, stats, identityFacts: facts });
  for (const cf of runContinuityIntegrityChecks({
    facts,
    registry: identityRegistry,
    entities,
    relationships: input.relationships ?? [],
    stats,
  })) {
    findings.push(cf);
  }

  // 6. Report extraction failures explicitly as INSUFFICIENT_EVIDENCE (never silently claim resolution).
  for (const fail of extractionFailures) {
    findings.push({
      key: `extraction-coverage:${fail.predicate}:${fail.entity_id}:${fail.path}:${fail.line ?? 0}`,
      category: categoryForPredicate(fail.predicate),
      classification: 'INSUFFICIENT_EVIDENCE',
      severity: 'LOW',
      title: `Extraction coverage incomplete for ${fail.entity_label} ${predicateLabel(fail.predicate)} in ${fail.path}`,
      affected_entities: resolveAffectedEntity(fail.entity_id, entities, stats),
      passages: [{
        side: 'production',
        repository: production.identity.repository,
        commit_sha: production.identity.commit_sha,
        path: fail.path,
        blob_sha: fail.blob_sha,
        line: fail.line,
        locator: fail.locator,
        quote: fail.quote,
      }],
      conflict_hypothesis: fail.reason,
      storytelling_context: 'Extraction coverage limitation: an unparseable or missing structured row cannot be treated as either a verified contradiction or a confirmed agreement/resolution.',
      review_guidance: 'Inspect the cited table row format so automated cross-document verification can parse it reliably.',
      is_defect: false,
    });
  }

  // 7. Group facts strictly by canonical (entity_id, predicate, categorySubkey) — NEVER by display name alone!
  // Category subkey keeps distinct composition classes (e.g. depeisit vs cistheta) separate while still
  // grouping cross-scope comparisons of the same category (e.g. primary_ancestry:depeisit vs biological_species:depeisit).
  const groupSubkey = (f: ComparableFact): string => {
    if (
      f.predicate === 'primary_ancestry_share'
      || f.predicate === 'terrestrial_surface_share'
      || f.predicate === 'principal_habitat_share'
      || f.predicate === 'spatial_volume'
    ) {
      const parts = f.scope.split(':');
      return parts.length >= 2 ? parts[1]! : '';
    }
    return '';
  };
  const grouped = new Map<string, ComparableFact[]>();
  for (const f of facts) {
    if (f.predicate === 'source_document_reference' || f.predicate === 'temporal_prerequisite') continue;
    const gk = `${f.entity_id}|${f.predicate}|${groupSubkey(f)}`;
    const list = grouped.get(gk) ?? [];
    list.push(f);
    grouped.set(gk, list);
  }

  const comparisons: FactComparisonResult[] = [];
  let agreements = 0;
  let exactAgreements = 0;
  let roundedAgreements = 0;
  let proposalComparisons = 0;
  let contradictions = 0;
  let potentialInconsistencies = 0;
  let incompatibleScopeOrUnits = 0;
  let historicalVariation = 0;
  let scenarioOrEstimate = 0;
  let insufficientEvidence = 0;
  let rvdFoundationConflict = false;

  // Predicates handled with exemption/exclusivity/capability pairing in runContinuityIntegrityChecks
  const specializedContinuityPredicates = new Set<FactPredicate>([
    'law_applicability_rule',
    'technology_capability_rule',
    'institutional_leadership_office',
    'entity_explicit_alias',
    'entity_historical_name',
    'entity_aspect_link',
  ]);

  const sortedGroupKeys = [...grouped.keys()].sort(codeUnitCompare);
  for (const gk of sortedGroupKeys) {
    const group = grouped.get(gk)!.sort((x, y) => codeUnitCompare(`${x.path}|${x.locator}`, `${y.path}|${y.locator}`));
    for (let i = 0; i < group.length; i++) {
      for (let j = i + 1; j < group.length; j++) {
        const res = compareComparableFacts(group[i]!, group[j]!, { registry: identityRegistry });
        comparisons.push(res);
        if (res.outcome === 'COMPATIBLE_AGREEMENT') {
          agreements++;
          if (
            res.tolerance_basis === 'DISPLAY_ROUNDING'
            || res.tolerance_basis === 'SOURCE_CONTRACT_TOLERANCE'
            || res.tolerance_basis === 'APPROXIMATE_TEMPORAL_ENVELOPE'
          ) roundedAgreements++;
          else exactAgreements++;
          continue;
        }
        if (res.outcome === 'REMODELING_PROPOSAL') { proposalComparisons++; continue; }
        if (res.outcome === 'INCOMPATIBLE_SCOPE' || res.outcome === 'INCOMPATIBLE_UNIT' || res.outcome === 'INCOMPATIBLE_MEASUREMENT') { incompatibleScopeOrUnits++; continue; }
        if (res.outcome === 'HISTORICAL_VARIATION' || res.outcome === 'HISTORICAL_SUPERSEDED') { historicalVariation++; continue; }
        if (res.outcome === 'SCENARIO_OR_ESTIMATE') { scenarioOrEstimate++; continue; }
        if (res.outcome === 'INSUFFICIENT_EVIDENCE' || res.outcome === 'INTENTIONAL_AMBIGUITY' || res.outcome === 'UNRELIABLE_NARRATION') { insufficientEvidence++; continue; }
        if (res.outcome !== 'VERIFIED_CONTRADICTION' && res.outcome !== 'POTENTIAL_INCONSISTENCY') continue;
        if (specializedContinuityPredicates.has(res.a.predicate)) continue;

        const [first, second] = codeUnitCompare(`${res.a.path}|${res.a.locator}`, `${res.b.path}|${res.b.locator}`) <= 0
          ? [res.a, res.b]
          : [res.b, res.a];
        if (res.a.predicate === 'sovereign_foundation_year' && (first.path === RVD_DOC_PATH || second.path === RVD_DOC_PATH)) {
          rvdFoundationConflict = true;
        }

        const isVerified = res.outcome === 'VERIFIED_CONTRADICTION';
        if (isVerified) contradictions++;
        else potentialInconsistencies++;
        const classification: NarrativeFindingClassification = isVerified ? 'VERIFIED_CONTRADICTION' : 'POTENTIAL_INCONSISTENCY';
        const category = categoryForPredicate(first.predicate);
        // Stable semantic discriminator: separates materially distinct conflicts in the same document pair
        // using normalized scope and canonical claim tokens without line numbers, timestamps, or blob SHAs.
        const claimTokens = [canonicalClaimToken(first), canonicalClaimToken(second)].sort(codeUnitCompare);
        const key = `fact-conflict:${first.predicate}:${first.entity_id}:${first.scope}:${first.temporal_ref}:${claimTokens[0]}|${claimTokens[1]}`;

        findings.push({
          key,
          category,
          classification,
          severity: isVerified ? 'HIGH' : 'MEDIUM',
          title: `Conflicting ${predicateLabel(first.predicate)} for ${first.entity_label}: ${formatFactValue(first)} (${first.path}) vs ${formatFactValue(second)} (${second.path})`,
          affected_entities: resolveAffectedEntity(first.entity_id, entities, stats),
          passages: [passageFromFact(first), passageFromFact(second)],
          conflict_hypothesis: `${res.reason} Compared ${first.path} (${first.rule_id}: ${formatFactValue(first)}) against ${second.path} (${second.rule_id}: ${formatFactValue(second)}) for canonical entity ${first.entity_id} (scope=${first.scope}, period=${first.temporal_ref}).`,
          storytelling_context: isVerified
            ? 'Two authoritative production canon sources state incompatible values for the same scoped fact. Neither document is silently assumed to override the other.'
            : 'Potentially conflicting factual statements whose authority or framing requires creator review before treating as an objective canon defect.',
          review_guidance: `Verify the creator-intended ${predicateLabel(first.predicate)} for ${first.entity_label} and synchronize ${first.path} and ${second.path}.`,
          is_defect: isVerified,
          evidence_mode: 'CROSS_CLAIM',
        });
      }
    }
  }

  const factsByPredicate: Record<string, number> = {};
  const assignedFactsByPredicate: Record<string, number> = {};
  const unknownFactsByPredicate: Record<string, number> = {};
  const temporalPredSet = new Set<string>(PHASE_D3_TEMPORAL_FAMILIES);
  const temporalByPrecision = { exact: 0, approximate: 0, bounded_range: 0, unknown: 0 };
  let extractedProductionFacts = 0;
  let extractedRemodelingFacts = 0;
  let extractedAssignedFacts = 0;
  let extractedUnknownFacts = 0;
  for (const f of facts) {
    factsByPredicate[f.predicate] = (factsByPredicate[f.predicate] ?? 0) + 1;
    const isUnknown = f.value.type === 'null_or_missing'
      || (f.value.type === 'temporal' && f.value.temporal.precision === 'UNKNOWN')
      || (f.value.type === 'categorical' && f.value.polarity === 'UNDISCLOSED');
    if (isUnknown) {
      extractedUnknownFacts++;
      unknownFactsByPredicate[f.predicate] = (unknownFactsByPredicate[f.predicate] ?? 0) + 1;
    } else {
      extractedAssignedFacts++;
      assignedFactsByPredicate[f.predicate] = (assignedFactsByPredicate[f.predicate] ?? 0) + 1;
    }
    if (temporalPredSet.has(f.predicate)) {
      if (isUnknown) temporalByPrecision.unknown++;
      else if (f.value.type === 'temporal') {
        if (f.value.temporal.precision === 'APPROXIMATE') temporalByPrecision.approximate++;
        else if (f.value.temporal.precision === 'BOUNDED_RANGE') temporalByPrecision.bounded_range++;
        else temporalByPrecision.exact++;
      } else {
        temporalByPrecision.exact++;
      }
    }
    if (f.source_side === 'production') extractedProductionFacts++;
    else extractedRemodelingFacts++;
  }

  const rels = input.relationships ?? [];
  const verifiedTemporalRels = rels.filter((r) => isVerifiedTemporalRelationship(r)).length;
  const declaredCausalRels = rels.filter((r) => isVerifiedCausalRelationship(r)).length;
  const candidateCausalRels = rels.filter((r) => isCandidateCausalRelationship(r)).length;
  const explicitSourceBackedRels = rels.filter((r) => r.verification === 'VERIFIED_SOURCE_GROUNDED' || r.verification === 'DECLARED_PROVENANCE').length;
  const candidateOnlyRels = rels.filter((r) => r.verification === 'CANDIDATE_HYPOTHESIS').length;

  // Identity resolution coverage (Section 15)
  let resolvedIdentities = 0;
  let ambiguousIdentities = 0;
  let unresolvedIdentities = 0;
  let explicitAliases = 0;
  let historicalNames = 0;
  let undisclosedLineages = 0;
  for (const rec of identityRegistry.records.values()) {
    explicitAliases += rec.explicit_aliases.length;
    historicalNames += rec.historical_names.length;
    if (rec.has_undisclosed_identity_or_lineage) undisclosedLineages++;
    const probe = resolveEntityIdentity(identityRegistry, rec.display_name, {
      includeProposed: rec.authority === 'REMODELING_PROPOSED' || rec.authority === 'PROVISIONAL_OR_HYPOTHETICAL',
      includeArchived: rec.authority === 'ARCHIVED_SUPERSEDED',
    });
    if (probe.status === 'RESOLVED') resolvedIdentities++;
    else if (probe.status === 'AMBIGUOUS') ambiguousIdentities++;
    else unresolvedIdentities++;
  }

  const countCorpusDocs = (snap: SourceSnapshot | null | undefined): number => {
    if (!snap) return 0;
    let count = 0;
    for (const [p, e] of snap.entries) {
      if (e.type !== 'blob') continue;
      if ((p.startsWith('content/') && p.endsWith('.md')) || (p.startsWith('data/') && p.endsWith('.json'))) count++;
    }
    return count;
  };
  const totalCorpusDocuments = countCorpusDocs(production) + countCorpusDocs(input.remodeling);
  const populatedFactFamilies = PHASE_D4_FACT_FAMILIES.filter((p) => (factsByPredicate[p] ?? 0) > 0);
  const populatedAssignedFactFamilies = PHASE_D4_FACT_FAMILIES.filter((p) => (assignedFactsByPredicate[p] ?? 0) > 0);

  // Record truthful extractor/comparison rule execution telemetry (including rules that executed
  // cleanly with 0 extracted facts vs skipped/not-applicable rules).
  ruleExecutions.push(
    {
      rule_id: 'extractor:country-profile-markdown',
      family: 'country_profiles',
      status: stats.entities.some((e) => e.kind === 'country' && e.source_document) ? 'EXECUTED' : 'NOT_APPLICABLE',
      facts_extracted: facts.filter((f) => f.rule_id.startsWith('FACT-PROFILE-')).length,
      checks_evaluated: stats.entities.filter((e) => e.kind === 'country' && e.source_document).length,
      reason: stats.entities.some((e) => e.kind === 'country' && e.source_document) ? null : 'No country entities declared source_document',
    },
    {
      rule_id: 'extractor:timeline-markdown',
      family: 'chronology',
      status: production.entries.has(TIMELINE_DOC_PATH) ? 'EXECUTED' : 'SKIPPED',
      facts_extracted: facts.filter((f) => f.path === TIMELINE_DOC_PATH).length,
      checks_evaluated: production.entries.has(TIMELINE_DOC_PATH) ? 1 : 0,
      reason: production.entries.has(TIMELINE_DOC_PATH) ? null : `${TIMELINE_DOC_PATH} absent`,
    },
    {
      rule_id: 'extractor:sdi-rankings-report',
      family: 'sdi_rankings',
      status: production.entries.has(SDI_REPORT_PATH) ? 'EXECUTED' : 'SKIPPED',
      facts_extracted: facts.filter((f) => f.path === SDI_REPORT_PATH).length,
      checks_evaluated: production.entries.has(SDI_REPORT_PATH) ? 1 : 0,
      reason: production.entries.has(SDI_REPORT_PATH) ? null : `${SDI_REPORT_PATH} absent`,
    },
    {
      rule_id: 'extractor:bilateral-foundation-rvd',
      family: 'bilateral_foundation',
      status: production.entries.has(RVD_DOC_PATH) ? 'EXECUTED' : 'SKIPPED',
      facts_extracted: facts.filter((f) => f.path === RVD_DOC_PATH).length,
      checks_evaluated: production.entries.has(RVD_DOC_PATH) ? 1 : 0,
      reason: production.entries.has(RVD_DOC_PATH) ? null : `${RVD_DOC_PATH} absent`,
    },
    {
      rule_id: 'extractor:sentient-population-report',
      family: 'sentient_population',
      status: production.entries.has(SENTIENT_POP_PATH) ? 'EXECUTED' : 'SKIPPED',
      facts_extracted: facts.filter((f) => f.path === SENTIENT_POP_PATH).length,
      checks_evaluated: production.entries.has(SENTIENT_POP_PATH) ? 1 : 0,
      reason: production.entries.has(SENTIENT_POP_PATH) ? null : `${SENTIENT_POP_PATH} absent`,
    },
    {
      rule_id: 'extractor:chronology-checks',
      family: 'chronology',
      status: temporalInspectedDocs.size > 0 ? 'EXECUTED' : 'SKIPPED',
      facts_extracted: facts.filter((f) => temporalPredSet.has(f.predicate)).length,
      checks_evaluated: temporalInspectedDocs.size,
      reason: temporalInspectedDocs.size > 0 ? null : 'No chronology-eligible documents inspected',
    },
    {
      rule_id: 'extractor:continuity-checks',
      family: 'continuity',
      status: continuityInspectedDocs.size > 0 ? 'EXECUTED' : 'SKIPPED',
      facts_extracted: facts.filter((f) => (PHASE_D4_CONTINUITY_FAMILIES as readonly string[]).includes(f.predicate)).length,
      checks_evaluated: continuityInspectedDocs.size,
      reason: continuityInspectedDocs.size > 0 ? null : 'No continuity-eligible documents inspected',
    },
    {
      rule_id: 'comparator:pairwise-fact-consistency',
      family: 'pairwise_consistency',
      status: 'EXECUTED',
      facts_extracted: facts.length,
      checks_evaluated: comparisons.length,
      reason: null,
    },
  );
  // Also track every distinct fact rule_id observed with its extracted count as EXECUTED
  const countsByRule = new Map<string, number>();
  const familyByRule = new Map<string, string>();
  for (const f of facts) {
    if (!f.rule_id) continue;
    countsByRule.set(f.rule_id, (countsByRule.get(f.rule_id) ?? 0) + 1);
    if (!familyByRule.has(f.rule_id)) familyByRule.set(f.rule_id, f.predicate);
  }
  for (const [rid, cnt] of [...countsByRule.entries()].sort(([a], [b]) => codeUnitCompare(a, b))) {
    if (!ruleExecutions.some((r) => r.rule_id === rid)) {
      ruleExecutions.push({
        rule_id: rid,
        family: familyByRule.get(rid) ?? 'fact_extraction',
        status: 'EXECUTED',
        facts_extracted: cnt,
        checks_evaluated: cnt,
        reason: null,
      });
    }
  }

  return {
    facts,
    comparisons,
    findings,
    identityRegistry,
    invariants_evaluated: invariantsEvaluated,
    rule_executions: ruleExecutions,
    coverage: {
      total_corpus_documents: totalCorpusDocuments,
      eligible_documents: eligibleDocs.size,
      inspected_documents: inspectedDocs.size,
      inspected_document_paths: [...inspectedDocs].sort(codeUnitCompare),
      temporal_eligible_documents: temporalEligibleDocs.size,
      temporal_inspected_documents: temporalInspectedDocs.size,
      continuity_eligible_documents: continuityEligibleDocs.size,
      continuity_inspected_documents: continuityInspectedDocs.size,
      supported_fact_families: PHASE_D4_FACT_FAMILIES,
      supported_temporal_fact_families: PHASE_D3_TEMPORAL_FAMILIES,
      supported_continuity_fact_families: PHASE_D4_CONTINUITY_FAMILIES,
      populated_fact_families: populatedFactFamilies,
      populated_assigned_fact_families: populatedAssignedFactFamilies,
      extracted_production_facts: extractedProductionFacts,
      extracted_remodeling_facts: extractedRemodelingFacts,
      extracted_assigned_facts: extractedAssignedFacts,
      extracted_unknown_facts: extractedUnknownFacts,
      temporal_facts_by_precision: temporalByPrecision,
      identity_resolution: {
        canonical_entities: identityRegistry.records.size,
        resolved_identities: resolvedIdentities,
        ambiguous_identities: ambiguousIdentities,
        unresolved_identities: unresolvedIdentities,
        explicit_aliases: explicitAliases,
        historical_names: historicalNames,
        multi_aspect_links: identityRegistry.linkedAspectPairs.size,
        undisclosed_lineages: undisclosedLineages,
      },
      verified_temporal_relationships: verifiedTemporalRels,
      declared_causal_relationships: declaredCausalRels,
      candidate_causal_relationships: candidateCausalRels,
      explicit_source_backed_relationships: explicitSourceBackedRels,
      candidate_only_relationships: candidateOnlyRels,
      facts_by_predicate: factsByPredicate,
      assigned_facts_by_predicate: assignedFactsByPredicate,
      unknown_facts_by_predicate: unknownFactsByPredicate,
      facts_extracted: facts.length,
      pairs_compared: comparisons.length,
      agreements,
      exact_agreements: exactAgreements,
      rounded_agreements: roundedAgreements,
      proposal_comparisons: proposalComparisons,
      proposal_divergences: proposalComparisons,
      contradictions,
      potential_inconsistencies: potentialInconsistencies,
      incompatible_scope_or_units: incompatibleScopeOrUnits,
      historical_variation: historicalVariation,
      scenario_or_estimate: scenarioOrEstimate,
      insufficient_evidence: insufficientEvidence,
      missing_source_documents: [...new Set(missingDocs)].sort(codeUnitCompare),
      extraction_failures: extractionFailures,
      unsupported_formats: EXPLICITLY_UNSUPPORTED_FORMATS,
    },
    rvdFoundationConflict,
  };
}
