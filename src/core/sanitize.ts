export function stripControlChars(value: string): string {
  return value.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, "");
}

export function redactSecrets(value: string): string {
  return value
    .replace(/\b(?:gh[pousr]_[A-Za-z0-9]{20,})\b/gi, "[REDACTED]")
    .replace(/\b(?:sk-[A-Za-z0-9_-]{16,})\b/gi, "[REDACTED]")
    .replace(/\b(?:AIza[0-9A-Za-z_-]{20,})\b/gi, "[REDACTED]")
    .replace(/\b(?:xox[baprs]-[A-Za-z0-9-]{10,})\b/gi, "[REDACTED]")
    .replace(
      /\b(SONAR_TOKEN|GITHUB_TOKEN|GEMINI_API_KEY|OPENAI_API_KEY|ANTHROPIC_API_KEY|OPENROUTER_API_KEY|API_KEY|TOKEN|SECRET|PASSWORD)(\s*[=:]\s*)([^\s,;}"']+)/gi,
      (_match, key: string, separator: string) => `${key}${separator}[REDACTED]`
    );
}

export function sanitizeText(value: unknown, max = 2000): string {
  const raw = typeof value === "string" ? value : String(value ?? "");
  const cleaned = stripControlChars(redactSecrets(raw));
  return cleaned.length > max ? `${cleaned.slice(0, max)}...` : cleaned;
}

export function sanitizeData(data: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(data)) {
    if (/token|secret|password|api[_-]?key|authorization/i.test(key)) {
      out[key] = "[REDACTED]";
    } else if (typeof value === "string") {
      out[key] = sanitizeText(value);
    } else if (Array.isArray(value)) {
      out[key] = value.map((item) => (typeof item === "string" ? sanitizeText(item) : sanitizeDataValue(item)));
    } else if (value && typeof value === "object") {
      out[key] = sanitizeDataValue(value as Record<string, unknown>);
    } else {
      out[key] = value;
    }
  }
  return out;
}

function sanitizeDataValue(value: unknown): unknown {
  if (typeof value === "string") return sanitizeText(value);
  if (Array.isArray(value)) return value.map(sanitizeDataValue);
  if (value && typeof value === "object") return sanitizeData(value as Record<string, unknown>);
  return value;
}

export function safeError(error: unknown, max = 500): string {
  const raw = error instanceof Error ? error.message : String(error ?? "");
  return sanitizeText(raw, max);
}
