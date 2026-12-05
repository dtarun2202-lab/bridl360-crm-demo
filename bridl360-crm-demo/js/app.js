/* App shell: routing, sidebar, search, notifications, toasts, and every click/input handler. */
{
const NAV = [
  ['dashboard', 'Dashboard', 'home'], ['leads', 'All Leads', 'users'], ['followups', 'Follow-ups', 'repeat'],
  ['appointments', 'Appointments', 'calCheck'], ['calendar', 'Calendar', 'cal'], ['properties', 'Properties', 'building'],
  ['team', 'Sales Team', 'team'], ['reports', 'Reports', 'chart'], ['settings', 'Settings', 'sliders'],
];
const LOGO = `<svg viewBox="0 0 40 32" aria-hidden="true"><path d="M4 17 20 4l16 13" stroke="#f26b1d" stroke-width="3.4" fill="none" stroke-linecap="round" stroke-linejoin="round"/><path d="M9 14.5V28h22V14.5" stroke="#f26b1d" stroke-width="3.4" fill="none" stroke-linejoin="round"/><path d="M27 9V4.5h4.2V12" stroke="#f26b1d" stroke-width="3" fill="none"/><rect x="16.5" y="18" width="7" height="10" rx="1" fill="#f26b1d"/></svg>`;

function parseHash() {
  const h = decodeURIComponent(location.hash.slice(1)) || 'dashboard';
  if (h.startsWith('lead-')) return ['lead', h.slice(5)];
  return [PAGES[h] ? h : 'dashboard', null];
}

window.render = function render() {
  const [r, param] = parseHash();
  const changed = r !== ui.route || param !== ui.param;
  ui.route = r; ui.param = param;
  $('#main').innerHTML = PAGES[r](param);
  renderSide(); renderBell();
  if (changed) { window.scrollTo(0, 0); document.body.classList.remove('nav-open'); closePop(); stopPlayer(); }
  syncPlayer();
  if (ui.afterRender) { const f = ui.afterRender; ui.afterRender = null; f(); }
};
window.go = to => { if (location.hash.slice(1) === to) render(); else location.hash = to; };

function renderSide() {
  const due = callbacks().filter(a => a.at <= endOfDay(Date.now())).length;
  const active = ui.route === 'lead' ? 'leads' : ui.route;
  const who = S.viewAs === 'all' ? TEAM[0] : member(S.viewAs);
  $('#side').innerHTML = `<a class="logo" href="#dashboard">${LOGO}<b>Bridl360</b></a>
  <nav class="nav">${NAV.map(([id, label, icon]) => `<a href="#${id}" class="${active === id ? 'on' : ''}">${ic(icon)}<span>${label}</span>${id === 'followups' && due ? `<span class="cnt">${due}</span>` : ''}</a>`).join('')}</nav>
  <div class="me">${avatar(who.name)}<div><b>${esc(who.name)}</b><span>${esc(S.viewAs === 'all' ? who.role : who.role + ' view')}</span></div></div>`;
}

/* ---------- Notifications ---------- */
function notifications() {
  const now = Date.now(), out = [];
  for (const l of myLeads()) if (l.isNew) out.push({ k: 'new', sort: 0, at: l.createdAt, id: l.id, t: `New website enquiry: ${l.name}`, s: `${prop(l.propertyId).name} · ${ago(l.createdAt)}` });
  for (const a of callbacks()) if (a.at <= endOfDay(now)) { const l = leadById(a.leadId); out.push({ k: a.at < now ? 'over' : 'due', sort: a.at < now ? 1 : 2, at: a.at, id: l.id, t: `${a.at < now ? 'Overdue callback' : 'Callback'}: ${l.name}`, s: `${fmtWhen(a.at)} · ${fmtPhone(l.phone)}` }); }
  for (const a of visits()) if (a.status === 'scheduled' && sameDay(a.at, now)) { const l = leadById(a.leadId); out.push({ k: 'visit', sort: 3, at: a.at, id: l.id, t: `${APPT_TYPE[a.type].label} today: ${l.name}`, s: `${fmtTime(a.at)} · ${prop(l.propertyId).name}` }); }
  return out.sort((a, b) => a.sort - b.sort || a.at - b.at);
}
function renderBell() {
  const n = notifications().length;
  $('#bell').innerHTML = ic('bell') + (n ? `<span class="dot">${n > 9 ? '9+' : n}</span>` : '');
}
const NI = { new: ['globe', '#eef4ff', '#2f5bd3'], over: ['alert', '#fef1f1', '#c02626'], due: ['phone', '#fff3ea', '#e05a0e'], visit: ['pin', '#ecfdf3', '#15803d'] };

/* ---------- Popovers, toasts ---------- */
function openPop(anchor, html, cls = '') {
  const r = anchor.getBoundingClientRect();
  $('#pop').innerHTML = `<div class="menu ${cls}" role="menu">${html}</div>`;
  const m = $('#pop .menu'); const w = m.offsetWidth, h = m.offsetHeight;
  let left = Math.min(r.right - w, innerWidth - w - 12); left = Math.max(12, left);
  let top = r.bottom + 6; if (top + h > innerHeight - 12) top = Math.max(12, r.top - h - 6);
  Object.assign(m.style, { left: left + 'px', top: top + 'px' });
  ui.popFor = anchor;
}
window.closePop = () => { $('#pop').innerHTML = ''; ui.popFor = null; };
window.toast = function (msg, { type = 'ok', action } = {}) {
  const t = document.createElement('div');
  t.className = 'toast ' + type;
  t.innerHTML = `${ic(type === 'err' ? 'alert' : type === 'info' ? 'bell' : 'checkCircle')}<span>${esc(msg)}</span>${action ? `<button data-act="${action.act}" data-id="${esc(action.id || '')}" data-to="${esc(action.to || '')}">${esc(action.label)}</button>` : ''}`;
  $('#toasts').append(t);
  setTimeout(() => t.remove(), 5200);
};

/* ---------- Global search ---------- */
function searchResults(q) {
  const s = q.trim().toLowerCase(), d = q.replace(/\D/g, '');
  if (!s) return [];
  const leads = myLeads().filter(l => l.name.toLowerCase().includes(s) || (d.length >= 3 && l.phone.includes(d)) || prop(l.propertyId).name.toLowerCase().includes(s) || l.email.includes(s)).slice(0, 7);
  const props = PROPERTIES.filter(p => (p.name + ' ' + p.location).toLowerCase().includes(s)).slice(0, 3);
  return [...leads.map(l => ({ act: 'open-lead', id: l.id, html: `${avatar(l.name, 'sm')}<div><b>${esc(l.name)}</b><div class="small muted">${fmtPhone(l.phone)} · ${esc(prop(l.propertyId).name)}</div></div>` })),
    ...props.map(p => ({ act: 'prop-leads', id: p.id, html: `<span class="av sm" style="background:var(--brand-50);color:var(--brand2)">${ic('building')}</span><div><b>${esc(p.name)}</b><div class="small muted">Property · ${esc(p.location)}</div></div>` }))];
}
function renderSearch() {
  const q = $('#q').value, box = $('#sres');
  const res = searchResults(q);
  if (!q.trim()) { box.hidden = true; return; }
  box.hidden = false;
  box.innerHTML = res.length ? res.map((r, i) => `<button data-act="${r.act}" data-id="${r.id}" class="${i === 0 ? 'hl' : ''}">${r.html}</button>`).join('') : `<div class="empty small">No leads or properties match “${esc(q)}”.</div>`;
}

/* ---------- Click actions ---------- */
const A = window.ACT = {
  nav: () => document.body.classList.toggle('nav-open'),
  go: el => go(el.dataset.to),
  'open-lead': el => { $('#sres').hidden = true; $('#q').value = ''; closeModal(); go('lead-' + el.dataset.id); },
  'prop-leads': el => { $('#sres').hidden = true; $('#q').value = ''; Object.assign(ui.leads, { chip: 'all', prop: el.dataset.id, page: 1, fopen: true }); go('leads'); },
  bell: el => {
    if (ui.popFor === el) return closePop();
    const list = notifications();
    openPop(el, `<h4>Notifications</h4>${list.length ? list.map(n => { const [i, bg, fg] = NI[n.k]; return `<button data-act="open-lead" data-id="${n.id}"><span class="ni" style="background:${bg};color:${fg}">${ic(i)}</span><div><b class="small">${esc(n.t)}</b><small>${esc(n.s)}</small></div></button>`; }).join('') : '<div class="empty small">You are all caught up.</div>'}`, 'notif');
  },
  'sort-score': () => { Object.assign(ui.leads, { sort: 'score', chip: 'all', page: 1 }); go('leads'); },
  kpi: el => { Object.assign(ui.leads, { chip: el.dataset.chip, page: 1 }); go(el.dataset.to); },

  /* Leads list */
  chip: el => { ui.leads.chip = el.dataset.v; ui.leads.page = 1; render(); },
  'toggle-filter': () => { ui.leads.fopen = !ui.leads.fopen; render(); },
  'clear-filter': () => { Object.assign(ui.leads, { prop: '', member: '', source: '', range: '', q: '', page: 1 }); render(); },
  sort: el => { const v = el.dataset.v; ui.leads.sort = ui.leads.sort === v ? v + '-r' : v; render(); },
  page: el => { ui.leads.page = +el.dataset.v; renderLeadsTable(); },
  'lead-menu': el => {
    if (ui.popFor === el) return closePop();
    const id = el.dataset.id;
    openPop(el, `<button data-act="open-lead" data-id="${id}">${ic('eye')}View details</button><button data-act="call" data-id="${id}">${ic('phone')}Call now</button><button data-act="edit-lead" data-id="${id}">${ic('edit')}Edit lead</button><button data-act="book" data-id="${id}">${ic('calCheck')}Book appointment</button><button class="danger" data-act="del-lead" data-id="${id}">${ic('trash')}Delete</button>`);
  },
  'add-lead': () => mLeadForm(),
  'edit-lead': el => { closePop(); mLeadForm(leadById(el.dataset.id || ui.param)); },
  'del-lead': el => {
    closePop(); const L = leadById(el.dataset.id);
    mConfirm({ title: 'Delete this lead?', body: `${L.name} and their call history and appointments will be removed from this demo. You can bring everything back with Settings → Reset demo data.`, ok: 'Delete lead', danger: true, onOk: () => { deleteLead(L.id); if (ui.route === 'lead') go('leads'); commit(); toast(`${L.name} deleted`); } });
  },
  enquiry: () => mEnquiry(),

  /* Lead detail */
  tab: el => { ui.ld.tab = el.dataset.v; render(); },
  outcome: el => { const v = el.dataset.v; ui.ld.outcome = ui.ld.outcome === v ? null : v; if (v === 'not_picked' && ui.ld.outcome) { const t = nextSlot(1); ui.ld.date = dateVal(t); ui.ld.time = timeVal(t); } render(); },
  quick: el => { const t = quickTime(el.dataset.v); ui.ld.date = dateVal(t); ui.ld.time = timeVal(t); render(); },
  'set-reminder': () => {
    const L = leadById(ui.ld.id), t = fromInputs(ui.ld.date, ui.ld.time);
    if (!(t > Date.now() - MIN)) return toast('Pick a follow-up time in the future.', { type: 'err' });
    if (ui.ld.outcome) logCall(L, ui.ld.outcome, ui.ld.notes, ui.ld.dur); else addNote(L, ui.ld.notes);
    scheduleCallback(L, t, ui.ld.outcome ? '' : ui.ld.notes);
    resetLd(); commit();
    toast(`Reminder set: call ${L.name.split(' ')[0]} ${fmtWhen(t)}`);
  },
  'save-call': () => {
    const L = leadById(ui.ld.id);
    if (!ui.ld.outcome) return toast('Select a call status first.', { type: 'err' });
    logCall(L, ui.ld.outcome, ui.ld.notes, ui.ld.dur); resetLd(); commit(); toast('Call logged');
  },
  'save-note': () => {
    const L = leadById(ui.ld.id);
    if (!ui.ld.notes.trim()) return toast('Write a note first.', { type: 'err' });
    addNote(L, ui.ld.notes); ui.ld.notes = ''; commit(); toast('Note saved');
  },
  'add-note': () => { const ta = $('#newnote'); const L = leadById(ui.ld.id); if (!ta.value.trim()) return toast('Write a note first.', { type: 'err' }); addNote(L, ta.value); commit(); toast('Note saved'); },
  'mark-lost': () => {
    const L = leadById(ui.ld.id);
    logCall(L, 'not_interested', ui.ld.notes, ui.ld.dur);
    closeDeal(L, { result: 'lost', reason: ui.ld.reason });
    resetLd(); commit(); toast(`${L.name} marked as Closed Lost`);
  },
  book: el => { closePop(); const L = leadById(el.dataset.id || ui.ld?.id); if (isClosed(L)) return toast('Reopen this lead before booking.', { type: 'err' }); if (ui.route !== 'lead') return mBook(L, {}); if (ui.ld.outcome === 'not_interested') return toast('This call was marked Not Interested.', { type: 'err' }); mBook(L, { withCall: !!(ui.ld.outcome || ui.ld.dur) }); },
  'close-deal': el => mClose(leadById(el.dataset.id || ui.ld.id), {}),
  reopen: () => { const L = leadById(ui.ld.id); reopen(L); commit(); toast(`${L.name} is open again`); },
  call: el => {
    closePop(); const id = el.dataset.id;
    if (ui.route !== 'lead' || ui.param !== id) { ui.afterRender = () => mCalling(leadById(id)); go('lead-' + id); }
    else mCalling(leadById(id));
  },
  'end-call': async el => {
    el.disabled = true;
    const secs = ui.callSecs || 0, recOn = S.settings.callMode === 'cloud' && S.settings.autoRec;
    clearInterval(callTimer);
    let rec = null;
    if (recOn) {
      const blob = await Mic.stop();
      if (blob) { const id = uid('r'); await RecDB.put(id, blob); rec = { id, kind: 'mic', dur: Math.max(1, secs) }; }
      else rec = { id: null, kind: 'sample', dur: Math.max(secs, 30) };
    }
    closeModal();
    ui.ld.dur = secs; ui.ld.tab = 'overview'; if (rec) ui.ld.rec = rec;
    ui.afterRender = () => { const s = $('#callSec'); if (s) { s.scrollIntoView({ behavior: 'smooth', block: 'center' }); s.classList.add('pulse'); } };
    render(); toast(`Call ended after ${fmtDur(secs)}.${rec ? ' Recording saved.' : ''} Now record what happened.`, { type: 'info' });
  },
  'appt-done': el => {
    const a = S.appts.find(x => x.id === el.dataset.id); a.status = 'done';
    const L = leadById(a.leadId);
    if (a.type === 'callback') { commit(); toast('Callback marked done'); return; }
    commit(); mClose(L, { fromVisit: true });
  },
  'appt-missed': el => { const a = S.appts.find(x => x.id === el.dataset.id); a.status = 'missed'; commit(); toast('Marked as missed'); },
  'appt-cancel': el => { const a = S.appts.find(x => x.id === el.dataset.id); a.status = 'cancelled'; commit(); toast('Cancelled'); },
  'appt-move': el => { const a = S.appts.find(x => x.id === el.dataset.id); mBook(leadById(a.leadId), { appt: a }); },
  snooze: el => { const a = S.appts.find(x => x.id === el.dataset.id); a.at = Math.max(a.at, Date.now()) + DAY; commit(); toast(`Moved to ${fmtWhen(a.at)}`); },

  /* Pages */
  'appt-tab': el => { ui.appts.tab = el.dataset.v; render(); },
  'cal-view': el => { ui.cal.view = el.dataset.v; render(); },
  'cal-move': el => {
    const n = +el.dataset.v, c = ui.cal;
    if (n === 0) { c.cursor = c.sel = startOfDay(Date.now()); }
    else if (c.view === 'month') { const d = new Date(c.cursor); d.setDate(1); d.setMonth(d.getMonth() + n); c.cursor = d.getTime(); }
    else { c.cursor = addDays(c.cursor, n * (c.view === 'week' ? 7 : 1)); c.sel = c.cursor; }
    render();
  },
  'cal-day': el => { ui.cal.sel = +el.dataset.t; if (ui.cal.view !== 'month') ui.cal.cursor = ui.cal.sel; render(); },
  'cal-new': () => mBook(null, { t: Math.max(ui.cal.sel + 11 * HOUR, nextSlot(1)) }),
  'view-as': el => { S.viewAs = el.dataset.v; persist(); render(); toast(S.viewAs === 'all' ? 'Showing the whole team' : `Showing ${member(S.viewAs).name}'s leads only`, { type: 'info' }); },
  reset: () => mConfirm({ title: 'Reset demo data?', body: 'All leads, calls and appointments go back to the starting sample, with dates moved to today. Changes you made in this browser will be lost.', ok: 'Reset data', danger: true, onOk: () => { resetData(); ui.ld = null; render(); toast('Demo data reset'); } }),
  export: () => {
    const blob = new Blob([JSON.stringify({ leads: S.leads, appointments: S.appts }, null, 2)], { type: 'application/json' });
    const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = `bridl360-crm-demo-${dateVal(Date.now())}.json`; a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  },
  'close-modal': () => closeModal(),
  'confirm-ok': () => { const f = ui.onOk; closeModal(); f && f(); },
  'fill-sample': () => fillSample(),
  'close-result': el => { $$('.res-tab').forEach(b => b.classList.toggle('on', b === el)); $$('[data-res]').forEach(p => p.hidden = p.dataset.res !== el.dataset.v); ui.closeResult = el.dataset.v; },
  'book-type': el => { $$('[data-act="book-type"]').forEach(b => b.classList.toggle('on', b === el)); $('#bk-type').value = el.dataset.v; },
};

function quickTime(v) {
  const now = Date.now();
  if (v === '1h') return nextSlot(1);
  if (v === 'eve') { const t = startOfDay(now) + 18 * HOUR; return t > now + 15 * MIN ? t : addDays(startOfDay(now), 1) + 11 * HOUR; }
  if (v === 'tom') return addDays(startOfDay(now), 1) + 11 * HOUR;
  return addDays(startOfDay(now), 2) + 11 * HOUR;
}
window.resetLd = () => { const t = addDays(startOfDay(Date.now()), 1) + 11 * HOUR; Object.assign(ui.ld, { outcome: null, notes: '', dur: 0, rec: null, date: dateVal(t), time: timeVal(t), reason: LOST_REASONS[0] }); };

document.addEventListener('click', e => {
  if (e.target.matches('[data-scrim]')) return closeModal();
  if (!e.target.closest('#pop') && !e.target.closest('[data-act="bell"],[data-act="lead-menu"]')) closePop();
  if (!e.target.closest('.search')) $('#sres').hidden = true;
  if (e.target.closest('.toast button')) e.target.closest('.toast').remove();
  const el = e.target.closest('[data-act]');
  if (el && A[el.dataset.act]) { e.preventDefault(); A[el.dataset.act](el, e); return; }
  const row = e.target.closest('tr[data-lead]');
  if (row) go('lead-' + row.dataset.lead);
});

/* ---------- Typing / selects ---------- */
const IN = {
  'leads-q': el => { ui.leads.q = el.value; ui.leads.page = 1; renderLeadsTable(); },
  'ld-notes': el => { ui.ld.notes = el.value; const c = $('#ncount'); if (c) c.textContent = el.value.length; },
  'ld-date': el => { ui.ld.date = el.value; },
  'ld-time': el => { ui.ld.time = el.value; },
  'ld-reason': el => { ui.ld.reason = el.value; },
};
Object.assign(A, REC_ACT);
const CH = {
  lf: el => { ui.leads[el.dataset.k] = el.value; ui.leads.page = 1; render(); },
  pf: el => { ui.props[el.dataset.k] = el.value; render(); },
  assign: el => { const L = leadById(ui.ld.id); L.assignedTo = el.value; commit(); toast(`Assigned to ${member(el.value).name}`); },
  'view-as': el => A['view-as']({ dataset: { v: el.value } }),
  'bk-lead': el => { const L = leadById(el.value); const s = $('#bk-assign'); if (L && s) s.value = L.assignedTo; },
};
Object.assign(CH, REC_CH);
document.addEventListener('input', e => {
  if (e.target.id === 'q') return renderSearch();
  const k = e.target.dataset.in; if (k && IN[k]) IN[k](e.target);
});
document.addEventListener('change', e => { const k = e.target.dataset.ch; if (k && CH[k]) CH[k](e.target); });
document.addEventListener('submit', e => { const f = e.target.dataset.form; if (f && FORMS[f]) { e.preventDefault(); FORMS[f](e.target); } });
document.addEventListener('keydown', e => {
  if (e.key === 'Escape') { if ($('#modal').innerHTML) closeModal(); closePop(); $('#sres').hidden = true; }
  if (e.target.id === 'q' && e.key === 'Enter') { const b = $('#sres button'); if (b) b.click(); }
  if (e.key === '/' && !/INPUT|TEXTAREA|SELECT/.test(document.activeElement.tagName)) { e.preventDefault(); $('#q').focus(); }
});
$('#q').addEventListener('focus', renderSearch);
window.addEventListener('hashchange', render);
window.addEventListener('resize', closePop);
window.addEventListener('scroll', () => { if (ui.popFor) closePop(); }, { passive: true });

/* ---------- Reminders: toast when a callback or visit is 10 minutes away ---------- */
const told = new Set();
function checkReminders() {
  const now = Date.now();
  for (const a of myAppts()) {
    if (a.status !== 'scheduled' || told.has(a.id)) continue;
    if (a.at > now && a.at - now <= 10 * MIN) {
      told.add(a.id); const L = leadById(a.leadId);
      toast(`Reminder: ${a.type === 'callback' ? 'call' : APPT_TYPE[a.type].label.toLowerCase() + ' with'} ${L.name} at ${fmtTime(a.at)}`, { type: 'info', action: { label: 'Open', act: 'open-lead', id: L.id } });
    }
  }
  renderBell();
}

/* ---------- Start ---------- */
S = loadState();
render();
setInterval(checkReminders, 20000);
setTimeout(checkReminders, 1500);
}
