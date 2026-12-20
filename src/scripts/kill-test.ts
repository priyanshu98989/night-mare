import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { spawn } from "node:child_process";
import process from "node:process";
import { runShell } from "../core/shell.js";

async function main() {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "night-crew-killtest-"));
  const repoDir = path.join(tmp, "repo");
  fs.mkdirSync(repoDir, { recursive: true });

  await runShell("git", ["init"], { cwd: repoDir });
  await runShell("git", ["config", "user.email", "nightcrew@example.com"], { cwd: repoDir });
  await runShell("git", ["config", "user.name", "Night Crew"], { cwd: repoDir });

  const srcDir = path.join(repoDir, "src");
  fs.mkdirSync(srcDir, { recursive: true });
  fs.writeFileSync(path.join(srcDir, "sample.ts"), [
    "export function greet(name: string) {",
    "  var prefix = \"Hello\"; // SONAR: use let/const",
    "  if (name == null) {",
    "    return prefix + \" world\";",
    "  }",
    "  return prefix + \" \" + name;",
    "}",
    ""
  ].join("\n"), "utf8");
  await runShell("git", ["add", "."], { cwd: repoDir });
  await runShell("git", ["commit", "-m", "init"], { cwd: repoDir });

  // A local bare "origin" so push/merge works.
  const originDir = path.join(tmp, "origin.git");
  await runShell("git", ["init", "--bare", originDir], { cwd: tmp });
  await runShell("git", ["remote", "add", "origin", originDir], { cwd: repoDir });
  await runShell("git", ["push", "-u", "origin", "HEAD:main"], { cwd: repoDir });
  // ensure main branch name
  await runShell("git", ["checkout", "-B", "main"], { cwd: repoDir });

  const cwd = process.cwd();
  const stateDir = path.join(cwd, "state", "kill-test");
  const logDir = path.join(cwd, "logs", "kill-test");
  const reportDir = path.join(cwd, "reports", "kill-test");
  fs.mkdirSync(stateDir, { recursive: true });
  fs.mkdirSync(logDir, { recursive: true });
  fs.mkdirSync(reportDir, { recursive: true });

  const env = {
    PATH: process.env.PATH ?? "",
    HOME: process.env.HOME ?? "",
    SYSTEMROOT: process.env.SYSTEMROOT ?? "",
    DRY_RUN: "true",
    TARGET_REPO: repoDir,
    TARGET_BRANCH: "main",
    STATE_DIR: stateDir,
    LOG_DIR: logDir,
    REPORT_DIR: reportDir,
    MAX_ISSUES_PER_RUN: "2",
    LOOP_DELAY_MS: "100",
    ANALYSIS_POLL_MS: "100",
    ANALYSIS_TIMEOUT_MS: "5000"
  };

  console.log(`Kill-test repo: ${repoDir}`);
  console.log(`State: ${stateDir}`);

  // Start run and kill mid-way
  const child = spawn(process.execPath, ["--import", "tsx", "src/scripts/start.ts"], {
    cwd,
    env,
    stdio: ["ignore", "pipe", "pipe"],
    shell: false
  });
  let out = "";
  child.stdout.on("data", (d) => { out += d.toString(); process.stdout.write(d); });
  child.stderr.on("data", (d) => { out += d.toString(); process.stderr.write(d); });

  await waitFor(() => out.includes("TIRION_START") || out.includes("Running Tirion fixer"), 20000);
  console.log("\n[kill-test] Simulating crash (kill)...");
  child.kill("SIGKILL");
  await waitForExit(child).catch(() => {});

  // Show state after crash
  const stateFile = path.join(stateDir, "run.json");
  if (fs.existsSync(stateFile)) {
    const state = JSON.parse(fs.readFileSync(stateFile, "utf8"));
    console.log(`[kill-test] State after crash: current=${state.currentIssueKey} step=${state.currentIssueKey ? state.issues[state.currentIssueKey]?.step : "none"}`);
  }

  // Restart
  console.log("[kill-test] Restarting...");
  const child2 = spawn(process.execPath, ["--import", "tsx", "src/scripts/start.ts"], {
    cwd,
    env,
    stdio: "inherit",
    shell: false
  });
  const code = await waitForExit(child2);
  console.log(`[kill-test] Restart exit code: ${code}`);

  const finalState = JSON.parse(fs.readFileSync(stateFile, "utf8"));
  const currentLog = path.join(logDir, `run-${finalState.runId}.jsonl`);
  const tirionStarts = fs.existsSync(currentLog)
    ? fs.readFileSync(currentLog, "utf8").split(/\r?\n/).filter((line) => line.includes('"event":"TIRION_START"')).length
    : 0;
  console.log(`[kill-test] Tirion starts: ${tirionStarts}, recorded calls: ${finalState.stats.tirionCalls}`);
  if (tirionStarts !== finalState.stats.tirionCalls || finalState.stats.tirionCalls > 2) {
    throw new Error("kill-test failed: restart duplicated a Tirion call");
  }

  // Show resulting log tail
  const logFiles = fs.existsSync(logDir) ? fs.readdirSync(logDir).filter((f) => f.endsWith(".jsonl")) : [];
  for (const lf of logFiles) {
    const content = fs.readFileSync(path.join(logDir, lf), "utf8").trim().split(/\r?\n/);
    console.log(`\n[kill-test] Log tail (${lf}):`);
    for (const line of content.slice(-20)) console.log(line);
  }
  console.log(`\n[kill-test] Report dir: ${reportDir}`);
}

function waitFor(pred: () => boolean, timeoutMs: number): Promise<void> {
  const start = Date.now();
  return new Promise((resolve, reject) => {
    const tick = () => {
      if (pred()) return resolve();
      if (Date.now() - start > timeoutMs) return reject(new Error("waitFor timeout"));
      setTimeout(tick, 100);
    };
    tick();
  });
}

function waitForExit(child: ReturnType<typeof spawn>): Promise<number> {
  return new Promise((resolve) => child.on("close", (code) => resolve(code ?? 0)));
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});

