import path from "node:path";
import { runShell, type ShellResult } from "./shell.js";

export type GitContext = {
  repoDir: string;
};

export async function git(args: string[], repoDir: string, allowNonZero = false): Promise<ShellResult> {
  return runShell("git", args, { cwd: repoDir, allowNonZero, timeoutMs: 120000 });
}

export async function ensureRepo(repoDir: string): Promise<void> {
  const res = await git(["rev-parse", "--is-inside-work-tree"], repoDir, true);
  if (res.exitCode !== 0 || res.stdout.trim() !== "true") {
    throw new Error(`Target repo is not a git worktree: ${repoDir}`);
  }
}

export async function getCurrentBranch(repoDir: string): Promise<string> {
  const res = await git(["rev-parse", "--abbrev-ref", "HEAD"], repoDir);
  return res.stdout.trim();
}

export async function getHeadSha(repoDir: string): Promise<string> {
  const res = await git(["rev-parse", "HEAD"], repoDir);
  return res.stdout.trim();
}

export async function isDirty(repoDir: string): Promise<boolean> {
  const res = await git(["status", "--porcelain"], repoDir);
  return res.stdout.trim().length > 0;
}

export async function checkoutBranch(repoDir: string, branch: string, createFrom?: string): Promise<void> {
  if (createFrom) {
    await git(["checkout", "-B", branch, createFrom], repoDir);
  } else {
    await git(["checkout", branch], repoDir);
  }
}

export async function checkoutExistingOrCreate(repoDir: string, branch: string, base: string): Promise<void> {
  const local = await git(["rev-parse", "--verify", branch], repoDir, true);
  if (local.exitCode === 0) {
    await git(["checkout", branch], repoDir);
    return;
  }
  await git(["checkout", "-B", branch, `origin/${base}`], repoDir, true).then(async (r) => {
    if (r.exitCode !== 0) {
      await git(["checkout", "-B", branch, base], repoDir);
    }
  });
}

export async function pullFfOnly(repoDir: string, branch: string): Promise<void> {
  await git(["checkout", branch], repoDir);
  const r = await git(["pull", "--ff-only", "origin", branch], repoDir, true);
  if (r.exitCode !== 0) {
    // best effort; local branch may be ahead or remote missing
  }
}

export async function createBranchFrom(repoDir: string, branch: string, base: string): Promise<void> {
  await git(["fetch", "origin", base], repoDir, true);
  const baseRef = (await git(["rev-parse", "--verify", `origin/${base}`], repoDir, true)).exitCode === 0
    ? `origin/${base}`
    : base;
  await git(["checkout", "-B", branch, baseRef], repoDir);
}

export async function listChangedFiles(repoDir: string): Promise<string[]> {
  const res = await git(["diff", "--name-only"], repoDir);
  const staged = await git(["diff", "--name-only", "--cached"], repoDir);
  const untracked = await git(["ls-files", "--others", "--exclude-standard"], repoDir);
  const all = [res.stdout, staged.stdout, untracked.stdout]
    .join("\n")
    .split(/\r?\n/)
    .map((s) => s.trim().replace(/\\/g, "/"))
    .filter(Boolean);
  return [...new Set(all)];
}

export async function stageFiles(repoDir: string, files: string[]): Promise<void> {
  if (files.length === 0) return;
  await git(["add", "--", ...files], repoDir);
}

export async function commitAll(repoDir: string, message: string): Promise<string> {
  await git(["commit", "-m", message], repoDir);
  return getHeadSha(repoDir);
}

export async function pushBranch(repoDir: string, branch: string): Promise<void> {
  await git(["push", "-u", "origin", branch], repoDir);
}

export async function checkoutBase(repoDir: string, base: string): Promise<void> {
  await git(["checkout", base], repoDir);
}

export async function hardResetToRemoteBase(repoDir: string, base: string): Promise<void> {
  await git(["fetch", "origin", base], repoDir, true);
  await git(["checkout", base], repoDir, true);
  const remote = await git(["rev-parse", "--verify", `origin/${base}`], repoDir, true);
  if (remote.exitCode === 0) {
    await git(["reset", "--hard", `origin/${base}`], repoDir, true);
  }
  await git(["clean", "-fd"], repoDir, true);
}

export async function deleteLocalBranch(repoDir: string, branch: string): Promise<void> {
  await git(["branch", "-D", branch], repoDir, true);
}

export async function deleteRemoteBranch(repoDir: string, branch: string): Promise<void> {
  await git(["push", "origin", "--delete", branch], repoDir, true);
}

export async function mergeBranchFfOnly(repoDir: string, base: string, branch: string): Promise<void> {
  await checkoutBase(repoDir, base);
  const pull = await git(["pull", "--ff-only", "origin", base], repoDir, true);
  if (pull.exitCode !== 0) {
    // continue; may be local-only repo
  }
  await git(["merge", "--ff-only", branch], repoDir);
}

export async function pushBase(repoDir: string, base: string): Promise<void> {
  await git(["push", "origin", base], repoDir);
}

export async function isMerged(repoDir: string, base: string, branch: string): Promise<boolean> {
  const res = await git(["branch", "--merged", base], repoDir, true);
  if (res.exitCode !== 0) return false;
  return res.stdout.split(/\r?\n/).some((line) => line.replace("*", "").trim() === branch);
}

export function repoDisplayName(repoDir: string): string {
  return path.basename(repoDir.replace(/[\\/]+$/, ""));
}
