import type { NarrativeEntityKind, NarrativeRelationship, NarrativeRelationshipType } from '../../domain/creative.ts';
import { plainText } from '../evidence.ts';
import { slug } from '../observations.ts';

export const CUTTER_RECORD_PATH = 'content/events/cutter-rediscovery.md';

export const CUTTER_ENTITIES = new Map<string, readonly [NarrativeEntityKind, string]>([
  ['Cut', ['character', 'cut']],
  ['Scot Stetson', ['character', 'scot-stetson']],
  ['Schrödinger Cutter', ['character', 'schrodinger-cutter']],
  ['Archimedes Cutter', ['character', 'archimedes-cutter']],
  ['Michelognale Cutter', ['character', 'michelognale-cutter']],
  ['Cutter Glouster', ['character', 'cutter-glouster']],
  ['Dr. Westley Watson', ['character', 'westley-watson']],
  ['Stelpadland', ['nation', 'stelpadland']],
  ['Depcutland', ['nation', 'depcutland']],
  ['Kalgered', ['nation', 'kalgered']],
  ['Cistheta', ['world', 'cistheta']],
]);

export function historicalEventId(label: string, proposed: boolean): string {
  return `nar:event:${slug(label)}${proposed ? ':remodeling' : ''}`;
}

const ROLE = new Map<string, NarrativeRelationshipType>([
  ['Founding Father', 'FOUNDED'],
  ['Official Co-Founder', 'CO_FOUNDED'],
  ['Collaborated with', 'COLLABORATED_WITH'],
  ['Led', 'LED'],
  ['Led verification of', 'LED'],
  ['Participated in', 'PARTICIPATES_IN'],
  ['Evaluated', 'INSTITUTIONAL_RELATION'],
  ['Assisted verification of', 'INSTITUTIONAL_RELATION'],
  ['Pursued diplomatic relations with', 'INSTITUTIONAL_RELATION'],
]);

interface RecordRow {
  line: number;
  quote: string;
  fields: string[];
}

function rows(lines: string[], heading: string, header: string): RecordRow[] {
  const start = lines.indexOf(heading);
  const columns = lines.indexOf(header, start + 1);
  if (start < 0 || columns !== start + 2) throw new Error(`Missing historical table ${heading}`);
  if (!/^\|[| :\-]+\|$/.test(lines[columns + 1] ?? '')) throw new Error(`Malformed historical table ${heading}`);
  const data = [];
  for (let i = columns + 2; i < lines.length; i++) {
    const quote = lines[i]!;
    if (!quote.startsWith('|')) break;
    const fields = quote.split('|').slice(1, -1).map(field => field.trim());
    if (fields.length !== header.split('|').length - 2 || fields.some(field => !field)) {
      throw new Error(`Invalid historical record at line ${i + 1}`);
    }
    data.push({ line: i + 1, quote, fields });
  }
  if (!data.length) throw new Error(`Empty historical table ${heading}`);
  return data;
}

export function parseHistoricalRecord(lines: string[]) {
  const chronology = rows(lines, '## Timeline', '| Canon period | Event / constraint |');
  const labels = new Map([
    ['First Depeisitian Arrival', 'First Depeisitian Arrival'],
    ['Early Cutter investigation', 'Early Cutter Investigation'],
    ['Archimedes solves the mystery', 'Cutter Rediscovery'],
    ['First Depeisit Wave', 'First Depeisit Wave'],
    ['Cisthetan emissaries reach Asthortera', 'Cisthetan Emissaries Reach Asthortera'],
    ['Maple Concord', 'Maple Concord'],
    ['Depeisit–Cistheta Pact', 'Depeisit–Cistheta Pact'],
  ]);
  const seen = new Set<string>();
  const events = chronology.flatMap(row => {
    const [period, description] = row.fields as [string, string];
    const entry = [...labels].find(([prefix]) => description.startsWith(prefix));
    if (!entry) return [];
    const year = /^(\d{4}) BAC$/.exec(period)?.[1];
    if (!year || seen.has(entry[0])) throw new Error(`Missing or duplicate BAC milestone at line ${row.line}`);
    seen.add(entry[0]);
    return [{ label: entry[1], year: Number(year), description, row }];
  });
  if (seen.size !== labels.size || events.some((event, i) => i > 0 && event.year >= events[i - 1]!.year)) {
    throw new Error('Historical milestones are missing, duplicated or out of BAC order');
  }

  const ancestry = rows(lines, '## Biological ancestry', '| Ancestor | Descendant | Relationship | Generational depth |');
  const parents = new Map<string, Set<string>>();
  const ancestorEdges = ancestry.map(row => {
    const [source, target, role, depth] = row.fields as [string, string, string, string];
    if (!(role === 'Biological great-grandparent' ? depth === '3' :
      (role === 'Biological ancestor' || role === 'Direct lineal biological ancestor') && depth === 'Unknown')) {
      throw new Error(`Unsupported biological relationship at line ${row.line}`);
    }
    const ancestors = parents.get(target) ?? new Set<string>();
    if (ancestors.has(source)) throw new Error(`Duplicate ancestry at line ${row.line}`);
    ancestors.add(source);
    parents.set(target, ancestors);
    return { type: 'BIOLOGICAL_ANCESTOR_OF' as const, source, target, role, depth, row };
  });
  const closed = new Set<string>();
  const walk = (name: string, visited: Set<string>) => {
    if (visited.has(name)) throw new Error('Cyclic biological ancestry');
    if (closed.has(name)) return;
    visited.add(name);
    for (const parent of parents.get(name) ?? []) walk(parent, visited);
    visited.delete(name);
    closed.add(name);
  };
  for (const name of parents.keys()) walk(name, new Set());

  const stated = rows(lines, '## Historical relationships', '| Person or polity | Relationship | Person, polity or event |').map(row => {
    const [source, role, target] = row.fields as [string, string, string];
    const type = ROLE.get(role);
    if (!type || source === target) throw new Error(`Unsupported historical relationship at line ${row.line}`);
    return { type, source, target, role, depth: null, row };
  });
  return { events, edges: [...ancestorEdges, ...stated] };
}

export function verifyHistoricalAttribution(r: NarrativeRelationship, record: ReturnType<typeof parseHistoricalRecord>): boolean {
  const proposed = r.source_side === 'remodeling';
  if (r.verification !== (proposed ? 'DECLARED_PROVENANCE' : 'VERIFIED_SOURCE_GROUNDED')) return false;
  const cites = (row: RecordRow) => r.evidence_line === row.line && r.evidence_quote === plainText(row.quote);
  const eventId = (label: string) => historicalEventId(label, proposed);
  if (r.type === 'PRECEDES' && r.causal_class === 'CHRONOLOGICAL') {
    const index = record.events.findIndex(event => eventId(event.label) === r.source_id);
    const first = record.events[index];
    const next = record.events[index + 1];
    return !!first && !!next && eventId(next.label) === r.target_id && first.year > next.year && cites(first.row);
  }
  if (r.causal_class !== 'HISTORICAL_CONTEXT') return false;
  const entityId = (name: string) => {
    if (record.events.some(event => event.label === name)) return eventId(name);
    const identity = CUTTER_ENTITIES.get(name);
    return identity ? `nar:${identity[0]}:${identity[1]}` : null;
  };
  return record.edges.some(edge => edge.type === r.type && entityId(edge.source) === r.source_id &&
    entityId(edge.target) === r.target_id && cites(edge.row) &&
    r.rationale === (edge.depth ? `${edge.role}. Generational depth: ${edge.depth}.` : `${edge.role}.`));
}
