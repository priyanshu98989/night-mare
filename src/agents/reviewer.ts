import type { IssueRecord } from "../types.js";
import type { OmegaApp } from "../core/omega.js";
import { runAgentText } from "../core/omega.js";
import { sanitizeText } from "../core/sanitize.js";

export type ReviewInput = {
  record: IssueRecord;
  gateStatus: string;
  gateDetail: string;
  diffFiles: string[];
};

export async function reviewWithOmega(input: ReviewInput, app: OmegaApp | null): Promise<string> {
  if (!app) {
    return deterministicReview(input);
  }

  try {
    const prompt = [
      `Issue: ${input.record.issueKey} ${input.record.rule} ${input.record.filePath}:${input.record.line ?? "?"}`,
      `Message: ${sanitizeText(input.record.message, 1000)}`,
      `Diff files: ${sanitizeText(input.diffFiles.join(", "), 500) || "(none)"}`,
      `Quality gate: ${sanitizeText(input.gateStatus, 100)} - ${sanitizeText(input.gateDetail, 500)}`,
      `Write 1-2 sentence review for the morning report.`
    ].join("\n");
    const text = await runAgentText(app, "reviewer", prompt);
    return text || deterministicReview(input);
  } catch {
    return deterministicReview(input);
  }
}

export function deterministicReview(input: ReviewInput): string {
  const loc = `${input.record.filePath}:${input.record.line ?? "?"}`;
  if (input.gateStatus === "OK") {
    return `Fixed ${input.record.rule} at ${loc} with a minimal change; gate passed.`;
  }
  return `Attempted ${input.record.rule} at ${loc}; gate=${input.gateStatus}. ${input.gateDetail}`;
}
