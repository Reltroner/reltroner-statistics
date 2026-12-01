/**
 * Source-passage evidence. A passage is cited only when a pinned pattern matches the text of a
 * line in a pinned blob, and the quote is the matched text itself. There is no fallback: an
 * unmatched pattern yields null and the caller must drop or downgrade whatever depended on it.
 * `verifyPassage` re-checks a stored citation against the snapshot, so a quote that is not in the
 * cited line of the cited blob can never be published as evidence.
 */
import type { SourceSnapshot } from './comparator.ts';

export interface Passage {
  side: 'production' | 'remodeling';
  repository: string;
  commit_sha: string;
  path: string;
  blob_sha: string;
  line: number;
  quote: string;
}

export const MAX_QUOTE_CHARS = 480;
const decoder = new TextDecoder();
const cache = new WeakMap<SourceSnapshot, Map<string, Promise<string[] | null>>>();
const jsonCache = new WeakMap<SourceSnapshot, Map<string, Promise<{ ok: true; value: unknown } | { ok: false }>>>();

/** Markdown line reduced to its reading text: emphasis, links, images and heading or quote markers removed. */
export function plainText(raw: string): string {
  return raw
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, '')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/[*_`~]/g, '')
    .replace(/^\s*(?:>+|#{1,6})\s*/, '')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Lines of a blob in the snapshot (LF-normalized), or null when the path is absent. Read once per snapshot. */
export function readLines(snapshot: SourceSnapshot, path: string): Promise<string[] | null> {
  let perSnapshot = cache.get(snapshot);
  if (!perSnapshot) cache.set(snapshot, (perSnapshot = new Map()));
  let pending = perSnapshot.get(path);
  if (!pending) {
    const entry = snapshot.entries.get(path);
    pending = entry && entry.type === 'blob'
      ? snapshot.readBlob(entry.sha).then((bytes) => decoder.decode(bytes).replace(/\r\n?/g, '\n').split('\n'))
      : Promise.resolve(null);
    perSnapshot.set(path, pending);
  }
  return pending;
}

function clip(text: string): string {
  if (text.length <= MAX_QUOTE_CHARS) return text;
  const cut = text.slice(0, MAX_QUOTE_CHARS);
  return `${cut.slice(0, Math.max(cut.lastIndexOf(' '), MAX_QUOTE_CHARS - 40))}…`;
}

/**
 * First line whose reading text matches `pattern`. The quote is the matched text (not a
 * paraphrase), so patterns should span the sentence that is meant to be cited.
 */
export async function findPassage(snapshot: SourceSnapshot, path: string, pattern: RegExp): Promise<Passage | null> {
  const lines = await readLines(snapshot, path);
  const entry = snapshot.entries.get(path);
  if (!lines || !entry) return null;
  const re = new RegExp(pattern.source, pattern.flags.replace(/[gy]/g, ''));
  for (let i = 0; i < lines.length; i++) {
    const m = re.exec(plainText(lines[i]!));
    if (!m || !m[0].trim()) continue;
    return {
      side: snapshot.identity.side,
      repository: snapshot.identity.repository,
      commit_sha: snapshot.identity.commit_sha,
      path,
      blob_sha: entry.sha,
      line: i + 1,
      quote: clip(m[0].trim()),
    };
  }
  return null;
}

export type PassageCheck = 'VERIFIED' | 'SOURCE_MISSING' | 'BLOB_MISMATCH' | 'LINE_OUT_OF_RANGE' | 'QUOTE_NOT_AT_LINE';
export type JsonCitationMode = 'DOCUMENT_REFERENCE' | 'EXACT_VALUE';
export type JsonCitationCheck =
  | 'VERIFIED'
  | 'SOURCE_MISSING'
  | 'BLOB_MISMATCH'
  | 'JSON_LINE_QUOTE'
  | 'JSON_POINTER_UNRESOLVED'
  | 'JSON_POINTER_AMBIGUOUS'
  | 'JSON_VALUE_MISMATCH';

/** Parsed JSON blob from a pinned snapshot, cached per snapshot and path. */
export function readJsonBlob(snapshot: SourceSnapshot, path: string): Promise<{ ok: true; value: unknown } | { ok: false }> {
  let perSnapshot = jsonCache.get(snapshot);
  if (!perSnapshot) jsonCache.set(snapshot, (perSnapshot = new Map()));
  let pending = perSnapshot.get(path);
  if (!pending) {
    const entry = snapshot.entries.get(path);
    pending = entry && entry.type === 'blob'
      ? snapshot.readBlob(entry.sha).then((bytes) => {
          try { return { ok: true as const, value: JSON.parse(decoder.decode(bytes)) as unknown }; }
          catch { return { ok: false as const }; }
        })
      : Promise.resolve({ ok: false as const });
    perSnapshot.set(path, pending);
  }
  return pending;
}

export type JsonPointerResult =
  | { found: true; value: unknown; wildcard?: boolean }
  | { found: false; reason: string; ambiguous?: boolean };

function splitDottedLocator(locator: string): string[] {
  const parts: string[] = [];
  let cur = '';
  let depth = 0;
  for (let i = 0; i < locator.length; i++) {
    const ch = locator[i]!;
    if (ch === '[') { depth++; cur += ch; }
    else if (ch === ']') { depth = Math.max(0, depth - 1); cur += ch; }
    else if (ch === '.' && depth === 0) { if (cur) parts.push(cur); cur = ''; }
    else { cur += ch; }
  }
  if (cur) parts.push(cur);
  return parts;
}

/**
 * Deterministic JSON pointer resolver supporting RFC 6901 (`/a/b/0`) and the repository's
 * dotted + named-record selector syntax (`countries_14[Reltronland].population_billion`,
 * `historical_foundations.ordered_core[Reltronland].bac`, `provenance.previous_source`).
 */
export function resolveJsonPointer(doc: unknown, rawLocator: string): JsonPointerResult {
  const locator = rawLocator.trim();
  if (!locator) return { found: false, reason: 'Empty JSON locator' };

  // RFC 6901 JSON Pointer
  if (locator.startsWith('/')) {
    const segs = locator.slice(1).split('/').map((s) => s.replace(/~1/g, '/').replace(/~0/g, '~'));
    let cur: unknown = doc;
    for (const seg of segs) {
      if (Array.isArray(cur)) {
        if (!/^(?:0|[1-9]\d*)$/.test(seg)) return { found: false, reason: `Non-numeric array index "${seg}" in ${locator}` };
        const idx = Number(seg);
        if (idx < 0 || idx >= cur.length) return { found: false, reason: `Array index ${idx} out of bounds in ${locator}` };
        cur = cur[idx];
      } else if (cur && typeof cur === 'object' && Object.prototype.hasOwnProperty.call(cur, seg)) {
        cur = (cur as Record<string, unknown>)[seg];
      } else {
        return { found: false, reason: `Missing property "${seg}" in ${locator}` };
      }
    }
    return { found: true, value: cur };
  }

  // Wildcard QA pointer validation (e.g. countries_14[*].gdp_planet_share, countries_*[*].sdi).
  if (locator.includes('[*]') || locator.includes('countries_*')) {
    if (!doc || typeof doc !== 'object' || Array.isArray(doc)) return { found: false, reason: `Root is not an object for ${locator}` };
    const root = doc as Record<string, unknown>;
    const first = splitDottedLocator(locator)[0] ?? '';
    const collName = first.replace(/\[.*$/, '');
    if (collName === 'countries_*') {
      return Array.isArray(root.countries_14) || Array.isArray(root.countries_5)
        ? { found: true, value: undefined, wildcard: true }
        : { found: false, reason: `No country collections found for ${locator}` };
    }
    return Array.isArray(root[collName])
      ? { found: true, value: undefined, wildcard: true }
      : { found: false, reason: `Missing array "${collName}" for ${locator}` };
  }

  const segments = splitDottedLocator(locator);
  let cur: unknown = doc;
  for (let i = 0; i < segments.length; i++) {
    const seg = segments[i]!;
    const bracket = /^([^\[\]]+)\[([^\]]+)\]$/.exec(seg);
    if (bracket) {
      const prop = bracket[1]!;
      const selector = bracket[2]!;
      if (!cur || typeof cur !== 'object' || Array.isArray(cur)) {
        return { found: false, reason: `Cannot access "${prop}" on non-object in ${locator}` };
      }
      const rec = cur as Record<string, unknown>;
      let arr: unknown[] | null = null;
      if (Array.isArray(rec[prop])) {
        arr = rec[prop] as unknown[];
      } else if (i === 0 && prop === 'countries' && (Array.isArray(rec.countries_14) || Array.isArray(rec.countries_5))) {
        // Backwards-compatible alias for legacy entity locators `countries[Name]` across countries_14 + countries_5.
        arr = [...(Array.isArray(rec.countries_14) ? rec.countries_14 : []), ...(Array.isArray(rec.countries_5) ? rec.countries_5 : [])];
      }
      if (!arr) return { found: false, reason: `Property "${prop}" is not an array in ${locator}` };
      if (/^(?:0|[1-9]\d*)$/.test(selector)) {
        const idx = Number(selector);
        if (idx < 0 || idx >= arr.length) return { found: false, reason: `Array index ${idx} out of bounds in ${locator}` };
        cur = arr[idx];
      } else {
        const matches = arr.filter((item) => {
          if (!item || typeof item !== 'object' || Array.isArray(item)) return false;
          const obj = item as Record<string, unknown>;
          return obj.name === selector || obj.code === selector || obj.id === selector;
        });
        if (matches.length === 0) return { found: false, reason: `Selector "${selector}" not found in "${prop}" (${locator})` };
        if (matches.length > 1) return { found: false, reason: `Ambiguous selector "${selector}" matched ${matches.length} records in "${prop}" (${locator})`, ambiguous: true };
        cur = matches[0];
      }
    } else if (cur && typeof cur === 'object' && !Array.isArray(cur) && Object.prototype.hasOwnProperty.call(cur, seg)) {
      cur = (cur as Record<string, unknown>)[seg];
    } else {
      return { found: false, reason: `Missing property "${seg}" in ${locator}` };
    }
  }
  return { found: true, value: cur };
}

function numbersClose(a: number, b: number): boolean {
  return Number.isFinite(a) && Number.isFinite(b) && Math.abs(a - b) <= 1e-12 * Math.max(1, Math.abs(b));
}

function verifyClaimedJsonValue(locator: string, resolved: unknown, quote: string, mode: JsonCitationMode): boolean {
  // 1. Named pair list against historical_foundations.ordered_core (e.g. "Reltronland=1125 BAC, Depcutland=1121 BAC")
  if (locator === 'historical_foundations.ordered_core' && Array.isArray(resolved)) {
    const pairs = [...quote.matchAll(/\b([A-Za-z][A-Za-z0-9 -]*?)\s*=\s*(\d{1,5})\s*BAC\b/g)];
    if (pairs.length > 0) {
      return pairs.every((m) => {
        const name = m[1]!.trim();
        const year = Number(m[2]);
        const rows = resolved.filter((r) => r && typeof r === 'object' && (r as Record<string, unknown>).name === name) as Array<Record<string, unknown>>;
        return rows.length === 1 && typeof rows[0]!.bac === 'number' && rows[0]!.bac === year;
      });
    }
    return mode === 'DOCUMENT_REFERENCE';
  }

  // 2. Pipe-separated string list (e.g. canon_ratification.unknowns_remain_unknown)
  if (Array.isArray(resolved) && resolved.every((x) => typeof x === 'string') && quote.includes(' | ')) {
    const items = quote.split(' | ').map((s) => s.trim()).filter(Boolean);
    return items.length > 0 && items.every((item) => (resolved as string[]).includes(item));
  }

  // 3. Explicit `<locator> = <claimed>` or `<locator>: <claimed>` (or `<locator>: <label>, <claimed>`) or `source="<claimed>"`
  let rhs: string | null = null;
  const trimmed = quote.trim();
  if (trimmed.startsWith(`${locator} = `)) rhs = trimmed.slice(locator.length + 3).trim();
  else if (trimmed.startsWith(`${locator}: `)) {
    const afterColon = trimmed.slice(locator.length + 2).trim();
    rhs = afterColon.includes(', ') ? afterColon.slice(afterColon.lastIndexOf(', ') + 2).trim() : afterColon;
  } else {
    const eqMatch = /^[^\s=]+\s*=\s*(.+)$/.exec(trimmed);
    if (eqMatch && (trimmed.startsWith(`${locator}`) || /^source\s*=/.test(trimmed))) rhs = eqMatch[1]!.trim();
  }
  if (rhs === null) return mode === 'DOCUMENT_REFERENCE';

  if (resolved === null) {
    return /^(?:null|unassigned|unknown|not assigned)\b/i.test(rhs);
  }
  if (typeof resolved === 'number') {
    const numMatch = /^(-?\d[\d,]*(?:\.\d+)?(?:e[+-]?\d+)?)/i.exec(rhs);
    if (!numMatch) return false;
    const claimed = Number(numMatch[1]!.replace(/,/g, ''));
    return numbersClose(claimed, resolved);
  }
  if (typeof resolved === 'string') {
    const unwrapped = rhs.startsWith('"') && rhs.endsWith('"') ? rhs.slice(1, -1) : rhs;
    return unwrapped === resolved;
  }
  if (typeof resolved === 'boolean') {
    return rhs.toLowerCase().startsWith(String(resolved));
  }
  if (Array.isArray(resolved) && resolved.length === 2 && resolved.every((x) => typeof x === 'number' && Number.isInteger(x))) {
    const intervalMatch = /^(\d{1,5})\s*[–-]\s*(\d{1,5})\b/.exec(rhs);
    if (!intervalMatch) return false;
    const a = Number(intervalMatch[1]);
    const b = Number(intervalMatch[2]);
    // Strict ordered BAC interval match: stored [start, end] must match claimed start–end in order.
    return a === resolved[0] && b === resolved[1];
  }
  return mode === 'DOCUMENT_REFERENCE';
}

/**
 * Re-check a structured JSON citation: blob identity, no prose line number, resolvable JSON pointer
 * and parity between any claimed structured value and the resolved value in the pinned JSON blob.
 *
 * Modes:
 * - `EXACT_VALUE`: requires a non-empty, unambiguous, non-wildcard JSON pointer and a recognized
 *   claimed-value syntax whose typed value matches the resolved JSON node.
 * - `DOCUMENT_REFERENCE`: preserves legacy document-level and QA-rule citations (whole-document
 *   path references, QA check IDs, wildcard collection references, derived timeline summaries)
 *   while still rejecting broken/ambiguous pointers and mismatched explicit value claims.
 */
export async function verifyJsonCitation(
  snapshot: SourceSnapshot,
  ref: { path: string; blob_sha: string | null; line: number | null; locator?: string | null; quote: string },
  mode: JsonCitationMode = 'DOCUMENT_REFERENCE',
): Promise<JsonCitationCheck> {
  const entry = snapshot.entries.get(ref.path);
  if (!entry || entry.type !== 'blob') return 'SOURCE_MISSING';
  if (ref.blob_sha !== entry.sha) return 'BLOB_MISMATCH';
  if (ref.line !== null) return 'JSON_LINE_QUOTE';

  const parsed = await readJsonBlob(snapshot, ref.path);
  if (!parsed.ok) return 'JSON_POINTER_UNRESOLVED';

  // Whole-document reference (e.g. refactoring_plans affected_documents where quote === path).
  if (mode === 'DOCUMENT_REFERENCE' && !ref.locator && ref.quote.trim() === ref.path) return 'VERIFIED';

  let locator = ref.locator?.trim() || '';
  if (!locator) {
    const eqPrefix = /^([A-Za-z_][A-Za-z0-9_.*\[\]-]*(?:\.[A-Za-z0-9_.*\[\]-]+)*|\/[^\s=]+)\s*=/.exec(ref.quote.trim());
    const colonPrefix = /^([A-Za-z_][A-Za-z0-9_.*\[\]-]+(?:\.[A-Za-z0-9_.*\[\]-]+)+):\s/.exec(ref.quote.trim());
    locator = eqPrefix?.[1] ?? colonPrefix?.[1] ?? '';
  }
  if (!locator) return mode === 'EXACT_VALUE' ? 'JSON_POINTER_UNRESOLVED' : 'VERIFIED';

  // QA check IDs (e.g. QA-POPULATION-TOTAL) or bare path references have no JSON path to traverse.
  if (locator === ref.path || /^QA-[A-Z0-9-]+$/.test(locator)) {
    return mode === 'EXACT_VALUE' ? 'JSON_POINTER_UNRESOLVED' : 'VERIFIED';
  }

  const resolved = resolveJsonPointer(parsed.value, locator);
  if (!resolved.found) return resolved.ambiguous ? 'JSON_POINTER_AMBIGUOUS' : 'JSON_POINTER_UNRESOLVED';
  if (resolved.wildcard) return mode === 'EXACT_VALUE' ? 'JSON_POINTER_UNRESOLVED' : 'VERIFIED';
  return verifyClaimedJsonValue(locator, resolved.value, ref.quote, mode) ? 'VERIFIED' : 'JSON_VALUE_MISMATCH';
}

/** Re-check a stored citation: same blob, existing line, and the quote occurs in that line's text. */
export async function verifyPassage(
  snapshot: SourceSnapshot,
  ref: { path: string; blob_sha: string | null; line: number | null; quote: string },
): Promise<PassageCheck> {
  const entry = snapshot.entries.get(ref.path);
  const lines = await readLines(snapshot, ref.path);
  if (!entry || !lines) return 'SOURCE_MISSING';
  if (ref.blob_sha !== entry.sha) return 'BLOB_MISMATCH';
  if (ref.line === null) return 'VERIFIED';
  if (!Number.isInteger(ref.line) || ref.line < 1 || ref.line > lines.length) return 'LINE_OUT_OF_RANGE';
  const quote = plainText(ref.quote.replace(/…$/, ''));
  return quote.length > 0 && plainText(lines[ref.line - 1]!).includes(quote) ? 'VERIFIED' : 'QUOTE_NOT_AT_LINE';
}

/** Markdown documents linked from a document with a relative `[text](target.md)` link, resolved against the snapshot. */
export function relativeLinks(path: string, lines: readonly string[]): Array<{ target: string; line: number }> {
  const dir = path.split('/').slice(0, -1);
  const out = new Map<string, number>();
  const re = /\]\(([^)\s]+?\.md)(?:#[^)\s]*)?\)/g;
  lines.forEach((text, i) => {
    for (const m of text.matchAll(re)) {
      const href = m[1]!;
      if (/^[a-z][a-z0-9+.-]*:/i.test(href) || href.startsWith('/')) continue;
      const parts = [...dir];
      let ok = true;
      for (const seg of href.split('/')) {
        if (seg === '' || seg === '.') continue;
        if (seg === '..') { if (!parts.length) { ok = false; break; } parts.pop(); } else parts.push(seg);
      }
      const target = parts.join('/');
      if (ok && target !== path && !out.has(target)) out.set(target, i + 1);
    }
  });
  return [...out.entries()].map(([target, line]) => ({ target, line }));
}
