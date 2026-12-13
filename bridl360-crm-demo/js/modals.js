/* Dialogs. Built into the page (no alert/confirm), so they also work when hosted in a sandboxed frame. */
let callTimer = null, confettiRaf = null;

function openModal(html, cls = '') {
  $('#modal').innerHTML = `<div class="scrim" data-scrim><div class="dlg ${cls}" role="dialog" aria-modal="true">${html}</div></div>`;
  setTimeout(() => { const f = $('#modal [autofocus]') || $('#modal input:not([type=hidden]),#modal select'); f && f.focus(); }, 40);
}
function closeModal() {
  clearInterval(callTimer); callTimer = null;
  if (window.Mic) Mic.discard();
  cancelAnimationFrame(confettiRaf);
  $('#modal').innerHTML = '';
}
const head = t => `<div class="dlg-h"><h2>${t}</h2><button class="x" data-act="close-modal" aria-label="Close">${ic('x')}</button></div>`;
const showErr = (form, name, msg) => { const i = form.elements[name]; if (i) { i.classList.add('bad'); const e = document.createElement('div'); e.className = 'err'; e.textContent = msg; i.after(e); } };
const clearErr = form => { $$('.err', form).forEach(e => e.remove()); $$('.bad', form).forEach(e => e.classList.remove('bad')); };

function mConfirm({ title, body, ok, danger, onOk }) {
  ui.onOk = onOk;
  openModal(`${head(esc(title))}<div class="dlg-b"><p style="color:var(--ink2)">${esc(body)}</p></div><div class="dlg-f"><button class="btn out" data-act="close-modal">Cancel</button><button class="btn ${danger ? 'danger' : 'pri'}" data-act="confirm-ok" autofocus>${esc(ok)}</button></div>`, 'sm');
}

/* ---------- Website enquiry (what a visitor fills on the property site) ---------- */
function mEnquiry() {
  const p = PROPERTIES[0];
  openModal(`<div class="web-banner">${art(p)}<div><b>Book a free site visit</b><span>Bridl360 · Premium homes across West Hyderabad</span></div><span class="web-tag">Website preview</span></div>
  <form data-form="enquiry" novalidate>
    <div class="dlg-b fcol">
      <p class="small muted">This is the enquiry form from the property website. Submitting it sends the lead straight into the CRM, with no typing by the sales team. <button type="button" class="link" data-act="fill-sample">Fill with a sample</button></p>
      <div class="frow"><label class="field"><span>Full name <i>*</i></span><input class="inp" name="name" autocomplete="off" autofocus></label>
      <label class="field"><span>Phone number <i>*</i></span><input class="inp" name="phone" inputmode="tel" placeholder="98xxx xxxxx" autocomplete="off"></label></div>
      <label class="field"><span>Email</span><input class="inp" name="email" type="email" autocomplete="off"></label>
      <div class="frow"><label class="field"><span>Preferred location</span><select class="inp" name="location">${opts(LOCATIONS, '', 'Any location')}</select></label>
      <label class="field"><span>Property type</span><select class="inp" name="type">${opts(PTYPES, '', 'Any type')}</select></label></div>
      <div class="frow"><label class="field"><span>Interested in</span><select class="inp" name="propertyId">${opts(PROPERTIES.map(p => [p.id, `${p.name} · ${p.location}`]), '', 'Not sure yet')}</select></label>
      <label class="field"><span>Budget</span><select class="inp" name="budget">${opts(BUDGETS.map((b, i) => [i, b.label]), '', 'Select budget')}</select></label></div>
      <label class="field"><span>Message</span><textarea class="inp" name="message" maxlength="300" style="min-height:70px" placeholder="Anything we should know?"></textarea></label>
      <label class="chk"><input type="checkbox" name="consent"> I agree that Bridl360 may call, email or WhatsApp me about this enquiry, as described in the privacy policy.</label>
    </div>
    <div class="dlg-f"><button type="button" class="btn out" data-act="close-modal">Cancel</button><button class="btn pri">${ic('calCheck')}Book Site Visit</button></div>
  </form>`);
}
function fillSample() {
  const f = $('form[data-form="enquiry"]'); if (!f) return;
  const names = ['Aarav Mehta', 'Ishita Reddy', 'Kunal Desai', 'Tanvi Rao', 'Rohan Nair', 'Sanjana Pillai', 'Yash Agarwal', 'Diya Kapoor'];
  const used = new Set(S.leads.map(l => l.name)); const name = names.find(n => !used.has(n)) || `Guest ${S.leads.length + 1}`;
  const p = PROPERTIES[Math.floor(Math.random() * PROPERTIES.length)];
  let ph; do { ph = '9' + String(Math.floor(Math.random() * 1e9)).padStart(9, '0'); } while (S.leads.some(l => l.phone === ph));
  f.elements.name.value = name; f.elements.phone.value = ph.slice(0, 5) + ' ' + ph.slice(5);
  f.elements.email.value = name.toLowerCase().replace(' ', '.') + '@gmail.com';
  f.elements.location.value = p.location; f.elements.type.value = p.type; f.elements.propertyId.value = p.id;
  f.elements.budget.value = String(BUDGETS.findIndex(b => p.price >= b.min && p.price < b.max));
  f.elements.message.value = 'Would like to visit this weekend with family. Please share the brochure.';
  f.elements.consent.checked = true;
}

/* ---------- Add / edit lead ---------- */
function mLeadForm(L) {
  const e = !!L;
  openModal(`${head(e ? 'Edit lead' : 'Add lead')}<form data-form="lead" data-id="${e ? L.id : ''}" novalidate><div class="dlg-b fcol">
    <div class="frow"><label class="field"><span>Full name <i>*</i></span><input class="inp" name="name" value="${e ? esc(L.name) : ''}" autofocus autocomplete="off"></label>
    <label class="field"><span>Phone <i>*</i></span><input class="inp" name="phone" inputmode="tel" value="${e ? L.phone : ''}" placeholder="98xxx xxxxx" autocomplete="off"></label></div>
    <label class="field"><span>Email</span><input class="inp" name="email" type="email" value="${e ? esc(L.email) : ''}" autocomplete="off"></label>
    <div class="frow"><label class="field"><span>Property <i>*</i></span><select class="inp" name="propertyId">${opts(PROPERTIES.map(p => [p.id, p.name]), e ? L.propertyId : 'p1')}</select></label>
    <label class="field"><span>Budget (₹ lakhs)</span><input class="inp" name="budget" type="number" min="1" step="1" value="${e ? Math.round(L.budget / 1e5) : ''}" placeholder="e.g. 95"></label></div>
    <div class="frow"><label class="field"><span>Source</span><select class="inp" name="source">${opts(SOURCES, e ? L.source : 'Manual entry')}</select></label>
    <label class="field"><span>Assign to</span><select class="inp" name="assignedTo">${opts(TEAM.map(u => [u.id, u.name]), e ? L.assignedTo : '', e ? null : 'Next in turn (round-robin)')}</select></label></div>
    ${e ? `<label class="field"><span>Status</span><select class="inp" name="status">${opts(Object.entries(STATUS).map(([k, v]) => [k, v.label]), L.status)}</select></label>` : `<label class="field"><span>First note</span><textarea class="inp" name="message" maxlength="500" style="min-height:70px" placeholder="What are they looking for?"></textarea></label>`}
  </div><div class="dlg-f"><button type="button" class="btn out" data-act="close-modal">Cancel</button><button class="btn pri">${e ? 'Save changes' : `${ic('plus')}Add lead`}</button></div></form>`);
}

/* ---------- Book / move an appointment ---------- */
function mBook(L, { appt, withCall, t } = {}) {
  const def = appt ? appt.at : t || addDays(startOfDay(Date.now()), 1) + 11 * HOUR;
  const type = appt ? appt.type : 'site';
  const pickable = myLeads().filter(isOpen).sort((a, b) => a.name.localeCompare(b.name));
  const title = appt ? 'Move appointment' : 'Book appointment';
  openModal(`${head(title)}<form data-form="book" data-id="${L ? L.id : ''}" data-appt="${appt ? appt.id : ''}" data-call="${withCall ? 1 : ''}" novalidate><div class="dlg-b fcol">
    ${L ? `<div style="display:flex;gap:12px;align-items:center;background:#f7f8fa;border-radius:12px;padding:10px">${avatar(L.name)}<div><b>${esc(L.name)}</b><div class="small muted">${fmtPhone(L.phone)} · ${esc(prop(L.propertyId).name)}</div></div></div>`
      : `<label class="field"><span>Lead <i>*</i></span><select class="inp" name="lead" data-ch="bk-lead">${opts(pickable.map(l => [l.id, `${l.name} · ${prop(l.propertyId).name}`]), '', 'Choose a lead')}</select></label>`}
    ${appt ? '' : `<div class="field"><span>Type</span><div class="seg">${Object.entries(APPT_TYPE).map(([k, v]) => `<button type="button" class="${k === type ? 'on' : ''}" data-act="book-type" data-v="${k}">${v.label}</button>`).join('')}</div><input type="hidden" name="type" id="bk-type" value="${type}"></div>`}
    <div class="frow"><label class="field"><span>Date <i>*</i></span><input class="inp" type="date" name="date" value="${dateVal(def)}" min="${dateVal(Date.now())}"></label>
    <label class="field"><span>Time <i>*</i></span><input class="inp" type="time" name="time" value="${timeVal(def)}"></label></div>
    <label class="field"><span>Salesperson</span><select class="inp" name="assignedTo" id="bk-assign">${opts(TEAM.map(u => [u.id, u.name]), appt ? appt.assignedTo : L ? L.assignedTo : 'u1')}</select></label>
    ${appt ? '' : `<label class="field"><span>Note for the visit</span><input class="inp" name="note" maxlength="140" placeholder="e.g. Coming with parents, show the 12th floor" value="${withCall ? esc(ui.ld.notes.slice(0, 140)) : ''}"></label>`}
    ${withCall && !ui.ld.outcome ? `<p class="small muted">${ic('spark')} The call will be logged as Picked Up (Interested).</p>` : ''}
  </div><div class="dlg-f"><button type="button" class="btn out" data-act="close-modal">Cancel</button><button class="btn pri">${ic('calCheck')}${appt ? 'Save new time' : 'Book appointment'}</button></div></form>`);
}

/* ---------- Close a deal ---------- */
function mClose(L, { fromVisit } = {}) {
  const p = prop(L.propertyId);
  ui.closeResult = 'won';
  const t = addDays(startOfDay(Date.now()), 30) + 11 * HOUR;
  openModal(`${head(fromVisit ? 'How did the visit go?' : 'Mark deal closed')}<form data-form="close" data-id="${L.id}" novalidate><div class="dlg-b fcol">
    <div style="display:flex;gap:12px;align-items:center"><span class="thumb" style="width:72px;height:48px">${art(p)}</span><div><b>${esc(L.name)}</b><div class="small muted">${esc(p.name)} · listed at ${inrShort(p.price)}</div></div></div>
    <div class="seg" role="tablist">${[['won', 'Won'], ['lost', 'Lost'], ['postponed', 'Postponed']].map(([k, l]) => `<button type="button" class="res-tab ${k === 'won' ? 'on' : ''}" data-act="close-result" data-v="${k}">${l}</button>`).join('')}</div>
    <div data-res="won" class="fcol"><label class="field"><span>Final deal value (₹) <i>*</i></span><input class="inp" name="value" type="number" min="1" step="1000" value="${Math.round(L.budget > p.price * .8 ? Math.min(L.budget, p.price) : p.price)}"></label></div>
    <div data-res="lost" class="fcol" hidden><label class="field"><span>Reason</span><select class="inp" name="reason">${opts(LOST_REASONS, LOST_REASONS[0])}</select></label></div>
    <div data-res="postponed" class="fcol" hidden><div class="frow"><label class="field"><span>Check back on</span><input class="inp" type="date" name="fdate" value="${dateVal(t)}" min="${dateVal(Date.now())}"></label><label class="field"><span>Time</span><input class="inp" type="time" name="ftime" value="11:00"></label></div></div>
    <label class="field"><span>Note</span><input class="inp" name="note" maxlength="200" placeholder="Anything to remember about this result"></label>
  </div><div class="dlg-f">${fromVisit ? '<button type="button" class="btn out" data-act="close-modal">Still deciding</button>' : '<button type="button" class="btn out" data-act="close-modal">Cancel</button>'}<button class="btn pri">${ic('check')}Save result</button></div></form>`);
}

/* ---------- Deal closed celebration (reference frame 5) ---------- */
function mWon(L) {
  const p = prop(L.propertyId);
  openModal(`<div class="win"><canvas id="confetti"></canvas>
    <div style="display:flex;justify-content:flex-start;margin:-12px -8px 14px"><span class="b b-orange" style="font-size:13px;padding:6px 12px">${ic('trophy')}Deal Closed – Track Conversions</span></div>
    <div class="tick">${ic('check')}</div><h2>Deal Closed!</h2>
    <p style="color:var(--ink2);margin-top:6px">The deal with ${esc(L.name)} has been marked as closed.</p>
    <div class="pc"><span class="thumb" style="width:110px;height:72px">${art(p)}</span><div><b>${esc(p.name)}</b><span>${inr(L.dealValue)}</span></div></div>
    <button class="btn pri block" data-act="open-lead" data-id="${L.id}" style="height:50px">View Lead Details ${ic('arrowR')}</button>
    <button class="link" data-act="go" data-to="dashboard" style="margin-top:14px">See the updated dashboard</button></div>`, 'sm');
  confetti($('#confetti'));
}
function confetti(cv) {
  if (!cv || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  const r = cv.getBoundingClientRect(), dpr = devicePixelRatio || 1;
  cv.width = r.width * dpr; cv.height = r.height * dpr;
  const c = cv.getContext('2d'); c.scale(dpr, dpr);
  const cols = ['#103492', '#22c55e', '#3b82f6', '#8b5cf6', '#fbbf24', '#ec4899'];
  const parts = Array.from({ length: 110 }, () => ({ x: r.width / 2, y: r.height * .3, vx: (Math.random() - .5) * 11, vy: -Math.random() * 10 - 3, s: 4 + Math.random() * 5, a: Math.random() * 6, va: (Math.random() - .5) * .3, c: cols[Math.floor(Math.random() * cols.length)] }));
  const t0 = performance.now();
  (function frame(t) {
    c.clearRect(0, 0, r.width, r.height);
    for (const p of parts) { p.vy += .28; p.vx *= .99; p.x += p.vx; p.y += p.vy; p.a += p.va; c.save(); c.translate(p.x, p.y); c.rotate(p.a); c.fillStyle = p.c; c.fillRect(-p.s / 2, -p.s / 4, p.s, p.s / 2); c.restore(); }
    if (t - t0 < 3200) confettiRaf = requestAnimationFrame(frame); else c.clearRect(0, 0, r.width, r.height);
  })(t0);
}

/* ---------- Calling screen ---------- */
function mCalling(L) {
  ui.callSecs = 0;
  const cloud = S.settings.callMode === 'cloud', rec = cloud && S.settings.autoRec;
  Mic.state = 'off';
  openModal(`<div class="calling"><div class="ring">${avatar(L.name)}</div>
    <div class="small muted">${cloud ? 'Calling through the Bridl360 business line' : 'Calling from your phone'}</div><h2 style="font-size:22px;margin-top:4px">${esc(L.name)}</h2>
    <div style="font-size:17px;color:var(--ink2);margin-top:2px">${fmtPhone(L.phone)}</div>
    <div class="timer" id="ctimer">00:00</div>
    ${rec ? `<div class="recbox" id="recbox">${recState()}</div>` : ''}
    <p class="small muted" style="max-width:330px;margin:0 auto 18px">${cloud
      ? 'The customer sees the company number, not your personal SIM. The call is logged and recorded automatically.'
      : 'On a phone this opens the dialer. The call uses your own SIM, so there are no telephony charges. It is not recorded automatically: you can attach your phone\'s recording afterwards.'}</p>
    <div style="display:flex;gap:10px;justify-content:center;flex-wrap:wrap">${cloud ? '' : `<a class="btn out" href="${telHref(L.phone)}">${ic('phone')}Open phone dialer</a>`}<button class="btn danger" data-act="end-call" autofocus>${ic('phoneOff')}End call &amp; log outcome</button></div></div>`, 'sm');
  callTimer = setInterval(() => { ui.callSecs++; const el = $('#ctimer'); if (el) el.textContent = `${pad(Math.floor(ui.callSecs / 60))}:${pad(ui.callSecs % 60)}`; }, 1000);
  if (rec) Mic.start(() => { const b = $('#recbox'); if (b) b.innerHTML = recState(); });
}
function recState() {
  const m = {
    off: '', asking: `${ic('mic')}Allow microphone access to record this demo call…`,
    rec: '<span class="recdot"></span><b>REC</b>&nbsp;Recording this call',
    denied: `${ic('mic')}Microphone blocked. A sample recording will be attached instead.`,
    unavailable: `${ic('mic')}No microphone here. A sample recording will be attached instead.`,
  }[Mic.state] || '';
  return `<div class="recline ${Mic.state}">${m}</div>${S.settings.consent ? '<div class="small muted" style="margin-top:4px">Announcement played to the customer: “This call is recorded for quality and training.”</div>' : ''}`;
}

/* ---------- Form submissions ---------- */
const FORMS = {
  enquiry(f) {
    clearErr(f);
    const v = Object.fromEntries(new FormData(f)), phone = normPhone(v.phone);
    let bad = false;
    if (!v.name.trim()) { showErr(f, 'name', 'Please enter your name.'); bad = true; }
    if (!phone) { showErr(f, 'phone', 'Enter a 10-digit Indian mobile number.'); bad = true; }
    if (v.email && !/^\S+@\S+\.\S+$/.test(v.email)) { showErr(f, 'email', 'This email looks incomplete.'); bad = true; }
    if (!v.consent) { const c = f.elements.consent.closest('.chk'); const e = document.createElement('div'); e.className = 'err'; e.textContent = 'Please agree so the team can contact you.'; c.after(e); bad = true; }
    if (bad) return;
    const pid = v.propertyId || (PROPERTIES.find(p => (!v.location || p.location === v.location) && (!v.type || p.type === v.type)) || PROPERTIES[0]).id;
    const budget = v.budget !== '' ? BUDGETS[+v.budget].val : prop(pid).price;
    const dup = S.leads.find(l => l.phone === phone);
    if (dup) {
      addNote(dup, `Repeat website enquiry${v.message ? ': ' + v.message : '.'}`); dup.isNew = true; ui.fresh.add(dup.id);
      closeModal(); commit();
      toast(`${dup.name} enquired again. Added to their existing lead, no duplicate created.`, { type: 'info', action: { label: 'Open', act: 'open-lead', id: dup.id } });
      return;
    }
    const L = createLead({ name: v.name, phone, email: v.email, propertyId: pid, location: v.location, type: v.type, budget, message: v.message || 'Requested a site visit from the website.', source: 'Site-visit form' }, { fromWebsite: true });
    ui.fresh.add(L.id);
    closeModal(); commit();
    toast(`New website lead: ${L.name}, assigned to ${member(L.assignedTo).name}`, { type: 'info', action: { label: 'Open lead', act: 'open-lead', id: L.id } });
  },
  lead(f) {
    clearErr(f);
    const v = Object.fromEntries(new FormData(f)), phone = normPhone(v.phone), id = f.dataset.id;
    let bad = false;
    if (!v.name.trim()) { showErr(f, 'name', 'Enter a name.'); bad = true; }
    if (!phone) { showErr(f, 'phone', 'Enter a 10-digit Indian mobile number.'); bad = true; }
    const dup = phone && S.leads.find(l => l.phone === phone && l.id !== id);
    if (dup) { showErr(f, 'phone', `This number already belongs to ${dup.name}.`); bad = true; }
    if (bad) return;
    const budget = v.budget ? +v.budget * 1e5 : prop(v.propertyId).price;
    if (id) {
      const L = leadById(id), p = prop(v.propertyId);
      Object.assign(L, { name: v.name.trim(), phone, email: v.email.trim(), propertyId: p.id, location: p.location, type: p.type, budget, source: v.source, assignedTo: v.assignedTo, status: v.status });
      if (v.status === 'won' && !L.dealValue) L.dealValue = budget;
      if (v.status !== 'won') L.dealValue = null;
      if (isClosed(L) && !L.closedAt) L.closedAt = Date.now();
      if (!isClosed(L)) L.closedAt = null;
      closeModal(); commit(); toast('Lead updated');
    } else {
      const L = createLead({ name: v.name, phone, email: v.email, propertyId: v.propertyId, budget, source: v.source, assignedTo: v.assignedTo, message: v.message });
      ui.fresh.add(L.id); closeModal(); commit();
      toast(`${L.name} added and assigned to ${member(L.assignedTo).name}`, { action: { label: 'Open', act: 'open-lead', id: L.id } });
    }
  },
  book(f) {
    clearErr(f);
    const v = Object.fromEntries(new FormData(f)), t = fromInputs(v.date, v.time);
    const L = leadById(f.dataset.id || v.lead);
    let bad = false;
    if (!L) { showErr(f, 'lead', 'Choose a lead.'); bad = true; }
    if (!(t > Date.now() - MIN)) { showErr(f, 'time', 'Pick a time in the future.'); bad = true; }
    if (bad) return;
    if (f.dataset.appt) {
      const a = S.appts.find(x => x.id === f.dataset.appt); a.at = t; a.assignedTo = v.assignedTo; a.status = 'scheduled';
      closeModal(); commit(); toast(`Moved to ${fmtWhen(t)}`); return;
    }
    if (f.dataset.call) { logCall(L, ui.ld.outcome || 'interested', ui.ld.notes, ui.ld.dur); resetLd(); }
    bookVisit(L, { type: v.type, t, assignedTo: v.assignedTo, note: v.note });
    closeModal(); commit();
    toast(`${APPT_TYPE[v.type].label} booked: ${L.name}, ${fmtWhen(t)}`, ui.route === 'lead' ? {} : { action: { label: 'Open', act: 'open-lead', id: L.id } });
  },
  close(f) {
    clearErr(f);
    const L = leadById(f.dataset.id), v = Object.fromEntries(new FormData(f)), r = ui.closeResult;
    if (r === 'won' && !(+v.value > 0)) return showErr(f, 'value', 'Enter the final deal value.');
    const followAt = fromInputs(v.fdate, v.ftime);
    if (r === 'postponed' && !(followAt > Date.now())) return showErr(f, 'fdate', 'Pick a future date.');
    closeDeal(L, { result: r, value: +v.value, reason: v.reason, note: v.note, followAt });
    if (ui.ld && ui.ld.id === L.id) resetLd();
    commit();
    if (r === 'won') mWon(L);
    else { closeModal(); toast(r === 'lost' ? `${L.name} marked as Closed Lost` : `Postponed. Reminder set for ${fmtWhen(followAt)}`); }
  },
};
