/**
 * RS-AUTO-INTEGRITY-009 Slice 10 (§16) — 20 deterministic Phase D.6 regression scenarios covering:
 *  - Diagnostic resilience, failure classification, credential sanitization, and last-known-good preservation
 *  - Workflow isolation (diagnostic failure uploads never authorize deployment)
 *  - Remediation evidence bundles, eligibility classification, freshness invalidation, bounded dependency impact
 *  - Strict write-back isolation (zero patch generation, zero source repository writes)
 *
 * Zero network I/O: uses deterministic in-memory fixtures and isolated temporary directories cleaned up in finally.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { promoteStagingArtifacts, readLastKnownGoodManifest, writePipelineDiagnosticReport } from '../../src/adapters/diagnostic-writer.ts';
import { offlineDeployment } from '../../src/adapters/deployment.ts';
import { fixtureSnapshot } from '../../src/adapters/fixture-snapshot.ts';
import {
  ArtifactManifestSchema,
  CreativeArtifactSchema,
  DiagnosticReportArtifactSchema,
  FindingLifecycleArtifactSchema,
  RemediationEvidenceArtifactSchema,
} from '../../src/contracts/schemas.ts';
import type { KnowledgeGraph } from '../../src/domain/graph.ts';
import { compareSources } from '../../src/engine/comparator.ts';
import { buildComposition } from '../../src/engine/composition.ts';
import {
  buildCreativeIntelligenceArtifact,
  buildRemediationEvidenceArtifact,
  computeFindingLifecycle,
  validateRemediationBundleFreshness,
  verifyCreativeEvidence,
  type LifecycleSnapshotInput,
} from '../../src/engine/creative-intelligence/index.ts';
import { buildDiagnosticReport, formatSanitizedErrorMessage, renderDiagnosticMarkdownSummary, sanitizeDiagnosticText } from '../../src/engine/diagnostics.ts';
import { sha256Hex } from '../../src/engine/git-objects.ts';
import { buildKnowledgeGraph } from '../../src/engine/graph-builder.ts';
import { extractStatistics, NCCM_DATASET_PATH } from '../../src/engine/observations.ts';
import { runQa } from '../../src/engine/qa.ts';
import { verifyPublishEligibility } from '../../scripts/lib/source-freshness.ts';
import { creativeSnapshots } from '../fixtures/creative-fixture.ts';
import { nccmFixture } from '../fixtures/nccm-fixture.ts';

const SHA_P1 = '1'.repeat(40);
const SHA_P2 = '2'.repeat(40);
const SHA_R1 = 'b'.repeat(40);
const SHA_S1 = '5'.repeat(40);
const ROOT = path.resolve(import.meta.dirname, '..', '..');

async function buildWorld(opts: {
  prodSha?: string;
  remodSha?: string;
  statsCommit?: string | null;
  nccmOverride?: ReturnType<typeof nccmFixture>;
  productionFiles?: Record<string, string | null>;
  remodelingFiles?: Record<string, string | null>;
} = {}) {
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
  const remodNccm = JSON.parse(remodFiles[NCCM_DATASET_PATH]!);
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
  const audit = await compareSources(prod, draft, { deployment: offlineDeployment('phase-d6'), generatedAt });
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

  const snapInput: LifecycleSnapshotInput = {
    statistics_commit: opts.statsCommit === undefined ? SHA_S1 : opts.statsCommit,
    creative,
    audit,
    manifest_sha256: null,
  };
  return { prod, draft, audit, stats, graph, creative, snapInput };
}

function makeTempDir(prefix: string): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

function hashDirectoryFiles(dir: string): Record<string, string> {
  const out: Record<string, string> = {};
  const walk = (cur: string, rel = '') => {
    for (const entry of fs.readdirSync(cur, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
      const full = path.join(cur, entry.name);
      const key = rel ? `${rel}/${entry.name}` : entry.name;
      if (entry.isDirectory()) walk(full, key);
      else out[key] = sha256Hex(fs.readFileSync(full));
    }
  };
  walk(dir);
  return out;
}

function fakeClient(heads: { statistics: string; production: string; remodeling: string }) {
  return {
    getCommit: async (_owner: string, repo: string) => {
      if (repo === 'reltroner-statistics') return { sha: heads.statistics, commit: { committer: { date: '2026-12-02T00:00:00Z' } } };
      if (repo === 'reltroner-studio') return { sha: heads.production, commit: { committer: { date: '2026-12-02T00:00:00Z' } } };
      return { sha: heads.remodeling, commit: { committer: { date: '2026-12-02T00:00:00Z' } } };
    },
  };
}

function makeManifestObj(world: Awaited<ReturnType<typeof buildWorld>>, files: Array<{ path: string; bytes: number; sha256: string }> = []) {
  return {
    schema_version: 'reltroner-statistics-artifacts.v1' as const,
    mode: 'SOURCE_PINNED' as const,
    generated_at: world.audit.generated_at,
    rules_version: world.audit.rules_version,
    semantic_digest: world.audit.semantic_digest,
    sources: world.audit.sources,
    deployment: { status: world.audit.deployment.status, deployed_sha: world.audit.deployment.deployed_sha },
    github: { authenticated: true, requests: 0, cache_hits: 0, cache_misses: 0 },
    steps: [{ id: 'ingest', status: 'COMPLETED' as const, detail: 'ok' }],
    files,
  };
}

// ------------------------------------------------------------------ 1. Invalid composition closure stops deployment
test('D6-1: invalid composition closure produces COMPOSITION_INVARIANT_VIOLATION and BLOCKED_FOR_PUBLICATION', async () => {
  const brokenNccm = nccmFixture();
  const c0 = brokenNccm.countries_14[0] as unknown as {
    spatial_3d_canon?: {
      surface_footprint_share_of_total_land_area?: Record<string, number>;
    };
  };
  c0.spatial_3d_canon = {
    surface_footprint_share_of_total_land_area: {
      natural_or_unbuilt_surface_pct: 60,
      developed_surface_pct: 50,
      aquatic_or_glaciated_surface_pct: 10,
    },
  };
  const prod = fixtureSnapshot('production', SHA_P1, { [NCCM_DATASET_PATH]: JSON.stringify(brokenNccm) });
  const draft = fixtureSnapshot('remodeling', SHA_R1, { [NCCM_DATASET_PATH]: JSON.stringify(nccmFixture()) });

  let caught: unknown = null;
  try {
    await buildComposition(prod, draft);
  } catch (err) {
    caught = err;
  }
  assert.ok(caught instanceof Error, 'Invalid composition closure (>100%) must throw');

  const report = buildDiagnosticReport({
    run_id: 'd6-test-1',
    generated_at: '2026-12-02T00:00:00Z',
    statistics_commit: SHA_S1,
    attempted_sources: { production_sha: SHA_P1, remodeling_sha: SHA_R1 },
    last_verified_sources: { production_sha: SHA_P1, remodeling_sha: SHA_R1, manifest_sha256: null, verified_at: null },
    failure_stage: 'composition',
    error: caught,
    local_artifacts_intact: true,
    local_manifest_sha256: null,
  });
  DiagnosticReportArtifactSchema.parse(report);
  assert.equal(report.status, 'DEGRADED_RUN_BLOCKED');
  assert.equal(report.failure_category, 'COMPOSITION_INVARIANT_VIOLATION');
  assert.equal(report.publication_eligibility, 'BLOCKED_FOR_PUBLICATION');
  assert.equal(report.last_known_good_preserved.production_deployment_untouched, true);
});

// ------------------------------------------------------------------ 2. Last-known-good artifacts remain byte-for-byte intact after failure
test('D6-2: last-known-good artifacts remain byte-for-byte intact after failed staging and isolated diagnostic write', async () => {
  const tmp = makeTempDir('rs-d6-lkg-');
  try {
    const world = await buildWorld();
    const artifactsDir = path.join(tmp, 'artifacts');
    const stagingDir = path.join(tmp, 'artifacts.staging');
    const diagnosticsDir = path.join(tmp, 'diagnostics');
    const distDir = path.join(tmp, 'dist');
    fs.mkdirSync(artifactsDir, { recursive: true });
    fs.mkdirSync(distDir, { recursive: true });

    const auditBytes = Buffer.from(`${JSON.stringify(world.audit, null, 2)}\n`, 'utf8');
    const creativeBytes = Buffer.from(`${JSON.stringify(world.creative, null, 2)}\n`, 'utf8');
    fs.writeFileSync(path.join(artifactsDir, 'audit.json'), auditBytes);
    fs.writeFileSync(path.join(artifactsDir, 'creative.json'), creativeBytes);

    const manifest = {
      schema_version: 'reltroner-statistics-artifacts.v1' as const,
      mode: 'SOURCE_PINNED' as const,
      generated_at: world.audit.generated_at,
      rules_version: world.audit.rules_version,
      semantic_digest: world.audit.semantic_digest,
      sources: world.audit.sources,
      deployment: { status: world.audit.deployment.status, deployed_sha: world.audit.deployment.deployed_sha },
      github: { authenticated: true, requests: 0, cache_hits: 0, cache_misses: 0 },
      steps: [{ id: 'ingest', status: 'COMPLETED' as const, detail: 'ok' }],
      files: [
        { path: 'audit.json', bytes: auditBytes.byteLength, sha256: sha256Hex(auditBytes) },
        { path: 'creative.json', bytes: creativeBytes.byteLength, sha256: sha256Hex(creativeBytes) },
      ],
    };
    ArtifactManifestSchema.parse(manifest);
    const manifestBytes = Buffer.from(`${JSON.stringify(manifest, null, 2)}\n`, 'utf8');
    fs.writeFileSync(path.join(artifactsDir, 'manifest.json'), manifestBytes);
    const expectedManifestSha = sha256Hex(manifestBytes);

    const beforeHashes = hashDirectoryFiles(artifactsDir);

    // Simulate failed staged write, cleanup of staging only, and isolated diagnostic write
    fs.mkdirSync(stagingDir, { recursive: true });
    fs.writeFileSync(path.join(stagingDir, 'corrupt.json'), '{not-json');
    fs.rmSync(stagingDir, { recursive: true, force: true });

    const lkg = readLastKnownGoodManifest(artifactsDir);
    assert.equal(lkg.local_artifacts_intact, true);
    assert.equal(lkg.manifest_sha256, expectedManifestSha);
    assert.equal(lkg.production_sha, SHA_P1);

    const report = buildDiagnosticReport({
      run_id: 'd6-test-2',
      generated_at: '2026-12-02T01:00:00Z',
      statistics_commit: SHA_S1,
      attempted_sources: { production_sha: SHA_P2, remodeling_sha: SHA_R1 },
      last_verified_sources: {
        production_sha: lkg.production_sha,
        remodeling_sha: lkg.remodeling_sha,
        manifest_sha256: lkg.manifest_sha256,
        verified_at: lkg.verified_at,
      },
      failure_stage: 'contracts',
      error: new Error('Contract violation in composition.json: surface vector closes to 100%'),
      local_artifacts_intact: lkg.local_artifacts_intact,
      local_manifest_sha256: lkg.manifest_sha256,
    });

    // Must refuse writing inside artifacts/ or dist/
    assert.throws(() => writePipelineDiagnosticReport({ diagnosticsDir: artifactsDir, artifactsDir, distDir, report }), /outside artifacts/);
    assert.throws(() => writePipelineDiagnosticReport({ diagnosticsDir: path.join(distDir, 'diag'), artifactsDir, distDir, report }), /outside dist/);

    const written = writePipelineDiagnosticReport({ diagnosticsDir, artifactsDir, distDir, report });
    assert.ok(fs.existsSync(written.jsonPath));
    assert.ok(fs.existsSync(written.markdownPath));
    assert.equal(fs.existsSync(stagingDir), false);

    // Byte-for-byte integrity of artifacts/ before and after failure
    const afterHashes = hashDirectoryFiles(artifactsDir);
    assert.deepEqual(afterHashes, beforeHashes);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

// ------------------------------------------------------------------ 3. Valid verified contradiction remains publishable
test('D6-3: valid verified contradiction remains schema-valid, evidence-verified, and publish-eligible', async () => {
  const world = await buildWorld({
    productionFiles: {
      'content/factions/alpha.md': [
        '# Republic of Alpha',
        '',
        '| Field | Value |',
        '|---|---|',
        '| Population | 250 billion |',
        '| Foundation Year | 1125 BAC |',
      ].join('\n'),
    },
  });

  const contradiction = world.creative.audit_findings.find((f) => f.classification === 'VERIFIED_CONTRADICTION');
  assert.ok(contradiction, 'Expected a real verified contradiction between Alpha prose (250B) and NCCM (120B)');

  const lifecycle = computeFindingLifecycle({
    current: world.snapInput,
    baseline: null,
    baseline_unavailable_reason: 'Initial run without prior live baseline',
    generated_at: world.audit.generated_at,
  });
  FindingLifecycleArtifactSchema.parse(lifecycle);

  const remediation = buildRemediationEvidenceArtifact({
    creative: world.creative,
    graph: world.graph,
    lifecycle,
    generated_at: world.audit.generated_at,
  });
  RemediationEvidenceArtifactSchema.parse(remediation);

  const elig = await verifyPublishEligibility({
    expectedStatisticsSha: SHA_S1,
    pagesProject: 'reltroner-statistics',
    siteUrl: 'https://statistics.reltroner.com',
    buildInfo: {
      schema_version: 'reltroner-statistics-build.v1',
      statistics_commit: SHA_S1,
      rules_version: world.audit.rules_version,
      semantic_digest: world.audit.semantic_digest,
      sources: { production: SHA_P1, remodeling: SHA_R1 },
    },
    manifest: makeManifestObj(world),
    allowRecoveryPublish: true,
    client: fakeClient({ statistics: SHA_S1, production: SHA_P1, remodeling: SHA_R1 }) as never,
    fetchLiveIdentity: async () => ({ ok: false, kind: 'LIVE_IDENTITY_UNAVAILABLE', error: 'bootstrap recovery test' }),
  });
  assert.equal(elig.eligible, true);
  assert.equal(elig.status, 'ELIGIBLE_FOR_PUBLICATION');
});

// ------------------------------------------------------------------ 4. Invalid source schema produces structured schema-valid diagnostic
test('D6-4: malformed required source JSON produces structured schema-valid MALFORMED_REQUIRED_DATA diagnostic', async () => {
  const prod = fixtureSnapshot('production', SHA_P1, { [NCCM_DATASET_PATH]: '{ "broken_json": ' });
  const draft = fixtureSnapshot('remodeling', SHA_R1, { [NCCM_DATASET_PATH]: JSON.stringify(nccmFixture()) });

  let caught: unknown = null;
  try {
    await extractStatistics(prod, draft);
  } catch (err) {
    caught = err;
  }
  assert.ok(caught instanceof Error, 'Malformed NCCM JSON must fail extraction');

  const report = buildDiagnosticReport({
    run_id: 'd6-test-4',
    generated_at: '2026-12-02T00:00:00Z',
    statistics_commit: SHA_S1,
    attempted_sources: { production_sha: SHA_P1, remodeling_sha: SHA_R1 },
    last_verified_sources: { production_sha: null, remodeling_sha: null, manifest_sha256: null, verified_at: null },
    failure_stage: 'observations',
    error: caught,
    local_artifacts_intact: false,
    local_manifest_sha256: null,
  });
  DiagnosticReportArtifactSchema.parse(report);
  assert.equal(report.failure_category, 'MALFORMED_REQUIRED_DATA');
  assert.equal(report.publication_eligibility, 'BLOCKED_FOR_PUBLICATION');
});

// ------------------------------------------------------------------ 5. Blob verification failure cannot produce fabricated evidence
test('D6-5: blob SHA-1 verification failure produces BLOB_INTEGRITY_MISMATCH with zero fabricated operands or locators', () => {
  const report = buildDiagnosticReport({
    run_id: 'd6-test-5',
    generated_at: '2026-12-02T00:00:00Z',
    statistics_commit: SHA_S1,
    attempted_sources: { production_sha: SHA_P1, remodeling_sha: SHA_R1 },
    last_verified_sources: { production_sha: null, remodeling_sha: null, manifest_sha256: null, verified_at: null },
    failure_stage: 'ingest',
    error: new Error('Git object blob sha mismatch: expected 111111111111, computed 222222222222'),
    local_artifacts_intact: false,
    local_manifest_sha256: null,
  });
  DiagnosticReportArtifactSchema.parse(report);
  assert.equal(report.failure_category, 'BLOB_INTEGRITY_MISMATCH');
  assert.deepEqual(report.verified_operands, []);
  assert.equal(report.evidence_locator, null);
  assert.equal(report.last_verified_sources.production_sha, null);
  assert.equal(report.publication_eligibility, 'BLOCKED_FOR_PUBLICATION');
});

// ------------------------------------------------------------------ 6. Evidence verification failure blocks ordinary publication
test('D6-6: creative evidence verification failure classifies as EVIDENCE_VERIFICATION_FAILURE and blocks publication', () => {
  const report = buildDiagnosticReport({
    run_id: 'd6-test-6',
    generated_at: '2026-12-02T00:00:00Z',
    statistics_commit: SHA_S1,
    attempted_sources: { production_sha: SHA_P1, remodeling_sha: SHA_R1 },
    last_verified_sources: { production_sha: SHA_P1, remodeling_sha: SHA_R1, manifest_sha256: null, verified_at: null },
    failure_stage: 'creative',
    error: new Error('Creative evidence integrity gate failed with 1 violation(s) [QUOTE_NOT_AT_LINE×1]: QUOTE_NOT_AT_LINE at finding NAF-000000000001 (content/factions/alpha.md:10)'),
    local_artifacts_intact: true,
    local_manifest_sha256: null,
  });
  DiagnosticReportArtifactSchema.parse(report);
  assert.equal(report.failure_category, 'EVIDENCE_VERIFICATION_FAILURE');
  assert.equal(report.applicable_rule, 'verifyCreativeEvidence');
  assert.equal(report.evidence_locator, 'content/factions/alpha.md');
  assert.equal(report.publication_eligibility, 'BLOCKED_FOR_PUBLICATION');
});

// ------------------------------------------------------------------ 7. Missing source fields remain null/unknown in diagnostic
test('D6-7: missing or invalid source SHAs remain strictly null in diagnostic report without fabrication', () => {
  const report = buildDiagnosticReport({
    run_id: 'd6-test-7',
    generated_at: '2026-12-02T00:00:00Z',
    statistics_commit: 'not-a-sha',
    attempted_sources: { production_sha: null, remodeling_sha: 'refs/heads/main' },
    last_verified_sources: { production_sha: null, remodeling_sha: null, manifest_sha256: null, verified_at: null },
    failure_stage: 'ingest',
    error: new Error('GitHub API HTTP 503 Service Unavailable'),
    local_artifacts_intact: false,
    local_manifest_sha256: null,
  });
  DiagnosticReportArtifactSchema.parse(report);
  assert.equal(report.statistics_commit, null);
  assert.equal(report.attempted_sources.production_sha, null);
  assert.equal(report.attempted_sources.remodeling_sha, null);
  assert.equal(report.last_verified_sources.production_sha, null);
  assert.equal(report.last_verified_sources.remodeling_sha, null);
  assert.equal(report.failure_category, 'SOURCE_UNAVAILABLE');
  const md = renderDiagnosticMarkdownSummary(report);
  assert.match(md, /Statistics commit:\*\* `unknown`/);
  assert.match(md, /production=`unavailable`/);
});

// ------------------------------------------------------------------ 8. Sanitized diagnostics exclude credentials
test('D6-8: diagnostic sanitizer strips Bearer/Basic headers, GitHub PATs, API tokens, URL credentials, and private keys', () => {
  // Construct explicitly synthetic fixtures at runtime so no static credential-like literal is committed.
  const syntheticBearer = ['synthetic', 'bearer', 'fixture', '987654'].join('_');
  const syntheticBasicAuth = Buffer.from(['fixture-user', 'fixture-pass'].join(':'), 'utf8').toString('base64');
  const syntheticGhToken = ['ghp', 'ab12'.repeat(9)].join('_');
  const syntheticGhPat = ['github', 'pat', '11fixture00', 'cd34'.repeat(6)].join('_');
  const syntheticCfToken = ['cf', 'fixture', 'token', 'abc123'].join('_');
  const syntheticUrlUser = ['fixture', 'user'].join('-');
  const syntheticUrlPass = ['fixture', 'pass'].join('-');
  const syntheticUrlAuth = `${syntheticUrlUser}:${syntheticUrlPass}`;
  const syntheticUrlWithCreds = ['https://', syntheticUrlAuth, '@example.invalid/repos/Reltroner/reltroner-studio'].join('');
  const syntheticPemBody = 'SYNTHETIC_PEM_FIXTURE_PAYLOAD_NOT_A_REAL_KEY';
  const syntheticPemBlock = [
    ['-----BEGIN', 'PRIVATE KEY-----'].join(' '),
    syntheticPemBody,
    ['-----END', 'PRIVATE KEY-----'].join(' '),
  ].join('\n');

  const rawSecretError = [
    `Request failed with Authorization: Bearer ${syntheticBearer}`,
    `Proxy-Authorization: Basic ${syntheticBasicAuth}`,
    syntheticGhToken,
    syntheticGhPat,
    ['CLOUDFLARE_API_TOKEN', syntheticCfToken].join('='),
    syntheticUrlWithCreds,
    syntheticPemBlock,
  ].join('\n');

  const sanitized = sanitizeDiagnosticText(rawSecretError);
  const report = buildDiagnosticReport({
    run_id: 'd6-test-8',
    generated_at: '2026-12-02T00:00:00Z',
    statistics_commit: SHA_S1,
    attempted_sources: { production_sha: null, remodeling_sha: null },
    last_verified_sources: { production_sha: null, remodeling_sha: null, manifest_sha256: null, verified_at: null },
    failure_stage: 'ingest',
    error: new Error(rawSecretError),
    local_artifacts_intact: false,
    local_manifest_sha256: null,
  });
  const serialized = `${JSON.stringify(report)}\n${renderDiagnosticMarkdownSummary(report)}\n${sanitized}`;

  for (const leaked of [
    syntheticBearer,
    syntheticBasicAuth,
    syntheticGhToken,
    syntheticGhPat,
    syntheticCfToken,
    syntheticUrlAuth,
    syntheticUrlPass,
    syntheticPemBody,
  ]) {
    assert.equal(serialized.includes(leaked), false, `Diagnostic output must NEVER leak synthetic fixture token (len=${leaked.length})`);
  }
  assert.match(serialized, /\[REDACTED/);
  assert.equal(sanitized.includes('Authorization: [REDACTED]'), true, 'Authorization Bearer header must be redacted');
  assert.equal(sanitized.includes('Proxy-Authorization: [REDACTED]'), true, 'Proxy-Authorization Basic header must be redacted');
  assert.equal(sanitized.includes('[REDACTED_GITHUB_TOKEN]'), true, 'GitHub classic token must be redacted');
  assert.equal(sanitized.includes('[REDACTED_GITHUB_PAT]'), true, 'GitHub fine-grained PAT must be redacted');
  assert.equal(sanitized.includes('CLOUDFLARE_API_TOKEN=[REDACTED]'), true, 'API token env assignment must be redacted');
  assert.equal(sanitized.includes('https://[REDACTED]@example.invalid/repos/Reltroner/reltroner-studio'), true, 'URL Basic Auth userinfo must be redacted');
  assert.equal(sanitized.includes('[REDACTED_PRIVATE_KEY]'), true, 'Private key PEM block must be redacted');
});

// ------------------------------------------------------------------ 9. Diagnostic upload cannot authorize deployment
test('D6-9: CI and release workflows isolate failure diagnostic uploads and never allow failed runs to authorize deployment', () => {
  const ciYml = fs.readFileSync(path.join(ROOT, '.github', 'workflows', 'ci.yml'), 'utf8');
  const releaseYml = fs.readFileSync(path.join(ROOT, '.github', 'workflows', 'release.yml'), 'utf8');

  // Neither workflow may mask integrity gate failures via continue-on-error: true
  assert.equal(/continue-on-error:\s*true/.test(ciYml), false, 'ci.yml must not mask gate failures with continue-on-error: true');
  assert.equal(/continue-on-error:\s*true/.test(releaseYml), false, 'release.yml must not mask gate failures with continue-on-error: true');

  // Both workflows upload diagnostic-failure-report strictly on failure() from diagnostics/ only
  for (const [name, yml] of [['ci.yml', ciYml], ['release.yml', releaseYml]] as const) {
    assert.match(yml, /if:\s*failure\(\)\s*\n\s*uses:\s*actions\/upload-artifact@v4\s*\n\s*with:\s*\n\s*name:\s*diagnostic-failure-report-\$\{\{\s*github\.run_id\s*\}\}\s*\n\s*path:\s*diagnostics\//, `${name} must upload isolated diagnostics/ strictly under if: failure()`);
  }

  // Publish jobs depend strictly on successful site/build jobs and download only deploy-ready site/release artifacts
  assert.match(ciYml, /publish_statistics:[\s\S]*?needs:\s*\[site\][\s\S]*?name:\s*site-\$\{\{\s*github\.sha\s*\}\}/);
  assert.match(releaseYml, /publish:[\s\S]*?needs:\s*build[\s\S]*?name:\s*analysis-release-\$\{\{\s*github\.run_id\s*\}\}/);
  assert.equal(/download-artifact[\s\S]*?diagnostic-failure-report/.test(ciYml), false);
  assert.equal(/download-artifact[\s\S]*?diagnostic-failure-report/.test(releaseYml), false);
});

// ------------------------------------------------------------------ 10. Unavailable baseline remains a nonfatal history limitation
test('D6-10: BASELINE_UNAVAILABLE remains a nonfatal history limitation and does not block remediation artifact or valid publication', async () => {
  const world = await buildWorld();
  const lifecycle = computeFindingLifecycle({
    current: world.snapInput,
    baseline: null,
    baseline_unavailable_reason: 'Live deployment artifact expired past retention window',
    generated_at: world.audit.generated_at,
  });
  assert.equal(lifecycle.baseline_status, 'BASELINE_UNAVAILABLE');
  FindingLifecycleArtifactSchema.parse(lifecycle);

  const remediation = buildRemediationEvidenceArtifact({
    creative: world.creative,
    graph: world.graph,
    lifecycle,
    generated_at: world.audit.generated_at,
  });
  RemediationEvidenceArtifactSchema.parse(remediation);
  assert.equal(remediation.bundles.length, world.creative.audit_findings.filter((f) => !f.synthetic).length);

  const tmp = makeTempDir('rs-d6-unavail-');
  try {
    const lcBytes = Buffer.from(`${JSON.stringify(lifecycle, null, 2)}\n`, 'utf8');
    fs.writeFileSync(path.join(tmp, 'lifecycle.json'), lcBytes);
    const elig = await verifyPublishEligibility({
      expectedStatisticsSha: SHA_S1,
      pagesProject: 'reltroner-statistics',
      siteUrl: 'https://statistics.reltroner.com',
      buildInfo: {
        schema_version: 'reltroner-statistics-build.v1',
        statistics_commit: SHA_S1,
        rules_version: world.audit.rules_version,
        semantic_digest: world.audit.semantic_digest,
        sources: { production: SHA_P1, remodeling: SHA_R1 },
      },
      manifest: makeManifestObj(world, [{ path: 'lifecycle.json', bytes: lcBytes.byteLength, sha256: sha256Hex(lcBytes) }]),
      artifactsDir: tmp,
      client: fakeClient({ statistics: SHA_S1, production: SHA_P1, remodeling: SHA_R1 }) as never,
      fetchLiveIdentity: async () => ({
        ok: true,
        identity: {
          statistics_commit: '4'.repeat(40),
          production_sha: SHA_P1,
          remodeling_sha: SHA_R1,
          rules_version: world.audit.rules_version,
          semantic_digest: world.audit.semantic_digest,
        },
      }),
    });
    assert.equal(elig.eligible, true);
    assert.equal(elig.status, 'ELIGIBLE_FOR_PUBLICATION');
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

// ------------------------------------------------------------------ 11. Stale publication candidate remains blocked
test('D6-11: stale publication candidate remains blocked and classifies as STALE_PUBLICATION_CANDIDATE', async () => {
  const world = await buildWorld();
  const elig = await verifyPublishEligibility({
    expectedStatisticsSha: SHA_S1,
    pagesProject: 'reltroner-statistics',
    siteUrl: 'https://statistics.reltroner.com',
    buildInfo: {
      schema_version: 'reltroner-statistics-build.v1',
      statistics_commit: SHA_S1,
      rules_version: world.audit.rules_version,
      semantic_digest: world.audit.semantic_digest,
      sources: { production: SHA_P1, remodeling: SHA_R1 },
    },
    manifest: makeManifestObj(world),
    allowRecoveryPublish: true,
    client: fakeClient({ statistics: SHA_S1, production: SHA_P2, remodeling: SHA_R1 }) as never,
    fetchLiveIdentity: async () => ({ ok: false, kind: 'LIVE_IDENTITY_UNAVAILABLE', error: 'unused' }),
  });
  assert.equal(elig.eligible, false);
  assert.equal(elig.status, 'STALE_SOURCE_PAIR_BLOCKED');

  const report = buildDiagnosticReport({
    run_id: 'd6-test-11',
    generated_at: '2026-12-02T00:00:00Z',
    statistics_commit: SHA_S1,
    attempted_sources: { production_sha: SHA_P1, remodeling_sha: SHA_R1 },
    last_verified_sources: { production_sha: SHA_P1, remodeling_sha: SHA_R1, manifest_sha256: null, verified_at: null },
    failure_stage: 'publish_eligibility',
    error: new Error(`${elig.status}: ${elig.reason}`),
    local_artifacts_intact: true,
    local_manifest_sha256: null,
  });
  DiagnosticReportArtifactSchema.parse(report);
  assert.equal(report.failure_category, 'STALE_PUBLICATION_CANDIDATE');
  assert.equal(report.publication_eligibility, 'BLOCKED_FOR_PUBLICATION');
});

function makeAutogeneratedAncestryFixture(depeisitDerived: string | null): {
  nccmOverride: ReturnType<typeof nccmFixture>;
  productionFiles: Record<string, string>;
} {
  const nccm = nccmFixture();
  nccm.schema_version = 'NCCM-V6.5';
  nccm.canon_ratification = { ...nccm.canon_ratification, status: 'C' };
  const alpha = nccm.countries_14[0] as unknown as Record<string, unknown>;
  alpha.ancestry_primary_pct = {
    depeisit: 60,
    cistheta: 20,
    cosmeilian: 10,
    native: 5,
    phantomkind: 3,
    other: 2,
  };
  const depCell = depeisitDerived === null ? '**Unassigned (not zero)**' : `**${depeisitDerived}**`;
  const md = [
    '# Republic of Alpha',
    '',
    '<!-- BEGIN NCCM_V6_5_CANON_C_AUTOGENERATED -->',
    '## NCCM V6.5 — Ratified Year 0 National Data (C)',
    '',
    '| Canonical Year 0 indicator | Value |',
    '|---|---:|',
    '| Resident sentients | **600 billion** |',
    '| Land area | **100 million km²** |',
    '',
    '### Exclusive primary ancestry, six categories (C)',
    '',
    '| Ancestry class | National resident share | Derived residents (billions) |',
    '|---|---:|---:|',
    `| Depeisit | **60%** | ${depCell} |`,
    '| Cistheta | **20%** | **120.000** |',
    '| Cosmeilian | **10%** | **60.000** |',
    '| Native Asthorteran | **5%** | **30.000** |',
    '| Phantomkind / Spiritual Hybrid | **3%** | **18.000** |',
    '| Other | **2%** | **12.000** |',
    '| **Total primary residents** | **100%** | **600.000** |',
    '<!-- END NCCM_V6_5_CANON_C_AUTOGENERATED -->',
  ].join('\n');
  return { nccmOverride: nccm, productionFiles: { 'content/factions/alpha.md': md } };
}

// ------------------------------------------------------------------ 12. Deterministic derived-value discrepancy produces eligible evidence bundle
test('D6-12: deterministic source-defined generated-data discrepancy produces DETERMINISTIC_GENERATED_DATA_DISCREPANCY bundle without patch generation', async () => {
  const fx = makeAutogeneratedAncestryFixture('350.000');

  const world = await buildWorld(fx);
  const remediation = buildRemediationEvidenceArtifact({
    creative: world.creative,
    graph: world.graph,
    lifecycle: null,
    generated_at: world.audit.generated_at,
  });
  RemediationEvidenceArtifactSchema.parse(remediation);

  const bundle = remediation.bundles.find((b) => b.applicable_rule.startsWith('profile-ancestry-derived:'));
  assert.ok(bundle, 'Expected remediation bundle for profile-ancestry-derived discrepancy');
  assert.equal(bundle.eligibility, 'DETERMINISTIC_GENERATED_DATA_DISCREPANCY');
  assert.equal(bundle.deterministic_candidate, true);
  assert.equal(bundle.requires_creator_decision, false);
  assert.equal(bundle.patch_generated, false);
  assert.equal(bundle.source_write_performed, false);
  assert.equal(bundle.auto_remediation_authorized, false);
  assert.ok(bundle.source_locators.length >= 2);
  assert.ok(bundle.required_post_correction_verification.length >= 1);
  assert.ok(remediation.summary.deterministic_generated_data_discrepancies >= 1);
});

// ------------------------------------------------------------------ 13. Conflicting authoritative canon claims require creator decision
test('D6-13: conflicting authoritative canon claims classify as CREATOR_DECISION_REQUIRED, never deterministic auto-fix', async () => {
  const world = await buildWorld({
    productionFiles: {
      'content/factions/alpha.md': [
        '# Republic of Alpha',
        '',
        '| Field | Value |',
        '|---|---|',
        '| Population | 250 billion |',
        '| Foundation Year | 1125 BAC |',
      ].join('\n'),
    },
  });
  const remediation = buildRemediationEvidenceArtifact({
    creative: world.creative,
    graph: world.graph,
    lifecycle: null,
    generated_at: world.audit.generated_at,
  });
  RemediationEvidenceArtifactSchema.parse(remediation);

  const popBundle = remediation.bundles.find((b) => b.classification === 'VERIFIED_CONTRADICTION');
  assert.ok(popBundle, 'Expected verified canon contradiction bundle');
  assert.equal(popBundle.eligibility, 'CREATOR_DECISION_REQUIRED');
  assert.equal(popBundle.deterministic_candidate, false);
  assert.equal(popBundle.requires_creator_decision, true);
  assert.equal(popBundle.patch_generated, false);
  assert.ok(remediation.summary.creator_decisions_required >= 1);
});

// ------------------------------------------------------------------ 14. Intentional ambiguity is not a correction candidate
test('D6-14: intentional narrative ambiguity and unreliable narration classify as INTENTIONAL_NARRATIVE_AMBIGUITY', async () => {
  const world = await buildWorld();
  const remediation = buildRemediationEvidenceArtifact({
    creative: world.creative,
    graph: world.graph,
    lifecycle: null,
    generated_at: world.audit.generated_at,
  });
  RemediationEvidenceArtifactSchema.parse(remediation);

  const ambBundles = remediation.bundles.filter(
    (b) => b.classification === 'INTENTIONAL_AMBIGUITY' || b.classification === 'UNRELIABLE_NARRATOR_POSSIBILITY',
  );
  assert.ok(ambBundles.length >= 1, 'Expected at least one intentional ambiguity or unreliable narrator bundle');
  for (const b of ambBundles) {
    assert.equal(b.eligibility, 'INTENTIONAL_NARRATIVE_AMBIGUITY');
    assert.equal(b.deterministic_candidate, false);
    assert.equal(b.requires_creator_decision, false);
  }
});

// ------------------------------------------------------------------ 15. Remodeling proposal divergence is not silently promoted
test('D6-15: remodeling proposal divergence classifies as REMODELING_PROPOSAL_DIVERGENCE and is never promoted as production canon', async () => {
  const world = await buildWorld({
    remodelingFiles: {
      'content/factions/alpha.md': [
        '# Republic of Alpha',
        '',
        'Remodeling proposal expands Alpha orbital charter and revises diplomatic posture.',
        '',
        '| Field | Value |',
        '|---|---|',
        '| Population | 135 billion |',
        '| Foundation Year | 1125 BAC |',
      ].join('\n'),
    },
  });
  const remediation = buildRemediationEvidenceArtifact({
    creative: world.creative,
    graph: world.graph,
    lifecycle: null,
    generated_at: world.audit.generated_at,
  });
  RemediationEvidenceArtifactSchema.parse(remediation);

  const remodBundle = remediation.bundles.find((b) => b.category === 'DRAFT_PRODUCTION_DIVERGENCE');
  assert.ok(remodBundle, 'Expected DRAFT_PRODUCTION_DIVERGENCE bundle');
  assert.equal(remodBundle.eligibility, 'REMODELING_PROPOSAL_DIVERGENCE');
  assert.equal(remodBundle.authority_classification, 'REMODELING_PROPOSAL');
  assert.equal(remodBundle.deterministic_candidate, false);
  assert.equal(remodBundle.requires_creator_decision, true);
});

// ------------------------------------------------------------------ 16. Coverage-lost issue is not automatically remediable
test('D6-16: COVERAGE_LOST issue is excluded from automatic remediation eligibility and rejected by freshness validation', async () => {
  const fx1 = makeAutogeneratedAncestryFixture('350.000');
  const w1 = await buildWorld({ prodSha: SHA_P1, ...fx1 });
  const r1 = buildRemediationEvidenceArtifact({ creative: w1.creative, graph: w1.graph, lifecycle: null });
  const genBundle = r1.bundles.find((b) => b.applicable_rule.startsWith('profile-ancestry-derived:'));
  assert.ok(genBundle, 'Expected eligible profile-ancestry-derived bundle in baseline');
  assert.equal(genBundle.deterministic_candidate, true);

  // In snapshot 2, the derived cell becomes Unassigned (no positive EXECUTED_PASS evaluation) -> COVERAGE_LOST!
  const fx2 = makeAutogeneratedAncestryFixture(null);
  const w2 = await buildWorld({ prodSha: SHA_P2, ...fx2 });
  const lc2 = computeFindingLifecycle({
    current: w2.snapInput,
    baseline: w1.snapInput,
    generated_at: w2.audit.generated_at,
  });
  FindingLifecycleArtifactSchema.parse(lc2);
  const lostTransition = lc2.transitions.find((t) => t.previous_issue_id === genBundle.issue_id && t.state === 'COVERAGE_LOST');
  assert.ok(lostTransition, 'Expected COVERAGE_LOST transition when derived cell becomes Unassigned');

  const r2 = buildRemediationEvidenceArtifact({ creative: w2.creative, graph: w2.graph, lifecycle: lc2 });
  RemediationEvidenceArtifactSchema.parse(r2);
  assert.equal(r2.bundles.some((b) => b.issue_id === genBundle.issue_id), false);
  const excluded = r2.coverage_lost_exclusions.find((e) => e.issue_id === genBundle.issue_id);
  assert.ok(excluded, 'COVERAGE_LOST issue must appear in coverage_lost_exclusions');
  assert.equal(r2.summary.coverage_lost_excluded, r2.coverage_lost_exclusions.length);

  // Prior bundle freshness check against w2+lc2 must reject as COVERAGE_LOST_INELIGIBLE
  const fresh = validateRemediationBundleFreshness(
    {
      ...genBundle,
      source_locators: genBundle.source_locators.map((l) => ({ ...l, commit_sha: SHA_P2 })),
    },
    w2.creative,
    lc2,
  );
  assert.equal(fresh.valid, false);
  assert.equal(fresh.evidence_fresh, false);
  assert.equal(fresh.deterministic_eligible, false);
  assert.equal(fresh.write_authorized, false);
  assert.equal(fresh.status, 'COVERAGE_LOST_INELIGIBLE');
});

// ------------------------------------------------------------------ 17. Stale evidence revision invalidates eligibility
test('D6-17: stale evidence_revision or source commit mismatch invalidates remediation bundle freshness', async () => {
  const fx1 = makeAutogeneratedAncestryFixture('350.000');
  const w1 = await buildWorld({ prodSha: SHA_P1, ...fx1 });
  const r1 = buildRemediationEvidenceArtifact({ creative: w1.creative, graph: w1.graph, lifecycle: null });
  const bundle1 = r1.bundles.find((b) => b.applicable_rule.startsWith('profile-ancestry-derived:'))!;
  assert.ok(bundle1);

  // Fresh against exact same creative artifact
  const exactFresh = validateRemediationBundleFreshness(bundle1, w1.creative, null);
  assert.equal(exactFresh.valid, true);
  assert.equal(exactFresh.evidence_fresh, true);
  assert.equal(exactFresh.deterministic_eligible, true);
  assert.equal(exactFresh.write_authorized, false);
  assert.equal(exactFresh.status, 'FRESH_ELIGIBLE');

  // Same issue_id, same commit, but evidence_revision changed -> STALE_EVIDENCE_REVISION
  const staleBundle = { ...bundle1, evidence_revision: 'EVR-000000000000' };
  const staleRev = validateRemediationBundleFreshness(staleBundle, w1.creative, null);
  assert.equal(staleRev.valid, false);
  assert.equal(staleRev.status, 'STALE_EVIDENCE_REVISION');

  // Different pinned production commit -> SOURCE_COMMIT_MISMATCH
  const fx2 = makeAutogeneratedAncestryFixture('345.000');
  const w2 = await buildWorld({ prodSha: SHA_P2, ...fx2 });
  const commitMismatch = validateRemediationBundleFreshness(bundle1, w2.creative, null);
  assert.equal(commitMismatch.valid, false);
  assert.equal(commitMismatch.status, 'SOURCE_COMMIT_MISMATCH');
});

// ------------------------------------------------------------------ 18. Unsupported transitive dependency inference remains excluded
test('D6-18: bounded dependency impact separates verified 1-hop dependencies from 2-hop potential nodes and excludes MENTIONS/CANDIDATE edges', async () => {
  const fx = makeAutogeneratedAncestryFixture('350.000');
  const world = await buildWorld(fx);

  const syntheticGraph: KnowledgeGraph = {
    ...world.graph,
    nodes: [
      ...world.graph.nodes,
      { id: 'document:hop1-verified', type: 'document', label: 'Hop 1 Verified Target', side: 'production', group: null, attrs: {} },
      { id: 'document:hop2-potential', type: 'document', label: 'Hop 2 Potential Target', side: 'production', group: null, attrs: {} },
      { id: 'document:mentioned-only', type: 'document', label: 'Mentioned Only Doc', side: 'production', group: null, attrs: {} },
      { id: 'document:candidate-only', type: 'document', label: 'Candidate Only Doc', side: 'production', group: null, attrs: {} },
    ],
    edges: [
      { id: 'edge:hop1', source: 'document:content/factions/alpha.md', target: 'document:hop1-verified', type: 'DEPENDS_ON', status: 'VERIFIED', side: 'production', evidence: 'verified 1-hop dependency' },
      { id: 'edge:hop2', source: 'document:hop1-verified', target: 'document:hop2-potential', type: 'DEPENDS_ON', status: 'VERIFIED', side: 'production', evidence: 'verified 2-hop dependency' },
      { id: 'edge:mentions', source: 'document:content/factions/alpha.md', target: 'document:mentioned-only', type: 'MENTIONS', status: 'VERIFIED', side: 'production', evidence: 'co-occurrence mention only' },
      { id: 'edge:candidate', source: 'document:content/factions/alpha.md', target: 'document:candidate-only', type: 'DEPENDS_ON', status: 'CANDIDATE', side: 'production', evidence: 'unverified candidate edge' },
    ],
  };

  const remediation = buildRemediationEvidenceArtifact({
    creative: world.creative,
    graph: syntheticGraph,
    lifecycle: null,
  });
  RemediationEvidenceArtifactSchema.parse(remediation);

  const bundle = remediation.bundles.find((b) => b.applicable_rule.startsWith('profile-ancestry-derived:'))!;
  assert.ok(bundle);
  assert.deepEqual(
    bundle.dependency_impact.explicit_verified_dependencies.map((e) => e.target_id),
    ['document:hop1-verified'],
  );
  assert.deepEqual(bundle.dependency_impact.derived_potential_impact_nodes, ['document:hop2-potential']);
  assert.equal(bundle.dependency_impact.excluded_non_transitive_or_candidate_edges, 2);
  assert.equal(
    bundle.dependency_impact.explicit_verified_dependencies.some(
      (e) => e.target_id === 'document:mentioned-only' || e.target_id === 'document:candidate-only' || e.target_id === 'document:hop2-potential',
    ),
    false,
  );
});

// ------------------------------------------------------------------ 19. Identical pinned inputs produce deterministic remediation evidence
test('D6-19: identical pinned inputs produce byte-identical remediation evidence and semantic_digest', async () => {
  const brokenSdi = nccmFixture();
  brokenSdi.schema_version = 'NCCM-V6.5';
  brokenSdi.countries_14[0]!.sdi = 0.65;
  const world = await buildWorld({ nccmOverride: brokenSdi });
  const lc = computeFindingLifecycle({ current: world.snapInput, baseline: null, generated_at: world.audit.generated_at });

  const runA = buildRemediationEvidenceArtifact({ creative: world.creative, graph: world.graph, lifecycle: lc, generated_at: world.audit.generated_at });
  const runB = buildRemediationEvidenceArtifact({ creative: world.creative, graph: world.graph, lifecycle: lc, generated_at: world.audit.generated_at });

  assert.equal(runA.semantic_digest, runB.semantic_digest);
  assert.equal(JSON.stringify(runA), JSON.stringify(runB));
});

// ------------------------------------------------------------------ 20. Strict isolation from source repository writes
test('D6-20: diagnostic and remediation modules remain strictly read-only with zero patch generation or source repository writes', async () => {
  const world = await buildWorld();
  const remediation = buildRemediationEvidenceArtifact({ creative: world.creative, graph: world.graph, lifecycle: null });
  RemediationEvidenceArtifactSchema.parse(remediation);

  assert.deepEqual(remediation.write_back_boundary, {
    source_writes_enabled: false,
    patch_generation_enabled: false,
    automated_pr_creation_enabled: false,
    phase_e_status: 'NOT_IMPLEMENTED_DEFERRED',
  });
  for (const b of remediation.bundles) {
    assert.equal(b.patch_generated, false);
    assert.equal(b.source_write_performed, false);
    assert.equal(b.auto_remediation_authorized, false);
  }

  // Static audit of Phase D.6 modules: zero git write/push/PR/GitHub mutation operations
  const phaseD6Modules = [
    path.join(ROOT, 'src', 'domain', 'diagnostics.ts'),
    path.join(ROOT, 'src', 'domain', 'remediation.ts'),
    path.join(ROOT, 'src', 'engine', 'diagnostics.ts'),
    path.join(ROOT, 'src', 'engine', 'creative-intelligence', 'remediation.ts'),
    path.join(ROOT, 'src', 'adapters', 'diagnostic-writer.ts'),
    path.join(ROOT, 'scripts', 'emit-diagnostic.ts'),
  ];
  const forbiddenWritePatterns = [
    /\bgit\s+(?:commit|push|add|checkout|apply)\b/i,
    /\bgh\s+pr\s+create\b/i,
    /method:\s*['"](?:POST|PUT|PATCH|DELETE)['"]/i,
    /reltroner-studio\/contents/i,
  ];
  for (const filePath of phaseD6Modules) {
    const src = fs.readFileSync(filePath, 'utf8');
    for (const pat of forbiddenWritePatterns) {
      assert.equal(pat.test(src), false, `${path.basename(filePath)} must not contain source-write pattern ${pat}`);
    }
  }
});

// ------------------------------------------------------------------ 21–32. Slice 11 D.6 Acceptance Hardening Tests (§9)

test('D6-21: runtime-generated synthetic credential fixtures exercise nested Error.cause and AggregateError sanitization', () => {
  const synInnerTok = ['ghp', 'ef56'.repeat(9)].join('_');
  const synOuterBearer = ['nested', 'bearer', 'fixture', '445566'].join('_');
  const innerErr = new Error(`Upstream denied token ${synInnerTok}`);
  const agg = new AggregateError([innerErr], `Request failed with Bearer ${synOuterBearer}`);
  const outer = new Error('Pipeline stage aborted', { cause: agg });

  const formatted = formatSanitizedErrorMessage(outer);
  assert.equal(formatted.includes(synInnerTok), false);
  assert.equal(formatted.includes(synOuterBearer), false);
  assert.match(formatted, /\[REDACTED_GITHUB_TOKEN\]/);
  assert.match(formatted, /Bearer \[REDACTED\]/);
  assert.match(formatted, /Pipeline stage aborted/);
});

test('D6-22: standalone Basic authorization strings without Authorization header prefix never leak in diagnostics', () => {
  const synBasicPayload = Buffer.from(['synthetic-user', 'synthetic-secret-value'].join(':'), 'utf8').toString('base64');
  const rawErr = `Upstream rejected credential Basic ${synBasicPayload} during snapshot fetch`;
  const report = buildDiagnosticReport({
    run_id: 'd6-test-22',
    generated_at: '2026-12-04T00:00:00Z',
    statistics_commit: SHA_S1,
    attempted_sources: { production_sha: SHA_P1, remodeling_sha: SHA_R1 },
    last_verified_sources: { production_sha: null, remodeling_sha: null, manifest_sha256: null, verified_at: null },
    failure_stage: 'ingest',
    error: new Error(rawErr),
    local_artifacts_intact: false,
    local_manifest_sha256: null,
  });
  const combined = `${JSON.stringify(report)}\n${renderDiagnosticMarkdownSummary(report)}`;
  assert.equal(combined.includes(synBasicPayload), false);
  assert.match(report.sanitized_explanation, /Basic \[REDACTED\]/);
  assert.equal(report.last_known_good_preserved.production_deployment_verification, 'NOT_INDEPENDENTLY_VERIFIED_LOCAL_FAILURE_ONLY');
});

test('D6-23: quoted, multiline, and truncated PEM synthetic credentials are sanitized cleanly', () => {
  const qSecret = ['quoted', 'multi', 'secret', '9911'].join('_');
  const sqSecret = ['single', 'quoted', 'pw', '8822'].join('_');
  const mlSecretLine2 = ['multiline', 'secret', 'part2', '7733'].join('_');
  const truncPemPayload = 'SYNTHETIC_TRUNCATED_KEY_BODY_000011112222';
  const raw = [
    ['API_KEY', `"${qSecret} with spaces"`].join('='),
    ['PASSWORD', `'${sqSecret}'`].join('='),
    ['SECRET', `"line1\n${mlSecretLine2}"`].join('='),
    `${['-----BEGIN', 'PRIVATE KEY-----'].join(' ')}\n${truncPemPayload}`,
  ].join('\n');

  const sanitized = sanitizeDiagnosticText(raw);
  for (const needle of [qSecret, sqSecret, mlSecretLine2, truncPemPayload]) {
    assert.equal(sanitized.includes(needle), false, `Quoted/multiline/truncated fixture must not leak (len=${needle.length})`);
  }
  assert.match(sanitized, /API_KEY=\[REDACTED\]/);
  assert.match(sanitized, /PASSWORD=\[REDACTED\]/);
  assert.match(sanitized, /SECRET=\[REDACTED\]/);
  assert.match(sanitized, /\[REDACTED_PRIVATE_KEY\]/);
});

test('D6-24: subprocess failure logging sanitizes synthetic credentials while preserving useful failure details', () => {
  const synPySecret = ['cf', 'py', 'fixture', 'tok', '12345'].join('_');
  const synUrlAuth = [
    ['py', 'user'].join('-'),
    ['py', 'pass'].join('-'),
  ].join(':');
  const synPyUrl = ['https://', synUrlAuth, '@example.invalid'].join('');
  const synPyEnvAssign = ['CLOUDFLARE_API_TOKEN', `"${synPySecret}"`].join('=');
  const rawSubprocessStderr = [
    'Traceback (most recent call last):',
    '  File "reltroner_analytics/cli.py", line 42, in main',
    `RuntimeError: Failed connecting to ${synPyUrl} with ${synPyEnvAssign}`,
  ].join('\n');

  const sanitized = sanitizeDiagnosticText(rawSubprocessStderr, 1500);
  assert.equal(sanitized.includes(synPySecret), false);
  assert.equal(sanitized.includes(synUrlAuth), false);
  assert.match(sanitized, /RuntimeError: Failed connecting to https:\/\/\[REDACTED\]@example\.invalid/);
  assert.match(sanitized, /CLOUDFLARE_API_TOKEN=\[REDACTED\]/);

  // Verify scripts/pipeline.ts routes Python stdout/stderr and diagnostic-emission errors through sanitization
  const pipelineSrc = fs.readFileSync(path.join(ROOT, 'scripts', 'pipeline.ts'), 'utf8');
  assert.match(pipelineSrc, /sanitizeDiagnosticText\(`\$\{res\.stdout/);
  assert.match(pipelineSrc, /sanitizeDiagnosticText\(`\$\{figures\.stdout/);
  assert.match(pipelineSrc, /formatSanitizedErrorMessage\(diagErr/);
});

test('D6-25: diagnostic-writer failures sanitize exception-contained synthetic credentials', () => {
  const tmp = makeTempDir('d6-writer-err-');
  try {
    const synLeak = ['ghp', '7788'.repeat(9)].join('_');
    const report = buildDiagnosticReport({
      run_id: 'd6-test-25',
      generated_at: '2026-12-04T00:00:00Z',
      statistics_commit: SHA_S1,
      attempted_sources: { production_sha: null, remodeling_sha: null },
      last_verified_sources: { production_sha: null, remodeling_sha: null, manifest_sha256: null, verified_at: null },
      failure_stage: 'ingest',
      error: new Error('benign error'),
      local_artifacts_intact: false,
      local_manifest_sha256: null,
    });
    const malformed = { ...report, semantic_digest: `Bearer ${synLeak}` } as unknown as typeof report;
    let caught = '';
    try {
      writePipelineDiagnosticReport({
        diagnosticsDir: path.join(tmp, 'diag'),
        artifactsDir: path.join(tmp, 'artifacts'),
        distDir: path.join(tmp, 'dist'),
        report: malformed,
      });
    } catch (err) {
      caught = err instanceof Error ? err.message : String(err);
    }
    assert.ok(caught.includes('Diagnostic emission failed'));
    assert.equal(caught.includes(synLeak), false, 'Diagnostic writer exception must NEVER leak credentials');
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('D6-26: fault-injected failure after moving live->previous automatically rolls back and preserves verified local artifacts byte-for-byte', async () => {
  const tmp = makeTempDir('d6-rollback-');
  try {
    const world = await buildWorld();
    const liveDir = path.join(tmp, 'artifacts');
    const stagingDir = path.join(tmp, 'artifacts.staging');
    const previousDir = path.join(tmp, 'artifacts.previous');
    fs.mkdirSync(liveDir, { recursive: true });
    fs.mkdirSync(stagingDir, { recursive: true });

    const goodAuditBytes = Buffer.from(JSON.stringify(world.audit), 'utf8');
    fs.writeFileSync(path.join(liveDir, 'audit.json'), goodAuditBytes);
    const liveManifest = makeManifestObj(world, [
      { path: 'audit.json', bytes: goodAuditBytes.byteLength, sha256: sha256Hex(goodAuditBytes) },
    ]);
    fs.writeFileSync(path.join(liveDir, 'manifest.json'), JSON.stringify(liveManifest, null, 2));

    const stagedAuditBytes = Buffer.from(JSON.stringify({ ...world.audit, generated_at: '2026-12-04T00:00:00Z' }), 'utf8');
    fs.writeFileSync(path.join(stagingDir, 'audit.json'), stagedAuditBytes);
    const stagedManifest = makeManifestObj(world, [
      { path: 'audit.json', bytes: stagedAuditBytes.byteLength, sha256: sha256Hex(stagedAuditBytes) },
    ]);
    fs.writeFileSync(path.join(stagingDir, 'manifest.json'), JSON.stringify(stagedManifest, null, 2));

    const hashesBefore = hashDirectoryFiles(liveDir);
    const lkgBefore = readLastKnownGoodManifest(liveDir);
    assert.equal(lkgBefore.local_artifacts_intact, true);

    let renameCalls = 0;
    assert.throws(
      () =>
        promoteStagingArtifacts({
          stagingDir,
          liveDir,
          previousDir,
          ops: {
            renameSync(oldPath, newPath) {
              renameCalls++;
              if (renameCalls === 2 && String(oldPath) === stagingDir && String(newPath) === liveDir) {
                throw new Error('INJECTED_EPERM_ON_STEP_2_PROMOTION');
              }
              fs.renameSync(oldPath, newPath);
            },
          },
        }),
      /previous local artifacts were restored intact/,
    );

    const hashesAfter = hashDirectoryFiles(liveDir);
    const lkgAfter = readLastKnownGoodManifest(liveDir);
    assert.deepEqual(hashesAfter, hashesBefore, 'Local artifacts must be restored byte-for-byte after failed promotion');
    assert.equal(lkgAfter.local_artifacts_intact, true);
    assert.equal(lkgAfter.manifest_sha256, lkgBefore.manifest_sha256);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('D6-27: diagnostic output rejects protected artifact/previous/dist path aliases and symlink aliases', () => {
  const tmp = makeTempDir('d6-isolation-');
  try {
    const artifactsDir = path.join(tmp, 'artifacts');
    const previousDir = path.join(tmp, 'artifacts.previous');
    const distDir = path.join(tmp, 'dist');
    fs.mkdirSync(artifactsDir, { recursive: true });
    fs.mkdirSync(previousDir, { recursive: true });
    fs.mkdirSync(distDir, { recursive: true });

    const report = buildDiagnosticReport({
      run_id: 'd6-test-27',
      generated_at: '2026-12-04T00:00:00Z',
      statistics_commit: SHA_S1,
      attempted_sources: { production_sha: null, remodeling_sha: null },
      last_verified_sources: { production_sha: null, remodeling_sha: null, manifest_sha256: null, verified_at: null },
      failure_stage: 'build',
      error: new Error('Build failed'),
      local_artifacts_intact: false,
      local_manifest_sha256: null,
    });

    for (const badDir of [
      artifactsDir,
      path.join(artifactsDir, 'sub'),
      path.join(tmp, 'diag', '..', 'artifacts', 'nested'),
      previousDir,
      distDir,
    ]) {
      assert.throws(() =>
        writePipelineDiagnosticReport({
          diagnosticsDir: badDir,
          artifactsDir,
          previousArtifactsDir: previousDir,
          distDir,
          report,
        }),
      );
    }

    const aliasPath = path.join(tmp, 'diag-junction');
    let symlinkCreated = false;
    try {
      fs.symlinkSync(artifactsDir, aliasPath, process.platform === 'win32' ? 'junction' : 'dir');
      symlinkCreated = true;
    } catch {
      symlinkCreated = false;
    }
    if (symlinkCreated) {
      assert.throws(
        () =>
          writePipelineDiagnosticReport({
            diagnosticsDir: path.join(aliasPath, 'nested'),
            artifactsDir,
            previousArtifactsDir: previousDir,
            distDir,
            report,
          }),
        /isolated outside artifacts/,
      );
    }
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('D6-28: fresh CREATOR_DECISION_REQUIRED bundle is rejected for deterministic remediation (separates freshness from eligibility)', async () => {
  const world = await buildWorld({
    productionFiles: {
      'content/factions/alpha.md': [
        '# Republic of Alpha',
        '',
        '| Field | Value |',
        '|---|---|',
        '| Population | 250 billion |',
        '| Foundation Year | 1125 BAC |',
      ].join('\n'),
    },
  });
  const remediation = buildRemediationEvidenceArtifact({
    creative: world.creative,
    graph: world.graph,
    lifecycle: null,
  });
  const creatorBundle = remediation.bundles.find((b) => b.eligibility === 'CREATOR_DECISION_REQUIRED');
  assert.ok(creatorBundle, 'Expected fresh CREATOR_DECISION_REQUIRED bundle');

  const check = validateRemediationBundleFreshness(creatorBundle, world.creative, null);
  assert.equal(check.evidence_fresh, true, 'Evidence itself is fresh');
  assert.equal(check.evidence_freshness_status, 'FRESH_EVIDENCE');
  assert.equal(check.reassessed_eligibility, 'CREATOR_DECISION_REQUIRED');
  assert.equal(check.deterministic_eligible, false, 'Fresh creator-decision bundle must NOT be deterministically eligible');
  assert.equal(check.valid, false, 'Must reject fresh non-deterministic bundle');
  assert.equal(check.write_authorized, false);
  assert.equal(check.status, 'FRESH_INELIGIBLE_NON_DETERMINISTIC');
});

test('D6-29: forged deterministic_candidate=true on a fresh creator-decision bundle is rejected by live re-assessment', async () => {
  const world = await buildWorld({
    productionFiles: {
      'content/factions/alpha.md': [
        '# Republic of Alpha',
        '',
        '| Field | Value |',
        '|---|---|',
        '| Population | 250 billion |',
        '| Foundation Year | 1125 BAC |',
      ].join('\n'),
    },
  });
  const remediation = buildRemediationEvidenceArtifact({
    creative: world.creative,
    graph: world.graph,
    lifecycle: null,
  });
  const creatorBundle = remediation.bundles.find((b) => b.eligibility === 'CREATOR_DECISION_REQUIRED')!;
  assert.ok(creatorBundle);

  const forged = {
    ...creatorBundle,
    deterministic_candidate: true,
    eligibility: 'DETERMINISTIC_GENERATED_DATA_DISCREPANCY' as const,
  };
  const check = validateRemediationBundleFreshness(forged, world.creative, null);
  assert.equal(check.valid, false);
  assert.equal(check.evidence_fresh, true);
  assert.equal(check.deterministic_eligible, false);
  assert.equal(check.reassessed_eligibility, 'CREATOR_DECISION_REQUIRED');
  assert.equal(check.write_authorized, false);
  assert.equal(check.status, 'FORGED_BUNDLE_ELIGIBILITY_REJECTED');
});

test('D6-30: authoritative mathematical inputs and identities (SDI 60/40, GDP identity, envelope sum) are NOT mistaken for generated outputs', async () => {
  const brokenMath = nccmFixture() as ReturnType<typeof nccmFixture> & {
    spatial_volumetric_canon?: Record<string, unknown>;
  };
  brokenMath.schema_version = 'NCCM-V6.5';
  brokenMath.countries_14[0]!.sdi = 0.65;
  (brokenMath.countries_14[0] as unknown as Record<string, unknown>).gdp_usd_annual_V6 = 1e18;
  brokenMath.spatial_volumetric_canon = {
    status: 'C_creator_ratified_2026-11-01',
    terrestrial_known_area_million_km2: 188,
    unallocated_terrestrial_envelope_million_km2: 200,
  };

  const world = await buildWorld({ nccmOverride: brokenMath });
  const remediation = buildRemediationEvidenceArtifact({
    creative: world.creative,
    graph: world.graph,
    lifecycle: null,
  });

  const sdiBundle = remediation.bundles.find((b) => b.applicable_rule.startsWith('nccm-sdi-components:'));
  assert.ok(sdiBundle, 'Expected nccm-sdi-components bundle');
  assert.equal(sdiBundle.eligibility, 'CREATOR_DECISION_REQUIRED');
  assert.equal(sdiBundle.deterministic_candidate, false);
  assert.equal(sdiBundle.requires_creator_decision, true);

  const envBundle = remediation.bundles.find((b) => b.applicable_rule === 'nccm-spatial-envelope-sum');
  assert.ok(envBundle, 'Expected nccm-spatial-envelope-sum bundle');
  assert.equal(envBundle.eligibility, 'CREATOR_DECISION_REQUIRED');
  assert.equal(envBundle.deterministic_candidate, false);

  const gdpBundle = remediation.bundles.find((b) => b.applicable_rule === 'qa-invariant:QA-GDP-IDENTITY');
  assert.ok(gdpBundle, 'Expected QA-GDP-IDENTITY bundle');
  assert.equal(gdpBundle.eligibility, 'CREATOR_DECISION_REQUIRED');
  assert.equal(gdpBundle.deterministic_candidate, false);
});

test('D6-31: missing autogenerated block ownership or incomplete operands keep derived discrepancies ineligible', async () => {
  const nccm = nccmFixture();
  nccm.schema_version = 'NCCM-V6.5';
  (nccm.countries_14[0] as unknown as Record<string, unknown>).ancestry_primary_pct = {
    depeisit: 60, cistheta: 20, cosmeilian: 10, native: 5, phantomkind: 3, other: 2,
  };
  const handAuthoredProfile = [
    '# Republic of Alpha',
    '',
    '| Canonical Year 0 indicator | Value |',
    '|---|---:|',
    '| Resident sentients | **600 billion** |',
    '',
    '| Ancestry class | National resident share | Derived residents (billions) |',
    '|---|---:|---:|',
    '| Depeisit | **60%** | **350.000** |',
    '| Cistheta | **20%** | **120.000** |',
    '| Cosmeilian | **10%** | **60.000** |',
    '| Native Asthorteran | **5%** | **30.000** |',
    '| Phantomkind / Spiritual Hybrid | **3%** | **18.000** |',
    '| Other | **2%** | **12.000** |',
  ].join('\n');

  const world = await buildWorld({
    nccmOverride: nccm,
    productionFiles: { 'content/factions/alpha.md': handAuthoredProfile },
  });
  const remediation = buildRemediationEvidenceArtifact({
    creative: world.creative,
    graph: world.graph,
    lifecycle: null,
  });
  const derivedBundle = remediation.bundles.find((b) => b.applicable_rule.startsWith('profile-ancestry-derived:'));
  assert.ok(derivedBundle, 'Expected profile-ancestry-derived finding for mismatched hand-authored row');
  assert.equal(derivedBundle.deterministic_candidate, false, 'Row outside NCCM_V6_5_CANON_C_AUTOGENERATED must remain ineligible');
  assert.equal(derivedBundle.requires_creator_decision, true);
});

test('D6-32: valid autogenerated NCCM profile derived-residents discrepancy remains deterministically eligible with write_authorized=false', async () => {
  const nccm = nccmFixture();
  nccm.schema_version = 'NCCM-V6.5';
  (nccm.countries_14[0] as unknown as Record<string, unknown>).ancestry_primary_pct = {
    depeisit: 60, cistheta: 20, cosmeilian: 10, native: 5, phantomkind: 3, other: 2,
  };
  const autogeneratedProfile = [
    '# Republic of Alpha',
    '',
    '<!-- BEGIN NCCM_V6_5_CANON_C_AUTOGENERATED -->',
    '## NCCM V6.5 — Ratified Year 0 National Data (C)',
    '',
    '| Canonical Year 0 indicator | Value |',
    '|---|---:|',
    '| Resident sentients | **600 billion** |',
    '| Land area | **100 million km²** |',
    '',
    '| Ancestry class | National resident share | Derived residents (billions) |',
    '|---|---:|---:|',
    '| Depeisit | **60%** | **350.000** |',
    '| Cistheta | **20%** | **120.000** |',
    '| Cosmeilian | **10%** | **60.000** |',
    '| Native Asthorteran | **5%** | **30.000** |',
    '| Phantomkind / Spiritual Hybrid | **3%** | **18.000** |',
    '| Other | **2%** | **12.000** |',
    '<!-- END NCCM_V6_5_CANON_C_AUTOGENERATED -->',
  ].join('\n');

  const world = await buildWorld({
    nccmOverride: nccm,
    productionFiles: { 'content/factions/alpha.md': autogeneratedProfile },
  });
  const remediation = buildRemediationEvidenceArtifact({
    creative: world.creative,
    graph: world.graph,
    lifecycle: null,
  });
  const derivedBundle = remediation.bundles.find((b) => b.applicable_rule.startsWith('profile-ancestry-derived:country:alpha:depeisit:'));
  assert.ok(derivedBundle, 'Expected eligible profile-ancestry-derived bundle inside autogenerated block');
  assert.equal(derivedBundle.eligibility, 'DETERMINISTIC_GENERATED_DATA_DISCREPANCY');
  assert.equal(derivedBundle.deterministic_candidate, true);
  assert.equal(derivedBundle.requires_creator_decision, false);
  assert.equal(derivedBundle.auto_remediation_authorized, false);

  const freshness = validateRemediationBundleFreshness(derivedBundle, world.creative, null);
  assert.equal(freshness.valid, true);
  assert.equal(freshness.evidence_fresh, true);
  assert.equal(freshness.deterministic_eligible, true);
  assert.equal(freshness.write_authorized, false);
  assert.equal(freshness.status, 'FRESH_ELIGIBLE');
});
