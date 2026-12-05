import { z } from 'zod';
import { CALL_OUTCOMES, LEAD_STATUSES, PROPERTY_TYPES } from '../db/schema.js';

/** "new,followup" -> ['new', 'followup'], each checked against the allowed values. */
const csv = <T extends readonly [string, ...string[]]>(values: T) =>
  z
    .string()
    .max(300)
    .transform((s) => s.split(',').map((x) => x.trim()).filter(Boolean))
    .pipe(z.array(z.enum(values)).min(1).max(values.length));

const sourceKey = z.string().regex(/^[a-z0-9_]{2,40}$/);

export const LEAD_SORTS = ['newest', 'oldest', 'updated', 'score', 'next_action'] as const;

export const listLeadsSchema = z.object({
  status: csv(LEAD_STATUSES).optional(),
  assignedTo: z.union([z.uuid(), z.enum(['me', 'unassigned'])]).optional(),
  propertyId: z.uuid().optional(),
  propertyType: z.enum(PROPERTY_TYPES).optional(),
  source: z.string().max(300).transform((s) => s.split(',').map((x) => x.trim()).filter(Boolean)).pipe(z.array(sourceKey).min(1).max(20)).optional(),
  location: z.string().trim().min(1).max(120).optional(),
  q: z.string().trim().min(2).max(100).optional(),
  createdFrom: z.coerce.date().optional(),
  createdTo: z.coerce.date().optional(),
  budgetMin: z.coerce.number().int().nonnegative().optional(),
  budgetMax: z.coerce.number().int().nonnegative().optional(),
  scoreMin: z.coerce.number().int().min(0).max(100).optional(),
  dueBefore: z.coerce.date().optional(),
  isNew: z.enum(['true', 'false']).transform((v) => v === 'true').optional(),
  sort: z.enum(LEAD_SORTS).default('newest'),
  limit: z.coerce.number().int().min(1).max(200).default(50),
  cursor: z.string().max(200).optional(),
});
export type ListLeadsQuery = z.infer<typeof listLeadsSchema>;

export const createLeadSchema = z.strictObject({
  name: z.string().trim().min(1).max(160),
  phone: z.string().trim().max(30).optional(),
  email: z.email().max(254).optional(),
  propertyId: z.uuid().optional(),
  propertyType: z.enum(PROPERTY_TYPES).optional(),
  location: z.string().trim().max(120).optional(),
  budget: z.number().int().nonnegative().max(1e12).optional(),
  source: sourceKey.default('manual'),
  note: z.string().trim().max(2000).optional(),
  assignedTo: z.uuid().optional(),
}).refine((b) => b.phone || b.email, { message: 'A phone number or email is required.', path: ['phone'] });
export type CreateLeadBody = z.infer<typeof createLeadSchema>;

export const updateLeadSchema = z.strictObject({
  name: z.string().trim().min(1).max(160).optional(),
  phone: z.string().trim().max(30).optional(),
  email: z.email().max(254).nullable().optional(),
  status: z.enum(LEAD_STATUSES).optional(),
  assignedTo: z.uuid().nullable().optional(),
  propertyId: z.uuid().nullable().optional(),
  propertyType: z.enum(PROPERTY_TYPES).nullable().optional(),
  location: z.string().trim().max(120).nullable().optional(),
  budget: z.number().int().nonnegative().max(1e12).nullable().optional(),
  nextActionAt: z.coerce.date().nullable().optional(),
  dealValue: z.number().int().nonnegative().max(1e12).nullable().optional(),
  lostReason: z.string().trim().max(300).nullable().optional(),
});
export type UpdateLeadBody = z.infer<typeof updateLeadSchema>;

export const noteSchema = z.strictObject({ body: z.string().trim().min(1).max(2000) });

export const callSchema = z.strictObject({
  outcome: z.enum(CALL_OUTCOMES),
  notes: z.string().trim().max(2000).optional(),
  durationSec: z.number().int().min(0).max(86_400).optional(),
  provider: z.enum(['device', 'cloud']).default('device'),
});
export type CallBody = z.infer<typeof callSchema>;
