# Owner decisions

Decisions the owner has made about NightOS Overlay, newest first. Each one holds until the owner changes it. Add new ones here in the PR that acts on them.

## 25 December 2026

**EMS, DOT and DOJ get department screens, linked to the rest of the app.** An EMS hub (medical 911 calls, map, marking a patient treated), a DOT MDT (tow and road requests, impound and release with the police's impound records) and a court laptop for DOJ (cases sent by police, warrant approval, verdicts that can change jail time or fines, lawyers see only their clients). 911 and company requests reach the right screen, with duty, radio, map and pay. One key opens the screen of the player's job. The pause menu is not touched. Built one at a time: EMS, then DOT, then DOJ.

## 24 December 2026

**No fake controls.** The developer menu and map editor are for staff and the owner only, and the database reset button is gone. The display picker and the dealership's test drive, rotate and colour controls are hidden. The radio stays on its channel when closed. The emergency call says that EMS dispatch is not connected yet. Phone apps and the MDT get real infrastructure later, after a design he approves; the pause menu is left for a separate sitting.

**Phone (24 Dec).** Phones work like real ones: the number follows the phone, not the character. All apps are wanted, with game data only from the ER:LC API. The valet is to be removed. Full list: [PHONE.md](PHONE.md).

## 18 December 2026

**Roles and permissions are reopened, starting with an Owner dashboard.** The dashboard lists every staff, police/military and citizen rank, inspired by how FiveM servers do it. Design: [`ROLES-PERMISSIONS.md`](ROLES-PERMISSIONS.md).

**Staff ranks come from Discord roles only.** For the rest of the mapping (departments, units, gangs, warnings, licences, vehicles) the owner left the choice to the team. Every mapping can be changed from the dashboard.

**The Owner has full access to everything from the dashboard.**

**The roles mapping and build plan are approved.** ᴺᵀ -(Full) Access gets the app's Admin rank (moderation, not configuration or Owner powers).

## 17 December 2026

**GitHub and NightUi are the only homes of the project.** Source code, docs, decisions and PR reviews live in this repository. The running backend, its secrets and the database backups live on the NightUi server (Awtad). The owner's PC is only used to download released builds and test them in Roblox. An outside agent with access to this repo alone should be able to understand the whole project.

**Builds run on GitHub.** CI checks every pull request. Pushing a `vX.Y.Z` tag builds the installer and publishes it as a GitHub release (README, "Release"). Nothing is built on the owner's PC.

**Work is task-based; the phase plan is cancelled.** The Lead splits the owner's asks into tasks for the agents. There is no roadmap of phases to follow. The old phase plan (`docs/FOUNDATION-PLAN.md`) is in the git history only.

**Current focus: fix and harden what exists.** Audit findings and fixes come before new features. New features start only when the owner asks for them.

**The roles and permissions redesign is parked.** Not to be started until the owner reopens it.

**A team of Claude agents, coordinated by a Lead.** The owner talks only to the Lead (the project chat). Standing agents each own one area: Backend, API & Auth; Database; Desktop Overlay; UI & RP Features; QA, Build & Release. Lanes and rules are in [`CLAUDE.md`](../CLAUDE.md). Every change is a pull request that QA reviews before merge.

**Claude only.** Files and settings left by other AI tools were removed from the project.

**Repository clean-up.** Files that only made sense on one PC, the unused Docker stack, the database wipe script and finished plans were removed (list in `CHANGELOG.md`). They remain in the git history.

## 16–17 December 2026

**Sign-in needs both Discord and Roblox, through their official OAuth pages.** No fallback: if either is down, nobody signs in. Discord is the account and must be a member of the Night Town server, with the whitelist role and none of the blocked roles (banned, not whitelisted). Roblox is the player identity (name, ID, avatar). A NightBot Roblox link, when there is one, must match. Details: [`ACCOUNTS.md`](ACCOUNTS.md).

**One product name: NightOS Overlay.** The bundle identifier `com.nightrp.nightui` and the host `nightui.awtadlabs.com` keep their old names so installs upgrade in place.

**The overlay is passive by default.** Every click and key goes to Roblox. F8 makes the overlay interactive; menus make it interactive while they are open.

## Standing rules (since the revival, 15–16 December 2026)

- **Revive, don't rewrite.** Improve the existing app; no rebuild from scratch.
- **No file is deleted** without the owner approving the exact list.
- **Production database writes and production deploys** happen only on the owner's own words, with a backup first.
- **Secrets** are set by the owner in the NightUi environment through the Awtad panel. Never in chat or git.
- **Hotkeys are F-keys only.** F9, F11 and F12 belong to Roblox and are never used.
- **Money, prices, jobs and permissions are decided on the server**, never trusted from the client.
- **Language:** the owner gets answers in Egyptian Arabic when writing in Arabic; agents work and write in English.
