# Vendored front-end apps in `public/`

These folders are prebuilt pages copied into the project, not built from `src/`.
The overlay loads some of them in iframes from the same local origin
(`http://127.0.0.1:37373/<folder>/index.html`). Origin and framework below are
inferred from the files themselves; none of the folders ships a license file.

| Folder | What it is | Loaded by (today) | Framework / origin (inferred) | Version | License |
|---|---|---|---|---|---|
| `phone/` | NightPhone smartphone UI (banking, garage, calls, SMS, camera) | iframe in `src/components/systems/NightPhone.tsx` | Vite build of a Vue 3 + Pinia app (`assets/sky-*` chunks) | unknown | unknown — verify |
| `radio/` | NightRadio walkie-talkie UI | iframe in `src/components/systems/NightRadio.tsx` | Vite build of a React 19.2.7 app; `radio-bridge.js` connects it to LiveKit via `../vendor/livekit-client.umd.js` | unknown | unknown — verify |
| `mdt/` | NightMDT police terminal | iframe in `src/components/systems/NightMDT.tsx` | Vite build of a Svelte app styled with Tailwind CSS v4.1.11; `api-shim.js` adapts its API calls | unknown | unknown — verify |
| `vehicleshop/` | NightDealership vehicle showroom | iframe in `src/components/systems/NightDealership.tsx` | jQuery page (FiveM-style vehicle shop). `data.js` now lists ER:LC civilian cars and prices from erlc.one; pictures are not in the repo and are asked from `/api/vehicle-images/<model>.png`. | unknown | unknown — verify |
| `deathscreen/` | NightDeath incapacitation screen | iframe in `src/components/hud/NightDeath.tsx` | Vite build of a Vue 3 app plus `bridge.js`, `avatar.js` and `api-shim.js` glue | unknown | unknown — verify |
| `police_badge/img/` | Badge and placeholder images | `src/components/systems/badge.css` and `NightBadge.tsx` | Image assets left from the removed police badge page | unknown | unknown — verify |
| `atm/` | ATM images and sounds | `src/components/systems/NightATM.tsx` and `atm.css` (the original page, its jQuery/Materialize copies and unused files were removed) | Assets from a plain HTML ATM page; an `assets/okok` folder suggests an okokBanking-style origin | unknown | unknown — verify |
| `loading/` | Loading screen assets (video, music, icons, `config.js`, `js/app.js`) | assets preloaded by `src/screens/NightLoadingScreen.tsx` | Plain HTML/CSS/JS | unknown | unknown — verify |

## Shared third-party files

| File | What it is | Version | License |
|---|---|---|---|
| `vendor/jquery-3.6.0.min.js` | jQuery for `vehicleshop/`; taken from the npm tarball `jquery@3.6.0` (`package/dist/jquery.min.js`), SHA-256 `/xUj+3OJU5yExlq6GSYGSHk7tPXikynS7ogEvDej/m4=` (base64), the same hash as the code.jquery.com SRI it replaced | 3.6.0 | MIT (jQuery) |
| `vendor/livekit-client.umd.js` | LiveKit client UMD bundle used by `radio/radio-bridge.js` | probably 2.23.0 (the root `package.json` uses `livekit-client` ^2.23.0) | Apache-2.0 (LiveKit) — verify against the bundle's origin |

**Local patches to `phone/`:** the Crypto, Health, Music, FlipTok, House and SkyRide entries in `assets/sky-index-*.js` load `assets/sky-not-available.js` instead of their own screens. The Weather entry loads `assets/sky-weather-now.js` (the last weather and time set in the game; ER:LC has no forecast). The message bubble in `assets/sky-MessagesApp-*.js` also draws `blob:` pictures, not only `https://` ones. The bridge in `sky-index-*.js` sends a plain copy when the app passes a Vue object (and reports a failure instead of a success when it cannot send), the Calendar no longer asks for a Night Cloud account, and a CityWarn radius alert needs its coordinates. `assets/sky-CompaniesApp-*.js` no longer draws what the server does not keep: the district, accept-requests, current-location, announcement-expiry and per-service switches, the revision line and the route button. It also lists the job's open requests on the Work page, lets the manager set the company number, and sends a request without a service. `assets/sky-CrewLinkApp-*.js` asks for no account (only a profile name and photo, with `noSignIn` in `sky-AppProfileAuth-*.js`) and has no sign-out, group colours, overhead labels, member-ping switches, ping expiry or route buttons. `assets/sky-LocalPagesApp-*.js` asks for no account and has no saved posts or districts. `assets/sky-CityMarktApp-*.js` asks for no account and has no inbox, offers, favourites, blocking or sold states; "Contact seller" sends a text message to the advert's number. CityMarkt, local pages and CrewLink have no sign-out and show no email; a shared advert's post fields cannot be edited. Mail in `assets/sky-index-*.js` keeps its own sign-in (`mail:session`) instead of the Night Cloud account. `assets/sky-PicstagramApp-*.js` does not show who sent a report (the server keeps that to itself). `assets/sky-FeatherApp-*.js` signs in with a username and password (`assets/sky-AppProfileAuth-*.js` shows no email row without a label, and signing out of Feather tells the server). DarkChat (part 7c): its own username and password form (AppProfileAuth, whose photo row now hides when no camera label is given; the index bundle's preload list and `sky-DarkChatApp` CSS carry what the form needs); no Night Cloud gate, GIF, video, reactions, sharing, delete message, contacts, chat settings, clear chat, notification privacy, invite QR or delete profile; block and unblock are two buttons; sign out leaves only DarkChat; it reloads on the server's push; DarkChat strings reworded to match. Camera has no lock-view pill (nothing drives it); following in Picstagram reloads the home feed. Reapply these if the bundle is ever replaced.

**Local patch to `deathscreen/`:** the emergency button in `assets/index-*.js` becomes clickable again a minute after a click, so a report that failed can be sent again.

Other static folders (`fonts/`, `zones/`, icons) are assets, not apps.
