import path from "node:path";
import process from "node:process";
import { loadState } from "../core/state.js";
import { generateMorningReport } from "../report/morning-report.js";

const stateDir = path.resolve(process.env.STATE_DIR ?? "state");
const logDir = path.resolve(process.env.LOG_DIR ?? "logs");
const reportDir = path.resolve(process.env.REPORT_DIR ?? "reports");

const state = loadState(stateDir);
if (!state) {
  console.error(`No state found in ${stateDir}. Run the crew first.`);
  process.exit(1);
}

const logFile = path.join(logDir, `run-${state.runId}.jsonl`);
const paths = generateMorningReport(state, logFile, reportDir);
console.log(`Morning report generated:`);
console.log(`- ${paths.md}`);
console.log(`- ${paths.html}`);
