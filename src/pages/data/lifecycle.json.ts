import type { APIRoute } from 'astro';
import { getLifecycle } from '../../lib/data.ts';

/** Public, schema-validated Phase D.5 Finding Lifecycle & Trend artifact. */
export const GET: APIRoute = () => {
  const lifecycle = getLifecycle();
  return new Response(
    JSON.stringify(
      lifecycle ?? {
        schema_version: 'reltroner-statistics-lifecycle.v1',
        baseline_status: 'BASELINE_UNAVAILABLE',
        baseline_unavailable_reason: 'lifecycle.json was not generated in this build',
      },
    ),
    {
      headers: { 'Content-Type': 'application/json; charset=utf-8' },
    },
  );
};
