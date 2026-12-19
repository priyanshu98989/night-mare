import fs from "node:fs";
import path from "node:path";
import { loadConfig, hasModelKey } from "../config.js";
import { Logger } from "../logger.js";
import { SonarQubeClient } from "../sonarqube/client.js";
import { filterSafeIssues } from "../sonarqube/filter.js";
import type { SafeIssue, SonarQualityGateStatus, SonarIssue } from "../sonarqube/types.js";
import { pickNextIssue } from "../agents/reader.js";
import { runFixer } from "../agents/fixer.js";
import { waitForQualityGate } from "../agents/gate.js";
import { reviewWithOmega } from "../agents/reviewer.js";
import {
  createInitialState,
  getResumeAction,
  isTerminalStatus,
  loadState,
  markStepFailure,
  newRunId,
  saveState,
  setCurrentIssue,
  transitionIssue,
  upsertIssue
} from "../core/state.js";
import { withRetry, sleep } from "../core/retry.js";
import * as git from "../core/git.js";
import type { AppConfig } from "../config.js";
import type { IssueRecord, RunState } from "../types.js";
import { generateMorningReport } from "../report/morning-report.js";

type SonarLike = {
  fetchOpenIssues(pageSize?: number): Promise<SafeIssue[] | SonarIssue[]>;
  fetchQualityGateStatus(): Promise<SonarQualityGateStatus>;
};

class MockSonarClient implements SonarLike {
  private readonly issues: SafeIssue[];
  private readonly repoDir: string;
  readonly mode: "pass" | "fail";

  constructor(repoDir: string, mode: "pass" | "fail" = "pass") {
    this.repoDir = repoDir;
    this.mode = mode;
    this.issues = buildMockIssues(repoDir);
  }

  async fetchOpenIssues(): Promise<SafeIssue[]> {
    // Return only issues whose files still contain the "bug" pattern (so fixed ones disappear)
    return this.issues.filter((issue) => {
      const full = path.isAbsolute(issue.filePath) ? issue.filePath : path.join(this.repoDir, issue.filePath);
      if (!fs.existsSync(full)) return false;
      const content = fs.readFileSync(full, "utf8");
      return content.includes("var ") || content.includes("== null");
    });
  }

  async fetchQualityGateStatus(): Promise<SonarQualityGateStatus> {
    const status = this.mode === "pass" ? "OK" : "ERROR";
    return {
      projectStatus: {
        status,
        conditions: [
          {
            status: status === "OK" ? "OK" : "ERROR",
            metricKey: "new_violations",
            comparator: "GT",
            errorThreshold: "0",
            actualValue: status === "OK" ? "0" : "2"
          }
        ],
        ignoredConditions: false
      }
    };
  }
}

function buildMockIssues(repoDir: string): SafeIssue[] {
  const candidates = ["src/sample.ts", "src/utils.ts", "src/index.ts"];
  const issues: SafeIssue[] = [];
  for (const rel of candidates) {
    const full = path.join(repoDir, rel);
    if (!fs.existsSync(full)) continue;
    const lines = fs.readFileSync(full, "utf8").split(/\r?\n/);
    lines.forEach((line, idx) => {
      if (/\bvar\b/.test(line) || /[^!=]==\s*null|!=\s*null/.test(line)) {
        const rule = line.includes("var ") ? "typescript:S3504" : "typescript:S1440";
        const message = line.includes("var ")
          ? "Replace 'var' with 'let' or 'const'."
          : "Use strict equality.";
        issues.push({
          key: `MOCK-${rel.replace(/[^\w]/g, "_")}-${idx + 1}`,
          rule,
          severity: "MINOR",
          component: `mock:${rel}`,
          project: "mock",
          line: idx + 1,
          message,
          type: "CODE_SMELL",
          status: "OPEN",
          filePath: rel
        });
      }
    });
  }
  return issues;
}

function slug(input: string): string {
  return input.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 30) || "issue";
}

function branchNameFor(record: { issueKey: string }): string {
  return `nightshift/${slug(record.issueKey)}`;
}

export async function runNightCrew(): Promise<void> {
  const config = loadConfig(!process.env.DRY_RUN && process.env.DRY_RUN !== "true" ? true : false);
  const runConfig = config;
  const dryRun = runConfig.dryRun;
  const state = loadOrCreateState(runConfig);
  const logger = new Logger(runConfig.logDir, state.runId);
  const resuming = fs.existsSync(path.join(runConfig.stateDir, "run.json")) && state.issues && Object.keys(state.issues).length > 0 && state.updatedAt !== state.startedAt;

  logger.info(resuming ? "RUN_RESUME" : "RUN_START", resuming ? "Resuming night crew run" : "Starting night crew run", {
    runId: state.runId,
    dryRun,
    targetRepo: runConfig.targetRepo,
    targetBranch: runConfig.targetBranch,
    model: runConfig.model,
    modelKeyPresent: hasModelKey(runConfig.model)
  });

  if (!runConfig.targetRepo) {
    throw new Error("TARGET_REPO is required. Set it in .env to a local git repo path.");
  }
  const repoDir = path.resolve(runConfig.targetRepo);
  if (!fs.existsSync(repoDir)) {
    throw new Error(`TARGET_REPO does not exist: ${repoDir}`);
  }
  await git.ensureRepo(repoDir);

  const sonar: SonarLike = dryRun
    ? new MockSonarClient(repoDir, "pass")
    : new SonarQubeClient({
        host: runConfig.sonarHost,
        token: runConfig.sonarToken,
        projectKey: runConfig.sonarProjectKey,
        organization: runConfig.sonarOrg
      });

  if (state.baselineOpenIssues === null) {
    const baseline = await safeFetchIssues(sonar, runConfig, logger);
    state.baselineOpenIssues = baseline.length;
    try {
      const gate = await sonar.fetchQualityGateStatus();
      state.baselineQualityGate = gate.projectStatus.status;
    } catch (err) {
      logger.warn("STEP_FAILED", "Could not fetch baseline quality gate", { error: errMsg(err) });
    }
    saveState(runConfig.stateDir, state);
  }

  // Resume current issue if any
  if (state.currentIssueKey) {
    const current = state.issues[state.currentIssueKey];
    if (current && !isTerminalStatus(current.status)) {
      logger.info("RUN_RESUME", `Resuming issue ${current.issueKey} at step ${current.step}`, { step: current.step }, current.issueKey);
      await processIssue(current, runConfig, state, logger, sonar, repoDir);
    } else {
      setCurrentIssue(state, null);
      saveState(runConfig.stateDir, state);
    }
  }

  let processed = 0;
  while (processed < runConfig.maxIssuesPerRun) {
    let issues: SafeIssue[];
    try {
      issues = await safeFetchIssues(sonar, runConfig, logger);
    } catch (err) {
      logger.error("STEP_FAILED", "Failed to fetch issues; will retry after delay", { error: errMsg(err) });
      state.stats.failedSteps += 1;
      saveState(runConfig.stateDir, state);
      await sleep(runConfig.loopDelayMs);
      continue;
    }

    const pick = pickNextIssue(issues, state);
    if (!pick.issue) {
      logger.info("ISSUES_FETCHED", `No more issues: ${pick.reason}`, { remaining: 0 });
      break;
    }

    const issue = pick.issue;
    const record = upsertIssue(state, issue);
    record.branch = record.branch ?? branchNameFor(record);
    setCurrentIssue(state, issue.key);
    saveState(runConfig.stateDir, state);
    logger.info("ISSUE_PICKED", pick.reason, { issueKey: issue.key, file: issue.filePath, line: issue.line, rule: issue.rule }, issue.key);

    await processIssue(record, runConfig, state, logger, sonar, repoDir);

    setCurrentIssue(state, null);
    saveState(runConfig.stateDir, state);
    processed += 1;

    // small pause to avoid hammering APIs
    await sleep(Math.min(runConfig.loopDelayMs, 5000));
  }

  // Final stats
  try {
    const finalIssues = await safeFetchIssues(sonar, runConfig, logger);
    state.finalOpenIssues = finalIssues.length;
    const gate = await sonar.fetchQualityGateStatus();
    state.finalQualityGate = gate.projectStatus.status;
  } catch (err) {
    logger.warn("STEP_FAILED", "Could not fetch final metrics", { error: errMsg(err) });
  }

  state.status = "completed";
  saveState(runConfig.stateDir, state);

  const reportPaths = generateMorningReport(state, logger.filePath, runConfig.reportDir);
  logger.info("REPORT_GENERATED", "Morning report generated", { ...reportPaths });
  logger.info("RUN_END", "Night crew run finished", { stats: state.stats, status: state.status });
}

async function processIssue(
  record: IssueRecord,
  config: AppConfig,
  state: RunState,
  logger: Logger,
  sonar: SonarLike,
  repoDir: string
): Promise<void> {
  try {
    await processIssueSteps(record, config, state, logger, sonar, repoDir);
  } catch (err) {
    const message = errMsg(err);
    markStepFailure(state, record.issueKey, message);
    logger.error("STEP_FAILED", "Issue processing failed; reverting/skipping", { error: message, step: record.step }, record.issueKey);
    await safeRevert(record, config, state, logger, repoDir, `error:${message}`);
    setCurrentIssue(state, null);
    saveState(config.stateDir, state);
  }
}

async function processIssueSteps(
  record: IssueRecord,
  config: AppConfig,
  state: RunState,
  logger: Logger,
  sonar: SonarLike,
  repoDir: string
): Promise<void> {
  const issueKey = record.issueKey;
  const branch = record.branch ?? branchNameFor(record);

  // Ensure clean base
  await git.ensureRepo(repoDir);
  const dirty = await git.isDirty(repoDir);
  if (dirty && (record.step === "picked" || record.step === "branch_created")) {
    await git.hardResetToRemoteBase(repoDir, config.targetBranch);
  }

  // Resume-aware step execution
  let action = getResumeAction(record);

  if (action === "tirion") {
    // If we crashed during TIRION_RUNNING, avoid duplicate tirion call if diff already exists
    if (record.step === "tirion_running") {
      const changed = await git.listChangedFiles(repoDir);
      if (changed.length > 0) {
        logger.warn("RUN_RESUME", "Found existing diff after interrupted Tirion run; continuing without duplicate Tirion call", { changed }, issueKey);
        transitionIssue(state, issueKey, "tirion_done", "resumed from existing diff");
        saveState(config.stateDir, state);
        action = "commit";
      } else if (record.tirionExit !== null) {
        // tirion finished but we didn't transition; treat as done/failed based on exit
        logger.warn("RUN_RESUME", "Tirion result already recorded; not re-running", { exit: record.tirionExit }, issueKey);
        transitionIssue(state, issueKey, "tirion_done", "resumed from recorded tirion result");
        saveState(config.stateDir, state);
        action = "commit";
      } else {
        // no diff and no recorded result: safe to rerun (we never called or it left nothing)
        logger.warn("RUN_RESUME", "Tirion was interrupted with no diff/result; rerunning once", {}, issueKey);
      }
    }

    if (getResumeAction(state.issues[issueKey]) === "tirion") {
      await ensureBranch(record, config, state, logger, repoDir, branch);

      transitionIssue(state, issueKey, "tirion_running", "invoking tirion --prompt");
      record.attempts += 1;
      state.stats.tirionCalls += 1;
      saveState(config.stateDir, state);
      logger.info("TIRION_START", "Running Tirion fixer", { branch, attempt: record.attempts, file: record.filePath }, issueKey);

      const { result } = await runFixer(record, {
        tirionBin: config.tirionBin,
        repoDir,
        access: config.tirionAccess,
        permissionMode: config.tirionPermissionMode,
        timeoutMs: 300000,
        dryRun: config.dryRun
      });

      record.tirionSessionId = result.sessionId;
      record.tirionExit = result.exitCode;
      saveState(config.stateDir, state);
      logger.info("TIRION_END", "Tirion finished", {
        ok: result.ok,
        exitCode: result.exitCode,
        exitClassification: result.exitClassification,
        sessionId: result.sessionId
      }, issueKey);

      if (!result.ok) {
        const reason = result.exitClassification === "permission_fail" ? "permission_denied" : `tirion_failed:${result.exitClassification ?? result.exitCode}`;
        await safeRevert(record, config, state, logger, repoDir, reason);
        return;
      }

      transitionIssue(state, issueKey, "tirion_done", "tirion reported success");
      saveState(config.stateDir, state);
      action = "commit";
    }
  }

  if (action === "commit") {
    await ensureBranch(record, config, state, logger, repoDir, branch);
    const changed = await git.listChangedFiles(repoDir);
    logger.info("DIFF_VALIDATED", "Checking diff scope", { changed }, issueKey);

    const allowed = new Set([normalizePath(record.filePath)]);
    const disallowed = changed.filter((f) => !allowed.has(normalizePath(f)));
    if (changed.length === 0) {
      logger.warn("DIFF_REJECTED", "No changes produced by Tirion", { changed }, issueKey);
      await safeRevert(record, config, state, logger, repoDir, "no_change");
      return;
    }
    if (disallowed.length > 0) {
      logger.warn("DIFF_REJECTED", "Diff touches files outside the issue scope", { changed, disallowed }, issueKey);
      await safeRevert(record, config, state, logger, repoDir, "overscoped_diff");
      return;
    }

    transitionIssue(state, issueKey, "diff_validated", "diff scoped to issue file");
    saveState(config.stateDir, state);

    await git.stageFiles(repoDir, changed);
    const sha = await git.commitAll(repoDir, `fix(sonar): ${record.rule} ${record.filePath}:${record.line ?? 0} (${record.issueKey})`);
    record.commitSha = sha;
    transitionIssue(state, issueKey, "committed", `commit ${sha}`);
    saveState(config.stateDir, state);
    logger.info("COMMIT_CREATED", "Committed fix", { sha, changed }, issueKey);
    action = "push";
  }

  if (action === "push") {
    await ensureBranch(record, config, state, logger, repoDir, branch);
    if (!record.commitSha) {
      record.commitSha = await git.getHeadSha(repoDir);
    }
    await withRetry(async () => {
      await git.pushBranch(repoDir, branch);
    }, {
      attempts: config.maxRetries,
      baseDelayMs: 2000,
      label: "git push",
      onRetry: ({ attempt, delayMs, error }) => {
        logger.warn("STEP_RETRY", "Push failed, retrying", { attempt, delayMs, error: errMsg(error) }, issueKey);
      }
    });
    transitionIssue(state, issueKey, "pushed", `pushed ${branch}`);
    saveState(config.stateDir, state);
    logger.info("PUSHED", "Pushed branch", { branch }, issueKey);
    action = "gate";
  }

  if (action === "gate") {
    transitionIssue(state, issueKey, "waiting_analysis", "waiting for SonarQube analysis/quality gate");
    saveState(config.stateDir, state);
    const gate = await waitForQualityGate(sonar as SonarQubeClient, {
      pollMs: config.analysisPollMs,
      timeoutMs: config.analysisTimeoutMs,
      dryRun: config.dryRun,
      onPoll: ({ attempt, elapsedMs, status }) => {
        logger.info("ANALYSIS_POLL", "Polled quality gate", { attempt, elapsedMs, status }, issueKey);
      }
    });
    record.qualityGate = gate.status;
    transitionIssue(state, issueKey, "gate_checked", gate.detail);
    saveState(config.stateDir, state);
    logger.info("GATE_RESULT", gate.passed ? "Quality gate passed" : "Quality gate not passed", { status: gate.status, detail: gate.detail }, issueKey);

    const review = await reviewWithOmega({ record, gateStatus: gate.status, gateDetail: gate.detail, diffFiles: [record.filePath] }, config.model);
    logger.info("REPORT_GENERATED", "Reviewer summary", { review }, issueKey);

    if (!gate.passed) {
      const reason = gate.detail.includes("Timed out") ? "analysis_timeout" : "quality_gate_failed";
      await safeRevert(record, config, state, logger, repoDir, reason);
      return;
    }
    action = "merge";
  }

  if (action === "merge") {
    // Never merge if gate didn't pass
    if (record.qualityGate !== "OK") {
      await safeRevert(record, config, state, logger, repoDir, "quality_gate_not_ok");
      return;
    }
    if (config.dryRun) {
      // Simulate merge by moving base forward locally
      await git.checkoutBase(repoDir, config.targetBranch);
      await git.mergeBranchFfOnly(repoDir, config.targetBranch, branch).catch(async () => {
        // If ff-only fails in dry-run (e.g. same commit), just ensure we're on base.
        await git.checkoutBase(repoDir, config.targetBranch);
      });
      transitionIssue(state, issueKey, "merged", "dry-run merged locally");
      saveState(config.stateDir, state);
      logger.info("MERGED", "Dry-run merge completed", { branch }, issueKey);
      await git.deleteLocalBranch(repoDir, branch);
      return;
    }

    // real merge
    const already = await git.isMerged(repoDir, config.targetBranch, branch);
    if (!already) {
      await git.mergeBranchFfOnly(repoDir, config.targetBranch, branch);
      await git.pushBase(repoDir, config.targetBranch);
    }
    transitionIssue(state, issueKey, "merged", "merged to base branch");
    saveState(config.stateDir, state);
    logger.info("MERGED", "Merged fix branch", { branch, base: config.targetBranch }, issueKey);
    await git.deleteLocalBranch(repoDir, branch);
    await git.deleteRemoteBranch(repoDir, branch);
  }
}

async function ensureBranch(record: IssueRecord, config: AppConfig, state: RunState, logger: Logger, repoDir: string, branch: string): Promise<void> {
  if (record.branch && record.step !== "picked") {
    // ensure we're on it
    const current = await git.getCurrentBranch(repoDir);
    if (current !== record.branch) {
      await git.checkoutExistingOrCreate(repoDir, record.branch, config.targetBranch);
    }
    return;
  }
  await git.createBranchFrom(repoDir, branch, config.targetBranch);
  record.branch = branch;
  transitionIssue(state, record.issueKey, "branch_created", `branch ${branch}`);
  saveState(config.stateDir, state);
  logger.info("BRANCH_CREATED", "Created/resetted work branch", { branch, base: config.targetBranch }, record.issueKey);
}

async function safeRevert(record: IssueRecord, config: AppConfig, state: RunState, logger: Logger, repoDir: string, reason: string): Promise<void> {
  logger.warn("REVERTED", "Reverting issue attempt", { reason, branch: record.branch }, record.issueKey);
  try {
    await git.hardResetToRemoteBase(repoDir, config.targetBranch);
    if (record.branch) {
      await git.deleteLocalBranch(repoDir, record.branch);
      // do not delete remote on timeout/no-change dry cases unless pushed and safe; best effort
      if (record.step === "pushed" || record.step === "waiting_analysis" || record.step === "gate_checked") {
        await git.deleteRemoteBranch(repoDir, record.branch);
      }
    }
  } catch (err) {
    logger.error("STEP_FAILED", "Cleanup after revert failed (continuing)", { error: errMsg(err) }, record.issueKey);
  }
  record.reason = reason;
  if (!isTerminalStatus(record.status)) {
    const terminal = reason === "no_change" || reason === "analysis_timeout" || reason === "permission_denied" ? "skipped" : "reverted";
    transitionIssue(state, record.issueKey, terminal, reason);
  } else {
    record.reason = reason;
  }
  setCurrentIssue(state, null);
  saveState(config.stateDir, state);
}

async function safeFetchIssues(sonar: SonarLike, config: AppConfig, logger: Logger): Promise<SafeIssue[]> {
  const raw = await withRetry(() => sonar.fetchOpenIssues(200), {
    attempts: config.maxRetries,
    baseDelayMs: 2000,
    label: "fetchOpenIssues",
    onRetry: ({ attempt, delayMs, error }) => logger.warn("STEP_RETRY", "SonarQube fetch failed, retrying", { attempt, delayMs, error: errMsg(error) })
  });
  // when real client returns SonarIssue[], filter; mock returns SafeIssue[]
  const maybeSafe = raw as Array<SafeIssue | SonarIssue>;
  const hasFilePath = maybeSafe.length === 0 || "filePath" in (maybeSafe[0] as object);
  const safe = hasFilePath ? (maybeSafe as SafeIssue[]) : filterSafeIssues(maybeSafe as SonarIssue[]);
  logger.info("ISSUES_FETCHED", "Fetched issues", { count: safe.length, dryRun: config.dryRun });
  return safe;
}

function loadOrCreateState(config: AppConfig): RunState {
  const existing = loadState(config.stateDir);
  if (existing && existing.status === "running") {
    return existing;
  }
  if (existing && existing.status !== "running") {
    // start a fresh run but keep history by using a new state file name? simple: overwrite with new run.
    // keep previous as archived copy
    const archive = path.join(config.stateDir, `run-${existing.runId}.json`);
    fs.mkdirSync(config.stateDir, { recursive: true });
    fs.writeFileSync(archive, JSON.stringify(existing, null, 2));
  }
  const state = createInitialState({
    runId: newRunId(),
    targetRepo: config.targetRepo,
    targetBranch: config.targetBranch,
    dryRun: config.dryRun
  });
  saveState(config.stateDir, state);
  return state;
}

function errMsg(err: unknown): string {
  if (err instanceof Error) return err.message;
  return String(err);
}

function normalizePath(p: string): string {
  return p.replace(/\\/g, "/").replace(/^\.\//, "").trim();
}
