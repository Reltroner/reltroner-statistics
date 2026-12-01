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
import { codeUnitCompare } from '../canonical.ts';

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
}

export interface ExplicitAliasEvidence {
  alias: string;
  scope: string;
  source_side: 'production' | 'remodeling';
  path: string;
  line: number | null;
  quote: string;
}

export interface HistoricalNameEvidence {
  name: string;
  period: string;
  source_side: 'production' | 'remodeling';
  path: string;
  line: number | null;
  quote: string;
}

export interface AspectDossierLink {
  aspect_entity_id: string;
  aspect_path: string;
  aspect_role: string;
  source_side: 'production' | 'remodeling';
  evidence_path: string;
  evidence_line: number | null;
  evidence_quote: string;
}

export interface EntityIdentityRecord {
  canonical_id: string;
  kind: string;
  display_name: string;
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
    | 'UNMATCHED';
  evidence?: ExplicitAliasEvidence | HistoricalNameEvidence | AspectDossierLink;
  detail: string;
}

export interface EntityIdentityRegistry {
  records: Map<string, EntityIdentityRecord>;
  /** Exact normalized display name -> canonical IDs sharing that exact name (size > 1 => homonym / distinct entities). */
  byDisplayName: Map<string, string[]>;
  /** Explicit documented alias -> records + provenance. */
  byExplicitAlias: Map<string, Array<{ canonical_id: string; evidence: ExplicitAliasEvidence }>>;
  /** Explicit documented historical name -> records + provenance. */
  byHistoricalName: Map<string, Array<{ canonical_id: string; evidence: HistoricalNameEvidence }>>;
  /** Aspect entity ID -> primary canonical entity ID (ONLY when explicitly documented in source). */
  aspectToPrimary: Map<string, { primary_id: string; link: AspectDossierLink }>;
  /** Pairs of entity IDs explicitly linked as multi-aspect dossiers of one entity (`a|b` sorted). */
  linkedAspectPairs: Set<string>;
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
  path: string;
  line: number | null;
  quote: string;
  predecessor_entity_id?: string;
  successor_entity_id?: string;
}

/**
 * Build a deterministic, source-grounded Entity Identity Registry over existing graph entities
 * and extracted identity facts. Never merges entities by display-name similarity or shared
 * filename stem alone.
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
  const aspectToPrimary = new Map<string, { primary_id: string; link: AspectDossierLink }>();
  const linkedAspectPairs = new Set<string>();

  const ensureRecord = (id: string, kind: string, displayName: string, sourcePath?: string): EntityIdentityRecord => {
    let rec = records.get(id);
    if (!rec) {
      rec = {
        canonical_id: id,
        kind,
        display_name: displayName,
        source_paths: sourcePath ? [sourcePath] : [],
        explicit_aliases: [],
        historical_names: [],
        titles_and_offices: [],
        predecessors: [],
        successors: [],
        aspect_dossiers: [],
        has_undisclosed_identity_or_lineage: false,
      };
      records.set(id, rec);
    } else if (sourcePath && !rec.source_paths.includes(sourcePath)) {
      rec.source_paths.push(sourcePath);
      rec.source_paths.sort(codeUnitCompare);
    }
    return rec;
  };

  // Seed from existing NarrativeEntity graph (reusing existing IDs without migration)
  const sortedEntities = [...input.entities].sort((a, b) => codeUnitCompare(a.id, b.id));
  for (const e of sortedEntities) {
    ensureRecord(e.id, e.kind, e.name, e.source_path);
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
        ensureRecord(se.id, 'country', se.name, se.source_document ?? undefined);
      }
    }
  }

  // Incorporate extracted explicit aliases, historical names, titles, lineages, and multi-aspect links
  const sortedFacts = [...(input.identityFacts ?? [])].sort((a, b) =>
    codeUnitCompare(`${a.entity_id}|${a.predicate}|${a.path}|${a.line ?? 0}|${a.quote}`, `${b.entity_id}|${b.predicate}|${b.path}|${b.line ?? 0}|${b.quote}`),
  );
  for (const f of sortedFacts) {
    // Map `country:foo` to `nar:nation:foo` if already present so we reuse existing graph IDs
    const canonicalId = f.entity_id.startsWith('country:') && records.has(`nar:nation:${f.entity_id.replace(/^country:/, '')}`)
      ? `nar:nation:${f.entity_id.replace(/^country:/, '')}`
      : f.entity_id;
    const inferredKind = canonicalId.split(':')[1] ?? canonicalId.split(':')[0] ?? 'entity';
    const rec = ensureRecord(canonicalId, inferredKind, f.entity_label, f.path);

    if (f.predecessor_entity_id && !rec.predecessors.includes(f.predecessor_entity_id)) {
      rec.predecessors.push(f.predecessor_entity_id);
      rec.predecessors.sort(codeUnitCompare);
    }
    if (f.successor_entity_id && !rec.successors.includes(f.successor_entity_id)) {
      rec.successors.push(f.successor_entity_id);
      rec.successors.sort(codeUnitCompare);
    }

    if (f.value.type !== 'categorical' || typeof f.value.value !== 'string') continue;
    const val = f.value.value.trim();
    if (!val) continue;

    if (f.predicate === 'entity_explicit_alias') {
      const ev: ExplicitAliasEvidence = {
        alias: val,
        scope: f.value.alias_scope ?? 'explicit_documented_alias',
        source_side: f.source_side,
        path: f.path,
        line: f.line,
        quote: f.quote,
      };
      if (!rec.explicit_aliases.some((x) => normalizeNameKey(x.alias) === normalizeNameKey(val) && x.path === ev.path)) {
        rec.explicit_aliases.push(ev);
      }
      const ak = normalizeNameKey(val);
      if (ak) {
        const list = byExplicitAlias.get(ak) ?? [];
        if (!list.some((x) => x.canonical_id === canonicalId && x.evidence.path === ev.path)) {
          list.push({ canonical_id: canonicalId, evidence: ev });
        }
        byExplicitAlias.set(ak, list);
      }
    } else if (f.predicate === 'entity_historical_name') {
      const ev: HistoricalNameEvidence = {
        name: val,
        period: f.temporal_ref,
        source_side: f.source_side,
        path: f.path,
        line: f.line,
        quote: f.quote,
      };
      if (!rec.historical_names.some((x) => normalizeNameKey(x.name) === normalizeNameKey(val) && x.path === ev.path)) {
        rec.historical_names.push(ev);
      }
      const hk = normalizeNameKey(val);
      if (hk) {
        const list = byHistoricalName.get(hk) ?? [];
        if (!list.some((x) => x.canonical_id === canonicalId && x.evidence.path === ev.path)) {
          list.push({ canonical_id: canonicalId, evidence: ev });
        }
        byHistoricalName.set(hk, list);
      }
    } else if (f.predicate === 'character_role_or_title' || f.predicate === 'institutional_leadership_office') {
      if (!rec.titles_and_offices.includes(val)) {
        rec.titles_and_offices.push(val);
        rec.titles_and_offices.sort(codeUnitCompare);
      }
    } else if (f.predicate === 'character_family_lineage' && f.value.polarity === 'UNDISCLOSED') {
      rec.has_undisclosed_identity_or_lineage = true;
    } else if (f.predicate === 'entity_aspect_link' && f.value.target_entity_id) {
      const primaryId = f.value.target_entity_id.startsWith('country:') && records.has(`nar:nation:${f.value.target_entity_id.replace(/^country:/, '')}`)
        ? `nar:nation:${f.value.target_entity_id.replace(/^country:/, '')}`
        : f.value.target_entity_id;
      const primaryRec = ensureRecord(primaryId, primaryId.split(':')[1] ?? 'entity', primaryId, undefined);
      const link: AspectDossierLink = {
        aspect_entity_id: canonicalId,
        aspect_path: f.path,
        aspect_role: val,
        source_side: f.source_side,
        evidence_path: f.path,
        evidence_line: f.line,
        evidence_quote: f.quote,
      };
      if (!primaryRec.aspect_dossiers.some((x) => x.aspect_entity_id === canonicalId && x.aspect_path === f.path)) {
        primaryRec.aspect_dossiers.push(link);
      }
      if (!aspectToPrimary.has(canonicalId)) {
        aspectToPrimary.set(canonicalId, { primary_id: primaryId, link });
      }
      const pairKey = [canonicalId, primaryId].sort(codeUnitCompare).join('|');
      linkedAspectPairs.add(pairKey);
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
    aspectToPrimary,
    linkedAspectPairs,
  };
}

/**
 * Deterministic entity identity resolution (Section 8).
 *  1. Direct canonical ID lookup (including aspect-dossier resolution only if `followAspectLink` is true).
 *  2. Exact display name lookup — if multiple UNLINKED distinct entities share the same display name
 *     (homonyms!), returns `AMBIGUOUS` with all candidate IDs instead of silently collapsing them.
 *  3. Explicit source-documented alias lookup (preserving alias evidence & scope).
 *  4. Explicit documented historical name lookup (distinguished from active display names).
 *  5. Never merges or resolves by fuzzy display-name similarity or shared filename stem alone.
 */
export function resolveEntityIdentity(
  registry: EntityIdentityRegistry,
  query: string,
  opts?: { kindFilter?: string; followAspectLink?: boolean },
): EntityResolutionResult {
  const trimmed = query.trim();
  if (!trimmed) {
    return { query, status: 'UNRESOLVED', canonical_id: null, candidate_ids: [], match_basis: 'UNMATCHED', detail: 'Empty query.' };
  }

  // 1. Exact canonical ID match
  if (registry.records.has(trimmed)) {
    const aspect = opts?.followAspectLink ? registry.aspectToPrimary.get(trimmed) : undefined;
    if (aspect) {
      return {
        query,
        status: 'RESOLVED',
        canonical_id: aspect.primary_id,
        candidate_ids: [aspect.primary_id, trimmed],
        match_basis: 'ASPECT_DOSSIER_LINK',
        evidence: aspect.link,
        detail: `Resolved multi-aspect dossier ${trimmed} to primary entity ${aspect.primary_id} via explicit source link.`,
      };
    }
    return {
      query,
      status: 'RESOLVED',
      canonical_id: trimmed,
      candidate_ids: [trimmed],
      match_basis: 'CANONICAL_ID',
      detail: `Exact canonical ID match (${trimmed}).`,
    };
  }
  // Support country:slug -> nar:nation:slug bridge using existing graph IDs
  if (trimmed.startsWith('country:')) {
    const nar = `nar:nation:${trimmed.replace(/^country:/, '')}`;
    if (registry.records.has(nar)) {
      return {
        query,
        status: 'RESOLVED',
        canonical_id: nar,
        candidate_ids: [nar],
        match_basis: 'CANONICAL_ID',
        detail: `Resolved dataset country ID ${trimmed} to existing graph ID ${nar}.`,
      };
    }
  }

  const key = normalizeNameKey(trimmed);
  const collapseLinked = (ids: readonly string[]): string[] => {
    const roots = new Set<string>();
    for (const id of ids) {
      const asp = registry.aspectToPrimary.get(id);
      roots.add(asp ? asp.primary_id : id);
    }
    return [...roots].sort(codeUnitCompare);
  };

  // 2. Exact display name match (strictly checking for homonyms!)
  const rawNameHits = (registry.byDisplayName.get(key) ?? []).filter(
    (id) => !opts?.kindFilter || registry.records.get(id)?.kind === opts.kindFilter,
  );
  if (rawNameHits.length > 0) {
    const distinctRoots = collapseLinked(rawNameHits);
    if (distinctRoots.length === 1) {
      const winner = distinctRoots[0]!;
      return {
        query,
        status: 'RESOLVED',
        canonical_id: winner,
        candidate_ids: rawNameHits,
        match_basis: 'EXACT_DISPLAY_NAME',
        detail: rawNameHits.length > 1
          ? `Resolved to ${winner} across ${rawNameHits.length} explicitly linked multi-aspect dossiers.`
          : `Unique exact display-name match (${winner}).`,
      };
    }
    return {
      query,
      status: 'AMBIGUOUS',
      canonical_id: null,
      candidate_ids: distinctRoots,
      match_basis: 'HOMONYM_AMBIGUITY',
      detail: `Display name "${trimmed}" matches ${distinctRoots.length} distinct unlinked entities (${distinctRoots.join(', ')}); never merged by display-name similarity.`,
    };
  }

  // 3. Explicit documented alias match
  const rawAliasHits = (registry.byExplicitAlias.get(key) ?? []).filter(
    (hit) => !opts?.kindFilter || registry.records.get(hit.canonical_id)?.kind === opts.kindFilter,
  );
  if (rawAliasHits.length > 0) {
    const distinctRoots = collapseLinked(rawAliasHits.map((h) => h.canonical_id));
    if (distinctRoots.length === 1) {
      return {
        query,
        status: 'RESOLVED',
        canonical_id: distinctRoots[0]!,
        candidate_ids: distinctRoots,
        match_basis: 'EXPLICIT_ALIAS',
        evidence: rawAliasHits[0]!.evidence,
        detail: `Resolved explicit documented alias "${trimmed}" (scope: ${rawAliasHits[0]!.evidence.scope}) to ${distinctRoots[0]!}.`,
      };
    }
    return {
      query,
      status: 'AMBIGUOUS',
      canonical_id: null,
      candidate_ids: distinctRoots,
      match_basis: 'HOMONYM_AMBIGUITY',
      detail: `Alias "${trimmed}" maps to ${distinctRoots.length} distinct entities (${distinctRoots.join(', ')}); cannot disambiguate automatically.`,
    };
  }

  // 4. Explicit documented historical name match
  const rawHistHits = (registry.byHistoricalName.get(key) ?? []).filter(
    (hit) => !opts?.kindFilter || registry.records.get(hit.canonical_id)?.kind === opts.kindFilter,
  );
  if (rawHistHits.length > 0) {
    const distinctRoots = collapseLinked(rawHistHits.map((h) => h.canonical_id));
    if (distinctRoots.length === 1) {
      return {
        query,
        status: 'RESOLVED',
        canonical_id: distinctRoots[0]!,
        candidate_ids: distinctRoots,
        match_basis: 'HISTORICAL_NAME',
        evidence: rawHistHits[0]!.evidence,
        detail: `Resolved historical name "${trimmed}" (${rawHistHits[0]!.evidence.period}) to ${distinctRoots[0]!}.`,
      };
    }
    return {
      query,
      status: 'AMBIGUOUS',
      canonical_id: null,
      candidate_ids: distinctRoots,
      match_basis: 'HOMONYM_AMBIGUITY',
      detail: `Historical name "${trimmed}" matches ${distinctRoots.length} distinct entities (${distinctRoots.join(', ')}).`,
    };
  }

  return {
    query,
    status: 'UNRESOLVED',
    canonical_id: null,
    candidate_ids: [],
    match_basis: 'UNMATCHED',
    detail: `No canonical ID, exact display name, explicit alias, or historical name matches "${trimmed}".`,
  };
}

/**
 * Check whether two entity IDs are explicitly documented multi-aspect dossiers of ONE entity.
 * Never returns true from shared filename stem or display-name similarity alone.
 */
export function areLinkedAspectDossiers(registry: EntityIdentityRegistry, aId: string, bId: string): boolean {
  if (aId === bId) return true;
  const key = [aId, bId].sort(codeUnitCompare).join('|');
  return registry.linkedAspectPairs.has(key);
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

/**
 * Verify that a non-candidate relationship's evidence quote actually references its attributed
 * source or target entity (or declared dataset provenance) and does not smuggle an unsupported
 * transitive inference into a verified graph link.
 */
export function verifyRelationshipAttribution(
  rel: Pick<NarrativeRelationship, 'type' | 'verification' | 'causal_class' | 'source_path' | 'evidence_quote' | 'rationale'>,
  sourceEntity: { id: string; name: string } | null | undefined,
  targetEntity: { id: string; name: string } | null | undefined,
): { valid: boolean; violation_reason?: string } {
  if (rel.verification === 'CANDIDATE_HYPOTHESIS') return { valid: true };
  // Dataset-backed structured JSON relationships and chronological dataset ordering are verified structurally
  if (rel.source_path.endsWith('.json')) return { valid: true };
  if (rel.type === 'PRECEDES' || rel.type === 'FOLLOWS' || rel.type === 'APPEARS_IN' || rel.type === 'PROPOSES_CHANGE_TO' || rel.type === 'DEFINES') {
    return { valid: true };
  }
  const quote = rel.evidence_quote?.trim() ?? '';
  if (!quote) {
    return { valid: false, violation_reason: `Verified relationship ${rel.type} has an empty evidence quote.` };
  }
  // Reject explicit transitive-inference rationale on a verified non-temporal relationship
  if (/\b(?:transitively\s+inferred|inferred\s+via\s+transitive|transitive\s+reachability)\b/i.test(rel.rationale)) {
    return {
      valid: false,
      violation_reason: `Verified ${rel.type} relationship cannot rely on unsupported transitive reachability; retain as CANDIDATE_HYPOTHESIS.`,
    };
  }
  if (!sourceEntity || !targetEntity) return { valid: true };

  // For verified prose relationships (`CONFLICTS_WITH`, `CONSTRAINED_BY`, `MOTIVATED_BY`, `DERIVED_FROM`, `PARTICIPATES_IN`, `LOCATED_IN`, `SUPERSEDES`),
  // verify that the quote or its owning source document genuinely concerns at least one attributed endpoint (rejecting completely unrelated quotes).
  const normQ = quote.replace(/[–—]/g, '-').toLowerCase();
  const normPath = rel.source_path.toLowerCase();
  const tokensFor = (ent: { id: string; name: string }): string[] => {
    const out = new Set<string>();
    const add = (s: string) => {
      const c = s.replace(/[–—]/g, '-').replace(/\s+/g, ' ').trim().toLowerCase();
      if (c.length >= 3) out.add(c);
    };
    add(ent.name);
    const noParen = ent.name.replace(/\([^)]*\)/g, '').trim();
    if (noParen) add(noParen);
    for (const m of ent.name.matchAll(/\(([^)]+)\)/g)) add(m[1]!);
    const tail = ent.id.split(':').pop()?.replace(/^evt-/, '') ?? '';
    if (tail.length >= 3) {
      add(tail);
      add(tail.replace(/-/g, ' '));
    }
    return [...out];
  };
  const matchesQuoteOrDoc = (ent: { id: string; name: string }): boolean => {
    const toks = tokensFor(ent);
    for (const t of toks) {
      if (normQ.includes(t)) return true;
      if (t.length >= 4 && normPath.includes(t.replace(/\s+/g, '-'))) return true;
    }
    // Check significant individual name words (>= 5 chars) against quote
    const words = ent.name.replace(/[^A-Za-z0-9\s]/g, ' ').toLowerCase().split(/\s+/).filter((w) => w.length >= 5);
    if (words.some((w) => normQ.includes(w))) return true;
    return false;
  };
  if (!matchesQuoteOrDoc(sourceEntity) && !matchesQuoteOrDoc(targetEntity)) {
    return {
      valid: false,
      violation_reason: `Verified ${rel.type} relationship cites a passage ("${quote.slice(0, 60)}") unrelated to either ${sourceEntity.name} or ${targetEntity.name}.`,
    };
  }
  return { valid: true };
}
