/**
 * RS-AUTO-INTEGRITY-009 Phase D.5 — All 20 required deterministic regression scenarios for
 * finding lifecycle, stable issue_id vs evidence_revision, verified resolution vs coverage loss,
 * persisted coverage telemetry, verified baseline loading, staleness blocking, and trend tracking.
 *
 * Zero network I/O: all snapshots are deterministic in-memory Git object fixtures; temp baseline
 * directories are created under os.tmpdir() and cleaned up in finally blocks.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { offlineDeployment } from '../../src/adapters/deployment.ts';
import { fixtureSnapshot } from '../../src/adapters/fixture-snapshot.ts';
import { loadVerifiedBaselineFromDir } from '../../src/adapters/lifecycle-baseline.ts';
import {
  ArtifactManifestSchema,
  CreativeArtifactSchema,
  FindingLifecycleArtifactSchema,
} from '../../src/contracts/schemas.ts';
import type { CreativeArtifact } from '../../src/domain/creative.ts';
import { FINDING_LIFECYCLE_STATES } from '../../src/domain/lifecycle.ts';
import { compareSources } from '../../src/engine/comparator.ts';
import {
  CREATIVE_RULES_VERSION,
  buildCreativeIntelligenceArtifact,
  checkLifecycleBaselineStaleness,
  computeEvidenceRevision,
  computeFindingLifecycle,
  computeStableIssueId,
  verifyCreativeEvidence,
  type LifecycleSnapshotInput,
} from '../../src/engine/creative-intelligence/index.ts';
import { sha256Hex } from '../../src/engine/git-objects.ts';
import { buildKnowledgeGraph } from '../../src/engine/graph-builder.ts';
import { extractStatistics, NCCM_DATASET_PATH } from '../../src/engine/observations.ts';
import { runQa } from '../../src/engine/qa.ts';
import { verifyPublishEligibility } from '../../scripts/lib/source-freshness.ts';
import { RVD_FIXTURE, SHA_A, creativeSnapshots } from '../fixtures/creative-fixture.ts';
import { nccmFixture } from '../fixtures/nccm-fixture.ts';

const SHA_P1 = '1'.repeat(40);
const SHA_P2 = '2'.repeat(40);
const SHA_P3 = '3'.repeat(40);
const SHA_P4 = '4'.repeat(40);
const SHA_R1 = 'b'.repeat(40);
const SHA_S1 = '5'.repeat(40);
const SHA_S2 = '6'.repeat(40);
const SHA_S3 = '7'.repeat(40);

interface BuiltWorld {
  snapInput: LifecycleSnapshotInput;
  creative: CreativeArtifact;
  audit: Awaited<ReturnType<typeof compareSources>>;
  prod: ReturnType<typeof fixtureSnapshot>;
  draft: ReturnType<typeof fixtureSnapshot>;
  graph: Awaited<ReturnType<typeof buildKnowledgeGraph>>;
  stats: Awaited<ReturnType<typeof extractStatistics>>;
}

async function buildWorld(opts: {
  prodSha?: string;
  remodSha?: string;
  statsCommit?: string | null;
  nccmOverride?: ReturnType<typeof nccmFixture>;
  productionFiles?: Record<string, string | null>;
  remodelingFiles?: Record<string, string | null>;
  generatedAt?: string;
} = {}): Promise<BuiltWorld> {
  const prodSha = opts.prodSha ?? SHA_P1;
  const remodSha = opts.remodSha ?? SHA_R1;
  const generatedAt = opts.generatedAt ?? '2026-12-02T00:00:00Z';
  const base = creativeSnapshots();

  // Extract raw files from base fixture snapshots so we can cleanly add, overwrite, or delete paths
  const prodFiles: Record<string, string> = {};
  for (const [p, entry] of base.prod.entries) {
    if (entry.type === 'blob') prodFiles[p] = new TextDecoder().decode(await base.prod.readBlob(entry.sha));
  }
  const remodFiles: Record<string, string> = {};
  for (const [p, entry] of base.draft.entries) {
    if (entry.type === 'blob') remodFiles[p] = new TextDecoder().decode(await base.draft.readBlob(entry.sha));
  }

  const nccmObj = opts.nccmOverride ?? nccmFixture();
  prodFiles[NCCM_DATASET_PATH] = JSON.stringify(nccmObj);

  for (const [k, v] of Object.entries(opts.productionFiles ?? {})) {
    if (v === null) delete prodFiles[k];
    else prodFiles[k] = v;
  }
  for (const [k, v] of Object.entries(opts.remodelingFiles ?? {})) {
    if (v === null) delete remodFiles[k];
    else remodFiles[k] = v;
  }

  const prod = fixtureSnapshot('production', prodSha, prodFiles);
  const draft = fixtureSnapshot('remodeling', remodSha, remodFiles);
  const audit = await compareSources(prod, draft, { deployment: offlineDeployment('phase-d5-test'), generatedAt });
  const stats = await extractStatistics(prod, draft);
  const qaProd = runQa(nccmObj, 'PRODUCTION_MAIN');
  const qaRemod = runQa(JSON.parse(remodFiles[NCCM_DATASET_PATH]!), 'REMODELING_MAIN');
  const graph = await buildKnowledgeGraph({ audit, stats, qa: qaProd, production: prod, remodeling: draft });
  const creative = await buildCreativeIntelligenceArtifact({
    production: prod,
    remodeling: draft,
    audit,
    stats,
    qaProduction: qaProd,
    qaRemodeling: qaRemod,
    graph,
    generatedAt,
  });

  // Every built artifact must validate schema + evidence integrity
  CreativeArtifactSchema.parse(creative);
  const evCheck = await verifyCreativeEvidence(creative, { production: prod, remodeling: draft, graph, stats });
  assert.deepEqual(evCheck.violations, [], `Expected zero evidence violations, got: ${JSON.stringify(evCheck.violations)}`);

  return {
    snapInput: {
      statistics_commit: opts.statsCommit === undefined ? SHA_S1 : opts.statsCommit,
      creative,
      audit,
      manifest_sha256: null,
    },
    creative,
    audit,
    prod,
    draft,
    graph,
    stats,
  };
}

function alphaDocWithPop(popCell: string, extraPrefix = '', extraRows = ''): string {
  return [
    '---',
    'title: "Alpha"',
    '---',
    '',
    '# Alpha',
    '',
    extraPrefix,
    'Alpha borders Beluftner across the northern strait of the fixture world.',
    '',
    '## Year 0 Macro Overview',
    '',
    '| Metric | Value |',
    '|---|---|',
    `| Resident sentients | ${popCell} |`,
    '| Land area | 100 million km2 |',
    ...(extraRows ? [extraRows] : []),
    '',
  ].join('\n');
}

function writeArtifactBundle(
  dir: string,
  world: BuiltWorld,
  lifecycle?: ReturnType<typeof computeFindingLifecycle>,
): { manifest: Record<string, unknown>; buildInfo: Record<string, unknown> } {
  fs.mkdirSync(dir, { recursive: true });
  const creativeBytes = Buffer.from(JSON.stringify(world.creative, null, 2), 'utf8');
  const auditBytes = Buffer.from(JSON.stringify(world.audit, null, 2), 'utf8');
  fs.writeFileSync(path.join(dir, 'creative.json'), creativeBytes);
  fs.writeFileSync(path.join(dir, 'audit.json'), auditBytes);

  const files: Array<{ path: string; bytes: number; sha256: string }> = [
    { path: 'audit.json', bytes: auditBytes.byteLength, sha256: sha256Hex(auditBytes) },
    { path: 'creative.json', bytes: creativeBytes.byteLength, sha256: sha256Hex(creativeBytes) },
  ];
  if (lifecycle) {
    const lcBytes = Buffer.from(JSON.stringify(lifecycle, null, 2), 'utf8');
    fs.writeFileSync(path.join(dir, 'lifecycle.json'), lcBytes);
    files.push({ path: 'lifecycle.json', bytes: lcBytes.byteLength, sha256: sha256Hex(lcBytes) });
  }
  files.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));

  const manifest = {
    schema_version: 'reltroner-statistics-artifacts.v1' as const,
    mode: 'SOURCE_PINNED' as const,
    generated_at: world.audit.generated_at,
    rules_version: world.audit.rules_version,
    semantic_digest: world.audit.semantic_digest,
    sources: world.audit.sources,
    deployment: { status: world.audit.deployment.status, deployed_sha: world.audit.deployment.deployed_sha },
    github: { authenticated: true, requests: 0, cache_hits: 0, cache_misses: 0 },
    steps: [{ id: 'lifecycle', status: 'COMPLETED' as const, detail: 'fixture' }],
    files,
  };
  ArtifactManifestSchema.parse(manifest);
  fs.writeFileSync(path.join(dir, 'manifest.json'), JSON.stringify(manifest, null, 2), 'utf8');

  const buildInfo = {
    schema_version: 'reltroner-statistics-build.v1',
    statistics_commit: world.snapInput.statistics_commit ?? SHA_S1,
    statistics_tree_clean: true,
    semantic_digest: world.audit.semantic_digest,
    rules_version: world.audit.rules_version,
    sources: {
      production: world.audit.sources.production.commit_sha,
      remodeling: world.audit.sources.remodeling.commit_sha,
    },
    studio_deployment: world.audit.deployment.status,
    analysis_generated_at: world.audit.generated_at,
  };
  fs.writeFileSync(path.join(dir, 'build-info.json'), JSON.stringify(buildInfo, null, 2), 'utf8');
  return { manifest, buildInfo };
}

test('Phase D.5 Scenario 1: Same issue across unchanged snapshots -> PERSISTENT (UNCHANGED_SNAPSHOT)', async () => {
  const w1 = await buildWorld({
    prodSha: SHA_P1,
    productionFiles: { 'content/factions/alpha.md': alphaDocWithPop('710 billion') },
  });
  const w2 = await buildWorld({
    prodSha: SHA_P1,
    productionFiles: { 'content/factions/alpha.md': alphaDocWithPop('710 billion') },
  });

  assert.equal(w1.creative.rules_version, CREATIVE_RULES_VERSION);
  assert.equal(w1.creative.rules_version, '2.5.0');
  assert.ok(w1.creative.coverage, 'CreativeArtifact must persist coverage telemetry');
  assert.ok(w1.creative.coverage.inspected_document_paths.includes('production:content/factions/alpha.md'));

  const lc = computeFindingLifecycle({ current: w2.snapInput, baseline: w1.snapInput });
  FindingLifecycleArtifactSchema.parse(lc);

  assert.equal(lc.baseline_status, 'BASELINE_VERIFIED');
  assert.equal(lc.change_attribution.snapshot_unchanged, true);
  assert.equal(lc.summary.persistent_findings, w2.creative.audit_findings.length);
  assert.equal(lc.summary.new_findings, 0);
  assert.equal(lc.summary.changed_findings, 0);
  assert.equal(lc.summary.verified_resolutions, 0);
  assert.equal(lc.summary.coverage_loss_events, 0);

  const popConflict = w2.creative.audit_findings.find((f) => f.classification === 'VERIFIED_CONTRADICTION' && f.title.includes('population'));
  assert.ok(popConflict?.issue_id && popConflict?.evidence_revision);
  const tr = lc.transitions.find((t) => t.current_issue_id === popConflict.issue_id);
  assert.equal(tr?.state, 'PERSISTENT');
  assert.equal(tr?.transition_basis, 'UNCHANGED_SNAPSHOT');
  assert.equal(tr?.previous_evidence_revision, tr?.current_evidence_revision);
});

test('Phase D.5 Scenario 2: Newly introduced factual contradiction -> NEW (NEW_ISSUE_DETECTED)', async () => {
  const base = await buildWorld({
    prodSha: SHA_P1,
    productionFiles: { 'content/factions/alpha.md': alphaDocWithPop('600 billion') },
  });
  const curr = await buildWorld({
    prodSha: SHA_P2,
    productionFiles: { 'content/factions/alpha.md': alphaDocWithPop('710 billion') },
  });

  const lc = computeFindingLifecycle({ current: curr.snapInput, baseline: base.snapInput });
  FindingLifecycleArtifactSchema.parse(lc);

  const popConflict = curr.creative.audit_findings.find((f) => f.classification === 'VERIFIED_CONTRADICTION' && f.title.includes('population'));
  assert.ok(popConflict?.issue_id);
  const tr = lc.transitions.find((t) => t.current_issue_id === popConflict.issue_id);
  assert.equal(tr?.state, 'NEW');
  assert.equal(tr?.previous_issue_id, null);
  assert.equal(tr?.transition_basis, 'NEW_ISSUE_DETECTED');
  assert.equal(tr?.coverage_status, 'VERIFIED_COVERED');
  assert.equal(lc.summary.new_findings, 1);
  assert.equal(lc.summary.verified_semantic_contradictions_delta, 1);
  assert.equal(lc.change_attribution.production_source_changed, true);
  assert.equal(lc.change_attribution.creative_rules_changed, false);
});

test('Phase D.5 Scenario 3: Persistent contradiction after unrelated source changes -> PERSISTENT (UNRELATED_SOURCE_CHANGE)', async () => {
  const base = await buildWorld({
    prodSha: SHA_P1,
    productionFiles: { 'content/factions/alpha.md': alphaDocWithPop('710 billion') },
  });
  const curr = await buildWorld({
    prodSha: SHA_P2,
    productionFiles: {
      'content/factions/alpha.md': alphaDocWithPop('710 billion'),
      'content/factions/hargenbor.md': '---\ntitle: "Hargenbor"\n---\n\n# Hargenbor\n\nHargenbor is a sovereign maritime nation with updated port notes.\n',
    },
  });

  const lc = computeFindingLifecycle({ current: curr.snapInput, baseline: base.snapInput });
  FindingLifecycleArtifactSchema.parse(lc);

  const popConflict = curr.creative.audit_findings.find((f) => f.classification === 'VERIFIED_CONTRADICTION' && f.title.includes('population'));
  assert.ok(popConflict?.issue_id);
  const tr = lc.transitions.find((t) => t.current_issue_id === popConflict.issue_id);
  assert.equal(tr?.state, 'PERSISTENT');
  assert.equal(tr?.transition_basis, 'UNRELATED_SOURCE_CHANGE');
  assert.equal(tr?.previous_issue_id, popConflict.issue_id);
  assert.equal(tr?.previous_evidence_revision, tr?.current_evidence_revision);
});

test('Phase D.5 Scenario 4: Same issue with changed conflicting values -> CHANGED (same issue_id, new evidence_revision)', async () => {
  const base = await buildWorld({
    prodSha: SHA_P1,
    productionFiles: { 'content/factions/alpha.md': alphaDocWithPop('710 billion') },
  });
  const curr = await buildWorld({
    prodSha: SHA_P2,
    productionFiles: { 'content/factions/alpha.md': alphaDocWithPop('745 billion') },
  });

  const fBase = base.creative.audit_findings.find((f) => f.classification === 'VERIFIED_CONTRADICTION' && f.title.includes('population'));
  const fCurr = curr.creative.audit_findings.find((f) => f.classification === 'VERIFIED_CONTRADICTION' && f.title.includes('population'));
  assert.ok(fBase && fCurr);

  // Public NAF ID changes because the semantic key encodes the conflicting claim value,
  // while stable issue_id MUST remain identical and evidence_revision MUST advance!
  assert.notEqual(fBase.id, fCurr.id);
  assert.equal(fBase.issue_id, fCurr.issue_id);
  assert.notEqual(fBase.evidence_revision, fCurr.evidence_revision);

  const lc = computeFindingLifecycle({ current: curr.snapInput, baseline: base.snapInput });
  FindingLifecycleArtifactSchema.parse(lc);

  const tr = lc.transitions.find((t) => t.current_issue_id === fCurr.issue_id);
  assert.equal(tr?.state, 'CHANGED');
  assert.equal(tr?.transition_basis, 'CONFLICTING_VALUES_CHANGED');
  assert.equal(tr?.previous_issue_id, fBase.issue_id);
  assert.equal(tr?.previous_finding_id, fBase.id);
  assert.equal(tr?.current_finding_id, fCurr.id);
  assert.equal(lc.summary.changed_findings, 1);
  assert.equal(lc.summary.new_findings, 0);
  assert.equal(lc.summary.coverage_loss_events, 0);
});

test('Phase D.5 Scenario 5: Classification changes without losing issue lineage -> RECLASSIFIED (same issue_id, changed finding_id)', async () => {
  const base = await buildWorld({
    prodSha: SHA_P1,
    productionFiles: { 'content/factions/alpha.md': alphaDocWithPop('710 billion') },
  });
  const fBase = base.creative.audit_findings.find((f) => f.classification === 'VERIFIED_CONTRADICTION' && f.title.includes('population'));
  assert.ok(fBase?.issue_id);

  // Simulate the exact same underlying issue changing classification (e.g. POTENTIAL_INCONSISTENCY -> VERIFIED_CONTRADICTION)
  const reclassifiedFinding = {
    ...fBase,
    id: `NAF-${sha256Hex(`reclassified|${fBase.id}`).slice(0, 12).toUpperCase()}`,
    classification: 'POTENTIAL_INCONSISTENCY' as const,
    is_defect: false,
  };
  reclassifiedFinding.issue_id = computeStableIssueId(reclassifiedFinding);
  reclassifiedFinding.evidence_revision = computeEvidenceRevision(reclassifiedFinding);
  assert.equal(reclassifiedFinding.issue_id, fBase.issue_id, 'issue_id must remain invariant under classification changes');
  assert.notEqual(reclassifiedFinding.evidence_revision, fBase.evidence_revision);

  const prevCreative: CreativeArtifact = {
    ...base.creative,
    sources: { production_commit_sha: SHA_P1, remodeling_commit_sha: SHA_R1 },
    audit_findings: base.creative.audit_findings.map((f) => (f.id === fBase.id ? reclassifiedFinding : f)),
  };
  const curr = await buildWorld({
    prodSha: SHA_P2,
    productionFiles: { 'content/factions/alpha.md': alphaDocWithPop('710 billion') },
  });

  const lc = computeFindingLifecycle({
    current: curr.snapInput,
    baseline: { ...base.snapInput, creative: prevCreative },
  });
  FindingLifecycleArtifactSchema.parse(lc);

  const tr = lc.transitions.find((t) => t.current_issue_id === fBase.issue_id);
  assert.equal(tr?.state, 'RECLASSIFIED');
  assert.equal(tr?.previous_issue_id, fBase.issue_id);
  assert.equal(tr?.current_issue_id, fBase.issue_id);
  assert.equal(tr?.previous_classification, 'POTENTIAL_INCONSISTENCY');
  assert.equal(tr?.current_classification, 'VERIFIED_CONTRADICTION');
  assert.equal(tr?.transition_basis, 'CLASSIFICATION_CHANGED');
  assert.equal(lc.summary.reclassified_findings, 1);
  assert.equal(lc.summary.rule_driven_reclassifications, 0);
});

test('Phase D.5 Scenario 6: Verified correction with compatible re-evaluated claims -> RESOLVED_VERIFIED', async () => {
  const base = await buildWorld({
    prodSha: SHA_P1,
    productionFiles: { 'content/factions/alpha.md': alphaDocWithPop('710 billion') },
  });
  const curr = await buildWorld({
    prodSha: SHA_P2,
    productionFiles: { 'content/factions/alpha.md': alphaDocWithPop('600 billion') },
  });

  const fBase = base.creative.audit_findings.find((f) => f.classification === 'VERIFIED_CONTRADICTION' && f.title.includes('population'));
  assert.ok(fBase?.issue_id);

  // Current coverage telemetry MUST show the claim slot re-evaluated as COMPATIBLE across both paths
  const slot = curr.creative.coverage?.evaluated_claim_slots.find(
    (s) => s.entity_id === 'country:alpha' && s.predicate === 'national_population' && s.temporal_ref === 'Year 0',
  );
  assert.equal(slot?.status, 'COMPATIBLE');
  assert.ok(slot?.paths.includes('content/factions/alpha.md'));
  assert.ok(slot?.paths.includes(NCCM_DATASET_PATH));

  const lc = computeFindingLifecycle({ current: curr.snapInput, baseline: base.snapInput });
  FindingLifecycleArtifactSchema.parse(lc);

  const tr = lc.transitions.find((t) => t.previous_issue_id === fBase.issue_id);
  assert.equal(tr?.state, 'RESOLVED_VERIFIED');
  assert.equal(tr?.current_issue_id, null);
  assert.equal(tr?.transition_basis, 'SOURCE_CORRECTION_VERIFIED');
  assert.equal(tr?.coverage_status, 'VERIFIED_COVERED');
  assert.equal(lc.summary.verified_resolutions, 1);
  assert.equal(lc.summary.coverage_loss_events, 0);
  assert.ok(lc.verified_resolution_history.some((h) => h.issue_id === fBase.issue_id));
});

test('Phase D.5 Scenario 7: Missing source document without false resolution -> COVERAGE_LOST (SOURCE_DELETED)', async () => {
  const base = await buildWorld({
    prodSha: SHA_P1,
    productionFiles: { 'content/factions/alpha.md': alphaDocWithPop('710 billion') },
  });
  const curr = await buildWorld({
    prodSha: SHA_P2,
    productionFiles: { 'content/factions/alpha.md': null },
  });

  const fBase = base.creative.audit_findings.find((f) => f.classification === 'VERIFIED_CONTRADICTION' && f.title.includes('population'));
  assert.ok(fBase?.issue_id);

  const lc = computeFindingLifecycle({ current: curr.snapInput, baseline: base.snapInput });
  FindingLifecycleArtifactSchema.parse(lc);

  const tr = lc.transitions.find((t) => t.previous_issue_id === fBase.issue_id);
  assert.equal(tr?.state, 'COVERAGE_LOST');
  assert.equal(tr?.transition_basis, 'SOURCE_DELETED');
  assert.equal(tr?.coverage_status, 'COVERAGE_LOST');
  assert.equal(lc.summary.verified_resolutions, 0, 'Deleted source document MUST NOT produce RESOLVED_VERIFIED');
  assert.ok(lc.summary.coverage_loss_events >= 1);
  assert.equal(lc.verified_resolution_history.length, 0);
});

test('Phase D.5 Scenario 8: Unsupported source format introduced by an edit -> COVERAGE_LOST (UNSUPPORTED_SOURCE_FORMAT)', async () => {
  const base = await buildWorld({
    prodSha: SHA_P1,
    productionFiles: { 'content/factions/alpha.md': alphaDocWithPop('710 billion') },
  });
  const curr = await buildWorld({
    prodSha: SHA_P2,
    productionFiles: {
      'content/factions/alpha.md': [
        '---',
        'title: "Alpha"',
        '---',
        '',
        '# Alpha',
        '',
        'Alpha borders Beluftner across the northern strait and hosts an unquantified population described only in narrative prose.',
        '',
      ].join('\n'),
    },
  });

  const fBase = base.creative.audit_findings.find((f) => f.classification === 'VERIFIED_CONTRADICTION' && f.title.includes('population'));
  assert.ok(fBase?.issue_id);
  assert.ok(curr.creative.coverage?.inspected_document_paths.includes('production:content/factions/alpha.md'));

  const lc = computeFindingLifecycle({ current: curr.snapInput, baseline: base.snapInput });
  FindingLifecycleArtifactSchema.parse(lc);

  const tr = lc.transitions.find((t) => t.previous_issue_id === fBase.issue_id);
  assert.equal(tr?.state, 'COVERAGE_LOST');
  assert.equal(tr?.transition_basis, 'UNSUPPORTED_SOURCE_FORMAT');
  assert.equal(tr?.coverage_status, 'COVERAGE_LOST');
  assert.equal(lc.summary.verified_resolutions, 0, 'Rewriting claim into unsupported format MUST NOT mark RESOLVED_VERIFIED');
});

test('Phase D.5 Scenario 9: Extraction failure without false resolution -> COVERAGE_LOST (EXTRACTION_FAILURE)', async () => {
  const base = await buildWorld({
    prodSha: SHA_P1,
    productionFiles: { 'content/factions/alpha.md': alphaDocWithPop('710 billion') },
  });
  const curr = await buildWorld({
    prodSha: SHA_P2,
    productionFiles: { 'content/factions/alpha.md': alphaDocWithPop('MALFORMED_NUMBER_XYZ') },
  });

  const fBase = base.creative.audit_findings.find((f) => f.classification === 'VERIFIED_CONTRADICTION' && f.title.includes('population'));
  assert.ok(fBase?.issue_id);
  assert.ok(
    curr.creative.coverage?.extraction_failures.some(
      (fail) => fail.path === 'content/factions/alpha.md' && fail.predicate === 'national_population',
    ),
    'Malformed cell must be captured in persisted extraction_failures telemetry',
  );

  const lc = computeFindingLifecycle({ current: curr.snapInput, baseline: base.snapInput });
  FindingLifecycleArtifactSchema.parse(lc);

  const tr = lc.transitions.find((t) => t.previous_issue_id === fBase.issue_id);
  assert.equal(tr?.state, 'COVERAGE_LOST');
  assert.equal(tr?.transition_basis, 'EXTRACTION_FAILURE');
  assert.equal(tr?.coverage_status, 'COVERAGE_LOST');
  assert.equal(lc.summary.verified_resolutions, 0, 'Extraction failure MUST NOT mark RESOLVED_VERIFIED');
});

test('Phase D.5 Scenario 10: Document relocation with verified identity continuity -> DOCUMENT_RELOCATION_VERIFIED', async () => {
  const base = await buildWorld({
    prodSha: SHA_P1,
    productionFiles: { 'content/factions/alpha.md': alphaDocWithPop('710 billion') },
  });

  const relocatedNccm = nccmFixture();
  relocatedNccm.countries_14[0]!.source = 'content/factions/alpha-dossier.md';

  const curr = await buildWorld({
    prodSha: SHA_P2,
    nccmOverride: relocatedNccm,
    productionFiles: {
      'content/factions/alpha.md': null,
      'content/factions/alpha-dossier.md': alphaDocWithPop('710 billion'),
    },
  });

  const fBase = base.creative.audit_findings.find((f) => f.classification === 'VERIFIED_CONTRADICTION' && f.title.includes('population'));
  const fCurr = curr.creative.audit_findings.find((f) => f.classification === 'VERIFIED_CONTRADICTION' && f.title.includes('population'));
  assert.ok(fBase?.issue_id && fCurr?.issue_id);
  assert.notEqual(fBase.issue_id, fCurr.issue_id);

  const lc = computeFindingLifecycle({ current: curr.snapInput, baseline: base.snapInput });
  FindingLifecycleArtifactSchema.parse(lc);

  const tr = lc.transitions.find((t) => t.previous_issue_id === fBase.issue_id && t.current_issue_id === fCurr.issue_id);
  assert.ok(tr, 'Relocated issue must link previous_issue_id -> current_issue_id cleanly');
  assert.equal(tr.state, 'CHANGED');
  assert.equal(tr.transition_basis, 'DOCUMENT_RELOCATION_VERIFIED');
  assert.equal(tr.coverage_status, 'RELOCATED_COVERED');
  assert.equal(tr.lineage_relocated_from, 'content/factions/alpha.md');
  assert.equal(lc.summary.coverage_loss_events, 0, 'Verified relocation must preserve lineage instead of false COVERAGE_LOST');
});

test('Phase D.5 Scenario 11: Two distinct issues sharing entity and predicate remain distinct without collapsing', async () => {
  // Two distinct national_population contradictions on country:alpha:
  //  (a) Year 0 national_resident_sentients conflict between NCCM JSON and alpha.md
  //  (b) 600 BAC historical national_resident_sentients conflict between two claims in alpha.md (distinct temporal_ref)
  // Plus a second distinct scope (subset:urban) conflict!
  const alphaWithTwoPopConflicts = [
    '---',
    'title: "Alpha"',
    '---',
    '',
    '# Alpha',
    '',
    'Alpha borders Beluftner across the northern strait of the fixture world.',
    '',
    '## Year 0 Macro Overview',
    '',
    '| Metric | Value |',
    '|---|---|',
    '| Resident sentients | 710 billion |',
    '| Population (600 BAC) | 120 billion |',
    '| Population (600 BAC) | 185 billion |',
    '| Land area | 100 million km2 |',
    '',
  ].join('\n');

  const w1 = await buildWorld({
    prodSha: SHA_P1,
    productionFiles: { 'content/factions/alpha.md': alphaWithTwoPopConflicts },
  });

  const alphaPopConflicts = w1.creative.audit_findings.filter(
    (f) => f.classification === 'VERIFIED_CONTRADICTION'
      && f.passages.some((p) => p.claim_context?.entity_id === 'country:alpha' && p.claim_context?.predicate === 'national_population'),
  );
  assert.equal(alphaPopConflicts.length, 2, 'Expected two distinct population contradictions for country:alpha');
  assert.notEqual(
    alphaPopConflicts[0]!.issue_id,
    alphaPopConflicts[1]!.issue_id,
    'Two distinct issues sharing entity and predicate MUST NOT collapse to the same issue_id',
  );

  // Fix ONLY the Year 0 conflict while leaving the 600 BAC conflict unresolved -> one RESOLVED_VERIFIED, one PERSISTENT
  const alphaWithOnlyHistoricalConflict = alphaWithTwoPopConflicts.replace('| Resident sentients | 710 billion |', '| Resident sentients | 600 billion |');
  const w2 = await buildWorld({
    prodSha: SHA_P2,
    productionFiles: { 'content/factions/alpha.md': alphaWithOnlyHistoricalConflict },
  });

  const lc = computeFindingLifecycle({ current: w2.snapInput, baseline: w1.snapInput });
  FindingLifecycleArtifactSchema.parse(lc);

  const year0Issue = alphaPopConflicts.find((f) => f.passages.every((p) => p.claim_context?.temporal_ref === 'Year 0'))!;
  const histIssue = alphaPopConflicts.find((f) => f.passages.every((p) => p.claim_context?.temporal_ref === '600 BAC'))!;
  assert.equal(lc.transitions.find((t) => t.previous_issue_id === year0Issue.issue_id)?.state, 'RESOLVED_VERIFIED');
  assert.equal(lc.transitions.find((t) => t.current_issue_id === histIssue.issue_id)?.state, 'PERSISTENT');
});

test('Phase D.5 Scenario 12: Missing previous artifact -> valid BASELINE_UNAVAILABLE without fabricating history', async () => {
  const curr = await buildWorld({ prodSha: SHA_P1 });
  const missingDir = path.join(os.tmpdir(), `rs-d5-missing-${Date.now()}-${Math.random().toString(16).slice(2)}`);
  const loadRes = loadVerifiedBaselineFromDir(missingDir);
  assert.equal(loadRes.ok, false);

  const lc = computeFindingLifecycle({
    current: curr.snapInput,
    baseline: null,
    baseline_unavailable_reason: loadRes.reason,
  });
  FindingLifecycleArtifactSchema.parse(lc);

  assert.equal(lc.baseline_status, 'BASELINE_UNAVAILABLE');
  assert.equal(lc.baseline_snapshot, null);
  assert.equal(lc.reopening_history_status, 'HISTORY_UNAVAILABLE');
  assert.equal(lc.summary.baseline_unavailable_findings, curr.creative.audit_findings.length);
  assert.equal(lc.summary.new_findings, 0);
  assert.equal(lc.summary.verified_resolutions, 0);
  assert.ok(lc.transitions.every((t) => t.state === 'BASELINE_UNAVAILABLE' && t.transition_basis === 'BASELINE_MISSING_OR_INVALID'));
});

test('Phase D.5 Scenario 13: Malformed or checksum-invalid baseline -> rejected cleanly to BASELINE_UNAVAILABLE', async () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'rs-d5-corrupt-'));
  try {
    const world = await buildWorld({ prodSha: SHA_P1 });

    // 13a. Malformed manifest JSON
    const malformedDir = path.join(tmpRoot, 'malformed');
    fs.mkdirSync(malformedDir, { recursive: true });
    fs.writeFileSync(path.join(malformedDir, 'manifest.json'), '{ not valid json', 'utf8');
    const rMalformed = loadVerifiedBaselineFromDir(malformedDir);
    assert.equal(rMalformed.ok, false);
    assert.match(rMalformed.reason, /Malformed baseline manifest\.json/);

    // 13b. Tampered creative.json failing SHA-256 checksum verification against manifest.json
    const tamperedDir = path.join(tmpRoot, 'tampered');
    writeArtifactBundle(tamperedDir, world);
    const creativePath = path.join(tamperedDir, 'creative.json');
    fs.writeFileSync(creativePath, `${fs.readFileSync(creativePath, 'utf8')} `, 'utf8');
    const rTampered = loadVerifiedBaselineFromDir(tamperedDir);
    assert.equal(rTampered.ok, false);
    assert.match(rTampered.reason, /checksum mismatch/i);

    // 13c. Valid bundle loads cleanly with manifest_sha256 populated
    const validDir = path.join(tmpRoot, 'valid');
    writeArtifactBundle(validDir, world);
    const rValid = loadVerifiedBaselineFromDir(validDir);
    assert.equal(rValid.ok, true);
    assert.match(rValid.baseline.manifest_sha256 ?? '', /^[0-9a-f]{64}$/);
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test('Phase D.5 Scenario 14: Different creative rules versions separate engine changes from canon changes', async () => {
  const base = await buildWorld({
    prodSha: SHA_P1,
    productionFiles: { 'content/factions/alpha.md': alphaDocWithPop('710 billion') },
  });
  const fBase = base.creative.audit_findings.find((f) => f.classification === 'VERIFIED_CONTRADICTION' && f.title.includes('population'))!;

  // Same source SHAs (SHA_P1 / SHA_R1), different creative rules version (2.4.0 -> 2.5.0):
  //  - One finding disappears under rule version change (must be COVERAGE_LOST / RULE_BEHAVIOR_CHANGE, NOT RESOLVED_VERIFIED!)
  //  - Another finding reclassifies under rule version change (must increment rule_driven_reclassifications!)
  const otherBase = base.creative.audit_findings.find((f) => f.id !== fBase.id)!;
  const oldBaseCreative: CreativeArtifact = {
    ...base.creative,
    rules_version: '2.4.0',
  };
  const newCurrCreative: CreativeArtifact = {
    ...base.creative,
    rules_version: '2.5.0',
    audit_findings: base.creative.audit_findings
      .filter((f) => f.id !== fBase.id)
      .map((f) => (f.id === otherBase.id ? { ...f, classification: 'CREATIVE_REVIEW_CANDIDATE' as const, is_defect: false } : f)),
  };

  // Ensure otherBase had a different classification in oldBase so it genuinely reclassifies
  const oldWithDifferentCls: CreativeArtifact = {
    ...oldBaseCreative,
    audit_findings: oldBaseCreative.audit_findings.map((f) =>
      f.id === otherBase.id ? { ...f, classification: 'POTENTIAL_INCONSISTENCY' as const } : f,
    ),
  };

  const lc = computeFindingLifecycle({
    current: { ...base.snapInput, creative: newCurrCreative },
    baseline: { ...base.snapInput, creative: oldWithDifferentCls },
  });
  FindingLifecycleArtifactSchema.parse(lc);

  assert.equal(lc.change_attribution.creative_rules_changed, true);
  assert.equal(lc.change_attribution.production_source_changed, false);
  assert.equal(lc.change_attribution.remodeling_source_changed, false);

  const goneTr = lc.transitions.find((t) => t.previous_issue_id === fBase.issue_id);
  assert.equal(goneTr?.state, 'COVERAGE_LOST');
  assert.equal(goneTr?.transition_basis, 'RULE_BEHAVIOR_CHANGE');
  assert.equal(goneTr?.coverage_status, 'RULE_VERSION_CHANGED');
  assert.equal(lc.summary.verified_resolutions, 0, 'Rule version change with identical sources MUST NOT claim canon resolution');

  const reclsTr = lc.transitions.find((t) => t.current_issue_id === otherBase.issue_id);
  assert.equal(reclsTr?.state, 'RECLASSIFIED');
  assert.equal(reclsTr?.transition_basis, 'RULE_BEHAVIOR_CHANGE');
  assert.equal(lc.summary.rule_driven_reclassifications, 1);
});

test('Phase D.5 Scenario 15: Reopened issue when trustworthy verified resolution history exists -> REOPENED', async () => {
  // Snapshot 1: contradiction active
  const w1 = await buildWorld({
    prodSha: SHA_P1,
    productionFiles: { 'content/factions/alpha.md': alphaDocWithPop('710 billion') },
  });
  const f1 = w1.creative.audit_findings.find((f) => f.classification === 'VERIFIED_CONTRADICTION' && f.title.includes('population'))!;

  // Snapshot 2: contradiction verified resolved
  const w2 = await buildWorld({
    prodSha: SHA_P2,
    productionFiles: { 'content/factions/alpha.md': alphaDocWithPop('600 billion') },
  });
  const lc12 = computeFindingLifecycle({ current: w2.snapInput, baseline: w1.snapInput });
  assert.equal(lc12.summary.verified_resolutions, 1);
  assert.equal(lc12.verified_resolution_history.length, 1);

  // Snapshot 3: contradiction reintroduced -> verified history passed explicitly from lc12 -> REOPENED!
  const w3 = await buildWorld({
    prodSha: SHA_P3,
    productionFiles: { 'content/factions/alpha.md': alphaDocWithPop('720 billion') },
  });
  const lc23 = computeFindingLifecycle({
    current: w3.snapInput,
    baseline: { ...w2.snapInput, verified_resolution_history: lc12.verified_resolution_history },
  });
  FindingLifecycleArtifactSchema.parse(lc23);

  assert.equal(lc23.reopening_history_status, 'VERIFIED_HISTORY_AVAILABLE');
  const tr = lc23.transitions.find((t) => t.current_issue_id === f1.issue_id);
  assert.equal(tr?.state, 'REOPENED');
  assert.equal(tr?.reopening_status, 'VERIFIED_REOPENED');
  assert.equal(tr?.transition_basis, 'REOPENED_AFTER_VERIFIED_RESOLUTION');
  assert.equal(lc23.summary.reopened_issues, 1);
  assert.equal(lc23.summary.new_findings, 0);
  // Once reopened, it is removed from active verified_resolution_history until resolved again
  assert.equal(lc23.verified_resolution_history.some((h) => h.issue_id === f1.issue_id), false);
});

test('Phase D.5 Scenario 16: Unknown reopening status when historical evidence is unavailable -> NEW + UNKNOWN_NO_VERIFIED_HISTORY', async () => {
  const w2 = await buildWorld({
    prodSha: SHA_P2,
    productionFiles: { 'content/factions/alpha.md': alphaDocWithPop('600 billion') },
  });
  const w3 = await buildWorld({
    prodSha: SHA_P3,
    productionFiles: { 'content/factions/alpha.md': alphaDocWithPop('720 billion') },
  });

  // No verified_resolution_history supplied on w2 baseline: MUST NOT fabricate REOPENED!
  const lc = computeFindingLifecycle({ current: w3.snapInput, baseline: w2.snapInput });
  FindingLifecycleArtifactSchema.parse(lc);

  const f3 = w3.creative.audit_findings.find((f) => f.classification === 'VERIFIED_CONTRADICTION' && f.title.includes('population'))!;
  assert.equal(lc.reopening_history_status, 'HISTORY_UNAVAILABLE');
  const tr = lc.transitions.find((t) => t.current_issue_id === f3.issue_id);
  assert.equal(tr?.state, 'NEW');
  assert.equal(tr?.reopening_status, 'UNKNOWN_NO_VERIFIED_HISTORY');
  assert.equal(lc.summary.reopened_issues, 0);
});

test('Phase D.5 Scenario 17: Stable lifecycle identity under line-number and blob-SHA changes', async () => {
  const w1 = await buildWorld({
    prodSha: SHA_P1,
    productionFiles: { 'content/factions/alpha.md': alphaDocWithPop('710 billion', '') },
  });
  const w2 = await buildWorld({
    prodSha: SHA_P2,
    productionFiles: {
      'content/factions/alpha.md': alphaDocWithPop(
        '710 billion',
        'Line 1 editorial preface.\n\nLine 2 editorial preface.\n\nLine 3 editorial preface.\n\n',
      ),
    },
  });

  const f1 = w1.creative.audit_findings.find((f) => f.classification === 'VERIFIED_CONTRADICTION' && f.title.includes('population'))!;
  const f2 = w2.creative.audit_findings.find((f) => f.classification === 'VERIFIED_CONTRADICTION' && f.title.includes('population'))!;
  const p1 = f1.passages.find((p) => p.path === 'content/factions/alpha.md')!;
  const p2 = f2.passages.find((p) => p.path === 'content/factions/alpha.md')!;

  assert.notEqual(p1.line, p2.line, 'Line number must actually shift in the fixture');
  assert.notEqual(p1.blob_sha, p2.blob_sha, 'Blob SHA must actually change in the fixture');
  assert.equal(f1.id, f2.id);
  assert.equal(f1.issue_id, f2.issue_id);
  assert.equal(f1.evidence_revision, f2.evidence_revision);

  const lc = computeFindingLifecycle({ current: w2.snapInput, baseline: w1.snapInput });
  FindingLifecycleArtifactSchema.parse(lc);

  const tr = lc.transitions.find((t) => t.current_issue_id === f2.issue_id);
  assert.equal(tr?.state, 'PERSISTENT');
  assert.equal(tr?.previous_evidence_revision, tr?.current_evidence_revision);
});

test('Phase D.5 Scenario 18: Deterministic lifecycle output for identical current and baseline inputs', async () => {
  const base = await buildWorld({
    prodSha: SHA_P1,
    productionFiles: {
      'content/factions/alpha.md': alphaDocWithPop('710 billion'),
      'content/factions/reltronland-vs-depcutland.md': RVD_FIXTURE.replace('Reltronland (1125 BAC;', 'Reltronland (1130 BAC;'),
    },
  });
  const curr = await buildWorld({
    prodSha: SHA_P2,
    productionFiles: {
      'content/factions/alpha.md': alphaDocWithPop('600 billion'),
      'content/factions/reltronland-vs-depcutland.md': RVD_FIXTURE.replace('Reltronland (1125 BAC;', 'Reltronland (1140 BAC;'),
    },
  });

  const lcA = computeFindingLifecycle({ current: curr.snapInput, baseline: base.snapInput, generated_at: '2026-12-02T12:00:00Z' });
  const lcB = computeFindingLifecycle({ current: curr.snapInput, baseline: base.snapInput, generated_at: '2026-12-02T12:00:00Z' });

  assert.equal(lcA.semantic_digest, lcB.semantic_digest);
  assert.deepEqual(lcA, lcB);
  // Every one of the 8 supported lifecycle states is defined in domain contract
  assert.equal(FINDING_LIFECYCLE_STATES.length, 8);
});

test('Phase D.5 Scenario 19: Lifecycle baseline becoming stale before publication is blocked cleanly', async () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'rs-d5-stale-'));
  try {
    // Baseline B1 (live at candidate build start)
    const b1 = await buildWorld({ prodSha: SHA_P1, remodSha: SHA_R1, statsCommit: SHA_S1 });
    // Candidate C2 built on top of B1
    const c2 = await buildWorld({ prodSha: SHA_P2, remodSha: SHA_R1, statsCommit: SHA_S2 });
    const lc = computeFindingLifecycle({ current: c2.snapInput, baseline: b1.snapInput });
    FindingLifecycleArtifactSchema.parse(lc);

    // 19a. Pure staleness detector: live still equals B1 -> BASELINE_CURRENT
    const freshCheck = checkLifecycleBaselineStaleness(lc, {
      statistics_commit: SHA_S1,
      production_sha: SHA_P1,
      remodeling_sha: SHA_R1,
      rules_version: b1.audit.rules_version,
    });
    assert.equal(freshCheck.stale, false);
    assert.equal(freshCheck.status, 'BASELINE_CURRENT');

    // 19b. Live deployment advances to B3 (SHA_S3 / SHA_P4) BEFORE C2 publishes -> LIFECYCLE_BASELINE_STALE!
    const staleCheck = checkLifecycleBaselineStaleness(lc, {
      statistics_commit: SHA_S3,
      production_sha: SHA_P4,
      remodeling_sha: SHA_R1,
      rules_version: b1.audit.rules_version,
    });
    assert.equal(staleCheck.stale, true);
    assert.equal(staleCheck.status, 'LIFECYCLE_BASELINE_STALE');
    assert.deepEqual(staleCheck.changed_fields, ['statistics_commit', 'production_sha']);

    // 19c. Full verifyPublishEligibility gate blocks publication when live advanced past verified lifecycle baseline!
    const { manifest, buildInfo } = writeArtifactBundle(tmpRoot, c2, lc);
    const gateRes = await verifyPublishEligibility({
      siteUrl: 'https://statistics.reltroner.com',
      pagesProject: 'reltroner-statistics',
      expectedStatisticsSha: SHA_S2,
      buildInfo,
      manifest,
      artifactsDir: tmpRoot,
      client: {
        getCommit: async (_owner, repo) => ({
          sha: repo === 'reltroner-statistics' ? SHA_S2 : repo === 'reltroner-studio' ? SHA_P2 : SHA_R1,
          tree_sha: SHA_A,
          committed_at: '2026-12-02T00:00:00Z',
          headline: 'fixture',
        }),
      },
      fetchLiveIdentity: async () => ({
        ok: true,
        identity: {
          statistics_commit: SHA_S3,
          production_sha: SHA_P4,
          remodeling_sha: SHA_R1,
          rules_version: b1.audit.rules_version,
          semantic_digest: '9'.repeat(64),
        },
      }),
    });
    assert.equal(gateRes.eligible, false);
    assert.equal(gateRes.status, 'LIFECYCLE_BASELINE_STALE');
    assert.equal(gateRes.exit_code, 1);
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test('Phase D.5 Scenario 20: Valid current analysis remains publishable when optional lifecycle history is unavailable', async () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'rs-d5-pub-no-hist-'));
  try {
    const c2 = await buildWorld({ prodSha: SHA_P2, remodSha: SHA_R1, statsCommit: SHA_S2 });
    const lc = computeFindingLifecycle({
      current: c2.snapInput,
      baseline: null,
      baseline_unavailable_reason: 'Fresh CI runner has no prior verified release artifact.',
    });
    FindingLifecycleArtifactSchema.parse(lc);

    const { manifest, buildInfo } = writeArtifactBundle(tmpRoot, c2, lc);
    const gateRes = await verifyPublishEligibility({
      siteUrl: 'https://statistics.reltroner.com',
      pagesProject: 'reltroner-statistics',
      expectedStatisticsSha: SHA_S2,
      buildInfo,
      manifest,
      artifactsDir: tmpRoot,
      client: {
        getCommit: async (_owner, repo) => ({
          sha: repo === 'reltroner-statistics' ? SHA_S2 : repo === 'reltroner-studio' ? SHA_P2 : SHA_R1,
          tree_sha: SHA_A,
          committed_at: '2026-12-02T00:00:00Z',
          headline: 'fixture',
        }),
      },
      fetchLiveIdentity: async () => ({
        ok: true,
        identity: {
          statistics_commit: SHA_S1,
          production_sha: SHA_P1,
          remodeling_sha: SHA_R1,
          rules_version: c2.audit.rules_version,
          semantic_digest: '8'.repeat(64),
        },
      }),
    });
    assert.equal(gateRes.eligible, true);
    assert.equal(gateRes.status, 'ELIGIBLE_FOR_PUBLICATION');
    assert.equal(gateRes.exit_code, 0);
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});
