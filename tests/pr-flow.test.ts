import test from "node:test";
import assert from "node:assert/strict";
import { canMerge, decideGateWithOmega, waitForQualityGate } from "../src/agents/gate.js";
import { parseGitHubRepo, findPrForBranch } from "../src/core/github.js";
import type { GateResult } from "../src/types.js";
import type { OmegaApp } from "../src/core/omega.js";

const okGate = {
  projectStatus: { status: "OK" as const, conditions: [], ignoredConditions: false }
};

test("quality gate poll is PR-scoped", async () => {
  const seen: Array<string | undefined> = [];
  const result = await waitForQualityGate({
    fetchQualityGateStatus: async (pullRequest?: string) => {
      seen.push(pullRequest);
      return okGate;
    }
  }, { pollMs: 1, timeoutMs: 100, dryRun: false, pullRequest: "42" });

  assert.deepEqual(seen, ["42"]);
  assert.equal(canMerge(result), true);
});

test("failed or non-OK gate cannot merge", () => {
  assert.equal(canMerge({ passed: true, status: "WARN", detail: "", qualityGate: null }), false);
  assert.equal(canMerge({ passed: false, status: "OK", detail: "", qualityGate: null }), false);
  assert.equal(canMerge({ passed: true, status: "OK", detail: "", qualityGate: null }), true);
});

test("Omega gate can only veto, never force a merge", async () => {
  const app = {
    run: async () => ({ content: "MERGE" })
  } as unknown as OmegaApp;
  const failed: GateResult = { passed: false, status: "ERROR", detail: "gate failed", qualityGate: null };
  const result = await decideGateWithOmega(app, failed);
  assert.equal(canMerge(result), false);
});

test("GitHub repo input is validated", () => {
  assert.deepEqual(parseGitHubRepo("octocat/hello-world"), { owner: "octocat", repo: "hello-world" });
  assert.throws(() => parseGitHubRepo("octocat/hello-world?state=all"));
  assert.throws(() => parseGitHubRepo("../secret/repo"));
});

test("PR lookup reuses an existing PR for the branch", async () => {
  const originalFetch = globalThis.fetch;
  let requested = "";
  globalThis.fetch = (async (input: string | URL | Request) => {
    requested = String(input);
    return new Response(JSON.stringify([{
      number: 7,
      html_url: "https://github.com/o/r/pull/7",
      state: "open",
      merged_at: null,
      head: { ref: "nightshift/a1" },
      base: { ref: "main" }
    }]), { status: 200, headers: { "Content-Type": "application/json" } });
  }) as typeof fetch;

  try {
    const pr = await findPrForBranch({
      token: "unused",
      repo: { owner: "o", repo: "r" }
    }, "nightshift/a1");
    assert.equal(pr?.number, 7);
    assert.match(requested, /state=all/);
    assert.match(requested, /head=o%3Anightshift%2Fa1/);
  } finally {
    globalThis.fetch = originalFetch;
  }
});
