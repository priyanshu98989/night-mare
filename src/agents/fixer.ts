import type { IssueRecord } from "../types.js";
import { buildFixPrompt, runTirionFix } from "../core/tirion.js";

export type FixerOptions = {
  tirionBin: string;
  repoDir: string;
  access: string;
  permissionMode: string;
  timeoutMs: number;
  dryRun: boolean;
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
  const result = await runTirionFix({
    tirionBin: options.tirionBin,
    repoDir: options.repoDir,
    prompt,
    access: options.access,
    permissionMode: options.permissionMode,
    timeoutMs: options.timeoutMs,
    dryRun: options.dryRun
  });
  return { prompt, result };
}
