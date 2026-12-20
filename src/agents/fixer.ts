import type { IssueRecord } from "../types.js";
import type { OmegaApp } from "../core/omega.js";
import { runAgentText } from "../core/omega.js";
import { safeRelativePath } from "../core/scope.js";
import { sanitizeText } from "../core/sanitize.js";
import { buildFixPrompt, runTirionFix } from "../core/tirion.js";

export type FixerOptions = {
  tirionBin: string;
  repoDir: string;
  access: string;
  permissionMode: string;
  timeoutMs: number;
  dryRun: boolean;
  allowedFile?: string;
  app?: OmegaApp | null;
};

export function makeFixPrompt(record: IssueRecord): string {
  return buildFixPrompt({
    key: record.issueKey,
    rule: record.rule,
    filePath: record.filePath,
    line: record.line,
    message: record.message,
    severity: record.severity,
    type: record.type
  });
}

export async function runFixer(record: IssueRecord, options: FixerOptions) {
  const prompt = makeFixPrompt(record);
  // Omega agent (Fixer) crafts the final Tirion instruction (configurable model). Fallback = deterministic prompt.
  let finalPrompt = prompt;
  if (options.app) {
    try {
      const text = sanitizeText(await runAgentText(options.app, "fixer", prompt), 8000);
      const allowed = safeRelativePath(options.allowedFile ?? record.filePath);
      if (text.length > 40 && allowed && text.includes(allowed) && !/\b(?:src|tests|docs|lib)\/[A-Za-z0-9_.-]+/g.test(text.replace(allowed, ""))) {
        finalPrompt = text;
      }
    } catch {
      // deterministic fallback
    }
  }
  const result = await runTirionFix({
    tirionBin: options.tirionBin,
    repoDir: options.repoDir,
    prompt: finalPrompt,
    access: options.access,
    permissionMode: options.permissionMode,
    timeoutMs: options.timeoutMs,
    dryRun: options.dryRun,
    allowedFile: options.allowedFile ?? safeRelativePath(record.filePath) ?? undefined
  });
  return { prompt: finalPrompt, result };
}
