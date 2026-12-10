import test from 'node:test';
import assert from 'node:assert/strict';
import { fixtureSnapshot } from '../../src/adapters/fixture-snapshot.ts';
import { verifyFashionSourceParity } from '../../src/engine/fashion-source-parity.ts';
import { NCCM_DATASET_PATH } from '../../src/engine/observations.ts';

const A = 'a'.repeat(40), B = 'b'.repeat(40);
const master = 'content/principles/reltroner-studio-master-source-of-truth.md';
const register = 'content/principles/civilizational-systems-worldbuilding-asthortera.md';
const names = Array.from({ length: 19 }, (_, i) => 'test-country-' + (i + 1));
const paths = names.map(n => 'content/factions/' + n + '.md');
function pair() {
  const roster = paths.map(source => ({ source }));
  const common: Record<string, string> = {
    [NCCM_DATASET_PATH]: JSON.stringify({ countries_14: roster.slice(0, 14), countries_5: roster.slice(14) }),
    [master]: '---\nversion: "2.8"\n---\n\n## 15.9 Asthorteran Fashion Culture\nSynthetic test.\n',
    [register]: 'version 2.8\n' + names.map(n => '| [' + n + '](../factions/' + n + '.md) | Synthetic style | unassigned | R |').join('\n') + '\nand [national-profile catalog](../factions/README.md) identify\n',
    ...Object.fromEntries(paths.map(p => [p, '# Profile\n\n## National Fashion Identity — Creator-Ratified Cultural Baseline\n\n**National fashion: Synthetic.**\n\n**Civilizational Identity Resonance.** Synthetic test.\n'])),
  };
  return { prod: { ...common, [register]: common[register]!.replace('and [national-profile catalog](../factions/README.md) identify', 'and the national profiles linked in this register identify') }, draft: { ...common } };
}
async function check(p: Record<string, string>, r: Record<string, string>) {
  return verifyFashionSourceParity(fixtureSnapshot('production', A, p), fixtureSnapshot('remodeling', B, r));
}
test('v2.8 fashion source parity accepts exact sections and the single local catalog adaptation', async () => {
  const { prod, draft } = pair();
  prod[paths[0]!] = '# Distinct production preamble\n' + prod[paths[0]!]!;
  const result = await check(prod, draft);
  assert.equal(result.status, 'SOURCE_PARITY_PASS');
  assert.equal(result.rows.length, 21);
  assert.equal(result.matched_profiles, 19);
  assert.equal(result.production.commit_sha, A);
  assert.equal(result.remodeling.commit_sha, B);
  assert.ok(result.rows.every(r => r.production_blob_sha && r.remodeling_blob_sha));
});
test('fashion parity fails for missing or changed national sections, not silently filled from remodeling', async () => {
  const { prod, draft } = pair();
  delete prod[paths[0]!];
  prod[paths[1]!] = prod[paths[1]!]!.replace('Synthetic test.', 'Different statement.');
  const result = await check(prod, draft);
  assert.equal(result.status, 'SOURCE_PARITY_FAIL');
  assert.equal(result.matched_profiles, 17);
});
test('fashion parity rejects missing ratification rows and old master versions', async () => {
  const { prod, draft } = pair();
  prod[master] = prod[master]!.replace('2.8', '2.4');
  prod[register] = prod[register]!.replace('| R |', '| P |');
  const result = await check(prod, draft);
  assert.equal(result.status, 'SOURCE_PARITY_FAIL');
  assert.equal(result.rows[0]!.match, false);
  assert.equal(result.rows[1]!.match, false);
});
test('fashion parity rejects differing authoritative national rosters', async () => {
  const { prod, draft } = pair();
  prod[NCCM_DATASET_PATH] = prod[NCCM_DATASET_PATH]!.replace(paths[0]!, 'content/factions/different.md');
  await assert.rejects(check(prod, draft), /rosters differ/);
});
