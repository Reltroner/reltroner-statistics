/**
 * RS-AUTO-INTEGRITY-009 Phase D.1 — Minimal Reusable Cross-Document Fact Comparison Engine.
 *
 * Extracts explicitly identifiable, source-grounded facts from pinned production (and optionally
 * remodeling) snapshots across five defensible Phase D.1 fact families:
 *  1. Sovereign foundation years
 *  2. Explicit event date or BAC interval fields
 *  3. National population (with matching temporal reference, scope and normalized unit)
 *  4. National terrestrial land area (with matching terrestrial scope and normalized area unit)
 *  5. Explicit structured source-document references
 *
 * Pure TypeScript (depends only on domain/ and engine/). Zero I/O, zero external dependencies,
 * deterministic code-unit ordering, stable semantic finding identities, and strict authority/
 * narrative-framing separation.
 */

import type { StatisticsDataset } from '../../domain/observation.ts';
import type { EpistemicStatus } from '../../domain/status.ts';
import type {
  NarrativeAuditCategory,
  NarrativeAuditFinding,
  NarrativeEntity,
  NarrativeFindingClassification,
  NarrativePassageRef,
} from '../../domain/creative.ts';
import type { SourceSnapshot } from '../comparator.ts';
import { codeUnitCompare } from '../canonical.ts';
import { plainText, readJsonBlob, readLines } from '../evidence.ts';
import { NCCM_DATASET_PATH, slug } from '../observations.ts';

export type FactPredicate =
  | 'sovereign_foundation_year'
  | 'event_date_bac'
  | 'national_population'
  | 'national_land_area'
  | 'source_document_reference';

export type FactValue =
  | { type: 'integer_bac'; value: number }
  | { type: 'bac_interval'; start_bac: number; end_bac: number }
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
  calendar: 'BAC' | 'NONE';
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
  facts_extracted: number;
  pairs_compared: number;
  agreements: number;
  contradictions: number;
  missing_source_documents: string[];
  extraction_failures: FactExtractionIssue[];
}

export interface FactConsistencyAuditOutput {
  facts: ComparableFact[];
  comparisons: FactComparisonResult[];
  findings: Array<Omit<NarrativeAuditFinding, 'id'> & { key: string }>;
  coverage: FactExtractionCoverage;
  /** True when reltronland-vs-depcutland.md had a mismatching foundation year (suppresses false agreement title). */
  rvdFoundationConflict: boolean;
}

const POP_UNIT_TO_BILLION: Record<string, number> = {
  'billion': 1,
  'billions': 1,
  'billion sentients': 1,
  'billion residents': 1,
  'billion people': 1,
  'billion inhabitants': 1,
  'million': 1e-3,
  'millions': 1e-3,
  'million sentients': 1e-3,
  'million residents': 1e-3,
  'million people': 1e-3,
  'million inhabitants': 1e-3,
  'trillion': 1e3,
  'trillions': 1e3,
  'trillion sentients': 1e3,
  'trillion residents': 1e3,
  'trillion people': 1e3,
  'trillion inhabitants': 1e3,
  'sentients': 1e-9,
  'residents': 1e-9,
  'people': 1e-9,
  'inhabitants': 1e-9,
};

const AREA_UNIT_TO_MILLION_KM2: Record<string, number> = {
  'million km2': 1,
  'million km²': 1,
  'million sq km': 1,
  'thousand km2': 1e-3,
  'thousand km²': 1e-3,
  'km2': 1e-6,
  'km²': 1e-6,
  'sq km': 1e-6,
};

function normUnitKey(unit: string): string {
  return unit.trim().toLowerCase().replace(/\s+/g, ' ');
}

function normalizeNumeric(val: number, unit: string, predicate: FactPredicate): { value: number; canonicalUnit: string } | null {
  if (!Number.isFinite(val)) return null;
  const key = normUnitKey(unit);
  if (predicate === 'national_population') {
    const scale = POP_UNIT_TO_BILLION[key];
    return scale === undefined ? null : { value: val * scale, canonicalUnit: 'billion sentients' };
  }
  if (predicate === 'national_land_area') {
    const scale = AREA_UNIT_TO_MILLION_KM2[key];
    return scale === undefined ? null : { value: val * scale, canonicalUnit: 'million km²' };
  }
  return { value: val, canonicalUnit: key };
}

function numbersEqual(a: number, b: number): boolean {
  return Math.abs(a - b) <= 1e-6 * Math.max(1, Math.abs(a), Math.abs(b));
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
    case 'number': return `${f.value.value} ${f.unit}`.trim();
    case 'path': return f.value.value;
    case 'null_or_missing': return f.value.state;
  }
}

/**
 * Pure deterministic comparator for two source-grounded facts.
 * Enforces identity, calendar, temporal, denominator/scope, unit normalization, epistemic authority,
 * and narrative framing distinctions without fabricating or silently overriding canon.
 */
export function compareComparableFacts(a: ComparableFact, b: ComparableFact): FactComparisonResult {
  if (a.entity_id !== b.entity_id || a.predicate !== b.predicate) {
    return { outcome: 'NOT_COMPARABLE', reason: 'Facts refer to different canonical entities or predicates.', a, b };
  }
  if (a.source_side === b.source_side && a.path === b.path && a.locator === b.locator) {
    return { outcome: 'SAME_CLAIM', reason: 'Both facts cite the exact same source location.', a, b };
  }
  if (a.value.type === 'null_or_missing' || b.value.type === 'null_or_missing' || a.canon_status === 'INSUFFICIENT_DATA' || b.canon_status === 'INSUFFICIENT_DATA') {
    return { outcome: 'INSUFFICIENT_EVIDENCE', reason: 'At least one claim is unassigned, null or missing; absence is never treated as zero or a contradiction.', a, b };
  }
  if (a.calendar !== b.calendar) {
    return { outcome: 'INCOMPATIBLE_MEASUREMENT', reason: `Incompatible calendar systems (${a.calendar} vs ${b.calendar}).`, a, b };
  }
  if (a.temporal_ref !== b.temporal_ref) {
    return { outcome: 'HISTORICAL_VARIATION', reason: `Different reference periods (${a.temporal_ref} vs ${b.temporal_ref}); historical variation is not a contradiction.`, a, b };
  }
  if (a.scope !== b.scope) {
    return { outcome: 'INCOMPATIBLE_SCOPE', reason: `Incompatible measurement scopes/denominators (${a.scope} vs ${b.scope}).`, a, b };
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
      return { outcome: 'COMPATIBLE_AGREEMENT', reason: `Both sources record ${a.value.value} BAC.`, a, b, normalized_a: `${a.value.value} BAC`, normalized_b: `${b.value.value} BAC` };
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
      return { outcome: 'COMPATIBLE_AGREEMENT', reason: `Point year ${point} BAC matches degenerate interval.`, a, b };
    }
    return {
      outcome: isAuthoritativeProductionCanon(a) && isAuthoritativeProductionCanon(b) ? 'VERIFIED_CONTRADICTION' : 'POTENTIAL_INCONSISTENCY',
      reason: `Point year ${point} BAC conflicts with multi-year interval ${span.start_bac}–${span.end_bac} BAC.`,
      a, b, normalized_a: formatFactValue(a), normalized_b: formatFactValue(b),
    };
  }

  if (a.value.type === 'number' && b.value.type === 'number') {
    const na = normalizeNumeric(a.value.value, a.unit, a.predicate);
    const nb = normalizeNumeric(b.value.value, b.unit, b.predicate);
    if (!na || !nb || na.canonicalUnit !== nb.canonicalUnit) {
      return { outcome: 'INCOMPATIBLE_UNIT', reason: `Incompatible or unsupported units (${a.unit} vs ${b.unit}).`, a, b };
    }
    if (numbersEqual(na.value, nb.value)) {
      return {
        outcome: 'COMPATIBLE_AGREEMENT',
        reason: `Equivalent values (${na.value} ${na.canonicalUnit}).`,
        a, b, normalized_a: `${na.value} ${na.canonicalUnit}`, normalized_b: `${nb.value} ${nb.canonicalUnit}`,
      };
    }
    return {
      outcome: isAuthoritativeProductionCanon(a) && isAuthoritativeProductionCanon(b) ? 'VERIFIED_CONTRADICTION' : 'POTENTIAL_INCONSISTENCY',
      reason: `Authoritative sources disagree: ${na.value} ${na.canonicalUnit} vs ${nb.value} ${nb.canonicalUnit}.`,
      a, b, normalized_a: `${na.value} ${na.canonicalUnit}`, normalized_b: `${nb.value} ${nb.canonicalUnit}`,
    };
  }

  if (a.value.type === 'path' && b.value.type === 'path') {
    if (a.value.value === b.value.value) return { outcome: 'COMPATIBLE_AGREEMENT', reason: `Both cite ${a.value.value}.`, a, b };
    return {
      outcome: isAuthoritativeProductionCanon(a) && isAuthoritativeProductionCanon(b) ? 'VERIFIED_CONTRADICTION' : 'POTENTIAL_INCONSISTENCY',
      reason: `Conflicting declared paths (${a.value.value} vs ${b.value.value}).`,
      a, b,
    };
  }

  return { outcome: 'INCOMPATIBLE_MEASUREMENT', reason: `Incompatible value representations (${a.value.type} vs ${b.value.type}).`, a, b };
}

type Json = Record<string, unknown>;
const isObj = (v: unknown): v is Json => !!v && typeof v === 'object' && !Array.isArray(v);
const isCanonLabel = (v: unknown): boolean => typeof v === 'string' && /^C(\b|_|$)/.test(v);

function canonicalUnitForFact(f: ComparableFact): string {
  if (f.value.type === 'number') {
    const norm = normalizeNumeric(f.value.value, f.unit, f.predicate);
    return norm ? norm.canonicalUnit : normUnitKey(f.unit);
  }
  return f.unit;
}

function canonicalClaimToken(f: ComparableFact): string {
  const slot = f.path.endsWith('.json') ? f.locator : f.rule_id;
  let valToken: string;
  if (f.value.type === 'integer_bac') valToken = `${f.value.value}BAC`;
  else if (f.value.type === 'bac_interval') valToken = `${f.value.start_bac}-${f.value.end_bac}BAC`;
  else if (f.value.type === 'number') {
    const norm = normalizeNumeric(f.value.value, f.unit, f.predicate);
    valToken = norm ? `${Number(norm.value.toPrecision(10))}|${norm.canonicalUnit}` : `${f.value.value}|${normUnitKey(f.unit)}`;
  } else if (f.value.type === 'path') {
    valToken = f.value.value;
  } else {
    valToken = f.value.state;
  }
  return `${f.path}#${slot}=${valToken}`;
}

function passageFromFact(f: ComparableFact): NarrativePassageRef {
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
    }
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
): { facts: ComparableFact[]; failures: FactExtractionIssue[] } {
  const facts: ComparableFact[] = [];
  const failures: FactExtractionIssue[] = [];
  const path = entity.source_document;
  let sectionCtx: { status: EpistemicStatus; framing: FactNarrativeFraming } = { status: 'CANON_OBSERVED', framing: 'AUTHORITATIVE' };
  let inNccmBlock = false;
  let nccmBlockHeaderLine: number | null = null;
  let nccmBlockHeaderQuote = '';
  let sawNccmPop = false;
  let sawNccmArea = false;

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

    if (/^#{1,6}\s+/.test(raw)) {
      sectionCtx = classifyHeadingContext(plainText(raw));
      if (!inNccmBlock && /NCCM V6\.5.*Ratified Year 0 National Data/i.test(plainText(raw))) {
        nccmBlockHeaderLine = lineNo;
        nccmBlockHeaderQuote = plainText(raw);
      }
      continue;
    }

    if (!raw.trim().startsWith('|')) continue;
    const cells = raw.trim().split('|').slice(1, -1).map((c) => plainText(c));
    if (cells.length < 2) continue;
    const labelCell = cells[0]!;
    const valCell = cells[1]!;
    if (!labelCell || !valCell || /^[-:]+$/.test(labelCell)) continue;
    const quote = plainText(raw);
    const ctx = lineFramingOverride(`${labelCell} ${valCell}`, sectionCtx);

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
        });
        continue;
      }
      const m = /\b(\d[\d,]*(?:\.\d+)?)\s*(trillion|billion|million|sentients|residents|people|inhabitants)\b/i.exec(valCell);
      const parsed = m ? parseNumberLiteral(m[1]!) : null;
      if (m && parsed !== null) {
        const unitToken = m[2]!.toLowerCase();
        const unit = ['billion', 'million', 'trillion'].includes(unitToken) ? `${unitToken} sentients` : unitToken;
        facts.push({
          ...baseFor(lineNo, quote, ctx),
          predicate: 'national_population', value: { type: 'number', value: parsed },
          unit, scope, temporal_ref, calendar: 'BAC', rule_id: 'FACT-PROFILE-POPULATION',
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
        facts.push({
          ...baseFor(lineNo, quote, ctx),
          predicate: 'national_land_area', value: { type: 'number', value: parsed },
          unit: m[2]!.replace(/\s+/g, ' ').trim(), scope: 'national_terrestrial_land_area',
          temporal_ref, calendar: 'BAC', rule_id: 'FACT-PROFILE-LAND-AREA',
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
        });
      } else {
        failures.push({
          entity_id: entity.id, entity_label: entity.name, predicate: 'sovereign_foundation_year',
          path, line: lineNo, locator: `${path}#L${lineNo}`, quote, blob_sha: blobSha,
          reason: `Could not parse BAC foundation year from table cell "${valCell}".`,
        });
      }
    }
  }

  return { facts, failures };
}

const TIMELINE_DOC_PATH = 'content/events/history-timeline.md';
const SDI_REPORT_PATH = 'content/statistics/sdi-report-asthortera.md';
const RVD_DOC_PATH = 'content/factions/reltronland-vs-depcutland.md';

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
  let sectionCtx: { status: EpistemicStatus; framing: FactNarrativeFraming } = { status: 'CANON_OBSERVED', framing: 'AUTHORITATIVE' };
  let inFoundationTable = false;
  const seenFoundationYears = new Map<string, Set<number>>();

  for (let i = 0; i < lines.length; i++) {
    const raw = lines[i]!;
    const lineNo = i + 1;
    const text = plainText(raw);

    if (/^#{2,3}\s+/.test(raw)) {
      sectionCtx = classifyHeadingContext(text);
      inFoundationTable = false;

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

/** Extract Year 0 national population rows from content/statistics/sdi-report-asthortera.md. */
function extractStatisticsTableFacts(
  snapshot: SourceSnapshot,
  stats: StatisticsDataset,
  lines: string[],
  blobSha: string,
): ComparableFact[] {
  const facts: ComparableFact[] = [];
  const countryByName = new Map(stats.entities.filter((e) => e.kind === 'country').map((e) => [e.name, e]));
  let sectionCtx: { status: EpistemicStatus; framing: FactNarrativeFraming } = { status: 'CANON_OBSERVED', framing: 'AUTHORITATIVE' };
  let inPopTable = false;

  for (let i = 0; i < lines.length; i++) {
    const raw = lines[i]!;
    const lineNo = i + 1;
    const text = plainText(raw);

    if (/^#{1,6}\s+/.test(raw)) {
      sectionCtx = classifyHeadingContext(text);
      inPopTable = false;
      continue;
    }
    if (/^\|\s*Nation\s*\|\s*Population\s*\(billions\)\s*\|/i.test(raw.trim())) {
      inPopTable = true;
      continue;
    }
    if (inPopTable && !raw.trim().startsWith('|')) {
      inPopTable = false;
      continue;
    }
    if (!inPopTable) continue;

    const cells = raw.trim().split('|').slice(1, -1).map((c) => plainText(c));
    if (cells.length < 2) continue;
    const ent = countryByName.get(cells[0]!);
    if (!ent) continue;
    const pop = parseNumberLiteral(cells[1]!);
    if (pop === null) continue;
    const ctx = lineFramingOverride(text, sectionCtx);
    facts.push({
      entity_id: ent.id, entity_label: ent.name, predicate: 'national_population',
      value: { type: 'number', value: pop }, unit: 'billion sentients', scope: 'national_resident_sentients',
      temporal_ref: 'Year 0', calendar: 'BAC',
      canon_status: ctx.status, narrative_framing: ctx.framing,
      source_side: snapshot.identity.side, repository: snapshot.identity.repository,
      commit_sha: snapshot.identity.commit_sha, path: SDI_REPORT_PATH, blob_sha: blobSha,
      line: lineNo, locator: `${SDI_REPORT_PATH}#L${lineNo}`, quote: text, rule_id: 'FACT-SDI-REPORT-POPULATION',
    });
  }

  return facts;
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
      return 'CHRONOLOGICAL_CONTRADICTION';
    case 'national_population':
      return 'STATISTICAL_STORY_MISMATCH';
    case 'national_land_area':
      return 'GEOGRAPHICAL_INCONSISTENCY';
    case 'source_document_reference':
      return 'NARRATIVE_DEPENDENCY_CONFLICT';
  }
}

function predicateLabel(predicate: FactPredicate): string {
  switch (predicate) {
    case 'sovereign_foundation_year': return 'sovereign foundation year';
    case 'event_date_bac': return 'historical event date';
    case 'national_population': return 'Year 0 national population';
    case 'national_land_area': return 'national terrestrial land area';
    case 'source_document_reference': return 'declared source document';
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
}): Promise<FactConsistencyAuditOutput> {
  const { production, stats, entities } = input;
  const datasetPath = stats.dataset_path || NCCM_DATASET_PATH;
  const facts: ComparableFact[] = [];
  const findings: Array<Omit<NarrativeAuditFinding, 'id'> & { key: string }> = [];
  const missingDocs: string[] = [];
  const extractionFailures: FactExtractionIssue[] = [];
  const countryCollections = new Map<string, 'countries_14' | 'countries_5'>();

  // 1. Structured NCCM JSON anchors from production snapshot (and remodeling as PROPOSED for non-defect comparison).
  const prodNccmEntry = production.entries.get(datasetPath);
  const prodNccmParsed = prodNccmEntry ? await readJsonBlob(production, datasetPath) : { ok: false as const };
  if (prodNccmEntry && prodNccmParsed.ok && isObj(prodNccmParsed.value)) {
    const extracted = extractNccmFacts(production, datasetPath, prodNccmParsed.value, prodNccmEntry.sha);
    facts.push(...extracted.facts);
    for (const [k, v] of extracted.countryCollections) countryCollections.set(k, v);
  }
  if (input.remodeling) {
    const remodNccmEntry = input.remodeling.entries.get(datasetPath);
    const remodNccmParsed = remodNccmEntry ? await readJsonBlob(input.remodeling, datasetPath) : { ok: false as const };
    if (remodNccmEntry && remodNccmParsed.ok && isObj(remodNccmParsed.value)) {
      facts.push(...extractNccmFacts(input.remodeling, datasetPath, remodNccmParsed.value, remodNccmEntry.sha).facts);
    }
  }

  // 2. Generalized country profile Markdown extraction for every country in stats.entities.
  for (const ent of stats.entities) {
    if (ent.kind !== 'country' || !ent.source_document) continue;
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
    const prof = extractCountryProfileFacts(production, { id: ent.id, name: ent.name, source_document: ent.source_document }, lines, entry.sha);
    facts.push(...prof.facts);
    extractionFailures.push(...prof.failures);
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
    const tlLines = await readLines(production, TIMELINE_DOC_PATH);
    if (tlLines) {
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

  // 4. SDI report 19-country Year 0 population table extraction.
  const sdiEntry = production.entries.get(SDI_REPORT_PATH);
  if (sdiEntry && sdiEntry.type === 'blob') {
    const sdiLines = await readLines(production, SDI_REPORT_PATH);
    if (sdiLines) facts.push(...extractStatisticsTableFacts(production, stats, sdiLines, sdiEntry.sha));
  }

  // 5. Bilateral dossier foundation years (Reltronland & Depcutland).
  const rvdEntry = production.entries.get(RVD_DOC_PATH);
  if (rvdEntry && rvdEntry.type === 'blob') {
    const rvdLines = await readLines(production, RVD_DOC_PATH);
    if (rvdLines) facts.push(...extractBilateralFoundationFacts(production, rvdLines, rvdEntry.sha));
  }

  // 6. Report extraction failures explicitly as INSUFFICIENT_EVIDENCE (never silently claim resolution).
  for (const fail of extractionFailures) {
    findings.push({
      key: `extraction-coverage:${fail.predicate}:${fail.entity_id}:${fail.path}`,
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

  // 7. Group facts strictly by canonical (entity_id, predicate) — NEVER by display name alone!
  const grouped = new Map<string, ComparableFact[]>();
  for (const f of facts) {
    if (f.predicate === 'source_document_reference') continue;
    const gk = `${f.entity_id}|${f.predicate}`;
    const list = grouped.get(gk) ?? [];
    list.push(f);
    grouped.set(gk, list);
  }

  const comparisons: FactComparisonResult[] = [];
  let agreements = 0;
  let contradictions = 0;
  let rvdFoundationConflict = false;

  const sortedGroupKeys = [...grouped.keys()].sort(codeUnitCompare);
  for (const gk of sortedGroupKeys) {
    const group = grouped.get(gk)!.sort((x, y) => codeUnitCompare(`${x.path}|${x.locator}`, `${y.path}|${y.locator}`));
    for (let i = 0; i < group.length; i++) {
      for (let j = i + 1; j < group.length; j++) {
        const res = compareComparableFacts(group[i]!, group[j]!);
        comparisons.push(res);
        if (res.outcome === 'COMPATIBLE_AGREEMENT') {
          agreements++;
          continue;
        }
        if (res.outcome !== 'VERIFIED_CONTRADICTION' && res.outcome !== 'POTENTIAL_INCONSISTENCY') continue;

        const [first, second] = codeUnitCompare(`${res.a.path}|${res.a.locator}`, `${res.b.path}|${res.b.locator}`) <= 0
          ? [res.a, res.b]
          : [res.b, res.a];
        if (res.a.predicate === 'sovereign_foundation_year' && (first.path === RVD_DOC_PATH || second.path === RVD_DOC_PATH)) {
          rvdFoundationConflict = true;
        }

        const isVerified = res.outcome === 'VERIFIED_CONTRADICTION';
        if (isVerified) contradictions++;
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

  return {
    facts,
    comparisons,
    findings,
    coverage: {
      facts_extracted: facts.length,
      pairs_compared: comparisons.length,
      agreements,
      contradictions,
      missing_source_documents: [...new Set(missingDocs)].sort(codeUnitCompare),
      extraction_failures: extractionFailures,
    },
    rvdFoundationConflict,
  };
}
