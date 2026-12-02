/**
 * The one way a patient's name is written in records and on screen:
 * "First Middle Last" (the middle name is left out only when there is none).
 * Older records may say "First Last"; match those with nameMatchesPatient()
 * in lib/database.ts, which accepts the name with or without the middle name.
 */
export const patientFullName = (
  p?: { first_name?: string | null; middle_name?: string | null; last_name?: string | null } | null,
): string =>
  [p?.first_name, p?.middle_name, p?.last_name]
    .map((v) => (v ?? '').trim())
    .filter(Boolean)
    .join(' ')
    .replace(/\s+/g, ' ');
