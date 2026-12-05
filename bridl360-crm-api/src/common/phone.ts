import { parsePhoneNumberFromString } from 'libphonenumber-js/max';

/**
 * Normalises any way a number is written ("98765 43210", "+91-98765-43210",
 * "919876543210", WhatsApp's "919876543210") to E.164 ("+919876543210").
 * Numbers without a country code are read as Indian. Returns null if invalid.
 */
export function normalizePhone(input: string | null | undefined): string | null {
  if (!input) return null;
  let raw = String(input).trim();
  if (!raw) return null;
  const digits = raw.replace(/\D/g, '');
  // WhatsApp ids and some portals send the country code without a plus.
  if (!raw.startsWith('+') && digits.length > 10 && !digits.startsWith('0')) raw = `+${digits}`;
  const parsed = parsePhoneNumberFromString(raw, 'IN');
  if (!parsed || !parsed.isValid()) return null;
  return parsed.number;
}

export function normalizeEmail(input: string | null | undefined): string | null {
  if (!input) return null;
  const e = String(input).trim().toLowerCase();
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e) && e.length <= 254 ? e : null;
}

/** Escapes LIKE/ILIKE wildcards in user input. */
export function escapeLike(s: string): string {
  return s.replace(/[\\%_]/g, (c) => `\\${c}`);
}
