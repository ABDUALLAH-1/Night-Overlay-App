# Phone design

Agreed with the owner on 24 Dec 2026 (Cairo). Terms are in [CONTEXT.md](../CONTEXT.md). Nothing here is built yet; each part starts only when the owner approves it.

## The phone
- Each phone has its own SIM and number. Number and data follow the phone, and the holder can use it ([ADR 0001](adr/0001-phone-number-follows-the-device.md)). Today the server follows the character, so this changes.
- A passcode protects a taken phone. A bank transfer from the phone also needs the bank PIN.
- A character can hold more than one phone; F1 opens the one last chosen from the inventory.
- **Give:** any item that is not job-issued can be given to a nearby player chosen by ID. Jailed or dead players cannot give or receive.
- Police confiscation: not built for now.
- Jailed or dead characters cannot use a phone.

## Calls and messages
- An incoming call shows a banner with a ringtone; Alt + click answers or declines. An unreachable number is unavailable and gets a missed call.
- Messages: text, emoji, photos and voice notes, compressed as small as possible. No video. GIFs later (needs an outside service and a key from the owner).
- When media space fills up, photos and voice notes older than 30 days are removed.
- Stored in the database only. The owner gets a way to read them later.
- 911 from the phone reaches the MDT and dispatch.

## Apps
- All apps, except that these say "not available yet": House, Health, Crypto, Music, FlipTok, SkyRide.
- Game data comes from the ER:LC API; invent nothing. The API has no weather value, so weather and time are read from the last `:weather` / `:time` command in the command logs, and show as unknown when there is none.
- Garage: no valet and no fee (the API offers no way to spawn a car). Show the character's cars and which are spawned.
- The phone UI stays in English.
