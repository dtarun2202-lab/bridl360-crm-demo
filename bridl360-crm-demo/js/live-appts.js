/* Appointments and the calendar on the live API: book, move, finish; month, week and list views.
   Plugs into live.js through window.LIVE (shared state and helpers) and LIVE.EXT (hooks). */
{
const { LV, EXT, A, FORMS, IN, CH, PAGES_LIVE } = LIVE;
const { render, go, fail, ph, opts, empty, callLink, isMgr, ms, fmtPh, confirmBox, busy, propOf } = LIVE;

const TYPE = {
  site_visit: { label: 'Site visit', icon: 'pin', cls: 'ev-site', it: 'site', dot: '#103492' },
  virtual_visit: { label: 'Virtual visit', icon: 'video', cls: 'ev-virtual', it: 'virtual', dot: '#8b5cf6' },
  callback: { label: 'Callback', icon: 'phone', cls: 'ev-call', it: 'call', dot: '#3b82f6' },
};
const ST = { scheduled: ['Scheduled', 'b-blue'], done: ['Done', 'b-green'], missed: ['Missed', 'b-red'], cancelled: ['Cancelled', 'b-gray'] };
const stBadge = s => `<span class="b ${ST[s][1]}">${ST[s][0]}</span>`;
const isPhone = () => matchMedia('(max-width: 680px)').matches;
const CLASH_MS = 30 * MIN;

LV.cal = { view: null, cursor: startOfDay(Date.now()), sel: startOfDay(Date.now()), who: '', byId: {} };
const keep = list => { for (const a of list) LV.cal.byId[a.id] = a; return list; };
/** People who can take an appointment: active and finished signing up. */
const workers = () => LV.users.filter(u => u.active && u.password_set_at);
const first = n => esc(String(n || '').split(' ')[0]);
const over = a => a.status === 'scheduled' && ms(a.scheduled_at) < Date.now();

async function fetchRange(from, to, who) {
  const r = await API.get('/v1/appointments', { from: new Date(from), to: new Date(to), userId: who || undefined, status: 'scheduled,done,missed' });
  return keep(r.items);
}

/* ---------- Calendar page ---------- */
async function pCalendar() {
  const c = LV.cal;
  if (!c.view || (isPhone() && c.view === 'week')) c.view = isPhone() ? 'list' : 'month';
  let from, to, title;
  if (c.view === 'month') {
    const f = new Date(c.cursor); f.setDate(1);
    from = addDays(startOfDay(f), -f.getDay()); to = addDays(from, 42);
    title = `${MONTH[f.getMonth()]} ${f.getFullYear()}`;
  } else if (c.view === 'week') {
    from = addDays(startOfDay(c.cursor), -new Date(c.cursor).getDay()); to = addDays(from, 7);
    title = `${fmtDate(from).replace(/ \d{4}$/, '')} – ${fmtDate(addDays(from, 6))}`;
  } else {
    from = startOfDay(c.cursor); to = addDays(from, 14);
    title = `${fmtDate(from).replace(/ \d{4}$/, '')} – ${fmtDate(addDays(from, 13))}`;
  }
  const list = await fetchRange(from, to, c.who);
  const on = t => list.filter(a => sameDay(ms(a.scheduled_at), t));
  const now = Date.now();

  let body;
  if (c.view === 'month') {
    const month = new Date(c.cursor).getMonth();
    let cells = '';
    for (let i = 0; i < 42; i++) {
      const t = addDays(from, i), ev = on(t), d = new Date(t);
      cells += `<button class="mc ${d.getMonth() !== month ? 'out' : ''} ${sameDay(t, now) ? 'today' : ''} ${sameDay(t, c.sel) ? 'sel' : ''}" data-act="cal-day" data-t="${t}" aria-label="${fmtDate(t)}, ${ev.length} appointments">
        <span class="dn">${d.getDate()}</span>${ev.slice(0, 3).map(chip).join('')}${ev.length > 3 ? `<span class="more">+${ev.length - 3} more</span>` : ''}
        <span class="dots">${ev.slice(0, 4).map(a => `<i style="background:${TYPE[a.type].dot}"></i>`).join('')}</span></button>`;
    }
    body = `<div class="month">${WD.map(w => `<div class="dh">${isPhone() ? w[0] : w}</div>`).join('')}${cells}</div>
      <h3 class="cal-dayh">${dayLabel(c.sel)} · ${fmtDate(c.sel)}</h3>${agenda(on(c.sel), c.sel)}`;
  } else if (c.view === 'week') {
    body = `<div class="week">${[0, 1, 2, 3, 4, 5, 6].map(i => { const t = addDays(from, i); return `<div class="wcol ${sameDay(t, now) ? 'today' : ''}"><h4>${WD[new Date(t).getDay()]}<b>${new Date(t).getDate()}</b></h4>${on(t).map(wev).join('') || '<span class="small muted" style="text-align:center">—</span>'}</div>`; }).join('')}</div>`;
  } else {
    const strip = Array.from({ length: 14 }, (_, i) => addDays(from, i));
    const days = strip.filter(t => on(t).length);
    body = `<div class="dstrip" role="list">${strip.map(t => `<button role="listitem" class="${sameDay(t, now) ? 'today' : ''}" data-act="cal-jump" data-t="${t}"><small>${WD[new Date(t).getDay()]}</small><b>${new Date(t).getDate()}</b>${on(t).length ? '<i></i>' : ''}</button>`).join('')}</div>
      ${days.length ? days.map(t => `<h3 class="cal-dayh" id="d${t}">${dayLabel(t)} · ${fmtDate(t)}</h3>${agenda(on(t), t)}`).join('') : `<div style="margin-top:16px">${empty('cal', 'Nothing booked in these two weeks.')}</div>`}`;
  }

  const views = [['month', 'Month'], ['week', 'Week'], ['list', 'List']].filter(([v]) => !(isPhone() && v === 'week'));
  const who = isMgr() ? `<select class="inp cal-who" data-ch="cal-who" aria-label="Whose appointments">${opts([['', 'Everyone'], ['me', 'Only mine'], ...workers().map(u => [u.id, u.name])], c.who)}</select>` : '';
  return ph('Calendar', isMgr() ? 'Site visits, virtual visits and callbacks across the team' : 'Your site visits, virtual visits and callbacks',
    `<button class="btn pri" data-act="appt-new">${ic('plus')}Book appointment</button>`) +
  `<section class="card"><div class="cal-h">
      <div class="cal-nav"><button class="kebab" data-act="cal-move" data-v="-1" aria-label="Previous">${ic('chevL')}</button><h2>${title}</h2><button class="kebab" data-act="cal-move" data-v="1" aria-label="Next">${ic('chevR')}</button></div>
      <div class="cal-tools"><button class="btn out sm" data-act="cal-move" data-v="0">Today</button><div class="seg">${views.map(([v, l]) => `<button class="${c.view === v ? 'on' : ''}" data-act="cal-view" data-v="${v}">${l}</button>`).join('')}</div>${who}</div></div>
    <div class="cal-legend small">${Object.values(TYPE).map(t => `<span class="ev ${t.cls}">${t.label}</span>`).join('')}</div>
    ${body}
  </section>`;
}
const chip = a => `<span class="ev ${TYPE[a.type].cls} ${a.status !== 'scheduled' ? 'done' : ''}">${fmtTime(ms(a.scheduled_at)).replace(':00', '')} ${first(a.lead_name)}</span>`;
const wev = a => `<button class="wev ${TYPE[a.type].cls} ${a.status !== 'scheduled' ? 'done' : ''}" data-act="appt" data-id="${a.id}"><b>${fmtTime(ms(a.scheduled_at))}</b>${esc(a.lead_name)}<br><span>${TYPE[a.type].label}${isMgr() ? ` · ${first(a.user_name)}` : ''}</span></button>`;
function agenda(list, day) {
  if (!list.length) return `<div class="agenda"><p class="muted small">Nothing booked. <button class="link" data-act="appt-new" data-t="${day}">Book something</button></p></div>`;
  return `<div class="agenda">${list.map(a => { const T = TYPE[a.type], t = ms(a.scheduled_at); return `<button class="agenda-it ${T.it} ${a.status !== 'scheduled' ? 'past' : ''}" data-act="appt" data-id="${a.id}">${ic(T.icon)}
    <div><b>${fmtTime(t)} · ${esc(a.lead_name)}</b><span class="small">${T.label}${a.property_title ? ' · ' + esc(a.property_title) : ''}${isMgr() ? ' · ' + esc(a.user_name || 'Nobody') : ''}</span>
    ${a.note ? `<span class="small muted">${esc(a.note)}</span>` : ''}</div>${a.status !== 'scheduled' ? stBadge(a.status) : over(a) ? '<span class="b b-red">Mark how it went</span>' : ''}${a.user_active === false ? '<span class="b b-gray">Salesperson deactivated</span>' : ''}</button>`; }).join('')}</div>`;
}

/* ---------- One appointment ---------- */
function mAppt(a) {
  const T = TYPE[a.type], t = ms(a.scheduled_at), open = a.status === 'scheduled' || a.status === 'missed';
  const L = { id: a.lead_id, name: a.lead_name, phone: a.lead_phone };
  openModal(`${head(`${T.label} · ${esc(a.lead_name)}`)}<div class="dlg-b fcol">
    <div class="appt-when">${ic(T.icon)}<div><b>${fmtWhen(t)}</b><div class="small muted">${fmtDate(t)}${a.property_title ? ' · ' + esc(a.property_title) : ''}</div></div>${stBadge(a.status)}</div>
    <div class="kv">
      <div><span>Lead</span><b>${esc(a.lead_name)}</b> <span>${fmtPh(a.lead_phone)}</span></div>
      <div><span>Salesperson</span><b>${esc(a.user_name || 'Nobody')}</b>${a.user_active === false ? ' <span class="b b-gray">Deactivated: move it to someone else</span>' : ''}</div>
      ${a.note ? `<div><span>Note</span><b style="white-space:pre-line">${esc(a.note)}</b></div>` : ''}
    </div>
    ${open && t < Date.now() ? `<p class="hint">${ic('spark')}This time has passed. How did it go?</p>` : ''}
  </div><div class="dlg-f appt-acts">
    ${callLink(L, 'Call', 'out')}<button class="btn out" data-act="open-lead" data-id="${a.lead_id}">${ic('user')}Open lead</button>
    ${open ? `<button class="btn out" data-act="appt-move" data-id="${a.id}">${ic('clock')}Move</button>
      <button class="btn out" data-act="appt-cancel" data-id="${a.id}">${ic('x')}Cancel</button>
      ${a.status === 'scheduled' ? `<button class="btn out" data-act="appt-status" data-id="${a.id}" data-v="missed">${ic('phoneOff')}Missed</button>` : ''}
      <button class="btn pri" data-act="appt-status" data-id="${a.id}" data-v="done">${ic('check')}Done</button>` : ''}
  </div>`);
}

/** After a visit is marked done: record what the buyer decided, on the lead. */
function mResult(a) {
  LV.result = { appt: a, v: 'interested' };
  const t = addDays(startOfDay(Date.now()), 2) + 11 * HOUR;
  openModal(`${head('How did it go?')}<form data-form="appt-result" novalidate><div class="dlg-b fcol">
    <p class="small muted">${esc(a.lead_name)} · ${TYPE[a.type].label} ${fmtWhen(ms(a.scheduled_at))}</p>
    <div class="seg seg-wrap" role="tablist">${[['interested', 'Still interested'], ['won', 'Won'], ['lost', 'Lost'], ['postponed', 'Postponed']].map(([k, l]) => `<button type="button" class="res-tab ${k === 'interested' ? 'on' : ''}" data-act="result-tab" data-v="${k}">${l}</button>`).join('')}</div>
    <div data-res="interested" class="fcol"><p class="small muted">Set when to follow up. The lead goes back to Follow-up.</p><div class="frow"><label class="field"><span>Follow up on</span><input class="inp" type="date" name="fdate" value="${dateVal(t)}" min="${dateVal(Date.now())}"></label><label class="field"><span>Time</span><input class="inp" type="time" name="ftime" value="11:00"></label></div></div>
    <div data-res="won" class="fcol" hidden><label class="field"><span>Deal value (₹) <i>*</i></span><input class="inp" name="value" inputmode="numeric" value="${propOf(a.property_id)?.price || ''}"></label></div>
    <div data-res="lost" class="fcol" hidden><label class="field"><span>Reason</span><select class="inp" name="reason">${opts(LOST_REASONS, LOST_REASONS[0])}</select></label></div>
    <div data-res="postponed" class="fcol" hidden><div class="frow"><label class="field"><span>Check back on</span><input class="inp" type="date" name="pdate" value="${dateVal(addDays(t, 28))}" min="${dateVal(Date.now())}"></label><label class="field"><span>Time</span><input class="inp" type="time" name="ptime" value="11:00"></label></div></div>
    <label class="field"><span>Note</span><input class="inp" name="note" maxlength="500" placeholder="What did they say?"></label>
  </div><div class="dlg-f"><button type="button" class="btn out" data-act="close-modal">Skip</button><button class="btn pri">${ic('check')}Save</button></div></form>`, 'sm');
}

/* ---------- Book or move ---------- */
/** lead: {id, name, phone, assigned_to, property_title}; appt: existing appointment when moving; t: suggested time. */
function bookDialog({ lead, appt, t } = {}) {
  const def = appt ? ms(appt.scheduled_at) : t ? Math.max(t + 11 * HOUR, nextSlot(1)) : nextSlot(24);
  const type = appt ? appt.type : 'site_visit';
  LV.book = { lead: lead || null, appt: appt || null, type, results: [] };
  const who = appt ? appt.user_id : lead?.assigned_to || LV.me.id;
  openModal(`${head(appt ? 'Move appointment' : 'Book appointment')}<form data-form="book" novalidate><div class="dlg-b fcol">
    <div id="bk-lead">${lead || appt ? leadCard(lead || { name: appt.lead_name, phone: appt.lead_phone, property_title: appt.property_title }) : leadPicker()}</div>
    <div class="field"><span>Type</span><div class="seg seg-wrap">${Object.entries(TYPE).map(([k, v]) => `<button type="button" class="${k === type ? 'on' : ''}" data-act="book-type" data-v="${k}">${ic(v.icon)}${v.label}</button>`).join('')}</div></div>
    <div class="frow"><label class="field"><span>Date <i>*</i></span><input class="inp" type="date" name="date" data-ch="bk-clash" value="${dateVal(def)}" min="${dateVal(Date.now())}"></label>
    <label class="field"><span>Time <i>*</i></span><input class="inp" type="time" name="time" data-ch="bk-clash" value="${timeVal(def)}" step="900"></label></div>
    ${isMgr() ? `<label class="field"><span>Salesperson</span><select class="inp" name="userId" data-ch="bk-clash">${opts(workers().map(u => [u.id, u.name]), who)}</select></label>` : ''}
    <label class="field"><span>Note</span><input class="inp" name="note" maxlength="1000" value="${esc(appt?.note || '')}" placeholder="e.g. Coming with parents, show the 12th floor"></label>
    <div id="bk-clash" aria-live="polite"></div>
  </div><div class="dlg-f"><button type="button" class="btn out" data-act="close-modal">Cancel</button><button class="btn pri">${ic('calCheck')}${appt ? 'Save new time' : 'Book appointment'}</button></div></form>`);
  checkClash();
}
const leadCard = l => `<div class="bk-who">${avatar(l.name)}<div><b>${esc(l.name)}</b><div class="small muted">${fmtPh(l.phone)}${l.property_title ? ' · ' + esc(l.property_title) : ''}</div></div></div>`;
const leadPicker = () => `<label class="field"><span>Lead <i>*</i></span><input class="inp" name="leadq" data-in="bk-leadq" placeholder="Type a name or phone number" autocomplete="off"></label><div class="bk-res" id="bk-res"></div>`;

let clashSeq = 0;
/** Warns, without blocking, when the salesperson already has something within 30 minutes. */
async function checkClash() {
  const f = $('form[data-form="book"]'); if (!f) return;
  const box = $('#bk-clash'), t = fromInputs(f.date.value, f.time.value);
  if (!t) { box.innerHTML = ''; return; }
  const who = f.userId ? f.userId.value : LV.me.id, mine = ++clashSeq;
  try {
    const r = await API.get('/v1/appointments', { from: new Date(t - CLASH_MS + 1), to: new Date(t + CLASH_MS), userId: isMgr() ? who : undefined, status: 'scheduled' });
    if (mine !== clashSeq) return;
    const other = r.items.filter(a => a.id !== LV.book.appt?.id);
    box.innerHTML = other.length ? `<p class="clash">${ic('alert')}${esc(isMgr() && who !== LV.me.id ? first(other[0].user_name) + ' has' : 'You have')} ${other.map(a => `${TYPE[a.type].label.toLowerCase()} with ${esc(a.lead_name)} at ${fmtTime(ms(a.scheduled_at))}`).join(' and ')}. You can still book.</p>` : '';
  } catch { /* the warning is a nicety; booking still works */ }
}

FORMS.book = async f => {
  clearErr(f);
  const b = LV.book, t = fromInputs(f.date.value, f.time.value);
  if (!b.appt && !b.lead) return showErr(f, 'leadq', 'Pick the lead this is for.');
  if (!t) return showErr(f, 'date', 'Pick a date and time.');
  if (t < Date.now() - 5 * MIN) return showErr(f, 'time', 'Pick a time in the future.');
  busy(f, true);
  try {
    const body = { type: b.type, scheduledAt: new Date(t), note: f.note.value.trim() || (b.appt ? null : undefined), ...(f.userId && { userId: f.userId.value }) };
    const a = b.appt ? await API.patch(`/v1/appointments/${b.appt.id}`, body) : await API.post('/v1/appointments', { leadId: b.lead.id, ...body });
    keep([a]); closeModal();
    toast(`${TYPE[a.type].label} ${b.appt ? 'moved to' : 'booked:'} ${b.appt ? '' : a.lead_name + ', '}${fmtWhen(ms(a.scheduled_at))}${a.user_id !== LV.me.id ? ` for ${first(a.user_name)}` : ''}`);
    render();
  } catch (e) { busy(f, false); showErr(f, /lead/i.test(e.message) && f.leadq ? 'leadq' : 'time', e.message); }
};
FORMS['appt-result'] = async f => {
  const { appt: a, v } = LV.result, L = `/v1/leads/${a.lead_id}`, note = f.note.value.trim();
  busy(f, true);
  try {
    if (v === 'won') {
      const val = +f.value.value.replace(/\D/g, '');
      if (!val) { busy(f, false); return showErr(f, 'value', 'Enter the deal value.'); }
      await API.patch(L, { status: 'won', dealValue: val });
    } else if (v === 'lost') await API.patch(L, { status: 'lost', lostReason: f.reason.value });
    else {
      const t = v === 'postponed' ? fromInputs(f.pdate.value, f.ptime.value) : fromInputs(f.fdate.value, f.ftime.value);
      await API.patch(L, { status: v === 'postponed' ? 'postponed' : 'followup', ...(t && { nextActionAt: new Date(t) }) });
    }
    if (note) await API.post(`${L}/notes`, { body: note });
    closeModal();
    toast(v === 'won' ? 'Deal won. Well done!' : v === 'lost' ? 'Lead marked as lost' : 'Saved');
    render();
  } catch (e) { busy(f, false); fail(e); }
};

async function setStatus(id, status) {
  const a = await API.patch(`/v1/appointments/${id}`, { status });
  keep([a]);
  return a;
}
Object.assign(A, {
  appt: el => { const a = LV.cal.byId[el.dataset.id]; if (a) mAppt(a); },
  'appt-new': el => {
    const L = LV.route === 'lead' ? LV.ld?.lead : null;
    bookDialog({ lead: L ? { ...L, property_title: L.property_title } : null, t: el.dataset.t ? +el.dataset.t : undefined });
  },
  'appt-move': el => { const a = LV.cal.byId[el.dataset.id]; bookDialog({ appt: a }); },
  'appt-cancel': el => {
    const a = LV.cal.byId[el.dataset.id];
    confirmBox({ title: `Cancel the ${TYPE[a.type].label.toLowerCase()}?`, body: `${a.lead_name}, ${fmtWhen(ms(a.scheduled_at))}. It stays in the lead's history.`, ok: 'Cancel appointment', danger: true,
      onOk: async () => { try { await setStatus(a.id, 'cancelled'); toast('Appointment cancelled'); render(); } catch (e) { fail(e); } } });
  },
  'appt-status': async el => {
    try {
      const a = await setStatus(el.dataset.id, el.dataset.v);
      if (a.status === 'done') { mResult(a); render(); return; }
      closeModal(); toast(`Marked as ${ST[a.status][0].toLowerCase()}`); render();
    } catch (e) { fail(e); }
  },
  'book-type': el => { LV.book.type = el.dataset.v; $$('[data-act="book-type"]').forEach(b => b.classList.toggle('on', b === el)); },
  'bk-pick': el => { const l = LV.book.results.find(x => String(x.id) === el.dataset.id); LV.book.lead = l; $('#bk-lead').innerHTML = leadCard(l); const s = $('form[data-form="book"] select[name=userId]'); if (s && l.assigned_to) { s.value = l.assigned_to; checkClash(); } },
  'result-tab': el => { LV.result.v = el.dataset.v; $$('.res-tab').forEach(b => b.classList.toggle('on', b === el)); $$('[data-res]').forEach(d => { d.hidden = d.dataset.res !== el.dataset.v; }); },
  'cal-view': el => { LV.cal.view = el.dataset.v; render(); },
  'cal-day': el => { LV.cal.sel = +el.dataset.t; render(); },
  'cal-jump': el => { const h = document.getElementById('d' + el.dataset.t); if (h) h.scrollIntoView({ behavior: 'smooth', block: 'start' }); else toast('Nothing booked that day.', { type: 'info' }); },
  'cal-move': el => {
    const c = LV.cal, d = +el.dataset.v;
    if (!d) { c.cursor = c.sel = startOfDay(Date.now()); }
    else if (c.view === 'month') { const x = new Date(c.cursor); x.setDate(1); x.setMonth(x.getMonth() + d); c.cursor = x.getTime(); }
    else c.cursor = addDays(c.cursor, d * (c.view === 'week' ? 7 : 14));
    render();
  },
});
let pickTimer;
IN['bk-leadq'] = el => {
  clearTimeout(pickTimer);
  const q = el.value.trim();
  pickTimer = setTimeout(async () => {
    const box = $('#bk-res'); if (!box) return;
    if (q.length < 2) { box.innerHTML = ''; return; }
    try {
      const r = await API.get('/v1/leads', { q, limit: 6, status: 'new,contacted,followup,appointment,postponed' });
      LV.book.results = r.items;
      box.innerHTML = r.items.length ? r.items.map(l => `<button type="button" data-act="bk-pick" data-id="${l.id}">${avatar(l.name, 'sm')}<div><b>${esc(l.name)}</b><div class="small muted">${fmtPh(l.phone)}${l.property_title ? ' · ' + esc(l.property_title) : ''}</div></div></button>`).join('') : `<p class="small muted">No open lead matches “${esc(q)}”.</p>`;
    } catch (e) { fail(e); }
  }, 250);
};
CH['bk-clash'] = () => checkClash();
CH['cal-who'] = el => { LV.cal.who = el.value; render(); };
PAGES_LIVE.calendar = pCalendar;

/* ---------- Hooks used by live.js ---------- */
EXT.bookButton = () => `<button class="btn out block" data-act="appt-new">${ic('calCheck')}Book visit</button>`;
EXT.leadAppts = L => {
  keep(L.appointments.map(a => ({ ...a, lead_id: L.id, lead_name: L.name, lead_phone: L.phone, property_title: L.property_title, property_id: L.property_id })));
  const now = Date.now(), list = L.appointments;
  const up = list.filter(a => a.status === 'scheduled' && ms(a.scheduled_at) >= now - 30 * MIN).reverse(), rest = list.filter(a => !up.includes(a));
  const row = a => { const T = TYPE[a.type]; return `<button class="agenda-it ${T.it} ${a.status !== 'scheduled' ? 'past' : ''}" data-act="appt" data-id="${a.id}">${ic(T.icon)}<div><b>${fmtWhen(ms(a.scheduled_at))}</b><span class="small">${T.label} · ${esc(a.user_name || 'Nobody')}</span></div>${a.status !== 'scheduled' ? stBadge(a.status) : over(a) ? '<span class="b b-red">How did it go?</span>' : ''}</button>`; };
  return `<div class="sec"><h3>Appointments ${up.length ? `<span class="b b-blue">${up.length} coming up</span>` : ''}</h3>
    ${list.length ? `<div class="agenda" style="margin-top:0">${[...up, ...rest].slice(0, 6).map(row).join('')}</div>` : '<p class="small muted">None yet.</p>'}
    ${L.status !== 'won' && L.status !== 'lost' ? `<button class="btn out sm" style="margin-top:10px" data-act="appt-new">${ic('plus')}Book a visit or callback</button>` : ''}</div>`;
};
EXT.todayCard = async () => {
  const s = startOfDay(Date.now());
  const list = await fetchRange(s, addDays(s, 1), isMgr() ? '' : 'me');
  return `<section class="card"><div class="card-h"><h2>Today's appointments</h2><a class="link" href="#calendar">Calendar ${ic('arrowR')}</a></div>
    ${list.length ? agenda(list, s) : empty('cal', 'Nothing booked today.')}</section>`;
};
EXT.timeline = (e, d) => {
  const T = TYPE[d.type] || TYPE.site_visit, when = d.at ? fmtWhen(ms(d.at)) : '';
  const who = d.userId && d.userId !== e.actor_id ? ` for ${LIVE.userName(d.userId)}` : '';
  if (e.type === 'appointment_booked') return { i: 'calCheck', c: 'g', t: `${T.label} booked${who}`, b: when };
  if (e.type === 'appointment_moved') return { i: 'clock', c: 'o', t: `${T.label} moved`, b: `${d.from ? fmtWhen(ms(d.from)) + ' → ' : ''}${when}${d.fromUserId && d.fromUserId !== d.userId ? `\nNow with ${LIVE.userName(d.userId)}` : ''}` };
  if (e.type === 'appointment_done') return { i: 'check', c: 'g', t: `${T.label} done`, b: when };
  if (e.type === 'appointment_missed') return { i: 'alert', c: 'r', t: `${T.label} missed`, b: when };
  return { i: 'x', c: '', t: `${T.label} cancelled`, b: `${when}${d.reason ? ` (${d.reason})` : ''}` };
};
/** Lets an alert open an appointment the page hasn't loaded yet. */
EXT.openAppt = async id => { try { mAppt(keep([await API.get(`/v1/appointments/${id}`)])[0]); } catch (e) { fail(e); } };
}
