# 🌌 Reltroner Statistics

**Civilizational Data & Creative Systems Intelligence Observatory** for the Asthortera universe: production-canon statistics, read-only cross-repository drift forensics, an evidence-backed knowledge & narrative systems graph, creative consistency auditing, story refactoring & canon remodeling labs, and eight-format reporting. Every value carries its source repository, commit, file and field.

## 🌐 Live Deployment

[https://statistics.reltroner.com/](https://statistics.reltroner.com/)

The deployed build identity can be checked at [`/build-info.json`](https://statistics.reltroner.com/build-info.json); a repository commit is not automatically proof of which build is live.

## Source authority

| Source | Role | Access |
|---|---|---|
| Verified live deployment of Reltroner Studio | What is actually live | Verified only from a live build identifier; currently **`DEPLOYMENT_UNVERIFIED`** |
| [Reltroner/reltroner-studio](https://github.com/Reltroner/reltroner-studio) `main` | Production source candidate, authoritative for statistics | Read-only, GitHub API |
| [Reltroner/reltroner-studio-remodeling](https://github.com/Reltroner/reltroner-studio-remodeling) `main` | Drafts and proposals, comparison only | Read-only, GitHub API |
| **Reltroner Statistics** (this repository) | Analysis, QA, visualization, exports | Owns only its own build output |

Production main is never presented as the deployed commit. Remodeling values are always labeled `PROPOSED`. Nothing here writes to either Studio repository.

Composition follows the same rule. `/statistics/species` reads primary ancestry from production main (national shares `CANON_OBSERVED`, residents = population × share / 100 `CANON_DERIVED`; primary ancestry is not a species taxonomy). `/statistics/spatial` reads the Spatial 3D records that exist only in remodeling main (creator-ratified there, not published, so `PROPOSED`); surface shares use national land, habitat shares use unique residents, and polygons or km³ volumes stay unassigned. `/assistant` answers deterministically from the published evidence index and labels every statement with its status; its optional generated explanation (`functions/api/assistant.ts`) is off unless the owner configures a provider, server-side secrets and a rate limiter.

## Asthortera v2.8 fashion canon promotion

The creator-ratified qualitative fashion update is sourced from [Remodeling PR #11](https://github.com/Reltroner/reltroner-studio-remodeling/pull/11) and its [passing Canon QA](https://github.com/Reltroner/reltroner-studio-remodeling/actions/runs/48509268826). [Studio PR #31](https://github.com/Reltroner/reltroner-studio/pull/31) is the downstream canon promotion candidate; it must be merged into Studio main before a production refresh is accepted. The regular pipeline already ingests both principle documents and all national Markdown profiles in scope. Fashion descriptions remain qualitative, not invented prevalence observations or a second canon ledger.

For a read-only qualification of the explicitly pinned **candidate** pair (not deployment or merged production proof):

```powershell
npm run verify:fashion-source -- --production-sha 0c6fccc3257ea62dafad078f9a06f3ef94075063 --remodeling-sha f5976582669f031cf34d347ebefa1e681f150368
```

The check requires matching Master v2.8, the 19 R entries in the specialized register, and exact national fashion sections derived from the pinned NCCM roster. It reports both source identities and the 21 path/blob pairs and exits nonzero on mismatch. One known local catalog-link adaptation is accepted; other content differences fail this qualification. No percentages are inferred and no source is written. It intentionally qualifies this release pair, not arbitrary future Master versions.

After Studio PR #31 is merged, resolve Studio main and remodeling main through the existing release workflow (or the regular scheduled freshness check), build and verify with its existing gates, and compare the deployed build identifier independently. Do not pin a PR branch as production authority for publication. No changes to deployment or write-back permissions are necessary.

## How it works

```text
GitHub API (read-only, pinned SHAs)
  commit → tree (root tree SHA recomputed) → blobs (each verified against its Git blob SHA)
    → comparator (rules P0R-2.0.0): file identity, JSON field diff, markdown section diff
    → observations (NCCM V6.5 canon + evidence-verified prose anchors), 13 QA identities
    → typed knowledge & narrative graph (DEFINES, DEPENDS_ON, DERIVED_FROM, REFERENCES, MENTIONS, SUPERSEDES, PROPOSES_CHANGE_TO + 11 narrative relation types)
    → creative intelligence engine (entity extraction, 12-category consistency audit, opportunity ranking, story refactoring plans, canon remodeling scenarios & Reltronland/Depcutland case study)
    → Python analytics (descriptive, correlation, K-Means/DBSCAN/PCA, robust outliers, history coverage)
    → contract validation (Zod ⇄ JSON Schema) → artifacts/ (previous run kept in artifacts.previous/)
  → Astro static site (React islands across /statistics, /analysis, /drift, /graph, /creative, /reports, /methodology) → PDFs printed from the HTML reports → CSP headers, link validation
```

- **Determinism.** The pinned pair `f54f947…`/`1887e5d…` yields 448 compared paths (393 identical, 41 changed, 1 production-only, 13 remodeling-only), 422 JSON field findings and semantic digest `8f3ddad3…`, identical on Windows and Ubuntu (CI verifies both).
- **Statuses.** `CANON_OBSERVED`, `CANON_DERIVED`, `MODEL_ESTIMATE`, `SCENARIO`, `PROPOSED`, `ARCHIVED`, `INSUFFICIENT_DATA`. Null is never zero; nothing is interpolated.
- **Exports.** JSON, CSV, XLSX, TXT, Markdown, HTML, PDF and XML are equally selectable. One finding in one format downloads directly; anything else is a ZIP with `MANIFEST.json` and `SHA256SUMS.txt`. The PDF is printed from the same HTML; XML validates against `analytics/schemas/report.xsd`.

## Layout

| Path | Contents |
|---|---|
| `src/domain/` | Source identities, statuses, calendar (BAC), indicators, observation, knowledge graph, calculator (`calculator.ts`), and creative intelligence domain models; impact traversal & proposal lifecycle |
| `src/engine/` | Comparator, JSON/markdown diff, evidence rules, QA identities, graph builder, calculator export/handoff (`calculator/`), and `creative-intelligence/` / `decision-intelligence/` |
| `src/api/` | Read-only intelligence API & stateless MCP gateway adapters (`contract.ts`, `service.ts`, `http.ts`, `mcp.ts`, `discovery.ts`) shared by `/api/v1/*`, `/mcp`, `/llms.txt`, `/ai/*.json`, and `/openapi.json` |
| `functions/` | Cloudflare Pages Functions: `/api/v1/[[path]].ts` (REST), `/mcp.ts` (stateless Streamable HTTP MCP), and `/api/assistant.ts` (fail-closed optional explanation) |
| `src/adapters/` | GitHub client, verified object cache, snapshot loader, deployment verification |
| `src/contracts/` | Zod contracts (generate `analytics/schemas/*.schema.json`) |
| `src/export/` | Report model, creative report adapter, eight renderers, XLSX writer, deterministic ZIP bundler |
| `src/pages`, `src/components`, `src/features`, `src/layouts`, `src/styles`, `src/lib` | Astro site, React islands, design tokens |
| `analytics/python/` | `reltroner_analytics` package, `pyproject.toml`, hash-pinned `requirements.lock`, tests |
| `scripts/` | Pipeline, baseline gate, build, PDF printing, post-build hardening, preview server |
| `tests/unit`, `tests/e2e` | Node unit tests, Playwright browser tests |

## Development (Windows PowerShell)

Requirements: Node.js ≥ 22.22, Python ≥ 3.12, Git; Microsoft Edge or Playwright Chromium for PDFs and browser tests.

```powershell
cd C:\Projects\reltroner-statistics
npm ci
python -m venv .venv; .\.venv\Scripts\python -m pip install --require-hashes -r analytics\python\requirements.lock
$env:GITHUB_TOKEN = (gh auth token)   # process-local, never written to disk
npm run verify:baseline                # determinism gate for the pinned pair
npm run pipeline                       # read both sources at their current main, pinned at resolution
npm run build                          # site + PDFs + headers + link validation
npm run verify:runtime                 # wrangler pages functions build + workerd /api/v1/* & /mcp check
npm test; npm run test:py; npm run test:e2e
npm run preview                        # http://127.0.0.1:4173 with production headers (static only)
```

`./scripts/audit-local.ps1` runs the gate, pipeline, tests and build in one step. The AI surface (`/llms.txt`, `/ai/manifest.json`, `/openapi.json`, `/api/v1/*` and `/mcp`) was introduced by RS-AI-API-001 ([PR #6](https://github.com/Reltroner/reltroner-statistics/pull/6)). Research-pack coverage, evidence drill-down and exploration candidates come from RS-CREATIVE-QUALITY-003 ([PR #8](https://github.com/Reltroner/reltroner-statistics/pull/8)); `node scripts/evaluate-creative-quality.ts` prints the deterministic diagnostics for a built site. Every public page also has a machine-readable mirror under `/ai/pages/` and three page tools (`resolve_statistics_page`, `read_statistics_page`, `read_statistics_section`) from RS-AI-PAGE-004 ([PR #9](https://github.com/Reltroner/reltroner-statistics/pull/9)).

Engineering documents are kept outside Git (`docs/` is ignored). Reviewer-facing acceptance evidence for each change lives in its pull request description.

## Controlled Write-Back Governance (`RS-WB-GOV-001`, Phase E.2 / E.3)

Reltroner Statistics implements **default-disabled** controlled write-back engineering contracts (Phase E.2) and **read-only** closed-loop verification (Phase E.3) under owner-approved governance design `RS-WB-GOV-001` (`WB-G01`–`WB-G08` design-approved; `WB-G09` owner-ratified for the initial operational pilot). **Live write-back remains disabled (`STATISTICS_WRITE_BACK_ENABLED` is unset), zero source write credentials are provisioned, and zero source writes are performed.**

- **Target & Rule Scope (`WB-G01`, `WB-G02`):** Future draft-PR scope is restricted strictly to `Reltroner/reltroner-studio` `content/factions/*.md` `NCCM_V6_5_CANON_C_AUTOGENERATED` derived cells for `PROFILE_ANCESTRY_DERIVED_HEADCOUNT` and `PROFILE_HABITAT_DERIVED_RESIDENTS` only. `Reltroner/reltroner-studio-remodeling` remains strictly read-only. Authoritative inputs and narrative prose are never modified.
- **Credential & Environment Isolation (`WB-G03`–`WB-G05`):** Future credential architecture requires a dedicated repository-scoped GitHub App (`Reltroner Statistics Write-Back`) with minimal permissions (`metadata:read`, `contents:write`, `pull_requests:write`), zero main-branch protection bypass, a protected `statistics-write-back` environment, exact verified `plan_digest` binding, and a 15-point fail-closed governance preflight. Public REST (`/api/v1/*`), MCP (`/mcp`), and ordinary read-only analysis never access privileged credentials.
- **Trigger, Limits & Kill Switch (`WB-G06`–`WB-G09`):** `.github/workflows/write-back.yml` supports manual dispatch and a bounded daily read-only check that remains a clean `WRITE_BACK_DISABLED` no-op unless `STATISTICS_WRITE_BACK_ENABLED` equals exact lowercase `true` (completely independent of `STATISTICS_AUTO_PUBLISH_ENABLED=true`). Mandatory owner-ratified pilot limits: **`max_prs_per_run = 1`** and **`max_open_bot_prs_global = 1` (`WB-G09`)** across complete paginated PR discovery and verified authentic bot-actor ownership (counting all authentic open Statistics-owned PRs in `Reltroner/reltroner-studio` regardless of issue, country, rule, draft status, or staleness; failing closed if discovery/ownership verification is incomplete; revalidated inside the serialized privileged boundary before consequential writes; never auto-closing, merging, rebasing, overwriting, or deleting an existing PR). Draft PR only on `bot/statistics-generated-fix/*`, zero direct `main` writes, zero force-push, and zero auto-merge.
- **Autonomous Read-Only Closed-Loop Reconciliation (Phase E.3):** `.github/workflows/closed-loop-reconcile.yml` and `node scripts/reconcile-closed-loop.ts --mode live` (with explicit `--mode local` separation) autonomously retrieve retained `write-back.yml` receipts from trusted `main` runs, verify deployed `https://statistics.reltroner.com` cross-file SHA/digest parity, inspect read-only Studio PR & merge-commit ancestry evidence, and require exact lineage + target-field invariant `EXECUTED_PASS` + Phase D.5 `RESOLVED_VERIFIED` before emitting `CLOSED_VERIFIED_RESOLVED` — distinguishing `MERGED_AWAITING_ANALYSIS`, `MERGED_NOT_RESOLVED`, `CLOSED_COVERAGE_LOST_UNVERIFIED`, `REOPENED_REGRESSION` (strictly requiring prior verified resolution), `PARTIAL_OPERATION_UNRESOLVED`, `VERIFIED_EMPTY_HISTORY`, `NO_WRITE_BACK_ACTIONS_TO_RECONCILE`, and `HISTORY_UNAVAILABLE` without any source writes, PR mutations, or write credentials (operational even while `STATISTICS_WRITE_BACK_ENABLED` is disabled).
- **Activation Blocker Inventory & Runbook:** Live write-back remains blocked by 8 explicit owner-controlled prerequisites (Studio `main` protection, Statistics `main`/workflow protection, zero-bot-bypass verification, GitHub App creation/installation, short-lived App installation-token minter provisioning/wiring, protected `statistics-write-back` environment creation, explicit `STATISTICS_WRITE_BACK_ENABLED=true` authorization, and organic pilot closed-loop proof). The complete `WB-G01`–`WB-G09` register, 8-point Activation Blocker Inventory, proposed settings, and emergency suspension runbook live in `docs/RS-WB-GOV-001-WRITE-BACK-GOVERNANCE-AND-RUNBOOK.md` (local git-ignored engineering documentation).

## Publication

The deployment target is the **dedicated Cloudflare Pages** project `reltroner-statistics`, with its separately authorized public hostname **`https://statistics.reltroner.com`**. No Studio, LMS, HRM, apex, `www`, or nameserver changes are part of this repository's deployment. The CI workflow builds the exact GitHub `main` SHA, validates contracts, Python analytics, browsers, static links and PDF exports, then *only after the external Cloudflare project and active custom domain are configured* automatically publishes that successful CI artifact to Statistics Pages and checks the live `/build-info.json` commit/digest identity. An initial DNS-free `pages.dev` bootstrap and manual release are also available. Missing Pages credentials, custom-domain association, or GitHub production environment approvals intentionally block publication. **Do not interpret passing CI as confirmation of a live deployment.** The isolated setup, fail-closed guard, synchronization CLI and live verification were introduced by RC-DEPLOY-02 ([PR #2](https://github.com/Reltroner/reltroner-statistics/pull/2)) and hardened by RS-DEPLOY-SHA-005 ([PR #11](https://github.com/Reltroner/reltroner-statistics/pull/11)).

## License

Custom **Reltroner Statistics License**; see [LICENSE.md](LICENSE.md) and the original [Reltroner Studio license](https://github.com/Reltroner/reltroner-studio/blob/main/LICENSE.md). Creative universe names, data, texts and related IP remain protected by the creator's terms.

All content in this repository is **© 2026 by Rei Reltroner**.  
Unauthorized reproduction or plagiarism of **Reltronland**, **Asthortera**, or any affiliated fictional entities is strictly prohibited.

---

📝 License: [Reltroner Studio Legal Declaration (IPFS)](https://bafybeib3wnhcrc4e3lg2f7wdiew3hrpwumdigsa5ltm3v5ap23l7apszv4.ipfs.w3s.link/reltroner-studio-legal-declaration.pdf), [Reltroner Studio Legal Declaration (ArDrive)](https://app.ardrive.io/#/file/021c69cf-e79c-4f7b-8106-4094a98e04bb/view)

![License](https://img.shields.io/badge/license-Custom-red)

---

> "We build realities not to escape the world, but to understand it."
