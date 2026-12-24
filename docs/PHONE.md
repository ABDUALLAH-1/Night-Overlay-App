# Phone design

Agreed with the owner on 24 Dec 2026 (Cairo). Terms are in [CONTEXT.md](../CONTEXT.md). Each build part starts only when the owner approves it. Parts 1 to 6 (everything outside "The other apps") are merged; the other apps are not built.

## The phone
- Each phone has its own SIM and number. Number and data follow the phone, and the holder can use it ([ADR 0001](adr/0001-phone-number-follows-the-device.md)). Today the server follows the character, so this changes.
- A passcode protects a taken phone. The bank, billing and garage apps show the holder's own character, so a taken phone never reaches its owner's money.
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

## The other apps

Agreed on 24 Dec 2026. Built in this order:

1. Map, Calendar, Weazel News, CityWarn.
2. Companies, CityMarkt, LocalPages, CrewLink.
3. Picstagram, Feather, DarkChat, Mail.

- **Accounts** (Mail, social apps, DarkChat): a username and password, one per character in each app. The app stays signed in on the phone, so whoever holds it sees the account, and the account can be used from another phone. The character who made it can change a forgotten password from any phone they hold.
- **DarkChat:** anonymous to players; the database records who it is.
- **CityWarn:** police command and staff publish. **Weazel News:** reporters, with the news permissions they already have.
- **Companies:** Police, Sheriff, EMS, DOT, Bank, La Mesa and lawyers. Each job's manager edits its page. A service request goes to the members on duty and waits when there are none.
- **CityMarkt and LocalPages:** adverts only, free, removed after 7 days. Buyers call or message; money goes by bank transfer and items by Give.
- **Moderation:** staff remove posts that players report. No verification badge for now.
- **CrewLink:** any player makes a group and adds others by invite or code; members see each other's ER:LC location.
- **Map:** markers show on the phone map only (the ER:LC API offers no way to set a waypoint in game).
- **Pictures** in these apps share the media space and its 30-day rule with messages.
