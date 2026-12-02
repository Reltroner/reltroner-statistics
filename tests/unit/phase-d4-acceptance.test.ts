/**
 * RS-AUTO-INTEGRITY-009 Slice 9 — Phase D.4 Acceptance Hardening Fixtures.
 *
 * Covers all 12 required deterministic acceptance scenarios from Slice 9 §4:
 *  1. Remodeling-only alias conflicting with production identity.
 *  2. Remodeling aspect link attempting to suppress a production duplicate-definition finding.
 *  3. Archived or provisional identity evidence.
 *  4. Conflicting aspect links.
 *  5. Display-name versus alias ambiguity.
 *  6. Verified relationship with only one relevant endpoint.
 *  7. Relationship quote with incorrect relation type or reversed direction.
 *  8. Valid structured relationship evidence.
 *  9. Exclusive officeholder represented by two documented aliases.
 * 10. Historical exemption applied outside its valid period.
 * 11. Technology restriction and usage with different applicable versions or scope.
 * 12. Previously valid source-backed relationship preserved after reclassification (and uncertain unknown faction typing).
 *
 * Zero network I/O: all snapshots are deterministic in-memory Git object fixtures.
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import { offlineDeployment } from '../../src/adapters/deployment.ts';
import { fixtureSnapshot } from '../../src/adapters/fixture-snapshot.ts';
import type { NarrativeEntity, NarrativeRelationship } from '../../src/domain/creative.ts';
import { compareSources } from '../../src/engine/comparator.ts';
import {
  areLinkedAspectDossiers,
  buildEntityIdentityRegistry,
  compareComparableFacts,
  extractNarrativeKnowledge,
  resolveEntityIdentity,
  runContinuityIntegrityChecks,
  runNarrativeAudit,
  verifyCreativeEvidence,
  verifyRelationshipAttribution,
  type ComparableFact,
} from '../../src/engine/creative-intelligence/index.ts';
import { buildKnowledgeGraph } from '../../src/engine/graph-builder.ts';
import { extractStatistics, NCCM_DATASET_PATH } from '../../src/engine/observations.ts';
import { runQa } from '../../src/engine/qa.ts';
import { SHA_A, SHA_B, creativeWorld } from '../fixtures/creative-fixture.ts';
import { nccmFixture } from '../fixtures/nccm-fixture.ts';

const DEP = offlineDeployment('phase-d4-acceptance-test');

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
  semantic_kind?: 'ADMINISTRATIVE_STATUS' | 'EXCLUSIVE_EXECUTIVE_AUTHORITY' | 'TERRITORIAL_JURISDICTION' | 'TECHNOLOGY_CAPABILITY' | 'TECHNOLOGY_USAGE';
  exclusivity?: 'EXCLUSIVE_SINGLE_HOLDER' | 'COMPATIBLE_MULTI_ROLE';
  polarity?: 'AFFIRMED' | 'DENIED' | 'PROHIBITED' | 'USED_OR_CLAIMED' | 'UNDISCLOSED';
  jurisdiction?: string;
  exemption_target?: string;
  alias_scope?: string;
  target_entity_id?: string;
  version?: string;
  operating_context?: string;
  applicability?: string;
  exception_scope?: string;
}): ComparableFact {
  const {
    val,
    semantic_kind,
    exclusivity,
    polarity,
    jurisdiction,
    exemption_target,
    alias_scope,
    target_entity_id,
    version,
    operating_context,
    applicability,
    exception_scope,
    ...rest
  } = overrides;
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
      ...(version ? { version } : {}),
      ...(operating_context ? { operating_context } : {}),
      ...(applicability ? { applicability } : {}),
      ...(exception_scope ? { exception_scope } : {}),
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
    rule_id: 'CONT-ACCEPT-TEST',
    ...rest,
  };
}

// Fixture 1: Remodeling-only alias conflicting with production identity
test('D4-ACC-1: remodeling-only alias cannot override or merge production identity and stays isolated as non-authoritative', () => {
  const prodBank = makeEnt({
    id: 'nar:institution:clarity-bank',
    kind: 'institution',
    name: 'Clarity Bank',
    source_path: 'content/organizations/clarity-bank.md',
  });
  const otherOrg = makeEnt({
    id: 'nar:organization:shadow-clearinghouse',
    kind: 'organization',
    name: 'Shadow Clearinghouse',
    source_side: 'remodeling',
    canon_status: 'PROPOSED',
    source_path: 'content/organizations/shadow-clearinghouse.md',
  });

  const registry = buildEntityIdentityRegistry({
    entities: [prodBank, otherOrg],
    identityFacts: [
      catFact({
        entity_id: prodBank.id,
        entity_label: prodBank.name,
        predicate: 'entity_explicit_alias',
        val: 'CBK',
        alias_scope: 'official_acronym',
        source_side: 'production',
        canon_status: 'CANON_OBSERVED',
      }),
      // Competing remodeling-only alias claiming CBK AND claiming exact display name "Clarity Bank"
      catFact({
        entity_id: otherOrg.id,
        entity_label: otherOrg.name,
        predicate: 'entity_explicit_alias',
        val: 'CBK',
        alias_scope: 'remodeling_alias',
        source_side: 'remodeling',
        canon_status: 'PROPOSED',
        repository: 'Reltroner/reltroner-studio-remodeling',
        commit_sha: SHA_B,
      }),
      catFact({
        entity_id: otherOrg.id,
        entity_label: otherOrg.name,
        predicate: 'entity_explicit_alias',
        val: 'RemodOnlyAlias',
        alias_scope: 'remodeling_alias',
        source_side: 'remodeling',
        canon_status: 'PROPOSED',
        repository: 'Reltroner/reltroner-studio-remodeling',
        commit_sha: SHA_B,
      }),
    ],
  });

  // Production-authoritative resolution preserves Clarity Bank cleanly while exposing non-authoritative remodeling candidate
  const prodRes = resolveEntityIdentity(registry, 'CBK');
  assert.equal(prodRes.status, 'RESOLVED');
  assert.equal(prodRes.canonical_id, prodBank.id);
  assert.equal(prodRes.authority, 'PRODUCTION_AUTHORITATIVE');
  assert.ok(prodRes.non_authoritative_candidates?.some((c) => c.canonical_id === otherOrg.id && c.authority === 'REMODELING_PROPOSED'));

  // Remodeling-only alias does NOT resolve as authoritative production identity
  const remodOnlyProd = resolveEntityIdentity(registry, 'RemodOnlyAlias');
  assert.equal(remodOnlyProd.status, 'UNRESOLVED');
  assert.equal(remodOnlyProd.canonical_id, null);
  assert.ok(remodOnlyProd.non_authoritative_candidates?.some((c) => c.canonical_id === otherOrg.id && c.authority === 'REMODELING_PROPOSED'));

  // When proposals are explicitly included, conflicting production + remodeling aliases become AMBIGUOUS (never silently merged)
  const crossSource = resolveEntityIdentity(registry, 'CBK', { includeProposed: true });
  assert.equal(crossSource.status, 'AMBIGUOUS');
  assert.equal(crossSource.canonical_id, null);
  assert.deepEqual(crossSource.candidate_ids, [prodBank.id, otherOrg.id]);
});

// Fixture 2: Remodeling aspect link attempting to suppress a production duplicate-definition finding
test('D4-ACC-2: remodeling aspect link cannot merge production entities or suppress a production duplicate-definition finding', async () => {
  const nccm = nccmFixture();
  const prod = fixtureSnapshot('production', SHA_A, {
    [NCCM_DATASET_PATH]: JSON.stringify(nccm),
    'content/principles/aurora-code-a.md': '# Aurora Code\n\nPrimary governance document.\n',
    'content/principles/aurora-code-b.md': '# Aurora Code\n\nSecond unlinked document with identical display name.\n',
  });
  // Remodeling tries to add an explicit Multi-Aspect Dossier link between the two production principles
  const remod = fixtureSnapshot('remodeling', SHA_B, {
    [NCCM_DATASET_PATH]: JSON.stringify(nccm),
    'content/principles/aurora-code-a.md': '# Aurora Code\n\nPrimary governance document.\n',
    'content/principles/aurora-code-b.md': '# Aurora Code\n\nMulti-Aspect Dossier Of: nar:principle:aurora-code-a (proposed aspect)\n',
  });

  const audit = await compareSources(prod, remod, { deployment: DEP });
  const stats = await extractStatistics(prod, remod);
  const qaProd = runQa(nccm, 'PRODUCTION_MAIN');
  const qaRemod = runQa(nccm, 'REMODELING_MAIN');
  const { entities, relationships } = await extractNarrativeKnowledge({ audit, stats, production: prod, remodeling: remod });
  const findings = await runNarrativeAudit({ audit, stats, qaProduction: qaProd, qaRemodeling: qaRemod, entities, relationships, production: prod, remodeling: remod });

  const dupFinding = findings.find(
    (f) => f.category === 'DUPLICATE_OR_CONFLICTING_DEFINITION' && f.affected_entities.includes('nar:principle:aurora-code-a'),
  );
  assert.ok(dupFinding, 'Remodeling-only aspect link MUST NOT suppress the production duplicate-definition finding');

  // Verify registry directly denies production aspect linkage
  const reg = buildEntityIdentityRegistry({
    entities,
    stats,
    identityFacts: [
      catFact({
        entity_id: 'nar:principle:aurora-code-b',
        entity_label: 'Aurora Code',
        predicate: 'entity_aspect_link',
        val: 'proposed_aspect',
        target_entity_id: 'nar:principle:aurora-code-a',
        source_side: 'remodeling',
        canon_status: 'PROPOSED',
      }),
    ],
  });
  assert.equal(areLinkedAspectDossiers(reg, 'nar:principle:aurora-code-a', 'nar:principle:aurora-code-b'), false);
});

// Fixture 3: Archived or provisional identity evidence
test('D4-ACC-3: archived, superseded, provisional, and hypothetical identity evidence never resolves as active production canon', () => {
  const ent = makeEnt({
    id: 'nar:organization:stellar-mint',
    kind: 'organization',
    name: 'Stellar Mint',
    source_path: 'content/organizations/stellar-mint.md',
  });
  const aspectEnt = makeEnt({
    id: 'nar:organization:stellar-mint-legacy',
    kind: 'organization',
    name: 'Stellar Mint Legacy',
    source_path: 'content/organizations/stellar-mint-legacy.md',
  });

  const registry = buildEntityIdentityRegistry({
    entities: [ent, aspectEnt],
    identityFacts: [
      catFact({
        entity_id: ent.id,
        entity_label: ent.name,
        predicate: 'entity_explicit_alias',
        val: 'Old Imperial Mint',
        canon_status: 'ARCHIVED',
        narrative_framing: 'HISTORICAL_SUPERSEDED',
        quote: 'Archived vintage alias: Old Imperial Mint',
      }),
      catFact({
        entity_id: ent.id,
        entity_label: ent.name,
        predicate: 'entity_explicit_alias',
        val: 'Provisional Mint Draft',
        canon_status: 'PROPOSED',
        quote: 'Provisional alias: Provisional Mint Draft',
      }),
      catFact({
        entity_id: ent.id,
        entity_label: ent.name,
        predicate: 'entity_historical_name',
        val: 'Depeisit Mint Bureau',
        temporal_ref: '1048 BAC',
        canon_status: 'CANON_OBSERVED',
        quote: 'Historical Name: Depeisit Mint Bureau (1048 BAC)',
      }),
      catFact({
        entity_id: aspectEnt.id,
        entity_label: aspectEnt.name,
        predicate: 'entity_aspect_link',
        val: 'archived_aspect',
        target_entity_id: ent.id,
        canon_status: 'ARCHIVED',
        narrative_framing: 'HISTORICAL_SUPERSEDED',
      }),
    ],
  });

  // Default production-authoritative mode rejects archived and provisional aliases
  const archivedRes = resolveEntityIdentity(registry, 'Old Imperial Mint');
  assert.equal(archivedRes.status, 'UNRESOLVED');
  assert.ok(archivedRes.non_authoritative_candidates?.some((c) => c.authority === 'ARCHIVED_SUPERSEDED'));

  const provRes = resolveEntityIdentity(registry, 'Provisional Mint Draft');
  assert.equal(provRes.status, 'UNRESOLVED');
  assert.ok(provRes.non_authoritative_candidates?.some((c) => c.authority === 'PROVISIONAL_OR_HYPOTHETICAL'));

  // Archived aspect link never links production entities
  assert.equal(areLinkedAspectDossiers(registry, ent.id, aspectEnt.id), false);

  // Explicit opt-in retrieves archived / provisional with transparent authority tags
  const optArchived = resolveEntityIdentity(registry, 'Old Imperial Mint', { includeArchived: true });
  assert.equal(optArchived.status, 'RESOLVED');
  assert.equal(optArchived.authority, 'ARCHIVED_SUPERSEDED');

  // Historical name respects temporal scope when temporalRef is provided
  const inPeriod = resolveEntityIdentity(registry, 'Depeisit Mint Bureau', { temporalRef: '1048 BAC' });
  assert.equal(inPeriod.status, 'RESOLVED');
  assert.equal(inPeriod.match_basis, 'HISTORICAL_NAME');
  assert.equal(inPeriod.temporal_scope, '1048 BAC');

  const outOfPeriod = resolveEntityIdentity(registry, 'Depeisit Mint Bureau', { temporalRef: 'Year 0' });
  assert.equal(outOfPeriod.status, 'UNRESOLVED');
});

// Fixture 4: Conflicting aspect links
test('D4-ACC-4: conflicting aspect targets remain AMBIGUOUS instead of selecting the first available target', () => {
  const aspect = makeEnt({ id: 'nar:organization:joint-bureau', kind: 'organization', name: 'Joint Bureau' });
  const primaryA = makeEnt({ id: 'nar:nation:alpha', kind: 'nation', name: 'Alpha' });
  const primaryB = makeEnt({ id: 'nar:nation:beluftner', kind: 'nation', name: 'Beluftner' });

  const registry = buildEntityIdentityRegistry({
    entities: [aspect, primaryA, primaryB],
    identityFacts: [
      catFact({
        entity_id: aspect.id,
        entity_label: aspect.name,
        predicate: 'entity_aspect_link',
        val: 'aspect_of_alpha',
        target_entity_id: primaryA.id,
        path: 'content/organizations/joint-bureau.md',
        line: 10,
      }),
      catFact({
        entity_id: aspect.id,
        entity_label: aspect.name,
        predicate: 'entity_aspect_link',
        val: 'aspect_of_beluftner',
        target_entity_id: primaryB.id,
        path: 'content/laws/charter-b.md',
        line: 20,
      }),
    ],
  });

  assert.equal(registry.conflictingAspectIds.has(aspect.id), true);
  assert.equal(registry.aspectToPrimary.has(aspect.id), false, 'Conflicting aspect link must NOT select first target');
  assert.equal(areLinkedAspectDossiers(registry, aspect.id, primaryA.id), false);
  assert.equal(areLinkedAspectDossiers(registry, aspect.id, primaryB.id), false);

  const follow = resolveEntityIdentity(registry, aspect.id, { followAspectLink: true });
  assert.equal(follow.status, 'AMBIGUOUS');
  assert.equal(follow.canonical_id, null);
  assert.equal(follow.match_basis, 'CONFLICTING_ASPECT_LINK');
  assert.deepEqual(follow.candidate_ids, [primaryA.id, primaryB.id]);
});

// Fixture 5: Display-name versus alias ambiguity
test('D4-ACC-5: exact display name does NOT silently supersede a competing production-authoritative alias', () => {
  const org = makeEnt({ id: 'nar:organization:vanguard', kind: 'organization', name: 'Vanguard' });
  const char = makeEnt({ id: 'nar:character:marcus-vance', kind: 'character', name: 'Marcus Vance' });

  const registry = buildEntityIdentityRegistry({
    entities: [org, char],
    identityFacts: [
      catFact({
        entity_id: char.id,
        entity_label: char.name,
        predicate: 'entity_explicit_alias',
        val: 'Vanguard',
        alias_scope: 'operational_codename',
        quote: 'Also Known As: Vanguard',
      }),
    ],
  });

  const res = resolveEntityIdentity(registry, 'Vanguard');
  assert.equal(res.status, 'AMBIGUOUS');
  assert.equal(res.canonical_id, null);
  assert.equal(res.match_basis, 'DISPLAY_NAME_ALIAS_AMBIGUITY');
  assert.deepEqual(res.candidate_ids, [char.id, org.id]);
});

// Fixture 6: Verified relationship with only one relevant endpoint
test('D4-ACC-6: verified relationship citing a quote or source path with only one relevant endpoint fails attribution', async () => {
  const nccm = nccmFixture();
  const prod = fixtureSnapshot('production', SHA_A, {
    [NCCM_DATASET_PATH]: JSON.stringify(nccm),
    'content/factions/alpha.md': '# Alpha\n\nAlpha enforces strict maritime neutrality across its own harbors.\n',
    'content/factions/beluftner.md': '# Beluftner\n',
  });
  const remod = fixtureSnapshot('remodeling', SHA_B, { [NCCM_DATASET_PATH]: JSON.stringify(nccm) });
  const audit = await compareSources(prod, remod, { deployment: DEP });
  const stats = await extractStatistics(prod, remod);
  const qaProd = runQa(nccm, 'PRODUCTION_MAIN');
  const graph = await buildKnowledgeGraph({ audit, stats, qa: qaProd, production: prod, remodeling: remod });

  const alphaSha = prod.entries.get('content/factions/alpha.md')!.sha;
  const eAlpha = makeEnt({
    id: 'nar:nation:alpha', kind: 'nation', name: 'Alpha',
    source_path: 'content/factions/alpha.md', blob_sha: alphaSha,
    evidence_line: 1, evidence_locator: 'content/factions/alpha.md#L1', evidence_quote: '# Alpha',
  });
  const eBel = makeEnt({
    id: 'nar:nation:beluftner', kind: 'nation', name: 'Beluftner',
    source_path: 'content/factions/beluftner.md', blob_sha: prod.entries.get('content/factions/beluftner.md')!.sha,
    evidence_line: 1, evidence_locator: 'content/factions/beluftner.md#L1', evidence_quote: '# Beluftner',
  });

  const singleEndpointRel: NarrativeRelationship = {
    id: 'NREL-SINGLE-ENDPOINT',
    type: 'CONSTRAINED_BY',
    source_id: eAlpha.id,
    target_id: eBel.id,
    verification: 'VERIFIED_SOURCE_GROUNDED',
    causal_class: 'STRUCTURAL_CONSTRAINT',
    source_side: 'production',
    source_path: 'content/factions/alpha.md',
    commit_sha: SHA_A,
    blob_sha: alphaSha,
    evidence_line: 3,
    evidence_quote: 'Alpha enforces strict maritime neutrality across its own harbors.',
    rationale: 'Single-endpoint quote does not mention Beluftner or any constraint by Beluftner.',
  };

  const direct = verifyRelationshipAttribution(singleEndpointRel, eAlpha, eBel);
  assert.equal(direct.valid, false);

  const check = await verifyCreativeEvidence(
    { entities: [eAlpha, eBel], relationships: [singleEndpointRel], audit_findings: [], opportunities: [], refactoring_plans: [], scenarios: [], seed_proposals: [] },
    { production: prod, remodeling: remod, graph, stats },
  );
  assert.ok(check.violations.some((v) => v.code === 'UNSUPPORTED_VERIFIED_LINK' && v.where.includes('NREL-SINGLE-ENDPOINT')));
});

// Fixture 7: Relationship quote with incorrect relation type or reversed direction
test('D4-ACC-7: verified relationship rejects bare name co-occurrence, wrong relation type, negation, and reversed direction', () => {
  const eAlpha = makeEnt({ id: 'nar:nation:alpha', kind: 'nation', name: 'Alpha', source_path: 'content/factions/alpha.md' });
  const eBel = makeEnt({ id: 'nar:nation:beluftner', kind: 'nation', name: 'Beluftner', source_path: 'content/factions/beluftner.md' });

  const base = {
    verification: 'VERIFIED_SOURCE_GROUNDED' as const,
    causal_class: 'STRUCTURAL_CONSTRAINT' as const,
    source_side: 'production' as const,
    source_path: 'content/factions/alpha.md',
    evidence_line: 5,
    rationale: 'Direct prose test.',
  };

  // 7a. Bare name match / incorrect relation type (trade conference != CONSTRAINED_BY / CONFLICTS_WITH / DERIVED_FROM)
  const wrongType = verifyRelationshipAttribution(
    { ...base, type: 'CONSTRAINED_BY', evidence_quote: 'Alpha and Beluftner attended an annual trade summit.' },
    eAlpha, eBel,
  );
  assert.equal(wrongType.valid, false);

  // 7b. Negated relationship quote
  const negated = verifyRelationshipAttribution(
    { ...base, type: 'CONSTRAINED_BY', evidence_quote: 'Alpha is not constrained by Beluftner in fiscal policy.' },
    eAlpha, eBel,
  );
  assert.equal(negated.valid, false);

  // 7c. Reversed direction on DERIVED_FROM ("Beluftner emerged from Alpha" claimed as Alpha DERIVED_FROM Beluftner)
  const revDerive = verifyRelationshipAttribution(
    { ...base, type: 'DERIVED_FROM', evidence_quote: 'Beluftner emerged from Alpha after the frontier charter.' },
    eAlpha, eBel,
  );
  assert.equal(revDerive.valid, false);
  assert.match(revDerive.violation_reason ?? '', /reverses direction/i);

  // 7d. Reversed direction on CONSTRAINED_BY ("Beluftner is governed by Alpha" claimed as Alpha CONSTRAINED_BY Beluftner)
  const revConstrain = verifyRelationshipAttribution(
    { ...base, type: 'CONSTRAINED_BY', evidence_quote: 'Beluftner is governed by Alpha under the trade pact.' },
    eAlpha, eBel,
  );
  assert.equal(revConstrain.valid, false);
  assert.match(revConstrain.violation_reason ?? '', /reverses direction/i);

  // 7e. Valid directional quote passes cleanly
  const validConstrain = verifyRelationshipAttribution(
    { ...base, type: 'CONSTRAINED_BY', evidence_quote: 'Alpha is constrained by Beluftner under the trade pact.' },
    eAlpha, eBel,
  );
  assert.equal(validConstrain.valid, true);
});

// Fixture 8: Valid structured relationship evidence (and rejection of invalid JSON pointer/direction)
test('D4-ACC-8: structured JSON relationships verify actual pointer, endpoint identity, and semantics while rejecting invalid pointers/directions', async () => {
  const nccm = nccmFixture();
  const prod = fixtureSnapshot('production', SHA_A, { [NCCM_DATASET_PATH]: JSON.stringify(nccm) });
  const remod = fixtureSnapshot('remodeling', SHA_B, { [NCCM_DATASET_PATH]: JSON.stringify(nccm) });
  const audit = await compareSources(prod, remod, { deployment: DEP });
  const stats = await extractStatistics(prod, remod);
  const qaProd = runQa(nccm, 'PRODUCTION_MAIN');
  const graph = await buildKnowledgeGraph({ audit, stats, qa: qaProd, production: prod, remodeling: remod });
  const nccmSha = prod.entries.get(NCCM_DATASET_PATH)!.sha;

  const worldEnt = makeEnt({
    id: 'nar:world:asthortera', kind: 'world', name: 'Asthortera',
    source_path: NCCM_DATASET_PATH, blob_sha: nccmSha, evidence_line: null, evidence_locator: 'planet',
    evidence_quote: 'planet.sovereign_states = 3',
  });
  const alphaEnt = makeEnt({
    id: 'nar:nation:alpha', kind: 'nation', name: 'Alpha',
    source_path: NCCM_DATASET_PATH, blob_sha: nccmSha, evidence_line: null, evidence_locator: 'countries[Alpha]',
    evidence_quote: 'Alpha: cohort=PROFILED_14, foundation_bac=1125, canon=C',
  });
  const evtEnt = makeEnt({
    id: 'nar:event:evt-foundation-alpha', kind: 'historical_event', name: 'Alpha sovereign foundation',
    source_path: NCCM_DATASET_PATH, blob_sha: nccmSha, evidence_line: null,
    evidence_locator: 'historical_foundations.ordered_core[Alpha].bac',
    evidence_quote: 'historical_foundations.ordered_core[Alpha].bac: 1125 BAC',
  });

  // Valid structured LOCATED_IN and PARTICIPATES_IN pass verifyCreativeEvidence with 0 violations
  const validLocated: NarrativeRelationship = {
    id: 'NREL-JSON-LOCATED-VALID',
    type: 'LOCATED_IN',
    source_id: alphaEnt.id,
    target_id: worldEnt.id,
    verification: 'VERIFIED_SOURCE_GROUNDED',
    causal_class: 'STRUCTURAL_CONSTRAINT',
    source_side: 'production',
    source_path: NCCM_DATASET_PATH,
    commit_sha: SHA_A,
    blob_sha: nccmSha,
    evidence_line: null,
    evidence_quote: `countries[Alpha] is a record of the planetary dataset ${NCCM_DATASET_PATH}`,
    rationale: 'Structured national membership in the planetary dataset.',
  };
  const validPart: NarrativeRelationship = {
    id: 'NREL-JSON-PART-VALID',
    type: 'PARTICIPATES_IN',
    source_id: alphaEnt.id,
    target_id: evtEnt.id,
    verification: 'VERIFIED_SOURCE_GROUNDED',
    causal_class: 'PARTICIPATION',
    source_side: 'production',
    source_path: NCCM_DATASET_PATH,
    commit_sha: SHA_A,
    blob_sha: nccmSha,
    evidence_line: null,
    evidence_quote: 'historical_foundations.ordered_core[Alpha].bac: Alpha sovereign foundation, 1125 BAC',
    rationale: 'Dated record of this nation in the dataset timeline.',
  };
  const okCheck = await verifyCreativeEvidence(
    { entities: [worldEnt, alphaEnt, evtEnt], relationships: [validLocated, validPart], audit_findings: [], opportunities: [], refactoring_plans: [], scenarios: [], seed_proposals: [] },
    { production: prod, remodeling: remod, graph, stats },
  );
  assert.deepEqual(okCheck.violations, []);

  // Reversed structured LOCATED_IN (Asthortera LOCATED_IN Alpha) and wrong pointer selector (countries[Beluftner] for Alpha) MUST fail
  const badReversed: NarrativeRelationship = { ...validLocated, id: 'NREL-JSON-REV', source_id: worldEnt.id, target_id: alphaEnt.id };
  const badWrongSelector: NarrativeRelationship = {
    ...validLocated,
    id: 'NREL-JSON-WRONG-SEL',
    evidence_quote: `countries[Beluftner] is a record of the planetary dataset ${NCCM_DATASET_PATH}`,
  };
  const badCheck = await verifyCreativeEvidence(
    { entities: [worldEnt, alphaEnt, evtEnt], relationships: [badReversed, badWrongSelector], audit_findings: [], opportunities: [], refactoring_plans: [], scenarios: [], seed_proposals: [] },
    { production: prod, remodeling: remod, graph, stats },
  );
  assert.ok(badCheck.violations.some((v) => v.code === 'UNSUPPORTED_VERIFIED_LINK' && v.where.includes('NREL-JSON-REV')));
  assert.ok(badCheck.violations.some((v) => v.code === 'UNSUPPORTED_VERIFIED_LINK' && v.where.includes('NREL-JSON-WRONG-SEL')));
});

// Fixture 9: Exclusive officeholder represented by two documented aliases (plus jurisdiction & temporal overlap guards)
test('D4-ACC-9: exclusive officeholder written under two documented aliases produces zero conflict; distinct holders with overlapping tenure do conflict', async () => {
  const world = await creativeWorld();
  const vitor = makeEnt({ id: 'nar:character:vitor-baythorne', kind: 'character', name: 'Vitor Baythorne', source_path: 'content/factions/henchoway.md' });
  const reg = buildEntityIdentityRegistry({
    entities: [...world.creative.entities, vitor],
    identityFacts: [
      catFact({
        entity_id: vitor.id,
        entity_label: vitor.name,
        predicate: 'entity_explicit_alias',
        val: 'Van Den Scuba',
        alias_scope: 'political_or_personal_alias',
        quote: 'Vitor Baythorne, also known as Van Den Scuba',
      }),
    ],
  });

  const h1 = catFact({
    entity_id: 'nar:faction:henchoway', entity_label: 'Henchoway', predicate: 'institutional_leadership_office',
    val: 'Vitor Baythorne', exclusivity: 'EXCLUSIVE_SINGLE_HOLDER', scope: 'office:political-architect',
    jurisdiction: 'henchoway_council', temporal_ref: 'Year 0',
    path: 'content/factions/henchoway.md', locator: 'content/factions/henchoway.md#L10',
  });
  const h2Alias = catFact({
    entity_id: 'nar:faction:henchoway', entity_label: 'Henchoway', predicate: 'institutional_leadership_office',
    val: 'Van Den Scuba', exclusivity: 'EXCLUSIVE_SINGLE_HOLDER', scope: 'office:political-architect',
    jurisdiction: 'henchoway_council', temporal_ref: 'Year 0',
    path: 'content/organizations/henchoway.md', locator: 'content/organizations/henchoway.md#L12',
  });

  // Same person via explicit documented alias -> COMPATIBLE_AGREEMENT & zero conflict findings
  assert.equal(compareComparableFacts(h1, h2Alias, { registry: reg }).outcome, 'COMPATIBLE_AGREEMENT');
  assert.equal(
    runContinuityIntegrityChecks({ facts: [h1, h2Alias], registry: reg, entities: world.creative.entities, relationships: [], stats: world.stats }).length,
    0,
  );

  // Different jurisdictions -> zero conflict even with distinct holders
  const diffJur = catFact({
    ...h1,
    value: { type: 'categorical', value: 'Elder Kael', exclusivity: 'EXCLUSIVE_SINGLE_HOLDER', polarity: 'AFFIRMED', jurisdiction: 'northern_chapter' },
    val: 'Elder Kael', exclusivity: 'EXCLUSIVE_SINGLE_HOLDER', jurisdiction: 'northern_chapter',
    path: 'content/organizations/henchoway.md', locator: 'content/organizations/henchoway.md#L20',
  });
  assert.equal(
    runContinuityIntegrityChecks({ facts: [h1, diffJur], registry: reg, entities: world.creative.entities, relationships: [], stats: world.stats }).length,
    0,
  );

  // Overlapping exact BAC intervals with distinct unaliased holders -> VERIFIED_CONTRADICTION
  const t1 = catFact({
    entity_id: 'nar:nation:stelpadland', entity_label: 'Stelpadland', predicate: 'institutional_leadership_office',
    val: 'Elder Maren', exclusivity: 'EXCLUSIVE_SINGLE_HOLDER', scope: 'office:high-scoutmaster',
    temporal_ref: '985–975 BAC', path: 'content/laws/a.md', locator: 'content/laws/a.md#L5',
  });
  const t2 = catFact({
    entity_id: 'nar:nation:stelpadland', entity_label: 'Stelpadland', predicate: 'institutional_leadership_office',
    val: 'Elder Kael', exclusivity: 'EXCLUSIVE_SINGLE_HOLDER', scope: 'office:high-scoutmaster',
    temporal_ref: '980–970 BAC', path: 'content/laws/b.md', locator: 'content/laws/b.md#L5',
  });
  const overlapFindings = runContinuityIntegrityChecks({ facts: [t1, t2], registry: reg, entities: world.creative.entities, relationships: [], stats: world.stats });
  assert.equal(overlapFindings.length, 1);
  assert.equal(overlapFindings[0]!.classification, 'VERIFIED_CONTRADICTION');
});

// Fixture 10: Historical exemption applied outside its valid period
test('D4-ACC-10: historical legal exemption does NOT broaden into CURRENT_CANON or suppress out-of-period rule contradictions', async () => {
  const world = await creativeWorld();
  const reg = buildEntityIdentityRegistry({ entities: world.creative.entities });

  const ruleAllowedCurrent = catFact({
    entity_id: 'nar:institution:asthortera-space-command', entity_label: 'ASC', predicate: 'law_applicability_rule',
    val: 'ALLOWED', polarity: 'AFFIRMED', jurisdiction: 'asthortera_orbital', scope: 'rule:orbital_levy',
    temporal_ref: 'CURRENT_CANON', path: 'content/laws/a.md', locator: 'content/laws/a.md#L10',
  });
  const ruleProhibitedCurrent = catFact({
    entity_id: 'nar:institution:asthortera-space-command', entity_label: 'ASC', predicate: 'law_applicability_rule',
    val: 'PROHIBITED', polarity: 'PROHIBITED', jurisdiction: 'asthortera_orbital', scope: 'rule:orbital_levy',
    temporal_ref: 'CURRENT_CANON', path: 'content/laws/b.md', locator: 'content/laws/b.md#L10',
  });
  const historicalExemption = catFact({
    entity_id: 'nar:institution:asthortera-space-command', entity_label: 'ASC', predicate: 'law_applicability_rule',
    val: 'EXEMPT', polarity: 'AFFIRMED', jurisdiction: 'asthortera_orbital', scope: 'rule:orbital_levy',
    exemption_target: 'nar:institution:asthortera-space-command',
    temporal_ref: '983 BAC', path: 'content/laws/exemption-983.md', locator: 'content/laws/exemption-983.md#L4',
  });

  // Historical 983 BAC exemption MUST NOT suppress a CURRENT_CANON conflict!
  const currentFindings = runContinuityIntegrityChecks({
    facts: [ruleAllowedCurrent, ruleProhibitedCurrent, historicalExemption],
    registry: reg, entities: world.creative.entities, relationships: [], stats: world.stats,
  });
  assert.equal(currentFindings.length, 1);
  assert.equal(currentFindings[0]!.category, 'INSTITUTIONAL_RULE_CONTRADICTION');
  assert.equal(currentFindings[0]!.classification, 'VERIFIED_CONTRADICTION');

  // Same historical exemption DOES suppress a conflict inside its actual 983 BAC valid period
  const ruleAllowed983 = { ...ruleAllowedCurrent, temporal_ref: '983 BAC' };
  const ruleProhibited983 = { ...ruleProhibitedCurrent, temporal_ref: '983 BAC' };
  const inPeriodFindings = runContinuityIntegrityChecks({
    facts: [ruleAllowed983, ruleProhibited983, historicalExemption],
    registry: reg, entities: world.creative.entities, relationships: [], stats: world.stats,
  });
  assert.equal(inPeriodFindings.length, 0);
});

// Fixture 11: Technology restriction and usage with different applicable versions or scope
test('D4-ACC-11: technology restriction vs usage preserves distinct versions, operating contexts, and applicability scopes without false contradictions', async () => {
  const world = await creativeWorld();
  const reg = buildEntityIdentityRegistry({ entities: world.creative.entities });

  const restrictionV1 = catFact({
    entity_id: 'nar:technology:quantum-memory-cloud', entity_label: 'Quantum Memory Cloud',
    predicate: 'technology_capability_rule', scope: 'tech:memory_override',
    val: 'prohibited in Mk-I civilian hardware', semantic_kind: 'TECHNOLOGY_CAPABILITY', polarity: 'PROHIBITED',
    version: 'Mk-I', operating_context: 'civilian_network',
    path: 'content/technologies/quantum-memory-cloud.md', locator: 'content/technologies/quantum-memory-cloud.md#L12',
  });
  const usageV2 = catFact({
    entity_id: 'nar:technology:quantum-memory-cloud', entity_label: 'Quantum Memory Cloud',
    predicate: 'technology_capability_rule', scope: 'tech:memory_override',
    val: 'enabled in Mk-II upgraded hardware', semantic_kind: 'TECHNOLOGY_USAGE', polarity: 'USED_OR_CLAIMED',
    version: 'Mk-II', operating_context: 'civilian_network',
    path: 'content/events/history-timeline.md', locator: 'content/events/history-timeline.md#L40',
  });
  const usageEmergencyContext = catFact({
    entity_id: 'nar:technology:quantum-memory-cloud', entity_label: 'Quantum Memory Cloud',
    predicate: 'technology_capability_rule', scope: 'tech:memory_override',
    val: 'activated under emergency quarantine override', semantic_kind: 'TECHNOLOGY_USAGE', polarity: 'USED_OR_CLAIMED',
    version: 'Mk-I', operating_context: 'emergency_override',
    path: 'content/events/history-timeline.md', locator: 'content/events/history-timeline.md#L45',
  });
  const usageMatchingV1 = catFact({
    entity_id: 'nar:technology:quantum-memory-cloud', entity_label: 'Quantum Memory Cloud',
    predicate: 'technology_capability_rule', scope: 'tech:memory_override',
    val: 'used on Mk-I civilian network', semantic_kind: 'TECHNOLOGY_USAGE', polarity: 'USED_OR_CLAIMED',
    version: 'Mk-I', operating_context: 'civilian_network',
    path: 'content/events/history-timeline.md', locator: 'content/events/history-timeline.md#L50',
  });

  // Different version (Mk-I vs Mk-II) -> INCOMPATIBLE_SCOPE, zero contradiction
  assert.equal(compareComparableFacts(restrictionV1, usageV2).outcome, 'INCOMPATIBLE_SCOPE');
  assert.equal(runContinuityIntegrityChecks({ facts: [restrictionV1, usageV2], registry: reg, entities: world.creative.entities, relationships: [], stats: world.stats }).length, 0);

  // Different operating context (civilian_network vs emergency_override) -> INCOMPATIBLE_SCOPE, zero contradiction
  assert.equal(compareComparableFacts(restrictionV1, usageEmergencyContext).outcome, 'INCOMPATIBLE_SCOPE');
  assert.equal(runContinuityIntegrityChecks({ facts: [restrictionV1, usageEmergencyContext], registry: reg, entities: world.creative.entities, relationships: [], stats: world.stats }).length, 0);

  // Compatible version + operating context -> genuine VERIFIED_CONTRADICTION
  assert.equal(compareComparableFacts(restrictionV1, usageMatchingV1).outcome, 'VERIFIED_CONTRADICTION');
  const genuine = runContinuityIntegrityChecks({ facts: [restrictionV1, usageMatchingV1], registry: reg, entities: world.creative.entities, relationships: [], stats: world.stats });
  assert.equal(genuine.length, 1);
  assert.equal(genuine[0]!.category, 'TECHNOLOGY_CAPABILITY_CONTRADICTION');
});

// Fixture 12: Previously valid source-backed relationship preserved after reclassification + unknown faction stays uncertain
test('D4-ACC-12: unknown content/factions doc stays uncertain non-nation and preserves valid source-backed relationships after reclassification', async () => {
  const nccm = nccmFixture();
  const prod = fixtureSnapshot('production', SHA_A, {
    [NCCM_DATASET_PATH]: JSON.stringify(nccm),
    'content/factions/alpha.md': '# Alpha\n\nCountry: Alpha.\n',
    // Newly introduced unknown document in content/factions/ (NOT in NCCM countries, no sovereign-state claim):
    'content/factions/horizon-syndicate.md': '# Horizon Syndicate\n\nA cross-border cooperative network operating across orbital corridors.\n',
    // Doctrinal overview of Alpha sharing display name "Alpha" (analogous to reltronland-eternal-civilization.md):
    'content/factions/alpha-eternal-civilization.md': '# Alpha: Eternal Civilization\n\nCanonical Scope & Precedence Note: Philosophical and doctrinal overview.\n',
    // Series document naming BOTH Alpha and Horizon Syndicate:
    'content/series/orbital-chronicle.md': '# Orbital Chronicle\n\nDelegates from Alpha and Horizon Syndicate met at the orbital exchange.\n',
  });
  const remod = fixtureSnapshot('remodeling', SHA_B, { [NCCM_DATASET_PATH]: JSON.stringify(nccm) });
  const audit = await compareSources(prod, remod, { deployment: DEP });
  const stats = await extractStatistics(prod, remod);
  const { entities, relationships } = await extractNarrativeKnowledge({ audit, stats, production: prod, remodeling: remod });

  // 1. Unknown content/factions document MUST NOT automatically become a sovereign nation
  const syndicate = entities.find((e) => e.source_path === 'content/factions/horizon-syndicate.md');
  assert.ok(syndicate);
  assert.equal(syndicate.kind, 'faction', 'Unknown content/factions doc must stay uncertain faction, not sovereign nation');
  assert.equal(syndicate.attributes.classification_uncertain, true);

  // 2. Valid source-backed APPEARS_IN relationship for Horizon Syndicate is preserved after non-nation classification
  const syndicateAppears = relationships.find(
    (r) => r.type === 'APPEARS_IN'
      && r.source_id === syndicate.id
      && r.target_id === 'nar:narrative_arc:orbital-chronicle'
      && r.verification === 'VERIFIED_SOURCE_GROUNDED',
  );
  assert.ok(syndicateAppears, 'Valid source-backed APPEARS_IN relationship must be preserved on reclassified faction entity');

  // 3. Doctrinal overview reclassified to principle does NOT duplicate APPEARS_IN while canonical nation preserves it
  const doctrinal = entities.find((e) => e.source_path === 'content/factions/alpha-eternal-civilization.md');
  assert.ok(doctrinal);
  assert.equal(doctrinal.kind, 'principle');
  assert.equal(
    relationships.some((r) => r.source_id === doctrinal.id && r.type === 'APPEARS_IN'),
    false,
    'Reclassified doctrinal overview should not emit duplicate nation APPEARS_IN edge',
  );
  const canonicalAlphaAppears = relationships.find(
    (r) => r.type === 'APPEARS_IN'
      && r.source_id === 'nar:nation:alpha'
      && r.target_id === 'nar:narrative_arc:orbital-chronicle'
      && r.verification === 'VERIFIED_SOURCE_GROUNDED',
  );
  assert.ok(canonicalAlphaAppears, 'Canonical sovereign nation preserves its valid source-backed APPEARS_IN relationship');
});
