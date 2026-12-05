import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import {
  BadRequestException,
  Body,
  Controller,
  ForbiddenException,
  Get,
  Headers,
  HttpCode,
  Inject,
  NotFoundException,
  Param,
  Patch,
  Post,
  Query,
  Req,
  UnauthorizedException,
} from '@nestjs/common';
import { z } from 'zod';
import { ENV, type Env } from '../config/env.js';
import { KYSELY, type DB } from '../db/db.js';
import { AuditService } from '../common/audit.service.js';
import { RateLimit } from '../common/rate-limit.js';
import { clientInfo, type AuthUser, type RequestWithUser } from '../common/request.js';
import { CurrentUser, Public, Roles } from '../auth/decorators.js';
import { verifyMetaSignature } from './connectors/meta.connectors.js';
import { webhookLeadSchema } from './connectors/webhook.connector.js';
import { websiteFormSchema, type WebsiteForm } from './connectors/website.connector.js';
import { IngestService } from './ingest.service.js';

const sha256 = (s: string) => createHash('sha256').update(s).digest();

function safeEqual(a: string, b: string) {
  const x = sha256(a);
  const y = sha256(b);
  return timingSafeEqual(x, y);
}

const idemHeader = z.string().trim().min(8).max(200).optional();

const webhookBodySchema = z.union([
  webhookLeadSchema,
  z.object({ leads: z.array(webhookLeadSchema).min(1).max(500) }),
]);

/** Public endpoints that channels send leads to. None of them wait for the lead to be created. */
@Controller('ingest')
export class IngestController {
  constructor(
    @Inject(IngestService) private readonly ingest: IngestService,
    @Inject(KYSELY) private readonly db: DB,
    @Inject(ENV) private readonly env: Env,
  ) {}

  /** Enquiry and site-visit forms on the property website. */
  @Public()
  @RateLimit({ limit: 10, windowSec: 60, by: 'ip' })
  @Post('website')
  @HttpCode(202)
  async website(
    @Headers('x-site-key') siteKey: string | undefined,
    @Body({ schema: websiteFormSchema }) form: WebsiteForm,
    @Req() req: RequestWithUser,
  ) {
    if (!siteKey || !safeEqual(siteKey, this.env.WEBSITE_FORM_KEY)) throw new UnauthorizedException('Unknown form.');
    // Bots fill the hidden field. Answer as if it worked so they learn nothing.
    if (form.company_website) return { accepted: true };
    const r = await this.ingest.accept({
      source: form.formType === 'site_visit' ? 'site_visit_form' : 'website',
      payload: form,
      idempotencyKey: form.submissionId,
      idempotencyScope: 'website',
      meta: clientInfo(req),
    });
    return { accepted: true, reference: r.eventId };
  }

  /** Any other app: portals, Zapier/Make, partners. Authenticated with a per-sender API key. */
  @Public()
  @RateLimit({ limit: 600, windowSec: 60, by: 'ip' })
  @Post('webhook')
  @HttpCode(202)
  async webhook(
    @Headers('x-api-key') apiKey: string | undefined,
    @Headers('idempotency-key') idemRaw: string | undefined,
    @Body({ schema: webhookBodySchema }) body: z.infer<typeof webhookBodySchema>,
    @Req() req: RequestWithUser,
  ) {
    if (!apiKey || apiKey.length > 200) throw new UnauthorizedException('Missing API key.');
    const idemParsed = idemHeader.safeParse(idemRaw);
    if (!idemParsed.success) throw new BadRequestException('Idempotency-Key must be 8-200 characters.');
    const idem = idemParsed.data;
    const integration = await this.db
      .selectFrom('integrations')
      .select(['id', 'source_key', 'active'])
      .where('api_key_hash', '=', sha256(apiKey))
      .executeTakeFirst();
    if (!integration?.active) throw new UnauthorizedException('Invalid API key.');

    const leads = 'leads' in body ? body.leads : [body];
    const results = [];
    for (const [i, lead] of leads.entries()) {
      const key = lead.externalId ?? (idem ? `${idem}:${i}` : null);
      const r = await this.ingest.accept({
        source: integration.source_key,
        integrationId: integration.id,
        payload: lead,
        idempotencyKey: key,
        externalId: lead.externalId,
        meta: { ip: req.ip },
      });
      results.push({ externalId: lead.externalId ?? null, reference: r.eventId, duplicate: r.duplicate });
    }
    return { accepted: results.length, results };
  }

  /** Meta's one-time subscription check for the WhatsApp / Instagram / Page webhooks. */
  @Public()
  @Get('meta')
  verifyMeta(@Query('hub.mode') mode: string, @Query('hub.verify_token') token: string, @Query('hub.challenge') challenge: string) {
    if (mode !== 'subscribe' || !this.env.META_VERIFY_TOKEN || !token || !safeEqual(token, this.env.META_VERIFY_TOKEN)) {
      throw new ForbiddenException('Verification failed.');
    }
    if (!/^[\w-]{1,200}$/.test(challenge ?? '')) throw new BadRequestException('Bad challenge.');
    return challenge;
  }

  /**
   * WhatsApp Cloud API, Instagram messages and Facebook/Instagram lead ads all
   * arrive here. The signature is checked against the raw bytes; each message
   * becomes its own event so retries from Meta are recognised per message.
   */
  @Public()
  @RateLimit({ limit: 3_000, windowSec: 60, by: 'ip' })
  @Post('meta')
  @HttpCode(200)
  async meta(@Req() req: RequestWithUser, @Headers('x-hub-signature-256') signature: string | undefined) {
    if (!verifyMetaSignature(req.rawBody, signature, this.env.META_APP_SECRET)) throw new UnauthorizedException('Bad signature.');
    const body = req.body as MetaWebhook;
    let accepted = 0;
    for (const entry of body?.entry ?? []) {
      if (body.object === 'whatsapp_business_account') {
        for (const change of entry.changes ?? []) {
          if (change.field !== 'messages') continue;
          const v = change.value ?? {};
          for (const message of v.messages ?? []) {
            const contact = v.contacts?.find((c) => c.wa_id === message.from);
            await this.ingest.accept({ source: 'whatsapp', payload: { phoneNumberId: v.metadata?.phone_number_id, contact, message }, idempotencyKey: message.id, externalId: message.id });
            accepted++;
          }
        }
      } else if (body.object === 'instagram') {
        for (const m of entry.messaging ?? []) {
          if (!m.message || m.message.is_echo) continue; // our own replies
          await this.ingest.accept({ source: 'instagram', payload: { senderId: m.sender?.id, recipientId: m.recipient?.id, timestamp: m.timestamp, message: m.message }, idempotencyKey: m.message.mid, externalId: m.message.mid });
          accepted++;
        }
      }
      if (body.object === 'page' || body.object === 'instagram') {
        for (const change of entry.changes ?? []) {
          if (change.field !== 'leadgen' || !change.value?.leadgen_id) continue;
          const v = change.value;
          await this.ingest.accept({
            source: 'meta_lead_ads',
            payload: { leadgenId: String(v.leadgen_id), pageId: v.page_id && String(v.page_id), formId: v.form_id && String(v.form_id), adId: v.ad_id && String(v.ad_id), createdTime: v.created_time },
            idempotencyKey: String(v.leadgen_id),
            externalId: String(v.leadgen_id),
          });
          accepted++;
        }
      }
    }
    return { received: accepted };
  }
}

interface MetaWebhook {
  object?: string;
  entry?: {
    changes?: {
      field?: string;
      value?: {
        metadata?: { phone_number_id?: string };
        contacts?: { wa_id: string; profile?: { name?: string } }[];
        messages?: { id: string; from: string; [k: string]: unknown }[];
        leadgen_id?: string | number;
        page_id?: string | number;
        form_id?: string | number;
        ad_id?: string | number;
        created_time?: number;
      };
    }[];
    messaging?: {
      sender?: { id: string };
      recipient?: { id: string };
      timestamp?: number;
      message?: { mid: string; text?: string; is_echo?: boolean };
    }[];
  }[];
}

// ---------------------------------------------------------------- admin: API keys and monitoring

const createIntegrationSchema = z.strictObject({
  sourceKey: z.string().regex(/^[a-z0-9_]{2,40}$/),
  name: z.string().trim().min(1).max(120),
});

const eventsQuerySchema = z.object({
  status: z.enum(['received', 'processed', 'duplicate', 'ignored', 'failed']).optional(),
  source: z.string().regex(/^[a-z0-9_]{2,40}$/).optional(),
  limit: z.coerce.number().int().min(1).max(200).default(50),
});

const reprocessSchema = z.strictObject({
  source: z.string().regex(/^[a-z0-9_]{2,40}$/).optional(),
  sinceHours: z.number().int().min(1).max(24 * 30).default(72),
});

@Controller('integrations')
@Roles('admin')
export class IntegrationsController {
  constructor(
    @Inject(KYSELY) private readonly db: DB,
    @Inject(IngestService) private readonly ingest: IngestService,
    @Inject(AuditService) private readonly audit: AuditService,
  ) {}

  @Get()
  list() {
    return this.db
      .selectFrom('integrations')
      .select(['id', 'source_key', 'name', 'api_key_prefix', 'active', 'last_event_at', 'created_at'])
      .orderBy('created_at', 'desc')
      .execute();
  }

  @Get('sources')
  sources() {
    return this.db.selectFrom('lead_sources').selectAll().orderBy('channel').orderBy('name').execute();
  }

  /** Creates a key for one sender. The key is shown once and only its hash is kept. */
  @Post()
  async create(@Body({ schema: createIntegrationSchema }) b: z.infer<typeof createIntegrationSchema>, @CurrentUser() me: AuthUser, @Req() req: RequestWithUser) {
    const source = await this.db.selectFrom('lead_sources').select('key').where('key', '=', b.sourceKey).executeTakeFirst();
    if (!source) throw new NotFoundException(`Unknown source "${b.sourceKey}".`);
    const apiKey = `b360_${randomBytes(24).toString('base64url')}`;
    const row = await this.db
      .insertInto('integrations')
      .values({ source_key: b.sourceKey, name: b.name, api_key_hash: sha256(apiKey), api_key_prefix: apiKey.slice(0, 10), created_by: me.id })
      .returning(['id', 'source_key', 'name', 'api_key_prefix', 'active', 'created_at'])
      .executeTakeFirstOrThrow();
    await this.audit.log({ actorId: me.id, action: 'integration.create', entity: 'integration', entityId: row.id, ...clientInfo(req), data: { source: b.sourceKey } });
    return { ...row, apiKey, note: 'Store this key now. It cannot be shown again.' };
  }

  @Patch(':id')
  async setActive(@Param('id', { schema: z.uuid() }) id: string, @Body({ schema: z.strictObject({ active: z.boolean() }) }) b: { active: boolean }, @CurrentUser() me: AuthUser) {
    const row = await this.db.updateTable('integrations').set({ active: b.active }).where('id', '=', id).returning(['id', 'active']).executeTakeFirst();
    if (!row) throw new NotFoundException('Integration not found.');
    await this.audit.log({ actorId: me.id, action: b.active ? 'integration.enable' : 'integration.disable', entity: 'integration', entityId: id });
    return row;
  }

  /** Recent inbound events, to see what each channel is sending and what failed. */
  @Get('events')
  events(@Query({ schema: eventsQuerySchema }) q: z.infer<typeof eventsQuerySchema>) {
    let query = this.db
      .selectFrom('inbound_events')
      .select(['id', 'source_key', 'integration_id', 'external_id', 'status', 'attempts', 'error', 'lead_id', 'received_at', 'processed_at'])
      .where('received_at', '>', new Date(Date.now() - 30 * 86_400_000));
    if (q.status) query = query.where('status', '=', q.status);
    if (q.source) query = query.where('source_key', '=', q.source);
    return query.orderBy('received_at', 'desc').limit(q.limit).execute();
  }

  /** Sends failed events through the pipeline again (after fixing config, e.g. a missing token). */
  @Post('events/reprocess')
  async reprocess(@Body({ schema: reprocessSchema }) b: z.infer<typeof reprocessSchema>, @CurrentUser() me: AuthUser) {
    let q = this.db
      .updateTable('inbound_events')
      .set({ status: 'received', error: null })
      .where('status', '=', 'failed')
      .where('received_at', '>', new Date(Date.now() - b.sinceHours * 3_600_000));
    if (b.source) q = q.where('source_key', '=', b.source);
    const rows = await q.returning(['id', 'received_at']).execute();
    for (const r of rows) {
      const old = await this.ingest.queue.getJob(`ev-${r.id}`);
      if (old) await old.remove().catch(() => undefined);
      await this.ingest.enqueue(r.id, r.received_at);
    }
    await this.audit.log({ actorId: me.id, action: 'ingest.reprocess', data: { count: rows.length, source: b.source } });
    return { requeued: rows.length };
  }
}
