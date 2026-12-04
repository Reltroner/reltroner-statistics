/**
 * RS-AUTO-INTEGRITY-009 Phase E.2 — Narrowly Typed, Least-Privilege GitHub Write-Back Adapter.
 *
 * Isolates all privileged GitHub REST calls behind a strict, typed interface with structural
 * prohibitions:
 *  - Authorized repository ONLY: `Reltroner/reltroner-studio`.
 *  - Authorized target paths ONLY: `content/factions/<slug>.md` (never workflows, secrets, scripts, or `..`).
 *  - Authorized branches ONLY: bot-owned `bot/statistics-generated-fix/*` (NEVER `main`, NEVER force-push).
 *  - Authorized PR mode ONLY: `draft: true`, `base: 'main'`.
 *  - NO merge method, NO main-branch commit method, NO branch-deletion method, NO workflow-edit method.
 *  - Explicit compare-and-swap blob SHA on file update (`sha: expectedOriginalBlobSha`).
 *  - Strict error sanitization so tokens/credentials never appear in thrown errors or logs.
 */
import { SHA_RE } from '../domain/source.ts';
import {
  AUTHORIZED_STUDIO_PROFILE_PATH_RE,
  BOT_BRANCH_NAME_RE,
  WRITE_BACK_GOVERNANCE_POLICY,
  WriteBackGitHubApiError,
  validateGitHubAppTokenGrant,
  type CommitSingleFileParams,
  type CreateDraftPrParams,
  type ExistingPullRequestSummary,
  type OpenPullRequestDiscoveryResult,
  type WriteBackGitHubAdapter,
  type WriteBackTokenGrant,
  type WriteBackTokenProvider,
} from '../domain/write-back.ts';
import { sanitizeDiagnosticText } from '../engine/diagnostics.ts';

export {
  AUTHORIZED_STUDIO_PROFILE_PATH_RE,
  BOT_BRANCH_NAME_RE,
  WriteBackGitHubApiError,
  validateGitHubAppTokenGrant,
  type CommitSingleFileParams,
  type CreateDraftPrParams,
  type ExistingPullRequestSummary,
  type OpenPullRequestDiscoveryResult,
  type WriteBackGitHubAdapter,
  type WriteBackTokenGrant,
  type WriteBackTokenProvider,
};

function makeApiError(status: number, rawMessage: string, ambiguous = false): WriteBackGitHubApiError {
  return new WriteBackGitHubApiError(status, sanitizeDiagnosticText(rawMessage, 600), ambiguous);
}

function assertAuthorizedRepository(repository: string): void {
  if (repository !== WRITE_BACK_GOVERNANCE_POLICY.authorized_repository) {
    throw makeApiError(
      403,
      `POLICY_VIOLATION: unauthorized target repository "${repository}"; only ${WRITE_BACK_GOVERNANCE_POLICY.authorized_repository} is permitted.`,
    );
  }
}

function assertBotOwnedBranch(branchName: string): void {
  if (
    branchName === 'main'
    || branchName === 'master'
    || !branchName.startsWith(WRITE_BACK_GOVERNANCE_POLICY.bot_branch_prefix)
    || !BOT_BRANCH_NAME_RE.test(branchName)
    || branchName.includes('..')
  ) {
    throw makeApiError(
      403,
      `POLICY_VIOLATION: branch "${branchName}" is outside bot-owned scope (${WRITE_BACK_GOVERNANCE_POLICY.bot_branch_prefix}*); direct main writes are strictly prohibited.`,
    );
  }
}

function assertAuthorizedTargetPath(targetPath: string): void {
  if (!AUTHORIZED_STUDIO_PROFILE_PATH_RE.test(targetPath) || targetPath.includes('..')) {
    throw makeApiError(
      403,
      `POLICY_VIOLATION: target path "${targetPath}" is outside authorized generated country profile scope (content/factions/*.md).`,
    );
  }
}

export interface GitHubRestWriteBackAdapterOptions {
  /** Short-lived least-privilege token (e.g., repository-scoped GitHub App installation token). Never logged. */
  token: string;
  fetchImpl?: typeof fetch;
  baseUrl?: string;
  /** Safety page ceiling for paginated open PR discovery (WB-G09); exceeding it returns complete=false (fail closed). */
  maxDiscoveryPages?: number;
}

function hasRelNextLink(linkHeader: string | null): boolean {
  if (!linkHeader) return false;
  return /<[^>]+>\s*;\s*rel="next"/i.test(linkHeader);
}

/**
 * Real GitHub REST implementation of `WriteBackGitHubAdapter`.
 * Never stores credentials on disk, never logs tokens, and structurally blocks direct main writes,
 * unauthorized repositories/paths, non-draft PRs, force-pushes, automatic merges, and PR auto-closing.
 */
export function createGitHubRestWriteBackAdapter(opts: GitHubRestWriteBackAdapterOptions): WriteBackGitHubAdapter {
  const token = opts.token.trim();
  if (!token) {
    throw makeApiError(401, 'Missing short-lived write-back credential token.');
  }
  const fetchImpl = opts.fetchImpl ?? globalThis.fetch.bind(globalThis);
  const baseUrl = (opts.baseUrl ?? 'https://api.github.com').replace(/\/+$/, '');
  const maxDiscoveryPages = Math.max(1, opts.maxDiscoveryPages ?? 20);

  async function requestJson<T>(
    method: 'GET' | 'POST' | 'PUT',
    apiPath: string,
    body?: unknown,
  ): Promise<{ status: number; data: T | null; headers: Headers }> {
    let res: Response;
    try {
      res = await fetchImpl(`${baseUrl}${apiPath}`, {
        method,
        headers: {
          Accept: 'application/vnd.github+json',
          'X-GitHub-Api-Version': '2022-11-28',
          'User-Agent': 'reltroner-statistics-controlled-write-back',
          Authorization: `Bearer ${token}`,
          ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
        },
        ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      throw makeApiError(0, `Ambiguous network error during ${method} ${apiPath}: ${msg}`, true);
    }

    if (res.status === 404) {
      return { status: 404, data: null, headers: res.headers };
    }
    if (!res.ok) {
      const errText = await res.text().catch(() => '');
      const ambiguous = res.status >= 500 || res.status === 408 || res.status === 504;
      throw makeApiError(
        res.status,
        `GitHub API ${res.status} on ${method} ${apiPath}: ${errText.slice(0, 300)}`,
        ambiguous,
      );
    }
    const parsed = (await res.json()) as T;
    return { status: res.status, data: parsed, headers: res.headers };
  }

  return {
    async getBranchHead(repository: string, branch: string): Promise<{ sha: string } | null> {
      assertAuthorizedRepository(repository);
      if (!/^[A-Za-z0-9._\/-]{1,120}$/.test(branch) || branch.includes('..')) {
        throw makeApiError(400, `Invalid branch name "${branch}".`);
      }
      const encoded = branch.split('/').map(encodeURIComponent).join('/');
      const { data } = await requestJson<{ object?: { sha?: string } }>('GET', `/repos/${repository}/git/ref/heads/${encoded}`);
      const sha = data?.object?.sha;
      return sha && SHA_RE.test(sha) ? { sha } : null;
    },

    async getFileBlobSha(repository: string, targetPath: string, ref: string): Promise<{ blob_sha: string } | null> {
      assertAuthorizedRepository(repository);
      assertAuthorizedTargetPath(targetPath);
      const encodedPath = targetPath.split('/').map(encodeURIComponent).join('/');
      const { data } = await requestJson<{ sha?: string }>('GET', `/repos/${repository}/contents/${encodedPath}?ref=${encodeURIComponent(ref)}`);
      const sha = data?.sha;
      return sha && SHA_RE.test(sha) ? { blob_sha: sha } : null;
    },

    async listOpenPullRequests(repository: string): Promise<OpenPullRequestDiscoveryResult> {
      assertAuthorizedRepository(repository);
      type RawPull = {
        number: number;
        html_url: string;
        state: 'open' | 'closed';
        draft?: boolean;
        title: string;
        body?: string | null;
        user?: { login?: string; type?: string } | null;
        head: { ref: string; sha: string; repo?: { full_name?: string } | null };
        base: { ref: string };
      };
      const seen = new Map<number, ExistingPullRequestSummary>();
      let page = 1;
      let pagesFetched = 0;

      while (true) {
        const { data, headers } = await requestJson<RawPull[]>(
          'GET',
          `/repos/${repository}/pulls?state=open&per_page=100&page=${page}`,
        );
        pagesFetched += 1;
        if (!Array.isArray(data)) {
          return {
            pull_requests: [...seen.values()],
            complete: false,
            pages_fetched: pagesFetched,
            incomplete_reason: `GitHub open PR discovery page ${page} returned a non-array response.`,
          };
        }
        for (const pr of data) {
          const rawType = pr.user?.type;
          const authorType: ExistingPullRequestSummary['author_type'] =
            rawType === 'Bot' || rawType === 'User' || rawType === 'Organization' ? rawType : 'Unknown';
          seen.set(pr.number, {
            number: pr.number,
            url: pr.html_url,
            state: pr.state,
            draft: Boolean(pr.draft),
            title: pr.title,
            body: pr.body ?? '',
            head_ref: pr.head.ref,
            head_sha: pr.head.sha,
            base_ref: pr.base.ref,
            author_login: pr.user?.login ?? '',
            author_type: authorType,
            head_repo_full_name: pr.head.repo?.full_name ?? '',
          });
        }
        const linkNext = hasRelNextLink(headers.get('link'));
        const moreLikely = linkNext || data.length >= 100;
        if (!moreLikely) {
          return {
            pull_requests: [...seen.values()],
            complete: true,
            pages_fetched: pagesFetched,
            incomplete_reason: null,
          };
        }
        if (page >= maxDiscoveryPages) {
          return {
            pull_requests: [...seen.values()],
            complete: false,
            pages_fetched: pagesFetched,
            incomplete_reason: `Open PR discovery reached pagination ceiling (${maxDiscoveryPages} page(s)) while additional pages remain.`,
          };
        }
        page += 1;
      }
    },

    async createBranch(
      repository: 'Reltroner/reltroner-studio',
      branchName: string,
      baseSha: string,
    ): Promise<{ ref: string; sha: string }> {
      assertAuthorizedRepository(repository);
      assertBotOwnedBranch(branchName);
      if (!SHA_RE.test(baseSha)) {
        throw makeApiError(400, 'Expected 40-hex base commit SHA for branch creation.');
      }
      const { data } = await requestJson<{ ref?: string; object?: { sha?: string } }>(
        'POST',
        `/repos/${repository}/git/refs`,
        { ref: `refs/heads/${branchName}`, sha: baseSha },
      );
      if (!data?.ref || !data.object?.sha || !SHA_RE.test(data.object.sha)) {
        throw makeApiError(502, 'GitHub branch creation returned an unverified response.', true);
      }
      return { ref: data.ref, sha: data.object.sha };
    },

    async commitSingleFileOnBotBranch(params: CommitSingleFileParams): Promise<{ commit_sha: string; content_blob_sha: string }> {
      assertAuthorizedRepository(params.repository);
      assertBotOwnedBranch(params.branch);
      assertAuthorizedTargetPath(params.path);
      if (!SHA_RE.test(params.expected_original_blob_sha)) {
        throw makeApiError(400, 'Expected 40-hex compare-and-swap blob SHA.');
      }
      const encodedPath = params.path.split('/').map(encodeURIComponent).join('/');
      const base64Content = Buffer.from(params.content_bytes).toString('base64');
      // Uses explicit `sha` compare-and-swap so GitHub rejects with 409 if the blob changed concurrently.
      const { data } = await requestJson<{
        commit?: { sha?: string };
        content?: { sha?: string };
      }>('PUT', `/repos/${params.repository}/contents/${encodedPath}`, {
        message: params.commit_message,
        content: base64Content,
        sha: params.expected_original_blob_sha,
        branch: params.branch,
      });
      const commitSha = data?.commit?.sha;
      const contentBlobSha = data?.content?.sha;
      if (!commitSha || !SHA_RE.test(commitSha) || !contentBlobSha || !SHA_RE.test(contentBlobSha)) {
        throw makeApiError(502, 'GitHub file commit returned an unverified response.', true);
      }
      return { commit_sha: commitSha, content_blob_sha: contentBlobSha };
    },

    async createDraftPullRequest(params: CreateDraftPrParams): Promise<{ number: number; url: string; draft: boolean; head_ref: string; base_ref: string }> {
      assertAuthorizedRepository(params.repository);
      assertBotOwnedBranch(params.head_branch);
      if (params.base_branch !== 'main') {
        throw makeApiError(403, `POLICY_VIOLATION: base branch must be "main", received "${params.base_branch}".`);
      }
      if (params.draft !== true) {
        throw makeApiError(403, 'POLICY_VIOLATION: Phase E.2 pull requests must always be created with draft=true.');
      }
      const { data } = await requestJson<{
        number?: number;
        html_url?: string;
        draft?: boolean;
        head?: { ref?: string };
        base?: { ref?: string };
      }>('POST', `/repos/${params.repository}/pulls`, {
        title: params.title,
        body: params.body,
        head: params.head_branch,
        base: 'main',
        draft: true,
        maintainer_can_modify: true,
      });
      if (typeof data?.number !== 'number' || !data.html_url || data.draft !== true) {
        throw makeApiError(502, 'GitHub draft PR creation did not confirm a draft pull request.', true);
      }
      return {
        number: data.number,
        url: data.html_url,
        draft: true,
        head_ref: data.head?.ref ?? params.head_branch,
        base_ref: data.base?.ref ?? 'main',
      };
    },
  };
}
