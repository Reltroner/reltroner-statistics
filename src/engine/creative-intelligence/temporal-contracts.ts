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
  /** Explicit source-declared half-window uncertainty in years (e.g. `c. 950 ± 10 BAC`). Never invented heuristically. */
  uncertainty_years?: number;
  /** Original raw date text as stated in the source document. */
  original_date: string;
  /** Optional Asthorteran astronomical month/day marker (e.g. '19 Thireon' or 'Thireon 14'). */
  astronomical_marker?: string;
  /** Optional Asthorteran astronomical month index (1=Aurethea .. 12=Nytrion) from the 365-day moon calendar. */
  subyear_month?: number;
  /** Optional Asthorteran day of month (1..30 or 1..31 according to the moon table). */
  subyear_day?: number;
  /** Optional Asthorteran 1-based day of year (1..365) derived strictly from the canon 12-moon calendar. */
  subyear_day_of_year?: number;
  /** True when a directional source span violates calendar direction (e.g. 1030–1048 BAC or 138–109 AC). */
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

/**
 * Authoritative 12-moon Asthorteran Astronomical Calendar (365 days = 73 five-day cycles)
 * grounded directly in `content/principles/reltroner-studio-chronology-calendar-system.md` §3.1.
 */
export const ASTHORTERAN_MONTH_TABLE: ReadonlyArray<{
  month: number;
  name: string;
  code: string;
  days: number;
  day_offset: number;
}> = Object.freeze([
  { month: 1, name: 'Aurethea', code: 'AUR', days: 31, day_offset: 0 },
  { month: 2, name: 'Eilora', code: 'EIL', days: 30, day_offset: 31 },
  { month: 3, name: 'Rystara', code: 'RYS', days: 30, day_offset: 61 },
  { month: 4, name: 'Forthena', code: 'FOR', days: 31, day_offset: 91 },
  { month: 5, name: 'Venthyl', code: 'VEN', days: 30, day_offset: 122 },
  { month: 6, name: 'Lunareth', code: 'LUN', days: 30, day_offset: 152 },
  { month: 7, name: 'Morelyon', code: 'MOR', days: 31, day_offset: 182 },
  { month: 8, name: 'Thireon', code: 'THI', days: 30, day_offset: 213 },
  { month: 9, name: 'Solmyra', code: 'SOL', days: 30, day_offset: 243 },
  { month: 10, name: 'Curethea', code: 'CUR', days: 31, day_offset: 273 },
  { month: 11, name: 'Hyplora', code: 'HYP', days: 30, day_offset: 304 },
  { month: 12, name: 'Nytrion', code: 'NYT', days: 31, day_offset: 334 },
]);

const MONTH_LOOKUP = new Map<string, (typeof ASTHORTERAN_MONTH_TABLE)[number]>();
for (const m of ASTHORTERAN_MONTH_TABLE) {
  MONTH_LOOKUP.set(m.name.toLowerCase(), m);
  MONTH_LOOKUP.set(m.code.toLowerCase(), m);
}

function resolveAsthorteranSubyear(moonToken: string, dayNum: number): {
  astronomical_marker: string;
  subyear_month: number;
  subyear_day: number;
  subyear_day_of_year: number;
} | null {
  const spec = MONTH_LOOKUP.get(moonToken.toLowerCase());
  if (!spec) return null;
  if (!Number.isInteger(dayNum) || dayNum < 1 || dayNum > spec.days) return null;
  return {
    astronomical_marker: `${dayNum} ${spec.name}`,
    subyear_month: spec.month,
    subyear_day: dayNum,
    subyear_day_of_year: spec.day_offset + dayNum,
  };
}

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
  const marginSuffix = typeof t.uncertainty_years === 'number' ? ` ±${t.uncertainty_years}y` : '';
  if (t.start_axis !== null && t.end_axis !== null) {
    if (t.start_axis === t.end_axis) {
      const astroPrefix = t.astronomical_marker ? `${t.astronomical_marker} ` : '';
      return `${prefix}${astroPrefix}${formatAxisYear(t.start_axis)}${marginSuffix}`;
    }
    if (t.start_axis < 0 && t.end_axis < 0) {
      return `${prefix}${Math.abs(t.start_axis)}–${Math.abs(t.end_axis)} BAC${marginSuffix}`;
    }
    if (t.start_axis >= 0 && t.end_axis >= 0) {
      return `${prefix}${t.start_axis}–${t.end_axis} AC${marginSuffix}`;
    }
    return `${prefix}${formatAxisYear(t.start_axis)}–${formatAxisYear(t.end_axis)}${marginSuffix}`;
  }
  if (t.end_axis !== null) return `before ${formatAxisYear(t.end_axis + 1)}`;
  if (t.start_axis !== null) return `after ${formatAxisYear(t.start_axis - 1)}`;
  return t.original_date;
}

const ASTHORTERAN_MOONS = 'Aurethea|Eilora|Rystara|Forthena|Venthyl|Lunareth|Morelyon|Thireon|Solmyra|Curethea|Hyplora|Nytrion|AUR|EIL|RYS|FOR|VEN|LUN|MOR|THI|SOL|CUR|HYP|NYT';
const ASTHORTERAN_WEEKDAYS = 'Sparkday|Bonday|Veilday|Rootday|Starlitday';

/**
 * Deterministic parser for BAC/AC temporal expressions from Studio documents.
 * Supports exact points, exact intervals, cross-era spans (`28 BAC–25 AC`, `780 BAC–Year 0`),
 * approximate dates (`c. 900–700 BAC`, `circa 950 BAC`, `c. 950 ± 10 BAC`), bounded ranges
 * (`before 1057 BAC`, `after 1010 BAC`, `between 1050 and 1040 BAC`), Asthorteran astronomical
 * markers (`19 Thireon 138 AC`, `1048 BAC, Thireon 14, Rootday`, `1048 BAC · THI-14 · Rootday`),
 * and explicit unknowns (`Open Canon`, `Mythic`, `Unknown`).
 *
 * Detects inverted directional spans without silently rewriting them, keeps unordered `between X and Y`
 * ranges distinct from directional spans, never invents heuristic uncertainty windows, and rejects
 * incomplete spans, disjunctive date ambiguities, and invalid Asthorteran moon day numbers.
 */
export function parseBacAcExpression(raw: string): NormalizedTemporalValue | null {
  const cleaned = raw.replace(/\u00a0/g, ' ').replace(/\s+/g, ' ').trim();
  if (!cleaned) return null;

  // Reject incomplete trailing/leading open dashes (e.g. "1048 BAC–", "–1048 BAC") and ambiguous date disjunctions ("1048 BAC or 1050 BAC")
  if (/(?:–|--|-)\s*$/.test(cleaned) || /^(?:–|--|-)\s*\d/.test(cleaned)) return null;
  if (/\b(?:BAC|AC|CE|AD)\s*(?:or|\/)\s*(?:c\.|ca\.|circa|~)?\s*(?:Year\s+)?\d+/i.test(cleaned)) return null;
  if (/^(?:c\.|ca\.|circa|~)?\s*(?:Year\s+)?\d{1,5}\s*(?:or|\/)\s*\d{1,5}\s*(?:BAC|AC|CE|AD)\b/i.test(cleaned)) return null;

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

  // Detect explicit Earth CE/AD dates so they are NEVER parsed as BAC_AC.
  const earthSpan = /^(\d{4})\s*[–-]\s*(\d{4})\s*(?:CE|AD)\b/i.exec(cleaned);
  if (earthSpan) {
    const y1 = Number(earthSpan[1]);
    const y2 = Number(earthSpan[2]);
    return {
      calendar: 'EARTH_CE',
      precision: 'EXACT',
      start_axis: Math.min(y1, y2),
      end_axis: Math.max(y1, y2),
      original_date: cleaned,
      ...(y1 > y2 ? { inverted: true } : {}),
    };
  }
  const earthPoint = /^(\d{4})\s*(?:CE|AD)\b/i.exec(cleaned);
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

  // Unordered bounding ranges ("between 1040 and 1050 BAC", "between 1050 and 1040 BAC", "between 10 and 20 AC", "between 28 BAC and 25 AC")
  // Endpoints of "between X and Y" are unordered bounds, NEVER directional inverted event spans.
  const betweenCross = /^between\s+(\d{1,5})\s*(BAC|AC)\s+(?:and|to)\s+(\d{1,5})\s*(BAC|AC)\b/i.exec(body);
  if (betweenCross) {
    const aVal = betweenCross[2]!.toUpperCase() === 'BAC' ? bacYearToAxis(Number(betweenCross[1])) : acYearToAxis(Number(betweenCross[1]));
    const bVal = betweenCross[4]!.toUpperCase() === 'BAC' ? bacYearToAxis(Number(betweenCross[3])) : acYearToAxis(Number(betweenCross[3]));
    return {
      calendar: 'BAC_AC',
      precision: isApprox ? 'APPROXIMATE' : 'BOUNDED_RANGE',
      start_axis: Math.min(aVal, bVal),
      end_axis: Math.max(aVal, bVal),
      original_date: cleaned,
    };
  }
  const betweenSame = /^between\s+(\d{1,5})\s+(?:and|to)\s+(\d{1,5})\s*(BAC|AC)\b/i.exec(body);
  if (betweenSame) {
    const era = betweenSame[3]!.toUpperCase();
    const aVal = era === 'BAC' ? bacYearToAxis(Number(betweenSame[1])) : acYearToAxis(Number(betweenSame[1]));
    const bVal = era === 'BAC' ? bacYearToAxis(Number(betweenSame[2])) : acYearToAxis(Number(betweenSame[2]));
    return {
      calendar: 'BAC_AC',
      precision: isApprox ? 'APPROXIMATE' : 'BOUNDED_RANGE',
      start_axis: Math.min(aVal, bVal),
      end_axis: Math.max(aVal, bVal),
      original_date: cleaned,
    };
  }

  // Directional BAC–Year 0 or BAC–AC cross-era interval (e.g. "780 BAC–Year 0", "28 BAC–25 AC", or inverted "25 AC–28 BAC")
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

  // Directional BAC–BAC interval (e.g. "1048–1030 BAC", "c. 900--700 BAC", or inverted "1030–1048 BAC")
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

  // Directional AC–AC interval (e.g. "0–25+ AC", "109–138 AC", or inverted "138–109 AC")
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

  // Explicit source-declared uncertainty margin: e.g. "c. 950 ± 10 BAC", "950 +/- 10 BAC", "c. 950 BAC (±10 years)"
  const explicitMarginInline = /^(?:Year\s+)?(\d{1,5})\s*(?:±|\+\/-)\s*(\d{1,4})\s*(?:years?\s+)?(BAC|AC)\b/i.exec(body);
  if (explicitMarginInline) {
    const era = explicitMarginInline[3]!.toUpperCase();
    const axis = era === 'BAC' ? bacYearToAxis(Number(explicitMarginInline[1])) : acYearToAxis(Number(explicitMarginInline[1]));
    const margin = Number(explicitMarginInline[2]);
    return {
      calendar: 'BAC_AC',
      precision: 'APPROXIMATE',
      start_axis: axis,
      end_axis: axis,
      uncertainty_years: margin,
      original_date: cleaned,
    };
  }
  const explicitMarginParen = /^(?:Year\s+)?(\d{1,5})\s*(BAC|AC)\s*\(\s*(?:±|\+\/-)\s*(\d{1,4})\s*(?:years?|yrs?|y)?\s*\)/i.exec(body);
  if (explicitMarginParen) {
    const era = explicitMarginParen[2]!.toUpperCase();
    const axis = era === 'BAC' ? bacYearToAxis(Number(explicitMarginParen[1])) : acYearToAxis(Number(explicitMarginParen[1]));
    const margin = Number(explicitMarginParen[3]);
    return {
      calendar: 'BAC_AC',
      precision: 'APPROXIMATE',
      start_axis: axis,
      end_axis: axis,
      uncertainty_years: margin,
      original_date: cleaned,
    };
  }

  // Asthorteran astronomical + BAC/AC dates (all canonical formats from chronology-calendar-system.md):
  //  1. "19 Thireon 138 AC"
  //  2. "1048 BAC, Thireon 14" / "1048 BAC, Thireon 14, Rootday"
  //  3. "1048 BAC · THI-14 · Rootday" / "0 AC · AUR-01 · Sparkday"
  //  4. "Thireon 14, 1048 BAC"
  const astroDayMoonYear = new RegExp(`^(\\d{1,2})\\s+(${ASTHORTERAN_MOONS})\\s+(?:Year\\s+)?(\\d{1,5})\\s*(BAC|AC)\\b`, 'i').exec(body);
  if (astroDayMoonYear) {
    const sub = resolveAsthorteranSubyear(astroDayMoonYear[2]!, Number(astroDayMoonYear[1]));
    if (!sub) return null; // invalid Asthorteran moon day (e.g. 31 Eilora)
    const era = astroDayMoonYear[4]!.toUpperCase();
    const axis = era === 'BAC' ? bacYearToAxis(Number(astroDayMoonYear[3])) : acYearToAxis(Number(astroDayMoonYear[3]));
    return {
      calendar: 'BAC_AC',
      precision: isApprox ? 'APPROXIMATE' : 'EXACT',
      start_axis: axis,
      end_axis: axis,
      original_date: cleaned,
      ...sub,
    };
  }

  const astroYearMoonDay = new RegExp(`^(?:Year\\s+)?(\\d{1,5})\\s*(BAC|AC)\\s*(?:,|·|\\|)\\s*(${ASTHORTERAN_MOONS})[-\\s]+(\\d{1,2})(?:\\s*(?:,|·|\\|)\\s*(?:${ASTHORTERAN_WEEKDAYS}))?\\b`, 'i').exec(body);
  if (astroYearMoonDay) {
    const sub = resolveAsthorteranSubyear(astroYearMoonDay[3]!, Number(astroYearMoonDay[4]));
    if (!sub) return null;
    const era = astroYearMoonDay[2]!.toUpperCase();
    const axis = era === 'BAC' ? bacYearToAxis(Number(astroYearMoonDay[1])) : acYearToAxis(Number(astroYearMoonDay[1]));
    return {
      calendar: 'BAC_AC',
      precision: isApprox ? 'APPROXIMATE' : 'EXACT',
      start_axis: axis,
      end_axis: axis,
      original_date: cleaned,
      ...sub,
    };
  }

  const astroMoonDayYear = new RegExp(`^(${ASTHORTERAN_MOONS})\\s+(\\d{1,2}),\\s*(?:Year\\s+)?(\\d{1,5})\\s*(BAC|AC)\\b`, 'i').exec(body);
  if (astroMoonDayYear) {
    const sub = resolveAsthorteranSubyear(astroMoonDayYear[1]!, Number(astroMoonDayYear[2]));
    if (!sub) return null;
    const era = astroMoonDayYear[4]!.toUpperCase();
    const axis = era === 'BAC' ? bacYearToAxis(Number(astroMoonDayYear[3])) : acYearToAxis(Number(astroMoonDayYear[3]));
    return {
      calendar: 'BAC_AC',
      precision: isApprox ? 'APPROXIMATE' : 'EXACT',
      start_axis: axis,
      end_axis: axis,
      original_date: cleaned,
      ...sub,
    };
  }

  // Single BAC or AC point ("1125 BAC", "Year 949 BAC", "Year 109 AC", "0 AC", "Year 0")
  // Note: Never attach an invented uncertainty_years margin when `isApprox` has no source-declared bound.
  const singleEra = /^(?:Year\s+)?(\d{1,5})\s*(BAC|AC)\b/i.exec(body);
  if (singleEra) {
    const era = singleEra[2]!.toUpperCase();
    const axis = era === 'BAC' ? bacYearToAxis(Number(singleEra[1])) : acYearToAxis(Number(singleEra[1]));
    return {
      calendar: 'BAC_AC',
      precision: isApprox ? 'APPROXIMATE' : 'EXACT',
      start_axis: axis,
      end_axis: axis,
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

/**
 * Authoritative hard bounds `[min, max]` on the signed year axis.
 * Returns `null` whenever no authoritative outer bound exists (UNKNOWN precision or APPROXIMATE
 * date without a source-declared `uncertainty_years`), ensuring heuristic windows are never
 * fabricated into definitive contradiction claims.
 */
export function authoritativeHardBounds(t: NormalizedTemporalValue): { min: number; max: number } | null {
  if (t.precision === 'UNKNOWN' || t.calendar === 'MYTHIC_UNDATED') return null;
  if (t.precision === 'EXACT') {
    if (t.start_axis === null || t.end_axis === null) return null;
    return { min: t.start_axis, max: t.end_axis };
  }
  if (t.precision === 'BOUNDED_RANGE') {
    if (t.start_axis === null && t.end_axis === null) return null;
    return {
      min: t.start_axis === null ? Number.NEGATIVE_INFINITY : t.start_axis,
      max: t.end_axis === null ? Number.POSITIVE_INFINITY : t.end_axis,
    };
  }
  // APPROXIMATE: only bounded when the source explicitly declared a non-negative uncertainty margin.
  if (typeof t.uncertainty_years === 'number' && Number.isFinite(t.uncertainty_years) && t.uncertainty_years >= 0 && t.start_axis !== null && t.end_axis !== null) {
    return {
      min: t.start_axis - t.uncertainty_years,
      max: t.end_axis + t.uncertainty_years,
    };
  }
  return null;
}

function nominalBounds(t: NormalizedTemporalValue): { min: number; max: number } | null {
  if (t.start_axis === null && t.end_axis === null) return null;
  const margin = typeof t.uncertainty_years === 'number' && Number.isFinite(t.uncertainty_years) && t.uncertainty_years >= 0
    ? t.uncertainty_years
    : 0;
  return {
    min: t.start_axis === null ? Number.NEGATIVE_INFINITY : t.start_axis - margin,
    max: t.end_axis === null ? Number.POSITIVE_INFINITY : t.end_axis + margin,
  };
}

/**
 * Deterministic comparator for two normalized temporal claims on the SAME entity, predicate, and scope.
 * Never equates incompatible calendars, never equates distinct astronomical dates in the same year,
 * never invents heuristic uncertainty windows for approximate dates, and never treats an unknown date
 * as a contradiction.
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
  if (a.calendar === 'LOCAL_CIVILIZATIONAL') {
    const nameA = a.calendar_name?.trim();
    const nameB = b.calendar_name?.trim();
    if (!nameA || !nameB) {
      return {
        kind: 'INSUFFICIENT_EVIDENCE',
        reason: `Local civilizational calendar identity is unspecified on at least one claim (${nameA ?? 'unspecified'} vs ${nameB ?? 'unspecified'}); cannot equate unnamed local calendars.`,
      };
    }
    if (nameA !== nameB) {
      return {
        kind: 'INCOMPATIBLE_CALENDAR',
        reason: `Incompatible local civilizational calendars (${nameA} vs ${nameB}).`,
      };
    }
  }

  if (a.precision === 'EXACT' && b.precision === 'EXACT') {
    if (a.start_axis !== b.start_axis || a.end_axis !== b.end_axis) {
      return {
        kind: 'EXACT_CONFLICT',
        reason: `Authoritative exact dates disagree: ${formatTemporalValue(a)} vs ${formatTemporalValue(b)}.`,
      };
    }
    // Same exact year(s): distinguish exact year vs exact astronomical day-of-year!
    if (a.start_axis !== null && a.start_axis === a.end_axis) {
      const hasSubA = typeof a.subyear_day_of_year === 'number';
      const hasSubB = typeof b.subyear_day_of_year === 'number';
      if (hasSubA && hasSubB) {
        if (a.subyear_day_of_year === b.subyear_day_of_year) {
          return {
            kind: 'EXACT_AGREEMENT',
            reason: `Both sources record exact astronomical date ${formatTemporalValue(a)}.`,
          };
        }
        return {
          kind: 'EXACT_CONFLICT',
          reason: `Authoritative astronomical dates in the same year disagree: ${formatTemporalValue(a)} vs ${formatTemporalValue(b)}.`,
        };
      }
      if (hasSubA !== hasSubB) {
        return {
          kind: 'APPROXIMATE_COMPATIBLE',
          reason: `Exact year agrees (${formatAxisYear(a.start_axis)}) while one source specifies a finer astronomical date (${formatTemporalValue(a)} vs ${formatTemporalValue(b)}).`,
        };
      }
    }
    return {
      kind: 'EXACT_AGREEMENT',
      reason: `Both sources record exact date ${formatTemporalValue(a)}.`,
    };
  }

  // At least one side is APPROXIMATE or BOUNDED_RANGE.
  const ba = authoritativeHardBounds(a);
  const bb = authoritativeHardBounds(b);
  if (ba && bb) {
    if (ba.min <= bb.max && bb.min <= ba.max) {
      return {
        kind: 'APPROXIMATE_COMPATIBLE',
        reason: `Temporal claims are compatible within source-declared bounds (${formatTemporalValue(a)} vs ${formatTemporalValue(b)}).`,
      };
    }
    return {
      kind: 'DISJOINT_BOUNDS',
      reason: `Source-declared temporal bounds are strictly disjoint (${formatTemporalValue(a)} vs ${formatTemporalValue(b)}).`,
    };
  }

  // At least one side is APPROXIMATE with no authoritative uncertainty bound:
  // nominal overlap is compatible, while non-overlap preserves uncertainty (NEVER DISJOINT_BOUNDS).
  const na = nominalBounds(a);
  const nb = nominalBounds(b);
  if (na && nb && na.min <= nb.max && nb.min <= na.max) {
    return {
      kind: 'APPROXIMATE_COMPATIBLE',
      reason: `Approximate temporal reference overlaps nominal range without inventing a bound (${formatTemporalValue(a)} vs ${formatTemporalValue(b)}).`,
    };
  }
  return {
    kind: 'INSUFFICIENT_EVIDENCE',
    reason: `At least one approximate date lacks a source-defined uncertainty bound (${formatTemporalValue(a)} vs ${formatTemporalValue(b)}); uncertainty preserved without fabricating a contradiction.`,
  };
}

/**
 * Determine relative chronological position between two DISTINCT events on the same calendar.
 * Overlapping events return `'OVERLAPPING'` (never a contradiction by themselves).
 * Approximate dates without authoritative hard bounds never emit `'STRICTLY_BEFORE'` or `'STRICTLY_AFTER'`.
 * Same-year exact events with Asthorteran astronomical markers are ordered using the 12-moon 365-day calendar;
 * same-year year-only events return `'OVERLAPPING'` (sub-year ordering unknown).
 */
export function checkTemporalOverlap(a: NormalizedTemporalValue, b: NormalizedTemporalValue): TemporalOverlapKind {
  if (a.calendar !== b.calendar || a.precision === 'UNKNOWN' || b.precision === 'UNKNOWN') return 'UNKNOWN';
  if (a.calendar === 'MYTHIC_UNDATED' || b.calendar === 'MYTHIC_UNDATED') return 'UNKNOWN';
  if (a.calendar === 'LOCAL_CIVILIZATIONAL') {
    const nameA = a.calendar_name?.trim();
    const nameB = b.calendar_name?.trim();
    if (!nameA || !nameB || nameA !== nameB) return 'UNKNOWN';
  }
  const ba = authoritativeHardBounds(a);
  const bb = authoritativeHardBounds(b);
  if (!ba || !bb) {
    const na = nominalBounds(a);
    const nb = nominalBounds(b);
    if (na && nb && na.min <= nb.max && nb.min <= na.max) return 'OVERLAPPING';
    return 'UNKNOWN';
  }
  if (ba.max < bb.min) return 'STRICTLY_BEFORE';
  if (bb.max < ba.min) return 'STRICTLY_AFTER';
  if (
    a.precision === 'EXACT' && b.precision === 'EXACT'
    && ba.min === ba.max && bb.min === bb.max && ba.min === bb.min
    && typeof a.subyear_day_of_year === 'number' && typeof b.subyear_day_of_year === 'number'
  ) {
    if (a.subyear_day_of_year < b.subyear_day_of_year) return 'STRICTLY_BEFORE';
    if (a.subyear_day_of_year > b.subyear_day_of_year) return 'STRICTLY_AFTER';
    return 'OVERLAPPING';
  }
  return 'OVERLAPPING';
}

/**
 * Evaluate whether `earlier` strictly violates `earlier < later` (strict temporal prerequisite).
 * Returns `'VIOLATED'` ONLY when authoritative bounds (or same-year Asthorteran astronomical days)
 * deterministically prove `earlier` cannot precede `later`; returns `'SATISFIED'` when strictly before;
 * returns `'UNKNOWN'` when sub-year order is unknown (same year without astronomical dates) or when
 * approximate uncertainty prevents a deterministic contradiction.
 */
export function evaluateStrictPrecedence(
  earlier: NormalizedTemporalValue,
  later: NormalizedTemporalValue,
): 'SATISFIED' | 'VIOLATED' | 'UNKNOWN' {
  const rel = checkTemporalOverlap(earlier, later);
  if (rel === 'STRICTLY_BEFORE') return 'SATISFIED';
  if (rel === 'STRICTLY_AFTER') return 'VIOLATED';
  if (rel === 'UNKNOWN') return 'UNKNOWN';

  // Overlapping year intervals or same-year points:
  const ba = authoritativeHardBounds(earlier);
  const bb = authoritativeHardBounds(later);
  if (!ba || !bb) return 'UNKNOWN';
  // Same exact astronomical date (exact same day of exact same year): cannot be strictly earlier!
  if (
    earlier.precision === 'EXACT' && later.precision === 'EXACT'
    && ba.min === ba.max && bb.min === bb.max && ba.min === bb.min
    && typeof earlier.subyear_day_of_year === 'number' && typeof later.subyear_day_of_year === 'number'
    && earlier.subyear_day_of_year >= later.subyear_day_of_year
  ) {
    return 'VIOLATED';
  }
  // Multi-year exact interval where earlier starts strictly after later ends is already STRICTLY_AFTER above;
  // same year without sub-year precision (or overlapping multi-year intervals) remains UNKNOWN — NEVER impossible!
  return 'UNKNOWN';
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
 * Uses iterative Tarjan Strongly Connected Components (O(V + E)) plus per-SCC deterministic BFS
 * witness extraction so cycles of ANY length (including > 12 nodes) are guaranteed to be detected
 * with no arbitrary traversal depth bound. General narrative, participation, thematic, co-occurrence,
 * or causal graphs are NEVER evaluated as chronological cycles.
 */
export function detectStrictTemporalCycles(edges: readonly StrictTemporalEdge[]): TemporalCycle[] {
  const strictProd = edges
    .filter((e) => e.strict && e.source_side === 'production')
    .sort((a, b) => codeUnitCompare(`${a.earlier_id}|${a.later_id}|${a.id}`, `${b.earlier_id}|${b.later_id}|${b.id}`));

  const adj = new Map<string, StrictTemporalEdge[]>();
  const nodeSet = new Set<string>();
  for (const e of strictProd) {
    nodeSet.add(e.earlier_id);
    nodeSet.add(e.later_id);
    const list = adj.get(e.earlier_id) ?? [];
    list.push(e);
    adj.set(e.earlier_id, list);
  }

  const sortedNodes = [...nodeSet].sort(codeUnitCompare);

  // Iterative Tarjan SCC (zero recursion stack limit, guaranteed O(V + E))
  let nextIndex = 0;
  const indexOf = new Map<string, number>();
  const lowlink = new Map<string, number>();
  const onStack = new Set<string>();
  const tarjanStack: string[] = [];
  const sccs: string[][] = [];

  for (const root of sortedNodes) {
    if (indexOf.has(root)) continue;
    const callStack: Array<{ u: string; edgeIdx: number }> = [{ u: root, edgeIdx: 0 }];
    indexOf.set(root, nextIndex);
    lowlink.set(root, nextIndex);
    nextIndex++;
    tarjanStack.push(root);
    onStack.add(root);

    while (callStack.length > 0) {
      const frame = callStack[callStack.length - 1]!;
      const outgoing = adj.get(frame.u) ?? [];
      if (frame.edgeIdx < outgoing.length) {
        const v = outgoing[frame.edgeIdx]!.later_id;
        frame.edgeIdx++;
        if (!indexOf.has(v)) {
          indexOf.set(v, nextIndex);
          lowlink.set(v, nextIndex);
          nextIndex++;
          tarjanStack.push(v);
          onStack.add(v);
          callStack.push({ u: v, edgeIdx: 0 });
        } else if (onStack.has(v)) {
          lowlink.set(frame.u, Math.min(lowlink.get(frame.u)!, indexOf.get(v)!));
        }
      } else {
        callStack.pop();
        if (callStack.length > 0) {
          const parent = callStack[callStack.length - 1]!.u;
          lowlink.set(parent, Math.min(lowlink.get(parent)!, lowlink.get(frame.u)!));
        }
        if (lowlink.get(frame.u) === indexOf.get(frame.u)) {
          const comp: string[] = [];
          while (tarjanStack.length > 0) {
            const w = tarjanStack.pop()!;
            onStack.delete(w);
            comp.push(w);
            if (w === frame.u) break;
          }
          comp.sort(codeUnitCompare);
          sccs.push(comp);
        }
      }
    }
  }

  const seenCycleKeys = new Set<string>();
  const cycles: TemporalCycle[] = [];

  for (const scc of sccs) {
    const sccSet = new Set(scc);
    if (scc.length === 1) {
      const u = scc[0]!;
      const selfEdge = (adj.get(u) ?? []).find((e) => e.later_id === u);
      if (selfEdge) {
        const key = u;
        if (!seenCycleKeys.has(key)) {
          seenCycleKeys.add(key);
          cycles.push({ node_ids: [u], edges: [selfEdge], key });
        }
      }
      continue;
    }

    // Non-trivial SCC (size >= 2): guaranteed to contain at least one directed cycle of arbitrary length.
    // Extract canonical shortest elementary cycle anchored at the lexicographically smallest node in the SCC.
    const start = scc[0]!;
    const visited = new Set<string>();
    const prevNode = new Map<string, string>();
    const prevEdge = new Map<string, StrictTemporalEdge>();
    const queue: string[] = [];

    let closingEdge: StrictTemporalEdge | null = null;
    for (const firstEdge of adj.get(start) ?? []) {
      const next = firstEdge.later_id;
      if (!sccSet.has(next)) continue;
      if (next === start) {
        closingEdge = firstEdge;
        break;
      }
      if (!visited.has(next)) {
        visited.add(next);
        prevNode.set(next, start);
        prevEdge.set(next, firstEdge);
        queue.push(next);
      }
    }

    if (closingEdge) {
      const key = start;
      if (!seenCycleKeys.has(key)) {
        seenCycleKeys.add(key);
        cycles.push({ node_ids: [start], edges: [closingEdge], key });
      }
      continue;
    }

    let finalNode: string | null = null;
    let finalEdge: StrictTemporalEdge | null = null;
    let qHead = 0;
    while (qHead < queue.length && !finalEdge) {
      const u = queue[qHead++]!;
      for (const e of adj.get(u) ?? []) {
        const v = e.later_id;
        if (!sccSet.has(v)) continue;
        if (v === start) {
          finalNode = u;
          finalEdge = e;
          break;
        }
        if (!visited.has(v)) {
          visited.add(v);
          prevNode.set(v, u);
          prevEdge.set(v, e);
          queue.push(v);
        }
      }
    }

    if (finalNode && finalEdge) {
      const revNodes: string[] = [];
      const revEdges: StrictTemporalEdge[] = [finalEdge];
      let cur = finalNode;
      while (cur !== start) {
        revNodes.push(cur);
        const pe = prevEdge.get(cur)!;
        revEdges.push(pe);
        cur = prevNode.get(cur)!;
      }
      revNodes.push(start);
      const cycleNodes = revNodes.reverse();
      const cycleEdges = revEdges.reverse();
      const key = cycleNodes.join('->');
      if (!seenCycleKeys.has(key)) {
        seenCycleKeys.add(key);
        cycles.push({ node_ids: cycleNodes, edges: cycleEdges, key });
      }
    }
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

const NEGATED_CAUSAL_RE = /\b(?:did\s+not|does\s+not|do\s+not|was\s+not|were\s+not|is\s+not|are\s+not|not\s+deterministically|never|neither|without|no\s+evidence\s+that|cannot\s+be\s+assumed\s+to|failed\s+to|refuted\s+that)\b[^.;]{0,45}\b(?:cause[ds]?|causing|trigger(?:ed|s|ing)?|precipitat(?:ed|es|ing)?|lead(?:s|ing)?\s+to|led\s+to|result(?:ed|s|ing)?\s+in|gave\s+rise\s+to|provok(?:ed|es|ing)?)\b/i;
const PASSIVE_NEGATED_CAUSAL_RE = /\b(?:not|never)\s+(?:directly\s+)?(?:caused|triggered|precipitated|provoked)\s+by\b/i;
const HYPOTHETICAL_CAUSAL_RE = /\b(?:could|might|may|would|should|hypothetical(?:ly)?|potentially|possibly)\b[^.;]{0,40}\b(?:cause[ds]?|trigger(?:ed|s)?|precipitate[ds]?|lead\s+to|led\s+to|result(?:ed)?\s+in|give\s+rise\s+to|provoke[ds]?)\b/i;
const CONDITIONAL_CAUSAL_RE = /\b(?:if|assuming|suppose|were\s+to)\b[^.;]{0,80}\b(?:would|could|might|may)\b/i;
const BELIEF_FRAMING_RE = /\b(?:claimed|believed|alleged|allegedly|rumored|rumoured|speculated|speculate[ds]?|propaganda|argued|contended|insisted|maintained|suspected|accused|according\s+to\s+(?:rumor|rumour|propaganda|critics|commentators|some|in-world|faction))\b/i;

const PASSIVE_CAUSAL_CONNECTIVE_RE = /\b(?:(?:was|were|is|are)\s+)?(?:directly\s+)?(?:caused|triggered|precipitated|provoked)\s+by\b|\bresulted\s+from\b|\bstemmed\s+(?:directly\s+)?from\b/i;
const ACTIVE_CAUSAL_CONNECTIVE_RE = /\b(?:directly\s+)?caused\b|\b(?:directly\s+)?triggered\b|\b(?:directly\s+)?precipitated\b|\b(?:directly\s+)?led\s+to\b|\bresulted\s+in\b|\bgave\s+rise\s+to\b|\bdirectly\s+provoked\b/i;

/**
 * Evaluate whether a quoted source sentence objectively asserts a positive direct causal link
 * rather than negating causation, posing a hypothetical/conditional scenario, attributing an
 * unverified in-world belief/claim, or stating mere chronological sequence/co-occurrence.
 */
export function hasExplicitCausalStatement(quote: string): boolean {
  const q = quote.trim();
  if (!q) return false;
  if (NEGATED_CAUSAL_RE.test(q) || PASSIVE_NEGATED_CAUSAL_RE.test(q)) return false;
  if (HYPOTHETICAL_CAUSAL_RE.test(q) || CONDITIONAL_CAUSAL_RE.test(q)) return false;
  if (BELIEF_FRAMING_RE.test(q)) return false;
  return PASSIVE_CAUSAL_CONNECTIVE_RE.test(q) || ACTIVE_CAUSAL_CONNECTIVE_RE.test(q);
}

function entityMatchPatterns(entity: { id: string; name: string }): string[] {
  const candidates = new Set<string>();
  const add = (s: string) => {
    const clean = s.replace(/[–—]/g, '-').replace(/\s+/g, ' ').trim().toLowerCase();
    if (clean.length >= 3) candidates.add(clean);
  };
  add(entity.name);
  const noParens = entity.name.replace(/\([^)]*\)/g, '').trim();
  if (noParens) add(noParens);
  for (const m of entity.name.matchAll(/\(([^)]+)\)/g)) add(m[1]!);
  const slugTail = entity.id.split(':').pop()?.replace(/^evt-/, '').replace(/-/g, ' ');
  if (slugTail) add(slugTail);
  return [...candidates];
}

function clauseMentionsEntity(clause: string, entity: { id: string; name: string }): boolean {
  const normClause = clause.replace(/[–—]/g, '-').replace(/\s+/g, ' ').toLowerCase();
  const patterns = entityMatchPatterns(entity);
  for (const p of patterns) {
    if (normClause.includes(p)) return true;
  }
  // Also allow matching when all significant name words (>= 4 chars) appear in the clause
  const stop = new Set(['the', 'and', 'for', 'with', 'from', 'into', 'that', 'this', 'event', 'treaty', 'accord', 'crisis']);
  const words = entity.name
    .replace(/[–—]/g, ' ')
    .replace(/[^A-Za-z0-9\s]/g, ' ')
    .toLowerCase()
    .split(/\s+/)
    .filter((w) => w.length >= 4 && !stop.has(w));
  if (words.length >= 2 && words.every((w) => normClause.includes(w))) return true;
  return false;
}

/**
 * Verify that a source-grounded `CAUSES` edge is backed by an objective, unnegated, non-hypothetical
 * causal statement AND attributes the declared `source -> target` causal direction (rejecting quotes
 * about unrelated entities or reversed cause/effect direction).
 */
export function verifyCausalAttribution(
  rel: Pick<NarrativeRelationship, 'type' | 'verification' | 'causal_class' | 'source_side' | 'evidence_quote'>,
  sourceEntity: { id: string; name: string } | null | undefined,
  targetEntity: { id: string; name: string } | null | undefined,
): { valid: boolean; violation_reason?: string } {
  if (rel.type !== 'CAUSES' || rel.verification === 'CANDIDATE_HYPOTHESIS') {
    return { valid: true };
  }
  const quote = rel.evidence_quote?.trim() ?? '';
  if (!hasExplicitCausalStatement(quote)) {
    return {
      valid: false,
      violation_reason: 'Verified CAUSES relationship lacks an objective, unnegated, non-hypothetical causal statement in its cited quote; retain as CANDIDATE_HYPOTHESIS.',
    };
  }
  if (!sourceEntity || !targetEntity) {
    return {
      valid: false,
      violation_reason: 'Verified CAUSES relationship cannot verify entity role attribution without resolved source and target entities.',
    };
  }

  const passiveMatch = PASSIVE_CAUSAL_CONNECTIVE_RE.exec(quote);
  const activeMatch = !passiveMatch ? ACTIVE_CAUSAL_CONNECTIVE_RE.exec(quote) : null;
  const match = passiveMatch ?? activeMatch;
  if (!match || match.index === undefined) {
    return {
      valid: false,
      violation_reason: 'Verified CAUSES relationship quote could not be segmented into cause and effect clauses.',
    };
  }
  const left = quote.slice(0, match.index);
  const right = quote.slice(match.index + match[0].length);
  const causeClause = passiveMatch ? right : left;
  const effectClause = passiveMatch ? left : right;

  const srcInCause = clauseMentionsEntity(causeClause, sourceEntity);
  const tgtInEffect = clauseMentionsEntity(effectClause, targetEntity);
  if (srcInCause && tgtInEffect) {
    return { valid: true };
  }

  const srcInEffect = clauseMentionsEntity(effectClause, sourceEntity);
  const tgtInCause = clauseMentionsEntity(causeClause, targetEntity);
  if (srcInEffect && tgtInCause) {
    return {
      valid: false,
      violation_reason: `Cited causal quote reverses direction (${targetEntity.name} -> ${sourceEntity.name}) relative to declared edge (${sourceEntity.name} -> ${targetEntity.name}).`,
    };
  }
  return {
    valid: false,
    violation_reason: `Cited causal quote does not explicitly attribute ${sourceEntity.name} as cause and ${targetEntity.name} as effect; retain as CANDIDATE_HYPOTHESIS.`,
  };
}

/**
 * Deterministic classifier separating temporal order, participation, explicit historical influence,
 * explicit source-backed causation, candidate causal hypotheses, and mere co-occurrence.
 * Never promotes chronological precedence or co-occurrence into verified causation.
 */
export function classifyTemporalVsCausalLink(
  rel: Pick<NarrativeRelationship, 'type' | 'verification' | 'causal_class' | 'source_side'> & { evidence_quote?: string },
): {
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
    if (rel.verification !== 'CANDIDATE_HYPOTHESIS' && typeof rel.evidence_quote === 'string' && !hasExplicitCausalStatement(rel.evidence_quote)) {
      return {
        category: 'CANDIDATE_CAUSAL_HYPOTHESIS',
        valid: false,
        violation_reason: 'Verified CAUSES edge quote does not contain an objective, unnegated, non-hypothetical causal assertion.',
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
