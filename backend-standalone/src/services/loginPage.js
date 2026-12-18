// ============================================================
// Night Town API - The sign-in page (Arabic + English, no script)
// Every value from a provider or the database is escaped before it is shown.
// ============================================================

const { STEP_ERRORS } = require('./loginFlow');

const CSP = "default-src 'none'; style-src 'unsafe-inline'; img-src https:; form-action 'none'; frame-ancestors 'none'; base-uri 'none'";

function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[ch]);
}

const STYLE = `
  body{margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center;background:#090b10;color:#f4f4f5;font-family:"Segoe UI",Tahoma,sans-serif}
  main{width:min(460px,92vw);background:#11141c;border:1px solid #ffffff1a;border-radius:18px;padding:28px}
  h1{margin:0 0 4px;font-size:20px}.sub{margin:0 0 20px;color:#a1a1aa;font-size:13px}
  .step{display:flex;align-items:center;gap:12px;padding:14px;border:1px solid #ffffff14;border-radius:12px;margin-bottom:10px}
  .n{width:28px;height:28px;border-radius:50%;display:flex;align-items:center;justify-content:center;background:#ffffff14;font-weight:700}
  .done .n{background:#16a34a}.who{color:#a1a1aa;font-size:12px}.grow{flex:1}
  a.btn{padding:9px 14px;border-radius:10px;color:#fff;text-decoration:none;font-weight:600;font-size:14px}
  .discord{background:#5865f2}.roblox{background:#e11d48}
  .msg{padding:12px;border-radius:10px;margin:14px 0 0;font-size:14px;line-height:1.5}
  .err{background:#7f1d1d55;border:1px solid #ef444466}.ok{background:#14532d55;border:1px solid #22c55e66}
  [dir=rtl]{text-align:right}`;

function page(title, body) {
  return `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="referrer" content="no-referrer"><title>${escapeHtml(title)}</title><style>${STYLE}</style></head>
<body><main>${body}</main></body></html>`;
}

function message(kind, en, ar) {
  return `<div class="msg ${kind}"><div>${escapeHtml(en)}</div><div dir="rtl">${escapeHtml(ar)}</div></div>`;
}

function step(number, provider, label, request) {
  const identity = request[provider]?.identity;
  const who = identity
    ? `<div class="who">${escapeHtml(provider === 'roblox' ? identity.displayName : identity.globalName || identity.username)} · @${escapeHtml(identity.username)}</div>`
    : '';
  const action =
    request.status === 'pending' && !identity
      ? `<a class="btn ${provider}" href="/api/auth/${provider}/start?login=${encodeURIComponent(request.loginId)}">${escapeHtml(label)}</a>`
      : identity
        ? '<span>✓</span>'
        : '';
  return `<div class="step${identity ? ' done' : ''}"><div class="n">${number}</div><div class="grow"><div>${escapeHtml(label)}</div>${who}</div>${action}</div>`;
}

/** The page for a live request. */
function renderLoginPage(request) {
  let status = '';
  if (request.status === 'error' && request.error) {
    status = message('err', request.error.message, request.error.messageAr);
  } else if (request.status === 'complete' || request.status === 'collected') {
    status = message('ok', 'Done. Go back to NightOS; you can close this page.', 'تم. ارجع إلى NightOS، يمكنك إغلاق هذه الصفحة.');
  } else if (STEP_ERRORS[request.lastError]) {
    status = message('err', STEP_ERRORS[request.lastError].en, STEP_ERRORS[request.lastError].ar);
  }

  return page(
    'NightOS sign-in',
    `<h1>NightOS sign-in · تسجيل الدخول</h1>
<p class="sub">Both steps are required. · الخطوتان مطلوبتان.</p>
${step(1, 'discord', 'Sign in with Discord', request)}
${step(2, 'roblox', 'Sign in with Roblox', request)}
${status}`
  );
}

/** Shown when the link is unknown, used or older than 10 minutes. */
function renderInvalidPage() {
  return page(
    'NightOS sign-in',
    `<h1>NightOS sign-in · تسجيل الدخول</h1>${message(
      'err',
      'This sign-in link is invalid or has expired. Start again from NightOS.',
      'رابط تسجيل الدخول غير صالح أو انتهت صلاحيته. ابدأ من جديد من NightOS.'
    )}`
  );
}

module.exports = { CSP, escapeHtml, renderLoginPage, renderInvalidPage };
