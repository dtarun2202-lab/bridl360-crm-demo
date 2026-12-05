/* State: kept in this browser's localStorage. No server. */
const KEY = 'bridl360-crm-demo-v1';
const DEFAULT_SETTINGS = { callMode: 'cloud', autoRec: true, consent: true };
let S;

function freshState() {
  const now = Date.now();
  return { v: 2, seededAt: now, dirty: false, viewAs: 'all', rr: 0, settings: { ...DEFAULT_SETTINGS }, ...seedData(now) };
}
function loadState() {
  try {
    const raw = localStorage.getItem(KEY);
    if (raw) {
      const s = JSON.parse(raw);
      // Untouched sample data is regenerated each day so "Today" stays today.
      if (s.v === 2 && (s.dirty || sameDay(s.seededAt, Date.now()))) { s.settings = { ...DEFAULT_SETTINGS, ...s.settings }; return s; }
    }
  } catch (e) { /* storage blocked: run in memory */ }
  const s = freshState(); persist(s); return s;
}
function persist(s = S) { try { localStorage.setItem(KEY, JSON.stringify(s)); } catch (e) { } }
function commit() { S.dirty = true; persist(); render(); }
function resetData() { const keep = S.settings; S = freshState(); S.settings = keep; persist(); if (window.RecDB) RecDB.clear(); }

/* ---------- Selectors ---------- */
const leadById = id => S.leads.find(l => l.id === id);
function myLeads() { return S.viewAs === 'all' ? S.leads : S.leads.filter(l => l.assignedTo === S.viewAs); }
function myAppts() { const ids = new Set(myLeads().map(l => l.id)); return S.appts.filter(a => ids.has(a.leadId)); }
const leadAppts = id => S.appts.filter(a => a.leadId === id).sort((a, b) => a.at - b.at);
const nextItem = l => leadAppts(l.id).find(a => a.status === 'scheduled');
const isClosed = l => l.status === 'won' || l.status === 'lost';
const isOpen = l => !isClosed(l);
const callbacks = () => myAppts().filter(a => a.type === 'callback' && a.status === 'scheduled').sort((a, b) => a.at - b.at);
const visits = () => myAppts().filter(a => a.type !== 'callback').sort((a, b) => a.at - b.at);

/* Rule-based lead score (stage 1 of the ML module) */
function score(l) {
  if (l.status === 'won') return 100;
  if (l.status === 'lost') return 4;
  const p = prop(l.propertyId);
  let s = 22;
  const fit = l.budget / p.price;
  s += fit >= .9 ? 20 : fit >= .75 ? 10 : 0;
  if (l.source === 'Site-visit form') s += 10;
  const picked = l.calls.filter(c => c.outcome !== 'not_picked').length;
  s += Math.min(picked * 12, 24) - (l.calls.length - picked) * 5;
  if (S.appts.some(a => a.leadId === l.id && a.type !== 'callback')) s += 18;
  if (l.outcome === 'interested') s += 10;
  if (l.outcome === 'not_interested') s -= 30;
  if (l.status === 'new' && Date.now() - l.createdAt < DAY) s += 12;
  if (l.status === 'postponed') s -= 12;
  return clamp(Math.round(s), 1, 99);
}
const tier = s => s >= 70 ? ['Hot', 'b-red'] : s >= 40 ? ['Warm', 'b-amber'] : ['Cold', 'b-blue'];

/* ---------- Changes ---------- */
function addNote(L, text) { if (text.trim()) L.notes.push({ id: uid('n'), at: Date.now(), by: S.viewAs === 'all' ? 'u1' : S.viewAs, text: text.trim() }); }

function logCall(L, outcome, notes, dur) {
  const c = { id: uid('c'), at: Date.now(), outcome, notes: (notes || '').trim(), by: L.assignedTo, dur: dur || 0 };
  // A recording made during the call (or attached after it) is saved with the call log.
  if (ui.ld && ui.ld.id === L.id && ui.ld.rec) { if (!(outcome === 'not_picked' && ui.ld.rec.kind === 'sample')) c.rec = ui.ld.rec; ui.ld.rec = null; }
  L.calls.push(c);
  L.outcome = outcome; L.isNew = false;
  if (L.status === 'new') L.status = 'contacted';
}
function cancelOpen(L, types) { for (const a of S.appts) if (a.leadId === L.id && a.status === 'scheduled' && types.includes(a.type)) a.status = 'cancelled'; }

function scheduleCallback(L, t, note) {
  cancelOpen(L, ['callback']);
  S.appts.push({ id: uid('a'), leadId: L.id, type: 'callback', at: t, assignedTo: L.assignedTo, status: 'scheduled', note: (note || '').trim(), createdAt: Date.now() });
  if (!['appointment', 'won', 'lost'].includes(L.status)) L.status = 'followup';
}
function bookVisit(L, { type, t, assignedTo, note }) {
  cancelOpen(L, ['callback']);
  const a = { id: uid('a'), leadId: L.id, type, at: t, assignedTo: assignedTo || L.assignedTo, status: 'scheduled', note: (note || '').trim(), createdAt: Date.now() };
  S.appts.push(a);
  if (type !== 'callback') L.status = 'appointment';
  else if (!isClosed(L)) L.status = 'followup';
  return a;
}
function closeDeal(L, { result, value, reason, note, followAt }) {
  const now = Date.now();
  for (const a of S.appts) if (a.leadId === L.id && a.status === 'scheduled') {
    if (a.type !== 'callback' && a.at <= now) a.status = 'done'; else a.status = 'cancelled';
  }
  if (result === 'won') Object.assign(L, { status: 'won', outcome: 'won', dealValue: value, closedAt: now, lostReason: null });
  if (result === 'lost') Object.assign(L, { status: 'lost', outcome: L.outcome === 'none' ? 'not_interested' : L.outcome, lostReason: reason, closedAt: now });
  if (result === 'postponed') { L.status = 'postponed'; S.appts.push({ id: uid('a'), leadId: L.id, type: 'callback', at: followAt, assignedTo: L.assignedTo, status: 'scheduled', note: 'Postponed — check back.', createdAt: now }); }
  if (note) addNote(L, note);
  L.isNew = false;
}
function reopen(L) { Object.assign(L, { status: 'followup', dealValue: null, lostReason: null, closedAt: null, outcome: L.outcome === 'won' ? 'interested' : L.outcome }); }

function createLead(d, { fromWebsite } = {}) {
  const ids = S.leads.map(l => +l.id.slice(1)).filter(Boolean);
  const assignee = d.assignedTo || TEAM[S.rr++ % TEAM.length].id;     // round-robin
  const p = prop(d.propertyId);
  const L = {
    id: 'l' + (Math.max(0, ...ids) + 1), name: d.name.trim(), phone: d.phone, email: (d.email || '').trim(),
    propertyId: p.id, location: d.location || p.location, type: d.type || p.type, budget: d.budget || p.price,
    status: 'new', outcome: 'none', assignedTo: assignee, createdAt: Date.now(), source: d.source || 'Manual entry',
    calls: [], notes: [], isNew: !!fromWebsite, dealValue: null, lostReason: null, closedAt: null,
  };
  if (d.message) L.notes.push({ id: uid('n'), at: L.createdAt, by: fromWebsite ? 'web' : 'u1', text: d.message.trim() });
  S.leads.unshift(L);
  return L;
}
function deleteLead(id) { for (const c of leadById(id)?.calls || []) if (c.rec?.id) RecDB.del(c.rec.id); S.leads = S.leads.filter(l => l.id !== id); S.appts = S.appts.filter(a => a.leadId !== id); }
