/**
 * RS-AUTO-INTEGRITY-009 Phase D.3 — 24 deterministic regression scenarios for chronology,
 * BAC/AC calendar normalization, institutional continuity, and strict temporal-vs-causal separation.
 *
 * Zero network I/O: all snapshots are deterministic in-memory Git object fixtures.
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import { offlineDeployment } from '../../src/adapters/deployment.ts';
import { fixtureSnapshot } from '../../src/adapters/fixture-snapshot.ts';
import { handleRest } from '../../src/api/http.ts';
import { CreativeArtifactSchema } from '../../src/contracts/schemas.ts';
import type { NarrativeRelationship } from '../../src/domain/creative.ts';
import { compareSources } from '../../src/engine/comparator.ts';
import {
  CREATIVE_RULES_VERSION,
  PHASE_D3_TEMPORAL_FAMILIES,
  acYearToAxis,
  bacYearToAxis,
  buildCreativeIntelligenceArtifact,
  checkTemporalOverlap,
  classifyPreFoundationEventRole,
  classifyTemporalVsCausalLink,
  compareComparableFacts,
  compareNormalizedTemporalValues,
  detectStrictTemporalCycles,
  extractNarrativeKnowledge,
  hasExplicitCausalStatement,
  parseBacAcExpression,
  runChronologicalIntegrityChecks,
  runFactConsistencyAudit,
  verifyCreativeEvidence,
  type ComparableFact,
  type StrictTemporalEdge,
} from '../../src/engine/creative-intelligence/index.ts';
import { buildKnowledgeGraph } from '../../src/engine/graph-builder.ts';
import { extractStatistics, NCCM_DATASET_PATH } from '../../src/engine/observations.ts';
import { runQa } from '../../src/engine/qa.ts';
import { ORIGIN, apiArtifacts, fakeEnv } from '../fixtures/api-fixture.ts';
import { SHA_A, SHA_B, creativeWorld } from '../fixtures/creative-fixture.ts';
import { nccmFixture } from '../fixtures/nccm-fixture.ts';

const DEP = offlineDeployment('phase-d3-test');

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

// Scenario 1: Matching event dates
test('D3-1: matching authoritative event dates across documents produce COMPATIBLE_AGREEMENT', () => {
  const a = temporalFact({ date: '983 BAC', entity_id: 'treaty:stelhaven-accord', predicate: 'treaty_ratification_date', scope: 'treaty_ratification' });
  const b = temporalFact({
    date: '983 BAC',
    entity_id: 'treaty:stelhaven-accord',
    predicate: 'treaty_ratification_date',
    scope: 'treaty_ratification',
    path: 'content/laws/stelhaven-accord-983.md',
    line: 14,
    locator: 'content/laws/stelhaven-accord-983.md#L14',
    quote: 'Date Ratified: 983 BAC',
  });
  const res = compareComparableFacts(a, b);
  assert.equal(res.outcome, 'COMPATIBLE_AGREEMENT');
  assert.equal(res.tolerance_basis, 'EXACT_OR_FLOAT_EPSILON');
});

// Scenario 2: Conflicting exact dates for the same event
test('D3-2: conflicting exact authoritative dates for the same event produce VERIFIED_CONTRADICTION', () => {
  const a = temporalFact({ date: '983 BAC', entity_id: 'treaty:stelhaven-accord', predicate: 'treaty_ratification_date', scope: 'treaty_ratification' });
  const b = temporalFact({
    date: '981 BAC',
    entity_id: 'treaty:stelhaven-accord',
    predicate: 'treaty_ratification_date',
    scope: 'treaty_ratification',
    path: 'content/laws/stelhaven-accord-983.md',
    line: 14,
    locator: 'content/laws/stelhaven-accord-983.md#L14',
    quote: 'Date Ratified: 981 BAC',
  });
  const res = compareComparableFacts(a, b);
  assert.equal(res.outcome, 'VERIFIED_CONTRADICTION');
});

// Scenario 3: BAC countdown ordering & AC count-up ordering
test('D3-3: BAC counts down toward 0 AC and AC counts up monotonically on unified axis', () => {
  assert.ok(bacYearToAxis(7478) < bacYearToAxis(2882));
  assert.ok(bacYearToAxis(2882) < bacYearToAxis(1125));
  assert.ok(bacYearToAxis(1125) < bacYearToAxis(1010));
  assert.ok(bacYearToAxis(1010) < bacYearToAxis(0));
  assert.equal(bacYearToAxis(0), acYearToAxis(0));
  assert.ok(acYearToAxis(0) < acYearToAxis(109));
  assert.ok(acYearToAxis(109) < acYearToAxis(138));

  const validBacSpan = parseBacAcExpression('3364–3352 BAC')!;
  assert.equal(validBacSpan.inverted, undefined);
  assert.equal(validBacSpan.start_axis, -3364);
  assert.equal(validBacSpan.end_axis, -3352);

  const astroAc = parseBacAcExpression('19 Thireon 138 AC')!;
  assert.equal(astroAc.calendar, 'BAC_AC');
  assert.equal(astroAc.precision, 'EXACT');
  assert.equal(astroAc.start_axis, 138);
  assert.equal(astroAc.astronomical_marker, '19 Thireon');
});

// Scenario 4: Inverted BAC, AC, and cross-era intervals
test('D3-4: inverted BAC, AC, and cross-era intervals emit CHRONOLOGICAL_CONTRADICTION (SINGLE_RECORD_INVARIANT)', async () => {
  const invBac = parseBacAcExpression('1030–1048 BAC')!;
  const invAc = parseBacAcExpression('138–109 AC')!;
  const invCross = parseBacAcExpression('25 AC–28 BAC')!;
  assert.equal(invBac.inverted, true);
  assert.equal(invAc.inverted, true);
  assert.equal(invCross.inverted, true);

  const world = await creativeWorld();
  const findings = runChronologicalIntegrityChecks({
    facts: [
      temporalFact({ value: { type: 'temporal', temporal: invBac }, entity_id: 'event:inv-bac', entity_label: 'Inverted BAC War' }),
      temporalFact({ value: { type: 'temporal', temporal: invAc }, entity_id: 'event:inv-ac', entity_label: 'Inverted AC Campaign' }),
      temporalFact({ value: { type: 'temporal', temporal: invCross }, entity_id: 'event:inv-cross', entity_label: 'Inverted Cross-Era Arc' }),
    ],
    entities: world.creative.entities,
    stats: world.stats,
  });
  assert.equal(findings.length, 3);
  assert.ok(findings.every((f) => f.category === 'CHRONOLOGICAL_CONTRADICTION' && f.classification === 'VERIFIED_CONTRADICTION' && f.evidence_mode === 'SINGLE_RECORD_INVARIANT'));
});

// Scenario 5: Approximate date compatible with an exact date
test('D3-5: approximate date is compatible with an exact date inside its declared bounds and stays APPROXIMATE', () => {
  const approxPoint = temporalFact({ date: 'c. 950 ± 10 BAC', entity_id: 'event:codex', path: 'content/events/a.md', locator: 'content/events/a.md#L5' });
  const exactPoint = temporalFact({ date: '949 BAC', entity_id: 'event:codex', path: 'content/events/b.md', locator: 'content/events/b.md#L5' });
  assert.equal(approxPoint.temporal_precision, 'APPROXIMATE');
  const res1 = compareComparableFacts(approxPoint, exactPoint);
  assert.equal(res1.outcome, 'COMPATIBLE_AGREEMENT');
  assert.equal(res1.tolerance_basis, 'APPROXIMATE_TEMPORAL_ENVELOPE');

  const approxRange = temporalFact({ date: 'c. 900–700 BAC', entity_id: 'era:orbital', predicate: 'era_boundary', scope: 'documented_era_span', path: 'content/organizations/rsc.md', locator: 'content/organizations/rsc.md#L10' });
  const exactInside = temporalFact({ date: '844 BAC', entity_id: 'era:orbital', predicate: 'era_boundary', scope: 'documented_era_span', path: 'content/events/history-timeline.md', locator: 'content/events/history-timeline.md#L20' });
  assert.equal(approxRange.temporal_precision, 'APPROXIMATE');
  assert.equal(compareComparableFacts(approxRange, exactInside).outcome, 'COMPATIBLE_AGREEMENT');
});

// Scenario 6: Disjoint date bounds
test('D3-6: strictly disjoint explicitly bounded date ranges produce VERIFIED_CONTRADICTION', () => {
  const before1100 = temporalFact({ date: 'before 1100 BAC', entity_id: 'event:disjoint', path: 'content/events/a.md', locator: 'content/events/a.md#L5' });
  const exact1050 = temporalFact({ date: '1050 BAC', entity_id: 'event:disjoint', path: 'content/events/b.md', locator: 'content/events/b.md#L5' });
  assert.equal(compareComparableFacts(before1100, exact1050).outcome, 'VERIFIED_CONTRADICTION');

  const rangeA = parseBacAcExpression('between 900 and 850 BAC')!;
  const rangeB = parseBacAcExpression('1100 BAC')!;
  assert.equal(compareNormalizedTemporalValues(rangeA, rangeB).kind, 'DISJOINT_BOUNDS');
});

// Scenario 7: Incompatible calendar systems
test('D3-7: incompatible calendar systems (BAC_AC vs EARTH_CE vs local civilizational) yield INCOMPATIBLE_MEASUREMENT, never false contradiction', () => {
  const bacClaim = temporalFact({ date: '1125 BAC', entity_id: 'event:cal-test', path: 'content/events/a.md', locator: 'content/events/a.md#L1' });
  const earthClaim = temporalFact({ date: '2026 CE', entity_id: 'event:cal-test', path: 'content/events/b.md', locator: 'content/events/b.md#L1' });
  assert.equal(compareComparableFacts(bacClaim, earthClaim).outcome, 'INCOMPATIBLE_MEASUREMENT');

  const localRel = temporalFact({
    entity_id: 'event:cal-test',
    calendar: 'LOCAL_CIVILIZATIONAL',
    unit: 'LOCAL_CIVILIZATIONAL',
    value: {
      type: 'temporal',
      temporal: { calendar: 'LOCAL_CIVILIZATIONAL', calendar_name: 'Reltron Founding Calendar', precision: 'EXACT', start_axis: 100, end_axis: 100, original_date: 'Year 100 RFC' },
    },
    path: 'content/events/c.md',
    locator: 'content/events/c.md#L1',
  });
  const localStetson = temporalFact({
    entity_id: 'event:cal-test',
    calendar: 'LOCAL_CIVILIZATIONAL',
    unit: 'LOCAL_CIVILIZATIONAL',
    value: {
      type: 'temporal',
      temporal: { calendar: 'LOCAL_CIVILIZATIONAL', calendar_name: 'Stetson Wilderness Calendar', precision: 'EXACT', start_axis: 100, end_axis: 100, original_date: 'Year 100 SWC' },
    },
    path: 'content/events/d.md',
    locator: 'content/events/d.md#L1',
  });
  assert.equal(compareComparableFacts(bacClaim, localRel).outcome, 'INCOMPATIBLE_MEASUREMENT');
  assert.equal(compareComparableFacts(localRel, localStetson).outcome, 'INCOMPATIBLE_MEASUREMENT');
});

// Scenario 8: Different temporal predicates for the same treaty
test('D3-8: distinct treaty predicates (signing vs ratification vs effective) do not collide when ordered, but ratification before signing fails', async () => {
  const world = await creativeWorld();
  const signed985 = temporalFact({
    date: '985 BAC', entity_id: 'treaty:sample-accord', entity_label: 'Sample Accord',
    predicate: 'treaty_signing_date', scope: 'treaty_signing', path: 'content/laws/sample.md', line: 5, locator: 'content/laws/sample.md#L5',
  });
  const ratified983 = temporalFact({
    date: '983 BAC', entity_id: 'treaty:sample-accord', entity_label: 'Sample Accord',
    predicate: 'treaty_ratification_date', scope: 'treaty_ratification', path: 'content/laws/sample.md', line: 6, locator: 'content/laws/sample.md#L6',
  });
  const effective982 = temporalFact({
    date: '982 BAC', entity_id: 'treaty:sample-accord', entity_label: 'Sample Accord',
    predicate: 'treaty_effective_date', scope: 'treaty_effective', path: 'content/laws/sample.md', line: 7, locator: 'content/laws/sample.md#L7',
  });
  // Pairwise comparator keeps distinct predicates separate (NOT_COMPARABLE)
  assert.equal(compareComparableFacts(signed985, ratified983).outcome, 'NOT_COMPARABLE');
  // Chronological check accepts signing (985) -> ratification (983) -> effective (982)
  assert.equal(runChronologicalIntegrityChecks({ facts: [signed985, ratified983, effective982], entities: world.creative.entities, stats: world.stats }).length, 0);

  // Ratification (990 BAC) strictly BEFORE signing (985 BAC) -> VERIFIED_CONTRADICTION
  const ratifiedBeforeSign = temporalFact({
    date: '990 BAC', entity_id: 'treaty:sample-accord', entity_label: 'Sample Accord',
    predicate: 'treaty_ratification_date', scope: 'treaty_ratification', path: 'content/laws/sample.md', line: 8, locator: 'content/laws/sample.md#L8',
  });
  const seqFindings = runChronologicalIntegrityChecks({ facts: [signed985, ratifiedBeforeSign], entities: world.creative.entities, stats: world.stats });
  assert.equal(seqFindings.length, 1);
  assert.equal(seqFindings[0]!.category, 'IMPOSSIBLE_EVENT_ORDERING');
  assert.equal(seqFindings[0]!.classification, 'VERIFIED_CONTRADICTION');
  assert.equal(seqFindings[0]!.passages.length, 2);
});

// Scenario 9: Event overlap without contradiction
test('D3-9: overlapping distinct historical events are classified OVERLAPPING with zero contradictions', async () => {
  const warFreq = parseBacAcExpression('3364–3360 BAC')!;
  const cenKal = parseBacAcExpression('3363–3352 BAC')!;
  assert.equal(checkTemporalOverlap(warFreq, cenKal), 'OVERLAPPING');

  const world = await creativeWorld();
  const findings = runChronologicalIntegrityChecks({
    facts: [
      temporalFact({ date: '3364–3360 BAC', entity_id: 'event:war-of-frequencies', entity_label: 'War of Frequencies', predicate: 'event_interval' }),
      temporalFact({ date: '3363–3352 BAC', entity_id: 'event:cenrestier-kalgered-war', entity_label: 'Cenrestier–Kalgered War', predicate: 'event_interval', line: 20, locator: 'content/events/history-timeline.md#L20' }),
    ],
    entities: world.creative.entities,
    stats: world.stats,
  });
  assert.equal(findings.length, 0);
});

// Scenario 10: Verified before/after constraint violation
test('D3-10: explicit temporal_prerequisite violated by dated events emits IMPOSSIBLE_EVENT_ORDERING VERIFIED_CONTRADICTION', async () => {
  const world = await creativeWorld();
  const evtA = temporalFact({ date: '950 BAC', entity_id: 'event:alpha-event', entity_label: 'Alpha Event', path: 'content/events/a.md', line: 5, locator: 'content/events/a.md#L5' });
  const evtB = temporalFact({ date: '1050 BAC', entity_id: 'event:beta-event', entity_label: 'Beta Event', path: 'content/events/b.md', line: 5, locator: 'content/events/b.md#L5' });
  const prereq: ComparableFact = {
    ...evtA,
    entity_id: 'event:alpha-event->event:beta-event',
    entity_label: 'Alpha Event before Beta Event',
    predicate: 'temporal_prerequisite',
    value: { type: 'temporal_ordering', earlier_entity_id: 'event:alpha-event', earlier_label: 'Alpha Event', later_entity_id: 'event:beta-event', later_label: 'Beta Event', strict: true },
    scope: 'strict_temporal_before',
    temporal_ref: 'CHRONOLOGICAL_ORDERING',
    path: 'content/events/history-timeline.md',
    line: 40,
    locator: 'content/events/history-timeline.md#L40',
    quote: 'Chronological prerequisite: event:alpha-event strictly before event:beta-event',
    rule_id: 'CHRONO-EXPLICIT-PREREQ',
  };
  const findings = runChronologicalIntegrityChecks({ facts: [evtA, evtB, prereq], entities: world.creative.entities, stats: world.stats });
  assert.equal(findings.length, 1);
  assert.equal(findings[0]!.category, 'IMPOSSIBLE_EVENT_ORDERING');
  assert.equal(findings[0]!.classification, 'VERIFIED_CONTRADICTION');
  assert.equal(findings[0]!.passages.length, 3);
});

// Scenarios 11, 12, 13: Pre-foundation ancestral vs explicit sovereign act vs unknown actor role
test('D3-11/12/13: pre-foundation actor-role separation (ancestral vs sovereign act vs uncertain)', () => {
  // 11. Pre-foundation ancestral history
  assert.equal(
    classifyPreFoundationEventRole({ label: 'First Depeisit colonization migration wave', note: 'Pre-foundation ancestral lineage', countryName: 'Reltronland' }),
    'PRE_FOUNDATION_ANCESTRAL',
  );
  // 12. Explicit sovereign action before foundation
  assert.equal(
    classifyPreFoundationEventRole({ label: 'Reltronland signed interstate treaty', note: 'Sovereign state treaty enacted', countryName: 'Reltronland' }),
    'SOVEREIGN_STATE_ACTION',
  );
  // 13. Unknown sovereign actor role (bare keyword alone stays UNCERTAIN)
  assert.equal(
    classifyPreFoundationEventRole({ label: 'Regional border war and skirmish', note: 'Disputed regional skirmish', countryName: 'Reltronland' }),
    'UNCERTAIN',
  );
});

// Scenario 14: Predecessor versus successor institution
test('D3-14: predecessor institution covers pre-establishment activity; uncovered direct institutional action is a contradiction', async () => {
  const world = await creativeWorld();
  const rsaPred = temporalFact({
    date: '1018 BAC', entity_id: 'institution:rsa', entity_label: 'RSA',
    predicate: 'predecessor_institutional_formation', scope: 'predecessor_of:institution:rsc',
    successor_entity_id: 'institution:rsc', path: 'content/organizations/rsc.md', line: 10, locator: 'content/organizations/rsc.md#L10',
  });
  const rscEst = temporalFact({
    date: '47 BAC', entity_id: 'institution:rsc', entity_label: 'RSC',
    predicate: 'institution_establishment', scope: 'institutional_establishment',
    predecessor_entity_id: 'institution:rsa', path: 'content/organizations/rsc.md', line: 20, locator: 'content/organizations/rsc.md#L20',
  });
  // Activity in 500 BAC covered by RSA predecessor -> informational CREATIVE_REVIEW_CANDIDATE (NOT defect!)
  const predActivity = temporalFact({
    date: '500 BAC', entity_id: 'institution:rsc', entity_label: 'RSC',
    predicate: 'event_date_bac', temporal_actor_role: 'PREDECESSOR_INSTITUTION',
    path: 'content/events/orbital.md', line: 12, locator: 'content/events/orbital.md#L12',
  });
  const predFindings = runChronologicalIntegrityChecks({ facts: [rsaPred, rscEst, predActivity], entities: world.creative.entities, stats: world.stats });
  assert.equal(predFindings.length, 1);
  assert.equal(predFindings[0]!.classification, 'CREATIVE_REVIEW_CANDIDATE');
  assert.equal(predFindings[0]!.is_defect, false);

  // Explicit direct RSC sovereign command act in 500 BAC without predecessor coverage -> VERIFIED_CONTRADICTION
  const badAct = temporalFact({
    date: '500 BAC', entity_id: 'institution:rsc', entity_label: 'RSC',
    predicate: 'event_date_bac', temporal_actor_role: 'INSTITUTIONAL_ACTION',
    path: 'content/events/bad-rsc.md', line: 12, locator: 'content/events/bad-rsc.md#L12',
  });
  const badFindings = runChronologicalIntegrityChecks({ facts: [rscEst, badAct], entities: world.creative.entities, stats: world.stats });
  assert.equal(badFindings.length, 1);
  assert.equal(badFindings[0]!.classification, 'VERIFIED_CONTRADICTION');
  assert.equal(badFindings[0]!.is_defect, true);
});

// Scenario 15: Institutional dissolution with insufficient continuity evidence vs verified no-successor dissolution
test('D3-15: post-dissolution activity without continuity evidence yields INSUFFICIENT_EVIDENCE; verified no-successor dissolution yields VERIFIED_CONTRADICTION', async () => {
  const world = await creativeWorld();
  const dissolvedUncertain = temporalFact({
    date: '900 BAC', entity_id: 'institution:old-council', entity_label: 'Old Council',
    predicate: 'institution_dissolution', scope: 'institutional_dissolution',
    path: 'content/organizations/old-council.md', line: 15, locator: 'content/organizations/old-council.md#L15',
  });
  const laterAct = temporalFact({
    date: '800 BAC', entity_id: 'institution:old-council', entity_label: 'Old Council',
    predicate: 'event_date_bac', temporal_actor_role: 'INSTITUTIONAL_ACTION',
    path: 'content/events/post-800.md', line: 8, locator: 'content/events/post-800.md#L8',
  });
  const f1 = runChronologicalIntegrityChecks({ facts: [dissolvedUncertain, laterAct], entities: world.creative.entities, stats: world.stats });
  assert.equal(f1.length, 1);
  assert.equal(f1[0]!.classification, 'INSUFFICIENT_EVIDENCE');
  assert.equal(f1[0]!.is_defect, false);

  // Verified permanent dissolution with NO applicable successor -> VERIFIED_CONTRADICTION
  const dissolvedFinal = { ...dissolvedUncertain, scope: 'verified_dissolution_no_successor' };
  const f2 = runChronologicalIntegrityChecks({ facts: [dissolvedFinal, laterAct], entities: world.creative.entities, stats: world.stats });
  assert.equal(f2.length, 1);
  assert.equal(f2[0]!.classification, 'VERIFIED_CONTRADICTION');
  assert.equal(f2[0]!.is_defect, true);
});

// Scenarios 16, 17, 18: Temporal precedence vs verified causal vs candidate co-occurrence
test('D3-16/17/18: strict separation between temporal precedence, source-backed causation, and co-occurrence', async () => {
  const world = await creativeWorld();
  const baseRel: NarrativeRelationship = {
    id: 'NREL-TEST00000001',
    type: 'PRECEDES',
    source_id: world.creative.entities[0]!.id,
    target_id: world.creative.entities[1]!.id,
    verification: 'VERIFIED_SOURCE_GROUNDED',
    causal_class: 'CHRONOLOGICAL',
    source_side: 'production',
    source_path: 'content/events/history-timeline.md',
    commit_sha: world.prod.identity.commit_sha,
    blob_sha: world.prod.entries.get('content/events/history-timeline.md')!.sha,
    evidence_line: 1,
    evidence_quote: '# History Timeline',
    rationale: 'Temporal order only.',
  };
  // 16. Valid CHRONOLOGICAL PRECEDES vs illegal promotion of PRECEDES to VERIFIED_CAUSAL
  assert.equal(classifyTemporalVsCausalLink(baseRel).valid, true);
  assert.equal(classifyTemporalVsCausalLink(baseRel).category, 'TEMPORAL_PRECEDENCE');
  const illegalTemporalCausal: NarrativeRelationship = { ...baseRel, causal_class: 'VERIFIED_CAUSAL' };
  assert.equal(classifyTemporalVsCausalLink(illegalTemporalCausal).valid, false);
  const v1 = await verifyCreativeEvidence(
    { ...world.creative, relationships: [...world.creative.relationships, illegalTemporalCausal] },
    { production: world.prod, remodeling: world.draft, graph: world.graph, stats: world.stats },
  );
  assert.ok(v1.violations.some((v) => v.code === 'UNSUPPORTED_VERIFIED_LINK' && v.where.includes('NREL-TEST00000001')));

  // 17. Source-backed causal statement vs negated causal statement
  assert.equal(hasExplicitCausalStatement('The 1057 BAC crisis directly caused the migration wave.'), true);
  assert.equal(hasExplicitCausalStatement('Level 1 did not deterministically cause the 1048–1030 BAC war.'), false);
  const validCausal: NarrativeRelationship = {
    ...baseRel,
    id: 'NREL-TEST00000002',
    type: 'CAUSES',
    causal_class: 'VERIFIED_CAUSAL',
    verification: 'VERIFIED_SOURCE_GROUNDED',
    evidence_quote: 'The 1057 BAC crisis directly caused the migration wave.',
  };
  assert.equal(classifyTemporalVsCausalLink(validCausal).valid, true);
  assert.equal(classifyTemporalVsCausalLink(validCausal).category, 'EXPLICIT_CAUSAL_DEPENDENCY');

  // 18. Co-occurrence MUST remain candidate-only
  const candCoOcc: NarrativeRelationship = { ...baseRel, id: 'NREL-TEST00000003', type: 'CAUSES_CANDIDATE', verification: 'CANDIDATE_HYPOTHESIS', causal_class: 'CO_OCCURRENCE_ONLY' };
  assert.equal(classifyTemporalVsCausalLink(candCoOcc).valid, true);
  assert.equal(classifyTemporalVsCausalLink(candCoOcc).category, 'CANDIDATE_CAUSAL_HYPOTHESIS');
  const illegalPromotedCoOcc: NarrativeRelationship = { ...candCoOcc, verification: 'VERIFIED_SOURCE_GROUNDED' };
  assert.equal(classifyTemporalVsCausalLink(illegalPromotedCoOcc).valid, false);
});

// Scenario 19: Remodeling timeline divergence
test('D3-19: remodeling timeline divergence classifies as REMODELING_PROPOSAL, never production contradiction', () => {
  const prodFact = temporalFact({ date: '983 BAC', entity_id: 'treaty:stelhaven-accord', source_side: 'production', canon_status: 'CANON_OBSERVED' });
  const remodFact = temporalFact({
    date: '980 BAC', entity_id: 'treaty:stelhaven-accord', source_side: 'remodeling', canon_status: 'PROPOSED',
    repository: 'Reltroner/reltroner-studio-remodeling', commit_sha: SHA_B,
  });
  assert.equal(compareComparableFacts(prodFact, remodFact).outcome, 'REMODELING_PROPOSAL');
});

// Scenario 20: Historical or superseded temporal claim
test('D3-20: archived or superseded temporal claim classifies as HISTORICAL_SUPERSEDED, never active contradiction', () => {
  const activeFact = temporalFact({ date: '983 BAC', entity_id: 'treaty:stelhaven-accord', canon_status: 'CANON_OBSERVED' });
  const archivedFact = temporalFact({
    date: '990 BAC', entity_id: 'treaty:stelhaven-accord', canon_status: 'ARCHIVED', narrative_framing: 'HISTORICAL_SUPERSEDED',
    path: 'content/events/legacy-notes.md', locator: 'content/events/legacy-notes.md#L12',
  });
  assert.equal(compareComparableFacts(activeFact, archivedFact).outcome, 'HISTORICAL_SUPERSEDED');
});

// Scenario 21: Strict temporal ordering cycle (and non-strict edges ignored)
test('D3-21: strict temporal ordering cycle A < B < C < A emits IMPOSSIBLE_EVENT_ORDERING; non-strict edges do not', async () => {
  const mkEdge = (a: string, b: string, strict: boolean, line: number): StrictTemporalEdge => ({
    id: `${a}->${b}`, earlier_id: a, earlier_label: a, later_id: b, later_label: b, strict,
    source_side: 'production', repository: 'Reltroner/reltroner-studio', commit_sha: SHA_A,
    path: 'content/events/history-timeline.md', blob_sha: 'c'.repeat(40), line,
    locator: `content/events/history-timeline.md#L${line}`, quote: `Chronological prerequisite: ${a} strictly before ${b}`,
  });
  const strictCycles = detectStrictTemporalCycles([
    mkEdge('event:a', 'event:b', true, 10),
    mkEdge('event:b', 'event:c', true, 11),
    mkEdge('event:c', 'event:a', true, 12),
  ]);
  assert.equal(strictCycles.length, 1);
  assert.deepEqual(strictCycles[0]!.node_ids, ['event:a', 'event:b', 'event:c']);

  // Non-strict edges NEVER produce a chronological cycle contradiction
  const nonStrictCycles = detectStrictTemporalCycles([
    mkEdge('event:a', 'event:b', false, 10),
    mkEdge('event:b', 'event:a', false, 11),
  ]);
  assert.equal(nonStrictCycles.length, 0);

  const world = await creativeWorld();
  const mkPrereqFact = (a: string, b: string, line: number): ComparableFact => ({
    ...temporalFact({ date: '1000 BAC', line, locator: `content/events/history-timeline.md#L${line}` }),
    entity_id: `${a}->${b}`, entity_label: `${a} before ${b}`, predicate: 'temporal_prerequisite',
    value: { type: 'temporal_ordering', earlier_entity_id: a, earlier_label: a, later_entity_id: b, later_label: b, strict: true },
    scope: 'strict_temporal_before', temporal_ref: 'CHRONOLOGICAL_ORDERING',
    quote: `Chronological prerequisite: ${a} strictly before ${b}`, rule_id: 'CHRONO-EXPLICIT-PREREQ',
  });
  const cycleFindings = runChronologicalIntegrityChecks({
    facts: [mkPrereqFact('event:a', 'event:b', 10), mkPrereqFact('event:b', 'event:c', 11), mkPrereqFact('event:c', 'event:a', 12)],
    entities: world.creative.entities,
    stats: world.stats,
  });
  assert.equal(cycleFindings.length, 1);
  assert.equal(cycleFindings[0]!.category, 'IMPOSSIBLE_EVENT_ORDERING');
  assert.equal(cycleFindings[0]!.classification, 'VERIFIED_CONTRADICTION');
  assert.equal(cycleFindings[0]!.passages.length, 3);
});

// Scenario 22: Incorrect evidence pointer or distinct event identity
test('D3-22: distinct event entities with similar names never collide, and bad evidence pointers fail closed', async () => {
  const evt1 = temporalFact({ date: '983 BAC', entity_id: 'treaty:stelhaven-accord', entity_label: 'Stelhaven Accord' });
  const evt2 = temporalFact({ date: '844 BAC', entity_id: 'institution:global-union', entity_label: 'Stelhaven Global Union' });
  assert.equal(compareComparableFacts(evt1, evt2).outcome, 'NOT_COMPARABLE');

  const world = await creativeWorld();
  const forgedFinding = {
    id: 'NAF-FORGED000001',
    category: 'CHRONOLOGICAL_CONTRADICTION' as const,
    classification: 'VERIFIED_CONTRADICTION' as const,
    severity: 'HIGH' as const,
    title: 'Forged chronology conflict',
    affected_entities: ['nar:world:asthortera'],
    passages: [
      {
        side: 'production' as const,
        repository: world.prod.identity.repository,
        commit_sha: world.prod.identity.commit_sha,
        path: NCCM_DATASET_PATH,
        blob_sha: world.prod.entries.get(NCCM_DATASET_PATH)!.sha,
        line: null,
        locator: 'historical_foundations.related_events.nonexistent_event',
        quote: 'historical_foundations.related_events.nonexistent_event = 999 BAC',
        verification_mode: 'EXACT_VALUE' as const,
      },
      {
        side: 'production' as const,
        repository: world.prod.identity.repository,
        commit_sha: world.prod.identity.commit_sha,
        path: 'content/events/history-timeline.md',
        blob_sha: world.prod.entries.get('content/events/history-timeline.md')!.sha,
        line: 9999,
        locator: 'content/events/history-timeline.md#L9999',
        quote: 'Fabricated line out of range',
      },
    ],
    conflict_hypothesis: 'Forged.',
    storytelling_context: 'Forged.',
    review_guidance: 'Forged.',
    is_defect: true,
    evidence_mode: 'CROSS_CLAIM' as const,
  };
  const check = await verifyCreativeEvidence(
    { ...world.creative, audit_findings: [...world.creative.audit_findings, forgedFinding] },
    { production: world.prod, remodeling: world.draft, graph: world.graph, stats: world.stats },
  );
  assert.ok(check.violations.some((v) => v.code === 'JSON_POINTER_UNRESOLVED'));
  assert.ok(check.violations.some((v) => v.code === 'LINE_OUT_OF_RANGE'));
});

// Scenarios 23 & 24: Stable finding identity after unrelated edits + schema-valid analytical artifact + REST/MCP round-trip
test('D3-23/24: chronology contradiction keeps stable ID under unrelated edits, validates CreativeArtifactSchema, and surfaces via REST API', async () => {
  const nccm = nccmFixture();
  const buildScenario = async (extraPreamble: string) => {
    const prod = fixtureSnapshot('production', SHA_A, {
      [NCCM_DATASET_PATH]: JSON.stringify(nccm),
      'content/factions/alpha.md': '# Alpha\n',
      'content/factions/beluftner.md': '# Beluftner\n',
      'content/factions/gamma.md': '# Gamma\n',
      'content/events/history-timeline.md': `${extraPreamble}# Asthortera Historical Timeline\n\n### 983 BAC — The Stelhaven Accord\n\nRatified in Stelhaven.\n`,
      'content/laws/stelhaven-accord-983.md': `${extraPreamble}# The Stelhaven Accord\n\n**Date Ratified**: 981 BAC\n`,
    });
    const remod = fixtureSnapshot('remodeling', SHA_B, {
      [NCCM_DATASET_PATH]: JSON.stringify(nccm),
    });
    const audit = await compareSources(prod, remod, { deployment: DEP });
    const stats = await extractStatistics(prod, remod);
    const qaProd = runQa(nccm, 'PRODUCTION_MAIN');
    const qaRemod = runQa(nccm, 'REMODELING_MAIN');
    const graph = await buildKnowledgeGraph({ audit, stats, qa: qaProd, production: prod, remodeling: remod });
    const creative = await buildCreativeIntelligenceArtifact({
      production: prod, remodeling: remod, audit, stats, qaProduction: qaProd, qaRemodeling: qaRemod, graph, generatedAt: audit.generated_at,
    });
    return { prod, remod, graph, stats, creative };
  };

  const run1 = await buildScenario('');
  const run2 = await buildScenario('<!-- unrelated editorial note 1 -->\n\nExtra context paragraph.\n\nAnother paragraph.\n\n');

  assert.equal(run1.creative.rules_version, CREATIVE_RULES_VERSION);
  assert.equal(run1.creative.rules_version, '2.3.0');
  assert.doesNotThrow(() => CreativeArtifactSchema.parse(run1.creative));

  const check1 = await verifyCreativeEvidence(run1.creative, { production: run1.prod, remodeling: run1.remod, graph: run1.graph, stats: run1.stats });
  assert.deepEqual(check1.violations, []);

  const conflict1 = run1.creative.audit_findings.find((f) => f.category === 'CHRONOLOGICAL_CONTRADICTION' && f.classification === 'VERIFIED_CONTRADICTION' && f.title.includes('Stelhaven Accord'));
  const conflict2 = run2.creative.audit_findings.find((f) => f.category === 'CHRONOLOGICAL_CONTRADICTION' && f.classification === 'VERIFIED_CONTRADICTION' && f.title.includes('Stelhaven Accord'));
  assert.ok(conflict1, 'Stelhaven Accord date conflict must be detected');
  assert.ok(conflict2, 'Stelhaven Accord date conflict must persist after unrelated edits');
  // 23. Finding ID MUST remain identical despite line numbers and blob SHAs shifting!
  assert.notEqual(conflict1.passages[0]!.line, conflict2.passages[0]!.line);
  assert.notEqual(conflict1.passages[0]!.blob_sha, conflict2.passages[0]!.blob_sha);
  assert.equal(conflict1.id, conflict2.id, 'Stable semantic finding ID survives unrelated document edits');

  // 24. REST /api/v1/creative exposes the verified chronology contradiction
  const baseArtifacts = await apiArtifacts();
  const env = fakeEnv({ ...baseArtifacts, creative: run1.creative });
  const res = await handleRest(new Request(`${ORIGIN}/api/v1/creative`), env);
  assert.equal(res.status, 200);
  const body = (await res.json()) as {
    result_status: string;
    operation: string;
    data: { findings: Array<{ id: string; classification: string; category: string; title: string }> };
  };
  assert.equal(body.result_status, 'OK');
  assert.equal(body.operation, 'audit_consistency');
  assert.ok(body.data.findings.some((item) => item.id === conflict1.id && item.classification === 'VERIFIED_CONTRADICTION' && item.category === 'CHRONOLOGICAL_CONTRADICTION'));

  // Verify Section 14 temporal coverage metadata is populated cleanly
  const nar = await extractNarrativeKnowledge({ production: run1.prod, remodeling: run1.remod, audit: await compareSources(run1.prod, run1.remod, { deployment: DEP }), stats: run1.stats });
  const factOut = await runFactConsistencyAudit({ production: run1.prod, remodeling: run1.remod, stats: run1.stats, entities: nar.entities, relationships: nar.relationships });
  assert.equal(factOut.coverage.supported_temporal_fact_families.length, PHASE_D3_TEMPORAL_FAMILIES.length);
  assert.ok(factOut.coverage.temporal_inspected_documents >= 2);
  assert.ok(factOut.coverage.temporal_facts_by_precision.exact >= 2);
});
