import { hash, verify } from '@node-rs/argon2';

// OWASP-recommended Argon2id settings (19 MiB, 2 passes).
const OPTS = { memoryCost: 19_456, timeCost: 2, parallelism: 1 } as const;

export const hashPassword = (pw: string) => hash(pw, OPTS);

export async function verifyPassword(stored: string, pw: string): Promise<boolean> {
  try {
    return await verify(stored, pw);
  } catch {
    return false;
  }
}

// Used when the email is unknown, so a failed login takes as long either way
// and response time doesn't reveal which emails have accounts.
let dummy: Promise<string> | undefined;
export async function burnPasswordCheck(pw: string) {
  dummy ??= hashPassword('not-a-real-password-placeholder');
  await verifyPassword(await dummy, pw);
}

/** At least 10 characters with a letter and a digit; long passphrases welcome. */
export function passwordProblem(pw: string): string | null {
  if (pw.length < 10) return 'Password must be at least 10 characters.';
  if (pw.length > 200) return 'Password is too long.';
  if (!/[A-Za-z]/.test(pw) || !/\d/.test(pw)) return 'Password must contain a letter and a digit.';
  return null;
}
