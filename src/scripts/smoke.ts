import process from "node:process";
import { loadConfig } from "../config.js";
import { runNightCrewWithOmega } from "../core/omega-workflow.js";

async function main(): Promise<void> {
  if (loadConfig(false).dryRun) {
    throw new Error("npm run smoke must be a real run: set DRY_RUN=false and provide real credentials/tokens.");
  }
  await runNightCrewWithOmega({ maxIssues: 1, dryRun: false });
}

main().catch((err: unknown) => {
  const msg = err instanceof Error ? (err.stack ?? err.message) : String(err);
  console.error(msg);
  process.exitCode = 1;
});
