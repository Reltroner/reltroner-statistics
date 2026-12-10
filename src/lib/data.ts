/**
 * Build-time artifact access for Astro pages. Server-only: reads artifacts/ produced by the
 * pipeline, validates each file against its versioned contract and fails the build on violation.
 * Nothing here ships to the browser except what pages explicitly pass to islands.
 */
import fs from 'node:fs';
import path from 'node:path';
import type { z } from 'zod';
import { CivilizationArtifactSchema, type CivilizationArtifact } from '../contracts/civilization.ts';
import type { CreativeArtifact } from '../domain/creative.ts';
import type { FindingLifecycleArtifact } from '../domain/lifecycle.ts';
import type { RemediationEvidenceArtifact } from '../domain/remediation.ts';
import type { PatchProposalArtifact } from '../domain/patch-proposal.ts';
import type { DecisionArtifact } from '../engine/decision-intelligence/index.ts';
import type { Composition } from '../domain/composition.ts';
import type { Audit, Finding } from '../domain/finding.ts';
import type { KnowledgeGraph } from '../domain/graph.ts';
import type { Observation, StatisticsDataset } from '../domain/observation.ts';
import { AnalyticsSchema, ArtifactManifestSchema, AuditSchema, CreativeArtifactSchema, DecisionArtifactSchema, FindingLifecycleArtifactSchema, GraphSchema, PatchProposalArtifactSchema, QaReportSchema, RemediationEvidenceArtifactSchema, StatisticsDatasetSchema, CompositionSchema } from '../contracts/schemas.ts';
import type { QaCheck } from '../engine/qa.ts';

export type Analytics = z.infer<typeof AnalyticsSchema>;
export type Manifest = z.infer<typeof ArtifactManifestSchema>;
export interface QaReport { schema_version: string; production: QaCheck[]; remodeling: QaCheck[] }

const DIR = path.resolve(process.env.RELTRONER_ARTIFACTS_DIR || path.join(process.cwd(), 'artifacts'));
const cache = new Map<string, unknown>();

function load<T>(name: string, schema: z.ZodType, optional = false): T | null {
  if (cache.has(name)) return cache.get(name) as T | null;
  const file = path.join(DIR, name);
  if (!fs.existsSync(file)) {
    if (optional) { cache.set(name, null); return null; }
    throw new Error(`Missing artifact ${name}. Run "npm run pipeline" (GitHub API, read-only) before building.`);
  }
  const parsed = schema.safeParse(JSON.parse(fs.readFileSync(file, 'utf8')));
  if (!parsed.success) {
    throw new Error(`Artifact ${name} violates its contract: ${parsed.error.issues.slice(0, 3).map((i) => `${i.path.join('/')}: ${i.message}`).join('; ')}`);
  }
  cache.set(name, parsed.data);
  return parsed.data as T;
}

export const getManifest = () => load<Manifest>('manifest.json', ArtifactManifestSchema)!;
export const getAudit = () => load<Audit>('audit.json', AuditSchema)!;
export const getStats = () => load<StatisticsDataset>('observations.json', StatisticsDatasetSchema)!;
export const getQa = () => load<QaReport>('qa.json', QaReportSchema)!;
export const getGraph = () => load<KnowledgeGraph>('graph.json', GraphSchema)!;
export const getCreative = () => load<CreativeArtifact>('creative.json', CreativeArtifactSchema)!;
export const getLifecycle = () => load<FindingLifecycleArtifact>('lifecycle.json', FindingLifecycleArtifactSchema, true);
export const getRemediation = () => load<RemediationEvidenceArtifact>('remediation.json', RemediationEvidenceArtifactSchema, true);
export const getPatchProposals = () => load<PatchProposalArtifact>('patch-proposals.json', PatchProposalArtifactSchema, true);
export const getDecisions = () => load<DecisionArtifact>('decisions.json', DecisionArtifactSchema)!;
export const getComposition = () => load<Composition>('composition.json', CompositionSchema)!;
export const getCivilization = () => load<CivilizationArtifact>('civilization.json', CivilizationArtifactSchema, true);
export const getAnalytics = () => load<Analytics>('analytics.json', AnalyticsSchema, true);

export function getChartSvg(id: string): string | null {
  if (!/^[a-z0-9-]+$/.test(id)) return null;
  const file = path.join(DIR, 'charts', `${id}.svg`);
  return fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : null;
}

/** Ids of every generated chart whose id starts with one of the prefixes. */
export function chartIds(prefixes: readonly string[]): string[] {
  const dir = path.join(DIR, 'charts');
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir).filter((f) => f.endsWith('.svg')).map((f) => f.slice(0, -4)).filter((id) => /^[a-z0-9-]+$/.test(id) && prefixes.some((p) => id.startsWith(p))).sort();
}

/** Intrinsic size of generated charts (from the SVG viewBox), so images reserve their space before loading. */
export function chartDims(prefixes: readonly string[]): Record<string, [number, number]> {
  const out: Record<string, [number, number]> = {};
  for (const id of chartIds(prefixes)) {
    const m = /viewBox="0 0 ([\d.]+) ([\d.]+)"/.exec(getChartSvg(id)?.slice(0, 2000) ?? '');
    if (m) out[id] = [Math.round(Number(m[1])), Math.round(Number(m[2]))];
  }
  return out;
}

export function getContext() {
  const audit = getAudit();
  const manifest = getManifest();
  return {
    production: audit.sources.production,
    remodeling: audit.sources.remodeling,
    deployment: audit.deployment,
    rules_version: audit.rules_version,
    semantic_digest: audit.semantic_digest,
    generated_at: audit.generated_at,
    manifest,
  };
}
export type SiteContext = ReturnType<typeof getContext>;

export function findingById(id: string): Finding | undefined {
  return getAudit().findings.find((f) => f.id === id);
}

/** Current production canon values at Year 0 (no archived, proposed or evidence-only rows). */
export function currentObservations(): Observation[] {
  return getStats().observations.filter((o) => o.period.year_bac === 0 && !o.period.interval && !o.evidence && o.status !== 'ARCHIVED');
}

export function observationsFor(indicatorId: string): Observation[] {
  return currentObservations().filter((o) => o.indicator_id === indicatorId);
}

export function proposalFor(entityId: string, indicatorId: string): Observation | undefined {
  return getStats().proposals.find((o) => o.entity_id === entityId && o.indicator_id === indicatorId && o.period.year_bac === 0 && !o.period.interval);
}

export function entityName(id: string): string {
  return getStats().entities.find((e) => e.id === id)?.name ?? id;
}
