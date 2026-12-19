export function renderDashboardHtml(): string {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8"/>
<meta name="viewport" content="width=device-width, initial-scale=1"/>
<title>Tech Debt Night Crew - Dashboard</title>
<style>
  :root { --bg:#0b1a2b; --panel:#12263f; --panel2:#0f2036; --text:#e8f0fa; --muted:#9bb0c9; --orange:#ff8a3d; --green:#3ddc97; --yellow:#ffd166; --red:#ff5c7a; --line:#1f3a5c; }
  * { box-sizing:border-box; }
  body { margin:0; font-family: ui-sans-serif, Segoe UI, Arial, sans-serif; background:linear-gradient(180deg,#081321,#0b1a2b); color:var(--text); }
  .wrap { max-width:1280px; margin:0 auto; padding:24px 18px 50px; }
  .top { display:flex; justify-content:space-between; gap:16px; align-items:flex-start; margin-bottom:18px; flex-wrap:wrap; }
  h1 { margin:0; font-size:30px; } h1 span { color:var(--orange); }
  .sub { color:var(--muted); margin:6px 0 0; }
  .badge { display:inline-block; padding:6px 12px; border-radius:999px; font-weight:700; font-size:13px; background:#1a3354; border:1px solid var(--line); }
  .badge.running { color:var(--green); } .badge.completed { color:var(--orange); } .badge.stopped { color:var(--yellow); }
  .grid { display:grid; grid-template-columns: repeat(auto-fit,minmax(170px,1fr)); gap:12px; margin:18px 0; }
  .card { background:var(--panel); border:1px solid var(--line); border-radius:12px; padding:14px; }
  .label { color:var(--muted); font-size:12px; text-transform:uppercase; letter-spacing:.08em; }
  .value { font-size:28px; font-weight:700; margin-top:6px; }
  .green{color:var(--green)} .yellow{color:var(--yellow)} .red{color:var(--red)} .orange{color:var(--orange)}
  .cols { display:grid; grid-template-columns: 1.2fr .8fr; gap:16px; }
  @media (max-width: 980px) { .cols { grid-template-columns: 1fr; } }
  .panel { background:var(--panel); border:1px solid var(--line); border-radius:12px; padding:16px; min-width:0; }
  h2 { margin:0 0 12px; font-size:17px; }
  .log { background:#091523; border:1px solid var(--line); border-radius:10px; padding:12px; height:420px; overflow:auto; font-family: ui-monospace, Consolas, monospace; font-size:12px; line-height:1.5; }
  .log-line { padding:4px 0; border-bottom:1px solid #13253d; }
  .log-line .ts { color:#7f97b3; }
  .log-line .ev { color:var(--orange); font-weight:700; }
  .log-line.error .ev { color:var(--red); }
  .log-line.warn .ev { color:var(--yellow); }
  table { width:100%; border-collapse:collapse; font-size:13px; }
  th,td { padding:8px 6px; border-bottom:1px solid var(--line); text-align:left; vertical-align:top; }
  th { color:var(--muted); font-weight:600; }
  .muted { color:var(--muted); }
  .status-pill { display:inline-block; padding:2px 8px; border-radius:999px; font-size:11px; font-weight:700; background:#18304f; }
  .status-pill.merged { color:var(--green); }
  .status-pill.skipped { color:var(--yellow); }
  .status-pill.reverted { color:var(--red); }
  .status-pill.running { color:var(--orange); }
  a.btn { color:var(--orange); text-decoration:none; font-weight:700; }
  .meta { color:var(--muted); font-size:13px; display:flex; gap:14px; flex-wrap:wrap; margin-top:8px; }
  code { color:#ffd9bf; }
</style>
</head>
<body>
<div class="wrap">
  <div class="top">
    <div>
      <h1><span>🌙</span> Tech Debt Night Crew</h1>
      <p class="sub">Live Night View + Morning Report. Watching agents clean up safe SonarQube issues while you sleep.</p>
      <div class="meta">
        <span>Run: <code id="runId">-</code></span>
        <span>Repo: <code id="repo">-</code></span>
        <span>Uptime: <strong id="uptime">-</strong></span>
      </div>
    </div>
    <div style="text-align:right">
      <div id="runStatus" class="badge">loading</div>
      <div style="margin-top:10px"><a class="btn" href="/api/report" target="_blank">Open Morning Report ↗</a></div>
    </div>
  </div>

  <div class="grid">
    <div class="card"><div class="label">Agent status</div><div class="value orange" id="agentStatus">-</div></div>
    <div class="card"><div class="label">Fixed</div><div class="value green" id="fixed">0</div></div>
    <div class="card"><div class="label">Skipped</div><div class="value yellow" id="skipped">0</div></div>
    <div class="card"><div class="label">Reverted</div><div class="value red" id="reverted">0</div></div>
    <div class="card"><div class="label">Tirion calls</div><div class="value" id="tirionCalls">0</div></div>
    <div class="card"><div class="label">Quality gate</div><div class="value" id="gate">-</div></div>
  </div>

  <div class="cols">
    <div class="panel">
      <h2>Live log stream</h2>
      <div id="log" class="log"><div class="muted">Waiting for log entries...</div></div>
    </div>
    <div class="panel">
      <h2>Issue tracker</h2>
      <div style="overflow:auto; max-height:420px;">
        <table>
          <thead><tr><th>Issue</th><th>File</th><th>Status</th><th>Reason</th></tr></thead>
          <tbody id="issues"><tr><td colspan="4" class="muted">No state yet.</td></tr></tbody>
        </table>
      </div>
    </div>
  </div>
</div>
<script>
  function esc(s) { return String(s ?? '').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;'); }
  function fmtUptime(start) {
    if (!start) return '-';
    const ms = Date.now() - Date.parse(start);
    if (!Number.isFinite(ms) || ms < 0) return '-';
    const sec = Math.floor(ms/1000); const h=Math.floor(sec/3600); const m=Math.floor((sec%3600)/60); const s=sec%60;
    return (h? h+'h ':'') + (m||h? m+'m ':'') + s+'s';
  }
  function statusClass(s) {
    if (!s) return '';
    if (s === 'merged') return 'merged';
    if (s === 'skipped') return 'skipped';
    if (s === 'reverted') return 'reverted';
    return 'running';
  }
  async function refresh() {
    try {
      const state = await (await fetch('/api/state')).json();
      if (!state || state.error) {
        document.getElementById('runStatus').textContent = state?.error ? 'no state' : 'no state';
        return;
      }
      document.getElementById('runId').textContent = state.runId || '-';
      document.getElementById('repo').textContent = state.targetRepo || '-';
      document.getElementById('uptime').textContent = fmtUptime(state.startedAt);
      const rs = document.getElementById('runStatus');
      rs.textContent = state.status || '-';
      rs.className = 'badge ' + (state.status || '');
      const stats = state.stats || {};
      document.getElementById('fixed').textContent = stats.fixed ?? 0;
      document.getElementById('skipped').textContent = stats.skipped ?? 0;
      document.getElementById('reverted').textContent = stats.reverted ?? 0;
      document.getElementById('tirionCalls').textContent = stats.tirionCalls ?? 0;
      document.getElementById('gate').textContent = state.finalQualityGate || state.baselineQualityGate || '-';
      const current = state.currentIssueKey ? state.issues?.[state.currentIssueKey] : null;
      document.getElementById('agentStatus').textContent = current ? (current.step || 'working') : (state.status === 'completed' ? 'done' : 'idle');

      const issues = Object.values(state.issues || {}).sort((a,b)=> (b.updatedAt||'').localeCompare(a.updatedAt||'')).slice(0,50);
      const tbody = document.getElementById('issues');
      tbody.innerHTML = issues.length ? issues.map(i => '<tr>'
        + '<td><code>' + esc(i.issueKey) + '</code><div class="muted">' + esc(i.rule) + '</div></td>'
        + '<td class="muted">' + esc(i.filePath) + ':' + esc(i.line ?? '?') + '</td>'
        + '<td><span class="status-pill ' + statusClass(i.status) + '">' + esc(i.status) + '</span></td>'
        + '<td class="muted">' + esc(i.reason || '') + '</td></tr>').join('') : '<tr><td colspan="4" class="muted">No issues yet.</td></tr>';

      const logRes = await (await fetch('/api/log?runId=' + encodeURIComponent(state.runId || ''))).json();
      const entries = (logRes.entries || []).slice(-120);
      const logEl = document.getElementById('log');
      if (entries.length) {
        logEl.innerHTML = entries.map(e => {
          const cls = e.level === 'error' ? 'error' : (e.level === 'warn' ? 'warn' : '');
          return '<div class="log-line ' + cls + '"><span class="ts">' + esc(e.ts) + '</span> <span class="ev">' + esc(e.event) + '</span> ' + esc(e.msg) + (e.issueKey ? ' <span class="muted">[' + esc(e.issueKey) + ']</span>' : '') + '</div>';
        }).join('');
        logEl.scrollTop = logEl.scrollHeight;
      }
    } catch (e) {
      // ignore transient errors
    }
  }
  refresh();
  setInterval(refresh, 2000);
</script>
</body>
</html>`;
}
