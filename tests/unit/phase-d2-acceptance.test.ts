import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { offlineDeployment } from '../../src/adapters/deployment.ts';
import { fixtureSnapshot } from '../../src/adapters/fixture-snapshot.ts';
import { CreativeArtifactSchema } from '../../src/contracts/schemas.ts';
import { buildComposition } from '../../src/engine/composition.ts';
import { compareSources } from '../../src/engine/comparator.ts';
import {
  PHASE_D4_FACT_FAMILIES,
  buildCreativeIntelligenceArtifact,
  compareComparableFacts,
  extractNarrativeKnowledge,
  normalizeNumericFact,
  runFactConsistencyAudit,
  verifyCreativeEvidence,
  withinJustifiedTolerance,
  type ComparableFact,
} from '../../src/engine/creative-intelligence/index.ts';
import { buildKnowledgeGraph } from '../../src/engine/graph-builder.ts';
import { extractStatistics, NCCM_DATASET_PATH } from '../../src/engine/observations.ts';
import { runQa } from '../../src/engine/qa.ts';
import { nccmFixture } from '../fixtures/nccm-fixture.ts';

const SHA_P = '1'.repeat(40);
const SHA_R = '2'.repeat(40);
const UNVERIFIED = offlineDeployment('acceptance test');

const VALID_ANC = { depeisit: 40, cistheta: 20, cosmeilian: 15, native: 15, phantomkind: 5, other: 5 };

function makeFact(overrides: Partial<ComparableFact>): ComparableFact {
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
    commit_sha: SHA_P,
    path: NCCM_DATASET_PATH,
    blob_sha: 'a'.repeat(40),
    line: null,
    locator: 'countries_14[Reltronland].gdp_usd_annual_V6',
    quote: 'countries_14[Reltronland].gdp_usd_annual_V6 = 4.7448998686935e+22 USD',
    rule_id: 'FACT-NCCM-GDP-ANNUAL',
    currency: 'USD',
    price_basis: 'nominal_v6',
    ...overrides,
  };
}

function validRichNccm(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  const base = nccmFixture() as Record<string, unknown>;
  const c14 = (base.countries_14 as Array<Record<string, unknown>>).map((c, i) => ({
    ...c,
    canon_status: 'C_ratified',
    land_area_million_km2: i === 0 ? 100 : 120,
    sdi: i === 0 ? 0.96 : 0.90,
    sdi_individual_component: i === 0 ? 0.96 : 0.90,
    sdi_institution_component: i === 0 ? 0.96 : 0.90,
    ancestry_primary_pct: { ...VALID_ANC },
    spatial_3d_canon: {
      status: 'C_ratified',
      land_surface_pct: {
        nature_minimal_intervention: 50,
        urban_active: 30,
        urban_operational_low_or_biological_zero: 10,
        urban_dormant: 10,
      },
      principal_habitat_pct: {
        surface_land: 70,
        underground: 15,
        underwater: 10,
        floating: 5,
      },
      constructed_volume_km3: null,
      habitable_volume_km3: null,
    },
  }));
  const c5 = (base.countries_5 as Array<Record<string, unknown>>).map((c) => ({
    ...c,
    canon_status: 'C_ratified',
    land_area_million_km2: null,
    sdi: 0.88,
    sdi_individual_component: 0.88,
    sdi_institution_component: 0.88,
    ancestry_primary_pct: null,
    spatial_3d_canon: {
      status: 'C_ratified',
      land_surface_pct: {
        nature_minimal_intervention: 60,
        urban_active: 20,
        urban_operational_low_or_biological_zero: 10,
        urban_dormant: 10,
      },
      principal_habitat_pct: {
        surface_land: 80,
        underground: 10,
        underwater: 5,
        floating: 5,
      },
      constructed_volume_km3: null,
      habitable_volume_km3: null,
    },
  }));
  return {
    ...base,
    schema_version: 'NCCM-V6.5-active',
    canon_ratification: { status: 'C_ratified' },
    census: {
      pre_migration_reference: { planetary_proxy_ancestry_denominator_billion: 800 },
    },
    planet: {
      ...(base.planet as Record<string, unknown>),
      land_area_million_km2: 500,
      ancestry_reference_provenance: 'Representative 800B benchmark',
      ancestry_primary_pct_representative_14_country_weighted: { ...VALID_ANC },
    },
    spatial_volumetric_canon: {
      status: 'C_ratified',
      terrestrial_known_area_million_km2: 220,
      unallocated_terrestrial_envelope_million_km2: 280,
    },
    countries_14: c14,
    countries_5: c5,
    ...overrides,
  };
}

// ============================================================================
// Section 3.1 — Numerical precision, tolerance basis & required context guards
// ============================================================================

test('D2-ACC-1: large Asthortera exact GDP and population disagreements are never swallowed by wide relative tolerance', () => {
  // GDP difference of $313 trillion (~6.6e-9 relative) between two exact claims MUST be a contradiction.
  const gdpA = makeFact({
    value: { type: 'number', value: 4.7448998686935e22 },
    locator: 'countries_14[Reltronland].gdp_usd_annual_V6',
  });
  const gdpB = makeFact({
    path: 'content/factions/reltronland.md',
    line: 10,
    locator: 'content/factions/reltronland.md#L10',
    value: { type: 'number', value: 4.7448999e22 },
  });
  const gdpRes = compareComparableFacts(gdpA, gdpB);
  assert.equal(gdpRes.outcome, 'VERIFIED_CONTRADICTION');

  // Population difference of 10 million sentients on 14,000B planet (~7.1e-7 relative) between two exact claims MUST be a contradiction.
  const popA = makeFact({
    entity_id: 'planet:asthortera',
    predicate: 'national_population',
    value: { type: 'number', value: 14000 },
    unit: 'billion sentients',
    scope: 'planetary_resident_sentients',
    currency: undefined,
    price_basis: undefined,
  });
  const popB = makeFact({
    entity_id: 'planet:asthortera',
    predicate: 'national_population',
    path: 'content/statistics/asthortera_identity.md',
    line: 12,
    locator: 'content/statistics/asthortera_identity.md#L12',
    value: { type: 'number', value: 14000.01 },
    unit: 'billion sentients',
    scope: 'planetary_resident_sentients',
    currency: undefined,
    price_basis: undefined,
  });
  const popRes = compareComparableFacts(popA, popB);
  assert.equal(popRes.outcome, 'VERIFIED_CONTRADICTION');

  // Exact individual percentage shares differing by 9e-5 (below 1e-4 sum closure tolerance) MUST NOT equate.
  const shareA = makeFact({
    predicate: 'primary_ancestry_share',
    value: { type: 'number', value: 64.0 },
    unit: 'percent of national residents',
    scope: 'primary_ancestry:depeisit:national_residents',
    denominator: 'national_resident_sentients',
    currency: undefined,
    price_basis: undefined,
  });
  const shareB = makeFact({
    predicate: 'primary_ancestry_share',
    path: 'content/factions/reltronland.md',
    line: 25,
    locator: 'content/factions/reltronland.md#L25',
    value: { type: 'number', value: 64.00009 },
    unit: 'percent of national residents',
    scope: 'primary_ancestry:depeisit:national_residents',
    denominator: 'national_resident_sentients',
    currency: undefined,
    price_basis: undefined,
  });
  assert.equal(compareComparableFacts(shareA, shareB).outcome, 'VERIFIED_CONTRADICTION');

  // Same-display-resolution 3-decimal Markdown values differing by 1 ULP (0.984 vs 0.985) MUST be a contradiction.
  const sdiA = makeFact({
    predicate: 'sdi',
    value: { type: 'number', value: 0.984 },
    unit: 'scale 0–1',
    scope: 'national_sdi_composite',
    path: 'content/factions/reltronland.md',
    line: 20,
    locator: 'content/factions/reltronland.md#L20',
    source_decimals: 3,
    currency: undefined,
    price_basis: undefined,
  });
  const sdiB = makeFact({
    predicate: 'sdi',
    value: { type: 'number', value: 0.985 },
    unit: 'scale 0–1',
    scope: 'national_sdi_composite',
    path: 'content/statistics/sdi-report-asthortera.md',
    line: 30,
    locator: 'content/statistics/sdi-report-asthortera.md#L30',
    source_decimals: 3,
    currency: undefined,
    price_basis: undefined,
  });
  assert.equal(compareComparableFacts(sdiA, sdiB).outcome, 'VERIFIED_CONTRADICTION');
});

test('D2-ACC-2: withinJustifiedTolerance cleanly distinguishes exact/float epsilon, display rounding, and explicit contract tolerance', () => {
  // 1. Equivalent units with exact values -> EXACT_OR_FLOAT_EPSILON
  const popMillion = normalizeNumericFact(1400, 'million sentients', 'national_population')!;
  const popBillion = normalizeNumericFact(1.4, 'billion sentients', 'national_population')!;
  const exactEq = withinJustifiedTolerance(popMillion, popBillion);
  assert.equal(exactEq.equal, true);
  assert.equal(exactEq.basis, 'EXACT_OR_FLOAT_EPSILON');

  // 2. Exact JSON GDP vs 4-decimal USD 10^21 display rounding -> DISPLAY_ROUNDING
  const gdpExact = normalizeNumericFact(4.7448998686935e22, 'USD', 'gdp_annual', 'USD')!;
  const gdpRounded = normalizeNumericFact(47.449, 'USD 10^21', 'gdp_annual', 'USD')!;
  const roundEq = withinJustifiedTolerance(gdpExact, gdpRounded, null, 4);
  assert.equal(roundEq.equal, true);
  assert.equal(roundEq.basis, 'DISPLAY_ROUNDING');

  // 3. Explicit source-contract tolerance (e.g. 5e-4 for 3-decimal planetary SDI rule) -> SOURCE_CONTRACT_TOLERANCE
  const sdi1 = normalizeNumericFact(0.9842, 'scale 0–1', 'sdi')!;
  const sdi2 = normalizeNumericFact(0.984, 'scale 0–1', 'sdi')!;
  const contractEq = withinJustifiedTolerance(sdi1, sdi2, null, null, 0, 0, 5e-4);
  assert.equal(contractEq.equal, true);
  assert.equal(contractEq.basis, 'SOURCE_CONTRACT_TOLERANCE');

  // 4. Unsupported 0–100 SDI and Gini scales are explicitly rejected (never normalized).
  assert.equal(normalizeNumericFact(98.4, 'scale 0–100', 'sdi'), null);
  assert.equal(normalizeNumericFact(24.5, 'index 0–100', 'income_gini'), null);
});

test('D2-ACC-3: omitted required currency, valuation basis, denominator, or temporal context yields INSUFFICIENT_EVIDENCE', () => {
  // Omitted price_basis on one GDP claim -> INSUFFICIENT_EVIDENCE (never falsely verified!)
  const gdpNominal = makeFact({ price_basis: 'nominal_v6' });
  const gdpNoBasis = makeFact({
    path: 'content/factions/reltronland.md',
    line: 10,
    locator: 'content/factions/reltronland.md#L10',
    price_basis: undefined,
  });
  assert.equal(compareComparableFacts(gdpNominal, gdpNoBasis).outcome, 'INSUFFICIENT_EVIDENCE');

  // Omitted currency on non-USD-labeled monetary unit -> INSUFFICIENT_EVIDENCE
  const gdpNoCurrencyA = makeFact({ unit: 'billion', currency: undefined });
  const gdpNoCurrencyB = makeFact({
    path: 'content/factions/reltronland.md',
    line: 11,
    locator: 'content/factions/reltronland.md#L11',
    unit: 'billion',
    currency: undefined,
  });
  assert.equal(compareComparableFacts(gdpNoCurrencyA, gdpNoCurrencyB).outcome, 'INSUFFICIENT_EVIDENCE');

  // Omitted denominator on per-capita / share metric -> INSUFFICIENT_EVIDENCE
  const pcA = makeFact({
    predicate: 'gdp_per_capita',
    value: { type: 'number', value: 100000 },
    unit: 'USD per resident',
    scope: 'nominal_usd_v6_per_resident',
    denominator: 'national_resident_sentients',
  });
  const pcMissingDen = makeFact({
    predicate: 'gdp_per_capita',
    path: 'content/factions/reltronland.md',
    line: 12,
    locator: 'content/factions/reltronland.md#L12',
    value: { type: 'number', value: 100000 },
    unit: 'USD per resident',
    scope: 'nominal_usd_v6_per_resident',
    denominator: undefined,
  });
  assert.equal(compareComparableFacts(pcA, pcMissingDen).outcome, 'INSUFFICIENT_EVIDENCE');

  // Omitted or unspecified temporal_ref on time-bound metric -> INSUFFICIENT_EVIDENCE
  const popDated = makeFact({
    predicate: 'national_population',
    value: { type: 'number', value: 100 },
    unit: 'billion sentients',
    scope: 'national_resident_sentients',
    temporal_ref: 'Year 0',
    currency: undefined,
    price_basis: undefined,
  });
  const popUndated = makeFact({
    predicate: 'national_population',
    path: 'content/factions/reltronland.md',
    line: 13,
    locator: 'content/factions/reltronland.md#L13',
    value: { type: 'number', value: 100 },
    unit: 'billion sentients',
    scope: 'national_resident_sentients',
    temporal_ref: 'UNKNOWN',
    currency: undefined,
    price_basis: undefined,
  });
  assert.equal(compareComparableFacts(popDated, popUndated).outcome, 'INSUFFICIENT_EVIDENCE');
});

// ============================================================================
// Section 3.2 — Mathematical invariant operand evidence & canonical eligibility
// ============================================================================

test('D2-ACC-4: complementary invariants cite all input operands in EXACT_VALUE mode and enforce canonical eligibility + null exclusion', async () => {
  const nccm = validRichNccm();
  const c14 = nccm.countries_14 as Array<Record<string, unknown>>;
  // 1. Break Alpha's 60/40 SDI composite (0.6*0.96 + 0.4*0.96 = 0.96 vs stated 0.90)
  c14[0]!.sdi = 0.90;
  // 2. Mark Beta as provisional and break its SDI — MUST NOT produce a production canon invariant failure
  c14[1]!.canon_status = 'C_provisional';
  c14[1]!.sdi = 0.50;
  // 3. Break terrestrial_known_area_million_km2 (assigned canonical Alpha=100; Beta provisional excluded; Gamma null excluded != 0)
  (nccm.spatial_volumetric_canon as Record<string, unknown>).terrestrial_known_area_million_km2 = 220;
  // 4. Break planetary terrestrial envelope (220 + 280 = 500 vs planet 550)
  (nccm.planet as Record<string, unknown>).land_area_million_km2 = 550;

  const prod = fixtureSnapshot('production', SHA_P, {
    [NCCM_DATASET_PATH]: JSON.stringify(nccm),
    'content/factions/alpha.md': '# Alpha\n',
    'content/factions/beluftner.md': '# Beluftner\n',
    'content/factions/gamma.md': '# Gamma\n',
  });
  const remod = fixtureSnapshot('remodeling', SHA_R, {
    [NCCM_DATASET_PATH]: JSON.stringify(validRichNccm()),
  });

  const audit = await compareSources(prod, remod, { deployment: UNVERIFIED });
  const stats = await extractStatistics(prod, remod);
  const qaProd = runQa(nccm, 'PRODUCTION_MAIN');
  const graph = await buildKnowledgeGraph({ audit, stats, qa: qaProd, production: prod, remodeling: remod });
  const nar = await extractNarrativeKnowledge({ production: prod, remodeling: remod, audit, stats });
  const out = await runFactConsistencyAudit({ production: prod, remodeling: remod, stats, entities: nar.entities });

  // Alpha SDI invariant must cite ALL 4 operands (sdi, individual, institution, schema_version) in EXACT_VALUE mode.
  const alphaSdi = out.findings.find((f) => f.key === 'nccm-sdi-components:country:alpha');
  assert.ok(alphaSdi, 'Alpha SDI 60/40 invariant failure must be emitted');
  const alphaLocs = alphaSdi.passages.map((p) => p.locator);
  assert.deepEqual(alphaLocs, [
    'countries_14[Alpha].sdi',
    'countries_14[Alpha].sdi_individual_component',
    'countries_14[Alpha].sdi_institution_component',
    'schema_version',
  ]);
  assert.ok(alphaSdi.passages.every((p) => p.verification_mode === 'EXACT_VALUE'));

  // Provisional Beluftner MUST NOT produce an SDI invariant contradiction.
  assert.equal(out.findings.find((f) => f.key === 'nccm-sdi-components:country:beluftner'), undefined);

  // Assigned-only known area sum must explicitly label assigned-only & excluded null, and cite both known area + Alpha.
  const knownArea = out.findings.find((f) => f.key === 'nccm-spatial-known-area-sum');
  assert.ok(knownArea, 'Assigned-only known area invariant failure must be emitted');
  assert.match(knownArea.title, /assigned-only/i);
  assert.match(knownArea.conflict_hypothesis, /not treated as zero/i);
  assert.deepEqual(knownArea.passages.map((p) => p.locator), [
    'spatial_volumetric_canon.terrestrial_known_area_million_km2',
    'countries_14[Alpha].land_area_million_km2',
  ]);
  assert.ok(knownArea.passages.every((p) => p.verification_mode === 'EXACT_VALUE'));

  // Planetary terrestrial envelope must cite ALL 3 operands in EXACT_VALUE mode.
  const envelope = out.findings.find((f) => f.key === 'nccm-spatial-envelope-sum');
  assert.ok(envelope, 'Planetary terrestrial envelope invariant failure must be emitted');
  assert.deepEqual(envelope.passages.map((p) => p.locator), [
    'spatial_volumetric_canon.terrestrial_known_area_million_km2',
    'spatial_volumetric_canon.unallocated_terrestrial_envelope_million_km2',
    'planet.land_area_million_km2',
  ]);
  assert.ok(envelope.passages.every((p) => p.verification_mode === 'EXACT_VALUE'));

  // All emitted invariant passages must pass strict verifyCreativeEvidence with 0 violations.
  const creative = await buildCreativeIntelligenceArtifact({
    production: prod,
    remodeling: remod,
    audit,
    stats,
    qaProduction: qaProd,
    qaRemodeling: runQa(validRichNccm(), 'REMODELING_MAIN'),
    graph,
    generatedAt: audit.generated_at,
  });
  const check = await verifyCreativeEvidence(creative, { production: prod, remodeling: remod, graph, stats });
  assert.deepEqual(check.violations, []);
});

// ============================================================================
// Section 3.3 — Full-pipeline integration behavior on invalid vs valid datasets
// ============================================================================

test('D2-ACC-5: full pipeline halts on non-closing composition shares before Creative Intelligence and preserves last-known-good artifacts', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'rs-d2-pipe-'));
  try {
    const liveDir = path.join(tmpDir, 'artifacts');
    const stagingDir = path.join(tmpDir, 'artifacts.staging');
    fs.mkdirSync(liveDir, { recursive: true });
    const lkgMarker = JSON.stringify({ status: 'LAST_KNOWN_GOOD', commit: 'lkg-001' });
    fs.writeFileSync(path.join(liveDir, 'manifest.json'), lkgMarker, 'utf8');

    // Case A: Structurally invalid production dataset (non-closing land_surface_pct = 105%).
    const invalidNccm = validRichNccm();
    ((invalidNccm.countries_14 as Array<Record<string, unknown>>)[0]!.spatial_3d_canon as Record<string, unknown>).land_surface_pct = {
      nature_minimal_intervention: 55,
      urban_active: 30,
      urban_operational_low_or_biological_zero: 10,
      urban_dormant: 10,
    };
    const invalidProd = fixtureSnapshot('production', SHA_P, {
      [NCCM_DATASET_PATH]: JSON.stringify(invalidNccm),
      'content/factions/alpha.md': '# Alpha\n',
      'content/factions/beluftner.md': '# Beluftner\n',
      'content/factions/gamma.md': '# Gamma\n',
    });
    const validRemod = fixtureSnapshot('remodeling', SHA_R, {
      [NCCM_DATASET_PATH]: JSON.stringify(validRichNccm()),
    });

    let creativeReached = false;
    let compositionError: Error | null = null;
    try {
      // Exact scripts/pipeline.ts execution order: compare -> extractStatistics -> buildComposition -> qa -> graph -> creative -> atomic swap
      const audit = await compareSources(invalidProd, validRemod, { deployment: UNVERIFIED });
      const stats = await extractStatistics(invalidProd, validRemod);
      await buildComposition(invalidProd, validRemod);
      creativeReached = true;
      const qaProd = runQa(invalidNccm, 'PRODUCTION_MAIN');
      const graph = await buildKnowledgeGraph({ audit, stats, qa: qaProd, production: invalidProd, remodeling: validRemod });
      await buildCreativeIntelligenceArtifact({
        production: invalidProd,
        remodeling: validRemod,
        audit,
        stats,
        qaProduction: qaProd,
        qaRemodeling: runQa(validRichNccm(), 'REMODELING_MAIN'),
        graph,
        generatedAt: audit.generated_at,
      });
      fs.mkdirSync(stagingDir, { recursive: true });
      fs.writeFileSync(path.join(stagingDir, 'manifest.json'), JSON.stringify({ status: 'OVERWRITTEN' }));
      fs.renameSync(stagingDir, liveDir);
    } catch (err) {
      compositionError = err as Error;
    }

    assert.ok(compositionError, 'Invalid non-closing share vector MUST stop the pipeline');
    assert.match(compositionError.message, /COMPOSITION_CONTRACT_VIOLATION/);
    assert.equal(creativeReached, false, 'buildComposition halts before Creative Intelligence runs');
    assert.equal(fs.existsSync(stagingDir), false, 'No invalid statistical artifacts staged or published');
    assert.equal(fs.readFileSync(path.join(liveDir, 'manifest.json'), 'utf8'), lkgMarker, 'Last known good artifacts remain preserved');

    // Case B: Structurally valid dataset with analytical contradiction (Alpha SDI 60/40 mismatch)
    // completes full pipeline, validates CreativeArtifactSchema, and stages clean analytical output.
    const analyticalNccm = validRichNccm();
    (analyticalNccm.countries_14 as Array<Record<string, unknown>>)[0]!.sdi = 0.90;
    const validProd = fixtureSnapshot('production', SHA_P, {
      [NCCM_DATASET_PATH]: JSON.stringify(analyticalNccm),
      'content/factions/alpha.md': '# Alpha\n',
      'content/factions/beluftner.md': '# Beluftner\n',
      'content/factions/gamma.md': '# Gamma\n',
    });
    const auditB = await compareSources(validProd, validRemod, { deployment: UNVERIFIED });
    const statsB = await extractStatistics(validProd, validRemod);
    const compB = await buildComposition(validProd, validRemod);
    assert.equal(compB.spatial.authority, 'PRODUCTION_MAIN');
    const qaProdB = runQa(analyticalNccm, 'PRODUCTION_MAIN');
    const graphB = await buildKnowledgeGraph({ audit: auditB, stats: statsB, qa: qaProdB, production: validProd, remodeling: validRemod });
    const creativeB = await buildCreativeIntelligenceArtifact({
      production: validProd,
      remodeling: validRemod,
      audit: auditB,
      stats: statsB,
      qaProduction: qaProdB,
      qaRemodeling: runQa(validRichNccm(), 'REMODELING_MAIN'),
      graph: graphB,
      generatedAt: auditB.generated_at,
    });
    assert.doesNotThrow(() => CreativeArtifactSchema.parse(creativeB));
    assert.ok(
      creativeB.audit_findings.some((f) => f.classification === 'VERIFIED_CONTRADICTION' && f.title.includes('National SDI composite mismatch for Alpha')),
      'Valid-composition analytical contradiction surfaces in schema-valid creative artifact',
    );
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

// ============================================================================
// Section 3.4 — Accurate coverage reporting separation
// ============================================================================

test('D2-ACC-6: coverage separates corpus size, supported vs populated families, assigned vs unknown facts, and exact vs rounded agreements', async () => {
  const nccm = validRichNccm();
  const alphaProfile = [
    '# Alpha',
    '<!-- BEGIN NCCM_V6_5_CANON_C_AUTOGENERATED -->',
    '## NCCM V6.5 Ratified Year 0 National Data',
    '| Canonical Year 0 indicator | Value |',
    '|---|---|',
    '| Resident sentients | 600 billion |',
    '| Land area | 100 million km² |',
    '| National SDI | 0.960 |',
    '| Annual nominal GDP | USD 47.4490 sextillion |',
    '<!-- END NCCM_V6_5_CANON_C_AUTOGENERATED -->',
  ].join('\n');
  // Set Alpha's exact GDP to 4.7448998686935e+22 USD so profile's 47.4490 sextillion agrees via DISPLAY_ROUNDING, while population 100 agrees via EXACT_OR_FLOAT_EPSILON.
  (nccm.countries_14 as Array<Record<string, unknown>>)[0]!.gdp_usd_annual_V6 = 4.7448998686935e22;

  const prod = fixtureSnapshot('production', SHA_P, {
    [NCCM_DATASET_PATH]: JSON.stringify(nccm),
    'content/factions/alpha.md': alphaProfile,
    'content/factions/beluftner.md': '# Beluftner\n',
    'content/factions/gamma.md': '# Gamma\n',
    'content/blog/unrelated-lore-1.md': '# Unrelated 1\n',
    'content/blog/unrelated-lore-2.md': '# Unrelated 2\n',
  });
  const remod = fixtureSnapshot('remodeling', SHA_R, {
    [NCCM_DATASET_PATH]: JSON.stringify(nccm),
  });
  const audit = await compareSources(prod, remod, { deployment: UNVERIFIED });
  const stats = await extractStatistics(prod, remod);
  const nar = await extractNarrativeKnowledge({ production: prod, remodeling: remod, audit, stats });
  const out = await runFactConsistencyAudit({ production: prod, remodeling: remod, stats, entities: nar.entities });
  const cov = out.coverage;

  // Corpus documents > eligible structured documents
  assert.ok(cov.total_corpus_documents > cov.eligible_documents);
  // Supported (Phase D.4 = 41, superset of D.3 = 30 and D.2 = 18) > populated > populated_assigned
  assert.equal(cov.supported_fact_families.length, PHASE_D4_FACT_FAMILIES.length);
  assert.ok(cov.supported_fact_families.length >= 18);
  assert.ok(cov.populated_fact_families.length < cov.supported_fact_families.length);
  assert.ok(cov.populated_assigned_fact_families.length <= cov.populated_fact_families.length);
  assert.ok(!cov.populated_assigned_fact_families.includes('spatial_volume'), 'Null-only spatial_volume is not counted as populated_assigned');
  // Assigned + unknown === total
  assert.equal(cov.extracted_assigned_facts + cov.extracted_unknown_facts, cov.facts_extracted);
  assert.ok(cov.extracted_unknown_facts > 0, 'Null volume/ancestry records are explicitly counted as unknown');
  // Exact + rounded === total agreements, with at least 1 exact and 1 rounded
  assert.equal(cov.exact_agreements + cov.rounded_agreements, cov.agreements);
  assert.ok(cov.exact_agreements >= 1);
  assert.ok(cov.rounded_agreements >= 1);
});
