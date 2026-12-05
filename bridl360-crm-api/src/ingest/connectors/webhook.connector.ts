import { z } from 'zod';
import { PROPERTY_TYPES } from '../../db/schema.js';
import type { Connector, NormalizeResult } from './types.js';

/**
 * Generic format for any other app: property portals (99acres, MagicBricks,
 * Housing.com), Google Ads lead forms via Zapier/Make, a partner's system, a
 * future mobile app. Each sender gets its own API key, tied to its source.
 */
export const webhookLeadSchema = z.object({
  externalId: z.string().trim().min(1).max(200).optional(),
  name: z.string().trim().min(1).max(160).optional(),
  phone: z.string().trim().max(30).optional(),
  email: z.email().max(254).optional(),
  propertyCode: z.string().trim().max(30).optional(),
  propertyType: z.enum(PROPERTY_TYPES).optional(),
  location: z.string().trim().max(120).optional(),
  budget: z.number().int().nonnegative().max(1e12).optional(),
  message: z.string().trim().max(4000).optional(),
  consent: z.boolean().optional(),
  occurredAt: z.coerce.date().optional(),
  /** Anything else the sender wants kept with the enquiry. */
  data: z.record(z.string().max(60), z.unknown()).optional(),
});
export type WebhookLead = z.infer<typeof webhookLeadSchema>;

export class WebhookConnector implements Connector {
  readonly sources = ['webhook', '99acres', 'magicbricks', 'housing', 'google_ads', 'csv_import', 'walk_in', 'facebook'] as const;

  normalize(payload: unknown, sourceKey: string): NormalizeResult {
    const l = webhookLeadSchema.parse(payload);
    if (!l.phone && !l.email && !l.externalId) return { kind: 'ignore', reason: 'no phone, email or externalId' };
    return {
      kind: 'lead',
      lead: {
        name: l.name,
        phone: l.phone,
        email: l.email,
        identities: l.externalId ? [{ kind: 'external', value: `${sourceKey}:${l.externalId}` }] : [],
        propertyCode: l.propertyCode,
        propertyType: l.propertyType,
        location: l.location,
        budget: l.budget,
        message: l.message,
        consent: l.consent,
        occurredAt: l.occurredAt,
        meta: { externalId: l.externalId, data: l.data },
      },
    };
  }
}
