import assert from 'node:assert/strict';
import test from 'node:test';
import { readCivilization, verifyCivilizationMirrors } from '../../src/adapters/civilization.ts';
import { fixtureSnapshot } from '../../src/adapters/fixture-snapshot.ts';
import { CivilizationSourceSchema } from '../../src/contracts/civilization.ts';
import { classifyHeight, compareCivilizationDecimals, countBuildingCensus, HEIGHT_CLASSES, validHeightRegistry, type HeightRegistry } from '../../src/domain/civilization.ts';

test('height classification assigns exactly one synthetic adjacent class at every boundary', () => {
  const registry: HeightRegistry = {
    version: 'synthetic', measured_height: 'roof', source_pointer: 'test fixture',
    ranges: HEIGHT_CLASSES.map((id, i) => ({ id, lower: 10 + i * 10, upper: 20 + i * 10, includes_lower: true, includes_upper: false })),
  };
  const classify = (height_m: number | null) => classifyHeight({ kind: 'building', definition: 'roof', height_m }, registry);
  assert.ok(validHeightRegistry(registry));
  for (let i = 0; i < HEIGHT_CLASSES.length; i++) {
    const lower = 10 + i * 10;
    assert.equal(classify(lower - 0.1), HEIGHT_CLASSES[i - 1] ?? 'UNCLASSIFIED');
    assert.equal(classify(lower), HEIGHT_CLASSES[i]);
    assert.equal(classify(lower + 0.1), HEIGHT_CLASSES[i]);
  }
  assert.equal(classify(70), 'UNCLASSIFIED');
  assert.equal(classify(null), 'UNCLASSIFIED');
  assert.equal(classify(NaN), 'UNCLASSIFIED');
  assert.equal(classifyHeight({ kind: 'pylon', definition: 'roof', height_m: 60 }, registry), 'UNCLASSIFIED');
  assert.equal(classifyHeight({ kind: 'building', definition: 'architectural', height_m: 60 }, registry), 'UNCLASSIFIED');
  assert.equal(classifyHeight({ kind: 'building', definition: 'roof', height_m: 5000 }, null), 'UNCLASSIFIED');
  assert.equal(validHeightRegistry({ ...registry, ranges: registry.ranges.map((r, i) => i === 0 ? { ...r, includes_upper: true } : r) }), false);
  assert.equal(validHeightRegistry({ ...registry, ranges: registry.ranges.map((r, i) => i === 0 ? { ...r, upper: 19 } : r) }), false);
});

test('decimal comparisons retain precision and signed or exponential ordering', () => {
  assert.ok(compareCivilizationDecimals('9007199254740993', '9007199254740992') > 0);
  assert.equal(compareCivilizationDecimals('1', '1.00'), 0);
  assert.equal(compareCivilizationDecimals('-0.0', '0'), 0);
  assert.equal(compareCivilizationDecimals('2.19E+5', '219000.00'), 0);
  assert.ok(compareCivilizationDecimals('-11', '-1e1') < 0);
  assert.ok(compareCivilizationDecimals('0.0003', '0.002') < 0);
});

test('joint building census requires complete unique stock and counts only primary functions', () => {
  const registry: HeightRegistry = {
    version: 'synthetic', measured_height: 'roof', source_pointer: 'test fixture',
    ranges: HEIGHT_CLASSES.map((id, i) => ({ id, lower: 10 + i * 10, upper: 20 + i * 10, includes_lower: true, includes_upper: false })),
  };
  const census = {
    country_id: 'test', period: 'test year', scope: 'test stock', expected_unique_stock: 2,
    buildings: [
      { id: 'one', kind: 'building', height_m: 60, definition: 'roof', primary_function: 'mixed_use', secondary_functions: ['office', 'apartment'] },
      { id: 'two', kind: 'building', height_m: null, definition: 'roof', primary_function: null },
    ],
  } as const;
  const cells = countBuildingCensus(census, registry)!;
  assert.equal(cells.get('S6')?.get('mixed_use'), 1);
  assert.equal(cells.get('S6')?.get('office'), 0);
  assert.equal(cells.get('S6')?.get('apartment'), 0);
  assert.equal(cells.get('UNCLASSIFIED')?.get('unclassified'), 1);
  assert.equal([...cells.values()].flatMap((row) => [...row.values()]).reduce((a, b) => a + b), 2);
  assert.equal(countBuildingCensus({ ...census, expected_unique_stock: 3 }, registry), null);
  assert.equal(countBuildingCensus(census, null), null);
  assert.throws(() => countBuildingCensus({ ...census, buildings: [census.buildings[0], census.buildings[0]] }, registry), /duplicate/);
});

test('country source validation preserves zero and null and requires one metric route each', () => {
  const sha = 'f'.repeat(64);
  const fixture = {
    schema_version: 'reltroner-civilization-source.v1', country_id: 'beluftner',
    source: { dataset_id: 'fixture', dataset_sha256: sha, file_sha256: { 'dataset.json': sha }, original_language: 'en', source_owner: 'Reltroner/reltroner-studio' },
    metadata: { dataset_id: 'fixture', version: '1', language: 'en', scope: 'Test only' },
    tables: { metrics: { domain: 'methodology', submodel: 'metric-registry', rows: [{ id: 'actual.zero', value: { decimal: '0' } }, { id: 'unknown', value: null }] } },
    metric_routes: { 'actual.zero': { domain: 'structure', submodel: 'functions' }, unknown: { domain: 'energy', submodel: 'supply' } },
    validation: { verified_recorded_operand_pairs: 0, independent_checks: [] }, ratification_events: [],
  };
  assert.deepEqual(CivilizationSourceSchema.parse(fixture).tables.metrics?.rows, fixture.tables.metrics.rows);
  assert.equal(CivilizationSourceSchema.safeParse({ ...fixture, metric_routes: {} }).success, false);
  assert.equal(CivilizationSourceSchema.safeParse({ ...fixture, tables: { metrics: { ...fixture.tables.metrics, rows: [fixture.tables.metrics.rows[0], fixture.tables.metrics.rows[0]] } } }).success, false);
});

test('civilization artifact validates receipt operands and requires matching mirrors for source-pair qualification', async () => {
  const sha = 'f'.repeat(64);
  const dataset = {
    schema_version: 'reltroner-civilization-source.v1', country_id: 'beluftner',
    source: { dataset_id: 'fixture', dataset_sha256: sha, file_sha256: { 'dataset.json': sha }, original_language: 'en', source_owner: 'Reltroner/reltroner-studio' },
    metadata: { dataset_id: 'fixture', version: '1', language: 'en', scope: 'Test only' },
    tables: {
      metrics: { domain: 'methodology', submodel: 'metric-registry', rows: [
        { id: 'input', value: { decimal: '1' } }, { id: 'result', value: { decimal: '24' }, status: 'DISCOVERY', unit: 'hour' },
      ] },
      formula_registry: { domain: 'methodology', submodel: 'formulas', rows: [{ formula_id: 'test-formula', unit: 'hour' }] },
      calendars: { domain: 'methodology', submodel: 'calendar', rows: [{ days: { decimal: '1' }, name: 'test', unknown: null }] },
    },
    metric_routes: { input: { domain: 'methodology', submodel: 'calendar' }, result: { domain: 'methodology', submodel: 'calendar' } },
    validation: { verified_recorded_operand_pairs: 0, independent_checks: [] },
    ratification_events: [{
      ratification_id: 'fixture-receipt', authorization_id: 'RS-IC-MATH-RAT-001', source_dataset_id: 'fixture', source_dataset_sha256: sha,
      metric_id: 'result', model_version: 'calendar v1', source_pointer: '/tables/metrics/1/value', source_status: 'DISCOVERY',
      effective_status: 'DERIVED_RATIFIED', value_kind: 'CONDITIONAL_DESIGN', unit: 'hour', decimal_result: '24.0', period: 'one day',
      formula_id: 'test-formula', formula_pointer: '/tables/formula_registry/0', inputs: { days: '1' },
      dependency_pointers: ['/tables/metrics/0/value'], checks: ['fixture'], engineering_limit: 'Calendar conversion only.',
    }],
  };
  const path = 'data/asthortera/beluftner-civilization-v1.0.0.json';
  const snapshot = fixtureSnapshot('production', 'a'.repeat(40), { [path]: JSON.stringify(dataset) });
  assert.equal((await readCivilization(snapshot)).countries[0]?.dataset.country_id, 'beluftner');
  await assert.rejects(readCivilization(fixtureSnapshot('remodeling', 'b'.repeat(40), { [path]: JSON.stringify(dataset) })), /production source/);
  const planetPath = 'data/asthortera/planetary-sdi.json';
  const files = {
    [path]: JSON.stringify(dataset),
    [planetPath]: JSON.stringify({
      schema_version: 'reltroner-planetary-sdi.v1', revision: 'fixture', authority: 'fixture',
      cohort: 'fixture', source_path: 'content/places/the-galaxy.md',
      worlds: [{ id: 'fixture-world', name: 'Fixture World', sdi: '0.900', authority: 'CREATOR_RATIFIED' }],
    }),
  };
  const complete = await readCivilization(fixtureSnapshot('production', 'a'.repeat(40), files));
  const mirror = fixtureSnapshot('remodeling', 'b'.repeat(40), files);
  const verified = await verifyCivilizationMirrors(complete, mirror);
  assert.deepEqual(verified.map(record => record.path), [path, planetPath]);
  assert.ok(verified.every(record => /^[a-f0-9]{64}$/.test(record.sha256)));
  await assert.rejects(verifyCivilizationMirrors(await readCivilization(snapshot), mirror), /both national civilization and planetary SDI/);
  await assert.rejects(verifyCivilizationMirrors(complete, fixtureSnapshot('remodeling', 'b'.repeat(40), { [path]: files[path] })), /matching Studio civilization blob/);
  await assert.rejects(verifyCivilizationMirrors(complete, fixtureSnapshot('remodeling', 'b'.repeat(40), {
    ...files, [planetPath]: files[planetPath] + '\n',
  })), /matching Studio civilization blob/);
  await assert.rejects(verifyCivilizationMirrors(complete, {
    ...mirror, async readBlob() { return new TextEncoder().encode('corrupt mirror fixture'); },
  }), /failed blob verification/);
  const event = dataset.ratification_events[0]!;
  const tableOperand = { ...event, dependency_pointers: ['/tables/calendars/0/days'] };
  assert.equal(CivilizationSourceSchema.safeParse({ ...dataset, ratification_events: [tableOperand] }).success, true);
  for (const invalid of [
    { decimal_result: '25' }, { formula_pointer: '/tables/formula_registry/1' },
    { dependency_pointers: ['/tables/metrics/1/value'] }, { dependency_pointers: ['/tables/metrics/4/value'] },
    { dependency_pointers: ['/tables/metrics/0/value', '/tables/metrics/0/value'] },
    { dependency_pointers: ['/tables/calendars/0/name'] }, { dependency_pointers: ['/tables/calendars/0/unknown'] },
    { dependency_pointers: ['/tables/calendars/1/days'] }, { dependency_pointers: ['/tables/calendars/00/days'] },
    { dependency_pointers: ['/tables/calendars/0/toString'] }, { dependency_pointers: ['/tables/missing/0/days'] },
  ]) {
    assert.equal(CivilizationSourceSchema.safeParse({ ...dataset, ratification_events: [{ ...event, ...invalid }] }).success, false);
  }
  const [input, result] = dataset.tables.metrics.rows;
  const cycle = CivilizationSourceSchema.safeParse({ ...dataset,
    tables: { ...dataset.tables, metrics: { ...dataset.tables.metrics, rows: [{ ...input, status: 'DISCOVERY', unit: 'hour' }, result] } },
    ratification_events: [event, { ...event, ratification_id: 'second', metric_id: 'input', decimal_result: '1',
      source_pointer: '/tables/metrics/0/value', dependency_pointers: ['/tables/metrics/1/value'] }],
  });
  assert.equal(cycle.success, false);
  assert.ok(cycle.error?.issues.some(issue => issue.message === 'Cyclic executable ratification dependencies'));
});
