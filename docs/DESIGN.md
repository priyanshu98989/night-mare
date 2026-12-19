# Tech Debt Night Crew - Design

## 1. Research summary (real docs)

### Omega (Future AGI)
- **Language/SDK**: TypeScript (Node.js >= 22.18). Packages: `@future-agi/omega` (CLI) and `@future-agi/omega-core` / `@future-agi/omega-sdk` (libraries). Also Python client (`omega-client`) for calling a served agent, but agents are defined in TS.
- **Model providers (33+)**: OpenAI, Anthropic, Google Gemini, Groq, OpenRouter, xAI, DeepSeek, Mistral, Azure OpenAI, Ollama, Vertex AI, Bedrock and others. Selected via `vendor:model` string (e.g. `openai:gpt-4o-mini`); key read from vendor env var (e.g. `OPENAI_API_KEY`). `createProviderFromModel()` builds provider.
- **Orchestration primitives used here**: `agent()` to define named agents (Reader, Fixer, Gate, Reviewer) with instructions/model/tools; `createOmega()` to register them in one app; `app.run()` / `app.runJson()` to invoke. Deterministic control flow stays in our orchestrator (safer for unattended 6h run); Omega provides the agent runtime, model/provider abstraction, and structured runs. This is intentional: a hard state machine is more crash-safe than LLM-driven control flow.
- **Docs**: https://docs.futureagi.com/docs/omega (quickstart, agents, handoffs/teams, workflows).

### Tirion (Sonar)
- **What**: Free coding agent (desktop + CLI) by Sonar. Uses your own model/provider. Edits code in a repo.
- **Non-interactive headless mode** (real flags from docs):  
  `tirion --cd <repo> --access auto --prompt-permission-mode fail-on-ask --format result-json --prompt "<task>"`
  - `--prompt`/`-p`: run prompt, print answer, exit. Repeatable.
  - `--cd DIR`: workspace dir.
  - `--access auto|workspace|...`: access level. `auto` lets Auto reviewer handle routine work.
  - `--prompt-permission-mode fail-on-ask`: deny requests that need approval and exit 1 (safe for unattended CI). `allow-and-record` is default but riskier.
  - `--format result-json`: one JSON object with `final_text`, `outcome.status`, `exit_classification`, `usage`.
  - `--result-file FILE`: save result object.
  - `--timeout SECONDS`: wall-clock bound.
  - Exit codes: 0 success, 1 failure/incomplete, 2 usage, 3 not found, 75 connection lost, 130/143 interrupted. `exit_classification`: success|incomplete|failure|permission_fail|structured_output_invalid|budget_cap|connection_lost|cancelled.
- **Docs**: https://www.tirioncode.com/reference/automate/headless/

### SonarQube Cloud
- REST API with Bearer/Basic token. Endpoints used: `GET /api/issues/search` (componentKeys, issueStatuses, p/ps), `GET /api/qualitygates/project_status` (projectKey). Analysis triggered by CI/scanner on push (we poll project_status).

## 2. Full folder structure

```
night-shift-crew/
  .env.example
  .gitignore
  package.json
  tsconfig.json
  README.md
  docs/
    DESIGN.md
  src/
    config.ts                 # env loading + validation
    types.ts                  # shared domain types
    logger.ts                 # append-only JSONL + console logger
    sonarqube/
      client.ts               # existing: fetch issues, quality gate
      filter.ts               # existing: SAFE issue filter
      types.ts                # existing
    core/
      state.ts                # crash-safe state (atomic write), resume logic
      git.ts                  # git/gh helpers (branch, commit, push, revert)
      tirion.ts               # tirion --prompt runner (real CLI)
      retry.ts                # exponential backoff
      shell.ts                # small exec wrapper
    agents/
      reader.ts               # picks next SAFE issue (Omega agent + deterministic)
      fixer.ts                # builds prompt, runs Tirion (every code change)
      gate.ts                 # waits for analysis, checks quality gate
      reviewer.ts             # Omega agent: reviews result / writes summary notes
    orchestrator/
      run.ts                  # main overnight loop
    report/
      morning-report.ts       # HTML+Markdown generator
    dashboard/
      server.ts               # no-deps Node http server
      ui.ts                   # dark navy/orange/green-yellow-red UI
    scripts/
      list-issues.ts          # existing verify script
      start.ts                # entrypoint
      kill-test.ts            # simulate kill mid-job + restart
      report.ts               # regenerate report from state/log
  state/                      # runtime (gitignored contents)
    .gitkeep
  logs/
    .gitkeep
  reports/                    # generated morning reports
  tests/
    filter.test.ts
    state.test.ts
```

## 3. Agents (responsibilities)

All four are defined as Omega `agent()` specs (model via `MODEL` env, provider built by Omega). The orchestrator invokes them; Git/Sonar/Tirion side effects are deterministic tools/helpers so they are auditable and retry-safe.

- **Reader Agent** (`reader`): input = open issues + state. Output (structured) = next SAFE issue to attempt or `none`. Responsibility: select highest-value safe issue not already processed/in-flight; enforce "single-file, minor smell/bug, no security". Uses existing filter; records decision.
- **Fixer Agent** (`fixer`): input = one issue + repo context. Responsibility: craft a precise, minimal fix prompt; invoke `tirion --prompt` in the target repo; confirm git diff is scoped to issue file. Every code change goes through Tirion (no manual edits by us). On empty/overscoped diff -> fail step.
- **Gate Agent** (`gate`): input = branch/commit. Responsibility: push branch, wait for SonarQube analysis on project/PR (poll with timeout), fetch quality gate + issue status. Output = PASS/FAIL/PENDING_TIMEOUT with evidence. Never merges on FAIL.
- **Reviewer Agent** (`reviewer`): Omega LLM agent. input = issue + diff summary + gate result. Output = short human-readable verdict/reason and morning-report blurb. Also used to summarize failures kindly. No merge authority.

## 4. Workflow of one issue (every failure path)

State machine (persisted after EVERY transition):

`PICKED -> BRANCH_CREATED -> TIRION_RUNNING -> TIRION_DONE -> DIFF_VALIDATED -> COMMITTED -> PUSHED -> WAITING_ANALYSIS -> GATE_CHECKED -> MERGED | REVERTED | SKIPPED`

Per-issue record carries `step`, `branch`, `attempt`, `tirionSessionId`, `commitSha`, timestamps, `error`.

1. **Pick** (Reader): get open issues from SonarQube, filter SAFE, drop ones in state with status done/skipped/merged. Pick next (deterministic sort: severity MINOR>INFO, then file, then line). Persist `PICKED`.
   - failure: SonarQube API error -> retry w/ backoff; after max retries log and sleep then continue loop (run continues).
2. **Create branch**: `git checkout -B nightshift/<issueKey>-<slug>` from clean `TARGET_BRANCH`. Persist `BRANCH_CREATED` with branch name.
   - failure: git dirty/checkout fails -> mark SKIPPED(reason=git), return to base branch.
3. **Run Tirion fix** (Fixer): build prompt including rule, message, file, line, "fix only this issue, minimal change, no refactor, keep behavior". Run `tirion --cd <repo> --access auto --prompt-permission-mode fail-on-ask --format result-json --result-file <tmp> --prompt "<prompt>"`. Persist `TIRION_RUNNING` (with prompt hash) BEFORE spawn; store result/exit/sessionId AFTER. Every code change via Tirion.
   - failure: nonzero exit / exit_classification != success / timeout -> mark REVERTED(reason=tirion_failed), restore branch.
   - failure: permission_fail -> SKIPPED(reason=permission_denied).
4. **Validate diff**: `git diff --name-only`. Must contain exactly the issue file (or a same-file test only if configured; default: only issue file). Reject multi-file, no-change, or out-of-scope. Persist `DIFF_VALIDATED`.
   - failure: no diff -> SKIPPED(reason=no_change). overscoped -> REVERTED(reason=overscoped_diff).
5. **Commit**: `git add <file>; git commit -m "fix(sonar): <rule> <file>:<line>"`. Persist `COMMITTED` with sha.
6. **Push**: `git push -u origin <branch>`. Persist `PUSHED`.
   - failure: push fails -> retry backoff; if still fails REVERTED(reason=push_failed).
7. **Wait for analysis / Gate**: poll SonarQube project status (and issue status for the key) until analysis reflects new commit or timeout. Poll interval `ANALYSIS_POLL_MS`, timeout `ANALYSIS_TIMEOUT_MS`. Persist `WAITING_ANALYSIS` with poll count.
   - failure: timeout -> SKIPPED(reason=analysis_timeout), revert branch remote? (leave branch, no merge).
   - failure: API error -> retry backoff.
8. **Quality gate**: fetch quality gate. PASS => eligible to merge. FAIL => REVERTED(reason=quality_gate_failed).
9. **Merge**: merge only on PASS. Strategy: `git checkout TARGET_BRANCH && git merge --ff-only <branch> && git push origin TARGET_BRANCH` (configurable). Persist `MERGED`. 
   - failure: merge conflict/push fail -> REVERTED(reason=merge_failed), restore base.
10. **Revert/cleanup**: on REVERTED, `git checkout TARGET_BRANCH`, `git branch -D <branch>`, delete remote branch if pushed (best effort), record reason. Never touch unrelated files.
11. **Loop**: continue to next issue. One failure never kills run; top-level loop catches, logs, backs off, continues.

Idempotency keys: issue key + branch name. Before creating branch/Tirion/merge we check state: if step already completed, skip to next step.

## 5. State schema & resume logic

`state/run.json` (atomic write: write tmp then rename):
```json
{
  "runId": "uuid",
  "startedAt": "ISO",
  "updatedAt": "ISO",
  "status": "running|completed|stopped",
  "targetRepo": "...",
  "targetBranch": "main",
  "dryRun": false,
  "currentIssueKey": "AY...",
  "issues": {
    "AY...": {
      "issueKey": "AY...",
      "rule": "...",
      "filePath": "...",
      "line": 12,
      "message": "...",
      "severity": "MINOR",
      "type": "CODE_SMELL",
      "status": "picked|branch_created|tirion_running|tirion_done|diff_validated|committed|pushed|waiting_analysis|gate_checked|merged|reverted|skipped",
      "step": "same as status",
      "branch": "nightshift/AY...-slug",
      "attempts": 1,
      "tirionSessionId": "sess_...",
      "tirionExit": 0,
      "commitSha": "abc",
      "qualityGate": "OK|ERROR|...",
      "reason": null,
      "startedAt": "ISO",
      "updatedAt": "ISO",
      "transitions": [{"at":"ISO","from":null,"to":"picked","note":"..."}]
    }
  },
  "stats": { "fixed": 0, "skipped": 0, "reverted": 0, "failedSteps": 0 }
}
```

Resume logic (on start):
- Load state if exists. If `status=running`, this is a restart/crash recovery.
- For `currentIssueKey`: read its step.
  - `PICKED`/`BRANCH_CREATED`: ensure git on base, recreate branch (idempotent `checkout -B`), continue at TIRION.
  - `TIRION_RUNNING`: we don't know if Tirion changed files. Check git diff; if scoped diff exists -> treat as TIRION_DONE; if no diff -> rerun Tirion only if no tirion result recorded (we persisted RUNNING before spawn, DONE after) and attempts < limit; else skip. This prevents duplicate Tirion calls when result was recorded.
  - `TIRION_DONE`/`DIFF_VALIDATED`: continue to commit.
  - `COMMITTED`: continue to push.
  - `PUSHED`/`WAITING_ANALYSIS`: continue polling gate (idempotent).
  - `GATE_CHECKED`: if PASS and not merged -> merge; if FAIL -> revert.
  - `MERGED`/`REVERTED`/`SKIPPED`: clear currentIssueKey, pick next.
- Never create duplicate branch names (deterministic from issue key). Never merge twice (check if branch already merged / sha on target). Never call Tirion again after a recorded successful result for the same attempt.

## 6. Log format & event types

Append-only JSONL: `logs/run-<runId>.jsonl`. Also human console output.
Each line:
```json
{"ts":"ISO","level":"info|warn|error","runId":"...","issueKey":"AY...|null","event":"RUN_START","msg":"...","data":{...}}
```
Event types: `RUN_START`, `RUN_RESUME`, `ISSUES_FETCHED`, `ISSUE_PICKED`, `ISSUE_SKIPPED`, `BRANCH_CREATED`, `TIRION_START`, `TIRION_END`, `DIFF_VALIDATED`, `DIFF_REJECTED`, `COMMIT_CREATED`, `PUSHED`, `ANALYSIS_POLL`, `GATE_RESULT`, `MERGED`, `REVERTED`, `STEP_RETRY`, `STEP_FAILED`, `RUN_ERROR`, `RUN_END`, `REPORT_GENERATED`.

## 7. Morning report data

Generated from state + log (`reports/morning-report-<runId>.md` and `.html`).
Contains: run start/end/duration, target repo/project, issues fixed (key, rule, file, line, commit/branch), skipped with reasons, quality gate results, before/after issue counts (SonarQube at start vs end), one failure and how it recovered (first STEP_FAILED/REVERTED that later had a successful next issue or retry), totals. Fun but clear ("Night Crew clocked in/out", "mopped up", "tripped over a cable but got back up").

## 8. Top 5 risks & mitigations

1. **Tirion makes overscoped/risky changes** -> strict diff validator (only issue file), fail-on-ask permission mode, safe-issue filter, never merge on gate fail, revert on any violation.
2. **Crash mid-run leaves dirty git / half state** -> atomic state writes after every step; resume logic reconstructs from git+state; TIRION_RUNNING handled by diff check; idempotent branch names.
3. **SonarQube analysis never arrives / rate limits** -> poll with timeout, exponential backoff, mark SKIPPED(analysis_timeout) and continue; never block forever.
4. **Duplicate merges / repeated Tirion calls on restart** -> deterministic branch names, state step guards, "already merged/commit exists" checks, record tirion result before moving on.
5. **Bad credentials / missing env / model mismatch** -> config validation at startup with clear errors; dry-run mode with mocks; no secrets in code; .env.example; Omega model is configurable `vendor:model`.

## 9. Omega usage note

Omega is TS and real (`@future-agi/omega-core`, `agent()`, `createOmega()`, `createProviderFromModel()`). We define the four agents as Omega agents. The overnight control loop is deterministic for crash-safety; Reviewer uses Omega model call for summaries. If no model key is provided, Reviewer falls back to deterministic text and the run still works (logged).
