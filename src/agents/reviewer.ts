import type { IssueRecord } from "../types.js";
import { hasModelKey } from "../config.js";

export type ReviewInput = {
  record: IssueRecord;
  gateStatus: string;
  gateDetail: string;
  diffFiles: string[];
};

export async function reviewWithOmega(input: ReviewInput, model: string): Promise<string> {
  if (!hasModelKey(model)) {
    return deterministicReview(input);
  }

  try {
    // Real Omega call. Kept small and optional so the run works without a key.
    const omega = await import("@future-agi/omega-core");
    const agent = omega.agent({
      id: "reviewer",
      name: "Reviewer",
      instructions:
        "You summarize code-fix outcomes for a morning report. Be factual, short, and clear. No secrets. Mention risk if any.",
      model
    });
    const prompt = [
      `Issue: ${input.record.issueKey} ${input.record.rule} ${input.record.filePath}:${input.record.line ?? "?"}`,
      `Message: ${input.record.message}`,
      `Diff files: ${input.diffFiles.join(", ") || "(none)"}`,
      `Quality gate: ${input.gateStatus} - ${input.gateDetail}`,
      `Write 1-2 sentence review for the morning report.`
    ].join("\n");
    const result = await omega.runAgent(agent, prompt);
    const text = (result as { content?: string }).content?.trim();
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
