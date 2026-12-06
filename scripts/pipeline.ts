#!/usr/bin/env node
/**
 * Read-only analysis pipeline. Sources are read exclusively through the GitHub API at immutable
 * commit SHAs. Output is staged, validated against the versioned contracts and only then swapped
 * into artifacts/, keeping the previous successful output in artifacts.previous/ (last known good).
 *
 *   node scripts/pipeline.ts                                   # resolve main of both repos, then pin
 *   node scripts/pipeline.ts --production-sha <sha> --remodeling-sha <sha>
 *   Add --require-civilization to require both civilization ledgers in the pinned source pair.
 *   Add --artifact-root <existing scratch directory> to qualify a candidate away from live artifacts.
 *   node scripts/pipeline.ts --skip-python                     # analytics marked unavailable
 */
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import type { z } from 'zod';
import { readCivilization, verifyCivilizationMirrors } from '../src/adapters/civilization.ts';
import { verifyDeployment } from '../src/adapters/deployment.ts';
import { promoteStagingArtifacts, readLastKnownGoodManifest, writePipelineDiagnosticReport } from '../src/adapters/diagnostic-writer.ts';
import { loadVerifiedBaselineFromDir } from '../src/adapters/lifecycle-baseline.ts';
import { loadGitHubSnapshot } from '../src/adapters/snapshot.ts';
import { CivilizationArtifactSchema } from '../src/contracts/civilization.ts';
import { AnalyticsSchema, ArtifactManifestSchema, AuditSchema, CompositionSchema, CreativeArtifactSchema, DecisionArtifactSchema, FindingLifecycleArtifactSchema, GraphSchema, PatchProposalArtifactSchema, QaReportSchema, RemediationEvidenceArtifactSchema, StatisticsDatasetSchema } from '../src/contracts/schemas.ts';
import type { DiagnosticFailureStage } from '../src/domain/diagnostics.ts';
import { SHA_RE } from '../src/domain/source.ts';
import { compareSources } from '../src/engine/comparator.ts';
import { buildCreativeIntelligenceArtifact, buildRemediationEvidenceArtifact, computeFindingLifecycle, generateVerifiedDryRunPatchProposals } from '../src/engine/creative-intelligence/index.ts';
import { buildComposition } from '../src/engine/composition.ts';
import { buildDecisionArtifact } from '../src/engine/decision-intelligence/index.ts';
import { buildDiagnosticReport, formatSanitizedErrorMessage, sanitizeDiagnosticText } from '../src/engine/diagnostics.ts';
import type { MlModel } from '../src/engine/decision-intelligence/ml.ts';
import { sha256Hex } from '../src/engine/git-objects.ts';
import { buildKnowledgeGraph } from '../src/engine/graph-builder.ts';
import { extractStatistics, NCCM_DATASET_PATH } from '../src/engine/observations.ts';
import { runQa } from '../src/engine/qa.ts';
import { ROOT, createCache, createClient, parseArgs, writeJsonAtomic } from './lib/context.ts';

const args = parseArgs(
  process.argv.slice(2),
  ['--production-sha', '--remodeling-sha', '--production-ref', '--remodeling-ref', '--baseline-dir', '--baseline-unavailable-reason', '--diagnostics-dir', '--artifact-root'],
  ['--skip-python', '--require-production-baseline', '--require-civilization'],
);
const str = (k: string) => (typeof args[k] === 'string' ? (args[k] as string) : undefined);
const log = (m: string) => process.stderr.write(`[pipeline] ${m}\n`);
const steps: Array<{ id: string; status: 'COMPLETED' | 'SKIPPED'; detail: string }> = [];

const client = createClient();
const cache = createCache();
const started = new Date();
const artifactRoot = str('--artifact-root');
const outputRoot = artifactRoot ? fs.realpathSync(path.resolve(artifactRoot)) : ROOT;
const staging = path.join(outputRoot, 'artifacts.staging');
const live = path.join(outputRoot, 'artifacts');
const previous = path.join(outputRoot, 'artifacts.previous');
if (artifactRoot && [staging, live, previous].some(dir => fs.lstatSync(dir, { throwIfNoEntry: false }))) {
  throw new Error('Candidate artifact root must have no existing artifact directories');
}
const diagnosticsDirArg = str('--diagnostics-dir');
const diagnosticsDir = diagnosticsDirArg
  ? (path.isAbsolute(diagnosticsDirArg) ? diagnosticsDirArg : path.resolve(ROOT, diagnosticsDirArg))
  : path.join(outputRoot, 'diagnostics');
const runId = process.env.GITHUB_RUN_ID
  ? `gh-run-${process.env.GITHUB_RUN_ID}`
  : `local-${started.toISOString().replace(/[:.]/g, '-')}`;

let statisticsCommit: string | null = null;
const envSha = process.env.GITHUB_SHA?.trim();
if (envSha && SHA_RE.test(envSha)) {
  statisticsCommit = envSha;
} else {
  try {
    const gitHead = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: ROOT, encoding: 'utf8' }).trim();
    if (SHA_RE.test(gitHead)) statisticsCommit = gitHead;
  } catch {
    statisticsCommit = null;
  }
}

let currentStage: DiagnosticFailureStage = 'ingest';
let attemptedProductionSha: string | null = str('--production-sha') ?? null;
let attemptedRemodelingSha: string | null = str('--remodeling-sha') ?? null;

log(`GitHub API ${client.authenticated ? 'authenticated' : 'UNAUTHENTICATED (60 requests/hour; set GITHUB_TOKEN)'}`);

try {
  currentStage = 'ingest';
  const [production, remodeling] = await Promise.all([
    loadGitHubSnapshot(client, cache, { side: 'production', sha: str('--production-sha'), ref: str('--production-ref') }),
    loadGitHubSnapshot(client, cache, { side: 'remodeling', sha: str('--remodeling-sha'), ref: str('--remodeling-ref') }),
  ]);
  attemptedProductionSha = production.identity.commit_sha;
  attemptedRemodelingSha = remodeling.identity.commit_sha;
  const civilization = await readCivilization(production);
  if (args['--require-civilization'] || civilization.countries.length > 0 || civilization.planetary_sdi) {
    const mirrors = await verifyCivilizationMirrors(civilization, remodeling);
    for (const mirror of mirrors) log(`${mirror.path}: matching civilization blob ${mirror.blob_sha}; SHA-256 ${mirror.sha256}`);
  }
  steps.push({ id: 'ingest', status: 'COMPLETED', detail: `production ${production.identity.commit_sha.slice(0, 12)}, remodeling ${remodeling.identity.commit_sha.slice(0, 12)}; root trees recomputed and verified` });
  log(steps.at(-1)!.detail);

  currentStage = 'deployment';
  const deployment = await verifyDeployment(client, {
    productionMainSha: production.identity.commit_sha,
    buildInfoUrl: process.env.STUDIO_BUILD_INFO_URL || undefined,
  });
  steps.push({ id: 'deployment', status: 'COMPLETED', detail: deployment.status });

  currentStage = 'compare';
  const audit = await compareSources(production, remodeling, { deployment, generatedAt: started.toISOString() });
  steps.push({ id: 'compare', status: 'COMPLETED', detail: `${audit.summary.total_compared_paths} paths, ${audit.summary.findings_total} findings, digest ${audit.semantic_digest.slice(0, 16)}` });
  log(steps.at(-1)!.detail);

  currentStage = 'observations';
  const stats = await extractStatistics(production, remodeling);
  for (const { dataset } of civilization.countries) {
    if (!stats.entities.some((entity) => entity.kind === 'country' && entity.id === `country:${dataset.country_id}`)) {
      throw new Error(`Civilization source references an unknown country: ${dataset.country_id}`);
    }
  }
  steps.push({ id: 'observations', status: 'COMPLETED', detail: `${stats.observations.length} production observations, ${stats.proposals.length} remodeling proposals, ${stats.evidence_checks.filter((e) => e.status === 'VERIFIED').length}/${stats.evidence_checks.length} evidence rules verified` });
  log(steps.at(-1)!.detail);

  currentStage = 'composition';
  const composition = await buildComposition(production, remodeling);
  steps.push({ id: 'composition', status: 'COMPLETED', detail: `${composition.ancestry.coverage.assigned} national ancestry profiles from production main; ${composition.spatial.coverage.surface_assigned} surface and ${composition.spatial.coverage.habitat_assigned} habitat profiles (${composition.spatial.authority}, status ${composition.spatial.status}, production=${composition.spatial.production_spatial_records}, remodeling=${composition.spatial.coverage.remodeling_assigned ?? 0})` });
  log(steps.at(-1)!.detail);

  currentStage = 'qa';
  const readDoc = async (s: typeof production) => {
    const e = s.entries.get(NCCM_DATASET_PATH);
    return e ? JSON.parse(new TextDecoder().decode(await s.readBlob(e.sha))) : null;
  };
  const qa = {
    schema_version: 'reltroner-statistics-qa.v1' as const,
    production: runQa(await readDoc(production), 'PRODUCTION_MAIN'),
    remodeling: runQa(await readDoc(remodeling), 'REMODELING_MAIN'),
  };
  steps.push({ id: 'qa', status: 'COMPLETED', detail: `production ${qa.production.filter((q) => q.result === 'PASS').length}/${qa.production.length} pass; remodeling ${qa.remodeling.filter((q) => q.result === 'PASS').length}/${qa.remodeling.length} pass` });

  currentStage = 'graph';
  const graph = await buildKnowledgeGraph({ audit, stats, qa: qa.production, production, remodeling });
  steps.push({ id: 'graph', status: 'COMPLETED', detail: `${graph.nodes.length} nodes, ${graph.edges.length} edges` });
  log(steps.at(-1)!.detail);

  currentStage = 'creative';
  const creative = await buildCreativeIntelligenceArtifact({
    production,
    remodeling,
    audit,
    stats,
    qaProduction: qa.production,
    qaRemodeling: qa.remodeling,
    graph,
    generatedAt: audit.generated_at,
  });
  steps.push({
    id: 'creative',
    status: 'COMPLETED',
    detail: `${creative.summary.entities_total} narrative entities, ${creative.summary.relationships_total} relationships, ${creative.summary.audit_findings_total} audit findings, ${creative.summary.opportunities_total} opportunities, ${creative.summary.refactoring_plans_total} refactoring plans, ${creative.summary.scenarios_total} scenarios, ${creative.summary.seed_proposals_total} proposals`,
  });
  log(steps.at(-1)!.detail);

  // Phase D.5 finding lifecycle & bounded trend comparison against an explicit verified baseline
  // (defaults to the current verified artifacts/ directory prior to atomic swap; degrades cleanly
  // to BASELINE_UNAVAILABLE when absent or invalid without ever blocking valid publication).
  currentStage = 'lifecycle';
  const baselineDirArg = str('--baseline-dir');
  const requireProdBaseline = args['--require-production-baseline'] === true;
  const explicitUnavailableReason = str('--baseline-unavailable-reason');
  const baselineDir = baselineDirArg
    ? (path.isAbsolute(baselineDirArg) ? baselineDirArg : path.resolve(ROOT, baselineDirArg))
    : (requireProdBaseline ? '' : live);
  const baselineLoad = explicitUnavailableReason && !baselineDirArg
    ? { ok: false as const, reason: explicitUnavailableReason }
    : loadVerifiedBaselineFromDir(baselineDir, { requireProductionBaseline: requireProdBaseline });
  const lifecycle = computeFindingLifecycle({
    current: {
      statistics_commit: statisticsCommit,
      creative,
      audit,
      manifest_sha256: null,
    },
    baseline: baselineLoad.ok ? baselineLoad.baseline : null,
    baseline_unavailable_reason: baselineLoad.ok ? null : (explicitUnavailableReason ?? baselineLoad.reason),
    generated_at: audit.generated_at,
  });
  steps.push({
    id: 'lifecycle',
    status: 'COMPLETED',
    detail: `${lifecycle.baseline_status} (${lifecycle.baseline_provenance ?? 'UNAVAILABLE'}): ${lifecycle.summary.total_current_findings} current (${lifecycle.summary.new_findings} new, ${lifecycle.summary.persistent_findings} persistent, ${lifecycle.summary.changed_findings} changed, ${lifecycle.summary.reclassified_findings} reclassified, ${lifecycle.summary.verified_resolutions} resolved_verified, ${lifecycle.summary.coverage_loss_events} coverage_lost, ${lifecycle.summary.reopened_issues} reopened), digest ${lifecycle.semantic_digest.slice(0, 16)}`,
  });
  log(steps.at(-1)!.detail);

  // Phase D.6 remediation evidence bundles & eligibility classification (strictly read-only; zero patches or source writes).
  currentStage = 'remediation';
  const remediation = buildRemediationEvidenceArtifact({
    creative,
    graph,
    lifecycle,
    generated_at: audit.generated_at,
  });
  steps.push({
    id: 'remediation',
    status: 'COMPLETED',
    detail: `${remediation.summary.total_bundles} bundles (${remediation.summary.deterministic_generated_data_discrepancies} deterministic_derived, ${remediation.summary.creator_decisions_required} creator_decision, ${remediation.summary.intentional_narrative_ambiguity} intentional_ambiguity, ${remediation.summary.remodeling_proposal_divergence} remodeling_proposal, ${remediation.summary.insufficient_evidence} insufficient_evidence, ${remediation.summary.coverage_lost_excluded} coverage_lost_excluded), digest ${remediation.semantic_digest.slice(0, 16)}`,
  });
  log(steps.at(-1)!.detail);

  // Phase E.1 dry-run verified patch proposals (strictly in-memory simulation; zero source writes or PR creation).
  currentStage = 'patch_proposals';
  const patchProposals = await generateVerifiedDryRunPatchProposals({
    production,
    remodeling,
    audit,
    creative,
    remediation,
    lifecycle,
    qaRemodeling: qa.remodeling,
    qaProduction: qa.production,
    composition,
    generated_at: audit.generated_at,
  });
  steps.push({
    id: 'patch-proposals',
    status: 'COMPLETED',
    detail: `${patchProposals.summary.verified_proposals} verified dry-run proposals (${patchProposals.summary.eligible_bundles_evaluated} eligible evaluated, ${patchProposals.summary.rejected_candidates} rejected, dry_run_only=true), digest ${patchProposals.semantic_digest.slice(0, 16)}`,
  });
  log(steps.at(-1)!.detail);

  fs.rmSync(staging, { recursive: true, force: true });
  fs.mkdirSync(staging, { recursive: true });
  const write = (name: string, value: unknown) => writeJsonAtomic(path.join(staging, name), value);
  write('audit.json', audit);
  write('observations.json', stats);
  write('qa.json', qa);
  write('graph.json', graph);
  write('creative.json', creative);
  write('lifecycle.json', lifecycle);
  write('remediation.json', remediation);
  write('patch-proposals.json', patchProposals);
  write('composition.json', composition);
  write('civilization.json', civilization);

  currentStage = 'analytics';
  if (args['--skip-python']) {
    steps.push({ id: 'analytics', status: 'SKIPPED', detail: 'Python analytics skipped by flag; analytical pages show the unavailable state.' });
  } else {
    const res = spawnSync(process.execPath, [
      path.join(ROOT, 'scripts', 'run-python.mjs'), '-m', 'reltroner_analytics',
      '--input', path.join(staging, 'observations.json'), '--output', path.join(staging, 'analytics.json'),
      '--charts-dir', path.join(staging, 'charts'), '--schemas', path.join(ROOT, 'analytics', 'schemas'),
    ], { cwd: ROOT, encoding: 'utf8' });
    if (res.status !== 0) {
      const sanitizedOut = sanitizeDiagnosticText(`${res.stdout ?? ''}\n${res.stderr ?? ''}`, 1500);
      if (sanitizedOut) process.stderr.write(`${sanitizedOut}\n`);
      throw new Error(`Python analytics failed (exit ${res.status ?? 'null'}); local last-known-good artifacts preserved.${sanitizedOut ? ` Detail: ${sanitizedOut.slice(0, 400)}` : ''}`);
    }
    steps.push({ id: 'analytics', status: 'COMPLETED', detail: (res.stdout ?? '').trim().split('\n').pop() ?? 'ok' });
    log(steps.at(-1)!.detail);
    const figures = spawnSync(process.execPath, [
      path.join(ROOT, 'scripts', 'run-python.mjs'), '-m', 'reltroner_analytics.composition_figures',
      '--input', path.join(staging, 'composition.json'),
      '--charts-dir', path.join(staging, 'charts'),
      '--schemas', path.join(ROOT, 'analytics', 'schemas'),
    ], { cwd: ROOT, encoding: 'utf8' });
    if (figures.status !== 0) {
      const sanitizedFig = sanitizeDiagnosticText(`${figures.stdout ?? ''}\n${figures.stderr ?? ''}`, 1500);
      if (sanitizedFig) process.stderr.write(`${sanitizedFig}\n`);
      throw new Error(`Composition Matplotlib chart generation failed (exit ${figures.status ?? 'null'}); local last-known-good artifacts preserved.${sanitizedFig ? ` Detail: ${sanitizedFig.slice(0, 400)}` : ''}`);
    }
    steps.push({ id: 'composition-matplotlib', status: 'COMPLETED', detail: (figures.stdout ?? '').trim().split('\n').pop() ?? 'ok' });
    log(steps.at(-1)!.detail);
  }

  currentStage = 'decisions';
  const analyticsPath = path.join(staging, 'analytics.json');
  const analytics = fs.existsSync(analyticsPath)
    ? AnalyticsSchema.parse(JSON.parse(fs.readFileSync(analyticsPath, 'utf8')))
    : null;
  const mlModels: Array<{ slug: string; model: MlModel }> = analytics
    ? analytics.decision_trees.tasks
        .filter((t): t is typeof t & { model: NonNullable<typeof t.model> } => t.status === 'COMPUTED' && t.model !== null)
        .map((t) => ({ slug: t.task_id, model: t.model as unknown as MlModel }))
    : [];

  const decisions = await buildDecisionArtifact({
    production,
    remodeling,
    graph,
    deployment_status: deployment.status,
    source_timestamp: production.identity.committed_at ?? audit.generated_at,
    stats,
    audit,
    qaProduction: qa.production,
    qaRemodeling: qa.remodeling,
    creative,
    generated_at: audit.generated_at,
    models: mlModels,
  });
  write('decisions.json', decisions);
  steps.push({
    id: 'decisions',
    status: 'COMPLETED',
    detail: `${decisions.summary.trees_total} trees, ${decisions.summary.paths_total} paths, ${decisions.summary.evaluations_total} evaluations, ${decisions.summary.model_trees_total} fitted model trees, digest ${decisions.semantic_digest.slice(0, 16)}`,
  });
  log(steps.at(-1)!.detail);

  // Contract gates: every artifact must validate before anything is published.
  currentStage = 'contracts';
  const gates: Array<[string, z.ZodType]> = [
    ['audit.json', AuditSchema], ['observations.json', StatisticsDatasetSchema], ['qa.json', QaReportSchema], ['graph.json', GraphSchema], ['creative.json', CreativeArtifactSchema], ['lifecycle.json', FindingLifecycleArtifactSchema], ['remediation.json', RemediationEvidenceArtifactSchema], ['patch-proposals.json', PatchProposalArtifactSchema], ['composition.json', CompositionSchema], ['decisions.json', DecisionArtifactSchema],
    ...(fs.existsSync(analyticsPath) ? [['analytics.json', AnalyticsSchema] as [string, z.ZodType]] : []),
    ['civilization.json', CivilizationArtifactSchema],
  ];
  for (const [name, schema] of gates) {
    const parsed = schema.safeParse(JSON.parse(fs.readFileSync(path.join(staging, name), 'utf8')));
    if (!parsed.success) throw new Error(`Contract violation in ${name}: ${parsed.error.issues.slice(0, 3).map((i) => `${i.path.join('/')}: ${i.message}`).join('; ')}`);
  }
  steps.push({ id: 'contracts', status: 'COMPLETED', detail: `${gates.length} artifacts validated` });

  const listFiles = (dir: string, prefix = ''): string[] => fs.readdirSync(dir, { withFileTypes: true }).flatMap((d) =>
    d.isDirectory() ? listFiles(path.join(dir, d.name), `${prefix}${d.name}/`) : [`${prefix}${d.name}`]);
  const files = listFiles(staging).filter((f) => f !== 'manifest.json').sort().map((name) => {
    const bytes = fs.readFileSync(path.join(staging, name));
    return { path: name, bytes: bytes.byteLength, sha256: sha256Hex(bytes) };
  });
  const manifest = {
    schema_version: 'reltroner-statistics-artifacts.v1' as const,
    mode: 'SOURCE_PINNED' as const,
    generated_at: audit.generated_at,
    rules_version: audit.rules_version,
    semantic_digest: audit.semantic_digest,
    sources: audit.sources,
    deployment: { status: deployment.status, deployed_sha: deployment.deployed_sha },
    github: { authenticated: client.authenticated, requests: client.requests, cache_hits: cache.hits, cache_misses: cache.misses },
    steps,
    files,
  };
  ArtifactManifestSchema.parse(manifest);
  write('manifest.json', manifest);

  promoteStagingArtifacts({
    stagingDir: staging,
    liveDir: live,
    previousDir: previous,
  });
  process.stdout.write(`${JSON.stringify({
    status: 'ARTIFACTS_GENERATED_NOT_DEPLOYED',
    production: production.identity.commit_sha,
    remodeling: remodeling.identity.commit_sha,
    deployment: deployment.status,
    semantic_digest: audit.semantic_digest,
    steps: steps.map((s) => `${s.id}: ${s.status}`),
  }, null, 2)}\n`);
} catch (err) {
  // Strictly preserve last-known-good artifacts/: clean up staging only and write isolated diagnostics outside artifacts/ and dist/.
  fs.rmSync(staging, { recursive: true, force: true });
  try {
    const lkg = readLastKnownGoodManifest(live);
    const report = buildDiagnosticReport({
      run_id: runId,
      generated_at: new Date().toISOString(),
      statistics_commit: statisticsCommit,
      attempted_sources: {
        production_sha: attemptedProductionSha,
        remodeling_sha: attemptedRemodelingSha,
      },
      last_verified_sources: {
        production_sha: lkg.production_sha,
        remodeling_sha: lkg.remodeling_sha,
        manifest_sha256: lkg.manifest_sha256,
        verified_at: lkg.verified_at,
      },
      failure_stage: currentStage,
      error: err,
      local_artifacts_intact: lkg.local_artifacts_intact,
      local_manifest_sha256: lkg.manifest_sha256,
    });
    const written = writePipelineDiagnosticReport({
      diagnosticsDir,
      artifactsDir: live,
      previousArtifactsDir: previous,
      distDir: path.join(ROOT, 'dist'),
      report,
    });
    log(`DEGRADED_RUN_BLOCKED stage=${report.failure_stage} category=${report.failure_category} code=${report.failure_code} lkg_intact=${report.last_known_good_preserved.local_artifacts_intact} diagnostic=${written.jsonPath}`);
    log(`Sanitized detail: ${report.sanitized_explanation}`);
  } catch (diagErr) {
    log(`DEGRADED_RUN_BLOCKED stage=${currentStage} (diagnostic emission error: ${formatSanitizedErrorMessage(diagErr, 500)})`);
  }
  process.exit(1);
}
