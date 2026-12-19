import type { GateResult } from "../types.js";
import type { SonarQualityGateStatus } from "../sonarqube/types.js";
import { sleep } from "../core/retry.js";

export type GateClient = {
  fetchQualityGateStatus(): Promise<SonarQualityGateStatus>;
};

export type GateOptions = {
  pollMs: number;
  timeoutMs: number;
  dryRun: boolean;
  onPoll?: (info: { attempt: number; elapsedMs: number; status: string }) => void;
};

export async function waitForQualityGate(
  client: GateClient,
  options: GateOptions
): Promise<GateResult> {
  if (options.dryRun) {
    return {
      passed: true,
      status: "OK",
      detail: "DRY_RUN: mocked quality gate PASS",
      qualityGate: null
    };
  }

  const start = Date.now();
  let attempt = 0;
  let lastStatus = "UNKNOWN";

  while (Date.now() - start < options.timeoutMs) {
    attempt += 1;
    try {
      const gate = await client.fetchQualityGateStatus();
      lastStatus = gate.projectStatus.status;
      options.onPoll?.({ attempt, elapsedMs: Date.now() - start, status: lastStatus });
      if (lastStatus === "OK") {
        return { passed: true, status: lastStatus, detail: "Quality gate passed", qualityGate: gate };
      }
      if (lastStatus === "ERROR") {
        return { passed: false, status: lastStatus, detail: "Quality gate failed", qualityGate: gate };
      }
      // WARN/NONE: keep polling until timeout (analysis may still be settling)
    } catch (error) {
      const msg = error instanceof Error ? error.message : String(error);
      options.onPoll?.({ attempt, elapsedMs: Date.now() - start, status: `ERROR_FETCH:${msg}` });
    }
    await sleep(options.pollMs);
  }

  return {
    passed: false,
    status: lastStatus,
    detail: `Timed out waiting for quality gate after ${options.timeoutMs}ms (last=${lastStatus})`,
    qualityGate: null
  };
}
