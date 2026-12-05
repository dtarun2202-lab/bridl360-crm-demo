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
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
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
  type: 'callback' | 'site_visit' | 'virtual_visit';
  scheduled_at: Ts;
  status: Generated<'scheduled' | 'done' | 'missed' | 'cancelled'>;
  note: string | null;
  reminder_sent_at: TsNull;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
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
  properties: PropertiesTable;
  lead_sources: LeadSourcesTable;
  integrations: IntegrationsTable;
  leads: LeadsTable;
  lead_identities: LeadIdentitiesTable;
  lead_touches: LeadTouchesTable;
  call_logs: CallLogsTable;
  appointments: AppointmentsTable;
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
