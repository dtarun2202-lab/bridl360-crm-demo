import {
  BadRequestException, ForbiddenException, Inject, Injectable, NotFoundException,
  PayloadTooLargeException, UnsupportedMediaTypeException,
} from '@nestjs/common';
import type { Readable } from 'node:stream';
import { AuditService } from '../common/audit.service.js';
import { isManager, type AuthUser } from '../common/request.js';
import { ENV, type Env } from '../config/env.js';
import { KYSELY, type DB } from '../db/db.js';
import { AUDIO_TYPES, RecordingStore, TooLargeError } from './recording-store.js';
import type { Transcriber } from './transcriber.js';

export const TRANSCRIBER = Symbol('TRANSCRIBER');

export interface UploadInfo {
  contentType?: string;
  contentLength?: number;
  fileName?: string;
  durationSec?: number;
}

/** What the CRM shows for a recording. The storage key never leaves the server. */
const PUBLIC = [
  'call_id', 'lead_id', 'mime', 'size_bytes', 'file_name', 'duration_sec', 'uploaded_by', 'uploaded_at',
  'transcript_status', 'transcript_text', 'transcript_segments', 'transcript_language', 'transcript_error', 'transcribed_at',
] as const;

@Injectable()
export class RecordingsService {
  constructor(
    @Inject(KYSELY) private readonly db: DB,
    @Inject(ENV) private readonly env: Env,
    @Inject(RecordingStore) private readonly store: RecordingStore,
    @Inject(TRANSCRIBER) private readonly transcriber: Transcriber | null,
    @Inject(AuditService) private readonly audit: AuditService,
  ) {}

  /** The call, if the person asking may see its lead (404 otherwise, so ids can't be probed). */
  private async callFor(user: AuthUser, callId: number) {
    const c = await this.db
      .selectFrom('call_logs as c')
      .innerJoin('leads as l', 'l.id', 'c.lead_id')
      .select(['c.id', 'c.lead_id', 'c.user_id', 'c.duration_sec', 'l.assigned_to'])
      .where('c.id', '=', callId)
      .where('l.deleted_at', 'is', null)
      .executeTakeFirst();
    if (!c || (!isManager(user) && c.assigned_to !== user.id)) throw new NotFoundException('Call not found.');
    return c;
  }

  private row(callId: number) {
    return this.db.selectFrom('call_recordings').select(PUBLIC).where('call_id', '=', callId).executeTakeFirst();
  }

  async upload(user: AuthUser, callId: number, body: Readable, info: UploadInfo) {
    const call = await this.callFor(user, callId);
    if (!isManager(user) && call.user_id !== user.id) throw new ForbiddenException('You can only attach recordings to calls you logged.');
    const mime = (info.contentType ?? '').split(';')[0].trim().toLowerCase();
    if (!AUDIO_TYPES[mime]) throw new UnsupportedMediaTypeException('Upload an audio file: m4a, mp3, amr, 3gp, aac, ogg, opus, wav, webm or flac.');
    const max = this.env.RECORDING_MAX_MB * 1024 * 1024;
    if (info.contentLength !== undefined && info.contentLength > max) throw new PayloadTooLargeException(`Recordings can be at most ${this.env.RECORDING_MAX_MB} MB.`);

    let saved: { key: string; size: number };
    try {
      saved = await this.store.save(body, mime, max);
    } catch (err) {
      if (err instanceof TooLargeError) throw new PayloadTooLargeException(`Recordings can be at most ${this.env.RECORDING_MAX_MB} MB.`);
      throw err;
    }
    if (!saved.size) {
      await this.store.remove(saved.key);
      throw new BadRequestException('The file is empty.');
    }

    const fileName = info.fileName?.replace(/[\r\n\\/]/g, ' ').trim().slice(0, 200) || null;
    const duration = info.durationSec !== undefined && info.durationSec >= 0 && info.durationSec <= 86_400 ? Math.round(info.durationSec) : null;
    const fields = {
      lead_id: call.lead_id, storage_key: saved.key, mime, size_bytes: saved.size, file_name: fileName, duration_sec: duration,
      uploaded_by: user.id, uploaded_at: new Date(),
      transcript_status: (this.transcriber ? 'pending' : 'off') as 'pending' | 'off',
      transcript_text: null, transcript_segments: null, transcript_language: null, transcript_error: null,
      transcript_attempts: 0, transcript_claimed_at: null, transcribed_at: null,
    };
    let old: string | undefined;
    try {
      await this.db.transaction().execute(async (trx) => {
        old = (await trx.selectFrom('call_recordings').select('storage_key').where('call_id', '=', callId).forUpdate().executeTakeFirst())?.storage_key;
        await trx
          .insertInto('call_recordings')
          .values({ call_id: callId, ...fields })
          .onConflict((oc) => oc.column('call_id').doUpdateSet(fields))
          .execute();
        // The phone's recording tells us how long the call was, if nobody wrote it down.
        if (call.duration_sec === null && duration) {
          await trx.updateTable('call_logs').set({ duration_sec: duration }).where('id', '=', callId).execute();
        }
      });
    } catch (err) {
      await this.store.remove(saved.key);
      throw err;
    }
    if (old && old !== saved.key) await this.store.remove(old);
    if (call.user_id !== user.id) {
      await this.audit.log({ actorId: user.id, action: 'call_recording.upload_for_other', entity: 'call', entityId: callId, data: { replaced: !!old } });
    }
    return this.row(callId);
  }

  async get(user: AuthUser, callId: number) {
    await this.callFor(user, callId);
    const r = await this.row(callId);
    if (!r) throw new NotFoundException('No recording for this call.');
    return r;
  }

  /** The audio itself, for playback and download. */
  async open(user: AuthUser, callId: number) {
    await this.callFor(user, callId);
    const r = await this.db.selectFrom('call_recordings').select(['storage_key', 'mime', 'size_bytes', 'file_name']).where('call_id', '=', callId).executeTakeFirst();
    if (!r) throw new NotFoundException('No recording for this call.');
    if (!(await this.store.exists(r.storage_key))) throw new NotFoundException('The recording file is missing from storage.');
    return { stream: this.store.open(r.storage_key), mime: r.mime, size: r.size_bytes, name: r.file_name || `call-${callId}.${AUDIO_TYPES[r.mime] ?? 'audio'}` };
  }

  /** Managers, or whoever uploaded it (a wrong file, say). */
  async remove(user: AuthUser, callId: number) {
    await this.callFor(user, callId);
    const r = await this.db.selectFrom('call_recordings').select(['storage_key', 'uploaded_by']).where('call_id', '=', callId).executeTakeFirst();
    if (!r) throw new NotFoundException('No recording for this call.');
    if (!isManager(user) && r.uploaded_by !== user.id) throw new ForbiddenException('Only a manager or the person who uploaded it can delete this recording.');
    await this.db.deleteFrom('call_recordings').where('call_id', '=', callId).execute();
    await this.store.remove(r.storage_key);
    await this.audit.log({ actorId: user.id, action: 'call_recording.delete', entity: 'call', entityId: callId });
  }

  /** Try the transcript again: after a failure, or once a speech-to-text service has been set up. */
  async retranscribe(user: AuthUser, callId: number) {
    await this.callFor(user, callId);
    if (!this.transcriber) throw new BadRequestException('Transcripts are switched off. Set TRANSCRIBE_PROVIDER in the API settings first.');
    const r = await this.db
      .updateTable('call_recordings')
      .set({ transcript_status: 'pending', transcript_error: null, transcript_attempts: 0, transcript_claimed_at: null })
      .where('call_id', '=', callId)
      .where('transcript_status', 'in', ['failed', 'off'])
      .executeTakeFirst();
    if (!Number(r.numUpdatedRows)) {
      const cur = await this.row(callId);
      if (!cur) throw new NotFoundException('No recording for this call.');
      throw new BadRequestException(cur.transcript_status === 'done' ? 'This recording already has a transcript.' : 'The transcript is already on its way.');
    }
    return this.row(callId);
  }
}
