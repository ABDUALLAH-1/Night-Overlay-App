# NightOS — خريطة العقود وقرار معمارية الإنتاج

> **التاريخ:** 2026-12-10
> **النوع:** تشخيص مثبّت من الكود + قرار معماري + خطة المرحلة 1
> **الحالة:** لا تعديلات سلوكية في هذا المستند — كل الحالات مستخرجة من الملفات الفعلية

---

## 1. القرار في سطر واحد

**التطبيق يتحوّل إلى Single-Origin Shell:**

نافذة Tauri تفتح على سيرفر HTTP محلي رفيع (Rust/Axum) على `127.0.0.1`، والسيرفر ده:

1. يخدم ملفات الواجهة المبنية (`dist/` — واللي جواها الـ 5 iframes من `public/`).
2. يعمل **reverse proxy** لكل `/api/*` و`/health` و`/ready` وSSE إلى **الباك اند السحابي الواحد** (`https://nightrp.awtadlabs.com`) في الإنتاج، أو `http://127.0.0.1:20025` في التطوير.

**مفيش نسختين من منطق الباك اند. مفيش Node sidecar. مفيش base URL مبعتر في الفرونت.**

> **⚠️ شرط مسبق:** الباك اند لازم يبقى منشور وقابل للوصول على HTTPS. حالياً `nightrp.awtadlabs.com` **غير منشور** (قسم 2.5)، فـ Task 1.0 إلزامية قبل أي اختبار release.

---

## 2. ليه ده القرار الصح — الأدلة من الكود

### 2.1 الـ shims نفسها بتوثّق النية الأصلية

| الملف | النص الحرفي |
|---|---|
| `public/mdt/api-shim.js:9-11` | «NightOS serves the MDT from the same origin as the overlay under `/api/mdt/*`, and the signed session cookie is only sent to that origin.» |
| `public/police_hub/api-shim.js:4-7` | «the bundle calls `fetch('/api/<action>')` ... NightOS mounts it under `/api/police/*` next to the overlay, MDT and badge.» |

يعني التصميم الأصلي كان **same-origin** بشكل صريح، والكود الحالي فقد الخاصية دي في مرحلة الهجرة لـ Tauri.

### 2.2 كل الواجهة مبنية على مسارات نسبية

- **43 نداء `/api`** في `src/` كلهم نسبيون (`/api/...`)، مفيش base URL مركزي.
- `avatarApi.ts:64` بيستخدم `credentials: 'same-origin'` في كل الطلبات.
- **5 iframes** شغالة من `public/`: `phone`, `radio`, `mdt`, `dealership`, `death` — وكلها بتنادي `/api/...` من داخل الـ iframe نفسه.
- `public/*/api-shim.js` بتعيد كتابة المسارات مقابل `location.origin` — أي تغيير للأصل يكسّرها.

### 2.3 الإنتاج الحالي مكسور 100%

| المكوّن | الواقع |
|---|---|
| `vite.config.ts:14-20` | proxy لـ `/api` موجود في **dev فقط** |
| `src-tauri/src/server/mod.rs:18-31` | يخدم static + redirect لـ Discord فقط — **مفيش proxy لأي `/api`** |
| أصل النافذة في Tauri | `http://tauri.localhost` |
| النتيجة | `fetch('/api/...')` → `http://tauri.localhost/api/...` → فشل في كل نداء |

### 2.4 البدائل اللي اترفضت

| البديل | سبب الرفض |
|---|---|
| **Cloud-only + `VITE_API_BASE`** | يكسّر 5 iframes وكل الـ shims المبنية، ويحوّل 43 نداء إلى cross-origin، ويحتاج تعديل `public/` المبنية يدوياً + إعداد CORS + `SameSite=None` |
| **Node sidecar جوه التطبيق** | نسختان من نفس المنطق (drift مضمون)، حجم installer أكبر، يحتاج Mongo/Redis محليين، ويتناقض مع طبيعة اللعبة متعددة اللاعبين |
| **Local DB + Sync** | تعقيد هائل بلا داعي؛ مصدر الحقيقة لازم يبقى واحد |
| **Service Worker** | لا يعمل على بروتوكول Tauri المخصص |

### 2.5 حقيقة التشغيل السحابي (تم التحقق منها فعلياً)

| الفحص | النتيجة |
|---|---|
| `GET https://nightrp.awtadlabs.com/api/status` | ❌ يرجع صفحة استضافة «Awtad Host» — **ليس** الباك اند |
| `GET https://nightui.awtadlabs.com/` | ❌ `404` |

يعني `cors.js:10-11` و`gameStore.ts:133` بيفترضوا سحابة **غير منشورة**. أي قرار «سحابي فقط» لازم يسبقه نشر فعلي.

### 2.6 ليه مش Local Sidecar رغم إنه أسهل؟

التطبيق المحلي (Node sidecar) معناه إن `LIVEKIT_API_SECRET` و`ERLC_SERVER_KEY` هيتشحنوا على جهاز كل لاعب. أي حد يقدر يستخرجهم من الملفات ويولّد توكنات LiveKit لأي غرفة، أو ينفّذ أوامر على سيرفر ER:LC. **ده غير مقبول أمنياً**، وهو السبب الحاسم لاختيار السحابة رغم تكلفة النشر.

> **الخلاصة:** المعمارية الصح هي السحابة + proxy محلي. النشر مهمة مسبقة (Task 1.0)، مش خيار.

---

## 3. الشكل المعماري بعد المرحلة 1

```
┌─────────────────────────────────────────────────────────────┐
│  Tauri Window (main)                                        │
│  http://127.0.0.1:37373                                      │
│                                                             │
│   SPA (dist)          iframes (public/phone, radio, mdt...) │
│        │                          │                         │
│        └──────── fetch /api/* ────┘  (same-origin)          │
└──────────────────────────┬──────────────────────────────────┘
                           │
                  ┌────────▼─────────┐
                  │  Rust/Axum Proxy │  127.0.0.1:37373
                  │  static + /api   │
                  └────────┬─────────┘
                           │  HTTPS + Set-Cookie rewrite
                  ┌────────▼─────────────────────┐
                  │  Express Backend (single)    │
                  │  nightrp.awtadlabs.com       │
                  │  Mongo · Redis · LiveKit     │
                  │  ER:LC workers · SSE         │
                  └──────────────────────────────┘

Dev فقط:
  Vite :5173 ──proxy /api──► 127.0.0.1:20025
  النافذة تفتح على :5173 (HMR)
```

**نقاط حرجة في التصميم:**

- النافذة نفسها لازم تكون على أصل الـ proxy — مش `tauri://localhost` — عشان الكوكيز تبقى same-origin والـ iframes تشتغل.
- الـ proxy لازم يعيد كتابة `Set-Cookie`: يشيل `Domain` و`Secure` (عشان `http://127.0.0.1`)، ويضبط `Path=/`.
- الـ proxy لازم يمرّر SSE بدون buffering (`text/event-stream`)، لأن `/api/police/events` و`/api/mdt/events` بيعتمدوا عليه.
- الـ proxy مش بيمسك LiveKit: الاتصال `wss://...` مباشر من الـ webview.
- `invoke` من أصل `http://127.0.0.1` يعتبر **remote origin** في Tauri v2، فلازم capability فيها `remote.urls` (متأكد من `desktop-schema.json:56-120`).

---

## 4. خريطة العقود الكاملة

الرموز: ✅ متطابق · ⚠️ يعمل بشروط/خطر · 🟡 stub · ❌ مكسور أو غير موجود

### 4.1 Frontend → Backend

#### Auth

| النداء | المسار | الباك اند | الحالة |
|---|---|---|---|
| `authApi.checkDevice` | `GET /api/auth/check-device` | ✅ | ⚠️ الفرونت **لا يرسل `x-hwid`** (`authApi.ts:65`) → الباك يرجع `verified:false` دائماً (`auth.js:18`) |
| `authApi.startDiscord` | `GET /api/auth/discord/start` | ✅ | ✅ الشكل متطابق |
| `authApi.devDiscordLogin` | `POST /api/auth/discord/dev-login` | ✅ | ⚠️ مسار تطوير مفتوح بلا أي حماية |
| `authApi.verifyRoblox` | `POST /api/auth/roblox-verify` | ✅ | ⚠️ الفرونت عنده fallback يرجّع `success:true` محلياً (`authApi.ts:139-147`) |
| `authApi.fetchRobloxSkin` | `GET /api/auth/roblox-skin` | ✅ | ✅ |
| Discord OAuth | `GET /api/auth/discord/callback` | ✅ | ❌ الباك بيعتمد `window.opener.postMessage` — في Tauri الـ opener = `null` |
| — | `POST /api/auth/roblox-verify` (من `tauriApi.db.registerUser`) | ✅ | ⚠️ بيبعت `{robloxId, robloxUsername}` — يحتاج تحقق من العقد |

**خطر أمني فوري:** `auth.js:67` كان فيه **Discord client secret مكتوب hardcoded** كـ fallback.
تم إزالته من الكود في `feat/production-single-origin`، لكن السر القديم **اتكشف** ولازم يتغير فوراً من Discord Developer Portal
(القيمة نفسها محذوفة من هذا المستند عمداً).

#### Avatar Identity Lock

| النداء | المسار | الباك اند | الحالة |
|---|---|---|---|
| `getOAuthStatus` | `GET /api/avatar/oauth/status` | ✅ | ⚠️ بيرجع `connected:false` ثابت — مفيش OAuth حقيقي |
| `startOAuth` | `POST /api/avatar/oauth/start` | ✅ | ❌ الباك `{authUrl,state}` · الفرونت `{authorizationUrl,redirectUri,opened}` |
| `disconnectOAuth` | `POST /api/avatar/oauth/disconnect` | ✅ | ❌ الباك `{success}` · الفرونت `{status}` |
| `resolveUser` | `POST /api/avatar/resolve-user` | ✅ | ❌ الباك يقرأ `{query}` · الفرونت يبعت `{userId,username}` |
| `importAvatar` | `POST /api/avatar/import` | ✅ | ❌ ناقص `user` و`authMode` و`warnings` |
| `getProfile` | `GET /api/avatar/profile` | ✅ | ✅ |
| `getSummary` | `GET /api/avatar/summary` | ✅ | ⚠️ ممكن يرجع `summary:null` والفرونت متوقّع غير null |
| `createBaseline` | `POST /api/avatar/baseline` | ✅ | ❌ الباك يرجّع `{profile}` فقط · الفرونت متوقّع `{profile,summary}` |
| `updateBaseline` | `PUT /api/avatar/baseline` | ✅ | ❌ ناقص `summary` · `expectedRevision` مُهمل |
| `resetBaseline` | `DELETE /api/avatar/baseline` | ✅ | ❌ الباك يقرأ `citizenId` من **query** · الفرونت يبعته في **body** |
| `updatePolicy` | `PUT /api/avatar/policy` | ❌ | **404 — المسار غير موجود** |
| `verify` | `POST /api/avatar/verify` | ✅ | ❌ الباك يرجّع النتيجة في الـ root · الفرونت يقرأ `data.result` |
| `getAudit` | `GET /api/avatar/audit` | ✅ | ❌ الباك `{audits}` · الفرونت `{entries}` |
| `activateAvatarSession` | `POST /api/session` | 🟡 | ❌ **stub**: `avatar.js:348-350` بيردّ نفس الـ body — مفيش cookie، مفيش تحقق ملكية |
| `NightBadge` | `GET /api/avatar/image` | ❌ | **404 — المسار غير موجود** |
| — | `GET /api/avatar/oauth/callback` | ❌ | **غير موجود** |

**الخلاصة:** الـ Identity Lock مش «معطّل» بس — هو **قابل للتجاوز بالكامل**، لأن كل مسارات `/api/avatar/*` بدون أي auth، وأي عميل يقدر يعدّل baseline أي `citizenId`.

#### Characters & Player Data

| النداء | المسار | الباك اند | الحالة |
|---|---|---|---|
| `getCharacters` | `GET /api/player/:robloxId/characters` | ✅ | ⚠️ الباك بيحمي بـ `requireAuth` لكن **مش بيتأكد** إن `robloxId` يخص المستخدم |
| `createCharacter` | `POST /api/player/:robloxId/characters` | ✅ | ⚠️ نفس المشكلة |
| `deleteCharacter` | `DELETE /api/player/character/:citizenId` | ✅ | ⚠️ مفيش تحقق ملكية للـ citizenId |
| `updateCharacter` | `PUT /api/player/character/:citizenId` | ✅ | ⚠️ نفس المشكلة |
| `updateMoney` | `POST /api/player/character/:citizenId/money` | ✅ | ⚠️ نفس المشكلة — أي عميل يعدّل فلوس أي شخصية |
| `updateInventory` | `POST /api/player/character/:citizenId/inventory` | ✅ | ⚠️ نفس المشكلة |
| `addVehicle` | `POST /api/player/character/:citizenId/vehicle` | ❌ | **404** |
| `updateVehicleState` | `POST /api/player/vehicle/:plate/state` | ❌ | **404** |
| `updateCharacterPin` | — | ❌ | **غير موجود** (ممكن عبر PUT لكن غير موصول) |
| `transferItem` | — | ❌ | **غير موجود** |
| `getRegions` / `saveRegion` / `deleteRegion` | `/api/map/regions` | ❌ | **404** |
| `getInteractives` / `saveInteractive` / `deleteInteractive` | `/api/map/interactives` | ❌ | **404** |
| `getDevice` / `saveDevice` | — | ❌ | **غير موجود** |
| `resetDatabase` | — | ❌ | **غير موجود** |
| `getStatus` | — | 🟡 | `tauriApi.ts:196` بيرجّع `{connected:true}` ثابت |

#### Voice

| النداء | المسار | الباك اند | الحالة |
|---|---|---|---|
| `useVoiceEngine` | `POST /api/voice/token` | ✅ | ❌ لا يرسل `Authorization: Bearer` · الباك يرجع للهوية الافتراضية `2823312235` (`auth.js:172-174`) → أي حساب تاني ياخد `403 citizen_not_found` |

**ملاحظة:** شكل الرد متطابق (`{token,url}` من `livekitService.js:47-49`).

#### ER:LC / Police / Radio

| النداء | المسار | الباك اند | الحالة |
|---|---|---|---|
| `coordinateEngine` | `GET /api/erlc/player?robloxId=` | ✅ | ✅ |
| `NightPoliceHub` | `GET /api/police/config` | ✅ | ❌ بيانات وهمية in-memory (`police.js:83-90`) + **بدون auth** |
| `NightPoliceHub` | `GET /api/police/events` (SSE) | ✅ | ❌ `activeMe` **كائن واحد مشترك** لكل اللاعبين (`police.js:95-125`) |
| `NightPoliceHub` | `POST /api/police/:endpoint` | ✅ | ❌ **بدون auth** — أي حد يغيّر duty/callsign |
| iframe MDT | `/api/mdt/incidents,warrants,bolos` | ✅ | ✅ محمي بـ `requireAuth + requireCitizen + requirePolice` |
| iframe MDT | `POST /api/mdt/action` | ✅ | ❌ **بدون auth** (`mdt.js:69`) |
| iframe MDT | `GET /api/mdt/events` | ✅ | ❌ **بدون auth** (`mdt.js:121`) |
| iframe Radio/Phone | `/api/channels`, `/api/join` | ✅ | ⚠️ `optionalAuth` فقط |
| iframe Phone | `/api/phone/*` | ❌ | **غير موجود** في الباك اند |

### 4.2 Frontend → Tauri (10 commands + 4 events)

| العنصر | الحالة |
|---|---|
| `get_display_config` | ❌ Rust يرسل `snake_case` (`is_primary`, `scale_factor`) · الفرونت يقرأ `isPrimary`, `scaleFactor` |
| `set_widget_rects` | ⚠️ الفرونت يبعت CSS pixels · Rust يقارن physical pixels → DPI scaling يكسّر الـ hit-test |
| `set_game_mode` | ⚠️ محمّل بمعنى غلط: بينادى عليه من `setIgnoreMouseEvents` على كل `mousemove` |
| `get_game_session` | ✅ |
| `set_player_identity` | ✅ |
| `get_device_hwid` | ⚠️ بيرجّع `COMPUTERNAME` — مش HWID حقيقي |
| `take_camera_photo` | ✅ |
| `focus_window` / `exit_app` / `force_overlay` | ✅ |
| `updateKeybinds` | 🟡 no-op (`tauriApi.ts:146-148`) |
| `hideOverlay` / `showOverlay` / `close` / `setFocus` | ❌ `capabilities/default.json` فيه `core:default` فقط — لا تشمل `allow-hide/show/close/set-focus` |
| event `radio-ptt-state` | ⚠️ CapsLock و N فقط (`hook.rs:23`) — باقي اختصارات V/H/J مش موجودة |
| event `hotkey-toggle` | ❌ **لا يُطلق أبداً** من Rust |
| event `displays-changed` | ❌ **لا يُطلق أبداً** |
| event `game-session-update` | ⚠️ بينطلق لأي لعبة Roblox — مفيش فلترة Place ID (`watcher/mod.rs:49-85`) |

### 4.3 تعارضات داخلية في Tauri Native

| المشكلة | الملف | الأثر |
|---|---|---|
| `setIgnoreMouseEvents` → `set_game_mode` | `tauriApi.ts:75-77` + `commands/mod.rs:22-42` | كل `mousemove` بينادى `SetForegroundWindow` → سرقة focus + تصادم مع حلقة 30ms |
| مساران متوازيان للـ click-through | `useMouseClickThrough.ts` + `clickthrough.rs:42-108` | الاثنان بيغيّروا نفس الحالة → وميض وتجمّد |
| DPI | `useRegisterWidgetRect.ts:28-36` + `clickthrough.rs:69-95` | `GetCursorPos` physical · `getBoundingClientRect` logical → إحداثيات غلط |
| صلاحيات النافذة | `capabilities/default.json:6-9` | `hide/show/close/setFocus` مرفوضة |

---

## 5. الفجوات مرتبة بالخطورة

### P0 — يمنع التشغيل أو يخترق الأمان

1. **الإنتاج مش بيتصل بأي API** — أصل النافذة `tauri.localhost` ومفيش proxy.
2. **Discord client secret مكشوف** في `backend-standalone/src/routes/auth.js:67`.
3. **`x-nightos-client: desktop` بيمنح هوية `2823312235` لأي حد** (`middleware/auth.js:170-180`) — انتحال هوية كامل.
4. **`/api/session` stub + `/api/avatar/policy` مفقود** → Identity Lock قابل للتجاوز.
5. **`/api/avatar/*` و`/api/police/*` و`/api/mdt/action|events` بدون auth**.
6. **`set_game_mode` على كل `mousemove`** → سرقة focus وتصادم click-through.

### P1 — وظائف أساسية مكسورة

7. `checkDevice` لا يرسل `x-hwid`.
8. Voice token بلا Bearer → `403` لأي لاعب غير الحساب الافتراضي.
9. 13 عقد avatar مختلف الشكل (قسم 4.1).
10. 9 مسارات DB ناقصة (مركبات، خريطة، أجهزة، reset).
11. Discord OAuth callback بيعتمد `window.opener`.
12. `get_display_config` snake_case.
13. `capabilities` ناقصة.
14. اختصارات V/H/J و`hotkey-toggle` غير موجودة.

### P2 — جودة/بيانات

15. `NightPauseMenu` أرقام وهمية.
16. `police.js` ضباط وهميين.
17. `hotkey-toggle` و`displays-changed` لا يُطلقان.
18. Watcher بلا فلترة Place ID ولا اكتشاف خروج.
19. توثيق `PROJECT_DOCS.md`/`README.md` لسه Electron.

---

## 6. المرحلة 1 — مهام التنفيذ

> **النطاق:** إصلاح النقل والبناء فقط. **مش** هنلمس منطق الـ auth أو العقود هنا (دي المرحلة 2 و3).
> **النتيجة:** `.exe` بيشتغل، وكل `/api` بيوصل للباك اند، والـ iframes بتشتغل.

### Task 1.0 — نشر الباك اند (شرط مسبق)

- **الملفات:** `backend-standalone/Dockerfile`, `docker-compose.yml`, `.env.example`
- **التنفيذ:**
  - نشر `backend-standalone` على منصة HTTPS (Render / Fly.io / Railway / VPS + Caddy).
  - ضبط: `MONGO_URI` (Atlas)، `REDIS_URL` (Upstash)، `LIVEKIT_URL/API_KEY/API_SECRET`، `ERLC_SERVER_KEY`، `CORS_ORIGIN`.
  - تشغيل `GET /api/status` والتأكد إنه JSON وليس صفحة استضافة.
  - توثيق الـ URL النهائي في `.env.example` كـ `NIGHTOS_BACKEND_URL`.
- **القبول:** `curl https://<host>/api/status` يرجّع JSON فيه `status`/`database`، و`/health` يرجّع 200.
- **بديل مؤقت:** لو النشر مش متاح دلوقتي، كل اختبارات المرحلة 1 تتم ضد `http://127.0.0.1:20025` (وضع dev)، وبناء release يفضل **غير قابل للتوزيع** لحد ما يتم النشر.

### Task 1.1 — قرار التشغيل والمنافذ

- **الملفات:** `src-tauri/src/state.rs` (إضافة إعدادات)، `src-tauri/src/lib.rs`
- **التنفيذ:**
  - ثابت `PROXY_PORT = 37373` مع fallback `37374`.
  - قراءة `NIGHTOS_BACKEND_URL` من env وقت التشغيل، والافتراضي:
    - release: `https://nightrp.awtadlabs.com`
    - debug: `http://127.0.0.1:20025`
  - تسجيل القيمة في `AppState` للاستخدام في الـ proxy.
- **القبول:** `cargo check` ينجح، والقيمة تظهر في لوج البدء.

### Task 1.2 — بناء الـ Reverse Proxy (القلب)

- **الملف:** `src-tauri/src/server/mod.rs` (إعادة كتابة)
- **التنفيذ:**
  - `axum::Router`:
    - `GET /health` → `{"status":"ok","proxy":true}`
    - `any("/api/*path")` → proxy
    - `any("/health")`, `any("/ready")` → proxy (بدون تعارض مع `/health` المحلي — استخدم `/__nightos/health` للحالة المحلية)
    - `fallback` → static من `dist` مع SPA fallback لـ `index.html`
  - استخدام `reqwest::Client` مشترك في `AppState`.
  - تمرير: method, path+query, headers (ما عدا `host` و`connection` و`content-length`), body كامل.
  - إرجاع: status, headers (ما عدا hop-by-hop), body كـ stream (مهم لـ SSE).
  - `Set-Cookie` rewrite:
    - شيل `Domain=...`
    - شيل `Secure`
    - `SameSite=Lax` لو مش موجود
  - `X-Forwarded-For` / `X-Forwarded-Proto` للباك.
  - مهلة اتصال 30 ثانية، لكن **بدون** مهلة كلية للـ SSE.
- **القبول:** `curl http://127.0.0.1:37373/api/status` يرجّع JSON الباك اند، و`/api/police/events` يفتح stream بدون قطع.

### Task 1.3 — خدمة الأصول في الإنتاج

- **الملفات:** `src-tauri/Cargo.toml`, `src-tauri/src/server/mod.rs`, `src-tauri/tauri.conf.json`
- **التنفيذ (الخيار المختار):** تضمين `dist/` في الـ binary عبر `include_dir!` في وضع release فقط:
  ```rust
  #[cfg(not(debug_assertions))]
  static WEB: include_dir::Dir<'_> = include_dir::include_dir!("$CARGO_MANIFEST_DIR/../dist");
  ```
  - في debug: خدمة من القرص `../dist` (أو تعطيل الخدمة لأن dev بيستخدم Vite).
  - إضافة `include_dir = "0.7"` لـ `Cargo.toml`.
- **ملاحظة:** `dist/` بيحتوي تلقائياً على `public/` بعد `vite build`، فالـ 5 iframes هتتضمن.
- **القبول:** تشغيل `npm run build` ثم `cargo build --release` ينتج binary فيه الواجهة كاملة بدون ملفات خارجية.

### Task 1.4 — توجيه النافذة للأصل المحلي

- **الملفات:** `src-tauri/src/lib.rs`, `src-tauri/tauri.conf.json`
- **التنفيذ:**
  - في `setup`: ابدأ الـ proxy أولاً، خُد البورت الفعلي.
  - أنشئ النافذة برمجياً:
    ```rust
    WebviewWindowBuilder::new(app, "main", WebviewUrl::External(
        format!("http://127.0.0.1:{}", port).parse()?
    ))
    ```
    بنفس خصائص النافذة الحالية (transparent, decorations:false, alwaysOnTop, skipTaskbar, maximized).
  - في **debug**: استخدم `WebviewUrl::App("index.html".into())` أو `devUrl` للحفاظ على HMR، ولا توجّه للـ proxy.
- **القبول:** `npm run tauri dev` يفتح على Vite بـ HMR · `npm run tauri build` يفتح على الـ proxy.

### Task 1.5 — صلاحيات Tauri للأصل الخارجي

- **الملف:** `src-tauri/capabilities/default.json`
- **التنفيذ:**
  ```json
  {
    "identifier": "default",
    "windows": ["main"],
    "remote": { "urls": ["http://127.0.0.1:37373/*", "http://127.0.0.1:37374/*"] },
    "permissions": [
      "core:default",
      "core:event:default",
      "core:window:allow-hide",
      "core:window:allow-show",
      "core:window:allow-close",
      "core:window:allow-set-focus"
    ]
  }
  ```
- **القبول:** `invoke('get_device_hwid')` يشتغل من أصل `http://127.0.0.1:37373`، و`window.hide()/show()` لا يرميان permission error.

### Task 1.6 — إعدادات الـ build

- **الملفات:** `package.json`, `src-tauri/tauri.conf.json`, `.env.example`
- **التنفيذ:**
  - إضافة `NIGHTOS_BACKEND_URL` إلى `.env.example` (بدون أسرار).
  - التأكد إن `beforeBuildCommand` = `npm run build` (موجود).
  - توثيق إن `frontendDist` يبقى `../dist` رغم أن النافذة مش هتستخدمه في release (مطلوب لـ `tauri build`).
- **القبول:** `npm run tauri build` ينجح من نضيف.

### Task 1.7 — تحقق شامل

- **الاختبارات:**
  1. `npm run lint` → 0 errors.
  2. `npm run build` → 0 errors.
  3. `cargo check` → 0 errors.
  4. تشغيل `.exe`:
     - `GET /api/status` يرجّع 200.
     - فتح `NightPhone` iframe → `/api/phone/*` (أو ما يعادلها) يوصل.
     - `NightPoliceHub` SSE يفتح بدون قطع.
     - `NightMDT` iframe يعرض بيانات من `/api/mdt/*`.
- **القبول:** كل ما سبق يشتغل من `.exe` **بدون** تشغيل `start-dev.bat` أو Vite.

---

## 7. Definition of Done للمرحلة 1

- [ ] Task 1.0 مكتملة — `GET https://<host>/api/status` يرجّع JSON من الباك اند.
- [ ] `npm run lint` = 0 errors (التحذيرات الحالية مقبولة مؤقتاً).
- [ ] `npm run build` = 0 errors.
- [ ] `cargo check` = 0 errors.
- [ ] `npm run tauri build` ينتج installer.
- [ ] تشغيل الـ installer على جهاز نظيف → التطبيق يفتح ويعرض الواجهة.
- [ ] كل نداءات `/api/*` في `src/` (43) توصل للباك اند بدون تعديل أي ملف في `src/`.
- [ ] الـ 5 iframes تفتح وبياناتها توصل.
- [ ] SSE (`/api/police/events`, `/api/mdt/events`) يشتغل.
- [ ] `invoke` يشتغل من أصل `127.0.0.1` (كل الـ 10 commands).
- [ ] لا تغيير في `backend-standalone` في هذه المرحلة.

---

## 8. قرارات مؤجلة للمراحل التالية

| المرحلة | المحتوى | يعتمد على |
|---|---|---|
| **2 — Identity & Auth** | إزالة سر Discord · إصلاح `checkDevice` · `/api/session` بكوكي موقّع · إزالة `x-nightos-client` · ربط Voice بـ Bearer | Phase 1 (الكوكيز same-origin) |
| **3 — Contract Alignment** | الـ 13 عقد avatar · 9 مسارات DB · `/api/map/*` · `/api/avatar/image` · `/api/avatar/policy` | Phase 1 + 2 |
| **4 — Native Overlay** | فصل click-through عن `set_game_mode` · DPI · camelCase · اختصارات V/H/J · Place ID filter | مستقل |
| **5 — UI Data** | `NightPauseMenu` · `police.js` · توثيق README/PROJECT_DOCS · تنظيف `resources/` | Phase 2 + 3 |

---

## 9. مخاطر المرحلة 1 وخطة التعامل

| الخطر | الاحتمال | التعامل |
|---|---|---|
| `invoke` مرفوض من أصل `127.0.0.1` رغم `remote.urls` | متوسط | اختبار مبكر في Task 1.5؛ لو فشل: تثبيت بورت واحد + URLPattern أدق، أو استخدام `localhost` بدل `127.0.0.1` |
| تعارض بورت 37373 | منخفض | fallback 37374 + رسالة خطأ واضحة |
| `include_dir` يفشل لو `dist` غير موجود | متوسط | gate على `not(debug_assertions)` + التأكد من `beforeBuildCommand` |
| SSE يتقطع بسبب buffering | متوسط | `reqwest::Response::bytes_stream()` → `Body::from_stream` بدون تجميع |
| كوكيز الباك اند مرفوضة محلياً | متوسط | rewrites في Task 1.2 + اختبار `/api/session` في Task 1.7 |
| الباك اند السحابي غير منشور فعلاً | **مؤكد** | Task 1.0 إلزامية قبل أي release؛ اختبار المرحلة 1 محلياً على `127.0.0.1:20025` |

---

## 10. ملحق — أرقام مؤكدة

| القياس | القيمة |
|---|---|
| Backend routes | 48 |
| Frontend `/api` calls | 43 |
| Tauri `invoke` calls | 15 (10 أوامر فريدة) |
| Rust commands | 10 |
| iframes | 5 |
| Avatar contract mismatches | 13 |
| Missing backend routes | 9+ |

---

## 11. حالة التنفيذ الفعلية (2026-12-11)

### تم

- Task 1.1 → 1.6 مكتملة (السيرفر، النافذة، الصلاحيات، SSE، الأصول، الاختبارات).
- اختبار proxy حقيقي: `node scripts/proxy-smoke.mjs` — كل الحالات ناجحة.
- اختبار حي للتطبيق المبني (`--headless-shell`) ضد الباك اند الحقيقي:
  - health + static + SPA + phone iframe.
  - `check-device` يصدر توكن جهاز عبر `x-hwid` المحقون.
  - مسار characters محمي يقبل التوكن.
  - MDT action + SSE يعملان بكوكي `HttpOnly` نفسه.
- Phase 2 (جزئي): توكن جهاز بدل `x-nightos-client` المهدرج، تدوير توكن،
  انتهاء 180 يوم، حماية MDT، تعطيل dev-login في الإنتاج، إزالة الجلسات الوهمية
  من الفرونت، وإزالة MongoDB من كود Rust.
- Phase 4 (جزئي): click-through/DPI، فصل focus، Place ID filter، reset watcher.

### متبقٍ / محجوب

- Task 1.0 (نشر الباك اند) — محجوب على استضافة + أسرار.
- تدوير Discord client secret — إجراء يدوي من المالك.
- Discord OAuth داخل Tauri (deep link أو كود لصق) — يحتاج redirect URI جديد.
- التحقق من ملكية Roblox — يحتاج Roblox OAuth.
- Phase 3 (عقود avatar/DB) — لم تبدأ.
- release/installer — قيد البناء في بيئة GNU (انظر `docs/PRODUCTION-READINESS.md`).
| Backend files with no auth | 4 (`avatar`, `police`, `mdt.action`, `mdt.events`) |
