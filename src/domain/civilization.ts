export const CIVILIZATION_DOMAINS = {
  species: 'Species & ancestry', spatial: 'Spatial 3D', structure: 'Structure', energy: 'Energy',
  economy: 'Economy', mobility: 'Mobility', connectivity: 'Connectivity', resources: 'Resources & environment',
  governance: 'Governance & diplomacy', security: 'Security', resilience: 'Resilience', worlds: 'Worlds',
  history: 'History', methodology: 'Methodology',
} as const;

export const HEIGHT_CLASSES = ['S1', 'S2', 'S3', 'S4', 'S5', 'S6'] as const;
export const BUILDING_FUNCTIONS = {
  apartment: 'Apartments', hotel: 'Hotels', office: 'Offices', industry: 'Industrial buildings',
  manufacturing: 'Manufacturing facilities', military_barracks: 'Military barracks', police: 'Police facilities',
  fire_rescue: 'Fire and rescue facilities', hospital: 'Hospitals', education: 'Education facilities',
  other_public: 'Other public facilities', vertical_garden: 'Vertical gardens', aquafarm: 'Aquafarms',
  land_livestock: 'Land livestock facilities', other: 'Other buildings', mixed_use: 'Mixed-use buildings',
  unclassified: 'Unclassified function',
} as const;
export type BuildingFunction = keyof typeof BUILDING_FUNCTIONS;

/** Compare validated decimal strings without rounding two large integers to the same number. */
export function compareCivilizationDecimals(a: string, b: string): number {
  function magnitude(value: string) {
    const negative = value.startsWith('-');
    const [mantissa = '', exponent = '0'] = (negative ? value.slice(1) : value).toLowerCase().split('e');
    const [whole = '', fraction = ''] = mantissa.split('.');
    const digits = whole + fraction;
    const first = digits.search(/[1-9]/);
    return { sign: first < 0 ? 0 : negative ? -1 : 1, order: BigInt(exponent) + BigInt(whole.length - first), digits: digits.slice(first) };
  }
  const x = magnitude(a), y = magnitude(b);
  if (x.sign !== y.sign) return x.sign - y.sign;
  if (x.sign === 0) return 0;
  if (x.order !== y.order) return x.sign * (x.order < y.order ? -1 : 1);
  const length = Math.max(x.digits.length, y.digits.length);
  const left = x.digits.padEnd(length, '0'), right = y.digits.padEnd(length, '0');
  return left === right ? 0 : x.sign * (left < right ? -1 : 1);
}
export type HeightClass = typeof HEIGHT_CLASSES[number];
export interface HeightRange {
  id: HeightClass;
  lower: number;
  upper: number | null;
  includes_lower: boolean;
  includes_upper: boolean;
}
export interface HeightRegistry {
  version: string;
  measured_height: string;
  source_pointer: string;
  ranges: readonly HeightRange[];
}

/** Bounds are sourced and versioned independently of representative heights. */
export function validHeightRegistry(registry: HeightRegistry): boolean {
  const { ranges } = registry;
  return Boolean(registry.version && registry.measured_height && registry.source_pointer) &&
    ranges.length === HEIGHT_CLASSES.length && ranges.every((range, i) => {
      const next = ranges[i + 1];
      return range.id === HEIGHT_CLASSES[i] && Number.isFinite(range.lower) && range.lower >= 0 &&
        (range.upper === null ? !next && !range.includes_upper : Number.isFinite(range.upper) && range.upper > range.lower) &&
        (!next || (range.upper === next.lower && range.includes_upper !== next.includes_lower));
    });
}

export function classifyHeight(asset: { kind: string; height_m: number | null; definition: string }, registry: HeightRegistry | null): HeightClass | 'UNCLASSIFIED' {
  const h = asset.height_m;
  if (!registry || !validHeightRegistry(registry) || asset.kind !== 'building' || asset.definition !== registry.measured_height ||
      h === null || !Number.isFinite(h)) return 'UNCLASSIFIED';
  return registry.ranges.find((r) => (h > r.lower || (r.includes_lower && h === r.lower)) &&
    (r.upper === null || h < r.upper || (r.includes_upper && h === r.upper)))?.id ?? 'UNCLASSIFIED';
}

interface CensusBuilding {
  id: string;
  kind: 'building';
  height_m: number | null;
  definition: string;
  primary_function: BuildingFunction | null;
  secondary_functions?: readonly BuildingFunction[];
}

/** One explicitly complete, same-period unique asset inventory. Marginals alone cannot yield a joint census. */
export function countBuildingCensus(census: {
  country_id: string;
  period: string;
  scope: string;
  expected_unique_stock: number | null;
  buildings: readonly CensusBuilding[];
}, registry: HeightRegistry | null) {
  const { buildings, expected_unique_stock } = census;
  if (!registry || !validHeightRegistry(registry) || !census.country_id || !census.period || !census.scope ||
      expected_unique_stock !== buildings.length) return null;
  const ids = new Set<string>();
  const cells = new Map<HeightClass | 'UNCLASSIFIED', Map<BuildingFunction, number>>();
  const functions = Object.keys(BUILDING_FUNCTIONS) as BuildingFunction[];
  for (const height of [...HEIGHT_CLASSES, 'UNCLASSIFIED'] as const) {
    cells.set(height, new Map(functions.map((fn) => [fn, 0])));
  }
  for (const building of buildings) {
    const primary = building.primary_function ?? 'unclassified';
    if (building.kind !== 'building' || !building.id || ids.has(building.id) || !Object.hasOwn(BUILDING_FUNCTIONS, primary)) {
      throw new Error(`Invalid or duplicate census building: ${building.id}`);
    }
    ids.add(building.id);
    const row = cells.get(classifyHeight(building, registry))!;
    row.set(primary, row.get(primary)! + 1);
  }
  return cells;
}
