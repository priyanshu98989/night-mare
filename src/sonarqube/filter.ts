import type { SafeIssue, SonarIssue } from "./types.js";

const ALLOWED_TYPES = new Set(["CODE_SMELL", "BUG"]);
const ALLOWED_SEVERITIES = new Set(["INFO", "MINOR"]);

export function extractFilePath(issue: SonarIssue): string | null {
  const component = issue.component.trim();
  const project = issue.project.trim();

  if (!component || component === project) {
    return null;
  }

  const prefix = `${project}:`;
  if (component.startsWith(prefix)) {
    const filePath = component.slice(prefix.length).trim();
    return filePath.length > 0 ? filePath : null;
  }

  // Fallback: some components may already be a path
  if (component.includes("/") || component.includes("\\")) {
    return component;
  }

  return null;
}

export function isSafeIssue(issue: SonarIssue): issue is SafeIssue {
  if (!ALLOWED_TYPES.has(issue.type)) {
    return false;
  }

  if (!ALLOWED_SEVERITIES.has(issue.severity)) {
    return false;
  }

  if (issue.type === "BUG" && issue.severity !== "MINOR" && issue.severity !== "INFO") {
    return false;
  }

  const filePath = extractFilePath(issue);
  if (!filePath) {
    return false;
  }

  // Defensive: skip anything that looks security-related by tag
  const tags = (issue.tags ?? []).map((tag) => tag.toLowerCase());
  const blockedTags = new Set(["security", "hotspot", "vulnerability", "injection", "xss", "csrf"]);
  if (tags.some((tag) => blockedTags.has(tag))) {
    return false;
  }

  return true;
}

export function filterSafeIssues(issues: SonarIssue[]): SafeIssue[] {
  const safe: SafeIssue[] = [];

  for (const issue of issues) {
    const filePath = extractFilePath(issue);
    if (!filePath) {
      continue;
    }
    if (!isSafeIssue(issue)) {
      continue;
    }
    safe.push({ ...issue, filePath });
  }

  // Only single-file fixes: dedupe is not needed, but ensure one component per issue.
  // Grouping by file is useful for the report; keep deterministic order.
  return safe.sort((a, b) => {
    const fileCompare = a.filePath.localeCompare(b.filePath);
    if (fileCompare !== 0) {
      return fileCompare;
    }
    const lineA = a.line ?? a.textRange?.startLine ?? 0;
    const lineB = b.line ?? b.textRange?.startLine ?? 0;
    return lineA - lineB;
  });
}

export function summarizeByFile(issues: SafeIssue[]): Map<string, SafeIssue[]> {
  const byFile = new Map<string, SafeIssue[]>();
  for (const issue of issues) {
    const existing = byFile.get(issue.filePath);
    if (existing) {
      existing.push(issue);
    } else {
      byFile.set(issue.filePath, [issue]);
    }
  }
  return byFile;
}
