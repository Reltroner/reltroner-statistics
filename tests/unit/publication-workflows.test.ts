/**
 * RS-DEPLOY-SHA-005: static contract of both Statistics publication paths (ci.yml main push, release.yml dispatch).
 * Ordering, isolation and acceptance gates are asserted on the parsed workflows, so a later edit cannot
 * silently weaken them. No workflow is executed and nothing is deployed by these tests.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { parse } from 'yaml';
import { MCP_TOOLS, OPERATIONS } from '../../src/api/contract.ts';
import { isAutoPublishEnabled } from '../../scripts/lib/source-freshness.ts';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');

interface Step { name?: string; id?: string; run?: string; shell?: string; if?: string; uses?: string; 'continue-on-error'?: boolean; env?: Record<string, string> }
interface Job {
  if?: string;
  needs?: string | string[];
  'timeout-minutes'?: number;
  environment?: string;
  concurrency?: { group?: string; 'cancel-in-progress'?: boolean };
  steps: Step[];
}
interface Workflow { permissions?: Record<string, string>; concurrency?: { group?: string; 'cancel-in-progress'?: boolean }; jobs: Record<string, Job> }

const workflow = (file: string) => parse(fs.readFileSync(path.join(ROOT, '.github', 'workflows', file), 'utf8')) as Workflow;
const ci = workflow('ci.yml');
const release = workflow('release.yml');
const ciPublish = ci.jobs.publish_statistics!;
const releasePublish = release.jobs.publish!;
const PUBLISH: Array<[string, Job]> = [['ci.yml publish_statistics', ciPublish], ['release.yml publish', releasePublish]];

const WRANGLER_LOG = '"$RUNNER_TEMP/wrangler-pages-deploy.log"';
const CAPTURE_RUN = `node scripts/capture-pages-deployment-url.ts ${WRANGLER_LOG} >> "$GITHUB_OUTPUT"`;
const MCP_RUN = 'node scripts/verify-remote-mcp.mjs --expected-sha "${{ github.sha }}" --profile page-aware-v1';

function index(job: Job, label: string, predicate: (step: Step) => boolean): number {
  const found = job.steps.findIndex(predicate);
  assert.ok(found >= 0, `missing step: ${label}`);
  assert.equal(job.steps.filter(predicate).length, 1, `exactly one step: ${label}`);
  return found;
}
const runs = (fragment: string) => (step: Step) => (step.run ?? '').includes(fragment);

test('both publication paths keep read-only permissions and one serialized, never-cancelled production group', () => {
  assert.deepEqual(ci.permissions, { contents: 'read' });
  assert.deepEqual(release.permissions, { contents: 'read' });
  assert.deepEqual(release.concurrency, { group: 'analysis-release', 'cancel-in-progress': false });
  for (const [label, job] of PUBLISH) {
    assert.deepEqual(job.concurrency, { group: 'statistics-production', 'cancel-in-progress': false }, label);
    assert.equal(job['timeout-minutes'], 15, label);
    assert.equal(job.environment, 'production', label);
  }
  for (const fragment of ["github.event_name == 'push'", "github.ref == 'refs/heads/main'", "vars.CLOUDFLARE_PAGES_PROJECT == 'reltroner-statistics'", "vars.SITE_URL == 'https://statistics.reltroner.com'"]) {
    assert.ok(ciPublish.if?.includes(fragment), `ci publish condition lost: ${fragment}`);
  }
  for (const fragment of ["github.event_name == 'workflow_dispatch'", 'inputs.publish_statistics == true', "github.ref == 'refs/heads/main'", "vars.CLOUDFLARE_PAGES_PROJECT == 'reltroner-statistics'"]) {
    assert.ok(releasePublish.if?.includes(fragment), `release publish condition lost: ${fragment}`);
  }
});

test('stale-main rejection and the GET-only isolation guard precede the single Wrangler upload', () => {
  for (const [label, job] of PUBLISH) {
    const stale = index(job, `${label} stale check`, (s) => /git fetch --depth=1 origin main/.test(s.run ?? '') && /STALE_(DEPLOY|RELEASE)_BLOCKED/.test(s.run ?? ''));
    const guard = index(job, `${label} guard`, runs('node scripts/guard-pages-target.ts'));
    const deploy = index(job, `${label} deploy`, runs('pages deploy dist'));
    assert.ok(stale < deploy && guard < deploy, `${label}: checks must run before the upload`);
    const step = job.steps[deploy]!;
    assert.match(step.run ?? '', /^npx --yes wrangler@4\.161\.0 pages deploy dist --project-name (reltroner-statistics|"\$\{\{ vars\.CLOUDFLARE_PAGES_PROJECT \}\}") --branch main --commit-hash "\$\{\{ github\.sha \}\}" 2>&1 \| tee "\$RUNNER_TEMP\/wrangler-pages-deploy\.log"$/, label);
    assert.equal(step.shell, 'bash', `${label}: bash runs with pipefail so tee cannot mask a failed upload`);
  }
});

test('only a validated unique deployment URL from this run reaches the verifier, through env and never inline', () => {
  for (const [label, job] of PUBLISH) {
    const deploy = index(job, `${label} deploy`, runs('pages deploy dist'));
    const capture = index(job, `${label} capture`, (s) => s.run === CAPTURE_RUN);
    const verify = index(job, `${label} verify`, runs('node scripts/verify-deployment.ts'));
    assert.ok(deploy < capture && capture < verify, `${label}: deploy, capture, verify in order`);
    const captureStep = job.steps[capture]!;
    assert.equal(captureStep.id, 'pages_deployment', label);
    assert.equal(captureStep.shell, 'bash', label);
    const verifyStep = job.steps[verify]!;
    assert.equal(verifyStep.env?.DEPLOYMENT_URL, '${{ steps.pages_deployment.outputs.deployment_url }}', label);
    assert.equal(verifyStep.env?.EXPECTED_SHA, '${{ github.sha }}', label);
    assert.ok(!(verifyStep.run ?? '').includes('${{'), `${label}: no expression is interpolated into the verifier command`);
    for (const flag of ['--expected-sha "$EXPECTED_SHA"', '--deployment-url "$DEPLOYMENT_URL"', '--require-current-main']) {
      assert.ok(verifyStep.run?.includes(flag), `${label}: verifier flag ${flag}`);
    }
  }
  assert.equal(
    ciPublish.steps.find(runs('node scripts/verify-deployment.ts'))?.run,
    'node scripts/verify-deployment.ts https://statistics.reltroner.com --expected-sha "$EXPECTED_SHA" --deployment-url "$DEPLOYMENT_URL" --require-current-main',
  );
  const releaseVerify = releasePublish.steps.find(runs('node scripts/verify-deployment.ts'));
  assert.equal(releaseVerify?.env?.SITE_URL, '${{ vars.SITE_URL }}');
  assert.equal(releaseVerify?.run, 'node scripts/verify-deployment.ts "$SITE_URL" --expected-sha "$EXPECTED_SHA" --deployment-url "$DEPLOYMENT_URL" --require-current-main');
  for (const file of ['ci.yml', 'release.yml']) {
    const text = fs.readFileSync(path.join(ROOT, '.github', 'workflows', file), 'utf8');
    for (const line of text.split('\n').filter((l) => l.includes('steps.pages_deployment.outputs'))) {
      assert.match(line, /^\s+DEPLOYMENT_URL: \$\{\{ steps\.pages_deployment\.outputs\.deployment_url \}\}$/, `${file}: step output used outside env`);
    }
  }
});

test('strict 16-tool REST/MCP acceptance still runs after convergence, on the exact deployed SHA', () => {
  for (const [label, job] of PUBLISH) {
    const verify = index(job, `${label} verify`, runs('node scripts/verify-deployment.ts'));
    const mcp = index(job, `${label} MCP acceptance`, (s) => s.run === MCP_RUN);
    assert.ok(verify < mcp, `${label}: MCP acceptance only after custom-domain convergence`);
    assert.equal(mcp, job.steps.length - 1, `${label}: acceptance remains the final step`);
  }
  assert.equal(
    releasePublish.steps.find((s) => s.run === MCP_RUN)?.if,
    "steps.publish_eligibility.outputs.should_deploy == 'true' && vars.SITE_URL == 'https://statistics.reltroner.com'",
  );
  assert.equal(OPERATIONS.length, 18, '18 REST operations');
  assert.equal(MCP_TOOLS.length, 16, '16 MCP tools');
  const fixture = JSON.parse(fs.readFileSync(path.join(ROOT, 'tests', 'fixtures', 'rs-ai-api-001-tool-inputs.json'), 'utf8')) as { tools: string[] };
  const page = ['resolve_statistics_page', 'read_statistics_page', 'read_statistics_section'];
  assert.equal(fixture.tools.length, 13);
  assert.deepEqual(MCP_TOOLS.map((tool) => tool.name), [...fixture.tools, ...page], '13 original tools, then the 3 PAGE-004 tools');
});

test('no workflow purges caches, rolls back, redeploys, deletes deployments or calls the Cloudflare API directly', () => {
  for (const [file, wf] of [['ci.yml', ci], ['release.yml', release]] as const) {
    for (const [name, job] of Object.entries(wf.jobs)) {
      for (const step of job.steps) {
        const run = step.run ?? '';
        for (const forbidden of [/purge/i, /rollback/i, /dns_records/i, /pages deployment/i, /pages project/i, /api\.cloudflare\.com/i, /\b(-X|--request|--method)\s*(POST|PUT|PATCH|DELETE)\b/i, /wrangler[^\n]*\b(delete|rollback|secret|domain)\b/i]) {
          assert.ok(!forbidden.test(run), `${file} ${name} "${step.name ?? run}" matches ${forbidden}`);
        }
        if (/pages deploy/.test(run)) {
          assert.ok((file === 'ci.yml' && name === 'publish_statistics') || (file === 'release.yml' && name === 'publish'), `${file} ${name} must not deploy`);
        }
      }
    }
  }
});

test('the verifier is release tooling only: no site page, function or public asset imports it', () => {
  const names = ['statistics-deployment-verification', 'verify-deployment', 'capture-pages-deployment-url', 'source-freshness', 'check-source-freshness'];
  const textual = /\.(ts|tsx|astro|js|mjs|cjs|json|css|html|md|txt)$/;
  for (const dir of ['src', 'functions', 'public']) {
    const base = path.join(ROOT, dir);
    for (const entry of fs.readdirSync(base, { recursive: true }) as string[]) {
      const file = path.join(base, entry);
      if (!textual.test(entry) || !fs.statSync(file).isFile()) continue;
      const text = fs.readFileSync(file, 'utf8');
      for (const name of names) assert.ok(!text.includes(name), `${dir}/${entry} references ${name}`);
    }
  }
});

test('RS-AUTO-INTEGRITY-009 Phase B: release.yml checks 4-tuple freshness once, pins SHAs, checks staleness and remains build-only for automated triggers', () => {
  const build = release.jobs.build!;
  const freshness = index(build, 'release freshness check', (s) => (s.run ?? '').includes('node scripts/check-source-freshness.ts') && !(s.run ?? '').includes('--verify-not-stale'));
  const pipeline = index(build, 'release pipeline', runs('node scripts/pipeline.ts'));
  const e2e = index(build, 'release e2e', runs('npm run test:e2e'));
  const staleCheck = index(build, 'release stale source-pair check', (s) => (s.run ?? '').includes('node scripts/check-source-freshness.ts') && (s.run ?? '').includes('--verify-not-stale'));
  assert.ok(freshness < pipeline && pipeline < e2e && e2e < staleCheck, 'freshness precedes pipeline; stale check follows browser tests');

  // Pipeline receives immutable pinned SHAs from freshness outputs through env, never moving refs or client_payload.
  const pipeStep = build.steps[pipeline]!;
  assert.equal(pipeStep.env?.PINNED_PROD_SHA, '${{ steps.freshness.outputs.production_sha }}');
  assert.equal(pipeStep.env?.PINNED_DRAFT_SHA, '${{ steps.freshness.outputs.remodeling_sha }}');
  assert.ok((pipeStep.run ?? '').includes('--production-sha "$PINNED_PROD_SHA" --remodeling-sha "$PINNED_DRAFT_SHA"'));

  const releaseText = fs.readFileSync(path.join(ROOT, '.github', 'workflows', 'release.yml'), 'utf8');
  assert.doesNotMatch(releaseText, /client_payload/, 'repository_dispatch payload must never be trusted as source authority');

  // Automated triggers (schedule, repository_dispatch) remain build-only; publish still requires explicit workflow_dispatch.
  assert.ok(releasePublish.if?.includes("needs.build.outputs.should_build == 'true'"));
  assert.ok(releasePublish.if?.includes("github.event_name == 'workflow_dispatch'"));
  assert.ok(releasePublish.if?.includes('inputs.publish_statistics == true'));
});

test('RS-AUTO-INTEGRITY-009 Phase C.0: both production publication paths run final publish eligibility immediately before Wrangler with no historical bypass', () => {
  for (const [label, job] of PUBLISH) {
    const download = index(job, `${label} artifact download`, (s) => (s.uses ?? '').startsWith('actions/download-artifact@'));
    const guard = index(job, `${label} guard`, runs('node scripts/guard-pages-target.ts'));
    const stale = index(job, `${label} stale check`, (s) => /git fetch --depth=1 origin main/.test(s.run ?? '') && /STALE_(DEPLOY|RELEASE)_BLOCKED/.test(s.run ?? ''));
    const eligibility = index(job, `${label} final publish eligibility`, runs('--verify-publish-eligible'));
    const deploy = index(job, `${label} deploy`, runs('pages deploy dist'));
    assert.ok(download < eligibility && guard < eligibility && stale < eligibility, `${label}: eligibility must run after download, guard and stale-main check`);
    assert.equal(eligibility, deploy - 1, `${label}: final eligibility check must run immediately before Wrangler upload`);

    const step = job.steps[eligibility]!;
    assert.equal(step.shell, 'bash', `${label}: bash shell for fail-closed eligibility step`);
    assert.equal(step.env?.GITHUB_TOKEN, '${{ secrets.GITHUB_TOKEN }}', label);
    assert.equal(step.env?.CLOUDFLARE_PAGES_PROJECT, '${{ vars.CLOUDFLARE_PAGES_PROJECT }}', label);
    assert.equal(step.env?.SITE_URL, '${{ vars.SITE_URL }}', label);
    assert.equal(step.env?.EXPECTED_SHA, '${{ github.sha }}', label);
    assert.ok(!(step.run ?? '').includes('${{'), `${label}: no inline expression interpolation in eligibility command`);
    for (const flag of ['--verify-publish-eligible', '--site-url "$SITE_URL"', '--pages-project "$CLOUDFLARE_PAGES_PROJECT"', '--expected-sha "$EXPECTED_SHA"', '--build-info dist/build-info.json', '--manifest artifacts/manifest.json', '--artifacts-dir artifacts']) {
      assert.ok((step.run ?? '').includes(flag), `${label}: missing flag ${flag}`);
    }
    assert.doesNotMatch(step.run ?? '', /--production-pinned|--remodeling-pinned/, `${label}: historical pin flags must never bypass production eligibility`);
  }
  // ci.yml push publication never passes --allow-recovery-publish or --allow-duplicate-noop.
  const ciElig = ciPublish.steps.find(runs('--verify-publish-eligible'))!;
  assert.doesNotMatch(ciElig.run ?? '', /--allow-recovery-publish|--allow-duplicate-noop/);
});

// ------------------------------------------------------------------ Phase C: autonomous publication workflow expression & safety contract

type ExprVal = string | boolean | null | undefined;
type ExprCtx = Record<string, unknown>;

/** Minimal GitHub Actions expression evaluator supporting ==, !=, &&, ||, !, (), literals and dotted context lookups. */
function evalGhaExpr(rawExpr: string, ctx: ExprCtx): ExprVal {
  const expr = rawExpr.trim().replace(/^\$\{\{\s*/, '').replace(/\s*\}\}$/, '');
  type Tok = { kind: 'op' | 'id' | 'str' | 'bool' | 'lp' | 'rp'; val: string };
  const tokens: Tok[] = [];
  let i = 0;
  while (i < expr.length) {
    const ch = expr[i]!;
    if (/\s/.test(ch)) { i++; continue; }
    const two = expr.slice(i, i + 2);
    if (two === '&&' || two === '||' || two === '==' || two === '!=') { tokens.push({ kind: 'op', val: two }); i += 2; continue; }
    if (ch === '!') { tokens.push({ kind: 'op', val: '!' }); i++; continue; }
    if (ch === '(') { tokens.push({ kind: 'lp', val: '(' }); i++; continue; }
    if (ch === ')') { tokens.push({ kind: 'rp', val: ')' }); i++; continue; }
    if (ch === "'") {
      let s = '';
      i++;
      while (i < expr.length && expr[i] !== "'") { s += expr[i++]; }
      assert.equal(expr[i], "'", `unterminated string in expression: ${expr}`);
      i++;
      tokens.push({ kind: 'str', val: s });
      continue;
    }
    if (/[A-Za-z_]/.test(ch)) {
      let id = '';
      while (i < expr.length && /[A-Za-z0-9_.-]/.test(expr[i]!)) { id += expr[i++]; }
      if (id === 'true' || id === 'false') tokens.push({ kind: 'bool', val: id });
      else tokens.push({ kind: 'id', val: id });
      continue;
    }
    throw new Error(`Unexpected token "${ch}" in GitHub Actions expression: ${expr}`);
  }

  let pos = 0;
  const peek = () => tokens[pos];
  const next = () => tokens[pos++];
  const truthy = (v: ExprVal): boolean => (typeof v === 'boolean' ? v : typeof v === 'string' ? v.length > 0 : Boolean(v));
  // GitHub Actions compares strings case-insensitively with == / !=.
  const ghaEqual = (a: ExprVal, b: ExprVal): boolean => {
    const na = a ?? '';
    const nb = b ?? '';
    if (typeof na === 'string' && typeof nb === 'string') return na.toLowerCase() === nb.toLowerCase();
    return na === nb;
  };
  const lookup = (dotted: string): ExprVal => {
    let cur: unknown = ctx;
    for (const part of dotted.split('.')) {
      if (cur && typeof cur === 'object' && part in (cur as Record<string, unknown>)) cur = (cur as Record<string, unknown>)[part];
      else return '';
    }
    return cur as ExprVal;
  };

  function parseOr(): ExprVal {
    let left = parseAnd();
    while (peek()?.kind === 'op' && peek()?.val === '||') {
      next();
      const right = parseAnd();
      left = truthy(left) ? left : right;
    }
    return left;
  }
  function parseAnd(): ExprVal {
    let left = parseEq();
    while (peek()?.kind === 'op' && peek()?.val === '&&') {
      next();
      const right = parseEq();
      left = truthy(left) ? right : false;
    }
    return left;
  }
  function parseEq(): ExprVal {
    let left = parseUnary();
    while (peek()?.kind === 'op' && (peek()?.val === '==' || peek()?.val === '!=')) {
      const op = next()!.val;
      const right = parseUnary();
      left = op === '==' ? ghaEqual(left, right) : !ghaEqual(left, right);
    }
    return left;
  }
  function parseUnary(): ExprVal {
    if (peek()?.kind === 'op' && peek()?.val === '!') {
      next();
      return !truthy(parseUnary());
    }
    return parsePrimary();
  }
  function parsePrimary(): ExprVal {
    const tok = next();
    assert.ok(tok, `unexpected end of expression: ${expr}`);
    if (tok.kind === 'lp') {
      const v = parseOr();
      assert.equal(next()?.kind, 'rp', `missing ')' in expression: ${expr}`);
      return v;
    }
    if (tok.kind === 'str') return tok.val;
    if (tok.kind === 'bool') return tok.val === 'true';
    if (tok.kind === 'id') return lookup(tok.val);
    throw new Error(`Unexpected token ${tok.kind}:${tok.val} in expression: ${expr}`);
  }
  const result = parseOr();
  assert.equal(pos, tokens.length, `unconsumed tokens at ${pos} in expression: ${expr}`);
  return result;
}

interface ReleaseScenario {
  event_name: string;
  event_action?: string;
  ref?: string;
  should_build?: 'true' | 'false';
  auto_publish_var?: string;
  publish_statistics?: boolean;
  allow_recovery_build?: boolean;
  production_sha?: string;
  remodeling_sha?: string;
  pages_project?: string;
  site_url?: string;
  should_deploy?: 'true' | 'false';
}

function makeCtx(s: ReleaseScenario): ExprCtx {
  const autoVar = s.auto_publish_var;
  return {
    github: {
      event_name: s.event_name,
      ref: s.ref ?? 'refs/heads/main',
      event: {
        action: s.event_action ?? '',
        inputs: {
          production_sha: s.production_sha ?? '',
          remodeling_sha: s.remodeling_sha ?? '',
        },
      },
    },
    inputs: {
      publish_statistics: s.publish_statistics ?? false,
      allow_recovery_build: s.allow_recovery_build ?? false,
    },
    vars: {
      CLOUDFLARE_PAGES_PROJECT: s.pages_project ?? 'reltroner-statistics',
      SITE_URL: s.site_url ?? 'https://statistics.reltroner.com',
      STATISTICS_AUTO_PUBLISH_ENABLED: autoVar ?? '',
    },
    needs: {
      build: {
        outputs: {
          should_build: s.should_build ?? 'true',
          auto_publish_authorized: isAutoPublishEnabled(autoVar) ? 'true' : 'false',
        },
      },
    },
    steps: {
      publish_eligibility: {
        outputs: {
          should_deploy: s.should_deploy ?? 'true',
        },
      },
    },
  };
}

test('RS-AUTO-INTEGRITY-009 Phase C (1-5, 7, 11, 13, 14): release.yml trigger matrix strictly gates autonomous publication and preserves manual path', () => {
  const pubIf = releasePublish.if!;
  const heldIf = release.jobs['not-configured']!.if!;
  const evalPub = (s: ReleaseScenario) => Boolean(evalGhaExpr(pubIf, makeCtx(s)));
  const evalHeld = (s: ReleaseScenario) => Boolean(evalGhaExpr(heldIf, makeCtx(s)));

  // 1 & 2. Variable absent, false, or invalid (including wrong case 'TRUE') -> build-only.
  for (const badVar of [undefined, '', 'false', 'TRUE', 'True', '1', 'yes', ' true ']) {
    for (const trigger of [{ event_name: 'schedule' }, { event_name: 'repository_dispatch', event_action: 'reltroner-source-changed' }]) {
      const sc: ReleaseScenario = { ...trigger, auto_publish_var: badVar };
      assert.equal(evalPub(sc), false, `publish must stay false for ${trigger.event_name} with var=${JSON.stringify(badVar)}`);
      assert.equal(evalHeld(sc), true, `not-configured must run for ${trigger.event_name} with var=${JSON.stringify(badVar)}`);
    }
  }

  // 3. Variable true + schedule + changed identity + main + exact project/domain -> publish eligible.
  const schedOk: ReleaseScenario = { event_name: 'schedule', auto_publish_var: 'true', should_build: 'true' };
  assert.deepEqual([evalPub(schedOk), evalHeld(schedOk)], [true, false]);

  // 4. Variable true + approved repository_dispatch -> eligible; unapproved dispatch action -> held.
  const dispatchOk: ReleaseScenario = { event_name: 'repository_dispatch', event_action: 'reltroner-source-changed', auto_publish_var: 'true' };
  assert.deepEqual([evalPub(dispatchOk), evalHeld(dispatchOk)], [true, false]);
  const dispatchUnapproved: ReleaseScenario = { event_name: 'repository_dispatch', event_action: 'other-event', auto_publish_var: 'true' };
  assert.deepEqual([evalPub(dispatchUnapproved), evalHeld(dispatchUnapproved)], [false, true]);

  // 5. Variable true + unchanged identity (should_build='false') -> clean no-op (neither publish nor held runs).
  for (const trigger of [{ event_name: 'schedule' }, { event_name: 'repository_dispatch', event_action: 'reltroner-source-changed' }]) {
    const noOp: ReleaseScenario = { ...trigger, auto_publish_var: 'true', should_build: 'false' };
    assert.deepEqual([evalPub(noOp), evalHeld(noOp)], [false, false]);
  }

  // 7. Historical build-only manual dispatch -> publish skipped, held runs; automated triggers never inherit input SHAs.
  const buildOnlyHist: ReleaseScenario = { event_name: 'workflow_dispatch', publish_statistics: false, production_sha: 'a'.repeat(40), remodeling_sha: 'b'.repeat(40), auto_publish_var: 'true' };
  assert.deepEqual([evalPub(buildOnlyHist), evalHeld(buildOnlyHist)], [false, true]);
  const freshnessStep = release.jobs.build!.steps.find((s) => s.id === 'freshness')!;
  assert.equal(evalGhaExpr(freshnessStep.env!.PROD_SHA!, makeCtx(buildOnlyHist)), 'a'.repeat(40));
  assert.equal(evalGhaExpr(freshnessStep.env!.PROD_SHA!, makeCtx({ ...schedOk, production_sha: 'a'.repeat(40) })), '');
  assert.equal(evalGhaExpr(freshnessStep.env!.DRAFT_SHA!, makeCtx({ ...dispatchOk, remodeling_sha: 'b'.repeat(40) })), '');

  // 11. Automatic recovery publication is strictly prohibited on schedule and repository_dispatch.
  const eligStep = releasePublish.steps.find((s) => s.id === 'publish_eligibility')!;
  for (const trigger of [schedOk, dispatchOk]) {
    const withRec: ReleaseScenario = { ...trigger, allow_recovery_build: true };
    assert.equal(Boolean(evalGhaExpr(freshnessStep.env!.ALLOW_RECOVERY!, makeCtx(withRec))), false);
    assert.equal(Boolean(evalGhaExpr(eligStep.env!.ALLOW_RECOVERY!, makeCtx(withRec))), false);
  }
  assert.equal(Boolean(evalGhaExpr(eligStep.env!.ALLOW_RECOVERY!, makeCtx({ event_name: 'workflow_dispatch', publish_statistics: true, allow_recovery_build: true }))), true);

  // 13. Wrong branch, wrong project, wrong domain, or pages.dev on automated triggers -> rejected.
  for (const rejected of [
    { ...schedOk, ref: 'refs/heads/feat/other' },
    { ...dispatchOk, ref: 'refs/heads/feat/other' },
    { ...schedOk, pages_project: 'reltroner-studio' },
    { ...schedOk, site_url: 'https://www.reltroner.com' },
    { ...schedOk, site_url: 'https://reltroner-statistics.pages.dev' },
    { ...dispatchOk, site_url: 'https://reltroner-statistics.pages.dev' },
  ]) {
    assert.deepEqual([evalPub(rejected), evalHeld(rejected)], [false, true], JSON.stringify(rejected));
  }

  // 14. Existing manual publication authorization stays preserved even when STATISTICS_AUTO_PUBLISH_ENABLED is absent or false.
  for (const autoVar of [undefined, 'false', 'true']) {
    for (const siteUrl of ['https://statistics.reltroner.com', 'https://reltroner-statistics.pages.dev']) {
      const manual: ReleaseScenario = { event_name: 'workflow_dispatch', publish_statistics: true, auto_publish_var: autoVar, site_url: siteUrl };
      assert.deepEqual([evalPub(manual), evalHeld(manual)], [true, false], `manual ${siteUrl} var=${autoVar}`);
    }
  }
});

test('RS-AUTO-INTEGRITY-009 Phase C (6, 12): structured duplicate no-op skips Wrangler & verifiers cleanly without continue-on-error or exit suppression', () => {
  // 12. publish depends on build with no always()/failure() bypass so any failed regression gate skips publication.
  assert.equal(releasePublish.needs, 'build');
  assert.doesNotMatch(releasePublish.if ?? '', /\b(always|failure|cancelled)\s*\(/i);

  // 6. publish_eligibility enables --allow-duplicate-noop ONLY for automated triggers, never manual workflow_dispatch.
  const eligStep = releasePublish.steps.find((s) => s.id === 'publish_eligibility')!;
  assert.ok(eligStep, 'publish_eligibility step id must exist');
  assert.ok((eligStep.run ?? '').includes('--github-output "$GITHUB_OUTPUT"'));
  assert.ok((eligStep.run ?? '').includes('--step-summary "$GITHUB_STEP_SUMMARY"'));
  assert.ok((eligStep.run ?? '').includes('--allow-duplicate-noop'));
  assert.equal(Boolean(evalGhaExpr(eligStep.env!.ALLOW_DUPLICATE_NOOP!, makeCtx({ event_name: 'schedule' }))), true);
  assert.equal(Boolean(evalGhaExpr(eligStep.env!.ALLOW_DUPLICATE_NOOP!, makeCtx({ event_name: 'repository_dispatch', event_action: 'reltroner-source-changed' }))), true);
  assert.equal(Boolean(evalGhaExpr(eligStep.env!.ALLOW_DUPLICATE_NOOP!, makeCtx({ event_name: 'workflow_dispatch', publish_statistics: true }))), false);

  // When should_deploy='false' (verified duplicate no-op), Wrangler deploy, capture, verify-deployment and remote MCP are ALL skipped.
  const deployStep = releasePublish.steps.find(runs('pages deploy dist'))!;
  const captureStep = releasePublish.steps.find((s) => s.run === CAPTURE_RUN)!;
  const verifyStep = releasePublish.steps.find(runs('node scripts/verify-deployment.ts'))!;
  const mcpStep = releasePublish.steps.find((s) => s.run === MCP_RUN)!;
  for (const [label, step] of [['deploy', deployStep], ['capture', captureStep], ['verify', verifyStep], ['mcp', mcpStep]] as const) {
    assert.ok(step.if, `${label} must be gated by publish_eligibility should_deploy`);
    assert.equal(Boolean(evalGhaExpr(step.if!, makeCtx({ event_name: 'schedule', should_deploy: 'false' }))), false, `${label} must skip on duplicate no-op`);
    assert.equal(Boolean(evalGhaExpr(step.if!, makeCtx({ event_name: 'schedule', should_deploy: 'true' }))), true, `${label} must run when eligible`);
  }

  // Zero continue-on-error, broad || true, or exit-code suppression in ci.yml or release.yml.
  for (const [file, wf] of [['ci.yml', ci], ['release.yml', release]] as const) {
    for (const [jobName, job] of Object.entries(wf.jobs)) {
      for (const step of job.steps) {
        assert.notEqual(step['continue-on-error'], true, `${file} ${jobName} must not use continue-on-error`);
        assert.doesNotMatch(step.run ?? '', /\|\|\s*true\b/, `${file} ${jobName} must not use broad || true suppression`);
      }
    }
  }
});
