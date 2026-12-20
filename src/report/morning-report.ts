import fs from "node:fs";
import path from "node:path";
import type { RunState, LogEntry } from "../types.js";
import { readLogFile } from "../logger.js";
import { sanitizeText } from "../core/sanitize.js";

export type ReportPaths = { md: string; html: string };

export function generateMorningReport(state: RunState, logFile: string, reportDir: string): ReportPaths {
  fs.mkdirSync(reportDir, { recursive: true });
  const entries = readLogFile(logFile);
  const md = buildMarkdown(state, entries);
  const html = buildHtml(state, entries);
  const base = `morning-report-${state.runId}`;
  const mdPath = path.join(reportDir, `${base}.md`);
  const htmlPath = path.join(reportDir, `${base}.html`);
  fs.writeFileSync(mdPath, md, "utf8");
  fs.writeFileSync(htmlPath, html, "utf8");
  return { md: mdPath, html: htmlPath };
}

function md(value: unknown, max = 500): string {
  return sanitizeText(String(value ?? ""), max).replace(/([\\`*_{}\[\]()#+\-.!|>])/g, "\\$1");
}

function buildMarkdown(state: RunState, entries: LogEntry[]): string {
  const issues = Object.values(state.issues);
  const fixed = issues.filter((i) => i.status === "merged");
  const skipped = issues.filter((i) => i.status === "skipped");
  const reverted = issues.filter((i) => i.status === "reverted");
  const duration = formatDuration(state.startedAt, state.updatedAt);
  const failure = pickFailureAndRecovery(entries);

  const lines: string[] = [];
  lines.push(`# 🌙 Tech Debt Night Crew - Morning Report`);
  lines.push("");
  lines.push(`> The Night Crew clocked in, wrestled some tech debt, and left the place tidier than it found it.`);
  lines.push("");
  lines.push(`## Run summary`);
  lines.push(`- Run ID: \`${md(state.runId)}\``);
  lines.push(`- Status: **${md(state.status)}**`);
  lines.push(`- Started: ${md(state.startedAt)}`);
  lines.push(`- Ended: ${md(state.updatedAt)}`);
  lines.push(`- Duration: ${md(duration)}`);
  lines.push(`- Target repo: \`${md(state.targetRepo)}\``);
  lines.push(`- Target branch: \`${md(state.targetBranch)}\``);
  lines.push(`- Dry run: ${state.dryRun ? "yes (mocked SonarQube/Tirion)" : "no"}`);
  lines.push("");
  lines.push(`## Scoreboard`);
  lines.push(`- Issues fixed (merged): **${fixed.length}**`);
  lines.push(`- Issues skipped: **${skipped.length}**`);
  lines.push(`- Issues reverted: **${reverted.length}**`);
  lines.push(`- Tirion calls: **${state.stats.tirionCalls}**`);
  lines.push(`- Failed steps (recovered/handled): **${state.stats.failedSteps}**`);
  lines.push(`- Open issues (baseline -> final): **${state.baselineOpenIssues ?? "?"} -> ${state.finalOpenIssues ?? "?"}**`);
  lines.push(`- Quality gate (baseline -> final): **${state.baselineQualityGate ?? "?"} -> ${state.finalQualityGate ?? "?"}**`);
  lines.push("");

  lines.push(`## Fixed issues`);
  if (fixed.length === 0) {
    lines.push(`- None this run. (Even heroes need a quiet night.)`);
  } else {
    for (const i of fixed) {
      lines.push(`- \`${md(i.issueKey)}\` ${md(i.rule)} at \`${md(`${i.filePath}:${i.line ?? "?"}`)}\` - merged${i.commitSha ? ` (${md(i.commitSha.slice(0, 8))})` : ""}`);
    }
  }
  lines.push("");

  lines.push(`## Skipped / reverted (with reasons)`);
  const nonFixed = [...skipped, ...reverted].sort((a, b) => a.updatedAt.localeCompare(b.updatedAt));
  if (nonFixed.length === 0) {
    lines.push(`- None. Clean sweep.`);
  } else {
    for (const i of nonFixed) {
      lines.push(`- \`${md(i.issueKey)}\` ${md(i.rule)} at \`${md(`${i.filePath}:${i.line ?? "?"}`)}\` - **${md(i.status)}**: ${md(i.reason ?? "no reason recorded")}`);
    }
  }
  lines.push("");

  lines.push(`## Quality gate results`);
  const gateEntries = entries.filter((e) => e.event === "GATE_RESULT");
  if (gateEntries.length === 0) {
    lines.push(`- No quality gate checks recorded.`);
  } else {
    for (const e of gateEntries) {
      lines.push(`- ${md(e.ts)} \`${md(e.issueKey ?? "-")}\`: ${md(e.msg)} (${md(String(e.data?.status ?? "?"))})`);
    }
  }
  lines.push("");

  lines.push(`## One failure and how it recovered`);
  if (failure) {
    lines.push(`- Failure: ${md(failure.failure)}`);
    lines.push(`- Recovery: ${md(failure.recovery)}`);
  } else {
    lines.push(`- No notable failures. The night was suspiciously peaceful.`);
  }
  lines.push("");

  lines.push(`## Fun note`);
  lines.push(`The Night Crew fixed what it could, skipped what it shouldn't touch, and never merged without a green gate. Coffee not included.`);
  lines.push("");
  return lines.join("\n");
}

function buildHtml(state: RunState, entries: LogEntry[]): string {
  const issues = Object.values(state.issues);
  const fixed = issues.filter((i) => i.status === "merged");
  const skipped = issues.filter((i) => i.status === "skipped");
  const reverted = issues.filter((i) => i.status === "reverted");
  const duration = formatDuration(state.startedAt, state.updatedAt);
  const failure = pickFailureAndRecovery(entries);
  const gateEntries = entries.filter((e) => e.event === "GATE_RESULT");

  const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
  const row = (cells: string[]) => `<tr>${cells.map((c) => `<td>${c}</td>`).join("")}</tr>`;
  const issueRows = (items: typeof issues) => items.length
    ? items.map((i) => row([esc(i.issueKey), esc(i.rule), esc(`${i.filePath}:${i.line ?? "?"}`), esc(i.status), esc(i.reason ?? (i.commitSha?.slice(0, 8) ?? "-"))])).join("")
    : `<tr><td colspan="5" class="muted">None</td></tr>`;

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8"/>
<meta name="viewport" content="width=device-width, initial-scale=1"/>
<title>Tech Debt Night Crew - Morning Report</title>
<style>
  :root { --bg:#0b1a2b; --panel:#12263f; --panel2:#0f2036; --text:#e8f0fa; --muted:#9bb0c9; --orange:#ff8a3d; --green:#3ddc97; --yellow:#ffd166; --red:#ff5c7a; --line:#1f3a5c; }
  * { box-sizing:border-box; }
  body { margin:0; font-family: ui-sans-serif, Segoe UI, Arial, sans-serif; background:linear-gradient(180deg,#081321,#0b1a2b); color:var(--text); }
  .wrap { max-width:1100px; margin:0 auto; padding:32px 20px 60px; }
  .hero { background:linear-gradient(135deg,rgba(255,138,61,.18),rgba(61,220,151,.08)); border:1px solid #2a466d; border-radius:16px; padding:28px; margin-bottom:20px; }
  h1 { margin:0 0 8px; font-size:32px; }
  h1 .moon { color:var(--orange); }
  .sub { color:var(--muted); margin:0; }
  .grid { display:grid; grid-template-columns: repeat(auto-fit,minmax(180px,1fr)); gap:14px; margin:20px 0; }
  .card { background:var(--panel); border:1px solid var(--line); border-radius:12px; padding:16px; }
  .label { color:var(--muted); font-size:12px; text-transform:uppercase; letter-spacing:.08em; }
  .value { font-size:28px; font-weight:700; margin-top:6px; }
  .green{color:var(--green)} .yellow{color:var(--yellow)} .red{color:var(--red)} .orange{color:var(--orange)}
  .panel { background:var(--panel); border:1px solid var(--line); border-radius:12px; padding:18px; margin-top:16px; }
  h2 { margin:0 0 12px; font-size:18px; color:#fff; }
  table { width:100%; border-collapse:collapse; font-size:14px; }
  th,td { padding:10px 8px; border-bottom:1px solid var(--line); text-align:left; vertical-align:top; }
  th { color:var(--muted); font-weight:600; }
  .muted { color:var(--muted); }
  .pill { display:inline-block; padding:3px 10px; border-radius:999px; font-size:12px; font-weight:700; background:#1a3354; }
  .meta { display:flex; flex-wrap:wrap; gap:10px 18px; color:var(--muted); font-size:14px; margin-top:10px; }
  code { color:#ffd9bf; }
</style>
</head>
<body>
<div class="wrap">
  <div class="hero">
    <h1><span class="moon">🌙</span> Tech Debt Night Crew</h1>
    <p class="sub">Morning report - the crew clocked in, cleaned up safe SonarQube issues, and refused to merge anything sketchy.</p>
    <div class="meta">
      <span>Run: <code>${esc(state.runId)}</code></span>
      <span>Status: <span class="pill">${esc(state.status)}</span></span>
      <span>Duration: <strong>${esc(duration)}</strong></span>
      <span>Mode: <strong>${state.dryRun ? "Dry run (mocked)" : "Live"}</strong></span>
    </div>
  </div>
  <div class="grid">
    <div class="card"><div class="label">Fixed</div><div class="value green">${fixed.length}</div></div>
    <div class="card"><div class="label">Skipped</div><div class="value yellow">${skipped.length}</div></div>
    <div class="card"><div class="label">Reverted</div><div class="value red">${reverted.length}</div></div>
    <div class="card"><div class="label">Quality gate</div><div class="value orange">${esc(state.finalQualityGate ?? state.baselineQualityGate ?? "?")}</div></div>
  </div>
  <div class="panel">
    <h2>Run details</h2>
    <div class="meta">
      <span>Started: ${esc(state.startedAt)}</span>
      <span>Ended: ${esc(state.updatedAt)}</span>
      <span>Repo: <code>${esc(state.targetRepo)}</code></span>
      <span>Branch: <code>${esc(state.targetBranch)}</code></span>
      <span>Issues: ${esc(String(state.baselineOpenIssues ?? "?"))} -> ${esc(String(state.finalOpenIssues ?? "?"))}</span>
    </div>
  </div>
  <div class="panel">
    <h2>Fixed issues</h2>
    <table><thead><tr><th>Issue</th><th>Rule</th><th>Location</th><th>Status</th><th>Commit/Reason</th></tr></thead><tbody>${issueRows(fixed)}</tbody></table>
  </div>
  <div class="panel">
    <h2>Skipped / reverted</h2>
    <table><thead><tr><th>Issue</th><th>Rule</th><th>Location</th><th>Status</th><th>Reason</th></tr></thead><tbody>${issueRows([...skipped, ...reverted])}</tbody></table>
  </div>
  <div class="panel">
    <h2>Quality gate checks</h2>
    <table><thead><tr><th>Time</th><th>Issue</th><th>Result</th></tr></thead>
      <tbody>${gateEntries.length ? gateEntries.map((e) => row([esc(e.ts), esc(e.issueKey ?? "-"), esc(`${e.msg} (${String(e.data?.status ?? "?")})`)])).join("") : `<tr><td colspan="3" class="muted">No gate checks recorded.</td></tr>`}</tbody>
    </table>
  </div>
  <div class="panel">
    <h2>One failure and recovery</h2>
    <p>${failure ? `<strong>Failure:</strong> ${esc(failure.failure)}<br/><strong>Recovery:</strong> ${esc(failure.recovery)}` : `<span class="muted">No notable failures. Suspiciously peaceful.</span>`}</p>
  </div>
  <div class="panel">
    <h2>Morning note</h2>
    <p class="muted">Fixed what was safe, skipped what was spicy, never merged without a green gate. ☕</p>
  </div>
</div>
</body>
</html>`;
}

function pickFailureAndRecovery(entries: LogEntry[]): { failure: string; recovery: string } | null {
  const fail = entries.find((e) => e.event === "STEP_FAILED" || e.event === "REVERTED");
  if (!fail) return null;
  const failIdx = entries.indexOf(fail);
  const recovery = entries.slice(failIdx + 1).find((e) => e.event === "MERGED" || e.event === "ISSUE_PICKED" || e.event === "RUN_END");
  return {
    failure: `${fail.ts} ${fail.event} ${fail.msg}${fail.issueKey ? ` (issue ${fail.issueKey})` : ""}${fail.data?.error ? `: ${String(fail.data.error)}` : fail.data?.reason ? `: ${String(fail.data.reason)}` : ""}`,
    recovery: recovery
      ? `${recovery.ts} ${recovery.event} ${recovery.msg}${recovery.issueKey ? ` (issue ${recovery.issueKey})` : ""}`
      : "Run recorded the failure and continued safely (no merge performed for that issue)."
  };
}

function formatDuration(startIso: string, endIso: string): string {
  const start = Date.parse(startIso);
  const end = Date.parse(endIso);
  if (!Number.isFinite(start) || !Number.isFinite(end) || end < start) return "?";
  const totalSec = Math.floor((end - start) / 1000);
  const h = Math.floor(totalSec / 3600);
  const m = Math.floor((totalSec % 3600) / 60);
  const s = totalSec % 60;
  const parts = [];
  if (h) parts.push(`${h}h`);
  if (m || h) parts.push(`${m}m`);
  parts.push(`${s}s`);
  return parts.join(" ");
}
