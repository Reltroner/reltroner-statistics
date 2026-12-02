import { useMemo, useState } from 'react';
import { m } from 'motion/react';
import { MotionRoot, useMotionTransition } from '../motion/MotionRoot.tsx';
import {
  NARRATIVE_AUDIT_CATEGORIES,
  NARRATIVE_FINDING_CLASSIFICATIONS,
  type NarrativeAuditFinding,
} from '../../domain/creative.ts';
import type {
  FindingLifecycleArtifact,
  FindingLifecycleTransition,
  PublishedFactAuditCoverage,
} from '../../domain/lifecycle.ts';

interface Props {
  findings: NarrativeAuditFinding[];
  lifecycle?: FindingLifecycleArtifact | null;
  coverage?: PublishedFactAuditCoverage | null;
}

export default function ConsistencyAuditExplorer({ findings, lifecycle = null, coverage = null }: Props) {
  const transition = useMotionTransition('content');
  const [query, setQuery] = useState('');
  const [clsFilter, setClsFilter] = useState('');
  const [catFilter, setCatFilter] = useState('');
  const [defectFilter, setDefectFilter] = useState<'ALL' | 'DEFECT' | 'NON_DEFECT'>('ALL');
  const [selectedId, setSelectedId] = useState<string>(findings[0]?.id ?? '');

  const transitionByFindingId = useMemo(() => {
    const map = new Map<string, FindingLifecycleTransition>();
    if (!lifecycle) return map;
    for (const t of lifecycle.transitions) {
      if (t.current_finding_id) map.set(t.current_finding_id, t);
    }
    return map;
  }, [lifecycle]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return findings.filter((f) => {
      if (clsFilter && f.classification !== clsFilter) return false;
      if (catFilter && f.category !== catFilter) return false;
      if (defectFilter === 'DEFECT' && !f.is_defect) return false;
      if (defectFilter === 'NON_DEFECT' && f.is_defect) return false;
      if (!q) return true;
      return (
        f.id.toLowerCase().includes(q) ||
        (f.issue_id?.toLowerCase().includes(q) ?? false) ||
        f.title.toLowerCase().includes(q) ||
        f.conflict_hypothesis.toLowerCase().includes(q) ||
        f.storytelling_context.toLowerCase().includes(q) ||
        f.affected_entities.some((e) => e.toLowerCase().includes(q))
      );
    });
  }, [findings, query, clsFilter, catFilter, defectFilter]);

  const active = useMemo(
    () => filtered.find((f) => f.id === selectedId) ?? filtered[0] ?? null,
    [filtered, selectedId],
  );
  const activeTransition = active ? transitionByFindingId.get(active.id) ?? null : null;

  return (
    <MotionRoot>
      <div className="grid gap-6">
        {(lifecycle || coverage) && (
          <section className="rs-card grid gap-4 p-5" aria-label="Finding lifecycle and coverage telemetry">
            <div className="flex flex-wrap items-start justify-between gap-3 border-b border-line pb-3">
              <div>
                <p className="rs-eyebrow">Finding Lifecycle &amp; Coverage Telemetry</p>
                <h2 className="rs-h3 mt-1">Bounded snapshot trend &amp; persisted fact-audit coverage</h2>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                {lifecycle && (
                  <>
                    <span className="rs-pill font-mono text-[0.7rem]">{lifecycle.baseline_status}</span>
                    {lifecycle.baseline_provenance && (
                      <span className="rs-pill font-mono text-[0.7rem]">{lifecycle.baseline_provenance}</span>
                    )}
                    <span className="rs-pill font-mono text-[0.7rem]">{lifecycle.reopening_history_status}</span>
                    {lifecycle.change_attribution.snapshot_unchanged && (
                      <span className="rs-pill text-[0.7rem]">Snapshot unchanged</span>
                    )}
                    {lifecycle.change_attribution.production_source_changed && (
                      <span className="rs-pill text-[0.7rem]">Production source changed</span>
                    )}
                    {lifecycle.change_attribution.remodeling_source_changed && (
                      <span className="rs-pill text-[0.7rem]">Remodeling source changed</span>
                    )}
                    {lifecycle.change_attribution.creative_rules_changed && (
                      <span className="rs-pill text-[0.7rem]">Creative rules changed</span>
                    )}
                  </>
                )}
              </div>
            </div>

            {lifecycle && (
              <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
                <div className="rounded-xl border border-line bg-surface-2 p-3">
                  <p className="text-[0.68rem] uppercase tracking-wider text-ink-3">Current findings</p>
                  <p className="mt-1 font-mono text-lg font-bold text-ink">{lifecycle.summary.total_current_findings}</p>
                  <p className="mt-0.5 text-[0.7rem] text-ink-3">
                    Verified contradictions: {lifecycle.summary.verified_semantic_contradictions_current}
                  </p>
                </div>
                <div className="rounded-xl border border-line bg-surface-2 p-3">
                  <p className="text-[0.68rem] uppercase tracking-wider text-ink-3">New / Persistent / Changed</p>
                  <p className="mt-1 font-mono text-lg font-bold text-ink">
                    {lifecycle.summary.new_findings} / {lifecycle.summary.persistent_findings} / {lifecycle.summary.changed_findings}
                  </p>
                  <p className="mt-0.5 text-[0.7rem] text-ink-3">
                    Reopened: {lifecycle.summary.reopened_issues} · Baseline unavail: {lifecycle.summary.baseline_unavailable_findings}
                  </p>
                </div>
                <div className="rounded-xl border border-line bg-surface-2 p-3">
                  <p className="text-[0.68rem] uppercase tracking-wider text-ink-3">Verified Resolutions</p>
                  <p className="mt-1 font-mono text-lg font-bold text-ink">{lifecycle.summary.verified_resolutions}</p>
                  <p className="mt-0.5 text-[0.7rem] text-ink-3">Requires compatible re-evaluation</p>
                </div>
                <div className="rounded-xl border border-line bg-surface-2 p-3">
                  <p className="text-[0.68rem] uppercase tracking-wider text-ink-3">Coverage Loss / Reclassified</p>
                  <p className="mt-1 font-mono text-lg font-bold text-ink">
                    {lifecycle.summary.coverage_loss_events} / {lifecycle.summary.reclassified_findings}
                  </p>
                  <p className="mt-0.5 text-[0.7rem] text-ink-3">
                    Rule-driven reclassifications: {lifecycle.summary.rule_driven_reclassifications}
                  </p>
                </div>
                <div className="rounded-xl border border-line bg-surface-2 p-3">
                  <p className="text-[0.68rem] uppercase tracking-wider text-ink-3">P0R Drift (Separate)</p>
                  <p className="mt-1 font-mono text-lg font-bold text-ink">{lifecycle.summary.p0r_drift_findings_current}</p>
                  <p className="mt-0.5 text-[0.7rem] text-ink-3">
                    Delta: {lifecycle.summary.p0r_drift_delta === null ? 'n/a' : lifecycle.summary.p0r_drift_delta} · No health %
                  </p>
                </div>
              </div>
            )}

            {coverage && (
              <div className="grid gap-3 border-t border-line pt-3 text-xs sm:grid-cols-2 lg:grid-cols-4">
                <div className="rounded-xl border border-line bg-surface-2 p-3">
                  <p className="text-[0.68rem] uppercase tracking-wider text-ink-3">Documents inspected</p>
                  <p className="mt-1 font-mono font-bold text-ink">
                    {coverage.inspected_documents} / {coverage.eligible_documents} eligible
                  </p>
                  <p className="mt-0.5 text-[0.7rem] text-ink-3">
                    Corpus total: {coverage.total_corpus_documents} · Missing refs: {coverage.missing_source_documents.length}
                  </p>
                </div>
                <div className="rounded-xl border border-line bg-surface-2 p-3">
                  <p className="text-[0.68rem] uppercase tracking-wider text-ink-3">Fact families &amp; rules</p>
                  <p className="mt-1 font-mono font-bold text-ink">
                    {coverage.populated_fact_families.length} / {coverage.supported_fact_families.length} populated
                  </p>
                  <p className="mt-0.5 text-[0.7rem] text-ink-3">
                    {coverage.rules_executed.length} rules executed · {coverage.evaluated_claim_slots.length} claim slots
                  </p>
                </div>
                <div className="rounded-xl border border-line bg-surface-2 p-3">
                  <p className="text-[0.68rem] uppercase tracking-wider text-ink-3">Extracted claims</p>
                  <p className="mt-1 font-mono font-bold text-ink">
                    {coverage.facts_extracted} facts ({coverage.claims_inspected} inspected)
                  </p>
                  <p className="mt-0.5 text-[0.7rem] text-ink-3">
                    Assigned: {coverage.extracted_assigned_facts} · Unknown/null: {coverage.extracted_unknown_facts}
                  </p>
                </div>
                <div className="rounded-xl border border-line bg-surface-2 p-3">
                  <p className="text-[0.68rem] uppercase tracking-wider text-ink-3">Comparisons &amp; failures</p>
                  <p className="mt-1 font-mono font-bold text-ink">
                    {coverage.pairs_compared} pairs ({coverage.comparisons_by_outcome.compatible_agreement} compatible)
                  </p>
                  <p className="mt-0.5 text-[0.7rem] text-ink-3">
                    Extraction failures: {coverage.extraction_failures.length} · Contradictions: {coverage.comparisons_by_outcome.verified_contradiction}
                  </p>
                </div>
              </div>
            )}

            <p className="text-[0.72rem] text-ink-3">
              Fewer findings does not equate to higher canon quality; coverage expansion is tracked separately from actual canon inconsistency, and disappearance is marked <span className="font-mono">RESOLVED_VERIFIED</span> only after compatible re-evaluation.
            </p>
          </section>
        )}

        <div className="rs-card grid gap-3 p-4 sm:grid-cols-2 lg:grid-cols-4">
          <label>
            <span className="rs-label">Search audit findings</span>
            <input
              type="search"
              className="rs-input w-full"
              placeholder="ID, title, entity, or hypothesis…"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
          </label>
          <label>
            <span className="rs-label">Classification</span>
            <select className="rs-select w-full" value={clsFilter} onChange={(e) => setClsFilter(e.target.value)}>
              <option value="">All classifications ({findings.length})</option>
              {NARRATIVE_FINDING_CLASSIFICATIONS.map((c) => (
                <option key={c} value={c}>
                  {c.replaceAll('_', ' ')}
                </option>
              ))}
            </select>
          </label>
          <label>
            <span className="rs-label">Audit category</span>
            <select className="rs-select w-full" value={catFilter} onChange={(e) => setCatFilter(e.target.value)}>
              <option value="">All 12 categories</option>
              {NARRATIVE_AUDIT_CATEGORIES.map((c) => (
                <option key={c} value={c}>
                  {c.replaceAll('_', ' ')}
                </option>
              ))}
            </select>
          </label>
          <label>
            <span className="rs-label">Defect vs. Storytelling Device</span>
            <select
              className="rs-select w-full"
              value={defectFilter}
              onChange={(e) => setDefectFilter(e.target.value as 'ALL' | 'DEFECT' | 'NON_DEFECT')}
            >
              <option value="ALL">All findings</option>
              <option value="NON_DEFECT">Intentional ambiguity / perspective / review candidate</option>
              <option value="DEFECT">Objective contradictions only</option>
            </select>
          </label>
        </div>

        <div className="grid gap-6 lg:grid-cols-[24rem_minmax(0,1fr)]">
          <div className="rs-card flex flex-col p-4">
            <p className="mb-3 text-xs font-semibold uppercase tracking-wider text-ink-3">
              Showing {filtered.length} of {findings.length} audit evaluations
            </p>
            <ul className="max-h-[34rem] divide-y divide-[var(--border)] overflow-y-auto rounded-lg border border-line">
              {filtered.map((f) => {
                const isSelected = active?.id === f.id;
                return (
                  <li key={f.id}>
                    <button
                      type="button"
                      onClick={() => setSelectedId(f.id)}
                      className={`w-full px-3 py-3 text-left text-xs transition-colors ${
                        isSelected ? 'bg-accent-soft text-ink' : 'hover:bg-surface-2 text-ink-2'
                      }`}
                    >
                      <div className="flex flex-wrap items-center justify-between gap-1">
                        <span className="font-mono font-bold text-cyan">{f.id}</span>
                        <span className="rs-pill text-[0.65rem]">{f.classification}</span>
                      </div>
                      {(f.issue_id || transitionByFindingId.has(f.id)) && (
                        <div className="mt-1 flex flex-wrap items-center gap-1.5 font-mono text-[0.65rem] text-ink-3">
                          {f.issue_id && <span>{f.issue_id}</span>}
                          {transitionByFindingId.get(f.id) && (
                            <span className="rs-pill text-[0.62rem]">{transitionByFindingId.get(f.id)!.state}</span>
                          )}
                        </div>
                      )}
                      <p className="mt-1 font-semibold text-ink">{f.title}</p>
                      <p className="mt-1 font-mono text-[0.68rem] text-ink-3">
                        {f.category} · {f.is_defect ? 'OBJECTIVE DEFECT' : 'NON-DEFECT / STORYTELLING CONTEXT'}
                      </p>
                    </button>
                  </li>
                );
              })}
            </ul>
          </div>

          {active ? (
            <m.div
              key={active.id}
              initial={{ opacity: 0, y: 6 }}
              animate={{ opacity: 1, y: 0 }}
              transition={transition}
              className="rs-card grid gap-5 p-6"
            >
              <div className="flex flex-wrap items-start justify-between gap-4 border-b border-line pb-4">
                <div>
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-mono text-xs text-cyan">{active.id}</span>
                    {active.issue_id && <span className="rs-pill font-mono text-[0.7rem]">Issue: {active.issue_id}</span>}
                    {active.evidence_revision && <span className="rs-pill font-mono text-[0.7rem]">Rev: {active.evidence_revision}</span>}
                    {activeTransition && <span className="rs-pill font-mono text-[0.7rem]">Lifecycle: {activeTransition.state}</span>}
                    <span className="rs-pill">{active.classification}</span>
                    <span className="rs-pill">{active.category}</span>
                    <span className="rs-pill">Severity: {active.severity}</span>
                    <span className="rs-pill">
                      {active.is_defect ? 'Objective Defect' : 'Non-Defect / Narrative Device'}
                    </span>
                  </div>
                  <h3 className="rs-h2 mt-2">{active.title}</h3>
                </div>
                <a
                  href={`/reports?id=${encodeURIComponent(active.id)}`}
                  className="rs-button rs-button-primary !min-h-9 !px-3 !text-xs no-underline"
                >
                  Export Finding in Report Center →
                </a>
              </div>

              <div className="grid gap-4 md:grid-cols-2">
                <div className="rounded-xl border border-line bg-surface-2 p-4 text-xs">
                  <p className="rs-eyebrow">Conflict / Evaluation Hypothesis</p>
                  <p className="mt-2 leading-relaxed text-ink">{active.conflict_hypothesis}</p>
                </div>
                <div className="rounded-xl border border-line bg-surface-2 p-4 text-xs">
                  <p className="rs-eyebrow">Storytelling Context & Epistemic Interpretation</p>
                  <p className="mt-2 leading-relaxed text-ink">{active.storytelling_context}</p>
                </div>
              </div>

              <div className="rounded-xl border border-line bg-surface-2 p-4 text-xs">
                <p className="rs-eyebrow">Creator Review Guidance</p>
                <p className="mt-1.5 text-ink-2">{active.review_guidance}</p>
                <div className="mt-3 flex flex-wrap gap-1.5">
                  {active.affected_entities.map((entId) => (
                    <a
                      key={entId}
                      href={`/creative/explore?entity=${encodeURIComponent(entId)}`}
                      className="rounded bg-accent-soft px-2 py-1 font-mono text-[0.7rem] text-ink no-underline hover:underline"
                    >
                      {entId}
                    </a>
                  ))}
                </div>
              </div>

              <div>
                <h4 className="rs-h3 text-sm">Passage Evidence ({active.passages.length})</h4>
                <div className="mt-3 grid gap-3 md:grid-cols-2">
                  {active.passages.map((p, idx) => (
                    <div key={`${p.path}-${idx}`} className="rounded-xl border border-line p-4 text-xs">
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-mono font-bold text-cyan">{p.side.toUpperCase()}</span>
                        <span className="font-mono text-[0.7rem] text-ink-3">{p.repository}</span>
                      </div>
                      <p className="mt-1 font-mono text-ink">
                        {p.path}
                        {p.line ? `:${p.line}` : ''} ({p.locator})
                      </p>
                      <p className="mt-0.5 font-mono text-[0.68rem] text-ink-3">
                        commit {p.commit_sha.slice(0, 10)} · blob {p.blob_sha.slice(0, 10)}
                      </p>
                      <blockquote className="mt-2 border-l-2 border-[var(--accent)] pl-2.5 italic text-ink-2">
                        “{p.quote}”
                      </blockquote>
                    </div>
                  ))}
                </div>
              </div>
            </m.div>
          ) : (
            <div className="rs-card p-6">
              <p className="text-sm text-ink-3">No audit findings match the selected filters.</p>
            </div>
          )}
        </div>
      </div>
    </MotionRoot>
  );
}
