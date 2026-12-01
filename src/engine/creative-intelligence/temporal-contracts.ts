/**
 * RS-AUTO-INTEGRITY-009 Phase D.3 — Deterministic Chronology, Calendar & Causal Separation Contracts.
 *
 * Grounded in `content/principles/reltroner-studio-chronology-calendar-system.md` and
 * `content/events/history-timeline.md`:
 *  - BAC_AC meta-chronology: BAC counts down toward Year 0 (0 AC); AC counts up from 0 AC.
 *    Unified signed axis: `axis = -bac` for BAC, `0` for Year 0 / 0 AC, `+ac` for AC.
 *    Earlier chronological points always have strictly smaller `axis` values.
 *  - Local civilizational calendars (e.g., Reltron Founding Calendar, Beluftner Genesis Reckoning,
 *    Lumina Arrival Reckoning, Stetson Wilderness Calendar, Stelhaven Union Calendar) and Earth CE
 *    dates are distinct calendars and are NEVER numerically compared to BAC_AC without an
 *    authoritative conversion rule.
 *  - Precision & uncertainty (`EXACT`, `APPROXIMATE`, `BOUNDED_RANGE`, `UNKNOWN`) are preserved
 *    explicitly; approximate dates are never promoted to exact canonical years, and unknown dates
 *    are never treated as contradictions.
 *  - Temporal ordering (`PRECEDES` / `FOLLOWS`) is strictly separated from causal claims (`CAUSES`).
 *
 * Pure TypeScript (zero I/O, zero external dependencies, deterministic code-unit ordering).
 */

import { codeUnitCompare } from '../canonical.ts';
import type { CausalClass, NarrativeRelationship, NarrativeRelationshipType, RelationshipVerification } from '../../domain/creative.ts';

export type TemporalCalendar =
  | 'BAC_AC'
  | 'EARTH_CE'
  | 'LOCAL_CIVILIZATIONAL'
  | 'MYTHIC_UNDATED'
  | 'NONE';

export type TemporalPrecision = 'EXACT' | 'APPROXIMATE' | 'BOUNDED_RANGE' | 'UNKNOWN';

export type TemporalFactPredicate =
  | 'sovereign_foundation_year'
  | 'event_date_bac'
  | 'predecessor_institutional_formation'
  | 'event_commencement'
  | 'event_conclusion'
  | 'event_interval'
  | 'treaty_signing_date'
  | 'treaty_ratification_date'
  | 'treaty_effective_date'
  | 'institution_establishment'
  | 'institution_dissolution'
  | 'institution_succession'
  | 'era_boundary'
  | 'temporal_prerequisite';

export const PHASE_D3_TEMPORAL_FAMILIES: readonly TemporalFactPredicate[] = Object.freeze([
  'sovereign_foundation_year',
  'event_date_bac',
  'predecessor_institutional_formation',
  'event_commencement',
  'event_conclusion',
  'event_interval',
  'treaty_signing_date',
  'treaty_ratification_date',
  'treaty_effective_date',
  'institution_establishment',
  'institution_dissolution',
  'institution_succession',
  'era_boundary',
  'temporal_prerequisite',
]);

export const EXPLICITLY_UNSUPPORTED_TEMPORAL_FORMATS: readonly string[] = Object.freeze([
  'Unconverted civilizational local calendar dates without an authoritative BAC/AC conversion formula',
  'Earth Gregorian editorial/autobiographical dates compared against in-world BAC/AC chronology',
  'Mythic / Pre-Recorded Era cosmology events without BAC/AC anchors (preserved as UNKNOWN, never contradictions)',
  'Implicit causal claims inferred solely from chronological precedence or entity co-occurrence',
  'Unstructured prose timelines outside deterministic headings, tables, metadata rows, or explicit ordering clauses',
]);

export interface NormalizedTemporalValue {
  calendar: TemporalCalendar;
  /** Specific calendar label when `calendar === 'LOCAL_CIVILIZATIONAL'` (e.g. 'Reltron Founding Calendar'). */
  calendar_name?: string;
  precision: TemporalPrecision;
  /** Earliest chronological axis year (-bac for BAC, 0 for Year 0/0 AC, +ac for AC). Null when unbounded/unknown. */
  start_axis: number | null;
  /** Latest chronological axis year. Equal to `start_axis` for exact point years. Null when unbounded/unknown. */
  end_axis: number | null;
  /** Explicit half-window uncertainty in years for approximate point dates (e.g. `c. 950 BAC`). */
  uncertainty_years?: number;
  /** Original raw date text as stated in the source document. */
  original_date: string;
  /** Optional Asthorteran astronomical month/day/weekday marker (e.g. '19 Thireon'). */
  astronomical_marker?: string;
  /** True when the raw source span violates calendar direction (e.g. 1030–1048 BAC or 138–109 AC). */
  inverted?: boolean;
}

export type TemporalComparisonKind =
  | 'EXACT_AGREEMENT'
  | 'APPROXIMATE_COMPATIBLE'
  | 'EXACT_CONFLICT'
  | 'DISJOINT_BOUNDS'
  | 'INCOMPATIBLE_CALENDAR'
  | 'INSUFFICIENT_EVIDENCE';

export interface TemporalComparisonResult {
  kind: TemporalComparisonKind;
  reason: string;
}

export type TemporalOverlapKind = 'STRICTLY_BEFORE' | 'STRICTLY_AFTER' | 'OVERLAPPING' | 'UNKNOWN';

export const DEFAULT_APPROXIMATE_MARGIN_YEARS = 50;

export function bacYearToAxis(bac: number): number {
  return bac === 0 ? 0 : -bac;
}

export function acYearToAxis(ac: number): number {
  return ac === 0 ? 0 : ac;
}

export function normalizeCalendar(cal: string): TemporalCalendar {
  if (cal === 'BAC' || cal === 'BAC_AC') return 'BAC_AC';
  if (cal === 'EARTH_CE') return 'EARTH_CE';
  if (cal === 'LOCAL_CIVILIZATIONAL') return 'LOCAL_CIVILIZATIONAL';
  if (cal === 'MYTHIC_UNDATED') return 'MYTHIC_UNDATED';
  return 'NONE';
}

export function formatAxisYear(axis: number): string {
  if (axis < 0) return `${Math.abs(axis)} BAC`;
  if (axis === 0) return '0 AC (Year 0)';
  return `${axis} AC`;
}

export function formatTemporalValue(t: NormalizedTemporalValue): string {
  if (t.precision === 'UNKNOWN') return `UNKNOWN (${t.original_date || t.calendar})`;
  if (t.calendar !== 'BAC_AC') {
    const label = t.calendar_name ? `${t.calendar_name}` : t.calendar;
    return `${t.original_date} [${label}]`;
  }
  const prefix = t.precision === 'APPROXIMATE' ? 'c. ' : '';
  if (t.start_axis !== null && t.end_axis !== null) {
    if (t.start_axis === t.end_axis) return `${prefix}${formatAxisYear(t.start_axis)}`;
    if (t.start_axis < 0 && t.end_axis < 0) {
      return `${prefix}${Math.abs(t.start_axis)}–${Math.abs(t.end_axis)} BAC`;
    }
    if (t.start_axis >= 0 && t.end_axis >= 0) {
      return `${prefix}${t.start_axis}–${t.end_axis} AC`;
    }
    return `${prefix}${formatAxisYear(t.start_axis)}–${formatAxisYear(t.end_axis)}`;
  }
  if (t.end_axis !== null) return `before ${formatAxisYear(t.end_axis + 1)}`;
  if (t.start_axis !== null) return `after ${formatAxisYear(t.start_axis - 1)}`;
  return t.original_date;
}

const ASTHORTERAN_MOONS = 'Aurethea|Eilora|Rystara|Forthena|Venthyl|Lunareth|Morelyon|Thireon|Solmyra|Curethea|Hyplora|Nytrion|AUR|EIL|RYS|FOR|VEN|LUN|MOR|THI|SOL|CUR|HYP|NYT';

/**
 * Deterministic parser for BAC/AC temporal expressions from Studio documents.
 * Supports exact points, exact intervals, cross-era spans (`28 BAC–25 AC`, `780 BAC–Year 0`),
 * approximate dates (`c. 900–700 BAC`, `circa 950 BAC`, `~1050 BAC`), bounded ranges
 * (`before 1057 BAC`, `after 1010 BAC`, `between 1050 and 1040 BAC`), astronomical markers
 * (`19 Thireon 138 AC`), and explicit unknowns (`Open Canon`, `Mythic`, `Unknown`).
 * Detects inverted spans without silently rewriting them.
 */
export function parseBacAcExpression(raw: string): NormalizedTemporalValue | null {
  const cleaned = raw.replace(/\u00a0/g, ' ').replace(/\s+/g, ' ').trim();
  if (!cleaned) return null;

  if (/^(?:mythic|pre-recorded|open\s+canon|unknown|unassigned|undated|tbd|n\/a)\b/i.test(cleaned)) {
    const isMythic = /\b(?:mythic|pre-recorded)\b/i.test(cleaned);
    return {
      calendar: isMythic ? 'MYTHIC_UNDATED' : 'BAC_AC',
      precision: 'UNKNOWN',
      start_axis: null,
      end_axis: null,
      original_date: cleaned,
    };
  }

  // Detect explicit Earth CE/AD/BC dates so they are NEVER parsed as BAC_AC.
  const earthSpan = /\b(\d{4})\s*[–-]\s*(\d{4})\s*(?:CE|AD)\b/i.exec(cleaned);
  if (earthSpan) {
    const y1 = Number(earthSpan[1]);
    const y2 = Number(earthSpan[2]);
    return {
      calendar: 'EARTH_CE',
      precision: 'EXACT',
      start_axis: y1,
      end_axis: y2,
      original_date: cleaned,
      inverted: y1 > y2,
    };
  }
  const earthPoint = /\b(\d{4})\s*(?:CE|AD)\b/i.exec(cleaned);
  if (earthPoint) {
    const y = Number(earthPoint[1]);
    return {
      calendar: 'EARTH_CE',
      precision: 'EXACT',
      start_axis: y,
      end_axis: y,
      original_date: cleaned,
    };
  }

  const approxPrefix = /^(?:c\.|ca\.|circa|around|approx\.?|approximately|~)\s*/i;
  const isApprox = approxPrefix.test(cleaned);
  const body = cleaned.replace(approxPrefix, '').trim();

  // Bounded range: "before 1057 BAC" / "prior to 1057 BAC" / "after 1010 BAC"
  const beforeBac = /^(?:before|prior\s+to|earlier\s+than)\s+(?:Year\s+)?(\d{1,5})\s*BAC\b/i.exec(body);
  if (beforeBac) {
    const y = Number(beforeBac[1]);
    return {
      calendar: 'BAC_AC',
      precision: 'BOUNDED_RANGE',
      start_axis: null,
      end_axis: bacYearToAxis(y) - 1,
      original_date: cleaned,
    };
  }
  const afterBac = /^(?:after|later\s+than|following)\s+(?:Year\s+)?(\d{1,5})\s*BAC\b/i.exec(body);
  if (afterBac) {
    const y = Number(afterBac[1]);
    return {
      calendar: 'BAC_AC',
      precision: 'BOUNDED_RANGE',
      start_axis: bacYearToAxis(y) + 1,
      end_axis: null,
      original_date: cleaned,
    };
  }
  const beforeAc = /^(?:before|prior\s+to|earlier\s+than)\s+(?:Year\s+)?(\d{1,5})\s*AC\b/i.exec(body);
  if (beforeAc) {
    const y = Number(beforeAc[1]);
    return {
      calendar: 'BAC_AC',
      precision: 'BOUNDED_RANGE',
      start_axis: null,
      end_axis: acYearToAxis(y) - 1,
      original_date: cleaned,
    };
  }
  const afterAc = /^(?:after|later\s+than|following)\s+(?:Year\s+)?(\d{1,5})\s*AC\b/i.exec(body);
  if (afterAc) {
    const y = Number(afterAc[1]);
    return {
      calendar: 'BAC_AC',
      precision: 'BOUNDED_RANGE',
      start_axis: acYearToAxis(y) + 1,
      end_axis: null,
      original_date: cleaned,
    };
  }
  const betweenBac = /^between\s+(\d{1,5})\s+(?:and|to)\s+(\d{1,5})\s*BAC\b/i.exec(body);
  if (betweenBac) {
    const y1 = Number(betweenBac[1]);
    const y2 = Number(betweenBac[2]);
    const inverted = y1 < y2;
    return {
      calendar: 'BAC_AC',
      precision: isApprox ? 'APPROXIMATE' : 'BOUNDED_RANGE',
      start_axis: bacYearToAxis(inverted ? y2 : y1),
      end_axis: bacYearToAxis(inverted ? y1 : y2),
      original_date: cleaned,
      ...(inverted ? { inverted: true } : {}),
    };
  }

  // BAC–Year 0 or BAC–AC cross-era interval (e.g. "780 BAC–Year 0", "28 BAC–25 AC", or inverted "25 AC–28 BAC")
  const bacToYear0 = /^(\d{1,5})\s*BAC\s*(?:–|--|-|to)\s*(?:Year\s*0|0\s*AC)\b/i.exec(body);
  if (bacToYear0) {
    const y1 = Number(bacToYear0[1]);
    return {
      calendar: 'BAC_AC',
      precision: isApprox ? 'APPROXIMATE' : 'EXACT',
      start_axis: bacYearToAxis(y1),
      end_axis: 0,
      original_date: cleaned,
    };
  }
  const crossEra = /^(\d{1,5})\s*(BAC|AC)\s*(?:–|--|-|to)\s*(\d{1,5})\s*(BAC|AC)\b/i.exec(body);
  if (crossEra) {
    const aVal = crossEra[2]!.toUpperCase() === 'BAC' ? bacYearToAxis(Number(crossEra[1])) : acYearToAxis(Number(crossEra[1]));
    const bVal = crossEra[4]!.toUpperCase() === 'BAC' ? bacYearToAxis(Number(crossEra[3])) : acYearToAxis(Number(crossEra[3]));
    const inverted = aVal > bVal;
    return {
      calendar: 'BAC_AC',
      precision: isApprox ? 'APPROXIMATE' : 'EXACT',
      start_axis: Math.min(aVal, bVal),
      end_axis: Math.max(aVal, bVal),
      original_date: cleaned,
      ...(inverted ? { inverted: true } : {}),
    };
  }

  // BAC–BAC interval (e.g. "1048–1030 BAC", "c. 900--700 BAC", or inverted "1030–1048 BAC")
  const bacSpan = /^(\d{1,5})\s*(?:–|--|-)\s*(\d{1,5})\s*BAC\b/i.exec(body);
  if (bacSpan) {
    const y1 = Number(bacSpan[1]);
    const y2 = Number(bacSpan[2]);
    const inverted = y1 < y2;
    return {
      calendar: 'BAC_AC',
      precision: isApprox ? 'APPROXIMATE' : 'EXACT',
      start_axis: bacYearToAxis(inverted ? y2 : y1),
      end_axis: bacYearToAxis(inverted ? y1 : y2),
      original_date: cleaned,
      ...(inverted ? { inverted: true } : {}),
    };
  }

  // AC–AC interval (e.g. "0–25+ AC", "109–138 AC", or inverted "138–109 AC")
  const acSpan = /^(\d{1,5})\s*(?:–|--|-)\s*(\d{1,5})(\+)?\s*AC\b/i.exec(body);
  if (acSpan) {
    const y1 = Number(acSpan[1]);
    const y2 = Number(acSpan[2]);
    const openEnd = Boolean(acSpan[3]);
    const inverted = y1 > y2;
    return {
      calendar: 'BAC_AC',
      precision: isApprox ? 'APPROXIMATE' : openEnd ? 'BOUNDED_RANGE' : 'EXACT',
      start_axis: acYearToAxis(inverted ? y2 : y1),
      end_axis: openEnd ? null : acYearToAxis(inverted ? y1 : y2),
      original_date: cleaned,
      ...(inverted ? { inverted: true } : {}),
    };
  }

  // Open-ended "0 AC onward"
  const acOnward = /^(\d{1,5})\s*AC\s+onward\b/i.exec(body);
  if (acOnward) {
    const y = Number(acOnward[1]);
    return {
      calendar: 'BAC_AC',
      precision: 'BOUNDED_RANGE',
      start_axis: acYearToAxis(y),
      end_axis: null,
      original_date: cleaned,
    };
  }

  // Astronomical + BAC/AC date (e.g. "19 Thireon 138 AC" or "1048 BAC, Thireon 14")
  const astroBefore = new RegExp(`^(\\d{1,2}\\s+(?:${ASTHORTERAN_MOONS}))\\s+(?:Year\\s+)?(\\d{1,5})\\s*(BAC|AC)\\b`, 'i').exec(body);
  if (astroBefore) {
    const era = astroBefore[3]!.toUpperCase();
    const axis = era === 'BAC' ? bacYearToAxis(Number(astroBefore[2])) : acYearToAxis(Number(astroBefore[2]));
    return {
      calendar: 'BAC_AC',
      precision: isApprox ? 'APPROXIMATE' : 'EXACT',
      start_axis: axis,
      end_axis: axis,
      ...(isApprox ? { uncertainty_years: DEFAULT_APPROXIMATE_MARGIN_YEARS } : {}),
      original_date: cleaned,
      astronomical_marker: astroBefore[1]!.trim(),
    };
  }

  // Single BAC or AC point ("1125 BAC", "Year 949 BAC", "Year 109 AC", "0 AC", "Year 0")
  const singleEra = /^(?:Year\s+)?(\d{1,5})\s*(BAC|AC)\b/i.exec(body);
  if (singleEra) {
    const era = singleEra[2]!.toUpperCase();
    const axis = era === 'BAC' ? bacYearToAxis(Number(singleEra[1])) : acYearToAxis(Number(singleEra[1]));
    return {
      calendar: 'BAC_AC',
      precision: isApprox ? 'APPROXIMATE' : 'EXACT',
      start_axis: axis,
      end_axis: axis,
      ...(isApprox ? { uncertainty_years: DEFAULT_APPROXIMATE_MARGIN_YEARS } : {}),
      original_date: cleaned,
    };
  }

  if (/^Year\s+0\b/i.test(body)) {
    return {
      calendar: 'BAC_AC',
      precision: isApprox ? 'APPROXIMATE' : 'EXACT',
      start_axis: 0,
      end_axis: 0,
      original_date: cleaned,
    };
  }

  return null;
}

function effectiveInterval(t: NormalizedTemporalValue): { min: number; max: number } {
  const margin = t.precision === 'APPROXIMATE' && t.start_axis !== null && t.end_axis !== null && t.start_axis === t.end_axis
    ? (t.uncertainty_years ?? DEFAULT_APPROXIMATE_MARGIN_YEARS)
    : 0;
  const min = t.start_axis === null ? Number.NEGATIVE_INFINITY : t.start_axis - margin;
  const max = t.end_axis === null ? Number.POSITIVE_INFINITY : t.end_axis + margin;
  return { min, max };
}

/**
 * Deterministic comparator for two normalized temporal claims on the SAME entity, predicate, and scope.
 * Never equates incompatible calendars, never promotes approximate dates to exact dates, and never
 * treats an unknown date as a contradiction.
 */
export function compareNormalizedTemporalValues(
  a: NormalizedTemporalValue,
  b: NormalizedTemporalValue,
): TemporalComparisonResult {
  if (a.precision === 'UNKNOWN' || b.precision === 'UNKNOWN' || a.calendar === 'MYTHIC_UNDATED' || b.calendar === 'MYTHIC_UNDATED') {
    return {
      kind: 'INSUFFICIENT_EVIDENCE',
      reason: `At least one temporal claim is unknown or mythic/undated (${a.original_date} vs ${b.original_date}); absence of a date is never a contradiction.`,
    };
  }
  if (a.calendar !== b.calendar) {
    return {
      kind: 'INCOMPATIBLE_CALENDAR',
      reason: `Incompatible calendar systems (${a.calendar} vs ${b.calendar}); never convert without an authoritative conversion rule.`,
    };
  }
  if (a.calendar === 'LOCAL_CIVILIZATIONAL' && a.calendar_name !== b.calendar_name) {
    return {
      kind: 'INCOMPATIBLE_CALENDAR',
      reason: `Incompatible local civilizational calendars (${a.calendar_name ?? 'unspecified'} vs ${b.calendar_name ?? 'unspecified'}).`,
    };
  }

  if (a.precision === 'EXACT' && b.precision === 'EXACT') {
    if (a.start_axis === b.start_axis && a.end_axis === b.end_axis) {
      return {
        kind: 'EXACT_AGREEMENT',
        reason: `Both sources record exact date ${formatTemporalValue(a)}.`,
      };
    }
    return {
      kind: 'EXACT_CONFLICT',
      reason: `Authoritative exact dates disagree: ${formatTemporalValue(a)} vs ${formatTemporalValue(b)}.`,
    };
  }

  // At least one side is APPROXIMATE or BOUNDED_RANGE: check overlap of uncertainty/range envelopes.
  const ia = effectiveInterval(a);
  const ib = effectiveInterval(b);
  const overlaps = ia.min <= ib.max && ib.min <= ia.max;
  if (overlaps) {
    return {
      kind: 'APPROXIMATE_COMPATIBLE',
      reason: `Temporal claims are compatible within stated approximation or range bounds (${formatTemporalValue(a)} vs ${formatTemporalValue(b)}).`,
    };
  }
  return {
    kind: 'DISJOINT_BOUNDS',
    reason: `Temporal bounds are strictly disjoint (${formatTemporalValue(a)} vs ${formatTemporalValue(b)}).`,
  };
}

/**
 * Determine relative chronological position between two DISTINCT events on the same calendar.
 * Overlapping events return `'OVERLAPPING'` (never a contradiction by themselves).
 */
export function checkTemporalOverlap(a: NormalizedTemporalValue, b: NormalizedTemporalValue): TemporalOverlapKind {
  if (a.calendar !== b.calendar || a.precision === 'UNKNOWN' || b.precision === 'UNKNOWN') return 'UNKNOWN';
  if (a.calendar === 'LOCAL_CIVILIZATIONAL' && a.calendar_name !== b.calendar_name) return 'UNKNOWN';
  const ia = effectiveInterval(a);
  const ib = effectiveInterval(b);
  if (ia.max < ib.min) return 'STRICTLY_BEFORE';
  if (ib.max < ia.min) return 'STRICTLY_AFTER';
  return 'OVERLAPPING';
}

export interface StrictTemporalEdge {
  id: string;
  earlier_id: string;
  earlier_label: string;
  later_id: string;
  later_label: string;
  /** Strictly true only for verified strict-before temporal constraints; non-strict/causal/mention edges are ignored. */
  strict: boolean;
  source_side: 'production' | 'remodeling';
  repository: string;
  commit_sha: string;
  path: string;
  blob_sha: string;
  line: number | null;
  locator: string;
  quote: string;
}

export interface TemporalCycle {
  node_ids: string[];
  edges: StrictTemporalEdge[];
  key: string;
}

/**
 * Deterministic cycle detector strictly over authoritative production strict-before temporal edges.
 * General narrative, participation, thematic, co-occurrence, or causal graphs are NEVER evaluated
 * as chronological cycles.
 */
export function detectStrictTemporalCycles(edges: readonly StrictTemporalEdge[]): TemporalCycle[] {
  const strictProd = edges
    .filter((e) => e.strict && e.source_side === 'production')
    .sort((a, b) => codeUnitCompare(`${a.earlier_id}|${a.later_id}|${a.id}`, `${b.earlier_id}|${b.later_id}|${b.id}`));

  const adj = new Map<string, StrictTemporalEdge[]>();
  const nodes = new Set<string>();
  for (const e of strictProd) {
    nodes.add(e.earlier_id);
    nodes.add(e.later_id);
    const list = adj.get(e.earlier_id) ?? [];
    list.push(e);
    adj.set(e.earlier_id, list);
  }

  const seenCycleKeys = new Set<string>();
  const cycles: TemporalCycle[] = [];
  const sortedNodes = [...nodes].sort(codeUnitCompare);

  for (const start of sortedNodes) {
    // Bounded DFS looking for simple cycles whose lexicographically smallest node is `start`.
    const pathNodes: string[] = [start];
    const pathEdges: StrictTemporalEdge[] = [];
    const inPath = new Set<string>([start]);

    const dfs = (u: string) => {
      for (const edge of adj.get(u) ?? []) {
        const v = edge.later_id;
        if (v === start) {
          const cycleNodes = [...pathNodes];
          const cycleEdges = [...pathEdges, edge];
          const key = cycleNodes.join('->');
          if (!seenCycleKeys.has(key)) {
            seenCycleKeys.add(key);
            cycles.push({ node_ids: cycleNodes, edges: cycleEdges, key });
          }
          continue;
        }
        if (codeUnitCompare(v, start) < 0) continue; // canonicalize cycle at its smallest node
        if (inPath.has(v) || pathNodes.length >= 12) continue;
        inPath.add(v);
        pathNodes.push(v);
        pathEdges.push(edge);
        dfs(v);
        pathEdges.pop();
        pathNodes.pop();
        inPath.delete(v);
      }
    };
    dfs(start);
  }

  return cycles.sort((a, b) => codeUnitCompare(a.key, b.key));
}

export type EpistemicRelationCategory =
  | 'TEMPORAL_PRECEDENCE'
  | 'OVERLAPPING_EVENTS'
  | 'DECLARED_PARTICIPATION'
  | 'EXPLICIT_HISTORICAL_INFLUENCE'
  | 'EXPLICIT_CAUSAL_DEPENDENCY'
  | 'CANDIDATE_CAUSAL_HYPOTHESIS'
  | 'CO_OCCURRENCE_ONLY';

/**
 * Deterministic classifier separating temporal order, participation, explicit historical influence,
 * explicit source-backed causation, candidate causal hypotheses, and mere co-occurrence.
 * Never promotes chronological precedence or co-occurrence into verified causation.
 */
export function classifyTemporalVsCausalLink(rel: Pick<NarrativeRelationship, 'type' | 'verification' | 'causal_class' | 'source_side'>): {
  category: EpistemicRelationCategory;
  valid: boolean;
  violation_reason?: string;
} {
  if (rel.type === 'PRECEDES' || rel.type === 'FOLLOWS') {
    if (rel.causal_class === 'VERIFIED_CAUSAL') {
      return {
        category: 'TEMPORAL_PRECEDENCE',
        valid: false,
        violation_reason: `Temporal ordering edge ${rel.type} must remain CHRONOLOGICAL and cannot be promoted to VERIFIED_CAUSAL.`,
      };
    }
    return { category: 'TEMPORAL_PRECEDENCE', valid: true };
  }
  if (rel.type === 'CAUSES') {
    if (rel.source_side === 'remodeling' && rel.verification === 'VERIFIED_SOURCE_GROUNDED') {
      return {
        category: 'EXPLICIT_CAUSAL_DEPENDENCY',
        valid: false,
        violation_reason: 'Remodeling-side CAUSES relationship cannot be marked VERIFIED_SOURCE_GROUNDED.',
      };
    }
    if (rel.verification === 'VERIFIED_SOURCE_GROUNDED' && rel.causal_class !== 'VERIFIED_CAUSAL') {
      return {
        category: 'EXPLICIT_CAUSAL_DEPENDENCY',
        valid: false,
        violation_reason: `Verified CAUSES edge requires causal_class VERIFIED_CAUSAL (got ${rel.causal_class}).`,
      };
    }
    if (rel.causal_class === 'CHRONOLOGICAL' || rel.causal_class === 'CO_OCCURRENCE_ONLY') {
      return {
        category: 'CANDIDATE_CAUSAL_HYPOTHESIS',
        valid: false,
        violation_reason: `CAUSES edge cannot be backed solely by ${rel.causal_class}.`,
      };
    }
    return {
      category: rel.verification === 'CANDIDATE_HYPOTHESIS' ? 'CANDIDATE_CAUSAL_HYPOTHESIS' : 'EXPLICIT_CAUSAL_DEPENDENCY',
      valid: true,
    };
  }
  if (rel.type === 'CAUSES_CANDIDATE') {
    if (rel.verification !== 'CANDIDATE_HYPOTHESIS') {
      return {
        category: 'CANDIDATE_CAUSAL_HYPOTHESIS',
        valid: false,
        violation_reason: 'CAUSES_CANDIDATE must remain CANDIDATE_HYPOTHESIS.',
      };
    }
    return { category: 'CANDIDATE_CAUSAL_HYPOTHESIS', valid: true };
  }
  if (rel.type === 'PARTICIPATES_IN') {
    return {
      category: rel.causal_class === 'CO_OCCURRENCE_ONLY' ? 'CO_OCCURRENCE_ONLY' : 'DECLARED_PARTICIPATION',
      valid: true,
    };
  }
  if (rel.type === 'DERIVED_FROM' || rel.type === 'MOTIVATED_BY' || rel.type === 'CONSTRAINED_BY') {
    return {
      category: rel.causal_class === 'CO_OCCURRENCE_ONLY' ? 'CO_OCCURRENCE_ONLY' : 'EXPLICIT_HISTORICAL_INFLUENCE',
      valid: true,
    };
  }
  if (rel.causal_class === 'CO_OCCURRENCE_ONLY' || rel.type === 'MENTIONS' || rel.type === 'APPEARS_IN') {
    return { category: 'CO_OCCURRENCE_ONLY', valid: true };
  }
  return { category: 'EXPLICIT_HISTORICAL_INFLUENCE', valid: true };
}

/**
 * Evaluate whether a quoted source sentence actually states a direct causal link rather than
 * negating/disconfirming causation (e.g. "did not deterministically cause") or stating mere sequence.
 */
export function hasExplicitCausalStatement(quote: string): boolean {
  const q = quote.trim();
  if (!q) return false;
  if (/\b(?:did\s+not|does\s+not|never|not\s+deterministically|cannot\s+be\s+assumed\s+to)\s+(?:cause|trigger|produce|lead\s+to)\b/i.test(q)) {
    return false;
  }
  return /\b(?:caused\s+by|directly\s+caused|triggered\s+(?:the|a)\b|precipitated\s+(?:the|a)\b|directly\s+led\s+to|resulted\s+in\s+(?:the|a)\b|gave\s+rise\s+to)\b/i.test(q);
}

/** Allowed relationship type check for strict causal verification. */
export function isTemporalOrderingType(type: NarrativeRelationshipType): boolean {
  return type === 'PRECEDES' || type === 'FOLLOWS';
}

export function isVerifiedCausalRelationship(rel: Pick<NarrativeRelationship, 'type' | 'verification' | 'causal_class'>): boolean {
  return rel.type === 'CAUSES' && rel.verification !== 'CANDIDATE_HYPOTHESIS' && rel.causal_class === 'VERIFIED_CAUSAL';
}

export function isCandidateCausalRelationship(rel: Pick<NarrativeRelationship, 'type' | 'verification'>): boolean {
  return rel.type === 'CAUSES_CANDIDATE' || (rel.type === 'CAUSES' && rel.verification === 'CANDIDATE_HYPOTHESIS');
}

export function isVerifiedTemporalRelationship(rel: Pick<NarrativeRelationship, 'type' | 'verification' | 'causal_class'>): boolean {
  return (rel.type === 'PRECEDES' || rel.type === 'FOLLOWS')
    && rel.verification !== 'CANDIDATE_HYPOTHESIS'
    && rel.causal_class === 'CHRONOLOGICAL';
}

export type RelationVerificationSummary = {
  verification: RelationshipVerification;
  causal_class: CausalClass;
};
