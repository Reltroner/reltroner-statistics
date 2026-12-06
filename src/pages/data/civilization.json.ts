import type { APIRoute } from 'astro';
import { getCivilization } from '../../lib/data.ts';

export const GET: APIRoute = () => new Response(JSON.stringify(getCivilization()), {
  headers: { 'Content-Type': 'application/json; charset=utf-8' },
});
