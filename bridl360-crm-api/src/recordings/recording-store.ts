import { randomUUID } from 'node:crypto';
import { createReadStream, createWriteStream } from 'node:fs';
import { mkdir, rename, rm, stat } from 'node:fs/promises';
import path from 'node:path';
import type { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';

/** Audio formats phones save call recordings in, with the file extension each is stored under. */
export const AUDIO_TYPES: Record<string, string> = {
  'audio/mp4': 'm4a', 'audio/x-m4a': 'm4a', 'audio/m4a': 'm4a', 'audio/aac': 'aac', 'audio/x-aac': 'aac',
  'audio/mpeg': 'mp3', 'audio/mp3': 'mp3', 'audio/amr': 'amr', 'audio/3gpp': '3gp', 'video/3gpp': '3gp',
  'audio/ogg': 'ogg', 'audio/opus': 'opus', 'audio/wav': 'wav', 'audio/x-wav': 'wav', 'audio/wave': 'wav',
  'audio/webm': 'webm', 'audio/flac': 'flac', 'audio/x-flac': 'flac',
};

export class TooLargeError extends Error {}

/**
 * Keeps call recordings as files under one folder. Keys are random, so a key
 * reveals nothing and can't be guessed; files are only ever served through
 * the API after an access check.
 */
export class RecordingStore {
  readonly root: string;
  constructor(dir: string) {
    this.root = path.resolve(dir);
  }

  private file(key: string) {
    const p = path.resolve(this.root, key);
    if (!p.startsWith(this.root + path.sep)) throw new Error('Bad recording key.');
    return p;
  }

  /** Streams an upload to disk. Stops and cleans up as soon as it passes maxBytes. */
  async save(body: Readable, mime: string, maxBytes: number): Promise<{ key: string; size: number }> {
    const d = new Date();
    const key = `${d.getUTCFullYear()}/${String(d.getUTCMonth() + 1).padStart(2, '0')}/${randomUUID()}.${AUDIO_TYPES[mime] ?? 'bin'}`;
    const dest = this.file(key);
    const tmp = `${dest}.part`;
    await mkdir(path.dirname(dest), { recursive: true });
    let size = 0;
    try {
      await pipeline(
        body,
        async function* (src) {
          for await (const chunk of src) {
            size += (chunk as Buffer).length;
            if (size > maxBytes) throw new TooLargeError();
            yield chunk;
          }
        },
        createWriteStream(tmp, { flags: 'wx' }),
      );
      await rename(tmp, dest);
    } catch (err) {
      await rm(tmp, { force: true });
      throw err;
    }
    return { key, size };
  }

  open(key: string) {
    return createReadStream(this.file(key));
  }

  path(key: string) {
    return this.file(key);
  }

  async exists(key: string) {
    return stat(this.file(key)).then(() => true, () => false);
  }

  async remove(key: string) {
    await rm(this.file(key), { force: true });
  }
}
