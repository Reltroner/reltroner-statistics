import type { APIRoute } from 'astro';
import { getPatchProposals } from '../../lib/data.ts';

/** Public, schema-validated Phase E.1 dry-run verified patch proposal artifact (zero source writes, zero automated PRs). */
export const GET: APIRoute = () => {
  const proposals = getPatchProposals();
  return new Response(
    JSON.stringify(
      proposals ?? {
        schema_version: 'reltroner-statistics-patch-proposals.v1',
        write_back_boundary: {
          dry_run_only: true,
          source_writes_enabled: false,
          automated_pr_creation_enabled: false,
          write_credentials_required: false,
          phase_e1_scope: 'DRY_RUN_VERIFIED_PROPOSALS_ONLY',
          phase_e2_pr_automation: 'NOT_IMPLEMENTED_DEFERRED',
          phase_e3_canon_ratification: 'NOT_IMPLEMENTED_DEFERRED',
        },
        supported_rules: [],
        summary: {
          total_bundles_inspected: 0,
          eligible_bundles_evaluated: 0,
          verified_proposals: 0,
          rejected_candidates: 0,
          empty_proposal_set_valid: true,
        },
        proposals: [],
        rejected_candidates: [],
        limitations: ['patch-proposals.json was not generated in this build'],
      },
    ),
    {
      headers: { 'Content-Type': 'application/json; charset=utf-8' },
    },
  );
};
