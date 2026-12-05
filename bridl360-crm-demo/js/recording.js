/* Call recording.
   Path 1 (cloud telephony): every call is recorded. In this demo the browser records the microphone during the call,
   so playback is real audio; without a microphone a sample recording is attached instead.
   Path 2 (phone dialer): the phone's own recording can be attached after the call.
   Audio is kept in this browser's IndexedDB (memory if that is unavailable). */

const RecDB = (() => {
  const mem = new Map(); let dbp = null;
  const db = () => dbp || (dbp = new Promise(res => {
    try { const r = indexedDB.open('bridl360-recordings', 1); r.onupgradeneeded = () => r.result.createObjectStore('recs'); r.onsuccess = () => res(r.result); r.onerror = () => res(null); }
    catch (e) { res(null); }
  }));
  const tx = async (mode, fn) => {
    const d = await db(); if (!d) return null;
    return new Promise(res => { try { const t = d.transaction('recs', mode); const q = fn(t.objectStore('recs')); t.oncomplete = () => res(q && q.result); t.onerror = () => res(null); } catch (e) { res(null); } });
  };
  return {
    async put(id, blob) { mem.set(id, blob); await tx('readwrite', s => s.put(blob, id)); },
    async get(id) { if (mem.has(id)) return mem.get(id); const b = await tx('readonly', s => s.get(id)); if (b) mem.set(id, b); return b || null; },
    async del(id) { mem.delete(id); await tx('readwrite', s => s.delete(id)); },
    async clear() { mem.clear(); await tx('readwrite', s => s.clear()); },
  };
})();

/* ---------- Microphone recorder (stands in for the telephony provider's recorder) ---------- */
const Mic = {
  rec: null, chunks: [], state: 'off', cancelled: false,
  async start(onState) {
    this.cancelled = false;
    if (!navigator.mediaDevices?.getUserMedia || !window.MediaRecorder) { this.state = 'unavailable'; onState(); return; }
    this.state = 'asking'; onState();
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      if (this.cancelled) { stream.getTracks().forEach(t => t.stop()); return; }
      const mr = new MediaRecorder(stream); this.chunks = [];
      mr.ondataavailable = e => { if (e.data.size) this.chunks.push(e.data); };
      mr.start(1000); this.rec = { mr, stream }; this.state = 'rec';
    } catch (e) { this.state = 'denied'; }
    onState();
  },
  stop() {
    return new Promise(res => {
      const r = this.rec; this.rec = null;
      if (!r) return res(null);
      r.mr.onstop = () => { r.stream.getTracks().forEach(t => t.stop()); const b = new Blob(this.chunks, { type: r.mr.mimeType || 'audio/webm' }); res(b.size ? b : null); };
      try { r.mr.stop(); } catch (e) { res(null); }
    });
  },
  discard() { this.cancelled = true; const r = this.rec; this.rec = null; if (r) { try { r.mr.stop(); } catch (e) { } r.stream.getTracks().forEach(t => t.stop()); } },
};

/* ---------- Sample conversation, voiced by the browser for seeded calls ---------- */
const spokenPrice = n => n >= 1e7 ? `${+(n / 1e7).toFixed(2)} crore` : `${Math.round(n / 1e5)} lakh`;
function transcript(L, c) {
  const m = member(c.by || L.assignedTo).name, agent = m.includes('.') ? m.split(' ').at(-1) : m.split(' ')[0];
  const first = L.name.split(' ')[0], p = prop(L.propertyId);
  const lines = [['A', `Hello, am I speaking with ${first}?`], ['C', 'Yes, speaking. Who is this?'],
    ['A', `This is ${agent} from Bridl360. This call is recorded for quality. You enquired about ${p.name} in ${p.location}. Is this a good time to talk?`]];
  if (c.outcome === 'call_later') lines.push(['C', "I'm in the middle of something right now. Can you call me back later?"], ['A', 'Of course, I will call you back at a better time. Thank you.']);
  else if (c.outcome === 'not_interested') lines.push(['C', 'Sorry, I am not looking for a property any more.'], ['A', 'No problem at all. Thank you for your time.']);
  else lines.push(['C', 'Yes, I am interested. What is the price, and is parking included?'], ['A', `It is listed at ${spokenPrice(p.price)} rupees, with covered parking. Would you like to visit the site this weekend?`], ['C', 'Yes, that works. Please send me the location.'], ['A', 'I will send it on WhatsApp right away. Thank you.']);
  return lines;
}
const lineSecs = t => t.split(/\s+/).length / 2.6 + .5;
const ttsLength = lines => Math.round(lines.reduce((s, [, t]) => s + lineSecs(t), 0));
const mmss = s => `${Math.floor(s / 60)}:${pad(Math.floor(s % 60))}`;
function wave(id, n = 56) {
  let h = 0; for (const ch of id) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  const r = rng(h);
  return Array.from({ length: n }, (_, i) => Math.round(14 + r() * 70 * (.5 + .5 * Math.sin((i + 1) / (n + 1) * Math.PI))));
}

/* ---------- Finding a call by id ('pending' = recorded but not logged yet) ---------- */
function findCall(id) {
  if (id === 'pending') { const L = ui.ld && leadById(ui.ld.id); return L && ui.ld.rec ? { c: { id: 'pending', rec: ui.ld.rec, outcome: ui.ld.outcome || 'interested', by: L.assignedTo }, l: L } : null; }
  for (const l of S.leads) { const c = l.calls.find(x => x.id === id); if (c) return { c, l }; }
  return null;
}
const REC_LABEL = { sample: 'Recorded by cloud telephony · sample audio, voiced by the browser', mic: 'Recorded during the call · demo uses your microphone', upload: 'Uploaded from the phone' };

function recPlayer(c, L) {
  const r = c.rec; if (!r) return '';
  const total = r.kind === 'sample' ? ttsLength(transcript(L, c)) : r.dur;
  return `<div class="rec" data-rec="${c.id}"><button class="rec-play" data-act="rec-play" data-id="${c.id}" aria-label="Play call recording">${ic('play')}</button>
    <div class="wave" data-act="rec-seek" data-id="${c.id}" title="${r.kind === 'sample' ? '' : 'Click to jump'}">${wave(c.id).map(h => `<i style="height:${h}%"></i>`).join('')}</div>
    <span class="rec-t">0:00 / ${mmss(total)}</span><button class="rec-sp" data-act="rec-speed" aria-label="Playback speed">${P.rate}×</button>
    ${r.kind !== 'sample' ? `<button class="rec-dl" data-act="rec-dl" data-id="${c.id}" aria-label="Download recording">${ic('download')}</button>` : ''}</div>
  <div class="rec-meta">${ic('mic')}<span>${REC_LABEL[r.kind]}${r.name ? ` (${esc(r.name)})` : ''}</span>${r.kind === 'sample' ? `<button class="link" data-act="rec-tx" data-id="${c.id}">Transcript</button>` : ''}</div>
  <div class="tx" data-tx="${c.id}" hidden></div>`;
}
/* Player, or an upload button for an answered call with no recording */
function callRec(c, L) {
  if (c.rec) return recPlayer(c, L);
  if (c.outcome === 'not_picked') return '';
  return `<label class="attach">${ic('upload')}Attach call recording<input type="file" accept="audio/*" data-ch="attach-rec" data-call="${c.id}" hidden></label>`;
}

/* ---------- One player for the whole app ---------- */
const P = { id: null, audio: null, url: null, playing: false, t: 0, total: 0, rate: 1, timer: null, line: 0, tok: 0 };

function syncPlayer() {
  $$('.rec').forEach(el => {
    const on = el.dataset.rec === P.id;
    el.classList.toggle('playing', on && P.playing);
    el.querySelector('.rec-play').innerHTML = ic(on && P.playing ? 'pause' : 'play');
    el.querySelector('.rec-sp').textContent = P.rate + '×';
    const bars = el.querySelectorAll('.wave i'), k = on && P.total ? Math.round(Math.min(1, P.t / P.total) * bars.length) : 0;
    bars.forEach((b, i) => b.classList.toggle('on', i < k));
    if (on) el.querySelector('.rec-t').textContent = `${mmss(P.t)} / ${mmss(P.total)}`;
  });
}
function stopPlayer() {
  P.tok++; clearInterval(P.timer);
  if ('speechSynthesis' in window) speechSynthesis.cancel();
  if (P.audio) { P.audio.pause(); URL.revokeObjectURL(P.url); }
  Object.assign(P, { id: null, audio: null, url: null, playing: false, t: 0, total: 0, line: 0 });
  syncPlayer();
}
function pausePlayer() {
  P.playing = false; P.tok++; clearInterval(P.timer);
  if (P.audio) P.audio.pause(); else if ('speechSynthesis' in window) speechSynthesis.cancel();
  syncPlayer();
}
async function playRec(id) {
  if (P.id === id && P.playing) return pausePlayer();
  if (P.id !== id) stopPlayer();
  const f = findCall(id); if (!f) return;
  const { c, l } = f;
  P.id = id;
  if (c.rec.kind === 'sample') {
    if (!('speechSynthesis' in window)) { toast('This browser cannot voice sample recordings. The transcript is shown instead.', { type: 'info' }); P.id = null; return showTx(id, true); }
    const lines = transcript(l, c); P.total = ttsLength(lines);
    const starts = []; lines.reduce((s, [, t], i) => (starts[i] = s, s + lineSecs(t)), 0);
    const vs = speechSynthesis.getVoices().filter(v => /^en/i.test(v.lang));
    const va = vs.find(v => /en-IN/i.test(v.lang)) || vs[0] || null, vc = vs.find(v => v !== va && /en-(IN|GB)/i.test(v.lang)) || vs.find(v => v !== va) || va;
    const tok = ++P.tok;
    const say = i => {
      if (tok !== P.tok) return;
      if (i >= lines.length) { stopPlayer(); return; }
      P.line = i; P.t = Math.max(P.t, starts[i]);
      const [who, text] = lines[i], u = new SpeechSynthesisUtterance(text);
      if (who === 'A' ? va : vc) u.voice = who === 'A' ? va : vc;
      u.pitch = who === 'A' ? .95 : 1.3; u.rate = P.rate;
      u.onend = () => say(i + 1);
      speechSynthesis.speak(u);
    };
    speechSynthesis.cancel(); say(P.line);
    clearInterval(P.timer); P.timer = setInterval(() => { P.t = Math.min(P.total, P.t + .2 * P.rate); syncPlayer(); }, 200);
  } else {
    if (!P.audio) {
      const b = await RecDB.get(c.rec.id);
      if (!b) { P.id = null; return toast('This recording is no longer stored in this browser.', { type: 'err' }); }
      P.url = URL.createObjectURL(b); P.audio = new Audio(P.url);
      P.audio.ontimeupdate = () => { P.t = P.audio.currentTime; syncPlayer(); };
      P.audio.onended = () => stopPlayer();
    }
    P.total = c.rec.dur || 1; P.audio.playbackRate = P.rate;
    try { await P.audio.play(); } catch (e) { P.id = null; return toast('The browser blocked playback. Try again.', { type: 'err' }); }
  }
  P.playing = true; syncPlayer();
}
function showTx(id, force) {
  const box = $(`[data-tx="${id}"]`); if (!box) return;
  if (!box.hidden && !force) { box.hidden = true; return; }
  const f = findCall(id); if (!f) return;
  const agent = member(f.c.by || f.l.assignedTo).name;
  box.innerHTML = transcript(f.l, f.c).map(([w, t]) => `<p><b>${w === 'A' ? esc(agent) : esc(f.l.name)}</b>${esc(t)}</p>`).join('');
  box.hidden = false;
}
function audioLength(blob) {
  return new Promise(res => {
    const a = new Audio(), u = URL.createObjectURL(blob);
    const done = v => { URL.revokeObjectURL(u); res(isFinite(v) ? Math.round(v) : 0); };
    a.onloadedmetadata = () => done(a.duration); a.onerror = () => done(0);
    setTimeout(() => done(0), 4000); a.src = u;
  });
}

/* ---------- Actions used by app.js ---------- */
const REC_ACT = {
  'rec-play': el => playRec(el.dataset.id),
  'rec-speed': () => {
    P.rate = P.rate === 1 ? 1.5 : P.rate === 1.5 ? 2 : 1;
    if (P.audio) P.audio.playbackRate = P.rate;
    if (P.playing && !P.audio) { const id = P.id; pausePlayer(); P.id = id; playRec(id); }
    syncPlayer();
  },
  'rec-seek': (el, e) => {
    const id = el.dataset.id, f = findCall(id);
    if (!f || f.c.rec.kind === 'sample') return playRec(id);
    const r = el.getBoundingClientRect(), frac = clamp((e.clientX - r.left) / r.width, 0, 1);
    const go = () => { if (P.audio) { P.audio.currentTime = frac * P.total; P.t = P.audio.currentTime; syncPlayer(); } };
    if (P.id !== id) playRec(id).then(go); else go();
  },
  'rec-tx': el => showTx(el.dataset.id),
  'rec-dl': async el => {
    const f = findCall(el.dataset.id); const b = f && await RecDB.get(f.c.rec.id);
    if (!b) return toast('This recording is no longer stored in this browser.', { type: 'err' });
    const a = document.createElement('a'); a.href = URL.createObjectURL(b);
    a.download = `call-${f.l.name.replace(/\W+/g, '-').toLowerCase()}-${dateVal(f.c.at || Date.now())}.${(b.type.split('/')[1] || 'webm').split(';')[0]}`;
    a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  },
  'rec-remove': () => { if (ui.ld.rec?.id) RecDB.del(ui.ld.rec.id); stopPlayer(); ui.ld.rec = null; render(); },
  'call-mode': el => { S.settings.callMode = el.dataset.v; commit(); toast(el.dataset.v === 'cloud' ? 'Calls now go through cloud telephony and are recorded' : 'Calls now open the phone dialer'); },
};
const REC_CH = {
  'attach-rec': async el => {
    const file = el.files[0]; if (!file) return;
    if (!/^audio\//.test(file.type) && !/\.(mp3|m4a|wav|aac|ogg|amr|3gp|webm)$/i.test(file.name)) return toast('Choose an audio file.', { type: 'err' });
    if (file.size > 30e6) return toast('That file is over 30 MB.', { type: 'err' });
    const id = uid('r'); await RecDB.put(id, file);
    const rec = { id, kind: 'upload', dur: await audioLength(file), name: file.name };
    if (el.dataset.call) { const f = findCall(el.dataset.call); f.c.rec = rec; commit(); }
    else { ui.ld.rec = rec; render(); }
    toast('Recording attached');
  },
  'set-flag': el => { S.settings[el.dataset.k] = el.checked; commit(); },
};
