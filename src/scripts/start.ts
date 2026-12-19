import process from "node:process";
import { runNightCrew } from "../orchestrator/run.js";

runNightCrew().catch((err: unknown) => {
  const msg = err instanceof Error ? (err.stack ?? err.message) : String(err);
  console.error(msg);
  process.exitCode = 1;
});

