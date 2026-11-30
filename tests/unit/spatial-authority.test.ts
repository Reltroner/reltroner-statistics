/**
 * RS-AUTO-INTEGRITY-009 Phase A.1: Dynamic Source Authority Resolution for Spatial 3D.
 *
 * Covers all 10 deterministic authority regression scenarios across:
 *   - composition engine & Zod schema contract
 *   - Statistics Assistant (answerQuestion)
 *   - Calculator engine (evaluate)
 *   - REST Intelligence API (handleRest /api/v1/statistics?include_composition=true)
 *   - Page-mirror semantic shaper (SHAPERS.SpatialExplorer) & source_policy withholding
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { fixtureSnapshot } from '../../src/adapters/fixture-snapshot.ts';
import { handleRest } from '../../src/api/http.ts';
import { CompositionSchema } from '../../src/contracts/schemas.ts';
import { answerQuestion, type AgentIndex } from '../../src/domain/assistant.ts';
import { evaluate } from '../../src/domain/calculator.ts';
import { spatialDerivedStatus, spatialRecordAuthority, spatialRecordSide, spatialShareStatus, type Composition } from '../../src/domain/composition.ts';
import { buildComposition } from '../../src/engine/composition.ts';
import { NCCM_DATASET_PATH } from '../../src/engine/observations.ts';
import { SHAPERS } from '../../src/engine/page-mirror/shapers.ts';
import { apiArtifacts, fakeEnv, ORIGIN, STATISTICS_SHA } from '../fixtures/api-fixture.ts';

const PROD_1 = '1'.repeat(40);
const DRAFT_1 = '2'.repeat(40);
const PROD_2 = '3'.repeat(40);
const DRAFT_2 = '4'.repeat(40);

interface SpatialSpec {
  surface?: Record<string, number> | null;
  habitat?: Record<string, number> | null;
  status?: string;
}

const REL_SPATIAL: SpatialSpec = {
  status: 'C_creator_ratified_2026-11-01',
  surface: { nature_minimal_intervention: 58, urban_active: 15, urban_operational_low_or_biological_zero: 14, urban_dormant: 13 },
  habitat: { surface_land: 70, underground: 22, underwater: 2, floating: 6 },
};
const BEL_SPATIAL: SpatialSpec = {
  status: 'C_creator_ratified_2026-11-01',
  surface: { nature_minimal_intervention: 87, urban_active: 4, urban_operational_low_or_biological_zero: 5, urban_dormant: 4 },
  habitat: { surface_land: 82, underground: 12, underwater: 2, floating: 4 },
};
const REL_ALT_SPATIAL: SpatialSpec = {
  status: 'C_remodeling_proposal_2026-11-20',
  surface: { nature_minimal_intervention: 50, urban_active: 20, urban_operational_low_or_biological_zero: 15, urban_dormant: 15 },
  habitat: { surface_land: 65, underground: 27, underwater: 2, floating: 6 },
};

function makeSpatialBlock(spec: SpatialSpec | null) {
  if (!spec) return null;
  return {
    status: spec.status ?? 'C_creator_ratified_2026-11-01',
    reference: 'Year 0',
    land_footprint_denominator: 'national terrestrial area only',
    habitat_denominator: 'unique usual residents of country',
    land_surface_pct: spec.surface === undefined ? null : spec.surface,
    principal_habitat_pct: spec.habitat === undefined ? null : spec.habitat,
    polygon: null,
    constructed_volume_km3: null,
    habitable_volume_km3: null,
    marine_vertical_resident_distribution: null,
  };
}

interface NationOverrides {
  land?: number | null;
  pop?: number;
  spatial?: SpatialSpec | null;
}

function makeDoc(opts: { rel?: NationOverrides; dep?: NationOverrides; bel?: NationOverrides; cal?: NationOverrides } = {}) {
  const shares = { depeisit: 50, cistheta: 20, cosmeilian: 15, native: 10, phantomkind: 2.5, other: 2.5 };
  const relPop = opts.rel?.pop ?? 855;
  const depPop = opts.dep?.pop ?? 343;
  const belPop = opts.bel?.pop ?? 91;
  const calPop = opts.cal?.pop ?? 91;
  const residualPop = 120;
  const population = relPop + depPop + belPop + calPop + residualPop;

  const country = (name: string, pop: number, defaultLand: number | null, ancestry: Record<string, number> | null, ov?: NationOverrides) => {
    const rec: Record<string, unknown> = {
      name,
      population_billion: pop,
      land_area_million_km2: ov && 'land' in ov ? ov.land : defaultLand,
      ancestry_primary_pct: ancestry,
    };
    const sp = ov?.spatial ? makeSpatialBlock(ov.spatial) : null;
    if (sp) rec.spatial_3d_canon = sp;
    return rec;
  };

  return {
    schema_version: 'NCCM-FIXTURE-A1',
    planet: {
      population_billion: population,
      sovereign_states: 6,
      land_area_million_km2: 4503,
      ancestry_primary_pct_representative_14_country_weighted: shares,
      ancestry_primary_headcount_billion_representative: Object.fromEntries(Object.entries(shares).map(([k, v]) => [k, (population * v) / 100])),
      ancestry_reference_provenance: 'Frozen pre-migration 14-country population-weighted primary ancestry reference, denominator 3288B; preserved by explicit creator instruction.',
    },
    census: { pre_migration_reference: { planetary_proxy_ancestry_denominator_billion: 3288 } },
    countries_14: [
      country('Reltronland', relPop, 104, { depeisit: 64, cistheta: 22, cosmeilian: 4, native: 5, phantomkind: 2, other: 3 }, opts.rel),
      country('Depcutland', depPop, 52, { depeisit: 79, cistheta: 10, cosmeilian: 3, native: 4, phantomkind: 2, other: 2 }, opts.dep),
      country('Beluftner', belPop, 88, { depeisit: 0.2, cistheta: 0.5, cosmeilian: 2, native: 90.3, phantomkind: 6, other: 1 }, opts.bel),
    ],
    countries_5: [
      country('Calespia', calPop, null, null, opts.cal),
    ],
    aggregate_remaining_18: { state_count: 2, population_billion: residualPop },
  };
}

function buildPair(prodDoc: unknown, draftDoc: unknown | null, prodSha = PROD_1, draftSha = DRAFT_1) {
  const prodSnap = fixtureSnapshot('production', prodSha, { [NCCM_DATASET_PATH]: JSON.stringify(prodDoc) });
  const draftSnap = draftDoc === null ? null : fixtureSnapshot('remodeling', draftSha, { [NCCM_DATASET_PATH]: JSON.stringify(draftDoc) });
  return buildComposition(prodSnap, draftSnap);
}

function makeIndex(composition: Composition): AgentIndex {
  return {
    schema_version: 'reltroner-agent-index.v2',
    production_sha: composition.sources.production.commit_sha,
    remodeling_sha: composition.sources.remodeling?.commit_sha ?? null,
    composition,
    indicators: [{ id: 'population', label: 'Population', unit: 'billion sentients' }],
    facts: [],
    narrative: [],
    relations: [],
    candidate_counts: {},
    routes: [],
  };
}

function shapeSpatial(composition: Composition) {
  return SHAPERS.SpatialExplorer!(
    { data: composition },
    {
      page_id: '/statistics/spatial/',
      snapshot: {
        statistics_commit: STATISTICS_SHA,
        production_source_sha: composition.sources.production.commit_sha,
        remodeling_source_sha: composition.sources.remodeling?.commit_sha ?? null,
        semantic_digest: 'd'.repeat(64),
        rules_version: 'P0R-2.0.0',
        studio_deployment_status: 'DEPLOYMENT_UNVERIFIED',
        analysis_generated_at: '2026-01-01T00:00:00Z',
      },
      access: { graph: () => ({} as never), findings: () => [], reportFiles: () => [], pdfCount: () => 0, indicatorRows: () => null, datasetPath: NCCM_DATASET_PATH },
    },
  );
}

test('Scenario 1: historical remodeling-only Spatial 3D stays PROPOSED and is never retroactively promoted', async () => {
  const c = await buildPair(makeDoc(), makeDoc({ rel: { spatial: REL_SPATIAL }, bel: { land: 363, spatial: BEL_SPATIAL } }));
  assert.equal(CompositionSchema.safeParse(c).success, true);
  assert.equal(c.spatial.authority, 'REMODELING_MAIN_CREATOR_RATIFIED_NOT_PRODUCTION');
  assert.equal(c.spatial.status, 'PROPOSED');
  assert.equal(c.spatial.production_spatial_records, 0);
  assert.deepEqual([c.spatial.coverage.production_assigned, c.spatial.coverage.remodeling_assigned], [0, 2]);
  const bel = c.spatial.countries.find((x) => x.name === 'Beluftner')!;
  assert.deepEqual([spatialRecordSide(bel), spatialShareStatus(bel), spatialDerivedStatus(bel)], ['remodeling', 'PROPOSED', 'PROPOSED']);
  assert.equal(bel.land_area_million_km2, 363);
  assert.equal(bel.production_land_area_million_km2, 88);
  assert.equal(bel.surface[0]!.area_million_km2, 315.81, 'uses remodeling land area, never production land area');
  const shaped = shapeSpatial(c);
  assert.equal(shaped.data[0]!.source_role, 'remodeling');
  assert.equal(shaped.data[0]!.status, 'PROPOSED');
});

test('Scenario 2: production-only Spatial 3D resolves as PRODUCTION_MAIN canon even when remodeling is absent', async () => {
  const c = await buildPair(makeDoc({ rel: { spatial: REL_SPATIAL }, bel: { spatial: BEL_SPATIAL } }), null);
  assert.equal(CompositionSchema.safeParse(c).success, true);
  assert.equal(c.spatial.authority, 'PRODUCTION_MAIN');
  assert.equal(c.spatial.status, 'CANON_OBSERVED');
  assert.equal(c.spatial.production_spatial_records, 2);
  assert.deepEqual([c.spatial.coverage.production_assigned, c.spatial.coverage.remodeling_assigned], [2, 0]);
  const rel = c.spatial.countries.find((x) => x.name === 'Reltronland')!;
  assert.deepEqual([spatialRecordSide(rel), spatialRecordAuthority(rel), spatialShareStatus(rel), spatialDerivedStatus(rel)], ['production', 'PRODUCTION_MAIN', 'CANON_OBSERVED', 'CANON_DERIVED']);
  assert.equal(rel.remodeling?.status, 'RECORD_ABSENT');
  assert.ok(c.unknowns.some((u) => /production main.*DEPLOYMENT_UNVERIFIED/.test(u)));
  assert.ok(!c.unknowns.some((u) => /carries 2 spatial records, so these values are not published Studio canon/.test(u)));

  // Assistant, Calculator, REST API and Page Mirror all reflect PRODUCTION_MAIN canon with production commit SHA.
  const idx = makeIndex(c);
  const ans = answerQuestion(idx, 'Spatial 3D composition Reltronland.');
  assert.equal(ans.status, 'CANON_OBSERVED');
  assert.match(ans.citations[0]!.url, new RegExp(`Reltroner/reltroner-studio/blob/${PROD_1}/`));
  assert.ok(ans.limitations.some((l) => /DEPLOYMENT_UNVERIFIED/.test(l)));

  const calc = evaluate(idx, { operation: 'calculate', formula: 'population_x_habitat_share', entity_id: 'country:reltronland', category: 'underground' });
  assert.equal(calc.ok, true);
  if (calc.ok) {
    assert.deepEqual([calc.result.result_value, calc.result.result_status, calc.result.source_role], [188.1, 'CANON_DERIVED', 'production']);
    assert.equal(calc.result.source?.repository, 'Reltroner/reltroner-studio');
    assert.equal(calc.result.source?.commit_sha, PROD_1);
  }

  const world = await apiArtifacts();
  const prodWorld = { ...world, 'assistant-index': { ...world.index, composition: c } };
  const res = await handleRest(new Request(`${ORIGIN}/api/v1/statistics?entity=country:reltronland&indicator=population&include_composition=true`), fakeEnv(prodWorld));
  const body = (await res.json()) as Record<string, any>;
  assert.deepEqual([body.data.composition.spatial_3d.status, body.data.composition.spatial_3d.derived_status, body.data.composition.spatial_3d.authority], ['CANON_OBSERVED', 'CANON_DERIVED', 'PRODUCTION_MAIN']);
  assert.equal(body.evidence.find((e: { id: string }) => e.id === 'composition:country:reltronland:spatial').commit_sha, PROD_1);

  const shaped = shapeSpatial(c);
  assert.equal(shaped.data[0]!.source_role, 'production');
  assert.equal(shaped.data[0]!.status, 'CANON_OBSERVED');
  assert.equal(shaped.data[0]!.sources[0]!.commit_sha, PROD_1);
});

test('Scenario 3: identical production and remodeling Spatial 3D resolves to production canon without false conflict', async () => {
  const doc = makeDoc({ rel: { spatial: REL_SPATIAL }, bel: { land: 363, spatial: BEL_SPATIAL } });
  const c = await buildPair(doc, doc);
  assert.equal(CompositionSchema.safeParse(c).success, true);
  assert.equal(c.spatial.authority, 'PRODUCTION_MAIN');
  assert.equal(c.spatial.status, 'CANON_OBSERVED');
  for (const name of ['Reltronland', 'Beluftner']) {
    const row = c.spatial.countries.find((x) => x.name === name)!;
    assert.equal(row.source_side, 'production');
    assert.equal(row.remodeling?.status, 'IDENTICAL');
    assert.deepEqual(row.remodeling?.surface, []);
    assert.deepEqual(row.remodeling?.habitats, []);
  }
  const shaped = shapeSpatial(c);
  assert.ok(!shaped.data.some((d) => d.data_id === 'data-spatial-remodeling-proposals'), 'no spurious remodeling diff table when identical');
});

test('Scenario 4: conflicting production and remodeling records keep production canon authoritative and isolate remodeling proposal', async () => {
  const c = await buildPair(
    makeDoc({ rel: { land: 104, pop: 855, spatial: REL_SPATIAL } }),
    makeDoc({ rel: { land: 120, pop: 900, spatial: REL_ALT_SPATIAL } }),
  );
  assert.equal(CompositionSchema.safeParse(c).success, true);
  assert.equal(c.spatial.authority, 'PRODUCTION_MAIN');
  assert.equal(c.spatial.status, 'CANON_OBSERVED');
  const rel = c.spatial.countries.find((x) => x.name === 'Reltronland')!;
  assert.equal(rel.source_side, 'production');
  assert.equal(rel.land_area_million_km2, 104);
  assert.equal(rel.population_billion, 855);
  assert.equal(rel.surface[0]!.pct, 58);
  assert.equal(rel.surface[0]!.area_million_km2, 60.32, 'production area uses production land 104');
  assert.equal(rel.habitats[1]!.pct, 22);
  assert.equal(rel.habitats[1]!.absolute_billion, 188.1, 'production residents use production population 855');

  // Remodeling comparison preserves remodeling values with remodeling denominators only.
  assert.equal(rel.remodeling?.status, 'DIFFERENT');
  assert.equal(rel.remodeling?.land_area_million_km2, 120);
  assert.equal(rel.remodeling?.population_billion, 900);
  assert.equal(rel.remodeling?.surface[0]!.pct, 50);
  assert.equal(rel.remodeling?.surface[0]!.area_million_km2, 60, 'remodeling comparison uses remodeling land 120');
  assert.equal(rel.remodeling?.habitats[1]!.pct, 27);
  assert.equal(rel.remodeling?.habitats[1]!.absolute_billion, 243, 'remodeling comparison uses remodeling population 900');

  // Assistant reports production canon and separately cites the differing remodeling proposal.
  const ans = answerQuestion(makeIndex(c), 'Spatial 3D composition Reltronland.');
  assert.equal(ans.status, 'MIXED');
  assert.ok(ans.statements.some((s) => s.status === 'CANON_OBSERVED' && /Underground 22% \(188\.1 B\)/.test(s.text)));
  assert.ok(ans.statements.some((s) => s.status === 'PROPOSED' && /differing Spatial 3D proposal/.test(s.text)));
  const shaped = shapeSpatial(c);
  assert.ok(shaped.data.some((d) => d.data_id === 'data-spatial-remodeling-proposals' && d.status === 'PROPOSED' && d.source_role === 'remodeling'));
});

test('Scenario 5: partial production coverage emits MIXED authority and isolates per-record authority and denominators', async () => {
  const c = await buildPair(
    makeDoc({ rel: { land: 104, spatial: REL_SPATIAL }, bel: { land: 88 } }),
    makeDoc({ rel: { land: 104, spatial: REL_SPATIAL }, bel: { land: 363, spatial: BEL_SPATIAL } }),
  );
  assert.equal(CompositionSchema.safeParse(c).success, true);
  assert.equal(c.spatial.authority, 'MIXED_PRODUCTION_AND_REMODELING');
  assert.equal(c.spatial.status, 'MIXED');
  assert.equal(c.spatial.production_spatial_records, 1);
  assert.deepEqual([c.spatial.coverage.production_assigned, c.spatial.coverage.remodeling_assigned], [1, 1]);

  const rel = c.spatial.countries.find((x) => x.name === 'Reltronland')!;
  const bel = c.spatial.countries.find((x) => x.name === 'Beluftner')!;
  assert.deepEqual([rel.source_side, rel.share_status, rel.derived_status], ['production', 'CANON_OBSERVED', 'CANON_DERIVED']);
  assert.deepEqual([bel.source_side, bel.share_status, bel.derived_status], ['remodeling', 'PROPOSED', 'PROPOSED']);
  assert.equal(bel.land_area_million_km2, 363, 'remodeling-only nation keeps its own remodeling land area');
  assert.equal(bel.surface[0]!.area_million_km2, 315.81);

  const idx = makeIndex(c);
  const relCalc = evaluate(idx, { operation: 'calculate', formula: 'population_x_habitat_share', entity_id: 'country:reltronland', category: 'underground' });
  const belCalc = evaluate(idx, { operation: 'calculate', formula: 'population_x_habitat_share', entity_id: 'country:beluftner', category: 'underground' });
  assert.ok(relCalc.ok && belCalc.ok);
  assert.deepEqual([relCalc.result.result_status, relCalc.result.source_role], ['CANON_DERIVED', 'production']);
  assert.deepEqual([belCalc.result.result_status, belCalc.result.source_role], ['PROPOSED', 'remodeling']);

  const shaped = shapeSpatial(c);
  assert.equal(shaped.data[0]!.source_role, 'mixed');
  assert.equal(shaped.data[0]!.status, 'MIXED');
  assert.equal(shaped.data[0]!.sources.length, 2);
});

test('Scenario 6: missing spatial records on both sides yields INSUFFICIENT_DATA with no fabricated values', async () => {
  const c = await buildPair(makeDoc(), makeDoc());
  assert.equal(CompositionSchema.safeParse(c).success, true);
  assert.equal(c.spatial.status, 'INSUFFICIENT_DATA');
  assert.equal(c.spatial.production_spatial_records, 0);
  assert.deepEqual([c.spatial.coverage.surface_assigned, c.spatial.coverage.habitat_assigned, c.spatial.coverage.production_assigned, c.spatial.coverage.remodeling_assigned], [0, 0, 0, 0]);
  assert.ok(c.spatial.countries.every((x) => x.source_side === 'none' && x.surface_status === 'NOT_ASSIGNED' && x.habitat_status === 'NOT_ASSIGNED' && x.surface.length === 0 && x.habitats.length === 0));
  const ans = answerQuestion(makeIndex(c), 'Spatial 3D composition Reltronland.');
  assert.equal(ans.status, 'INSUFFICIENT_DATA');
  assert.equal(ans.citations.length, 0);
});

test('Scenario 7: invalid percentages or invalid denominators on either side fail closed', async () => {
  // Production percentage does not close to 100.
  await assert.rejects(
    buildPair(makeDoc({ rel: { spatial: { surface: { nature_minimal_intervention: 60, urban_active: 20, urban_operational_low_or_biological_zero: 20, urban_dormant: 10 }, habitat: REL_SPATIAL.habitat } } }), null),
    /production Reltronland\.land_surface_pct sums to 110/,
  );
  // Production unknown category key.
  await assert.rejects(
    buildPair(makeDoc({ rel: { spatial: { surface: { ...REL_SPATIAL.surface!, orbital: 0 }, habitat: REL_SPATIAL.habitat } } }), null),
    /COMPOSITION_UNKNOWN_CATEGORIES: production Reltronland\.land_surface_pct/,
  );
  // Negative land denominator in production fails closed instead of silently becoming null.
  await assert.rejects(
    buildPair(makeDoc({ rel: { land: -5, spatial: REL_SPATIAL } }), null),
    /COMPOSITION_INVALID_NUMBER: production Reltronland\.land_area_million_km2/,
  );
  // Invalid remodeling vector still fails closed even when production is valid.
  await assert.rejects(
    buildPair(
      makeDoc({ rel: { spatial: REL_SPATIAL } }),
      makeDoc({ rel: { spatial: { surface: REL_SPATIAL.surface, habitat: { surface_land: 70, underground: 22, underwater: 2, floating: 9 } } } }),
    ),
    /remodeling Reltronland\.principal_habitat_pct sums to 103/,
  );
  // Negative remodeling land denominator fails closed.
  await assert.rejects(
    buildPair(makeDoc({ rel: { spatial: REL_SPATIAL } }), makeDoc({ bel: { land: -12, spatial: BEL_SPATIAL } })),
    /COMPOSITION_INVALID_NUMBER: remodeling Beluftner\.land_area_million_km2/,
  );
});

test('Scenario 8: null denominators stay null (never zero) and partial production dimensions never silently import remodeling', async () => {
  const c = await buildPair(
    makeDoc({
      cal: { land: null, spatial: { surface: REL_SPATIAL.surface, habitat: null } },
    }),
    makeDoc({
      cal: { land: 120, spatial: REL_SPATIAL },
    }),
  );
  assert.equal(CompositionSchema.safeParse(c).success, true);
  assert.equal(c.spatial.authority, 'PRODUCTION_MAIN');
  const cal = c.spatial.countries.find((x) => x.name === 'Calespia')!;
  assert.equal(cal.source_side, 'production');
  assert.equal(cal.land_area_million_km2, null, 'null land area stays null, never 0');
  assert.equal(cal.surface_status, 'ASSIGNED');
  assert.ok(cal.surface.every((r) => r.area_million_km2 === null), 'derived areas with null land stay null, never 0');
  assert.equal(cal.habitat_status, 'NOT_ASSIGNED', 'missing production habitat stays NOT_ASSIGNED; never silently imported from remodeling');
  assert.deepEqual(cal.habitats, []);
  assert.equal(cal.remodeling?.status, 'DIFFERENT', 'remodeling habitat proposal remains visible strictly in comparison');
  assert.equal(cal.remodeling?.habitats.length, 4);
  assert.ok(cal.geometry.every((g) => g.status === 'UNASSIGNED'));

  // Calculator refuses surface area derivation when land area is null (unknown, not zero).
  const res = evaluate(makeIndex(c), { operation: 'calculate', formula: 'land_area_x_footprint_share', entity_id: 'country:calespia', category: 'nature_minimal_intervention' });
  assert.equal(res.ok, false);
  if (!res.ok) assert.deepEqual([res.code, res.status], ['VALUE_NOT_ASSIGNED', 'INSUFFICIENT_DATA']);
});

test('Scenario 9: source promotion from remodeling to production transitions authority cleanly between snapshots', async () => {
  const before = await buildPair(
    makeDoc(),
    makeDoc({ rel: { spatial: REL_SPATIAL } }),
    PROD_1,
    DRAFT_1,
  );
  const after = await buildPair(
    makeDoc({ rel: { spatial: REL_SPATIAL } }),
    makeDoc({ rel: { spatial: REL_SPATIAL } }),
    PROD_2,
    DRAFT_1,
  );
  assert.deepEqual([before.spatial.authority, before.spatial.status, before.spatial.production_spatial_records], ['REMODELING_MAIN_CREATOR_RATIFIED_NOT_PRODUCTION', 'PROPOSED', 0]);
  assert.deepEqual([after.spatial.authority, after.spatial.status, after.spatial.production_spatial_records], ['PRODUCTION_MAIN', 'CANON_OBSERVED', 1]);
  assert.equal(before.spatial.countries.find((x) => x.name === 'Reltronland')!.source_side, 'remodeling');
  assert.equal(after.spatial.countries.find((x) => x.name === 'Reltronland')!.source_side, 'production');
  assert.equal(after.sources.production.commit_sha, PROD_2);
});

test('Scenario 10: source removal or supersession leaves zero stale canonical carryover', async () => {
  const canonical = await buildPair(
    makeDoc({ rel: { spatial: REL_SPATIAL } }),
    makeDoc({ rel: { spatial: REL_SPATIAL } }),
    PROD_1,
    DRAFT_1,
  );
  assert.equal(canonical.spatial.authority, 'PRODUCTION_MAIN');

  // Removed from production while still in remodeling -> reverts to remodeling PROPOSED.
  const demoted = await buildPair(
    makeDoc(),
    makeDoc({ rel: { spatial: REL_SPATIAL } }),
    PROD_2,
    DRAFT_1,
  );
  assert.deepEqual([demoted.spatial.authority, demoted.spatial.status, demoted.spatial.production_spatial_records], ['REMODELING_MAIN_CREATOR_RATIFIED_NOT_PRODUCTION', 'PROPOSED', 0]);
  assert.equal(demoted.spatial.countries.find((x) => x.name === 'Reltronland')!.source_side, 'remodeling');

  // Removed from both repositories -> INSUFFICIENT_DATA with zero carryover.
  const removedBoth = await buildPair(makeDoc(), makeDoc(), PROD_2, DRAFT_2);
  assert.deepEqual([removedBoth.spatial.status, removedBoth.spatial.production_spatial_records, removedBoth.spatial.coverage.surface_assigned, removedBoth.spatial.coverage.habitat_assigned], ['INSUFFICIENT_DATA', 0, 0, 0]);
  assert.equal(removedBoth.spatial.countries.find((x) => x.name === 'Reltronland')!.source_side, 'none');
});

test('Phase A.1 narrow review: non-canonical production status labels are never classified as current canon, and metadata changes mark remodeling DIFFERENT', async () => {
  for (const nonCanon of ['PROVISIONAL', 'DEPRECATED', 'SUPERSEDED', 'ARCHIVED', 'PROPOSED', 'DRAFT', 'C_superseded_2026-10-30']) {
    const c = await buildPair(
      makeDoc({ rel: { spatial: { ...REL_SPATIAL, status: nonCanon } } }),
      null,
    );
    assert.equal(CompositionSchema.safeParse(c).success, true, nonCanon);
    assert.equal(c.spatial.production_spatial_records, 0, `${nonCanon} must not count as canonical production spatial`);
    assert.equal(c.spatial.status, 'INSUFFICIENT_DATA', `${nonCanon} must not become CANON_OBSERVED`);
  }

  // Non-canonical production record with remodeling proposal present falls back to remodeling PROPOSED (not CANON_OBSERVED).
  const fallback = await buildPair(
    makeDoc({ rel: { spatial: { ...REL_SPATIAL, status: 'PROVISIONAL_DRAFT' } } }),
    makeDoc({ rel: { spatial: REL_SPATIAL } }),
  );
  assert.equal(fallback.spatial.authority, 'REMODELING_MAIN_CREATOR_RATIFIED_NOT_PRODUCTION');
  assert.equal(fallback.spatial.status, 'PROPOSED');
  assert.equal(fallback.spatial.countries.find((x) => x.name === 'Reltronland')!.source_side, 'remodeling');

  // Remodeling changes denominator text or reference year while keeping numbers identical -> DIFFERENT (not falsely IDENTICAL).
  const prodDoc = makeDoc({ rel: { spatial: REL_SPATIAL } });
  const draftDoc = makeDoc({ rel: { spatial: REL_SPATIAL } });
  ((draftDoc.countries_14[0] as Record<string, unknown>).spatial_3d_canon as Record<string, unknown>).reference = '1010 BAC';
  const refChanged = await buildPair(prodDoc, draftDoc);
  assert.equal(refChanged.spatial.countries.find((x) => x.name === 'Reltronland')!.remodeling?.status, 'DIFFERENT');

  const draftDenom = makeDoc({ rel: { spatial: REL_SPATIAL } });
  ((draftDenom.countries_14[0] as Record<string, unknown>).spatial_3d_canon as Record<string, unknown>).land_footprint_denominator = 'total maritime + terrestrial area';
  const denomChanged = await buildPair(prodDoc, draftDenom);
  assert.equal(denomChanged.spatial.countries.find((x) => x.name === 'Reltronland')!.remodeling?.status, 'DIFFERENT');
});
