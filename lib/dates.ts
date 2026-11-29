/**
 * Calendar date (YYYY-MM-DD) in Philippine time.
 * `toISOString()` gives the UTC date, which is the PREVIOUS day for anything
 * recorded between 12:00 AM and 7:59 AM in the Philippines.
 */
export const toPHDate = (d: Date = new Date()): string =>
  new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Manila', year: 'numeric', month: '2-digit', day: '2-digit' }).format(d);

/**
 * Age from a birthdate (YYYY-MM-DD), counted in Philippine time.
 * Returns whole years and the extra months (for babies under 1 year), or null
 * when the date is missing, invalid or in the future.
 */
export const ageFromBirthdate = (birthdate?: string | null, onDate: string = toPHDate()): { years: number; months: number } | null => {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(birthdate || '');
  const t = /^(\d{4})-(\d{2})-(\d{2})/.exec(onDate);
  if (!m || !t) return null;
  const [by, bm, bd] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const [ty, tm, td] = [Number(t[1]), Number(t[2]), Number(t[3])];
  if (bm < 1 || bm > 12 || bd < 1 || bd > 31) return null;
  let months = (ty - by) * 12 + (tm - bm) - (td < bd ? 1 : 0);
  if (months < 0) return null;
  return { years: Math.floor(months / 12), months: months % 12 };
};

/** "34" or, for babies, "0 (8 months)". Empty when there's no valid birthdate. */
export const formatAge = (birthdate?: string | null): string => {
  const a = ageFromBirthdate(birthdate);
  if (!a) return '';
  return a.years === 0 ? `0 (${a.months} month${a.months === 1 ? '' : 's'})` : String(a.years);
};
