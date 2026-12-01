/**
 * RS-AUTO-INTEGRITY-009 Phase D.3 Acceptance Verification — 14 focused deterministic fixtures
 * covering calendar precision & uncertainty, conflicting temporal anchors, verified causal
 * attribution, institutional chronology & nested framing, arbitrary-length strict cycles,
 * and tightened relational evidence integrity.
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import { offlineDeployment } from '../../src/adapters/deployment.ts';
import { fixtureSnapshot } from '../../src/adapters/fixture-snapshot.ts';
import type { NarrativeAuditFinding, NarrativeEntity, NarrativeRelationship } from '../../src/domain/creative.ts';
import { compareSources } from '../../src/engine/comparator.ts';
import {
  classifyTemporalVsCausalLink,
  compareComparableFacts,
  compareNormalizedTemporalValues,
  detectStrictTemporalCycles,
  extractChronologyFacts,
  hasExplicitCausalStatement,
  parseBacAcExpression,
  runChronologicalIntegrityChecks,
  runFactConsistencyAudit,
  verifyCreativeEvidence,
  type ComparableFact,
  type StrictTemporalEdge,
} from '../../src/engine/creative-intelligence/index.ts';
import { buildKnowledgeGraph } from '../../src/engine/graph-builder.ts';
import { readLines } from '../../src/engine/evidence.ts';
import { extractStatistics, NCCM_DATASET_PATH } from '../../src/engine/observations.ts';
import { runQa } from '../../src/engine/qa.ts';
import { SHA_A, SHA_B, creativeWorld } from '../fixtures/creative-fixture.ts';
import { nccmFixture } from '../fixtures/nccm-fixture.ts';

const DEP = offlineDeployment('phase-d3-acceptance');

function temporalFact(overrides: Partial<ComparableFact> & { date?: string }): ComparableFact {
  const { date, ...rest } = overrides;
  const parsed = date ? parseBacAcExpression(date)! : parseBacAcExpression('983 BAC')!;
  return {
    entity_id: 'event:test-milestone',
    entity_label: 'Test Milestone',
    predicate: 'event_date_bac',
    value: { type: 'temporal', temporal: parsed },
    unit: parsed.calendar,
    scope: 'historical_event_date',
    temporal_ref: 'HISTORICAL_EVENT',
    calendar: parsed.calendar,
    temporal_precision: parsed.precision,
    original_date: parsed.original_date,
    canon_status: 'CANON_OBSERVED',
    narrative_framing: 'AUTHORITATIVE',
    source_side: 'production',
    repository: 'Reltroner/reltroner-studio',
    commit_sha: SHA_A,
    path: 'content/events/history-timeline.md',
    blob_sha: 'c'.repeat(40),
    line: 10,
    locator: 'content/events/history-timeline.md#L10',
    quote: `10: ${parsed.original_date}`,
    rule_id: 'CHRONO-MILESTONE-HEADING',
    ...rest,
  };
}

// Acceptance Fixture 1: Different astronomical dates in the same year
test('D3-ACC-1: different astronomical dates in the same year conflict; year-only vs astronomical stays compatible refinement', () => {
  const thireon19 = parseBacAcExpression('19 Thireon 138 AC');
  const aurethea14 = parseBacAcExpression('14 Aurethea 138 AC');
  const yearOnly138 = parseBacAcExpression('138 AC');
  assert.ok(thireon19 && aurethea14 && yearOnly138);

  // Two distinct astronomical dates in the same year MUST NOT be equated as identical!
  const diffAstro = compareNormalizedTemporalValues(thireon19, aurethea14);
  assert.equal(diffAstro.kind, 'EXACT_CONFLICT');

  // Same astronomical date in two canonical Asthorteran formats MUST agree
  const fmtA = parseBacAcExpression('1048 BAC, Thireon 14, Rootday');
  const fmtB = parseBacAcExpression('1048 BAC · THI-14 · Rootday');
  assert.ok(fmtA && fmtB);
  assert.equal(compareNormalizedTemporalValues(fmtA, fmtB).kind, 'EXACT_AGREEMENT');

  // Exact year vs exact astronomical date in that same year is compatible refinement, NOT exact identical astronomical date and NOT conflict
  const yearVsAstro = compareNormalizedTemporalValues(yearOnly138, thireon19);
  assert.equal(yearVsAstro.kind, 'APPROXIMATE_COMPATIBLE');

  // Invalid Asthorteran calendar day (Eilora has 30 days) must be rejected cleanly
  assert.equal(parseBacAcExpression('31 Eilora 138 AC'), null);
});

// Acceptance Fixture 2: Same-year order with unknown sub-year precision
test('D3-ACC-2: same-year strict temporal precedence with unknown sub-year precision does not emit verified contradiction; astronomical sub-year order is enforced', async () => {
  const world = await creativeWorld();
  const evtA = temporalFact({ date: '1048 BAC', entity_id: 'event:neiput-crisis', entity_label: 'Neiput Border Crisis', path: 'content/events/a.md', line: 5, locator: 'content/events/a.md#L5' });
  const evtB = temporalFact({ date: '1048 BAC', entity_id: 'event:war-outbreak', entity_label: 'War Outbreak', path: 'content/events/b.md', line: 5, locator: 'content/events/b.md#L5' });
  const prereq: ComparableFact = {
    ...evtA,
    entity_id: 'event:neiput-crisis->event:war-outbreak',
    entity_label: 'Neiput Border Crisis before War Outbreak',
    predicate: 'temporal_prerequisite',
    value: { type: 'temporal_ordering', earlier_entity_id: 'event:neiput-crisis', earlier_label: 'Neiput Border Crisis', later_entity_id: 'event:war-outbreak', later_label: 'War Outbreak', strict: true },
    scope: 'strict_temporal_before',
    temporal_ref: 'CHRONOLOGICAL_ORDERING',
    path: 'content/events/history-timeline.md',
    line: 20,
    locator: 'content/events/history-timeline.md#L20',
    quote: 'Chronological prerequisite: event:neiput-crisis strictly before event:war-outbreak',
    rule_id: 'CHRONO-EXPLICIT-PREREQ',
  };

  // Same year with unknown sub-year order -> NEVER VERIFIED_CONTRADICTION
  const unknownSubyear = runChronologicalIntegrityChecks({ facts: [evtA, evtB, prereq], entities: world.creative.entities, stats: world.stats });
  assert.equal(unknownSubyear.filter((f) => f.classification === 'VERIFIED_CONTRADICTION').length, 0);

  // Same year with explicit Asthorteran astronomical order: Aurethea (month 1) < Thireon (month 8) -> valid (0 contradictions)
  const astroEarlier = temporalFact({ date: '14 Aurethea 138 AC', entity_id: 'event:neiput-crisis', entity_label: 'Neiput Border Crisis', path: 'content/events/a.md', line: 5, locator: 'content/events/a.md#L5' });
  const astroLater = temporalFact({ date: '19 Thireon 138 AC', entity_id: 'event:war-outbreak', entity_label: 'War Outbreak', path: 'content/events/b.md', line: 5, locator: 'content/events/b.md#L5' });
  const validAstro = runChronologicalIntegrityChecks({ facts: [astroEarlier, astroLater, prereq], entities: world.creative.entities, stats: world.stats });
  assert.equal(validAstro.filter((f) => f.classification === 'VERIFIED_CONTRADICTION').length, 0);

  // Reversed astronomical order within same year: Thireon 19 strictly before Aurethea 14 -> VERIFIED_CONTRADICTION!
  const reversedAstro = runChronologicalIntegrityChecks({
    facts: [
      { ...astroLater, entity_id: 'event:neiput-crisis', entity_label: 'Neiput Border Crisis' },
      { ...astroEarlier, entity_id: 'event:war-outbreak', entity_label: 'War Outbreak' },
      prereq,
    ],
    entities: world.creative.entities,
    stats: world.stats,
  });
  assert.equal(reversedAstro.filter((f) => f.classification === 'VERIFIED_CONTRADICTION').length, 1);
});

// Acceptance Fixture 3: Approximate date with no source-defined uncertainty margin (+ unordered range / local calendar / incomplete expr)
test('D3-ACC-3: approximate point without source-defined margin preserves uncertainty and never invents a 50-year contradiction window', () => {
  const approxNoBound = parseBacAcExpression('c. 950 BAC');
  const exact800 = parseBacAcExpression('800 BAC');
  assert.ok(approxNoBound && exact800);
  // Must NOT attach an invented heuristic uncertainty_years!
  assert.equal(approxNoBound.uncertainty_years, undefined);

  // Comparing an approximate point without a source bound against 800 BAC MUST preserve uncertainty, NEVER emit DISJOINT_BOUNDS / VERIFIED_CONTRADICTION
  const cmp = compareNormalizedTemporalValues(approxNoBound, exact800);
  assert.equal(cmp.kind, 'INSUFFICIENT_EVIDENCE');
  const factCmp = compareComparableFacts(
    temporalFact({ date: 'c. 950 BAC', path: 'content/events/a.md', locator: 'content/events/a.md#L1' }),
    temporalFact({ date: '800 BAC', path: 'content/events/b.md', locator: 'content/events/b.md#L1' }),
  );
  assert.equal(factCmp.outcome, 'INSUFFICIENT_EVIDENCE');

  // Unordered "between 1040 and 1050 BAC" is a bounding range, NOT an inverted directional event span!
  const unorderedBetween = parseBacAcExpression('between 1040 and 1050 BAC');
  assert.ok(unorderedBetween);
  assert.equal(unorderedBetween.inverted, undefined);
  assert.equal(unorderedBetween.start_axis, -1050);
  assert.equal(unorderedBetween.end_axis, -1040);

  // Local civilizational calendar with unspecified calendar_name MUST NOT equate two unnamed calendars
  const unnamedLocalA = { calendar: 'LOCAL_CIVILIZATIONAL' as const, precision: 'EXACT' as const, start_axis: 100, end_axis: 100, original_date: 'Year 100' };
  const unnamedLocalB = { calendar: 'LOCAL_CIVILIZATIONAL' as const, precision: 'EXACT' as const, start_axis: 100, end_axis: 100, original_date: 'Year 100' };
  assert.equal(compareNormalizedTemporalValues(unnamedLocalA, unnamedLocalB).kind, 'INSUFFICIENT_EVIDENCE');

  // Incomplete or ambiguous disjunctive expressions must not be silently truncated to an exact date
  assert.equal(parseBacAcExpression('1048 BAC or 1050 BAC'), null);
  assert.equal(parseBacAcExpression('1048 BAC–'), null);
});

// Acceptance Fixture 4: Explicitly bounded disjoint dates
test('D3-ACC-4: explicitly source-bounded disjoint dates emit DISJOINT_BOUNDS / VERIFIED_CONTRADICTION', () => {
  const boundedRange = temporalFact({ date: 'between 900 and 850 BAC', entity_id: 'event:bounded', path: 'content/events/a.md', locator: 'content/events/a.md#L1' });
  const outsideExact = temporalFact({ date: '1100 BAC', entity_id: 'event:bounded', path: 'content/events/b.md', locator: 'content/events/b.md#L1' });
  assert.equal(compareComparableFacts(boundedRange, outsideExact).outcome, 'VERIFIED_CONTRADICTION');

  const explicitMargin = parseBacAcExpression('c. 950 ± 10 BAC');
  assert.ok(explicitMargin);
  assert.equal(explicitMargin.uncertainty_years, 10);
  assert.equal(compareNormalizedTemporalValues(explicitMargin, parseBacAcExpression('949 BAC')!).kind, 'APPROXIMATE_COMPATIBLE');
  assert.equal(compareNormalizedTemporalValues(explicitMargin, parseBacAcExpression('920 BAC')!).kind, 'DISJOINT_BOUNDS');
});

// Acceptance Fixture 5: Conflicting temporal anchors in reversed input order
test('D3-ACC-5: conflicting authoritative temporal anchors produce identical order-independent uncertain conclusions without first-match contradiction bias', async () => {
  const world = await creativeWorld();
  const alpha950 = temporalFact({ date: '950 BAC', entity_id: 'event:alpha', entity_label: 'Alpha Event', path: 'content/events/a.md', line: 5, locator: 'content/events/a.md#L5' });
  const alpha1100 = temporalFact({ date: '1100 BAC', entity_id: 'event:alpha', entity_label: 'Alpha Event', path: 'content/events/b.md', line: 5, locator: 'content/events/b.md#L5' });
  const beta1050 = temporalFact({ date: '1050 BAC', entity_id: 'event:beta', entity_label: 'Beta Event', path: 'content/events/c.md', line: 5, locator: 'content/events/c.md#L5' });
  const prereq: ComparableFact = {
    ...alpha950,
    entity_id: 'event:alpha->event:beta',
    entity_label: 'Alpha Event before Beta Event',
    predicate: 'temporal_prerequisite',
    value: { type: 'temporal_ordering', earlier_entity_id: 'event:alpha', earlier_label: 'Alpha Event', later_entity_id: 'event:beta', later_label: 'Beta Event', strict: true },
    scope: 'strict_temporal_before',
    temporal_ref: 'CHRONOLOGICAL_ORDERING',
    path: 'content/events/history-timeline.md',
    line: 40,
    locator: 'content/events/history-timeline.md#L40',
    quote: 'Chronological prerequisite: event:alpha strictly before event:beta',
    rule_id: 'CHRONO-EXPLICIT-PREREQ',
  };

  const forward = runChronologicalIntegrityChecks({ facts: [alpha950, alpha1100, beta1050, prereq], entities: world.creative.entities, stats: world.stats });
  const reversed = runChronologicalIntegrityChecks({ facts: [alpha1100, alpha950, beta1050, prereq], entities: world.creative.entities, stats: world.stats });

  // Order-independence: identical findings regardless of input order!
  assert.deepEqual(forward, reversed);
  // MUST NOT silently select one conflicting anchor to emit a downstream VERIFIED_CONTRADICTION
  assert.equal(forward.filter((f) => f.classification === 'VERIFIED_CONTRADICTION').length, 0);
  // MUST preserve all conflicting evidence as an uncertain POTENTIAL_INCONSISTENCY
  assert.equal(forward.length, 1);
  assert.equal(forward[0]!.classification, 'POTENTIAL_INCONSISTENCY');
  assert.equal(forward[0]!.is_defect, false);
  assert.ok(forward[0]!.passages.some((p) => p.path === 'content/events/a.md'));
  assert.ok(forward[0]!.passages.some((p) => p.path === 'content/events/b.md'));
});

// Helper to build a minimal verified-evidence world with two named event entities and custom timeline prose
async function causalWorld(timelineLines: string[]) {
  const nccm = nccmFixture();
  const prod = fixtureSnapshot('production', SHA_A, {
    [NCCM_DATASET_PATH]: JSON.stringify(nccm),
    'content/factions/alpha.md': '# Alpha\n',
    'content/factions/beluftner.md': '# Beluftner\n',
    'content/factions/gamma.md': '# Gamma\n',
    'content/events/history-timeline.md': timelineLines.join('\n') + '\n',
  });
  const remod = fixtureSnapshot('remodeling', SHA_B, { [NCCM_DATASET_PATH]: JSON.stringify(nccm) });
  const audit = await compareSources(prod, remod, { deployment: DEP });
  const stats = await extractStatistics(prod, remod);
  const qaProd = runQa(nccm, 'PRODUCTION_MAIN');
  const graph = await buildKnowledgeGraph({ audit, stats, qa: qaProd, production: prod, remodeling: remod });
  const blobSha = prod.entries.get('content/events/history-timeline.md')!.sha;
  const srcEnt: NarrativeEntity = {
    id: 'nar:event:neiput-crisis',
    kind: 'conflict',
    name: 'Neiput Border Crisis',
    canon_status: 'CANON_OBSERVED',
    source_side: 'production',
    source_path: 'content/events/history-timeline.md',
    commit_sha: SHA_A,
    blob_sha: blobSha,
    evidence_line: 1,
    evidence_locator: 'content/events/history-timeline.md#L1',
    evidence_quote: timelineLines[0]!,
    summary: 'Neiput Border Crisis',
    historical_bac: null,
    editorial_updated_at: null,
    extraction_confidence: 'EXPLICIT_PROSE',
    original_terminology: ['Neiput Border Crisis'],
    related_country_id: null,
    attributes: {},
  };
  const tgtEnt: NarrativeEntity = {
    id: 'nar:event:war-of-conscience',
    kind: 'conflict',
    name: 'Reltronland–Depcutland War',
    canon_status: 'CANON_OBSERVED',
    source_side: 'production',
    source_path: 'content/events/history-timeline.md',
    commit_sha: SHA_A,
    blob_sha: blobSha,
    evidence_line: 1,
    evidence_locator: 'content/events/history-timeline.md#L1',
    evidence_quote: timelineLines[0]!,
    summary: 'Reltronland–Depcutland War',
    historical_bac: null,
    editorial_updated_at: null,
    extraction_confidence: 'EXPLICIT_PROSE',
    original_terminology: ['Reltronland–Depcutland War'],
    related_country_id: null,
    attributes: {},
  };
  const mkCausalRel = (id: string, line: number, quote: string, overrides?: Partial<NarrativeRelationship>): NarrativeRelationship => ({
    id,
    type: 'CAUSES',
    source_id: srcEnt.id,
    target_id: tgtEnt.id,
    verification: 'VERIFIED_SOURCE_GROUNDED',
    causal_class: 'VERIFIED_CAUSAL',
    source_side: 'production',
    source_path: 'content/events/history-timeline.md',
    commit_sha: SHA_A,
    blob_sha: blobSha,
    evidence_line: line,
    evidence_quote: quote,
    rationale: 'Acceptance test causal link.',
    ...overrides,
  });
  return { prod, remod, graph, stats, entities: [srcEnt, tgtEnt], mkCausalRel };
}

// Acceptance Fixture 6: Verified causal edge backed only by chronology
test('D3-ACC-6: verified CAUSES edge backed only by a chronological statement fails verifyCreativeEvidence', async () => {
  const lines = [
    '# History Timeline',
    'After the Neiput Border Crisis, the Reltronland–Depcutland War began later that year.',
  ];
  const w = await causalWorld(lines);
  const rel = w.mkCausalRel('NREL-CHRONO-ONLY', 2, lines[1]!);
  assert.equal(classifyTemporalVsCausalLink(rel).valid, false);
  const check = await verifyCreativeEvidence(
    { entities: w.entities, relationships: [rel], audit_findings: [], opportunities: [], refactoring_plans: [], scenarios: [], seed_proposals: [] },
    { production: w.prod, remodeling: w.remod, graph: w.graph, stats: w.stats },
  );
  assert.ok(check.violations.some((v) => v.code === 'UNSUPPORTED_VERIFIED_LINK' && v.where.includes('NREL-CHRONO-ONLY')));
});

// Acceptance Fixture 7: Causal quotation concerning unrelated entities (and reversed causal direction)
test('D3-ACC-7: verified CAUSES edge citing unrelated entities or reversed causal direction fails verifyCreativeEvidence', async () => {
  const lines = [
    '# History Timeline',
    'The Gamma Embargo directly caused the Delta Famine.',
    'The Reltronland–Depcutland War directly caused the Neiput Border Crisis.',
    'The Neiput Border Crisis was directly caused by the Reltronland–Depcutland War.',
  ];
  const w = await causalWorld(lines);
  const unrelatedRel = w.mkCausalRel('NREL-UNRELATED', 2, lines[1]!);
  const reversedActive = w.mkCausalRel('NREL-REVERSED-ACTIVE', 3, lines[2]!);
  const reversedPassive = w.mkCausalRel('NREL-REVERSED-PASSIVE', 4, lines[3]!);

  const check = await verifyCreativeEvidence(
    { entities: w.entities, relationships: [unrelatedRel, reversedActive, reversedPassive], audit_findings: [], opportunities: [], refactoring_plans: [], scenarios: [], seed_proposals: [] },
    { production: w.prod, remodeling: w.remod, graph: w.graph, stats: w.stats },
  );
  assert.ok(check.violations.some((v) => v.code === 'UNSUPPORTED_VERIFIED_LINK' && v.where.includes('NREL-UNRELATED')));
  assert.ok(check.violations.some((v) => v.code === 'UNSUPPORTED_VERIFIED_LINK' && v.where.includes('NREL-REVERSED-ACTIVE')));
  assert.ok(check.violations.some((v) => v.code === 'UNSUPPORTED_VERIFIED_LINK' && v.where.includes('NREL-REVERSED-PASSIVE')));
});

// Acceptance Fixture 8: Negated, hypothetical, or quoted in-world belief causal statements
test('D3-ACC-8: negated, hypothetical, and quoted in-world belief statements cannot support verified CAUSES (must stay candidate-only)', async () => {
  const lines = [
    '# History Timeline',
    'The Neiput Border Crisis did not cause the Reltronland–Depcutland War.',
    'If escalated, the Neiput Border Crisis could trigger the Reltronland–Depcutland War.',
    'Depcutian commentators claimed that the Neiput Border Crisis directly caused the Reltronland–Depcutland War.',
  ];
  assert.equal(hasExplicitCausalStatement(lines[1]!), false);
  assert.equal(hasExplicitCausalStatement(lines[2]!), false);
  assert.equal(hasExplicitCausalStatement(lines[3]!), false);

  const w = await causalWorld(lines);
  const badRels = [
    w.mkCausalRel('NREL-NEGATED', 2, lines[1]!),
    w.mkCausalRel('NREL-HYPOTHETICAL', 3, lines[2]!),
    w.mkCausalRel('NREL-BELIEF', 4, lines[3]!),
  ];
  const badCheck = await verifyCreativeEvidence(
    { entities: w.entities, relationships: badRels, audit_findings: [], opportunities: [], refactoring_plans: [], scenarios: [], seed_proposals: [] },
    { production: w.prod, remodeling: w.remod, graph: w.graph, stats: w.stats },
  );
  assert.ok(badCheck.violations.some((v) => v.code === 'UNSUPPORTED_VERIFIED_LINK' && v.where.includes('NREL-NEGATED')));
  assert.ok(badCheck.violations.some((v) => v.code === 'UNSUPPORTED_VERIFIED_LINK' && v.where.includes('NREL-HYPOTHETICAL')));
  assert.ok(badCheck.violations.some((v) => v.code === 'UNSUPPORTED_VERIFIED_LINK' && v.where.includes('NREL-BELIEF')));

  // Retaining uncertain causal links as CANDIDATE_HYPOTHESIS passes evidence verification cleanly!
  const candRel = w.mkCausalRel('NREL-CAND-BELIEF', 4, lines[3]!, {
    type: 'CAUSES_CANDIDATE',
    verification: 'CANDIDATE_HYPOTHESIS',
    causal_class: 'THEMATIC_ONLY',
  });
  const okCheck = await verifyCreativeEvidence(
    { entities: w.entities, relationships: [candRel], audit_findings: [], opportunities: [], refactoring_plans: [], scenarios: [], seed_proposals: [] },
    { production: w.prod, remodeling: w.remod, graph: w.graph, stats: w.stats },
  );
  assert.deepEqual(okCheck.violations, []);
});

// Acceptance Fixture 9: Legitimate source-backed causal assertion
test('D3-ACC-9: legitimate positive active and passive source-backed causal assertions pass verifyCreativeEvidence', async () => {
  const lines = [
    '# History Timeline',
    'The Neiput Border Crisis directly caused the Reltronland–Depcutland War.',
    'The Reltronland–Depcutland War was directly triggered by the Neiput Border Crisis.',
  ];
  assert.equal(hasExplicitCausalStatement(lines[1]!), true);
  assert.equal(hasExplicitCausalStatement(lines[2]!), true);

  const w = await causalWorld(lines);
  const activeRel = w.mkCausalRel('NREL-VALID-ACTIVE', 2, lines[1]!);
  const passiveRel = w.mkCausalRel('NREL-VALID-PASSIVE', 3, lines[2]!);
  const check = await verifyCreativeEvidence(
    { entities: w.entities, relationships: [activeRel, passiveRel], audit_findings: [], opportunities: [], refactoring_plans: [], scenarios: [], seed_proposals: [] },
    { production: w.prod, remodeling: w.remod, graph: w.graph, stats: w.stats },
  );
  assert.deepEqual(check.violations, []);
});

// Acceptance Fixture 10: Approximate institutional establishment overlap
test('D3-ACC-10: approximate institutional establishment or dissolution overlap never produces an unjustified verified contradiction', async () => {
  const world = await creativeWorld();
  const estApproxPoint = temporalFact({
    date: 'c. 500 BAC', entity_id: 'institution:frontier-guild', entity_label: 'Frontier Guild',
    predicate: 'institution_establishment', scope: 'institutional_establishment',
    path: 'content/organizations/frontier-guild.md', line: 10, locator: 'content/organizations/frontier-guild.md#L10',
  });
  const act510 = temporalFact({
    date: '510 BAC', entity_id: 'institution:frontier-guild', entity_label: 'Frontier Guild',
    predicate: 'event_date_bac', temporal_actor_role: 'INSTITUTIONAL_ACTION',
    path: 'content/events/frontier.md', line: 12, locator: 'content/events/frontier.md#L12',
  });
  const f1 = runChronologicalIntegrityChecks({ facts: [estApproxPoint, act510], entities: world.creative.entities, stats: world.stats });
  assert.equal(f1.filter((f) => f.classification === 'VERIFIED_CONTRADICTION').length, 0);

  const estApproxSpan = temporalFact({
    date: 'c. 550–450 BAC', entity_id: 'institution:frontier-guild', entity_label: 'Frontier Guild',
    predicate: 'institution_establishment', scope: 'institutional_establishment',
    path: 'content/organizations/frontier-guild.md', line: 11, locator: 'content/organizations/frontier-guild.md#L11',
  });
  const f2 = runChronologicalIntegrityChecks({ facts: [estApproxSpan, act510], entities: world.creative.entities, stats: world.stats });
  assert.equal(f2.filter((f) => f.classification === 'VERIFIED_CONTRADICTION').length, 0);
});

// Acceptance Fixture 11: Treaty-specific retroactive effective date
test('D3-ACC-11: treaty-specific retroactive effective date before signing is not automatically rejected as a verified contradiction', async () => {
  const world = await creativeWorld();
  const signed983 = temporalFact({
    date: '983 BAC', entity_id: 'treaty:retro-accord', entity_label: 'Retroactive Accord',
    predicate: 'treaty_signing_date', scope: 'treaty_signing',
    path: 'content/laws/retro-accord.md', line: 5, locator: 'content/laws/retro-accord.md#L5',
  });
  const effectiveRetro = temporalFact({
    date: '985 BAC', entity_id: 'treaty:retro-accord', entity_label: 'Retroactive Accord',
    predicate: 'treaty_effective_date', scope: 'treaty_effective_retroactive',
    quote: 'Effective Date: 985 BAC (applied retroactively by treaty clause)',
    path: 'content/laws/retro-accord.md', line: 6, locator: 'content/laws/retro-accord.md#L6',
  });
  const fRetro = runChronologicalIntegrityChecks({ facts: [signed983, effectiveRetro], entities: world.creative.entities, stats: world.stats });
  assert.equal(fRetro.length, 0);

  // Even without an explicit retroactive label, lacking a non-retroactivity rule yields review candidate (NOT VERIFIED_CONTRADICTION)
  const effectiveUnspecified = temporalFact({
    date: '985 BAC', entity_id: 'treaty:retro-accord', entity_label: 'Retroactive Accord',
    predicate: 'treaty_effective_date', scope: 'treaty_effective',
    quote: 'Effective Date: 985 BAC',
    path: 'content/laws/retro-accord.md', line: 7, locator: 'content/laws/retro-accord.md#L7',
  });
  const fUnspec = runChronologicalIntegrityChecks({ facts: [signed983, effectiveUnspecified], entities: world.creative.entities, stats: world.stats });
  assert.equal(fUnspec.filter((f) => f.classification === 'VERIFIED_CONTRADICTION').length, 0);
  assert.equal(fUnspec.length, 1);
  assert.equal(fUnspec[0]!.classification, 'CREATIVE_REVIEW_CANDIDATE');
  assert.equal(fUnspec[0]!.is_defect, false);

  // Explicit source-backed non-retroactivity rule DOES emit VERIFIED_CONTRADICTION
  const effectiveNonRetro = temporalFact({
    date: '985 BAC', entity_id: 'treaty:retro-accord', entity_label: 'Retroactive Accord',
    predicate: 'treaty_effective_date', scope: 'treaty_effective_non_retroactive',
    quote: 'Effective Date: 985 BAC (non-retroactive; takes effect only after signing)',
    path: 'content/laws/retro-accord.md', line: 8, locator: 'content/laws/retro-accord.md#L8',
  });
  const fNonRetro = runChronologicalIntegrityChecks({ facts: [signed983, effectiveNonRetro], entities: world.creative.entities, stats: world.stats });
  assert.equal(fNonRetro.filter((f) => f.classification === 'VERIFIED_CONTRADICTION').length, 1);
});

// Acceptance Fixture 12: Nested active-looking heading inside an archived or proposed section (and superseded doc frontmatter)
test('D3-ACC-12: nested active-looking headings inherit archived/proposed/unreliable context and superseded docs cannot promote to canon', async () => {
  const nccm = nccmFixture();
  const prod = fixtureSnapshot('production', SHA_A, {
    [NCCM_DATASET_PATH]: JSON.stringify(nccm),
    'content/events/history-timeline.md': [
      '# Asthortera Historical Timeline',
      '',
      '### 983 BAC — The Stelhaven Accord',
      '',
      '## Archived Legacy Timeline Notes',
      '',
      '### 990 BAC — The Stelhaven Accord',
      '',
      '## Remodeling Proposal Notes',
      '',
      '### 980 BAC — The Stelhaven Accord',
    ].join('\n') + '\n',
    'content/laws/stelhaven-accord-983.md': [
      '---',
      'title: "Legacy Draft of Stelhaven Accord"',
      'canonStatus: "Superseded Historical Draft"',
      'published: false',
      '---',
      '# The Stelhaven Accord',
      '',
      '## Treaty Provisions',
      '',
      '**Date Ratified**: 995 BAC',
    ].join('\n') + '\n',
  });
  const remod = fixtureSnapshot('remodeling', SHA_B, { [NCCM_DATASET_PATH]: JSON.stringify(nccm) });
  const stats = await extractStatistics(prod, remod);
  const extracted = await extractChronologyFacts(prod, stats);

  const archivedNested = extracted.facts.find((f) => f.path === 'content/events/history-timeline.md' && f.original_date === '990 BAC');
  const proposedNested = extracted.facts.find((f) => f.path === 'content/events/history-timeline.md' && f.original_date === '980 BAC');
  const supersededDocFact = extracted.facts.find((f) => f.path === 'content/laws/stelhaven-accord-983.md' && f.original_date === '995 BAC');

  assert.ok(archivedNested, 'Nested heading inside Archived section should still be extracted with ARCHIVED status');
  assert.equal(archivedNested.canon_status, 'ARCHIVED');
  assert.equal(archivedNested.narrative_framing, 'HISTORICAL_SUPERSEDED');

  assert.ok(proposedNested, 'Nested heading inside Proposed section should inherit PROPOSED status');
  assert.equal(proposedNested.canon_status, 'PROPOSED');

  assert.ok(supersededDocFact, 'Superseded doc fact should inherit ARCHIVED status across ordinary subheadings');
  assert.equal(supersededDocFact.canon_status, 'ARCHIVED');
  assert.equal(supersededDocFact.narrative_framing, 'HISTORICAL_SUPERSEDED');

  // Full fact consistency audit must produce ZERO verified contradictions!
  const auditOut = await runFactConsistencyAudit({ production: prod, remodeling: remod, stats, entities: [], relationships: [] });
  assert.equal(auditOut.findings.filter((f) => f.classification === 'VERIFIED_CONTRADICTION').length, 0);
});

// Acceptance Fixture 13: Strict temporal cycle beyond the previous 12-node traversal bound
test('D3-ACC-13: strict temporal ordering cycle of length 15 (beyond previous 12-node bound) is deterministically detected', async () => {
  const N = 15;
  const edges: StrictTemporalEdge[] = [];
  const facts: ComparableFact[] = [];
  for (let i = 1; i <= N; i++) {
    const a = `event:node-${String(i).padStart(2, '0')}`;
    const b = `event:node-${String(i === N ? 1 : i + 1).padStart(2, '0')}`;
    edges.push({
      id: `${a}->${b}`, earlier_id: a, earlier_label: a, later_id: b, later_label: b, strict: true,
      source_side: 'production', repository: 'Reltroner/reltroner-studio', commit_sha: SHA_A,
      path: 'content/events/history-timeline.md', blob_sha: 'c'.repeat(40), line: i,
      locator: `content/events/history-timeline.md#L${i}`, quote: `Chronological prerequisite: ${a} strictly before ${b}`,
    });
    facts.push({
      ...temporalFact({ date: '1000 BAC', line: i, locator: `content/events/history-timeline.md#L${i}` }),
      entity_id: `${a}->${b}`, entity_label: `${a} before ${b}`, predicate: 'temporal_prerequisite',
      value: { type: 'temporal_ordering', earlier_entity_id: a, earlier_label: a, later_entity_id: b, later_label: b, strict: true },
      scope: 'strict_temporal_before', temporal_ref: 'CHRONOLOGICAL_ORDERING',
      quote: `Chronological prerequisite: ${a} strictly before ${b}`, rule_id: 'CHRONO-EXPLICIT-PREREQ',
    });
  }

  const cycles = detectStrictTemporalCycles(edges);
  assert.equal(cycles.length, 1);
  assert.equal(cycles[0]!.node_ids.length, N);
  assert.equal(cycles[0]!.edges.length, N);

  const world = await creativeWorld();
  const findings = runChronologicalIntegrityChecks({ facts, entities: world.creative.entities, stats: world.stats });
  assert.equal(findings.length, 1);
  assert.equal(findings[0]!.category, 'IMPOSSIBLE_EVENT_ORDERING');
  assert.equal(findings[0]!.classification, 'VERIFIED_CONTRADICTION');
  assert.equal(findings[0]!.passages.length, N);
});

// Acceptance Fixture 14: Unrelated temporal evidence attempting to satisfy a relational contradiction
test('D3-ACC-14: unrelated temporal passages cannot bypass claim-context verification in verifyCreativeEvidence', async () => {
  const world = await creativeWorld();
  const tlBlob = world.prod.entries.get('content/events/history-timeline.md')!.sha;
  const basePass = (line: number, quote: string, ctx: NonNullable<NarrativeAuditFinding['passages'][number]['claim_context']>) => ({
    side: 'production' as const,
    repository: world.prod.identity.repository,
    commit_sha: world.prod.identity.commit_sha,
    path: 'content/events/history-timeline.md',
    blob_sha: tlBlob,
    line,
    locator: `content/events/history-timeline.md#L${line}`,
    quote,
    claim_context: ctx,
  });

  // Read lines from history-timeline in fixture world so citation verification itself passes and ONLY claim_context is tested
  const tlLines = (await readLines(world.prod, 'content/events/history-timeline.md'))!;
  const nonEmptyIdx: number[] = [];
  for (let i = 0; i < tlLines.length; i++) {
    if (tlLines[i]!.trim().length > 0) nonEmptyIdx.push(i);
    if (nonEmptyIdx.length === 3) break;
  }
  assert.ok(nonEmptyIdx.length >= 2);
  const l1 = nonEmptyIdx[0]! + 1;
  const q1 = tlLines[nonEmptyIdx[0]!]!.trim();
  const l2 = nonEmptyIdx[1]! + 1;
  const q2 = tlLines[nonEmptyIdx[1]!]!.trim();
  const l3 = (nonEmptyIdx[2] ?? nonEmptyIdx[1]!) + 1;
  const q3 = tlLines[nonEmptyIdx[2] ?? nonEmptyIdx[1]!]!.trim();

  // Case A: temporal_prerequisite for alpha->beta paired with UNRELATED entities gamma and delta
  const forgedPrereqFinding: NarrativeAuditFinding = {
    id: 'NAF-UNRELATED-PREREQ',
    category: 'IMPOSSIBLE_EVENT_ORDERING',
    classification: 'VERIFIED_CONTRADICTION',
    severity: 'HIGH',
    title: 'Forged unrelated prerequisite contradiction',
    affected_entities: ['nar:world:asthortera'],
    passages: [
      basePass(l1, q1, { entity_id: 'event:gamma', predicate: 'event_date_bac', scope: 'historical_event_date', unit: 'BAC_AC', temporal_ref: 'HISTORICAL_EVENT' }),
      basePass(l2, q2, { entity_id: 'event:delta', predicate: 'event_date_bac', scope: 'historical_event_date', unit: 'BAC_AC', temporal_ref: 'HISTORICAL_EVENT' }),
      basePass(l3, q3, { entity_id: 'event:alpha->event:beta', predicate: 'temporal_prerequisite', scope: 'strict_temporal_before', unit: 'BAC_AC', temporal_ref: 'CHRONOLOGICAL_ORDERING' }),
    ],
    conflict_hypothesis: 'Unrelated passages smuggled under temporal_prerequisite.',
    storytelling_context: 'Test.',
    review_guidance: 'Reject.',
    is_defect: true,
    evidence_mode: 'CROSS_CLAIM',
  };

  // Case B: same entity with non-relational mismatched temporal predicates (event_date_bac vs era_boundary)
  const forgedSameEntityFinding: NarrativeAuditFinding = {
    id: 'NAF-UNRELATED-SAME-ENT',
    category: 'IMPOSSIBLE_EVENT_ORDERING',
    classification: 'VERIFIED_CONTRADICTION',
    severity: 'HIGH',
    title: 'Forged same-entity unrelated temporal predicates',
    affected_entities: ['nar:world:asthortera'],
    passages: [
      basePass(l1, q1, { entity_id: 'event:alpha', predicate: 'event_date_bac', scope: 'historical_event_date', unit: 'BAC_AC', temporal_ref: 'HISTORICAL_EVENT' }),
      basePass(l2, q2, { entity_id: 'event:alpha', predicate: 'era_boundary', scope: 'documented_era_span', unit: 'BAC_AC', temporal_ref: 'HISTORICAL_ERA' }),
    ],
    conflict_hypothesis: 'Unrelated temporal predicates on same entity.',
    storytelling_context: 'Test.',
    review_guidance: 'Reject.',
    is_defect: true,
    evidence_mode: 'CROSS_CLAIM',
  };

  const check = await verifyCreativeEvidence(
    { ...world.creative, audit_findings: [...world.creative.audit_findings, forgedPrereqFinding, forgedSameEntityFinding] },
    { production: world.prod, remodeling: world.draft, graph: world.graph, stats: world.stats },
  );
  assert.ok(check.violations.some((v) => v.code === 'INCOMPATIBLE_CLAIM_CONTEXT' && v.where.includes('NAF-UNRELATED-PREREQ')));
  assert.ok(check.violations.some((v) => v.code === 'INCOMPATIBLE_CLAIM_CONTEXT' && v.where.includes('NAF-UNRELATED-SAME-ENT')));
});
