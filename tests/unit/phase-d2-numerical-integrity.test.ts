/**
 * RS-AUTO-INTEGRITY-009 Phase D.2 — 20 deterministic regression scenarios for extended
 * cross-domain numerical integrity (macroeconomic, demographic, ancestry, and Spatial 3D metrics).
 *
 * Zero network I/O: all snapshots are deterministic in-memory Git object fixtures.
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import { CreativeArtifactSchema } from '../../src/contracts/schemas.ts';
import {
  CREATIVE_RULES_VERSION,
  compareComparableFacts,
  extractNccmFacts,
  runFactConsistencyAudit,
  verifyCreativeEvidence,
  type ComparableFact,
} from '../../src/engine/creative-intelligence/index.ts';
import { NCCM_DATASET_PATH } from '../../src/engine/observations.ts';
import { handleRest } from '../../src/api/http.ts';
import { ORIGIN, apiArtifacts, fakeEnv } from '../fixtures/api-fixture.ts';
import { SHA_A, creativeWorld } from '../fixtures/creative-fixture.ts';
import { nccmFixture } from '../fixtures/nccm-fixture.ts';

function makeFact(overrides: Partial<ComparableFact> = {}): ComparableFact {
  return {
    entity_id: 'country:reltronland',
    entity_label: 'Reltronland',
    predicate: 'gdp_annual',
    value: { type: 'number', value: 4.7448998686935e22 },
    unit: 'USD',
    scope: 'nominal_usd_v6_annual',
    temporal_ref: 'Year 0',
    calendar: 'BAC',
    canon_status: 'CANON_OBSERVED',
    source_side: 'production',
    repository: 'Reltroner/reltroner-studio',
    commit_sha: SHA_A,
    path: NCCM_DATASET_PATH,
    blob_sha: '1'.repeat(40),
    line: null,
    locator: 'countries_14[Reltronland].gdp_usd_annual_V6',
    quote: 'countries_14[Reltronland].gdp_usd_annual_V6 = 4.7448998686935e+22 USD',
    rule_id: 'FACT-NCCM-GDP-ANNUAL',
    narrative_framing: 'AUTHORITATIVE',
    currency: 'USD',
    price_basis: 'nominal_v6',
    ...overrides,
  };
}

function v65CountryRecord(overrides: Record<string, unknown> = {}) {
  return {
    name: 'Reltronland',
    source: 'content/factions/reltronland.md',
    population_billion: 855,
    land_area_million_km2: 104,
    sdi: 0.984,
    sdi_individual_component: 0.978,
    sdi_institution_component: 0.993,
    ancestry_primary_pct: { depeisit: 64, cistheta: 22, cosmeilian: 4, native: 5, phantomkind: 2, other: 3 },
    fx: { code: 'REL', usd_per_local_unit: 114.26 },
    gdp_planet_share: 0.42,
    gdp_usd_annual_V6: 4.7448998686935e22,
    gdp_per_capita_usd_V6: 55495904897,
    gni_per_capita_usd_proxy_V6: 55495904897,
    income_gini: 0.39,
    government_debt_to_gdp: 0.85,
    unemployment_rate: 0.015,
    annual_inflation: 0.003,
    real_gdp_growth: 0.0401,
    urbanization: 0.975,
    median_age_years: 254,
    life_expectancy_years: 498,
    tfr_candidate: 1.15,
    education_access_proxy: 0.992,
    carbon_tonnes_per_capita: 4.3,
    specialization_factor: null,
    canon_status: 'C',
    spatial_3d_canon: {
      status: 'C_creator_ratified_2026-11-01',
      reference: 'Year 0',
      land_surface_pct: {
        nature_minimal_intervention: 58,
        urban_active: 15,
        urban_operational_low_or_biological_zero: 14,
        urban_dormant: 13,
      },
      principal_habitat_pct: {
        surface_land: 70,
        underground: 22,
        underwater: 2,
        floating: 6,
      },
      land_footprint_denominator: 'national terrestrial area only',
      habitat_denominator: 'unique usual residents of country',
      polygon: null,
      constructed_volume_km3: null,
      habitable_volume_km3: null,
    },
    ...overrides,
  };
}

function v65Nccm(relOverrides: Record<string, unknown> = {}, extraC5: Record<string, unknown> = {}) {
  const base = nccmFixture() as Record<string, unknown>;
  base.schema_version = 'NCCM-V6.5-foundation-fertility-growth-reconciled';
  const c14 = base.countries_14 as Array<Record<string, unknown>>;
  // Fix Alpha SDI components so 0.6*0.975 + 0.4*0.9875 = 0.98 exact under V6.5
  c14[0]!.sdi_individual_component = 0.975;
  c14[0]!.sdi_institution_component = 0.9875;
  c14.push(v65CountryRecord(relOverrides));
  const c5 = base.countries_5 as Array<Record<string, unknown>>;
  c5.push({
    name: 'Scenrepolia',
    source: 'content/factions/scenrepolia.md',
    population_billion: 88,
    land_area_million_km2: 100,
    sdi: 0.956,
    sdi_individual_component: 0.954,
    sdi_institution_component: 0.959,
    ancestry_primary_pct: null,
    income_gini: null,
    life_expectancy_years: null,
    fx: { code: 'SCI', usd_per_local_unit: 94.3 },
    gdp_planet_share: 0.01270966,
    gdp_usd_annual_V6: 1.435858609123e21,
    gdp_per_capita_usd_V6: 16316575103.67,
    gni_per_capita_usd_proxy_V6: 16316575103.67,
    real_gdp_growth: 0.0425,
    tfr_candidate: 1.66,
    canon_status: 'C',
    spatial_3d_canon: {
      status: 'C_creator_ratified_2026-11-01',
      reference: 'Year 0',
      land_surface_pct: {
        nature_minimal_intervention: 74,
        urban_active: 10,
        urban_operational_low_or_biological_zero: 9,
        urban_dormant: 7,
      },
      principal_habitat_pct: {
        surface_land: 78,
        underground: 14,
        underwater: 3,
        floating: 5,
      },
      polygon: null,
      constructed_volume_km3: null,
      habitable_volume_km3: null,
    },
    ...extraC5,
  });
  return base;
}

function fullRelProfile(opts: {
  sdi?: string;
  sdiInd?: string;
  sdiInst?: string;
  gdp?: string;
  gdpShare?: string;
  gdpPc?: string;
  gini?: string;
  growth?: string;
  tfr?: string;
  lifeExp?: string;
  depeisitPct?: string;
  depeisitHeadcount?: string;
  naturePct?: string;
  surfaceLandPct?: string;
  surfaceLandHeadcount?: string;
  extraMacroRows?: string[];
} = {}): string {
  return [
    '---',
    'title: "Reltronland — Country Profile"',
    '---',
    '',
    '<!-- BEGIN NCCM_V6_5_CANON_C_AUTOGENERATED -->',
    '## NCCM V6.5 — Ratified Year 0 National Data (C)',
    '',
    '| Canonical Year 0 indicator | Value |',
    '|---|---:|',
    '| Resident sentients | **855 billion** |',
    `| National SDI | **${opts.sdi ?? '0.984'}** |`,
    `| SDI individual capability component | ${opts.sdiInd ?? '0.9780'} |`,
    `| SDI institutional quality component | ${opts.sdiInst ?? '0.9930'} |`,
    `| Total fertility rate (national, C) | **${opts.tfr ?? '1.15'}** |`,
    `| Real GDP growth (Year 0, C) | **${opts.growth ?? '4.01%'}** |`,
    `| Annual nominal GDP (Canon C) | **${opts.gdp ?? 'USD 4.744899868694e+22'}** |`,
    `| National share of planetary GDP | **${opts.gdpShare ?? '42.000000%'}** |`,
    `| GDP per resident per year | **${opts.gdpPc ?? 'USD 55.495905 billion'}** |`,
    '| Land area | **104 million km²** |',
    `| Period life expectancy | **${opts.lifeExp ?? '498 years'}** |`,
    `| Income Gini | **${opts.gini ?? '0.390'}** |`,
    '| Foundation | **1125 BAC** (sovereign foundation) |',
    ...(opts.extraMacroRows ?? []),
    '',
    '### Exclusive primary ancestry, six categories (C)',
    '',
    '| Ancestry class | National resident share | Derived residents (billions) |',
    '|---|---:|---:|',
    `| Depeisit | **${opts.depeisitPct ?? '64%'}** | **${opts.depeisitHeadcount ?? '547.200'}** |`,
    '| Cistheta | **22%** | **188.100** |',
    '| Cosmeilian | **4%** | **34.200** |',
    '| Native Asthorteran | **5%** | **42.750** |',
    '| Phantomkind / Spiritual Hybrid | **2%** | **17.100** |',
    '| Other | **3%** | **25.650** |',
    '| **Total primary residents** | **100%** | **855.000** |',
    '',
    '### NCCM V6.5 — Spatial 3D composition (Canon C, Year 0)',
    '',
    '| Surface class | Share |',
    '|---|---:|',
    `| Natural low-intervention | **${opts.naturePct ?? '58%'}** |`,
    '| Active built urban | **15%** |',
    '| Operational low/biological-zero built urban | **14%** |',
    '| Dormant built urban | **13%** |',
    '| **Total terrestrial land** | **100%** |',
    '',
    '| Home habitat | Share | Derived residents (billion) |',
    '|---|---:|---:|',
    `| Land surface | **${opts.surfaceLandPct ?? '70%'}** | **${opts.surfaceLandHeadcount ?? '598.50'}** |`,
    '| Underground | **22%** | **188.10** |',
    '| Underwater | **2%** | **17.10** |',
    '| Floating | **6%** | **51.30** |',
    '| **Total primary residents** | **100%** | **855.00** |',
    '<!-- END NCCM_V6_5_CANON_C_AUTOGENERATED -->',
    '',
  ].join('\n');
}

test('D2-1: equivalent GDP units across USD, USD 10^21, and trillion USD yield COMPATIBLE_AGREEMENT', () => {
  const usdExact = makeFact({ value: { type: 'number', value: 4.7448998686935e22 }, unit: 'USD' });
  const usdSextillion = makeFact({
    path: 'content/statistics/asthortera_identity.md', line: 91, locator: 'content/statistics/asthortera_identity.md#L91',
    value: { type: 'number', value: 47.448998686935 }, unit: 'USD 10^21', rule_id: 'FACT-CONCORDANCE-GDP',
  });
  const usdTrillion = makeFact({
    path: 'content/factions/reltronland.md', line: 36, locator: 'content/factions/reltronland.md#L36',
    value: { type: 'number', value: 47448998686.935 }, unit: 'trillion USD', rule_id: 'FACT-PROFILE-GDP-ANNUAL',
  });
  assert.equal(compareComparableFacts(usdExact, usdSextillion).outcome, 'COMPATIBLE_AGREEMENT');
  assert.equal(compareComparableFacts(usdExact, usdTrillion).outcome, 'COMPATIBLE_AGREEMENT');
});

test('D2-2: different GDP economic definitions (nominal vs PPP) yield INCOMPATIBLE_MEASUREMENT', () => {
  const nominal = makeFact({ price_basis: 'nominal_v6' });
  const ppp = makeFact({
    path: 'content/factions/reltronland.md', line: 50, locator: 'content/factions/reltronland.md#L50',
    value: { type: 'number', value: 6.1e22 }, price_basis: 'ppp_international_usd',
  });
  assert.equal(compareComparableFacts(nominal, ppp).outcome, 'INCOMPATIBLE_MEASUREMENT');
});

test('D2-3: same nominal value in different currencies (USD vs REL) yields INCOMPATIBLE_UNIT', () => {
  const usd = makeFact({ value: { type: 'number', value: 100 }, unit: 'USD billion', currency: 'USD' });
  const rel = makeFact({
    path: 'content/factions/reltronland.md', line: 50, locator: 'content/factions/reltronland.md#L50',
    value: { type: 'number', value: 100 }, unit: 'REL billion', currency: 'REL',
  });
  assert.equal(compareComparableFacts(usd, rel).outcome, 'INCOMPATIBLE_UNIT');
});

test('D2-4: GDP per capita with mismatching population denominator yields INCOMPATIBLE_SCOPE', () => {
  const pc855 = makeFact({
    predicate: 'gdp_per_capita', value: { type: 'number', value: 55495904897 },
    unit: 'USD per sentient', scope: 'nominal_usd_v6_per_resident', denominator: 'national_resident_sentients_855B',
  });
  const pc900 = makeFact({
    path: 'content/factions/reltronland.md', line: 38, locator: 'content/factions/reltronland.md#L38',
    predicate: 'gdp_per_capita', value: { type: 'number', value: 52721109652 },
    unit: 'USD per sentient', scope: 'nominal_usd_v6_per_resident', denominator: 'national_resident_sentients_900B',
  });
  assert.equal(compareComparableFacts(pc855, pc900).outcome, 'INCOMPATIBLE_SCOPE');
});

test('D2-5: legitimately rounded numerical values agree within justified source-precision half-ULP tolerance', async () => {
  const nccm = v65Nccm();
  const relProfile = fullRelProfile(); // USD 4.744899868694e+22 (12 sci decimals) and USD 55.495905 billion (6 decimals)
  const concordance = [
    '---',
    'title: "Planet Asthortera"',
    '---',
    '<!-- BEGIN NCCM_V65_PLANETARY_CROSSDOC -->',
    '| Country | Residents B | Planet residents % | SDI | TFR proxy | Year 0 real GDP growth | Nominal GDP (USD 10²¹) |',
    '|---|---:|---:|---:|---:|---:|---:|',
    '| Reltronland | 855 | 19.3790% | 0.984 | 1.15 | 4.01% | 47.4490 |',
    '<!-- END NCCM_V65_PLANETARY_CROSSDOC -->',
  ].join('\n');
  const world = await creativeWorld({
    production: {
      [NCCM_DATASET_PATH]: JSON.stringify(nccm),
      'content/factions/reltronland.md': relProfile,
      'content/statistics/asthortera_identity.md': concordance,
    },
    remodeling: {
      [NCCM_DATASET_PATH]: JSON.stringify(nccm),
      'content/factions/reltronland.md': relProfile,
      'content/statistics/asthortera_identity.md': concordance,
    },
  });
  const relContradictions = world.creative.audit_findings.filter(
    (f) => f.classification === 'VERIFIED_CONTRADICTION' && f.title.includes('Reltronland'),
  );
  assert.deepEqual(relContradictions, [], 'Rounded 47.4490 (USD 10^21), 4.744899868694e+22, and 55.495905B must agree');
});

test('D2-6: material numerical contradictions (GDP, SDI, Gini, TFR, real growth) emit VERIFIED_CONTRADICTION with dual evidence', async () => {
  const nccm = v65Nccm();
  const badProfile = fullRelProfile({
    sdi: '0.910',
    gdp: 'USD 5.200000000000e+22',
    gini: '0.510',
    tfr: '1.80',
    growth: '6.50%',
  });
  const world = await creativeWorld({
    production: {
      [NCCM_DATASET_PATH]: JSON.stringify(nccm),
      'content/factions/reltronland.md': badProfile,
    },
    remodeling: {
      [NCCM_DATASET_PATH]: JSON.stringify(nccm),
      'content/factions/reltronland.md': badProfile,
    },
  });
  const relConflicts = world.creative.audit_findings.filter(
    (f) => f.classification === 'VERIFIED_CONTRADICTION' && f.title.includes('Reltronland'),
  );
  assert.equal(relConflicts.length, 5, `Expected 5 material numerical contradictions, got ${relConflicts.map((f) => f.title).join('; ')}`);
  for (const c of relConflicts) {
    assert.equal(c.is_defect, true);
    assert.equal(c.evidence_mode, 'CROSS_CLAIM');
    assert.equal(c.passages.length, 2);
  }
  const integrity = await verifyCreativeEvidence(world.creative, {
    production: world.prod, remodeling: world.draft, graph: world.graph, stats: world.stats,
  });
  assert.deepEqual(integrity.violations, []);
});

test('D2-7: Year 0 versus a historical (1010 BAC) or projected (Year +100) period yields HISTORICAL_VARIATION', () => {
  const y0 = makeFact({ predicate: 'mortality_metric', value: { type: 'number', value: 475 }, unit: 'years', scope: 'period_life_expectancy', temporal_ref: 'Year 0', currency: undefined, price_basis: undefined });
  const hist1010 = makeFact({
    path: 'content/statistics/asthortera_identity.md', line: 40, locator: 'content/statistics/asthortera_identity.md#L40',
    predicate: 'mortality_metric', value: { type: 'number', value: 80 }, unit: 'years', scope: 'period_life_expectancy', temporal_ref: '1010 BAC', currency: undefined, price_basis: undefined,
  });
  const proj100 = makeFact({
    path: 'content/statistics/asthortera_identity.md', line: 45, locator: 'content/statistics/asthortera_identity.md#L45',
    predicate: 'mortality_metric', value: { type: 'number', value: 520 }, unit: 'years', scope: 'period_life_expectancy', temporal_ref: 'Year +100', currency: undefined, price_basis: undefined,
  });
  assert.equal(compareComparableFacts(y0, hist1010).outcome, 'HISTORICAL_VARIATION');
  assert.equal(compareComparableFacts(y0, proj100).outcome, 'HISTORICAL_VARIATION');
});

test('D2-8: canon versus remodeling proposal divergence never emits VERIFIED_CONTRADICTION', async () => {
  const prodNccm = v65Nccm();
  const draftNccm = v65Nccm({ sdi: 0.991, gdp_usd_annual_V6: 5.5e22, income_gini: 0.31 });
  const relProfile = fullRelProfile();
  const world = await creativeWorld({
    production: { [NCCM_DATASET_PATH]: JSON.stringify(prodNccm), 'content/factions/reltronland.md': relProfile },
    remodeling: { [NCCM_DATASET_PATH]: JSON.stringify(draftNccm), 'content/factions/reltronland.md': relProfile },
  });
  assert.equal(
    world.creative.audit_findings.some((f) => f.classification === 'VERIFIED_CONTRADICTION' && f.title.includes('Reltronland')),
    false,
  );
  const audit = await runFactConsistencyAudit({
    production: world.prod, remodeling: world.draft, stats: world.stats, entities: world.creative.entities,
  });
  assert.ok(audit.coverage.proposal_comparisons > 0, 'Remodeling comparisons must be counted separately as proposal comparisons');
});

test('D2-9: real GDP growth, population growth rate, and fertility TFR remain strictly distinct metrics', () => {
  const gdpGrowth = makeFact({ predicate: 'real_gdp_growth', value: { type: 'number', value: 4.01 }, unit: 'percent per year', scope: 'annual_real_gdp_growth_v65', currency: undefined, price_basis: undefined });
  const popGrowth = makeFact({ predicate: 'population_growth_rate', value: { type: 'number', value: 1.2 }, unit: 'percent per year', scope: 'annual_resident_population_growth', currency: undefined, price_basis: undefined });
  const tfr = makeFact({ predicate: 'fertility_tfr', value: { type: 'number', value: 1.15 }, unit: 'children per woman', scope: 'national_tfr_proxy_v65', currency: undefined, price_basis: undefined });
  assert.equal(compareComparableFacts(gdpGrowth, popGrowth).outcome, 'NOT_COMPARABLE');
  assert.equal(compareComparableFacts(popGrowth, tfr).outcome, 'NOT_COMPARABLE');
  assert.equal(compareComparableFacts(gdpGrowth, tfr).outcome, 'NOT_COMPARABLE');
});

test('D2-10: SDI or Gini with incompatible scale (0–1 vs 0–100) or definition yields INCOMPATIBLE_UNIT / INCOMPATIBLE_SCOPE', () => {
  const sdiUnit = makeFact({ predicate: 'sdi', value: { type: 'number', value: 0.984 }, unit: 'scale 0–1', scope: 'national_sdi_composite', currency: undefined, price_basis: undefined });
  const sdi100 = makeFact({
    path: 'content/factions/reltronland.md', line: 30, locator: 'content/factions/reltronland.md#L30',
    predicate: 'sdi', value: { type: 'number', value: 98.4 }, unit: 'scale 0–100', scope: 'national_sdi_composite', currency: undefined, price_basis: undefined,
  });
  assert.equal(compareComparableFacts(sdiUnit, sdi100).outcome, 'INCOMPATIBLE_UNIT');

  const incomeGini = makeFact({ predicate: 'income_gini', value: { type: 'number', value: 0.39 }, unit: 'coefficient 0–1', scope: 'national_income_gini', currency: undefined, price_basis: undefined });
  const gini100 = makeFact({
    path: 'content/factions/reltronland.md', line: 46, locator: 'content/factions/reltronland.md#L46',
    predicate: 'income_gini', value: { type: 'number', value: 39.0 }, unit: 'index 0–100', scope: 'national_income_gini', currency: undefined, price_basis: undefined,
  });
  const wealthGini = makeFact({
    path: 'content/factions/reltronland.md', line: 47, locator: 'content/factions/reltronland.md#L47',
    predicate: 'income_gini', value: { type: 'number', value: 0.72 }, unit: 'coefficient 0–1', scope: 'national_wealth_gini', currency: undefined, price_basis: undefined,
  });
  assert.equal(compareComparableFacts(incomeGini, gini100).outcome, 'INCOMPATIBLE_UNIT');
  assert.equal(compareComparableFacts(incomeGini, wealthGini).outcome, 'INCOMPATIBLE_SCOPE');
});

test('D2-11: correct composition totals pass while broken share totals or derived headcounts emit VERIFIED_CONTRADICTION', async () => {
  const nccm = v65Nccm();
  const cleanWorld = await creativeWorld({
    production: { [NCCM_DATASET_PATH]: JSON.stringify(nccm), 'content/factions/reltronland.md': fullRelProfile() },
    remodeling: { [NCCM_DATASET_PATH]: JSON.stringify(nccm), 'content/factions/reltronland.md': fullRelProfile() },
  });
  assert.equal(cleanWorld.creative.audit_findings.some((f) => f.classification === 'VERIFIED_CONTRADICTION' && f.title.includes('Reltronland')), false);

  // Broken totals: Depeisit 67% (sum=103%), Nature 62% (sum=104%), Land surface derived headcount 650.00 (expected 598.50)
  const brokenProfile = fullRelProfile({ depeisitPct: '67%', naturePct: '62%', surfaceLandHeadcount: '650.00' });
  const brokenWorld = await creativeWorld({
    production: { [NCCM_DATASET_PATH]: JSON.stringify(nccm), 'content/factions/reltronland.md': brokenProfile },
    remodeling: { [NCCM_DATASET_PATH]: JSON.stringify(nccm), 'content/factions/reltronland.md': brokenProfile },
  });
  const titles = brokenWorld.creative.audit_findings.filter((f) => f.classification === 'VERIFIED_CONTRADICTION').map((f) => f.title);
  assert.ok(titles.some((t) => t.includes('Primary ancestry shares') && t.includes('sum to 103%')), `Missing ancestry sum violation: ${titles}`);
  assert.ok(titles.some((t) => t.includes('Terrestrial surface footprint shares') && t.includes('sum to 104%')), `Missing surface sum violation: ${titles}`);
  assert.ok(titles.some((t) => t.includes('Derived principal habitat residents mismatch')), `Missing habitat derived violation: ${titles}`);
  const integrity = await verifyCreativeEvidence(brokenWorld.creative, {
    production: brokenWorld.prod, remodeling: brokenWorld.draft, graph: brokenWorld.graph, stats: brokenWorld.stats,
  });
  assert.deepEqual(integrity.violations, []);
});

test('D2-12: primary ancestry share vs biological species classification yields INCOMPATIBLE_SCOPE', () => {
  const primaryAncestry = makeFact({
    predicate: 'primary_ancestry_share', value: { type: 'number', value: 64 }, unit: 'percent of national residents',
    scope: 'primary_ancestry:depeisit:national_residents', currency: undefined, price_basis: undefined,
  });
  const biologicalSpecies = makeFact({
    path: 'content/factions/reltronland.md', line: 120, locator: 'content/factions/reltronland.md#L120',
    predicate: 'primary_ancestry_share', value: { type: 'number', value: 78 }, unit: 'percent of national residents',
    scope: 'biological_species:depeisit:national_residents', currency: undefined, price_basis: undefined,
  });
  assert.equal(compareComparableFacts(primaryAncestry, biologicalSpecies).outcome, 'INCOMPATIBLE_SCOPE');
});

test('D2-13: terrestrial surface footprint vs principal home habitat denominators are never conflated', () => {
  const surface = makeFact({
    predicate: 'terrestrial_surface_share', value: { type: 'number', value: 58 }, unit: 'percent of terrestrial land area',
    scope: 'terrestrial_surface:nature_minimal_intervention:national_terrestrial_land_area',
    denominator: 'national_terrestrial_land_area', currency: undefined, price_basis: undefined,
  });
  const habitat = makeFact({
    path: 'content/factions/reltronland.md', line: 81, locator: 'content/factions/reltronland.md#L81',
    predicate: 'principal_habitat_share', value: { type: 'number', value: 70 }, unit: 'percent of unique usual residents',
    scope: 'principal_habitat:surface_land:unique_usual_residents',
    denominator: 'unique_usual_residents', currency: undefined, price_basis: undefined,
  });
  assert.equal(compareComparableFacts(surface, habitat).outcome, 'NOT_COMPARABLE');
});

test('D2-14: missing/null spatial volume remains INSUFFICIENT_DATA and is never treated as zero', async () => {
  const nccm = v65Nccm();
  const world = await creativeWorld({
    production: { [NCCM_DATASET_PATH]: JSON.stringify(nccm), 'content/factions/reltronland.md': fullRelProfile() },
    remodeling: { [NCCM_DATASET_PATH]: JSON.stringify(nccm), 'content/factions/reltronland.md': fullRelProfile() },
  });
  const nccmEntry = world.prod.entries.get(NCCM_DATASET_PATH)!;
  const { facts } = extractNccmFacts(world.prod, NCCM_DATASET_PATH, nccm, nccmEntry.sha);
  const volFact = facts.find((f) => f.entity_id === 'country:reltronland' && f.predicate === 'spatial_volume' && f.metric_id === 'constructed_volume_km3');
  assert.ok(volFact);
  assert.deepEqual(volFact.value, { type: 'null_or_missing', state: 'NULL' });
  assert.equal(volFact.canon_status, 'INSUFFICIENT_DATA');

  const zeroClaim = makeFact({
    path: 'content/factions/reltronland.md', line: 90, locator: 'content/factions/reltronland.md#L90',
    predicate: 'spatial_volume', value: { type: 'number', value: 0 }, unit: 'km³',
    scope: 'spatial_volume:constructed_volume_km3', currency: undefined, price_basis: undefined,
  });
  assert.equal(compareComparableFacts(volFact, zeroClaim).outcome, 'INSUFFICIENT_EVIDENCE');
});

test('D2-15: explicit zero spatial quantity is accepted as a real numeric value (agrees with 0, contradicts non-zero)', async () => {
  const nccmZero = v65Nccm({
    spatial_3d_canon: {
      status: 'C_creator_ratified_2026-11-01',
      reference: 'Year 0',
      land_surface_pct: { nature_minimal_intervention: 58, urban_active: 15, urban_operational_low_or_biological_zero: 14, urban_dormant: 13 },
      principal_habitat_pct: { surface_land: 70, underground: 22, underwater: 2, floating: 6 },
      polygon: null,
      constructed_volume_km3: 0,
      habitable_volume_km3: null,
    },
  });
  const agreeWorld = await creativeWorld({
    production: { [NCCM_DATASET_PATH]: JSON.stringify(nccmZero), 'content/factions/reltronland.md': fullRelProfile({ extraMacroRows: ['| Constructed volume | **0 km³** |'] }) },
    remodeling: { [NCCM_DATASET_PATH]: JSON.stringify(nccmZero), 'content/factions/reltronland.md': fullRelProfile({ extraMacroRows: ['| Constructed volume | **0 km³** |'] }) },
  });
  assert.equal(agreeWorld.creative.audit_findings.some((f) => f.classification === 'VERIFIED_CONTRADICTION' && f.title.includes('spatial volume')), false);

  const conflictWorld = await creativeWorld({
    production: { [NCCM_DATASET_PATH]: JSON.stringify(nccmZero), 'content/factions/reltronland.md': fullRelProfile({ extraMacroRows: ['| Constructed volume | **15 km³** |'] }) },
    remodeling: { [NCCM_DATASET_PATH]: JSON.stringify(nccmZero), 'content/factions/reltronland.md': fullRelProfile({ extraMacroRows: ['| Constructed volume | **15 km³** |'] }) },
  });
  const volConflict = conflictWorld.creative.audit_findings.find((f) => f.classification === 'VERIFIED_CONTRADICTION' && f.title.includes('spatial volume'));
  assert.ok(volConflict, 'Explicit 0 km³ vs 15 km³ must emit VERIFIED_CONTRADICTION');
  const integrity = await verifyCreativeEvidence(conflictWorld.creative, {
    production: conflictWorld.prod, remodeling: conflictWorld.draft, graph: conflictWorld.graph, stats: conflictWorld.stats,
  });
  assert.deepEqual(integrity.violations, []);
});

test('D2-16: partial production coverage keeps unassigned countries_5 fields INSUFFICIENT_DATA without borrowing remodeling drafts', async () => {
  const prodNccm = v65Nccm(); // Scenrepolia has null Gini, null ancestry, null life expectancy
  const draftNccm = v65Nccm({}, {
    income_gini: 0.34,
    life_expectancy_years: 460,
    ancestry_primary_pct: { depeisit: 30, cistheta: 20, cosmeilian: 20, native: 20, phantomkind: 5, other: 5 },
  });
  const scenProfile = [
    '---',
    'title: "Scenrepolia"',
    '---',
    '<!-- BEGIN NCCM_V6_5_CANON_C_AUTOGENERATED -->',
    '| Canonical Year 0 indicator | Value |',
    '|---|---:|',
    '| Resident sentients | **88 billion** |',
    '| National SDI | **0.956** |',
    '| Land area | **100 million km²** |',
    '| Income Gini | **Unassigned** |',
    '| Period life expectancy | **Unassigned** |',
    '<!-- END NCCM_V6_5_CANON_C_AUTOGENERATED -->',
  ].join('\n');
  const world = await creativeWorld({
    production: { [NCCM_DATASET_PATH]: JSON.stringify(prodNccm), 'content/factions/reltronland.md': fullRelProfile(), 'content/factions/scenrepolia.md': scenProfile },
    remodeling: { [NCCM_DATASET_PATH]: JSON.stringify(draftNccm), 'content/factions/reltronland.md': fullRelProfile(), 'content/factions/scenrepolia.md': scenProfile },
  });
  assert.equal(world.creative.audit_findings.some((f) => f.classification === 'VERIFIED_CONTRADICTION' && f.title.includes('Scenrepolia')), false);
  const audit = await runFactConsistencyAudit({
    production: world.prod, remodeling: world.draft, stats: world.stats, entities: world.creative.entities,
  });
  assert.ok(audit.coverage.insufficient_evidence > 0, 'Unassigned production fields must remain INSUFFICIENT_EVIDENCE');
});

test('D2-17: missing or malformed source context emits explicit INSUFFICIENT_EVIDENCE extraction failure without guessing', async () => {
  const nccm = v65Nccm();
  const malformedProfile = fullRelProfile({ sdi: 'very-high', gdp: 'approx-large' });
  const world = await creativeWorld({
    production: { [NCCM_DATASET_PATH]: JSON.stringify(nccm), 'content/factions/reltronland.md': malformedProfile },
    remodeling: { [NCCM_DATASET_PATH]: JSON.stringify(nccm), 'content/factions/reltronland.md': malformedProfile },
  });
  const coverageIssues = world.creative.audit_findings.filter(
    (f) => f.classification === 'INSUFFICIENT_EVIDENCE' && f.title.includes('Extraction coverage incomplete'),
  );
  assert.ok(coverageIssues.length >= 2, `Expected >=2 extraction coverage issues for malformed SDI & GDP, got ${coverageIssues.length}`);
  assert.equal(world.creative.audit_findings.some((f) => f.classification === 'VERIFIED_CONTRADICTION' && f.title.includes('Reltronland')), false);
});

test('D2-18: multiple claims on the same metric with different scopes stay isolated and emit distinct finding IDs when conflicting', async () => {
  const nccm = v65Nccm();
  // Both SDI composite (0.910 vs 0.984) and SDI individual component (0.8500 vs 0.978) conflict in the same doc pair!
  const dualScopeProfile = fullRelProfile({ sdi: '0.910', sdiInd: '0.8500' });
  const world = await creativeWorld({
    production: { [NCCM_DATASET_PATH]: JSON.stringify(nccm), 'content/factions/reltronland.md': dualScopeProfile },
    remodeling: { [NCCM_DATASET_PATH]: JSON.stringify(nccm), 'content/factions/reltronland.md': dualScopeProfile },
  });
  const sdiConflicts = world.creative.audit_findings.filter(
    (f) => f.classification === 'VERIFIED_CONTRADICTION' && f.title.includes('Sentient Development Index (SDI)'),
  );
  assert.equal(sdiConflicts.length, 2, 'Composite SDI and individual SDI component conflicts must be tracked as two distinct findings');
  assert.notEqual(sdiConflicts[0]!.id, sdiConflicts[1]!.id);

  // Also ensure financial custody is never conflated with annual nominal GDP
  const custody = makeFact({ scope: 'financial_custody_aum', value: { type: 'number', value: 9e22 } });
  const gdp = makeFact({ path: 'content/factions/reltronland.md', line: 36, locator: 'content/factions/reltronland.md#L36', scope: 'nominal_usd_v6_annual' });
  assert.equal(compareComparableFacts(custody, gdp).outcome, 'INCOMPATIBLE_SCOPE');
});

test('D2-19: incorrect JSON pointer or claimed value on Phase D.2 numerical finding fails verifyCreativeEvidence', async () => {
  const nccm = v65Nccm();
  const badProfile = fullRelProfile({ sdi: '0.910' });
  const world = await creativeWorld({
    production: { [NCCM_DATASET_PATH]: JSON.stringify(nccm), 'content/factions/reltronland.md': badProfile },
    remodeling: { [NCCM_DATASET_PATH]: JSON.stringify(nccm), 'content/factions/reltronland.md': badProfile },
  });
  const ctx = { production: world.prod, remodeling: world.draft, graph: world.graph, stats: world.stats };
  const idx = world.creative.audit_findings.findIndex((f) => f.classification === 'VERIFIED_CONTRADICTION' && f.title.includes('Reltronland'));
  assert.ok(idx >= 0);

  const badPtr = structuredClone(world.creative);
  const jIdx = badPtr.audit_findings[idx]!.passages.findIndex((p) => p.path.endsWith('.json'));
  badPtr.audit_findings[idx]!.passages[jIdx]!.locator = 'countries_14[Reltronland].sdi_nonexistent';
  const r1 = await verifyCreativeEvidence(badPtr, ctx);
  assert.ok(r1.violations.some((v) => v.code === 'JSON_POINTER_UNRESOLVED'));

  const badVal = structuredClone(world.creative);
  badVal.audit_findings[idx]!.passages[jIdx]!.quote = 'countries_14[Reltronland].sdi = 0.500 scale 0–1';
  const r2 = await verifyCreativeEvidence(badVal, ctx);
  assert.ok(r2.violations.some((v) => v.code === 'JSON_VALUE_MISMATCH'));
});

test('D2-20: verified Phase D.2 numerical contradiction produces a schema-valid, publishable analysis artifact served via REST', async () => {
  const nccm = v65Nccm();
  const badProfile = fullRelProfile({ sdi: '0.910', naturePct: '62%' });
  const world = await creativeWorld({
    production: { [NCCM_DATASET_PATH]: JSON.stringify(nccm), 'content/factions/reltronland.md': badProfile },
    remodeling: { [NCCM_DATASET_PATH]: JSON.stringify(nccm), 'content/factions/reltronland.md': badProfile },
  });
  assert.equal(world.creative.rules_version, CREATIVE_RULES_VERSION);
  assert.equal(CreativeArtifactSchema.safeParse(world.creative).success, true);
  const integrity = await verifyCreativeEvidence(world.creative, {
    production: world.prod, remodeling: world.draft, graph: world.graph, stats: world.stats,
  });
  assert.deepEqual(integrity.violations, []);

  // Must remain publishable and queryable via existing REST /api/v1/creative surface!
  const baseArtifacts = await apiArtifacts();
  const env = fakeEnv({ ...baseArtifacts, creative: world.creative });
  const res = await handleRest(new Request(`${ORIGIN}/api/v1/creative?classification=VERIFIED_CONTRADICTION`), env);
  assert.equal(res.status, 200);
  const body = (await res.json()) as { result_status: string; data: { findings: Array<{ classification: string; is_defect: boolean; title: string }> } };
  assert.equal(body.result_status, 'OK');
  assert.ok(body.data.findings.some((f) => f.classification === 'VERIFIED_CONTRADICTION' && f.is_defect && f.title.includes('Sentient Development Index (SDI)')));
});
