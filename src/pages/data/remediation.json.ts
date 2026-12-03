import type { APIRoute } from 'astro';
import { getRemediation } from '../../lib/data.ts';

/** Public, schema-validated Phase D.6 Remediation Evidence Bundle & Eligibility artifact (zero patch generation, zero source writes). */
export const GET: APIRoute = () => {
  const remediation = getRemediation();
  return new Response(
    JSON.stringify(
      remediation ?? {
        schema_version: 'reltroner-statistics-remediation.v1',
        write_back_boundary: {
          source_writes_enabled: false,
          patch_generation_enabled: false,
          automated_pr_creation_enabled: false,
          phase_e_status: 'NOT_IMPLEMENTED_DEFERRED',
        },
        bundles: [],
        coverage_lost_exclusions: [],
        limitations: ['remediation.json was not generated in this build'],
      },
    ),
    {
      headers: { 'Content-Type': 'application/json; charset=utf-8' },
    },
  );
};
