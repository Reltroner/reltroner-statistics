/**
 * RS-AUTO-INTEGRITY-009 Phase D.4 — Entity Identity Resolution, Institutional & Geopolitical
 * Semantic Boundaries, and Dependency-Aware Non-Transitive Reasoning Contracts.
 *
 * Reuses existing graph identifiers (`nar:*`, `country:*`, `institution:*`, `treaty:*`, `event:*`)
 * without creating a second knowledge graph or parallel ontology platform.
 *
 * Pure TypeScript (zero I/O, zero external dependencies, deterministic code-unit ordering).
 */

import type { NarrativeEntity, NarrativeRelationship } from '../../domain/creative.ts';
import type { StatisticsDataset } from '../../domain/observation.ts';
import type { EpistemicStatus } from '../../domain/status.ts';
import { codeUnitCompare } from '../canonical.ts';
import { resolveJsonPointer } from '../evidence.ts';
import { authoritativeHardBounds, parseBacAcExpression } from './temporal-contracts.ts';

export type ContinuityFactPredicate =
  | 'entity_explicit_alias'
  | 'entity_historical_name'
  | 'entity_aspect_link'
  | 'entity_legal_standing'
  | 'institutional_leadership_office'
  | 'institutional_authority_relation'
  | 'law_applicability_rule'
  | 'technology_capability_rule'
  | 'character_role_or_title'
  | 'character_family_lineage'
  | 'character_affiliation';

export const PHASE_D4_CONTINUITY_FAMILIES: readonly ContinuityFactPredicate[] = Object.freeze([
  'entity_explicit_alias',
  'entity_historical_name',
  'entity_aspect_link',
  'entity_legal_standing',
  'institutional_leadership_office',
  'institutional_authority_relation',
  'law_applicability_rule',
  'technology_capability_rule',
  'character_role_or_title',
  'character_family_lineage',
  'character_affiliation',
]);

export const EXPLICITLY_UNSUPPORTED_CONTINUITY_FORMATS: readonly string[] = Object.freeze([
  'Fuzzy display-name or filename-stem entity merging without an explicit source-documented alias or multi-aspect link',
  'Implicit transitive inference of control, legal ownership, sovereign command, or causation across multi-hop graph paths',
  'Unassigned character ages, biographies, or intentionally undisclosed family branches (preserved as UNKNOWN / INTENTIONAL_AMBIGUITY)',
  'Real-world legal or constitutional assumptions not explicitly established by Asthortera source documents',
  'Unstructured dialogue or poetic character descriptions lacking deterministic role, lineage, jurisdiction, or rule markers',
]);

/**
 * Distinct institutional, legal, geopolitical, and narrative authority semantics (Section 10).
 * Every pair in `DISTINCT_SEMANTIC_PAIRS` represents separate legal/institutional concepts
 * that MUST NEVER be conflated into a false contradiction.
 */
export const AUTHORITY_SEMANTIC_KINDS = Object.freeze([
  'ADMINISTRATIVE_STATUS',
  'FUNCTIONAL_POWER',
  'GOVERNMENT_AUTHORITY',
  'INDEPENDENT_PRIVATE_LEADERSHIP',
  'TERRITORIAL_SOVEREIGNTY',
  'OPERATIONAL_INFLUENCE',
  'LEGAL_OWNERSHIP',
  'ASSET_OR_ARCHIVE_CUSTODY',
  'TERRITORIAL_JURISDICTION',
  'TAXATION_RIGHT',
  'ORGANIZATIONAL_MEMBERSHIP',
  'COMMAND_AUTHORITY',
  'DIPLOMATIC_ALLIANCE',
  'SUBORDINATION',
  'INSTITUTIONAL_PARTICIPATION',
  'INSTITUTIONAL_CONTROL',
  'POLITICAL_REPRESENTATION',
  'EXCLUSIVE_EXECUTIVE_AUTHORITY',
  'PREDECESSOR_SUCCESSION',
  'CONTINUOUS_LEGAL_IDENTITY',
  'IDEOLOGICAL_SIMILARITY',
  'ORGANIZATIONAL_AFFILIATION',
  'TREATY_PARTICIPATION',
  'INSTITUTIONAL_AUTONOMY',
  'TECHNOLOGY_CAPABILITY',
  'TECHNOLOGY_USAGE',
] as const);
export type AuthoritySemanticKind = (typeof AUTHORITY_SEMANTIC_KINDS)[number];

/** Explicit non-conflatable semantic concept pairs (Section 10). */
export const DISTINCT_SEMANTIC_PAIRS: ReadonlyArray<readonly [AuthoritySemanticKind, AuthoritySemanticKind]> = Object.freeze([
  ['ADMINISTRATIVE_STATUS', 'FUNCTIONAL_POWER'],
  ['GOVERNMENT_AUTHORITY', 'INDEPENDENT_PRIVATE_LEADERSHIP'],
  ['TERRITORIAL_SOVEREIGNTY', 'OPERATIONAL_INFLUENCE'],
  ['LEGAL_OWNERSHIP', 'ASSET_OR_ARCHIVE_CUSTODY'],
  ['TERRITORIAL_JURISDICTION', 'TAXATION_RIGHT'],
  ['ORGANIZATIONAL_MEMBERSHIP', 'COMMAND_AUTHORITY'],
  ['DIPLOMATIC_ALLIANCE', 'SUBORDINATION'],
  ['INSTITUTIONAL_PARTICIPATION', 'INSTITUTIONAL_CONTROL'],
  ['POLITICAL_REPRESENTATION', 'EXCLUSIVE_EXECUTIVE_AUTHORITY'],
  ['PREDECESSOR_SUCCESSION', 'CONTINUOUS_LEGAL_IDENTITY'],
  ['IDEOLOGICAL_SIMILARITY', 'ORGANIZATIONAL_AFFILIATION'],
]);

export function areAuthoritySemanticsDistinct(
  a: AuthoritySemanticKind | undefined,
  b: AuthoritySemanticKind | undefined,
): boolean {
  if (!a || !b || a === b) return false;
  // Technology capability restriction vs technology usage is an intentional comparison pair, NOT an incompatible domain.
  if (
    (a === 'TECHNOLOGY_CAPABILITY' && b === 'TECHNOLOGY_USAGE')
    || (a === 'TECHNOLOGY_USAGE' && b === 'TECHNOLOGY_CAPABILITY')
  ) {
    return false;
  }
  return true;
}

export type CategoricalPolarity =
  | 'AFFIRMED'
  | 'DENIED'
  | 'PROHIBITED'
  | 'USED_OR_CLAIMED'
  | 'UNDISCLOSED';

export type CategoricalExclusivity = 'EXCLUSIVE_SINGLE_HOLDER' | 'COMPATIBLE_MULTI_ROLE';

export interface CategoricalFactValue {
  type: 'categorical';
  /** Normalized canonical attribute, standing, role, rule, or target value. */
  value: string;
  semantic_kind?: AuthoritySemanticKind;
  exclusivity?: CategoricalExclusivity;
  polarity?: CategoricalPolarity;
  /** Applicable territorial or institutional jurisdiction (e.g. 'country:reltronland', 'asthortera_orbital'). */
  jurisdiction?: string;
  /** Explicit legal exemption target when this fact declares a carve-out or exemption. */
  exemption_target?: string;
  /** Scope of an explicit alias or historical name (e.g. 'political_alias', 'official_acronym', 'predecessor_name'). */
  alias_scope?: string;
  /** Optional resolved target entity ID for relational continuity facts (e.g. parent, signatory, affiliate). */
  target_entity_id?: string;
  /** Optional technology or instrument version qualifier (e.g. 'v1', 'v2', 'Mk-II'). */
  version?: string;
  /** Optional operating context or condition (e.g. 'civilian_network', 'emergency_override', 'orbital_vacuum'). */
  operating_context?: string;
  /** Optional applicability scope (e.g. 'civilian_use', 'military_only', 'unmodified_baseline'). */
  applicability?: string;
  /** Optional explicit exception or upgrade qualifier for capability-vs-usage rules. */
  exception_scope?: string;
}

export type TechCompatibilityResult =
  | { compatible: true }
  | { compatible: false; outcome: 'INCOMPATIBLE_SCOPE' | 'INSUFFICIENT_EVIDENCE' | 'COMPATIBLE_AGREEMENT'; reason: string };

/**
 * Evaluate whether a technology capability restriction and a documented usage share compatible
 * version, applicability, operating context, jurisdiction, and exception scope before comparing them.
 * Preserves legitimate upgrades, declared exceptions, and differing operating conditions.
 */
export function checkTechCapabilityCompatibility(
  a: CategoricalFactValue,
  b: CategoricalFactValue,
  entityId?: string,
): TechCompatibilityResult {
  const norm = (s: string | undefined): string | null => {
    if (!s) return null;
    const t = normalizeNameKey(s);
    return t.length > 0 ? t : null;
  };

  // Explicit exemption or documented upgrade/exception scope suppresses contradiction
  if (
    (a.exemption_target && (!entityId || a.exemption_target === entityId))
    || (b.exemption_target && (!entityId || b.exemption_target === entityId))
    || norm(a.exception_scope) !== null
    || norm(b.exception_scope) !== null
  ) {
    return {
      compatible: false,
      outcome: 'COMPATIBLE_AGREEMENT',
      reason: 'An explicit technology exception, upgrade carve-out, or exemption applies; usage does not contradict the general restriction.',
    };
  }

  const vA = norm(a.version);
  const vB = norm(b.version);
  if (vA && vB) {
    if (vA !== vB) {
      return {
        compatible: false,
        outcome: 'INCOMPATIBLE_SCOPE',
        reason: `Different technology versions (${a.version} vs ${b.version}); upgraded or distinct versions are not compared as the same capability baseline.`,
      };
    }
  } else if (vA || vB) {
    return {
      compatible: false,
      outcome: 'INSUFFICIENT_EVIDENCE',
      reason: `Version-scoped technology claim (${a.version ?? b.version}) cannot be contradicted by a claim lacking version specificity.`,
    };
  }

  const ctxA = norm(a.operating_context);
  const ctxB = norm(b.operating_context);
  if (ctxA && ctxB) {
    if (ctxA !== ctxB) {
      return {
        compatible: false,
        outcome: 'INCOMPATIBLE_SCOPE',
        reason: `Different operating contexts (${a.operating_context} vs ${b.operating_context}); operating-condition-specific restrictions do not contradict distinct contexts.`,
      };
    }
  } else if (ctxA || ctxB) {
    return {
      compatible: false,
      outcome: 'INSUFFICIENT_EVIDENCE',
      reason: `Operating-context-scoped technology claim (${a.operating_context ?? b.operating_context}) cannot be contradicted without matching operating context.`,
    };
  }

  const appA = norm(a.applicability);
  const appB = norm(b.applicability);
  if (appA && appB) {
    if (appA !== appB) {
      return {
        compatible: false,
        outcome: 'INCOMPATIBLE_SCOPE',
        reason: `Different applicability scopes (${a.applicability} vs ${b.applicability}).`,
      };
    }
  } else if (appA || appB) {
    return {
      compatible: false,
      outcome: 'INSUFFICIENT_EVIDENCE',
      reason: `Applicability-scoped technology claim (${a.applicability ?? b.applicability}) lacks matching applicability on the counterpart claim.`,
    };
  }

  const jurA = norm(a.jurisdiction);
  const jurB = norm(b.jurisdiction);
  if (jurA && jurB) {
    if (jurA !== jurB) {
      return {
        compatible: false,
        outcome: 'INCOMPATIBLE_SCOPE',
        reason: `Different technology regulatory jurisdictions (${a.jurisdiction} vs ${b.jurisdiction}).`,
      };
    }
  } else if (jurA || jurB) {
    return {
      compatible: false,
      outcome: 'INSUFFICIENT_EVIDENCE',
      reason: `Jurisdiction-scoped technology claim (${a.jurisdiction ?? b.jurisdiction}) lacks matching jurisdiction on the counterpart claim.`,
    };
  }

  return { compatible: true };
}

export type IdentityEvidenceAuthority =
  | 'PRODUCTION_AUTHORITATIVE'
  | 'REMODELING_PROPOSED'
  | 'ARCHIVED_SUPERSEDED'
  | 'PROVISIONAL_OR_HYPOTHETICAL'
  | 'NON_AUTHORITATIVE_FRAMING';

/**
 * Deterministic epistemic authority classification for entity identity facts (aliases,
 * historical names, multi-aspect dossier links, and entity definitions).
 * Remodeling, archived/superseded, provisional/hypothetical, or non-authoritative framing
 * evidence is NEVER treated as production-authoritative canon.
 */
export function classifyIdentityEvidenceAuthority(input: {
  source_side: 'production' | 'remodeling' | 'both';
  canon_status?: EpistemicStatus;
  narrative_framing?: string;
}): IdentityEvidenceAuthority {
  if (input.canon_status === 'ARCHIVED' || input.narrative_framing === 'HISTORICAL_SUPERSEDED') {
    return 'ARCHIVED_SUPERSEDED';
  }
  if (input.source_side === 'remodeling') {
    return 'REMODELING_PROPOSED';
  }
  if (
    input.canon_status === 'PROPOSED'
    || input.canon_status === 'SCENARIO'
    || input.canon_status === 'MODEL_ESTIMATE'
    || input.canon_status === 'INSUFFICIENT_DATA'
  ) {
    return 'PROVISIONAL_OR_HYPOTHETICAL';
  }
  if (input.narrative_framing && input.narrative_framing !== 'AUTHORITATIVE') {
    return 'NON_AUTHORITATIVE_FRAMING';
  }
  return 'PRODUCTION_AUTHORITATIVE';
}

export interface ExplicitAliasEvidence {
  alias: string;
  scope: string;
  source_side: 'production' | 'remodeling';
  authority: IdentityEvidenceAuthority;
  canon_status?: EpistemicStatus;
  narrative_framing?: string;
  path: string;
  line: number | null;
  quote: string;
}

export interface HistoricalNameEvidence {
  name: string;
  period: string;
  source_side: 'production' | 'remodeling';
  authority: IdentityEvidenceAuthority;
  canon_status?: EpistemicStatus;
  narrative_framing?: string;
  path: string;
  line: number | null;
  quote: string;
}

export interface AspectDossierLink {
  aspect_entity_id: string;
  primary_entity_id: string;
  aspect_path: string;
  aspect_role: string;
  source_side: 'production' | 'remodeling';
  authority: IdentityEvidenceAuthority;
  canon_status?: EpistemicStatus;
  narrative_framing?: string;
  evidence_path: string;
  evidence_line: number | null;
  evidence_quote: string;
}

export interface EntityIdentityRecord {
  canonical_id: string;
  kind: string;
  display_name: string;
  source_side: 'production' | 'remodeling' | 'both';
  canon_status: EpistemicStatus;
  authority: IdentityEvidenceAuthority;
  source_paths: string[];
  explicit_aliases: ExplicitAliasEvidence[];
  historical_names: HistoricalNameEvidence[];
  titles_and_offices: string[];
  predecessors: string[];
  successors: string[];
  aspect_dossiers: AspectDossierLink[];
  has_undisclosed_identity_or_lineage: boolean;
}

export type EntityResolutionStatus = 'RESOLVED' | 'AMBIGUOUS' | 'UNRESOLVED';

export interface EntityResolutionResult {
  query: string;
  status: EntityResolutionStatus;
  canonical_id: string | null;
  candidate_ids: string[];
  match_basis:
    | 'CANONICAL_ID'
    | 'EXACT_DISPLAY_NAME'
    | 'EXPLICIT_ALIAS'
    | 'HISTORICAL_NAME'
    | 'ASPECT_DOSSIER_LINK'
    | 'HOMONYM_AMBIGUITY'
    | 'DISPLAY_NAME_ALIAS_AMBIGUITY'
    | 'CONFLICTING_ASPECT_LINK'
    | 'UNMATCHED';
  authority?: IdentityEvidenceAuthority;
  temporal_scope?: string;
  evidence?: ExplicitAliasEvidence | HistoricalNameEvidence | AspectDossierLink;
  /** Competing or non-authoritative matches (remodeling, archived, provisional, out-of-period) preserved transparently without merging production identities. */
  non_authoritative_candidates?: Array<{
    canonical_id: string;
    authority: IdentityEvidenceAuthority;
    match_basis: 'EXACT_DISPLAY_NAME' | 'EXPLICIT_ALIAS' | 'HISTORICAL_NAME' | 'ASPECT_DOSSIER_LINK';
    temporal_scope?: string;
  }>;
  detail: string;
}

export interface EntityIdentityRegistry {
  records: Map<string, EntityIdentityRecord>;
  /** Exact normalized display name -> canonical IDs sharing that exact name (size > 1 => homonym / distinct entities). */
  byDisplayName: Map<string, string[]>;
  /** Explicit documented alias -> records + authority-tagged provenance. */
  byExplicitAlias: Map<string, Array<{ canonical_id: string; evidence: ExplicitAliasEvidence }>>;
  /** Explicit documented historical name -> records + authority-tagged provenance. */
  byHistoricalName: Map<string, Array<{ canonical_id: string; evidence: HistoricalNameEvidence }>>;
  /** All aspect dossier links declared for an aspect entity (preserving conflicting targets and non-authoritative proposals). */
  aspectLinksByEntity: Map<string, AspectDossierLink[]>;
  /** Unambiguous production-authoritative aspect entity ID -> primary canonical entity ID (NEVER populated on conflicting or remodeling-only links). */
  aspectToPrimary: Map<string, { primary_id: string; link: AspectDossierLink }>;
  /** Aspect entity IDs that carry conflicting production-authoritative primary targets. */
  conflictingAspectIds: Set<string>;
  /** Aspect entity IDs that carry conflicting targets across all authority levels. */
  allConflictingAspectIds: Set<string>;
  /** Pairs of entity IDs unambiguously linked via production-authoritative multi-aspect dossiers (`a|b` sorted). */
  linkedAspectPairs: Set<string>;
  /** Pairs of entity IDs linked only via remodeling/proposed evidence (never allowed to merge production entities). */
  proposedLinkedAspectPairs: Set<string>;
}

export function normalizeNameKey(raw: string): string {
  return raw
    .replace(/[–—]/g, '-')
    .replace(/^[^\wA-Za-z]+/, '')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}

export interface IdentityFactInput {
  entity_id: string;
  entity_label: string;
  predicate: string;
  value: { type: string; value?: unknown; alias_scope?: string; target_entity_id?: string; polarity?: CategoricalPolarity };
  temporal_ref: string;
  source_side: 'production' | 'remodeling';
  canon_status?: EpistemicStatus;
  narrative_framing?: string;
  path: string;
  line: number | null;
  quote: string;
  predecessor_entity_id?: string;
  successor_entity_id?: string;
}

function isHistoricalPeriodApplicable(recordPeriod: string, queryPeriod: string): boolean {
  const normRec = normalizeNameKey(recordPeriod);
  const normQuery = normalizeNameKey(queryPeriod);
  if (!normRec || !normQuery) return false;
  if (normRec === normQuery) return true;
  // Historical names never automatically apply to CURRENT_CANON / Year 0 unless their period explicitly matches
  const recParsed = parseBacAcExpression(recordPeriod);
  const queryParsed = parseBacAcExpression(queryPeriod);
  if (recParsed && queryParsed && recParsed.calendar === queryParsed.calendar) {
    const rb = authoritativeHardBounds(recParsed);
    const qb = authoritativeHardBounds(queryParsed);
    if (rb && qb) {
      return rb.min <= qb.max && qb.min <= rb.max;
    }
  }
  return false;
}

/**
 * Build a deterministic, authority-aware, source-grounded Entity Identity Registry over existing
 * graph entities and extracted identity facts.
 * - Distinguishes production-authoritative identities from remodeling proposals, archived/superseded
 *   evidence, provisional/hypothetical claims, and historical temporal names.
 * - Preserves conflicting aspect targets as ambiguous instead of selecting the first target.
 * - Never merges entities by display-name similarity or shared filename stem alone.
 */
export function buildEntityIdentityRegistry(input: {
  entities: readonly NarrativeEntity[];
  stats?: StatisticsDataset;
  identityFacts?: readonly IdentityFactInput[];
}): EntityIdentityRegistry {
  const records = new Map<string, EntityIdentityRecord>();
  const byDisplayName = new Map<string, string[]>();
  const byExplicitAlias = new Map<string, Array<{ canonical_id: string; evidence: ExplicitAliasEvidence }>>();
  const byHistoricalName = new Map<string, Array<{ canonical_id: string; evidence: HistoricalNameEvidence }>>();
  const aspectLinksByEntity = new Map<string, AspectDossierLink[]>();
  const aspectToPrimary = new Map<string, { primary_id: string; link: AspectDossierLink }>();
  const conflictingAspectIds = new Set<string>();
  const allConflictingAspectIds = new Set<string>();
  const linkedAspectPairs = new Set<string>();
  const proposedLinkedAspectPairs = new Set<string>();

  const ensureRecord = (
    id: string,
    kind: string,
    displayName: string,
    opts?: {
      sourcePath?: string;
      source_side?: 'production' | 'remodeling' | 'both';
      canon_status?: EpistemicStatus;
      narrative_framing?: string;
    },
  ): EntityIdentityRecord => {
    const srcSide = opts?.source_side ?? 'production';
    const status = opts?.canon_status ?? (srcSide === 'remodeling' ? 'PROPOSED' : 'CANON_OBSERVED');
    const auth = classifyIdentityEvidenceAuthority({
      source_side: srcSide,
      canon_status: status,
      narrative_framing: opts?.narrative_framing,
    });
    let rec = records.get(id);
    if (!rec) {
      rec = {
        canonical_id: id,
        kind,
        display_name: displayName,
        source_side: srcSide,
        canon_status: status,
        authority: auth,
        source_paths: opts?.sourcePath ? [opts.sourcePath] : [],
        explicit_aliases: [],
        historical_names: [],
        titles_and_offices: [],
        predecessors: [],
        successors: [],
        aspect_dossiers: [],
        has_undisclosed_identity_or_lineage: false,
      };
      records.set(id, rec);
    } else {
      if (opts?.sourcePath && !rec.source_paths.includes(opts.sourcePath)) {
        rec.source_paths.push(opts.sourcePath);
        rec.source_paths.sort(codeUnitCompare);
      }
      // Never promote a remodeling-only record to production unless actual production-authoritative evidence creates/backs it;
      // conversely, never let remodeling facts downgrade an existing production-authoritative record.
      if (rec.authority !== 'PRODUCTION_AUTHORITATIVE' && auth === 'PRODUCTION_AUTHORITATIVE') {
        rec.source_side = rec.source_side === 'remodeling' ? 'both' : srcSide;
        rec.canon_status = status;
        rec.authority = auth;
      }
    }
    return rec;
  };

  // Seed from existing NarrativeEntity graph (reusing existing IDs without migration)
  const sortedEntities = [...input.entities].sort((a, b) => codeUnitCompare(a.id, b.id));
  for (const e of sortedEntities) {
    ensureRecord(e.id, e.kind, e.name, {
      sourcePath: e.source_path,
      source_side: e.source_side,
      canon_status: e.canon_status,
    });
  }

  // Also register country:* IDs from stats as canonical aliases to nar:nation:* where present
  if (input.stats) {
    for (const se of input.stats.entities) {
      if (se.kind !== 'country') continue;
      const narId = `nar:nation:${se.id.replace(/^country:/, '')}`;
      if (records.has(narId)) {
        const rec = records.get(narId)!;
        if (se.source_document && !rec.source_paths.includes(se.source_document)) {
          rec.source_paths.push(se.source_document);
          rec.source_paths.sort(codeUnitCompare);
        }
      } else {
        ensureRecord(se.id, 'country', se.name, {
          sourcePath: se.source_document ?? undefined,
          source_side: 'production',
          canon_status: se.canon_status?.startsWith('C') ? 'CANON_OBSERVED' : 'PROPOSED',
        });
      }
    }
  }

  // Incorporate extracted explicit aliases, historical names, titles, lineages, and multi-aspect links
  const sortedFacts = [...(input.identityFacts ?? [])].sort((a, b) =>
    codeUnitCompare(
      `${a.source_side}|${a.entity_id}|${a.predicate}|${a.path}|${a.line ?? 0}|${a.quote}`,
      `${b.source_side}|${b.entity_id}|${b.predicate}|${b.path}|${b.line ?? 0}|${b.quote}`,
    ),
  );
  for (const f of sortedFacts) {
    const authority = classifyIdentityEvidenceAuthority({
      source_side: f.source_side,
      canon_status: f.canon_status,
      narrative_framing: f.narrative_framing,
    });
    // Map `country:foo` to `nar:nation:foo` if already present so we reuse existing graph IDs
    const canonicalId = f.entity_id.startsWith('country:') && records.has(`nar:nation:${f.entity_id.replace(/^country:/, '')}`)
      ? `nar:nation:${f.entity_id.replace(/^country:/, '')}`
      : f.entity_id;
    const inferredKind = canonicalId.split(':')[1] ?? canonicalId.split(':')[0] ?? 'entity';
    const rec = ensureRecord(canonicalId, inferredKind, f.entity_label, {
      sourcePath: f.path,
      source_side: f.source_side,
      canon_status: f.canon_status,
      narrative_framing: f.narrative_framing,
    });

    if (authority === 'PRODUCTION_AUTHORITATIVE') {
      if (f.predecessor_entity_id && !rec.predecessors.includes(f.predecessor_entity_id)) {
        rec.predecessors.push(f.predecessor_entity_id);
        rec.predecessors.sort(codeUnitCompare);
      }
      if (f.successor_entity_id && !rec.successors.includes(f.successor_entity_id)) {
        rec.successors.push(f.successor_entity_id);
        rec.successors.sort(codeUnitCompare);
      }
    }

    if (f.value.type !== 'categorical' || typeof f.value.value !== 'string') continue;
    const val = f.value.value.trim();
    if (!val) continue;

    if (f.predicate === 'entity_explicit_alias') {
      const ev: ExplicitAliasEvidence = {
        alias: val,
        scope: f.value.alias_scope ?? 'explicit_documented_alias',
        source_side: f.source_side,
        authority,
        ...(f.canon_status ? { canon_status: f.canon_status } : {}),
        ...(f.narrative_framing ? { narrative_framing: f.narrative_framing } : {}),
        path: f.path,
        line: f.line,
        quote: f.quote,
      };
      if (!rec.explicit_aliases.some((x) => normalizeNameKey(x.alias) === normalizeNameKey(val) && x.path === ev.path && x.source_side === ev.source_side && x.authority === ev.authority)) {
        rec.explicit_aliases.push(ev);
      }
      const ak = normalizeNameKey(val);
      if (ak) {
        const list = byExplicitAlias.get(ak) ?? [];
        if (!list.some((x) => x.canonical_id === canonicalId && x.evidence.path === ev.path && x.evidence.source_side === ev.source_side && x.evidence.authority === ev.authority)) {
          list.push({ canonical_id: canonicalId, evidence: ev });
        }
        byExplicitAlias.set(ak, list);
      }
    } else if (f.predicate === 'entity_historical_name') {
      const ev: HistoricalNameEvidence = {
        name: val,
        period: f.temporal_ref,
        source_side: f.source_side,
        authority,
        ...(f.canon_status ? { canon_status: f.canon_status } : {}),
        ...(f.narrative_framing ? { narrative_framing: f.narrative_framing } : {}),
        path: f.path,
        line: f.line,
        quote: f.quote,
      };
      if (!rec.historical_names.some((x) => normalizeNameKey(x.name) === normalizeNameKey(val) && x.path === ev.path && x.period === ev.period && x.authority === ev.authority)) {
        rec.historical_names.push(ev);
      }
      const hk = normalizeNameKey(val);
      if (hk) {
        const list = byHistoricalName.get(hk) ?? [];
        if (!list.some((x) => x.canonical_id === canonicalId && x.evidence.path === ev.path && x.evidence.period === ev.period && x.evidence.authority === ev.authority)) {
          list.push({ canonical_id: canonicalId, evidence: ev });
        }
        byHistoricalName.set(hk, list);
      }
    } else if (f.predicate === 'character_role_or_title' || f.predicate === 'institutional_leadership_office') {
      if (authority === 'PRODUCTION_AUTHORITATIVE' && !rec.titles_and_offices.includes(val)) {
        rec.titles_and_offices.push(val);
        rec.titles_and_offices.sort(codeUnitCompare);
      }
    } else if (f.predicate === 'character_family_lineage' && f.value.polarity === 'UNDISCLOSED') {
      rec.has_undisclosed_identity_or_lineage = true;
    } else if (f.predicate === 'entity_aspect_link' && f.value.target_entity_id) {
      const primaryId = f.value.target_entity_id.startsWith('country:') && records.has(`nar:nation:${f.value.target_entity_id.replace(/^country:/, '')}`)
        ? `nar:nation:${f.value.target_entity_id.replace(/^country:/, '')}`
        : f.value.target_entity_id;
      const primaryRec = ensureRecord(primaryId, primaryId.split(':')[1] ?? 'entity', primaryId, {
        source_side: f.source_side,
        canon_status: f.canon_status,
        narrative_framing: f.narrative_framing,
      });
      const link: AspectDossierLink = {
        aspect_entity_id: canonicalId,
        primary_entity_id: primaryId,
        aspect_path: f.path,
        aspect_role: val,
        source_side: f.source_side,
        authority,
        ...(f.canon_status ? { canon_status: f.canon_status } : {}),
        ...(f.narrative_framing ? { narrative_framing: f.narrative_framing } : {}),
        evidence_path: f.path,
        evidence_line: f.line,
        evidence_quote: f.quote,
      };
      if (!primaryRec.aspect_dossiers.some((x) => x.aspect_entity_id === canonicalId && x.aspect_path === f.path && x.source_side === f.source_side && x.authority === authority)) {
        primaryRec.aspect_dossiers.push(link);
      }
      const list = aspectLinksByEntity.get(canonicalId) ?? [];
      if (!list.some((x) => x.primary_entity_id === primaryId && x.evidence_path === f.path && x.source_side === f.source_side && x.authority === authority)) {
        list.push(link);
      }
      aspectLinksByEntity.set(canonicalId, list);
    }
  }

  // Finalize aspect dossier links strictly by authority and conflict checks:
  // Conflicting targets remain AMBIGUOUS rather than selecting the first available target.
  for (const [aspectId, links] of [...aspectLinksByEntity.entries()].sort(([a], [b]) => codeUnitCompare(a, b))) {
    const allTargets = [...new Set(links.map((l) => l.primary_entity_id))].sort(codeUnitCompare);
    if (allTargets.length > 1) {
      allConflictingAspectIds.add(aspectId);
    }
    const prodLinks = links.filter((l) => l.authority === 'PRODUCTION_AUTHORITATIVE');
    const prodTargets = [...new Set(prodLinks.map((l) => l.primary_entity_id))].sort(codeUnitCompare);
    if (prodTargets.length > 1) {
      conflictingAspectIds.add(aspectId);
      // Do NOT populate aspectToPrimary or linkedAspectPairs when targets conflict!
      continue;
    }
    if (prodTargets.length === 1) {
      const primaryId = prodTargets[0]!;
      aspectToPrimary.set(aspectId, { primary_id: primaryId, link: prodLinks[0]! });
      const pairKey = [aspectId, primaryId].sort(codeUnitCompare).join('|');
      linkedAspectPairs.add(pairKey);
      continue;
    }
    // Non-production (remodeling/proposed) links are kept strictly isolated in proposedLinkedAspectPairs
    const proposedLinks = links.filter((l) => l.authority === 'REMODELING_PROPOSED');
    const proposedTargets = [...new Set(proposedLinks.map((l) => l.primary_entity_id))].sort(codeUnitCompare);
    if (proposedTargets.length === 1) {
      const pairKey = [aspectId, proposedTargets[0]!].sort(codeUnitCompare).join('|');
      proposedLinkedAspectPairs.add(pairKey);
    }
  }

  // Index exact display names AFTER all records are populated (preserving homonyms as multi-candidate lists, NEVER merging!)
  for (const rec of [...records.values()].sort((a, b) => codeUnitCompare(a.canonical_id, b.canonical_id))) {
    const key = normalizeNameKey(rec.display_name);
    if (!key) continue;
    const list = byDisplayName.get(key) ?? [];
    if (!list.includes(rec.canonical_id)) list.push(rec.canonical_id);
    byDisplayName.set(key, list);
  }

  return {
    records,
    byDisplayName,
    byExplicitAlias,
    byHistoricalName,
    aspectLinksByEntity,
    aspectToPrimary,
    conflictingAspectIds,
    allConflictingAspectIds,
    linkedAspectPairs,
    proposedLinkedAspectPairs,
  };
}

export interface EntityResolutionOptions {
  kindFilter?: string;
  followAspectLink?: boolean;
  /** Optional temporal scope for resolving historical names (e.g. 'EARLY_ERA', '1048 BAC', 'Year 0'). */
  temporalRef?: string;
  /** Include remodeling-proposed / provisional identity evidence (default false: production-authoritative only). */
  includeProposed?: boolean;
  /** Include archived / superseded identity evidence (default false). */
  includeArchived?: boolean;
}

/**
 * Deterministic, authority-aware entity identity resolution (Section 8 & Slice 9 §3.1).
 *  1. Direct canonical ID lookup (with conflict-safe aspect link resolution if `followAspectLink` is true).
 *  2. Joint exact display-name AND explicit source-documented alias lookup at the requested authority
 *     level: never assumes an exact display name automatically supersedes a competing source-backed alias!
 *  3. Explicit documented historical name lookup respecting temporal scope when `temporalRef` is given.
 *  4. Remodeling, provisional, archived, and non-authoritative framing evidence never silently merges
 *     production identities; competing non-authoritative matches are surfaced transparently.
 *  5. Never merges or resolves by fuzzy display-name similarity or shared filename stem alone.
 */
export function resolveEntityIdentity(
  registry: EntityIdentityRegistry,
  query: string,
  opts?: EntityResolutionOptions,
): EntityResolutionResult {
  const trimmed = query.trim();
  if (!trimmed) {
    return { query, status: 'UNRESOLVED', canonical_id: null, candidate_ids: [], match_basis: 'UNMATCHED', detail: 'Empty query.' };
  }

  const allowProposed = opts?.includeProposed === true;
  const allowArchived = opts?.includeArchived === true;
  const isAuthorityEligible = (auth: IdentityEvidenceAuthority): boolean => {
    if (auth === 'PRODUCTION_AUTHORITATIVE') return true;
    if (auth === 'REMODELING_PROPOSED' || auth === 'PROVISIONAL_OR_HYPOTHETICAL') return allowProposed;
    if (auth === 'ARCHIVED_SUPERSEDED') return allowArchived;
    return false; // NON_AUTHORITATIVE_FRAMING (unreliable narration / intentional ambiguity) never resolves canon identity
  };

  const resolveAspectTargets = (id: string): { status: 'NONE' | 'UNIQUE' | 'CONFLICT'; targets: string[]; link?: AspectDossierLink } => {
    const links = (registry.aspectLinksByEntity.get(id) ?? []).filter((l) => isAuthorityEligible(l.authority));
    if (links.length === 0) return { status: 'NONE', targets: [] };
    const targets = [...new Set(links.map((l) => l.primary_entity_id))].sort(codeUnitCompare);
    if (targets.length > 1) return { status: 'CONFLICT', targets };
    return { status: 'UNIQUE', targets, link: links[0]! };
  };

  // 1. Exact canonical ID match
  if (registry.records.has(trimmed)) {
    const rec = registry.records.get(trimmed)!;
    if (!isAuthorityEligible(rec.authority)) {
      return {
        query,
        status: 'UNRESOLVED',
        canonical_id: null,
        candidate_ids: [],
        match_basis: 'UNMATCHED',
        non_authoritative_candidates: [{ canonical_id: trimmed, authority: rec.authority, match_basis: 'EXACT_DISPLAY_NAME' }],
        detail: `Entity ${trimmed} exists only with non-authoritative status (${rec.authority}) and is excluded from production-authoritative resolution.`,
      };
    }
    if (opts?.followAspectLink) {
      const asp = resolveAspectTargets(trimmed);
      if (asp.status === 'CONFLICT') {
        return {
          query,
          status: 'AMBIGUOUS',
          canonical_id: null,
          candidate_ids: asp.targets,
          match_basis: 'CONFLICTING_ASPECT_LINK',
          authority: rec.authority,
          detail: `Multi-aspect dossier ${trimmed} declares conflicting primary entity targets (${asp.targets.join(', ')}); preserved as ambiguous rather than selecting the first target.`,
        };
      }
      if (asp.status === 'UNIQUE' && asp.link) {
        return {
          query,
          status: 'RESOLVED',
          canonical_id: asp.targets[0]!,
          candidate_ids: [asp.targets[0]!, trimmed],
          match_basis: 'ASPECT_DOSSIER_LINK',
          authority: asp.link.authority,
          evidence: asp.link,
          detail: `Resolved multi-aspect dossier ${trimmed} to primary entity ${asp.targets[0]!} via explicit source link (${asp.link.authority}).`,
        };
      }
    }
    return {
      query,
      status: 'RESOLVED',
      canonical_id: trimmed,
      candidate_ids: [trimmed],
      match_basis: 'CANONICAL_ID',
      authority: rec.authority,
      detail: `Exact canonical ID match (${trimmed}, ${rec.authority}).`,
    };
  }
  // Support country:slug -> nar:nation:slug bridge using existing graph IDs
  if (trimmed.startsWith('country:')) {
    const nar = `nar:nation:${trimmed.replace(/^country:/, '')}`;
    if (registry.records.has(nar)) {
      const rec = registry.records.get(nar)!;
      if (isAuthorityEligible(rec.authority)) {
        return {
          query,
          status: 'RESOLVED',
          canonical_id: nar,
          candidate_ids: [nar],
          match_basis: 'CANONICAL_ID',
          authority: rec.authority,
          detail: `Resolved dataset country ID ${trimmed} to existing graph ID ${nar}.`,
        };
      }
    }
  }

  const key = normalizeNameKey(trimmed);

  // Collapse IDs ONLY across unambiguous, authority-eligible aspect links; conflicting aspect links stay expanded (ambiguous!)
  const collapseLinked = (ids: readonly string[]): { roots: string[]; hasAspectConflict: boolean } => {
    const roots = new Set<string>();
    let hasAspectConflict = false;
    for (const id of ids) {
      const asp = resolveAspectTargets(id);
      if (asp.status === 'CONFLICT') {
        hasAspectConflict = true;
        for (const t of asp.targets) roots.add(t);
      } else if (asp.status === 'UNIQUE') {
        roots.add(asp.targets[0]!);
      } else {
        roots.add(id);
      }
    }
    return { roots: [...roots].sort(codeUnitCompare), hasAspectConflict };
  };

  // Collect all display-name and explicit-alias hits, partitioned into eligible vs non-authoritative
  const allNameHits = (registry.byDisplayName.get(key) ?? []).filter(
    (id) => !opts?.kindFilter || registry.records.get(id)?.kind === opts.kindFilter,
  );
  const eligibleNameHits = allNameHits.filter((id) => {
    const rec = registry.records.get(id);
    return rec ? isAuthorityEligible(rec.authority) : false;
  });
  const nonAuthNameHits = allNameHits.filter((id) => !eligibleNameHits.includes(id));

  const allAliasHits = (registry.byExplicitAlias.get(key) ?? []).filter(
    (hit) => !opts?.kindFilter || registry.records.get(hit.canonical_id)?.kind === opts.kindFilter,
  );
  const eligibleAliasHits = allAliasHits.filter((hit) => isAuthorityEligible(hit.evidence.authority));
  const nonAuthAliasHits = allAliasHits.filter((hit) => !isAuthorityEligible(hit.evidence.authority));

  const nonAuthCandidates: NonNullable<EntityResolutionResult['non_authoritative_candidates']> = [];
  for (const id of nonAuthNameHits) {
    const rec = registry.records.get(id)!;
    nonAuthCandidates.push({ canonical_id: id, authority: rec.authority, match_basis: 'EXACT_DISPLAY_NAME' });
  }
  for (const hit of nonAuthAliasHits) {
    nonAuthCandidates.push({ canonical_id: hit.canonical_id, authority: hit.evidence.authority, match_basis: 'EXPLICIT_ALIAS' });
  }

  // 2. Joint exact display-name AND explicit documented alias evaluation:
  //    NEVER assume an exact display name automatically supersedes a competing source-backed alias!
  if (eligibleNameHits.length > 0 || eligibleAliasHits.length > 0) {
    const nameCollapsed = collapseLinked(eligibleNameHits);
    const aliasCollapsed = collapseLinked(eligibleAliasHits.map((h) => h.canonical_id));
    const combinedRoots = [...new Set([...nameCollapsed.roots, ...aliasCollapsed.roots])].sort(codeUnitCompare);

    if (nameCollapsed.hasAspectConflict || aliasCollapsed.hasAspectConflict) {
      return {
        query,
        status: 'AMBIGUOUS',
        canonical_id: null,
        candidate_ids: combinedRoots,
        match_basis: 'CONFLICTING_ASPECT_LINK',
        ...(nonAuthCandidates.length > 0 ? { non_authoritative_candidates: nonAuthCandidates } : {}),
        detail: `Query "${trimmed}" hits an entity with conflicting aspect targets (${combinedRoots.join(', ')}); preserved as ambiguous.`,
      };
    }

    if (combinedRoots.length === 1) {
      const winner = combinedRoots[0]!;
      const viaDisplayName = eligibleNameHits.length > 0;
      const winnerRec = registry.records.get(winner);
      const authority: IdentityEvidenceAuthority = viaDisplayName
        ? (winnerRec?.authority ?? 'PRODUCTION_AUTHORITATIVE')
        : eligibleAliasHits[0]!.evidence.authority;
      return {
        query,
        status: 'RESOLVED',
        canonical_id: winner,
        candidate_ids: viaDisplayName ? eligibleNameHits : combinedRoots,
        match_basis: viaDisplayName ? 'EXACT_DISPLAY_NAME' : 'EXPLICIT_ALIAS',
        authority,
        ...(!viaDisplayName ? { evidence: eligibleAliasHits[0]!.evidence } : {}),
        ...(nonAuthCandidates.length > 0 ? { non_authoritative_candidates: nonAuthCandidates } : {}),
        detail: viaDisplayName
          ? (eligibleNameHits.length > 1
            ? `Resolved to ${winner} across ${eligibleNameHits.length} explicitly linked multi-aspect dossiers.`
            : `Unique exact display-name match (${winner}, ${authority}).`)
          : `Resolved explicit documented alias "${trimmed}" (scope: ${eligibleAliasHits[0]!.evidence.scope}, ${authority}) to ${winner}.`,
      };
    }

    // Multiple distinct unlinked entities matched! Distinguish display-name vs alias collision from pure homonyms.
    const nameAndAliasCollide = nameCollapsed.roots.length > 0 && aliasCollapsed.roots.length > 0
      && (nameCollapsed.roots.some((id) => !aliasCollapsed.roots.includes(id)) || aliasCollapsed.roots.some((id) => !nameCollapsed.roots.includes(id)));
    return {
      query,
      status: 'AMBIGUOUS',
      canonical_id: null,
      candidate_ids: combinedRoots,
      match_basis: nameAndAliasCollide ? 'DISPLAY_NAME_ALIAS_AMBIGUITY' : 'HOMONYM_AMBIGUITY',
      ...(nonAuthCandidates.length > 0 ? { non_authoritative_candidates: nonAuthCandidates } : {}),
      detail: nameAndAliasCollide
        ? `Query "${trimmed}" collides between exact display name (${nameCollapsed.roots.join(', ')}) and competing source-backed alias (${aliasCollapsed.roots.join(', ')}); neither automatically supersedes the other.`
        : `Query "${trimmed}" matches ${combinedRoots.length} distinct unlinked entities (${combinedRoots.join(', ')}); never merged automatically.`,
    };
  }

  // 3. Explicit documented historical name match (respecting authority & temporal scope)
  const allHistHits = (registry.byHistoricalName.get(key) ?? []).filter(
    (hit) => !opts?.kindFilter || registry.records.get(hit.canonical_id)?.kind === opts.kindFilter,
  );
  const eligibleHistByAuth = allHistHits.filter((hit) => isAuthorityEligible(hit.evidence.authority));
  const nonAuthHistHits = allHistHits.filter((hit) => !isAuthorityEligible(hit.evidence.authority));
  for (const hit of nonAuthHistHits) {
    nonAuthCandidates.push({
      canonical_id: hit.canonical_id,
      authority: hit.evidence.authority,
      match_basis: 'HISTORICAL_NAME',
      temporal_scope: hit.evidence.period,
    });
  }

  const eligibleHistHits = opts?.temporalRef
    ? eligibleHistByAuth.filter((hit) => isHistoricalPeriodApplicable(hit.evidence.period, opts.temporalRef!))
    : eligibleHistByAuth;

  if (eligibleHistHits.length > 0) {
    const collapsed = collapseLinked(eligibleHistHits.map((h) => h.canonical_id));
    if (collapsed.roots.length === 1 && !collapsed.hasAspectConflict) {
      return {
        query,
        status: 'RESOLVED',
        canonical_id: collapsed.roots[0]!,
        candidate_ids: collapsed.roots,
        match_basis: 'HISTORICAL_NAME',
        authority: eligibleHistHits[0]!.evidence.authority,
        temporal_scope: eligibleHistHits[0]!.evidence.period,
        evidence: eligibleHistHits[0]!.evidence,
        ...(nonAuthCandidates.length > 0 ? { non_authoritative_candidates: nonAuthCandidates } : {}),
        detail: `Resolved historical name "${trimmed}" (${eligibleHistHits[0]!.evidence.period}, ${eligibleHistHits[0]!.evidence.authority}) to ${collapsed.roots[0]!}.`,
      };
    }
    return {
      query,
      status: 'AMBIGUOUS',
      canonical_id: null,
      candidate_ids: collapsed.roots,
      match_basis: collapsed.hasAspectConflict ? 'CONFLICTING_ASPECT_LINK' : 'HOMONYM_AMBIGUITY',
      ...(nonAuthCandidates.length > 0 ? { non_authoritative_candidates: nonAuthCandidates } : {}),
      detail: `Historical name "${trimmed}" matches ${collapsed.roots.length} distinct entities (${collapsed.roots.join(', ')}).`,
    };
  }

  if (eligibleHistByAuth.length > 0 && opts?.temporalRef) {
    for (const hit of eligibleHistByAuth) {
      nonAuthCandidates.push({
        canonical_id: hit.canonical_id,
        authority: hit.evidence.authority,
        match_basis: 'HISTORICAL_NAME',
        temporal_scope: hit.evidence.period,
      });
    }
    return {
      query,
      status: 'UNRESOLVED',
      canonical_id: null,
      candidate_ids: [],
      match_basis: 'UNMATCHED',
      non_authoritative_candidates: nonAuthCandidates,
      detail: `Historical name "${trimmed}" is documented only for period(s) [${eligibleHistByAuth.map((h) => h.evidence.period).join(', ')}], outside requested temporal scope "${opts.temporalRef}".`,
    };
  }

  return {
    query,
    status: 'UNRESOLVED',
    canonical_id: null,
    candidate_ids: [],
    match_basis: 'UNMATCHED',
    ...(nonAuthCandidates.length > 0 ? { non_authoritative_candidates: nonAuthCandidates } : {}),
    detail: nonAuthCandidates.length > 0
      ? `No production-authoritative identity matches "${trimmed}" (${nonAuthCandidates.length} non-authoritative candidate(s) in remodeling/archived/provisional scope excluded).`
      : `No canonical ID, exact display name, explicit alias, or historical name matches "${trimmed}".`,
  };
}

/**
 * Check whether two entity IDs are explicitly documented multi-aspect dossiers of ONE entity.
 * - Requires unambiguous, production-authoritative source evidence by default (so remodeling,
 *   provisional, archived, or conflicting aspect links NEVER silently merge production entities
 *   or suppress verified production findings).
 * - Never returns true from shared filename stem or display-name similarity alone.
 */
export function areLinkedAspectDossiers(
  registry: EntityIdentityRegistry,
  aId: string,
  bId: string,
  opts?: { allowProposed?: boolean },
): boolean {
  if (aId === bId) return true;
  if (registry.conflictingAspectIds.has(aId) || registry.conflictingAspectIds.has(bId)) return false;
  const key = [aId, bId].sort(codeUnitCompare).join('|');
  if (registry.linkedAspectPairs.has(key)) return true;
  // Two unambiguous production-authoritative aspects linked to the same primary entity
  const aPrim = registry.aspectToPrimary.get(aId)?.primary_id;
  const bPrim = registry.aspectToPrimary.get(bId)?.primary_id;
  if (aPrim && bPrim && aPrim === bPrim) return true;
  // Proposed links may ONLY link remodeling-only entities when explicitly requested (NEVER merge production entities!)
  if (opts?.allowProposed && !registry.allConflictingAspectIds.has(aId) && !registry.allConflictingAspectIds.has(bId)) {
    const recA = registry.records.get(aId);
    const recB = registry.records.get(bId);
    if (recA?.source_side === 'remodeling' && recB?.source_side === 'remodeling') {
      return registry.proposedLinkedAspectPairs.has(key);
    }
  }
  return false;
}

/**
 * Section 13 — Dependency-Aware Reasoning & Transitive Inference Guard.
 * Explicitly separates DIRECT_SOURCE_EVIDENCE from DERIVED_IMPACT and rejects unsupported
 * transitive claims (control->ownership, alliance->command, precedence->causation, etc.).
 */
export type DerivedRelationClaimKind =
  | 'STRICT_TEMPORAL_PRECEDES'
  | 'TERRITORIAL_CONTAINMENT'
  | 'LEGAL_OWNERSHIP'
  | 'COMMAND_AUTHORITY'
  | 'INSTITUTIONAL_CONTROL'
  | 'TERRITORIAL_SOVEREIGNTY'
  | 'VERIFIED_CAUSATION';

export type PathEdgeSemantic =
  | 'STRICT_PRECEDES'
  | 'STRICT_CONTAINED_IN'
  | 'CONTROLS'
  | 'OWNS'
  | 'ALLIED_WITH'
  | 'COMMANDS'
  | 'MEMBER_OF'
  | 'INFLUENCES'
  | 'SOVEREIGN_OVER'
  | 'CUSTODY_OF'
  | 'MENTIONS';

export interface DerivedPathStep {
  from_id: string;
  to_id: string;
  semantic: PathEdgeSemantic;
  source_verified: boolean;
}

export interface TransitiveInferenceAssessment {
  allowed_as_verified: boolean;
  epistemic_layer: 'DIRECT_SOURCE_EVIDENCE' | 'DERIVED_IMPACT' | 'CANDIDATE_ONLY';
  rejection_code?:
    | 'NON_TRANSITIVE_CONTROL_OWNERSHIP'
    | 'NON_TRANSITIVE_ALLIANCE_COMMAND'
    | 'NON_TRANSITIVE_TEMPORAL_CAUSATION'
    | 'NON_TRANSITIVE_MEMBERSHIP_CONTROL'
    | 'NON_TRANSITIVE_INFLUENCE_SOVEREIGNTY'
    | 'NON_TRANSITIVE_CUSTODY_OWNERSHIP'
    | 'UNVERIFIED_HOP_IN_PATH'
    | 'DISCONNECTED_PATH'
    | 'UNSUPPORTED_TRANSITIVE_INFERENCE';
  reason: string;
}

/**
 * Evaluate whether a multi-hop path `A -> ... -> C` justifies a verified transitive conclusion
 * for `claimedRelation`. Applies transitivity ONLY where the specific relation is demonstrably
 * transitive under its source-defined semantics (`STRICT_TEMPORAL_PRECEDES` over verified
 * `STRICT_PRECEDES` hops, or `TERRITORIAL_CONTAINMENT` over verified `STRICT_CONTAINED_IN` hops).
 * All unsupported control, ownership, command, sovereignty, and causal inferences remain
 * `CANDIDATE_ONLY` and never generate canon relationships.
 */
export function evaluateDerivedPathInference(
  steps: readonly DerivedPathStep[],
  claimedRelation: DerivedRelationClaimKind,
): TransitiveInferenceAssessment {
  if (steps.length === 0) {
    return {
      allowed_as_verified: false,
      epistemic_layer: 'CANDIDATE_ONLY',
      rejection_code: 'DISCONNECTED_PATH',
      reason: 'Empty derivation path cannot justify a derived relationship.',
    };
  }
  for (let i = 0; i < steps.length - 1; i++) {
    if (steps[i]!.to_id !== steps[i + 1]!.from_id) {
      return {
        allowed_as_verified: false,
        epistemic_layer: 'CANDIDATE_ONLY',
        rejection_code: 'DISCONNECTED_PATH',
        reason: `Path is disconnected between hop ${i} (${steps[i]!.to_id}) and hop ${i + 1} (${steps[i + 1]!.from_id}).`,
      };
    }
  }
  if (!steps.every((s) => s.source_verified)) {
    return {
      allowed_as_verified: false,
      epistemic_layer: 'CANDIDATE_ONLY',
      rejection_code: 'UNVERIFIED_HOP_IN_PATH',
      reason: 'At least one hop in the path is candidate-only or unverified; derived conclusion remains CANDIDATE_ONLY.',
    };
  }

  // Single direct hop matching exact semantics is DIRECT_SOURCE_EVIDENCE
  if (steps.length === 1) {
    const s = steps[0]!.semantic;
    const directMap: Record<DerivedRelationClaimKind, PathEdgeSemantic | null> = {
      STRICT_TEMPORAL_PRECEDES: 'STRICT_PRECEDES',
      TERRITORIAL_CONTAINMENT: 'STRICT_CONTAINED_IN',
      LEGAL_OWNERSHIP: 'OWNS',
      COMMAND_AUTHORITY: 'COMMANDS',
      INSTITUTIONAL_CONTROL: 'CONTROLS',
      TERRITORIAL_SOVEREIGNTY: 'SOVEREIGN_OVER',
      VERIFIED_CAUSATION: null,
    };
    if (directMap[claimedRelation] === s) {
      return {
        allowed_as_verified: true,
        epistemic_layer: 'DIRECT_SOURCE_EVIDENCE',
        reason: `Direct verified source evidence directly states ${claimedRelation}.`,
      };
    }
  }

  const semantics = steps.map((s) => s.semantic);

  // Only demonstrably transitive relations may produce DERIVED_IMPACT across >= 2 hops
  if (claimedRelation === 'STRICT_TEMPORAL_PRECEDES' && semantics.every((s) => s === 'STRICT_PRECEDES')) {
    return {
      allowed_as_verified: true,
      epistemic_layer: 'DERIVED_IMPACT',
      reason: `Strict chronological precedence is transitive across ${steps.length} verified STRICT_PRECEDES hops (derived impact, distinct from direct citation).`,
    };
  }
  if (claimedRelation === 'TERRITORIAL_CONTAINMENT' && semantics.every((s) => s === 'STRICT_CONTAINED_IN')) {
    return {
      allowed_as_verified: true,
      epistemic_layer: 'DERIVED_IMPACT',
      reason: `Strict territorial containment is transitive across ${steps.length} verified STRICT_CONTAINED_IN hops (derived impact).`,
    };
  }

  // Explicit Section 13 forbidden non-transitive inferences:
  if (claimedRelation === 'LEGAL_OWNERSHIP' && semantics.includes('CUSTODY_OF')) {
    return {
      allowed_as_verified: false,
      epistemic_layer: 'CANDIDATE_ONLY',
      rejection_code: 'NON_TRANSITIVE_CUSTODY_OWNERSHIP',
      reason: 'Custody does not confer legal ownership; custody and ownership are distinct institutional relationships.',
    };
  }
  if (claimedRelation === 'LEGAL_OWNERSHIP' && semantics.includes('CONTROLS')) {
    return {
      allowed_as_verified: false,
      epistemic_layer: 'CANDIDATE_ONLY',
      rejection_code: 'NON_TRANSITIVE_CONTROL_OWNERSHIP',
      reason: 'A controlling B and B owning C does NOT prove A legally owns C; retain as CANDIDATE_ONLY.',
    };
  }
  if (claimedRelation === 'COMMAND_AUTHORITY' && semantics.includes('ALLIED_WITH')) {
    return {
      allowed_as_verified: false,
      epistemic_layer: 'CANDIDATE_ONLY',
      rejection_code: 'NON_TRANSITIVE_ALLIANCE_COMMAND',
      reason: 'Alliance does not confer command authority or subordination; retain as CANDIDATE_ONLY.',
    };
  }
  if (claimedRelation === 'VERIFIED_CAUSATION' && semantics.includes('STRICT_PRECEDES')) {
    return {
      allowed_as_verified: false,
      epistemic_layer: 'CANDIDATE_ONLY',
      rejection_code: 'NON_TRANSITIVE_TEMPORAL_CAUSATION',
      reason: 'Chronological precedence (A precedes B precedes C) does NOT prove causation (A caused C); retain as CANDIDATE_ONLY.',
    };
  }
  if (claimedRelation === 'INSTITUTIONAL_CONTROL' && semantics.includes('MEMBER_OF')) {
    return {
      allowed_as_verified: false,
      epistemic_layer: 'CANDIDATE_ONLY',
      rejection_code: 'NON_TRANSITIVE_MEMBERSHIP_CONTROL',
      reason: 'Organizational membership does not imply institutional control or command authority; retain as CANDIDATE_ONLY.',
    };
  }
  if (claimedRelation === 'TERRITORIAL_SOVEREIGNTY' && semantics.includes('INFLUENCES')) {
    return {
      allowed_as_verified: false,
      epistemic_layer: 'CANDIDATE_ONLY',
      rejection_code: 'NON_TRANSITIVE_INFLUENCE_SOVEREIGNTY',
      reason: 'Extraterritorial operational influence does not establish territorial sovereignty; retain as CANDIDATE_ONLY.',
    };
  }

  return {
    allowed_as_verified: false,
    epistemic_layer: 'CANDIDATE_ONLY',
    rejection_code: 'UNSUPPORTED_TRANSITIVE_INFERENCE',
    reason: `Transitive inference of ${claimedRelation} across [${semantics.join(' -> ')}] is not supported by source-defined transitivity rules; retain as CANDIDATE_ONLY.`,
  };
}

export interface AttributionEntityRef {
  id: string;
  name: string;
  kind?: string;
  source_side?: string;
  source_path?: string;
  evidence_line?: number | null;
  evidence_locator?: string;
  evidence_quote?: string;
  related_country_id?: string | null;
}

export interface RelationshipAttributionContext {
  /** Parsed JSON document when verifying a structured `.json` relationship against actual pointers. */
  jsonDoc?: unknown;
  /** Optional authority-aware entity identity registry for resolving explicit documented aliases. */
  registry?: EntityIdentityRegistry;
  /** Optional dossier-owned subject/agent names strictly belonging to `sourceEntity`'s own document. */
  sourceAffiliatedNames?: readonly string[];
  /** Optional dossier-owned subject/agent names strictly belonging to `targetEntity`'s own document. */
  targetAffiliatedNames?: readonly string[];
}

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function entityLookupTokens(
  ent: AttributionEntityRef,
  registry?: EntityIdentityRegistry,
  extraNames?: readonly string[],
): string[] {
  const out = new Set<string>();
  const add = (s: string | undefined) => {
    if (!s) return;
    const c = s.replace(/[–—]/g, '-').replace(/\s+/g, ' ').trim().toLowerCase();
    if (c.length >= 3) out.add(c);
  };
  add(ent.name);
  const noParen = ent.name.replace(/\([^)]*\)/g, '').trim();
  if (noParen) add(noParen);
  for (const m of ent.name.matchAll(/\(([^)]+)\)/g)) add(m[1]!);
  const tail = ent.id.split(':').pop()?.replace(/^evt-(?:foundation-)?/, '') ?? '';
  if (tail.length >= 3) {
    add(tail);
    add(tail.replace(/-/g, ' '));
  }
  if (registry) {
    const rec = registry.records.get(ent.id);
    if (rec) {
      for (const al of rec.explicit_aliases) {
        if (al.authority === 'PRODUCTION_AUTHORITATIVE') add(al.alias);
      }
    }
  }
  if (extraNames) {
    for (const n of extraNames) add(n);
  }
  return [...out];
}

function textMentionsEntity(
  text: string,
  ent: AttributionEntityRef,
  registry?: EntityIdentityRegistry,
  extraNames?: readonly string[],
): boolean {
  const norm = text.replace(/[–—]/g, '-').replace(/\s+/g, ' ').toLowerCase();
  if (!norm) return false;
  for (const tok of entityLookupTokens(ent, registry, extraNames)) {
    const re = new RegExp(`(?<![a-z0-9])${escapeRegExp(tok)}(?![a-z0-9])`, 'i');
    if (re.test(norm)) return true;
  }
  // Allow full multi-word significant name match when >= 2 significant words ALL appear in text,
  // or when a multi-word entity name has a single distinctive proper-noun token (>= 6 chars) paired with generic descriptors (e.g. "Nytherion Abyss" -> "Nytherion").
  const stop = new Set(['the', 'and', 'for', 'with', 'from', 'into', 'that', 'this', 'doctrine', 'model', 'crisis', 'event', 'abyss']);
  const words = ent.name
    .replace(/[–—]/g, ' ')
    .replace(/[^A-Za-z0-9\s]/g, ' ')
    .toLowerCase()
    .split(/\s+/)
    .filter((w) => w.length >= 4 && !stop.has(w));
  if (words.length >= 2 && words.every((w) => new RegExp(`(?<![a-z0-9])${escapeRegExp(w)}(?![a-z0-9])`, 'i').test(norm))) {
    return true;
  }
  if (words.length === 1 && words[0]!.length >= 6 && ent.name.trim().split(/\s+/).length >= 2) {
    if (new RegExp(`(?<![a-z0-9])${escapeRegExp(words[0]!)}(?![a-z0-9])`, 'i').test(norm)) {
      return true;
    }
  }
  return false;
}

function entitySlugTail(ent: AttributionEntityRef): string {
  return (ent.id.split(':').pop() ?? '').toLowerCase();
}

function bilateralDossierSlugs(sourcePath: string): [string, string] | null {
  const stem = sourcePath.split('/').pop()?.replace(/\.md$/i, '').toLowerCase() ?? '';
  const m = /^([a-z0-9-]+)-vs-([a-z0-9-]+)$/.exec(stem);
  return m ? [m[1]!, m[2]!] : null;
}

function verifyStructuredJsonRelationship(
  rel: Pick<NarrativeRelationship, 'type' | 'verification' | 'causal_class' | 'source_path' | 'evidence_line' | 'evidence_quote' | 'rationale'>,
  sourceEntity: AttributionEntityRef,
  targetEntity: AttributionEntityRef,
  ctx?: RelationshipAttributionContext,
): { valid: boolean; violation_reason?: string } {
  if (rel.evidence_line !== null && rel.evidence_line !== undefined) {
    return {
      valid: false,
      violation_reason: `Structured JSON relationship ${rel.type} must cite a JSON pointer rather than prose line ${rel.evidence_line}.`,
    };
  }
  const quote = rel.evidence_quote?.trim() ?? '';
  if (!quote) {
    return { valid: false, violation_reason: `Structured JSON relationship ${rel.type} has an empty evidence quote.` };
  }

  // 1. Chronological PRECEDES / FOLLOWS in dataset timeline
  if (rel.type === 'PRECEDES' || rel.type === 'FOLLOWS') {
    if (rel.causal_class !== 'CHRONOLOGICAL') {
      return { valid: false, violation_reason: `Structured ${rel.type} must have causal_class CHRONOLOGICAL.` };
    }
    const parts = quote.split(';').map((s) => s.trim()).filter(Boolean);
    if (parts.length >= 2) {
      const left = parts[0]!;
      const right = parts[1]!;
      const srcInLeft = textMentionsEntity(left, sourceEntity, ctx?.registry);
      const tgtInRight = textMentionsEntity(right, targetEntity, ctx?.registry);
      if (!srcInLeft || !tgtInRight) {
        const reversed = textMentionsEntity(right, sourceEntity, ctx?.registry) && textMentionsEntity(left, targetEntity, ctx?.registry);
        return {
          valid: false,
          violation_reason: reversed
            ? `Structured ${rel.type} quote reverses endpoint order relative to ${sourceEntity.name} -> ${targetEntity.name}.`
            : `Structured ${rel.type} quote does not attribute both ${sourceEntity.name} and ${targetEntity.name} in chronological order.`,
        };
      }
      const leftBac = /\b(\d{1,5})\s*BAC\b/i.exec(left);
      const rightBac = /\b(\d{1,5})\s*BAC\b/i.exec(right);
      if (leftBac && rightBac) {
        const yLeft = Number(leftBac[1]);
        const yRight = Number(rightBac[1]);
        // BAC counts down toward Year 0: higher BAC is earlier
        if (rel.type === 'PRECEDES' && yLeft < yRight) {
          return {
            valid: false,
            violation_reason: `Structured PRECEDES quote states ${yLeft} BAC before ${yRight} BAC, which is chronologically reversed in BAC countdown.`,
          };
        }
        if (rel.type === 'FOLLOWS' && yLeft > yRight) {
          return {
            valid: false,
            violation_reason: `Structured FOLLOWS quote states ${yLeft} BAC after ${yRight} BAC, which is chronologically reversed in BAC countdown.`,
          };
        }
      }
      return { valid: true };
    }
    return {
      valid: false,
      violation_reason: `Structured ${rel.type} quote lacks explicit two-clause chronological comparison between ${sourceEntity.name} and ${targetEntity.name}.`,
    };
  }

  // Extract JSON pointer from quote (`countries[Name] ...`, `historical_foundations.ordered_core[Name].bac: ...`, or `<pointer> = ...`)
  const bracketPtr = /^([A-Za-z_][A-Za-z0-9_.]*\[[^\]]+\](?:\.[A-Za-z0-9_.*\[\]-]+)*)/.exec(quote);
  const colonPtr = /^([A-Za-z_][A-Za-z0-9_.*\[\]-]+(?:\.[A-Za-z0-9_.*\[\]-]+)+)\s*(?::|=)/.exec(quote);
  const slashPtr = /^(\/[^\s:=]+)/.exec(quote);
  const pointer = bracketPtr?.[1] ?? colonPtr?.[1] ?? slashPtr?.[1] ?? '';
  if (!pointer) {
    return {
      valid: false,
      violation_reason: `Verified structured JSON ${rel.type} relationship lacks an explicit JSON pointer in its quote.`,
    };
  }

  let resolvedNode: unknown = undefined;
  if (ctx && 'jsonDoc' in ctx && ctx.jsonDoc !== undefined) {
    const res = resolveJsonPointer(ctx.jsonDoc, pointer);
    if (!res.found) {
      return {
        valid: false,
        violation_reason: `Structured JSON ${rel.type} pointer "${pointer}" failed to resolve in ${rel.source_path}: ${res.reason}.`,
      };
    }
    resolvedNode = res.value;
  }

  // 2. Structured LOCATED_IN (country record belonging to planetary dataset)
  if (rel.type === 'LOCATED_IN') {
    const selectorMatch = /^(?:countries|countries_14|countries_5)\[([^\]]+)\]/.exec(pointer);
    if (!selectorMatch) {
      return {
        valid: false,
        violation_reason: `Structured JSON LOCATED_IN requires a country/location record pointer (got "${pointer}").`,
      };
    }
    const selector = selectorMatch[1]!.trim();
    const srcMatchesSelector = textMentionsEntity(selector, sourceEntity, ctx?.registry);
    const tgtIsWorld = targetEntity.kind === 'world' || targetEntity.id.startsWith('nar:world:');
    const quoteStatesDatasetContainment = /\b(?:planetary\s+dataset|record\s+of|located\s+in|part\s+of)\b/i.test(quote);
    if (!srcMatchesSelector || !tgtIsWorld || !quoteStatesDatasetContainment) {
      return {
        valid: false,
        violation_reason: `Structured JSON LOCATED_IN pointer "${pointer}" does not prove ${sourceEntity.name} is located in ${targetEntity.name}.`,
      };
    }
    if (resolvedNode && typeof resolvedNode === 'object' && !Array.isArray(resolvedNode)) {
      const recName = (resolvedNode as Record<string, unknown>).name;
      if (typeof recName === 'string' && !textMentionsEntity(recName, sourceEntity, ctx?.registry)) {
        return {
          valid: false,
          violation_reason: `Structured JSON LOCATED_IN record name "${recName}" does not match source entity ${sourceEntity.name}.`,
        };
      }
    }
    return { valid: true };
  }

  // 3. Structured PARTICIPATES_IN (nation/entity participating in a dataset timeline event)
  if (rel.type === 'PARTICIPATES_IN') {
    const srcBound = textMentionsEntity(pointer, sourceEntity, ctx?.registry)
      || textMentionsEntity(quote, sourceEntity, ctx?.registry);
    const tgtBound = (targetEntity.evidence_locator && targetEntity.evidence_locator === pointer)
      || textMentionsEntity(quote, targetEntity, ctx?.registry);
    const tgtIsEventLike = !targetEntity.kind || ['historical_event', 'conflict', 'treaty'].includes(targetEntity.kind);
    const srcNotEventOverNation = !(targetEntity.kind === 'nation' && sourceEntity.kind && ['historical_event', 'conflict', 'treaty'].includes(sourceEntity.kind));
    if (!srcBound || !tgtBound || !tgtIsEventLike || !srcNotEventOverNation) {
      return {
        valid: false,
        violation_reason: `Structured JSON PARTICIPATES_IN pointer "${pointer}" does not prove ${sourceEntity.name} participates in ${targetEntity.name}.`,
      };
    }
    return { valid: true };
  }

  // 4. Any other relationship type backed by structured JSON must bind BOTH endpoints and express compatible semantics
  const srcBound = textMentionsEntity(quote, sourceEntity, ctx?.registry);
  const tgtBound = textMentionsEntity(quote, targetEntity, ctx?.registry);
  if (!srcBound || !tgtBound) {
    return {
      valid: false,
      violation_reason: `Structured JSON ${rel.type} pointer "${pointer}" does not bind both ${sourceEntity.name} and ${targetEntity.name}; retain as CANDIDATE_HYPOTHESIS.`,
    };
  }
  return {
    valid: false,
    violation_reason: `Structured JSON pointer "${pointer}" lacks verified semantic proof for ${rel.type} between ${sourceEntity.name} and ${targetEntity.name}; retain as CANDIDATE_HYPOTHESIS.`,
  };
}

function negatesRelation(quote: string, verbPattern: string): boolean {
  const re = new RegExp(
    `\\b(?:does\\s+not|do\\s+not|did\\s+not|is\\s+not|are\\s+not|was\\s+not|were\\s+not|never|no|not)\\s+(?:\\w+\\s+){0,3}(?:${verbPattern})\\b`,
    'i',
  );
  return re.test(quote);
}

/**
 * Verify that a non-candidate relationship's evidence actually supports:
 *  1. The specific relationship type (bare name co-occurrence is NEVER proof of ownership, control,
 *     membership, jurisdiction, command, constraint, derivation, conflict, or supersession),
 *  2. BOTH endpoint identities (never accepting a quote/path relevant to only one endpoint),
 *  3. The declared direction (`source -> target`, rejecting reversed evidence), and
 *  4. Actual JSON pointer & semantics for structured `.json` relationships.
 *
 * Preserves legitimate document-level provenance (`APPEARS_IN`, `PROPOSES_CHANGE_TO`, inline
 * extracted `motivation`/`constraint` concepts, and explicit bilateral `*-vs-*` dossiers) while
 * rejecting unsupported verified links so they remain `CANDIDATE_HYPOTHESIS`.
 */
export function verifyRelationshipAttribution(
  rel: Pick<NarrativeRelationship, 'type' | 'verification' | 'causal_class' | 'source_side' | 'source_path' | 'evidence_line' | 'evidence_quote' | 'rationale'>,
  sourceEntity: AttributionEntityRef | null | undefined,
  targetEntity: AttributionEntityRef | null | undefined,
  ctx?: RelationshipAttributionContext,
): { valid: boolean; violation_reason?: string } {
  if (rel.verification === 'CANDIDATE_HYPOTHESIS') return { valid: true };
  if (!sourceEntity || !targetEntity) {
    return {
      valid: false,
      violation_reason: `Verified relationship ${rel.type} cannot verify attribution without both resolved source and target entities.`,
    };
  }
  const quote = rel.evidence_quote?.trim() ?? '';
  if (!quote) {
    return { valid: false, violation_reason: `Verified relationship ${rel.type} has an empty evidence quote.` };
  }
  // Reject explicit transitive-inference rationale on any verified non-temporal relationship
  if (/\b(?:transitively\s+inferred|inferred\s+via\s+transitive|transitive\s+reachability)\b/i.test(rel.rationale)) {
    return {
      valid: false,
      violation_reason: `Verified ${rel.type} relationship cannot rely on unsupported transitive reachability; retain as CANDIDATE_HYPOTHESIS.`,
    };
  }

  // Structured JSON relationships are verified strictly by pointer and relationship semantics
  if (rel.source_path.endsWith('.json')) {
    return verifyStructuredJsonRelationship(rel, sourceEntity, targetEntity, ctx);
  }

  const reg = ctx?.registry;
  const srcNames = ctx?.sourceAffiliatedNames;
  const tgtNames = ctx?.targetAffiliatedNames;
  const srcIn = (t: string) => textMentionsEntity(t, sourceEntity, reg, srcNames);
  const tgtIn = (t: string) => textMentionsEntity(t, targetEntity, reg, tgtNames);
  const bilateral = bilateralDossierSlugs(rel.source_path);
  const isBilateralSubject = (ent: AttributionEntityRef): boolean =>
    bilateral !== null && (bilateral[0] === entitySlugTail(ent) || bilateral[1] === entitySlugTail(ent));
  const hasBilateralPronoun = /\b(?:both\s+states|two\s+states|their|them|these\s+neighbors|each\s+other)\b/i.test(quote);

  // 1. Document-provenance appearance: source entity named in target series document
  if (rel.type === 'APPEARS_IN') {
    const tgtIsCitedDoc = targetEntity.source_path === rel.source_path || tgtIn(quote);
    if (!tgtIsCitedDoc || !srcIn(quote)) {
      return {
        valid: false,
        violation_reason: `Verified APPEARS_IN requires ${sourceEntity.name} to appear in the cited passage of ${targetEntity.name}'s document.`,
      };
    }
    return { valid: true };
  }

  // 2. Remodeling proposal targeting an existing document/arc
  if (rel.type === 'PROPOSES_CHANGE_TO') {
    const isRemod = rel.source_side === 'remodeling' || sourceEntity.source_side === 'remodeling';
    const srcIsCitedDoc = sourceEntity.source_path === rel.source_path || srcIn(quote);
    if (!isRemod || !srcIsCitedDoc || !tgtIn(quote)) {
      return {
        valid: false,
        violation_reason: `Verified PROPOSES_CHANGE_TO requires a remodeling document (${sourceEntity.name}) explicitly referencing target ${targetEntity.name}.`,
      };
    }
    return { valid: true };
  }

  // 3. Thematic link requires BOTH endpoints explicitly mentioned in the cited passage
  if (rel.type === 'THEMATICALLY_RELATED') {
    if (!srcIn(quote) || !tgtIn(quote)) {
      return {
        valid: false,
        violation_reason: `Verified THEMATICALLY_RELATED requires both ${sourceEntity.name} and ${targetEntity.name} in the cited quote.`,
      };
    }
    return { valid: true };
  }

  // 4. DEFINES: source defines target
  if (rel.type === 'DEFINES') {
    if (negatesRelation(quote, 'defines?|defined|establishes?|established|charters?|chartered|codifies?|institutes?')) {
      return { valid: false, violation_reason: `Cited quote negates or disclaims a DEFINES relationship.` };
    }
    const activeDef = /\b(?:defines?|establishes?|charters?|codifies?|institutes?)\b/i.exec(quote);
    const passiveDef = /\b(?:is\s+the\s+(?:doctrine|charter|framework|principle|law|mandate)|defined\s+(?:by|as)|established\s+by|chartered\s+by)\b/i.exec(quote);
    if (!activeDef && !passiveDef) {
      return {
        valid: false,
        violation_reason: `Cited quote lacks explicit definitional semantics for ${sourceEntity.name} DEFINES ${targetEntity.name}.`,
      };
    }
    if (!srcIn(quote) || !tgtIn(quote)) {
      return {
        valid: false,
        violation_reason: `Verified DEFINES requires both definer (${sourceEntity.name}) and defined concept (${targetEntity.name}) in the cited quote.`,
      };
    }
    if (activeDef && activeDef.index !== undefined) {
      const left = quote.slice(0, activeDef.index);
      const right = quote.slice(activeDef.index + activeDef[0].length);
      if (srcIn(right) && tgtIn(left) && !(srcIn(left) && tgtIn(right))) {
        return {
          valid: false,
          violation_reason: `Cited DEFINES quote reverses direction (${targetEntity.name} -> ${sourceEntity.name}).`,
        };
      }
    } else if (passiveDef && passiveDef.index !== undefined) {
      const left = quote.slice(0, passiveDef.index);
      const right = quote.slice(passiveDef.index + passiveDef[0].length);
      if (srcIn(left) && tgtIn(right) && !(tgtIn(left) && srcIn(right))) {
        return {
          valid: false,
          violation_reason: `Cited passive DEFINES quote reverses direction (${targetEntity.name} -> ${sourceEntity.name}).`,
        };
      }
    }
    return { valid: true };
  }

  // 5. DERIVED_FROM: source emerged/derived from target
  if (rel.type === 'DERIVED_FROM') {
    if (negatesRelation(quote, 'derived|emerged|originated|descended|evolved|grew|born')) {
      return { valid: false, violation_reason: `Cited quote negates DERIVED_FROM.` };
    }
    const deriveRe = /\b(?:derived\s+from|emerged\s+from|originated\s+(?:from|in)|descended\s+from|evolved\s+from|grew\s+out\s+of|born\s+(?:from|of))\b/i;
    const m = deriveRe.exec(quote);
    if (!m || m.index === undefined) {
      return {
        valid: false,
        violation_reason: `Cited quote lacks explicit derivation semantics for ${sourceEntity.name} DERIVED_FROM ${targetEntity.name}.`,
      };
    }
    const left = quote.slice(0, m.index);
    const right = quote.slice(m.index + m[0].length);
    const srcLeft = srcIn(left) || (isBilateralSubject(sourceEntity) && /\b(?:both\s+states|two\s+states|they)\b/i.test(left));
    const tgtRight = tgtIn(right);
    if (srcLeft && tgtRight) return { valid: true };
    if (tgtIn(left) && srcIn(right)) {
      return {
        valid: false,
        violation_reason: `Cited DERIVED_FROM quote reverses direction (${targetEntity.name} derived from ${sourceEntity.name}).`,
      };
    }
    return {
      valid: false,
      violation_reason: `Cited DERIVED_FROM quote does not ground both derived entity (${sourceEntity.name}) and origin (${targetEntity.name}).`,
    };
  }

  // 6. MOTIVATED_BY: source is motivated by target
  if (rel.type === 'MOTIVATED_BY') {
    // Legitimate extracted inline motivation concept from the exact same passage/row (e.g. bilateral framing table)
    const srcCountryId = sourceEntity.related_country_id
      ?? (sourceEntity.id.startsWith('nar:nation:') ? `country:${sourceEntity.id.slice('nar:nation:'.length)}` : null);
    if (
      targetEntity.kind === 'motivation'
      && targetEntity.source_path === rel.source_path
      && rel.evidence_line !== null
      && targetEntity.evidence_line === rel.evidence_line
      && (srcIn(quote) || (Boolean(targetEntity.related_country_id) && targetEntity.related_country_id === srcCountryId))
    ) {
      return { valid: true };
    }
    if (negatesRelation(quote, 'motivated|driven|inspired|compelled|motivates?|drives?|inspires?')) {
      return { valid: false, violation_reason: `Cited quote negates MOTIVATED_BY.` };
    }
    const passiveMot = /\b(?:motivated\s+by|driven\s+by|inspired\s+by|compelled\s+by)\b/i.exec(quote);
    const activeMot = !passiveMot ? /\b(?:motivates?|drives?|inspires?)\b/i.exec(quote) : null;
    const m = passiveMot ?? activeMot;
    if (!m || m.index === undefined) {
      return { valid: false, violation_reason: `Cited quote lacks explicit motivation semantics for ${sourceEntity.name} MOTIVATED_BY ${targetEntity.name}.` };
    }
    const left = quote.slice(0, m.index);
    const right = quote.slice(m.index + m[0].length);
    const actorClause = passiveMot ? left : right;
    const motiveClause = passiveMot ? right : left;
    if (srcIn(actorClause) && tgtIn(motiveClause)) return { valid: true };
    if (tgtIn(actorClause) && srcIn(motiveClause)) {
      return { valid: false, violation_reason: `Cited MOTIVATED_BY quote reverses direction (${targetEntity.name} -> ${sourceEntity.name}).` };
    }
    return { valid: false, violation_reason: `Cited MOTIVATED_BY quote does not attribute both ${sourceEntity.name} and ${targetEntity.name}.` };
  }

  // 7. CONSTRAINED_BY: source is constrained/governed/bound by target
  if (rel.type === 'CONSTRAINED_BY') {
    // Legitimate extracted inline constraint concept from the exact same passage
    if (
      targetEntity.kind === 'constraint'
      && targetEntity.source_path === rel.source_path
      && rel.evidence_line !== null
      && targetEntity.evidence_line === rel.evidence_line
      && (srcIn(quote) || isBilateralSubject(sourceEntity))
    ) {
      return { valid: true };
    }
    if (negatesRelation(quote, 'constrained|constrains?|bound|binds?|governed|governs?|subject|regulated|regulates?|limited|limits?|restricted|restricts?|owned|owns?|controlled|controls?|commanded|commands?|subordinate')) {
      return { valid: false, violation_reason: `Cited quote negates CONSTRAINED_BY.` };
    }
    const passiveCon = /\b(?:constrained\s+by|bound\s+by|governed\s+by|subject\s+to|regulated\s+by|limited\s+by|restricted\s+by)\b/i.exec(quote);
    const activeCon = !passiveCon ? /\b(?:constrains?|binds?|governs?|regulates?|limits?|restricts?)\b/i.exec(quote) : null;
    const m = passiveCon ?? activeCon;
    if (!m || m.index === undefined) {
      return { valid: false, violation_reason: `Cited quote lacks explicit constraint/governance semantics for ${sourceEntity.name} CONSTRAINED_BY ${targetEntity.name}.` };
    }
    const left = quote.slice(0, m.index);
    const right = quote.slice(m.index + m[0].length);
    const constrainedClause = passiveCon ? left : right;
    const constraintClause = passiveCon ? right : left;
    if (srcIn(constrainedClause) && tgtIn(constraintClause)) return { valid: true };
    if (tgtIn(constrainedClause) && srcIn(constraintClause)) {
      return { valid: false, violation_reason: `Cited CONSTRAINED_BY quote reverses direction (${targetEntity.name} constrained by ${sourceEntity.name}).` };
    }
    return { valid: false, violation_reason: `Cited CONSTRAINED_BY quote does not attribute both ${sourceEntity.name} and ${targetEntity.name}.` };
  }

  // 8. CONFLICTS_WITH: conflict/adversarial/war/threat relation between source and target
  if (rel.type === 'CONFLICTS_WITH') {
    if (negatesRelation(quote, 'conflict|conflicts|in\\s+conflict|hostil\\w*|adversar\\w*|war|threats?|opposes?|opposed|rivalry|rival|at\\s+odds')) {
      return { valid: false, violation_reason: `Cited quote negates CONFLICTS_WITH.` };
    }
    const conflictRe = /\b(?:war|conflict|conflicts?\s+with|opposes?|opposed|adversar\w*|hostil\w*|threats?|dangerous|rivalry|rival|contest|clashed|fought|at\s+odds|disagreements?)\b/i;
    if (!conflictRe.test(quote)) {
      return { valid: false, violation_reason: `Cited quote lacks explicit conflict semantics for ${sourceEntity.name} CONFLICTS_WITH ${targetEntity.name}.` };
    }
    const srcDirect = srcIn(quote);
    const tgtDirect = tgtIn(quote);
    if (srcDirect && tgtDirect) return { valid: true };
    // Bilateral `*-vs-*` dossier naming BOTH endpoints directly in its scope (e.g. War of Conscience in reltronland-vs-depcutland.md)
    if (isBilateralSubject(sourceEntity) && isBilateralSubject(targetEntity)) return { valid: true };
    // Bilateral `*-vs-*` dossier where one endpoint is in the quote and the other is a dossier subject referenced anaphorically ("Their disagreements... Henchoway-linked threats")
    if (hasBilateralPronoun && ((srcDirect && isBilateralSubject(targetEntity)) || (tgtDirect && isBilateralSubject(sourceEntity)))) {
      return { valid: true };
    }
    return {
      valid: false,
      violation_reason: `Verified CONFLICTS_WITH requires evidence grounding both ${sourceEntity.name} and ${targetEntity.name} (single-endpoint quote rejected).`,
    };
  }

  // 9. LOCATED_IN (prose): source is located/situated/based in target
  if (rel.type === 'LOCATED_IN') {
    if (negatesRelation(quote, 'located|situated|lies|based|headquartered|within|inside|part\\s+of')) {
      return { valid: false, violation_reason: `Cited quote negates LOCATED_IN.` };
    }
    const locRe = /\b(?:located\s+in|situated\s+in|lies\s+in|based\s+in|headquartered\s+in|within|inside|capital\s+of|province\s+of|district\s+of|part\s+of)\b/i;
    const m = locRe.exec(quote);
    if (!m || m.index === undefined) {
      return { valid: false, violation_reason: `Cited quote lacks explicit location/containment semantics for ${sourceEntity.name} LOCATED_IN ${targetEntity.name}.` };
    }
    const left = quote.slice(0, m.index);
    const right = quote.slice(m.index + m[0].length);
    if (srcIn(left) && tgtIn(right)) return { valid: true };
    if (tgtIn(left) && srcIn(right)) {
      return { valid: false, violation_reason: `Cited LOCATED_IN quote reverses containment direction (${targetEntity.name} located in ${sourceEntity.name}).` };
    }
    return { valid: false, violation_reason: `Cited LOCATED_IN quote does not attribute both ${sourceEntity.name} and ${targetEntity.name}.` };
  }

  // 10. PARTICIPATES_IN (prose): source participates in target
  if (rel.type === 'PARTICIPATES_IN') {
    if (negatesRelation(quote, 'participat\\w*|signed|ratified|fought|joined|member|party|signatory|attended|took\\s+part|engaged')) {
      return { valid: false, violation_reason: `Cited quote negates PARTICIPATES_IN.` };
    }
    const partRe = /\b(?:participat\w*\s+in|signed|ratified|fought\s+in|joined|member\s+of|party\s+to|signatory\s+(?:to|of)|attended|took\s+part\s+in|engaged\s+in)\b/i;
    const m = partRe.exec(quote);
    if (!m || m.index === undefined) {
      return { valid: false, violation_reason: `Cited quote lacks explicit participation semantics for ${sourceEntity.name} PARTICIPATES_IN ${targetEntity.name}.` };
    }
    const left = quote.slice(0, m.index);
    const right = quote.slice(m.index + m[0].length);
    if (srcIn(left) && tgtIn(right)) return { valid: true };
    if (tgtIn(left) && srcIn(right)) {
      return { valid: false, violation_reason: `Cited PARTICIPATES_IN quote reverses direction (${targetEntity.name} participates in ${sourceEntity.name}).` };
    }
    return { valid: false, violation_reason: `Cited PARTICIPATES_IN quote does not attribute both ${sourceEntity.name} and ${targetEntity.name}.` };
  }

  // 11. SUPERSEDES: source supersedes/replaces target
  if (rel.type === 'SUPERSEDES') {
    if (negatesRelation(quote, 'supersedes?|superseded|replaces?|replaced|succeeded|reformed')) {
      return { valid: false, violation_reason: `Cited quote negates SUPERSEDES.` };
    }
    const passiveSup = /\b(?:superseded\s+by|replaced\s+by|succeeded\s+by)\b/i.exec(quote);
    const activeSup = !passiveSup ? /\b(?:supersedes?|replaces?|succeeded|reformed\s+into)\b/i.exec(quote) : null;
    const m = passiveSup ?? activeSup;
    if (!m || m.index === undefined) {
      return { valid: false, violation_reason: `Cited quote lacks explicit supersession semantics for ${sourceEntity.name} SUPERSEDES ${targetEntity.name}.` };
    }
    const left = quote.slice(0, m.index);
    const right = quote.slice(m.index + m[0].length);
    const newerClause = passiveSup ? right : left;
    const olderClause = passiveSup ? left : right;
    if (srcIn(newerClause) && tgtIn(olderClause)) return { valid: true };
    if (tgtIn(newerClause) && srcIn(olderClause)) {
      return { valid: false, violation_reason: `Cited SUPERSEDES quote reverses direction (${targetEntity.name} supersedes ${sourceEntity.name}).` };
    }
    return { valid: false, violation_reason: `Cited SUPERSEDES quote does not attribute both ${sourceEntity.name} and ${targetEntity.name}.` };
  }

  // 12. PRECEDES / FOLLOWS (prose): strictly chronological ordering with direction check
  if (rel.type === 'PRECEDES' || rel.type === 'FOLLOWS') {
    if (rel.causal_class !== 'CHRONOLOGICAL') {
      return { valid: false, violation_reason: `Verified ${rel.type} must remain CHRONOLOGICAL.` };
    }
    const precRe = /\b(?:preceded|occurred\s+before|came\s+before|predated|earlier\s+than|before)\b/i.exec(quote);
    const follRe = !precRe ? /\b(?:followed|occurred\s+after|came\s+after|later\s+than|after)\b/i.exec(quote) : null;
    const m = precRe ?? follRe;
    if (!m || m.index === undefined) {
      return { valid: false, violation_reason: `Cited prose ${rel.type} quote lacks explicit chronological ordering semantics.` };
    }
    const left = quote.slice(0, m.index);
    const right = quote.slice(m.index + m[0].length);
    const expectLeftSource = (rel.type === 'PRECEDES' && Boolean(precRe)) || (rel.type === 'FOLLOWS' && Boolean(follRe));
    const srcClause = expectLeftSource ? left : right;
    const tgtClause = expectLeftSource ? right : left;
    if (srcIn(srcClause) && tgtIn(tgtClause)) return { valid: true };
    if (tgtIn(srcClause) && srcIn(tgtClause)) {
      return { valid: false, violation_reason: `Cited ${rel.type} quote reverses chronological direction relative to ${sourceEntity.name} -> ${targetEntity.name}.` };
    }
    return { valid: false, violation_reason: `Cited ${rel.type} quote does not attribute both ${sourceEntity.name} and ${targetEntity.name}.` };
  }

  // 13. MENTIONS / fallback: reject unverified promotion of bare mentions or unsupported types
  return {
    valid: false,
    violation_reason: `Verified ${rel.type} lacks sufficient deterministic semantic attribution for ${sourceEntity.name} -> ${targetEntity.name}; retain as CANDIDATE_HYPOTHESIS.`,
  };
}
