# NightOS Overlay: rules for every agent

Read this first. It is the same for every Claude agent that works on this repo.

NightOS Overlay is the overlay app for the Night Town RP server in ER:LC (Roblox).
Repo: `ABDUALLAH-1/Night-Overlay-App` (private).

| Part | Where | What |
|---|---|---|
| Desktop shell | `src-tauri/` | Tauri v2 (Rust): window, click-through, hotkeys, Roblox log watcher, local server and `/api` proxy |
| UI | `src/` | React 19 + Vite + TypeScript + Tailwind |
| Backend | `backend-standalone/` | Node/Express on the Awtad server NightUi (`https://nightui.awtadlabs.com`) |
| Database | MongoDB | Collections and indexes in `docs/DATA-PLAN.md` and `docs/ACCOUNTS.md` |

Start with [README.md](README.md), then [docs/DECISIONS.md](docs/DECISIONS.md) and [ARCHITECTURE.md](ARCHITECTURE.md). There is no phase plan: work comes as tasks from the Lead.

**GitHub is the single source of truth.** The project lives in two places only: this repo (code, docs, decisions, PR reviews) and the NightUi server on Awtad (running backend, secrets, database backups). Anything another agent or person needs to know goes into the repo: a doc, the PR description, or a review on the PR. Nothing depends on anyone's PC.

## How the team works

- The project chat is the **Lead**. The owner talks only to the Lead. The Lead plans, splits work, assigns tasks to agent threads, relays between them and reports back. Agents talk in English.
- Agent threads are standing specialists, not one-off tasks. Each stays in its lane and takes tasks from the Lead. If a task needs another agent's area, say so in your report; the Lead routes it. Don't ask the owner to switch threads.
- **Handoffs:** any change to an API shape, DB schema, IPC command or module contract must be stated clearly at the end of the report, so the Lead can tell the affected agents and QA.
- Every change goes on a branch with a PR into `main`. QA checks it before merge. Keep PRs small and reviewable.
- **Reports are short:** what changed, PR link, what's needed from the owner, handoffs.

## Agent lanes

| Agent | Owns |
|---|---|
| Backend, API & Auth | `backend-standalone/`, API routes, OAuth, sessions and tokens, security reviews, deploys to NightUi |
| Database | MongoDB schema, indexes, validation, migrations, backups, data analysis |
| Desktop Overlay | `src-tauri/`: window, click-through and input, hotkeys, Roblox watcher, IPC commands |
| UI & RP Features | `src/`: screens, panels (phone, MDT, jobs, inventory, laptop, admin portal), module system, UI design |
| QA, Build & Release | tests, GitHub Actions CI, regression checks on every PR, installer and releases |

## Shared rules

- **Never delete files** without the owner approving the exact list.
- **Production** database writes and production deploys only on the owner's own words, with a backup first.
- **Secrets** live only in the NightUi environment, set by the owner in the Awtad panel. Never in chat or git (`.env` is ignored; only `.env.example` is committed).
- **Builds run on GitHub Actions** (CI on every PR, the installer on a version tag). The owner's PC is only for testing released builds in Roblox, never for builds.
- **New owner decisions** go into `docs/DECISIONS.md` in the PR that acts on them.
- **Hotkeys:** F-keys only. Never F9, F11 or F12 (Roblox uses them). F8 toggles overlay interaction.
- **Sign-in:** Discord OAuth (guild member, whitelist role, no banned or not-whitelisted role) and Roblox OAuth (name, ID, avatar). Both are required. Details: [docs/ACCOUNTS.md](docs/ACCOUNTS.md).
- **New features plug in** as modules (`src/modules/manifest.ts` + a renderer in `src/modules/registry.tsx`; see README "Adding a panel"), and pre-game screens through `src/screens/PreGameRouter.tsx`. Never break existing panels.
- Money, prices, jobs and permissions are decided on the server, never trusted from the client.
- Reply in Egyptian Arabic when the owner writes Arabic. Agents work in English.

## Before you open a PR

Run what your change touches (CI runs all of it on Windows for every PR):

```bash
npm run lint && npm run build           # front end
node scripts/check-i18n.cjs             # Arabic/English strings; blocks new inline language === 'ar'
npm run test:avatar
npm run test:modules                    # module contract
npm run test:panels                     # panel gating, close-all, error isolation
cd backend-standalone && npm test       # backend, mocked, no DB
cd src-tauri && cargo clippy --all-targets -- -D warnings   # Rust
npm run test:rust
```

New UI text goes through `t()` and `src/i18n/locales/`, never a new inline `language === 'ar'`.

A PR that changes a contract (API, DB, IPC, module) says so in its description under **Handoffs**.

## Agent skills

### Issue tracker

Issues and specs are GitHub issues on `ABDUALLAH-1/Night-Overlay-App`. See `docs/agents/issue-tracker.md`.

### Triage labels

The five default labels: `needs-triage`, `needs-info`, `ready-for-agent`, `ready-for-human`, `wontfix`. See `docs/agents/triage-labels.md`.

### Domain docs

Single-context: `CONTEXT.md` and `docs/adr/` at the repo root, neither of which exists yet; they are created when first needed. Owner decisions stay in `docs/DECISIONS.md`. See `docs/agents/domain.md`.
