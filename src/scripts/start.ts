import process from "node:process";
import { loadConfig } from "../config.js";
import { runNightCrewWithOmega } from "../core/omega-workflow.js";

const dryRun = loadConfig(false).dryRun;
runNightCrewWithOmega({ dryRun }).catch((err: unknown) => {
  const msg = err instanceof Error ? (err.stack ?? err.message) : String(err);
  console.error(msg);
  process.exitCode = 1;
});
