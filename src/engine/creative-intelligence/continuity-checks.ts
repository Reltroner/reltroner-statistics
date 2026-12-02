/**
 * RS-AUTO-INTEGRITY-009 Phase D.4 — Source-Grounded Entity, Institutional, Character &
 * Narrative Continuity Extraction and Cross-Document Consistency Checks.
 *
 * Reuses `ComparableFact` and feeds directly into `runFactConsistencyAudit()` (no second
 * knowledge graph or parallel ontology platform). Inspects authoritative pinned Studio and
 * Remodeling documents across characters, factions, organizations, laws, principles, places,
 * technologies, and series while strictly preserving:
 *  - Stable canonical entity identities (no display-name or filename-stem merging).
 *  - Section 10 semantic boundaries (ownership vs custody, government vs private leadership,
 *    sovereignty vs operational influence, membership vs command, alliance vs subordination,
 *    jurisdiction vs taxation, predecessor vs successor, ideological similarity vs affiliation).
 *  - Accurate folder/document typing (not all `content/laws/` are treaties; not all
 *    `content/factions/` are countries; not all organizations are sovereign institutions).
 *  - Intentional undisclosed lineages, character beliefs / unreliable narration, and
 *    remodeling proposals as non-defects.
 */

import type { EpistemicStatus } from '../../domain/status.ts';
import type {
  NarrativeAuditFinding,
  NarrativeEntity,
  NarrativePassageRef,
  NarrativeRelationship,
} from '../../domain/creative.ts';
import type { StatisticsDataset } from '../../domain/observation.ts';
import type { SourceSnapshot } from '../comparator.ts';
import { codeUnitCompare } from '../canonical.ts';
import { plainText, readLines } from '../evidence.ts';
import { parseFrontmatter } from '../markdown.ts';
import { slug } from '../observations.ts';
import type { ComparableFact, FactNarrativeFraming } from './fact-consistency.ts';
import {
  areLinkedAspectDossiers,
  checkTechCapabilityCompatibility,
  normalizeNameKey,
  resolveEntityIdentity,
  type CategoricalFactValue,
  type CategoricalPolarity,
  type ContinuityFactPredicate,
  type EntityIdentityRegistry,
} from './continuity-contracts.ts';
import { authoritativeHardBounds, parseBacAcExpression } from './temporal-contracts.ts';

const CONTINUITY_PREFIXES = [
  'content/characters/',
  'content/factions/',
  'content/organizations/',
  'content/laws/',
  'content/principles/',
  'content/places/',
  'content/technologies/',
  'content/series/',
] as const;

function isContinuityDocPath(p: string): boolean {
  if (!p.endsWith('.md')) return false;
  if (p.endsWith('/README.md')) return false;
  return CONTINUITY_PREFIXES.some((prefix) => p.startsWith(prefix));
}

function statusRank(s: EpistemicStatus): number {
  if (s === 'ARCHIVED') return 3;
  if (s === 'PROPOSED') return 2;
  if (s === 'SCENARIO' || s === 'MODEL_ESTIMATE') return 1;
  return 0;
}

function mergeSectionCtx(
  parent: { status: EpistemicStatus; framing: FactNarrativeFraming },
  local: { status: EpistemicStatus; framing: FactNarrativeFraming },
): { status: EpistemicStatus; framing: FactNarrativeFraming } {
  const status = statusRank(local.status) > statusRank(parent.status) ? local.status : parent.status;
  const framing = parent.framing !== 'AUTHORITATIVE'
    ? (local.framing === 'HISTORICAL_SUPERSEDED' ? 'HISTORICAL_SUPERSEDED' : parent.framing)
    : local.framing;
  return { status, framing };
}

function classifyHeadingCtx(heading: string): { status: EpistemicStatus; framing: FactNarrativeFraming } {
  const h = heading.toLowerCase();
  if (/\b(?:archived|superseded|legacy|pre-rebase|retired|historical snapshot|nccm\s*v[234])\b/.test(h)) {
    return { status: 'ARCHIVED', framing: 'HISTORICAL_SUPERSEDED' };
  }
  if (/\b(?:remodeling|proposal|provisional|working draft|unratified|brainstorming|planned\s+season|planned\s+forward)\b/.test(h)) {
    return { status: 'PROPOSED', framing: 'AUTHORITATIVE' };
  }
  if (/\b(?:scenario|hypothetical|what-if|simulation|estimate|projection)\b/.test(h)) {
    return { status: 'SCENARIO', framing: 'AUTHORITATIVE' };
  }
  if (/\b(?:deliberately mysterious|intentional(?:ly)?\s+undisclosed|intentional ambiguity|open canon|unestablished)\b/.test(h)) {
    return { status: 'CANON_OBSERVED', framing: 'INTENTIONAL_AMBIGUITY' };
  }
  if (/\b(?:unreliable|propaganda|in-world perspective|competing accounts|rumor|faction belief|character belief)\b/.test(h)) {
    return { status: 'CANON_OBSERVED', framing: 'UNRELIABLE_NARRATION' };
  }
  return { status: 'CANON_OBSERVED', framing: 'AUTHORITATIVE' };
}

function classifyDocumentBaseCtx(
  meta: Record<string, unknown>,
  isRemod: boolean,
): { status: EpistemicStatus; framing: FactNarrativeFraming } {
  if (isRemod) return { status: 'PROPOSED', framing: 'AUTHORITATIVE' };
  const statusText = [meta.canonStatus, meta.status, meta.canon_status]
    .filter((v): v is string => typeof v === 'string')
    .join(' ');
  if (
    meta.archived === true
    || meta.superseded === true
    || /\b(?:archived|superseded|retired|deprecated|historical\s+snapshot)\b/i.test(statusText)
  ) {
    return { status: 'ARCHIVED', framing: 'HISTORICAL_SUPERSEDED' };
  }
  if (
    meta.published === false
    || /\b(?:not\s+ratified|unratified|draft|provisional|brainstorming)\b/i.test(statusText)
  ) {
    return { status: 'PROPOSED', framing: 'AUTHORITATIVE' };
  }
  return { status: 'CANON_OBSERVED', framing: 'AUTHORITATIVE' };
}

function lineFraming(line: string, current: { status: EpistemicStatus; framing: FactNarrativeFraming }): { status: EpistemicStatus; framing: FactNarrativeFraming } {
  const low = line.toLowerCase();
  if (/\b(?:superseded|archived|former vintage|retired)\b/.test(low)) return { status: 'ARCHIVED', framing: 'HISTORICAL_SUPERSEDED' };
  let local: { status: EpistemicStatus; framing: FactNarrativeFraming } = { status: 'CANON_OBSERVED', framing: 'AUTHORITATIVE' };
  if (/\b(?:deliberately mysterious|intentionally undisclosed|intentionally ambiguous|not fully established|open canon)\b/.test(low)) {
    local = { status: local.status, framing: 'INTENTIONAL_AMBIGUITY' };
  } else if (/\b(?:unreliable narrator|in-world perspective|propaganda|disputed rumor|perspectives,\s+not\s+automatically\s+facts|interpretation\s+of\s+that\s+victory\s+can\s+be\s+strategically\s+wrong|character\s+belief|faction\s+belief|believes\s+that|rumored\s+to\s+be)\b/.test(low)) {
    local = { status: local.status, framing: 'UNRELIABLE_NARRATION' };
  } else if (/\b(?:remodeling proposal|provisional candidate|unratified proposal|working designation)\b/.test(low)) {
    local = { status: 'PROPOSED', framing: local.framing };
  } else if (/\b(?:conditional scenario|hypothetical scenario|simulation v\d+)\b/.test(low)) {
    local = { status: 'SCENARIO', framing: local.framing };
  }
  return mergeSectionCtx(current, local);
}

/**
 * Resolve a document's canonical entity ID reusing existing graph IDs (zero ID migration).
 * Never treats non-country docs in `content/factions/` as nations and never treats non-treaty
 * docs in `content/laws/` as treaties.
 */
export function resolveDocCanonicalEntity(
  docPath: string,
  meta: Record<string, unknown>,
  knownCountrySlugs: ReadonlySet<string>,
  entitiesByPath: ReadonlyMap<string, NarrativeEntity>,
): { id: string; label: string; docRole: string } {
  const existing = entitiesByPath.get(docPath);
  const stem = docPath.split('/').pop()!.replace(/\.md$/i, '');
  const stemSlug = slug(stem);
  const titleStr = typeof meta.title === 'string' && meta.title.trim()
    ? meta.title.split(/\s+[—–:]\s+/)[0]!.replace(/^[^\wA-Za-z]+/, '').trim() || meta.title.trim()
    : stem.replace(/-/g, ' ');

  if (existing) {
    let docRole = existing.kind as string;
    if (docPath.startsWith('content/factions/')) {
      if (knownCountrySlugs.has(stemSlug)) docRole = 'sovereign_country';
      else if (stem.includes('-vs-')) docRole = 'bilateral_conflict_dossier';
      else if (stem === 'reltronland-eternal-civilization') docRole = 'civilizational_aspect_dossier';
      else if (stem === 'henchoway' || stem === 'bureaucracy-bros') docRole = 'non_sovereign_faction';
      else docRole = 'worldbuilding_framework';
    } else if (docPath.startsWith('content/laws/')) {
      if (stem.includes('accord') || stem.includes('treaty')) docRole = 'interstate_treaty';
      else if (stem.includes('constitution') || stem.includes('charter')) docRole = 'domestic_constitutional_charter';
      else if (stem.includes('custody')) docRole = 'custodial_protocol';
      else if (stem.includes('governance') || stem.includes('politics')) docRole = 'governance_framework';
      else docRole = 'legal_or_doctrinal_instrument';
    }
    return { id: existing.id, label: existing.name, docRole };
  }

  if (docPath.startsWith('content/characters/')) return { id: `nar:character:${stemSlug}`, label: titleStr, docRole: 'character' };
  if (docPath.startsWith('content/organizations/')) {
    const kind = stem.includes('bank') || stem.includes('authority') || stem.includes('command') ? 'institution' : 'organization';
    return { id: `nar:${kind}:${stemSlug}`, label: titleStr, docRole: kind };
  }
  if (docPath.startsWith('content/laws/')) {
    const isTreaty = stem.includes('accord') || stem.includes('treaty');
    return { id: `nar:${isTreaty ? 'treaty' : 'law'}:${stemSlug}`, label: titleStr, docRole: isTreaty ? 'interstate_treaty' : 'legal_or_doctrinal_instrument' };
  }
  if (docPath.startsWith('content/factions/')) {
    if (knownCountrySlugs.has(stemSlug)) return { id: `nar:nation:${stemSlug}`, label: titleStr, docRole: 'sovereign_country' };
    if (stem.includes('-vs-')) return { id: `nar:conflict:${stemSlug}`, label: titleStr, docRole: 'bilateral_conflict_dossier' };
    if (stem === 'henchoway' || stem === 'bureaucracy-bros') return { id: `nar:faction:${stemSlug}`, label: titleStr, docRole: 'non_sovereign_faction' };
    if (/(?:sovereignty-forms|civilizations|international-family|eternal-civilization|pressure|framework|guide|overview|map)$/.test(stemSlug)) {
      return { id: `nar:principle:${stemSlug}`, label: titleStr, docRole: 'worldbuilding_framework' };
    }
    return { id: `nar:faction:${stemSlug}`, label: titleStr, docRole: 'uncertain_faction' };
  }
  if (docPath.startsWith('content/technologies/')) return { id: `nar:technology:${stemSlug}`, label: titleStr, docRole: 'technology' };
  if (docPath.startsWith('content/places/')) {
    const kind = stem.includes('library') ? 'institution' : 'location';
    return { id: `nar:${kind}:${stemSlug}`, label: titleStr, docRole: kind };
  }
  if (docPath.startsWith('content/principles/')) return { id: `nar:principle:${stemSlug}`, label: titleStr, docRole: 'principle' };
  return { id: `nar:narrative_arc:${stemSlug}`, label: titleStr, docRole: 'narrative_arc' };
}

export interface ContinuityExtractionOutput {
  facts: ComparableFact[];
  eligibleDocs: string[];
  inspectedDocs: string[];
}

/**
 * Deterministic source-grounded continuity fact extractor across characters, factions,
 * organizations, laws, principles, places, technologies, and narrative series.
 */
export async function extractContinuityFacts(
  snapshot: SourceSnapshot,
  stats: StatisticsDataset,
  entities: readonly NarrativeEntity[],
): Promise<ContinuityExtractionOutput> {
  const facts: ComparableFact[] = [];
  const eligibleDocs: string[] = [];
  const inspectedDocs: string[] = [];
  const isRemod = snapshot.identity.side === 'remodeling';

  const knownCountrySlugs = new Set(
    stats.entities.filter((e) => e.kind === 'country').map((e) => e.id.replace(/^country:/, '')),
  );
  const countryByName = new Map(
    stats.entities.filter((e) => e.kind === 'country').map((e) => [e.name.toLowerCase(), e]),
  );
  const entitiesByPath = new Map<string, NarrativeEntity>();
  for (const e of entities) {
    if (!entitiesByPath.has(e.source_path)) entitiesByPath.set(e.source_path, e);
  }

  const docPaths = [...snapshot.entries.keys()]
    .filter((p) => isContinuityDocPath(p) && snapshot.entries.get(p)?.type === 'blob')
    .sort(codeUnitCompare);

  for (const docPath of docPaths) {
    const entry = snapshot.entries.get(docPath)!;
    eligibleDocs.push(`${snapshot.identity.side}:${docPath}`);
    const lines = await readLines(snapshot, docPath);
    if (!lines) continue;
    inspectedDocs.push(`${snapshot.identity.side}:${docPath}`);

    const rawText = lines.join('\n');
    const fm = parseFrontmatter(rawText);
    const meta = fm.ok && fm.value ? fm.value : {};
    const docBaseCtx = classifyDocumentBaseCtx(meta, isRemod);
    const docEnt = resolveDocCanonicalEntity(docPath, meta, knownCountrySlugs, entitiesByPath);

    const headingStack: Array<{ level: number; status: EpistemicStatus; framing: FactNarrativeFraming }> = [
      { level: 0, status: docBaseCtx.status, framing: docBaseCtx.framing },
    ];
    let sectionCtx = { status: docBaseCtx.status, framing: docBaseCtx.framing };
    let inFrontmatter = false;

    const pushCat = (opts: {
      entity_id?: string;
      entity_label?: string;
      predicate: ContinuityFactPredicate;
      cat: Omit<CategoricalFactValue, 'type'>;
      scope: string;
      temporal_ref?: string;
      line: number;
      quote: string;
      rule_id: string;
      statusOverride?: EpistemicStatus;
      framingOverride?: FactNarrativeFraming;
      predecessorId?: string;
      successorId?: string;
    }) => {
      const status: EpistemicStatus = isRemod
        ? 'PROPOSED'
        : opts.cat.polarity === 'UNDISCLOSED'
          ? 'INSUFFICIENT_DATA'
          : (opts.statusOverride ?? sectionCtx.status);
      const framing: FactNarrativeFraming = opts.cat.polarity === 'UNDISCLOSED'
        ? 'INTENTIONAL_AMBIGUITY'
        : (opts.framingOverride ?? sectionCtx.framing);
      facts.push({
        entity_id: opts.entity_id ?? docEnt.id,
        entity_label: opts.entity_label ?? docEnt.label,
        predicate: opts.predicate,
        value: { type: 'categorical', ...opts.cat },
        unit: 'CATEGORICAL',
        scope: opts.scope,
        temporal_ref: opts.temporal_ref ?? 'CURRENT_CANON',
        calendar: 'NONE',
        canon_status: status,
        narrative_framing: framing,
        source_side: snapshot.identity.side,
        repository: snapshot.identity.repository,
        commit_sha: snapshot.identity.commit_sha,
        path: docPath,
        blob_sha: entry.sha,
        line: opts.line,
        locator: `${docPath}#L${opts.line}`,
        quote: opts.quote.slice(0, 320),
        rule_id: opts.rule_id,
        predecessor_entity_id: opts.predecessorId,
        successor_entity_id: opts.successorId,
      });
    };

    // 0. Frontmatter structured metadata (strictly grounded in actual Studio frontmatter keys)
    const findFmLine = (key: string): { line: number; quote: string } | null => {
      const re = new RegExp(`^${key}\\s*:`, 'i');
      for (let idx = 0; idx < Math.min(lines.length, 45); idx++) {
        if (re.test(lines[idx]!.trim())) return { line: idx + 1, quote: plainText(lines[idx]!) };
      }
      return null;
    };

    if (docPath.startsWith('content/characters/') && typeof meta.role === 'string' && meta.role.trim()) {
      const fmLoc = findFmLine('role');
      if (fmLoc) {
        const parts = meta.role.split(/[;·•]/).map((s) => s.trim()).filter((s) => s.length >= 3);
        for (const rolePart of parts) {
          pushCat({
            predicate: 'character_role_or_title',
            cat: { value: rolePart, exclusivity: 'COMPATIBLE_MULTI_ROLE', polarity: 'AFFIRMED' },
            scope: `character_role:${slug(rolePart).slice(0, 40)}`,
            line: fmLoc.line,
            quote: fmLoc.quote,
            rule_id: 'CONT-FM-CHAR-ROLE',
          });
        }
      }
    }

    if (docPath.startsWith('content/organizations/') && typeof meta.organization_type === 'string' && meta.organization_type.trim()) {
      const fmLoc = findFmLine('organization_type');
      if (fmLoc) {
        const ot = meta.organization_type.toLowerCase();
        const standing = /\bprivate\b/.test(ot)
          ? 'private_corporation'
          : /\bsupranational\b/.test(ot)
            ? 'supranational_authority'
            : /\bnon-state|non-sovereign\b/.test(ot)
              ? 'non_sovereign_organization'
              : slug(meta.organization_type);
        pushCat({
          predicate: 'entity_legal_standing',
          cat: {
            value: standing,
            semantic_kind: /\bprivate\b/.test(ot) ? 'INDEPENDENT_PRIVATE_LEADERSHIP' : 'ADMINISTRATIVE_STATUS',
            polarity: 'AFFIRMED',
          },
          scope: 'institutional_legal_standing',
          line: fmLoc.line,
          quote: fmLoc.quote,
          rule_id: 'CONT-FM-ORG-TYPE',
        });
      }
    }

    if (typeof meta.jurisdiction === 'string' && meta.jurisdiction.trim()) {
      const fmLoc = findFmLine('jurisdiction');
      if (fmLoc) {
        pushCat({
          predicate: 'law_applicability_rule',
          cat: {
            value: meta.jurisdiction.trim(),
            semantic_kind: 'TERRITORIAL_JURISDICTION',
            polarity: 'AFFIRMED',
            jurisdiction: slug(meta.jurisdiction).slice(0, 50),
          },
          scope: 'declared_jurisdiction',
          line: fmLoc.line,
          quote: fmLoc.quote,
          rule_id: 'CONT-FM-JURISDICTION',
        });
      }
    }

    // 1. Body line-by-line deterministic structured extraction
    for (let i = 0; i < lines.length; i++) {
      const raw = lines[i]!;
      const lineNo = i + 1;
      const trimmed = raw.trim();
      if (i === 0 && trimmed === '---') { inFrontmatter = true; continue; }
      if (inFrontmatter) { if (trimmed === '---') inFrontmatter = false; continue; }
      const text = plainText(raw);
      if (!text) continue;

      const headingMatch = /^(#{1,6})\s+/.exec(raw);
      if (headingMatch) {
        const level = headingMatch[1]!.length;
        while (headingStack.length > 1 && headingStack[headingStack.length - 1]!.level >= level) {
          headingStack.pop();
        }
        const parent = headingStack[headingStack.length - 1]!;
        const local = classifyHeadingCtx(text);
        const merged = mergeSectionCtx(parent, local);
        headingStack.push({ level, ...merged });
        sectionCtx = merged;
        continue;
      }

      const ctx = lineFraming(text, sectionCtx);

      // A. Explicit Multi-Aspect Dossier Links (Section 8)
      if (/The\s+two\s+pages\s+describe\s+one\s+organization,\s+not\s+two\s+different\s+Henchoways/i.test(text) && docPath === 'content/organizations/henchoway.md') {
        pushCat({
          entity_id: 'nar:organization:henchoway',
          entity_label: 'Henchoway',
          predicate: 'entity_aspect_link',
          cat: { value: 'operational_dossier_of_faction', target_entity_id: 'nar:faction:henchoway', polarity: 'AFFIRMED' },
          scope: 'multi_aspect_dossier',
          line: lineNo,
          quote: text,
          rule_id: 'CONT-ASPECT-LINK',
          statusOverride: ctx.status,
          framingOverride: ctx.framing,
        });
      }
      if (/Canonical\s+Scope\s*&\s*Precedence\s+Note/i.test(text) && docPath === 'content/factions/reltronland-eternal-civilization.md') {
        pushCat({
          entity_id: docEnt.id,
          entity_label: docEnt.label,
          predicate: 'entity_aspect_link',
          cat: { value: 'doctrinal_overview_of_nation', target_entity_id: 'nar:nation:reltronland', polarity: 'AFFIRMED' },
          scope: 'multi_aspect_dossier',
          line: lineNo,
          quote: text,
          rule_id: 'CONT-ASPECT-LINK',
          statusOverride: ctx.status,
          framingOverride: ctx.framing,
        });
      }
      const explicitAspectDir = /^(?:[-*]\s*)?Multi-Aspect\s+Dossier\s+Of\s*:\s*([a-z0-9:_-]+)\s*(?:\(([^)]+)\))?/i.exec(text);
      if (explicitAspectDir) {
        pushCat({
          predicate: 'entity_aspect_link',
          cat: { value: (explicitAspectDir[2] ?? 'aspect_dossier').trim(), target_entity_id: explicitAspectDir[1]!.toLowerCase(), polarity: 'AFFIRMED' },
          scope: 'multi_aspect_dossier',
          line: lineNo,
          quote: text,
          rule_id: 'CONT-ASPECT-LINK',
          statusOverride: ctx.status,
          framingOverride: ctx.framing,
        });
      }

      // B. Explicit Documented Aliases & Acronyms (Section 8)
      const akaLine = /^(?:[-*]\s*)?(?:Also\s+Known\s+As|Alias(?:es)?)\s*:\s*(.+)$/i.exec(text);
      if (akaLine) {
        const aliases = akaLine[1]!.split(/[,;]/).map((s) => s.trim()).filter((s) => s.length >= 2 && s.length <= 80);
        for (const al of aliases) {
          pushCat({
            predicate: 'entity_explicit_alias',
            cat: { value: al, alias_scope: 'explicit_also_known_as', polarity: 'AFFIRMED' },
            scope: `alias:${slug(al).slice(0, 40)}`,
            line: lineNo,
            quote: text,
            rule_id: 'CONT-EXPLICIT-ALIAS',
            statusOverride: ctx.status,
            framingOverride: ctx.framing,
          });
        }
      }
      const abbrMatch = /([A-Z][A-Za-z0-9\s-]{3,60}),?\s+commonly\s+abbreviated\s+as\s+([A-Z][A-Z0-9-]{1,10})\b/.exec(text);
      if (abbrMatch) {
        const subjectLow = abbrMatch[1]!.toLowerCase();
        const docWords = docEnt.label.replace(/[^A-Za-z0-9\s]/g, ' ').toLowerCase().split(/\s+/).filter((w) => w.length >= 4);
        if (docWords.length > 0 && docWords.every((w) => subjectLow.includes(w))) {
          pushCat({
            predicate: 'entity_explicit_alias',
            cat: { value: abbrMatch[2]!, alias_scope: 'official_acronym', polarity: 'AFFIRMED' },
            scope: `alias:${slug(abbrMatch[2]!)}`,
            line: lineNo,
            quote: text,
            rule_id: 'CONT-EXPLICIT-ACRONYM',
            statusOverride: ctx.status,
            framingOverride: ctx.framing,
          });
        }
      }
      const fullNameAcronym = /^(?:[-*]\s*)?Full\s+Name\s*:\s*([^(]+?)\s*\(([A-Z][A-Z0-9-]{1,10})\)\s*$/i.exec(text);
      if (fullNameAcronym) {
        pushCat({
          predicate: 'entity_explicit_alias',
          cat: { value: fullNameAcronym[2]!, alias_scope: 'official_acronym', polarity: 'AFFIRMED' },
          scope: `alias:${slug(fullNameAcronym[2]!)}`,
          line: lineNo,
          quote: text,
          rule_id: 'CONT-EXPLICIT-ACRONYM',
          statusOverride: ctx.status,
          framingOverride: ctx.framing,
        });
      }
      const personAlias = /\b([A-Z][a-z]+(?:\s+[A-Z][a-z]+)+),?\s+also\s+known\s+as\s+([A-Z][a-z]+(?:\s+[A-Z][a-z]+)+)\b/.exec(text);
      if (personAlias) {
        const strippedPrimary = personAlias[1]!
          .replace(/^(?:While|Although|Though|Because|Since|After|Before|When|Where|However|Meanwhile|Unlike|Whereas|For|With|From|Under)\s+/i, '')
          .trim();
        const aliasName = personAlias[2]!.trim();
        if (strippedPrimary.includes(' ')) {
          pushCat({
            entity_id: `nar:character:${slug(strippedPrimary)}`,
            entity_label: strippedPrimary,
            predicate: 'entity_explicit_alias',
            cat: { value: aliasName, alias_scope: 'political_or_personal_alias', polarity: 'AFFIRMED' },
            scope: `alias:${slug(aliasName).slice(0, 40)}`,
            line: lineNo,
            quote: text,
            rule_id: 'CONT-PERSON-ALIAS',
            statusOverride: ctx.status,
            framingOverride: ctx.framing,
          });
        }
      }

      // C. Explicit Historical Names & Predecessor Names (Section 8)
      const histNameLine = /^(?:[-*]\s*)?(?:Historical\s+Name|Former\s+Name|Formerly\s+Known\s+As)\s*:\s*(.+?)(?:\s*\(([^)]+)\))?$/i.exec(text);
      if (histNameLine) {
        const hName = histNameLine[1]!.trim();
        const period = histNameLine[2]?.trim() || 'HISTORICAL_ERA';
        pushCat({
          predicate: 'entity_historical_name',
          cat: { value: hName, alias_scope: 'historical_name', polarity: 'AFFIRMED' },
          scope: `historical_name:${slug(hName).slice(0, 40)}`,
          temporal_ref: period,
          line: lineNo,
          quote: text,
          rule_id: 'CONT-HISTORICAL-NAME',
          statusOverride: ctx.status,
          framingOverride: ctx.framing,
        });
      }
      const predTable = /^\|\s*Historical\s+predecessor\s*\|\s*([^|]+)\|/i.exec(raw.trim());
      if (predTable) {
        const predName = plainText(predTable[1]!);
        if (predName) {
          const predId = `nar:organization:${slug(predName)}`;
          pushCat({
            predicate: 'institutional_authority_relation',
            cat: { value: predName, semantic_kind: 'PREDECESSOR_SUCCESSION', target_entity_id: predId, polarity: 'AFFIRMED' },
            scope: `predecessor:${slug(predName).slice(0, 40)}`,
            line: lineNo,
            quote: text,
            rule_id: 'CONT-PREDECESSOR-TABLE',
            statusOverride: ctx.status,
            framingOverride: ctx.framing,
            predecessorId: predId,
          });
        }
      }
      const tcbcPred = /Its\s+predecessor\s+CBC\s+was\s+already\s+a\s+private,\s+technocratic,\s+government-independent\s+Depcutland\s+bank/i.exec(text);
      if (tcbcPred) {
        pushCat({
          predicate: 'institutional_authority_relation',
          cat: { value: 'CBC (private Depcutland predecessor bank)', semantic_kind: 'PREDECESSOR_SUCCESSION', target_entity_id: 'nar:institution:cbc', polarity: 'AFFIRMED' },
          scope: 'predecessor:cbc',
          line: lineNo,
          quote: text,
          rule_id: 'CONT-PREDECESSOR-PROSE',
          statusOverride: ctx.status,
          framingOverride: ctx.framing,
          predecessorId: 'nar:institution:cbc',
        });
      }

      // D. Legal Standing & Institutional Autonomy (Sections 9 & 10)
      const explicitStanding = /^(?:[-*]\s*)?Legal\s+Standing\s*:\s*(.+)$/i.exec(text);
      if (explicitStanding) {
        const val = explicitStanding[1]!.trim();
        const lowVal = val.toLowerCase();
        const normStanding = /\bnot\s+a\s+(?:recognized\s+)?sovereign\b|\bnon-sovereign\b|\bnon-state\b/.test(lowVal)
          ? 'non_sovereign_organization'
          : /\bprivate\b/.test(lowVal)
            ? 'private_corporation'
            : /\bsovereign\s+(?:state|nation)\b/.test(lowVal)
              ? 'sovereign_state'
              : slug(val).slice(0, 50);
        pushCat({
          predicate: 'entity_legal_standing',
          cat: { value: normStanding, semantic_kind: 'ADMINISTRATIVE_STATUS', polarity: 'AFFIRMED' },
          scope: 'institutional_legal_standing',
          line: lineNo,
          quote: text,
          rule_id: 'CONT-LEGAL-STANDING',
          statusOverride: ctx.status,
          framingOverride: ctx.framing,
        });
      }
      if (/^\|\s*(?:Legal\s+standing|Status)\s*\|\s*[^|]*not\s+a\s+(?:recognized\s+)?sovereign/i.test(raw.trim())) {
        pushCat({
          predicate: 'entity_legal_standing',
          cat: { value: 'non_sovereign_organization', semantic_kind: 'ADMINISTRATIVE_STATUS', polarity: 'AFFIRMED' },
          scope: 'institutional_legal_standing',
          line: lineNo,
          quote: text,
          rule_id: 'CONT-LEGAL-STANDING-TABLE',
          statusOverride: ctx.status,
          framingOverride: ctx.framing,
        });
      }
      if (/TCBC\s+is\s+not\s+a\s+state\s+bank\.\s+It\s+is\s+a\s+privately\s+owned,\s+independently\s+governed/i.test(text)) {
        pushCat({
          predicate: 'entity_legal_standing',
          cat: { value: 'private_corporation', semantic_kind: 'INDEPENDENT_PRIVATE_LEADERSHIP', polarity: 'AFFIRMED' },
          scope: 'institutional_legal_standing',
          line: lineNo,
          quote: text,
          rule_id: 'CONT-LEGAL-STANDING-PRIVATE',
          statusOverride: ctx.status,
          framingOverride: ctx.framing,
        });
        pushCat({
          predicate: 'institutional_authority_relation',
          cat: { value: 'independent_private_governance', semantic_kind: 'INSTITUTIONAL_AUTONOMY', polarity: 'AFFIRMED' },
          scope: 'institutional_autonomy',
          line: lineNo,
          quote: text,
          rule_id: 'CONT-INST-AUTONOMY',
          statusOverride: ctx.status,
          framingOverride: ctx.framing,
        });
      }
      if (/is\s+the\s+(?:apex\s+monetary\s+authority|sovereign\s+strategic\s+and\s+interstellar\s+command)\s+of\s+([A-Z][a-z]+)/i.test(text)) {
        const m = /is\s+the\s+(apex\s+monetary\s+authority|sovereign\s+strategic\s+and\s+interstellar\s+command)\s+of\s+([A-Z][a-z]+)/i.exec(text)!;
        const nation = countryByName.get(m[2]!.toLowerCase());
        pushCat({
          predicate: 'entity_legal_standing',
          cat: { value: 'sovereign_state_institution', semantic_kind: 'GOVERNMENT_AUTHORITY', target_entity_id: nation ? `nar:nation:${nation.id.replace(/^country:/, '')}` : undefined, polarity: 'AFFIRMED' },
          scope: 'institutional_legal_standing',
          line: lineNo,
          quote: text,
          rule_id: 'CONT-LEGAL-STANDING-SOVEREIGN',
          statusOverride: ctx.status,
          framingOverride: ctx.framing,
        });
      }

      // E. Institutional Authority & Custody / Governance / Sovereignty Boundaries (Section 10)
      if (/Financial\s+custody,\s+transfer\s+pricing,\s+intellectual-property\s+ownership,\s+taxation,\s+archive\s+custody\s+and\s+territorial\s+jurisdiction\s+are\s+different\s+relationships/i.test(text)) {
        pushCat({
          predicate: 'institutional_authority_relation',
          cat: { value: 'custody_ownership_taxation_jurisdiction_distinct', semantic_kind: 'ASSET_OR_ARCHIVE_CUSTODY', polarity: 'AFFIRMED' },
          scope: 'custody_ownership_boundary',
          line: lineNo,
          quote: text,
          rule_id: 'CONT-CUSTODY-BOUNDARY',
          statusOverride: ctx.status,
          framingOverride: ctx.framing,
        });
      }
      if (/role\s+as\s+custodian\s+rather\s+than\s+exploiter/i.test(text) || /derives\s+no\s+monetary,\s+political,\s+or\s+strategic\s+dominance\s+from\s+holding\s+custodial\s+gold/i.test(text)) {
        pushCat({
          predicate: 'institutional_authority_relation',
          cat: { value: 'custodial_neutrality_non_ownership', semantic_kind: 'ASSET_OR_ARCHIVE_CUSTODY', polarity: 'AFFIRMED', jurisdiction: 'country:reltronland' },
          scope: 'gold_custody_neutrality',
          line: lineNo,
          quote: text,
          rule_id: 'CONT-CUSTODY-NEUTRALITY',
          statusOverride: ctx.status,
          framingOverride: ctx.framing,
        });
      }
      if (/Hargenbor\s*[—–-]\s*Strategic\s+Leverage,\s*Not\s+a\s+Puppet\s+State/i.test(text)) {
        pushCat({
          entity_id: 'nar:nation:hargenbor',
          entity_label: 'Hargenbor',
          predicate: 'institutional_authority_relation',
          cat: { value: 'sovereign_not_puppet_of_henchoway', semantic_kind: 'TERRITORIAL_SOVEREIGNTY', target_entity_id: 'nar:faction:henchoway', polarity: 'AFFIRMED' },
          scope: 'sovereignty_vs_operational_influence',
          line: lineNo,
          quote: text,
          rule_id: 'CONT-SOVEREIGNTY-BOUNDARY',
          statusOverride: ctx.status,
          framingOverride: ctx.framing,
        });
      }
      if (/separate\s+from\s+normal\s+command\s+authority/i.test(text) && /Kamila\s+Alena/i.test(text)) {
        pushCat({
          entity_id: 'nar:character:kamila-alena',
          entity_label: 'Kamila Alena',
          predicate: 'institutional_authority_relation',
          cat: { value: 'metaphysical_interlocutor_not_command', semantic_kind: 'COMMAND_AUTHORITY', target_entity_id: 'nar:faction:henchoway', polarity: 'DENIED' },
          scope: 'henchoway_command_authority',
          line: lineNo,
          quote: text,
          rule_id: 'CONT-COMMAND-BOUNDARY',
          statusOverride: ctx.status,
          framingOverride: ctx.framing,
        });
      }
      if (/religious\s+membership\s+and\s+nationality\s+are\s+separate\s+legal\s+relationships/i.test(text)) {
        pushCat({
          entity_id: 'nar:nation:aurastelia',
          entity_label: 'Aurastelia',
          predicate: 'law_applicability_rule',
          cat: { value: 'religion_distinct_from_nationality', semantic_kind: 'ADMINISTRATIVE_STATUS', jurisdiction: 'country:aurastelia', polarity: 'AFFIRMED' },
          scope: 'aurora_sancta_freedom_of_conscience',
          line: lineNo,
          quote: text,
          rule_id: 'CONT-GOVERNANCE-BOUNDARY',
          statusOverride: ctx.status,
          framingOverride: ctx.framing,
        });
      }
      if (/A\s+Bilateral\s+Treaty\s+between\s+([A-Z][a-z]+)\s+and\s+([A-Z][a-z]+)/i.test(text)) {
        const bm = /A\s+Bilateral\s+Treaty\s+between\s+([A-Z][a-z]+)\s+and\s+([A-Z][a-z]+)/i.exec(text)!;
        for (const party of [bm[1]!, bm[2]!]) {
          const c = countryByName.get(party.toLowerCase());
          if (!c) continue;
          pushCat({
            entity_id: `nar:nation:${c.id.replace(/^country:/, '')}`,
            entity_label: c.name,
            predicate: 'institutional_authority_relation',
            cat: { value: `signatory:${docEnt.id}`, semantic_kind: 'TREATY_PARTICIPATION', target_entity_id: docEnt.id, polarity: 'AFFIRMED' },
            scope: `treaty_participation:${docEnt.id}`,
            line: lineNo,
            quote: text,
            rule_id: 'CONT-TREATY-PARTICIPATION',
            statusOverride: ctx.status,
            framingOverride: ctx.framing,
          });
        }
      }

      // F. Structured Law Jurisdiction, Exemptions & Applicable Rules (Sections 9, 12, 14)
      const jurLine = /^(?:[-*]\s*)?Jurisdiction\s*:\s*(.+)$/i.exec(text);
      if (jurLine) {
        const jurVal = jurLine[1]!.trim();
        pushCat({
          predicate: 'law_applicability_rule',
          cat: { value: jurVal, semantic_kind: 'TERRITORIAL_JURISDICTION', jurisdiction: slug(jurVal).slice(0, 50), polarity: 'AFFIRMED' },
          scope: 'declared_jurisdiction',
          line: lineNo,
          quote: text,
          rule_id: 'CONT-LAW-JURISDICTION',
          statusOverride: ctx.status,
          framingOverride: ctx.framing,
        });
      }
      const ruleDir = /^(?:[-*]\s*)?(?:Institutional\s+Rule|Applicable\s+Rule)\s*:\s*([a-z0-9:_-]+)\s*\|\s*jurisdiction=([a-z0-9:_-]+)\s*\|\s*(ALLOWED|PROHIBITED|REQUIRED|DENIED)\s*(?:\|\s*period=([^|]+))?/i.exec(text);
      if (ruleDir) {
        const ruleScope = ruleDir[1]!.toLowerCase();
        const jur = ruleDir[2]!.toLowerCase();
        const rawPol = ruleDir[3]!.toUpperCase();
        const pol: CategoricalPolarity = rawPol === 'PROHIBITED' ? 'PROHIBITED' : rawPol === 'DENIED' ? 'DENIED' : 'AFFIRMED';
        pushCat({
          predicate: 'law_applicability_rule',
          cat: { value: rawPol, semantic_kind: 'TERRITORIAL_JURISDICTION', jurisdiction: jur, polarity: pol },
          scope: `rule:${ruleScope}`,
          temporal_ref: ruleDir[4]?.trim() || 'CURRENT_CANON',
          line: lineNo,
          quote: text,
          rule_id: 'CONT-INSTITUTIONAL-RULE',
          statusOverride: ctx.status,
          framingOverride: ctx.framing,
        });
      }
      const exemptDir = /^(?:[-*]\s*)?Legal\s+Exemption\s*:\s*([a-z0-9:_-]+)\s*\|\s*jurisdiction=([a-z0-9:_-]+)\s*\|\s*target=([a-z0-9:_-]+)\s*(?:\|\s*period=([^|]+))?/i.exec(text);
      if (exemptDir) {
        pushCat({
          entity_id: exemptDir[3]!.toLowerCase(),
          entity_label: exemptDir[3]!,
          predicate: 'law_applicability_rule',
          cat: {
            value: 'EXEMPT',
            semantic_kind: 'TERRITORIAL_JURISDICTION',
            jurisdiction: exemptDir[2]!.toLowerCase(),
            exemption_target: exemptDir[3]!.toLowerCase(),
            polarity: 'AFFIRMED',
          },
          scope: `rule:${exemptDir[1]!.toLowerCase()}`,
          temporal_ref: exemptDir[4]?.trim() || 'CURRENT_CANON',
          line: lineNo,
          quote: text,
          rule_id: 'CONT-LEGAL-EXEMPTION',
          statusOverride: ctx.status,
          framingOverride: ctx.framing,
        });
      }

      // G. Structured Leadership / Exclusive Office Directives & Studio Governance Leadership Rows (Sections 10, 11, 14)
      const leaderTableRow = /^\|\s*\*{0,2}(Modern\s+political\s+leader|Current\s+political\s+leader|Supreme\s+Leader|Senior\s+abyssal\s+operative|Operational\s+figure)\*{0,2}\s*\|\s*([^|]+)\|/i.exec(raw.trim());
      if (leaderTableRow) {
        const officeLabel = plainText(leaderTableRow[1]!);
        const holderVal = plainText(leaderTableRow[2]!);
        if (holderVal) {
          pushCat({
            predicate: 'institutional_leadership_office',
            cat: {
              value: holderVal,
              semantic_kind: 'FUNCTIONAL_POWER',
              exclusivity: 'COMPATIBLE_MULTI_ROLE',
              polarity: 'AFFIRMED',
            },
            scope: `office:${slug(officeLabel).slice(0, 45)}`,
            line: lineNo,
            quote: text,
            rule_id: 'CONT-LEADER-TABLE',
            statusOverride: ctx.status,
            framingOverride: ctx.framing,
          });
        }
      }
      const supremeLeaderLine = /^(?:[-*]\s*)?Supreme\s+Leader\s*:\s*(.+)$/i.exec(text);
      if (supremeLeaderLine) {
        pushCat({
          predicate: 'institutional_leadership_office',
          cat: {
            value: supremeLeaderLine[1]!.trim(),
            semantic_kind: 'ADMINISTRATIVE_STATUS',
            exclusivity: 'COMPATIBLE_MULTI_ROLE',
            polarity: 'AFFIRMED',
          },
          scope: 'office:supreme-leader',
          line: lineNo,
          quote: text,
          rule_id: 'CONT-LEADER-LINE',
          statusOverride: ctx.status,
          framingOverride: ctx.framing,
        });
      }
      const officeDir = /^(?:[-*]\s*)?(Exclusive\s+Office|Officeholder)\s*:\s*([^|]+?)\s*\|\s*holder=([^|]+?)(?:\s*\|\s*(.+))?$/i.exec(text);
      if (officeDir) {
        const isExclusive = /exclusive/i.test(officeDir[1]!);
        const officeName = officeDir[2]!.trim();
        const holderName = officeDir[3]!.trim();
        let period = 'CURRENT_CANON';
        let jurisdiction: string | undefined;
        if (officeDir[4]) {
          for (const seg of officeDir[4].split('|')) {
            const kv = /^\s*([a-z_]+)\s*=\s*(.+?)\s*$/i.exec(seg);
            if (!kv) continue;
            const k = kv[1]!.toLowerCase();
            const v = kv[2]!.trim();
            if (k === 'period') period = v;
            else if (k === 'jurisdiction') jurisdiction = v.toLowerCase();
          }
        }
        pushCat({
          predicate: 'institutional_leadership_office',
          cat: {
            value: holderName,
            semantic_kind: isExclusive ? 'EXCLUSIVE_EXECUTIVE_AUTHORITY' : 'ADMINISTRATIVE_STATUS',
            exclusivity: isExclusive ? 'EXCLUSIVE_SINGLE_HOLDER' : 'COMPATIBLE_MULTI_ROLE',
            polarity: 'AFFIRMED',
            ...(jurisdiction ? { jurisdiction } : {}),
          },
          scope: `office:${slug(officeName).slice(0, 45)}`,
          temporal_ref: period,
          line: lineNo,
          quote: text,
          rule_id: 'CONT-OFFICEHOLDER',
          statusOverride: ctx.status,
          framingOverride: ctx.framing,
        });
      }

      // H. Technology Capability Restrictions & Documented Usage (Sections 9, 12, 14)
      if (/Henchoway\s+does\s+not\s+own\s+Asthortera's\s+internet\s+or\s+every\s+recommendation\s+algorithm/i.test(text)) {
        pushCat({
          entity_id: 'nar:faction:henchoway',
          entity_label: 'Henchoway',
          predicate: 'technology_capability_rule',
          cat: { value: 'does_not_own_asthortera_internet_or_all_algorithms', semantic_kind: 'TECHNOLOGY_CAPABILITY', polarity: 'PROHIBITED' },
          scope: 'tech_boundary:internet_algorithm_ownership',
          line: lineNo,
          quote: text,
          rule_id: 'CONT-TECH-BOUNDARY',
          statusOverride: ctx.status,
          framingOverride: ctx.framing,
        });
      }
      if (docPath.startsWith('content/technologies/') && /eligible\s+citizens\s*\(SDI\s*≥\s*0\.\d+\)/i.test(text)) {
        const tm = /eligible\s+citizens\s*\((SDI\s*≥\s*0\.\d+)\)/i.exec(text)!;
        pushCat({
          predicate: 'technology_capability_rule',
          cat: { value: tm[1]!, semantic_kind: 'TECHNOLOGY_CAPABILITY', polarity: 'AFFIRMED' },
          scope: 'tech_eligibility_threshold',
          line: lineNo,
          quote: text,
          rule_id: 'CONT-TECH-THRESHOLD',
          statusOverride: ctx.status,
          framingOverride: ctx.framing,
        });
      }
      const techDir = /^(?:[-*]\s*)?(Technology\s+Restriction|Technology\s+Capability|Technology\s+Usage)\s*:\s*([a-z0-9:_-]+)\s*\|\s*([^|]+?)(?:\s*\|\s*(.+))?$/i.exec(text);
      if (techDir) {
        const kindWord = techDir[1]!.toLowerCase();
        const capScope = `tech:${techDir[2]!.toLowerCase()}`;
        const desc = techDir[3]!.trim();
        let period = 'CURRENT_CANON';
        let version: string | undefined;
        let operatingContext: string | undefined;
        let applicability: string | undefined;
        let jurisdiction: string | undefined;
        let exceptionScope: string | undefined;
        if (techDir[4]) {
          for (const seg of techDir[4].split('|')) {
            const kv = /^\s*([a-z_]+)\s*=\s*(.+?)\s*$/i.exec(seg);
            if (!kv) continue;
            const k = kv[1]!.toLowerCase();
            const v = kv[2]!.trim();
            if (k === 'period') period = v;
            else if (k === 'version') version = v;
            else if (k === 'context' || k === 'operating_context') operatingContext = v;
            else if (k === 'applicability' || k === 'scope') applicability = v;
            else if (k === 'jurisdiction') jurisdiction = v.toLowerCase();
            else if (k === 'exception' || k === 'exception_scope') exceptionScope = v;
          }
        }
        const isUsage = kindWord.includes('usage');
        const isProhibited = kindWord.includes('restriction') || /\b(?:cannot|prohibited|impossible|forbidden|restricted\s+from|unable\s+to)\b/i.test(desc);
        pushCat({
          predicate: 'technology_capability_rule',
          cat: {
            value: desc,
            semantic_kind: isUsage ? 'TECHNOLOGY_USAGE' : 'TECHNOLOGY_CAPABILITY',
            polarity: isUsage ? 'USED_OR_CLAIMED' : isProhibited ? 'PROHIBITED' : 'AFFIRMED',
            ...(version ? { version } : {}),
            ...(operatingContext ? { operating_context: operatingContext } : {}),
            ...(applicability ? { applicability } : {}),
            ...(jurisdiction ? { jurisdiction } : {}),
            ...(exceptionScope ? { exception_scope: exceptionScope } : {}),
          },
          scope: capScope,
          temporal_ref: period,
          line: lineNo,
          quote: text,
          rule_id: isUsage ? 'CONT-TECH-USAGE' : 'CONT-TECH-CAPABILITY',
          statusOverride: ctx.status,
          framingOverride: ctx.framing,
        });
      }

      // I. Character Family Lineage, Undisclosed Lineage & Verified Affiliation (Section 11)
      const bioChild = /\b([A-Z][a-z]+(?:\s+[A-Z][a-z]+)+)\s+is\s+the\s+(?:adult\s+)?biological\s+(daughter|son|child)\s+of\s+([A-Z][a-z]+(?:\s+[A-Z][a-z]+)+)\b/.exec(text);
      if (bioChild) {
        const childName = bioChild[1]!.trim();
        const relWord = bioChild[2]!.toLowerCase();
        const parentName = bioChild[3]!.trim();
        pushCat({
          entity_id: docPath.startsWith('content/characters/') ? docEnt.id : `nar:character:${slug(childName)}`,
          entity_label: childName,
          predicate: 'character_family_lineage',
          cat: {
            value: `biological_${relWord}_of:${slug(parentName)}`,
            target_entity_id: `nar:character:${slug(parentName)}`,
            polarity: 'AFFIRMED',
          },
          scope: `lineage:biological_${relWord}`,
          line: lineNo,
          quote: text,
          rule_id: 'CONT-CHAR-LINEAGE',
          statusOverride: ctx.status,
          framingOverride: ctx.framing,
        });
      }
      if (/\b(?:undisclosed\s+biological\s+sibling|intentionally\s+undisclosed|remain\s+deliberately\s+mysterious)\b/i.test(text) && /\b(?:sibling|family|branch|lineage|parent|relative)\b/i.test(text)) {
        const targetChar = /Queen\s+Valethra/i.test(text) ? { id: 'nar:character:queen-valethra', label: 'Queen Valethra' } : { id: docEnt.id, label: docEnt.label };
        pushCat({
          entity_id: targetChar.id,
          entity_label: targetChar.label,
          predicate: 'character_family_lineage',
          cat: { value: 'intentionally_undisclosed_family_branch', polarity: 'UNDISCLOSED' },
          scope: 'lineage:undisclosed_branch',
          line: lineNo,
          quote: text,
          rule_id: 'CONT-CHAR-UNDISCLOSED-LINEAGE',
          statusOverride: 'INSUFFICIENT_DATA',
          framingOverride: 'INTENTIONAL_AMBIGUITY',
        });
      }
      const charLives = /\b([A-Z][a-z]+(?:\s+[A-Z][a-z]+)*)\s+lives\s+in\s+([A-Z][a-z]+)\b/.exec(text);
      if (charLives && docPath.startsWith('content/characters/')) {
        const country = countryByName.get(charLives[2]!.toLowerCase());
        if (country) {
          pushCat({
            predicate: 'character_affiliation',
            cat: { value: `resident_of:${country.id}`, semantic_kind: 'ORGANIZATIONAL_AFFILIATION', target_entity_id: `nar:nation:${country.id.replace(/^country:/, '')}`, polarity: 'AFFIRMED' },
            scope: 'character_residence',
            line: lineNo,
            quote: text,
            rule_id: 'CONT-CHAR-RESIDENCE',
            statusOverride: ctx.status,
            framingOverride: ctx.framing,
          });
        }
      }
    }
  }

  return { facts, eligibleDocs, inspectedDocs };
}

function isAuthProd(f: ComparableFact): boolean {
  return f.source_side === 'production'
    && (f.canon_status === 'CANON_OBSERVED' || f.canon_status === 'CANON_DERIVED')
    && (!f.narrative_framing || f.narrative_framing === 'AUTHORITATIVE');
}

function continuityPassage(f: ComparableFact): NarrativePassageRef {
  return {
    side: f.source_side,
    repository: f.repository,
    commit_sha: f.commit_sha,
    path: f.path,
    blob_sha: f.blob_sha,
    line: f.line,
    locator: f.locator,
    quote: f.quote,
    claim_context: {
      entity_id: f.entity_id,
      predicate: f.predicate,
      scope: f.scope,
      unit: f.unit,
      temporal_ref: f.temporal_ref,
    },
  };
}

function resolveAffected(
  entityIds: readonly string[],
  entities: readonly NarrativeEntity[],
  stats: StatisticsDataset,
): string[] {
  const out = new Set<string>();
  for (const id of entityIds) {
    if (entities.some((e) => e.id === id) || stats.entities.some((e) => e.id === id)) {
      out.add(id);
      continue;
    }
    if (id.startsWith('country:')) {
      const nar = `nar:nation:${id.replace(/^country:/, '')}`;
      if (entities.some((e) => e.id === nar)) { out.add(nar); continue; }
    }
  }
  if (out.size === 0 && entities.some((e) => e.id === 'nar:world:asthortera')) {
    out.add('nar:world:asthortera');
  }
  return [...out].sort(codeUnitCompare);
}

const UNKNOWN_TEMPORAL_REF_RE = /^(?:unknown|unspecified|unassigned|n\/a|none|tbd|historical_era)$/i;

/**
 * Determine whether two temporal reference strings have verified applicable temporal overlap.
 * Exact matches (excluding unknown/unspecified eras) overlap; distinct BAC/AC expressions overlap
 * ONLY when both parse to authoritative hard-bounded intervals with non-empty intersection.
 */
function hasVerifiedTemporalOverlap(refA: string, refB: string): boolean {
  const a = refA.trim();
  const b = refB.trim();
  if (!a || !b || UNKNOWN_TEMPORAL_REF_RE.test(a) || UNKNOWN_TEMPORAL_REF_RE.test(b)) return false;
  if (a === b) return true;
  const pa = parseBacAcExpression(a);
  const pb = parseBacAcExpression(b);
  if (pa && pb && pa.calendar === pb.calendar) {
    const ba = authoritativeHardBounds(pa);
    const bb = authoritativeHardBounds(pb);
    if (ba && bb) {
      return ba.min <= bb.max && bb.min <= ba.max;
    }
  }
  return false;
}

/**
 * Determine whether a legal exemption's declared temporal scope actually covers `ruleTemporalRef`.
 * NEVER broadens a historical exemption (e.g. `983 BAC` or `990–980 BAC`) into an unconditional
 * `CURRENT_CANON` or out-of-period exemption.
 */
function exemptionCoversPeriod(exemptionPeriod: string, rulePeriod: string): boolean {
  const ex = exemptionPeriod.trim();
  const ru = rulePeriod.trim();
  if (!ex || !ru || UNKNOWN_TEMPORAL_REF_RE.test(ex) || UNKNOWN_TEMPORAL_REF_RE.test(ru)) return false;
  if (ex === ru) return true;
  const pEx = parseBacAcExpression(ex);
  const pRu = parseBacAcExpression(ru);
  if (pEx && pRu && pEx.calendar === pRu.calendar) {
    const bEx = authoritativeHardBounds(pEx);
    const bRu = authoritativeHardBounds(pRu);
    if (bEx && bRu) {
      return bEx.min <= bRu.min && bRu.max <= bEx.max;
    }
  }
  return false;
}

/**
 * Cross-document institutional, technology-capability, and exclusive-office continuity checks
 * operating over extracted `ComparableFact` records (never inventing canon, preserving exemptions,
 * jurisdictions, periods, documented aliases, technology version/context compatibility, and
 * Section 10 semantic boundaries).
 */
export function runContinuityIntegrityChecks(input: {
  facts: readonly ComparableFact[];
  registry: EntityIdentityRegistry;
  entities: readonly NarrativeEntity[];
  relationships: readonly NarrativeRelationship[];
  stats: StatisticsDataset;
}): Array<Omit<NarrativeAuditFinding, 'id'> & { key: string }> {
  const { entities, stats, registry } = input;
  const facts = [...input.facts].sort((a, b) =>
    codeUnitCompare(
      `${a.source_side}|${a.entity_id}|${a.predicate}|${a.scope}|${a.temporal_ref}|${a.path}|${a.locator}|${a.quote}`,
      `${b.source_side}|${b.entity_id}|${b.predicate}|${b.scope}|${b.temporal_ref}|${b.path}|${b.locator}|${b.quote}`,
    ),
  );
  const findings: Array<Omit<NarrativeAuditFinding, 'id'> & { key: string }> = [];

  // Index authoritative production legal exemptions strictly by `(scope, jurisdiction, temporal_ref, target)`.
  // NEVER broaden a historical exemption into unconditional CURRENT_CANON.
  const exemptions: Array<{ scope: string; jurisdiction: string; temporal_ref: string; target: string }> = [];
  for (const f of facts) {
    if (!isAuthProd(f)) continue;
    if (f.predicate !== 'law_applicability_rule' || f.value.type !== 'categorical') continue;
    if (f.value.exemption_target && f.value.jurisdiction) {
      exemptions.push({
        scope: f.scope,
        jurisdiction: f.value.jurisdiction,
        temporal_ref: f.temporal_ref,
        target: f.value.exemption_target,
      });
    }
  }

  const sameCanonicalTarget = (aId: string, bId: string): boolean => {
    if (aId === bId) return true;
    const normId = (id: string) => (id.startsWith('country:') && registry.records.has(`nar:nation:${id.replace(/^country:/, '')}`)
      ? `nar:nation:${id.replace(/^country:/, '')}`
      : id);
    const na = normId(aId);
    const nb = normId(bId);
    if (na === nb) return true;
    return areLinkedAspectDossiers(registry, na, nb);
  };

  const isExempt = (entityId: string, scope: string, jurisdiction: string | undefined, temporalRef: string): boolean => {
    if (!jurisdiction) return false;
    return exemptions.some((ex) =>
      ex.scope === scope
      && ex.jurisdiction === jurisdiction
      && sameCanonicalTarget(ex.target, entityId)
      && exemptionCoversPeriod(ex.temporal_ref, temporalRef),
    );
  };

  // A. Institutional applicable-rule conflicts (same entity, same rule scope, same jurisdiction, same period, opposite polarity, NO applicable exemption)
  const rulesByBucket = new Map<string, ComparableFact[]>();
  for (const f of facts) {
    if (!isAuthProd(f)) continue;
    if (f.predicate !== 'law_applicability_rule' || f.value.type !== 'categorical') continue;
    if (f.value.exemption_target || !f.scope.startsWith('rule:')) continue;
    const jur = f.value.jurisdiction;
    if (!jur) continue; // Jurisdiction required before declaring applicable rule conflict!
    const k = `${f.entity_id}|${f.scope}|${jur}|${f.temporal_ref}`;
    const list = rulesByBucket.get(k) ?? [];
    list.push(f);
    rulesByBucket.set(k, list);
  }
  for (const [, list] of rulesByBucket) {
    const affirmed = list.filter((f) => f.value.type === 'categorical' && f.value.polarity === 'AFFIRMED');
    const prohibited = list.filter((f) => f.value.type === 'categorical' && (f.value.polarity === 'PROHIBITED' || f.value.polarity === 'DENIED'));
    if (affirmed.length === 0 || prohibited.length === 0) continue;
    const a = affirmed[0]!;
    const b = prohibited[0]!;
    const jur = a.value.type === 'categorical' ? a.value.jurisdiction : undefined;
    if (isExempt(a.entity_id, a.scope, jur, a.temporal_ref)) continue;
    if (a.path === b.path && a.locator === b.locator) continue;
    findings.push({
      key: `inst-rule-conflict:${a.entity_id}:${a.scope}:${jur ?? ''}:${a.temporal_ref}`,
      category: 'INSTITUTIONAL_RULE_CONTRADICTION',
      classification: 'VERIFIED_CONTRADICTION',
      severity: 'HIGH',
      title: `Conflicting applicable institutional rule for ${a.entity_label} (${a.scope}, jurisdiction ${jur})`,
      affected_entities: resolveAffected([a.entity_id], entities, stats),
      passages: [continuityPassage(a), continuityPassage(b)],
      conflict_hypothesis: `Two authoritative production documents declare incompatible rules for ${a.entity_label} under ${a.scope} in jurisdiction ${jur} (${a.temporal_ref}) with no applicable legal exemption.`,
      storytelling_context: 'Both claims share resolved canonical entity, jurisdiction, rule scope, time period, and authoritative production canon status.',
      review_guidance: `Reconcile the conflicting institutional rules for ${a.entity_label} across ${a.path} and ${b.path}, or document an explicit exemption.`,
      is_defect: true,
      evidence_mode: 'CROSS_CLAIM',
    });
  }

  // B. Technology capability restriction vs documented actual usage (same entity, same capability scope, same period, compatible version/applicability/operating context)
  const techByBucket = new Map<string, ComparableFact[]>();
  for (const f of facts) {
    if (!isAuthProd(f)) continue;
    if (f.predicate !== 'technology_capability_rule' || f.value.type !== 'categorical') continue;
    const k = `${f.entity_id}|${f.scope}|${f.temporal_ref}`;
    const list = techByBucket.get(k) ?? [];
    list.push(f);
    techByBucket.set(k, list);
  }
  for (const [, list] of techByBucket) {
    const restrictions = list.filter((f) => f.value.type === 'categorical' && f.value.semantic_kind === 'TECHNOLOGY_CAPABILITY' && (f.value.polarity === 'PROHIBITED' || f.value.polarity === 'DENIED'));
    const usages = list.filter((f) => f.value.type === 'categorical' && f.value.semantic_kind === 'TECHNOLOGY_USAGE' && (f.value.polarity === 'USED_OR_CLAIMED' || f.value.polarity === 'AFFIRMED'));
    if (restrictions.length === 0 || usages.length === 0) continue;
    const emittedKeys = new Set<string>();
    for (const r of restrictions) {
      if (r.value.type !== 'categorical') continue;
      for (const u of usages) {
        if (u.value.type !== 'categorical') continue;
        if (r.path === u.path && r.locator === u.locator) continue;
        const compat = checkTechCapabilityCompatibility(r.value, u.value, r.entity_id);
        if (!compat.compatible) continue;
        const key = `tech-capability-usage-conflict:${r.entity_id}:${r.scope}:${r.temporal_ref}`;
        if (emittedKeys.has(key)) continue;
        emittedKeys.add(key);
        findings.push({
          key,
          category: 'TECHNOLOGY_CAPABILITY_CONTRADICTION',
          classification: 'VERIFIED_CONTRADICTION',
          severity: 'HIGH',
          title: `Technology capability restriction violated by documented usage for ${r.entity_label} (${r.scope})`,
          affected_entities: resolveAffected([r.entity_id], entities, stats),
          passages: [continuityPassage(r), continuityPassage(u)],
          conflict_hypothesis: `Authoritative source ${r.path} documents a capability restriction (${r.value.value}) for ${r.entity_label}, while ${u.path} documents active usage (${u.value.value}) under compatible version, scope, operating context, and period (${r.temporal_ref}).`,
          storytelling_context: 'Capability restrictions and documented actual usages must remain mutually consistent when sharing compatible version, applicability, operating context, and period.',
          review_guidance: `Verify whether ${u.path} reflects an exemption/upgrade or contradicts the documented technology limit in ${r.path}.`,
          is_defect: true,
          evidence_mode: 'CROSS_CLAIM',
        });
      }
    }
  }

  // C. Exclusive single-holder office conflicts:
  //    1. Resolve explicitly documented production-authoritative aliases via `registry` BEFORE treating
  //       differently written holder names as distinct people (never infer identity from name similarity!).
  //    2. Require compatible jurisdiction AND verified applicable temporal overlap.
  const exclusiveOffices = new Map<string, ComparableFact[]>();
  for (const f of facts) {
    if (!isAuthProd(f)) continue;
    if (f.predicate !== 'institutional_leadership_office' || f.value.type !== 'categorical') continue;
    if (f.value.exclusivity !== 'EXCLUSIVE_SINGLE_HOLDER') continue;
    const k = `${f.entity_id}|${f.scope}`;
    const list = exclusiveOffices.get(k) ?? [];
    list.push(f);
    exclusiveOffices.set(k, list);
  }
  const resolveHolderKey = (holderName: string, temporalRef: string): { key: string; ambiguous: boolean } => {
    const res = resolveEntityIdentity(registry, holderName, {
      temporalRef,
      followAspectLink: true,
      includeProposed: false,
      includeArchived: false,
    });
    if (res.status === 'RESOLVED' && res.canonical_id) {
      return { key: `canonical:${res.canonical_id}`, ambiguous: false };
    }
    if (res.status === 'AMBIGUOUS') {
      return { key: `ambiguous:${res.candidate_ids.join(',')}`, ambiguous: true };
    }
    return { key: `raw:${normalizeNameKey(holderName)}`, ambiguous: false };
  };
  for (const [, list] of exclusiveOffices) {
    const emittedKeys = new Set<string>();
    for (let i = 0; i < list.length; i++) {
      const a = list[i]!;
      if (a.value.type !== 'categorical') continue;
      for (let j = i + 1; j < list.length; j++) {
        const b = list[j]!;
        if (b.value.type !== 'categorical') continue;
        if (a.path === b.path && a.locator === b.locator) continue;
        // Jurisdiction compatibility: both must match (or both omit jurisdiction on the same entity)
        const jurA = a.value.jurisdiction ? normalizeNameKey(a.value.jurisdiction) : '';
        const jurB = b.value.jurisdiction ? normalizeNameKey(b.value.jurisdiction) : '';
        if (jurA !== jurB) continue;
        // Applicable temporal overlap required before declaring an exclusive office conflict
        if (!hasVerifiedTemporalOverlap(a.temporal_ref, b.temporal_ref)) continue;

        const nameA = a.value.value;
        const nameB = b.value.value;
        if (normalizeNameKey(nameA) === normalizeNameKey(nameB)) continue;
        // Resolve explicit documented aliases (production-authoritative only) without fuzzy matching
        const holderA = resolveHolderKey(nameA, a.temporal_ref);
        const holderB = resolveHolderKey(nameB, b.temporal_ref);
        if (holderA.ambiguous || holderB.ambiguous) continue;
        if (holderA.key === holderB.key) continue;

        const pairNames = [normalizeNameKey(nameA), normalizeNameKey(nameB)].sort(codeUnitCompare);
        const periodLabel = a.temporal_ref === b.temporal_ref ? a.temporal_ref : `${a.temporal_ref} ∩ ${b.temporal_ref}`;
        const key = `exclusive-office-conflict:${a.entity_id}:${a.scope}:${jurA}:${periodLabel}:${pairNames[0]}:${pairNames[1]}`;
        if (emittedKeys.has(key)) continue;
        emittedKeys.add(key);

        findings.push({
          key,
          category: 'RELATIONSHIP_INCONSISTENCY',
          classification: 'VERIFIED_CONTRADICTION',
          severity: 'HIGH',
          title: `Conflicting exclusive officeholders for ${a.entity_label} (${a.scope}, ${periodLabel}): ${nameA} vs ${nameB}`,
          affected_entities: resolveAffected([a.entity_id], entities, stats),
          passages: [continuityPassage(a), continuityPassage(b)],
          conflict_hypothesis: `An explicitly exclusive single-holder office (${a.scope}${jurA ? `, jurisdiction ${jurA}` : ''}) for ${a.entity_label} during overlapping period ${periodLabel} is simultaneously assigned to distinct holders ${nameA} and ${nameB}.`,
          storytelling_context: 'Different people may hold an office across non-overlapping periods, documented aliases of the same person are compatible, and compatible roles may coexist, but an explicitly exclusive office cannot have conflicting holders in the same jurisdiction and overlapping period.',
          review_guidance: `Verify tenure periods, documented aliases, or reconcile the conflicting officeholder statements across ${a.path} and ${b.path}.`,
          is_defect: true,
          evidence_mode: 'CROSS_CLAIM',
        });
      }
    }
  }

  return findings;
}
