import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { resolveIssuePath, safeRelativePath, validateChangedFiles } from "../src/core/scope.js";
import { runTirionFix } from "../src/core/tirion.js";

test("safeRelativePath rejects traversal and absolute paths", () => {
  assert.equal(safeRelativePath("src/a.ts"), "src/a.ts");
  assert.equal(safeRelativePath("./src/a.ts"), "src/a.ts");
  assert.equal(safeRelativePath("../secret.ts"), null);
  assert.equal(safeRelativePath("src/../../secret.ts"), null);
  assert.equal(safeRelativePath("/etc/passwd"), null);
  assert.equal(safeRelativePath("C:\\Windows\\system32"), null);
});

test("resolveIssuePath stays inside the repository", () => {
  const repo = fs.mkdtempSync(path.join(os.tmpdir(), "nsc-scope-"));
  assert.equal(resolveIssuePath(repo, "src/a.ts"), path.join(repo, "src", "a.ts"));
  assert.equal(resolveIssuePath(repo, "../../etc/passwd"), null);
});

test("changed files outside the issue file are rejected", () => {
  assert.deepEqual(
    validateChangedFiles(["src/a.ts", "src/b.ts", "../secret.ts"], "src/a.ts"),
    ["src/b.ts", "../secret.ts"]
  );
  assert.deepEqual(validateChangedFiles(["src/a.ts"], "src/a.ts"), []);
});

test("dry-run Tirion refuses to write outside the allowed file", async () => {
  const repo = fs.mkdtempSync(path.join(os.tmpdir(), "nsc-tirion-"));
  fs.mkdirSync(path.join(repo, "src"));
  fs.writeFileSync(path.join(repo, "src", "a.ts"), "var a = 1;\n", "utf8");
  fs.writeFileSync(path.join(repo, "src", "b.ts"), "var b = 2;\n", "utf8");

  const result = await runTirionFix({
    tirionBin: "tirion",
    repoDir: repo,
    prompt: "Location: src/b.ts:1\nChange only src/b.ts.",
    access: "auto",
    permissionMode: "fail-on-ask",
    timeoutMs: 1000,
    dryRun: true,
    allowedFile: "src/a.ts"
  });

  assert.equal(result.ok, false);
  assert.match(result.finalText, /outside issue scope/);
  assert.equal(fs.readFileSync(path.join(repo, "src", "b.ts"), "utf8"), "var b = 2;\n");
});
