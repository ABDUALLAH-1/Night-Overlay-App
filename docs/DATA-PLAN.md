# NightOS data plan (Phase D2)

Branch `data-model`. Built on the data audit (removed from the tree on December 17; see the git history). Every change is marked
**additive** (new collections, new fields on new documents, new indexes,
"warn" validators, code that writes new shapes) or **migration** (changes
existing documents; needs the owner's approval, recorded below).

Ground rules:
- `night_town_rp` is production. No collection is dropped or renamed and no
  existing field is rewritten except by an approved migration.
- NightOS never writes to `users`, `verify_*`, `legacy_data` or
  `verification_*` (see the audit, §2).
- Validators use `validationAction: "warn"` and `validationLevel: "moderate"`:
  a bad document is logged by Mongo, never refused.

## 1. Conventions

| Rule | Detail |
|---|---|
| Names | `snake_case`, plural (`fines`, `mdt_reports`) |
| Identity | `citizenId` (string, the character) on everything a character owns; `robloxId` (string) next to it where the owner account matters |
| Public IDs | Each entity has its own string ID (`fineId`, `reportId`, `boloId`…), never the Mongo `_id` |
| Time | `createdAt` and `updatedAt` as BSON dates on every new document |
| Audit | `createdBy: { robloxId, citizenId, name }` on police and staff records; `source` (`mdt`, `phone`, `app`, `erlc`, `system`) |
| Money | Integers only, changed with one conditional `$inc` |
| Input | Every route validates type, length and enum of every field and checks ownership or role; unknown fields are dropped |

## 2. Target collections

| Collection | Key fields | Who writes | Access | Status |
|---|---|---|---|---|
| `characters` | citizenId (unique), robloxId, name, cash, bank, iban, pin, job, metadata | backend | owner | existing |
| `inventories` | citizenId (unique), items[24] | backend | owner; items checked against the item list | existing, validation added |
| `vehicles` | plate (unique), ownerCitizenId, model, state (`stored`/`out`/`impounded`) | backend | owner; police read | existing, `state` route added |
| `fines` | fineId (unique), citizenId, robloxId, amount, reason, reportId?, department, issuedBy, status (`unpaid`/`paying`/`paid`/`void`), createdAt, paidAt, paidBy | MDT (police), money route (owner pays) | police issue; owner lists and pays | **new** |
| `money_transfers` | from, to, amount, status, createdAt, settledAt | money route | server only | existing |
| `bank_accounts` | citizenId, iban, balance | legacy | none | frozen after M1 (salary moves to `characters.bank`) |
| `devices` | deviceId, imei, phoneNumber, originalOwnerCitizenId, passcode | backend | owner | existing; Electron login records removed by M2 |
| `phone_data` | deviceId + namespace (unique), payload, revision, updatedAt | phone | owner of the phone's character | **new** |
| `mdt_reports` | reportId (unique), title, type, content, suspects, officers, charges, createdBy | MDT | police | **new** |
| `mdt_bolos` | boloId (unique), type, subjectId, subjectName, notes, reportId, status (`active`/`resolved`), createdBy | MDT | police | existing (empty, now written) |
| `mdt_warrants` | warrantId (unique), citizenId, reportId, status (`ACTIVE`/`CLOSED`), createdBy | MDT | police | existing (empty, now written) |
| `police_officers` | robloxId + citizenId (unique), callsign, status, duty, subdivision, rank, updatedAt | police hub | the officer; police read | **new** (replaces the in-memory fake officer) |
| `map_regions`, `map_interactives` | regionId / pointId (unique), shape, createdBy | map editor | staff only (dev servers) | **new** |
| `avatar_baselines`, `avatar_audits` | citizenId | avatar routes | owner | existing; `avatar_audits` gets the index `avatar_audit_logs` had by mistake |
| `auth_devices` | hwid, tokenHash, user | auth | server only | existing |
| `police_shifts`, `mdt_incidents`, `erlc_cursors`, `radio_channels` | | workers, radio | | existing |
| Legacy, untouched | `avatar_profiles`, `avatar_profile_audit`, `banking_transactions`, `mdt_calls`, `mdt_settings`, `users`, `verify_*` | | | kept as they are |

Device-only settings (keybinds, volume, language, radio PTT key) stay in the
desktop's local storage: they belong to the computer, not the character.

## 3. Indexes (created at startup, idempotent)

Every query path has an index:

| Collection | Indexes |
|---|---|
| `fines` | `{fineId:1}` unique; `{citizenId:1, status:1, createdAt:-1}`; `{"issuedBy.robloxId":1, createdAt:-1}` |
| `phone_data` | `{deviceId:1, namespace:1}` unique |
| `mdt_reports` | `{reportId:1}` unique; `{createdAt:-1}`; `{"suspects.citizenId":1}` |
| `mdt_bolos` | add `{boloId:1}` unique sparse |
| `mdt_warrants` | add `{warrantId:1}` unique sparse; `{citizenId:1, status:1}` |
| `police_officers` | `{robloxId:1, citizenId:1}` unique; `{duty:1}`; `{updatedAt:-1}` |
| `map_regions`, `map_interactives` | `{regionId:1}` / `{pointId:1}` unique |
| `avatar_audits` | `{robloxId:1, timestamp:-1}` |
| `money_transfers` | add `{from:1, createdAt:-1}`, `{to:1, createdAt:-1}` |
| `vehicles` | existing `{plate}` unique, `{ownerCitizenId}` |
| `radio_channels` | add `{owner:1}` (channel limit count) |
| `auth_devices` | `{tokenHash:1}` (legacy device tokens, only with `LEGACY_DEVICE_TOKENS`) |

MDT citizen search stays an unanchored, case-insensitive "contains" match on
name, first/last name and citizen ID. A text index would only match whole
words, so it is not used; revisit if `characters` grows past a few thousand.

Retention: `money_transfers` and `fines` are records and are kept. Only
`erlc_cursors` is a cache; it is tiny and needs no TTL. No TTL index is added
to an existing collection.

## 4. Access rules

| Routes | Auth |
|---|---|
| `/api/player/:robloxId/*`, `/api/player/character/:citizenId/*` | token + the caller owns the citizen |
| `GET /api/player/character/:citizenId/fines` | owner |
| money transaction `fine_payment` | owner; body `{ fineId }`; amount read from the fine |
| `/api/mdt/action` | token + the account has a police character, for **every** event (today only two are checked) |
| `/api/police/*` | token + police character; each officer changes only their own row |
| `/api/map/*` writes | refused in production (dev map editor) |
| `/api/phone/*` | token + the caller owns the character whose phone it is |

## 5. Tasks (one commit each, all checks green after each)

1. **Fines on the server** (additive): `fines` service, MDT `giveCitation`
   creates a fine for the police caller, `fine_payment` takes `fineId`
   (claim → debit → mark paid, released on failure), fines in GET characters
   and `GET /fines`; client: MDT shim stops faking fines, phone and app pay by
   ID and refresh the list; the two fake fines are removed. Tests: issue
   (valid, invalid amount/citizen/reason, not police), pay (valid, wrong owner,
   insufficient funds, double pay racing, already paid, unknown).
2. **Salary into `characters.bank`** (additive code) + **M1** script.
3. **M2** script (Electron login records in `devices`).
4. **Account fixes** (additive): PIN change route (owner, 4 digits, updates
   `characters.pin/bankPin`, the card item, `bank_accounts.pin` and the phone
   passcode stay as they are); vehicle state route (owner, enum); inventory
   validation (24 slots, item shape, counts); delete cleans `devices`,
   `phone_data`, `fines` stay as records.
5. **MDT persistence**: citizen and vehicle search with the events the bundle
   sends, reports, BOLOs, warrants; police check on every event.
6. **Police hub**: per-officer state in `police_officers`, auth, no fake
   officers.
7. **Phone persistence**: the host answers the phone's `NUI_CALL`s by
   `endpoint`; boot data, `device:save` namespaces, contacts, notes and
   passcode go to `phone_data` through `/api/phone/*`; banking overview and
   bill pay use the real fines and balances.
8. **Indexes and validators** (additive) in one schema module.
9. Map editor routes (dev only).

All nine are done on branch `data-model`.

### Next task (not started)

- Phone apps the bundle has but the server does not store yet: messages,
  mail, gallery/camera, call history, and the social apps. They answer
  `not_supported` today.
- MDT events still unsupported (they answer 501 or an empty read): charges,
  impound, evidence, court, dispatch, roster, licences, mugshots.
- A server item catalogue, so item creation is checked as well as item shape.
- `NightInventory` does not call `useInventoryItem`, so hunger and thirst
  never change.

## 6. Migrations

| ID | Change | Approval |
|---|---|---|
| **M1** | Salary was credited to `bank_accounts.balance`, which nothing shows. Change the shift engine to `$inc characters.bank`, then add the sum of each account's `CITY_PAYROLL` deposits to the matching character's `bank` once, marking the account `migratedAt`/`migratedTo`/`migratedAmount`. Left alone and reported: unmatched accounts, accounts whose history hit the old 50-entry cap (their sum is short), and citizen IDs that another Roblox account's shift used. | **Approved** by the owner, 16 Dec 13:18 |
| **M2** | Delete the Electron-era login records from `devices`: documents with `tokenHash` + `hwid` + `user.robloxId` and **none** of the phone fields (`imei`, `phoneNumber`, `originalOwnerCitizenId`, `deviceId`). Any document with both kinds of fields stops the script. | **Approved** by the owner, 16 Dec 13:18 |
| M3 | Remove the stale `inventory[]` and `vehicles[]` copies embedded in `characters` (never updated after creation; the app reads `inventories`/`vehicles`) | proposed, not approved |
| **M4** | Hash bank PINs: `characters.pin`/`bankPin` become `characters.pinHash` (`src/services/pinHash.js`, `scrypt$salt$hash`); the bank card's `metadata.cardPin` (in `inventories` and the embedded `characters.inventory`) and `bank_accounts.pin` are removed. A PIN that is not 4 digits is not hashed and the player sets a new one. Runs after the server-side PIN check is deployed. | **Approved** by the owner, 17 Dec; **applied on production 18 Dec** (1 PIN hashed, 1 card PIN removed) |
| **M5** | Roles and permissions: accounts without `staffRank` get one from `roles` (`admin` and `staff` → `admin`, else `player`); `roles` is kept for now. Reports only: characters whose job or grade is not in `jobs`, and inventory items not in `items`. Runs after the backend that reads `staffRank` is deployed. | **Approved** by the owner, 18 Dec; not run yet |
| M6 | Backfill missing `cash`/`bank`/`iban` on old characters (today done lazily on first transaction) | proposed, not approved |

Each migration script (`backend-standalone/scripts/migrations/`):
1. exports every document it will touch to `backups-db/<id>-<timestamp>.json`
   (outside git) before changing anything;
2. without `--apply`, only prints the filter and the counts (dry run);
3. is idempotent: a second run changes nothing.

`node scripts/migrations/run.js restore backups-db/<id>-<time>.json` (dry run;
`--apply` to write) puts every document of a backup back by `_id`.

They run only after the code they depend on is deployed.

## 6b. Roles and permissions data

Design: `docs/ROLES-PERMISSIONS.md` (section 8). Collections `staff_ranks`,
`jobs`, `gangs`, `items`, `role_mappings`, `entitlement_grants` and
`admin_audit`, with indexes and warn-only validators in `src/schema.js`.

- **Seed** (`src/seeds/rolesData.js`): staff ranks, jobs with grade ladders and
  units, gangs, the first item catalogue and the 148 Discord role mappings of
  section 5. At every start `ensureSeeds` inserts only what is missing, so the
  owner's dashboard edits are never overwritten.
- **Role mappings** are seeded by name against the server's live roles with
  `seedRoleMappings(db, guildRoles)` (exact name first, then ignoring case,
  spaces and skin tones; a name that matches two roles or none is stored as
  `unmatched` for the owner to fix). A mapping that already exists is never
  touched; an unmatched one gets its id once the role exists.
- Each grade lists all of its own keys; staff ranks list only their extra
  keys and the engine adds the ranks below.

## 6c. MDT charges, impound, notes and licences

All additive: no existing document changes and there is no migration. The
indexes and warn-only validators are in `src/schema.js`, so the next deploy
creates them. `officer` below is `{ robloxId, citizenId, name }`.

### `mdt_charges` (penal code)

| Field | Rule |
|---|---|
| `code` | unique, 1–20 characters |
| `label` | 1–120 (the length a report's charge line allows) |
| `type` | `felony`, `misdemeanor` or `infraction` |
| `category` | free text up to 60; the category list is the distinct values |
| `fine` | whole number 0–1,000,000 |
| `time` | whole number 0–1000, same unit as a jail sentence |
| `color` | `#rrggbb` |
| `description` | up to 500 |
| `active` | `false` is "deleted"; adding the same code again reactivates it |
| `createdBy`, `updatedBy`, `createdAt`, `updatedAt` | officer and dates |

The list starts empty and staff fill it. A report copies the charge's label,
fine and time into its own line, so editing the penal code never rewrites old
reports. A citizen's charges are read from `mdt_reports.charges`.

### Court (DOJ)

Additive; no migration. A person is `{ robloxId, citizenId, name }`.

**`court_cases`**: one per report and defendant while open. Charges are not
copied: they stay on the report.

| Field | Rule |
|---|---|
| `caseId` | unique |
| `reportId`, `defendant`, `sentBy` | the report police sent, the accused, the officer who sent it |
| `status`, `closedBy`, `closedAt` | `open` or `closed` |
| `lawyer` | picked by the defendant; a lawyer sees only cases that name them |
| `verdicts` | up to 50 `{ type, judge, months?, amount?, jailRecordId?, fineId?, note?, createdAt }`; `type` is `sentence`, `jail_reduced`, `jail_cancelled`, `fine_reduced` or `fine_cancelled` |
| `createdAt`, `updatedAt` | dates |

Indexes: `caseId` unique; `reportId, defendant.citizenId` unique while `open`;
`status, createdAt`; `defendant.citizenId, createdAt`; `lawyer.citizenId, createdAt`.

Changes to existing records:

- `mdt_warrants`: `status` adds `PENDING` (waiting for a judge) and `REJECTED`;
  `approvedBy`, `approvedAt`, `rejectedBy`, `rejectedAt`. One `PENDING` warrant
  per report and citizen, as for `ACTIVE`.
- `mdt_jail_records`: `source` is `mdt` or `court`. A judge's change sets
  `originalMonths`, `revisedBy`, `revisedAt`, `caseId`; cancelling sets `releasedAt`.
- `fines`: a judge's change sets `originalAmount`, `revisedBy`, `revisedAt`,
  `caseId`; cancelling sets `status` `void`, and a refund is recorded in
  `refundedAmount` and `refundedAt`.
- `money_transfers`: a refunded fine adds a row with `from` `COURT` and `kind`
  `refund`; the validator already allows it.

### `vehicle_impounds` (one document per impound)

The history is its own collection so it never grows inside the vehicle
document, and so `GET characters`, which returns vehicle documents whole,
does not send officer data to the owner. `vehicles.state = 'impounded'` stays
the flag; `vehicles` gets no new field.

| Field | Rule |
|---|---|
| `impoundId` | unique, `imp_` + 12 hex |
| `plate`, `ownerCitizenId` | copied from the vehicle |
| `status` | `held` or `released`; one `held` record per plate |
| `department` | `police` or `dot`; missing means `police` |
| `reason`, `lot` | required, up to 200 and 40 |
| `fee` | whole number 0–1,000,000 |
| `fineId` | set when `fee > 0`: the fee is an ordinary `fines` record, paid with `fine_payment`. Paid or not is read from the fine, never stored here |
| `holdType`, `holdUntil` | `immediate`, `timed` (with `holdUntil`) or `indefinite` |
| `notes`, `photo`, `reportId` | optional; `photo` is a URL |
| `impoundedBy`, `createdAt` | officer and date |
| `releasedBy`, `releasedAt`, `releaseReason`, `override` | set on release |

Records are kept; there is no TTL. There are no storage fees.

Rules for the routes:
- Impound inserts the record first (the unique index refuses a second one),
  then creates the fine and sets the vehicle state.
- The owner's `POST /api/player/vehicle/:plate/state` must refuse to move an
  impounded vehicle, with the state in the update filter, not only a read.
- A vehicle that reads `impounded` with no `held` record can still be released.
- Deleting a character releases its `held` records and keeps the history.
- Only vehicles in the `vehicles` collection can be impounded, not the copies
  embedded in old character documents.

### `characters.mdtNotes` and `characters.licences.driver`

- `mdtNotes`: `{ text (up to 2000), updatedBy, updatedAt }`. Only the MDT
  reads or writes it.
- `licences.driver`: `{ valid, updatedBy, updatedAt }`. **A missing field
  means a valid licence**, so existing characters need no backfill. On the
  wire the MDT calls it `licenses.driver`.
- Both are top-level fields on purpose: the player can replace `metadata`.
- Weapon and bar licences still come from Discord roles and are not stored here.

## 6d. Timed jail sentences (`mdt_jail_records`)

The MDT sentence is the source of the jail; the Discord Jail role follows it.
The new fields are all optional and there is no backfill.

| Field | Rule |
|---|---|
| `robloxId` | the jailed character's account; the role is per account, and it outlives a deleted character |
| `releaseAt` | when the sentence ends |
| `releasedAt` | set once it has ended, on time or early (early when before `releaseAt`) |
| `roleStatus` | `pending`, `added` (the member has the role for this sentence), `failed` (Discord refused), `removed` (nothing left to do) |
| `roleAddedAt` | when the role was last put on or seen; a member who joined the server after it lost the role by leaving |
| `resyncDue` | the role came off and the account's cached roles are still to be re-read |
| `roleAdded` | `true` only when NightOS put the role on (or may have: the reply was lost), so a role given by hand is never taken off; a later sentence copies it from the open one |

- **Jailed now** means `releaseAt > now` and no `releasedAt`. A record without
  `releaseAt` (all those written before this) never jails anyone; every query
  must compare `releaseAt`, never rely on `releasedAt` being absent alone.
- The sweep reads `roleStatus` in `pending`, `added`, `failed`. A `failed` one
  is retried as an add while the sentence runs and as a removal once it ends.
- Only an `added` sentence can end early because the role was removed in
  Discord. A refused or pending role is not a release.
- The role is removed only when the account has no other open sentence.
- The length of a sentence month is a server setting, not stored data.

## 6e. Phones, calls and text messages

The number and data follow the phone (`deviceId`), not the character. All
additive, no migration. Indexes and warn-only validators are in
`src/schema.js`; validators never refuse, so the routes enforce every limit.

### Phone item and `devices`

- The item `{ name: 'phone', metadata: { deviceId, imei, phoneNumber,
  ownerCitizenId, label } }` in `inventories` says who holds the phone.
- **A phone without a `deviceId`** is a `phone` item with no `metadata`, or
  metadata without `deviceId` (one granted by staff or a role), possibly in an
  old document's `slots`. It may have no `devices` record at all. On first use
  it gets a `deviceId`, number and record. Exception: if the holder has a
  `devices` record as `originalOwnerCitizenId` that no held item points to, the
  item takes that record, so the old number and data are not lost. Claim the
  item with a compare-and-set on the inventory, so two requests make one phone.
- `devices.unlockedBy`: `{ "<citizenId>": true }`, the holders who entered the
  passcode.
- `phoneNumber` and `deviceId` are unique. If old data holds a duplicate, that
  one index is not created, a warning is logged and the server still starts.
  So a new number is checked first and the insert retried on duplicate key.
- Citizen IDs are random, and one freed by a deleted character could be given
  out again, repeating `555-0<citizenId>`. So every new phone, the starter one
  too, needs the random `555-1XXXXX` with that retry. Deleting a character
  removes its `unlockedBy` keys and keeps `originalOwnerCitizenId`, which
  marks the ID as used.

### `phone_calls`

`callId`, `fromDeviceId`, `toDeviceId`, `fromNumber`, `toNumber`, `status`
(`ringing`, `active`, `ended`, `missed`, `declined`, `unavailable`),
`startedAt`, `answeredAt`, `endedAt`.

- `activeDevices: [from, to]` is set while `ringing` or `active` and **unset**
  when the call ends. Its unique index refuses a second live call (busy).
- A `ringing` call older than 30 seconds becomes `missed`.
- `hiddenFor`: phones that do not list the call (a blocked caller).
- A number that no phone has creates no record.
- A phone's blocked numbers are its `phone_data` namespace `blocked`
  (`[{ number }]`, digits only).

### `phone_conversations` and `phone_messages`

One conversation per pair of phones; each message is stored once.

- Conversation: `conversationId`, `pairKey` (the two device IDs sorted, joined
  by `|`), `members` (two of `{ deviceId, number, unread, clearedAt }`),
  `lastMessage` (`fromDeviceId`, first 100 characters, `createdAt`), `lastAt`,
  `createdAt`.
- Message: `messageId`, `conversationId`, `fromDeviceId`, `type` (`text`),
  `text` (1 to 1000 characters), `createdAt`, `deletedFor`. Photo and voice
  messages are described in 6f.
- Nothing is removed from the database. Deleting a message adds the phone to
  `deletedFor`; deleting a conversation sets that member's `clearedAt`.
- Threads are read newest first, 50 at a time.

### Growth

A short message costs a few hundred bytes with its indexes, so the free
Atlas 512 MB holds hundreds of thousands. The first limit is the daily backup:
past `DB_BACKUP_MAX_MB` (50, compressed) it fails for the whole database.
Routes must rate-limit sending. Removing old calls or messages is not built
and needs the owner's approval.

## 6f. Photos, voice notes and 911 calls

Additive; no migration.

### `phone_media`

The file is on the server's disk; only this record is in the database, so the
database backup does **not** contain the files.

| Field | Rule |
|---|---|
| `mediaId` | unique, `med_` + 16 hex |
| `deviceId`, `citizenId` | the phone that owns it, and who captured it |
| `kind`, `source` | `photo` or `voice`; `camera`, `memo` or `message` |
| `file` | a name the server generates, never one from the client |
| `mime`, `bytes` | JPEG, WebP, WebM or Ogg, checked from the file itself; at most 1 MB (aim: 100 KB a photo) |
| `width`, `height`, `durationMs`, `waveform` | photo size; voice length (at most 5 minutes) and up to 64 levels |
| `title`, `favorite` | memo title; gallery favourite |
| `sharedWith` | phones it was sent to; they and the owner may read it |
| `stored` | `false` once the file is gone |
| `deletedAt`, `purgedAt`, `createdAt` | dates |

- The gallery lists the phone's photos and Memos its `memo` voice notes, both
  without `deletedAt`.
- Deleting sets `deletedAt`. The file is removed only when `sharedWith` is
  empty, so a sent photo stays for the person who got it.
- At the disk cap, the oldest `stored` files **older than 30 days** are removed
  (the owner's rule), and their records stay with `purgedAt` so a message can
  show that the file expired. If nothing is that old, the upload is refused.
  The cap is a server setting; NightUi's disk is 1 GB, shared with the backups.
- A message with media has `type` `photo` or `voice`, a `mediaId`, and `text`
  as an optional caption (empty string when none).

### `dispatch_calls`

One board for 911 from the phone, in-game calls and calls officers create.

| Field | Rule |
|---|---|
| `callId` | unique |
| `source` | `phone`, `erlc` or `mdt` |
| `service` | `police`, `medical` or `dot`; missing means `police` |
| `erlcKey` | in-game only: `<CallNumber>:<StartedAt>`, unique |
| `team`, `code`, `title`, `message`, `priority` | `priority` 1 (red), 2 (amber) or 3 |
| `coords`, `street`, `postal` | `coords` is `{ x, y }` as the MDT map reads it |
| `caller` | `robloxId`, `citizenId`, `name`, `number`, `deviceId`; what is known |
| `units`, `note` | up to 50 officers; one note `{ text, author, updatedAt }` |
| `status`, `closedBy`, `closedAt` | `open` or `closed` ("dismiss" closes it for everyone) |
| `createdBy`, `createdAt`, `updatedAt` | `createdBy` for calls made in the MDT |
| `treatedAt`, `treatedBy` | medical calls: set once, with the call closed; `treatedBy` is `{ robloxId, citizenId, name }` |
| `patient` | medical calls: who was treated, `{ robloxId, citizenId, name }` |

Indexes: `callId` unique; `status, createdAt`; `erlcKey` unique; `caller.deviceId,
createdAt`; `caller.robloxId, createdAt` (a death screen call needs no phone).

- In-game calls come from `EmergencyCalls=true` on the ER:LC server query
  (`Team`, `Caller`, `Position` as `[x, z]`, `StartedAt`, `CallNumber`,
  `Description`, `PositionDescriptor`). Upsert on `erlcKey`, and never
  overwrite `units`, `note` or `status`. That `Position` matches the MDT map is
  not verified.
- `mdt_incidents` is left as it is. The rows it labels "911" come from
  `ModCalls`, which are calls for a moderator, so the board must not show them.
- Phone calls to 911 need a rate limit per phone. Calls are kept; the board
  shows recent `open` ones. Removing old calls is not built.

## 6g. Map, Calendar, Weazel News and CityWarn (phone part 7a)

Additive; no migration.

### Map markers and calendar (no new collection)

Both belong to the phone, so they are two more `phone_data` namespaces holding
bounded lists, like contacts and notes. Only the server writes them: they are
**not** added to the namespaces `device:save` accepts.

| Namespace | Items | Limit |
|---|---|---|
| `markers` | `{ id, label (40), color (7), coords { x, y }, createdAt }` | 100 |
| `calendar` | `{ id, title (120), note (2000), startsAt, endsAt, reminderMinutes, revision, createdAt, updatedAt }` | 200 |

The bundle sends calendar times in seconds. ER:LC locations are read live and
not stored.

### `news_articles`

`articleId` (unique), `title` (160), `body` (12000), `category` (`news`,
`official`, `events`, `jobs`, `business`), `status` (`draft`, `published`),
`imageMediaIds` (6), `author` (`{ robloxId, citizenId, name }`), `revision`,
`publishedAt`, `createdAt`, `updatedAt`, `deletedAt`.

- Readers see `published` without `deletedAt`, newest `publishedAt` first.
  Deleting sets `deletedAt`.
- Edits match `revision`, so two editors cannot overwrite each other.
- `news.draft` writes drafts; `news.publish` publishes.

### `citywarn_alerts`

`alertId` (unique), `title` (120), `body` and `instructions` (2000),
`category` (`public_safety`, `police`, `fire`, `medical`, `infrastructure`,
`evacuation`), `severity` (`information`, `warning`, `danger`, `extreme`),
`area` (`type` `radius`, `district` or `city`; `label`, `centerX`, `centerY`,
`radius`), `status` (`active`, `resolved`), `updates` (up to 50
`{ id, kind, message, actorName, createdAt }`), `sourceLabel`, `createdBy`,
`revision`,
`expiresAt`, `resolvedAt`, `createdAt`, `updatedAt`.

- **Expired is not stored:** it is `active` with `expiresAt` in the past.
- Publishing needs a new permission key for police command and staff. The seed
  only inserts missing documents, so an existing job or rank does not get a key
  added to the seed by itself.
- A player's alert preferences stay in the `citywarn` namespace.

### Pictures in public posts

`phone_media.public: true` marks a picture shown in a published post: anyone may
read it, and deleting it from the gallery keeps the file. The 30-day cap rule
still applies.

## 6h. Companies, CityMarkt, LocalPages and CrewLink (phone part 7b)

Additive; no migration. A person is `{ robloxId, citizenId, name }`.

- **`app_accounts`**: the profile of a character in one app. `app`,
  `citizenId` (unique together), `robloxId`, `displayName` (40), `bio` (160),
  `avatarMediaId`, dates. `username` (unique in its app) and `passwordHash` are
  only for apps with a sign-in (7c). CityMarkt and LocalPages use profiles.
- **`company_profiles`**: one per job (`companyId` = `jobId`), edited by its
  manager: `description`, `announcement`, `locationLabel`, `address`, `number`,
  `hours`, up to 20 `services` (`id`, `title`, `description`, `price` text),
  `availability`.
- **`company_requests`**: `requestId`, `companyId`, `serviceId`, `subject`,
  `description`, up to 3 `mediaIds`, `customer`, `assignee`, `status` (`new`,
  `assigned`, `in_progress`, `waiting_customer`, `completed`, `cancelled`), up
  to 50 `messages`, `revision`. It waits as `new` when nobody is on duty.
  Optional `coords` `{ x, y }`, `street` (100) and `postal` (10) hold where the
  customer was, so DOT can find a tow or road request (`companyId` `dot`).
- **`market_listings`** and **`local_posts`**: adverts, with no payment.
  `expiresAt` is `createdAt` plus 7 days, and **MongoDB removes the document**
  once it passes (the owner's rule). Lists also filter on `expiresAt`, since
  removal lags by up to a minute.
- **`crew_groups`**: `name`, `code` (8, unique, can be rotated), up to 50
  `members` (with `robloxId` for the live ER:LC location), `invites`, up to 20
  `pings`. Locations are never stored.
- Deleting a character should remove its memberships and invites.

## 6i. Accounts, Picstagram, Feather, DarkChat and Mail (phone part 7c)

Additive; no migration. Nothing here is removed automatically.

- **`app_accounts`** (from 7b) gains the sign-in: `accountId`, `username`
  (lowercase, unique in its app; the handle, or the part before `@` in Mail),
  `passwordHash` (scrypt, the format of `pinHash.js`; never the password),
  `failedAttempts`, `lockedUntil`, `private`, DarkChat `contacts` and Mail
  `mailboxes`. One account per character in each app.
- **`app_sessions`**: the account a phone is signed in to (`deviceId` and
  `app` unique). Whoever holds the phone sees it. A password change by the
  creating character should remove the other phones' sessions.
- **`social_posts`**: posts, stories and comments of both apps (`app`, `kind`,
  `authorId`, `parentId`, `replyToId`, `mediaIds`, `status`, counts).
  `actorCitizenId` is who held the phone, for moderation, and is never sent to
  players. Stories are hidden after 24 hours by the query, not deleted.
- **`social_reactions`** (`like`, `save`, `view`), **`social_follows`**
  (`follow`, `block`; `pending` for a private account) and **`app_activities`**
  (`activityId`, `app`). Deleting a character keeps its accounts and signs out
  its phones (`app_sessions` of its devices).
- **`darkchat_conversations`** (`pairKey` is the two account ids, sorted) and
  **`darkchat_messages`**. Players see only the alias; `actorCitizenId` stays in
  the database. The app's disappearing-messages option would hide, not delete.
- **`mail_messages`** (one per mail, up to 10 recipients; `to` holds their usernames) and **`mail_entries`**
  (one per account and folder: `inbox`, `sent`, `drafts`, `trash` or a mailbox
  id). Deleting forever removes the entry; the message stays.
- **`app_reports`**: one per target and reporter, for the dashboard; staff set
  `removed` or `dismissed`. Also used by CityMarkt and LocalPages.

## 7. Backups

Atlas's free tier keeps no backups, and the Awtad panel can only schedule
start/stop/restart, so the API backs itself up (`src/services/dbBackup.js`).
With `DB_BACKUP_ENABLED=true`, it checks every hour and, when the newest file
is a day old, streams every collection of `MONGODB_DB` into
`backups-db/nightos-<db>-<UTC stamp>.jsonl.gz` (canonical Extended JSON, one
document per line), keeping the newest `DB_BACKUP_KEEP` (3) files. A file past
`DB_BACKUP_MAX_MB` (50) is dropped and the failure logged. It only reads.

Restore: `node scripts/db-restore.js <file>` prints the counts;
`--apply --db <new database>` inserts into empty collections of a new
database. It refuses the live database, so a restore never overwrites data.

The files sit on NightUi's own 1 GB disk: they protect against bad writes and
lost data in Atlas, not against losing the NightUi server. Copy one off the
server now and then (Awtad file download).

### Running migrations on NightUi

NightUi has no shell. Write `migrate.request.json` next to `index.js` with
the Awtad file manager, then restart:

```json
{"run": ["m1", "m2", "m4"], "apply": false}
```

At start the API takes the file (renamed, so it never runs twice), logs each
plan, and with `"apply": true` backs up to `backups-db/` and applies. The
result is in the console log and in `migrate.result-<time>.json`. Do the dry
run first, read the counts, then request again with `"apply": true`.
