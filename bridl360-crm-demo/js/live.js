/* Live mode: the CRM running on the real API. Reuses the demo's look and helpers
   (util.js, data.js, pages.js, modals.js); every lead, call and note comes from the server.
   live-appts.js (calendar) and live-notify.js (alerts) plug in through window.LIVE and EXT. */
{
/** Hooks filled in by live-appts.js and live-notify.js. */
const EXT = {};
/* ---------- Reference data ---------- */
const SRC = {
  website: 'Website enquiry', site_visit_form: 'Site-visit form', whatsapp: 'WhatsApp', instagram: 'Instagram', facebook: 'Facebook',
  meta_lead_ads: 'Meta lead ads', google_ads: 'Google Ads', '99acres': '99acres', magicbricks: 'MagicBricks', housing: 'Housing.com',
  webhook: 'Webhook', csv_import: 'CSV import', manual: 'Manual entry', walk_in: 'Walk-in',
};
const srcLabel = k => SRC[k] || k;
const OUT = {
  interested: ['Picked up', 'Interested', 'k-pick', 'phone', 'b-green'], not_picked: ['Not picked', '', 'k-miss', 'phoneOff', 'b-red'],
  call_later: ['Call later', '', 'k-later', 'clock', 'b-amber'], busy: ['Busy', '', 'k-later', 'clock', 'b-amber'],
  not_interested: ['Not interested', '', 'k-no', 'x', 'b-gray'], wrong_number: ['Wrong number', '', 'k-no', 'alert', 'b-gray'],
};
const outBadge = o => o && OUT[o] ? `<span class="b ${OUT[o][4]}">${OUT[o][0]}</span>` : '<span class="b b-gray">Not contacted</span>';
const ROLE = { admin: 'Admin', manager: 'Sales Manager', sales: 'Sales Executive' };
const NAV = [
  ['dashboard', 'Dashboard', 'home'], ['leads', 'All Leads', 'users'], ['followups', 'Follow-ups', 'repeat'], ['calendar', 'Calendar', 'cal'],
  ['properties', 'Properties', 'building'], ['team', 'Sales Team', 'team'], ['requests', 'Requests', 'mail', 'admin'], ['channels', 'Lead Channels', 'globe', 'admin'], ['settings', 'Settings', 'sliders'],
];
const LOGO = `<svg viewBox="0 0 24 24" fill="none" aria-hidden="true"><rect x="2" y="2" width="20" height="20" rx="5" stroke="currentColor" stroke-width="1.75"/><circle cx="12" cy="12" r="4.5" stroke="var(--brand)" stroke-width="1.75"/><path d="M12 2V5.5M12 18.5V22M2 12H5.5M18.5 12H22" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/></svg>`;

/* Small view helpers (the offline demo keeps its own copies in pages.js, which needs the demo's data store). */
const badge = (map, k) => map[k] ? `<span class="b ${map[k].cls}">${esc(map[k].label)}</span>` : '';
const ph = (title, sub, act = '') => `<div class="ph"><div><h1>${title}</h1>${sub ? `<p class="sub">${sub}</p>` : ''}</div>${act ? `<div class="ph-act">${act}</div>` : ''}</div>`;
const opts = (list, val, blank) => (blank ? `<option value="">${esc(blank)}</option>` : '') + list.map(o => { const [v, l] = Array.isArray(o) ? o : [o, o]; return `<option value="${esc(v)}" ${String(v) === String(val) ? 'selected' : ''}>${esc(l)}</option>`; }).join('');
const empty = (icon, text) => `<div class="empty">${ic(icon)}<p>${text}</p></div>`;
function funnelSvg() {
  const C = ['#3b82f6', '#fbbf24', '#22c55e', '#8b5cf6'], W = [240, 180, 124, 72];
  let y = 6, s = '';
  W.forEach((w, i) => { const nw = i < 3 ? W[i + 1] : 40; const x1 = (260 - w) / 2, x2 = (260 - nw) / 2; s += `<path d="M${x1} ${y} H${x1 + w} L${x2 + nw} ${y + 44} H${x2} Z" fill="${C[i]}" stroke="${C[i]}" stroke-width="6" stroke-linejoin="round"/>`; y += 54; });
  return `<svg viewBox="0 0 260 222" role="img" aria-label="Sales pipeline funnel">${s}</svg>`;
}

/* ---------- State ---------- */
const LV = {
  me: null, users: [], props: [], route: null, param: null, seq: 0,
  leads: { chip: 'all', q: '', propertyId: '', assignedTo: '', source: '', range: '', sort: 'newest', fopen: false, cursors: [null], page: 0 },
  ld: null, fu: { who: '' }, popFor: null,
};
const isMgr = () => LV.me && LV.me.role !== 'sales';
const ms = d => (d ? new Date(d).getTime() : null);
const fmtPh = p => (p && /^\+91\d{10}$/.test(p) ? `+91 ${p.slice(3, 8)} ${p.slice(8)}` : p || '—');
const userName = id => LV.users.find(u => u.id === id)?.name || (id ? 'Unknown user' : 'Unassigned');
const propOf = id => LV.props.find(p => p.id === id);
/** Looks of a property for the illustration: the demo's artwork when the title matches, a neutral one otherwise. */
function propArt(p) {
  if (!p) return art({ id: 'none', hue: 220, style: 'tower' });
  const known = PROPERTIES.find(x => x.name === p.title);
  if (known) return art(known);
  const hue = [...(p.code || 'X')].reduce((h, c) => (h * 31 + c.charCodeAt(0)) % 360, 7);
  return art({ id: p.code, hue, style: { villa: 'villa', independent_house: 'villa', commercial: 'glass', plot: 'plot' }[p.type] || 'tower' });
}
const CHIPS = [['all', 'All', null], ['new', 'New', 'new'], ['followup', 'Follow-up', 'contacted,followup,postponed'], ['appointment', 'Appointment', 'appointment'], ['won', 'Won', 'won'], ['lost', 'Lost', 'lost']];
const chipCount = (stats, v) => { const c = CHIPS.find(x => x[0] === v); return c[2] ? c[2].split(',').reduce((s, k) => s + (stats.byStatus[k] || 0), 0) : stats.total; };
const num = n => Number(n || 0).toLocaleString('en-IN');

/* ---------- Shell ---------- */
window.toast = function (msg, { type = 'ok', action } = {}) {
  const t = document.createElement('div');
  t.className = 'toast ' + type;
  t.innerHTML = `${ic(type === 'err' ? 'alert' : type === 'info' ? 'bell' : 'checkCircle')}<span>${esc(msg)}</span>${action ? `<button data-act="${action.act}" data-id="${esc(action.id || '')}">${esc(action.label)}</button>` : ''}`;
  $('#toasts').append(t);
  setTimeout(() => t.remove(), 6000);
};
const fail = e => toast(e?.message || 'Something went wrong.', { type: 'err' });

function parseHash() {
  const h = decodeURIComponent(location.hash.slice(1)) || 'dashboard';
  if (h.startsWith('lead-')) return ['lead', h.slice(5)];
  return [PAGES_LIVE[h] ? h : 'dashboard', null];
}
async function render() {
  if (!LV.me) return;
  const [r, param] = parseHash();
  const changed = r !== LV.route || param !== LV.param;
  LV.route = r; LV.param = param;
  renderSide();
  if (changed) { window.scrollTo(0, 0); document.body.classList.remove('nav-open'); closePop(); }
  const mySeq = ++LV.seq;
  if (changed) $('#main').innerHTML = '<p class="muted">Loading…</p>';
  // Projects added or edited by someone else reach this screen within a minute.
  if (changed && LV.me.role === 'admin' && Date.now() - (LV.joinAt || 0) > 60_000) refreshJoinCount();
  if (changed && Date.now() - (LV.propsAt || 0) > 60_000) { LV.propsAt = Date.now(); API.get('/v1/properties').then(p => { LV.props = p; }).catch(() => {}); }
  try {
    const html = await PAGES_LIVE[r](param);
    if (mySeq === LV.seq) $('#main').innerHTML = html;
  } catch (e) {
    if (mySeq !== LV.seq) return;
    $('#main').innerHTML = ph(e.status === 404 ? 'Not found' : 'Could not load this page', esc(e.message), `<button class="btn out" data-act="reload">${ic('refresh')}Try again</button>`);
  }
}
const go = to => { if (location.hash.slice(1) === to) render(); else location.hash = to; };

function renderSide() {
  const active = LV.route === 'lead' ? 'leads' : LV.route;
  $('#side').innerHTML = `<a class="logo" href="#dashboard">${LOGO}<b>Bridl360</b></a>
  <nav class="nav">${NAV.filter(n => !n[3] || LV.me.role === n[3]).map(([id, label, icon]) => `<a href="#${id}" class="${active === id ? 'on' : ''}">${ic(icon)}<span>${label}</span>${id === 'requests' && LV.joinCount ? `<span class="cnt">${LV.joinCount}</span>` : ''}</a>`).join('')}</nav>
  <div class="me">${avatar(LV.me.name)}<div><b>${esc(LV.me.name)}</b><span>${esc(ROLE[LV.me.role])} · <span class="live-dot"></span>Live</span></div></div>`;
  $('.me-top').textContent = initials(LV.me.name);
  $('#bell').innerHTML = EXT.bellHtml ? EXT.bellHtml() : ic('bell');
}
function openPop(anchor, html, cls = '') {
  const r = anchor.getBoundingClientRect();
  $('#pop').innerHTML = `<div class="menu ${cls}" role="menu">${html}</div>`;
  const m = $('#pop .menu'), w = m.offsetWidth, h = m.offsetHeight;
  const left = Math.max(12, Math.min(r.right - w, innerWidth - w - 12));
  let top = r.bottom + 6; if (top + h > innerHeight - 12) top = Math.max(12, r.top - h - 6);
  Object.assign(m.style, { left: left + 'px', top: top + 'px' });
  LV.popFor = anchor;
}
function closePop() { $('#pop').innerHTML = ''; LV.popFor = null; }

/* ---------- Sign in, forgot password, choose a password ---------- */
const note = (kind, msg) => msg ? `<div class="auth-${kind}">${ic(kind === 'err' ? 'alert' : 'checkCircle')}<span>${esc(msg)}</span></div>` : '';
function authCard(inner, focus) {
  if (LV.me) EXT.onSignedOut?.();
  LV.me = null;
  closeModal();
  document.body.classList.add('signed-out');
  let box = $('#auth');
  if (!box) { box = document.createElement('div'); box.id = 'auth'; document.body.prepend(box); }
  box.innerHTML = `<div class="auth-card card"><div class="auth-logo">${LOGO}<b>Bridl360 CRM</b></div>${inner}</div>`;
  setTimeout(() => box.querySelector(focus || 'input')?.focus(), 30);
}
function showLogin(msg, email = '', ok = '') {
  authCard(`<form data-form="login" novalidate>
      <h1 style="font-size:22px;margin-bottom:4px">Sign in</h1><p class="small muted" style="margin-bottom:18px">Use the account your admin gave you.</p>
      ${note('err', msg)}${note('ok', ok)}
      <label class="field"><span>Email</span><input class="inp" name="email" type="email" autocomplete="username" required value="${esc(email)}"></label>
      <label class="field" style="margin-top:12px"><span>Password</span><input class="inp" name="password" type="password" autocomplete="current-password" required></label>
      <button class="btn pri block" style="margin-top:18px">Sign in</button>
      <div class="auth-links"><button type="button" class="link" data-act="forgot">Forgot password?</button><a href="?demo" class="link">Offline demo</a></div>
      <div class="auth-join">${localStorage.getItem(JOIN) ? `Waiting for your joining code? <button type="button" class="link" data-act="to-code">Enter it</button>` : `New salesperson? <button type="button" class="link" data-act="to-signup">Request access</button>`}</div>
    </form>`, email ? 'input[name=password]' : 'input');
}
/* ---------- Salespeople ask to join; an admin passes on the code ---------- */
const JOIN = 'b360-join-email';
function showSignup(msg = '', v = {}) {
  authCard(`<form data-form="signup" novalidate>
      <h1 style="font-size:22px;margin-bottom:4px">Request access</h1>
      <p class="small muted" style="margin-bottom:18px">For the sales team. Your admin gets a 6-digit code to give you, and you're in once you enter it.</p>
      ${note('err', msg)}
      <label class="field"><span>Full name</span><input class="inp" name="name" autocomplete="name" maxlength="120" required value="${esc(v.name || '')}"></label>
      <label class="field" style="margin-top:12px"><span>Work email</span><input class="inp" name="email" type="email" autocomplete="username" required value="${esc(v.email || '')}"></label>
      <label class="field" style="margin-top:12px"><span>Mobile</span><input class="inp" name="phone" inputmode="tel" autocomplete="tel" placeholder="98xxx xxxxx" required value="${esc(v.phone || '')}"></label>
      <label class="field" style="margin-top:12px"><span>Choose a password</span><input class="inp" name="password" type="password" autocomplete="new-password" required></label>
      <p class="small muted" style="margin-top:6px">At least 10 characters, with a letter and a digit.</p>
      <label class="field" style="margin-top:12px"><span>Type it again</span><input class="inp" name="confirm" type="password" autocomplete="new-password" required></label>
      <button class="btn pri block" style="margin-top:18px">Send request</button>
      <div class="auth-links"><button type="button" class="link" data-act="to-login">${ic('arrowL')} Back to sign in</button></div>
    </form>`);
}
function showCode(email = localStorage.getItem(JOIN) || '', msg = '', ok = '') {
  authCard(`<form data-form="joincode" novalidate>
      <h1 style="font-size:22px;margin-bottom:4px">Enter your joining code</h1>
      <p class="small muted" style="margin-bottom:18px">Your request went to the admins. Ask your admin or manager for the 6-digit code; it works for 24 hours.</p>
      ${note('err', msg)}${note('ok', ok)}
      <label class="field"><span>Email you signed up with</span><input class="inp" name="email" type="email" autocomplete="username" required value="${esc(email)}"></label>
      <label class="field" style="margin-top:12px"><span>6-digit code</span><input class="inp code-inp" name="code" inputmode="numeric" autocomplete="one-time-code" maxlength="6" pattern="[0-9]*" placeholder="••••••" required></label>
      <button class="btn pri block" style="margin-top:18px">Join and sign in</button>
      <div class="auth-links"><button type="button" class="link" data-act="to-signup">Request a new code</button><button type="button" class="link" data-act="to-login">${ic('arrowL')} Back to sign in</button></div>
    </form>`, email ? 'input[name=code]' : 'input');
}
function showForgot(email = '', msg = '', sent = false) {
  authCard(`<form data-form="forgot" novalidate>
      <h1 style="font-size:22px;margin-bottom:4px">Reset your password</h1>
      <p class="small muted" style="margin-bottom:18px">Enter the email you sign in with. We'll send a link to choose a new password.</p>
      ${note('err', msg)}${sent ? note('ok', 'If that email has an account, a reset link is on its way. It works once and expires in 1 hour. No email? Check spam, or ask your admin to send you a link from the Sales Team page.') : ''}
      <label class="field"><span>Email</span><input class="inp" name="email" type="email" autocomplete="username" required value="${esc(email)}"></label>
      <button class="btn pri block" style="margin-top:18px">${sent ? 'Send again' : 'Send reset link'}</button>
      <div class="auth-links"><button type="button" class="link" data-act="to-login">${ic('arrowL')} Back to sign in</button></div>
    </form>`);
}
/** "#/reset?token=…" (forgot password, admin reset) or "#/welcome?token=…" (invitation). */
const linkInHash = () => { const m = location.hash.match(/^#\/(reset|welcome)\?token=([\w-]{43})$/); return m && { kind: m[1], token: m[2] }; };
async function showSetPassword({ token }) {
  authCard('<p class="muted">Checking your link…</p>');
  let who;
  try { who = await API.post('/v1/auth/reset/check', { token }, { retry: false }); }
  catch (e) {
    history.replaceState(null, '', location.pathname + location.search);
    return showForgot('', e.status === 400 ? 'This link has expired or was already used. Ask for a new one below.' : e.message);
  }
  LV.linkToken = token;
  const invite = who.purpose === 'invite';
  authCard(`<form data-form="setpw" novalidate>
      <h1 style="font-size:22px;margin-bottom:4px">${invite ? `Welcome, ${esc(who.name.split(' ')[0])}` : 'Choose a new password'}</h1>
      <p class="small muted" style="margin-bottom:18px">${invite ? 'Choose a password for your Bridl360 CRM account. ' : ''}You'll sign in as <b>${esc(who.email)}</b>.</p>
      <input type="email" name="username" autocomplete="username" value="${esc(who.email)}" hidden>
      <label class="field"><span>New password</span><input class="inp" name="password" type="password" autocomplete="new-password" required></label>
      <p class="small muted" style="margin-top:6px">At least 10 characters, with a letter and a digit. A short sentence works well.</p>
      <label class="field" style="margin-top:12px"><span>Type it again</span><input class="inp" name="confirm" type="password" autocomplete="new-password" required></label>
      <button class="btn pri block" style="margin-top:18px">${invite ? 'Create account' : 'Save password and sign in'}</button>
    </form>`, 'input[name=password]');
}
/** The same rules the server uses, so most mistakes show before sending. */
const pwProblem = pw => pw.length < 10 ? 'Use at least 10 characters.' : pw.length > 200 ? 'That is too long.' : !/[A-Za-z]/.test(pw) || !/\d/.test(pw) ? 'Include at least one letter and one digit.' : null;
async function signedIn(user) {
  LV.me = user;
  document.body.classList.remove('signed-out');
  $('#auth')?.remove();
  [LV.users, LV.props] = await Promise.all([API.get('/v1/users'), API.get('/v1/properties')]);
  LV.route = null;
  render();
  EXT.onSignedIn?.();
}
API.onSignedOut(() => showLogin('Your session ended. Please sign in again.'));

/* ---------- Dashboard ---------- */
async function pDashboard() {
  const endToday = new Date(endOfDay(Date.now()));
  const [stats, latest, due, todayAppts] = await Promise.all([
    API.get('/v1/leads/stats'),
    API.get('/v1/leads', { limit: 6 }),
    API.get('/v1/leads', { sort: 'next_action', dueBefore: endToday, limit: 6 }),
    EXT.todayCard ? EXT.todayCard() : '',
  ]);
  const b = stats.byStatus, n = k => b[k] || 0;
  const working = n('contacted') + n('followup') + n('postponed');
  const kp = [
    { lbl: 'Total Leads', v: stats.total, sub: `${num(n('new'))} not contacted yet`, icon: 'users', col: 'var(--blue)', chip: 'all' },
    { lbl: 'In Follow-up', v: working, sub: 'Contacted, follow-up or postponed', icon: 'phone', col: 'var(--brand)', chip: 'followup' },
    { lbl: 'Appointments', v: n('appointment'), sub: 'Leads at the visit stage', icon: 'calCheck', col: 'var(--green)', chip: 'appointment' },
    { lbl: 'Deals Won', v: n('won'), sub: `${num(n('lost'))} closed lost`, icon: 'trophy', col: 'var(--purple)', chip: 'won' },
  ];
  const f = { total: stats.total, contacted: stats.total - n('new'), appt: n('appointment') + n('won'), won: n('won') };
  const now = Date.now();
  return ph('Dashboard', isMgr() ? 'Every lead across the team, live from the CRM' : 'Your leads, live from the CRM', `<button class="btn ghost" data-act="enquiry">${ic('globe')}Simulate website enquiry</button><button class="btn pri" data-act="add-lead">${ic('plus')}Add Lead</button>`) +
  `<div class="kpis">${kp.map(k => `<button class="kpi" data-act="kpi" data-chip="${k.chip}"><span class="tile" style="background:${k.col}">${ic(k.icon)}</span><div class="lbl">${k.lbl}</div><div class="val"><b>${num(k.v)}</b></div><small>${k.sub}</small></button>`).join('')}</div>
  <p class="small muted" style="margin:-6px 0 16px">Counts refresh every 30 seconds.</p>
  <div class="g2">
    <section class="card"><div class="card-h"><h2>Sales Pipeline</h2><span class="small muted">${f.total ? (f.won / f.total * 100).toFixed(1) : 0}% of leads won</span></div>
      <div class="funnel">${funnelSvg()}<div class="legend">
        <div><i style="background:#3b82f6"></i>All leads<b>${num(f.total)}</b></div><div><i style="background:#fbbf24"></i>Contacted<b>${num(f.contacted)}</b></div>
        <div><i style="background:#22c55e"></i>Visit stage or won<b>${num(f.appt)}</b></div><div><i style="background:#8b5cf6"></i>Won<b>${num(f.won)}</b></div></div></div>
    </section>
    <section class="card"><div class="card-h"><h2>Newest leads, every channel</h2><a class="link" href="#leads">All leads ${ic('arrowR')}</a></div>
      ${latest.items.length ? latest.items.map(l => `<div class="task">${avatar(l.name, 'sm')}<div><div class="nm" data-act="open-lead" data-id="${l.id}">${esc(l.name)}${l.is_new ? '<span class="newtag">NEW</span>' : ''}</div><div class="small muted">${srcLabel(l.last_source)}${l.touch_count > 1 ? ` · ${l.touch_count} enquiries` : ''} · ${ago(ms(l.created_at))}</div></div>${badge(STATUS, l.status)}</div>`).join('') : empty('users', 'No leads yet. Try a website enquiry.')}
    </section>
  </div>
  ${todayAppts}
  <section class="card"><div class="card-h"><h2>Calls due today</h2><a class="link" href="#followups">All follow-ups ${ic('arrowR')}</a></div>
    ${due.items.length ? due.items.map(l => { const t = ms(l.next_action_at), over = t < now; return `<div class="task"><span class="t ${over ? 'over' : ''}">${over ? 'Overdue<br>' + dayLabel(t) : fmtTime(t)}</span><div><div class="nm" data-act="open-lead" data-id="${l.id}">${esc(l.name)}</div><div class="small muted">${esc(l.property_title || 'No property yet')} · ${outBadge(l.last_outcome)}</div></div>${callLink(l)}</div>`; }).join('') : empty('checkCircle', 'No calls due today. Nice work.')}
  </section>`;
}
// data-dial lets live-rec.js ask for the call result and recording when the salesperson comes back after the call.
const callLink = (l, label = 'Call', cls = 'out sm') => l.phone ? `<a class="btn ${cls}" href="tel:${esc(l.phone)}"${l.id ? ` data-dial="${l.id}" data-name="${esc(l.name)}"` : ''}>${ic('phone')}${label}</a>` : '';

/* ---------- All leads ---------- */
function leadQuery() {
  const f = LV.leads, chip = CHIPS.find(c => c[0] === f.chip);
  return {
    limit: 25, sort: f.sort, status: chip[2], q: f.q.trim().length >= 2 ? f.q.trim() : undefined,
    propertyId: f.propertyId, assignedTo: f.assignedTo, source: f.source,
    createdFrom: f.range ? new Date(Date.now() - +f.range * DAY) : undefined, cursor: f.cursors[f.page] || undefined,
  };
}
async function pLeads() {
  const f = LV.leads;
  const [stats, page] = await Promise.all([API.get('/v1/leads/stats'), API.get('/v1/leads', leadQuery())]);
  f.next = page.nextCursor;
  const nActive = ['propertyId', 'assignedTo', 'source', 'range'].filter(k => f[k]).length;
  return ph('All Leads', `${num(stats.total)} leads${isMgr() ? ' across the team' : ' assigned to you'}`, `<button class="btn ghost" data-act="enquiry">${ic('globe')}Simulate website enquiry</button><button class="btn pri" data-act="add-lead">${ic('plus')}Add Lead</button>`) +
  `<section class="card">
    <div class="tools"><div class="chips">${CHIPS.map(([v, l]) => `<button class="chip ${f.chip === v ? 'on' : ''}" data-act="chip" data-v="${v}">${l}<em>${num(chipCount(stats, v))}</em></button>`).join('')}</div>
      <div class="r"><label class="mini-search">${ic('search')}<input data-in="leads-q" value="${esc(f.q)}" placeholder="Name, phone or email" aria-label="Search leads"></label>
      <select class="inp" data-ch="lf" data-k="sort" style="height:34px;width:auto;font-size:13px" aria-label="Sort">${opts([['newest', 'Newest first'], ['oldest', 'Oldest first'], ['updated', 'Recently updated'], ['score', 'Highest score'], ['next_action', 'Next follow-up']], f.sort)}</select>
      <button class="btn out sm" data-act="toggle-filter">${ic('filter')}Filter${nActive ? ` (${nActive})` : ''}${ic(f.fopen ? 'chevU' : 'chevD')}</button></div></div>
    ${f.fopen ? `<div class="fpanel">
      <label class="field"><span>Property</span><select class="inp" data-ch="lf" data-k="propertyId">${opts(LV.props.map(p => [p.id, propLabel(p)]), f.propertyId, 'All properties')}</select></label>
      ${isMgr() ? `<label class="field"><span>Salesperson</span><select class="inp" data-ch="lf" data-k="assignedTo">${opts([['unassigned', 'Unassigned'], ...LV.users.filter(u => u.role === 'sales').map(u => [u.id, u.name])], f.assignedTo, 'Everyone')}</select></label>` : ''}
      <label class="field"><span>Source</span><select class="inp" data-ch="lf" data-k="source">${opts(Object.entries(SRC), f.source, 'All sources')}</select></label>
      <label class="field"><span>Enquiry date</span><select class="inp" data-ch="lf" data-k="range">${opts([['1', 'Last 24 hours'], ['7', 'Last 7 days'], ['30', 'Last 30 days'], ['90', 'Last 90 days']], f.range, 'Any time')}</select></label>
      <button class="btn out" data-act="clear-filter">Clear</button></div>` : ''}
    <div id="leadsTable">${leadsTable(page)}</div>
  </section>`;
}
function leadsTable(page) {
  const f = LV.leads, L = page.items;
  if (!L.length) return empty('search', 'No leads match these filters.') + `<p style="text-align:center"><button class="btn out sm" data-act="clear-filter">Clear filters</button></p>`;
  const now = Date.now();
  return `<div class="tablewrap"><table class="stack"><thead><tr><th>Name</th><th>Phone</th><th>Property</th><th>Status</th><th>Last call</th><th>Next follow-up</th><th>Score</th>${isMgr() ? '<th>Assigned to</th>' : ''}</tr></thead><tbody>
  ${L.map(l => { const nx = ms(l.next_action_at); return `<tr data-lead="${l.id}" class="${l.is_new ? 'fresh' : ''}">
    <td><div class="nm-cell">${avatar(l.name, 'sm')}<div><b>${esc(l.name)}${l.is_new ? '<span class="newtag">NEW</span>' : ''}</b><small>${srcLabel(l.first_source)}${l.touch_count > 1 ? ` +${l.touch_count - 1}` : ''} · ${ago(ms(l.created_at))}</small></div></div></td>
    <td class="hide-m nowrap">${fmtPh(l.phone)}</td><td class="hide-m">${esc(l.property_title || '—')}</td><td>${badge(STATUS, l.status)}</td>
    <td class="hide-m">${outBadge(l.last_outcome)}</td><td class="hide-m nowrap">${nx ? `<span class="${nx < now ? 'chg down' : ''}">${fmtWhen(nx)}</span>` : '—'}</td>
    <td class="hide-m">${scoreBar(l.score)}</td>${isMgr() ? `<td class="hide-m">${esc(l.assignee_name || 'Unassigned')}</td>` : ''}</tr>`; }).join('')}
  </tbody></table></div>
  <div class="pager"><span>Page ${f.page + 1} · ${L.length} shown</span>
  <div class="pages"><button data-act="lpage" data-v="-1" ${f.page === 0 ? 'disabled' : ''} aria-label="Previous page">${ic('chevL')}</button><button data-act="lpage" data-v="1" ${page.nextCursor ? '' : 'disabled'} aria-label="Next page">${ic('chevR')}</button></div></div>`;
}
function scoreBar(s) {
  const col = s >= 70 ? '#ef4444' : s >= 40 ? '#f5a524' : '#3b82f6';
  return `<span class="score" title="Score ${s}/100"><span class="bar"><i style="width:${s}%;background:${col}"></i></span>${s}</span>`;
}
let qTimer;
function refetchLeads() {
  clearTimeout(qTimer);
  qTimer = setTimeout(async () => {
    const mySeq = ++LV.seq;
    try { const page = await API.get('/v1/leads', leadQuery()); if (mySeq === LV.seq && $('#leadsTable')) { LV.leads.next = page.nextCursor; $('#leadsTable').innerHTML = leadsTable(page); } }
    catch (e) { fail(e); }
  }, 250);
}
const resetPaging = () => { LV.leads.cursors = [null]; LV.leads.page = 0; };

/* ---------- Lead detail ---------- */
async function pLead(id) {
  if (!LV.ld || LV.ld.id !== id) LV.ld = { id, tab: 'overview', outcome: null, notes: '', date: '', time: '', reason: LOST_REASONS[0], recFile: null };
  const [L, tl] = await Promise.all([API.get(`/v1/leads/${encodeURIComponent(id)}`), API.get(`/v1/leads/${encodeURIComponent(id)}/timeline`)]);
  LV.ld.lead = L;
  const d = LV.ld, p = propOf(L.property_id), closed = L.status === 'won' || L.status === 'lost';
  const calls = tl.filter(e => e.kind === 'call'), notes = tl.filter(e => e.kind === 'note' || (e.kind === 'call' && e.notes) || (e.kind === 'enquiry' && e.message));
  const tabs = [['overview', 'Overview'], ['history', 'History', tl.length], ['calls', 'Calls', calls.length], ['notes', 'Notes', notes.length]];
  let pane = '';
  if (d.tab === 'overview') pane = closed ? closedPane(L, tl) : overviewPane(L, tl);
  if (d.tab === 'history') pane = tlList(tl);
  if (d.tab === 'calls') pane = calls.length ? tlList(calls) : empty('phone', 'No calls logged yet.');
  if (d.tab === 'notes') pane = `<div class="sec"><textarea class="inp" id="newnote" maxlength="2000" placeholder="Add a note about this lead…"></textarea><div style="text-align:right;margin-top:8px"><button class="btn pri sm" data-act="add-note">Save note</button></div></div>${tlList(notes)}`;
  const ids = L.identities.filter(i => i.kind !== 'phone' && i.kind !== 'email');
  return `<div class="ld">
  <aside class="card ld-side">
    <a class="back" href="#leads">${ic('back')}Back to Leads</a>
    <div class="ld-who">${avatar(L.name, 'lg')}<h2>${esc(L.name)}</h2><div class="ph-no">${fmtPh(L.phone)}</div><div style="display:flex;gap:6px;flex-wrap:wrap;justify-content:center;margin-top:6px">${badge(STATUS, L.status)}<span class="b ${L.score >= 70 ? 'b-red' : L.score >= 40 ? 'b-amber' : 'b-blue'}">${ic('flame')}Score ${L.score}</span></div></div>
    <div class="callbar">${callLink(L, `Call ${esc(L.name.split(' ')[0])}`, 'pri block')}${!closed && EXT.bookButton ? EXT.bookButton(L) : ''}</div>
    <div class="ld-art">${propArt(p)}</div>
    <div class="kv">
      <div><span>Interested in</span><b>${esc(p?.title || 'Not chosen yet')}</b>${p ? ` <span>${esc(p.location)} · ${inrShort(p.price)}</span>` : ''}</div>
      <div><span>Budget</span><b>${L.budget ? inrShort(L.budget) : '—'}</b></div>
      <div><span>First enquiry</span><b>${fmtDateTime(ms(L.created_at))}</b> <span>via ${srcLabel(L.first_source)}</span></div>
      <div><span>Channels</span><b>${L.sources.map(s => `${srcLabel(s.source_key)}${s.count > 1 ? ` ×${s.count}` : ''}`).join(', ') || srcLabel(L.first_source)}</b></div>
      ${L.email ? `<div><span>Email</span><b style="overflow-wrap:anywhere">${esc(L.email)}</b></div>` : ''}
      ${ids.length ? `<div><span>Also known as</span><b>${ids.map(i => `${esc(i.kind)}: ${esc(i.value)}`).join('<br>')}</b></div>` : ''}
      ${isMgr() ? `<label><span class="small muted">Assigned to</span><select class="inp" data-ch="assign">${opts([['', 'Unassigned'], ...LV.users.filter(u => u.active).map(u => [u.id, u.name])], L.assigned_to || '')}</select></label>` : `<div><span>Assigned to</span><b>${esc(L.assignee_name || userName(L.assigned_to))}</b></div>`}
      <div style="display:flex;gap:8px;flex-wrap:wrap"><button class="btn out sm" data-act="edit-lead">${ic('edit')}Edit details</button>${isMgr() ? `<button class="btn out sm" data-act="del-lead">${ic('trash')}Delete</button>` : ''}</div>
    </div>
  </aside>
  <section class="card ld-main">
    <div class="tabs" role="tablist">${tabs.map(([v, l, n]) => `<button role="tab" class="${d.tab === v ? 'on' : ''}" data-act="tab" data-v="${v}">${l}${n !== undefined ? `<em>${n}</em>` : ''}</button>`).join('')}</div>
    <div class="pane">${pane}</div>
  </section></div>`;
}
function overviewPane(L, tl) {
  const d = LV.ld, o = d.outcome;
  const nx = ms(L.next_action_at);
  return `<div class="sec"><h3>Log a call</h3>
    <div class="cs cs6">${Object.entries(OUT).map(([v, [t, s, k, i]]) => `<button class="${k} ${o === v ? 'on' : ''}" data-act="outcome" data-v="${v}" aria-pressed="${o === v}">${ic(i)}<span>${t}${s ? `<small>${s}</small>` : ''}</span></button>`).join('')}</div>
    <div class="hint">${ic('spark')}${o === 'not_interested' ? 'Pick a reason. The lead moves to Closed Lost.' : o ? 'Add notes and, if needed, when to follow up. Then save.' : 'After each call, pick what happened. It is saved to the lead’s history for the whole team.'}</div></div>
  ${o === 'not_interested' ? `<div class="sec"><h3>Reason</h3><select class="inp" data-in="ld-reason" style="max-width:360px">${opts(LOST_REASONS, d.reason)}</select></div>` :
  `<div class="sec"><h3>Next follow-up ${nx ? `<span class="b ${nx < Date.now() ? 'b-red' : 'b-blue'}">Currently ${fmtWhen(nx)}</span>` : ''}</h3>
    <div class="quick">${[['1h', 'In 1 hour'], ['eve', 'This evening, 6 PM'], ['tom', 'Tomorrow, 11 AM'], ['2d', 'In 2 days']].map(([v, l]) => `<button data-act="quick" data-v="${v}">${l}</button>`).join('')}</div>
    <div class="sched"><input type="date" class="inp" data-in="ld-date" value="${d.date}" min="${dateVal(Date.now())}" aria-label="Follow-up date"><input type="time" class="inp" data-in="ld-time" value="${d.time}" aria-label="Follow-up time">${nx ? `<button class="btn out" data-act="clear-followup">Clear</button>` : ''}</div></div>`}
  <div class="sec"><h3>Notes</h3><textarea class="inp" data-in="ld-notes" maxlength="2000" placeholder="What did they say? Budget, timing, objections…">${esc(d.notes)}</textarea>${EXT.recPicker ? EXT.recPicker(d) : ''}</div>
  <div class="actions a3"><button class="btn pri" data-act="save-call">${ic('check')}${o ? 'Save call' : 'Save'}</button>
    <select class="inp" data-ch="status" style="width:auto;height:42px" aria-label="Change status">${opts(Object.entries(STATUS).filter(([k]) => k !== 'won' && k !== 'lost').map(([k, v]) => [k, `Status: ${v.label}`]), L.status)}</select>
    <button class="btn out" data-act="close-deal">${ic('trophy')}Mark Deal Won</button></div>
  ${EXT.leadAppts ? EXT.leadAppts(L) : ''}
  <div class="sec" style="margin-top:28px"><h3>Recent activity</h3>${tlList(tl.slice(0, 6))}</div>`;
}
function closedPane(L, tl) {
  const won = L.status === 'won';
  return `<div class="closed-box ${won ? 'won' : 'lost'}"><span class="tile" style="width:54px;height:54px;border-radius:14px;display:grid;place-items:center;background:${won ? '#22c55e' : '#ef4444'};color:#fff">${ic(won ? 'trophy' : 'x')}</span>
    <div style="flex:1"><div class="small muted">${won ? 'Deal won' : 'Closed lost'}${L.closed_at ? ' · ' + fmtDate(ms(L.closed_at)) : ''}</div><div class="big">${won ? (L.deal_value ? inr(L.deal_value) : 'Value not recorded') : esc(L.lost_reason || 'No reason given')}</div><div class="small">${esc(L.property_title || '')} · ${esc(L.assignee_name || 'Unassigned')}</div></div>
    <button class="btn out" data-act="reopen">${ic('refresh')}Reopen lead</button></div>
  ${EXT.leadAppts && L.appointments.length ? EXT.leadAppts(L) : ''}
  <div class="sec" style="margin-top:26px"><h3>Full history</h3>${tlList(tl)}</div>`;
}
const FIELD = { status: 'Status', assigned_to: 'Assigned to', name: 'Name', phone: 'Phone', email: 'Email', property_id: 'Property', budget: 'Budget', next_action_at: 'Next follow-up', deal_value: 'Deal value', lost_reason: 'Lost reason', location: 'Location', property_type: 'Property type', closed_at: 'Closed' };
function changeText(k, v) {
  if (v === null || v === undefined || v === '') return '—';
  if (k === 'status') return STATUS[v]?.label || v;
  if (k === 'assigned_to') return userName(v);
  if (k === 'property_id') return propOf(v)?.title || 'a property';
  if (k === 'next_action_at' || k === 'closed_at') return fmtWhen(ms(v));
  if (k === 'budget' || k === 'deal_value') return inrShort(v);
  return String(v);
}
function tlItem(e) {
  const at = ms(e.created_at);
  if (e.kind === 'enquiry') return { at, i: e.source_key === 'whatsapp' || e.source_key === 'instagram' ? 'mail' : 'globe', c: 'b', t: `Enquiry via ${srcLabel(e.source_key)}`, b: e.message };
  if (e.kind === 'call') return { at, i: e.outcome === 'not_picked' ? 'phoneOff' : 'phone', c: e.outcome === 'interested' ? 'g' : e.outcome === 'not_picked' ? 'r' : 'o', t: `Call · ${OUT[e.outcome]?.[0] || e.outcome}`, m: e.duration_sec ? fmtDur(e.duration_sec) : '', b: e.notes, by: e.user_id, x: EXT.callRec ? EXT.callRec(e) : '' };
  if (e.kind === 'note') return { at, i: 'note', c: '', t: 'Note', b: e.body, by: e.user_id };
  const data = typeof e.data === 'string' ? JSON.parse(e.data) : e.data || {};
  if (e.type === 'lead_created') return { at, i: 'plus', c: 'b', t: `Lead created from ${srcLabel(data.source)}`, b: data.assignedTo ? `Assigned to ${userName(data.assignedTo)}` : '', by: e.actor_id };
  if (e.type === 'enquiry_received') return { at, i: 'repeat', c: 'o', t: `Same person enquired again via ${srcLabel(data.source)}`, b: data.reopened ? 'The lead was reopened.' : '', by: e.actor_id };
  if (e.type === 'possible_duplicate') return { at, i: 'alert', c: 'r', t: 'Possible duplicate', b: `Also matches lead ${(data.otherLeadIds || []).map(x => '#' + x).join(', ')}` };
  if (e.type.startsWith('appointment_') && EXT.timeline) return { ...EXT.timeline(e, data), at, by: e.actor_id };
  if (e.type === 'lead_updated') return { at, i: 'edit', c: '', t: 'Updated', b: Object.entries(data).map(([k, ch]) => `${FIELD[k] || k}: ${changeText(k, ch.from)} → ${changeText(k, ch.to)}`).join('\n'), by: e.actor_id };
  return { at, i: 'note', c: '', t: e.type.replace(/_/g, ' '), by: e.actor_id };
}
const tlList = list => list.length ? `<ol class="tl">${list.map(tlItem).map(e => `<li><span class="tic ${e.c}">${ic(e.i)}</span><div><div class="h">${esc(e.t)}<time>${fmtDateTime(e.at)}</time>${e.m ? `<span class="b b-gray">${esc(e.m)}</span>` : ''}</div>${e.b ? `<div class="body" style="white-space:pre-line">${esc(e.b)}</div>` : ''}${e.by ? `<div class="small muted">by ${esc(userName(e.by))}</div>` : ''}${e.x || ''}</div></li>`).join('')}</ol>` : empty('note', 'Nothing here yet.');

/* ---------- Follow-ups ---------- */
async function pFollowups() {
  const now = Date.now(), who = LV.fu.who || (isMgr() ? '' : 'me');
  const res = await API.get('/v1/leads', { sort: 'next_action', dueBefore: new Date(addDays(startOfDay(now), 8)), assignedTo: who || undefined, limit: 100 });
  const L = res.items, t = l => ms(l.next_action_at);
  const groups = [['Overdue', L.filter(l => t(l) < now), 'alert'], ['Today', L.filter(l => t(l) >= now && t(l) <= endOfDay(now)), 'clock'], ['Tomorrow', L.filter(l => sameDay(t(l), addDays(now, 1))), 'cal'], ['This week', L.filter(l => t(l) > endOfDay(addDays(now, 1))), 'calCheck']];
  const filter = isMgr() ? `<select class="inp" data-ch="fu-who" style="width:auto">${opts([['', 'Everyone'], ['me', 'Only mine'], ...LV.users.filter(u => u.role === 'sales').map(u => [u.id, u.name])], LV.fu.who)}</select>` : '';
  return ph('Follow-ups', `${L.length}${res.nextCursor ? '+' : ''} callbacks in the next 7 days, oldest first`, filter) +
    (L.length ? groups.filter(g => g[1].length).map(([title, list, i]) => `<div class="group"><h3>${ic(i)}${title} <span class="b ${title === 'Overdue' ? 'b-red' : 'b-gray'}">${list.length}</span></h3>${list.map(l => fuRow(l, now)).join('')}</div>`).join('')
      + (res.nextCursor ? `<p class="small muted" style="text-align:center">Showing the first 100. Clear overdue ones to see more.</p>` : '')
      : `<section class="card">${empty('checkCircle', 'No callbacks scheduled. Set one from any lead after a call.')}</section>`);
}
function fuRow(l, now) {
  const at = ms(l.next_action_at), over = at < now;
  return `<div class="row"><div class="time ${over ? 'over' : ''}">${fmtTime(at)}<small>${dayLabel(at)}</small></div>
    <div class="who" data-act="open-lead" data-id="${l.id}">${avatar(l.name, 'sm')}<div><b>${esc(l.name)}</b><small>${fmtPh(l.phone)} · ${esc(l.property_title || 'No property')}</small></div></div>
    <div class="what">${badge(STATUS, l.status)} ${outBadge(l.last_outcome)}${isMgr() ? `<div class="small muted">${esc(l.assignee_name || 'Unassigned')}</div>` : ''}</div>
    <div class="acts">${callLink(l)}<button class="btn out sm" data-act="fu-done" data-id="${l.id}">${ic('check')}Done</button><button class="btn out sm" data-act="fu-snooze" data-id="${l.id}" data-at="${at}">+1 day</button></div></div>`;
}

/* ---------- Properties, team ---------- */
const PTYPE = { apartment: 'Apartment', villa: 'Villa', independent_house: 'Independent house', plot: 'Plot', commercial: 'Commercial' };
const PSTATUS = { available: ['Available', 'b-green'], upcoming: ['Upcoming', 'b-blue'], sold_out: ['Sold out', 'b-gray'] };
/** Shown in property drop-downs everywhere, so a sold-out project is easy to spot. */
const propLabel = p => `${p.title} · ${p.location}${p.status === 'sold_out' ? ' (sold out)' : ''}`;
async function pProperties() {
  LV.props = await API.get('/v1/properties');
  const can = isMgr();
  return ph('Properties', `${LV.props.length} projects in the catalogue`, can ? `<button class="btn pri" data-act="add-prop">${ic('plus')}Add property</button>` : '') +
  (LV.props.length ? '' : `<div class="card">${empty('building', can ? 'No properties yet. Add your first project with “Add property”.' : 'No properties yet. Your manager adds the projects you sell.')}</div>`) +
  `<div class="pgrid">${LV.props.map(p => `<article class="card pcard"><div class="pa">${propArt(p)}<span class="b ${p.status === 'sold_out' ? 'b-gray' : /Ready|Immediate/i.test(p.possession || '') ? 'b-green' : 'b-amber'}">${esc(p.status === 'sold_out' ? 'Sold out' : p.possession || PSTATUS[p.status][0])}</span></div>
    <div class="pb"><h3 style="font-size:17px">${esc(p.title)}</h3><div class="small muted" style="display:flex;gap:4px;align-items:center">${ic('pin')}${esc(p.location)}, ${esc(p.city)}</div>
    <div class="price">${inrShort(p.price)}</div><div class="specs"><span>${esc(PTYPE[p.type] || p.type)}</span>${p.bhk ? `<span>${esc(p.bhk)}</span>` : ''}${p.area_sqft ? `<span>${num(p.area_sqft)} sq ft</span>` : ''}<span>Code ${esc(p.code)}</span></div>
    <div class="mrow"><button class="btn out sm" data-act="prop-leads" data-id="${p.id}">View leads ${ic('arrowR')}</button>${can ? `<button class="btn out sm" data-act="edit-prop" data-id="${p.id}">${ic('edit')}Edit</button>` : ''}</div></div></article>`).join('')}</div>`;
}
/** "2.8 Cr", "95 L", "95 lakh" or plain rupees. */
function parsePrice(v) {
  const m = String(v).replace(/[,₹\s]/g, '').toLowerCase().match(/^(\d+(?:\.\d+)?)(cr|crore|crores|l|lac|lakh|lakhs)?$/);
  if (!m) return NaN;
  return Math.round(Number(m[1]) * (m[2]?.startsWith('c') ? 1e7 : m[2] ? 1e5 : 1));
}
const codeFrom = t => t.toUpperCase().replace(/[^A-Z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 30);
function mProperty(P) {
  LV.editing = P || null;
  const v = (k, d = '') => esc(P?.[k] ?? d);
  openModal(`${head(P ? `Edit ${esc(P.title)}` : 'Add a property')}<form data-form="prop" novalidate><div class="dlg-b fcol">
    <label class="field"><span>Project name <i>*</i></span><input class="inp" name="title" value="${v('title')}" maxlength="160" data-in="prop-title" placeholder="e.g. The Veranda Residences" autofocus></label>
    <div class="frow"><label class="field"><span>Area / locality <i>*</i></span><input class="inp" name="location" value="${v('location')}" maxlength="120" list="prop-locs" placeholder="e.g. Kokapet"></label>
    <label class="field"><span>City</span><input class="inp" name="city" value="${v('city', 'Hyderabad')}" maxlength="80"></label></div>
    <datalist id="prop-locs">${[...new Set(LV.props.map(p => p.location))].map(l => `<option value="${esc(l)}">`).join('')}</datalist>
    <div class="frow"><label class="field"><span>Type <i>*</i></span><select class="inp" name="type">${opts(Object.entries(PTYPE), P?.type || 'apartment')}</select></label>
    <label class="field"><span>Configuration</span><input class="inp" name="bhk" value="${v('bhk')}" maxlength="40" placeholder="e.g. 3 & 4 BHK"></label></div>
    <div class="frow"><label class="field"><span>Starting price <i>*</i></span><input class="inp" name="price" inputmode="decimal" value="${P ? esc(inrShort(P.price).replace('₹', '')) : ''}" placeholder="e.g. 2.8 Cr or 95 L" data-in="prop-price"><small class="muted" id="prop-price-hint">${P ? `= ₹${num(P.price)}` : 'Type in crore (Cr) or lakh (L)'}</small></label>
    <label class="field"><span>Area (sq ft)</span><input class="inp" name="area" inputmode="numeric" value="${v('area_sqft')}" placeholder="Smallest unit, e.g. 1350"></label></div>
    <div class="frow"><label class="field"><span>Possession</span><input class="inp" name="possession" value="${v('possession')}" maxlength="80" placeholder="e.g. Dec 2028 or Ready to move"></label>
    <label class="field"><span>Status</span><select class="inp" name="status">${opts(Object.entries(PSTATUS).map(([k, [l]]) => [k, l]), P?.status || 'available')}</select></label></div>
    <label class="field"><span>Code <i>*</i></span><input class="inp" name="code" value="${v('code')}" maxlength="30" ${P ? '' : 'data-auto="1"'} placeholder="Filled in from the name"><small class="muted">Short reference for forms and portals. For a website project, use its id from the web address, e.g. veranda-kokapet.</small></label>
  </div><div class="dlg-f"><button type="button" class="btn out" data-act="close-modal">Cancel</button><button class="btn pri">${ic('check')}${P ? 'Save changes' : 'Add property'}</button></div></form>`);
}
/* ---------- Requests to join (admins only) ---------- */
async function refreshJoinCount() {
  LV.joinAt = Date.now();
  try { const n = (await API.get('/v1/users/signup-requests')).length; if (n !== LV.joinCount) { LV.joinCount = n; renderSide(); } } catch { /* shown next time */ }
}
async function pRequests() {
  if (LV.me.role !== 'admin') { go('dashboard'); return ''; }
  const waiting = await API.get('/v1/users/signup-requests');
  LV.joinAt = Date.now();
  if (waiting.length !== LV.joinCount) { LV.joinCount = waiting.length; renderSide(); }
  return ph('Requests', 'Salespeople who asked to join from the sign-in page. Give the code only to people you know; they enter it to join as Sales.') +
  (waiting.length
    ? `<section class="card join-box"><div class="join-list">${waiting.map(r => `<div class="join-row">${avatar(r.name)}<div class="jw"><b>${esc(r.name)}</b><div class="small muted">${esc(r.email)} · ${fmtPh(r.phone)}</div><div class="small muted">Asked ${ago(ms(r.created_at))}${r.attempts ? ` · ${r.attempts} wrong ${r.attempts === 1 ? 'try' : 'tries'}` : ''}</div></div>
      <div class="jcode" title="Joining code">${esc(r.code)}</div>
      <div class="mrow"><button class="btn out sm" data-act="join-copy" data-code="${esc(r.code)}">${ic('copy')}Copy</button><a class="btn out sm" target="_blank" rel="noopener" href="https://wa.me/${esc(r.phone.replace(/\D/g, ''))}?text=${encodeURIComponent(`Hi ${r.name.split(' ')[0]}, your Bridl360 CRM joining code is ${r.code}. Enter it on the sign-in page within 24 hours.`)}">${ic('phone')}WhatsApp</a><button class="btn out sm" data-act="join-reject" data-id="${r.id}" data-name="${esc(r.name)}">Reject</button></div></div>`).join('')}</div></section>`
    : `<div class="card">${empty('mail', 'No one is waiting. When a salesperson taps “Request access” on the sign-in page, their request and joining code show up here.')}</div>`);
}
async function pTeam() {
  const admin = LV.me.role === 'admin';
  LV.users = await API.get('/v1/users');
  const card = u => {
    const first = esc(u.name.split(' ')[0]), me = u.id === LV.me.id, invited = !u.password_set_at;
    const acts = [];
    if (isMgr() && u.role === 'sales') acts.push(`<button class="btn out sm" data-act="member-leads" data-id="${u.id}">${ic('eye')}Leads</button>`);
    if (admin) {
      acts.push(`<button class="btn out sm" data-act="edit-member" data-id="${u.id}">${ic('edit')}Edit</button>`);
      if (u.active && !me) acts.push(`<button class="btn out sm" data-act="pw-link" data-id="${u.id}">${ic('mail')}${invited ? 'Resend invite' : 'Reset password'}</button>`);
      if (!me) acts.push(`<button class="btn out sm" data-act="member-active" data-id="${u.id}" data-v="${!u.active}">${u.active ? 'Deactivate' : 'Reactivate'}</button>`);
    }
    return `<article class="card"><div style="display:flex;gap:12px;align-items:center">${avatar(u.name, 'lg')}<div><h3 style="font-size:17px">${esc(u.name)}${me ? ' <span class="small muted">(you)</span>' : ''}</h3><div class="small muted">${esc(ROLE[u.role])}</div></div></div>
    <div class="small" style="margin-top:14px;display:flex;flex-direction:column;gap:6px">
      <div>${ic('mail')} ${esc(u.email)}</div>${u.phone ? `<div>${ic('phone')} ${fmtPh(u.phone)}</div>` : ''}
      <div>${!u.active ? '<span class="b b-gray">Deactivated</span>' : invited ? '<span class="b b-amber">Invite pending</span>' : '<span class="b b-green">Active</span>'} ${u.receives_leads ? '<span class="b b-orange">Receives leads</span>' : ''}</div>
      <div class="muted">${invited && u.active ? `${first} hasn't chosen a password yet` : `Last sign-in: ${u.last_login_at ? ago(ms(u.last_login_at)) : 'never'}`}</div></div>
    ${acts.length ? `<div class="mrow">${acts.join('')}</div>` : ''}</article>`;
  };
  return ph('Sales Team', 'New leads from every channel are shared out in turn among people marked “Receives leads”', admin ? `<button class="btn pri" data-act="add-member">${ic('plus')}Add member</button>` : '') +
  (LV.users.length === 1 && admin ? `<div class="card" style="margin-bottom:18px"><p class="small muted">It's just you so far. Add your sales team: each person gets a link to choose their own password.</p></div>` : '') +
  `<div class="tgrid">${LV.users.map(card).join('')}</div>`;
}
function mMember(U) {
  LV.editing = U || null;
  const me = U && U.id === LV.me.id;
  openModal(`${head(U ? `Edit ${esc(U.name)}` : 'Add a team member')}<form data-form="member" novalidate><div class="dlg-b fcol">
    <div class="frow"><label class="field"><span>Full name <i>*</i></span><input class="inp" name="name" value="${esc(U?.name || '')}" autofocus maxlength="120"></label>
    <label class="field"><span>Mobile</span><input class="inp" name="phone" inputmode="tel" value="${esc(U?.phone || '')}" placeholder="98xxx xxxxx"></label></div>
    ${U ? `<p class="small muted">Signs in as <b>${esc(U.email)}</b></p>` : '<label class="field"><span>Work email <i>*</i></span><input class="inp" name="email" type="email" autocomplete="off"></label>'}
    <label class="field"><span>Role</span><select class="inp" name="role" ${me ? 'disabled' : ''}>${opts(Object.entries(ROLE), U?.role || 'sales')}</select></label>
    <label class="chk"><input type="checkbox" name="receives" ${U ? (U.receives_leads ? 'checked' : '') : 'checked'}> Receives new leads (shared out in turn with the others)</label>
    <p class="small muted">${U ? (me ? 'You can’t change your own role.' : 'Changing the role signs them out, so it takes effect at once.') : 'They get a link to choose their own password. Admins manage the team and settings; managers see every lead; sales executives see their own.'}</p>
  </div><div class="dlg-f"><button type="button" class="btn out" data-act="close-modal">Cancel</button><button class="btn pri">${U ? 'Save changes' : 'Add and send invite'}</button></div></form>`);
}
/** After an invite or reset link: says whether it was emailed, and shows the link itself when email isn't set up. */
function showLinkResult(name, email, purpose, r) {
  const what = purpose === 'invite' ? 'invitation' : 'password reset link';
  openModal(`${head(purpose === 'invite' ? `${esc(name)} is added` : 'Reset link ready')}<div class="dlg-b fcol">
    ${r.emailed
      ? `<p>We emailed the ${what} to <b>${esc(email)}</b>. It works once and expires ${purpose === 'invite' ? 'in 7 days' : 'in 1 hour'}.</p>`
      : `<p>Email isn't set up yet, so send this ${what} to ${esc(name.split(' ')[0])} yourself, on WhatsApp for example. It works once and expires ${purpose === 'invite' ? 'in 7 days' : 'in 1 hour'}.</p>
         <div class="linkbox"><input class="inp" readonly value="${esc(r.link)}" onfocus="this.select()" id="pwlink"><button class="btn out" data-act="copy-link">${ic('copy')}Copy</button></div>
         <p class="small muted">Only share it with ${esc(name.split(' ')[0])}: whoever opens it can set the password. To send emails automatically, set MAIL_PROVIDER in the API's .env.</p>`}
  </div><div class="dlg-f"><button class="btn pri" data-act="close-modal">Done</button></div>`, 'sm');
}

/* ---------- Lead channels (admin) ---------- */
async function pChannels() {
  const [sources, keys, events] = await Promise.all([API.get('/v1/integrations/sources'), API.get('/v1/integrations'), API.get('/v1/integrations/events', { limit: 25 })]);
  const EV = { received: 'b-blue', processed: 'b-green', duplicate: 'b-gray', ignored: 'b-gray', failed: 'b-red' };
  return ph('Lead Channels', 'Every source that can send leads into the CRM, and what arrived recently', `<button class="btn pri" data-act="new-key">${ic('plus')}New API key</button>`) +
  `<div class="g2">
    <section class="card"><div class="card-h"><h2>Recent incoming messages</h2><button class="btn out sm" data-act="reprocess">${ic('refresh')}Retry failed</button></div>
      ${events.length ? `<div class="tablewrap"><table><thead><tr><th>When</th><th>Channel</th><th>Result</th><th>Lead</th></tr></thead><tbody>${events.map(e => `<tr><td class="nowrap">${ago(ms(e.received_at))}</td><td>${srcLabel(e.source_key)}</td><td><span class="b ${EV[e.status]}">${e.status}</span>${e.error ? `<div class="small muted" style="max-width:240px">${esc(e.error)}</div>` : ''}</td><td>${e.lead_id ? `<button class="link" data-act="open-lead" data-id="${e.lead_id}">#${e.lead_id}</button>` : '—'}</td></tr>`).join('')}</tbody></table></div>` : empty('globe', 'Nothing received yet.')}
    </section>
    <section class="card"><div class="card-h"><h2>API keys</h2></div>
      <p class="small muted" style="margin-bottom:12px">Portals, ad platforms and other apps send leads to <code>POST /v1/ingest/webhook</code> with one of these keys.</p>
      ${keys.length ? keys.map(k => `<div class="task"><span class="av sm" style="background:var(--brand-50);color:var(--brand2)">${ic('globe')}</span><div><b>${esc(k.name)}</b><div class="small muted">${srcLabel(k.source_key)} · ${esc(k.api_key_prefix)}… · ${k.last_event_at ? 'last used ' + ago(ms(k.last_event_at)) : 'not used yet'}</div></div><button class="btn out sm" data-act="key-active" data-id="${k.id}" data-v="${!k.active}">${k.active ? 'Disable' : 'Enable'}</button></div>`).join('') : empty('globe', 'No keys yet.')}
    </section>
  </div>
  <section class="card"><h2 style="margin-bottom:12px">Supported channels</h2><div class="specs" style="flex-wrap:wrap;display:flex;gap:8px">${sources.map(s => `<span class="b b-gray">${esc(s.name)}</span>`).join('')}</div>
    <p class="small muted" style="margin-top:12px">WhatsApp, Instagram and Meta lead ads arrive through the signed Meta webhook. The website forms post to <code>/v1/ingest/website</code>. The same person arriving on several channels becomes one lead.</p></section>`;
}

/* ---------- Settings ---------- */
async function pSettings() {
  return ph('Settings', 'Your account') +
  `<div class="g2">
    <section class="card"><h2 style="margin-bottom:14px">Signed in as</h2>
      <div style="display:flex;gap:12px;align-items:center">${avatar(LV.me.name, 'lg')}<div><b>${esc(LV.me.name)}</b><div class="small muted">${esc(LV.me.email)} · ${esc(ROLE[LV.me.role])}</div></div></div>
      <button class="btn out" style="margin-top:18px" data-act="logout">${ic('logout')}Sign out</button></section>
    <section class="card"><h2 style="margin-bottom:4px">Change password</h2>
      <p class="small muted" style="margin-bottom:14px">You stay signed in here. Any other phone or computer signed in to your account is signed out.</p>
      <form data-form="chpw" novalidate class="fcol">
        <input type="email" name="username" autocomplete="username" value="${esc(LV.me.email)}" hidden>
        <label class="field"><span>Current password</span><input class="inp" name="current" type="password" autocomplete="current-password"></label>
        <label class="field"><span>New password</span><input class="inp" name="password" type="password" autocomplete="new-password"></label>
        <label class="field"><span>Type the new password again</span><input class="inp" name="confirm" type="password" autocomplete="new-password"></label>
        <p class="small muted">At least 10 characters, with a letter and a digit.</p>
        <div><button class="btn pri">${ic('check')}Change password</button></div>
      </form></section>
    ${EXT.settingsCard ? EXT.settingsCard() : ''}
    <section class="card"><h2 style="margin-bottom:14px">Offline demo</h2>
      <p class="small muted" style="margin-bottom:14px">The original demo on sample data, including reports and call recording. Those move to the live CRM when their backend is built.</p>
      <a class="btn out" href="?demo#dashboard">${ic('eye')}Open the offline demo</a></section></div>`;
}
const PAGES_LIVE = { dashboard: pDashboard, leads: pLeads, lead: pLead, followups: pFollowups, properties: pProperties, team: pTeam, requests: pRequests, channels: pChannels, settings: pSettings };

/* ---------- Dialogs ---------- */
function mLead(L) {
  LV.editing = L || null;
  const sources = [['manual', 'Manual entry'], ['walk_in', 'Walk-in'], ['csv_import', 'Imported list']];
  openModal(`${head(L ? 'Edit lead' : 'Add a lead')}<form data-form="lead" novalidate><div class="dlg-b fcol">
    <div class="frow"><label class="field"><span>Full name <i>*</i></span><input class="inp" name="name" value="${esc(L?.name || '')}" autofocus></label>
    <label class="field"><span>Phone</span><input class="inp" name="phone" inputmode="tel" value="${esc(L?.phone || '')}" placeholder="98xxx xxxxx"></label></div>
    <label class="field"><span>Email</span><input class="inp" name="email" type="email" value="${esc(L?.email || '')}"></label>
    <div class="frow"><label class="field"><span>Interested in</span><select class="inp" name="propertyId">${opts(LV.props.map(p => [p.id, propLabel(p)]), L?.property_id || '', 'Not sure yet')}</select></label>
    <label class="field"><span>Budget (₹)</span><input class="inp" name="budget" inputmode="numeric" value="${L?.budget || ''}" placeholder="e.g. 9000000"></label></div>
    ${L ? '' : `<div class="frow"><label class="field"><span>Source</span><select class="inp" name="source">${opts(sources, 'manual')}</select></label><label class="field"><span>Note</span><input class="inp" name="note" maxlength="500"></label></div>`}
    <p class="small muted">A phone number or an email is required. If this person is already a lead, the details are added to that lead instead of creating a duplicate.</p>
  </div><div class="dlg-f"><button type="button" class="btn out" data-act="close-modal">Cancel</button><button class="btn pri">${L ? 'Save changes' : 'Add lead'}</button></div></form>`);
}
function mWebsite() {
  const sample = ['Aarav Mehta', 'Diya Kapoor', 'Ishaan Rao', 'Myra Reddy', 'Vihaan Shah'][Math.floor(Math.random() * 5)];
  const phone = '9' + String(Math.floor(Math.random() * 1e9)).padStart(9, '0');
  openModal(`<div class="web-banner">${propArt(LV.props[0])}<div><b>Book a free site visit</b><span>Bridl360 · Premium homes across West Hyderabad</span></div><span class="web-tag">Website form</span></div>
  <form data-form="website" novalidate><div class="dlg-b fcol">
    <p class="small muted">This sends a real enquiry through the website intake: it is stored, queued, and turned into a lead by the worker, then shared out to the team. Use a phone number that already exists to see it merge into the same lead.</p>
    <div class="frow"><label class="field"><span>Full name <i>*</i></span><input class="inp" name="name" value="${sample}" autofocus></label>
    <label class="field"><span>Phone number <i>*</i></span><input class="inp" name="phone" inputmode="tel" value="${phone}"></label></div>
    <label class="field"><span>Email</span><input class="inp" name="email" type="email"></label>
    <div class="frow"><label class="field"><span>Interested in</span><select class="inp" name="propertyId">${opts(LV.props.map(p => [p.id, `${p.title} · ${p.location}`]), LV.props[0]?.id || '', 'Not sure yet')}</select></label>
    <label class="field"><span>Budget</span><select class="inp" name="budget">${opts(BUDGETS.map((b, i) => [i, b.label]), '1', 'Select budget')}</select></label></div>
    <label class="field"><span>Message</span><textarea class="inp" name="message" maxlength="300" style="min-height:70px">Would like to visit this weekend.</textarea></label>
    <label class="chk"><input type="checkbox" name="consent" checked> I agree that Bridl360 may call, email or WhatsApp me about this enquiry.</label>
  </div><div class="dlg-f"><button type="button" class="btn out" data-act="close-modal">Cancel</button><button class="btn pri">${ic('calCheck')}Send enquiry</button></div></form>`);
}
function mWon(L) {
  openModal(`${head('Mark deal won')}<form data-form="won" novalidate><div class="dlg-b fcol">
    <p class="small muted">${esc(L.name)}${L.property_title ? ' · ' + esc(L.property_title) : ''}</p>
    <label class="field"><span>Deal value (₹) <i>*</i></span><input class="inp" name="value" inputmode="numeric" value="${propOf(L.property_id)?.price || ''}" autofocus></label>
    <label class="field"><span>Note</span><input class="inp" name="note" maxlength="500" placeholder="Unit, payment plan…"></label>
  </div><div class="dlg-f"><button type="button" class="btn out" data-act="close-modal">Cancel</button><button class="btn pri">${ic('trophy')}Mark won</button></div></form>`, 'sm');
}
let confirmFn = null;
function confirmBox({ title, body, ok, danger, onOk }) {
  confirmFn = onOk;
  openModal(`${head(esc(title))}<div class="dlg-b"><p style="color:var(--ink2)">${esc(body)}</p></div><div class="dlg-f"><button class="btn out" data-act="close-modal">Cancel</button><button class="btn ${danger ? 'danger' : 'pri'}" data-act="confirm-ok" autofocus>${esc(ok)}</button></div>`, 'sm');
}

/* ---------- Forms ---------- */
const busy = (form, on) => { const b = form.querySelector('.dlg-f .btn.pri, button.pri'); if (b) b.disabled = on; };
const FORMS = {
  async login(f) {
    busy(f, true);
    try { const s = await API.login(f.email.value.trim(), f.password.value); await signedIn(s.user); }
    catch (e) {
      if (e.body?.code === 'signup_pending') { localStorage.setItem(JOIN, f.email.value.trim().toLowerCase()); return showCode(f.email.value.trim(), e.message); }
      showLogin(e.status === 401 ? 'Wrong email or password.' : e.message, f.email.value.trim());
    }
  },
  async signup(f) {
    clearErr(f);
    const v = { name: f.name.value.trim(), email: f.email.value.trim(), phone: f.phone.value.trim() }, pw = f.password.value;
    if (!v.name) return showErr(f, 'name', 'Enter your name.');
    if (!/^\S+@\S+\.\S+$/.test(v.email)) return showErr(f, 'email', 'Enter your work email.');
    if (v.phone.replace(/\D/g, '').length < 10) return showErr(f, 'phone', 'Enter your mobile number.');
    const problem = pwProblem(pw);
    if (problem) return showErr(f, 'password', problem);
    if (f.confirm.value !== pw) return showErr(f, 'confirm', 'The two passwords are different.');
    busy(f, true);
    try {
      const r = await API.post('/v1/auth/signup', { ...v, password: pw }, { retry: false });
      localStorage.setItem(JOIN, r.email);
      showCode(r.email, '', 'Request sent. The admins have your code.');
    } catch (e) {
      showSignup(e.status === 429 ? 'Too many requests from here. Wait 15 minutes and try again.' : e.message.replace(/^\w+: /, ''), v);
    }
  },
  async joincode(f) {
    const email = f.email.value.trim(), code = f.code.value.replace(/\D/g, '');
    if (!/^\S+@\S+\.\S+$/.test(email)) return showCode(email, 'Enter the email you signed up with.');
    if (code.length !== 6) return showCode(email, 'The code has 6 digits.');
    busy(f, true);
    try {
      const s = API.useSession(await API.post('/v1/auth/signup/verify', { email, code }, { retry: false }));
      localStorage.removeItem(JOIN);
      history.replaceState(null, '', location.pathname + location.search + '#dashboard');
      await signedIn(s.user);
      toast(`Welcome to Bridl360, ${s.user.name.split(' ')[0]}`);
    } catch (e) {
      if (/request access again|no request/i.test(e.message)) localStorage.removeItem(JOIN);
      showCode(email, e.status === 429 ? 'Too many tries from here. Wait 15 minutes and try again.' : e.message);
    }
  },
  async forgot(f) {
    const email = f.email.value.trim();
    if (!/^\S+@\S+\.\S+$/.test(email)) return showForgot(email, 'Enter the email you sign in with.');
    busy(f, true);
    try { await API.post('/v1/auth/forgot', { email }, { retry: false }); showForgot(email, '', true); }
    catch (e) { showForgot(email, e.status === 429 ? 'Too many requests. Wait a few minutes and try again.' : e.message); }
  },
  async setpw(f) {
    clearErr(f);
    const pw = f.password.value, problem = pwProblem(pw);
    if (problem) return showErr(f, 'password', problem);
    if (f.confirm.value !== pw) return showErr(f, 'confirm', 'The two passwords are different.');
    busy(f, true);
    try {
      const s = API.useSession(await API.post('/v1/auth/reset', { token: LV.linkToken, password: pw }, { retry: false }));
      LV.linkToken = null;
      history.replaceState(null, '', location.pathname + location.search + '#dashboard');
      await signedIn(s.user);
      toast('Password saved. You are signed in.');
    } catch (e) {
      busy(f, false);
      if (e.status === 400 && /expired|used/i.test(e.message)) { history.replaceState(null, '', location.pathname + location.search); return showForgot('', e.message); }
      showErr(f, 'password', e.message);
    }
  },
  async chpw(f) {
    clearErr(f);
    const cur = f.current.value, pw = f.password.value, problem = pwProblem(pw);
    if (!cur) return showErr(f, 'current', 'Enter your current password.');
    if (problem) return showErr(f, 'password', problem);
    if (f.confirm.value !== pw) return showErr(f, 'confirm', 'The two passwords are different.');
    busy(f, true);
    try {
      API.useSession(await API.post('/v1/auth/password', { currentPassword: cur, newPassword: pw }));
      f.reset(); busy(f, false);
      toast('Password changed. You were signed out on your other devices.');
    } catch (e) { busy(f, false); showErr(f, /current/i.test(e.message) ? 'current' : 'password', e.message); }
  },
  async prop(f) {
    clearErr(f);
    const P = LV.editing, g = k => f[k].value.trim();
    const price = parsePrice(g('price')), area = g('area').replace(/\D/g, ''), code = codeFrom(g('code'));
    if (!g('title')) return showErr(f, 'title', 'Enter the project name.');
    if (!g('location')) return showErr(f, 'location', 'Enter the area, e.g. Kokapet.');
    if (!(price > 0)) return showErr(f, 'price', 'Enter the starting price, e.g. 2.8 Cr or 95 L.');
    if (code.length < 2) return showErr(f, 'code', 'Enter a code of at least 2 letters or digits.');
    const body = { title: g('title'), location: g('location'), city: g('city') || 'Hyderabad', type: f.type.value, bhk: g('bhk') || null, price,
      areaSqft: area ? Number(area) : null, possession: g('possession') || null, status: f.status.value, code };
    busy(f, true);
    try {
      const saved = P ? await API.patch(`/v1/properties/${P.id}`, body) : await API.post('/v1/properties', body);
      // Every drop-down, filter and lead page reads LV.props, so the change shows across the CRM at once.
      LV.props = await API.get('/v1/properties');
      closeModal(); toast(P ? `${saved.title} updated` : `${saved.title} added`);
      render();
    } catch (e) { busy(f, false); showErr(f, /code|exists/i.test(e.message) ? 'code' : /price/i.test(e.message) ? 'price' : 'title', e.message); }
  },
  async member(f) {
    clearErr(f);
    const U = LV.editing, name = f.name.value.trim(), email = f.email?.value.trim(), phone = f.phone.value.trim();
    if (!name) return showErr(f, 'name', 'Enter a name.');
    if (!U && !/^\S+@\S+\.\S+$/.test(email)) return showErr(f, 'email', 'Enter their work email.');
    busy(f, true);
    try {
      if (U) {
        // Role only when it changed: a role change signs the person out everywhere.
        await API.patch(`/v1/users/${U.id}`, { name, phone: phone || null, receivesLeads: f.receives.checked, ...(f.role.value !== U.role && { role: f.role.value }) });
        closeModal(); toast(`${name} updated`);
      } else {
        const r = await API.post('/v1/users', { name, email, phone: phone || undefined, role: f.role.value, receivesLeads: f.receives.checked });
        showLinkResult(r.name, r.email, 'invite', r.invite);
      }
      if (LV.route === 'team') render();
    } catch (e) { busy(f, false); showErr(f, /email|exists/i.test(e.message) ? 'email' : /phone/i.test(e.message) ? 'phone' : 'name', e.message); }
  },
  async lead(f) {
    clearErr(f);
    const L = LV.editing;
    const name = f.name.value.trim(), phone = f.phone.value.trim(), email = f.email.value.trim(), budget = f.budget.value.replace(/\D/g, '');
    if (!name) return showErr(f, 'name', 'Enter a name.');
    if (!phone && !email) return showErr(f, 'phone', 'Enter a phone number or an email.');
    busy(f, true);
    try {
      if (L) {
        await API.patch(`/v1/leads/${L.id}`, { name, phone: phone || undefined, email: email || null, propertyId: f.propertyId.value || null, budget: budget ? +budget : null });
        closeModal(); toast('Lead updated'); render();
      } else {
        const r = await API.post('/v1/leads', { name, phone: phone || undefined, email: email || undefined, propertyId: f.propertyId.value || undefined, budget: budget ? +budget : undefined, source: f.source.value, note: f.note.value.trim() || undefined });
        closeModal();
        toast(r.duplicateOfExisting ? `${r.name} was already a lead. The new details were added there.` : `${r.name} added`, { type: r.duplicateOfExisting ? 'info' : 'ok' });
        go('lead-' + r.id);
      }
    } catch (e) { busy(f, false); showErr(f, /phone/i.test(e.message) ? 'phone' : 'name', e.message); }
  },
  async website(f) {
    clearErr(f);
    if (!f.consent.checked) return toast('The visitor has to tick the consent box.', { type: 'err' });
    const b = BUDGETS[f.budget.value];
    const body = { name: f.name.value.trim(), phone: f.phone.value.trim(), email: f.email.value.trim() || undefined, propertyId: f.propertyId.value || undefined, budget: b ? b.val : undefined, message: f.message.value.trim() || undefined, consent: true, formType: 'site_visit', submissionId: crypto.randomUUID(), page: '/crm-simulator' };
    if (!body.name) return showErr(f, 'name', 'Enter a name.');
    busy(f, true);
    try {
      await API.post('/v1/ingest/website', body, { headers: { 'x-site-key': window.B360?.siteKey || '' }, retry: false });
      closeModal();
      toast('Enquiry received. The worker is creating the lead…', { type: 'info' });
      const digits = body.phone.replace(/\D/g, '').slice(-10);
      for (let i = 0; i < 10; i++) {
        await new Promise(r => setTimeout(r, 700));
        const found = (await API.get('/v1/leads', { q: digits, limit: 1 })).items[0];
        if (found) { toast(`${found.name} is in the CRM${found.touch_count > 1 ? ' (matched an existing lead)' : ''}, assigned to ${found.assignee_name || 'nobody yet'}.`, { action: { label: 'Open', act: 'open-lead', id: found.id } }); if (['dashboard', 'leads'].includes(LV.route)) render(); return; }
      }
      toast('The enquiry is stored but not processed yet. Is the worker running?', { type: 'err' });
    } catch (e) { busy(f, false); toast(e.status === 401 ? 'The website key was rejected. Check WEBSITE_FORM_KEY.' : e.message, { type: 'err' }); }
  },
  async won(f) {
    const v = +f.value.value.replace(/\D/g, ''), L = LV.ld.lead;
    if (!v) return showErr(f, 'value', 'Enter the deal value.');
    busy(f, true);
    try {
      await API.patch(`/v1/leads/${L.id}`, { status: 'won', dealValue: v });
      if (f.note.value.trim()) await API.post(`/v1/leads/${L.id}/notes`, { body: f.note.value.trim() });
      closeModal(); toast(`Deal won: ${inr(v)}`); render();
    } catch (e) { busy(f, false); fail(e); }
  },
};

/* ---------- Actions ---------- */
function quickTime(v) {
  const now = Date.now();
  if (v === '1h') return nextSlot(1);
  if (v === 'eve') { const t = startOfDay(now) + 18 * HOUR; return t > now + 15 * MIN ? t : addDays(startOfDay(now), 1) + 11 * HOUR; }
  if (v === 'tom') return addDays(startOfDay(now), 1) + 11 * HOUR;
  return addDays(startOfDay(now), 2) + 11 * HOUR;
}
const leadId = () => LV.ld.lead.id;
const A = {
  nav: () => document.body.classList.toggle('nav-open'),
  go: el => go(el.dataset.to),
  reload: () => render(),
  'open-lead': el => { $('#sres').hidden = true; $('#q').value = ''; closeModal(); go('lead-' + el.dataset.id); },
  kpi: el => { Object.assign(LV.leads, { chip: el.dataset.chip }); resetPaging(); go('leads'); },
  chip: el => { LV.leads.chip = el.dataset.v; resetPaging(); render(); },
  'toggle-filter': () => { LV.leads.fopen = !LV.leads.fopen; render(); },
  'clear-filter': () => { Object.assign(LV.leads, { propertyId: '', assignedTo: '', source: '', range: '', q: '', chip: 'all' }); resetPaging(); render(); },
  lpage: el => {
    const f = LV.leads, d = +el.dataset.v;
    if (d > 0 && f.next) { f.cursors[f.page + 1] = f.next; f.page++; } else if (d < 0 && f.page > 0) f.page--;
    refetchLeads(); window.scrollTo({ top: 0, behavior: 'smooth' });
  },
  'prop-leads': el => { Object.assign(LV.leads, { chip: 'all', propertyId: el.dataset.id, fopen: true }); resetPaging(); go('leads'); },
  'member-leads': el => { Object.assign(LV.leads, { chip: 'all', assignedTo: el.dataset.id, fopen: true }); resetPaging(); go('leads'); },
  'add-lead': () => mLead(),
  'edit-lead': () => mLead(LV.ld.lead),
  enquiry: () => mWebsite(),
  'del-lead': () => {
    const L = LV.ld.lead;
    confirmBox({ title: 'Delete this lead?', body: `${L.name} will be removed from every list. The record is kept for audit and can be restored from the database.`, ok: 'Delete lead', danger: true,
      onOk: async () => { try { await API.del(`/v1/leads/${L.id}`); toast(`${L.name} deleted`); go('leads'); } catch (e) { fail(e); } } });
  },
  tab: el => { LV.ld.tab = el.dataset.v; render(); },
  outcome: el => {
    const v = el.dataset.v, d = LV.ld; d.outcome = d.outcome === v ? null : v;
    if (d.outcome && ['not_picked', 'busy', 'call_later'].includes(v) && !d.date) { const t = nextSlot(v === 'call_later' ? 24 : 2); d.date = dateVal(t); d.time = timeVal(t); }
    render();
  },
  quick: el => { const t = quickTime(el.dataset.v); LV.ld.date = dateVal(t); LV.ld.time = timeVal(t); render(); },
  'clear-followup': async () => { try { await API.patch(`/v1/leads/${leadId()}`, { nextActionAt: null }); Object.assign(LV.ld, { date: '', time: '' }); toast('Follow-up cleared'); render(); } catch (e) { fail(e); } },
  'save-call': async el => {
    const d = LV.ld, L = d.lead, t = d.date ? fromInputs(d.date, d.time) : null;
    if (t && !(t > Date.now() - MIN)) return toast('Pick a follow-up time in the future.', { type: 'err' });
    if (!d.outcome && !d.notes.trim() && !t) return toast('Pick a call result, write a note, or set a follow-up.', { type: 'err' });
    el.disabled = true;
    try {
      const call = d.outcome ? await API.post(`/v1/leads/${L.id}/calls`, { outcome: d.outcome, notes: d.notes.trim() || undefined, provider: 'device' }) : null;
      // The call is saved even if the recording fails to upload; it can be attached later from the Calls tab.
      if (call && d.recFile && EXT.uploadRec) await EXT.uploadRec(call.id, d.recFile);
      else if (d.notes.trim()) await API.post(`/v1/leads/${L.id}/notes`, { body: d.notes.trim() });
      if (d.outcome === 'not_interested') await API.patch(`/v1/leads/${L.id}`, { status: 'lost', lostReason: d.reason });
      else if (t) await API.patch(`/v1/leads/${L.id}`, { nextActionAt: new Date(t), ...(d.outcome === 'interested' && ['new', 'contacted'].includes(L.status) && { status: 'followup' }) });
      toast(d.outcome === 'not_interested' ? `${L.name} marked as Closed Lost` : t ? `Saved. Follow-up ${fmtWhen(t)}` : 'Saved');
      Object.assign(d, { outcome: null, notes: '', date: '', time: '', recFile: null });
      render();
    } catch (e) { el.disabled = false; fail(e); }
  },
  'add-note': async () => {
    const ta = $('#newnote'); if (!ta.value.trim()) return toast('Write a note first.', { type: 'err' });
    try { await API.post(`/v1/leads/${leadId()}/notes`, { body: ta.value.trim() }); toast('Note saved'); render(); } catch (e) { fail(e); }
  },
  'close-deal': () => mWon(LV.ld.lead),
  reopen: async () => { try { await API.patch(`/v1/leads/${leadId()}`, { status: 'followup' }); toast('Lead reopened'); render(); } catch (e) { fail(e); } },
  'fu-done': async el => { try { await API.patch(`/v1/leads/${el.dataset.id}`, { nextActionAt: null }); toast('Follow-up done'); render(); } catch (e) { fail(e); } },
  'fu-snooze': async el => { const t = Math.max(+el.dataset.at, Date.now()) + DAY; try { await API.patch(`/v1/leads/${el.dataset.id}`, { nextActionAt: new Date(t) }); toast(`Moved to ${fmtWhen(t)}`); render(); } catch (e) { fail(e); } },
  'new-key': () => openModal(`${head('New API key')}<form data-form="key" novalidate><div class="dlg-b fcol">
      <label class="field"><span>Source</span><select class="inp" name="sourceKey">${opts(['99acres', 'magicbricks', 'housing', 'google_ads', 'facebook', 'webhook', 'csv_import'].map(k => [k, srcLabel(k)]), '99acres')}</select></label>
      <label class="field"><span>Name</span><input class="inp" name="name" value="99acres feed" maxlength="120"></label></div>
      <div class="dlg-f"><button type="button" class="btn out" data-act="close-modal">Cancel</button><button class="btn pri">Create key</button></div></form>`, 'sm'),
  'key-active': async el => { try { await API.patch(`/v1/integrations/${el.dataset.id}`, { active: el.dataset.v === 'true' }); render(); } catch (e) { fail(e); } },
  reprocess: async () => { try { const r = await API.post('/v1/integrations/events/reprocess', {}); toast(`${r.requeued} message${r.requeued === 1 ? '' : 's'} queued again`); render(); } catch (e) { fail(e); } },
  logout: async () => { await API.logout().catch(() => {}); location.hash = ''; showLogin(); },
  forgot: () => showForgot($('#auth input[name=email]')?.value.trim() || ''),
  'to-login': () => showLogin('', $('#auth input[name=email]')?.value.trim() || ''),
  'to-signup': () => showSignup('', { email: $('#auth input[name=email]')?.value.trim() || '' }),
  'to-code': () => showCode(),
  'join-copy': async el => { try { await navigator.clipboard.writeText(el.dataset.code); toast('Code copied'); } catch { toast(`Code: ${el.dataset.code}`); } },
  'join-reject': el => confirmBox({ title: `Reject ${el.dataset.name}?`, body: 'Their request and code are deleted. They can ask again later.', ok: 'Reject', danger: true,
    onOk: async () => { try { await API.del(`/v1/users/signup-requests/${el.dataset.id}`); toast('Request rejected'); render(); } catch (e) { fail(e); } } }),
  'add-prop': () => mProperty(),
  'edit-prop': el => mProperty(LV.props.find(p => p.id === el.dataset.id)),
  'add-member': () => mMember(),
  'edit-member': el => mMember(LV.users.find(u => u.id === el.dataset.id)),
  'pw-link': el => {
    const U = LV.users.find(u => u.id === el.dataset.id), invited = !U.password_set_at;
    confirmBox({ title: invited ? `Resend ${U.name}'s invite?` : `Reset ${U.name}'s password?`,
      body: invited ? 'A new invitation link replaces the old one.' : `${U.name.split(' ')[0]} gets a link to choose a new password. Their current password keeps working until they use it.`,
      ok: invited ? 'Send new invite' : 'Send reset link',
      onOk: async () => { try { const r = await API.post(`/v1/users/${U.id}/password-link`); showLinkResult(U.name, U.email, r.purpose, r); } catch (e) { fail(e); } } });
  },
  'member-active': el => {
    const U = LV.users.find(u => u.id === el.dataset.id), on = el.dataset.v === 'true';
    const go2 = async () => { try { await API.patch(`/v1/users/${U.id}`, { active: on }); toast(on ? `${U.name} can sign in again` : `${U.name} is deactivated`); render(); } catch (e) { fail(e); } };
    if (on) return go2();
    confirmBox({ title: `Deactivate ${U.name}?`, body: `${U.name.split(' ')[0]} is signed out everywhere, can't sign in, and stops receiving new leads. Their leads and history stay. You can reactivate them later.`, ok: 'Deactivate', danger: true, onOk: go2 });
  },
  'copy-link': async () => { const i = $('#pwlink'); try { await navigator.clipboard.writeText(i.value); toast('Link copied'); } catch { i.select(); toast('Press Ctrl+C / Cmd+C to copy', { type: 'info' }); } },
  'close-modal': () => closeModal(),
  'confirm-ok': () => { const f = confirmFn; confirmFn = null; closeModal(); f && f(); },
};
FORMS.key = async f => {
  busy(f, true);
  try {
    const r = await API.post('/v1/integrations', { sourceKey: f.sourceKey.value, name: f.name.value.trim() });
    openModal(`${head('Copy this key now')}<div class="dlg-b fcol"><p class="small muted">It is shown only once. Send it with each request as the <code>X-Api-Key</code> header.</p><input class="inp" readonly value="${esc(r.apiKey)}" onfocus="this.select()" autofocus></div><div class="dlg-f"><button class="btn pri" data-act="close-modal">Done</button></div>`, 'sm');
    if (LV.route === 'channels') render();
  } catch (e) { busy(f, false); fail(e); }
};

/* ---------- Typing and selects ---------- */
const IN = {
  'prop-title': el => { const c = el.form.code; if (c.dataset.auto) c.value = codeFrom(el.value); },
  'prop-price': el => { const n = parsePrice(el.value), h = $('#prop-price-hint'); if (h) h.textContent = el.value.trim() ? (Number.isFinite(n) && n > 0 ? `= ₹${num(n)} (${inrShort(n)})` : 'Write it like 2.8 Cr, 95 L or 9500000') : 'Type in crore (Cr) or lakh (L)'; },
  'leads-q': el => { LV.leads.q = el.value; resetPaging(); refetchLeads(); },
  'ld-notes': el => { LV.ld.notes = el.value; },
  'ld-date': el => { LV.ld.date = el.value; if (!LV.ld.time) { LV.ld.time = '11:00'; const t = $('[data-in="ld-time"]'); if (t) t.value = '11:00'; } },
  'ld-time': el => { LV.ld.time = el.value; },
  'ld-reason': el => { LV.ld.reason = el.value; },
};
const CH = {
  lf: el => { LV.leads[el.dataset.k] = el.value; resetPaging(); render(); },
  'fu-who': el => { LV.fu.who = el.value; render(); },
  assign: async el => { try { await API.patch(`/v1/leads/${leadId()}`, { assignedTo: el.value || null }); toast(el.value ? `Assigned to ${userName(el.value)}` : 'Unassigned'); render(); } catch (e) { fail(e); render(); } },
  status: async el => { try { await API.patch(`/v1/leads/${leadId()}`, { status: el.value }); toast(`Status: ${STATUS[el.value].label}`); render(); } catch (e) { fail(e); render(); } },
};

/* ---------- Global search ---------- */
let sTimer;
function searchLeads() {
  clearTimeout(sTimer);
  const q = $('#q').value.trim(), box = $('#sres');
  if (q.length < 2) { box.hidden = true; return; }
  sTimer = setTimeout(async () => {
    try {
      const r = await API.get('/v1/leads', { q, limit: 7 });
      if ($('#q').value.trim() !== q) return;
      box.hidden = false;
      box.innerHTML = r.items.length ? r.items.map((l, i) => `<button data-act="open-lead" data-id="${l.id}" class="${i === 0 ? 'hl' : ''}">${avatar(l.name, 'sm')}<div><b>${esc(l.name)}</b><div class="small muted">${fmtPh(l.phone)} · ${esc(l.property_title || srcLabel(l.first_source))}</div></div></button>`).join('') : `<div class="empty small">No leads match “${esc(q)}”. Search by name, phone digits or email.</div>`;
    } catch (e) { fail(e); }
  }, 250);
}

/* ---------- Wiring ---------- */
document.addEventListener('click', e => {
  if (e.target.matches('[data-scrim]')) return closeModal();
  if (!e.target.closest('#pop') && !e.target.closest('[data-act="bell"]')) closePop();
  if (!e.target.closest('.search')) $('#sres').hidden = true;
  if (e.target.closest('.toast button')) e.target.closest('.toast').remove();
  const el = e.target.closest('[data-act]');
  if (el && A[el.dataset.act]) { e.preventDefault(); A[el.dataset.act](el, e); return; }
  const row = e.target.closest('tr[data-lead]');
  if (row) go('lead-' + row.dataset.lead);
});
document.addEventListener('input', e => {
  if (e.target.id === 'q') return searchLeads();
  const k = e.target.dataset.in; if (k && IN[k]) IN[k](e.target);
});
document.addEventListener('change', e => { const k = e.target.dataset.ch; if (k && CH[k]) CH[k](e.target); });
document.addEventListener('submit', e => { const f = e.target.dataset.form; if (f && FORMS[f]) { e.preventDefault(); FORMS[f](e.target); } });
document.addEventListener('keydown', e => {
  if (e.key === 'Escape') { if ($('#modal').innerHTML) closeModal(); closePop(); $('#sres').hidden = true; }
  if (e.target.id === 'q' && e.key === 'Enter') { const b = $('#sres button'); if (b) b.click(); }
  if (e.key === '/' && !/INPUT|TEXTAREA|SELECT/.test(document.activeElement.tagName)) { e.preventDefault(); $('#q').focus(); }
});
window.addEventListener('hashchange', () => { const l = linkInHash(); if (l) showSetPassword(l); else render(); });
window.addEventListener('resize', closePop);

/* ---------- Shared with live-appts.js and live-notify.js ---------- */
window.LIVE = {
  LV, EXT, A, FORMS, IN, CH, PAGES_LIVE, OUT, render, go, fail, ph, opts, empty, badge, callLink, userName, isMgr, ms, fmtPh,
  openPop, closePop, confirmBox, busy, propOf, propLabel,
  /** Resume the session from the refresh cookie, or ask to sign in. Called by the last script to load. */
  async start() {
    const link = linkInHash();
    if (link) return showSetPassword(link);
    const s = await API.resume();
    if (s) await signedIn(s.user).catch(e => showLogin(e.message));
    else showLogin();
  },
};
}
