import type { SafeIssue } from "../sonarqube/types.js";
import type { RunState } from "../types.js";
import { isTerminalStatus } from "../core/state.js";

export type PickResult = {
  issue: SafeIssue | null;
  reason: string;
};

export function pickNextIssue(issues: SafeIssue[], state: RunState): PickResult {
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
  const record = state.issues[issue.key];
  if (record && !isTerminalStatus(record.status)) {
    return { issue, reason: `resuming in-progress issue (${record.step})` };
  }
  return { issue, reason: "selected highest-priority SAFE issue" };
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
