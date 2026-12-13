import { readdir, readFile, rm } from 'node:fs/promises';
import path from 'node:path';
import { RecordingStore } from '../src/recordings/recording-store.js';
import { OpenAiTranscriber, PermanentTranscribeError, type Transcriber } from '../src/recordings/transcriber.js';
import { MAX_TRANSCRIBE_ATTEMPTS, runTranscriptions } from '../src/recordings/transcripts.js';
import { boot, login, type Ctx } from './helpers.js';

let ctx: Ctx;
const tok: Record<'admin' | 'kiran' | 'sravani', string> = { admin: '', kiran: '', sravani: '' };
const DIR = process.env.RECORDINGS_DIR as string;
const store = new RecordingStore(DIR);
type Who = keyof typeof tok;

beforeAll(async () => {
  await rm(DIR, { recursive: true, force: true });
  ctx = await boot();
  for (const who of ['admin', 'kiran', 'sravani'] as const) tok[who] = (await login(ctx, who)).token;
});
afterAll(async () => {
  await ctx.app.close();
  await rm(DIR, { recursive: true, force: true });
});

let phoneSeq = 0;
const api = (who: Who, method: 'GET' | 'POST' | 'PATCH' | 'DELETE', url: string, payload?: unknown) =>
  ctx.app.inject({ method, url, payload: payload as object, headers: { authorization: `Bearer ${tok[who]}` } });
const put = (who: Who, callId: number, body: Buffer, headers: Record<string, string> = {}) =>
  ctx.app.inject({ method: 'PUT', url: `/v1/calls/${callId}/recording`, payload: body, headers: { authorization: `Bearer ${tok[who]}`, 'content-type': 'audio/mp4', ...headers } });

/** A lead given to `to`, with one answered call logged by `by` (the assignee by default). */
async function callOn(to: 'kiran' | 'sravani', by: Who = to) {
  const L = await api('admin', 'POST', '/v1/leads', { name: 'Caller Test', phone: `97000${String(++phoneSeq).padStart(5, '0')}`, assignedTo: ctx.users[to].id });
  expect(L.statusCode).toBe(201);
  const c = await api(by, 'POST', `/v1/leads/${L.json().id}/calls`, { outcome: 'interested', notes: 'Wants a 3 BHK' });
  expect(c.statusCode).toBe(201);
  return { leadId: L.json().id as number, callId: c.json().id as number };
}
async function files(): Promise<string[]> {
  const out: string[] = [];
  const walk = async (d: string) => {
    for (const e of await readdir(d, { withFileTypes: true }).catch(() => [])) {
      if (e.isDirectory()) await walk(path.join(d, e.name));
      else out.push(path.join(d, e.name));
    }
  };
  await walk(DIR);
  return out;
}
const audio = (n: number, fill = 7) => Buffer.alloc(n, fill);

describe('uploading a call recording', () => {
  it('stores the phone recording on the call, fills in the call length, and plays it back', async () => {
    const { leadId, callId } = await callOn('kiran');
    const bytes = audio(4000);
    const res = await put('kiran', callId, bytes, { 'x-file-name': encodeURIComponent('Call recording Ravi_20261213.m4a'), 'x-duration-sec': '184.4' });
    expect(res.statusCode).toBe(200);
    const r = res.json();
    expect(r).toMatchObject({ call_id: callId, lead_id: leadId, mime: 'audio/mp4', size_bytes: 4000, file_name: 'Call recording Ravi_20261213.m4a', duration_sec: 184, transcript_status: 'off' });
    expect(r.storage_key).toBeUndefined();

    const tl = (await api('kiran', 'GET', `/v1/leads/${leadId}/timeline`)).json();
    const call = tl.find((e: { kind: string; id: number }) => e.kind === 'call' && e.id === callId);
    expect(call.duration_sec).toBe(184);
    expect(call.recording).toMatchObject({ size_bytes: 4000, transcript_status: 'off', uploaded_by: ctx.users.kiran.id });

    const a = await api('kiran', 'GET', `/v1/calls/${callId}/recording/audio`);
    expect(a.statusCode).toBe(200);
    expect(a.headers['content-type']).toBe('audio/mp4');
    expect(a.rawPayload.equals(bytes)).toBe(true);
  });

  it('refuses files that are not audio, too big or empty, and leaves nothing behind', async () => {
    const { callId } = await callOn('kiran');
    const before = (await files()).length;
    expect((await put('kiran', callId, audio(10), { 'content-type': 'text/html' })).statusCode).toBe(415);
    expect((await put('kiran', callId, audio(1024 * 1024 + 1))).statusCode).toBe(413); // RECORDING_MAX_MB=1 in tests
    expect((await put('kiran', callId, Buffer.alloc(0))).statusCode).toBe(400);
    expect((await files()).length).toBe(before);
    expect((await api('kiran', 'GET', `/v1/calls/${callId}/recording`)).statusCode).toBe(404);
  });

  it('keeps recordings to the people who may see the lead, and to the caller among salespeople', async () => {
    const { callId } = await callOn('kiran');
    expect((await put('sravani', callId, audio(100))).statusCode).toBe(404);
    expect((await api('sravani', 'GET', `/v1/calls/${callId}/recording/audio`)).statusCode).toBe(404);

    const byAdmin = await callOn('kiran', 'admin'); // the manager called, on Kiran's lead
    expect((await put('kiran', byAdmin.callId, audio(100))).statusCode).toBe(403);
    expect((await put('admin', callId, audio(100))).statusCode).toBe(200); // managers can attach to anyone's call
    const audit = await ctx.db.selectFrom('audit_log').select('action').where('entity_id', '=', String(callId)).execute();
    expect(audit.map((a) => a.action)).toContain('call_recording.upload_for_other');
  });

  it('replaces an earlier upload and deletes the old file', async () => {
    const { callId } = await callOn('kiran');
    await put('kiran', callId, audio(300, 1));
    const n = (await files()).length;
    const res = await put('kiran', callId, audio(500, 2), { 'content-type': 'audio/amr' });
    expect(res.json()).toMatchObject({ mime: 'audio/amr', size_bytes: 500 });
    expect((await files()).length).toBe(n);
    expect((await api('kiran', 'GET', `/v1/calls/${callId}/recording/audio`)).rawPayload.equals(audio(500, 2))).toBe(true);
  });

  it('lets the uploader or a manager delete it', async () => {
    const { callId } = await callOn('kiran');
    await put('kiran', callId, audio(200));
    const n = (await files()).length;
    expect((await api('sravani', 'DELETE', `/v1/calls/${callId}/recording`)).statusCode).toBe(404);
    expect((await api('kiran', 'DELETE', `/v1/calls/${callId}/recording`)).statusCode).toBe(204);
    expect((await files()).length).toBe(n - 1);
    expect((await api('kiran', 'GET', `/v1/calls/${callId}/recording/audio`)).statusCode).toBe(404);
  });

  it('explains that transcripts are off when no speech-to-text service is set', async () => {
    const { callId } = await callOn('kiran');
    await put('kiran', callId, audio(200));
    const r = await api('kiran', 'POST', `/v1/calls/${callId}/recording/transcribe`);
    expect(r.statusCode).toBe(400);
    expect(r.json().message).toMatch(/switched off/);
  });
});

describe('transcribing recordings in the worker', () => {
  const pendingCall = async () => {
    const { callId } = await callOn('kiran');
    await put('kiran', callId, audio(200));
    await ctx.db.updateTable('call_recordings').set({ transcript_status: 'pending' }).where('call_id', '=', callId).execute();
    return callId;
  };
  const rec = (callId: number) => ctx.db.selectFrom('call_recordings').selectAll().where('call_id', '=', callId).executeTakeFirstOrThrow();
  const fake = (impl: Transcriber['transcribe'], maxBytes = 1e9): Transcriber => ({ name: 'fake', maxBytes, transcribe: impl });
  beforeEach(async () => {
    await ctx.db.updateTable('call_recordings').set({ transcript_status: 'off' }).execute();
  });

  it('saves the transcript with timed lines', async () => {
    const callId = await pendingCall();
    const seen: string[] = [];
    const t = fake(async (file, mime) => {
      seen.push(mime, (await readFile(file)).length.toString());
      return { text: 'Namaskaram. Site visit Saturday.', language: 'telugu', segments: [{ start: 0, end: 2.5, text: 'Namaskaram.' }, { start: 2.5, end: 5, text: 'Site visit Saturday.' }] };
    });
    expect(await runTranscriptions(ctx.db, store, t)).toEqual({ done: 1, failed: 0 });
    expect(seen).toEqual(['audio/mp4', '200']);
    const r = await rec(callId);
    expect(r).toMatchObject({ transcript_status: 'done', transcript_text: 'Namaskaram. Site visit Saturday.', transcript_language: 'telugu', transcript_error: null });
    expect(r.transcript_segments).toHaveLength(2);
    expect(await runTranscriptions(ctx.db, store, t)).toEqual({ done: 0, failed: 0 }); // nothing left
  });

  it('retries a passing failure, then gives up with the reason', async () => {
    const callId = await pendingCall();
    const t = fake(async () => { throw new Error('Speech-to-text failed (503): busy'); });
    for (let i = 1; i < MAX_TRANSCRIBE_ATTEMPTS; i++) {
      await runTranscriptions(ctx.db, store, t);
      expect((await rec(callId)).transcript_status).toBe('pending');
    }
    expect(await runTranscriptions(ctx.db, store, t)).toEqual({ done: 0, failed: 1 });
    expect(await rec(callId)).toMatchObject({ transcript_status: 'failed', transcript_error: 'Speech-to-text failed (503): busy' });
  });

  it('gives up at once on errors a retry will not fix, such as a file over the service limit', async () => {
    const big = await pendingCall();
    await runTranscriptions(ctx.db, store, fake(async () => ({ text: '', segments: [] }), 100));
    expect(await rec(big)).toMatchObject({ transcript_status: 'failed' });
    expect((await rec(big)).transcript_error).toMatch(/at most/);

    const bad = await pendingCall();
    await runTranscriptions(ctx.db, store, fake(async () => { throw new PermanentTranscribeError('Speech-to-text failed (401): bad key'); }));
    expect(await rec(bad)).toMatchObject({ transcript_status: 'failed', transcript_attempts: 1 });
  });

  it('picks up a recording whose worker died mid-job', async () => {
    const callId = await pendingCall();
    await ctx.db.updateTable('call_recordings').set({ transcript_status: 'working', transcript_claimed_at: new Date(Date.now() - 60 * 60_000) }).where('call_id', '=', callId).execute();
    await runTranscriptions(ctx.db, store, fake(async () => ({ text: 'hello', segments: [] })));
    expect((await rec(callId)).transcript_status).toBe('done');
  });
});

describe('OpenAI speech-to-text', () => {
  it('asks for timed lines and reads them back', async () => {
    const { callId } = await callOn('kiran');
    await put('kiran', callId, audio(300));
    const key = (await ctx.db.selectFrom('call_recordings').select('storage_key').where('call_id', '=', callId).executeTakeFirstOrThrow()).storage_key;
    let sent: FormData | undefined;
    const fetchFn = (async (_url: string, init: RequestInit) => {
      sent = init.body as FormData;
      return new Response(JSON.stringify({ text: ' Hello sir ', language: 'english', segments: [{ start: 0, end: 1.2, text: ' Hello sir ' }] }), { status: 200 });
    }) as typeof fetch;
    const out = await new OpenAiTranscriber('k', 'whisper-1', 'te', fetchFn).transcribe(store.path(key), 'audio/mp4');
    expect(out).toEqual({ text: 'Hello sir', language: 'english', segments: [{ start: 0, end: 1.2, text: 'Hello sir' }] });
    expect(sent?.get('model')).toBe('whisper-1');
    expect(sent?.get('response_format')).toBe('verbose_json');
    expect(sent?.get('language')).toBe('te');
    expect((sent?.get('file') as File).size).toBe(300);

    const fail = (status: number) => new OpenAiTranscriber('k', 'whisper-1', undefined, (async () => new Response('nope', { status })) as typeof fetch).transcribe(store.path(key), 'audio/mp4');
    await expect(fail(401)).rejects.toBeInstanceOf(PermanentTranscribeError);
    await expect(fail(503)).rejects.not.toBeInstanceOf(PermanentTranscribeError);
  });
});
