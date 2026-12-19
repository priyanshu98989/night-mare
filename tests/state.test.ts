import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { createInitialState, saveState, loadState, transitionIssue, upsertIssue, getResumeAction } from "../src/core/state.js";
import type { SafeIssue } from "../src/sonarqube/types.js";

const issue: SafeIssue = {
  key: "A1",
  rule: "ts:S1",
  severity: "MINOR",
  component: "p:src/a.ts",
  project: "p",
  line: 1,
  message: "m",
  type: "CODE_SMELL",
  status: "OPEN",
  filePath: "src/a.ts"
};

test("state save/load round trip is resumable", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "nsc-state-"));
  const state = createInitialState({ runId: "r1", targetRepo: "repo", targetBranch: "main", dryRun: true });
  upsertIssue(state, issue);
  transitionIssue(state, "A1", "branch_created", "b");
  saveState(dir, state);
  const loaded = loadState(dir);
  assert.ok(loaded);
  assert.equal(loaded.runId, "r1");
  assert.equal(loaded.issues["A1"].step, "branch_created");
  assert.equal(getResumeAction(loaded.issues["A1"]), "tirion");
});

test("resume action avoids rework after commit", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "nsc-state-"));
  const state = createInitialState({ runId: "r2", targetRepo: "repo", targetBranch: "main", dryRun: true });
  upsertIssue(state, issue);
  transitionIssue(state, "A1", "tirion_done");
  transitionIssue(state, "A1", "diff_validated");
  transitionIssue(state, "A1", "committed");
  saveState(dir, state);
  const loaded = loadState(dir);
  assert.ok(loaded);
  assert.equal(getResumeAction(loaded.issues["A1"]), "push");
});
