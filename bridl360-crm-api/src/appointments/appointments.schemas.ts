import { z } from 'zod';
import { APPOINTMENT_STATUSES, APPOINTMENT_TYPES } from '../db/schema.js';

const id = z.number().int().positive().max(Number.MAX_SAFE_INTEGER);
const note = z.string().trim().max(1000);

export const createAppointmentSchema = z.strictObject({
  leadId: id,
  type: z.enum(APPOINTMENT_TYPES),
  scheduledAt: z.coerce.date(),
  /** Managers only: who does the visit. Defaults to the lead's salesperson. */
  userId: z.uuid().optional(),
  note: note.optional(),
});
export type CreateAppointmentBody = z.infer<typeof createAppointmentSchema>;

export const updateAppointmentSchema = z
  .strictObject({
    scheduledAt: z.coerce.date().optional(),
    userId: z.uuid().optional(),
    status: z.enum(APPOINTMENT_STATUSES).optional(),
    type: z.enum(APPOINTMENT_TYPES).optional(),
    note: note.nullable().optional(),
  })
  .refine((b) => Object.keys(b).length > 0, { message: 'Nothing to change.' });
export type UpdateAppointmentBody = z.infer<typeof updateAppointmentSchema>;

export const listAppointmentsSchema = z.object({
  from: z.coerce.date(),
  to: z.coerce.date(),
  /** `me`, a user id, or left out for everyone (managers; sales always get their own). */
  userId: z.union([z.uuid(), z.literal('me')]).optional(),
  status: z
    .string()
    .max(100)
    .transform((s) => s.split(',').map((x) => x.trim()).filter(Boolean))
    .pipe(z.array(z.enum(APPOINTMENT_STATUSES)).min(1).max(4))
    .optional(),
});
export type ListAppointmentsQuery = z.infer<typeof listAppointmentsSchema>;
