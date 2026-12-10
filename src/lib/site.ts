/** Route registry and navigation. Every route listed here must exist (verified by route tests). */
import type { CivilizationDomain } from '../contracts/civilization.ts';
import { CIVILIZATION_DOMAINS } from '../domain/civilization.ts';

export const CIVILIZATION_PAGES = (Object.keys(CIVILIZATION_DOMAINS) as CivilizationDomain[])
  .filter((domain) => !['species', 'spatial', 'history', 'methodology'].includes(domain))
  .map((domain) => ({ domain, href: `/statistics/${domain}`, label: CIVILIZATION_DOMAINS[domain] }));

export interface RouteDef {
  path: string;
  title: string;
  section: SectionId;
  summary: string;
}

export type SectionId = 'overview' | 'statistics' | 'calculator' | 'analysis' | 'drift' | 'knowledge' | 'creative' | 'reports' | 'methodology';

export const SECTIONS: ReadonlyArray<{ id: SectionId; label: string; href: string }> = [
  { id: 'statistics', label: 'Statistics', href: '/statistics' },
  { id: 'calculator', label: 'Calculator', href: '/calculator' },
  { id: 'analysis', label: 'Analysis', href: '/clustering' },
  { id: 'drift', label: 'Drift', href: '/drift' },
  { id: 'knowledge', label: 'Graph', href: '/graph' },
  { id: 'creative', label: 'Creative', href: '/creative' },
  { id: 'reports', label: 'Reports', href: '/reports' },
  { id: 'methodology', label: 'Methodology', href: '/methodology' },
];

export const ROUTES: readonly RouteDef[] = [
  { path: '/', title: 'Observatory overview', section: 'overview', summary: 'Source authority, headline canon indicators and entry points.' },
  { path: '/statistics', title: 'Statistical dashboard', section: 'statistics', summary: 'Production canon indicators, distributions and correlations.' },
  { path: '/statistics/species', title: 'Species & ancestry demographics', section: 'statistics', summary: 'Canonical six-category primary ancestry, national percentages and derived populations; distinguish ancestry from biological species.' },
  { path: '/statistics/spatial', title: 'Spatial 3D composition', section: 'statistics', summary: 'Terrestrial land footprints and principal resident habitats with separate denominators and missing geometric volumes.' },
  ...CIVILIZATION_PAGES.map(({ href, label }): RouteDef => ({ path: href, title: label, section: 'statistics', summary: `Source records, model coverage and provenance for ${label}.` })),
  { path: '/assistant', title: 'Statistics Intelligence Assistant', section: 'statistics', summary: 'Read-only evidence Q&A about statistics, source-grounded worldbuilding, ancestry and spatial composition.' },
  { path: '/statistics/scatter', title: 'Scatter explorer', section: 'statistics', summary: 'Compare any two indicators across nations.' },
  { path: '/statistics/decision-trees', title: 'Supervised decision trees', section: 'statistics', summary: 'Guarded scikit-learn classifier and regressor evaluation with canonical sufficiency gates.' },
  { path: '/countries', title: 'Countries', section: 'statistics', summary: 'Catalog and side-by-side comparison of modeled nations.' },
  { path: '/history', title: 'Historical dynamics', section: 'statistics', summary: 'Sparse canonical anchors from 1010 BAC to Year 0, never interpolated.' },
  { path: '/calculator', title: 'Calculator & Scenario Intelligence', section: 'calculator', summary: 'Deterministic source-backed calculations, conditional future scenarios, historical backcasts, a qualitative rubric and sensitivity sweeps.' },
  { path: '/clustering', title: 'Clustering laboratory', section: 'analysis', summary: 'Seeded K-Means and DBSCAN with sufficiency gates.' },
  { path: '/anomalies', title: 'Anomalies and outliers', section: 'analysis', summary: 'Robust outlier review. An outlier is not a canon error.' },
  { path: '/qa', title: 'Quality assurance', section: 'analysis', summary: 'Deterministic invariants, evidence checks and source-declared issues.' },
  { path: '/drift', title: 'Source drift', section: 'drift', summary: 'Production versus remodeling, file and field level.' },
  { path: '/compare', title: 'Production versus remodeling', section: 'drift', summary: 'Proposed value changes side by side with production canon.' },
  { path: '/graph', title: 'Knowledge graph', section: 'knowledge', summary: 'Typed, evidence-backed relationships between sources and statistics.' },
  { path: '/impact', title: 'Impact explorer', section: 'knowledge', summary: 'Direct and transitive impact of a change.' },
  { path: '/creative', title: 'Creative intelligence', section: 'creative', summary: 'Source-grounded narrative intelligence, worldbuilding exploration, auditing and scenario simulation.' },
  { path: '/creative/explore', title: 'Worldbuilding explorer', section: 'creative', summary: 'Typed narrative entities, provenance locators and multi-layer relationship graph.' },
  { path: '/creative/ideas', title: 'Story ideation workspace', section: 'creative', summary: 'Evidence-grounded brainstorming, Reltronland/Depcutland case study and private session composer.' },
  { path: '/creative/audit', title: 'Narrative consistency audit', section: 'creative', summary: 'Contradiction checks, intentional ambiguity, unreliable narration and review candidates.' },
  { path: '/creative/refactor', title: 'Story refactoring workspace', section: 'creative', summary: 'Non-destructive narrative restructuring plans with before/after structure and graph impact.' },
  { path: '/creative/remodel', title: 'Canon remodeling laboratory', section: 'creative', summary: 'Isolated scenario comparison between production canon, remodeling candidates and hypotheses.' },
  { path: '/creative/impact', title: 'Narrative impact simulator', section: 'creative', summary: 'Verified direct, verified transitive, candidate narrative and speculative consequence analysis.' },
  { path: '/creative/roadmap', title: 'Creative development roadmap', section: 'creative', summary: 'Prioritized worldbuilding opportunities ranked by structural reach, tension density and coverage gap.' },
  { path: '/creative/decisions', title: 'Decision trees', section: 'creative', summary: 'Interactive source-grounded decision trees for creative, editorial and remodeling choices.' },
  { path: '/creative/methodology', title: 'Creative methodology', section: 'creative', summary: 'Source authority, ratification boundaries, privacy rules and inference separation.' },
  { path: '/reports', title: 'Report center', section: 'reports', summary: 'Eight equally selectable export formats with ZIP integrity.' },
  { path: '/releases', title: 'Analysis releases', section: 'reports', summary: 'Versioned, checksummed analysis outputs.' },
  { path: '/methodology', title: 'Methodology', section: 'methodology', summary: 'Definitions, statuses, rules and statistical methods.' },
];

export const SECTION_PAGES: Readonly<Record<SectionId, ReadonlyArray<{ href: string; label: string }>>> = {
  overview: [],
  statistics: [
    { href: '/statistics', label: 'Dashboard' },
    { href: '/statistics/species', label: 'Species' },
    { href: '/statistics/spatial', label: 'Spatial 3D' },
    ...CIVILIZATION_PAGES,
    { href: '/countries', label: 'Countries' },
    { href: '/history', label: 'History' },
    { href: '/methodology', label: 'Methodology' },
    { href: '/statistics/scatter', label: 'Scatter' },
    { href: '/assistant', label: 'Ask AI' },
    { href: '/statistics/decision-trees', label: 'Decision trees' },
  ],
  calculator: [],
  analysis: [
    { href: '/clustering', label: 'Clustering' },
    { href: '/anomalies', label: 'Anomalies' },
    { href: '/qa', label: 'QA' },
  ],
  drift: [
    { href: '/drift', label: 'Overview' },
    { href: '/compare', label: 'Compare' },
  ],
  knowledge: [
    { href: '/graph', label: 'Graph' },
    { href: '/impact', label: 'Impact' },
  ],
  creative: [
    { href: '/creative', label: 'Overview' },
    { href: '/creative/explore', label: 'Explore' },
    { href: '/creative/ideas', label: 'Ideation' },
    { href: '/creative/audit', label: 'Audit' },
    { href: '/creative/refactor', label: 'Refactor' },
    { href: '/creative/remodel', label: 'Remodel' },
    { href: '/creative/impact', label: 'Impact' },
    { href: '/creative/roadmap', label: 'Roadmap' },
    { href: '/creative/decisions', label: 'Decisions' },
    { href: '/creative/methodology', label: 'Methodology' },
  ],
  reports: [
    { href: '/reports', label: 'Report center' },
    { href: '/releases', label: 'Releases' },
  ],
  methodology: [],
};

/** Platforms of the Reltroner ecosystem. Exactly one entry is the current site; it is shown as "You are here", not as a link. */
export const ECOSYSTEM: ReadonlyArray<{ id: string; label: string; href: string; description: string; current: boolean }> = [
  { id: 'statistics', label: 'Reltroner Statistics', href: 'https://statistics.reltroner.com', description: 'Source-pinned statistics, drift forensics and evidence tools for Asthortera.', current: true },
  { id: 'studio', label: 'Reltroner Studio', href: 'https://www.reltroner.com', description: 'The fictional world of Asthortera and the systems behind it.', current: false },
  { id: 'academy', label: 'Reltroner Learning Academy', href: 'https://lms.reltroner.com', description: 'Courses and guided learning across the ecosystem.', current: false },
];

export function sectionFor(pathname: string): SectionId {
  const clean = pathname.replace(/\/+$/, '') || '/';
  if (clean === '/') return 'overview';
  if (clean.startsWith('/statistics') || clean.startsWith('/countries') || clean.startsWith('/history') || clean.startsWith('/assistant')) return 'statistics';
  if (clean.startsWith('/calculator')) return 'calculator';
  if (clean.startsWith('/clustering') || clean.startsWith('/anomalies') || clean.startsWith('/qa')) return 'analysis';
  if (clean.startsWith('/drift') || clean.startsWith('/compare')) return 'drift';
  if (clean.startsWith('/graph') || clean.startsWith('/impact')) return 'knowledge';
  if (clean.startsWith('/creative')) return 'creative';
  if (clean.startsWith('/reports') || clean.startsWith('/releases')) return 'reports';
  if (clean.startsWith('/methodology')) return 'methodology';
  return 'overview';
}

export function isActive(pathname: string, href: string): boolean {
  const clean = pathname.replace(/\/+$/, '') || '/';
  return href === '/' ? clean === '/' : clean === href || (href !== '/statistics' && href !== '/creative' && clean.startsWith(`${href}/`));
}

/** File stem of the precomputed consolidated report of every finding. */
export const ALL_REPORT_STEM = 'reltroner-statistics-all-findings';
