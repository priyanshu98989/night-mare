import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import type { IssueRecord, IssueStatus, IssueStep, RunState, RunStats } from "../types.js";
import type { SafeIssue } from "../sonarqube/types.js";

export function nowIso(): string {
  return new Date().toISOString();
}

export function newRunId(): string {
  return crypto.randomUUID();
}

export function statePath(stateDir: string): string {
  return path.join(stateDir, "run.json");
}

export function defaultStats(): RunStats {
  return { fixed: 0, skipped: 0, reverted: 0, failedSteps: 0, tirionCalls: 0 };
}

export function createInitialState(params: {
  runId: string;
  targetRepo: string;
  targetBranch: string;
  dryRun: boolean;
}): RunState {
  const ts = nowIso();
  return {
    runId: params.runId,
    startedAt: ts,
    updatedAt: ts,
    status: "running",
    targetRepo: params.targetRepo,
    targetBranch: params.targetBranch,
    dryRun: params.dryRun,
    currentIssueKey: null,
    baselineOpenIssues: null,
    finalOpenIssues: null,
    baselineQualityGate: null,
    finalQualityGate: null,
    issues: {},
    stats: defaultStats()
  };
}

export function ensureStateDir(stateDir: string): void {
  fs.mkdirSync(stateDir, { recursive: true });
}

export function loadState(stateDir: string): RunState | null {
  const file = statePath(stateDir);
  if (!fs.existsSync(file)) {
    return null;
  }
  const raw = fs.readFileSync(file, "utf8");
  const parsed = JSON.parse(raw) as RunState;
  if (!parsed || typeof parsed !== "object" || !parsed.runId || !parsed.issues) {
    throw new Error(`Invalid state file: ${file}`);
  }
  parsed.stats = { ...defaultStats(), ...(parsed.stats ?? {}) };
  return parsed;
}

export function saveState(stateDir: string, state: RunState): void {
  ensureStateDir(stateDir);
  const file = statePath(stateDir);
  const tmp = `${file}.tmp`;
  const next: RunState = { ...state, updatedAt: nowIso() };
  fs.writeFileSync(tmp, JSON.stringify(next, null, 2) + "\n", "utf8");
  fs.renameSync(tmp, file);
  state.updatedAt = next.updatedAt;
}

export function issueToRecord(issue: SafeIssue): IssueRecord {
  const ts = nowIso();
  return {
    issueKey: issue.key,
    rule: issue.rule,
    filePath: issue.filePath,
    line: issue.line ?? issue.textRange?.startLine ?? null,
    message: issue.message,
    severity: issue.severity,
    type: issue.type,
    status: "picked",
    step: "picked",
    branch: null,
    attempts: 0,
    tirionSessionId: null,
    tirionExit: null,
    commitSha: null,
    prNumber: null,
    prUrl: null,
    qualityGate: null,
    reason: null,
    startedAt: ts,
    updatedAt: ts,
    transitions: [{ at: ts, from: null, to: "picked", note: "issue selected" }]
  };
}

export function transitionIssue(state: RunState, issueKey: string, to: IssueStep, note?: string): IssueRecord {
  const record = state.issues[issueKey];
  if (!record) {
    throw new Error(`Unknown issue in state: ${issueKey}`);
  }
  const ts = nowIso();
  record.transitions.push({ at: ts, from: record.step, to, ...(note ? { note } : {}) });
  record.step = to;
  record.status = to;
  record.updatedAt = ts;
  if (to === "merged") {
    state.stats.fixed += 1;
  } else if (to === "skipped") {
    state.stats.skipped += 1;
  } else if (to === "reverted") {
    state.stats.reverted += 1;
  }
  return record;
}

export function setCurrentIssue(state: RunState, issueKey: string | null): void {
  state.currentIssueKey = issueKey;
}

export function upsertIssue(state: RunState, issue: SafeIssue): IssueRecord {
  const existing = state.issues[issue.key];
  if (existing) {
    return existing;
  }
  const record = issueToRecord(issue);
  state.issues[issue.key] = record;
  return record;
}

export function markStepFailure(state: RunState, issueKey: string, reason: string): void {
  const record = state.issues[issueKey];
  if (record) {
    record.reason = reason;
    record.updatedAt = nowIso();
  }
  state.stats.failedSteps += 1;
}

export function isTerminalStatus(status: IssueStatus): boolean {
  return status === "merged" || status === "skipped" || status === "reverted";
}

export function getResumeAction(record: IssueRecord): "tirion" | "commit" | "push" | "pr" | "gate" | "reject" | "merge" | "done" {
  switch (record.step) {
    case "picked":
    case "branch_created":
      return "tirion";
    case "tirion_running":
      return "tirion"; // caller checks diff/result to avoid duplicate call
    case "tirion_done":
    case "diff_validated":
      return "commit";
    case "committed":
      return "push";
    case "pushed":
      return "pr";
    case "pr_opened":
    case "waiting_analysis":
      return "gate";
    case "gate_checked":
      return record.qualityGate === "OK" ? "merge" : "reject";
    case "merged":
    case "reverted":
    case "skipped":
      return "done";
    default:
      return "tirion";
  }
}
