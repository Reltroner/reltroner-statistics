/**
 * RS-AUTO-INTEGRITY-009 Phase D.2 — Canonical Numerical Normalization, Precision & Tolerance Contracts.
 *
 * Pure helpers shared by `fact-consistency.ts` for macroeconomic, demographic, ancestry, and
 * Spatial 3D fact families. All normalization rules derive strictly from documented NCCM V6.5
 * source contracts (never guessing units, currencies, price bases, or denominators).
 */

import { SHARE_TOLERANCE } from '../../domain/composition.ts';

export type ExtendedFactPredicate =
  | 'sovereign_foundation_year'
  | 'event_date_bac'
  | 'national_population'
  | 'national_land_area'
  | 'source_document_reference'
  | 'gdp_annual'
  | 'gdp_per_capita'
  | 'gdp_planet_share'
  | 'sdi'
  | 'income_gini'
  | 'real_gdp_growth'
  | 'population_growth_rate'
  | 'fertility_tfr'
  | 'mortality_metric'
  | 'primary_ancestry_share'
  | 'terrestrial_surface_share'
  | 'principal_habitat_share'
  | 'spatial_volume';

export const PHASE_D2_FACT_FAMILIES: readonly ExtendedFactPredicate[] = Object.freeze([
  'sovereign_foundation_year',
  'event_date_bac',
  'national_population',
  'national_land_area',
  'source_document_reference',
  'gdp_annual',
  'gdp_per_capita',
  'gdp_planet_share',
  'sdi',
  'income_gini',
  'real_gdp_growth',
  'population_growth_rate',
  'fertility_tfr',
  'mortality_metric',
  'primary_ancestry_share',
  'terrestrial_surface_share',
  'principal_habitat_share',
  'spatial_volume',
]);

export const EXPLICITLY_UNSUPPORTED_FORMATS: readonly string[] = Object.freeze([
  'Unrestricted narrative prose paragraphs outside deterministic Markdown tables, generated blocks, or timeline headings',
  'Archived V2/V3/V4 historical JSON snapshots and explicitly archived Markdown sections (preserved as provenance, not active canon)',
  'Deferred 18-nation individual country profiles (only the combined 18-nation residual aggregate is canon C)',
  'Unassigned 3D geometric fields (country border polygons, occupied/constructed/habitable volume km3 where null, marine habitat capacity, residence-by-depth distributions)',
  'Unratified empirical survey microdata (e.g., species-specific reproductive cohort ages, chain-volume real GDP deflators, within-band household consumption means)',
]);

export interface NormalizedNumericValue {
  value: number;
  canonicalUnit: string;
  /** Factor multiplying one original-unit step into canonical-unit step (for half-ULP rounding bounds). */
  unitScale: number;
  /** Default tight tolerance floor for exact-to-exact comparisons in canonical units. */
  minAbsTolerance: number;
  minRelTolerance: number;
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

const GDP_USD_TO_USD: Record<string, number> = {
  'usd': 1,
  'usd per year': 1,
  'usd annual': 1,
  'million usd': 1e6,
  'usd million': 1e6,
  'billion usd': 1e9,
  'usd billion': 1e9,
  'trillion usd': 1e12,
  'usd trillion': 1e12,
  'quadrillion usd': 1e15,
  'usd quadrillion': 1e15,
  'quintillion usd': 1e18,
  'usd quintillion': 1e18,
  'sextillion usd': 1e21,
  'usd sextillion': 1e21,
  'usd 10^21': 1e21,
  'usd 10²¹': 1e21,
  'usd 10^22': 1e22,
  'usd 10²²': 1e22,
  'usd 10^23': 1e23,
  'usd 10²³': 1e23,
};

const GDP_PER_CAPITA_USD_TO_USD: Record<string, number> = {
  'usd per sentient': 1,
  'usd per resident': 1,
  'usd per capita': 1,
  'usd/year': 1,
  'usd per resident per year': 1,
  'usd thousand per resident': 1e3,
  'thousand usd per resident': 1e3,
  'usd million per resident': 1e6,
  'million usd per resident': 1e6,
  'usd billion per resident': 1e9,
  'billion usd per resident': 1e9,
  'usd billion per sentient': 1e9,
};

const RATIO_OR_PERCENT_TO_PERCENT: Record<string, number> = {
  '%': 1,
  'percent': 1,
  'pct': 1,
  'percent of planetary gdp': 1,
  'percent per year': 1,
  '% per year': 1,
  'percent of national residents': 1,
  'percent of planetary residents': 1,
  'percent of terrestrial land area': 1,
  'percent of unique usual residents': 1,
  'ratio': 100,
  'ratio of planetary gdp': 100,
  'ratio per year': 100,
  'decimal ratio': 100,
};

const VOLUME_TO_KM3: Record<string, number> = {
  'km3': 1,
  'km³': 1,
  'cubic km': 1,
  'thousand km3': 1e3,
  'thousand km³': 1e3,
  'million km3': 1e6,
  'million km³': 1e6,
  'billion km3': 1e9,
  'billion km³': 1e9,
};

export function normUnitKey(unit: string): string {
  return unit.trim().toLowerCase().replace(/\s+/g, ' ');
}

/**
 * Count decimal places (or scientific-notation mantissa decimals with exponent adjustment)
 * in a printed numeric literal so legitimate display rounding (half-ULP) is never misflagged
 * as a contradiction and arbitrary wide tolerances are never used.
 */
export function inferSourcePrecision(rawLiteral: string): { decimals: number; scientificExp: number } | null {
  const cleaned = rawLiteral.replace(/,/g, '').trim();
  const sci = /^-?\d+(?:\.(\d+))?[eE]([+-]?\d+)$/.exec(cleaned);
  if (sci) {
    return { decimals: sci[1]?.length ?? 0, scientificExp: Number(sci[2]) };
  }
  const dec = /^-?\d+(?:\.(\d+))?$/.exec(cleaned);
  if (dec) {
    return { decimals: dec[1]?.length ?? 0, scientificExp: 0 };
  }
  return null;
}

/** Convert source precision into an exact half-ULP bound in canonical units. */
export function halfUlpInCanonicalUnit(
  decimals: number | null | undefined,
  unitScale: number,
  scientificExp = 0,
): number {
  if (decimals === null || decimals === undefined || !Number.isInteger(decimals) || decimals < 0) return 0;
  // 0.5005 * ULP avoids IEEE-754 boundary misses on exact midpoint rounds (e.g. .00005).
  return 0.5005 * Math.pow(10, scientificExp - decimals) * unitScale;
}

/**
 * Normalize a numeric value into its canonical family unit.
 * Returns null whenever the unit is unsupported or belongs to an incompatible scale/family
 * (e.g., 0–100 SDI vs 0–1 SDI, km² area vs km³ volume, non-USD local currency vs USD).
 */
export function normalizeNumericFact(
  val: number,
  unit: string,
  predicate: ExtendedFactPredicate,
  currency?: string,
): NormalizedNumericValue | null {
  if (!Number.isFinite(val)) return null;
  const key = normUnitKey(unit);

  switch (predicate) {
    case 'national_population': {
      const scale = POP_UNIT_TO_BILLION[key];
      return scale === undefined
        ? null
        : { value: val * scale, canonicalUnit: 'billion sentients', unitScale: scale, minAbsTolerance: 0, minRelTolerance: 1e-6 };
    }
    case 'national_land_area': {
      const scale = AREA_UNIT_TO_MILLION_KM2[key];
      return scale === undefined
        ? null
        : { value: val * scale, canonicalUnit: 'million km²', unitScale: scale, minAbsTolerance: 0, minRelTolerance: 1e-6 };
    }
    case 'gdp_annual': {
      const cur = (currency ?? (key.includes('usd') ? 'USD' : '')).toUpperCase();
      if (cur && cur !== 'USD') {
        // Non-USD currency stays strictly in its own currency unit (never silently converted to USD).
        return { value: val, canonicalUnit: `${cur} (${key})`, unitScale: 1, minAbsTolerance: 0, minRelTolerance: 1e-6 };
      }
      const scale = GDP_USD_TO_USD[key];
      return scale === undefined
        ? null
        : { value: val * scale, canonicalUnit: 'USD', unitScale: scale, minAbsTolerance: 0, minRelTolerance: 1e-6 };
    }
    case 'gdp_per_capita': {
      const cur = (currency ?? (key.includes('usd') ? 'USD' : '')).toUpperCase();
      if (cur && cur !== 'USD') {
        return { value: val, canonicalUnit: `${cur} per sentient (${key})`, unitScale: 1, minAbsTolerance: 0, minRelTolerance: 1e-6 };
      }
      const scale = GDP_PER_CAPITA_USD_TO_USD[key];
      return scale === undefined
        ? null
        : { value: val * scale, canonicalUnit: 'USD per sentient', unitScale: scale, minAbsTolerance: 0, minRelTolerance: 1e-6 };
    }
    case 'gdp_planet_share': {
      const scale = RATIO_OR_PERCENT_TO_PERCENT[key];
      return scale === undefined
        ? null
        : { value: val * scale, canonicalUnit: 'percent of planetary GDP', unitScale: scale, minAbsTolerance: 1e-6, minRelTolerance: 1e-6 };
    }
    case 'sdi': {
      // Strictly 0–1 scale; 0–100 or other scales are incompatible.
      if (key !== 'scale 0–1' && key !== 'scale 0-1' && key !== 'index 0–1' && key !== 'index 0-1') return null;
      return { value: val, canonicalUnit: 'scale 0–1', unitScale: 1, minAbsTolerance: 1e-6, minRelTolerance: 0 };
    }
    case 'income_gini': {
      // Strictly 0–1 coefficient; 0–100 Gini index is an incompatible scale unless converted explicitly by source.
      if (key !== 'coefficient 0–1' && key !== 'coefficient 0-1' && key !== 'scale 0–1' && key !== 'scale 0-1') return null;
      return { value: val, canonicalUnit: 'coefficient 0–1', unitScale: 1, minAbsTolerance: 1e-6, minRelTolerance: 0 };
    }
    case 'real_gdp_growth': {
      if (key.includes('cumulative')) return null;
      const scale = RATIO_OR_PERCENT_TO_PERCENT[key];
      return scale === undefined
        ? null
        : { value: val * scale, canonicalUnit: 'percent per year', unitScale: scale, minAbsTolerance: 1e-6, minRelTolerance: 1e-6 };
    }
    case 'population_growth_rate': {
      if (key.includes('cumulative')) return null;
      const scale = RATIO_OR_PERCENT_TO_PERCENT[key];
      return scale === undefined
        ? null
        : { value: val * scale, canonicalUnit: 'percent per year', unitScale: scale, minAbsTolerance: 1e-6, minRelTolerance: 1e-6 };
    }
    case 'fertility_tfr': {
      if (key !== 'births per woman' && key !== 'children per woman' && key !== 'tfr' && key !== 'children per sentient') return null;
      return { value: val, canonicalUnit: 'children per woman', unitScale: 1, minAbsTolerance: 1e-6, minRelTolerance: 0 };
    }
    case 'mortality_metric': {
      if (key === 'years' || key === 'year') {
        return { value: val, canonicalUnit: 'years', unitScale: 1, minAbsTolerance: 1e-6, minRelTolerance: 1e-6 };
      }
      if (key === 'deaths per 1000' || key === 'deaths per 1,000' || key === 'per 1000' || key === 'per 1,000') {
        return { value: val, canonicalUnit: 'deaths per 1000', unitScale: 1, minAbsTolerance: 1e-6, minRelTolerance: 1e-6 };
      }
      return null;
    }
    case 'primary_ancestry_share': {
      if (key !== '%' && key !== 'percent' && key !== 'pct' && key !== 'percent of national residents' && key !== 'percent of planetary residents') return null;
      return { value: val, canonicalUnit: 'percent of residents', unitScale: 1, minAbsTolerance: SHARE_TOLERANCE, minRelTolerance: 0 };
    }
    case 'terrestrial_surface_share': {
      if (key !== '%' && key !== 'percent' && key !== 'pct' && key !== 'percent of terrestrial land area') return null;
      return { value: val, canonicalUnit: 'percent of terrestrial land area', unitScale: 1, minAbsTolerance: SHARE_TOLERANCE, minRelTolerance: 0 };
    }
    case 'principal_habitat_share': {
      if (key !== '%' && key !== 'percent' && key !== 'pct' && key !== 'percent of unique usual residents') return null;
      return { value: val, canonicalUnit: 'percent of unique usual residents', unitScale: 1, minAbsTolerance: SHARE_TOLERANCE, minRelTolerance: 0 };
    }
    case 'spatial_volume': {
      const scale = VOLUME_TO_KM3[key];
      return scale === undefined
        ? null
        : { value: val * scale, canonicalUnit: 'km³', unitScale: scale, minAbsTolerance: 0, minRelTolerance: 1e-6 };
    }
    default:
      return { value: val, canonicalUnit: key, unitScale: 1, minAbsTolerance: 1e-6, minRelTolerance: 1e-6 };
  }
}

/**
 * Compare two normalized values from the same metric family using justified source-precision
 * tolerances. Half-ULP rounding bounds apply ONLY when a source carries explicit display rounding
 * precision; identical-precision integers never falsely agree across a 1-unit difference.
 */
export function withinJustifiedTolerance(
  a: NormalizedNumericValue,
  b: NormalizedNumericValue,
  aDecimals?: number | null,
  bDecimals?: number | null,
  aSciExp = 0,
  bSciExp = 0,
): { equal: boolean; tolerance: number; diff: number } {
  const diff = Math.abs(a.value - b.value);
  const baseTol = Math.max(
    a.minAbsTolerance,
    b.minAbsTolerance,
    Math.max(a.minRelTolerance, b.minRelTolerance) * Math.max(1, Math.abs(a.value), Math.abs(b.value)),
  );
  const aHalf = halfUlpInCanonicalUnit(aDecimals, a.unitScale, aSciExp);
  const bHalf = halfUlpInCanonicalUnit(bDecimals, b.unitScale, bSciExp);
  // Sum half-ULP bounds when sources were independently rounded to display precision,
  // except two 0-decimal integers of identical unitScale where diff >= 1 is always material.
  const roundingTol =
    aDecimals === 0 && bDecimals === 0 && aSciExp === 0 && bSciExp === 0 && a.unitScale === b.unitScale
      ? 0
      : aHalf + bHalf;
  const tolerance = Math.max(baseTol, roundingTol);
  return { equal: diff <= tolerance, tolerance, diff };
}
