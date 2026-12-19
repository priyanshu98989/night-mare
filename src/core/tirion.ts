import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { runShell } from "./shell.js";
import type { TirionResult } from "../types.js";

export type TirionRunOptions = {
  tirionBin: string;
  repoDir: string;
  prompt: string;
  access: string;
  permissionMode: string;
  timeoutMs?: number;
  dryRun?: boolean;
};

export function buildFixPrompt(issue: { key: string; rule: string; filePath: string; line: number | null; message: string; severity: string; type: string }): string {
  const location = issue.line ? `${issue.filePath}:${issue.line}` : issue.filePath;
  return [
    `Fix this SonarQube issue with the smallest safe change.`,
    `Issue key: ${issue.key}`,
    `Rule: ${issue.rule}`,
    `Type: ${issue.type}`,
    `Severity: ${issue.severity}`,
    `Location: ${location}`,
    `Message: ${issue.message}`,
    ``,
    `Constraints:`,
    `- Change only ${issue.filePath} unless absolutely impossible.`,
    `- Do not refactor unrelated code.`,
    `- Keep behavior the same except fixing this issue.`,
    `- Do not add secrets or unsafe code.`,
    `- After editing, run the smallest relevant verification if available.`,
    `Return a short summary of what changed.`
  ].join("\n");
}

export async function runTirionFix(options: TirionRunOptions): Promise<TirionResult> {
  if (options.dryRun) {
    return runDryRunFix(options);
  }

  const resultFile = path.join(os.tmpdir(), `tirion-result-${Date.now()}-${Math.random().toString(16).slice(2)}.json`);
  const args = [
    "--cd",
    options.repoDir,
    "--access",
    options.access,
    "--prompt-permission-mode",
    options.permissionMode,
    "--format",
    "result-json",
    "--result-file",
    resultFile,
    "--timeout",
    String(Math.max(30, Math.floor((options.timeoutMs ?? 300000) / 1000))),
    "--prompt",
    options.prompt
  ];

  const proc = await runShell(options.tirionBin, args, {
    cwd: options.repoDir,
    timeoutMs: (options.timeoutMs ?? 300000) + 30000,
    allowNonZero: true
  });

  let raw: unknown = null;
  if (fs.existsSync(resultFile)) {
    try {
      raw = JSON.parse(fs.readFileSync(resultFile, "utf8"));
    } catch {
      raw = null;
    }
    try { fs.unlinkSync(resultFile); } catch { /* ignore */ }
  }

  const obj = (raw && typeof raw === "object" ? (raw as Record<string, unknown>) : null);
  const exitClassification = typeof obj?.exit_classification === "string" ? obj.exit_classification : null;
  const sessionId = typeof obj?.session_id === "string"
    ? obj.session_id
    : (typeof obj?.sessionId === "string" ? obj.sessionId : null);
  const finalText = typeof obj?.final_text === "string"
    ? obj.final_text
    : (typeof obj?.finalText === "string" ? obj.finalText : proc.stdout.trim());
  const ok = proc.exitCode === 0 && (exitClassification === null || exitClassification === "success");

  return {
    ok,
    exitCode: proc.exitCode,
    exitClassification,
    sessionId,
    finalText,
    raw: raw ?? { stdout: proc.stdout.slice(-2000), stderr: proc.stderr.slice(-2000) }
  };
}

async function runDryRunFix(options: TirionRunOptions): Promise<TirionResult> {
  // Mocked Tirion: apply a tiny, safe, deterministic edit to the target line/file.
  const m = options.prompt.match(/Location: ([^\n]+)/);
  const location = m?.[1]?.trim() ?? "";
  const [filePart, linePart] = location.split(":");
  const filePath = path.resolve(options.repoDir, filePart);
  const lineNum = Number(linePart);

  if (!fs.existsSync(filePath)) {
    return { ok: false, exitCode: 1, exitClassification: "failure", sessionId: "dry-run", finalText: `DRY_RUN: file not found ${filePart}` };
  }

  const original = fs.readFileSync(filePath, "utf8");
  const lines = original.split(/\r?\n/);
  const idx = Number.isFinite(lineNum) && lineNum > 0 ? lineNum - 1 : lines.findIndex((l) => l.length > 0);
  if (idx < 0 || idx >= lines.length) {
    return { ok: false, exitCode: 1, exitClassification: "failure", sessionId: "dry-run", finalText: `DRY_RUN: line not found ${location}` };
  }

  const line = lines[idx];
  let next = line;
  if (/\bvar\b/.test(line)) {
    next = line.replace(/\bvar\b/, "let");
  } else if (/!=\s*null/.test(line) && !/!==\s*null/.test(line)) {
    next = line.replace(/!=\s*null/, "!== null");
  } else if (/==\s*null/.test(line) && !/===\s*null/.test(line)) {
    next = line.replace(/==\s*null/, "=== null");
  } else if (!line.trim().startsWith("//") && line.trim().length > 0) {
    next = line.replace(/\s+$/, "");
    if (next === line) {
      // no-op safe marker: add a trailing comment only if truly nothing else to do
      next = line + " /* night-shift-reviewed */";
    }
  }

  if (next === line) {
    return { ok: false, exitCode: 1, exitClassification: "failure", sessionId: "dry-run", finalText: "DRY_RUN: no safe edit applicable" };
  }

  lines[idx] = next;
  fs.writeFileSync(filePath, lines.join("\n"), "utf8");
  return {
    ok: true,
    exitCode: 0,
    exitClassification: "success",
    sessionId: "dry-run",
    finalText: `DRY_RUN: applied mock fix at ${location}`
  };
}
