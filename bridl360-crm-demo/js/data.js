/* Fixed reference data + the sample-data generator.
   Sample dates are generated relative to "now" so the demo always looks current. */

// The ten projects on the Bridl360 website (bridl.vercel.app/projects). Prices are "onwards" prices.
const PROPERTIES = [
  { id: 'p1', code: 'VERANDA-KOKAPET', name: 'The Veranda Residences', builder: 'Prestige Group', location: 'Kokapet', type: 'Apartment', bhk: '3 & 4 BHK', price: 28000000, area: 2150, possession: 'Dec 2028', units: 40, hue: 222, style: 'tower' },
  { id: 'p2', code: 'CREST-GACHIBOWLI', name: 'Skyline Crest Gachibowli', builder: 'Godrej Properties', location: 'Gachibowli', type: 'Apartment', bhk: '2 & 3 BHK', price: 16500000, area: 1420, possession: 'Ready to move', units: 60, hue: 205, style: 'twin' },
  { id: 'p3', code: 'CANOPY-KONDAPUR', name: 'The Canopy Residences', builder: 'Aparna Constructions', location: 'Kondapur', type: 'Apartment', bhk: '2 & 3 BHK', price: 14500000, area: 1350, possession: 'Sep 2027', units: 48, hue: 160, style: 'tower' },
  { id: 'p4', code: 'AURELIA-TELLAPUR', name: 'Aurelia Courtyard Villas', builder: 'Sobha Limited', location: 'Tellapur', type: 'Villa', bhk: '4 & 4+ BHK', price: 49000000, area: 3600, possession: 'Jun 2027', units: 92, hue: 38, style: 'villa' },
  { id: 'p5', code: 'TERRACES-JUBILEE-HILLS', name: 'The Terraces at Jubilee', builder: 'Brigade Group', location: 'Jubilee Hills', type: 'Apartment', bhk: '4 BHK', price: 74000000, area: 3400, possession: 'Mar 2029', units: 22, hue: 262, style: 'twin' },
  { id: 'p6', code: 'HORIZON-FINANCIAL-DISTRICT', name: 'One Horizon Financial Hub', builder: 'DLF Limited', location: 'Financial District', type: 'Commercial', bhk: '—', price: 39000000, area: 2500, possession: 'Immediate', units: 30, hue: 215, style: 'glass' },
  { id: 'p7', code: 'SOVEREIGN-BANJARA-VILLAS', name: 'Sovereign Estate Villas', builder: 'Prestige Group', location: 'Banjara Hills', type: 'Villa', bhk: '4+ BHK', price: 98000000, area: 5200, possession: 'Ready to move', units: 14, hue: 28, style: 'villa' },
  { id: 'p8', code: 'ATRIUM-MADHAPUR', name: 'HITEC Business Atrium', builder: 'My Home Group', location: 'Madhapur', type: 'Commercial', bhk: '—', price: 24000000, area: 1800, possession: 'Dec 2027', units: 36, hue: 196, style: 'glass' },
  { id: 'p9', code: 'PAVILION-NARSINGI', name: 'Neopolis Lakefront Villas', builder: 'Lodha Group', location: 'Narsingi', type: 'Villa', bhk: '4 & 4+ BHK', price: 56000000, area: 3900, possession: 'Dec 2028', units: 40, hue: 140, style: 'villa' },
  { id: 'p10', code: 'NEXUS-GACHIBOWLI-COMM', name: 'Nexus Commerce Park', builder: 'Brigade Group', location: 'Gachibowli', type: 'Commercial', bhk: '—', price: 18500000, area: 1200, possession: 'Jun 2028', units: 50, hue: 188, style: 'glass' },
];
const LOCATIONS = [...new Set(PROPERTIES.map(p => p.location))];
const PTYPES = ['Apartment', 'Villa', 'Plot', 'Commercial'];

const TEAM = [
  { id: 'u1', name: 'S.L.N Prahaladh', role: 'Sales Manager' },
  { id: 'u2', name: 'Kiran Varma', role: 'Sales Executive' },
  { id: 'u3', name: 'Sravani Kota', role: 'Sales Executive' },
];

const STATUS = {
  new: { label: 'New Lead', cls: 'b-blue' },
  contacted: { label: 'Contacted', cls: 'b-slate' },
  followup: { label: 'Follow-up', cls: 'b-amber' },
  appointment: { label: 'Appointment', cls: 'b-green' },
  won: { label: 'Closed Won', cls: 'b-purple' },
  lost: { label: 'Closed Lost', cls: 'b-red' },
  postponed: { label: 'Postponed', cls: 'b-slate' },
};
const OUTCOME = {
  none: { label: 'Not Contacted', cls: 'b-gray' },
  not_picked: { label: 'Not Picked', cls: 'b-red' },
  interested: { label: 'Interested', cls: 'b-green' },
  call_later: { label: 'Call Later', cls: 'b-amber' },
  not_interested: { label: 'Not Interested', cls: 'b-gray' },
  won: { label: 'Deal Won', cls: 'b-green' },
};
const APPT_TYPE = {
  site: { label: 'Site visit', icon: 'pin', cls: 'ev-site' },
  virtual: { label: 'Virtual visit', icon: 'video', cls: 'ev-virtual' },
  callback: { label: 'Callback', icon: 'phone', cls: 'ev-call' },
};
const LOST_REASONS = ['Budget mismatch', 'Location not preferred', 'Bought elsewhere', 'Home loan not approved', 'Stopped responding', 'Other'];
const SOURCES = ['Website enquiry', 'Site-visit form', 'Manual entry', 'Walk-in'];
// Same budget bands as the website's consultation form.
const BUDGETS = [
  { label: 'Under ₹1.3 Cr', min: 0, max: 13000000, val: 12000000 },
  { label: '₹1.3 Cr – ₹3 Cr', min: 13000000, max: 30000000, val: 20000000 },
  { label: '₹3 Cr – ₹6 Cr', min: 30000000, max: 60000000, val: 45000000 },
  { label: '₹6 Cr+', min: 60000000, max: Infinity, val: 75000000 },
];

const prop = id => PROPERTIES.find(p => p.id === id) || PROPERTIES[0];
const member = id => TEAM.find(u => u.id === id) || TEAM[0];

/* ---------- Property illustrations (inline SVG, no image files needed) ---------- */
function art(p) {
  const id = 'sk' + p.id + Math.random().toString(36).slice(2, 6);
  const h = p.hue;
  let s = `<svg class="art" viewBox="0 0 320 180" preserveAspectRatio="xMidYMid slice" aria-hidden="true">
  <defs><linearGradient id="${id}" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="hsl(${h} 75% 84%)"/><stop offset="1" stop-color="hsl(${h} 70% 96%)"/></linearGradient></defs>
  <rect width="320" height="180" fill="url(#${id})"/>
  <circle cx="268" cy="40" r="17" fill="#fff" opacity=".75"/>
  <ellipse cx="60" cy="44" rx="34" ry="8" fill="#fff" opacity=".55"/><ellipse cx="190" cy="30" rx="26" ry="6" fill="#fff" opacity=".45"/>`;
  const wins = (x, y, cols, rows, w, hh, gx, gy, fill) => {
    let o = ''; for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) o += `<rect x="${x + c * (w + gx)}" y="${y + r * (hh + gy)}" width="${w}" height="${hh}" rx="1" fill="${fill}"/>`; return o;
  };
  const tree = (x, y, r = 11) => `<rect x="${x - 1.5}" y="${y}" width="3" height="12" fill="#6b4f35"/><circle cx="${x}" cy="${y - 2}" r="${r}" fill="hsl(120 30% 42%)"/><circle cx="${x - 4}" cy="${y - 6}" r="${r * .55}" fill="hsl(110 35% 55%)"/>`;
  if (p.style === 'tower' || p.style === 'twin') {
    const towers = p.style === 'twin' ? [[70, 46, 70, 116], [170, 26, 80, 136]] : [[96, 22, 92, 140], [196, 64, 60, 98]];
    for (const [x, y, w, hh] of towers) {
      s += `<rect x="${x + w}" y="${y + 6}" width="10" height="${hh - 6}" fill="#cfc4b5"/><rect x="${x}" y="${y}" width="${w}" height="${hh}" fill="#efe7dc"/>`;
      const cols = Math.floor((w - 10) / 16), rows = Math.floor((hh - 16) / 15);
      s += wins(x + 7, y + 9, cols, rows, 10, 8, 6, 7, '#3e4c5e');
      for (let r = 0; r < rows; r++) s += `<rect x="${x}" y="${y + 18 + r * 15}" width="${w}" height="1.6" fill="#fff" opacity=".9"/>`;
    }
  } else if (p.style === 'villa') {
    s += `<rect x="70" y="92" width="180" height="70" fill="#f3ece1"/><path d="M58 96 160 46l102 50z" fill="#b5583a"/><rect x="200" y="74" width="40" height="88" fill="#e9dfd0"/><path d="M194 78 220 60l26 18z" fill="#9c4a30"/>
    ${wins(86, 106, 4, 2, 16, 14, 12, 12, '#3e4c5e')}<rect x="150" y="128" width="22" height="34" fill="#7a5638"/>${wins(208, 92, 2, 3, 10, 12, 5, 10, '#3e4c5e')}`;
    s += tree(42, 140, 14) + tree(282, 142, 12);
  } else if (p.style === 'plot') {
    s += `<path d="M0 118 320 104v76H0z" fill="hsl(95 38% 62%)"/>`;
    for (let i = 0; i < 4; i++) s += `<path d="M${30 + i * 70} ${150 - i * 3} l60 -4 l10 26 l-62 4z" fill="hsl(${85 + i * 6} 40% ${66 - i * 3}%)" stroke="#fff" stroke-width="1.5"/>`;
    for (let x = 14; x < 320; x += 14) s += `<rect x="${x}" y="${114 - x * 0.044}" width="2" height="12" fill="#8a6b4a"/>`;
    s += `<rect x="0" y="${119}" width="320" height="1.5" fill="#8a6b4a" transform="rotate(-2.5 160 120)"/>` + tree(260, 92, 13) + tree(44, 98, 10) + tree(150, 88, 9);
  } else {
    s += `<rect x="102" y="16" width="116" height="148" fill="hsl(${h} 45% 40%)"/><rect x="218" y="26" width="14" height="138" fill="hsl(${h} 40% 30%)"/>`;
    for (let r = 0; r < 12; r++) s += `<rect x="108" y="${24 + r * 11.5}" width="104" height="8" fill="hsl(${h} 60% ${62 + (r % 3) * 6}%)" opacity=".9"/>`;
    s += `<rect x="40" y="96" width="62" height="68" fill="#e6e1d8"/>${wins(48, 104, 3, 4, 12, 9, 7, 6, '#3e4c5e')}`;
  }
  s += `<rect y="160" width="320" height="20" fill="hsl(110 26% 60%)"/>${p.style !== 'plot' && p.style !== 'villa' ? tree(30, 150, 11) + tree(292, 150, 12) : ''}</svg>`;
  return s;
}

/* ---------- Sample data ---------- */
const FIRST = ['Ananya', 'Karthik', 'Meghana', 'Sai Teja', 'Harika', 'Naveen', 'Lakshmi', 'Ravi Teja', 'Pooja', 'Srinivas', 'Keerthi', 'Manoj', 'Bhavana', 'Suresh', 'Anusha', 'Rohit', 'Swathi', 'Venkat', 'Nikhil', 'Deepika', 'Pranay', 'Kavya', 'Abhishek', 'Sowmya', 'Rajesh', 'Mounika', 'Chaitanya', 'Neha', 'Vamsi', 'Shruti', 'Ganesh', 'Tejaswini', 'Harsha', 'Ramya', 'Aditya', 'Varun', 'Nandini', 'Mahesh'];
const LAST = ['Reddy', 'Rao', 'Sharma', 'Kumar', 'Naidu', 'Varma', 'Gupta', 'Chowdary', 'Iyer', 'Patel', 'Goud', 'Shetty', 'Menon', 'Agarwal', 'Murthy'];
const NOTES = {
  enquiry: ['Looking for a 3BHK close to the ORR.', 'Wants an east-facing unit, budget is flexible.', 'Relocating from Bengaluru in March.', 'Needs home-loan guidance.', 'Prefers a higher floor with a park view.', 'Investing — asked about rental yield.', 'Wants possession before the school year.', 'Asked whether Vastu-compliant units are available.'],
  interested: ['Interested — wants to see the sample flat.', 'Liked the floor plan, asked about car parking.', 'Discussed the payment plan; wants to visit with family.', 'Comparing with one other project, keen on ours.', 'Asked for price per sq ft and maintenance charges.'],
  later: ['Busy at work, asked to call back.', 'In a meeting — call after 6 PM.', 'Travelling this week, call on the weekend.'],
  notpicked: ['No answer, rang out.', 'Number busy.', 'Phone switched off.'],
  visit: ['Visit with spouse and parents.', 'Wants to see the clubhouse too.', 'Will bring loan documents.'],
};
/* Pickup chance by hour: drives the "best time to call" insight */
const PICKUP = { 9: .26, 10: .42, 11: .82, 12: .84, 13: .6, 14: .3, 15: .28, 16: .46, 17: .76, 18: .8, 19: .36 };

function seedData(now) {
  const r = rng(360);
  const pick = a => a[Math.floor(r() * a.length)];
  const today = startOfDay(now);
  const at = (dayOff, h, m = 0) => addDays(today, dayOff) + h * HOUR + m * MIN;
  const leads = [], appts = [];
  let n = 0;
  const phones = new Set();
  const phone = () => { let p; do { p = '9' + String(Math.floor(r() * 1e9)).padStart(9, '0'); } while (phones.has(p)); phones.add(p); return p; };

  function mk(o) {
    const p = prop(o.propertyId);
    const L = {
      id: 'l' + (++n), name: o.name, phone: o.phone || phone(), email: o.email || o.name.toLowerCase().replace(/[^a-z]+/g, '.') + '@gmail.com',
      propertyId: p.id, location: p.location, type: p.type,
      budget: o.budget || Math.round(p.price * (0.82 + r() * 0.3) / 1e5) * 1e5,
      status: o.status, outcome: o.outcome || 'none', assignedTo: o.assignedTo, createdAt: o.createdAt,
      source: o.source || pick(['Website enquiry', 'Website enquiry', 'Site-visit form', 'Manual entry', 'Walk-in']),
      calls: [], notes: [], isNew: !!o.isNew, dealValue: null, lostReason: null, closedAt: null,
    };
    if (o.message !== false) L.notes.push({ id: uid('n'), at: L.createdAt, by: 'web', text: o.message || pick(NOTES.enquiry) });
    phones.add(L.phone); leads.push(L); return L;
  }
  const call = (L, t, outcome, notes, dur) => {
    const d = dur ?? (outcome === 'not_picked' ? 0 : Math.round(90 + r() * 420));
    L.calls.push({ id: uid('c'), at: t, outcome, notes: notes || '', by: L.assignedTo, dur: d, ...(outcome === 'not_picked' ? {} : { rec: { kind: 'sample', id: null, dur: d } }) });
  };
  const appt = (L, type, t, status = 'scheduled', note = '', createdAt) => appts.push({ id: uid('a'), leadId: L.id, type, at: t, assignedTo: L.assignedTo, status, note, createdAt: createdAt ?? Math.min(t, now) - DAY });

  /* Dial until someone picks up. Returns the time of the last call. */
  function dial(L, from, mustPick, tries = 4) {
    let t = from;
    for (let i = 0; i < tries; i++) {
      let ct = t + (1 + r() * 20) * HOUR;
      const d = new Date(ct); if (d.getHours() < 9 || d.getHours() > 19) { d.setHours(9 + Math.floor(r() * 11), Math.floor(r() * 50)); ct = d.getTime(); }
      if (ct > now - 2 * HOUR) ct = now - (2 + r() * 20) * HOUR;
      const hr = new Date(ct).getHours();
      const picked = (mustPick && i === tries - 1) || r() < (PICKUP[hr] || .4) * .85;
      if (picked) { call(L, ct, 'interested', ''); return { t: ct, picked: true }; }
      call(L, ct, 'not_picked', pick(NOTES.notpicked));
      t = ct;
    }
    return { t, picked: false };
  }

  /* --- The five leads from the reference screens, plus today's visit --- */
  const visitToday = (() => { const d = new Date(now); let h = Math.max(d.getHours() + 2, 11); if (h > 18) return at(1, 10); return at(0, h); })();
  const rahul = mk({ name: 'Rahul Sharma', phone: '9876543210', propertyId: 'p1', status: 'new', budget: 28000000, assignedTo: 'u1', createdAt: now - 95 * MIN, source: 'Site-visit form', isNew: true, message: 'Looking for 3BHK, budget around 1Cr. Prefers Kokapet.' });
  const priya = mk({ name: 'Priya Reddy', phone: '9876512340', propertyId: 'p2', status: 'followup', outcome: 'not_picked', assignedTo: 'u2', createdAt: now - 2 * DAY - 3 * HOUR });
  call(priya, Math.min(at(-1, 18, 10), now - HOUR), 'not_picked', 'No answer, rang out.');
  appt(priya, 'callback', at(1, 11), 'scheduled', 'Try again before lunch.', now - 20 * HOUR);
  const arjun = mk({ name: 'Arjun Kumar', phone: '9988777665', propertyId: 'p3', status: 'appointment', outcome: 'interested', assignedTo: 'u1', createdAt: now - 5 * DAY });
  call(arjun, at(-4, 11, 30), 'interested', 'Liked the floor plan, asked about car parking.', 312);
  appt(arjun, 'site', at(1, 17), 'scheduled', 'Visit with spouse.', at(-4, 11, 40));
  const sneha = mk({ name: 'Sneha Rao', phone: '9876511223', propertyId: 'p4', status: 'followup', outcome: 'call_later', assignedTo: 'u3', createdAt: now - 3 * DAY });
  call(sneha, Math.min(at(-1, 13, 20), now - HOUR), 'call_later', 'Travelling this week, call on the weekend.', 74);
  appt(sneha, 'callback', at(1, 15), 'scheduled', 'Share the villa brochure on the call.', now - 22 * HOUR);
  const vikram = mk({ name: 'Vikram Rao', phone: '9876566778', propertyId: 'p5', status: 'won', outcome: 'won', assignedTo: 'u2', createdAt: now - 20 * DAY });
  call(vikram, at(-19, 12, 15), 'interested', 'Wants an east-facing corner unit on a high floor.', 402);
  appt(vikram, 'site', at(-12, 11), 'done', '', at(-19, 12, 30));
  Object.assign(vikram, { dealValue: 72500000, closedAt: at(-10, 16) });
  const ananya = mk({ name: 'Ananya Iyer', phone: '9849023456', propertyId: 'p1', status: 'appointment', outcome: 'interested', assignedTo: 'u1', createdAt: now - 4 * DAY });
  call(ananya, at(-2, 12, 5), 'interested', 'Discussed the payment plan; wants to visit with family.', 455);
  appt(ananya, 'site', visitToday, 'scheduled', 'Visit with parents. Show the 12th-floor unit.', at(-2, 12, 15));

  /* --- Generated leads, spread across every stage --- */
  const plan = [].concat(Array(5).fill('new'), Array(2).fill('contacted'), Array(9).fill('followup'), Array(7).fill('appointment'), Array(6).fill('won'), Array(6).fill('lost'), Array(2).fill('postponed'));
  const base = plan.length;
  plan.push(...Array(8).fill('won'), ...Array(14).fill('lost'));   // older closed leads: call history for the insights
  const used = new Set(leads.map(l => l.name));
  plan.forEach((status, i) => {
    let name; do { name = `${pick(FIRST)} ${pick(LAST)}`; } while (used.has(name)); used.add(name);
    const p = pick(PROPERTIES);
    const age = i >= base ? (62 + r() * 90) * DAY : status === 'new' ? 2 * HOUR + r() * 2.4 * DAY : (status === 'won' || status === 'lost') ? (16 + r() * 42) * DAY : (6 + r() * 50) * DAY;
    const L = mk({ name, propertyId: p.id, status, assignedTo: TEAM[i % 3].id, createdAt: now - age, isNew: status === 'new' && i < 2 });
    if (status === 'new') return;
    if (status === 'contacted') { const d = dial(L, L.createdAt, true); L.calls.at(-1).notes = pick(NOTES.interested); L.outcome = 'interested'; return d; }
    if (status === 'followup') {
      const d = dial(L, L.createdAt, r() < .7, 2 + Math.floor(r() * 2));
      if (d.picked) { L.outcome = r() < .5 ? 'call_later' : 'interested'; L.calls.at(-1).outcome = L.outcome; L.calls.at(-1).notes = pick(L.outcome === 'call_later' ? NOTES.later : NOTES.interested); }
      else L.outcome = 'not_picked';
      appt(L, 'callback', at(pick([-2, -1, -1, 0, 0, 1, 2, 3, 5]), 10 + Math.floor(r() * 8), pick([0, 30])), 'scheduled', '', d.t + 10 * MIN);
      return;
    }
    if (status === 'appointment') {
      const d = dial(L, L.createdAt, true, 2 + Math.floor(r() * 3)); L.outcome = 'interested'; L.calls.at(-1).notes = pick(NOTES.interested);
      appt(L, r() < .8 ? 'site' : 'virtual', at(pick([-2, -1, 1, 2, 3, 4, 6, 8, 10]), pick([10, 11, 12, 15, 16, 17])), 'scheduled', pick(NOTES.visit), d.t + 10 * MIN);
      return;
    }
    if (status === 'won' || status === 'postponed') {
      const d = dial(L, L.createdAt, true, 2 + Math.floor(r() * 3)); L.calls.at(-1).notes = pick(NOTES.interested);
      const v = Math.min(d.t + (1 + r() * 5) * DAY, now - 2 * DAY); const vt = startOfDay(v) + pick([10, 11, 16]) * HOUR;
      appt(L, 'site', vt, 'done', pick(NOTES.visit), d.t + 10 * MIN);
      if (status === 'won') { L.outcome = 'won'; L.dealValue = Math.round(prop(L.propertyId).price * (0.94 + r() * .08) / 1e4) * 1e4; L.closedAt = Math.min(vt + (0.5 + r() * 3) * DAY, now - DAY); }
      else { L.outcome = 'interested'; appt(L, 'callback', at(20 + Math.floor(r() * 20), 11), 'scheduled', 'Revisit after their bonus in the new quarter.', vt + DAY); }
      return;
    }
    if (status === 'lost') {
      const d = dial(L, L.createdAt, r() < .6, 3 + Math.floor(r() * 2));
      if (d.picked) { L.outcome = 'not_interested'; L.lostReason = pick(LOST_REASONS.slice(0, 4)); L.calls.at(-1).outcome = 'not_interested'; L.calls.at(-1).notes = L.lostReason + '.'; }
      else { L.outcome = 'not_picked'; L.lostReason = 'Stopped responding'; }
      L.closedAt = Math.min(d.t + DAY, now - DAY);
    }
  });
  for (const L of leads) L.calls.sort((a, b) => a.at - b.at);
  return { leads, appts };
}
