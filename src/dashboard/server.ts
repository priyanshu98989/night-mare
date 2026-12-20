import fs from "node:fs";
import path from "node:path";
import http from "node:http";
import process from "node:process";
import { loadConfig } from "../config.js";
import { loadState } from "../core/state.js";
import { readLogFile } from "../logger.js";
import { sanitizeText } from "../core/sanitize.js";
import { renderDashboardHtml } from "./ui.js";

export function startDashboard(): void {
  const config = loadConfig(false);
  const port = Number(process.env.DASHBOARD_PORT ?? "4173");
  const server = http.createServer((req, res) => {
    const rawUrl = req.url ?? "/";
    const pathname = rawUrl.split("?")[0] ?? "/";
    const search = rawUrl.includes("?") ? rawUrl.slice(rawUrl.indexOf("?") + 1) : "";
    const params = new URLSearchParams(search);

    if (pathname === "/api/state") {
      return json(res, readStateSafe(config.stateDir));
    }
    if (pathname === "/api/log") {
      const logPath = resolveLogPath(config.logDir, params.get("runId"));
      const entries = logPath ? readLogFile(logPath).slice(-200) : [];
      return json(res, { logPath, entries });
    }
    if (pathname === "/api/report") {
      const report = resolveLatestReport(config.reportDir);
      if (!report) {
        res.statusCode = 404;
        res.end("No report found");
        return;
      }
      const html = fs.readFileSync(report, "utf8");
      res.setHeader("Content-Type", "text/html; charset=utf-8");
      res.end(html);
      return;
    }
    res.setHeader("Content-Type", "text/html; charset=utf-8");
    res.end(renderDashboardHtml());
  });

  server.listen(port, "127.0.0.1", () => {
    console.log(`Dashboard: http://localhost:${port}`);
    console.log(`Reading state from ${config.stateDir} and logs from ${config.logDir}`);
  });
}

function readStateSafe(stateDir: string) {
  try {
    return loadState(stateDir);
  } catch (err) {
    return { error: sanitizeText(err instanceof Error ? err.message : String(err), 500) };
  }
}

function resolveLogPath(logDir: string, runId: string | null): string | null {
  if (runId) {
    if (!/^[A-Za-z0-9_-]+$/.test(runId)) return null;
    const p = path.join(logDir, `run-${runId}.jsonl`);
    return fs.existsSync(p) ? p : null;
  }
  if (!fs.existsSync(logDir)) return null;
  const files = fs.readdirSync(logDir)
    .filter((f) => f.startsWith("run-") && f.endsWith(".jsonl"))
    .map((f) => path.join(logDir, f))
    .sort((a, b) => fs.statSync(b).mtimeMs - fs.statSync(a).mtimeMs);
  return files[0] ?? null;
}

function resolveLatestReport(reportDir: string): string | null {
  if (!fs.existsSync(reportDir)) return null;
  const files = fs.readdirSync(reportDir)
    .filter((f) => f.startsWith("morning-report-") && f.endsWith(".html"))
    .map((f) => path.join(reportDir, f))
    .sort((a, b) => fs.statSync(b).mtimeMs - fs.statSync(a).mtimeMs);
  return files[0] ?? null;
}

function json(res: http.ServerResponse, data: unknown): void {
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  res.end(JSON.stringify(data));
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(import.meta.filename)) {
  startDashboard();
}

