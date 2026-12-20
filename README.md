# Tech Debt Night Crew (night-shift-crew)

Autonomous overnight SonarQube fixer for the **Night Shift** hackathon (WeMakeDevs x Sonar x Future AGI).

It picks SAFE SonarQube issues, fixes them one-by-one via **Tirion** (`tirion --prompt`), opens a **GitHub PR**, checks the **SonarQube quality gate on that PR**, merges the PR only on PASS (or closes it + marks the issue skipped on FAIL), logs everything, survives crashes (kill-and-resume), and writes a morning report + dashboard.

## What is real / verified
- **Real APIs used**:
  - SonarQube Web API: `GET /api/issues/search`, `GET /api/qualitygates/project_status?pullRequest=<n>` (`src/sonarqube/client.ts`).
  - GitHub REST API: find/create/merge/close PR (`src/core/github.ts`).
  - Tirion CLI (headless): `tirion --cd <repo> --access auto --prompt-permission-mode fail-on-ask --format result-json --result-file <file> --timeout <s> --prompt "<task>"` (`src/core/tirion.ts`).
  - Omega (TypeScript): `@future-agi/omega-core` registers Reader/Fixer/Gate/Reviewer agents (`src/core/omega.ts`) and invokes them from the orchestration flow (`src/agents/*`, `src/orchestrator/run.ts`, `src/scripts/start.ts`). Model is `MODEL` (default `google:gemini-2.0-flash`; Gemini key via `GEMINI_API_KEY`).
- **Dry-run (mocked SonarQube + mocked Tirion + mocked PR) verified**: full loop + kill-and-resume. See "Kill-and-resume proof".
- **Not verified live** (needs your tokens/repos): real SonarQube project, real Tirion fix on a real repo, real PR/gate/merge on GitHub, real 6-hour unattended run.

## Omega/Tirion research (summary)
- **Omega**: TypeScript framework (Node >= 22.18), package `@future-agi/omega-core`. Agents defined with `agent()` and run with `runAgent()`; the run loop is wrapped in an Omega `entrypoint`/`task` workflow (`src/scripts/start.ts`). Model is `vendor:model`; Gemini uses `google:<model>` (or `gemini:<model>`), OpenAI uses `openai:<model>`, Anthropic uses `anthropic:<model>`, etc. Docs: https://docs.futureagi.com/docs/omega
- **Tirion**: Sonar coding agent; headless prompt mode with `--prompt`, exit codes and `--format result-json` for automation. Docs: https://www.tirioncode.com/reference/automate/headless/
- **Language choice**: stays **TypeScript** because Omega SDK is TS and existing codebase is TS.

## Setup
1. Install deps (Node >= 22.18):
   ```powershell
   npm install
   ```
2. Copy env and fill values (never commit secrets):
   ```powershell
   Copy-Item .env.example .env
   ```
3. Required for real run: `SONAR_TOKEN`, `SONAR_PROJECT_KEY`, `SONAR_ORG`, `TARGET_REPO` (local path to a git repo with `origin`), `GITHUB_TOKEN`, `GITHUB_REPO` (`owner/repo`), and a model key matching `MODEL` (e.g. `GEMINI_API_KEY`). Tirion must be installed (`tirion --version`).

## Run
```powershell
npm run start        # Omega-orchestrated overnight loop (PR flow)
npm run smoke        # REAL end-to-end: exactly 1 issue -> PR -> gate -> merge or close/skip
npm run dashboard    # live dashboard (reads state/logs) http://localhost:4173
npm run report       # regenerate morning report from state/log
npm run issues       # read-only: list SAFE SonarQube issues
npm run kill-test    # DRY_RUN proof: kills mid-job then restarts (resume)
npm run typecheck
npm test
```

## PR flow (real runs)
1. Branch `nightshift/<issue>` is created from `TARGET_BRANCH`.
2. Tirion fixes only the issue's file; diff is validated; commit is pushed.
3. PR is opened via GitHub REST API (`POST /repos/{owner}/{repo}/pulls`). `pr_opened` is persisted only after `prNumber`/`prUrl` are known, and an existing PR for the branch is reused via `GET /repos/{owner}/{repo}/pulls?state=all&head=owner:branch` before any create call.
4. SonarQube PR quality gate is polled with `pullRequest=<prNumber>`; real runs reject a missing PR number instead of falling back to the project-level gate.
5. Immediately before merge (including on resume), the PR quality gate is re-checked with `pullRequest=<prNumber>`. If it is still `OK`, the PR is merged via `PUT /repos/{owner}/{repo}/pulls/{n}/merge` (squash). Any non-OK/fetch error closes the PR and marks the issue `skipped`.
6. Resume is idempotent: a file lock prevents concurrent runs, atomic state drives in-flight issues, an interrupted Tirion call with no diff/result is skipped (never re-invoked), and a non-open PR is never recreated.

## Kill-and-resume proof (mocked)
`npm run kill-test` creates a temp git repo + local bare origin, starts the crew in `DRY_RUN=true`, kills it after `TIRION_START`, restarts, and completes.
Observed log evidence:
- first run: `TIRION_START` -> `TIRION_END` then process killed (simulated crash).
- restart: `RUN_RESUME` -> resume from recorded Tirion result/diff without a second `TIRION_START` -> commit/push/`PR_OPENED`/gate -> `PR_MERGED`/`MERGED` -> `RUN_END` with `fixed:2`.
- the script asserts `TIRION_START` count equals `stats.tirionCalls` and never exceeds two calls for two issues.

## How it works (safe by design)
- **Safe filter**: only MINOR/INFO CODE_SMELL/BUG, single-file, no security tags (`src/sonarqube/filter.ts`).
- **Every code change via Tirion**: `src/agents/fixer.ts` -> `src/core/tirion.ts` runs `tirion --prompt ...` (or a deterministic mock only in `DRY_RUN=true`).
- **Omega agents**: Reader selects the issue, Fixer writes the Tirion instruction, Gate double-checks the quality gate decision, Reviewer writes the morning-report summary. Each is registered with `agent()` and invoked by id through `app.run()` when the matching model key is configured; deterministic fallback functions keep dry-run/no-key runs reliable. The orchestrator wrapper functions (`pickNextIssueWithOmega`, `runFixer`, `waitForQualityGate`, `decideGateWithOmega`, `reviewWithOmega`) remain plain functions that call the Omega agents internally.
- **Quality gate before merge**: polls SonarQube; merges PR only on `OK` (`src/agents/gate.ts`, `src/orchestrator/run.ts`).
- **Crash-safe state**: atomic JSON state saved after every step (`state/run.json`); resume continues from last completed step; deterministic branch names and PR reuse prevent duplicates (`src/core/state.ts`, `src/core/github.ts`).
- **Logs**: append-only JSONL (`logs/run-<runId>.jsonl`).
- **Morning report**: Markdown + HTML (`reports/`), includes fixed/skipped, gate results, before/after counts, a failure+recovery note, duration.
- **Dashboard**: dark navy/orange UI with live status + log stream + report link (`src/dashboard/*`).

## Config (.env)
See `.env.example`. Key options: `MODEL`, `DRY_RUN`, `TARGET_REPO`, `TARGET_BRANCH`, `GITHUB_TOKEN`, `GITHUB_REPO`, `SONAR_TOKEN`, `SONAR_PROJECT_KEY`, `SONAR_ORG`, `SONAR_HOST`, `ALLOW_INSECURE_SONAR`, `TIRION_BIN/ACCESS/PERMISSION_MODE`, `MAX_ISSUES_PER_RUN`, `ANALYSIS_POLL_MS`, `ANALYSIS_TIMEOUT_MS`, `MAX_RETRIES`.

## SonarCloud setup
- Organization: `priyanshu98989`; project key: `priyanshu98989_night-shift-crew`.
- `.github/workflows/sonarcloud.yml` scans `main` pushes and pull requests; analysis scope is in `sonar-project.properties`.
- The workflow needs a GitHub Actions repository secret `SONAR_TOKEN`: `gh secret set SONAR_TOKEN --repo priyanshu98989/night-mare`. Paste the token at the hidden prompt; never put it in chat or commit it.
- Local `.env` also needs `SONAR_TOKEN` for `npm run issues` and live orchestration; `.env` is gitignored.

## Clean-clone checklist
- [ ] `npm install`
- [ ] copy `.env.example` -> `.env` and fill values
- [ ] `gh secret set SONAR_TOKEN --repo priyanshu98989/night-mare`
- [ ] `npm run typecheck` and `npm test` pass
- [ ] `npm run kill-test` passes (dry-run proof)
- [ ] `tirion --version` works (for real run)
- [ ] `npm run issues` shows SonarQube connection (real creds)
- [ ] `npm run smoke` fixes 1 real issue end-to-end (PR + gate + merge/skip)
- [ ] `npm run start` runs against target repo

## Notes
- The workspace folder name on disk is `D:\night mare` (contains a space) because the running process locked rename; the project is named `tech-debt-night-crew` in package.json. Safe to rename the folder to `night-shift-crew` after closing this session.
- No secrets in code. Do not commit `.env`.
