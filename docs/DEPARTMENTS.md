# Department screens: EMS, DOT and DOJ (design)

Approved by the owner on 25 December 2026, with all six build steps. Terms are in [`CONTEXT.md`](../CONTEXT.md). Nothing here is built yet.

**Build order:** EMS, then DOT, then DOJ. Each is tested before the next starts.

## Shared

- F6 (the MDT key today) opens the screen of the character's job: police MDT, EMS hub, DOT MDT or court laptop.
- 911 and Companies requests reach the right department, with duty status, radio channel, map and pay.
- The pause menu is not touched.
- Permissions are checked on the server.

## EMS hub

- On duty means on the ER:LC Fire team.
- On-duty members see medical 911 calls, take one and see it on the map.
- A member marks the patient treated only while near them in game. This closes the patient's death screen; healing happens in ER:LC.
- With no answer, the 5-minute timer runs out and the player gets up, as today.
- The death screen's emergency button works without a phone.
- Treatment is free.

## DOT MDT

- On duty means on the ER:LC DOT team, paid per minute like EMS.
- On-duty members see tow and road requests, take one and close it.
- DOT can impound any vehicle with a typed fee, on the same impound records as police.
- DOT can release its own impounds, and police impounds once the fee is paid. It can never release a hold that needs a supervisor.

## Court laptop (DOJ)

- Police send a case to DOJ.
- A police warrant waits for a judge's approval while a judge is in the server; with no judge there it is active at once.
- A judge can reduce or cancel a jail sentence or fine police gave; a paid fine that is cancelled is refunded.
- A judge can sentence a suspect in a case, through the same jail system. Nobody can be jailed by someone whose rank theirs equals or exceeds.
- Lawyers see only their clients' cases.

## Also confirmed

- A 911 caller picks police or ambulance.
- The accused picks their own lawyer.
- A jail sentence that already ended cannot be given back: the verdict then changes only the fine and the record.

## Build steps

1. EMS server: medical calls and marking a patient treated.
2. EMS screen: the hub, the death screen and F6.
3. DOT server: tow and road requests, impound and pay.
4. DOT screen.
5. DOJ server: cases, warrant approval, verdicts and lawyers.
6. DOJ court laptop.
