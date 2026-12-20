import { sanitizeText } from "./sanitize.js";

export type PullRequestInfo = {
  number: number;
  url: string;
  state: "open" | "closed" | "merged";
  head: string;
  base: string;
};

export type GitHubRepo = { owner: string; repo: string };

export function parseGitHubRepo(input: string): GitHubRepo {
  const trimmed = input.trim().replace(/^https?:\/\/github\.com\//, "").replace(/\.git$/, "");
  const parts = trimmed.split("/");
  if (parts.length !== 2 || !parts[0] || !parts[1] || !/^[A-Za-z0-9_.-]+$/.test(parts[0]) || !/^[A-Za-z0-9_.-]+$/.test(parts[1])) {
    throw new Error("Invalid GITHUB_REPO. Expected \"owner/repo\" with valid GitHub name characters.");
  }
  return { owner: parts[0], repo: parts[1] };
}

type GitHubOpts = { token: string; repo: GitHubRepo; apiBase?: string };

async function ghFetch<T>(opts: GitHubOpts, path: string, init?: { method?: string; body?: unknown }): Promise<T> {
  const base = (opts.apiBase ?? "https://api.github.com").replace(/\/+$/, "");
  const url = `${base}${path}`;
  const res = await fetch(url, {
    method: init?.method ?? "GET",
    headers: {
      Accept: "application/vnd.github+json",
      Authorization: `Bearer ${opts.token}`,
      "X-GitHub-Api-Version": "2022-11-28",
      ...(init?.body ? { "Content-Type": "application/json" } : {})
    },
    body: init?.body ? JSON.stringify(init.body) : undefined
  });
  const text = await res.text();
  if (!res.ok) {
    throw new Error(`GitHub API ${res.status} ${res.statusText} ${init?.method ?? "GET"} ${path}: ${sanitizeText(text, 500)}`);
  }
  return (text ? JSON.parse(text) : {}) as T;
}

export async function findPrForBranch(opts: GitHubOpts, branch: string): Promise<PullRequestInfo | null> {
  const { owner, repo } = opts.repo;
  const ownerPath = encodeURIComponent(owner);
  const repoPath = encodeURIComponent(repo);
  const prs = await ghFetch<Array<any>>(opts, `/repos/${ownerPath}/${repoPath}/pulls?state=all&head=${encodeURIComponent(owner + ":" + branch)}&per_page=100`);
  const matches = prs.filter((pr) => pr?.head?.ref === branch).map(mapPr);
  return matches.find((pr) => pr.state === "open") ?? matches[0] ?? null;
}

export const findOpenPrForBranch = findPrForBranch;

export async function createPullRequest(opts: GitHubOpts, params: { title: string; head: string; base: string; body: string }): Promise<PullRequestInfo> {
  const { owner, repo } = opts.repo;
    const pr = await ghFetch<any>(opts, `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/pulls`, {
    method: "POST",
    body: { title: params.title, head: params.head, base: params.base, body: params.body }
  });
  return mapPr(pr);
}

export async function getPullRequest(opts: GitHubOpts, number: number): Promise<PullRequestInfo> {
  const { owner, repo } = opts.repo;
  const pr = await ghFetch<any>(opts, `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/pulls/${requirePrNumber(number)}`);
  return mapPr(pr);
}

export async function mergePullRequest(opts: GitHubOpts, number: number, commitTitle: string): Promise<void> {
  const { owner, repo } = opts.repo;
  await ghFetch<any>(opts, `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/pulls/${requirePrNumber(number)}/merge`, {
    method: "PUT",
    body: { merge_method: "squash", commit_title: commitTitle }
  });
}

export async function closePullRequest(opts: GitHubOpts, number: number): Promise<void> {
  const { owner, repo } = opts.repo;
  await ghFetch<any>(opts, `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/pulls/${requirePrNumber(number)}`, {
    method: "PATCH",
    body: { state: "closed" }
  });
}

function requirePrNumber(number: number): number {
  if (!Number.isSafeInteger(number) || number <= 0) {
    throw new Error("Invalid pull request number");
  }
  return number;
}

function mapPr(pr: any): PullRequestInfo {
  const merged = Boolean(pr?.merged_at) || pr?.merged === true;
  const state = merged ? "merged" : (pr?.state === "closed" ? "closed" : "open");
  return {
    number: Number(pr?.number),
    url: String(pr?.html_url ?? ""),
    state,
    head: String(pr?.head?.ref ?? ""),
    base: String(pr?.base?.ref ?? "")
  };
}
