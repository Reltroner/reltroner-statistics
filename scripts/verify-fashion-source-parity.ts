#!/usr/bin/env node
/** Explicitly pinned, non-deploying source qualification; normal pipeline remains dynamic. */
import { loadGitHubSnapshot } from '../src/adapters/snapshot.ts';
import { SHA_RE } from '../src/domain/source.ts';
import { verifyFashionSourceParity } from '../src/engine/fashion-source-parity.ts';
import { createCache, createClient, parseArgs } from './lib/context.ts';

const args = parseArgs(process.argv.slice(2), ['--production-sha', '--remodeling-sha']);
const p = args['--production-sha'], r = args['--remodeling-sha'];
if (typeof p !== 'string' || typeof r !== 'string' || !SHA_RE.test(p) || !SHA_RE.test(r)) {
  throw Error('Both --production-sha and --remodeling-sha must be full immutable Git SHAs');
}
const client = createClient(), cache = createCache();
const [production, remodeling] = await Promise.all([
  loadGitHubSnapshot(client, cache, { side: 'production', sha: p }),
  loadGitHubSnapshot(client, cache, { side: 'remodeling', sha: r }),
]);
const result = await verifyFashionSourceParity(production, remodeling);
console.log(JSON.stringify(result, null, 2));
if (result.status !== 'SOURCE_PARITY_PASS') process.exitCode = 1;
