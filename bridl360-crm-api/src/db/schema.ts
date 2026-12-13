import type { ColumnType, Generated, Insertable, Selectable } from 'kysely';

/** bigint columns are parsed to number (see db.ts); ids and rupee amounts stay well below 2^53. */
type Ts = ColumnType<Date, Date | string | undefined, Date | string>;
type TsNull = ColumnType<Date | null, Date | string | null | undefined, Date | string | null>;
type Json = ColumnType<unknown, string | undefined, string>;
type Id = Generated<number>;

export const LEAD_STATUSES = ['new', 'contacted', 'followup', 'appointment', 'won', 'lost', 'postponed'] as const;
export const CALL_OUTCOMES = ['not_picked', 'interested', 'call_later', 'not_interested', 'busy', 'wrong_number'] as const;
export const PROPERTY_TYPES = ['apartment', 'villa', 'plot', 'commercial', 'independent_house'] as const;
export const USER_ROLES = ['admin', 'manager', 'sales'] as const;
export const IDENTITY_KINDS = ['phone', 'email', 'whatsapp', 'instagram', 'facebook', 'external'] as const;

export type LeadStatus = (typeof LEAD_STATUSES)[number];
export type CallOutcome = (typeof CALL_OUTCOMES)[number];
export type PropertyType = (typeof PROPERTY_TYPES)[number];
export type UserRole = (typeof USER_ROLES)[number];
export type IdentityKind = (typeof IDENTITY_KINDS)[number];
export const APPOINTMENT_TYPES = ['callback', 'site_visit', 'virtual_visit'] as const;
export const APPOINTMENT_STATUSES = ['scheduled', 'done', 'missed', 'cancelled'] as const;
export type AppointmentType = (typeof APPOINTMENT_TYPES)[number];
export type AppointmentStatus = (typeof APPOINTMENT_STATUSES)[number];
export const NOTIFICATION_KINDS = [
  'appointment_soon', 'appointment_overdue', 'appointment_booked', 'appointment_moved',
  'appointment_cancelled', 'lead_assigned', 'followup_due', 'signup_request',
] as const;
export type NotificationKind = (typeof NOTIFICATION_KINDS)[number];
export const TRANSCRIPT_STATUSES = ['off', 'pending', 'working', 'done', 'failed'] as const;
export type TranscriptStatus = (typeof TRANSCRIPT_STATUSES)[number];
/** One line of a transcript; times are seconds from the start of the recording. */
export interface TranscriptSegment { start: number; end: number; text: string }
export type InboundStatus = 'received' | 'processed' | 'duplicate' | 'ignored' | 'failed';

export interface UsersTable {
  id: Generated<string>;
  name: string;
  email: string;
  phone: string | null;
  password_hash: string;
  role: UserRole;
  active: Generated<boolean>;
  receives_leads: Generated<boolean>;
  last_login_at: TsNull;
  /** When the person last chose their own password; null while an invitation is pending. */
  password_set_at: TsNull;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

export const RESET_PURPOSES = ['reset', 'invite'] as const;
export type ResetPurpose = (typeof RESET_PURPOSES)[number];

export interface PasswordResetsTable {
  id: Generated<string>;
  user_id: string;
  token_hash: Buffer;
  purpose: ResetPurpose;
  expires_at: Ts;
  used_at: TsNull;
  created_by: string | null;
  created_at: Generated<Date>;
}

/** A salesperson's request to join, waiting for the code an admin received. */
export interface SignupRequestsTable {
  id: Generated<string>;
  name: string;
  email: string;
  phone: string;
  password_hash: string;
  code: string;
  attempts: Generated<number>;
  expires_at: Ts;
  created_at: Generated<Date>;
}

export interface RefreshTokensTable {
  id: Generated<string>;
  user_id: string;
  family_id: string;
  token_hash: Buffer;
  expires_at: Ts;
  revoked_at: TsNull;
  replaced_by: string | null;
  ip: string | null;
  user_agent: string | null;
  created_at: Generated<Date>;
}

export interface PropertiesTable {
  id: Generated<string>;
  code: string;
  title: string;
  location: string;
  city: Generated<string>;
  type: PropertyType;
  bhk: string | null;
  price: number;
  area_sqft: number | null;
  possession: string | null;
  status: Generated<'available' | 'upcoming' | 'sold_out'>;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

export interface LeadSourcesTable {
  key: string;
  name: string;
  channel: string;
  created_at: Generated<Date>;
}

export interface IntegrationsTable {
  id: Generated<string>;
  source_key: string;
  name: string;
  api_key_hash: Buffer;
  api_key_prefix: string;
  active: Generated<boolean>;
  last_event_at: TsNull;
  created_by: string | null;
  created_at: Generated<Date>;
}

export interface LeadsTable {
  id: Id;
  name: string;
  phone: string | null;
  email: string | null;
  status: Generated<LeadStatus>;
  last_outcome: CallOutcome | null;
  property_id: string | null;
  property_type: PropertyType | null;
  location: string | null;
  budget: number | null;
  first_source: string;
  last_source: string;
  touch_count: Generated<number>;
  assigned_to: string | null;
  score: Generated<number>;
  next_action_at: TsNull;
  first_contacted_at: TsNull;
  last_contacted_at: TsNull;
  consent_at: TsNull;
  deal_value: number | null;
  lost_reason: string | null;
  closed_at: TsNull;
  is_new: Generated<boolean>;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
  deleted_at: TsNull;
}

export interface LeadIdentitiesTable {
  kind: IdentityKind;
  value: string;
  lead_id: number;
  created_at: Generated<Date>;
}

export interface LeadTouchesTable {
  id: Id;
  lead_id: number;
  source_key: string;
  integration_id: string | null;
  inbound_event_id: number | null;
  property_id: string | null;
  message: string | null;
  meta: Json;
  created_at: Generated<Date>;
}

export interface CallRecordingsTable {
  call_id: number;
  lead_id: number;
  storage_key: string;
  mime: string;
  size_bytes: number;
  file_name: string | null;
  duration_sec: number | null;
  uploaded_by: string | null;
  uploaded_at: Generated<Date>;
  transcript_status: Generated<TranscriptStatus>;
  transcript_text: string | null;
  transcript_segments: ColumnType<TranscriptSegment[] | null, string | null | undefined, string | null>;
  transcript_language: string | null;
  transcript_error: string | null;
  transcript_attempts: Generated<number>;
  transcript_claimed_at: TsNull;
  transcribed_at: TsNull;
}

export interface CallLogsTable {
  id: Id;
  lead_id: number;
  user_id: string | null;
  outcome: CallOutcome;
  notes: string | null;
  duration_sec: number | null;
  provider: Generated<'device' | 'cloud'>;
  provider_call_id: string | null;
  recording_key: string | null;
  created_at: Generated<Date>;
}

export interface AppointmentsTable {
  id: Id;
  lead_id: number;
  user_id: string | null;
  type: AppointmentType;
  scheduled_at: Ts;
  status: Generated<AppointmentStatus>;
  note: string | null;
  reminder_sent_at: TsNull;
  created_by: string | null;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

export interface NotificationsTable {
  id: Id;
  user_id: string;
  kind: NotificationKind;
  lead_id: number | null;
  appointment_id: number | null;
  title: string;
  body: string | null;
  dedupe_key: string;
  created_at: Generated<Date>;
  read_at: TsNull;
}

export interface NotesTable {
  id: Id;
  lead_id: number;
  user_id: string | null;
  body: string;
  created_at: Generated<Date>;
}

export interface InboundEventsTable {
  id: Id;
  source_key: string;
  integration_id: string | null;
  external_id: string | null;
  status: Generated<InboundStatus>;
  payload: Json;
  meta: Json;
  attempts: Generated<number>;
  error: string | null;
  lead_id: number | null;
  received_at: Generated<Date>;
  processed_at: TsNull;
}

export interface InboundDedupeTable {
  source_key: string;
  idem_key: string;
  event_id: number;
  created_at: Generated<Date>;
}

export interface ActivitiesTable {
  id: Id;
  lead_id: number;
  actor_id: string | null;
  type: string;
  data: Json;
  created_at: Generated<Date>;
}

export interface AuditLogTable {
  id: Id;
  actor_id: string | null;
  action: string;
  entity: string | null;
  entity_id: string | null;
  ip: string | null;
  user_agent: string | null;
  data: Json;
  created_at: Generated<Date>;
}


export interface Database {
  users: UsersTable;
  refresh_tokens: RefreshTokensTable;
  password_resets: PasswordResetsTable;
  signup_requests: SignupRequestsTable;
  properties: PropertiesTable;
  lead_sources: LeadSourcesTable;
  integrations: IntegrationsTable;
  leads: LeadsTable;
  lead_identities: LeadIdentitiesTable;
  lead_touches: LeadTouchesTable;
  call_logs: CallLogsTable;
  call_recordings: CallRecordingsTable;
  appointments: AppointmentsTable;
  notifications: NotificationsTable;
  notes: NotesTable;
  inbound_events: InboundEventsTable;
  inbound_dedupe: InboundDedupeTable;
  activities: ActivitiesTable;
  audit_log: AuditLogTable;
}

export type User = Selectable<UsersTable>;
export type Lead = Selectable<LeadsTable>;
export type NewLead = Insertable<LeadsTable>;
export type Property = Selectable<PropertiesTable>;
