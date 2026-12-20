import { agent, createOmega, createProviderFromModel } from "@future-agi/omega-core";
import type { OmegaApp } from "@future-agi/omega-core";

export type { OmegaApp };

export function buildOmegaApp(model: string): OmegaApp {
  const provider = createProviderFromModel(model);
  return createOmega({
    providers: [provider],
    agents: [
      agent({
        id: "reader",
        name: "Reader",
        instructions: "You select the next SAFE SonarQube issue to fix. Return ONLY the issue key to work on next, or NONE. Prefer in-progress issues first, else smallest safe low-risk fix (MINOR before INFO). Never pick security issues.",
        model
      }),
      agent({
        id: "fixer",
        name: "Fixer",
        instructions: "You write a single precise instruction for Tirion to fix one SonarQube issue. Return ONLY the instruction text. Must: change only the named file, minimal diff, no refactor, keep behavior, no secrets. Every code change will be done by Tirion.",
        model
      }),
      agent({
        id: "gate",
        name: "Gate",
        instructions: "You evaluate SonarQube quality gate results. Return ONLY one word: MERGE if status is OK and safe to merge; otherwise SKIP. Be strict.",
        model
      }),
      agent({
        id: "reviewer",
        name: "Reviewer",
        instructions: "You summarize code-fix outcomes for a morning report. Be factual, short, and clear. No secrets. Mention risk if any.",
        model
      })
    ]
  });
}

export async function runAgentText(app: OmegaApp, id: string, prompt: string): Promise<string> {
  const run = await app.run(id, prompt);
  const content = run.content;
  if (typeof content === "string") {
    return content.trim();
  }
  if (Array.isArray(content)) {
    return content
      .map((part) => (typeof (part as { text?: unknown }).text === "string" ? String((part as { text: string }).text) : ""))
      .join("\n")
      .trim();
  }
  return "";
}
