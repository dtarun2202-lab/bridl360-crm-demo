/* Call recordings on the live API: attach the phone's recording to a call, play it, read the transcript.
   The salesperson's phone records the call (the browser can't); they upload the file after hanging up.
   Plugs into live.js through window.LIVE and LIVE.EXT. */
{
const { LV, EXT, A, CH, render, fail, isMgr, userName, confirmBox } = LIVE;

/** What phones save recordings as. Used when the browser doesn't know a file's type (often the case for .amr). */
const EXT_TYPE = { m4a: 'audio/mp4', mp4: 'audio/mp4', aac: 'audio/aac', mp3: 'audio/mpeg', amr: 'audio/amr', '3gp': 'audio/3gpp', '3gpp': 'audio/3gpp',
  ogg: 'audio/ogg', opus: 'audio/opus', wav: 'audio/wav', webm: 'audio/webm', flac: 'audio/flac' };
const OK_TYPES = new Set([...Object.values(EXT_TYPE), 'audio/x-m4a', 'audio/x-wav', 'audio/mp3', 'video/3gpp']);
const MAX_MB = 30;
const typeOf = f => { const ext = (f.name.split('.').pop() || '').toLowerCase(); return OK_TYPES.has(f.type) ? f.type : EXT_TYPE[ext] || ''; };
const mmss = s => `${Math.floor(s / 60)}:${pad(Math.floor(s % 60))}`;
const mb = n => n >= 1048576 ? `${(n / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`;
const accept = 'audio/*,.m4a,.amr,.3gp,.aac,.mp3,.ogg,.opus,.wav,.flac';

/** Length of an audio file, if this browser can read it (it can't for AMR). */
function lengthOf(file) {
  return new Promise(res => {
    const a = new Audio(), url = URL.createObjectURL(file);
    const done = v => { clearTimeout(t); URL.revokeObjectURL(url); res(v); };
    const t = setTimeout(() => done(undefined), 4000);
    a.preload = 'metadata';
    a.onloadedmetadata = () => done(Number.isFinite(a.duration) ? a.duration : undefined);
    a.onerror = () => done(undefined);
    a.src = url;
  });
}
function check(file) {
  if (!typeOf(file)) { toast('Choose an audio file: m4a, mp3, amr, 3gp, aac, ogg, wav or flac.', { type: 'err' }); return false; }
  if (file.size > MAX_MB * 1048576) { toast(`That file is ${mb(file.size)}. Recordings can be at most ${MAX_MB} MB.`, { type: 'err' }); return false; }
  if (!file.size) { toast('That file is empty.', { type: 'err' }); return false; }
  return true;
}

/** Uploads a recording for a call. Never throws: the call itself is already saved. */
EXT.uploadRec = async (callId, file) => {
  const t0 = Date.now(), slow = setTimeout(() => toast('Uploading the recording…'), 800);
  try {
    const dur = await lengthOf(file);
    await API.put(`/v1/calls/${callId}/recording`, file, {
      'content-type': typeOf(file), 'x-file-name': encodeURIComponent(file.name), ...(dur !== undefined && { 'x-duration-sec': String(Math.round(dur)) }),
    });
    drop(callId);
    if (Date.now() - t0 > 800) toast('Recording uploaded');
    return true;
  } catch (e) {
    toast(`The call is saved, but the recording didn't upload: ${e.message} You can attach it from the Calls tab.`, { type: 'err' });
    return false;
  } finally { clearTimeout(slow); }
};

/* ---------- In the "Log a call" form ---------- */
EXT.recPicker = d => {
  if (!d.outcome || ['not_picked', 'busy', 'wrong_number'].includes(d.outcome)) return '';
  if (d.recFile) return `<div class="rec-pick">${ic('mic')}<span><b>${esc(d.recFile.name)}</b><small>${mb(d.recFile.size)} · uploads when you save</small></span><button class="link" data-act="lrec-unpick" aria-label="Remove the recording">${ic('x')}</button></div>`;
  return `<label class="attach">${ic('upload')}Attach the phone's call recording (optional)<input type="file" accept="${accept}" data-ch="lrec-pick" hidden></label>`;
};
CH['lrec-pick'] = el => { const f = el.files[0]; if (f && check(f)) { LV.ld.recFile = f; render(); } };
A['lrec-unpick'] = () => { LV.ld.recFile = null; render(); };

/* ---------- On each call in the history ---------- */
const canAttach = e => isMgr() || e.user_id === LV.me.id;
const canDelete = e => isMgr() || e.recording?.uploaded_by === LV.me.id;
const bars = id => { let h = (+id * 2654435761) >>> 0; return Array.from({ length: 48 }, () => { h = (h * 1103515245 + 12345) >>> 0; return 22 + (h % 70); }); };

EXT.callRec = e => {
  const r = e.recording;
  if (!r) {
    if (['not_picked', 'busy', 'wrong_number'].includes(e.outcome) || !canAttach(e)) return '';
    return `<label class="attach">${ic('upload')}Attach call recording<input type="file" accept="${accept}" data-ch="lrec-attach" data-call="${e.id}" hidden></label>`;
  }
  const dur = r.duration_sec || 0, on = P.id === String(e.id);
  if (['pending', 'working'].includes(r.transcript_status)) poll();
  const tx = {
    off: `<span title="Set a speech-to-text service in the API settings to get transcripts">No transcript</span>`,
    pending: `<span class="tx-wait">${ic('refresh')}Transcript on its way…</span>`,
    working: `<span class="tx-wait">${ic('refresh')}Transcribing…</span>`,
    failed: `<span class="tx-err" title="${esc(r.transcript_error || '')}">Transcript failed</span><button class="link" data-act="lrec-retry" data-id="${e.id}">Try again</button>`,
    done: `<button class="link" data-act="lrec-tx" data-id="${e.id}">${T.has(String(e.id)) ? 'Hide transcript' : 'Transcript'}</button>`,
  }[r.transcript_status] || '';
  return `<div class="rec ${on && P.playing ? 'playing' : ''}" data-rec="${e.id}" data-dur="${dur}">
      <button class="rec-play" data-act="lrec-play" data-id="${e.id}" aria-label="${on && P.playing ? 'Pause' : 'Play'} call recording">${ic(on && P.playing ? 'pause' : 'play')}</button>
      <div class="wave" data-act="lrec-seek" data-id="${e.id}" title="Click to jump">${bars(e.id).map(h => `<i style="height:${h}%"></i>`).join('')}</div>
      <span class="rec-t">${mmss(on ? P.t : 0)} / ${dur ? mmss(dur) : '–:––'}</span>
      <button class="rec-sp" data-act="lrec-speed" aria-label="Playback speed">${P.rate}×</button>
      <button class="rec-dl" data-act="lrec-dl" data-id="${e.id}" data-name="${esc(r.file_name || '')}" aria-label="Download recording">${ic('download')}</button></div>
    <div class="rec-meta">${ic('mic')}<span>Phone recording · ${mb(r.size_bytes)}${r.uploaded_by && r.uploaded_by !== e.user_id ? ` · added by ${esc(userName(r.uploaded_by))}` : ''}</span>${tx}${canDelete(e) ? `<button class="link danger" data-act="lrec-del" data-id="${e.id}">Delete</button>` : ''}</div>
    ${r.transcript_status === 'done' && T.has(String(e.id)) ? transcript(e) : ''}`;
};
function transcript(e) {
  const r = e.recording, segs = r.transcript_segments || [];
  const body = segs.length
    ? segs.map((s, i) => `<p data-act="lrec-at" data-id="${e.id}" data-t="${s.start}" data-i="${i}"><b>${mmss(s.start)}</b>${esc(s.text)}</p>`).join('')
    : `<p>${esc(r.transcript_text || 'No speech was found in this recording.')}</p>`;
  return `<div class="tx" data-tx="${e.id}">${r.transcript_language ? `<div class="small muted" style="margin-bottom:6px">Language: ${esc(r.transcript_language)}</div>` : ''}${body}</div>`;
}
const T = new Set(); // calls whose transcript is open

CH['lrec-attach'] = async el => {
  const f = el.files[0]; if (!f || !check(f)) return;
  el.closest('label').classList.add('busy');
  if (await EXT.uploadRec(el.dataset.call, f)) toast('Recording attached');
  render();
};

/* ---------- One player for the whole page ---------- */
const P = { id: null, audio: null, playing: false, t: 0, rate: 1 };
const urls = new Map(); // call id → object URL of the downloaded audio
function drop(id) { id = String(id); if (urls.has(id)) { URL.revokeObjectURL(urls.get(id)); urls.delete(id); } if (P.id === id) stop(); }
async function audioUrl(id) {
  if (!urls.has(id)) urls.set(id, URL.createObjectURL(await API.blob(`/v1/calls/${id}/recording/audio`)));
  return urls.get(id);
}
function stop() { if (P.audio) { P.audio.pause(); P.audio.src = ''; } Object.assign(P, { id: null, audio: null, playing: false, t: 0 }); sync(); }
async function play(id, at) {
  id = String(id);
  if (P.id !== id) {
    stop();
    P.id = id;
    let url;
    try { url = await audioUrl(id); } catch (e) { P.id = null; return fail(e); }
    if (P.id !== id) return; // another play started meanwhile
    const a = new Audio(url);
    a.playbackRate = P.rate;
    a.ontimeupdate = () => { P.t = a.currentTime; sync(); };
    a.onended = () => { P.playing = false; P.t = 0; sync(); };
    a.onerror = () => { const n = P.id; stop(); toast("This browser can't play this file (AMR recordings often can't be played in a browser). Use download to listen on your phone.", { type: 'err' }); drop(n); };
    P.audio = a;
  }
  if (at !== undefined) P.audio.currentTime = at;
  try { await P.audio.play(); P.playing = true; } catch { P.playing = false; }
  sync();
}
/** Updates whatever player is on screen (it survives page re-renders). */
function sync() {
  $$('.rec[data-rec]').forEach(box => {
    const on = box.dataset.rec === P.id, dur = (on && P.audio && Number.isFinite(P.audio.duration) ? P.audio.duration : 0) || +box.dataset.dur || 0;
    box.classList.toggle('playing', on && P.playing);
    const btn = box.querySelector('.rec-play'); btn.innerHTML = ic(on && P.playing ? 'pause' : 'play'); btn.setAttribute('aria-label', `${on && P.playing ? 'Pause' : 'Play'} call recording`);
    const t = on ? P.t : 0, frac = dur ? t / dur : 0;
    box.querySelector('.rec-t').textContent = `${mmss(t)} / ${dur ? mmss(dur) : '–:––'}`;
    box.querySelector('.rec-sp').textContent = `${P.rate}×`;
    box.querySelectorAll('.wave i').forEach((b, i, all) => b.classList.toggle('on', on && (i + .5) / all.length <= frac));
  });
  // Follow along in the open transcript.
  $$('.tx[data-tx] p[data-t]').forEach(p => p.classList.remove('now'));
  if (P.id) {
    const lines = $$(`.tx[data-tx="${P.id}"] p[data-t]`);
    let cur = null; lines.forEach(p => { if (+p.dataset.t <= P.t + .05) cur = p; });
    cur?.classList.add('now');
  }
}

A['lrec-play'] = el => { if (P.id === el.dataset.id && P.playing) { P.audio.pause(); P.playing = false; sync(); } else play(el.dataset.id); };
A['lrec-seek'] = (el, ev) => {
  const box = el.closest('.rec'), r = el.getBoundingClientRect(), frac = clamp((ev.clientX - r.left) / r.width, 0, 1);
  const dur = (P.id === el.dataset.id && P.audio && Number.isFinite(P.audio.duration) ? P.audio.duration : 0) || +box.dataset.dur;
  play(el.dataset.id, dur ? frac * dur : 0);
};
A['lrec-at'] = el => play(el.dataset.id, +el.dataset.t);
A['lrec-speed'] = () => { P.rate = P.rate === 1 ? 1.5 : P.rate === 1.5 ? 2 : 1; if (P.audio) P.audio.playbackRate = P.rate; sync(); };
A['lrec-tx'] = el => { const id = el.dataset.id; T.has(id) ? T.delete(id) : T.add(id); render(); };
A['lrec-dl'] = async el => {
  try {
    const a = document.createElement('a');
    a.href = await audioUrl(el.dataset.id); a.download = el.dataset.name || `call-${el.dataset.id}`;
    document.body.append(a); a.click(); a.remove();
  } catch (e) { fail(e); }
};
A['lrec-retry'] = async el => { try { await API.post(`/v1/calls/${el.dataset.id}/recording/transcribe`); toast('Trying the transcript again'); render(); } catch (e) { fail(e); } };
A['lrec-del'] = el => {
  const id = el.dataset.id;
  confirmBox({ title: 'Delete this recording?', body: 'The audio file and its transcript are removed for everyone. This cannot be undone. The call itself stays in the history.', ok: 'Delete recording', danger: true,
    onOk: async () => { try { await API.del(`/v1/calls/${id}/recording`); drop(id); T.delete(id); toast('Recording deleted'); render(); } catch (e) { fail(e); } } });
};

/* While a transcript is on its way, check back now and then (not while something is playing or being typed). */
let pollTimer = null;
function poll() {
  if (pollTimer) return;
  const lead = LV.ld?.id;
  pollTimer = setTimeout(() => {
    pollTimer = null;
    const busy = P.playing || $('#modal:not(:empty)') || ['INPUT', 'TEXTAREA', 'SELECT'].includes(document.activeElement?.tagName);
    if (location.hash === `#lead-${lead}` && LV.ld?.id === lead) busy ? poll() : render();
  }, 15_000);
}
// Leaving the lead page stops the audio.
window.addEventListener('hashchange', () => { if (P.id && !location.hash.startsWith(`#lead-${LV.ld?.id}`)) stop(); });
}
