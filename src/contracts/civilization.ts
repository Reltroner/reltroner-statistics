import { z } from 'zod';
import { CIVILIZATION_DOMAINS, compareCivilizationDecimals } from '../domain/civilization.ts';

const Domain = z.enum(Object.keys(CIVILIZATION_DOMAINS) as [keyof typeof CIVILIZATION_DOMAINS, ...(keyof typeof CIVILIZATION_DOMAINS)[]]);
const slug = z.string().regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/);
const objectSha = z.string().regex(/^[a-f0-9]{40}$/);
const sha256 = z.string().regex(/^[a-f0-9]{64}$/);
const decimal = z.string().regex(/^-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?$/).max(100);
const route = z.object({ domain: Domain, submodel: slug });
const Cell = z.union([z.string(), z.boolean(), z.null(), z.strictObject({ decimal })]);
const Table = route.extend({ rows: z.array(z.record(z.string(), Cell)).min(1) });
const receipt = z.object({
  ratification_id: z.string(), authorization_id: z.literal('RS-IC-MATH-RAT-001'),
  source_dataset_id: z.string(), source_dataset_sha256: sha256, metric_id: z.string(),
  model_version: z.string(), source_pointer: z.string(), source_status: z.literal('DISCOVERY'),
  effective_status: z.literal('DERIVED_RATIFIED'), value_kind: z.literal('CONDITIONAL_DESIGN'),
  unit: z.string(), decimal_result: decimal, period: z.string(), formula_id: z.string(),
  formula_pointer: z.string(), inputs: z.record(z.string(), decimal), dependency_pointers: z.array(z.string()),
  checks: z.array(z.string()).min(1), engineering_limit: z.string(),
});

export const CivilizationSourceSchema = z.object({
  schema_version: z.literal('reltroner-civilization-source.v1'), country_id: slug,
  source: z.object({ dataset_id: z.string(), dataset_sha256: sha256, file_sha256: z.record(z.string(), sha256),
    original_language: z.string(), source_owner: z.literal('Reltroner/reltroner-studio') }),
  metadata: z.looseObject({ dataset_id: z.string(), version: z.string(), language: z.literal('en'), scope: z.string() }),
  tables: z.record(z.string().regex(/^[A-Za-z0-9_]+$/), Table), metric_routes: z.record(z.string(), route),
  validation: z.object({ verified_recorded_operand_pairs: z.number().int().nonnegative(), independent_checks: z.array(z.string()) }),
  ratification_events: z.array(receipt),
}).superRefine((source, ctx) => {
  const reject = (message: string) => ctx.addIssue({ code: 'custom', message });
  if (source.source.dataset_id !== source.metadata.dataset_id || source.source.file_sha256['dataset.json'] !== source.source.dataset_sha256) {
    reject('Dataset provenance differs across the source ledger');
  }
  const metrics = source.tables.metrics?.rows ?? [];
  const ids = new Set(metrics.map((row) => row.id));
  if (ids.size !== metrics.length || metrics.length !== Object.keys(source.metric_routes).length ||
      !metrics.every((row) => typeof row.id === 'string' && Object.hasOwn(source.metric_routes, row.id))) {
    reject('Every source metric must have exactly one primary route');
  }
  const receiptIds = new Set<string>();
  const receiptMetrics = new Set<string>();
  const dependencies = new Map<string, string[]>();
  for (const event of source.ratification_events) {
    const index = metrics.findIndex((row) => row.id === event.metric_id);
    const row = metrics[index];
    const value = row?.value;
    const formulaIndex = /^\/tables\/formula_registry\/(0|[1-9]\d*)$/.exec(event.formula_pointer)?.[1];
    const formula = formulaIndex === undefined ? undefined : source.tables.formula_registry?.rows[Number(formulaIndex)];
    const pointers = new Set(event.dependency_pointers);
    const upstream: string[] = [];
    const validDependencies = pointers.size > 0 && pointers.size === event.dependency_pointers.length && [...pointers].every((pointer) => {
      const [, table, rowIndex, field] = /^\/tables\/([A-Za-z0-9_]+)\/(0|[1-9]\d*)\/([A-Za-z0-9_]+)$/.exec(pointer) ?? [];
      if (!table || !rowIndex || !field) return false;
      const rows = Object.hasOwn(source.tables, table) ? source.tables[table]?.rows : undefined;
      const dependency = rows?.[Number(rowIndex)];
      const operand = dependency && Object.hasOwn(dependency, field) ? dependency[field] : undefined;
      if (!operand || typeof operand !== 'object') return false;
      if (table !== 'metrics') return true;
      if (field !== 'value' || typeof dependency?.id !== 'string' || dependency.id === event.metric_id) return false;
      upstream.push(dependency.id);
      return true;
    });
    if (receiptIds.has(event.ratification_id) || receiptMetrics.has(event.metric_id) || !row ||
        row.status !== event.source_status || row.unit !== event.unit ||
        event.source_pointer !== `/tables/metrics/${index}/value` ||
        !value || typeof value !== 'object' || compareCivilizationDecimals(value.decimal, event.decimal_result) !== 0 ||
        !formula || formula.formula_id !== event.formula_id || formula.unit !== event.unit || !validDependencies ||
        event.source_dataset_id !== source.source.dataset_id || event.source_dataset_sha256 !== source.source.dataset_sha256) {
      reject(`Invalid or duplicate ratification receipt for ${event.metric_id}`);
    }
    receiptIds.add(event.ratification_id);
    receiptMetrics.add(event.metric_id);
    dependencies.set(event.metric_id, upstream);
  }
  const closed = new Set([...ids].filter((id): id is string => typeof id === 'string' && !receiptMetrics.has(id)));
  while (dependencies.size > 0) {
    const ready = [...dependencies].filter(([, upstream]) => upstream.every(id => closed.has(id)));
    if (ready.length === 0) {
      reject('Cyclic executable ratification dependencies');
      break;
    }
    for (const [id] of ready) {
      closed.add(id);
      dependencies.delete(id);
    }
  }
});

export const PlanetarySdiSchema = z.object({
  schema_version: z.literal('reltroner-planetary-sdi.v1'), revision: z.string(), authority: z.string(),
  cohort: z.string(), source_path: z.literal('content/places/the-galaxy.md'),
  worlds: z.array(z.object({ id: slug, name: z.string(), sdi: z.string().regex(/^(?:0\.\d{3}|1\.000)$/),
    authority: z.enum(['NCCM_V6.5', 'CREATOR_RATIFIED']) })).min(1),
}).refine((value) => new Set(value.worlds.map((world) => world.id)).size === value.worlds.length, 'Duplicate planet identity');

const provenance = z.object({ path: z.string(), blob_sha: objectSha });
export const CivilizationArtifactSchema = z.object({
  schema_version: z.literal('reltroner-civilization-artifact.v1'),
  source: z.object({ repository: z.literal('Reltroner/reltroner-studio'), commit_sha: objectSha }),
  countries: z.array(z.object({ ...provenance.shape, dataset: CivilizationSourceSchema })),
  planetary_sdi: z.object({ ...provenance.shape, ledger: PlanetarySdiSchema }).nullable(),
});

export type CivilizationArtifact = z.infer<typeof CivilizationArtifactSchema>;
export type CivilizationCell = z.infer<typeof Cell>;
export type CivilizationDomain = z.infer<typeof Domain>;
