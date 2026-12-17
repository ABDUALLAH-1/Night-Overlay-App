# ER:LC API: insight ideas

Ideas that work out things the API doesn't give you directly by combining what it does give. All of them come from polling one endpoint and keeping our own history between polls.

## What the API gives us (v2)

`GET /v2/server`, with each block turned on by a query flag:

| Flag | Fields we use |
|---|---|
| `Players` | `Player` (`Name:Id`), `Team`, `Callsign`, `Permission`, `WantedStars`, `Location` (`LocationX`, `LocationZ`, `PostalCode`, `StreetName`) |
| `Staff` | `Admins`, `Mods`, `Helpers` (id → name) |
| `JoinLogs` | `Player`, `Join` (true = joined, false = left), `Timestamp` |
| `KillLogs` | `Killer`, `Killed`, `Timestamp` (no position) |
| `CommandLogs` | `Player`, `Command`, `Timestamp` |
| `ModCalls` | `Caller`, `Moderator` (null = nobody took it), `Timestamp` |
| `EmergencyCalls` | `Team`, `Caller`, `Players` (ids on the call), `Position` `[x, z]`, `StartedAt`, `CallNumber`, `Description` |
| `Vehicles` | `Name`, `Owner`, `Plate`, `Texture`, `ColorName` |
| `Queue` | ids waiting to join |

**Key limitation:** kill logs have no position. To place a kill on the map, use the **last polled position** of the killer and the victim. The shorter the poll interval, the better that guess, but stay inside the rate limit and respect `Retry-After`.

**Base building block:** a small store that keeps each player's last few positions with timestamps and remembers which log entries we've already seen. Almost every idea below reads from it.

---

## 1. Respawn detection
After a `KillLogs` entry, watch the victim's position over the next polls. A jump to the hospital or a spawn area means they respawned. Record the time between death and respawn.
**Use:** see who is "down" right now, and catch new-life-rule breaks (returning to the same scene straight after dying).

## 2. Fight hotspot heatmap
For each kill, save the victim's last known position. Over time, bin the positions into a grid and show it as a heatmap.
**Use:** owners see where fights cluster, and staff know where to patrol.

## 3. Wanted-star tracker
Diff `WantedStars` between polls. 0 → 3+ means a likely crime just happened: log it with the time and street name, and follow the player on the map.
**Use:** a live "most wanted" list for police.

## 4. Response time per call
Each emergency call gives `StartedAt`, `Position` and `Team`. On each poll, find the first player on that team who comes within about 50 studs of `Position` (or the first id that shows up in the call's `Players`). Response time = arrival time − `StartedAt`.
**Use:** shows "Call #400: Police arrived in 1m 30s", plus average response time per team for each session.

## 5. Staff coverage alert
Compare `Staff` against online `Players`. Alert when no admin or mod is online while the player count is high, or when `ModCalls` entries keep piling up with `Moderator = null`.
**Use:** owners get pinged when the server is unmoderated.

## 6. Pursuit detector
A police-team player and a player with `WantedStars > 0` stay close together for several polls while both move fast (big position change per poll). That's an active chase: show it with a timer and both names.
**Use:** a live "active pursuits" panel for staff and supervisors.

## 7. Vehicle activity tracker
From `Vehicles`: spawned vehicles per owner, the most-used models, and duplicate plates.
**Use:** catch vehicle spam (one player with many cars) and spot restricted vehicles in the wrong hands.

## 8. Suspicious command → kill pattern
Join `CommandLogs` with `KillLogs`: when a player runs a command and then gets a burst of kills right after, flag it for review.
**Use:** catch staff abusing commands (e.g. healing or teleporting themselves into a fight).

## 9. Random deathmatch (RDM) detector ⭐
This is the most important one. Score each player instead of giving a yes/no answer.

**For every new kill:**
1. Look up the killer's and victim's last known positions, teams and wanted stars.
2. Add points:

| Sign | Points (start here, tune later) |
|---|---|
| Base kill | +1 |
| Victim is a civilian | +2 |
| Victim had no wanted stars | +2 |
| Killer had no wanted stars and isn't police | +1 |
| No open emergency call near the spot | +1 |
| Each other kill by the same killer in the last 5 min | +2 |

3. Subtract points (this keeps self-defense and real arrests from being flagged):

| Sign | Points |
|---|---|
| Victim was wanted and the killer is police | −4 |
| Victim had killed the killer (or someone nearby) in the last 2 min | −3 |
| An active pursuit involving both of them (idea 6) | −3 |

4. **Decay:** scores fade over about 10 minutes, so one old kill doesn't stick to someone forever.
5. **Thresholds:** low = ignore, medium = yellow warning, high = pop-up on the staff overlay with the killer's name, victims, kill count, time and a map pin.
6. Staff can always dismiss a flag. **The score is a hint for a human, never an automatic ban**, because a real shootout can look like this too.

### How it runs, step by step

Each poll (`Players`, `KillLogs`, `EmergencyCalls` in one call):

```
for each kill in KillLogs not seen before:
    killer, victim = last snapshot of each (team, wanted stars, position, snapshot time)
    if snapshot is older than 30 s: mark kill "position unknown", score base points only
    points = add signs - subtract signs        (tables above)
    score[killer] = score[killer] * decay(time since last kill) + points
    save kill { killer, victim, time, position, points, reasons[] }
    if score[killer] crosses a threshold upward: raise an alert
```

- **Decay:** `score × 0.5` every 5 minutes (a half-life). A player who stops killing drops below the warning level by themselves.
- **"Near" a call or pursuit:** within about 150 studs of the call's `Position` or of the other player. Tune this on the real map.
- **Reasons list:** save *why* each kill scored ("victim civilian, no wanted stars, 3rd kill in 4 min"). Staff trust a flag they can read, and the reasons make the score easy to tune.

### What staff see

- **Yellow (warning):** a small badge on the player's name in the overlay's player list. No pop-up.
- **Red (alert):** a toast with the killer's name, kills in the window, the victims, the street and postal code of the last kill, and the reasons list.
- **Buttons:** *Locate* (a map pin at the last position), *Dismiss* (false alarm), *Confirm* (logged as a real RDM).
- **One alert per player** until the score drops below the warning level again. No spam.

### Edge cases

- **Team switch:** use the team the player was on **at the kill time** (from the snapshot), not their current team.
- **Mass events** (staff-run events, purge nights): a staff toggle pauses the detector.
- **Revenge chains:** the "victim had killed the killer" rule cancels out ping-pong fights.
- **Missed polls / rate limit:** never guess positions. Score with what we have and mark the kill "position unknown".

### Getting better over time

- Every *Dismiss* or *Confirm* is stored. Check the ratio each week: too many dismisses → raise the thresholds or lower the points for the sign that misfires most (the reasons list shows which one).
- Confirmed RDMs feed straight into the **repeat-offender watchlist (12)**.
- The same scoring code, with different rules, powers the **police fail-RP check (14)**.

## 10. Uncovered-call map / unanswered-call alert
An emergency call that has been open for N minutes with nobody from its team within range (or an empty `Players` list on the call) is "uncovered". Show it in red, and ping that team on the overlay or on Discord.
**Use:** sends units where they're actually needed.

## 11. Incident board
Group events that are close in place and time (kills, a wanted-star jump, an emergency call, a pursuit) into one incident with one marker.
**Use:** responders see one clear incident instead of five scattered log lines.

## 12. Repeat-offender watchlist
The API only shows recent logs, so keep our own history in our DB: flags, kills and mod calls per player across sessions. When a player with several past flags joins (`JoinLogs`), quietly alert staff.
**Use:** "flagged 4 times this week" beats judging every case alone.

## 13. Peak-time analytics
Save `CurrentPlayers`, `Queue` length and team counts every few minutes, and chart them by hour and weekday.
**Use:** owners know when to run events and which team needs recruits.

## 14. Police fail-RP check
A police-team killer whose victim had `WantedStars = 0` and wasn't in a pursuit with them → flag for review.
**Use:** this is one of the most common complaints on these servers.

## 15. Automatic shift tracker
From `JoinLogs` plus `Team` changes between polls, total the time each player spends on Police, Fire and EMS.
**Use:** automatic activity hours for department quotas, so nobody has to log shifts by hand.

## 16. Permission check on commands
Compare each `CommandLogs` entry with the player's `Permission` and the staff lists. Flag commands that shouldn't come from that rank.
**Use:** an audit trail for staff and early warning of a compromised staff account.

---

## Better roleplay

## 17. Scene awareness feed
For each officer, a short live summary of what's within about 500 studs: civilians, wanted players (with their stars), and open emergency calls.
**Use:** officers roleplay with context instead of driving around blind.

## 18. Automatic patrol log
Record each responder's route from their polled positions (postal codes visited), plus the calls they were on (from `EmergencyCalls.Players`).
**Use:** a ready-made shift report at the end ("patrolled postals 201–230, answered 4 calls, average response 1m 50s").

## 19. Patrol zones
Split the map into zones by `PostalCode` and assign officers to them. Alert when a zone has had nobody in it for N minutes.
**Use:** police spread out instead of everyone piling onto one call.

## 20. Traffic stop helper
When an officer stays close to the same civilian for 20+ seconds with both barely moving, offer a stop card: a timer, a notes box, and that civilian's vehicles (`Vehicles` where `Owner` = the civilian) with plate, model and color.
**Note:** `Vehicles` has no position, so "near a car" really means "near the car's owner".

## 21. Responder leaderboard
Rank police, fire and EMS players by calls answered and average response time (idea 4) each week.
**Use:** rewards people who play their role seriously.

## 22. Scene quality score
For each emergency call: did the right teams show up, how fast, and how many units stayed until it closed. Roll it up into a per-shift score.
**Use:** staff can reward good roleplay with evidence, not gut feeling.

## 23. Scene replay
Keep positions in a rolling buffer (e.g. the last 15 minutes). When an incident or RDM flag fires, save that window.
**Use:** staff replay who was where during a disputed scene, as dots on the map, before deciding a report.

## Rule-breaking

## 24. Idle on duty
A Police, Fire or EMS player whose position barely changes for 10+ minutes while calls are open → flag as AFK or abusing the team slot.
**Use:** frees team slots, especially when team limits are full.

## 25. Hiding while wanted
A player with `WantedStars > 0` who stays in one place far from every officer for a long time may be camping a safe spot.
**Use:** a hint for staff, or a "last seen" tip for police RP.

## 26. Teleport / speed check
Distance between two polls ÷ time = speed. Speeds no vehicle can reach → flag.
**Exclude:** respawns right after a death (idea 1), and teleports that line up with a staff `:tp`-style command in `CommandLogs` (idea 8).
**Use:** catches exploiters and staff who teleport without logging a reason.

## 27. Reckless driving
Sustained high speed (from idea 26's math) through dense postal codes, repeated across several polls.
**Use:** a traffic-rule flag for staff, or a "speeding vehicle reported" call for police RP.

---

## Suggested build order
1. Position and log store (the building block above)
2. 9 RDM detector, then 14 fail-RP (same scoring code)
3. 4 response times and 10 uncovered calls
4. 15 shift tracker and 12 watchlist (both need the DB history)
5. The rest
