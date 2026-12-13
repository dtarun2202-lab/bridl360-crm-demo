import { Controller, Delete, Get, Headers, HttpCode, Inject, Module, Param, Post, Put, Req, StreamableFile } from '@nestjs/common';
import { z } from 'zod';
import { CurrentUser } from '../auth/decorators.js';
import { RateLimit } from '../common/rate-limit.js';
import type { AuthUser, RequestWithUser } from '../common/request.js';
import { ENV, type Env } from '../config/env.js';
import { RecordingStore } from './recording-store.js';
import { RecordingsService, TRANSCRIBER } from './recordings.service.js';
import { makeTranscriber } from './transcriber.js';

const callId = z.coerce.number().int().positive().max(Number.MAX_SAFE_INTEGER);
const num = (v: string | undefined) => (v !== undefined && v !== '' && Number.isFinite(+v) ? +v : undefined);

/**
 * Call recordings. The audio is uploaded as the raw request body (Content-Type: audio/…),
 * not as a form, so a 30 MB file streams straight to disk. Optional headers:
 * X-File-Name (URI-encoded original name) and X-Duration-Sec (length the browser measured).
 */
@Controller('calls/:id/recording')
export class RecordingsController {
  constructor(@Inject(RecordingsService) private readonly recs: RecordingsService) {}

  @RateLimit({ limit: 60, windowSec: 900, by: 'user' })
  @Put()
  upload(
    @CurrentUser() u: AuthUser,
    @Param('id', { schema: callId }) id: number,
    @Req() req: RequestWithUser,
    @Headers('content-type') contentType?: string,
    @Headers('content-length') contentLength?: string,
    @Headers('x-file-name') fileName?: string,
    @Headers('x-duration-sec') durationSec?: string,
  ) {
    let name: string | undefined;
    try { name = fileName ? decodeURIComponent(fileName) : undefined; } catch { name = undefined; }
    return this.recs.upload(u, id, req, { contentType, contentLength: num(contentLength), fileName: name, durationSec: num(durationSec) });
  }

  @Get()
  get(@CurrentUser() u: AuthUser, @Param('id', { schema: callId }) id: number) {
    return this.recs.get(u, id);
  }

  @Get('audio')
  async audio(@CurrentUser() u: AuthUser, @Param('id', { schema: callId }) id: number) {
    const f = await this.recs.open(u, id);
    return new StreamableFile(f.stream, {
      type: f.mime,
      length: f.size,
      disposition: `attachment; filename="call-${id}"; filename*=UTF-8''${encodeURIComponent(f.name)}`,
    });
  }

  @Delete()
  @HttpCode(204)
  async remove(@CurrentUser() u: AuthUser, @Param('id', { schema: callId }) id: number) {
    await this.recs.remove(u, id);
  }

  @RateLimit({ limit: 30, windowSec: 900, by: 'user' })
  @Post('transcribe')
  retranscribe(@CurrentUser() u: AuthUser, @Param('id', { schema: callId }) id: number) {
    return this.recs.retranscribe(u, id);
  }
}

@Module({
  controllers: [RecordingsController],
  providers: [
    RecordingsService,
    { provide: RecordingStore, inject: [ENV], useFactory: (env: Env) => new RecordingStore(env.RECORDINGS_DIR) },
    { provide: TRANSCRIBER, inject: [ENV], useFactory: (env: Env) => makeTranscriber(env) },
  ],
  exports: [RecordingStore, TRANSCRIBER],
})
export class RecordingsModule {}
