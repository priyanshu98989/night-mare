# Tech Debt Night Crew (night-shift-crew)

Autonomous overnight SonarQube fixer for the **Night Shift** hackathon (WeMakeDevs x Sonar x Future AGI).

It picks SAFE SonarQube issues, fixes them one-by-one via **Tirion** (`tirion --prompt`), checks the **SonarQube quality gate**, merges only on PASS, logs everything, survives crashes (kill-and-resume), and writes a morning report + dashboard.

## What is real / verified
- **Real APIs used**:
  - SonarQube Web API: `GET /api/issues/search`, `GET /api/qualitygates/project_status` (`src/sonarqube/client.ts`).
  - Tirion CLI (headless): `tirion --cd <repo> --access auto --prompt-permission-mode fail-on-ask --format result-json --result-file <file> --timeout <s> --prompt "<task>"` (`src/core/tirion.ts`).
  - Omega (TypeScript): `@future-agi/omega-core` (`agent`, `runAgent`) used by the Reviewer agent (`src/agents/reviewer.ts`). Model is `MODEL` (default `openai:gpt-4o-mini`).
- **Dry-run (mocked SonarQube + mocked Tirion) verified**: full loop + kill-and-resume. See "Kill-and-resume proof".
- **Not verified live** (needs your tokens/repos): real SonarQube project, real Tirion fix on a real repo, real 6-hour unattended run, real merge to GitHub remote.

## Omega/Tirion research (summary)
- **Omega**: TypeScript framework (Node >= 22.18), packages `@future-agi/omega` / `@future-agi/omega-core`. Agents defined with `agent()` and run with `runAgent()`/`createOmega()`; model via `vendor:model` (OpenAI/Anthropic/Gemini/Groq/Ollama/Vertex/etc.). Docs: https://docs.futureagi.com/docs/omega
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
3. Required for real run: `SONAR_TOKEN`, `SONAR_PROJECT_KEY`, `SONAR_ORG`, `TARGET_REPO` (local path to a git repo with `origin`), and a model key matching `MODEL` (e.g. `OPENAI_API_KEY`). Tirion must be installed (`tirion --version`).

## Run
```powershell
npm run start        # run the overnight loop
npm run dashboard    # live dashboard (reads state/logs) http://localhost:4173
npm run report       # regenerate morning report from state/log
npm run issues       # read-only: list SAFE SonarQube issues
npm run kill-test    # DRY_RUN proof: kills mid-job then restarts (resume)
npm run typecheck
npm test
```

## Kill-and-resume proof (mocked)
`npm run kill-test` creates a temp git repo + local bare origin, starts the crew in `DRY_RUN=true`, kills it after `TIRION_START`, restarts, and completes.
Observed log evidence:
- first run: `TIRION_START` -> `TIRION_END` then process killed (simulated crash)
- restart: `RUN_RESUME` + `Resuming issue ... at step tirion_done` (no duplicate Tirion call) -> commit/push/gate/merge -> `RUN_END` with `fixed:2`.

## How it works (safe by design)
- **Safe filter**: only MINOR/INFO CODE_SMELL/BUG, single-file, no security tags (`src/sonarqube/filter.ts`).
- **Every code change via Tirion**: `src/agents/fixer.ts` -> `src/core/tirion.ts` runs `tirion --prompt ...` (or a deterministic mock only in `DRY_RUN=true`).
- **Quality gate before merge**: polls SonarQube; merges only on `OK` (`src/agents/gate.ts`, `src/orchestrator/run.ts`).
- **Crash-safe state**: atomic JSON state saved after every step (`state/run.json`); resume continues from last completed step; deterministic branch names prevent duplicates (`src/core/state.ts`).
- **Logs**: append-only JSONL (`logs/run-<runId>.jsonl`).
- **Morning report**: Markdown + HTML (`reports/`), includes fixed/skipped, gate results, before/after counts, a failure+recovery note, duration.
- **Dashboard**: dark navy/orange UI with live status + log stream + report link (`src/dashboard/*`).

## Config (.env)
See `.env.example`. Key options: `MODEL`, `DRY_RUN`, `TARGET_REPO`, `TARGET_BRANCH`, `TIRION_BIN/ACCESS/PERMISSION_MODE`, `MAX_ISSUES_PER_RUN`, `ANALYSIS_POLL_MS`, `ANALYSIS_TIMEOUT_MS`, `MAX_RETRIES`.

## Clean-clone checklist
- [ ] `npm install`
- [ ] copy `.env.example` -> `.env` and fill values
- [ ] `npm run typecheck` and `npm test` pass
- [ ] `npm run kill-test` passes (dry-run proof)
- [ ] `tirion --version` works (for real run)
- [ ] `npm run issues` shows SonarQube connection (real creds)
- [ ] `npm run start` runs against target repo

## Notes
- The workspace folder name on disk is `D:\night mare` (contains a space) because the running process locked rename; the project is named `night-shift-crew` in package.json. Safe to rename the folder to `night-shift-crew` after closing this session.
- No secrets in code. Do not commit `.env`.
