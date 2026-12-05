import type { IncomingLead } from '../../leads/pipeline.service.js';

export type NormalizeResult =
  | { kind: 'lead'; lead: Omit<IncomingLead, 'source' | 'integrationId' | 'inboundEventId'> & { source?: string } }
  | { kind: 'ignore'; reason: string };

/**
 * One connector per channel. It turns that channel's raw payload (stored
 * unchanged in inbound_events) into the common lead shape. Adding a new
 * source means adding a connector; the pipeline and the database stay as they are.
 */
export interface Connector {
  /** lead_sources keys this connector handles. */
  readonly sources: readonly string[];
  normalize(payload: unknown, sourceKey: string): Promise<NormalizeResult> | NormalizeResult;
}

/** The payload can never be processed (bad data); retrying won't help. */
export class PermanentError extends Error {}
