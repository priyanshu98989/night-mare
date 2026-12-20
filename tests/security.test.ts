import test from "node:test";
import assert from "node:assert/strict";
import { redactSecrets, safeError, sanitizeText } from "../src/core/sanitize.js";
import { parseGitHubRepo } from "../src/core/github.js";
import { extractFilePath, isSafeIssue } from "../src/sonarqube/filter.js";
import type { SonarIssue } from "../src/sonarqube/types.js";

const baseIssue: SonarIssue = {
  key: "A1",
  rule: "ts:S1",
  severity: "MINOR",
  component: "p:src/a.ts",
  project: "p",
  line: 1,
  message: "m",
  type: "CODE_SMELL",
  status: "OPEN"
};

test("secret-like values are redacted from logs and errors", () => {
  const fakeGithubToken = `ghp_${"a".repeat(36)}`;
  const fakeOpenAiToken = `sk-${"b".repeat(24)}`;
  const labelledToken = ["GITHUB", "TOKEN"].join("_");
  const input = `token=${fakeGithubToken} ${labelledToken}=abc123 ${fakeOpenAiToken}`;
  const redacted = redactSecrets(input);
  assert.doesNotMatch(redacted, /ghp_a/);
  assert.doesNotMatch(redacted, /abc123/);
  assert.doesNotMatch(redacted, /sk-b/);
  assert.match(redacted, /\[REDACTED\]/);

  const err = new Error(`failed with ${fakeGithubToken}`);
  assert.doesNotMatch(safeError(err), /ghp_a/);
});

test("control characters are stripped from log text", () => {
  assert.equal(sanitizeText("hello\u001b[31mworld"), "hello[31mworld");
});

test("unsafe Sonar file paths are rejected", () => {
  assert.equal(extractFilePath({ ...baseIssue, component: "p:../../etc/passwd" }), null);
  assert.equal(extractFilePath({ ...baseIssue, component: "p:C:\\Windows\\system32" }), null);
  assert.equal(isSafeIssue({ ...baseIssue, component: "p:/tmp/evil.ts" }), false);
  assert.equal(extractFilePath(baseIssue), "src/a.ts");
});

test("GitHub repo parsing rejects path manipulation", () => {
  assert.throws(() => parseGitHubRepo("o/r/../admin"));
  assert.throws(() => parseGitHubRepo("o/r?x=1"));
  assert.deepEqual(parseGitHubRepo("https://github.com/o/r.git"), { owner: "o", repo: "r" });
});
