/**
 * RS-AUTO-INTEGRITY-009 Phase D.3 — Source-Grounded Chronology Extraction & Relational Timeline Checks.
 *
 * Reuses `ComparableFact` and feeds directly into `runFactConsistencyAudit()` (no parallel timeline
 * engine). Inspects actual Reltroner Studio historical documents (timeline, treaties/laws, events/wars,
 * institutional lineages) on both production and remodeling snapshots while strictly preserving:
 *  - BAC/AC calendar semantics vs incompatible Earth CE and local civilizational calendars.
 *  - Precision & uncertainty (`EXACT`, `APPROXIMATE`, `BOUNDED_RANGE`, `UNKNOWN`).
 *  - Historical framing (`AUTHORITATIVE`, `ARCHIVED`/`HISTORICAL_SUPERSEDED`, `PROPOSED`, `INTENTIONAL_AMBIGUITY`, `UNRELIABLE_NARRATION`).
 *  - Predecessor/successor institutional continuity and treaty signing vs ratification vs effective dates.
 *  - Strict temporal ordering cycles (only over strict-before constraints, never general relationship graphs).
 */

import type { EpistemicStatus } from '../../domain/status.ts';
import type {
  NarrativeAuditFinding,
  NarrativeEntity,
  NarrativePassageRef,
} from '../../domain/creative.ts';
import type { StatisticsDataset } from '../../domain/observation.ts';
import type { SourceSnapshot } from '../comparator.ts';
import { codeUnitCompare } from '../canonical.ts';
import { plainText, readLines } from '../evidence.ts';
import { parseFrontmatter } from '../markdown.ts';
import { slug } from '../observations.ts';
import type { ComparableFact, FactNarrativeFraming } from './fact-consistency.ts';
import {
  authoritativeHardBounds,
  checkTemporalOverlap,
  compareNormalizedTemporalValues,
  detectStrictTemporalCycles,
  evaluateStrictPrecedence,
  formatTemporalValue,
  normalizeCalendar,
  parseBacAcExpression,
  type NormalizedTemporalValue,
  type StrictTemporalEdge,
  type TemporalFactPredicate,
} from './temporal-contracts.ts';

export const CHRONOLOGY_TIMELINE_PATH = 'content/events/history-timeline.md';

export const CHRONOLOGY_NAMED_MILESTONES: ReadonlyArray<{
  entity_id: string;
  label: string;
  predicate: TemporalFactPredicate;
  scope: string;
  pattern: RegExp;
}> = Object.freeze([
  { entity_id: 'event:first-depeisitian-arrival', label: 'First Depeisitian Arrival', predicate: 'event_date_bac', scope: 'historical_event_date', pattern: /\bFirst Depeisitian Arrival\b/i },
  { entity_id: 'event:early-cutter-investigation', label: 'Early Cutter Investigation', predicate: 'event_date_bac', scope: 'historical_event_date', pattern: /\bEarly Cutter Investigation\b/i },
  { entity_id: 'event:cutter-rediscovery', label: 'Cutter Rediscovery', predicate: 'event_date_bac', scope: 'historical_event_date', pattern: /\bCutter Rediscovery\b/i },
  { entity_id: 'event:first-depeisit-wave', label: 'First Depeisit Wave', predicate: 'event_date_bac', scope: 'historical_event_date', pattern: /\bFirst Depeisit Wave\b/i },
  { entity_id: 'event:origin-of-beluftner', label: 'Origin of Beluftner', predicate: 'event_date_bac', scope: 'historical_event_date', pattern: /\bOrigin\s+of\s+Beluftner\b/i },
  { entity_id: 'event:beluftner-expansion', label: 'Beluftner Expansion', predicate: 'event_date_bac', scope: 'historical_event_date', pattern: /\bBeluftner\s+Expansion\b/i },
  { entity_id: 'event:arrival-of-cosmeilia', label: 'Arrival of Cosmeilia', predicate: 'event_date_bac', scope: 'historical_event_date', pattern: /\bArrival\s+of\s+Cosmeilia\b/i },
  { entity_id: 'event:beluftner-cosmeilia-conflict', label: 'Beluftner–Cosmeilia Conflict', predicate: 'event_interval', scope: 'conflict_active_phase', pattern: /\bBeluftner[–-]Cosmeilia\s+Conflict\b/i },
  { entity_id: 'event:war-of-frequencies', label: 'War of Frequencies', predicate: 'event_interval', scope: 'conflict_active_phase', pattern: /\bWar\s+of\s+Frequencies\b/i },
  { entity_id: 'event:cenrestier-kalgered-war', label: 'Cenrestier–Kalgered War', predicate: 'event_interval', scope: 'conflict_active_phase', pattern: /\bCenrestier[–-]Kalgered\s+War\b/i },
  { entity_id: 'treaty:highstone', label: 'Treaty of Highstone', predicate: 'treaty_signing_date', scope: 'treaty_signing', pattern: /\bTreaty\s+of\s+Highstone\b/i },
  { entity_id: 'event:depeisit-economic-crisis', label: 'Depeisit Economic Crisis', predicate: 'event_date_bac', scope: 'historical_event_date', pattern: /\bDepeisit\s+Economic\s+Crisis\b/i },
  { entity_id: 'event:neiput-border-crisis', label: 'Neiput Border Crisis', predicate: 'event_date_bac', scope: 'historical_event_date', pattern: /\bNeiput\s+Border\s+Crisis\b/i },
  { entity_id: 'event:reltronland-depcutland-war', label: 'Reltronland–Depcutland War (War of Conscience)', predicate: 'event_interval', scope: 'open_war_phase', pattern: /\b(?:Reltronland[–-]Depcutland\s+War|War\s+of\s+Conscience)\b/i },
  { entity_id: 'event:reiweston-bay-trade-crisis', label: 'Reiweston Bay Trade Crisis', predicate: 'event_date_bac', scope: 'historical_event_date', pattern: /\bReiweston\s+Bay\s+Trade\s+Crisis\b/i },
  { entity_id: 'treaty:troncut-treaty', label: 'Troncut Treaty', predicate: 'treaty_signing_date', scope: 'treaty_signing', pattern: /\bTroncut\s+Treaty\b/i },
  { entity_id: 'treaty:interplanetary-transit-accord', label: 'Interplanetary Transit Accord', predicate: 'treaty_signing_date', scope: 'treaty_signing', pattern: /\bInterplanetary\s+Transit\s+Accord\b/i },
  { entity_id: 'treaty:stelhaven-accord', label: 'Stelhaven Accord', predicate: 'treaty_ratification_date', scope: 'treaty_ratification', pattern: /\bStelhaven(?:\s*\(Kalgered\))?\s+Accord\b/i },
  { entity_id: 'treaty:aviashenwelt-accord', label: 'Aviashenwelt Accord', predicate: 'treaty_signing_date', scope: 'treaty_signing', pattern: /\bAviashenwelt\s+Accord\b/i },
  { entity_id: 'treaty:twin-digital-accord', label: 'Twin Digital Accord', predicate: 'treaty_signing_date', scope: 'treaty_signing', pattern: /\bTwin\s+Digital\s+Accord\b/i },
  { entity_id: 'treaty:energy-codex', label: 'Energy Codex', predicate: 'treaty_effective_date', scope: 'treaty_effective', pattern: /\bEnergy\s+Codex\b/i },
  { entity_id: 'institution:bytebite', label: 'ByteBite', predicate: 'institution_establishment', scope: 'institutional_establishment', pattern: /\bFounding\s+of\s+ByteBite\b/i },
  { entity_id: 'institution:global-union', label: 'Global Union', predicate: 'institution_establishment', scope: 'institutional_establishment', pattern: /\bFormation\s+of\s+the\s+Global\s+Union\b/i },
  { entity_id: 'institution:asthortera-space-command', label: 'Asthortera Space Command (ASC)', predicate: 'institution_establishment', scope: 'institutional_establishment', pattern: /\bFormation\s+of\s+(?:Asthortera\s+Space\s+Command|ASC)\b/i },
  { entity_id: 'institution:reltronland-space-command', label: 'Reltronland Space Command (RSC)', predicate: 'institution_establishment', scope: 'institutional_establishment', pattern: /\bFounding\s+of\s+(?:Reltronland\s+Space\s+Command|RSC)\b/i },
  { entity_id: 'event:voidgate-conflict', label: 'Voidgate Conflict', predicate: 'event_date_bac', scope: 'historical_event_date', pattern: /\bVoidgate\s+Conflict\b/i },
  { entity_id: 'treaty:astralis-sovereignty-act', label: 'Astralis Sovereignty Act', predicate: 'treaty_effective_date', scope: 'treaty_effective', pattern: /\bAstralis\s+Sovereignty\s+Act\b/i },
  { entity_id: 'event:doctrinal-rift', label: 'ASC–RSC Doctrinal Rift', predicate: 'event_date_bac', scope: 'historical_event_date', pattern: /\bDoctrinal\s+Rift\b/i },
  { entity_id: 'treaty:treaty-of-cyrelyn', label: 'Treaty of Cyrelyn', predicate: 'treaty_signing_date', scope: 'treaty_signing', pattern: /\bTreaty\s+of\s+Cyrelyn\b/i },
  { entity_id: 'event:opening-abyss-of-comfort', label: 'Opening of The Abyss of Comfort', predicate: 'event_date_bac', scope: 'historical_event_date', pattern: /\bOpening\s+of\s+The\s+Abyss\s+of\s+Comfort\b/i },
]);

function classifyHeadingCtx(heading: string): { status: EpistemicStatus; framing: FactNarrativeFraming } {
  const h = heading.toLowerCase();
  if (/\b(?:archived|superseded|legacy|pre-rebase|retired|historical snapshot|nccm\s*v[234])\b/.test(h)) {
    return { status: 'ARCHIVED', framing: 'HISTORICAL_SUPERSEDED' };
  }
  if (/\b(?:remodeling|proposal|provisional|working draft|unratified)\b/.test(h)) {
    return { status: 'PROPOSED', framing: 'AUTHORITATIVE' };
  }
  if (/\b(?:scenario|hypothetical|what-if|simulation|estimate|projection)\b/.test(h)) {
    return { status: 'SCENARIO', framing: 'AUTHORITATIVE' };
  }
  if (/\b(?:deliberately mysterious|intentional ambiguity|open canon|unestablished|mythic|pre-recorded)\b/.test(h)) {
    return { status: 'CANON_OBSERVED', framing: 'INTENTIONAL_AMBIGUITY' };
  }
  if (/\b(?:unreliable|propaganda|in-world perspective|competing accounts|rumor)\b/.test(h)) {
    return { status: 'CANON_OBSERVED', framing: 'UNRELIABLE_NARRATION' };
  }
  return { status: 'CANON_OBSERVED', framing: 'AUTHORITATIVE' };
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
  // Non-authoritative parent status/framing is strictly inherited downward across nested headings
  // and can never be silently promoted back to CANON_OBSERVED / AUTHORITATIVE by an ordinary subheading.
  const status = statusRank(local.status) > statusRank(parent.status) ? local.status : parent.status;
  const framing = parent.framing !== 'AUTHORITATIVE'
    ? (local.framing === 'HISTORICAL_SUPERSEDED' ? 'HISTORICAL_SUPERSEDED' : parent.framing)
    : local.framing;
  return { status, framing };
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
    || /\b(?:proposed|not\s+ratified|unratified|draft|provisional)\b/i.test(statusText)
  ) {
    return { status: 'PROPOSED', framing: 'AUTHORITATIVE' };
  }
  return { status: 'CANON_OBSERVED', framing: 'AUTHORITATIVE' };
}

function lineFraming(line: string, current: { status: EpistemicStatus; framing: FactNarrativeFraming }): { status: EpistemicStatus; framing: FactNarrativeFraming } {
  const low = line.toLowerCase();
  if (/\b(?:superseded|archived|former vintage|retired)\b/.test(low)) return { status: 'ARCHIVED', framing: 'HISTORICAL_SUPERSEDED' };
  let local: { status: EpistemicStatus; framing: FactNarrativeFraming } = { status: 'CANON_OBSERVED', framing: 'AUTHORITATIVE' };
  if (/\b(?:deliberately mysterious|intentionally ambiguous|not fully established|open canon)\b/.test(low)) local = { status: local.status, framing: 'INTENTIONAL_AMBIGUITY' };
  else if (/\b(?:unreliable narrator|in-world perspective|propaganda|disputed rumor)\b/.test(low)) local = { status: local.status, framing: 'UNRELIABLE_NARRATION' };
  else if (/\b(?:remodeling proposal|provisional candidate|unratified proposal)\b/.test(low)) local = { status: 'PROPOSED', framing: local.framing };
  else if (/\b(?:conditional scenario|hypothetical scenario|simulation v\d+)\b/.test(low)) local = { status: 'SCENARIO', framing: local.framing };
  return mergeSectionCtx(current, local);
}

function isChronologyDocPath(p: string): boolean {
  return (
    p.startsWith('content/events/')
    || p.startsWith('content/laws/')
    || p.startsWith('content/organizations/')
  ) && p.endsWith('.md');
}

function canonicalEntityForDoc(docPath: string): { id: string; label: string; kind: 'treaty' | 'institution' | 'event' } {
  const stem = docPath.split('/').pop()!.replace(/\.md$/i, '');
  if (stem === 'stelhaven-accord-983') return { id: 'treaty:stelhaven-accord', label: 'Stelhaven Accord', kind: 'treaty' };
  if (stem === 'aviashenwelt-accord') return { id: 'treaty:aviashenwelt-accord', label: 'Aviashenwelt Accord', kind: 'treaty' };
  if (stem === 'twin-digital-accord') return { id: 'treaty:twin-digital-accord', label: 'Twin Digital Accord', kind: 'treaty' };
  if (stem === 'energy-codex-949') return { id: 'treaty:energy-codex', label: 'Energy Codex', kind: 'treaty' };
  if (stem === 'galactic-alignment-treaty') return { id: 'treaty:galactic-alignment-treaty', label: 'Galactic Alignment Treaty', kind: 'treaty' };
  if (stem === 'asthortera-space-command') return { id: 'institution:asthortera-space-command', label: 'Asthortera Space Command (ASC)', kind: 'institution' };
  if (stem === 'reltronland-space-command') return { id: 'institution:reltronland-space-command', label: 'Reltronland Space Command (RSC)', kind: 'institution' };
  if (stem === 'bytebite') return { id: 'institution:bytebite', label: 'ByteBite', kind: 'institution' };
  if (stem === 'tcbc-troneiput-cutneiput-banking-corporation') return { id: 'institution:tcbc', label: 'TCBC', kind: 'institution' };
  if (stem === 'great-clearance-963bac') return { id: 'event:great-clearance', label: 'The Great Clearance of 963 BAC', kind: 'event' };
  if (stem === 'vanyathra-ground-war') return { id: 'event:crimson-hour-of-vanyathra', label: 'The Crimson Hour of Vanyathra', kind: 'event' };
  if (stem === 'beluftner-cosmeilia-conflict') return { id: 'event:beluftner-cosmeilia-conflict', label: 'Beluftner–Cosmeilia Conflict', kind: 'event' };
  if (stem === 'kalgered-cosmeilia-transit-agreement') return { id: 'event:kalgered-cosmeilia-transit-agreement', label: 'Kalgered–Cosmeilia Transit Agreement', kind: 'event' };
  if (docPath.startsWith('content/laws/')) return { id: `treaty:${slug(stem)}`, label: stem.replace(/-/g, ' '), kind: 'treaty' };
  if (docPath.startsWith('content/organizations/')) return { id: `institution:${slug(stem)}`, label: stem.replace(/-/g, ' '), kind: 'institution' };
  return { id: `event:${slug(stem)}`, label: stem.replace(/-/g, ' '), kind: 'event' };
}

export interface ChronologyExtractionOutput {
  facts: ComparableFact[];
  eligibleDocs: string[];
  inspectedDocs: string[];
}

/**
 * Extract structured temporal facts (epochs, milestones, treaty signing/ratification/effective dates,
 * institutional establishment/predecessor/succession/dissolution, approximate ranges, Earth CE
 * boundaries, and explicit before/after ordering prerequisites) from pinned historical documents.
 */
export async function extractChronologyFacts(
  snapshot: SourceSnapshot,
  stats: StatisticsDataset,
): Promise<ChronologyExtractionOutput> {
  const facts: ComparableFact[] = [];
  const eligibleDocs: string[] = [];
  const inspectedDocs: string[] = [];
  const isRemod = snapshot.identity.side === 'remodeling';
  const countryByName = new Map(stats.entities.filter((e) => e.kind === 'country').map((e) => [e.name.toLowerCase(), e]));

  const docPaths = [...snapshot.entries.keys()]
    .filter((p) => isChronologyDocPath(p) && snapshot.entries.get(p)?.type === 'blob')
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
    const docEntity = canonicalEntityForDoc(docPath);

    const headingStack: Array<{ level: number; status: EpistemicStatus; framing: FactNarrativeFraming }> = [
      { level: 0, status: docBaseCtx.status, framing: docBaseCtx.framing },
    ];
    let sectionCtx: { status: EpistemicStatus; framing: FactNarrativeFraming } = {
      status: docBaseCtx.status,
      framing: docBaseCtx.framing,
    };
    let inEpochTable = false;
    let inFrontmatter = false;

    const pushTemporal = (opts: {
      entity_id: string;
      entity_label: string;
      predicate: ComparableFact['predicate'];
      temporal: NormalizedTemporalValue;
      scope: string;
      temporal_ref: string;
      line: number;
      quote: string;
      rule_id: string;
      statusOverride?: EpistemicStatus;
      framingOverride?: FactNarrativeFraming;
      actorRole?: ComparableFact['temporal_actor_role'];
      predecessorId?: string;
      successorId?: string;
    }) => {
      const status = isRemod
        ? 'PROPOSED'
        : opts.temporal.precision === 'UNKNOWN'
          ? 'INSUFFICIENT_DATA'
          : (opts.statusOverride ?? sectionCtx.status);
      facts.push({
        entity_id: opts.entity_id,
        entity_label: opts.entity_label,
        predicate: opts.predicate,
        value: { type: 'temporal', temporal: opts.temporal },
        unit: opts.temporal.calendar,
        scope: opts.scope,
        temporal_ref: opts.temporal_ref,
        calendar: opts.temporal.calendar,
        temporal_precision: opts.temporal.precision,
        original_date: opts.temporal.original_date,
        canon_status: status,
        narrative_framing: opts.framingOverride ?? sectionCtx.framing,
        source_side: snapshot.identity.side,
        repository: snapshot.identity.repository,
        commit_sha: snapshot.identity.commit_sha,
        path: docPath,
        blob_sha: entry.sha,
        line: opts.line,
        locator: `${docPath}#L${opts.line}`,
        quote: opts.quote,
        rule_id: opts.rule_id,
        temporal_actor_role: opts.actorRole,
        predecessor_entity_id: opts.predecessorId,
        successor_entity_id: opts.successorId,
      });
    };

    const pushOrdering = (opts: {
      earlier_entity_id: string;
      earlier_label: string;
      later_entity_id: string;
      later_label: string;
      strict: boolean;
      line: number;
      quote: string;
      rule_id: string;
      statusOverride?: EpistemicStatus;
    }) => {
      const status = isRemod ? 'PROPOSED' : (opts.statusOverride ?? sectionCtx.status);
      facts.push({
        entity_id: `${opts.earlier_entity_id}->${opts.later_entity_id}`,
        entity_label: `${opts.earlier_label} before ${opts.later_label}`,
        predicate: 'temporal_prerequisite',
        value: {
          type: 'temporal_ordering',
          earlier_entity_id: opts.earlier_entity_id,
          earlier_label: opts.earlier_label,
          later_entity_id: opts.later_entity_id,
          later_label: opts.later_label,
          strict: opts.strict,
        },
        unit: 'BAC_AC',
        scope: opts.strict ? 'strict_temporal_before' : 'non_strict_temporal_before',
        temporal_ref: 'CHRONOLOGICAL_ORDERING',
        calendar: 'BAC_AC',
        temporal_precision: 'EXACT',
        canon_status: status,
        narrative_framing: sectionCtx.framing,
        source_side: snapshot.identity.side,
        repository: snapshot.identity.repository,
        commit_sha: snapshot.identity.commit_sha,
        path: docPath,
        blob_sha: entry.sha,
        line: opts.line,
        locator: `${docPath}#L${opts.line}`,
        quote: opts.quote,
        rule_id: opts.rule_id,
      });
    };

    for (let i = 0; i < lines.length; i++) {
      const raw = lines[i]!;
      const lineNo = i + 1;
      const trimmed = raw.trim();
      if (i === 0 && trimmed === '---') { inFrontmatter = true; continue; }
      if (inFrontmatter) { if (trimmed === '---') inFrontmatter = false; continue; }

      const text = plainText(raw);
      if (!text) continue;

      // Track nested section context via heading-depth stack (strict inheritance of non-authoritative framing/status)
      const headingMatch = /^(#{1,6})\s+/.exec(raw);
      if (headingMatch) {
        const level = headingMatch[1]!.length;
        while (headingStack.length > 1 && headingStack[headingStack.length - 1]!.level >= level) {
          headingStack.pop();
        }
        const parentCtx = headingStack[headingStack.length - 1]!;
        const localCtx = classifyHeadingCtx(text);
        const merged = mergeSectionCtx(parentCtx, localCtx);
        headingStack.push({ level, status: merged.status, framing: merged.framing });
        sectionCtx = merged;
        inEpochTable = false;

        // 1. Timeline / event / org headings with explicit BAC/AC or approximate date prefixes:
        //    e.g. "### 983 BAC — The Stelhaven Accord", "### 1048–1030 BAC — Reltronland–Depcutland War",
        //    "## 2.3 The Orbital Infrastructure Era --- c. 900--700 BAC", "# ... Twin Digital Accord (966 BAC)",
        //    "## ... Energy Codex Year 949 BAC"
        const headingPrefix = /^((?:c\.|ca\.|circa|~)?\s*\d{1,5}(?:\s*(?:–|--|-)\s*\d{1,5}\+?)?\s*(?:BAC|AC)(?:\s*(?:–|--|-)\s*(?:Year\s*0|\d{1,5}\s*(?:BAC|AC)))?)\s*[—–-]+\s*(.+)$/i.exec(text);
        const headingSuffix = /^(.+?)\s*(?:---|—|–)\s*((?:c\.|ca\.|circa|~)?\s*\d{1,5}(?:\s*(?:–|--|-)\s*\d{1,5}\+?)?\s*(?:BAC|AC))$/i.exec(text);
        const headingParen = /^(.+?)\s*\(((?:c\.|ca\.|circa|~)?\s*\d{1,5}(?:\s*(?:–|--|-)\s*\d{1,5}\+?)?\s*(?:BAC|AC))\)$/i.exec(text);
        const headingDateExpr = headingPrefix?.[1] ?? headingSuffix?.[2] ?? headingParen?.[2] ?? null;
        const headingTitle = (headingPrefix?.[2] ?? headingSuffix?.[1] ?? headingParen?.[1] ?? text).trim();

        if (headingDateExpr) {
          const parsed = parseBacAcExpression(headingDateExpr);
          if (parsed) {
            // Check against canonical cross-document milestones
            let matchedMilestone = false;
            for (const ms of CHRONOLOGY_NAMED_MILESTONES) {
              if (!ms.pattern.test(headingTitle)) continue;
              // Do not conflate beluftner-cosmeilia-conflict.md's top narrative-arc heading (3535–3352 BAC)
              // with the open-hostility standoff phase (3364–3352 BAC) unless explicitly the same scope.
              if (docPath === 'content/events/beluftner-cosmeilia-conflict.md' && ms.entity_id === 'event:beluftner-cosmeilia-conflict' && /^#\s/.test(raw)) {
                pushTemporal({
                  entity_id: ms.entity_id,
                  entity_label: ms.label,
                  predicate: 'era_boundary',
                  temporal: parsed,
                  scope: 'full_narrative_arc_span',
                  temporal_ref: 'HISTORICAL_ERA',
                  line: lineNo,
                  quote: text,
                  rule_id: 'CHRONO-ARC-HEADING',
                });
                matchedMilestone = true;
                break;
              }
              // Distinguish explicit commencement/conclusion point headings ("War Begins" / "War Ends") from full multi-year intervals.
              let resolvedPredicate: TemporalFactPredicate = ms.predicate;
              let resolvedScope = ms.scope;
              if (ms.predicate === 'event_interval' && parsed.start_axis !== null && parsed.end_axis !== null && parsed.start_axis === parsed.end_axis) {
                if (/\b(?:begins|starts|commences|outbreak|commencement)\b/i.test(headingTitle)) {
                  resolvedPredicate = 'event_commencement';
                  resolvedScope = 'event_commencement';
                } else if (/\b(?:ends|concludes|conclusion|ceasefire)\b/i.test(headingTitle)) {
                  resolvedPredicate = 'event_conclusion';
                  resolvedScope = 'event_conclusion';
                }
              }
              const pred: TemporalFactPredicate = resolvedPredicate;
              const resolvedTemporalRef =
                pred === 'treaty_signing_date' || pred === 'treaty_ratification_date' || pred === 'treaty_effective_date'
                  ? 'TREATY_MILESTONE'
                  : pred === 'institution_establishment' || pred === 'institution_dissolution' || pred === 'institution_succession' || pred === 'predecessor_institutional_formation'
                    ? 'INSTITUTIONAL_MILESTONE'
                    : 'HISTORICAL_EVENT';
              pushTemporal({
                entity_id: ms.entity_id,
                entity_label: ms.label,
                predicate: resolvedPredicate,
                temporal: parsed,
                scope: resolvedScope,
                temporal_ref: resolvedTemporalRef,
                line: lineNo,
                quote: text,
                rule_id: 'CHRONO-MILESTONE-HEADING',
              });
              matchedMilestone = true;
              break;
            }
            // Capture approximate era ranges & inverted headings even when not a named cross-doc milestone
            if (!matchedMilestone && (parsed.precision === 'APPROXIMATE' || parsed.inverted)) {
              const eraId = `era:${slug(docPath.split('/').pop()!.replace(/\.md$/, ''))}:${slug(headingTitle).slice(0, 40)}`;
              pushTemporal({
                entity_id: eraId,
                entity_label: headingTitle,
                predicate: 'era_boundary',
                temporal: parsed,
                scope: 'documented_era_span',
                temporal_ref: 'HISTORICAL_ERA',
                line: lineNo,
                quote: text,
                rule_id: parsed.inverted ? 'CHRONO-INVERTED-HEADING' : 'CHRONO-APPROX-ERA-HEADING',
              });
            }
            // Capture explicit single-document H1/H2 date headers for laws/treaties/events
            if (!matchedMilestone && /^#{1,2}\s/.test(raw) && docPath.startsWith('content/laws/')) {
              pushTemporal({
                entity_id: docEntity.id,
                entity_label: docEntity.label,
                predicate: 'treaty_signing_date',
                temporal: parsed,
                scope: 'treaty_signing',
                temporal_ref: 'TREATY_MILESTONE',
                line: lineNo,
                quote: text,
                rule_id: 'CHRONO-LAW-HEADING',
              });
            }
          }
        } else if (/^#{1,2}\s/.test(raw) && docPath === 'content/laws/energy-codex-949.md') {
          const m = /Energy\s+Codex\s+Year\s+(\d{1,5}\s*BAC)/i.exec(text);
          const parsed = m ? parseBacAcExpression(m[1]!) : null;
          if (parsed) {
            pushTemporal({
              entity_id: 'treaty:energy-codex',
              entity_label: 'Energy Codex',
              predicate: 'treaty_effective_date',
              temporal: parsed,
              scope: 'treaty_effective',
              temporal_ref: 'TREATY_MILESTONE',
              line: lineNo,
              quote: text,
              rule_id: 'CHRONO-LAW-HEADING',
            });
          }
        } else if (/^#{1,2}\s/.test(raw) && docPath === 'content/events/great-clearance-963bac.md') {
          const m = /Great\s+Clearance\s+of\s+(\d{1,5}\s*BAC)/i.exec(text);
          const parsed = m ? parseBacAcExpression(m[1]!) : null;
          if (parsed) {
            pushTemporal({
              entity_id: 'event:great-clearance',
              entity_label: 'The Great Clearance of 963 BAC',
              predicate: 'event_date_bac',
              temporal: parsed,
              scope: 'historical_event_date',
              temporal_ref: 'HISTORICAL_EVENT',
              line: lineNo,
              quote: text,
              rule_id: 'CHRONO-EVENT-HEADING',
            });
          }
        } else if (/^#\s/.test(raw) && /\b(\d{4})\s*[–-]\s*(\d{4})\b/.test(text) && docPath === 'content/events/reltroner-epistemic-history-2018-2026.md') {
          const em = /\b(20\d{2})\s*[–-]\s*(20\d{2})\b/.exec(text);
          if (em) {
            pushTemporal({
              entity_id: 'event:reltroner-epistemic-history',
              entity_label: 'Reltroner Epistemic History (Earth CE)',
              predicate: 'era_boundary',
              temporal: {
                calendar: 'EARTH_CE',
                precision: 'EXACT',
                start_axis: Number(em[1]),
                end_axis: Number(em[2]),
                original_date: `${em[1]}–${em[2]} CE`,
              },
              scope: 'earth_editorial_history',
              temporal_ref: 'EARTH_CHRONOLOGY',
              line: lineNo,
              quote: text,
              rule_id: 'CHRONO-EARTH-CE-HEADING',
            });
          }
        }
        continue;
      }

      // 2. High-level Epoch table in history-timeline.md (`| Epoch | Range | Core Function |`)
      if (docPath === CHRONOLOGY_TIMELINE_PATH && /^\|\s*Epoch\s*\|\s*Range\s*\|/i.test(trimmed)) {
        inEpochTable = true;
        continue;
      }
      if (inEpochTable) {
        if (!trimmed.startsWith('|')) { inEpochTable = false; }
        else {
          const cells = trimmed.split('|').slice(1, -1).map((c) => plainText(c));
          if (cells.length >= 3 && /^[IVX]+$/i.test(cells[0]!)) {
            const parsed = parseBacAcExpression(cells[1]!);
            if (parsed) {
              pushTemporal({
                entity_id: `era:epoch-${cells[0]!.toLowerCase()}`,
                entity_label: `Epoch ${cells[0]}: ${cells[2]}`,
                predicate: 'era_boundary',
                temporal: parsed,
                scope: 'universe_epoch_boundary',
                temporal_ref: 'UNIVERSE_EPOCH',
                line: lineNo,
                quote: text,
                rule_id: 'CHRONO-EPOCH-TABLE',
                ...(parsed.precision === 'UNKNOWN' ? { statusOverride: 'INSUFFICIENT_DATA' as const, framingOverride: 'INTENTIONAL_AMBIGUITY' as const } : {}),
              });
            }
          }
          continue;
        }
      }

      const ctx = lineFraming(text, sectionCtx);

      // 3. Explicit structured metadata lines across treaties, laws, events, and organizations:
      //    e.g. "**Date Ratified**: 983 BAC", "**Signed**: Year 109 AC", "**Date:** 19 Thireon 138 AC",
      //    "* **Founded:** Year 920 BAC", "**979 BAC | Signed in Aviashenwelt, Pasgerflit**"
      const treatyRatified = /^(?:[-*]\s*)?Date\s+Ratified\s*:\s*(.+)$/i.exec(text) ?? /^(?:[-*]\s*)?Ratified\s*:\s*(.+)$/i.exec(text);
      if (treatyRatified) {
        const parsed = parseBacAcExpression(treatyRatified[1]!);
        if (parsed) {
          pushTemporal({
            entity_id: docEntity.id,
            entity_label: docEntity.label,
            predicate: 'treaty_ratification_date',
            temporal: parsed,
            scope: 'treaty_ratification',
            temporal_ref: 'TREATY_MILESTONE',
            line: lineNo,
            quote: text,
            rule_id: 'CHRONO-META-TREATY-RATIFIED',
            statusOverride: ctx.status,
            framingOverride: ctx.framing,
          });
        }
        continue;
      }

      const treatySigned = /^(?:[-*]\s*)?(?:Date\s+)?Signed\s*:\s*(.+)$/i.exec(text)
        ?? /^(\d{1,5}\s*(?:BAC|AC))\s*\|\s*Signed\b/i.exec(text);
      if (treatySigned) {
        const parsed = parseBacAcExpression(treatySigned[1]!);
        if (parsed) {
          pushTemporal({
            entity_id: docEntity.id,
            entity_label: docEntity.label,
            predicate: 'treaty_signing_date',
            temporal: parsed,
            scope: 'treaty_signing',
            temporal_ref: 'TREATY_MILESTONE',
            line: lineNo,
            quote: text,
            rule_id: 'CHRONO-META-TREATY-SIGNED',
            statusOverride: ctx.status,
            framingOverride: ctx.framing,
          });
        }
        continue;
      }

      const treatyEffective = /^(?:[-*]\s*)?(?:Effective\s+Date|Date\s+Effective|Enacted)\s*:\s*(.+)$/i.exec(text);
      if (treatyEffective) {
        const parsed = parseBacAcExpression(treatyEffective[1]!);
        if (parsed) {
          const scope = /\bnon-retroactive\b|\bcannot\s+take\s+effect\s+(?:prior\s+to|before)\s+signing\b/i.test(text)
            ? 'treaty_effective_non_retroactive'
            : /\bretroactive(?:ly)?\b/i.test(text)
              ? 'treaty_effective_retroactive'
              : 'treaty_effective';
          pushTemporal({
            entity_id: docEntity.id,
            entity_label: docEntity.label,
            predicate: 'treaty_effective_date',
            temporal: parsed,
            scope,
            temporal_ref: 'TREATY_MILESTONE',
            line: lineNo,
            quote: text,
            rule_id: 'CHRONO-META-TREATY-EFFECTIVE',
            statusOverride: ctx.status,
            framingOverride: ctx.framing,
          });
        }
        continue;
      }

      const metaFounded = /^(?:[-*]\s*)?(?:Founded|Established|Formed)\s*:\s*(.+)$/i.exec(text);
      if (metaFounded && docPath.startsWith('content/organizations/')) {
        const parsed = parseBacAcExpression(metaFounded[1]!);
        if (parsed && docPath !== 'content/organizations/reltronland-space-command.md') {
          // RSC's ASCII lineage diagram has two bare "Founded:" lines (RSA 1018 BAC & RSC 47 BAC), handled explicitly below.
          pushTemporal({
            entity_id: docEntity.id,
            entity_label: docEntity.label,
            predicate: 'institution_establishment',
            temporal: parsed,
            scope: 'institutional_establishment',
            temporal_ref: 'INSTITUTIONAL_MILESTONE',
            line: lineNo,
            quote: text,
            rule_id: 'CHRONO-META-INSTITUTION-ESTABLISHED',
            statusOverride: ctx.status,
            framingOverride: ctx.framing,
          });
        }
        continue;
      }

      const metaDissolved = /^(?:[-*]\s*)?Dissolved\s*:\s*(.+)$/i.exec(text);
      if (metaDissolved && docPath.startsWith('content/organizations/')) {
        const parsed = parseBacAcExpression(metaDissolved[1]!);
        if (parsed) {
          const noSuccessor = /\bno\s+(?:applicable\s+)?successor\b|\bpermanently\s+dissolved\b/i.test(text);
          pushTemporal({
            entity_id: docEntity.id,
            entity_label: docEntity.label,
            predicate: 'institution_dissolution',
            temporal: parsed,
            scope: noSuccessor ? 'verified_dissolution_no_successor' : 'institutional_dissolution',
            temporal_ref: 'INSTITUTIONAL_MILESTONE',
            line: lineNo,
            quote: text,
            rule_id: 'CHRONO-META-INSTITUTION-DISSOLVED',
            statusOverride: ctx.status,
            framingOverride: ctx.framing,
          });
        }
        continue;
      }

      const metaEventDate = /^(?:[-*]\s*)?Date\s*:\s*(.+)$/i.exec(text);
      if (metaEventDate && docPath.startsWith('content/events/')) {
        const parsed = parseBacAcExpression(metaEventDate[1]!);
        if (parsed) {
          pushTemporal({
            entity_id: docEntity.id,
            entity_label: docEntity.label,
            predicate: 'event_date_bac',
            temporal: parsed,
            scope: 'historical_event_date',
            temporal_ref: 'HISTORICAL_EVENT',
            line: lineNo,
            quote: text,
            rule_id: 'CHRONO-META-EVENT-DATE',
            statusOverride: ctx.status,
            framingOverride: ctx.framing,
          });
        }
        continue;
      }

      // 4. Explicit institutional lineage & predecessor formation statements in Studio canon:
      //    - RSA founded 1018 BAC -> predecessor of RSC (founded 47 BAC)
      //    - ASC established 197 BAC / Reltronland seceded & established RSC in 47 BAC
      if (docPath === 'content/organizations/reltronland-space-command.md') {
        const rsaLine = /(?:Reltronland\s+Space\s+)?Administration\s*\(RSA\),\s*founded\s+in\s+(\d{1,5}\s*BAC)/i.exec(text);
        if (rsaLine) {
          const parsed = parseBacAcExpression(rsaLine[1]!);
          if (parsed) {
            pushTemporal({
              entity_id: 'institution:reltronland-space-administration',
              entity_label: 'Reltronland Space Administration (RSA)',
              predicate: 'predecessor_institutional_formation',
              temporal: parsed,
              scope: 'predecessor_of:institution:reltronland-space-command',
              temporal_ref: 'INSTITUTIONAL_MILESTONE',
              line: lineNo,
              quote: text,
              rule_id: 'CHRONO-ORG-PREDECESSOR',
              successorId: 'institution:reltronland-space-command',
            });
          }
        }
        const ascLine = /Asthortera\s+Space\s+Command\s*\(ASC\)\s+was\s+established\s+in\s+(\d{1,5}\s*BAC)/i.exec(text);
        if (ascLine) {
          const parsed = parseBacAcExpression(ascLine[1]!);
          if (parsed) {
            pushTemporal({
              entity_id: 'institution:asthortera-space-command',
              entity_label: 'Asthortera Space Command (ASC)',
              predicate: 'institution_establishment',
              temporal: parsed,
              scope: 'institutional_establishment',
              temporal_ref: 'INSTITUTIONAL_MILESTONE',
              line: lineNo,
              quote: text,
              rule_id: 'CHRONO-ORG-ESTABLISHMENT',
            });
          }
        }
        const rscLine = /In\s+(\d{1,5}\s*BAC),\s+the\s+Reltronland\s+Space\s+Command\s+was\s+formally/i.exec(text);
        if (rscLine) {
          const parsed = parseBacAcExpression(rscLine[1]!);
          if (parsed) {
            pushTemporal({
              entity_id: 'institution:reltronland-space-command',
              entity_label: 'Reltronland Space Command (RSC)',
              predicate: 'institution_establishment',
              temporal: parsed,
              scope: 'institutional_establishment',
              temporal_ref: 'INSTITUTIONAL_MILESTONE',
              line: lineNo,
              quote: text,
              rule_id: 'CHRONO-ORG-ESTABLISHMENT',
              predecessorId: 'institution:reltronland-space-administration',
            });
          }
        }
      }

      if (docPath === 'content/organizations/asthortera-space-command.md') {
        const secede = /Reltronland\s+officially\s+seceded\s+from\s+ASC\s+in\s+(\d{1,5}\s*BAC)\s+and\s+established\s+the\s+Reltronland\s+Space\s+Command/i.exec(text);
        if (secede) {
          const parsed = parseBacAcExpression(secede[1]!);
          if (parsed) {
            pushTemporal({
              entity_id: 'institution:reltronland-space-command',
              entity_label: 'Reltronland Space Command (RSC)',
              predicate: 'institution_establishment',
              temporal: parsed,
              scope: 'institutional_establishment',
              temporal_ref: 'INSTITUTIONAL_MILESTONE',
              line: lineNo,
              quote: text,
              rule_id: 'CHRONO-ORG-ESTABLISHMENT',
            });
          }
        }
      }

      // 5. Explicit cross-document war, treaty, and pre-crisis sovereignty statements:
      const preCrisis = /Reltronland\s*\((\d{1,5})\s*BAC[^)]*\)\s+and\s+Depcutland\s*\((\d{1,5})\s*BAC[^)]*\)\s+were\s+(?:sovereign|independent)\s+before\s+(?:the\s+|Depeisit's\s+)?(\d{1,5})\s*BAC\s+(?:Depeisit\s+)?Economic\s+Crisis/i.exec(text);
      if (preCrisis) {
        const relY = Number(preCrisis[1]);
        const depY = Number(preCrisis[2]);
        const crisisY = Number(preCrisis[3]);
        pushTemporal({
          entity_id: 'country:reltronland',
          entity_label: 'Reltronland',
          predicate: 'sovereign_foundation_year',
          temporal: parseBacAcExpression(`${relY} BAC`)!,
          scope: 'sovereign_foundation',
          temporal_ref: 'SOVEREIGN_FOUNDATION',
          line: lineNo,
          quote: text,
          rule_id: 'CHRONO-PRECRISIS-FOUNDATION',
          statusOverride: ctx.status,
          framingOverride: ctx.framing,
        });
        pushTemporal({
          entity_id: 'country:depcutland',
          entity_label: 'Depcutland',
          predicate: 'sovereign_foundation_year',
          temporal: parseBacAcExpression(`${depY} BAC`)!,
          scope: 'sovereign_foundation',
          temporal_ref: 'SOVEREIGN_FOUNDATION',
          line: lineNo,
          quote: text,
          rule_id: 'CHRONO-PRECRISIS-FOUNDATION',
          statusOverride: ctx.status,
          framingOverride: ctx.framing,
        });
        pushTemporal({
          entity_id: 'event:depeisit-economic-crisis',
          entity_label: 'Depeisit Economic Crisis',
          predicate: 'event_date_bac',
          temporal: parseBacAcExpression(`${crisisY} BAC`)!,
          scope: 'historical_event_date',
          temporal_ref: 'HISTORICAL_EVENT',
          line: lineNo,
          quote: text,
          rule_id: 'CHRONO-PRECRISIS-EVENT',
          statusOverride: ctx.status,
          framingOverride: ctx.framing,
        });
        pushOrdering({
          earlier_entity_id: 'country:reltronland',
          earlier_label: 'Reltronland sovereign founding',
          later_entity_id: 'event:depeisit-economic-crisis',
          later_label: 'Depeisit Economic Crisis',
          strict: true,
          line: lineNo,
          quote: text,
          rule_id: 'CHRONO-PREREQ-SOVEREIGNTY-BEFORE-CRISIS',
          statusOverride: ctx.status,
        });
        pushOrdering({
          earlier_entity_id: 'country:depcutland',
          earlier_label: 'Depcutland sovereign founding',
          later_entity_id: 'event:depeisit-economic-crisis',
          later_label: 'Depeisit Economic Crisis',
          strict: true,
          line: lineNo,
          quote: text,
          rule_id: 'CHRONO-PREREQ-SOVEREIGNTY-BEFORE-CRISIS',
          statusOverride: ctx.status,
        });
      }

      // Open war (1048–1030 BAC) vs war-and-settlement cycle (1048–1010 BAC) — distinct scopes!
      const warDual = /\b(\d{1,5}[–-]\d{1,5}\s*BAC)\b[^.]*\b(?:open\s+war|armed\s+war)\b[^.]*\b(\d{1,5}[–-]\d{1,5}\s*BAC)\b[^.]*\b(?:war-and-settlement|conflict-and-settlement)\s+cycle\b/i.exec(text);
      if (warDual) {
        const openSpan = parseBacAcExpression(warDual[1]!);
        const cycleSpan = parseBacAcExpression(warDual[2]!);
        if (openSpan) {
          pushTemporal({
            entity_id: 'event:reltronland-depcutland-war',
            entity_label: 'Reltronland–Depcutland War (War of Conscience)',
            predicate: 'event_interval',
            temporal: openSpan,
            scope: 'open_war_phase',
            temporal_ref: 'HISTORICAL_EVENT',
            line: lineNo,
            quote: text,
            rule_id: 'CHRONO-WAR-OPEN-SPAN',
            statusOverride: ctx.status,
            framingOverride: ctx.framing,
          });
        }
        if (cycleSpan) {
          pushTemporal({
            entity_id: 'event:reltronland-depcutland-war',
            entity_label: 'Reltronland–Depcutland War (War of Conscience)',
            predicate: 'event_interval',
            temporal: cycleSpan,
            scope: 'war_and_settlement_cycle',
            temporal_ref: 'HISTORICAL_EVENT',
            line: lineNo,
            quote: text,
            rule_id: 'CHRONO-WAR-CYCLE-SPAN',
            statusOverride: ctx.status,
            framingOverride: ctx.framing,
          });
        }
      }

      // Troncut Treaty signed in 1010 BAC
      const troncutSigned = /Troncut\s+Treaty,\s+signed\s+in\s+[^.]*\bin\s+(\d{1,5}\s*BAC)/i.exec(text);
      if (troncutSigned) {
        const parsed = parseBacAcExpression(troncutSigned[1]!);
        if (parsed) {
          pushTemporal({
            entity_id: 'treaty:troncut-treaty',
            entity_label: 'Troncut Treaty',
            predicate: 'treaty_signing_date',
            temporal: parsed,
            scope: 'treaty_signing',
            temporal_ref: 'TREATY_MILESTONE',
            line: lineNo,
            quote: text,
            rule_id: 'CHRONO-TREATY-SIGNED-CLAUSE',
            statusOverride: ctx.status,
            framingOverride: ctx.framing,
          });
        }
      }

      // Creator-ratified founder age order chain (cosmeilian-stewardship-four-industrial-foundings.md):
      // `2164 (Mapether) > 2072 (Lenternow) > 1984 (Hargenbor) > 1713 (Moreg) > 1545 (Pasgerflit) > 1234 (Scenrepolia) > 1210 (Taramistry)`
      if (text.includes('>') && /\d{3,4}\s*\([A-Z][a-z]+\)\s*>\s*\d{3,4}\s*\([A-Z][a-z]+\)/.test(text)) {
        const items = [...text.matchAll(/(\d{3,4})\s*\(([A-Za-z][A-Za-z -]+)\)/g)].map((m) => ({
          year: Number(m[1]),
          name: m[2]!.trim(),
          ent: countryByName.get(m[2]!.trim().toLowerCase()),
        }));
        if (items.length >= 2) {
          // This specific ordering line is explicitly labeled creator-ratified even inside a development document.
          const orderStatus: EpistemicStatus = isRemod ? 'PROPOSED' : 'CANON_OBSERVED';
          for (let k = 0; k < items.length - 1; k++) {
            const older = items[k]!;
            const younger = items[k + 1]!;
            pushOrdering({
              earlier_entity_id: older.ent?.id ?? `country:${slug(older.name)}`,
              earlier_label: older.name,
              later_entity_id: younger.ent?.id ?? `country:${slug(younger.name)}`,
              later_label: younger.name,
              strict: true,
              line: lineNo,
              quote: text,
              rule_id: 'CHRONO-PREREQ-FOUNDER-AGE-ORDER',
              statusOverride: orderStatus,
            });
          }
        }
      }

      // 6. Generalized explicit strict ordering directive line for synthetic/future structured timeline docs:
      //    e.g. "Chronological prerequisite: <entityA> strictly before <entityB>" or
      //    "Order constraint: <entityA> precedes <entityB>"
      const explicitOrder = /^(?:[-*]\s*)?(?:Chronological\s+prerequisite|Order\s+constraint|Temporal\s+prerequisite)\s*:\s*([a-z0-9:_-]+)\s+(?:strictly\s+)?(?:before|precedes)\s+([a-z0-9:_-]+)\b/i.exec(text);
      if (explicitOrder) {
        pushOrdering({
          earlier_entity_id: explicitOrder[1]!.toLowerCase(),
          earlier_label: explicitOrder[1]!,
          later_entity_id: explicitOrder[2]!.toLowerCase(),
          later_label: explicitOrder[2]!,
          strict: true,
          line: lineNo,
          quote: text,
          rule_id: 'CHRONO-EXPLICIT-PREREQ',
          statusOverride: ctx.status,
        });
      }
    }
  }

  return { facts, eligibleDocs, inspectedDocs };
}

function toNormalizedTemporal(f: ComparableFact): NormalizedTemporalValue | null {
  if (f.value.type === 'temporal') return f.value.temporal;
  if (f.value.type === 'integer_bac') {
    const axis = f.value.value === 0 ? 0 : -f.value.value;
    return {
      calendar: normalizeCalendar(f.calendar),
      precision: 'EXACT',
      start_axis: axis,
      end_axis: axis,
      original_date: `${f.value.value} BAC`,
    };
  }
  if (f.value.type === 'bac_interval') {
    const inverted = f.value.start_bac < f.value.end_bac;
    return {
      calendar: normalizeCalendar(f.calendar),
      precision: 'EXACT',
      start_axis: -(inverted ? f.value.end_bac : f.value.start_bac),
      end_axis: -(inverted ? f.value.start_bac : f.value.end_bac),
      original_date: `${f.value.start_bac}–${f.value.end_bac} BAC`,
      ...(inverted ? { inverted: true } : {}),
    };
  }
  return null;
}

function isAuthProd(f: ComparableFact): boolean {
  return f.source_side === 'production'
    && (f.canon_status === 'CANON_OBSERVED' || f.canon_status === 'CANON_DERIVED')
    && (!f.narrative_framing || f.narrative_framing === 'AUTHORITATIVE');
}

function temporalPassage(f: ComparableFact): NarrativePassageRef {
  return {
    side: f.source_side,
    repository: f.repository,
    commit_sha: f.commit_sha,
    path: f.path,
    blob_sha: f.blob_sha,
    line: f.line,
    locator: f.locator,
    quote: f.quote,
    verification_mode: f.path.endsWith('.json') ? 'EXACT_VALUE' : undefined,
    claim_context: {
      entity_id: f.entity_id,
      predicate: f.predicate,
      scope: f.scope,
      unit: normalizeCalendar(f.calendar),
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
  for (const entityId of entityIds) {
    if (entityId.startsWith('country:')) {
      const nar = `nar:nation:${entityId.replace(/^country:/, '')}`;
      if (entities.some((e) => e.id === nar)) { out.add(nar); continue; }
      if (stats.entities.some((e) => e.id === entityId)) { out.add(entityId); continue; }
    }
    if (entityId.startsWith('event:')) {
      const nar = `nar:event:evt-${entityId.replace(/^event:/, '')}`;
      if (entities.some((e) => e.id === nar)) { out.add(nar); continue; }
    }
    if (entities.some((e) => e.id === entityId) || stats.entities.some((e) => e.id === entityId)) {
      out.add(entityId);
    }
  }
  if (out.size === 0 && entities.some((e) => e.id === 'nar:world:asthortera')) {
    out.add('nar:world:asthortera');
  }
  return [...out].sort(codeUnitCompare);
}

interface TemporalEntry {
  fact: ComparableFact;
  temporal: NormalizedTemporalValue;
}

interface ResolvedAnchorGroup {
  entries: TemporalEntry[];
  conflicting: boolean;
  /** Canonical deterministic entry when non-conflicting (first in sorted order). */
  canonical: TemporalEntry;
}

function entrySortKey(e: TemporalEntry): string {
  return `${e.fact.source_side}|${e.fact.path}|${e.fact.locator}|${e.fact.predicate}|${e.fact.scope}|${formatTemporalValue(e.temporal)}|${e.fact.quote}`;
}

function dedupePassages(passages: readonly NarrativePassageRef[]): NarrativePassageRef[] {
  const seen = new Set<string>();
  const out: NarrativePassageRef[] = [];
  for (const p of passages) {
    const k = `${p.side}|${p.path}|${p.line ?? ''}|${p.locator}|${p.quote}`;
    if (!seen.has(k)) {
      seen.add(k);
      out.push(p);
    }
  }
  return out;
}

function resolveAnchorGroup(rawEntries: readonly TemporalEntry[]): ResolvedAnchorGroup | null {
  if (rawEntries.length === 0) return null;
  const entries = [...rawEntries].sort((a, b) => codeUnitCompare(entrySortKey(a), entrySortKey(b)));
  let conflicting = false;
  for (let i = 0; i < entries.length && !conflicting; i++) {
    for (let j = i + 1; j < entries.length; j++) {
      const cmp = compareNormalizedTemporalValues(entries[i]!.temporal, entries[j]!.temporal);
      if (cmp.kind === 'EXACT_CONFLICT' || cmp.kind === 'DISJOINT_BOUNDS') {
        conflicting = true;
        break;
      }
    }
  }
  return { entries, conflicting, canonical: entries[0]! };
}

/**
 * Relational chronological integrity checks operating over already-extracted `ComparableFact` records:
 *  A. Inverted directional intervals (BAC countdown, AC count-up, cross-era spans) — `SINGLE_RECORD_INVARIANT`.
 *  B. Treaty sequence checks (ratification before signing; retroactive treaty effect permitted unless a
 *     source-backed non-retroactivity rule applies).
 *  C. Explicit `temporal_prerequisite` before/after constraint checks (order-independent under conflicting
 *     anchors, respecting same-year sub-year uncertainty vs Asthorteran astronomical calendar order).
 *  D. Strict temporal ordering cycles (arbitrary length via Tarjan SCC, strictly over strict-before edges).
 *  E. Institutional existence boundaries (approximate establishment/dissolution overlap safe, conflicting
 *     anchors handled order-independently, predecessor/successor continuity respected).
 */
export function runChronologicalIntegrityChecks(input: {
  facts: readonly ComparableFact[];
  entities: readonly NarrativeEntity[];
  stats: StatisticsDataset;
}): Array<Omit<NarrativeAuditFinding, 'id'> & { key: string }> {
  const { entities, stats } = input;
  // Sort input facts deterministically upfront so every downstream relational check is 100% input-order-independent.
  const facts = [...input.facts].sort((a, b) =>
    codeUnitCompare(
      `${a.source_side}|${a.entity_id}|${a.predicate}|${a.scope}|${a.path}|${a.locator}|${a.quote}`,
      `${b.source_side}|${b.entity_id}|${b.predicate}|${b.scope}|${b.path}|${b.locator}|${b.quote}`,
    ),
  );
  const findings: Array<Omit<NarrativeAuditFinding, 'id'> & { key: string }> = [];

  // A. Inverted directional temporal intervals (BAC / AC / cross-era / Earth CE)
  for (const f of facts) {
    if (!isAuthProd(f)) continue;
    const t = toNormalizedTemporal(f);
    if (!t || !t.inverted) continue;
    findings.push({
      key: `chrono-inverted-interval:${f.entity_id}:${f.predicate}:${t.original_date}`,
      category: 'CHRONOLOGICAL_CONTRADICTION',
      classification: 'VERIFIED_CONTRADICTION',
      severity: 'HIGH',
      title: `Inverted ${t.calendar} interval for ${f.entity_label}: ${t.original_date}`,
      affected_entities: resolveAffected([f.entity_id], entities, stats),
      passages: [temporalPassage(f)],
      conflict_hypothesis: `Calendar rule (${t.calendar}): BAC years count down toward 0 AC (start >= end) and AC/CE years count up (start <= end). Raw span "${t.original_date}" violates calendar direction.`,
      storytelling_context: 'Deterministic calendar arithmetic rule; not a narrative perspective choice.',
      review_guidance: `Correct the interval ordering of "${t.original_date}" in ${f.path}.`,
      is_defect: true,
      evidence_mode: 'SINGLE_RECORD_INVARIANT',
    });
  }

  // Group ALL authoritative BAC_AC anchors per entity (eliminating first-match bias completely)
  const rawAnchorsByEntity = new Map<string, TemporalEntry[]>();
  for (const f of facts) {
    if (!isAuthProd(f)) continue;
    if (
      f.predicate !== 'sovereign_foundation_year'
      && f.predicate !== 'event_date_bac'
      && f.predicate !== 'event_commencement'
      && f.predicate !== 'event_interval'
      && f.predicate !== 'treaty_signing_date'
      && f.predicate !== 'institution_establishment'
    ) continue;
    const t = toNormalizedTemporal(f);
    if (!t || t.calendar !== 'BAC_AC' || t.precision === 'UNKNOWN' || (t.start_axis === null && t.end_axis === null)) continue;
    const list = rawAnchorsByEntity.get(f.entity_id) ?? [];
    list.push({ fact: f, temporal: t });
    rawAnchorsByEntity.set(f.entity_id, list);
  }
  const primaryAnchorByEntity = new Map<string, ResolvedAnchorGroup>();
  for (const [eid, list] of rawAnchorsByEntity) {
    const grp = resolveAnchorGroup(list);
    if (grp) primaryAnchorByEntity.set(eid, grp);
  }

  // B. Treaty sequence checks (ratification before signing; retroactive effective date allowed unless explicitly non-retroactive)
  const treatyFacts = new Map<string, { signing: TemporalEntry[]; ratification: TemporalEntry[]; effective: TemporalEntry[] }>();
  for (const f of facts) {
    if (!isAuthProd(f)) continue;
    if (f.predicate !== 'treaty_signing_date' && f.predicate !== 'treaty_ratification_date' && f.predicate !== 'treaty_effective_date') continue;
    const t = toNormalizedTemporal(f);
    if (!t || t.calendar !== 'BAC_AC' || t.precision === 'UNKNOWN') continue;
    let bucket = treatyFacts.get(f.entity_id);
    if (!bucket) treatyFacts.set(f.entity_id, (bucket = { signing: [], ratification: [], effective: [] }));
    if (f.predicate === 'treaty_signing_date') bucket.signing.push({ fact: f, temporal: t });
    else if (f.predicate === 'treaty_ratification_date') bucket.ratification.push({ fact: f, temporal: t });
    else bucket.effective.push({ fact: f, temporal: t });
  }
  for (const [entityId, bucket] of treatyFacts) {
    const signGrp = resolveAnchorGroup(bucket.signing);
    if (!signGrp) continue;
    for (const laterKind of ['ratification', 'effective'] as const) {
      const laterGrp = resolveAnchorGroup(bucket[laterKind]);
      if (!laterGrp) continue;

      if (signGrp.conflicting || laterGrp.conflicting) {
        // Conflicting treaty dates: never pick one to emit a verified relational contradiction.
        const anyPrecedes = signGrp.entries.some((s) =>
          laterGrp.entries.some((l) => checkTemporalOverlap(l.temporal, s.temporal) === 'STRICTLY_BEFORE'),
        );
        if (anyPrecedes) {
          const allPassages = dedupePassages([
            ...signGrp.entries.map((e) => temporalPassage(e.fact)),
            ...laterGrp.entries.map((e) => temporalPassage(e.fact)),
          ]);
          findings.push({
            key: `treaty-sequence-ambiguous:${entityId}:${laterKind}`,
            category: 'IMPOSSIBLE_EVENT_ORDERING',
            classification: 'POTENTIAL_INCONSISTENCY',
            severity: 'MEDIUM',
            title: `Uncertain treaty sequence for ${signGrp.canonical.fact.entity_label}: conflicting authoritative ${laterKind}/signing anchors`,
            affected_entities: resolveAffected([entityId], entities, stats),
            passages: allPassages,
            conflict_hypothesis: `Multiple conflicting authoritative dates exist for ${signGrp.canonical.fact.entity_label}; dependent ${laterKind}-vs-signing ordering cannot be verified until the primary date conflict is resolved.`,
            storytelling_context: 'All conflicting anchors are preserved without selecting one arbitrarily.',
            review_guidance: `Resolve the primary date conflict for ${signGrp.canonical.fact.entity_label} before evaluating treaty sequence ordering.`,
            is_defect: false,
          });
        }
        continue;
      }

      const signEntry = signGrp.canonical;
      const laterEntry = laterGrp.canonical;
      // Only flag when `later` is strictly BEFORE `signing` under authoritative hard bounds (or same-year astronomical day).
      if (checkTemporalOverlap(laterEntry.temporal, signEntry.temporal) !== 'STRICTLY_BEFORE') continue;

      const signFact = signEntry.fact;
      const laterFact = laterEntry.fact;
      const signT = signEntry.temporal;
      const laterT = laterEntry.temporal;

      if (laterKind === 'effective') {
        const isExplicitlyNonRetroactive = laterFact.scope === 'treaty_effective_non_retroactive'
          || /\bnon-retroactive\b|\bcannot\s+take\s+effect\s+(?:prior\s+to|before)\s+signing\b/i.test(laterFact.quote)
          || /\bnon-retroactive\b|\bcannot\s+take\s+effect\s+(?:prior\s+to|before)\s+signing\b/i.test(signFact.quote);

        const isExplicitlyRetroactive = !isExplicitlyNonRetroactive && (
          laterFact.scope === 'treaty_effective_retroactive'
          || /\bretroactive(?:ly)?\b/i.test(laterFact.quote)
        );
        if (isExplicitlyRetroactive) continue;

        if (!isExplicitlyNonRetroactive) {
          findings.push({
            key: `treaty-retroactive-review:${entityId}:${formatTemporalValue(laterT)}:${formatTemporalValue(signT)}`,
            category: 'IMPOSSIBLE_EVENT_ORDERING',
            classification: 'CREATIVE_REVIEW_CANDIDATE',
            severity: 'INFORMATIONAL',
            title: `Treaty effective date precedes signing for ${signFact.entity_label} (${formatTemporalValue(laterT)} vs ${formatTemporalValue(signT)}): possible retroactive applicability`,
            affected_entities: resolveAffected([entityId], entities, stats),
            passages: [temporalPassage(signFact), temporalPassage(laterFact)],
            conflict_hypothesis: `Effective date (${formatTemporalValue(laterT)}) precedes signing date (${formatTemporalValue(signT)}), but no source-backed non-retroactivity rule prohibits retroactive treaty effect.`,
            storytelling_context: 'Treaties may legitimately carry retroactive effective dates unless governed by an explicit non-retroactivity clause.',
            review_guidance: `Confirm whether ${signFact.entity_label} takes effect retroactively or add a source-backed applicability clause.`,
            is_defect: false,
          });
          continue;
        }
      }

      findings.push({
        key: `treaty-sequence:${entityId}:${laterFact.predicate}:${formatTemporalValue(laterT)}:${formatTemporalValue(signT)}`,
        category: 'IMPOSSIBLE_EVENT_ORDERING',
        classification: 'VERIFIED_CONTRADICTION',
        severity: 'HIGH',
        title: `Treaty sequence conflict for ${signFact.entity_label}: ${laterKind} (${formatTemporalValue(laterT)}) precedes signing (${formatTemporalValue(signT)})`,
        affected_entities: resolveAffected([entityId], entities, stats),
        passages: [temporalPassage(signFact), temporalPassage(laterFact)],
        conflict_hypothesis: `Treaty ${laterKind} date (${formatTemporalValue(laterT)}) is chronologically earlier than its signing date (${formatTemporalValue(signT)}) in BAC/AC order${laterKind === 'effective' ? ' despite an explicit non-retroactivity rule' : ''}.`,
        storytelling_context: laterKind === 'effective'
          ? 'Source declares non-retroactive treaty applicability; effective date cannot precede signing.'
          : 'A treaty signing date and ratification date may legitimately differ when signing precedes or equals ratification, but formal ratification cannot precede signing.',
        review_guidance: `Verify signing vs ${laterKind} dates for ${signFact.entity_label} across ${signFact.path} and ${laterFact.path}.`,
        is_defect: true,
        evidence_mode: 'CROSS_CLAIM',
      });
    }
  }

  // C & D. Verified before/after prerequisite violations AND arbitrary-length strict temporal ordering cycles
  const strictEdges: StrictTemporalEdge[] = [];
  for (const f of facts) {
    if (f.predicate !== 'temporal_prerequisite' || f.value.type !== 'temporal_ordering') continue;
    if (!isAuthProd(f)) continue;
    const ord = f.value;
    if (ord.strict) {
      strictEdges.push({
        id: `${f.path}#${f.rule_id}:${ord.earlier_entity_id}->${ord.later_entity_id}`,
        earlier_id: ord.earlier_entity_id,
        earlier_label: ord.earlier_label,
        later_id: ord.later_entity_id,
        later_label: ord.later_label,
        strict: true,
        source_side: f.source_side,
        repository: f.repository,
        commit_sha: f.commit_sha,
        path: f.path,
        blob_sha: f.blob_sha,
        line: f.line,
        locator: f.locator,
        quote: f.quote,
      });
    }

    const earlierGrp = primaryAnchorByEntity.get(ord.earlier_entity_id);
    const laterGrp = primaryAnchorByEntity.get(ord.later_entity_id);
    if (!earlierGrp || !laterGrp) continue;

    const evalPair = (e: TemporalEntry, l: TemporalEntry): 'SATISFIED' | 'VIOLATED' | 'UNKNOWN' => (
      ord.strict
        ? evaluateStrictPrecedence(e.temporal, l.temporal)
        : (checkTemporalOverlap(e.temporal, l.temporal) === 'STRICTLY_AFTER' ? 'VIOLATED' : 'SATISFIED')
    );

    if (earlierGrp.conflicting || laterGrp.conflicting) {
      // Order-independent handling: never silently pick one conflicting anchor to emit a verified contradiction.
      const anyViolated = earlierGrp.entries.some((e) => laterGrp.entries.some((l) => evalPair(e, l) === 'VIOLATED'));
      if (anyViolated) {
        const passages = dedupePassages([
          ...earlierGrp.entries.map((e) => temporalPassage(e.fact)),
          ...laterGrp.entries.map((l) => temporalPassage(l.fact)),
          temporalPassage(f),
        ]);
        findings.push({
          key: `temporal-prereq-conflicting-anchors:${ord.earlier_entity_id}:${ord.later_entity_id}`,
          category: 'IMPOSSIBLE_EVENT_ORDERING',
          classification: 'POTENTIAL_INCONSISTENCY',
          severity: 'MEDIUM',
          title: `Uncertain chronological prerequisite (${ord.earlier_label} before ${ord.later_label}): conflicting authoritative temporal anchors`,
          affected_entities: resolveAffected([ord.earlier_entity_id, ord.later_entity_id], entities, stats),
          passages,
          conflict_hypothesis: `Prerequisite requires ${ord.earlier_label} to precede ${ord.later_label}, but at least one entity carries conflicting authoritative dates; dependent ordering remains uncertain until the primary date conflict is resolved.`,
          storytelling_context: 'Conflicting authoritative anchors are preserved together without first-match selection bias.',
          review_guidance: `Resolve the conflicting authoritative dates for ${ord.earlier_label} / ${ord.later_label} before adjudicating this prerequisite.`,
          is_defect: false,
        });
      }
      continue;
    }

    const earlierAnchor = earlierGrp.canonical;
    const laterAnchor = laterGrp.canonical;
    const verdict = evalPair(earlierAnchor, laterAnchor);
    if (verdict === 'VIOLATED') {
      const passages = dedupePassages([
        temporalPassage(earlierAnchor.fact),
        temporalPassage(laterAnchor.fact),
        temporalPassage(f),
      ]);
      findings.push({
        key: `temporal-prereq-violation:${ord.earlier_entity_id}:${ord.later_entity_id}:${formatTemporalValue(earlierAnchor.temporal)}:${formatTemporalValue(laterAnchor.temporal)}`,
        category: 'IMPOSSIBLE_EVENT_ORDERING',
        classification: 'VERIFIED_CONTRADICTION',
        severity: 'HIGH',
        title: `Chronological prerequisite violated: ${ord.earlier_label} (${formatTemporalValue(earlierAnchor.temporal)}) must precede ${ord.later_label} (${formatTemporalValue(laterAnchor.temporal)})`,
        affected_entities: resolveAffected([ord.earlier_entity_id, ord.later_entity_id], entities, stats),
        passages,
        conflict_hypothesis: `Authoritative constraint requires ${ord.earlier_label} to precede ${ord.later_label}, but dated records place ${ord.earlier_label} at ${formatTemporalValue(earlierAnchor.temporal)} and ${ord.later_label} at ${formatTemporalValue(laterAnchor.temporal)}.`,
        storytelling_context: 'Explicit source-backed before/after chronological prerequisite failed under BAC/AC calendar ordering.',
        review_guidance: `Reconcile the dates or prerequisite ordering of ${ord.earlier_label} and ${ord.later_label}.`,
        is_defect: true,
        evidence_mode: 'CROSS_CLAIM',
      });
    }
  }

  for (const cycle of detectStrictTemporalCycles(strictEdges)) {
    const chain = [...cycle.node_ids, cycle.node_ids[0]!].join(' → ');
    const passages: NarrativePassageRef[] = cycle.edges.map((e) => ({
      side: e.source_side,
      repository: e.repository,
      commit_sha: e.commit_sha,
      path: e.path,
      blob_sha: e.blob_sha,
      line: e.line,
      locator: e.locator,
      quote: e.quote,
      claim_context: {
        entity_id: `cycle:${cycle.key}`,
        predicate: 'temporal_prerequisite',
        scope: 'strict_temporal_before',
        unit: 'BAC_AC',
        temporal_ref: 'CHRONOLOGICAL_ORDERING',
      },
    }));
    findings.push({
      key: `temporal-cycle:${cycle.key}`,
      category: 'IMPOSSIBLE_EVENT_ORDERING',
      classification: 'VERIFIED_CONTRADICTION',
      severity: 'HIGH',
      title: `Strict temporal ordering cycle detected: ${chain}`,
      affected_entities: resolveAffected(cycle.node_ids, entities, stats),
      passages,
      conflict_hypothesis: `Strict before-ordering constraints form an impossible chronological cycle (${chain}) on a linear timeline.`,
      storytelling_context: 'Evaluated strictly over explicit strict-before temporal constraints via exact SCC graph cycle detection; general narrative or causal graphs are not treated as chronological cycles.',
      review_guidance: 'Inspect the cited prerequisite constraints and resolve the cyclic ordering.',
      is_defect: true,
      evidence_mode: passages.length >= 2 ? 'CROSS_CLAIM' : 'SINGLE_RECORD_INVARIANT',
    });
  }

  // E. Institutional existence boundaries (actions before establishment / after verified dissolution)
  const rawInstEst = new Map<string, TemporalEntry[]>();
  const rawInstDis = new Map<string, TemporalEntry[]>();
  const rawPredBySucc = new Map<string, TemporalEntry[]>();

  for (const f of facts) {
    if (!isAuthProd(f)) continue;
    const t = toNormalizedTemporal(f);
    if (!t || t.calendar !== 'BAC_AC' || t.precision === 'UNKNOWN' || (t.start_axis === null && t.end_axis === null)) continue;
    if (f.predicate === 'institution_establishment') {
      const list = rawInstEst.get(f.entity_id) ?? [];
      list.push({ fact: f, temporal: t });
      rawInstEst.set(f.entity_id, list);
    } else if (f.predicate === 'predecessor_institutional_formation' && f.successor_entity_id) {
      const list = rawPredBySucc.get(f.successor_entity_id) ?? [];
      list.push({ fact: f, temporal: t });
      rawPredBySucc.set(f.successor_entity_id, list);
    } else if (f.predicate === 'institution_dissolution') {
      const list = rawInstDis.get(f.entity_id) ?? [];
      list.push({ fact: f, temporal: t });
      rawInstDis.set(f.entity_id, list);
    }
  }

  const instEstablished = new Map<string, ResolvedAnchorGroup>();
  for (const [id, list] of rawInstEst) { const g = resolveAnchorGroup(list); if (g) instEstablished.set(id, g); }
  const instDissolved = new Map<string, ResolvedAnchorGroup>();
  for (const [id, list] of rawInstDis) { const g = resolveAnchorGroup(list); if (g) instDissolved.set(id, g); }
  const predecessorBySuccessor = new Map<string, ResolvedAnchorGroup>();
  for (const [id, list] of rawPredBySucc) { const g = resolveAnchorGroup(list); if (g) predecessorBySuccessor.set(id, g); }

  const isStrictlyBeforeBound = (act: NormalizedTemporalValue, boundary: NormalizedTemporalValue): boolean => {
    const ba = authoritativeHardBounds(act);
    const bb = authoritativeHardBounds(boundary);
    if (!ba || !bb) return false; // approximate without authoritative hard bounds NEVER triggers verified pre-establishment
    if (checkTemporalOverlap(act, boundary) === 'STRICTLY_BEFORE') return true;
    // Exact event span whose start strictly precedes exact establishment year
    if (act.precision === 'EXACT' && boundary.precision === 'EXACT' && act.start_axis !== null && boundary.start_axis !== null && act.start_axis < boundary.start_axis) {
      return true;
    }
    return false;
  };

  const isStrictlyAfterBound = (act: NormalizedTemporalValue, boundary: NormalizedTemporalValue): boolean => {
    const ba = authoritativeHardBounds(act);
    const bb = authoritativeHardBounds(boundary);
    if (!ba || !bb) return false;
    if (checkTemporalOverlap(act, boundary) === 'STRICTLY_AFTER') return true;
    if (act.precision === 'EXACT' && boundary.precision === 'EXACT' && act.end_axis !== null && boundary.end_axis !== null && act.end_axis > boundary.end_axis) {
      return true;
    }
    return false;
  };

  for (const f of facts) {
    if (!isAuthProd(f)) continue;
    if (f.predicate !== 'event_date_bac' && f.predicate !== 'event_commencement' && f.predicate !== 'event_interval') continue;
    if (!f.entity_id.startsWith('institution:')) continue;
    const t = toNormalizedTemporal(f);
    if (!t || t.calendar !== 'BAC_AC' || t.precision === 'UNKNOWN') continue;

    // 1. Action strictly before institutional establishment
    const estGrp = instEstablished.get(f.entity_id);
    if (estGrp) {
      if (estGrp.conflicting) {
        if (estGrp.entries.some((e) => isStrictlyBeforeBound(t, e.temporal))) {
          findings.push({
            key: `inst-before-establishment-ambiguous:${f.entity_id}:${formatTemporalValue(t)}`,
            category: 'IMPOSSIBLE_EVENT_ORDERING',
            classification: 'POTENTIAL_INCONSISTENCY',
            severity: 'MEDIUM',
            title: `Uncertain pre-establishment activity for ${f.entity_label} (${formatTemporalValue(t)}): conflicting authoritative establishment anchors`,
            affected_entities: resolveAffected([f.entity_id], entities, stats),
            passages: dedupePassages([temporalPassage(f), ...estGrp.entries.map((e) => temporalPassage(e.fact))]),
            conflict_hypothesis: `${f.entity_label} has conflicting authoritative establishment dates; pre-establishment contradiction cannot be verified until the establishment date conflict is resolved.`,
            storytelling_context: 'Conflicting establishment anchors are preserved together without first-match selection bias.',
            review_guidance: `Resolve the conflicting establishment dates for ${f.entity_label} first.`,
            is_defect: false,
          });
        }
      } else if (isStrictlyBeforeBound(t, estGrp.canonical.temporal)) {
        const est = estGrp.canonical;
        const estLabel = formatTemporalValue(est.temporal);
        const predGrp = predecessorBySuccessor.get(f.entity_id);
        const pred = predGrp && !predGrp.conflicting ? predGrp.canonical : undefined;
        const coveredByPredecessor =
          f.temporal_actor_role === 'PREDECESSOR_INSTITUTION'
          || (pred !== undefined && pred.temporal.start_axis !== null && t.start_axis !== null && t.start_axis >= pred.temporal.start_axis && f.temporal_actor_role !== 'INSTITUTIONAL_ACTION');
        if (coveredByPredecessor) {
          findings.push({
            key: `inst-predecessor-continuity:${f.entity_id}:${formatTemporalValue(t)}:${estLabel}`,
            category: 'IMPOSSIBLE_EVENT_ORDERING',
            classification: 'CREATIVE_REVIEW_CANDIDATE',
            severity: 'INFORMATIONAL',
            title: `Predecessor institutional continuity for ${f.entity_label}: activity (${formatTemporalValue(t)}) precedes successor establishment (${estLabel})`,
            affected_entities: resolveAffected([f.entity_id], entities, stats),
            passages: [temporalPassage(f), temporalPassage(est.fact), ...(pred ? [temporalPassage(pred.fact)] : [])],
            conflict_hypothesis: `Activity at ${formatTemporalValue(t)} predates ${f.entity_label}'s formal establishment (${estLabel}) but is covered by a documented predecessor institutional lineage${pred ? ` (${pred.fact.entity_label}, ${formatTemporalValue(pred.temporal)})` : ''}.`,
            storytelling_context: 'Institutions evolve through predecessors, reorganizations, and successors; predecessor-era activity is compatible with a later successor founding.',
            review_guidance: 'No contradiction fix required; preserve explicit distinction between predecessor and successor institution names.',
            is_defect: false,
          });
        } else if (f.temporal_actor_role === 'INSTITUTIONAL_ACTION') {
          findings.push({
            key: `inst-before-establishment:${f.entity_id}:${formatTemporalValue(t)}:${estLabel}`,
            category: 'IMPOSSIBLE_EVENT_ORDERING',
            classification: 'VERIFIED_CONTRADICTION',
            severity: 'HIGH',
            title: `Institutional action for ${f.entity_label} (${formatTemporalValue(t)}) precedes its establishment (${estLabel})`,
            affected_entities: resolveAffected([f.entity_id], entities, stats),
            passages: [temporalPassage(f), temporalPassage(est.fact)],
            conflict_hypothesis: `${f.entity_label} is credited with an established institutional action at ${formatTemporalValue(t)}, prior to its documented establishment in ${estLabel} with no applicable predecessor covering this act.`,
            storytelling_context: 'An institution cannot act in its own established institutional capacity before it exists unless attributed to a documented predecessor.',
            review_guidance: `Correct the event date or attribute the ${formatTemporalValue(t)} activity to a documented predecessor institution.`,
            is_defect: true,
            evidence_mode: 'CROSS_CLAIM',
          });
        } else {
          findings.push({
            key: `inst-before-establishment-review:${f.entity_id}:${formatTemporalValue(t)}:${estLabel}`,
            category: 'IMPOSSIBLE_EVENT_ORDERING',
            classification: 'POTENTIAL_INCONSISTENCY',
            severity: 'MEDIUM',
            title: `Unclassified pre-establishment reference for ${f.entity_label} (${formatTemporalValue(t)} vs established ${estLabel})`,
            affected_entities: resolveAffected([f.entity_id], entities, stats),
            passages: [temporalPassage(f), temporalPassage(est.fact)],
            conflict_hypothesis: `An event associated with ${f.entity_label} (${formatTemporalValue(t)}) precedes establishment (${estLabel}), and source evidence does not conclusively establish whether a predecessor acted or the date is erroneous.`,
            storytelling_context: 'Uncertain institutional continuity role; flagged for creator review rather than over-claiming a contradiction.',
            review_guidance: 'Clarify whether a predecessor institution applies or correct the event date.',
            is_defect: false,
          });
        }
      }
    }

    // 2. Action strictly after institutional dissolution
    const disGrp = instDissolved.get(f.entity_id);
    if (disGrp) {
      if (disGrp.conflicting) {
        if (disGrp.entries.some((d) => isStrictlyAfterBound(t, d.temporal))) {
          findings.push({
            key: `inst-after-dissolution-ambiguous:${f.entity_id}:${formatTemporalValue(t)}`,
            category: 'IMPOSSIBLE_EVENT_ORDERING',
            classification: 'POTENTIAL_INCONSISTENCY',
            severity: 'MEDIUM',
            title: `Uncertain post-dissolution activity for ${f.entity_label} (${formatTemporalValue(t)}): conflicting authoritative dissolution anchors`,
            affected_entities: resolveAffected([f.entity_id], entities, stats),
            passages: dedupePassages([temporalPassage(f), ...disGrp.entries.map((d) => temporalPassage(d.fact))]),
            conflict_hypothesis: `${f.entity_label} has conflicting authoritative dissolution dates; post-dissolution contradiction cannot be verified until the dissolution date conflict is resolved.`,
            storytelling_context: 'Conflicting dissolution anchors are preserved together without first-match selection bias.',
            review_guidance: `Resolve the conflicting dissolution dates for ${f.entity_label} first.`,
            is_defect: false,
          });
        }
      } else if (isStrictlyAfterBound(t, disGrp.canonical.temporal)) {
        const dis = disGrp.canonical;
        const disLabel = formatTemporalValue(dis.temporal);
        const noSuccessor = disGrp.entries.some((d) => d.fact.scope === 'verified_dissolution_no_successor');
        const successorId = disGrp.entries.find((d) => d.fact.successor_entity_id)?.fact.successor_entity_id;
        if (f.temporal_actor_role === 'SUCCESSOR_INSTITUTION' || successorId) {
          findings.push({
            key: `inst-post-dissolution-successor:${f.entity_id}:${formatTemporalValue(t)}:${disLabel}`,
            category: 'IMPOSSIBLE_EVENT_ORDERING',
            classification: 'CREATIVE_REVIEW_CANDIDATE',
            severity: 'INFORMATIONAL',
            title: `Post-dissolution successor continuity for ${f.entity_label} (${formatTemporalValue(t)} after ${disLabel})`,
            affected_entities: resolveAffected([f.entity_id], entities, stats),
            passages: [temporalPassage(f), temporalPassage(dis.fact)],
            conflict_hypothesis: `Activity at ${formatTemporalValue(t)} occurs after ${f.entity_label}'s dissolution (${disLabel}), with an applicable successor institution documented.`,
            storytelling_context: 'Successor continuity explains post-dissolution institutional actions.',
            review_guidance: 'No contradiction; keep successor attribution clear.',
            is_defect: false,
          });
        } else if (noSuccessor && f.temporal_actor_role === 'INSTITUTIONAL_ACTION') {
          findings.push({
            key: `inst-after-dissolution:${f.entity_id}:${formatTemporalValue(t)}:${disLabel}`,
            category: 'IMPOSSIBLE_EVENT_ORDERING',
            classification: 'VERIFIED_CONTRADICTION',
            severity: 'HIGH',
            title: `Institutional action for ${f.entity_label} (${formatTemporalValue(t)}) occurs after verified permanent dissolution (${disLabel})`,
            affected_entities: resolveAffected([f.entity_id], entities, stats),
            passages: [temporalPassage(f), temporalPassage(dis.fact)],
            conflict_hypothesis: `${f.entity_label} is credited with an institutional action at ${formatTemporalValue(t)}, strictly after its verified dissolution in ${disLabel} where the source establishes no applicable successor.`,
            storytelling_context: 'A permanently dissolved institution with no applicable successor cannot perform later institutional actions.',
            review_guidance: `Verify whether ${f.entity_label} had an undocumented successor or correct the ${formatTemporalValue(t)} date.`,
            is_defect: true,
            evidence_mode: 'CROSS_CLAIM',
          });
        } else {
          findings.push({
            key: `inst-after-dissolution-insufficient:${f.entity_id}:${formatTemporalValue(t)}:${disLabel}`,
            category: 'IMPOSSIBLE_EVENT_ORDERING',
            classification: 'INSUFFICIENT_EVIDENCE',
            severity: 'LOW',
            title: `Post-dissolution continuity uncertain for ${f.entity_label} (${formatTemporalValue(t)} after ${disLabel})`,
            affected_entities: resolveAffected([f.entity_id], entities, stats),
            passages: [temporalPassage(f), temporalPassage(dis.fact)],
            conflict_hypothesis: `Activity at ${formatTemporalValue(t)} postdates ${f.entity_label}'s dissolution (${disLabel}), but the source does not establish whether a successor or reorganization existed.`,
            storytelling_context: 'Insufficient institutional continuity evidence; never assumed to be an objective contradiction without verifying no successor applies.',
            review_guidance: 'Document any successor institution or confirm whether the dissolution terminated all successor authority.',
            is_defect: false,
          });
        }
      }
    }
  }

  return findings;
}
