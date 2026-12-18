# Roles, permissions and the Owner dashboard (design)

Status: **proposal, waiting for the owner's approval.** No feature code is written for this yet.
Owner: Backend, API & Auth agent. Database, UI and QA build their parts after approval (plan at the end).

The owner asked for an Owner dashboard that lists every administrative, military/police and citizen rank, plus a real roles and permissions system, inspired by how FiveM roleplay servers do it. This doc also covers the UI lane's finding A1: a player can give themselves any inventory item today.

## 1. What we borrow from FiveM, and what we don't

| FiveM idea | What it is there | What we take |
|---|---|---|
| Jobs with grades (QBCore / ESX) | Each character has one job (`police`) and a grade (`0` cadet … `4` chief). Each grade has a label, a salary and `isboss`. | The same: `characters.job = { name, grade }`, with jobs and their grade ladders defined in the database, not in code. |
| Boss menu | The top grades of a job hire, fire and promote inside their own job. | The same, with one rule: you can only set grades **below your own**. |
| Ace permissions (`add_ace`, `add_principal`) | Permission strings such as `command.kick`, given to groups, with groups inheriting from groups. | Permission keys `domain.action`, wildcards (`admin.*`), staff ranks that inherit the rank below, and explicit deny beating allow. |
| txAdmin admin permissions | Each admin gets a set of panel permissions; every action is logged. | The Owner dashboard and an audit log for every staff action. |
| Shared items list (`qb-core/shared/items.lua`) | One server-side list of every item, its label, weight, whether it is unique and usable. | A server-side **item catalogue**. The client can no longer invent items (fixes A1). |
| Discord role sync | Many servers give in-game groups from Discord roles. | Staff ranks come from Discord roles. Optional mapping for departments. |

We do not copy any server's names, art or content, only the general pattern.

## 2. Principles

1. **The server decides.** Every permission is checked on NightUi. The app only hides buttons; hiding is never the protection.
2. **Three kinds of rank, never mixed:**
   - **Staff rank** belongs to the **account** (the Discord user). Example: Admin.
   - **Job and grade** belongs to the **character**. Example: Police, grade Sergeant. A player with two characters can be a cop on one and a civilian on the other.
   - **Citizen** is the default job, `unemployed`, plus civilian jobs such as mechanic or taxi.
3. **Effective permissions = staff rank permissions + the active character's grade permissions + account overrides (grant), minus account overrides (deny).** A deny always wins.
4. **Nobody can raise themselves or their equals.** You cannot give a permission you don't hold, or edit a rank equal to or above your own. Only the Owner can edit the Owner and Management ranks.
5. **The Owner can't be locked out.** The `owner` rank is tied to the owner's Discord user id in the environment (`OWNER_DISCORD_IDS`), not to a database row that someone could edit.
6. **Everything a staff member does is logged** in `admin_audit`, with who did it, what changed, from what to what, and when.

## 3. Default ranks

These are starting values. The owner can rename them, add more and change the permissions from the dashboard.

### 3.1 Staff (administrative), from Discord roles

Higher ranks include everything the lower ranks can do.

| Level | Id | English | Arabic | Main permissions (on top of the rank below) |
|---|---|---|---|---|
| 100 | `owner` | Owner | المالك | `*` (everything). Set only in the environment. |
| 90 | `management` | Management | الإدارة العليا | `admin.roles.edit`, `admin.jobs.edit`, `admin.items.edit`, `admin.mappings.edit`, `money.adjust` |
| 70 | `senior_admin` | Senior Admin | مشرف أول | `admin.ban`, `jobs.assign.any`, `items.grant.any`, `items.remove.any`, `characters.edit` |
| 50 | `admin` | Admin | مشرف | `admin.kick`, `admin.warn`, `server.command.admin`, `items.grant.basic`, `admin.audit.view` |
| 30 | `moderator` | Moderator | مراقب | `admin.dashboard`, `admin.players.view`, `server.command.basic`, `admin.notes` |
| 10 | `support` | Support | دعم | `admin.dashboard`, `admin.players.view` (read only) |
| 0 | `player` | Player | لاعب | Nothing extra. Every account has it. |

### 3.2 Departments (police, military, emergency), per character

Each department is a job with a grade ladder. Grades marked **boss** get the boss menu for their own department.

| Job id | Department | Default grades (0 → top) | Grade permissions |
|---|---|---|---|
| `police` | Police | Cadet, Officer, Senior Officer, Corporal, Sergeant, Lieutenant, Captain (boss), Chief (boss) | `police.powers` (MDT, live map, police server commands), `mdt.write`, `fines.issue`; Sergeant+ `mdt.warrant.issue`, `items.grant.police_equipment` |
| `sheriff` | Sheriff | Deputy, Senior Deputy, Sergeant, Lieutenant, Undersheriff (boss), Sheriff (boss) | Same as police |
| `state_police` | State Police | Trooper, Senior Trooper, Sergeant, Lieutenant, Major (boss), Colonel (boss) | Same as police |
| `military` | Military | Private, Corporal, Sergeant, Lieutenant, Captain, Major (boss), Colonel (boss), General (boss) | `military.powers`, `items.grant.military_equipment` (boss); MDT read only |
| `ems` | EMS / Fire | Trainee, Paramedic, Senior Paramedic, Captain (boss), Chief (boss) | `ems.powers` (revive, medical records), `items.grant.medical` |
| `dot` | Department of Transportation | Worker, Supervisor (boss), Director (boss) | `dot.powers` (tow, impound) |

The current exact-match police list (`police, sheriff, state_police, highway_patrol, swat`) becomes the permission `police.powers` on those jobs' grades. `highway_patrol` and `swat` become either grades or divisions of `state_police` and `police` (owner decision 3).

### 3.3 Citizens

| Job id | Label | Notes |
|---|---|---|
| `unemployed` | Citizen / مواطن | Default for every new character. |
| `mechanic`, `taxi`, `delivery`, `lawyer`, `realtor` … | Civilian jobs | One grade or a short ladder; the owner picks the list. No special powers beyond the job's own items or panel. |

The owner can add **citizen tiers** as account overrides later (for example a "Verified Citizen" or supporter tag). They are labels with optional extra permissions, never staff powers.

## 4. Permission keys

Format `domain.action[.scope]`, lower case. `*` and `domain.*` are wildcards.

| Domain | Keys |
|---|---|
| Dashboard | `admin.dashboard`, `admin.players.view`, `admin.audit.view`, `admin.notes` |
| Moderation | `admin.warn`, `admin.kick`, `admin.ban`, `admin.unban` |
| Configuration | `admin.roles.edit`, `admin.jobs.edit`, `admin.items.edit`, `admin.mappings.edit` |
| Characters | `characters.edit` (name, identity), `money.adjust` (cash or bank, with a reason) |
| Jobs | `jobs.assign.any` (staff), `jobs.assign.own` (boss menu, own job, grades below your own) |
| Items | `items.grant.<category>`, `items.remove.<category>`, `items.grant.any`, `items.remove.any` |
| ER:LC | `server.command.basic` (`:h :m :pm :refresh`), `server.command.police` (`:wanted :unwanted :jail :unjail`), `server.command.admin` (`:kick` …). `:ban` stays off the allowlist. |
| Department powers | `police.powers`, `mdt.write`, `mdt.warrant.issue`, `fines.issue`, `military.powers`, `ems.powers`, `dot.powers` |

New keys are added in code together with the route that checks them. The dashboard only assigns keys that exist.

## 5. Where ranks come from

| What | Source of truth | When it updates |
|---|---|---|
| Staff rank | **Discord roles**, through `role_mappings` (Discord role id → staff rank). The highest mapped rank wins. | At sign-in and at the existing 6-hour member re-check. Losing the Discord role removes the rank at the next check, and `/api/auth/me` re-checks right away. |
| Owner | `OWNER_DISCORD_IDS` in the NightUi environment | At startup |
| Department job and grade | **In the app** (boss menu or staff), by default. Optionally a department can be Discord-managed: a mapping row `Discord role → job + grade` makes Discord the source for that department. | Immediately for in-app changes; at the re-check for Discord-managed departments |
| Civilian job | In the app (job centre later, or staff) | Immediately |
| Overrides | Dashboard (Management and Owner only) | Immediately |

Recommendation: **staff only from Discord**, so removing someone on Discord removes their power everywhere. Departments in the app, so bosses can promote without Discord admin rights (owner decision 1).

## 6. Item catalogue (fixes UI finding A1)

Today `POST /api/player/character/:citizenId/inventory` accepts any well-formed 24 slots, so a modified client can add a `police_badge`. The fix:

1. **`items` collection**, one row per item: `itemId`, `label`, `labelAr`, `category` (`basic`, `police_equipment`, `military_equipment`, `medical`, `phone`, `card`, `document`, `weapon`…), `stackable`, `maxStack`, `unique`, `usable`, `metadataKeys` (allowed metadata fields), `starter` (part of the starter kit), `active`.
2. **Saving the inventory becomes "rearrange only".** The server compares the new 24 slots with the stored ones: the same items, the same total amounts per item, the same metadata. Moving, splitting and merging stacks is allowed. Anything that adds, removes or changes an item is refused (`403 inventory_items_changed`). Items not in the catalogue are refused.
3. **Items enter and leave only through server actions:**
   - `POST /api/admin/characters/:citizenId/items/grant` and `/remove`: staff, or a boss for their department's category (for example a police Sergeant giving a radio from the armoury), checked against `items.grant.<category>`.
   - The give route that already exists (player to player, read from the stored slot).
   - Using or dropping an item (a later route; the server applies the effect).
   - The starter kit at character creation, read from the catalogue.
4. **Existing inventories:** a one-time migration (Database, dry run first) lists stored items not in the catalogue, so the owner decides whether to add them to the catalogue or remove them.

## 7. Database (Database agent owns the migration and indexes)

| Collection | Fields | Indexes |
|---|---|---|
| `staff_ranks` | `rankId`, `label`, `labelAr`, `level` (0–100), `permissions[]`, `color`, `updatedAt`, `updatedBy` | `{rankId:1}` unique; `{level:-1}` |
| `jobs` | `jobId`, `label`, `labelAr`, `category` (`police`, `military`, `ems`, `government`, `civilian`), `grades[] { grade, id, label, labelAr, salary, isBoss, permissions[] }`, `erlcTeam` (`Police`, `Sheriff`, `Fire`, `DOT`, `Civilian`), `discordManaged`, `active` | `{jobId:1}` unique; `{category:1}` |
| `role_mappings` | `discordRoleId`, `discordRoleName` (for display), `target: { type: 'staff', rankId } | { type: 'job', jobId, grade }`, `createdBy` | `{discordRoleId:1}` unique |
| `accounts` (existing) | adds `staffRank` (from Discord), `permissionOverrides { grant[], deny[] }`, `staffNotes[]` | `{staffRank:1}` |
| `characters` (existing) | `job` keeps its shape (`name`, `label`, `grade`, `gradeName`, `isDuty`) but only the server writes it; adds `jobChangedAt`, `jobChangedBy` | `{"job.name":1, "job.grade":-1}` |
| `items` | see section 6 | `{itemId:1}` unique; `{category:1}` |
| `admin_audit` | `auditId`, `actor { accountId, discordId, name, rank }`, `action`, `target { type, id }`, `before`, `after`, `reason`, `createdAt` | `{createdAt:-1}`; `{"target.id":1, createdAt:-1}`; `{"actor.accountId":1, createdAt:-1}` |

`accounts.roles` (today `['player']`, plus `staff`/`admin` that `/api/server/command` reads) is replaced by `staffRank`. The migration maps `admin` to `admin` and `staff` to `moderator`, and keeps reading the old field until the migration has run.

## 8. API (Backend)

All routes need a session. `requirePermission('key')` middleware loads the effective permissions once per request.

| Method | Path | Permission | Notes |
|---|---|---|---|
| GET | `/api/auth/me` | session | Adds `staffRank`, `permissions[]` (effective, for the active character when `?citizenId=` is given). Display only. |
| GET | `/api/admin/overview` | `admin.dashboard` | Counts: staff by rank, members per department and grade, citizens, online now (from ER:LC). |
| GET | `/api/admin/players?q=` | `admin.players.view` | Search by Discord name or id, Roblox name or id, character name or citizenId. |
| GET | `/api/admin/players/:accountId` | `admin.players.view` | Account, staff rank, characters with job, money and inventory, bans, notes, recent audit. |
| POST | `/api/admin/players/:accountId/warn` · `/kick` · `/ban` · `/unban` | `admin.warn` … | Reason required. Ban revokes all sessions. |
| POST | `/api/admin/characters/:citizenId/job` | `jobs.assign.any` | `{ jobId, grade, reason }` |
| POST | `/api/jobs/:jobId/members/:citizenId` | `jobs.assign.own` + boss of `jobId` | Hire, promote, demote, fire; only grades below the caller's. |
| GET | `/api/jobs/:jobId/members` | boss of `jobId` or `admin.players.view` | Department roster. |
| POST | `/api/admin/characters/:citizenId/money` | `money.adjust` | `{ account: 'cash'|'bank', delta, reason }`, one `$inc`, audited. |
| POST | `/api/admin/characters/:citizenId/items/grant` · `/remove` | `items.grant.<category>` · `items.remove.<category>` | Category from the catalogue. |
| GET | `/api/items` | session | The catalogue (labels, icons) for the app. |
| GET/POST/PUT | `/api/admin/items` | `admin.items.edit` | Catalogue editor. |
| GET/PUT | `/api/admin/staff-ranks` | `admin.roles.edit` | Cannot edit ranks at or above your own level; `owner` is read only. |
| GET/POST/PUT | `/api/admin/jobs`, `/api/admin/jobs/:jobId` | `admin.jobs.edit` | Jobs and grade ladders. |
| GET/PUT | `/api/admin/role-mappings` | `admin.mappings.edit` | Shows the server's Discord roles (bot) to pick from. |
| GET | `/api/admin/audit?target=&actor=` | `admin.audit.view` | Paged. |

Existing routes switch from hard-coded checks to keys: `/api/server/command` uses `server.command.*`; MDT, live map and police routes use `police.powers`; the item and money routes refuse client-made changes.

## 9. Owner dashboard (UI builds it, as a module in the screens router)

Opens from the overlay for accounts with `admin.dashboard`. Sections the account can't use are hidden; the server still refuses them.

1. **Overview:** cards for Staff, Police & Military, EMS, Citizens, Online now; a chart of members per department.
2. **Staff:** every staff member, rank, Discord role, last seen. Read only (ranks come from Discord), with a link to the mappings.
3. **Departments:** one tab per department: the grade ladder (label, salary, boss, permissions) and the members with their grade. Hire, promote, demote, fire.
4. **Citizens:** search, then a player page: account, characters, job, money, inventory, notes, warnings, bans, and their audit history. Actions follow the viewer's permissions.
5. **Roles & permissions:** a matrix of staff ranks and job grades against permission keys, with tick boxes. Management and Owner only.
6. **Discord mapping:** Discord role → staff rank or job and grade.
7. **Items:** the catalogue editor; grant and remove from a player's page.
8. **Audit log:** filter by person, target and action.

Arabic and English through `t()`, like the rest of the app.

## 10. Security checklist

- Permissions are computed on the server for every request; no permission list from the client is ever trusted.
- No escalation: you can't grant a key you don't hold, edit a rank at or above your level, or set a job grade at or above your own.
- Owner from the environment only; at least one owner always exists.
- Every write route: rate limit, input validation (ids, enums, lengths, reasons up to 200 characters), an audit row in the same request.
- Discord re-check removes the staff rank when the Discord role is gone.
- The item rule (rearrange only) closes A1 even before the dashboard exists.

## 11. Owner decisions needed

1. Staff ranks from Discord only (recommended), or also editable in the app?
2. The Discord role for each staff rank, and the owner's Discord id(s). These go into the dashboard mapping and the NightUi environment, never in chat.
3. Departments and grade names: keep the defaults in 3.2, or give your own list? Are Highway Patrol and SWAT separate jobs or divisions?
4. Any departments that should be Discord-managed?
5. The first item list (or "start from what's in the inventory code today").
6. Salaries per grade: now, or later with a payroll feature?

## 12. Implementation plan (after approval)

Each step is one small PR into `main`, with tests, reviewed by QA.

1. **Database:** collections, validators and indexes for `staff_ranks`, `jobs`, `role_mappings`, `items`, `admin_audit`; seed the defaults from this doc; migration M5 (`accounts.roles` → `staffRank`, current character jobs checked against `jobs`, inventory items not in the catalogue listed in a dry run).
2. **Backend:** permission engine (`requirePermission`, effective permissions, wildcards, deny, levels), Discord → staff rank sync at sign-in and re-check, `OWNER_DISCORD_IDS`; `/api/auth/me` returns permissions. Existing police and command checks moved to keys, behaviour unchanged.
3. **Backend:** item catalogue, rearrange-only inventory save, grant and remove routes, starter kit from the catalogue. (Closes A1.)
4. **Backend:** admin and boss routes from section 8, each audited.
5. **UI:** Owner dashboard module (sections 1–8 of section 9), inventory panel sends rearranges only and reads labels from `/api/items`.
6. **QA:** tests for escalation attempts (self-promotion, editing a higher rank, forged items, granting a key you don't hold), the Discord removal path, and a regression pass on MDT, police and inventory.
7. **Backend:** deploy to NightUi after the owner's go-ahead, with a backup first. Then Database runs M5 (dry run, then apply).
