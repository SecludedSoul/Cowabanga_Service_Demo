/** Asia/Bangkok is UTC+7 with no DST. All business-day maths goes through here. */
const BANGKOK_OFFSET_MS = 7 * 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;

/** UTC instant of 00:00 Asia/Bangkok for the day containing `now`. */
export function bangkokDayStart(now: Date = new Date()): Date {
  const shifted = now.getTime() + BANGKOK_OFFSET_MS;
  const startShifted = Math.floor(shifted / DAY_MS) * DAY_MS;
  return new Date(startShifted - BANGKOK_OFFSET_MS);
}

export function bangkokDayRange(now: Date = new Date()): { start: Date; end: Date } {
  const start = bangkokDayStart(now);
  return { start, end: new Date(start.getTime() + DAY_MS) };
}

// ---- Shift calendar helpers -----------------------------------------------------------
// shifts.shift_date is a Postgres DATE holding the *Bangkok* calendar day, stored as UTC midnight.

/** 'YYYY-MM-DD' of the Bangkok calendar day containing `now`. */
export function bangkokDateString(now: Date = new Date()): string {
  return new Date(now.getTime() + BANGKOK_OFFSET_MS).toISOString().slice(0, 10);
}

/** The value to store in / compare with shifts.shift_date for a 'YYYY-MM-DD' string. */
export function shiftDateValue(dateStr: string): Date {
  return new Date(`${dateStr}T00:00:00.000Z`);
}

/** UTC instant for a Bangkok wall-clock time, e.g. ('2026-12-12','16:00'). */
export function bangkokInstant(dateStr: string, hhmm: string): Date {
  return new Date(`${dateStr}T${hhmm}:00.000+07:00`);
}

export function addDays(dateStr: string, days: number): string {
  return new Date(shiftDateValue(dateStr).getTime() + days * DAY_MS).toISOString().slice(0, 10);
}

/** Monday (Bangkok) of the week containing the given 'YYYY-MM-DD'. */
export function weekStart(dateStr: string): string {
  const dow = shiftDateValue(dateStr).getUTCDay(); // 0=Sun
  return addDays(dateStr, -((dow + 6) % 7));
}

/** Whole days from `now` until `target`, rounded up by Bangkok calendar day (0 = today, 1 = tomorrow). */
export function bangkokDaysUntil(target: Date, now: Date = new Date()): number {
  const a = shiftDateValue(bangkokDateString(target)).getTime();
  const b = shiftDateValue(bangkokDateString(now)).getTime();
  return Math.round((a - b) / DAY_MS);
}
