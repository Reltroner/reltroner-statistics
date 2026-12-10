/** Read-only, explicit source-pair qualification for the v2.8 fashion promotion.
 * This is not a new canon store, census, or deployment verifier. No source is mutated.
 */
import type { SourceSnapshot } from './comparator.ts';
import { readLines, readJsonBlob } from './evidence.ts';
import { parseFrontmatter } from './markdown.ts';
import { isComparedPath } from './scope.ts';
import { NCCM_DATASET_PATH } from './observations.ts';

const MASTER = 'content/principles/reltroner-studio-master-source-of-truth.md';
const REGISTER = 'content/principles/civilizational-systems-worldbuilding-asthortera.md';
const FASHION = '## National Fashion Identity — Creator-Ratified Cultural Baseline';
const CATALOG_LINK = 'and [national-profile catalog](../factions/README.md) identify';
const LOCAL_LINK = 'and the national profiles linked in this register identify';

type Row = { path: string; production_blob_sha: string | null; remodeling_blob_sha: string | null; match: boolean };
function section(lines: string[], heading: string): string | null {
  const hits = lines.flatMap((line, i) => line === heading ? [i] : []);
  if (hits.length !== 1) return null;
  const start = hits[0]!;
  const level = heading.match(/^#+/)?.[0].length ?? 0;
  let end = start + 1;
  while (end < lines.length && !new RegExp('^#{1,' + level + '}[ \\t]').test(lines[end]!)) end++;
  return lines.slice(start, end).join('\n').trimEnd();
}
function roster(value: unknown): string[] {
  if (!value || typeof value !== 'object') throw Error('Invalid NCCM roster');
  const doc = value as Record<string, unknown>;
  if (!Array.isArray(doc.countries_14) || !Array.isArray(doc.countries_5)) throw Error('Missing NCCM country arrays');
  const paths = [...doc.countries_14, ...doc.countries_5].map((entry: unknown) => {
    if (!entry || typeof entry !== 'object') throw Error('Invalid NCCM country');
    const p = (entry as Record<string, unknown>).source;
    if (typeof p !== 'string' || !/^content\/factions\/[a-z0-9-]+\.md$/.test(p) || !isComparedPath(p)) throw Error('Invalid national source path');
    return p;
  }).sort();
  if (paths.length !== 19 || new Set(paths).size !== paths.length) throw Error('Expected 19 distinct v2.8 national profiles');
  return paths;
}
function registerRows(lines: string[], paths: string[]): boolean {
  const rows = lines.flatMap(line => {
    const m = /^\| \[[^\]]+\]\(\.\.\/factions\/([a-z0-9-]+\.md)\) \|.*\| R \|$/.exec(line);
    return m ? ['content/factions/' + m[1]] : [];
  }).sort();
  return JSON.stringify(rows) === JSON.stringify(paths);
}
export async function verifyFashionSourceParity(production: SourceSnapshot, remodeling: SourceSnapshot) {
  if (production.identity.side !== 'production' || remodeling.identity.side !== 'remodeling') throw Error('Invalid source roles');
  const [pLedger, rLedger] = await Promise.all([readJsonBlob(production, NCCM_DATASET_PATH), readJsonBlob(remodeling, NCCM_DATASET_PATH)]);
  if (!pLedger.ok || !rLedger.ok) throw Error('NCCM roster unavailable');
  const paths = roster(pLedger.value);
  if (JSON.stringify(paths) !== JSON.stringify(roster(rLedger.value))) throw Error('NCCM national source rosters differ');
  const rows: Row[] = [];
  for (const path of [MASTER, REGISTER, ...paths]) {
    const [p, r] = await Promise.all([readLines(production, path), readLines(remodeling, path)]);
    let match = false;
    if (p && r) {
      if (path === MASTER) {
        const pf = parseFrontmatter(p.join('\n')), rf = parseFrontmatter(r.join('\n'));
        match = pf.ok && rf.ok && pf.value?.version === '2.8' && rf.value?.version === '2.8'
          && p.join('\n') === r.join('\n') && p.some(l => l.startsWith('## 15.9 Asthorteran Fashion Culture'));
      } else if (path === REGISTER) {
        const pText = p.join('\n'), rText = r.join('\n');
        match = registerRows(p, paths) && registerRows(r, paths)
          && pText.includes('version 2.8') && rText.includes('version 2.8')
          && (pText === rText || pText === rText.replace(CATALOG_LINK, LOCAL_LINK));
      } else {
        const ps = section(p, FASHION), rs = section(r, FASHION);
        match = ps !== null && rs !== null && ps === rs && ps.includes('**National fashion:') && ps.includes('**Civilizational Identity Resonance.**');
      }
    }
    rows.push({ path, production_blob_sha: production.entries.get(path)?.sha ?? null, remodeling_blob_sha: remodeling.entries.get(path)?.sha ?? null, match });
  }
  return {
    status: rows.every(row => row.match) ? 'SOURCE_PARITY_PASS' : 'SOURCE_PARITY_FAIL',
    production: production.identity,
    remodeling: remodeling.identity,
    national_profiles: paths.length,
    matched_profiles: rows.slice(2).filter(row => row.match).length,
    rows,
    boundary: 'Pinned source-content parity only; not merge, deployment, census, or canon-promotion evidence.',
  } as const;
}
