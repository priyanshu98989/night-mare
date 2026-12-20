import type { GateResult } from "../types.js";
import type { SonarQualityGateStatus } from "../sonarqube/types.js";
import type { OmegaApp } from "../core/omega.js";
import { runAgentText } from "../core/omega.js";
import { sleep } from "../core/retry.js";
import { sanitizeText } from "../core/sanitize.js";

export type GateClient = {
  fetchQualityGateStatus(pullRequest?: string): Promise<SonarQualityGateStatus>;
};

export type GateOptions = {
  pollMs: number;
  timeoutMs: number;
  dryRun: boolean;
  pullRequest?: string;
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
  let lastError = "";

  while (Date.now() - start < options.timeoutMs) {
    attempt += 1;
    try {
      const gate = await client.fetchQualityGateStatus(options.pullRequest);
      lastStatus = sanitizeText(gate.projectStatus.status, 100);
      options.onPoll?.({ attempt, elapsedMs: Date.now() - start, status: lastStatus });
      if (lastStatus === "OK") {
        return { passed: true, status: lastStatus, detail: "Quality gate passed", qualityGate: gate };
      }
      if (lastStatus === "ERROR") {
        return { passed: false, status: lastStatus, detail: "Quality gate failed", qualityGate: gate };
      }
      // WARN/NONE: keep polling until timeout (analysis may still be settling)
    } catch (error) {
      const msg = sanitizeText(error instanceof Error ? error.message : String(error), 200);
      lastError = msg;
      options.onPoll?.({ attempt, elapsedMs: Date.now() - start, status: "ERROR_FETCH" });
    }
    await sleep(options.pollMs);
  }

  return {
    passed: false,
    status: lastStatus,
    detail: `Timed out waiting for quality gate after ${options.timeoutMs}ms (last=${lastStatus}${lastError ? `, error=${lastError}` : ""})`,
    qualityGate: null
  };
}

export function canMerge(gate: GateResult): boolean {
  return gate.passed && gate.status === "OK";
}

export async function decideGateWithOmega(app: OmegaApp | null, gate: GateResult): Promise<GateResult> {
  if (!app) return gate;
  try {
    const text = (await runAgentText(app, "gate", `status=${gate.status} passed=${gate.passed} detail=${gate.detail}. Return MERGE or SKIP.`)).toUpperCase();
    if (text.includes("MERGE") && gate.passed) return gate;
    if (text.includes("SKIP")) return { ...gate, passed: false, detail: `${gate.detail} (omega-gate: SKIP)` };
  } catch {
    // fall back to deterministic gate result
  }
  return gate;
}
