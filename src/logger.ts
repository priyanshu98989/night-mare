import fs from "node:fs";
import path from "node:path";
import { sanitizeData, sanitizeText } from "./core/sanitize.js";
import type { LogEntry, LogEvent, LogLevel } from "./types.js";

export class Logger {
  private readonly logFile: string;
  readonly runId: string;

  constructor(logDir: string, runId: string) {
    this.runId = runId;
    fs.mkdirSync(logDir, { recursive: true });
    this.logFile = path.join(logDir, `run-${runId}.jsonl`);
  }

  get filePath(): string {
    return this.logFile;
  }

  log(level: LogLevel, event: LogEvent, msg: string, data?: Record<string, unknown>, issueKey?: string | null): void {
    const safeMsg = sanitizeText(msg, 2000);
    const safeIssueKey = issueKey ? sanitizeText(issueKey, 200) : null;
    const safeEntryData = data ? sanitizeData(data) : undefined;
    const entry: LogEntry = {
      ts: new Date().toISOString(),
      level,
      runId: this.runId,
      issueKey: safeIssueKey,
      event,
      msg: safeMsg,
      ...(safeEntryData ? { data: safeEntryData } : {})
    };
    const line = JSON.stringify(entry);
    fs.appendFileSync(this.logFile, line + "\n", "utf8");
    const prefix = `[${entry.ts}] [${level.toUpperCase()}] [${event}]`;
    const suffix = issueKey ? ` (issue=${issueKey})` : "";
    const detail = data ? ` ${safeData(data)}` : "";
    const out = `${prefix}${suffix} ${msg}${detail}`;
    if (level === "error") {
      console.error(out);
    } else {
      console.log(out);
    }
  }

  info(event: LogEvent, msg: string, data?: Record<string, unknown>, issueKey?: string | null): void {
    this.log("info", event, msg, data, issueKey);
  }
  warn(event: LogEvent, msg: string, data?: Record<string, unknown>, issueKey?: string | null): void {
    this.log("warn", event, msg, data, issueKey);
  }
  error(event: LogEvent, msg: string, data?: Record<string, unknown>, issueKey?: string | null): void {
    this.log("error", event, msg, data, issueKey);
  }
}

function safeData(data: Record<string, unknown>): string {
  try {
    const s = JSON.stringify(sanitizeData(data));
    return s.length > 500 ? `${s.slice(0, 500)}...` : s;
  } catch {
    return "[unserializable]";
  }
}

export function readLogFile(filePath: string): LogEntry[] {
  if (!fs.existsSync(filePath)) {
    return [];
  }
  const content = fs.readFileSync(filePath, "utf8");
  const entries: LogEntry[] = [];
  for (const line of content.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    try {
      entries.push(JSON.parse(trimmed) as LogEntry);
    } catch {
      // skip malformed line
    }
  }
  return entries;
}
