/* In-app alerts while the CRM is open: the bell, pop-ups with a sound, and system notifications
   when the CRM is in a background tab. The server writes the alerts; this page polls for new ones.
   With several CRM tabs open, one tab (the leader) polls and shares what it finds, so each alert
   rings once. Loaded last: starts the app at the bottom. */
{
const { LV, EXT, A, CH, render, go, fail, ms, openPop, closePop } = LIVE;

const POLL_MS = 30_000;
const LEASE_MS = 90_000; // a background tab's timers can slow to once a minute
const SOUND_KEY = 'b360-sound';
const tabId = Math.random().toString(36).slice(2);
/* Tabs share polling only with tabs signed in as the same person. */
let chan = null, LEASE_KEY = '', RANG_KEY = '';
const N = { on: false, items: [], unread: 0, lastId: 0, timer: null };

const KIND = {
  appointment_soon: ['clock', '#fff4e5', '#c2570c'], appointment_overdue: ['alert', '#fef1f1', '#c02626'],
  appointment_booked: ['calCheck', '#e6f7ec', '#17803d'], appointment_moved: ['clock', '#eef4ff', '#2f5bd3'],
  appointment_cancelled: ['x', '#f2f3f5', '#596070'], lead_assigned: ['users', '#f1ecff', '#6d28d9'], followup_due: ['phone', '#fef1f1', '#c02626'], signup_request: ['users', '#eef2fa', '#103492'],
};

/* ---------- Which tab polls ---------- */
function lease() { try { return JSON.parse(localStorage.getItem(LEASE_KEY) || 'null'); } catch { return null; } }
function amLeader() {
  if (!chan) return true; // no way to share: every tab polls for itself
  const l = lease(), now = Date.now();
  if (!l || l.until < now || l.id === tabId) { localStorage.setItem(LEASE_KEY, JSON.stringify({ id: tabId, until: now + LEASE_MS })); return lease()?.id === tabId; }
  return false;
}
function resign() { if (LEASE_KEY && lease()?.id === tabId) localStorage.removeItem(LEASE_KEY); }

/* ---------- Polling ---------- */
async function tick(force) {
  if (!N.on || !LV.me) return;
  if (!force && !amLeader()) return;
  try {
    const r = await API.get('/v1/notifications', N.lastId ? { after: N.lastId } : {});
    const fresh = r.items.filter(n => n.id > N.lastId);
    absorb(fresh, r.unread);
    if (fresh.length) { chan?.postMessage({ t: 'new', items: fresh, unread: r.unread }); announce(fresh); }
    else chan?.postMessage({ t: 'count', unread: r.unread, lastId: N.lastId });
  } catch (e) { if (e.status === 401) stop(); }
}
function absorb(fresh, unread) {
  if (fresh.length) {
    N.items = [...fresh, ...N.items.filter(n => !fresh.some(f => f.id === n.id))].sort((a, b) => b.id - a.id).slice(0, 60);
    N.lastId = Math.max(N.lastId, ...fresh.map(n => n.id));
  }
  N.unread = unread;
  paintBell();
}
function onShared({ data: m }) {
  if (!N.on) return;
  if (m.t === 'new') { absorb(m.items.filter(n => n.id > N.lastId), m.unread); if (!document.hidden) announce(m.items); }
  if (m.t === 'count') { N.unread = m.unread; paintBell(); }
  if (m.t === 'read') { N.items.forEach(n => { if (m.all || m.ids.includes(n.id)) n.read_at = n.read_at || new Date().toISOString(); }); N.unread = m.unread; paintBell(); }
}

/* ---------- Showing an alert ---------- */
/** One tab claims each alert: the visible one shows a pop-up, otherwise the leader posts a system notification. */
function claim(id) {
  const rung = +localStorage.getItem(RANG_KEY) || 0;
  if (rung >= id) return false;
  localStorage.setItem(RANG_KEY, String(id));
  return true;
}
function announce(list) {
  const items = [...list].sort((a, b) => a.id - b.id).slice(-3);
  if (!items.length) return;
  const top = items[items.length - 1].id;
  if (!document.hidden) {
    if (!claim(top)) return;
    for (const n of items) toast(n.title, { type: 'info', action: n.lead_id ? { label: 'Open', act: 'notif-open', id: n.id } : undefined });
    ding();
    return;
  }
  // Hidden: give a visible tab a moment to claim it, then post a system notification.
  setTimeout(() => { if (claim(top)) { items.forEach(systemNote); ding(); } }, 600);
}
async function systemNote(n) {
  if (!('Notification' in window) || Notification.permission !== 'granted') return;
  try {
    const reg = await navigator.serviceWorker?.getRegistration();
    const opts = { body: n.body || '', tag: 'b360-' + n.id, icon: 'icons/icon-192.png', badge: 'icons/icon-192.png', data: { id: n.id, leadId: n.lead_id, appointmentId: n.appointment_id } };
    if (reg) await reg.showNotification(n.title, opts);
    else new Notification(n.title, opts).onclick = () => { window.focus(); openAlert(n); };
  } catch { /* the bell still has it */ }
}

/* Two short tones made in the page, so there is no audio file to load. Browsers allow sound only
   after the person has clicked something on the page, so the audio is unlocked on the first click. */
let ac = null;
const soundOn = () => localStorage.getItem(SOUND_KEY) !== 'off';
document.addEventListener('pointerdown', () => { if (!ac && (window.AudioContext || window.webkitAudioContext)) ac = new (window.AudioContext || window.webkitAudioContext)(); else ac?.resume?.(); }, { capture: true });
function ding() {
  if (!soundOn() || !ac) return;
  const t0 = ac.currentTime;
  [[880, 0], [1320, 0.18]].forEach(([f, at]) => {
    const o = ac.createOscillator(), g = ac.createGain();
    o.type = 'sine'; o.frequency.value = f;
    g.gain.setValueAtTime(0.0001, t0 + at); g.gain.exponentialRampToValueAtTime(0.25, t0 + at + 0.02); g.gain.exponentialRampToValueAtTime(0.0001, t0 + at + 0.16);
    o.connect(g).connect(ac.destination); o.start(t0 + at); o.stop(t0 + at + 0.18);
  });
}

/* ---------- Bell ---------- */
EXT.bellHtml = () => ic('bell') + (N.unread ? `<span class="dot">${N.unread > 9 ? '9+' : N.unread}</span>` : '');
function paintBell() {
  const b = $('#bell'); if (!b || !LV.me) return;
  b.innerHTML = EXT.bellHtml();
  b.setAttribute('aria-label', N.unread ? `Notifications, ${N.unread} unread` : 'Notifications');
  if (LV.popFor === b) bellMenu(b);
}
function bellMenu(el) {
  const today = N.items.filter(n => sameDay(ms(n.created_at), Date.now())), earlier = N.items.filter(n => !today.includes(n));
  const row = n => { const [i, bg, fg] = KIND[n.kind] || KIND.lead_assigned; return `<button data-act="notif-open" data-id="${n.id}" class="${n.read_at ? '' : 'unread'}"><span class="ni" style="background:${bg};color:${fg}">${ic(i)}</span><div><b class="small">${esc(n.title)}</b><small>${n.body ? esc(n.body) + ' · ' : ''}${ago(ms(n.created_at))}</small></div></button>`; };
  const group = (t, l) => l.length ? `<div class="ngroup">${t}</div>${l.map(row).join('')}` : '';
  openPop(el, `<div class="nhead"><h4>Notifications</h4>${N.unread ? '<button class="link" data-act="notif-all">Mark all read</button>' : ''}</div>
    <div class="nlist">${N.items.length ? group('Today', today) + group('Earlier', earlier) : '<div class="empty small">No notifications yet. Reminders, new leads and bookings show up here.</div>'}</div>
    ${'Notification' in window && Notification.permission === 'default' ? `<button class="nperm" data-act="notif-enable">${ic('bell')}<span>Get alerts when the CRM is in the background</span></button>` : ''}`, 'notif');
}
async function markRead(body) {
  try {
    const r = await API.post('/v1/notifications/read', body);
    N.items.forEach(n => { if (body.all || body.ids.includes(n.id)) n.read_at = n.read_at || new Date().toISOString(); });
    N.unread = r.unread; paintBell();
    chan?.postMessage({ t: 'read', ids: body.ids || [], all: !!body.all, unread: r.unread });
  } catch (e) { fail(e); }
}
function openAlert(n) {
  if (!n.read_at) markRead({ ids: [n.id] });
  closePop();
  if (n.appointment_id && /^appointment_(soon|overdue)$/.test(n.kind)) { go('lead-' + n.lead_id); EXT.openAppt?.(n.appointment_id); return; }
  if (n.kind === 'signup_request') { go('requests'); return; }
  if (n.lead_id) go('lead-' + n.lead_id);
}
Object.assign(A, {
  bell: el => { if (LV.popFor === el) return closePop(); bellMenu(el); tick(true); },
  'notif-open': async el => {
    const id = +el.dataset.id;
    const n = N.items.find(x => x.id === id);
    if (n) openAlert(n);
  },
  'notif-all': () => markRead({ all: true }),
  'notif-enable': () => enableSystem(),
  'notif-test': () => {
    toast('This is how an alert looks.', { type: 'info' }); ding();
    if ('Notification' in window && Notification.permission === 'granted') systemNote({ id: Date.now(), title: 'Bridl360 test alert', body: 'System notifications are working.' });
  },
});
CH['sound-toggle'] = el => { localStorage.setItem(SOUND_KEY, el.checked ? 'on' : 'off'); if (el.checked) ding(); };
// Clicking a system notification: the service worker focuses this tab and passes the alert on.
navigator.serviceWorker?.addEventListener('message', ({ data }) => {
  if (data?.t !== 'open') return;
  const n = N.items.find(x => x.id === data.id) || { id: data.id, lead_id: data.leadId, appointment_id: data.appointmentId, kind: 'appointment_soon', read_at: null };
  openAlert(n);
});

/* ---------- Settings ---------- */
const isIOS = /iP(hone|ad|od)/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
const standalone = matchMedia('(display-mode: standalone)').matches || navigator.standalone;
async function enableSystem() {
  if (!('Notification' in window)) return toast(isIOS && !standalone ? 'On iPhone, add the CRM to your Home Screen first (Share → Add to Home Screen), then open it from there.' : 'This browser can’t show system notifications. You still get pop-ups in the page.', { type: 'info' });
  const p = await Notification.requestPermission();
  toast(p === 'granted' ? 'Notifications are on for this browser.' : 'Notifications are blocked. Allow them in the browser’s site settings to turn them on.', { type: p === 'granted' ? 'ok' : 'err' });
  if (LV.route === 'settings') render();
  if (LV.popFor) closePop();
}
EXT.settingsCard = () => {
  const p = 'Notification' in window ? Notification.permission : 'unsupported';
  const state = p === 'granted' ? '<span class="b b-green">On for this browser</span>' : p === 'denied' ? '<span class="b b-red">Blocked</span>' : p === 'default' ? '<span class="b b-gray">Off</span>' : '<span class="b b-gray">Not available here</span>';
  return `<section class="card"><h2 style="margin-bottom:4px">Notifications</h2>
    <p class="small muted" style="margin-bottom:14px">While the CRM is open you get a pop-up and a sound for appointment reminders, new leads assigned to you, bookings and follow-ups that are due. Closed CRM tabs get nothing; everything waits in the bell.</p>
    <div class="nset"><div><b>Alerts in the background</b><div class="small muted">A system notification when the CRM tab isn't in front.</div></div>${state}</div>
    ${p === 'default' ? `<button class="btn out sm" data-act="notif-enable">${ic('bell')}Turn on</button>` : ''}
    ${p === 'denied' ? '<p class="small muted">Click the lock icon next to the address, then allow Notifications for this site.</p>' : ''}
    ${p === 'unsupported' && isIOS && !standalone ? '<p class="small muted">On iPhone: tap Share, then <b>Add to Home Screen</b>, and open the CRM from there to allow notifications (iOS 16.4 or later).</p>' : ''}
    <label class="chk nset"> <input type="checkbox" data-ch="sound-toggle" ${soundOn() ? 'checked' : ''}> Play a sound with alerts on this device</label>
    <button class="btn ghost sm" data-act="notif-test">Send a test alert</button></section>`;
};

/* ---------- Start and stop with the session ---------- */
async function start() {
  N.on = true; N.items = []; N.lastId = 0; N.unread = 0;
  LEASE_KEY = `b360-notify-leader-${LV.me.id}`; RANG_KEY = `b360-notify-rang-${LV.me.id}`;
  chan?.close();
  chan = 'BroadcastChannel' in window ? new BroadcastChannel(`b360-notify-${LV.me.id}`) : null;
  if (chan) chan.onmessage = onShared;
  try {
    const r = await API.get('/v1/notifications'); // what was already there: shown in the bell, not announced
    absorb(r.items, r.unread);
  } catch { /* try again on the next tick */ }
  clearInterval(N.timer);
  N.timer = setInterval(tick, POLL_MS);
}
function stop() { N.on = false; clearInterval(N.timer); resign(); chan?.close(); chan = null; N.items = []; N.unread = 0; }
EXT.onSignedIn = start;
EXT.onSignedOut = stop;
document.addEventListener('visibilitychange', () => { if (!document.hidden) tick(true); });
addEventListener('pagehide', resign);
if ('serviceWorker' in navigator && isSecureContext) navigator.serviceWorker.register('sw.js').catch(() => {});

LIVE.start();
}
