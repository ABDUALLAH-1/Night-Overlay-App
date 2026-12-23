# Roles, permissions and the Owner dashboard (design)

Status: **approved by the owner on 18 Dec 2026.** Being built in the steps of section 13.
Owner of the design: Backend, API & Auth. Database, UI and QA build their parts after approval (plan in section 13).

The owner asked for an Owner dashboard that lists every administrative, police/military and citizen rank, plus a real roles and permissions system inspired by FiveM servers. This doc also covers the UI lane's finding A1: today a player can give themselves any inventory item.

**Owner decisions so far (18 Dec 2026):**
- Staff ranks come from Discord roles only.
- For everything else the owner said "do what's best". The mapping in section 5 is this doc's best judgment, and **every row can be changed from the dashboard**.
- The Owner has full access to everything from the dashboard.

## 1. What we borrow from FiveM

| FiveM idea | What it is there | What we take |
|---|---|---|
| Jobs with grades (QBCore / ESX) | A character has one job (`police`) and a grade (`0` cadet … `4` chief); each grade has a label, a salary and `isboss`. | The same: `characters.job = { name, grade }`, with jobs and grade ladders defined in the database. |
| Gangs separate from jobs (QBCore) | A character can be a police officer *or* a gang member, tracked apart from the job. | `characters.gang = { name, grade }`, separate from the job. |
| Boss menu | The top grades hire, fire and promote inside their own job. | The same, with one rule: you can only set grades **below your own**. |
| Ace permissions | Permission strings (`command.kick`) given to groups, groups inheriting groups, deny beating allow. | Permission keys `domain.action`, wildcards (`admin.*`), staff ranks that inherit the rank below, explicit deny wins. |
| txAdmin | Per-admin panel permissions; every action logged. | The Owner dashboard and an audit log of every staff action. |
| Shared items list | One server-side list of every item. | A server-side **item catalogue**; the client can no longer invent items (fixes A1). |
| Discord role sync | In-game groups given from Discord roles. | Night Town already runs its whole organisation in Discord, so Discord is the source for staff, departments, gangs, licences and owned vehicles. |

We copy no server's names, art or content, only the pattern.

## 2. Principles

1. **The server decides.** Every permission is checked on NightUi. The app only hides buttons.
2. **Discord is the source of truth for who someone is** (staff rank, department, unit, gang, licence, owned vehicle, warnings, ban). The app never gives a role that Discord doesn't. This matches how the server is already run: changing a role on Discord changes it everywhere.
3. **The app adds detail Discord doesn't have:** the ranks in between inside a department (Senior Officer, Sergeant…) set from the boss menu, duty status, and which of your characters holds the job.
4. **Effective permissions = staff rank + the active character's job grade, units and gang grade + licences + account overrides, minus every deny** (suspensions, "fired" roles, account denies). A deny always wins.
5. **No escalation.** You can't grant a key you don't hold, edit a rank at or above your own level, or set a grade at or above your own.
6. **The Owner can't be locked out.** The `owner` rank comes from `OWNER_DISCORD_IDS` in the NightUi environment as well as from the Discord role, so it survives a mistake in the mapping.
7. **Everything a staff member does is logged** in `admin_audit` (who, what, before, after, why, when).

## 3. How Discord roles become ranks

- Each Discord role is mapped (by its **role id**, so renaming a role or a duplicate name can't break it) to one **mapping type** (section 4).
- Roles are read at sign-in and at the existing member re-check (at most every 6 hours, and at every `/api/auth/me` on app launch). Losing a role removes what it gave at that check.
- **Account vs character.** Discord roles belong to the Discord account, but jobs and gangs belong to a character. A player with two characters picks **which character** holds each department or gang (one character each). Until they pick, it's their first character. The other character stays a civilian.
- **First start:** the seed below matches the role *names* listed in section 5 once, stores their ids, and shows anything it couldn't match in the dashboard. From then on the owner manages everything in **Dashboard → Discord mapping**.
- Roles the mapping doesn't mention give nothing.

## 4. Mapping types

| Type | Gives | Example |
|---|---|---|
| `staff_rank` | An account staff rank; the highest one wins | ᴺᵀ Admin → `admin` |
| `staff_function` | Extra keys for a staff job that isn't a rank | ᴺᵀ Developer → `dev.tools` |
| `job_grade` | Membership of a department at a fixed grade (a floor: the boss menu can raise it, not lower it) | 👮🏻〡Police Chief → `police`, grade Chief |
| `job_unit` | A unit or division inside a department, with its own keys | 🎖〡S.W.A.T → unit `swat` |
| `gang_grade` | A gang and gang grade | ᴺᵀ Grove Street Boss → `grove_street`, Boss |
| `modifier` | A deny list while the role is held (suspension, vacation, fired) | Suspended From Police → deny `police.*` |
| `record` | A warning level shown on profiles and rosters; no permission change | PD Warn [ 2 ] |
| `gate` | Sign-in whitelist or block (already built) | ᴺᵀ Whitelisted, Banned |
| `licence` | A licence the character carries | ᴺᵀ Gun Holder → `weapon` licence |
| `entitlement` | An owned vehicle or item, created on the chosen character if missing | Falcon Stallion 350 2015 → that vehicle |
| `character_slots` | How many characters the account may have | ᴺᵀ Character 2 → 2 slots |
| `badge` | A tag shown in the app, optional perks | ᴺᵀ VIP → badge VIP |
| `ignore` | Nothing (bots, separators, pings) | ProBot ✨ |

## 5. The mapping of Night Town's Discord roles

All 167 roles the owner sent are sorted below. Everything is editable in the dashboard; questions the owner may want to revisit are marked ⚠.

### 5.1 Staff ranks (account)

Each rank includes everything below it.

| Level | Rank id | Discord roles | Extra permissions over the rank below |
|---|---|---|---|
| 100 | `owner` | ᴺᵀ OwnerShip, ᴺᵀ Founders, and `OWNER_DISCORD_IDS` | `*`: everything, including editing every rank and mapping |
| 90 | `head_management` | ᴺᵀ Head Of Strategy, ᴺᵀ Head Of Management, ᴺᵀ High Management | `admin.roles.edit`, `admin.mappings.edit`, `admin.jobs.edit`, `admin.items.edit`, `money.adjust`, `admin.unban` |
| 80 | `supervisor` | ᴺᵀ Supervisor, ᴺᵀ Leader | `admin.ban`, `characters.edit`, `jobs.assign.any`, `items.grant.any`, `items.remove.any`, `server.command.admin` |
| 70 | `head_moderator` | ᴺᵀ Head Moderater | `admin.kick`, `items.grant.basic`, `admin.audit.view` |
| 60 | `admin` | ᴺᵀ Admin, ᴺᵀ -(Full) Access | `admin.warn`, `server.command.police` (for moderation, e.g. `:jail`), `admin.notes` |
| 40 | `moderator` | ᴺᵀ Moderator | `server.command.basic` (`:h :m :pm :refresh`), `admin.players.view` |
| 30 | `helper` | ᴺᵀ Helper | `admin.dashboard`, read-only player lookup |
| 20 | `support` | ᴺᵀ Support | `admin.dashboard` (overview and the player's own tickets later) |
| 10 | `trial` | ᴺᵀ Trial | `admin.dashboard` (overview only) |
| 0 | `player` | everyone | nothing extra |

**ᴺᵀ -(Full) Access** holds full access on Discord. In the app it gives the `admin` rank: moderation tools, but not configuration, money or Owner powers (owner, 18 Dec).

### 5.2 Staff functions, staff modifiers and badges

| Discord role | Type | Gives |
|---|---|---|
| ᴺᵀ Developer | function | `dev.tools` (dev map editor, debug panels; no player powers) |
| ᴺᵀ Hosts Manager, ᴺᵀ Host RA, ᴺᵀ Map Host, ᴺᵀ MapDesign Manager, ᴺᵀ Scenario Organizer | function | `events.host` (start and announce events, `server.command.basic`); managers also `events.manage` |
| ᴺᵀ Apply Team | function | `applications.review` (for a later applications screen) |
| ᴺᵀ Management | badge | "Staff" tag; no power on its own (the rank roles give power) |
| ᴺᵀ Vacation From Management | modifier | denies `admin.*` and `server.command.*` while held (rank kept, powers paused) |
| ᴺᵀ Fired From Management | modifier | denies every staff permission |
| ᴺᵀ Staff Warning 1 / 2 / 3 | record | staff warning level on the staff page |
| ᴺᵀ Admin Of The Week, ᴺᵀ Host Of The Week, ᴺᵀ Accepted In Management, ᴺᵀ Socialist, ᴺᵀ Photographer | badge | tags only |

### 5.3 Police (job `police`, LSPD)

| Discord role | Type | Gives |
|---|---|---|
| 👮🏻〡Police Chief | job_grade | `police` grade **Chief of Police** (boss); also boss over `sheriff` (`jobs.assign.law_enforcement`) |
| 👮🏻〡Deputy Police Chief | job_grade | `police` grade **Deputy Chief of Police** (boss), also over `sheriff` |
| 👮🏻〡l LSPD Chief | job_grade | `police` grade **LSPD Chief** (boss) |
| 👮🏻〡LSPD D.Chief | job_grade | `police` grade **LSPD Deputy Chief** (boss) |
| 👮🏻〡Los Santos Poilce Department | job_grade | `police` grade **Officer** (the membership role) |
| 👮🏻〡Police Academy | job_grade | `police` grade **Cadet** (in training: MDT read only, no commands) ⚠ assumes the role marks trainees |
| 👮🏻〡Head Of I.A, 👮🏻〡D.Head of I.A | job_unit | unit `internal_affairs`, lead: `ia.investigate` (officer complaints and records) |
| 👮🏻〡Internal Affairs | job_unit | unit `internal_affairs` |
| 👮🏻〡Chief Of P.A, 👮🏻〡D.Chief of P.A | job_unit | unit `academy`, lead: may hire Cadets and promote Cadet → Officer |
| 👮🏻〡Trainer | job_unit | unit `trainer`: may sign off Cadet training |
| 💂♂〡RiverCity Task Unit | job_unit | unit `rctu` (task unit equipment) |

Grades between Officer and LSPD Deputy Chief (Senior Officer, Corporal, Sergeant, Lieutenant, Captain) are set in the app from the boss menu, because Discord has no roles for them.

### 5.4 Sheriff (job `sheriff`)

| Discord role | Type | Gives |
|---|---|---|
| 🌟〡Sheriff Chief | job_grade | `sheriff` grade **Sheriff** (boss) |
| 🌟〡Sheriff D.Chief | job_grade | `sheriff` grade **Undersheriff** (boss) |
| 🌟〡 Sheriff Department, ・ Sheriff Department | job_grade | `sheriff` grade **Deputy** (two roles with the same meaning; both mapped) |
| 🌟〡Sheriff Academy | job_grade | `sheriff` grade **Cadet** |
| 🌟〡Internal Affairs | job_unit | unit `internal_affairs` |
| 🌟〡Trainer | job_unit | unit `trainer` |

### 5.5 Shared law-enforcement units (police or sheriff)

These attach to whichever law-enforcement job the character holds.

| Discord role | Unit | Gives |
|---|---|---|
| 🎖〡Dispatch | `dispatch` | `dispatch.console` (dispatch screen, assign calls) |
| 🎖〡S.W.A.T | `swat` | `items.grant.swat_equipment` to self from the armoury |
| 🎖〡Interceptor | `interceptor` | interceptor vehicles from the garage |
| 🎖〡Watch Commander Wing | `watch_commander` | `mdt.warrant.issue`, `police.supervise` (on-duty roster control) |
| 🎖〡Negotiation | `negotiation` | tag only for now |

### 5.6 Police discipline

| Discord role | Type | Effect |
|---|---|---|
| PD Warn [ 1 ] / [ 2 ] / [ 3 ] | record | warning level on the roster and the officer's profile |
| Suspended From Police | modifier | denies `police.*`, `mdt.*`, `server.command.police`: the job stays, the powers stop |
| Fired From Police, Retired From Police | modifier | removes the `police` and `sheriff` job even if a membership role is still there. All police powers stop at once; at the next Discord check every character of the account loses the job (however it was given) and leaves the duty roster, and nobody can hire it back while the role is held |

### 5.7 Department of Justice (job `doj`)

| Discord role | Grade / unit | Gives |
|---|---|---|
| ᴺᵀ Chief of Justice | Chief Justice (boss) | everything below, `jobs.assign.own` |
| ᴺᵀ Deputy Chief of Justice | Deputy Chief Justice (boss) | |
| ᴺᵀ Appellate Judge | Appellate Judge | `court.appeal` |
| ᴺᵀ Judge | Judge | `mdt.warrant.approve`, `court.verdict`, `mdt.read` |
| ᴺᵀ Department of Justice | DOJ Staff | `mdt.read` |
| Court Security | unit `court_security` | court access |
| ᴺᵀ Lawyer | licence `bar` + job `lawyer` (civilian) | `mdt.read.own_clients` (later) |

### 5.8 Emergency, news, government and business

| Discord role | Job / grade | Gives |
|---|---|---|
| ᴺᵀ Chief of EMS | `ems` Chief (boss) | `ems.powers` |
| ᴺᵀ Deputy Chief of EMS | `ems` Deputy Chief (boss) | |
| ᴺᵀ Doctor | `ems` Doctor | `items.grant.medical` |
| ᴺᵀ Paramedic | `ems` Paramedic | |
| ᴺᵀ EMS | `ems` Trainee (membership) | |
| ᴺᵀ News Manager | `weazel_news` Manager (boss) | `news.publish` |
| ᴺᵀ News Co Manger | `weazel_news` Co-Manager (boss) | |
| ᴺᵀ Weazle News | `weazel_news` Reporter | `news.draft` |
| DOT | `dot` Worker | `dot.powers` (tow, impound) |
| Bank Manager | `bank` Manager (boss) | `bank.manage` (view account summaries, loans later); never `money.adjust` |
| LA MESA CEO | `la_mesa` CEO (boss), a business | business stash and hiring |
| LA MESA employee | `la_mesa` Employee | |

### 5.9 Gangs (`characters.gang`)

| Discord role | Gang / grade |
|---|---|
| ᴺᵀ Grove Street Boss / Co Boss / Member | `grove_street`: Boss (boss), Co-Boss (boss), Member |
| ᴺᵀ Familia Boss / Co Boss / Member | `familia`: same ladder |
| ᴺᵀ Mundo Boss / Co Boss / Member | `mundo`: same ladder |

Gang keys: `gang.stash`, `gang.manage` (boss). A gang never gives police, MDT or staff keys.

### 5.10 Citizen moderation and sign-in gate

| Discord role | Type | Effect |
|---|---|---|
| ᴺᵀ Whitelisted | gate (whitelist) | required to sign in (`DISCORD_WHITELIST_ROLE`) |
| Banned, Ban Perm, ᴺᵀ Not Whitelist, ᴺᵀ Roblox Unlinked, ᴺᵀ Rejected From Verification | gate (blocked) | sign-in refused, sessions ended at the next check (`DISCORD_BLOCKED_ROLES`) |
| ᴺᵀ Warn 1 / 2 / 3 | record | warning level on the citizen's profile |
| Jail | modifier | "jailed": denies `phone.call`, `vehicle.spawn`, `police.*`, `mdt.*`, `fines.issue`, `server.command.police` until release. An MDT sentence does the same and puts this role on (section 5.10a) |
| Priorities Blacklisted | modifier | denies `priority.request` |
| ᴺᵀ Roblox Linked, ᴺᵀ In-Group, ᴺᵀ In-Game | ignore | information only (sign-in checks the link itself) |

### 5.11 Licences, characters and perks

| Discord role | Type | Gives |
|---|---|---|
| ᴺᵀ Gun Holder | licence | `weapon` licence (checked by police in the MDT) |
| ᴺᵀ Berratta M9 | entitlement | a `beretta_m9` item on the chosen character, once |
| ᴺᵀ Character | character_slots | 1 character |
| ᴺᵀ Character 2 | character_slots | 2 characters (today everyone gets 2; this keeps the second slot for holders) ⚠ |
| ᴺᵀ VIP, ᴺᵀ Donater, ᴺᵀ Night Booster | badge | supporter badge; cosmetic perks only, never gameplay power |
| ᴺᵀ Event Winner, ᴺᵀ Friends, ᴺᵀ YouTube, ᴺᵀ Kick, ᴺᵀ 3D Modeler | badge | tags |
| Beta Tester | badge + key | `app.beta` (sees modules marked beta) |

### 5.12 Owned vehicles (entitlements)

Each of these roles gives one vehicle of that model on the chosen character, created once (plate generated). If the role is later removed, the vehicle is **flagged, not deleted**, and staff decide.

Stuttgart Executive 2021, Chevlon Captain 2009, Navara Imperium 2020, Chevlon Commuter Van 2006, Chevlon Camion 2018, Bullhorn Pueblo V6 2022, Bullhorn Prancer C/T 2020, Chevlon Camion 2021, Chevlon Amigo S 2016, Bullhorn Determinator C/T 2022, Overland Apache SFP 2020, Falcon Stallion 350 2015, Terrain Traveller 2022, Falcon Prime Eques 2003.

### 5.13 Ignored

Bots and system roles: NightBot, ᴺᵀ System Bot, ᴺᵀ - Bots, ᴺᵀ Private Bots, TempVoice, Security, Melonly, ProBot ✨, Sapphire, Boomerang, Gangs Manager, ChannelBot, Statbot, Night Town ᴿᴾ, Boogie. Separators (`▬▬▬`, `|ـــ|`), ᴺᵀ Host Summon (pings) and @everyone.

## 6. Permission keys

Format `domain.action[.scope]`, lower case. `*` and `domain.*` are wildcards.

| Domain | Keys |
|---|---|
| Dashboard and moderation | `admin.dashboard`, `admin.players.view`, `admin.audit.view`, `admin.notes`, `admin.warn`, `admin.kick`, `admin.ban`, `admin.unban` |
| Configuration | `admin.roles.edit`, `admin.mappings.edit`, `admin.jobs.edit`, `admin.items.edit` |
| Characters and money | `characters.edit`, `money.adjust` (with a reason) |
| Jobs and gangs | `jobs.assign.any`, `jobs.assign.own`, `jobs.assign.law_enforcement`, `gang.manage`, `gang.stash` |
| Items | `items.grant.<category>`, `items.remove.<category>`, `items.grant.any`, `items.remove.any` |
| ER:LC | `server.command.basic` (`:h :m :pm :refresh`), `server.command.police` (`:wanted :unwanted :jail :unjail`), `server.command.admin` (`:kick`…). `:ban` stays off the allowlist. |
| Law enforcement | `police.powers` (MDT, live map), `police.supervise`, `mdt.read`, `mdt.write`, `mdt.warrant.issue`, `mdt.warrant.approve`, `fines.issue`, `dispatch.console`, `ia.investigate` |
| Other departments | `ems.powers`, `dot.powers`, `bank.manage`, `news.publish`, `news.draft`, `court.verdict`, `court.appeal` |
| Other | `dev.tools`, `events.host`, `events.manage`, `applications.review`, `app.beta`, `priority.request` |

**5.10a Jail** (owner, 23 December). An MDT sentence jails the account at once, for `JAIL_MONTH_SECONDS` (default 60) per month, and the bot puts the Jail role on and takes it off at release. Staff removing the role ends the sentence early. A role given by hand jails the same way and is never removed by the app. A jailed officer has no MDT or police powers; they return by themselves. The Owner is exempt from the blocks. An officer cannot jail a player whose police or sheriff rank, on any character, equals or exceeds their own (sheriff and undersheriff count as chief and deputy chief of police); the server Owner can. The bot needs Manage Roles and a place above the Jail role.

**Where the citizen denies are enforced.** `vehicle.spawn` is checked on the server (taking a vehicle out, and its valet fee). `phone.call` is checked in the app only, because calls run over the voice room and have no server route. `priority.request` has no feature to block yet.

New keys are added in code together with the route that checks them; the dashboard only offers keys that exist.

## 7. Item catalogue (fixes UI finding A1)

Today `POST /api/player/character/:citizenId/inventory` accepts any well-formed 24 slots, so a modified client can add a `police_badge`.

1. **`items` collection**, one row per item: `itemId`, `label`, `labelAr`, `category` (`basic`, `police_equipment`, `swat_equipment`, `medical`, `phone`, `card`, `document`, `weapon`…), `stackable`, `maxStack`, `unique`, `usable`, `metadataKeys`, `starter`, `active`.
2. **Saving the inventory becomes "rearrange only".** The new 24 slots must hold the same items, amounts and metadata as the stored ones; moving, splitting and merging stacks is allowed. Anything else is refused (`403 inventory_items_changed`), and so is any item not in the catalogue.
3. **Items enter and leave only through server actions:** staff or a permitted role (`items.grant.<category>`, e.g. SWAT from the armoury), the existing player-to-player give, using or dropping (later), the starter kit, and Discord entitlements.
4. **Existing inventories:** a dry run lists stored items not in the catalogue, so the owner decides whether to add them or remove them.

## 8. Database (Database agent)

| Collection | Fields | Indexes |
|---|---|---|
| `staff_ranks` | `rankId`, `label`, `labelAr`, `level`, `permissions[]`, `color` | `{rankId:1}` unique; `{level:-1}` |
| `jobs` | `jobId`, `label`, `labelAr`, `category` (`police`, `doj`, `ems`, `news`, `government`, `business`, `civilian`), `grades[] { grade, id, label, labelAr, salary, isBoss, permissions[] }`, `units[] { unitId, label, permissions[], leadPermissions[] }`, `erlcTeam` | `{jobId:1}` unique |
| `gangs` | `gangId`, `label`, `grades[]` | `{gangId:1}` unique |
| `role_mappings` | `discordRoleId`, `discordRoleName`, `type` (section 4), `target` (rank, job+grade, unit, gang+grade, deny list, licence, item, vehicle model, slots, badge), `updatedBy` | `{discordRoleId:1}` unique; `{type:1}` |
| `accounts` (existing) | adds `staffRank`, `discordRoles[]` (ids, refreshed at each check), `badges[]`, `licences[]`, `records { warn, staffWarn, pdWarn }`, `characterSlots`, `jobCharacter { <jobId|gangId>: citizenId }`, `permissionOverrides { grant[], deny[] }`, `staffNotes[]` | `{staffRank:1}` |
| `characters` (existing) | `job` keeps its shape but only the server writes it; adds `job.units[]`, `gang { name, grade }`, `jobChangedAt`, `jobChangedBy` | `{"job.name":1, "job.grade":-1}`; `{"gang.name":1}` |
| `entitlement_grants` | `discordRoleId`, `accountId`, `citizenId`, `kind` (`item`, `vehicle`), `ref`, `grantedAt`, `revokedAt` (so a role gives its vehicle or item once) | `{accountId:1, discordRoleId:1}` unique |
| `items` | section 7 | `{itemId:1}` unique; `{category:1}` |
| `admin_audit` | `actor`, `action`, `target`, `before`, `after`, `reason`, `createdAt` | `{createdAt:-1}`; `{"target.id":1, createdAt:-1}`; `{"actor.accountId":1, createdAt:-1}` |

`accounts.roles` (`player`, plus `staff`/`admin` read by `/api/server/command` today) is replaced by `staffRank`. Migration M5 maps both `admin` and `staff` → `admin` (both could run the same server commands before, so nobody loses access; the owner can lower anyone from the dashboard), and the old field is read until M5 has run.

## 9. API (Backend)

All routes need a session. `requirePermission('key')` computes the effective permissions once per request.

| Method | Path | Permission | Notes |
|---|---|---|---|
| GET | `/api/auth/me` | session | Adds `staffRank`, `badges`, `permissions[]` (for the active character with `?citizenId=`). Display only. |
| PUT | `/api/me/job-character` | session | `{ jobOrGang, citizenId }`: which of my characters holds a Discord-given job or gang. |
| GET | `/api/admin/overview` | `admin.dashboard` | Staff by rank, members per department/grade/unit, gangs, citizens, online now (ER:LC). |
| GET | `/api/admin/players?q=` · `/api/admin/players/:accountId` | `admin.players.view` | Search, then the full player page. |
| POST | `/api/admin/players/:accountId/warn` · `/kick` · `/ban` · `/unban` · `/notes` | matching key | Reason required. A ban ends every session. |
| POST | `/api/admin/characters/:citizenId/job` · `/gang` | `jobs.assign.any` | For jobs that aren't Discord-given. |
| GET/POST | `/api/jobs/:jobId/members[/:citizenId]` | boss of the job | Roster; set a grade between the Discord floor and below your own. |
| POST | `/api/admin/characters/:citizenId/money` | `money.adjust` | One `$inc`, reason required. |
| POST | `/api/admin/characters/:citizenId/items/grant` · `/remove` | `items.grant.<category>` · `items.remove.<category>` | |
| GET | `/api/items` | session | The catalogue for the app. |
| GET/POST/PUT | `/api/admin/items`, `/api/admin/staff-ranks`, `/api/admin/jobs`, `/api/admin/gangs` | `admin.items.edit`, `admin.roles.edit`, `admin.jobs.edit` | Editors; ranks at or above your level are read only. |
| GET/PUT | `/api/admin/role-mappings` | `admin.mappings.edit` | Lists the server's live Discord roles (bot) next to their mapping; unmapped and unmatched roles are flagged. |
| POST | `/api/admin/role-mappings/resync` | `admin.mappings.edit` | Re-reads every online member now. |
| GET | `/api/admin/audit` | `admin.audit.view` | Paged, filterable. |

Existing routes move to keys with the same behaviour: `/api/server/command` → `server.command.*`; MDT, live map and police → `police.powers` and `mdt.*`; inventory and money refuse client-made changes.

## 10. Owner dashboard (UI, a module in the registry)

Opens from the overlay for accounts with `admin.dashboard`. The **Owner sees and can change everything.** Other staff see only the sections their keys allow; the server refuses the rest anyway.

1. **Overview:** cards for Staff, Police, Sheriff, DOJ, EMS, News, Gangs, Citizens and Online now; a chart of members per department.
2. **Staff:** each staff member with rank, functions, warnings and vacation status.
3. **Departments:** a tab per job: grade ladder (label, salary, boss, keys), units, members with grade and units. Hire, promote, demote and fire for in-app grades; Discord-given grades are shown with a Discord badge.
4. **Gangs:** members and grades.
5. **Citizens:** search, then a player page: account, characters, job and gang, money, inventory, vehicles, licences, warnings, notes, bans, and their audit history.
6. **Roles & permissions:** a matrix of staff ranks, job grades, units and gang grades against permission keys, with tick boxes.
7. **Discord mapping:** every live Discord role with its mapping type and target, editable; unmapped and missing roles highlighted; "Resync now".
8. **Items:** the catalogue editor; grant and remove from a player's page.
9. **Audit log:** filter by person, target and action.

Arabic and English through `t()`.

## 11. Security checklist

- Permissions computed on the server for every request; never trusted from the client.
- No escalation: no granting keys you don't hold, no editing ranks at or above your level, no grades at or above your own.
- Owner from the environment as well as Discord; at least one owner always exists.
- Every write route: rate limit, validated input, a required reason, and an audit row.
- Discord re-check removes ranks, jobs and powers when roles go; modifiers (suspended, vacation, fired) apply at the same check.
- Entitlements are granted once per account and role, and flagged, never silently deleted, when the role goes.
- The rearrange-only inventory rule closes A1 on its own, before the dashboard exists.

## 12. Still open (defaults chosen; the owner can change them later in the dashboard)

- The guesses marked ⚠ in section 5 (Police Academy as trainees, Jail as "jailed", Character 2 as the second slot) were approved by the owner on 18 Dec.
- Salaries per grade: left at 0 until a payroll feature is asked for.
- The first item list: starts from the items the app already uses.

## 13. Implementation plan (after approval)

Each step is one small PR into `main`, with tests, reviewed by QA.

1. **Database:** collections, validators and indexes from section 8; seed staff ranks, jobs, gangs and the role mappings from section 5; migration M5 (`accounts.roles` → `staffRank`, character jobs checked against `jobs`, a dry-run list of inventory items not in the catalogue).
2. **Backend:** the permission engine (`requirePermission`, wildcards, deny, levels), Discord role sync at sign-in and at the re-check (all mapping types), `OWNER_DISCORD_IDS`, `/api/auth/me` permissions. Existing police and command checks move to keys with no behaviour change.
3. **Backend:** item catalogue, rearrange-only inventory save, grant and remove routes, starter kit and entitlements from the catalogue. (Closes A1.)
4. **Backend:** the admin, boss and mapping routes from section 9, each audited.
5. **UI:** the Owner dashboard module (section 10), the "which character holds this job" picker, and the inventory panel sending rearranges only.
6. **QA:** escalation tests (self-promotion, editing a higher rank, forged items, granting a key you don't hold), Discord removal and suspension paths, regression on MDT, police and inventory.
7. **Backend:** deploy to NightUi after the owner's go-ahead, backup first; the owner adds `OWNER_DISCORD_IDS` in the Awtad panel; Database runs M5 (dry run, then apply).
