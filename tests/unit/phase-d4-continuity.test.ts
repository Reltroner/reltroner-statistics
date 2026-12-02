/**
 * RS-AUTO-INTEGRITY-009 Phase D.4 — 25 focused deterministic regression scenarios for
 * entity identity resolution, institutional/geopolitical semantic boundaries, character &
 * narrative continuity, dependency-aware non-transitive reasoning, and evidence integrity.
 *
 * Zero network I/O: all snapshots are deterministic in-memory Git object fixtures.
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import { offlineDeployment } from '../../src/adapters/deployment.ts';
import { fixtureSnapshot } from '../../src/adapters/fixture-snapshot.ts';
import { handleRest } from '../../src/api/http.ts';
import { CreativeArtifactSchema } from '../../src/contracts/schemas.ts';
import type { NarrativeEntity, NarrativeRelationship } from '../../src/domain/creative.ts';
import { compareSources } from '../../src/engine/comparator.ts';
import {
  CREATIVE_RULES_VERSION,
  DISTINCT_SEMANTIC_PAIRS,
  PHASE_D4_CONTINUITY_FAMILIES,
  PHASE_D4_FACT_FAMILIES,
  areAuthoritySemanticsDistinct,
  areLinkedAspectDossiers,
  buildCreativeIntelligenceArtifact,
  buildEntityIdentityRegistry,
  compareComparableFacts,
  evaluateDerivedPathInference,
  extractContinuityFacts,
  extractNarrativeKnowledge,
  resolveEntityIdentity,
  runContinuityIntegrityChecks,
  runFactConsistencyAudit,
  verifyCreativeEvidence,
  type AuthoritySemanticKind,
  type ComparableFact,
} from '../../src/engine/creative-intelligence/index.ts';
import { buildKnowledgeGraph } from '../../src/engine/graph-builder.ts';
import { extractStatistics, NCCM_DATASET_PATH } from '../../src/engine/observations.ts';
import { runQa } from '../../src/engine/qa.ts';
import { ORIGIN, apiArtifacts, fakeEnv } from '../fixtures/api-fixture.ts';
import { SHA_A, SHA_B, creativeWorld } from '../fixtures/creative-fixture.ts';
import { nccmFixture } from '../fixtures/nccm-fixture.ts';

const DEP = offlineDeployment('phase-d4-test');

function makeEnt(overrides: Partial<NarrativeEntity> & { id: string; name: string; kind: NarrativeEntity['kind'] }): NarrativeEntity {
  return {
    summary: overrides.name,
    source_side: 'production',
    source_path: 'content/organizations/sample.md',
    commit_sha: SHA_A,
    blob_sha: 'a'.repeat(40),
    evidence_locator: 'content/organizations/sample.md#L1',
    evidence_line: 1,
    evidence_quote: overrides.name,
    historical_bac: null,
    editorial_updated_at: null,
    canon_status: 'CANON_OBSERVED',
    extraction_confidence: 'EXPLICIT_PROSE',
    original_terminology: [overrides.name],
    related_country_id: null,
    attributes: {},
    ...overrides,
  };
}

function catFact(overrides: Partial<ComparableFact> & {
  predicate: ComparableFact['predicate'];
  val: string;
  semantic_kind?: AuthoritySemanticKind;
  exclusivity?: 'EXCLUSIVE_SINGLE_HOLDER' | 'COMPATIBLE_MULTI_ROLE';
  polarity?: 'AFFIRMED' | 'DENIED' | 'PROHIBITED' | 'USED_OR_CLAIMED' | 'UNDISCLOSED';
  jurisdiction?: string;
  exemption_target?: string;
  alias_scope?: string;
  target_entity_id?: string;
}): ComparableFact {
  const { val, semantic_kind, exclusivity, polarity, jurisdiction, exemption_target, alias_scope, target_entity_id, ...rest } = overrides;
  return {
    entity_id: 'nar:organization:test-org',
    entity_label: 'Test Org',
    value: {
      type: 'categorical',
      value: val,
      ...(semantic_kind ? { semantic_kind } : {}),
      ...(exclusivity ? { exclusivity } : {}),
      ...(polarity ? { polarity } : { polarity: 'AFFIRMED' }),
      ...(jurisdiction ? { jurisdiction } : {}),
      ...(exemption_target ? { exemption_target } : {}),
      ...(alias_scope ? { alias_scope } : {}),
      ...(target_entity_id ? { target_entity_id } : {}),
    },
    unit: 'CATEGORICAL',
    scope: 'institutional_legal_standing',
    temporal_ref: 'CURRENT_CANON',
    calendar: 'NONE',
    canon_status: 'CANON_OBSERVED',
    narrative_framing: 'AUTHORITATIVE',
    source_side: 'production',
    repository: 'Reltroner/reltroner-studio',
    commit_sha: SHA_A,
    path: 'content/organizations/a.md',
    blob_sha: 'b'.repeat(40),
    line: 10,
    locator: 'content/organizations/a.md#L10',
    quote: `Sample statement: ${val}`,
    rule_id: 'CONT-TEST',
    ...rest,
  };
}

// Scenario 1: Explicit aliases resolving to one entity
test('D4-1: explicit documented aliases resolve deterministically to one canonical entity with preserved evidence and scope', () => {
  const cbr = makeEnt({ id: 'nar:institution:clarity-bank-of-reltronland', kind: 'institution', name: 'Clarity Bank of Reltronland', source_path: 'content/organizations/clarity-bank-of-reltronland.md' });
  const vitor = makeEnt({ id: 'nar:character:vitor-baythorne', kind: 'character', name: 'Vitor Baythorne', source_path: 'content/factions/henchoway.md' });
  const registry = buildEntityIdentityRegistry({
    entities: [cbr, vitor],
    identityFacts: [
      catFact({ entity_id: cbr.id, entity_label: cbr.name, predicate: 'entity_explicit_alias', val: 'CBR', alias_scope: 'official_acronym', quote: 'Full Name: Clarity Bank of Reltronland (CBR)' }),
      catFact({ entity_id: cbr.id, entity_label: cbr.name, predicate: 'entity_explicit_alias', val: 'The Bank of Absolute Transparency', alias_scope: 'explicit_also_known_as', quote: 'Also Known As: The Bank of Absolute Transparency' }),
      catFact({ entity_id: vitor.id, entity_label: vitor.name, predicate: 'entity_explicit_alias', val: 'Van Den Scuba', alias_scope: 'political_or_personal_alias', quote: 'Vitor Baythorne, also known as Van Den Scuba' }),
    ],
  });

  const r1 = resolveEntityIdentity(registry, 'CBR');
  assert.equal(r1.status, 'RESOLVED');
  assert.equal(r1.canonical_id, cbr.id);
  assert.equal(r1.match_basis, 'EXPLICIT_ALIAS');
  assert.ok(r1.evidence);

  const r2 = resolveEntityIdentity(registry, 'Van Den Scuba');
  assert.equal(r2.status, 'RESOLVED');
  assert.equal(r2.canonical_id, vitor.id);
  assert.equal(r2.match_basis, 'EXPLICIT_ALIAS');

  // Never guess by fuzzy similarity
  assert.equal(resolveEntityIdentity(registry, 'Clarity Bank of Depcutland').status, 'UNRESOLVED');
});

// Scenario 2: Identical names belonging to distinct entities
test('D4-2: identical display names belonging to distinct unlinked entities yield AMBIGUOUS and are never silently merged', () => {
  const e1 = makeEnt({ id: 'nar:organization:vanguard-council-north', kind: 'organization', name: 'Vanguard Council', source_path: 'content/organizations/vanguard-north.md' });
  const e2 = makeEnt({ id: 'nar:organization:vanguard-council-south', kind: 'organization', name: 'Vanguard Council', source_path: 'content/organizations/vanguard-south.md' });
  const ae = makeEnt({ id: 'nar:organization:astortera-enterprise', kind: 'organization', name: 'Astortera Enterprise', source_path: 'content/organizations/astortera-enterprise.md' });
  const asc = makeEnt({ id: 'nar:institution:asthortera-space-command', kind: 'institution', name: 'Asthortera Space Command', source_path: 'content/organizations/asthortera-space-command.md' });

  const registry = buildEntityIdentityRegistry({ entities: [e1, e2, ae, asc] });
  const homonym = resolveEntityIdentity(registry, 'Vanguard Council');
  assert.equal(homonym.status, 'AMBIGUOUS');
  assert.equal(homonym.canonical_id, null);
  assert.equal(homonym.match_basis, 'HOMONYM_AMBIGUITY');
  assert.deepEqual(homonym.candidate_ids, [e1.id, e2.id]);

  // Similar names remain completely distinct entities
  assert.equal(areLinkedAspectDossiers(registry, ae.id, asc.id), false);
  assert.equal(areLinkedAspectDossiers(registry, e1.id, e2.id), false);
});

// Scenario 3: Compatible multi-aspect dossiers
test('D4-3: explicitly linked multi-aspect dossiers resolve compatibly without false duplicate-definition defects; shared stem alone never merges', async () => {
  const nccm = nccmFixture();
  const prod = fixtureSnapshot('production', SHA_A, {
    [NCCM_DATASET_PATH]: JSON.stringify(nccm),
    'content/factions/henchoway.md': '# Henchoway\n\n| **Legal standing** | Not a recognized sovereign state |\n',
    'content/organizations/henchoway.md': '# Henchoway\n\nThe two pages describe one organization, not two different Henchoways.\n',
    'content/factions/alpha.md': '# Alpha\n',
    'content/organizations/alpha.md': '# Alpha\n\nCompletely separate organization sharing only a filename stem.\n',
  });
  const remod = fixtureSnapshot('remodeling', SHA_B, { [NCCM_DATASET_PATH]: JSON.stringify(nccm) });
  const stats = await extractStatistics(prod, remod);
  const audit = await compareSources(prod, remod, { deployment: DEP });
  const { entities, relationships } = await extractNarrativeKnowledge({ audit, stats, production: prod, remodeling: remod });
  const out = await runFactConsistencyAudit({ production: prod, remodeling: remod, stats, entities, relationships });

  // Explicitly linked Henchoway faction + org dossiers are recognized as linked aspects of ONE entity
  assert.equal(areLinkedAspectDossiers(out.identityRegistry, 'nar:faction:henchoway', 'nar:organization:henchoway'), true);
  // Shared filename stem `alpha` WITHOUT an explicit source link is NEVER auto-merged!
  assert.equal(areLinkedAspectDossiers(out.identityRegistry, 'nar:nation:alpha', 'nar:organization:alpha'), false);
});

// Scenario 4: Conflicting authoritative entity attributes
test('D4-4: conflicting authoritative entity legal standing across two production documents produces VERIFIED_CONTRADICTION', () => {
  const a = catFact({
    entity_id: 'nar:organization:tcbc', entity_label: 'TCBC', predicate: 'entity_legal_standing',
    val: 'private_corporation', semantic_kind: 'ADMINISTRATIVE_STATUS',
    path: 'content/organizations/tcbc.md', locator: 'content/organizations/tcbc.md#L10',
  });
  const b = catFact({
    entity_id: 'nar:organization:tcbc', entity_label: 'TCBC', predicate: 'entity_legal_standing',
    val: 'sovereign_state_institution', semantic_kind: 'ADMINISTRATIVE_STATUS',
    path: 'content/laws/banking-index.md', locator: 'content/laws/banking-index.md#L20',
  });
  const cmp = compareComparableFacts(a, b);
  assert.equal(cmp.outcome, 'VERIFIED_CONTRADICTION');
});

// Scenario 5: Historical name changes
test('D4-5: explicit historical name changes resolve cleanly without conflicting with modern display name', () => {
  const ent = makeEnt({ id: 'nar:faction:henchoway', kind: 'faction', name: 'Henchoway', source_path: 'content/factions/henchoway.md' });
  const histFact = catFact({
    entity_id: ent.id, entity_label: ent.name, predicate: 'entity_historical_name',
    val: 'Henchowayway Scuba Division', temporal_ref: 'EARLY_ERA', alias_scope: 'historical_name',
    quote: 'Historical Name: Henchowayway Scuba Division (EARLY_ERA)',
  });
  const registry = buildEntityIdentityRegistry({ entities: [ent], identityFacts: [histFact] });
  const res = resolveEntityIdentity(registry, 'Henchowayway Scuba Division');
  assert.equal(res.status, 'RESOLVED');
  assert.equal(res.canonical_id, ent.id);
  assert.equal(res.match_basis, 'HISTORICAL_NAME');
});

// Scenario 6: Different officeholders across different periods
test('D4-6: different officeholders of an exclusive office in different time periods classify as HISTORICAL_VARIATION (zero defect)', async () => {
  const world = await creativeWorld();
  const h1 = catFact({
    entity_id: 'nar:nation:stelpadland', entity_label: 'Stelpadland', predicate: 'institutional_leadership_office',
    val: 'Elder Maren', exclusivity: 'EXCLUSIVE_SINGLE_HOLDER', scope: 'office:high-scoutmaster',
    temporal_ref: '983 BAC', path: 'content/laws/a.md', locator: 'content/laws/a.md#L5',
  });
  const h2 = catFact({
    entity_id: 'nar:nation:stelpadland', entity_label: 'Stelpadland', predicate: 'institutional_leadership_office',
    val: 'Elder Sorin', exclusivity: 'EXCLUSIVE_SINGLE_HOLDER', scope: 'office:high-scoutmaster',
    temporal_ref: 'Year 0', path: 'content/laws/b.md', locator: 'content/laws/b.md#L5',
  });
  assert.equal(compareComparableFacts(h1, h2).outcome, 'HISTORICAL_VARIATION');
  const reg = buildEntityIdentityRegistry({ entities: world.creative.entities });
  const findings = runContinuityIntegrityChecks({ facts: [h1, h2], registry: reg, entities: world.creative.entities, relationships: [], stats: world.stats });
  assert.equal(findings.length, 0);
});

// Scenario 7: Multiple compatible roles
test('D4-7: multiple compatible simultaneous roles held by one character or officeholder produce zero contradiction', () => {
  const r1 = catFact({
    entity_id: 'nar:character:queen-valethra', entity_label: 'Queen Valethra', predicate: 'character_role_or_title',
    val: 'Head of State', exclusivity: 'COMPATIBLE_MULTI_ROLE', scope: 'character_roles',
    path: 'content/characters/queen-valethra.md', locator: 'content/characters/queen-valethra.md#L3',
  });
  const r2 = catFact({
    entity_id: 'nar:character:queen-valethra', entity_label: 'Queen Valethra', predicate: 'character_role_or_title',
    val: 'Spiritual Leader', exclusivity: 'COMPATIBLE_MULTI_ROLE', scope: 'character_roles',
    path: 'content/laws/aurastelia-governance-model.md', locator: 'content/laws/aurastelia-governance-model.md#L12',
  });
  assert.equal(compareComparableFacts(r1, r2).outcome, 'COMPATIBLE_AGREEMENT');
});

// Scenario 8: Conflicting explicitly exclusive offices in the same period
test('D4-8: conflicting holders of an explicitly exclusive single-holder office in the same period emit VERIFIED_CONTRADICTION', async () => {
  const world = await creativeWorld();
  const h1 = catFact({
    entity_id: 'nar:nation:stelpadland', entity_label: 'Stelpadland', predicate: 'institutional_leadership_office',
    val: 'Elder Maren', exclusivity: 'EXCLUSIVE_SINGLE_HOLDER', scope: 'office:high-scoutmaster',
    temporal_ref: 'Year 0', path: 'content/laws/a.md', locator: 'content/laws/a.md#L10',
  });
  const h2 = catFact({
    entity_id: 'nar:nation:stelpadland', entity_label: 'Stelpadland', predicate: 'institutional_leadership_office',
    val: 'Elder Kael', exclusivity: 'EXCLUSIVE_SINGLE_HOLDER', scope: 'office:high-scoutmaster',
    temporal_ref: 'Year 0', path: 'content/laws/b.md', locator: 'content/laws/b.md#L10',
  });
  assert.equal(compareComparableFacts(h1, h2).outcome, 'VERIFIED_CONTRADICTION');
  const reg = buildEntityIdentityRegistry({ entities: world.creative.entities });
  const findings = runContinuityIntegrityChecks({ facts: [h1, h2], registry: reg, entities: world.creative.entities, relationships: [], stats: world.stats });
  assert.equal(findings.length, 1);
  assert.equal(findings[0]!.category, 'RELATIONSHIP_INCONSISTENCY');
  assert.equal(findings[0]!.classification, 'VERIFIED_CONTRADICTION');
});

// Scenarios 9, 10, 11, 12, 13, 17: All Section 10 semantic boundary distinctions
test('D4-9/10/11/12/13/17: Section 10 authority & relationship semantic pairs stay strictly distinct without false contradictions', () => {
  assert.equal(DISTINCT_SEMANTIC_PAIRS.length, 11);
  const pairsToTest: Array<[string, AuthoritySemanticKind, AuthoritySemanticKind, string, string]> = [
    ['D4-9 government vs private', 'GOVERNMENT_AUTHORITY', 'INDEPENDENT_PRIVATE_LEADERSHIP', 'regulated_by_reltronland', 'independently_governed_by_clarity_enterprise'],
    ['D4-10 ownership vs custody', 'LEGAL_OWNERSHIP', 'ASSET_OR_ARCHIVE_CUSTODY', 'owned_by_depositor', 'held_in_custody_by_reltronland'],
    ['D4-11 alliance vs subordination', 'DIPLOMATIC_ALLIANCE', 'SUBORDINATION', 'allied_with_reltronland', 'not_subordinate_to_reltronland'],
    ['D4-12 membership vs command', 'ORGANIZATIONAL_MEMBERSHIP', 'COMMAND_AUTHORITY', 'member_or_interlocutor', 'no_command_authority'],
    ['D4-13 sovereignty vs operational influence', 'TERRITORIAL_SOVEREIGNTY', 'OPERATIONAL_INFLUENCE', 'sovereign_hargenbor', 'henchoway_operational_leverage'],
    ['D4-17 predecessor succession vs continuous identity', 'PREDECESSOR_SUCCESSION', 'CONTINUOUS_LEGAL_IDENTITY', 'predecessor_rsa_1018_bac', 'distinct_successor_rsc_47_bac'],
  ];

  for (const [label, semA, semB, valA, valB] of pairsToTest) {
    assert.equal(areAuthoritySemanticsDistinct(semA, semB), true, `${label} must be distinct`);
    const fa = catFact({
      entity_id: 'nar:organization:semantic-test', entity_label: 'Semantic Test',
      predicate: 'institutional_authority_relation', scope: 'authority_boundary',
      val: valA, semantic_kind: semA, path: 'content/organizations/a.md', locator: 'content/organizations/a.md#L1',
    });
    const fb = catFact({
      entity_id: 'nar:organization:semantic-test', entity_label: 'Semantic Test',
      predicate: 'institutional_authority_relation', scope: 'authority_boundary',
      val: valB, semantic_kind: semB, path: 'content/organizations/b.md', locator: 'content/organizations/b.md#L1',
    });
    assert.equal(compareComparableFacts(fa, fb).outcome, 'INCOMPATIBLE_SCOPE', `${label} must not emit contradiction`);
  }
});

// Scenario 14: Law applicability limited by jurisdiction
test('D4-14: conflicting rules in different jurisdictions classify as INCOMPATIBLE_SCOPE (zero contradiction)', async () => {
  const world = await creativeWorld();
  const relRule = catFact({
    entity_id: 'nar:law:fiscal-code', entity_label: 'Fiscal Code', predicate: 'law_applicability_rule',
    val: 'ALLOWED', polarity: 'AFFIRMED', jurisdiction: 'country:reltronland', scope: 'rule:cross_border_custody',
    path: 'content/laws/rel.md', locator: 'content/laws/rel.md#L5',
  });
  const depRule = catFact({
    entity_id: 'nar:law:fiscal-code', entity_label: 'Fiscal Code', predicate: 'law_applicability_rule',
    val: 'PROHIBITED', polarity: 'PROHIBITED', jurisdiction: 'country:depcutland', scope: 'rule:cross_border_custody',
    path: 'content/laws/dep.md', locator: 'content/laws/dep.md#L5',
  });
  assert.equal(compareComparableFacts(relRule, depRule).outcome, 'INCOMPATIBLE_SCOPE');
  const reg = buildEntityIdentityRegistry({ entities: world.creative.entities });
  assert.equal(runContinuityIntegrityChecks({ facts: [relRule, depRule], registry: reg, entities: world.creative.entities, relationships: [], stats: world.stats }).length, 0);
});

// Scenario 15 & 16: Explicit legal exemption vs conflicting applicable institutional rules
test('D4-15/16: explicit legal exemption suppresses contradiction; conflicting applicable rules without exemption emit VERIFIED_CONTRADICTION', async () => {
  const world = await creativeWorld();
  const reg = buildEntityIdentityRegistry({ entities: world.creative.entities });
  const ruleAllowed = catFact({
    entity_id: 'nar:institution:asthortera-space-command', entity_label: 'ASC', predicate: 'law_applicability_rule',
    val: 'ALLOWED', polarity: 'AFFIRMED', jurisdiction: 'asthortera_orbital', scope: 'rule:orbital_levy',
    path: 'content/laws/a.md', locator: 'content/laws/a.md#L10',
  });
  const ruleProhibited = catFact({
    entity_id: 'nar:institution:asthortera-space-command', entity_label: 'ASC', predicate: 'law_applicability_rule',
    val: 'PROHIBITED', polarity: 'PROHIBITED', jurisdiction: 'asthortera_orbital', scope: 'rule:orbital_levy',
    path: 'content/laws/b.md', locator: 'content/laws/b.md#L10',
  });

  // Scenario 16: Without exemption -> VERIFIED_CONTRADICTION (INSTITUTIONAL_RULE_CONTRADICTION)
  const noExempt = runContinuityIntegrityChecks({ facts: [ruleAllowed, ruleProhibited], registry: reg, entities: world.creative.entities, relationships: [], stats: world.stats });
  assert.equal(noExempt.length, 1);
  assert.equal(noExempt[0]!.category, 'INSTITUTIONAL_RULE_CONTRADICTION');
  assert.equal(noExempt[0]!.classification, 'VERIFIED_CONTRADICTION');

  // Scenario 15: With explicit source-documented exemption -> ZERO contradiction!
  const exemption = catFact({
    entity_id: 'nar:institution:asthortera-space-command', entity_label: 'ASC', predicate: 'law_applicability_rule',
    val: 'EXEMPT', polarity: 'AFFIRMED', jurisdiction: 'asthortera_orbital', scope: 'rule:orbital_levy',
    exemption_target: 'nar:institution:asthortera-space-command',
    path: 'content/laws/exemption.md', locator: 'content/laws/exemption.md#L10',
  });
  const withExempt = runContinuityIntegrityChecks({ facts: [ruleAllowed, ruleProhibited, exemption], registry: reg, entities: world.creative.entities, relationships: [], stats: world.stats });
  assert.equal(withExempt.length, 0);
});

// Scenario 18: Intentional undisclosed family lineage
test('D4-18: intentional undisclosed family lineage classifies as INTENTIONAL_AMBIGUITY and never invents missing members', () => {
  const undisclosed = catFact({
    entity_id: 'nar:character:queen-valethra', entity_label: 'Queen Valethra', predicate: 'character_family_lineage',
    val: 'intentionally_undisclosed_family_branch', polarity: 'UNDISCLOSED',
    canon_status: 'INSUFFICIENT_DATA', narrative_framing: 'INTENTIONAL_AMBIGUITY',
    scope: 'lineage:undisclosed_branch', path: 'content/series/house-of-valethra.md', locator: 'content/series/house-of-valethra.md#L30',
  });
  const otherBranch = catFact({
    entity_id: 'nar:character:queen-valethra', entity_label: 'Queen Valethra', predicate: 'character_family_lineage',
    val: 'named_royal_heir', polarity: 'AFFIRMED',
    scope: 'lineage:undisclosed_branch', path: 'content/characters/queen-valethra.md', locator: 'content/characters/queen-valethra.md#L20',
  });
  const cmp = compareComparableFacts(undisclosed, otherBranch);
  assert.ok(cmp.outcome === 'INSUFFICIENT_EVIDENCE' || cmp.outcome === 'INTENTIONAL_AMBIGUITY');
  const reg = buildEntityIdentityRegistry({ entities: [], identityFacts: [undisclosed] });
  assert.equal(reg.records.get('nar:character:queen-valethra')?.has_undisclosed_identity_or_lineage, true);
});

// Scenario 19: Character belief versus objective narrative fact
test('D4-19: character or faction belief framed as UNRELIABLE_NARRATION never produces a canon contradiction against objective narrative fact', () => {
  const objective = catFact({
    entity_id: 'nar:character:delwyn-harper', entity_label: 'Delwyn Harper', predicate: 'character_affiliation',
    val: 'independent_investigator', narrative_framing: 'AUTHORITATIVE', scope: 'affiliation',
    path: 'content/characters/delwyn-harper.md', locator: 'content/characters/delwyn-harper.md#L10',
  });
  const belief = catFact({
    entity_id: 'nar:character:delwyn-harper', entity_label: 'Delwyn Harper', predicate: 'character_affiliation',
    val: 'reltronland_covert_agent', narrative_framing: 'UNRELIABLE_NARRATION', scope: 'affiliation',
    path: 'content/factions/henchoway.md', locator: 'content/factions/henchoway.md#L40',
  });
  assert.equal(compareComparableFacts(objective, belief).outcome, 'UNRELIABLE_NARRATION');
});

// Scenario 20: Production canon versus remodeling proposal
test('D4-20: conflicting institutional claim in remodeling classifies as REMODELING_PROPOSAL, never production contradiction', () => {
  const prodFact = catFact({
    entity_id: 'nar:organization:tcbc', entity_label: 'TCBC', predicate: 'entity_legal_standing',
    val: 'private_corporation', source_side: 'production', canon_status: 'CANON_OBSERVED',
  });
  const remodFact = catFact({
    entity_id: 'nar:organization:tcbc', entity_label: 'TCBC', predicate: 'entity_legal_standing',
    val: 'state_backed_hybrid', source_side: 'remodeling', canon_status: 'PROPOSED',
    repository: 'Reltroner/reltroner-studio-remodeling', commit_sha: SHA_B,
  });
  assert.equal(compareComparableFacts(prodFact, remodFact).outcome, 'REMODELING_PROPOSAL');
});

// Scenario 21: Unsupported transitive control, ownership, command, or causal inference
test('D4-21: unsupported transitive control->ownership, alliance->command, custody->ownership, and temporal->causal inferences stay CANDIDATE_ONLY', () => {
  // A controls B + B owns C -/-> A owns C
  const ctrlOwn = evaluateDerivedPathInference([
    { from_id: 'a', to_id: 'b', semantic: 'CONTROLS', source_verified: true },
    { from_id: 'b', to_id: 'c', semantic: 'OWNS', source_verified: true },
  ], 'LEGAL_OWNERSHIP');
  assert.equal(ctrlOwn.allowed_as_verified, false);
  assert.equal(ctrlOwn.epistemic_layer, 'CANDIDATE_ONLY');
  assert.equal(ctrlOwn.rejection_code, 'NON_TRANSITIVE_CONTROL_OWNERSHIP');

  // A allied_with B + B commands C -/-> A commands C
  const allyCmd = evaluateDerivedPathInference([
    { from_id: 'a', to_id: 'b', semantic: 'ALLIED_WITH', source_verified: true },
    { from_id: 'b', to_id: 'c', semantic: 'COMMANDS', source_verified: true },
  ], 'COMMAND_AUTHORITY');
  assert.equal(allyCmd.allowed_as_verified, false);
  assert.equal(allyCmd.rejection_code, 'NON_TRANSITIVE_ALLIANCE_COMMAND');

  // A precedes B + B precedes C -/-> A causes C
  const precCause = evaluateDerivedPathInference([
    { from_id: 'a', to_id: 'b', semantic: 'STRICT_PRECEDES', source_verified: true },
    { from_id: 'b', to_id: 'c', semantic: 'STRICT_PRECEDES', source_verified: true },
  ], 'VERIFIED_CAUSATION');
  assert.equal(precCause.allowed_as_verified, false);
  assert.equal(precCause.rejection_code, 'NON_TRANSITIVE_TEMPORAL_CAUSATION');

  // Demonstrably transitive STRICT_PRECEDES chain produces DERIVED_IMPACT (distinct from DIRECT_SOURCE_EVIDENCE)
  const validTrans = evaluateDerivedPathInference([
    { from_id: 'a', to_id: 'b', semantic: 'STRICT_PRECEDES', source_verified: true },
    { from_id: 'b', to_id: 'c', semantic: 'STRICT_PRECEDES', source_verified: true },
  ], 'STRICT_TEMPORAL_PRECEDES');
  assert.equal(validTrans.allowed_as_verified, true);
  assert.equal(validTrans.epistemic_layer, 'DERIVED_IMPACT');
});

// Scenario 22: Technology capability versus documented actual usage
test('D4-22: documented active technology usage contradicting an authoritative capability restriction emits TECHNOLOGY_CAPABILITY_CONTRADICTION', async () => {
  const world = await creativeWorld();
  const reg = buildEntityIdentityRegistry({ entities: world.creative.entities });
  const restriction = catFact({
    entity_id: 'nar:technology:quantum-memory-cloud', entity_label: 'Quantum Memory Cloud',
    predicate: 'technology_capability_rule', scope: 'tech:memory_override',
    val: 'prohibited from coercive memory alteration', semantic_kind: 'TECHNOLOGY_CAPABILITY', polarity: 'PROHIBITED',
    path: 'content/technologies/quantum-memory-cloud.md', locator: 'content/technologies/quantum-memory-cloud.md#L12',
  });
  const usage = catFact({
    entity_id: 'nar:technology:quantum-memory-cloud', entity_label: 'Quantum Memory Cloud',
    predicate: 'technology_capability_rule', scope: 'tech:memory_override',
    val: 'used for coercive memory alteration in Year 0', semantic_kind: 'TECHNOLOGY_USAGE', polarity: 'USED_OR_CLAIMED',
    path: 'content/events/history-timeline.md', locator: 'content/events/history-timeline.md#L40',
  });
  assert.equal(compareComparableFacts(restriction, usage).outcome, 'VERIFIED_CONTRADICTION');
  const findings = runContinuityIntegrityChecks({ facts: [restriction, usage], registry: reg, entities: world.creative.entities, relationships: [], stats: world.stats });
  assert.equal(findings.length, 1);
  assert.equal(findings[0]!.category, 'TECHNOLOGY_CAPABILITY_CONTRADICTION');
  assert.equal(findings[0]!.classification, 'VERIFIED_CONTRADICTION');
});

// Scenario 23: Incorrect relationship evidence or entity attribution
test('D4-23: verified relationship citing an unrelated quote or transitive reachability fails verifyCreativeEvidence', async () => {
  const nccm = nccmFixture();
  const prod = fixtureSnapshot('production', SHA_A, {
    [NCCM_DATASET_PATH]: JSON.stringify(nccm),
    'content/factions/alpha.md': '# Alpha\n\nGamma signed an unrelated trade protocol with Delta.\n',
    'content/factions/beluftner.md': '# Beluftner\n',
    'content/factions/gamma.md': '# Gamma\n',
  });
  const remod = fixtureSnapshot('remodeling', SHA_B, { [NCCM_DATASET_PATH]: JSON.stringify(nccm) });
  const audit = await compareSources(prod, remod, { deployment: DEP });
  const stats = await extractStatistics(prod, remod);
  const qaProd = runQa(nccm, 'PRODUCTION_MAIN');
  const graph = await buildKnowledgeGraph({ audit, stats, qa: qaProd, production: prod, remodeling: remod });
  const blobSha = prod.entries.get('content/factions/alpha.md')!.sha;
  const eA = makeEnt({ id: 'nar:nation:alpha', kind: 'nation', name: 'Alpha', source_path: 'content/factions/alpha.md', blob_sha: blobSha, evidence_line: 1, evidence_locator: 'content/factions/alpha.md#L1', evidence_quote: '# Alpha' });
  const eB = makeEnt({ id: 'nar:nation:beluftner', kind: 'nation', name: 'Beluftner', source_path: 'content/factions/beluftner.md', blob_sha: prod.entries.get('content/factions/beluftner.md')!.sha, evidence_line: 1, evidence_locator: 'content/factions/beluftner.md#L1', evidence_quote: '# Beluftner' });

  const badTransitive: NarrativeRelationship = {
    id: 'NREL-BAD-TRANSITIVE',
    type: 'CONSTRAINED_BY',
    source_id: eA.id,
    target_id: eB.id,
    verification: 'VERIFIED_SOURCE_GROUNDED',
    causal_class: 'STRUCTURAL_CONSTRAINT',
    source_side: 'production',
    source_path: 'content/factions/alpha.md',
    commit_sha: SHA_A,
    blob_sha: blobSha,
    evidence_line: 3,
    evidence_quote: 'Gamma signed an unrelated trade protocol with Delta.',
    rationale: 'Transitively inferred via intermediate allies.',
  };
  const check = await verifyCreativeEvidence(
    { entities: [eA, eB], relationships: [badTransitive], audit_findings: [], opportunities: [], refactoring_plans: [], scenarios: [], seed_proposals: [] },
    { production: prod, remodeling: remod, graph, stats },
  );
  assert.ok(check.violations.some((v) => v.code === 'UNSUPPORTED_VERIFIED_LINK' && v.where.includes('NREL-BAD-TRANSITIVE')));
});

// Scenarios 24 & 25: Stable finding identity after unrelated source edits + valid verified institutional contradiction in schema-valid artifact + REST/coverage
test('D4-24/25: institutional rule contradiction preserves stable ID across unrelated edits, passes CreativeArtifactSchema, and exposes Section 15 coverage via REST', async () => {
  const nccm = nccmFixture();
  const buildRun = async (extraPreamble: string) => {
    const prod = fixtureSnapshot('production', SHA_A, {
      [NCCM_DATASET_PATH]: JSON.stringify(nccm),
      'content/factions/alpha.md': '# Alpha\n',
      'content/factions/beluftner.md': '# Beluftner\n',
      'content/factions/gamma.md': '# Gamma\n',
      'content/laws/custody-rule-a.md': `${extraPreamble}# Custody Rule A\n\nInstitutional Rule: gold_pledge | jurisdiction=country:alpha | ALLOWED | period=Year 0\n`,
      'content/laws/custody-rule-b.md': `${extraPreamble}# Custody Rule B\n\nInstitutional Rule: gold_pledge | jurisdiction=country:alpha | PROHIBITED | period=Year 0\n`,
    });
    // Note: put both conflicting rules on the same canonical law/entity via explicit standing in two docs to test full pipeline cross-doc detection:
    const prod2 = fixtureSnapshot('production', SHA_A, {
      [NCCM_DATASET_PATH]: JSON.stringify(nccm),
      'content/factions/alpha.md': '# Alpha\n',
      'content/factions/beluftner.md': '# Beluftner\n',
      'content/factions/gamma.md': '# Gamma\n',
      'content/organizations/tcbc.md': `${extraPreamble}# TCBC\n\nLegal Standing: Private corporation\n\nInstitutional Rule: custody_pledge | jurisdiction=country:alpha | ALLOWED | period=Year 0\n`,
      'content/laws/tcbc-charter.md': `${extraPreamble}# TCBC Charter\n\nInstitutional Rule: custody_pledge | jurisdiction=country:alpha | PROHIBITED | period=Year 0\n`,
    });
    // Use same entity via extractContinuityFacts + direct verified artifact check on single doc vs second doc referencing same entity:
    const prodConflict = fixtureSnapshot('production', SHA_A, {
      [NCCM_DATASET_PATH]: JSON.stringify(nccm),
      'content/factions/alpha.md': '# Alpha\n',
      'content/factions/beluftner.md': '# Beluftner\n',
      'content/factions/gamma.md': '# Gamma\n',
      'content/organizations/clarity-bank.md': [
        extraPreamble,
        '# Clarity Bank',
        '',
        'Also Known As: CBK',
        '',
        'Institutional Rule: reserve_pledge | jurisdiction=country:alpha | ALLOWED | period=Year 0',
        'Institutional Rule: reserve_pledge | jurisdiction=country:alpha | PROHIBITED | period=Year 0',
      ].join('\n') + '\n',
    });
    void prod;
    void prod2;
    const remod = fixtureSnapshot('remodeling', SHA_B, { [NCCM_DATASET_PATH]: JSON.stringify(nccm) });
    const audit = await compareSources(prodConflict, remod, { deployment: DEP });
    const stats = await extractStatistics(prodConflict, remod);
    const qaProd = runQa(nccm, 'PRODUCTION_MAIN');
    const qaRemod = runQa(nccm, 'REMODELING_MAIN');
    const graph = await buildKnowledgeGraph({ audit, stats, qa: qaProd, production: prodConflict, remodeling: remod });
    const creative = await buildCreativeIntelligenceArtifact({
      production: prodConflict, remodeling: remod, audit, stats, qaProduction: qaProd, qaRemodeling: qaRemod, graph, generatedAt: audit.generated_at,
    });
    const nar = await extractNarrativeKnowledge({ audit, stats, production: prodConflict, remodeling: remod });
    const factAudit = await runFactConsistencyAudit({ production: prodConflict, remodeling: remod, stats, entities: nar.entities, relationships: nar.relationships });
    return { prod: prodConflict, remod, graph, stats, creative, factAudit };
  };

  const run1 = await buildRun('');
  const run2 = await buildRun('<!-- unrelated editorial note -->\n\nAdditional context paragraph.\n\n');

  assert.equal(run1.creative.rules_version, CREATIVE_RULES_VERSION);
  assert.equal(run1.creative.rules_version, '2.4.0');
  assert.doesNotThrow(() => CreativeArtifactSchema.parse(run1.creative));

  const check1 = await verifyCreativeEvidence(run1.creative, { production: run1.prod, remodeling: run1.remod, graph: run1.graph, stats: run1.stats });
  assert.deepEqual(check1.violations, []);

  const conflict1 = run1.creative.audit_findings.find((f) => f.category === 'INSTITUTIONAL_RULE_CONTRADICTION' && f.classification === 'VERIFIED_CONTRADICTION');
  const conflict2 = run2.creative.audit_findings.find((f) => f.category === 'INSTITUTIONAL_RULE_CONTRADICTION' && f.classification === 'VERIFIED_CONTRADICTION');
  assert.ok(conflict1, 'Verified institutional rule contradiction must be emitted');
  assert.ok(conflict2, 'Verified institutional rule contradiction must persist after unrelated edits');
  // Scenario 24: Finding ID MUST survive line-number and blob-SHA shifts!
  assert.notEqual(conflict1.passages[0]!.line, conflict2.passages[0]!.line);
  assert.notEqual(conflict1.passages[0]!.blob_sha, conflict2.passages[0]!.blob_sha);
  assert.equal(conflict1.id, conflict2.id);

  // Scenario 25: REST /api/v1/creative surfaces the verified contradiction cleanly
  const baseArtifacts = await apiArtifacts();
  const env = fakeEnv({ ...baseArtifacts, creative: run1.creative });
  const res = await handleRest(new Request(`${ORIGIN}/api/v1/creative`), env);
  assert.equal(res.status, 200);
  const body = (await res.json()) as {
    result_status: string;
    operation: string;
    data: { findings: Array<{ id: string; classification: string; category: string }> };
  };
  assert.equal(body.result_status, 'OK');
  assert.equal(body.operation, 'audit_consistency');
  assert.ok(body.data.findings.some((f) => f.id === conflict1.id && f.classification === 'VERIFIED_CONTRADICTION' && f.category === 'INSTITUTIONAL_RULE_CONTRADICTION'));

  // Verify Section 15 coverage metrics
  const cov = run1.factAudit.coverage;
  assert.equal(cov.supported_fact_families.length, PHASE_D4_FACT_FAMILIES.length);
  assert.equal(cov.supported_continuity_fact_families.length, PHASE_D4_CONTINUITY_FAMILIES.length);
  assert.ok(cov.continuity_inspected_documents >= 1);
  assert.ok(cov.identity_resolution.canonical_entities >= 1);
  assert.ok(cov.identity_resolution.explicit_aliases >= 1);
});

// Verify real continuity extraction parses explicit aliases, multi-aspect links, and undisclosed lineage cleanly
test('D4-EXTRA: extractContinuityFacts does not misclassify non-country faction guides as sovereign countries or all laws as treaties', async () => {
  const nccm = nccmFixture();
  const prod = fixtureSnapshot('production', SHA_A, {
    [NCCM_DATASET_PATH]: JSON.stringify(nccm),
    'content/factions/alpha.md': '# Alpha\n',
    'content/factions/fractal-civilizations.md': '# Fractal Civilizations\n\nAn ideological map.\n',
    'content/laws/reltronland-gold-custody-protocol.md': '# Gold Custody Protocol\n\nJurisdiction: Reltronland\n\nAffirming Reltronland’s role as custodian rather than exploiter.\n',
  });
  const remod = fixtureSnapshot('remodeling', SHA_B, { [NCCM_DATASET_PATH]: JSON.stringify(nccm) });
  const audit = await compareSources(prod, remod, { deployment: DEP });
  const stats = await extractStatistics(prod, remod);
  const { entities } = await extractNarrativeKnowledge({ audit, stats, production: prod, remodeling: remod });

  const fractalEnt = entities.find((e) => e.source_path === 'content/factions/fractal-civilizations.md');
  assert.ok(fractalEnt);
  assert.notEqual(fractalEnt.kind, 'nation', 'Non-country faction guide must NOT be misclassified as a sovereign nation');

  const custodyLaw = entities.find((e) => e.source_path === 'content/laws/reltronland-gold-custody-protocol.md');
  assert.ok(custodyLaw);
  assert.equal(custodyLaw.kind, 'law', 'Custodial protocol in content/laws/ must NOT be treated as a treaty');

  const cont = await extractContinuityFacts(prod, stats, entities);
  assert.ok(cont.facts.some((f) => f.predicate === 'law_applicability_rule' && f.rule_id === 'CONT-LAW-JURISDICTION'));
  assert.ok(cont.facts.some((f) => f.predicate === 'institutional_authority_relation' && f.rule_id === 'CONT-CUSTODY-NEUTRALITY'));
});
