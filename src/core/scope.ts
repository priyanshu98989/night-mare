import path from "node:path";

export function safeRelativePath(input: string): string | null {
  if (typeof input !== "string") return null;
  const trimmed = input.trim();
  if (!trimmed || trimmed.startsWith("/") || trimmed.startsWith("\\") || /^[A-Za-z]:[\\/]/.test(trimmed)) {
    return null;
  }
  const normalized = trimmed.replace(/\\/g, "/");
  const segments = normalized.split("/");
  if (segments.some((segment) => segment === "..")) {
    return null;
  }
  const cleaned = segments.filter((segment) => segment.length > 0 && segment !== ".");
  return cleaned.length > 0 ? cleaned.join("/") : null;
}

export function resolveIssuePath(repoDir: string, filePath: string): string | null {
  const relative = safeRelativePath(filePath);
  if (!relative) return null;
  const root = path.resolve(repoDir);
  const resolved = path.resolve(root, relative);
  const check = path.relative(root, resolved);
  if (!check || check.startsWith("..") || path.isAbsolute(check)) return null;
  return resolved;
}

export function validateChangedFiles(changed: string[], allowedFile: string): string[] {
  const allowed = safeRelativePath(allowedFile);
  if (!allowed) return changed.slice();
  return changed.filter((file) => safeRelativePath(file) !== allowed);
}
