import type { SafeIssue } from "../sonarqube/types.js";
import type { RunState } from "../types.js";
import type { OmegaApp } from "../core/omega.js";
import { runAgentText } from "../core/omega.js";
import { isTerminalStatus } from "../core/state.js";
import { sanitizeText } from "../core/sanitize.js";

export type PickResult = {
  issue: SafeIssue | null;
  reason: string;
};

export function pickNextIssuePure(issues: SafeIssue[], state: RunState): PickResult {
  // Resume-first: if an issue is already in-flight, keep working on it (crash-safe, no duplicates)
  if (state.currentIssueKey) {
    const current = state.issues[state.currentIssueKey];
    if (current && !isTerminalStatus(current.status)) {
      const fromList = issues.find((i) => i.key === current.issueKey);
      const issue = fromList ?? toSafeIssue(current);
      return { issue, reason: `resuming in-progress issue (${current.step})` };
    }
  }
  for (const rec of Object.values(state.issues)) {
    if (!isTerminalStatus(rec.status)) {
      const fromList = issues.find((i) => i.key === rec.issueKey);
      return { issue: fromList ?? toSafeIssue(rec), reason: `resuming in-progress issue (${rec.step})` };
    }
  }

  const candidates = issues
    .filter((issue) => {
      const record = state.issues[issue.key];
      if (!record) return true;
      return !isTerminalStatus(record.status);
    })
    .sort(compareIssues);

  if (candidates.length === 0) {
    return { issue: null, reason: "no eligible SAFE issues remaining" };
  }
  const issue = candidates[0];
  return { issue, reason: "selected highest-priority SAFE issue" };
}

function toSafeIssue(rec: { issueKey: string; rule: string; filePath: string; line: number | null; message: string; severity: string; type: string }): SafeIssue {
  return {
    key: rec.issueKey,
    rule: rec.rule,
    severity: rec.severity as any,
    component: rec.filePath,
    project: "unknown",
    line: rec.line ?? undefined,
    message: rec.message,
    type: rec.type as any,
    status: "OPEN",
    filePath: rec.filePath
  };
}

function severityRank(severity: string): number {
  // lower rank = higher priority (MINOR before INFO)
  switch (severity) {
    case "MINOR":
      return 0;
    case "INFO":
      return 1;
    default:
      return 2;
  }
}

export function compareIssues(a: SafeIssue, b: SafeIssue): number {
  const sev = severityRank(a.severity) - severityRank(b.severity);
  if (sev !== 0) return sev;
  const type = a.type.localeCompare(b.type);
  if (type !== 0) return type;
  const file = a.filePath.localeCompare(b.filePath);
  if (file !== 0) return file;
  const lineA = a.line ?? a.textRange?.startLine ?? 0;
  const lineB = b.line ?? b.textRange?.startLine ?? 0;
  if (lineA !== lineB) return lineA - lineB;
  return a.key.localeCompare(b.key);
}

export async function pickNextIssueWithOmega(issues: SafeIssue[], state: RunState, app: OmegaApp | null): Promise<PickResult> {
  const pure = pickNextIssuePure(issues, state);
  if (!app) {
    return pure;
  }
  try {
    const candidates = issues.filter((i) => {
      const r = state.issues[i.key];
      return !r || !isTerminalStatus(r.status);
    }).slice(0, 20).map((i) => ({ key: i.key, rule: i.rule, severity: i.severity, type: i.type, filePath: i.filePath, line: i.line ?? i.textRange?.startLine ?? null, message: i.message }));
    const inProgress = Object.values(state.issues).filter((r) => !isTerminalStatus(r.status)).map((r) => ({ key: r.issueKey, step: r.step, filePath: r.filePath, line: r.line }));
    const prompt = sanitizeText(`inProgress=${JSON.stringify(inProgress)}\ncandidates=${JSON.stringify(candidates)}\nReturn only the key or NONE.`, 12000);
    const text = await runAgentText(app, "reader", prompt);
    const pickKey = text.split(/\s+/)[0]?.replace(/["'`]/g, "");
    if (pickKey && pickKey !== "NONE") {
      const chosen = issues.find((i) => i.key === pickKey) ?? (state.issues[pickKey] ? toSafeIssue(state.issues[pickKey] as any) : null);
      if (chosen) {
        const rec = state.issues[chosen.key];
        if (rec && !isTerminalStatus(rec.status)) return { issue: chosen, reason: `omega-reader selected in-progress ${chosen.key}` };
        if (!rec) return { issue: chosen, reason: `omega-reader selected ${chosen.key}` };
      }
    }
  } catch {
    // fall back to deterministic
  }
  return pure;
}

// Back-compat name (used by tests/old code paths)
export function pickNextIssue(issues: SafeIssue[], state: RunState): PickResult {
  return pickNextIssuePure(issues, state);
}
