// Date helpers. All stay dates are plain "YYYY-MM-DD" strings in the property's local time.
const DAY = 864e5;
const utc = (s) => Date.parse(`${s}T00:00:00Z`);

export const isISO = (s) =>
  typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s) && new Date(utc(s)).toISOString().slice(0, 10) === s;

export const addDays = (s, n) => new Date(utc(s) + n * DAY).toISOString().slice(0, 10);
export const diffDays = (a, b) => Math.round((utc(b) - utc(a)) / DAY);

export const todayIn = (tz = 'Europe/Rome') =>
  new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());

/** Yields each night of the stay: checkIn (inclusive) .. checkOut (exclusive). */
export function* eachNight(checkIn, checkOut) {
  for (let d = checkIn; d < checkOut; d = addDays(d, 1)) yield d;
}

/** Half-open interval overlap: same-day turnover (out = next in) is allowed. */
export const overlaps = (aFrom, aTo, bFrom, bTo) => aFrom < bTo && aTo > bFrom;

export const formatDate = (s) =>
  new Date(`${s}T12:00:00Z`).toLocaleDateString('en-GB', {
    weekday: 'short', day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC',
  });
