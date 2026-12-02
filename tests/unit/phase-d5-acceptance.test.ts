/**
 * RS-AUTO-INTEGRITY-009 Slice 10 (§5) — 15 focused deterministic acceptance scenarios for
 * Phase D.5 hardening and autonomous verified production baseline integration:
 *  - exact claim-pair resolution evidence (A/C compatible never resolves A/B unknown/unextractable)
 *  - collision-free same-doc-pair issue lineage
 *  - positive invariant re-evaluation (EXECUTED_PASS vs MISSING_OPERAND vs remodeling-only non-resolution)
 *  - strict baseline provenance, cross-file parity, and non-bypassable statistics_commit checks
 *  - non-ambiguous verified relocation continuity
 *  - autonomous verified deployment artifact retrieval (valid, expired, build-only exclusion, live drift)
 *  - unchanged-source no-op & rule-execution status telemetry
 *
 * Zero network I/O: uses deterministic in-memory fixtures and zipped artifact archives via fflate.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { zipSync } from 'fflate';
import { offlineDeployment } from '../../src/adapters/deployment.ts';
import { fixtureSnapshot } from '../../src/adapters/fixture-snapshot.ts';
import {
  loadVerifiedBaselineFromDir,
  type VerifiedBaselineProvenanceMetadata,
} from '../../src/adapters/lifecycle-baseline.ts';
import {
  ArtifactManifestSchema,
  CreativeArtifactSchema,
  FindingLifecycleArtifactSchema,
} from '../../src/contracts/schemas.ts';
import type { CreativeArtifact } from '../../src/domain/creative.ts';
import { compareSources } from '../../src/engine/comparator.ts';
import {
  buildCreativeIntelligenceArtifact,
  checkLifecycleBaselineStaleness,
  computeFindingLifecycle,
  verifyCreativeEvidence,
  type LifecycleSnapshotInput,
} from '../../src/engine/creative-intelligence/index.ts';
import { sha256Hex } from '../../src/engine/git-objects.ts';
import { buildKnowledgeGraph } from '../../src/engine/graph-builder.ts';
import { extractStatistics, NCCM_DATASET_PATH } from '../../src/engine/observations.ts';
import { runQa } from '../../src/engine/qa.ts';
import {
  retrieveVerifiedLiveBaseline,
  type ActionsArtifactSummary,
  type ActionsJobSummary,
  type ActionsRunSummary,
  type GitHubActionsArtifactReader,
} from '../../scripts/lib/live-baseline.ts';
import { checkSourceFreshness, verifyPublishEligibility } from '../../scripts/lib/source-freshness.ts';
import { SHA_A, creativeSnapshots } from '../fixtures/creative-fixture.ts';
import { nccmFixture } from '../fixtures/nccm-fixture.ts';

const SHA_P1 = '1'.repeat(40);
const SHA_P2 = '2'.repeat(40);
const SHA_P3 = '3'.repeat(40);
const SHA_R1 = 'b'.repeat(40);
const SHA_R2 = 'c'.repeat(40);
const SHA_S1 = '5'.repeat(40);
const SHA_S2 = '6'.repeat(40);
const SHA_S3 = '7'.repeat(40);

interface BuiltWorld {
  snapInput: LifecycleSnapshotInput;
  creative: CreativeArtifact;
  audit: Awaited<ReturnType<typeof compareSources>>;
}

async function buildWorld(opts: {
  prodSha?: string;
  remodSha?: string;
  statsCommit?: string | null;
  provenance?: LifecycleSnapshotInput['provenance'];
  nccmOverride?: ReturnType<typeof nccmFixture>;
  remodNccmOverride?: ReturnType<typeof nccmFixture>;
  productionFiles?: Record<string, string | null>;
  remodelingFiles?: Record<string, string | null>;
} = {}): Promise<BuiltWorld> {
  const prodSha = opts.prodSha ?? SHA_P1;
  const remodSha = opts.remodSha ?? SHA_R1;
  const generatedAt = '2026-12-02T00:00:00Z';
  const base = creativeSnapshots();

  const prodFiles: Record<string, string> = {};
  for (const [p, entry] of base.prod.entries) {
    if (entry.type === 'blob') prodFiles[p] = new TextDecoder().decode(await base.prod.readBlob(entry.sha));
  }
  const remodFiles: Record<string, string> = {};
  for (const [p, entry] of base.draft.entries) {
    if (entry.type === 'blob') remodFiles[p] = new TextDecoder().decode(await base.draft.readBlob(entry.sha));
  }

  const prodNccm = opts.nccmOverride ?? nccmFixture();
  const remodNccm = opts.remodNccmOverride ?? JSON.parse(remodFiles[NCCM_DATASET_PATH]!);
  prodFiles[NCCM_DATASET_PATH] = JSON.stringify(prodNccm);
  remodFiles[NCCM_DATASET_PATH] = JSON.stringify(remodNccm);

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
  const audit = await compareSources(prod, draft, { deployment: offlineDeployment('phase-d5-acc'), generatedAt });
  const stats = await extractStatistics(prod, draft);
  const qaProd = runQa(prodNccm, 'PRODUCTION_MAIN');
  const qaRemod = runQa(remodNccm, 'REMODELING_MAIN');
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

  CreativeArtifactSchema.parse(creative);
  const evCheck = await verifyCreativeEvidence(creative, { production: prod, remodeling: draft, graph, stats });
  assert.deepEqual(evCheck.violations, []);

  return {
    snapInput: {
      statistics_commit: opts.statsCommit === undefined ? SHA_S1 : opts.statsCommit,
      creative,
      audit,
      manifest_sha256: null,
      ...(opts.provenance ? { provenance: opts.provenance } : {}),
    },
    creative,
    audit,
  };
}

function makeArchiveAndFiles(
  world: BuiltWorld,
  lifecycle?: ReturnType<typeof computeFindingLifecycle>,
) {
  const enc = (s: string) => new TextEncoder().encode(s);
  const creativeBytes = enc(JSON.stringify(world.creative, null, 2));
  const auditBytes = enc(JSON.stringify(world.audit, null, 2));
  const files: Array<{ path: string; bytes: number; sha256: string }> = [
    { path: 'audit.json', bytes: auditBytes.byteLength, sha256: sha256Hex(Buffer.from(auditBytes)) },
    { path: 'creative.json', bytes: creativeBytes.byteLength, sha256: sha256Hex(Buffer.from(creativeBytes)) },
  ];
  const zipEntries: Record<string, Uint8Array> = {
    'artifacts/audit.json': auditBytes,
    'artifacts/creative.json': creativeBytes,
  };
  if (lifecycle) {
    const lcBytes = enc(JSON.stringify(lifecycle, null, 2));
    files.push({ path: 'lifecycle.json', bytes: lcBytes.byteLength, sha256: sha256Hex(Buffer.from(lcBytes)) });
    zipEntries['artifacts/lifecycle.json'] = lcBytes;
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
  const manifestBytes = enc(JSON.stringify(manifest, null, 2));
  zipEntries['artifacts/manifest.json'] = manifestBytes;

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
  const buildInfoBytes = enc(JSON.stringify(buildInfo, null, 2));
  zipEntries['dist/build-info.json'] = buildInfoBytes;

  return {
    manifest,
    manifestBytes,
    manifestSha: sha256Hex(Buffer.from(manifestBytes)),
    buildInfo,
    buildInfoBytes,
    zipBytes: zipSync(zipEntries),
    entries: zipEntries,
  };
}

function writeDirFromArchive(
  dir: string,
  bundle: ReturnType<typeof makeArchiveAndFiles>,
  provenance?: VerifiedBaselineProvenanceMetadata,
) {
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'manifest.json'), bundle.entries['artifacts/manifest.json']!);
  fs.writeFileSync(path.join(dir, 'creative.json'), bundle.entries['artifacts/creative.json']!);
  fs.writeFileSync(path.join(dir, 'audit.json'), bundle.entries['artifacts/audit.json']!);
  fs.writeFileSync(path.join(dir, 'build-info.json'), bundle.entries['dist/build-info.json']!);
  if (bundle.entries['artifacts/lifecycle.json']) {
    fs.writeFileSync(path.join(dir, 'lifecycle.json'), bundle.entries['artifacts/lifecycle.json']!);
  }
  if (provenance) {
    fs.writeFileSync(path.join(dir, 'baseline-provenance.json'), `${JSON.stringify(provenance, null, 2)}\n`, 'utf8');
  }
}

test('D5-ACC-1: Three-document fixture — compatible A/C pair CANNOT resolve unknown/unextractable A/B conflict', async () => {
  // Doc A = NCCM JSON (Alpha population = 600 billion)
  // Doc B = content/factions/alpha.md (originally conflicts: 710 billion; then becomes unknown: "TBD")
  // Doc C = content/reports/sentient-population-report.md (stays compatible with A: 600 billion)
  const reportC = [
    '---',
    'title: "Sentient Population Report"',
    '---',
    '',
    '# Sentient Population Report',
    '',
    '| Country | Resident sentients |',
    '|---|---|',
    '| Alpha | 600 billion |',
    '',
  ].join('\n');

  const alphaConflict = [
    '---',
    'title: "Alpha"',
    '---',
    '',
    '# Alpha',
    '',
    '## Year 0 Macro Overview',
    '',
    '| Metric | Value |',
    '|---|---|',
    '| Resident sentients | 710 billion |',
    '| Land area | 100 million km2 |',
    '',
  ].join('\n');

  const alphaUnknown = alphaConflict.replace('710 billion', 'TBD');

  const base = await buildWorld({
    prodSha: SHA_P1,
    productionFiles: {
      'content/factions/alpha.md': alphaConflict,
      'content/reports/sentient-population-report.md': reportC,
    },
  });
  const curr = await buildWorld({
    prodSha: SHA_P2,
    productionFiles: {
      'content/factions/alpha.md': alphaUnknown,
      'content/reports/sentient-population-report.md': reportC,
    },
  });

  // Confirm A/B conflict existed in base
  const abConflict = base.creative.audit_findings.find(
    (f) => f.classification === 'VERIFIED_CONTRADICTION'
      && f.passages.some((p) => p.path === NCCM_DATASET_PATH)
      && f.passages.some((p) => p.path === 'content/factions/alpha.md'),
  );
  assert.ok(abConflict?.issue_id, 'Expected A/B conflict between NCCM JSON and alpha.md');

  // Confirm A/C compatible pair exists in curr while A/B is INSUFFICIENT_EVIDENCE
  assert.ok(
    curr.creative.coverage?.evaluated_claim_pairs?.some(
      (p) => p.entity_id === 'country:alpha' && p.predicate === 'national_population' && p.outcome === 'INSUFFICIENT_EVIDENCE',
    ),
    'Exact A/B pair must record INSUFFICIENT_EVIDENCE when B becomes TBD/unknown',
  );

  const lc = computeFindingLifecycle({ current: curr.snapInput, baseline: base.snapInput });
  FindingLifecycleArtifactSchema.parse(lc);

  const abTr = lc.transitions.find((t) => t.previous_issue_id === abConflict.issue_id);
  assert.equal(abTr?.state, 'COVERAGE_LOST', 'Compatible A/C pair MUST NEVER mark unknown A/B conflict as RESOLVED_VERIFIED');
  assert.equal(abTr?.transition_basis, 'RE_EVALUATION_UNVERIFIED');
  assert.equal(lc.summary.verified_resolutions, 0);
});

test('D5-ACC-2: Multiple same-document-pair conflicts (same entity, predicate, scope, period) keep independent issue lineage without Map overwrites', async () => {
  const twoSameSlotConflicts = [
    '---',
    'title: "Alpha"',
    '---',
    '',
    '# Alpha',
    '',
    '## National Summary',
    '',
    '| Metric | Value |',
    '|---|---|',
    '| Resident sentients | 710 billion |',
    '| Land area | 100 million km2 |',
    '',
    '## Census Annex',
    '',
    '| Metric | Value |',
    '|---|---|',
    '| Population | 780 billion |',
    '',
  ].join('\n');

  const w1 = await buildWorld({
    prodSha: SHA_P1,
    productionFiles: { 'content/factions/alpha.md': twoSameSlotConflicts },
  });

  // Both NCCM vs Summary (710B) AND NCCM vs Annex (780B) share:
  // same docs (nccm.json + alpha.md), same entity (country:alpha), same predicate (national_population),
  // same scope (national_resident_sentients), same temporal_ref (Year 0)!
  const nccmAlphaConflicts = w1.creative.audit_findings.filter(
    (f) => f.classification === 'VERIFIED_CONTRADICTION'
      && f.passages.some((p) => p.path === NCCM_DATASET_PATH)
      && f.passages.some((p) => p.path === 'content/factions/alpha.md')
      && f.passages.every((p) => p.claim_context?.predicate === 'national_population' && p.claim_context?.temporal_ref === 'Year 0'),
  );
  assert.equal(nccmAlphaConflicts.length, 2, 'Expected both same-doc-pair Year 0 population conflicts');
  assert.notEqual(
    nccmAlphaConflicts[0]!.issue_id,
    nccmAlphaConflicts[1]!.issue_id,
    'Distinct structural slots in same Markdown doc MUST yield distinct issue_ids',
  );

  // Fix ONLY the Summary row (710 -> 600), keep Annex row conflicting (780 -> 790 CHANGED)
  const w2 = await buildWorld({
    prodSha: SHA_P2,
    productionFiles: {
      'content/factions/alpha.md': twoSameSlotConflicts
        .replace('710 billion', '600 billion')
        .replace('780 billion', '790 billion'),
    },
  });

  const lc = computeFindingLifecycle({ current: w2.snapInput, baseline: w1.snapInput });
  FindingLifecycleArtifactSchema.parse(lc);

  const summaryIssue = nccmAlphaConflicts.find((f) => f.title.includes('710'))!;
  const annexIssue = nccmAlphaConflicts.find((f) => f.title.includes('780'))!;

  assert.equal(
    lc.transitions.find((t) => t.previous_issue_id === summaryIssue.issue_id)?.state,
    'RESOLVED_VERIFIED',
  );
  const annexTr = lc.transitions.find((t) => t.previous_issue_id === annexIssue.issue_id);
  assert.equal(annexTr?.state, 'CHANGED');
  assert.equal(annexTr?.current_issue_id, annexIssue.issue_id);
});

test('D5-ACC-3: Single-record invariant positively re-evaluated as EXECUTED_PASS -> RESOLVED_VERIFIED', async () => {
  const brokenNccm = nccmFixture();
  brokenNccm.planet.population_billion = 9999; // Breaks QA-POPULATION-TOTAL
  const fixedNccm = nccmFixture(); // Restores QA-POPULATION-TOTAL -> PASS

  const base = await buildWorld({ prodSha: SHA_P1, nccmOverride: brokenNccm });
  const curr = await buildWorld({ prodSha: SHA_P2, nccmOverride: fixedNccm });

  const qaFinding = base.creative.audit_findings.find((f) => f.rule_id === 'qa-invariant:QA-POPULATION-TOTAL');
  assert.ok(qaFinding?.issue_id, 'Expected production QA-POPULATION-TOTAL finding');
  assert.equal(qaFinding.evidence_mode, 'SINGLE_RECORD_INVARIANT');

  const passRecord = curr.creative.coverage?.invariant_evaluations?.find(
    (inv) => inv.rule_id === 'qa-invariant:QA-POPULATION-TOTAL' && inv.side === 'production',
  );
  assert.equal(passRecord?.status, 'EXECUTED_PASS');

  const lc = computeFindingLifecycle({ current: curr.snapInput, baseline: base.snapInput });
  FindingLifecycleArtifactSchema.parse(lc);

  const tr = lc.transitions.find((t) => t.previous_issue_id === qaFinding.issue_id);
  assert.equal(tr?.state, 'RESOLVED_VERIFIED');
  assert.equal(tr?.transition_basis, 'SOURCE_CORRECTION_VERIFIED');
  assert.ok(tr?.supporting_evidence.some((e) => e.startsWith('invariant_evaluation_pass:')));
});

test('D5-ACC-4: Single-record invariant absent because operand coverage was lost (MISSING_OPERAND) -> COVERAGE_LOST', async () => {
  const brokenNccm = nccmFixture();
  brokenNccm.planet.population_billion = 9999; // QA-POPULATION-TOTAL fails

  const missingOperandNccm = nccmFixture();
  (missingOperandNccm.planet as Record<string, unknown>).population_billion = null; // QA-POPULATION-TOTAL becomes NOT_EVALUABLE -> MISSING_OPERAND!

  const base = await buildWorld({ prodSha: SHA_P1, nccmOverride: brokenNccm });
  const curr = await buildWorld({ prodSha: SHA_P2, nccmOverride: missingOperandNccm });

  const qaFinding = base.creative.audit_findings.find((f) => f.rule_id === 'qa-invariant:QA-POPULATION-TOTAL');
  assert.ok(qaFinding?.issue_id);

  const missingRec = curr.creative.coverage?.invariant_evaluations?.find(
    (inv) => inv.rule_id === 'qa-invariant:QA-POPULATION-TOTAL' && inv.side === 'production',
  );
  assert.equal(missingRec?.status, 'MISSING_OPERAND');

  const lc = computeFindingLifecycle({ current: curr.snapInput, baseline: base.snapInput });
  FindingLifecycleArtifactSchema.parse(lc);

  const tr = lc.transitions.find((t) => t.previous_issue_id === qaFinding.issue_id);
  assert.equal(tr?.state, 'COVERAGE_LOST', 'Missing operand on invariant MUST NOT emit RESOLVED_VERIFIED');
  assert.ok(tr?.supporting_evidence.some((e) => e.includes('MISSING_OPERAND')));
  assert.equal(lc.summary.verified_resolutions, 0);
});

test('D5-ACC-5: Remodeling-only change CANNOT resolve an unchanged production invariant', async () => {
  const brokenNccm = nccmFixture();
  brokenNccm.planet.population_billion = 9999;

  const base = await buildWorld({ prodSha: SHA_P1, remodSha: SHA_R1, nccmOverride: brokenNccm });
  const qaFinding = base.creative.audit_findings.find((f) => f.rule_id === 'qa-invariant:QA-POPULATION-TOTAL')!;
  assert.ok(qaFinding);

  // Only remodeling SHA changes (SHA_R1 -> SHA_R2); production SHA is UNCHANGED (SHA_P1)!
  // Even if the finding were absent from a synthetic current artifact, production did NOT change -> COVERAGE_LOST!
  const curr = await buildWorld({ prodSha: SHA_P1, remodSha: SHA_R2, nccmOverride: brokenNccm });
  const strippedCurrCreative: CreativeArtifact = {
    ...curr.creative,
    audit_findings: curr.creative.audit_findings.filter((f) => f.id !== qaFinding.id),
  };

  const lc = computeFindingLifecycle({
    current: { ...curr.snapInput, creative: strippedCurrCreative },
    baseline: base.snapInput,
  });
  FindingLifecycleArtifactSchema.parse(lc);

  const tr = lc.transitions.find((t) => t.previous_issue_id === qaFinding.issue_id);
  assert.equal(tr?.state, 'COVERAGE_LOST');
  assert.ok(tr?.supporting_evidence.some((e) => e.includes('side_source_unchanged: production')));
  assert.equal(lc.summary.verified_resolutions, 0);
});

test('D5-ACC-6: Missing Statistics baseline commit (null) CANNOT bypass live identity verification', async () => {
  const baseNoCommit = await buildWorld({ prodSha: SHA_P1, remodSha: SHA_R1, statsCommit: null });
  const curr = await buildWorld({ prodSha: SHA_P2, remodSha: SHA_R1, statsCommit: SHA_S2 });
  const lc = computeFindingLifecycle({ current: curr.snapInput, baseline: baseNoCommit.snapInput });
  FindingLifecycleArtifactSchema.parse(lc);

  assert.equal(lc.baseline_snapshot?.statistics_commit, null);

  const staleness = checkLifecycleBaselineStaleness(lc, {
    statistics_commit: SHA_S1,
    production_sha: SHA_P1,
    remodeling_sha: SHA_R1,
    rules_version: baseNoCommit.audit.rules_version,
  });
  assert.equal(staleness.stale, true, 'Missing statistics_commit must NEVER bypass live commit check');
  assert.equal(staleness.status, 'LIFECYCLE_BASELINE_STALE');
  assert.ok(staleness.changed_fields.includes('statistics_commit_missing'));
});

test('D5-ACC-7: Baseline lifecycle.json disagreeing with its creative/audit snapshot is rejected to BASELINE_UNAVAILABLE', async () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'rs-d5-acc7-'));
  try {
    const w1 = await buildWorld({ prodSha: SHA_P1, statsCommit: SHA_S1 });
    const w2 = await buildWorld({ prodSha: SHA_P2, statsCommit: SHA_S2 });
    // Compute lifecycle for w2, then embed it inside w1's bundle with valid manifest checksum -> cross-file parity MUST catch it!
    const mismatchedLc = computeFindingLifecycle({ current: w2.snapInput, baseline: null });
    const bundle = makeArchiveAndFiles(w1, mismatchedLc);
    writeDirFromArchive(tmpRoot, bundle);

    const loadRes = loadVerifiedBaselineFromDir(tmpRoot);
    assert.equal(loadRes.ok, false);
    assert.match(loadRes.reason, /lifecycle\.json current_snapshot disagrees/i);
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test('D5-ACC-8: Invalid or tampered artifact metadata (build-info / provenance) is rejected cleanly', async () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'rs-d5-acc8-'));
  try {
    const w1 = await buildWorld({ prodSha: SHA_P1, statsCommit: SHA_S1 });
    const bundle = makeArchiveAndFiles(w1);

    // 8a. Mismatched build-info.json source SHA
    const badBiDir = path.join(tmpRoot, 'bad-bi');
    writeDirFromArchive(badBiDir, bundle);
    const badBi = { ...bundle.buildInfo, sources: { production: SHA_P3, remodeling: SHA_R1 } };
    fs.writeFileSync(path.join(badBiDir, 'build-info.json'), JSON.stringify(badBi), 'utf8');
    const rBi = loadVerifiedBaselineFromDir(badBiDir);
    assert.equal(rBi.ok, false);
    assert.match(rBi.reason, /build-info\.json disagrees/i);

    // 8b. Tampered baseline-provenance.json manifest_sha256
    const badProvDir = path.join(tmpRoot, 'bad-prov');
    writeDirFromArchive(badProvDir, bundle, {
      schema_version: 'reltroner-baseline-provenance.v1',
      provenance: 'LIVE_PRODUCTION_DEPLOYED_BASELINE',
      live_site_url: 'https://statistics.reltroner.com',
      verified_deployment_run_id: 999,
      verified_deployment_job: 'Publish verified main SHA to Statistics custom domain',
      verified_artifact_id: 1234,
      verified_artifact_name: `site-${SHA_S1}`,
      statistics_commit: SHA_S1,
      production_sha: SHA_P1,
      remodeling_sha: SHA_R1,
      rules_version: w1.audit.rules_version,
      semantic_digest: w1.audit.semantic_digest,
      manifest_sha256: '0'.repeat(64), // Tampered!
    });
    const rProv = loadVerifiedBaselineFromDir(badProvDir, { requireProductionBaseline: true });
    assert.equal(rProv.ok, false);
    assert.match(rProv.reason, /provenance metadata disagrees/i);

    // 8c. Local-only artifact rejected when requireProductionBaseline is true, accepted honestly as LOCAL_ANALYSIS_BASELINE otherwise
    const localDir = path.join(tmpRoot, 'local-only');
    writeDirFromArchive(localDir, bundle);
    const rLocalStrict = loadVerifiedBaselineFromDir(localDir, { requireProductionBaseline: true });
    assert.equal(rLocalStrict.ok, false);
    assert.match(rLocalStrict.reason, /Production baseline required/i);
    const rLocalHonest = loadVerifiedBaselineFromDir(localDir);
    assert.equal(rLocalHonest.ok, true);
    assert.equal(rLocalHonest.baseline.provenance, 'LOCAL_ANALYSIS_BASELINE');
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test('D5-ACC-9: Ambiguous relocation candidates remain AMBIGUOUS_RELOCATION (never picks first candidate)', async () => {
  const alphaBad = [
    '---',
    'title: "Alpha"',
    '---',
    '',
    '# Alpha',
    '',
    '| Metric | Value |',
    '|---|---|',
    '| Resident sentients | 710 billion |',
    '',
  ].join('\n');

  const base = await buildWorld({
    prodSha: SHA_P1,
    productionFiles: { 'content/factions/alpha.md': alphaBad },
  });
  const baseConflict = base.creative.audit_findings.find(
    (f) => f.classification === 'VERIFIED_CONTRADICTION' && f.title.includes('population'),
  )!;
  assert.ok(baseConflict?.issue_id);

  // Build synthetic current snapshot where old path disappeared and TWO candidate paths match (entity, predicate, scope, period)
  // without unique canonical entity continuity!
  const currClean = await buildWorld({
    prodSha: SHA_P2,
    productionFiles: { 'content/factions/alpha.md': null },
  });
  const makeCand = (candPath: string, suffix: string) => ({
    ...baseConflict,
    id: `NAF-${sha256Hex(`ambig|${suffix}`).slice(0, 12).toUpperCase()}`,
    issue_id: `ISS-${sha256Hex(`ambig-iss|${suffix}`).slice(0, 12).toUpperCase()}`,
    passages: baseConflict.passages.map((p) => (p.path === 'content/factions/alpha.md' ? { ...p, path: candPath, locator: `${candPath}#L10` } : p)),
  });
  const cand1 = makeCand('content/factions/alpha-copy-a.md', 'a');
  const cand2 = makeCand('content/factions/alpha-copy-b.md', 'b');

  const currAmbigCreative: CreativeArtifact = {
    ...currClean.creative,
    coverage: currClean.creative.coverage
      ? {
        ...currClean.creative.coverage,
        inspected_document_paths: [
          ...currClean.creative.coverage.inspected_document_paths,
          'production:content/factions/alpha-copy-a.md',
          'production:content/factions/alpha-copy-b.md',
        ],
      }
      : undefined,
    audit_findings: [...currClean.creative.audit_findings, cand1, cand2],
  };

  const lc = computeFindingLifecycle({
    current: { ...currClean.snapInput, creative: currAmbigCreative },
    baseline: base.snapInput,
  });
  FindingLifecycleArtifactSchema.parse(lc);

  const oldTr = lc.transitions.find((t) => t.previous_issue_id === baseConflict.issue_id);
  assert.equal(oldTr?.state, 'COVERAGE_LOST');
  assert.equal(oldTr?.transition_basis, 'AMBIGUOUS_RELOCATION');
  assert.ok(oldTr?.supporting_evidence.some((e) => e.includes('alpha-copy-a.md') && e.includes('alpha-copy-b.md')));
  assert.equal(lc.transitions.find((t) => t.current_issue_id === cand1.issue_id)?.state, 'NEW');
  assert.equal(lc.transitions.find((t) => t.current_issue_id === cand2.issue_id)?.state, 'NEW');
});

test('D5-ACC-10: Verified relocation with canonical entity continuity preserves lineage cleanly', async () => {
  const alphaBad = '---\ntitle: "Alpha"\n---\n\n# Alpha\n\n| Metric | Value |\n|---|---|\n| Resident sentients | 710 billion |\n';
  const base = await buildWorld({
    prodSha: SHA_P1,
    productionFiles: { 'content/factions/alpha.md': alphaBad },
  });
  const relocatedNccm = nccmFixture();
  relocatedNccm.countries_14[0]!.source = 'content/factions/alpha-canon-relocated.md';
  const curr = await buildWorld({
    prodSha: SHA_P2,
    nccmOverride: relocatedNccm,
    productionFiles: {
      'content/factions/alpha.md': null,
      'content/factions/alpha-canon-relocated.md': alphaBad,
    },
  });

  // Verify canonical entity source_path moved cleanly
  assert.equal(base.creative.entities.find((e) => e.id === 'nar:nation:alpha')?.source_path, 'content/factions/alpha.md');
  assert.equal(curr.creative.entities.find((e) => e.id === 'nar:nation:alpha')?.source_path, 'content/factions/alpha-canon-relocated.md');

  const lc = computeFindingLifecycle({ current: curr.snapInput, baseline: base.snapInput });
  FindingLifecycleArtifactSchema.parse(lc);

  const tr = lc.transitions.find((t) => t.transition_basis === 'DOCUMENT_RELOCATION_VERIFIED');
  assert.ok(tr, 'Expected verified relocation transition');
  assert.equal(tr.coverage_status, 'RELOCATED_COVERED');
  assert.equal(tr.lineage_relocated_from, 'content/factions/alpha.md');
  assert.ok(tr.supporting_evidence.some((e) => e.includes('canonical_entity_continuity_verified')));
});

test('D5-ACC-11: Expired retained deployment artifact produces explicit BASELINE_EXPIRED without blocking build', async () => {
  const tmpOut = fs.mkdtempSync(path.join(os.tmpdir(), 'rs-d5-acc11-'));
  try {
    const w1 = await buildWorld({ prodSha: SHA_P1, statsCommit: SHA_S1 });
    const reader: GitHubActionsArtifactReader = {
      listMainRunsForSha: async (): Promise<ActionsRunSummary[]> => [{
        id: 1001,
        path: '.github/workflows/ci.yml',
        head_branch: 'main',
        head_sha: SHA_S1,
        status: 'completed',
        conclusion: 'success',
        created_at: '2026-11-01T00:00:00Z',
      }],
      listJobsForRun: async (): Promise<ActionsJobSummary[]> => [{
        id: 2001,
        name: 'Publish verified main SHA to Statistics custom domain',
        status: 'completed',
        conclusion: 'success',
      }],
      listArtifactsForRun: async (): Promise<ActionsArtifactSummary[]> => [{
        id: 3001,
        name: `site-${SHA_S1}`,
        expired: true,
        expires_at: '2026-11-15T00:00:00Z',
        size_in_bytes: 1000,
      }],
      downloadArtifactZip: async () => { throw new Error('Should not download expired artifact'); },
    };

    const res = await retrieveVerifiedLiveBaseline({
      siteUrl: 'https://statistics.reltroner.com',
      outDir: tmpOut,
      fetchLiveIdentity: async () => ({
        ok: true,
        identity: {
          statistics_commit: SHA_S1,
          production_sha: SHA_P1,
          remodeling_sha: SHA_R1,
          rules_version: w1.audit.rules_version,
          semantic_digest: w1.audit.semantic_digest,
        },
      }),
      actionsReader: reader,
    });

    assert.equal(res.status, 'BASELINE_EXPIRED');
    assert.equal(res.baseline_dir, null);
    assert.equal(res.expired_artifact?.artifact_id, 3001);
    assert.match(res.reason, /expired/i);
  } finally {
    fs.rmSync(tmpOut, { recursive: true, force: true });
  }
});

test('D5-ACC-12: Fresh runner ignores build-only runs and retrieves valid prior deployed baseline with LIVE_PRODUCTION_DEPLOYED_BASELINE provenance', async () => {
  const tmpOut = fs.mkdtempSync(path.join(os.tmpdir(), 'rs-d5-acc12-'));
  try {
    const w1 = await buildWorld({ prodSha: SHA_P1, statsCommit: SHA_S1 });
    const bundle = makeArchiveAndFiles(w1);

    const reader: GitHubActionsArtifactReader = {
      listMainRunsForSha: async (): Promise<ActionsRunSummary[]> => [
        // Newer build-only release run (Publish skipped!) -> MUST BE IGNORED!
        {
          id: 5002,
          path: '.github/workflows/release.yml',
          head_branch: 'main',
          head_sha: SHA_S1,
          status: 'completed',
          conclusion: 'success',
          created_at: '2026-12-02T10:00:00Z',
        },
        // Genuine deployed CI run -> MUST BE SELECTED!
        {
          id: 5001,
          path: '.github/workflows/ci.yml',
          head_branch: 'main',
          head_sha: SHA_S1,
          status: 'completed',
          conclusion: 'success',
          created_at: '2026-12-02T09:00:00Z',
        },
      ],
      listJobsForRun: async (runId): Promise<ActionsJobSummary[]> => (
        runId === 5002
          ? [{ id: 6002, name: 'Publish to Cloudflare Pages', status: 'completed', conclusion: 'skipped' }]
          : [{ id: 6001, name: 'Publish verified main SHA to Statistics custom domain', status: 'completed', conclusion: 'success' }]
      ),
      listArtifactsForRun: async (runId): Promise<ActionsArtifactSummary[]> => (
        runId === 5001
          ? [{ id: 7001, name: `site-${SHA_S1}`, expired: false, expires_at: '2026-12-16T09:00:00Z', size_in_bytes: bundle.zipBytes.byteLength }]
          : []
      ),
      downloadArtifactZip: async (artId) => {
        assert.equal(artId, 7001);
        return bundle.zipBytes;
      },
    };

    const res = await retrieveVerifiedLiveBaseline({
      siteUrl: 'https://statistics.reltroner.com',
      outDir: tmpOut,
      fetchLiveIdentity: async () => ({
        ok: true,
        identity: {
          statistics_commit: SHA_S1,
          production_sha: SHA_P1,
          remodeling_sha: SHA_R1,
          rules_version: w1.audit.rules_version,
          semantic_digest: w1.audit.semantic_digest,
        },
      }),
      actionsReader: reader,
    });

    assert.equal(res.status, 'BASELINE_RETRIEVED');
    assert.equal(res.baseline_dir, tmpOut);
    assert.equal(res.provenance?.provenance, 'LIVE_PRODUCTION_DEPLOYED_BASELINE');
    assert.equal(res.provenance?.verified_deployment_run_id, 5001);
    assert.equal(res.provenance?.verified_artifact_id, 7001);

    const loaded = loadVerifiedBaselineFromDir(tmpOut, { requireProductionBaseline: true });
    assert.equal(loaded.ok, true);
    assert.equal(loaded.baseline.provenance, 'LIVE_PRODUCTION_DEPLOYED_BASELINE');
    assert.equal(loaded.baseline.statistics_commit, SHA_S1);
  } finally {
    fs.rmSync(tmpOut, { recursive: true, force: true });
  }
});

test('D5-ACC-13: Live deployment advancing during candidate generation blocks publication, while current LIVE_PRODUCTION_DEPLOYED_BASELINE passes', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'rs-d5-acc13-'));
  try {
    const b1 = await buildWorld({ prodSha: SHA_P1, statsCommit: SHA_S1, provenance: 'LIVE_PRODUCTION_DEPLOYED_BASELINE' });
    const c2 = await buildWorld({ prodSha: SHA_P2, statsCommit: SHA_S2 });
    const lc = computeFindingLifecycle({ current: c2.snapInput, baseline: b1.snapInput });
    FindingLifecycleArtifactSchema.parse(lc);
    assert.equal(lc.baseline_provenance, 'LIVE_PRODUCTION_DEPLOYED_BASELINE');

    const bundle = makeArchiveAndFiles(c2, lc);
    writeDirFromArchive(tmpDir, bundle);

    const mockClient = {
      getCommit: async (_owner: string, repo: string) => ({
        sha: repo === 'reltroner-statistics' ? SHA_S2 : repo === 'reltroner-studio' ? SHA_P2 : SHA_R1,
        tree_sha: SHA_A,
        committed_at: '2026-12-02T00:00:00Z',
        headline: 'fixture',
      }),
    };

    // 13a. Live is still B1 -> ELIGIBLE_FOR_PUBLICATION!
    const okGate = await verifyPublishEligibility({
      siteUrl: 'https://statistics.reltroner.com',
      pagesProject: 'reltroner-statistics',
      expectedStatisticsSha: SHA_S2,
      buildInfo: bundle.buildInfo,
      manifest: bundle.manifest,
      artifactsDir: tmpDir,
      client: mockClient,
      fetchLiveIdentity: async () => ({
        ok: true,
        identity: {
          statistics_commit: SHA_S1,
          production_sha: SHA_P1,
          remodeling_sha: SHA_R1,
          rules_version: b1.audit.rules_version,
          semantic_digest: b1.audit.semantic_digest,
        },
      }),
    });
    assert.equal(okGate.eligible, true);
    assert.equal(okGate.status, 'ELIGIBLE_FOR_PUBLICATION');

    // 13b. Live advanced to SHA_S3 / SHA_P3 during candidate build -> LIFECYCLE_BASELINE_STALE!
    const staleGate = await verifyPublishEligibility({
      siteUrl: 'https://statistics.reltroner.com',
      pagesProject: 'reltroner-statistics',
      expectedStatisticsSha: SHA_S2,
      buildInfo: bundle.buildInfo,
      manifest: bundle.manifest,
      artifactsDir: tmpDir,
      client: mockClient,
      fetchLiveIdentity: async () => ({
        ok: true,
        identity: {
          statistics_commit: SHA_S3,
          production_sha: SHA_P3,
          remodeling_sha: SHA_R1,
          rules_version: b1.audit.rules_version,
          semantic_digest: '9'.repeat(64),
        },
      }),
    });
    assert.equal(staleGate.eligible, false);
    assert.equal(staleGate.status, 'LIFECYCLE_BASELINE_STALE');
    assert.equal(staleGate.exit_code, 1);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('D5-ACC-14: Unchanged source no-op remains intact AND rule execution telemetry distinguishes EXECUTED vs SKIPPED', async () => {
  // 14a. Gate 0 unchanged source no-op
  const w1 = await buildWorld({ prodSha: SHA_P1, remodSha: SHA_R1, statsCommit: SHA_S1 });
  const fresh = await checkSourceFreshness({
    siteUrl: 'https://statistics.reltroner.com',
    statisticsCommit: SHA_S1,
    client: {
      getCommit: async (_owner, repo) => ({
        sha: repo === 'reltroner-studio' ? SHA_P1 : SHA_R1,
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
        rules_version: w1.audit.rules_version,
        semantic_digest: w1.audit.semantic_digest,
      },
    }),
  });
  assert.equal(fresh.status, 'NO_OP_UNCHANGED');
  assert.equal(fresh.should_build, false);
  assert.equal(fresh.exit_code, 0);

  // 14b. Rule execution telemetry (§3.5): skipped rules (absent SDI report) are marked SKIPPED and excluded from rules_executed,
  // while executed rules with 0 extracted facts remain marked EXECUTED!
  const execs = w1.creative.coverage?.rule_executions ?? [];
  assert.ok(execs.length > 0);
  const sdiRule = execs.find((r) => r.rule_id === 'extractor:sdi-rankings-report');
  assert.equal(sdiRule?.status, 'SKIPPED');
  assert.equal(w1.creative.coverage?.rules_executed.includes('extractor:sdi-rankings-report'), false);
  const pairCompRule = execs.find((r) => r.rule_id === 'comparator:pairwise-fact-consistency');
  assert.equal(pairCompRule?.status, 'EXECUTED');
  assert.equal(w1.creative.coverage?.rules_executed.includes('comparator:pairwise-fact-consistency'), true);
});

test('D5-ACC-15: Unavailable optional history (BASELINE_UNAVAILABLE) never blocks valid analysis publication', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'rs-d5-acc15-'));
  try {
    const c2 = await buildWorld({ prodSha: SHA_P2, statsCommit: SHA_S2 });
    const lc = computeFindingLifecycle({
      current: c2.snapInput,
      baseline: null,
      baseline_unavailable_reason: 'Verified deployment artifact expired after 14-day CI retention.',
    });
    FindingLifecycleArtifactSchema.parse(lc);
    assert.equal(lc.baseline_status, 'BASELINE_UNAVAILABLE');
    assert.equal(lc.baseline_provenance, 'UNAVAILABLE');

    const bundle = makeArchiveAndFiles(c2, lc);
    writeDirFromArchive(tmpDir, bundle);

    const gateRes = await verifyPublishEligibility({
      siteUrl: 'https://statistics.reltroner.com',
      pagesProject: 'reltroner-statistics',
      expectedStatisticsSha: SHA_S2,
      buildInfo: bundle.buildInfo,
      manifest: bundle.manifest,
      artifactsDir: tmpDir,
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
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
