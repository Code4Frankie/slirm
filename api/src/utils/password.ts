import crypto from 'crypto';

export const MIN_PASSWORD_LENGTH = 10;
const COMMON = new Set(['password123', 'password1234', '1234567890', 'qwerty12345', 'changeme123', 'welcome123', 'slirms12345', 'letmein1234']);

/** Returns why a password is unacceptable, or null if it is fine. */
export function passwordProblem(pw: string): string | null {
  if (pw.length < MIN_PASSWORD_LENGTH) return `Use at least ${MIN_PASSWORD_LENGTH} characters.`;
  if (pw.length > 128) return 'Use at most 128 characters.';
  if (!/[A-Za-z]/.test(pw) || !/\d/.test(pw)) return 'Use both letters and numbers.';
  if (COMMON.has(pw.toLowerCase().replace(/[^a-z0-9]/g, ''))) return 'That password is too common.';
  return null;
}

// no 0/O, 1/l/I: easy to read out or type from a message
const ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZabcdefghjkmnpqrstuvwxyz23456789';

/** A random temporary password (12 characters) that always satisfies the policy. */
export function generateTempPassword(): string {
  for (;;) {
    const pw = Array.from({ length: 12 }, () => ALPHABET[crypto.randomInt(ALPHABET.length)]).join('');
    if (/[a-z]/.test(pw) && /[A-Z]/.test(pw) && /\d/.test(pw)) return pw;
  }
}
