import { openAsBlob } from 'node:fs';
import { basename } from 'node:path';
import type { Env } from '../config/env.js';
import type { TranscriptSegment } from '../db/schema.js';

export interface Transcript {
  text: string;
  language?: string | null;
  segments: TranscriptSegment[];
}

/** A speech-to-text service. Swap in another (for example one tuned for Indian languages) by implementing this. */
export interface Transcriber {
  readonly name: string;
  /** Largest file the service accepts, in bytes. */
  readonly maxBytes: number;
  transcribe(file: string, mime: string): Promise<Transcript>;
}

/** An error worth giving up on straight away (bad key, file the service refuses), not retrying. */
export class PermanentTranscribeError extends Error {}

/** Words that come up on these calls, so the model spells them the way the team writes them. */
const VOCAB = 'Real-estate sales call in India. Telugu, Hindi and English may be mixed. Words: BHK, lakh, crore, sq ft, site visit, possession, registration, EMI, loan, villa, plot, apartment, gated community.';

export class OpenAiTranscriber implements Transcriber {
  readonly name = 'openai';
  readonly maxBytes = 25 * 1024 * 1024;
  constructor(
    private readonly key: string,
    private readonly model: string,
    private readonly language?: string,
    private readonly fetchFn: typeof fetch = fetch,
  ) {}

  async transcribe(file: string, mime: string): Promise<Transcript> {
    const form = new FormData();
    form.append('file', new File([await openAsBlob(file, { type: mime })], basename(file), { type: mime }));
    form.append('model', this.model);
    // Only whisper-1 returns timed segments; newer models return text only.
    const timed = this.model === 'whisper-1';
    form.append('response_format', timed ? 'verbose_json' : 'json');
    form.append('prompt', VOCAB);
    if (this.language) form.append('language', this.language);

    const res = await this.fetchFn('https://api.openai.com/v1/audio/transcriptions', {
      method: 'POST',
      headers: { authorization: `Bearer ${this.key}` },
      body: form,
      signal: AbortSignal.timeout(10 * 60_000),
    });
    if (!res.ok) {
      const detail = await res.text().catch(() => '');
      const msg = `Speech-to-text failed (${res.status}): ${detail.slice(0, 200)}`;
      // 400/401/403/413/415: retrying won't help. 429 and 5xx: try again later.
      if (res.status !== 429 && res.status < 500) throw new PermanentTranscribeError(msg);
      throw new Error(msg);
    }
    const body = (await res.json()) as { text?: string; language?: string; segments?: { start: number; end: number; text: string }[] };
    const text = (body.text ?? '').trim();
    const segments = (body.segments ?? [])
      .map((s) => ({ start: Math.max(0, +s.start || 0), end: Math.max(0, +s.end || 0), text: String(s.text ?? '').trim() }))
      .filter((s) => s.text);
    return { text, language: body.language ?? this.language ?? null, segments };
  }
}

/** The configured service, or null when transcripts are switched off. */
export function makeTranscriber(env: Env): Transcriber | null {
  if (env.TRANSCRIBE_PROVIDER === 'openai' && env.OPENAI_API_KEY) {
    return new OpenAiTranscriber(env.OPENAI_API_KEY, env.TRANSCRIBE_MODEL, env.TRANSCRIBE_LANGUAGE);
  }
  return null;
}
