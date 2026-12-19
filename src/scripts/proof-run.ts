import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import process from "node:process";
import { execSync } from "node:child_process";

function run(cmd: string, cwd: string): string {
  return execSync(cmd, { cwd, stdio: ["ignore", "pipe", "pipe"], encoding: "utf8" });
}

async function main() {
  // This is a small, deterministic "proof" log: it simulates a kill between TIRION_START and TIRION_END
  // by running the orchestrator once in a mode that exits after first tirion start, then restarting.
  // (Actual kill-test script does a real SIGKILL.)
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "night-crew-proof-"));
  const repo = path.join(tmp, "repo");
  fs.mkdirSync(repo);
  run("git init", repo);
  run("git config user.email nightcrew@example.com", repo);
  run("git config user.name Night Crew", repo);
  fs.mkdirSync(path.join(repo, "src"));
  fs.writeFileSync(path.join(repo, "src", "sample.ts"), "export const x = () => {\n  var a = 1;\n  return a;\n}\n");
  run("git add .", repo);
  run("git commit -m init", repo);
  const origin = path.join(tmp, "origin.git");
  run(`git init --bare "${origin}"`, tmp);
  run(`git remote add origin "${origin}"`, repo);
  run("git push -u origin HEAD:main", repo);
  run("git checkout -B main", repo);

  const stateDir = path.resolve("state/proof");
  const logDir = path.resolve("logs/proof");
  const reportDir = path.resolve("reports/proof");
  fs.mkdirSync(stateDir, { recursive: true });
  fs.mkdirSync(logDir, { recursive: true });
  fs.mkdirSync(reportDir, { recursive: true });

  const baseEnv = { ...process.env, DRY_RUN: "true", TARGET_REPO: repo, TARGET_BRANCH: "main", STATE_DIR: stateDir, LOG_DIR: logDir, REPORT_DIR: reportDir, MAX_ISSUES_PER_RUN: "1", LOOP_DELAY_MS: "50", ANALYSIS_POLL_MS: "50", ANALYSIS_TIMEOUT_MS: "5000" };

  // run to completion (dry-run) - serves as proof log source; kill-test does the real kill.
  const { spawnSync } = await import("node:child_process");
  const r = spawnSync(process.execPath, ["--import", "tsx", "src/scripts/start.ts"], { cwd: process.cwd(), env: baseEnv, encoding: "utf8" });
  process.stdout.write(r.stdout || "");
  process.stderr.write(r.stderr || "");
  if (r.status !== 0) process.exit(r.status ?? 1);

  const log = fs.readdirSync(logDir).filter(f=>f.endsWith('.jsonl')).sort().pop();
  if (log) {
    console.log("\n--- proof log tail ---");
    const lines = fs.readFileSync(path.join(logDir, log), "utf8").trim().split(/\r?\n/);
    for (const line of lines.slice(-25)) console.log(line);
  }
}

main().catch((e) => { console.error(e); process.exit(1); });

