import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import process from "node:process";
import { spawnSync } from "node:child_process";
import { runShell } from "../core/shell.js";

async function main(): Promise<void> {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "night-crew-proof-"));
  const repo = path.join(tmp, "repo");
  fs.mkdirSync(repo);
  await runShell("git", ["init"], { cwd: repo });
  await runShell("git", ["config", "user.email", "nightcrew@example.com"], { cwd: repo });
  await runShell("git", ["config", "user.name", "Night Crew"], { cwd: repo });
  fs.mkdirSync(path.join(repo, "src"));
  fs.writeFileSync(path.join(repo, "src", "sample.ts"), "export const x = () => {\n  var a = 1;\n  return a;\n}\n");
  await runShell("git", ["add", "."], { cwd: repo });
  await runShell("git", ["commit", "-m", "init"], { cwd: repo });
  const origin = path.join(tmp, "origin.git");
  await runShell("git", ["init", "--bare", origin], { cwd: tmp });
  await runShell("git", ["remote", "add", "origin", origin], { cwd: repo });
  await runShell("git", ["push", "-u", "origin", "HEAD:main"], { cwd: repo });
  await runShell("git", ["checkout", "-B", "main"], { cwd: repo });

  const stateDir = path.resolve("state/proof");
  const logDir = path.resolve("logs/proof");
  const reportDir = path.resolve("reports/proof");
  fs.mkdirSync(stateDir, { recursive: true });
  fs.mkdirSync(logDir, { recursive: true });
  fs.mkdirSync(reportDir, { recursive: true });

  const env = {
    PATH: process.env.PATH ?? "",
    HOME: process.env.HOME ?? "",
    SYSTEMROOT: process.env.SYSTEMROOT ?? "",
    DRY_RUN: "true",
    TARGET_REPO: repo,
    TARGET_BRANCH: "main",
    STATE_DIR: stateDir,
    LOG_DIR: logDir,
    REPORT_DIR: reportDir,
    MAX_ISSUES_PER_RUN: "1",
    LOOP_DELAY_MS: "50",
    ANALYSIS_POLL_MS: "50",
    ANALYSIS_TIMEOUT_MS: "5000"
  };
  const result = spawnSync(process.execPath, ["--import", "tsx", "src/scripts/start.ts"], { cwd: process.cwd(), env, encoding: "utf8" });
  process.stdout.write(result.stdout || "");
  process.stderr.write(result.stderr || "");
  if (result.status !== 0) process.exit(result.status ?? 1);

  const log = fs.readdirSync(logDir).filter((f) => f.endsWith(".jsonl")).sort().pop();
  if (log) {
    console.log("\n--- proof log tail ---");
    const lines = fs.readFileSync(path.join(logDir, log), "utf8").trim().split(/\r?\n/);
    for (const line of lines.slice(-25)) console.log(line);
  }
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
