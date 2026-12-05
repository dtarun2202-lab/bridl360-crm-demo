/* Every screen. Each page function returns HTML for <main>. */
const ui = {
  route: null, param: null, popFor: null, afterRender: null,
  leads: { chip: 'all', q: '', prop: '', member: '', source: '', range: '', sort: 'new', page: 1, fopen: false },
  ld: null,
  cal: { view: 'month', cursor: startOfDay(Date.now()), sel: startOfDay(Date.now()) },
  appts: { tab: 'upcoming' },
  props: { loc: '', type: '', bhk: '', budget: '', poss: '' },
  fresh: new Set(),
};

/* ---------- Shared bits ---------- */
const badge = (map, k) => `<span class="b ${map[k].cls}">${esc(map[k].label)}</span>`;
function scoreCell(l) {
  const s = score(l), [t] = tier(s);
  const col = s >= 70 ? '#ef4444' : s >= 40 ? '#f5a524' : '#3b82f6';
  return `<span class="score" title="${t} lead · score ${s}/100"><span class="bar"><i style="width:${s}%;background:${col}"></i></span>${s}</span>`;
}
const tierBadge = l => { const [t, c] = tier(score(l)); return `<span class="b ${c}">${ic('flame')}${t} · ${score(l)}</span>`; };
const ph = (title, sub, act = '') => `<div class="ph"><div><h1>${title}</h1>${sub ? `<p class="sub">${sub}</p>` : ''}</div>${act ? `<div class="ph-act">${act}</div>` : ''}</div>`;
const opts = (list, val, blank) => (blank ? `<option value="">${esc(blank)}</option>` : '') + list.map(o => { const [v, l] = Array.isArray(o) ? o : [o, o]; return `<option value="${esc(v)}" ${String(v) === String(val) ? 'selected' : ''}>${esc(l)}</option>`; }).join('');
const empty = (icon, text) => `<div class="empty">${ic(icon)}<p>${text}</p></div>`;
function pct(a, b) {
  if (!b) return a ? { c: 'up', t: `+${a}` } : { c: 'flat', t: '0%' };
  const p = Math.round((a - b) / b * 100);
  return { c: p > 0 ? 'up' : p < 0 ? 'down' : 'flat', t: (p > 0 ? '+' : '') + p + '%' };
}
const chg = c => `<span class="chg ${c.c}">${c.c === 'flat' ? '' : ic(c.c === 'up' ? 'up' : 'down')}${c.t}</span>`;
const callBtn = (id, label = 'Call', cls = 'out sm') => `<button class="btn ${cls}" data-act="call" data-id="${id}">${ic('phone')}${label}</button>`;

/* ---------- Dashboard ---------- */
function pDashboard() {
  const L = myLeads(), A = myAppts(), now = Date.now();
  const win = (t, from, to) => t > now - from * DAY && t <= now - to * DAY;
  const cnt = (arr, f, from, to) => arr.filter(x => f(x) && win(x.t, from, to)).length;
  const items = arr => arr.map(x => ({ ...x }));
  const leadT = L.map(l => ({ t: l.createdAt })), cbT = A.filter(a => a.type === 'callback').map(a => ({ t: a.createdAt })), vT = A.filter(a => a.type !== 'callback').map(a => ({ t: a.createdAt })), wonT = L.filter(l => l.status === 'won').map(l => ({ t: l.closedAt }));
  const all = () => true;
  const kp = [
    { lbl: 'Total Leads', v: L.length, c: pct(cnt(leadT, all, 30, 0), cnt(leadT, all, 60, 30)), icon: 'users', col: 'var(--blue)', chip: 'all' },
    { lbl: 'Follow-ups', v: callbacks().length, c: pct(cnt(cbT, all, 30, 0), cnt(cbT, all, 60, 30)), icon: 'phone', col: 'var(--brand)', to: 'followups' },
    { lbl: 'Appointments', v: visits().filter(a => a.status === 'scheduled' && a.at >= startOfDay(now)).length, c: pct(cnt(vT, all, 30, 0), cnt(vT, all, 60, 30)), icon: 'calCheck', col: 'var(--green)', to: 'appointments' },
    { lbl: 'Deals Closed', v: wonT.length, c: pct(cnt(wonT, all, 30, 0), cnt(wonT, all, 60, 30)), icon: 'trophy', col: 'var(--purple)', chip: 'closed' },
  ];
  const f = { total: L.length, contacted: L.filter(l => l.calls.length || l.status !== 'new').length, appt: L.filter(l => A.some(a => a.leadId === l.id && a.type !== 'callback')).length, won: wonT.length };
  const up = visits().filter(a => a.status === 'scheduled' && a.at >= now - HOUR).slice(0, 4);
  const today = callbacks().filter(a => a.at <= endOfDay(now)).slice(0, 6);
  const web = L.filter(l => l.source === 'Website enquiry' || l.source === 'Site-visit form').sort((a, b) => b.createdAt - a.createdAt).slice(0, 5);
  const won = L.filter(l => l.status === 'won').reduce((s, l) => s + l.dealValue, 0);

  return ph('Dashboard', 'Your real estate sales at a glance', `<button class="btn ghost" data-act="enquiry">${ic('globe')}Simulate website enquiry</button><button class="btn pri" data-act="add-lead">${ic('plus')}Add Lead</button>`) +
  `<div class="kpis">${kp.map(k => `<button class="kpi" data-act="kpi" data-to="${k.to || 'leads'}" data-chip="${k.chip || 'all'}"><span class="tile" style="background:${k.col}">${ic(k.icon)}</span><div class="lbl">${k.lbl}</div><div class="val"><b>${k.v}</b>${chg(k.c)}</div><small>vs the previous 30 days</small></button>`).join('')}</div>
  <div class="g2">
    <section class="card"><div class="card-h"><h2>Sales Pipeline</h2><span class="small muted">Won value ${inrShort(won)}</span></div>
      <div class="funnel">${funnelSvg()}<div class="legend">
        <div><i style="background:#3b82f6"></i>New Leads<b>${f.total}</b></div><div><i style="background:#fbbf24"></i>Contacted<b>${f.contacted}</b></div>
        <div><i style="background:#22c55e"></i>Appointments<b>${f.appt}</b></div><div><i style="background:#8b5cf6"></i>Closed<b>${f.won}</b></div></div></div>
      <p class="small muted" style="margin-top:14px">${f.total ? Math.round(f.won / f.total * 100) : 0}% of leads become deals · ${f.contacted ? Math.round(f.appt / f.contacted * 100) : 0}% of contacted leads book a visit</p>
    </section>
    <section class="card"><div class="card-h"><h2>Upcoming Appointments</h2><a class="link" href="#calendar">View All ${ic('arrowR')}</a></div>
      <div class="alist">${up.length ? up.map(a => { const l = leadById(a.leadId), p = prop(l.propertyId); return `<button class="arow" data-act="open-lead" data-id="${l.id}"><span class="thumb">${art(p)}</span><div><div class="when">${fmtWhen(a.at)}</div><div>${esc(p.name)}</div><div class="who">${ic(APPT_TYPE[a.type].icon)}${esc(l.name)} · ${APPT_TYPE[a.type].label}</div></div></button>`; }).join('') : empty('cal', 'No visits booked yet.')}</div>
    </section>
  </div>
  <div class="g2">
    <section class="card"><div class="card-h"><h2>Calls due today</h2><a class="link" href="#followups">All follow-ups ${ic('arrowR')}</a></div>
      ${today.length ? today.map(a => { const l = leadById(a.leadId); const over = a.at < now; return `<div class="task"><span class="t ${over ? 'over' : ''}">${over ? 'Overdue<br>' + dayLabel(a.at) : fmtTime(a.at)}</span><div><div class="nm" data-act="open-lead" data-id="${l.id}">${esc(l.name)}</div><div class="small muted">${esc(prop(l.propertyId).name)} · ${badge(OUTCOME, l.outcome)}</div></div>${callBtn(l.id)}</div>`; }).join('') : empty('checkCircle', 'No calls due today. Nice work.')}
    </section>
    <section class="card"><div class="card-h"><h2>Latest website enquiries</h2><button class="link" data-act="enquiry">Try one ${ic('arrowR')}</button></div>
      ${web.map(l => `<div class="task">${avatar(l.name, 'sm')}<div><div class="nm" data-act="open-lead" data-id="${l.id}">${esc(l.name)}${l.isNew ? '<span class="newtag">NEW</span>' : ''}</div><div class="small muted">${esc(prop(l.propertyId).name)} · ${ago(l.createdAt)}</div></div>${badge(STATUS, l.status)}</div>`).join('')}
    </section>
  </div>`;
}
function funnelSvg() {
  const C = ['#3b82f6', '#fbbf24', '#22c55e', '#8b5cf6'], W = [240, 180, 124, 72];
  let y = 6, s = '';
  W.forEach((w, i) => { const nw = i < 3 ? W[i + 1] : 40; const x1 = (260 - w) / 2, x2 = (260 - nw) / 2; s += `<path d="M${x1} ${y} H${x1 + w} L${x2 + nw} ${y + 44} H${x2} Z" fill="${C[i]}" stroke="${C[i]}" stroke-width="6" stroke-linejoin="round"/>`; y += 54; });
  return `<svg viewBox="0 0 260 222" role="img" aria-label="Sales pipeline funnel">${s}</svg>`;
}

/* ---------- All leads ---------- */
const CHIPS = [['all', 'All', () => true], ['new', 'New', l => l.status === 'new'], ['followup', 'Follow-up', l => ['followup', 'contacted', 'postponed'].includes(l.status)], ['appointment', 'Appointment', l => l.status === 'appointment'], ['closed', 'Closed', isClosed]];
function filteredLeads() {
  const f = ui.leads; let L = myLeads().filter((CHIPS.find(c => c[0] === f.chip) || CHIPS[0])[2]);
  if (f.q) { const q = f.q.toLowerCase(), d = f.q.replace(/\D/g, ''); L = L.filter(l => l.name.toLowerCase().includes(q) || prop(l.propertyId).name.toLowerCase().includes(q) || l.location.toLowerCase().includes(q) || (d.length >= 3 && l.phone.includes(d))); }
  if (f.prop) L = L.filter(l => l.propertyId === f.prop);
  if (f.member) L = L.filter(l => l.assignedTo === f.member);
  if (f.source) L = L.filter(l => l.source === f.source);
  if (f.range) L = L.filter(l => l.createdAt > Date.now() - +f.range * DAY);
  const nx = l => nextItem(l)?.at ?? Infinity;
  const sorts = { new: (a, b) => b.createdAt - a.createdAt, name: (a, b) => a.name.localeCompare(b.name), score: (a, b) => score(b) - score(a), next: (a, b) => nx(a) - nx(b) };
  const key = f.sort.replace('-r', ''); L.sort(sorts[key]); if (f.sort.endsWith('-r')) L.reverse();
  return L;
}
function pLeads() {
  const f = ui.leads, mine = myLeads();
  const nActive = ['prop', 'member', 'source', 'range'].filter(k => f[k]).length;
  return ph('All Leads', `${mine.length} total enquiries`, `<button class="btn ghost" data-act="enquiry">${ic('globe')}Simulate website enquiry</button><button class="btn pri" data-act="add-lead">${ic('plus')}Add Lead</button>`) +
  `<section class="card">
    <div class="tools"><div class="chips">${CHIPS.map(([v, l, fn]) => `<button class="chip ${f.chip === v ? 'on' : ''}" data-act="chip" data-v="${v}">${l}<em>${mine.filter(fn).length}</em></button>`).join('')}</div>
      <div class="r"><label class="mini-search">${ic('search')}<input data-in="leads-q" value="${esc(f.q)}" placeholder="Name, phone, project" aria-label="Filter leads"></label>
      <button class="btn out sm" data-act="toggle-filter">${ic('filter')}Filter${nActive ? ` (${nActive})` : ''}${ic(f.fopen ? 'chevU' : 'chevD')}</button></div></div>
    ${f.fopen ? `<div class="fpanel">
      <label class="field"><span>Property</span><select class="inp" data-ch="lf" data-k="prop">${opts(PROPERTIES.map(p => [p.id, p.name]), f.prop, 'All properties')}</select></label>
      <label class="field"><span>Salesperson</span><select class="inp" data-ch="lf" data-k="member">${opts(TEAM.map(u => [u.id, u.name]), f.member, 'Everyone')}</select></label>
      <label class="field"><span>Source</span><select class="inp" data-ch="lf" data-k="source">${opts(SOURCES, f.source, 'All sources')}</select></label>
      <label class="field"><span>Enquiry date</span><select class="inp" data-ch="lf" data-k="range">${opts([['1', 'Last 24 hours'], ['7', 'Last 7 days'], ['30', 'Last 30 days']], f.range, 'Any time')}</select></label>
      <button class="btn out" data-act="clear-filter">Clear</button></div>` : ''}
    <div id="leadsTable">${leadsTable()}</div>
  </section>`;
}
function leadsTable() {
  const L = filteredLeads(), per = 10, pages = Math.max(1, Math.ceil(L.length / per));
  const f = ui.leads; f.page = clamp(f.page, 1, pages);
  const rows = L.slice((f.page - 1) * per, f.page * per);
  const sortTh = (k, label) => `<th><button data-act="sort" data-v="${k}">${label}${f.sort.startsWith(k) ? ic(f.sort.endsWith('-r') ? 'down' : 'up') : ''}</button></th>`;
  if (!L.length) return empty('search', 'No leads match these filters.') + `<p style="text-align:center"><button class="btn out sm" data-act="clear-filter">Clear filters</button></p>`;
  const pgs = []; for (let i = 1; i <= pages; i++) if (i === 1 || i === pages || Math.abs(i - f.page) <= 1) pgs.push(i); else if (pgs.at(-1) !== '…') pgs.push('…');
  return `<div class="tablewrap"><table class="stack"><thead><tr>${sortTh('name', 'Name')}<th>Phone</th><th>Property</th><th>Status</th><th>Call Outcome</th>${sortTh('next', 'Next Follow-up')}${sortTh('score', 'Score')}<th></th></tr></thead><tbody>
  ${rows.map(l => { const nx = nextItem(l); return `<tr data-lead="${l.id}" class="${l.isNew || ui.fresh.has(l.id) ? 'fresh' : ''}">
    <td><div class="nm-cell">${avatar(l.name, 'sm')}<div><b>${esc(l.name)}${l.isNew ? '<span class="newtag">NEW</span>' : ''}</b><small>${esc(l.source)} · ${ago(l.createdAt)}</small></div></div></td>
    <td class="hide-m nowrap">${fmtPhone(l.phone)}</td><td class="hide-m">${esc(prop(l.propertyId).name)}</td><td>${badge(STATUS, l.status)}</td>
    <td class="hide-m">${badge(OUTCOME, l.outcome)}</td><td class="hide-m nowrap">${nx ? `<span class="${nx.at < Date.now() ? 'chg down' : ''}">${fmtWhen(nx.at)}</span>` : '—'}</td><td class="hide-m">${scoreCell(l)}</td>
    <td><button class="kebab" data-act="lead-menu" data-id="${l.id}" aria-label="Actions for ${esc(l.name)}">${ic('dots')}</button></td></tr>`; }).join('')}
  </tbody></table></div>
  <div class="pager"><span>Showing ${(f.page - 1) * per + 1}–${Math.min(f.page * per, L.length)} of ${L.length}</span>
  <div class="pages"><button data-act="page" data-v="${f.page - 1}" ${f.page === 1 ? 'disabled' : ''} aria-label="Previous page">${ic('chevL')}</button>${pgs.map(p => p === '…' ? '<button disabled>…</button>' : `<button data-act="page" data-v="${p}" class="${p === f.page ? 'on' : ''}">${p}</button>`).join('')}<button data-act="page" data-v="${f.page + 1}" ${f.page === pages ? 'disabled' : ''} aria-label="Next page">${ic('chevR')}</button></div></div>`;
}
function renderLeadsTable() { const el = $('#leadsTable'); if (el) el.innerHTML = leadsTable(); }

/* ---------- Lead detail ---------- */
function timeline(l) {
  const ev = [];
  const web = l.source === 'Website enquiry' || l.source === 'Site-visit form';
  ev.push({ at: l.createdAt, i: web ? 'globe' : 'user', c: 'b', t: web ? `${l.source} received` : `Lead added (${l.source})`, b: '' });
  for (const c of l.calls) ev.push({ at: c.at, i: c.outcome === 'not_picked' ? 'phoneOff' : 'phone', c: c.outcome === 'not_picked' ? 'r' : c.outcome === 'call_later' ? 'o' : c.outcome === 'not_interested' ? '' : 'g', t: `Call · ${OUTCOME[c.outcome].label}`, m: c.dur ? fmtDur(c.dur) : '', b: c.notes, by: c.by, call: c });
  for (const a of leadAppts(l.id)) {
    ev.push({ at: a.createdAt, i: APPT_TYPE[a.type].icon, c: 'o', t: `${APPT_TYPE[a.type].label} booked for ${fmtWhen(a.at)}`, b: a.note });
    if (a.status === 'done' && a.type !== 'callback') ev.push({ at: a.at + HOUR, i: 'checkCircle', c: 'g', t: `${APPT_TYPE[a.type].label} completed`, b: '' });
    if (a.status === 'missed') ev.push({ at: a.at + HOUR, i: 'x', c: 'r', t: `${APPT_TYPE[a.type].label} missed`, b: '' });
  }
  for (const n of l.notes) ev.push({ at: n.at, i: 'note', c: '', t: n.by === 'web' ? 'Enquiry message' : 'Note', b: n.text, by: n.by === 'web' ? null : n.by });
  if (l.status === 'won') ev.push({ at: l.closedAt, i: 'trophy', c: 'p', t: `Deal closed · ${inr(l.dealValue)}`, b: '' });
  if (l.status === 'lost') ev.push({ at: l.closedAt, i: 'x', c: 'r', t: 'Marked Closed Lost', b: l.lostReason });
  return ev.sort((a, b) => b.at - a.at);
}
const tlHtml = (list, L) => list.length ? `<ol class="tl">${list.map(e => `<li><span class="tic ${e.c}">${ic(e.i)}</span><div><div class="h">${esc(e.t)}<time>${fmtDateTime(e.at)}</time>${e.m ? `<span class="b b-gray">${esc(e.m)}</span>` : ''}</div>${e.b ? `<div class="body">${esc(e.b)}</div>` : ''}${e.by ? `<div class="small muted">by ${esc(member(e.by).name)}</div>` : ''}${e.call && L ? callRec(e.call, L) : ''}</div></li>`).join('')}</ol>` : empty('note', 'Nothing here yet.');

function apptRows(list, opts = {}) {
  return list.map(a => {
    const l = leadById(a.leadId), p = prop(l.propertyId), t = APPT_TYPE[a.type], over = a.status === 'scheduled' && a.at < Date.now();
    const stB = a.status === 'scheduled' ? (over ? `<span class="b b-red">${a.type === 'callback' ? 'Overdue' : 'Needs update'}</span>` : '<span class="b b-blue">Scheduled</span>') : a.status === 'done' ? '<span class="b b-green">Done</span>' : a.status === 'missed' ? '<span class="b b-red">Missed</span>' : '<span class="b b-gray">Cancelled</span>';
    return `<div class="row ${opts.thumb ? 'vrow' : ''}">${opts.thumb ? `<span class="thumb">${art(p)}</span>` : `<div class="time ${over ? 'over' : ''}">${fmtTime(a.at)}<small>${dayLabel(a.at)}</small></div>`}
      <div class="who" data-act="open-lead" data-id="${l.id}">${opts.thumb ? '' : avatar(l.name, 'sm')}<div><b>${opts.thumb ? fmtWhen(a.at) + ' · ' : ''}${esc(l.name)}</b><small>${fmtPhone(l.phone)} · ${esc(p.name)}</small></div></div>
      <div class="what">${ic(t.icon)} ${t.label} ${stB}${a.note ? `<div class="small muted">${esc(a.note)}</div>` : ''}<div class="small muted">${esc(member(a.assignedTo).name)}</div></div>
      <div class="acts">${a.status === 'scheduled' ? `${a.type === 'callback' ? callBtn(l.id) : ''}<button class="btn out sm" data-act="appt-done" data-id="${a.id}">${ic('check')}Done</button>${a.type !== 'callback' ? `<button class="btn out sm" data-act="appt-missed" data-id="${a.id}">Missed</button>` : `<button class="btn out sm" data-act="snooze" data-id="${a.id}">+1 day</button>`}<button class="btn out sm" data-act="appt-move" data-id="${a.id}">${ic('clock')}Move</button>` : ''}</div></div>`;
  }).join('');
}

function pLead(id) {
  const L = leadById(id);
  if (!L) return ph('Lead not found', 'It may have been deleted.', `<a class="btn out" href="#leads">${ic('back')}Back to Leads</a>`);
  if (!ui.ld || ui.ld.id !== id) { ui.ld = { id, tab: 'overview' }; resetLd(); }
  if (L.isNew) { L.isNew = false; ui.fresh.add(L.id); persist(); }
  const d = ui.ld, p = prop(L.propertyId), ap = leadAppts(L.id);
  const notesAll = [...L.notes.map(n => ({ at: n.at, i: 'note', c: '', t: n.by === 'web' ? 'Enquiry message' : 'Note', b: n.text, by: n.by === 'web' ? null : n.by })), ...L.calls.filter(c => c.notes).map(c => ({ at: c.at, i: 'phone', c: 'g', t: `Call note · ${OUTCOME[c.outcome].label}`, b: c.notes, by: c.by }))].sort((a, b) => b.at - a.at);
  const tabs = [['overview', 'Overview'], ['calls', 'Call History', L.calls.length], ['appts', 'Appointments', ap.length], ['notes', 'Notes', notesAll.length]];

  let pane = '';
  if (d.tab === 'overview') pane = isClosed(L) ? closedPane(L) : overviewPane(L);
  if (d.tab === 'calls') pane = L.calls.length ? recSummary(L) + tlHtml(timeline(L).filter(e => e.call), L) : empty('phone', 'No calls yet. Use the Call button to make the first one.');
  if (d.tab === 'appts') pane = ap.length ? apptRows([...ap].reverse()) : empty('cal', 'No appointments yet.') + `<p style="text-align:center"><button class="btn pri" data-act="book" data-id="${L.id}">${ic('calCheck')}Book Appointment</button></p>`;
  if (d.tab === 'notes') pane = `<div class="sec"><textarea class="inp" id="newnote" maxlength="500" placeholder="Add a note about this lead…"></textarea><div style="text-align:right;margin-top:8px"><button class="btn pri sm" data-act="add-note">Save note</button></div></div>${tlHtml(notesAll)}`;

  return `<div class="ld">
  <aside class="card ld-side">
    <a class="back" href="#leads">${ic('back')}Back to Leads</a>
    <div class="ld-who">${avatar(L.name, 'lg')}<h2>${esc(L.name)}</h2><div class="ph-no">${fmtPhone(L.phone)}</div><div style="display:flex;gap:6px;flex-wrap:wrap;justify-content:center;margin-top:6px">${badge(STATUS, L.status)}${tierBadge(L)}</div></div>
    <div class="callbar"><button class="btn pri block" data-act="call" data-id="${L.id}">${ic('phone')}Call ${esc(L.name.split(' ')[0])}</button></div>
    <div class="ld-art">${art(p)}</div>
    <div class="kv">
      <div><span>Interested in</span><b>${esc(p.name)}</b> <span>${esc(p.location)} · ${esc(p.type)}${p.bhk !== '—' ? ' · ' + esc(p.bhk) : ''}</span></div>
      <div><span>Budget</span><b>${inrShort(L.budget)}</b> <span>Listed at ${inrShort(p.price)}</span></div>
      <div><span>Enquiry date</span><b>${fmtDateTime(L.createdAt)}</b></div>
      <div><span>Source</span><b>${esc(L.source)}</b></div>
      ${L.email ? `<div><span>Email</span><b style="overflow-wrap:anywhere">${esc(L.email)}</b></div>` : ''}
      <label><span class="small muted">Assigned to</span><select class="inp" data-ch="assign">${opts(TEAM.map(u => [u.id, u.name]), L.assignedTo)}</select></label>
      <button class="btn out sm" data-act="edit-lead" data-id="${L.id}">${ic('edit')}Edit details</button>
    </div>
  </aside>
  <section class="card ld-main">
    <div class="tabs" role="tablist">${tabs.map(([v, l, n]) => `<button role="tab" class="${d.tab === v ? 'on' : ''}" data-act="tab" data-v="${v}">${l}${n !== undefined ? `<em>${n}</em>` : ''}</button>`).join('')}</div>
    <div class="pane">${pane}</div>
  </section></div>`;
}

function overviewPane(L) {
  const d = ui.ld, o = d.outcome;
  const B = [['interested', 'k-pick', 'phone', 'Picked Up', '(Interested)'], ['not_picked', 'k-miss', 'phoneOff', 'Not Picked', ''], ['call_later', 'k-later', 'clock', 'Call Later', ''], ['not_interested', 'k-no', 'x', 'Not Interested', '']];
  const hints = {
    null: d.dur ? `Call ended after ${fmtDur(d.dur)}. Select what happened.` : 'After each call, pick what happened. Every outcome is saved to Call History.',
    interested: 'They picked up. Set a follow-up callback, or book a site visit straight away.',
    not_picked: 'No answer. Choose a quick callback time and set the reminder.',
    call_later: 'Choose when they asked you to call back.',
    not_interested: 'Pick a reason. The lead moves to Closed Lost.',
  };
  const up = leadAppts(L.id).filter(a => a.status === 'scheduled');
  return `<div class="sec" id="callSec"><h3>Call Status</h3>
    <div class="cs">${B.map(([v, k, i, t, s]) => `<button class="${k} ${o === v ? 'on' : ''}" data-act="outcome" data-v="${v}" aria-pressed="${o === v}">${ic(i)}<span>${t}${s ? `<small>${s}</small>` : ''}</span></button>`).join('')}</div>
    <div class="hint">${ic('spark')}${esc(hints[o] || hints.null)}</div>
    ${d.rec ? `<div class="pending-rec"><div class="small" style="display:flex;justify-content:space-between;gap:8px;flex-wrap:wrap;margin-bottom:6px"><b>Recording of this call</b><span class="muted">Saved with the call when you choose an outcome · <button class="link" data-act="rec-remove">Remove</button></span></div>${recPlayer({ id: 'pending', rec: d.rec, outcome: o || 'interested', by: L.assignedTo }, L)}</div>`
      : S.settings.callMode === 'device' && (d.dur || o) && o !== 'not_picked' ? `<label class="attach" style="margin-top:12px">${ic('upload')}Attach your phone's recording of this call (optional)<input type="file" accept="audio/*" data-ch="attach-rec" hidden></label>` : ''}</div>
  ${o === 'not_interested' ? `<div class="sec"><h3>Reason</h3><select class="inp" data-in="ld-reason" style="max-width:360px">${opts(LOST_REASONS, d.reason)}</select></div>` :
  `<div class="sec"><h3>Schedule Follow-up</h3>
    <div class="quick">${[['1h', 'In 1 hour'], ['eve', 'This evening, 6 PM'], ['tom', 'Tomorrow, 11 AM'], ['2d', 'In 2 days']].map(([v, l]) => `<button data-act="quick" data-v="${v}">${l}</button>`).join('')}</div>
    <div class="sched"><input type="date" class="inp" data-in="ld-date" value="${d.date}" min="${dateVal(Date.now())}" aria-label="Follow-up date"><input type="time" class="inp" data-in="ld-time" value="${d.time}" aria-label="Follow-up time"><button class="btn pri" data-act="set-reminder">${ic('bell')}Set Reminder</button></div></div>`}
  <div class="sec"><h3>Notes</h3><textarea class="inp" data-in="ld-notes" maxlength="500" placeholder="What did they say? Budget, timing, objections…">${esc(d.notes)}</textarea>
    <div class="counter"><button class="link" data-act="save-note" style="float:left">Save as note only</button><span id="ncount">${d.notes.length}</span>/500</div></div>
  <div class="actions">${o === 'not_interested'
    ? `<button class="btn danger" data-act="mark-lost">${ic('x')}Mark as Lost</button><button class="btn out" data-act="save-call">Log call only</button>`
    : `<button class="btn pri" data-act="book" data-id="${L.id}">${ic('calCheck')}Book Appointment</button><button class="btn out" data-act="close-deal" data-id="${L.id}">${ic('checkCircle')}Mark Deal Closed</button>`}</div>
  ${up.length ? `<div class="sec" style="margin-top:28px"><h3>Coming up</h3>${apptRows(up)}</div>` : ''}
  <div class="sec" style="margin-top:28px"><h3>Recent activity</h3>${tlHtml(timeline(L).slice(0, 5), L)}</div>`;
}
function closedPane(L) {
  const won = L.status === 'won', p = prop(L.propertyId);
  return `<div class="closed-box ${won ? 'won' : 'lost'}"><span class="tile" style="width:54px;height:54px;border-radius:14px;display:grid;place-items:center;background:${won ? '#22c55e' : '#ef4444'};color:#fff">${ic(won ? 'trophy' : 'x')}</span>
    <div style="flex:1"><div class="small muted">${won ? 'Deal closed' : 'Closed lost'} · ${fmtDate(L.closedAt)}</div><div class="big">${won ? inr(L.dealValue) : esc(L.lostReason || 'No reason given')}</div><div class="small">${esc(p.name)} · ${esc(member(L.assignedTo).name)}</div></div>
    <button class="btn out" data-act="reopen">${ic('refresh')}Reopen lead</button></div>
  <div class="sec" style="margin-top:26px"><h3>Full history</h3>${tlHtml(timeline(L), L)}</div>`;
}

/* ---------- Follow-ups ---------- */
function pFollowups() {
  const now = Date.now(), cb = callbacks();
  const groups = [['Overdue', cb.filter(a => a.at < now), 'alert'], ['Today', cb.filter(a => a.at >= now && a.at <= endOfDay(now)), 'clock'], ['Tomorrow', cb.filter(a => sameDay(a.at, addDays(now, 1))), 'cal'], ['Later', cb.filter(a => a.at > endOfDay(addDays(now, 1))), 'calCheck']];
  return ph('Follow-ups', `${cb.length} callbacks scheduled · ${groups[0][1].length} overdue`) +
    (cb.length ? groups.filter(g => g[1].length).map(([t, list, i]) => `<div class="group"><h3>${ic(i)}${t} <span class="b ${t === 'Overdue' ? 'b-red' : 'b-gray'}">${list.length}</span></h3>${apptRows(list)}</div>`).join('') : `<section class="card">${empty('checkCircle', 'No callbacks scheduled. Set one from any lead after a call.')}</section>`);
}

/* ---------- Appointments ---------- */
function pAppointments() {
  const now = Date.now(), v = visits();
  const T = [['upcoming', 'Upcoming', v.filter(a => a.status === 'scheduled' && a.at >= now)], ['update', 'Needs update', v.filter(a => a.status === 'scheduled' && a.at < now)], ['past', 'Completed', v.filter(a => a.status !== 'scheduled').reverse()]];
  const cur = T.find(t => t[0] === ui.appts.tab) || T[0];
  return ph('Appointments', 'Site visits and virtual tours', `<button class="btn pri" data-act="cal-new">${ic('plus')}New appointment</button>`) +
    `<div class="chips" style="margin-bottom:16px">${T.map(([k, l, list]) => `<button class="chip ${cur[0] === k ? 'on' : ''}" data-act="appt-tab" data-v="${k}">${l}<em>${list.length}</em></button>`).join('')}</div>
    ${cur[0] === 'update' && cur[2].length ? `<div class="hint" style="margin:0 0 14px">${ic('alert')}These visits have passed. Mark each one Done or Missed, then record the deal result.</div>` : ''}
    ${cur[2].length ? apptRows(cur[2], { thumb: true }) : `<section class="card">${empty('calCheck', 'Nothing here.')}</section>`}`;
}

/* ---------- Calendar ---------- */
function pCalendar() {
  const c = ui.cal, now = Date.now(), A = myAppts().filter(a => a.status !== 'cancelled');
  const on = t => A.filter(a => sameDay(a.at, t)).sort((a, b) => a.at - b.at);
  const evChip = a => { const l = leadById(a.leadId); return `<span class="ev ${APPT_TYPE[a.type].cls} ${a.status === 'done' ? 'done' : ''}">${fmtTime(a.at).replace(':00', '')} ${esc(l.name.split(' ')[0])}</span>`; };
  const wev = a => { const l = leadById(a.leadId); return `<button class="wev ${APPT_TYPE[a.type].cls}" data-act="open-lead" data-id="${l.id}"><b>${fmtTime(a.at)}</b>${esc(l.name)}<br><span>${APPT_TYPE[a.type].label}</span></button>`; };
  let title, body;
  if (c.view === 'month') {
    const first = new Date(c.cursor); first.setDate(1);
    title = `${MONTH[first.getMonth()]} ${first.getFullYear()}`;
    const start = addDays(startOfDay(first), -first.getDay());
    let cells = '';
    for (let i = 0; i < 42; i++) {
      const t = addDays(start, i), ev = on(t), d = new Date(t);
      cells += `<button class="mc ${d.getMonth() !== first.getMonth() ? 'out' : ''} ${sameDay(t, now) ? 'today' : ''} ${sameDay(t, c.sel) ? 'sel' : ''}" data-act="cal-day" data-t="${t}" aria-label="${fmtDate(t)}, ${ev.length} events"><span class="dn">${d.getDate()}</span>${ev.slice(0, 2).map(evChip).join('')}${ev.length > 2 ? `<span class="more">+${ev.length - 2} more</span>` : ''}<span class="dots">${ev.slice(0, 3).map(a => `<i style="background:${a.type === 'callback' ? '#3b82f6' : a.type === 'virtual' ? '#8b5cf6' : '#f26b1d'}"></i>`).join('')}</span></button>`;
    }
    body = `<div class="month">${WD.map(w => `<div class="dh">${w}</div>`).join('')}${cells}</div>`;
  } else if (c.view === 'week') {
    const s = addDays(startOfDay(c.cursor), -new Date(c.cursor).getDay());
    title = `${fmtDate(s).replace(/ \d{4}$/, '')} – ${fmtDate(addDays(s, 6))}`;
    body = `<div class="week">${[0, 1, 2, 3, 4, 5, 6].map(i => { const t = addDays(s, i); return `<div class="wcol ${sameDay(t, now) ? 'today' : ''}"><h4>${WD[new Date(t).getDay()]}<b>${new Date(t).getDate()}</b></h4>${on(t).map(wev).join('') || '<span class="small muted" style="text-align:center">—</span>'}</div>`; }).join('')}</div>`;
  } else {
    title = `${dayLabel(c.cursor)} · ${fmtDate(c.cursor)}`;
    const ev = on(c.cursor), nowH = new Date().getHours();
    body = `<div class="day">${Array.from({ length: 13 }, (_, i) => i + 8).map(h => `<div class="hr">${fmtHour(h)}</div><div class="slot ${sameDay(c.cursor, now) && h === nowH ? 'now' : ''}">${ev.filter(a => new Date(a.at).getHours() === h).map(wev).join('')}</div>`).join('')}</div>`;
  }
  const sel = on(c.sel);
  return `<div class="cal-h"><h1>Calendar</h1><div class="ph-act"><div class="seg">${['month', 'week', 'day'].map(v => `<button class="${c.view === v ? 'on' : ''}" data-act="cal-view" data-v="${v}">${v[0].toUpperCase() + v.slice(1)}</button>`).join('')}</div><button class="btn pri" data-act="cal-new">${ic('plus')}New</button></div></div>
  <section class="card"><div class="cal-h"><div class="cal-nav"><button class="kebab" data-act="cal-move" data-v="-1" aria-label="Previous">${ic('chevL')}</button><h2>${title}</h2><button class="kebab" data-act="cal-move" data-v="1" aria-label="Next">${ic('chevR')}</button></div>
    <div style="display:flex;gap:14px;align-items:center;flex-wrap:wrap"><span class="small"><span class="ev ev-site" style="display:inline">Site visit</span> <span class="ev ev-virtual" style="display:inline">Virtual</span> <span class="ev ev-call" style="display:inline">Callback</span></span><button class="btn out sm" data-act="cal-move" data-v="0">Today</button></div></div>
    ${body}
    ${c.view === 'month' ? `<h3 style="margin:20px 0 0">${dayLabel(c.sel)} · ${fmtDate(c.sel)}</h3><div class="agenda">${sel.length ? sel.map(a => { const l = leadById(a.leadId); return `<button class="agenda-it ${a.type}" data-act="open-lead" data-id="${l.id}">${ic(a.type === 'callback' ? 'phone' : a.type === 'virtual' ? 'video' : 'home')}<div><b>${fmtTime(a.at)} – ${fmtTime(a.at + (a.type === 'callback' ? 15 * MIN : HOUR))}</b>${esc(l.name)} – ${a.type === 'callback' ? 'Callback' : APPT_TYPE[a.type].label} · ${esc(prop(l.propertyId).name)}${a.status === 'done' ? ' · done' : ''}</div></button>`; }).join('') : `<p class="muted small">Nothing booked. <button class="link" data-act="cal-new">Book something</button></p>`}</div>` : ''}
  </section>`;
}

/* ---------- Properties (mirrors the website's filters) ---------- */
function pProperties() {
  const f = ui.props, L = myLeads();
  const list = PROPERTIES.filter(p => (!f.loc || p.location === f.loc) && (!f.type || p.type === f.type) && (!f.bhk || p.bhk.includes(f.bhk)) &&
    (!f.budget || (p.price >= BUDGETS[f.budget].min && p.price < BUDGETS[f.budget].max)) && (!f.poss || (f.poss === 'ready' ? /Ready/.test(p.possession) : !/Ready/.test(p.possession))));
  return ph('Properties', 'The same filters visitors use on the website') +
  `<div class="fpanel" style="grid-template-columns:repeat(5,minmax(0,1fr))">
    <label class="field"><span>Location / Area</span><select class="inp" data-ch="pf" data-k="loc">${opts(LOCATIONS, f.loc, 'All locations')}</select></label>
    <label class="field"><span>Property type</span><select class="inp" data-ch="pf" data-k="type">${opts(PTYPES, f.type, 'All types')}</select></label>
    <label class="field"><span>BHK</span><select class="inp" data-ch="pf" data-k="bhk">${opts([['2', '2 BHK'], ['3', '3 BHK'], ['4', '4 BHK']], f.bhk, 'Any')}</select></label>
    <label class="field"><span>Budget</span><select class="inp" data-ch="pf" data-k="budget">${opts(BUDGETS.map((b, i) => [i, b.label]), f.budget, 'Any budget')}</select></label>
    <label class="field"><span>Possession</span><select class="inp" data-ch="pf" data-k="poss">${opts([['ready', 'Ready to move'], ['uc', 'Under construction']], f.poss, 'Any')}</select></label></div>
  ${list.length ? `<div class="pgrid">${list.map(p => { const pl = L.filter(l => l.propertyId === p.id); const v = S.appts.filter(a => a.type !== 'callback' && pl.some(l => l.id === a.leadId)).length; return `<article class="card pcard"><div class="pa">${art(p)}<span class="b ${/Ready/.test(p.possession) ? 'b-green' : 'b-amber'}">${esc(p.possession)}</span></div>
    <div class="pb"><h3 style="font-size:17px">${esc(p.name)}</h3><div class="small muted" style="display:flex;gap:4px;align-items:center">${ic('pin')}${esc(p.location)}</div>
    <div class="price">${inrShort(p.price)}</div><div class="specs"><span>${esc(p.type)}</span>${p.bhk !== '—' ? `<span>${esc(p.bhk)}</span>` : ''}<span>${p.area.toLocaleString('en-IN')} sq ft</span><span>${p.units} units</span></div>
    <div class="stats"><div><b>${pl.length}</b><span>Leads</span></div><div><b>${v}</b><span>Visits</span></div><div><b>${pl.filter(l => l.status === 'won').length}</b><span>Sold</span></div></div>
    <button class="btn out sm" data-act="prop-leads" data-id="${p.id}">View ${pl.length} leads ${ic('arrowR')}</button></div></article>`; }).join('')}</div>` : `<section class="card">${empty('building', 'No property matches these filters.')}</section>`}`;
}

/* ---------- Team ---------- */
function teamStats(u) {
  const L = S.leads.filter(l => l.assignedTo === u.id), calls = L.flatMap(l => l.calls);
  const won = L.filter(l => l.status === 'won'), lost = L.filter(l => l.status === 'lost');
  return { leads: L.length, calls: calls.length, pick: calls.length ? Math.round(calls.filter(c => c.outcome !== 'not_picked').length / calls.length * 100) : 0,
    visits: S.appts.filter(a => a.type !== 'callback' && L.some(l => l.id === a.leadId)).length, won: won.length, close: won.length + lost.length ? Math.round(won.length / (won.length + lost.length) * 100) : 0,
    rev: won.reduce((s, l) => s + l.dealValue, 0), open: L.filter(isOpen).length };
}
function pTeam() {
  const rows = TEAM.map(u => ({ u, s: teamStats(u) }));
  const best = rows.reduce((a, b) => b.s.close > a.s.close ? b : a);
  return ph('Sales Team', 'New website leads are shared out in turn (round-robin)') +
  `<div class="tgrid">${rows.map(({ u, s }) => `<article class="card"><div style="display:flex;gap:12px;align-items:center">${avatar(u.name, 'lg')}<div><h3 style="font-size:17px">${esc(u.name)}</h3><div class="small muted">${esc(u.role)}</div>${u === best.u ? '<span class="b b-orange" style="margin-top:4px">Best close rate</span>' : ''}</div></div>
    <div class="mgrid"><div><b>${s.leads}</b><span>Leads</span></div><div><b>${s.calls}</b><span>Calls made</span></div><div><b>${s.pick}%</b><span>Pickup rate</span></div><div><b>${s.visits}</b><span>Visits</span></div><div><b>${s.won}</b><span>Deals won</span></div><div><b>${inrShort(s.rev)}</b><span>Revenue</span></div></div>
    <div style="margin-top:16px"><div style="display:flex;justify-content:space-between" class="small"><span>Close rate</span><b>${s.close}%</b></div><div class="meter" style="margin-top:6px"><i style="width:${s.close}%"></i></div></div>
    <div class="small muted" style="margin-top:10px">${s.open} open leads</div>
    <button class="btn out sm block" style="margin-top:14px" data-act="view-as" data-v="${u.id}">${ic('eye')}View CRM as ${esc(u.name.split(' ').at(-1))}</button></article>`).join('')}</div>`;
}

/* ---------- Reports & insights ---------- */
function pReports() {
  const L = myLeads(), calls = L.flatMap(l => l.calls), won = L.filter(l => l.status === 'won'), lost = L.filter(l => l.status === 'lost');
  const byHour = Array.from({ length: 11 }, (_, i) => { const h = i + 9, c = calls.filter(x => new Date(x.at).getHours() === h); return { h, n: c.length, r: c.length ? Math.round(c.filter(x => x.outcome !== 'not_picked').length / c.length * 100) : 0 }; });
  const best = byHour.filter(b => b.n >= 4).sort((a, b) => b.r - a.r)[0] || byHour[0];
  const group = (key, keys) => keys.map(k => { const g = L.filter(l => key(l) === k); const w = g.filter(l => l.status === 'won').length, c = g.filter(isClosed).length; return { k, n: g.length, w, rate: c ? Math.round(w / c * 100) : 0 }; }).filter(x => x.n);
  const byType = group(l => l.type, PTYPES), byLoc = group(l => l.location, LOCATIONS).sort((a, b) => b.n - a.n), bySrc = group(l => l.source, SOURCES).sort((a, b) => b.n - a.n);
  const firstCall = L.filter(l => l.calls.length).map(l => (l.calls[0].at - l.createdAt) / HOUR);
  const avgFirst = firstCall.length ? firstCall.reduce((a, b) => a + b, 0) / firstCall.length : 0;
  const pickRate = calls.length ? Math.round(calls.filter(c => c.outcome !== 'not_picked').length / calls.length * 100) : 0;
  const pipe = L.filter(l => l.status === 'appointment').reduce((s, l) => s + l.budget, 0);
  const topType = [...byType].sort((a, b) => b.rate - a.rate)[0], topLoc = byLoc[0];
  const team = TEAM.map(u => ({ u, s: teamStats(u) })).sort((a, b) => b.s.close - a.s.close);
  const hot = L.filter(isOpen).sort((a, b) => score(b) - score(a)).slice(0, 6);
  const maxN = Math.max(...byType.map(x => x.n), 1), maxL = Math.max(...byLoc.map(x => x.n), 1), maxS = Math.max(...bySrc.map(x => x.n), 1), maxR = Math.max(...byHour.map(x => x.r), 1);
  const hb = (label, n, max, extra, wonN) => `<div class="hb"><span>${esc(label)}</span><span class="track"><i style="width:${n / max * 100}%;background:#fbd3b8"></i>${wonN !== undefined ? `<i class="won" style="width:${wonN / max * 100}%"></i>` : ''}</span><b>${extra}</b></div>`;

  return ph('Reports & Insights', 'How leads, calls and deals are performing', `<span class="tag-sample">${ic('spark')}Insights are calculated from the sample data in this demo</span>`) +
  `<div class="kpis">
    <div class="kpi"><span class="tile" style="background:var(--purple)">${ic('trophy')}</span><div class="lbl">Win rate</div><div class="val"><b>${won.length + lost.length ? Math.round(won.length / (won.length + lost.length) * 100) : 0}%</b></div><small>${won.length} won of ${won.length + lost.length} closed leads</small></div>
    <div class="kpi"><span class="tile" style="background:var(--brand)">${ic('phone')}</span><div class="lbl">Call pickup rate</div><div class="val"><b>${pickRate}%</b></div><small>${calls.length} calls logged</small></div>
    <div class="kpi"><span class="tile" style="background:var(--blue)">${ic('clock')}</span><div class="lbl">Time to first call</div><div class="val"><b>${avgFirst < 1 ? Math.round(avgFirst * 60) + ' min' : avgFirst.toFixed(1) + ' h'}</b></div><small>Average from enquiry to first dial</small></div>
    <div class="kpi"><span class="tile" style="background:var(--green)">${ic('chart')}</span><div class="lbl">Pipeline at visit stage</div><div class="val"><b>${inrShort(pipe)}</b></div><small>Budgets of leads with a visit booked</small></div></div>
  <h2 style="margin:6px 0 12px;display:flex;gap:8px;align-items:center">${ic('spark')}Smart insights</h2>
  <div class="ins">
    <div class="insight">${ic('clock')}<b>Call at ${fmtHour(best.h)}</b><p>${best.r}% of calls at this hour are picked up, against ${pickRate}% overall.</p></div>
    <div class="insight">${ic('building')}<b>${esc(topType?.k || '—')} converts best</b><p>${topType ? `${topType.rate}% of closed ${topType.k.toLowerCase()} leads became deals.` : ''}</p></div>
    <div class="insight">${ic('pin')}<b>${esc(topLoc?.k || '—')} draws most leads</b><p>${topLoc ? `${topLoc.n} of ${L.length} enquiries are for this area.` : ''}</p></div>
    <div class="insight">${ic('trophy')}<b>${esc(team[0].u.name.split(' ').at(-1))} closes ${team[0].s.close}%</b><p>Highest close rate on the team. Pair them with the hottest leads.</p></div></div>
  <div class="g2 wide">
    <section class="card"><div class="card-h"><h2>Pickup rate by hour</h2><span class="small muted">All calls</span></div>
      <div class="cols">${byHour.map(b => `<div class="c ${b === best ? 'best' : ''}" title="${b.n} calls at ${fmtHour(b.h)}"><em>${b.n ? b.r + '%' : ''}</em><i style="height:${Math.max(b.r / maxR * 150, 3)}px"></i><span>${fmtHour(b.h).replace(' ', '')}</span></div>`).join('')}</div></section>
    <section class="card"><div class="card-h"><h2>Hot leads to call now</h2><a class="link" href="#leads" data-act="sort-score">By score</a></div>
      ${hot.map(l => `<div class="task">${avatar(l.name, 'sm')}<div><div class="nm" data-act="open-lead" data-id="${l.id}">${esc(l.name)}</div><div class="small muted">${esc(prop(l.propertyId).name)} · ${scoreCell(l)}</div></div>${callBtn(l.id)}</div>`).join('')}</section></div>
  <div class="g2">
    <section class="card"><div class="card-h"><h2>Leads and deals by property type</h2><span class="small muted"><i style="display:inline-block;width:10px;height:10px;background:#fbd3b8;border-radius:2px"></i> leads <i style="display:inline-block;width:10px;height:10px;background:var(--purple);border-radius:2px;margin-left:6px"></i> won</span></div>
      <div class="hbars">${byType.map(x => hb(x.k, x.n, maxN, `${x.n} · ${x.w}`, x.w)).join('')}</div></section>
    <section class="card"><div class="card-h"><h2>Leads by location</h2></div><div class="hbars">${byLoc.map(x => hb(x.k, x.n, maxL, x.n)).join('')}</div></section></div>
  <div class="g2">
    <section class="card"><div class="card-h"><h2>Where leads come from</h2></div><div class="hbars">${bySrc.map(x => hb(x.k, x.n, maxS, x.n)).join('')}</div></section>
    <section class="card"><div class="card-h"><h2>Close rate by salesperson</h2></div><div class="hbars">${team.map(({ u, s }) => hb(u.name, s.close, 100, s.close + '%')).join('')}</div></section></div>`;
}

/* ---------- Settings ---------- */
function pSettings() {
  return ph('Settings', 'Demo controls') +
  `<div class="g2">
    <section class="card"><h2 style="margin-bottom:14px">View the CRM as</h2>
      <p class="small muted" style="margin-bottom:12px">The manager sees every lead. A sales executive sees only the leads assigned to them.</p>
      <select class="inp" data-ch="view-as">${opts([['all', 'S.L.N Prahaladh — Sales Manager (all leads)'], ...TEAM.slice(1).map(u => [u.id, `${u.name} — ${u.role}`])], S.viewAs)}</select></section>
    <section class="card"><h2 style="margin-bottom:14px">Demo data</h2>
      <p class="small muted" style="margin-bottom:14px">Everything is saved in this browser only. There is no server. Reset to start a fresh demo with dates moved to today.</p>
      <div style="display:flex;gap:10px;flex-wrap:wrap"><button class="btn danger" data-act="reset">${ic('refresh')}Reset demo data</button><button class="btn out" data-act="export">${ic('download')}Export as JSON</button></div></section></div>
  ${recSettings()}
  <section class="card" style="margin-top:18px"><h2 style="margin-bottom:10px">What this demo covers</h2>
    <p class="small" style="max-width:760px;color:var(--ink2)">Website enquiries arriving in the lead inbox, one-click calling with outcome logging and call recording (no answer, call later, interested, not interested), callback reminders, site-visit booking, a calendar, deal closure with value, and rule-based lead scores and insights. Real phone calls, call recording, emails, WhatsApp messages and the trained ML model need the full build.</p></section>`;
}

function recSummary(L) {
  const r = L.calls.filter(c => c.rec), mins = Math.round(r.reduce((s, c) => s + (c.rec.dur || c.dur || 0), 0) / 60);
  return `<div class="hint" style="margin:0 0 18px">${ic('mic')}${r.length} of ${L.calls.length} calls recorded${mins ? ` · about ${mins} min of audio` : ''}. Press play to listen; sample calls also have a transcript.</div>`;
}
function recSettings() {
  const st = S.settings, cloud = st.callMode === 'cloud';
  const recs = S.leads.flatMap(l => l.calls).filter(c => c.rec), mins = Math.round(recs.reduce((s, c) => s + (c.rec.dur || c.dur || 0), 0) / 60);
  return `<section class="card" style="margin-top:18px"><h2 style="margin-bottom:6px">Calling and recording</h2>
    <p class="small muted" style="margin-bottom:14px">How the Call button works for the whole team (SRS section 4).</p>
    <div class="seg" style="margin-bottom:16px"><button class="${cloud ? 'on' : ''}" data-act="call-mode" data-v="cloud">Cloud telephony (Path 1)</button><button class="${cloud ? '' : 'on'}" data-act="call-mode" data-v="device">Phone dialer (Path 2)</button></div>
    ${cloud ? `<div class="fcol" style="gap:10px">
      <label class="chk"><input type="checkbox" data-ch="set-flag" data-k="autoRec" ${st.autoRec ? 'checked' : ''}> Record every call automatically</label>
      <label class="chk"><input type="checkbox" data-ch="set-flag" data-k="consent" ${st.consent ? 'checked' : ''}> Play a recording announcement to the customer at the start of each call</label>
      ${st.autoRec && !st.consent ? `<div class="hint" style="margin:0">${ic('alert')}Customers should be told a call is recorded before it starts. Keep the announcement on for the live system.</div>` : ''}
      <p class="small" style="color:var(--ink2)">${recs.length} recorded calls, about ${mins} minutes. At the SRS estimate of ₹0.15–₹0.30 a minute, storing these costs about ${inr(mins * .15)}–${inr(mins * .3)}, on top of call minutes and the virtual number rental.</p>
      <p class="small muted">In this demo, the browser records your microphone during a call so playback is real. The live system records both sides through the telephony provider.</p></div>`
    : `<p class="small" style="color:var(--ink2);max-width:720px">Calls go through each salesperson's own SIM, so nothing is recorded automatically and there are no telephony charges. After a call, the salesperson can attach the recording their phone made (many Android phones record calls; iPhones do not). Uploaded recordings play back in Call History.</p>`}
  </section>`;
}

const PAGES = { dashboard: pDashboard, leads: pLeads, lead: pLead, followups: pFollowups, appointments: pAppointments, calendar: pCalendar, properties: pProperties, team: pTeam, reports: pReports, settings: pSettings };
