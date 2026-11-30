/**
 * Input clean-up and checks for staff accounts (Admin → Users).
 *
 * PRC license ("Registration No." on the PRC ID) is a 7-digit number, e.g. 0012345.
 * It is stored as the 7 digits only; "Lic. No." is added when it's shown or printed.
 * The PRC ID is valid for 3 years (RA 8981), so an expiry date can be recorded.
 */
import { toPHDate } from './dates';

export const LICENSE_DIGITS = 7;

/** Keeps letters (incl. ñ and accents), spaces, period, apostrophe and hyphen. */
export const cleanNameInput = (v: string): string =>
  v.replace(/[^\p{L}\s.'-]/gu, '').replace(/\s{2,}/g, ' ');

/** Trims, collapses spaces, and fixes ALL-CAPS / all-lowercase names: "jUAN" stays, "juan dela cruz" -> "Juan Dela Cruz". */
export const tidyName = (v: string): string => {
  const t = cleanNameInput(v).trim().replace(/\s+/g, ' ');
  const letters = t.replace(/[^\p{L}]/gu, '');
  if (!letters) return t;
  const allLower = letters === letters.toLowerCase();
  const allUpper = letters === letters.toUpperCase();
  if (!allLower && !allUpper) return t; // already mixed case: respect it (e.g. "McDonald", "dela Cruz")
  return t
    .toLowerCase()
    .replace(/(^|[\s'-])(\p{L})/gu, (_m, sep: string, ch: string) => sep + ch.toUpperCase());
};

/** Digits only, at most 7 (what the license box accepts while typing). */
export const licenseInput = (v: string): string => v.replace(/\D/g, '').slice(0, LICENSE_DIGITS);

export const isValidLicense = (v?: string | null): boolean => new RegExp(`^\\d{${LICENSE_DIGITS}}$`).test(v || '');

/** How a license is shown and printed: "Lic. No. 0012345". Older free-text values are shown as they are. */
export const formatLicense = (v?: string | null): string => {
  const t = (v || '').trim();
  if (!t) return '';
  return /^\d+$/.test(t) ? `Lic. No. ${t}` : t;
};

export const isValidEmail = (v: string): boolean => /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(v.trim());

/** Credentials that can be ticked to build the printed name. */
export const CREDENTIALS = ['RMT', 'MLS(ASCP)', 'ASCPi'] as const;

/** "Ryza R. Alvaran" + [RMT, MLS(ASCP)] -> "Ryza R. Alvaran, RMT, MLS(ASCP)" */
export const printedName = (fullName: string, credentials: string[]): string =>
  [tidyName(fullName), ...credentials].filter(Boolean).join(', ');

/** Credentials found at the end of an existing printed name. */
export const credentialsIn = (printed?: string | null): string[] =>
  CREDENTIALS.filter((c) => (printed || '').split(',').map((s) => s.trim()).includes(c));

/** A strong temporary password: 12 characters with letters and numbers, no look-alikes (0/O, 1/l/I). */
export const generatePassword = (length = 12): string => {
  const letters = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz';
  const digits = '23456789';
  const all = letters + digits;
  const rnd = (n: number) => {
    const a = new Uint32Array(1);
    crypto.getRandomValues(a);
    return a[0] % n;
  };
  for (;;) {
    let s = '';
    for (let i = 0; i < length; i++) s += all[rnd(all.length)];
    if (/[A-Za-z]/.test(s) && /\d/.test(s)) return s;
  }
};

/** Temporary password rule: 8+ characters with at least one letter and one number. */
export const passwordProblem = (v: string): string | null => {
  if (v.length < 8) return 'At least 8 characters';
  if (!/[A-Za-z]/.test(v) || !/\d/.test(v)) return 'Use both letters and numbers';
  return null;
};

/** License expiry: expired, expiring within 30 days, or fine. Null when no date. */
export const licenseExpiryStatus = (expiry?: string | null): 'expired' | 'soon' | 'ok' | null => {
  if (!expiry) return null;
  const today = toPHDate();
  if (expiry < today) return 'expired';
  const soon = new Date(`${today}T00:00:00Z`);
  soon.setUTCDate(soon.getUTCDate() + 30);
  return expiry <= soon.toISOString().slice(0, 10) ? 'soon' : 'ok';
};
