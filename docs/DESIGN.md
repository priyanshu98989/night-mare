# Tech Debt Night Crew - Design

## 1. Research summary (real docs)

### Omega (Future AGI)
- **Language/SDK**: TypeScript (Node.js >= 22.18). Package: `@future-agi/omega-core` (installed).
- **Model providers (33+)**: OpenAI, Anthropic, Google Gemini, Groq, OpenRouter, xAI, DeepSeek, Mistral, Azure OpenAI, Ollama, Vertex AI, Bedrock and others. Selected via `vendor:model` string (e.g. `google:gemini-2.0-flash`, `openai:gpt-4o-mini`); key read from vendor env var (e.g. `GEMINI_API_KEY`, `OPENAI_API_KEY`). `createProviderFromModel()` builds provider.
- **Primitives used here**: `agent()` to define named agents (Reader, Fixer, Gate, Reviewer) with instructions/model; `runAgent()` to invoke them from the orchestration flow; `createOmega()` to register them in one app; `entrypoint()`/`task()` to wrap the main loop as an Omega workflow (`src/scripts/start.ts`). Git/Sonar/Tirion/GitHub side effects stay deterministic and auditable, with crash-safe state.
- **Docs**: https://docs.futureagi.com/docs/omega (quickstart, agents, handoffs/teams, workflows).

### Tirion (Sonar)
- **What**: Free coding agent (desktop + CLI) by Sonar. Uses your own model/provider. Edits code in a repo.
- **Non-interactive headless mode** (real flags from docs):  
  `tirion --cd <repo> --access auto --prompt-permission-mode fail-on-ask --format result-json --prompt "<task>"`
  - `--prompt`/`-p`: run prompt, print answer, exit. Repeatable.
  - `--cd DIR`: workspace dir.
  - `--access auto|workspace|...`: access level.
  - `--prompt-permission-mode fail-on-ask`: deny requests that need approval and exit 1 (safe for unattended CI).
  - `--format result-json`: one JSON object with `final_text`, `outcome.status`, `exit_classification`, `usage`.
  - `--result-file FILE`: save result object.
  - `--timeout SECONDS`: wall-clock bound.
  - Exit codes: 0 success, 1 failure/incomplete, 2 usage, 3 not found, 75 connection lost, 130/143 interrupted. `exit_classification`: success|incomplete|failure|permission_fail|structured_output_invalid|budget_cap|connection_lost|cancelled.
- **Docs**: https://www.tirioncode.com/reference/automate/headless/

### SonarQube Cloud / GitHub
- SonarQube REST API: `GET /api/issues/search` (componentKeys, issueStatuses, p/ps), `GET /api/qualitygates/project_status` (projectKey, optional `pullRequest`).
- GitHub REST API: `GET /repos/{owner}/{repo}/pulls?state=open&head=owner:branch`, `POST /repos/{owner}/{repo}/pulls`, `PUT /repos/{owner}/{repo}/pulls/{n}/merge`, `PATCH /repos/{owner}/{repo}/pulls/{n}`.

## 2. Full folder structure (key parts)

```
night-shift-crew/
  .env.example
  README.md
  docs/DESIGN.md
  src/
    config.ts                 # env loading + validation (MODEL, GitHub, Sonar, Tirion)
    types.ts                  # shared domain types (PR fields in IssueRecord)
    logger.ts                 # append-only JSONL + console logger
    sonarqube/
      client.ts               # fetch issues, quality gate (optional PR key)
      filter.ts               # SAFE issue filter
      types.ts
    core/
      state.ts                # crash-safe state (atomic write), resume logic
      git.ts                  # git helpers (branch, commit, push, cleanup)
      github.ts               # GitHub REST API PR helpers
      omega.ts                # Omega app: registers Reader/Fixer/Gate/Reviewer
      tirion.ts               # tirion --prompt runner (real CLI)
      retry.ts                # exponential backoff
      shell.ts                # small exec wrapper
    agents/
      reader.ts               # Omega Reader agent + deterministic fallback
      fixer.ts                # Omega Fixer agent -> Tirion prompt runner
      gate.ts                 # Omega Gate agent + Sonar PR quality-gate polling
      reviewer.ts             # Omega Reviewer agent for report summary
    orchestrator/
      run.ts                  # main overnight loop (PR flow, resume-aware)
    report/
      morning-report.ts
    dashboard/
      server.ts
      ui.ts
    scripts/
      start.ts                # Omega entrypoint/workflow -> runNightCrew
      smoke.ts                # real single-issue end-to-end
      list-issues.ts
      kill-test.ts            # simulate kill mid-job + restart (dry run)
      report.ts
  state/                      # runtime (gitignored contents)
  logs/
  reports/
  tests/
    filter.test.ts
    state.test.ts
```

## 3. Agents (responsibilities)

All four are defined as Omega `agent()` specs (model via `MODEL` env, provider built by Omega). The main loop is wrapped in an Omega `entrypoint`/`task` workflow; side effects are deterministic helpers.

- **Reader Agent** (`reader`): input = open issues + state. Output = next SAFE issue to attempt or `none`. Respects in-progress issues first. Fallback = deterministic sort (MINOR>INFO, file, line).
- **Fixer Agent** (`fixer`): input = one issue + repo context. Writes a precise minimal Tirion instruction; calls `tirion --prompt`. Every code change goes through Tirion.
- **Gate Agent** (`gate`): input = PR number + Sonar project. Polls quality gate with `pullRequest=<n>` and double-checks the PASS/FAIL decision via Omega. Never merges on FAIL.
- **Reviewer Agent** (`reviewer`): input = issue + diff summary + gate result. Writes a short morning-report summary. No merge authority.

## 4. Workflow of one issue (every failure path)

State machine (persisted after EVERY transition):

`PICKED -> BRANCH_CREATED -> TIRION_RUNNING -> TIRION_DONE -> DIFF_VALIDATED -> COMMITTED -> PUSHED -> PR_OPENED -> WAITING_ANALYSIS -> GATE_CHECKED -> MERGED | REVERTED | SKIPPED`

Per-issue record carries `step`, `branch`, `attempt`, `tirionSessionId`, `tirionExit`, `commitSha`, `prNumber`, `prUrl`, `qualityGate`, `reason`, timestamps, `transitions`.

1. **Pick** (Reader): fetch open issues, filter SAFE, skip terminal states. Persist `PICKED`.
2. **Create branch**: deterministic `nightshift/<issueKey>-<slug>` from clean `TARGET_BRANCH`; persist `BRANCH_CREATED`.
3. **Run Tirion fix** (Fixer): persist `TIRION_RUNNING` before spawn, store result/exit/sessionId after. On restart with no diff and no recorded result, mark `SKIPPED(tirion_interrupted)` rather than invoking Tirion twice. Every code change via Tirion.
4. **Validate diff**: only the issue file allowed; paths are canonicalized and traversal/absolute paths are rejected before prompt, mock edit and staging. Empty -> SKIPPED(no_change); overscoped -> SKIPPED(overscoped_diff).
5. **Commit**: `git add <file>; git commit -m "fix(sonar): <rule> <file>:<line>"`. Persist `COMMITTED` with sha.
6. **Push**: `git push -u origin <branch>`. Persist `PUSHED`.
7. **Open/reuse PR**: GitHub REST API. Persist `prNumber`/`prUrl` first, then transition `PR_OPENED`. Resume checks all PR states for the branch and reuses an open PR; non-open PRs are skipped, never recreated.
8. **Gate**: poll SonarQube PR quality gate (`pullRequest=<prNumber>`), transition `WAITING_ANALYSIS` -> `GATE_CHECKED`. Real runs fail closed when `prNumber` is missing. Omega Gate can only veto. Timeout -> SKIPPED(analysis_timeout). FAIL -> close PR + SKIPPED(quality_gate_failed).
9. **Merge**: only on a fresh PR-scoped `OK` re-check (including after resume). Merge PR via GitHub API (squash). Persist `MERGED`. Never direct push to base.
10. **Revert/cleanup**: on failure, close PR, restore base branch, delete local branch; remote branch left for audit on real runs.
11. **Loop**: continue to next issue. One failure never kills run.

Idempotency keys: issue key, deterministic branch name, PR number in state. Resume checks existing diff/result/PR before repeating side effects.

## 5. State schema & resume logic

`state/run.json` (atomic write: write tmp then rename). `IssueRecord` includes the PR fields above; `RunState` includes baseline/final issue counts + quality gates, stats, and current issue.

Resume logic (on start):
- Acquire an exclusive `state/run.lock` (stale locks from dead PIDs are cleared); load state if `status=running`; resume `currentIssueKey`.
- `TIRION_RUNNING`: if scoped diff exists -> continue; if recorded exit -> continue; else mark `SKIPPED(tirion_interrupted)` without another CLI call.
- `COMMITTED` -> push; `PUSHED`/`PR_OPENED` -> reuse/open PR then gate; `WAITING_ANALYSIS`/`GATE_CHECKED` -> poll, re-check gate, then merge or close; terminal -> next issue.
- Never duplicate PRs: `findPrForBranch(owner:branch)` queries `state=all` before `createPullRequest`; non-open PRs are skipped.
- Never merge twice: fresh PR-scoped gate must be OK, PR must be open, and state is terminal after merge.

## 6. Log format & event types

Append-only JSONL: `logs/run-<runId>.jsonl`. Also console output.
Events include: `RUN_START`, `RUN_RESUME`, `ISSUES_FETCHED`, `ISSUE_PICKED`, `BRANCH_CREATED`, `TIRION_START`, `TIRION_END`, `DIFF_VALIDATED`, `DIFF_REJECTED`, `COMMIT_CREATED`, `PUSHED`, `PR_OPENED`, `PR_MERGED`, `PR_CLOSED`, `ANALYSIS_POLL`, `GATE_RESULT`, `MERGED`, `REVERTED`, `STEP_RETRY`, `STEP_FAILED`, `RUN_END`, `REPORT_GENERATED`.

## 7. Morning report data

Generated from state + log (`reports/morning-report-<runId>.md` and `.html`).
Contains: run start/end/duration, target repo/project, fixed/skipped issues with reasons and PR links, quality gate results, before/after issue counts, failure+recovery note, totals.

## 8. Top 5 risks & mitigations

1. **Tirion makes overscoped/risky changes** -> strict diff validator, fail-on-ask, safe filter, PR review, never merge on gate fail.
2. **Crash mid-run leaves dirty git / half state** -> atomic state writes; resume reconstructs from git+state; diff/PR existence checks prevent duplicates.
3. **SonarQube PR analysis never arrives / rate limits** -> poll with timeout, exponential backoff, SKIPPED(analysis_timeout), continue.
4. **Duplicate PR/merge/Tirion on restart** -> deterministic branch names, PR reuse via GitHub API, state step guards, recorded tirion result.
5. **Bad credentials / missing env / model mismatch** -> startup validation; Gemini preferred via `MODEL=google:...` + `GEMINI_API_KEY`; dry-run mode with mocks; no secrets in code.

## 9. Omega usage note

Omega is TS and real (`@future-agi/omega-core`, `agent()`, `createOmega()`, `createProviderFromModel()`, `entrypoint()`, `task()`). We define the four agents as Omega agents and wrap the main loop in an Omega workflow. The orchestrator invokes them through plain wrapper functions that call `app.run(id, prompt)`; if no model key is configured or the call fails, deterministic fallbacks keep the run working (logged). Real runs should configure `MODEL` and the matching key.
