import { sql } from 'kysely';
import type { DB } from '../db/db.js';
import type { RecordingStore } from './recording-store.js';
import { PermanentTranscribeError, type Transcriber } from './transcriber.js';

export const MAX_TRANSCRIBE_ATTEMPTS = 3;
/** A claim older than this belongs to a worker that died mid-job; the recording is picked up again. */
const STALE_MS = 20 * 60_000;

/**
 * Transcribes waiting recordings, a few at a time. Safe to run from several
 * workers at once: each recording is claimed with SKIP LOCKED before work starts.
 */
export async function runTranscriptions(db: DB, store: RecordingStore, t: Transcriber | null, batch = 2, now = new Date()) {
  if (!t) return { done: 0, failed: 0 };
  const claimed = await db
    .updateTable('call_recordings')
    .set({ transcript_status: 'working', transcript_claimed_at: now, transcript_attempts: sql`transcript_attempts + 1` })
    .where('call_id', 'in', (qb) =>
      qb
        .selectFrom('call_recordings')
        .select('call_id')
        .where((w) =>
          w.or([
            w('transcript_status', '=', 'pending'),
            w.and([w('transcript_status', '=', 'working'), w('transcript_claimed_at', '<', new Date(now.getTime() - STALE_MS))]),
          ]),
        )
        .orderBy('uploaded_at')
        .limit(batch)
        .forUpdate()
        .skipLocked(),
    )
    .returning(['call_id', 'storage_key', 'mime', 'size_bytes', 'transcript_attempts'])
    .execute();

  let done = 0, failed = 0;
  for (const r of claimed) {
    try {
      if (r.size_bytes > t.maxBytes) {
        throw new PermanentTranscribeError(`The file is ${Math.ceil(r.size_bytes / 1048576)} MB; the speech-to-text service takes at most ${t.maxBytes / 1048576} MB.`);
      }
      const out = await t.transcribe(store.path(r.storage_key), r.mime);
      await db
        .updateTable('call_recordings')
        .set({
          transcript_status: 'done',
          transcript_text: out.text.slice(0, 200_000),
          transcript_segments: JSON.stringify(out.segments.slice(0, 5000)),
          transcript_language: out.language?.slice(0, 20) ?? null,
          transcript_error: null,
          transcript_claimed_at: null,
          transcribed_at: new Date(),
        })
        .where('call_id', '=', r.call_id)
        .where('storage_key', '=', r.storage_key) // replaced meanwhile: leave the new file's row alone
        .execute();
      done++;
    } catch (err) {
      const giveUp = err instanceof PermanentTranscribeError || r.transcript_attempts >= MAX_TRANSCRIBE_ATTEMPTS;
      await db
        .updateTable('call_recordings')
        .set({ transcript_status: giveUp ? 'failed' : 'pending', transcript_error: (err as Error).message.slice(0, 500), transcript_claimed_at: null })
        .where('call_id', '=', r.call_id)
        .where('storage_key', '=', r.storage_key) // replaced meanwhile: leave the new file's row alone
        .execute();
      if (giveUp) failed++;
    }
  }
  return { done, failed };
}
