# NightOS — جاهزية الإنتاج

آخر تحديث: 2026-12-11

## 1) المعمارية المعتمدة

**Single-Origin Shell**: نافذة Tauri تفتح على سيرفر محلي Rust/Axum على
`http://127.0.0.1:37373` (والبديل `37374`). السيرفر:

- يخدم واجهة React المبنية من `dist` (مدمجة داخل الـ exe في release).
- يعمل reverse proxy لكل `/api/*` و`/health` و`/ready` إلى الباك اند السحابي.
- يمرر SSE بدون buffering، ويعيد كتابة `Set-Cookie` و`Location` لتوافق
  أصل `127.0.0.1`.
- يمنع DNS rebinding بالتحقق من `Host`، ويمنع الطلبات cross-origin.
- يحقن `x-hwid` المشتق من Windows MachineGuid داخل كل طلب `/api/*`.

السبب: كل الـ iframes (MDT / Police Hub / Phone / Radio / Vehicle Shop) ونداءات
`/api` النسبية تعمل على أصل واحد، فلا تحتاج CORS ولا تتعامل مع كوكيز سحابية
مرفوضة.

## 2) ما تم إنجازه والتحقق منه

- بناء الفرونت (`tsc` + Vite) ناجح، وlint بدون أخطاء.
- `cargo check` لنسخة GNU ناجح.
- اختبارات الـ proxy: تمرير GET/POST/query/body، رفض cross-origin، إعادة كتابة
  الكوكيز، SSE بدون buffering، الأصول المدمجة، SPA fallback.
- مصادقة الأجهزة:
  - الباك اند يصدر `nightos_dt_...` عشوائي 256-bit ويخزن SHA-256 فقط.
  - التوكن يُعاد تدويره عند كل `check-device`، وينتهي بعد 180 يوم.
  - الكوكيز `HttpOnly` + `SameSite=Lax`، والـ proxy يشيل `Secure`/`Domain`.
  - مسارات MDT الحساسة (`/api/mdt/action`, `/api/mdt/events`) أصبحت تتطلب مصادقة.
  - تم اختبار التدفق كاملاً على MongoDB حقيقية في وضعي development وproduction.
- تسجيل خروج حقيقي: `POST /api/auth/logout` يحذف ربط الجهاز ويلغي التوكن،
  والتطبيق يمسح الجلسة المحلية ويعود لشاشة الدخول.
- فصل مجموعة `auth_devices` عن مجموعة `devices` الخاصة بهواتف اللاعبين داخل
  اللعبة (كانتا مختلطتين في نفس المجموعة).
- إزالة هوية Roblox الوهمية الافتراضية من واجهة التطبيق، وأصبح التحقق من
  الجلسة المحفوظة يتم عبر الخادم أولاً عند كل تشغيل.
- إزالة Discord client secret المكتوب في الكود (السر القديم لازم يتغير يدوياً).
- تعطيل `dev-login` في الإنتاج.
- إزالة اعتماد MongoDB من كود Rust (كان غير مستخدم ويهدد المعمارية).
- إصلاح click-through مع DPI، وعدم سرقة focus عند تفعيل وضع اللعب.
- إصلاح watcher: لا يفعّل الـ overlay إلا على Place IDs المستهدفة، ويصفّر الحالة
  عند تغيّر جلسة Roblox أو الخروج.

## 3) متطلبات خارجية لا يمكن إنجازها من داخل الكود

### أ) استضافة الباك اند

الباك اند (`backend-standalone`) يعمل على سيرفر Awtad "NightUi"
(`https://nightui.awtadlabs.com`، Plan 1: 50% CPU، 200 MB RAM، 1 GB disk، أمر
التشغيل `node .`، المنفذ 20025، Node.js >= 20.19). نسخ الـ release من التطبيق
تستخدمه افتراضياً. `nightrp.awtadlabs.com` سيرفر آخر (البوت والموقع).

### ب) متغيرات البيئة على السيرفر

```
NODE_ENV=production
PORT=20025
MONGODB_URI=mongodb+srv://...
MONGODB_DB=night_town_rp
REDIS_URL=redis://...            # اختياري لكن مُفضّل
LIVEKIT_URL=wss://...
LIVEKIT_API_KEY=...
LIVEKIT_API_SECRET=...
ERLC_SERVER_KEY=...
DISCORD_CLIENT_ID=...
DISCORD_CLIENT_SECRET=...        # جديد بعد تدوير القديم
DISCORD_REDIRECT_URI=https://nightui.awtadlabs.com/api/auth/discord/callback
```

### ج) تدوير Discord client secret

السر القديم `VFRh...` (محذوف من الكود عمداً) ظهر في git history وفي النسخ
المضغوطة. لازم يتم **Regenerate** من Discord Developer Portal، ثم وضع الجديد
في بيئة السيرفر فقط. لا يوضع في `.env` داخل المشروع ولا في أي installer.

### د) Discord OAuth في تطبيق سطح المكتب

تدفق Discord الحالي يعتمد `window.opener.postMessage`، وهذا لا يعمل داخل Tauri
لأن المتصفح الخارجي لا يملك opener للنافذة. الحل الإنتاجي يحتاج أحد الخيارين:

1. **Deep link**: الباك اند بعد نجاح Discord يعيد التوجيه إلى
   `nightos://auth?code=...`، والتطبيق يستبدل الكود بتوكن جهاز
   (`POST /api/auth/device/register`). يتطلب تسجيل scheme في NSIS وإضافة
   `tauri-plugin-deep-link`.
2. **رمز لصق يدوي**: صفحة الكولباك تعرض كوداً قصير العمر، والمستخدم يلصقه في
   شاشة الدخول.

كما أن `roblox-verify` الحالي يتحقق من وجود اسم المستخدم فقط ولا يثبت ملكيته.
التحقق الحقيقي يحتاج Roblox OAuth (client id/secret + redirect URI) أو ربط
Roblox عبر Discord bot/تحقق خارجي.

### هـ) إعداد Discord Developer Portal

- Redirect URI يجب أن يطابق `DISCORD_REDIRECT_URI` حرفياً.
- OAuth2 scopes: `identify`.

## 4) خطوات النشر المقترحة

1. نشر الباك اند + Mongo + Redis، والتأكد من `GET /api/status` يرجع 200.
2. ضبط كل متغيرات البيئة أعلاه، وتدوير Discord secret.
3. اختبار: `GET /api/auth/check-device` مع `x-hwid`، ثم `POST /api/mdt/action`
   بكوكي الجهاز.
4. بناء الـ installer:
   ```powershell
   npm.cmd run build
   npm.cmd run tauri build
   ```
   (في بيئة هذا المشروع استخدم `cargo +stable-x86_64-pc-windows-gnu build`
   عبر junction بدون مسافات في المسار بسبب مشكلة `windres` مع المسافات.)
5. تثبيت NSIS installer على جهاز نظيف، والتأكد من:
   - فتح النافذة على `http://127.0.0.1:37373`.
   - `GET /__nightos/health` يرجع `proxy: true`.
   - تسجيل الدخول يصدر توكن جهاز، و`/api/player/.../characters` يرجع 200.
   - MDT يفتح ويستقبل SSE.
6. تسجيل scheme `nightos://` (بعد تنفيذ deep-link).

## 5) ملاحظات أمنية متبقية

- لا توجد إدارة جلسات متعددة الأجهزة؛ كل `check-device` يدوّر التوكن ويُبطل
  نسخة سابقة. إذا شُغّل التطبيق مرتين في نفس الوقت ستتعارض النسختان.
- التحقق من Roblox غير مثبت الملكية (انظر 3-د)، و`roblox-verify` لا يتحقق من
  هوية Discord على الخادم. لا تنشر مسار الدخول هذا للإنتاج قبل إضافة تحقق
  خادمي حقيقي (Discord session + Roblox proof).
- CORS يسمح بأي `localhost`/`127.0.0.1`؛ مقبول لأن الـ proxy يمنع cross-origin،
  لكن يمكن تضييقه أكثر لاحقاً.
- يجب تفعيل rate limiting على `/api/auth/*` (موجود `publicLimiter`) ومراقبة
  محاولات إصدار التوكن.
- تغيّرت بصمة الجهاز إلى hash ثابت من Windows MachineGuid + اسم المستخدم بدل
  `COMPUTERNAME` الخام. الأجهزة القديمة المربوطة ستطلب تسجيل دخول مرة واحدة
  لإعادة الربط.

## 6) أوامر التحقق السريعة

```powershell
npm.cmd run lint
npm.cmd run build
npm.cmd run test:avatar
npm.cmd run test:proxy
node scripts/backend-auth-test.mjs http://127.0.0.1:20025
```
