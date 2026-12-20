import type { SafeIssue, SonarQualityGateStatus } from "./sonarqube/types.js";

export type IssueStep =
  | "picked"
  | "branch_created"
  | "tirion_running"
  | "tirion_done"
  | "diff_validated"
  | "committed"
  | "pushed"
  | "pr_opened"
  | "waiting_analysis"
  | "gate_checked"
  | "merged"
  | "reverted"
  | "skipped";

export type IssueStatus = IssueStep;

export type StepTransition = {
  at: string;
  from: IssueStep | null;
  to: IssueStep;
  note?: string;
};

export type IssueRecord = {
  issueKey: string;
  rule: string;
  filePath: string;
  line: number | null;
  message: string;
  severity: string;
  type: string;
  status: IssueStatus;
  step: IssueStep;
  branch: string | null;
  attempts: number;
  tirionSessionId: string | null;
  tirionExit: number | null;
  commitSha: string | null;
  prNumber: number | null;
  prUrl: string | null;
  qualityGate: string | null;
  reason: string | null;
  startedAt: string;
  updatedAt: string;
  transitions: StepTransition[];
};

export type RunStats = {
  fixed: number;
  skipped: number;
  reverted: number;
  failedSteps: number;
  tirionCalls: number;
};

export type RunState = {
  runId: string;
  startedAt: string;
  updatedAt: string;
  status: "running" | "completed" | "stopped";
  targetRepo: string;
  targetBranch: string;
  dryRun: boolean;
  currentIssueKey: string | null;
  baselineOpenIssues: number | null;
  finalOpenIssues: number | null;
  baselineQualityGate: string | null;
  finalQualityGate: string | null;
  issues: Record<string, IssueRecord>;
  stats: RunStats;
};

export type LogLevel = "info" | "warn" | "error";

export type LogEvent =
  | "RUN_START"
  | "RUN_RESUME"
  | "ISSUES_FETCHED"
  | "ISSUE_PICKED"
  | "ISSUE_SKIPPED"
  | "BRANCH_CREATED"
  | "TIRION_START"
  | "TIRION_END"
  | "DIFF_VALIDATED"
  | "DIFF_REJECTED"
  | "COMMIT_CREATED"
  | "PUSHED"
  | "PR_OPENED"
  | "PR_MERGED"
  | "PR_CLOSED"
  | "ANALYSIS_POLL"
  | "GATE_RESULT"
  | "MERGED"
  | "REVERTED"
  | "STEP_RETRY"
  | "STEP_FAILED"
  | "RUN_ERROR"
  | "RUN_END"
  | "REPORT_GENERATED";

export type LogEntry = {
  ts: string;
  level: LogLevel;
  runId: string;
  issueKey: string | null;
  event: LogEvent;
  msg: string;
  data?: Record<string, unknown>;
};

export type TirionResult = {
  ok: boolean;
  exitCode: number;
  exitClassification: string | null;
  sessionId: string | null;
  finalText: string;
  raw?: unknown;
};

export type GateResult = {
  passed: boolean;
  status: string;
  detail: string;
  qualityGate: SonarQualityGateStatus | null;
};

export type IssueCandidate = SafeIssue;
