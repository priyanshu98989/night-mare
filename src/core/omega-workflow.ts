import { entrypoint, isFunctionalSuspended, task } from "@future-agi/omega-core";
import { loadConfig } from "../config.js";
import { acquireRunLock } from "./lock.js";
import { runNightCrew as runCrewCore, type RunOverrides } from "../orchestrator/run.js";

type Output = { ok: true };

const prepareRun = task("nightcrew:prepare", async (input: RunOverrides): Promise<RunOverrides> => {
  return { ...input };
});

const executeRun = task("nightcrew:execute", async (input: RunOverrides): Promise<Output> => {
  await runCrewCore(input);
  return { ok: true };
});

const nightCrewWorkflow = entrypoint<RunOverrides, Output>({ name: "tech-debt-night-crew" }, async (input) => {
  const prepared = await prepareRun(input);
  return await executeRun(prepared);
});

export async function runNightCrewWithOmega(input: RunOverrides = {}): Promise<Output> {
  const threadId = `nightcrew-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  const releaseLock = acquireRunLock(loadConfig(false).stateDir, threadId);
  try {
    const result = await nightCrewWorkflow.invoke(input, { threadId });
    if (isFunctionalSuspended(result)) {
      throw new Error(`Omega workflow suspended unexpectedly: ${JSON.stringify(result.interrupts)}`);
    }
    return result;
  } finally {
    releaseLock();
  }
}
