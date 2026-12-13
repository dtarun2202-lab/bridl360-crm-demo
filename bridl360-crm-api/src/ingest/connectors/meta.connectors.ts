import { createHmac, timingSafeEqual } from 'node:crypto';
import { z } from 'zod';
import type { Connector, NormalizeResult } from './types.js';
import { PermanentError } from './types.js';

/** Meta signs every webhook with the app secret (X-Hub-Signature-256). */
export function verifyMetaSignature(rawBody: Buffer | undefined, header: unknown, appSecret: string | undefined): boolean {
  if (!rawBody || !appSecret || typeof header !== 'string' || !header.startsWith('sha256=')) return false;
  const expected = createHmac('sha256', appSecret).update(rawBody).digest();
  const given = Buffer.from(header.slice(7), 'hex');
  return given.length === expected.length && timingSafeEqual(given, expected);
}

// ---------------------------------------------------------------- WhatsApp Cloud API

/** One inbound WhatsApp message, split out of Meta's batched webhook. */
export const whatsappEventSchema = z.object({
  phoneNumberId: z.string().optional(),
  contact: z.object({ wa_id: z.string(), profile: z.object({ name: z.string().optional() }).optional() }).optional(),
  message: z.object({
    id: z.string(),
    from: z.string(),
    timestamp: z.string().optional(),
    type: z.string(),
    text: z.object({ body: z.string() }).optional(),
    button: z.object({ text: z.string() }).optional(),
    interactive: z.unknown().optional(),
    referral: z.record(z.string(), z.unknown()).optional(), // click-to-WhatsApp ads
  }),
});

export class WhatsAppConnector implements Connector {
  readonly sources = ['whatsapp'] as const;

  normalize(payload: unknown): NormalizeResult {
    const e = whatsappEventSchema.parse(payload);
    const waId = e.message.from;
    const text = e.message.text?.body ?? e.message.button?.text ?? `[${e.message.type} message]`;
    const ts = e.message.timestamp ? new Date(Number(e.message.timestamp) * 1000) : undefined;
    return {
      kind: 'lead',
      lead: {
        name: e.contact?.profile?.name,
        phone: waId,
        identities: [{ kind: 'whatsapp', value: waId }],
        message: text,
        // Writing to the business first counts as opting in to replies on WhatsApp.
        consent: true,
        occurredAt: ts && !Number.isNaN(ts.getTime()) ? ts : undefined,
        meta: { messageId: e.message.id, type: e.message.type, phoneNumberId: e.phoneNumberId, adReferral: e.message.referral },
      },
    };
  }
}

// ---------------------------------------------------------------- Instagram messages

export const instagramEventSchema = z.object({
  senderId: z.string(),
  recipientId: z.string().optional(),
  timestamp: z.number().optional(),
  message: z.object({ mid: z.string(), text: z.string().optional(), attachments: z.array(z.unknown()).optional() }),
});

export class InstagramConnector implements Connector {
  readonly sources = ['instagram'] as const;

  normalize(payload: unknown): NormalizeResult {
    const e = instagramEventSchema.parse(payload);
    return {
      kind: 'lead',
      lead: {
        // Instagram shares no phone number; the sales team adds it once they have it.
        identities: [{ kind: 'instagram', value: e.senderId }],
        message: e.message.text ?? '[attachment]',
        occurredAt: e.timestamp ? new Date(e.timestamp) : undefined,
        meta: { messageId: e.message.mid },
      },
    };
  }
}

// ---------------------------------------------------------------- Facebook / Instagram lead ads

export const leadgenEventSchema = z.object({
  leadgenId: z.string(),
  pageId: z.string().optional(),
  formId: z.string().optional(),
  adId: z.string().optional(),
  createdTime: z.number().optional(),
});

interface GraphLead {
  created_time?: string;
  platform?: string;
  field_data?: { name: string; values: string[] }[];
}

/** Fetches the form answers for a lead-ad submission (the webhook only carries its id). */
export class MetaGraphClient {
  constructor(
    private readonly token: string | undefined,
    private readonly version: string,
    private readonly fetchImpl: typeof fetch = fetch,
  ) {}

  get configured() {
    return !!this.token;
  }

  async fetchLead(leadgenId: string): Promise<GraphLead> {
    if (!/^\d{1,30}$/.test(leadgenId)) throw new PermanentError('invalid leadgen id');
    const url = `https://graph.facebook.com/${this.version}/${leadgenId}?fields=created_time,field_data,platform,form_id,ad_id`;
    const res = await this.fetchImpl(url, {
      headers: { Authorization: `Bearer ${this.token}` },
      signal: AbortSignal.timeout(10_000),
    });
    if (res.status === 400 || res.status === 404) throw new PermanentError(`Graph API ${res.status}`);
    if (!res.ok) throw new Error(`Graph API ${res.status}`); // retried
    return (await res.json()) as GraphLead;
  }
}

export class MetaLeadAdsConnector implements Connector {
  readonly sources = ['meta_lead_ads'] as const;
  constructor(private readonly graph: MetaGraphClient) {}

  async normalize(payload: unknown): Promise<NormalizeResult> {
    const e = leadgenEventSchema.parse(payload);
    if (!this.graph.configured) {
      // Kept as failed (not dropped) so it can be reprocessed once the token is set.
      throw new PermanentError('META_PAGE_TOKEN is not configured; cannot fetch lead-ad answers');
    }
    const lead = await this.graph.fetchLead(e.leadgenId);
    const field = (...names: string[]) =>
      lead.field_data?.find((f) => names.includes(f.name.toLowerCase()))?.values?.[0]?.trim() || undefined;
    const name = field('full_name', 'name') ?? ([field('first_name'), field('last_name')].filter(Boolean).join(' ') || undefined);
    const answers = Object.fromEntries((lead.field_data ?? []).map((f) => [f.name, f.values.join(', ')]));
    return {
      kind: 'lead',
      lead: {
        name,
        phone: field('phone_number', 'phone'),
        email: field('email'),
        location: field('city', 'location', 'preferred_location'),
        identities: [{ kind: 'facebook', value: `leadgen:${e.leadgenId}` }],
        consent: true, // lead-ad forms carry Meta's own consent screen
        occurredAt: lead.created_time ? new Date(lead.created_time) : undefined,
        message: answers.message ?? answers.comments,
        meta: { platform: lead.platform, formId: e.formId, adId: e.adId, pageId: e.pageId, answers },
      },
    };
  }
}
