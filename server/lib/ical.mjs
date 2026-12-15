// iCal import (Airbnb, Booking.com, Vrbo, any channel manager) and export (so those platforms
// can block dates that were booked directly). Imported ranges are never re-exported (no loops).
import crypto from 'node:crypto';
import { env } from './env.mjs';
import { properties } from './config.mjs';
import { addDays } from './dates.mjs';
import * as store from './store.mjs';

const toDate = (v) => {
  const m = String(v).match(/^(\d{4})(\d{2})(\d{2})/);
  return m ? `${m[1]}-${m[2]}-${m[3]}` : null;
};

export function parseIcal(text) {
  const lines = text.replace(/\r\n?/g, '\n').replace(/\n[ \t]/g, '').split('\n');
  const events = [];
  let ev = null;
  for (const line of lines) {
    if (line === 'BEGIN:VEVENT') { ev = {}; continue; }
    if (line === 'END:VEVENT') {
      if (ev?.from && ev.status !== 'CANCELLED') {
        const to = ev.to && ev.to > ev.from ? ev.to : addDays(ev.from, 1);
        events.push({ from: ev.from, to, uid: ev.uid || null });
      }
      ev = null;
      continue;
    }
    if (!ev) continue;
    const i = line.indexOf(':');
    if (i < 0) continue;
    const name = line.slice(0, i).split(';')[0].toUpperCase();
    const val = line.slice(i + 1).trim();
    if (name === 'DTSTART') ev.from = toDate(val);
    else if (name === 'DTEND') ev.to = toDate(val);
    else if (name === 'UID') ev.uid = val;
    else if (name === 'STATUS') ev.status = val.toUpperCase();
  }
  return events;
}

export function buildIcal(pid, calName) {
  const stamp = new Date().toISOString().replace(/[-:]/g, '').replace(/\.\d+/, '');
  const out = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Renthouse//Direct Booking//EN',
    'CALSCALE:GREGORIAN', `X-WR-CALNAME:${calName}`];
  const push = (id, from, to, summary) => out.push(
    'BEGIN:VEVENT', `UID:${id}@direct-booking`, `DTSTAMP:${stamp}`,
    `DTSTART;VALUE=DATE:${from.replaceAll('-', '')}`, `DTEND;VALUE=DATE:${to.replaceAll('-', '')}`,
    `SUMMARY:${summary}`, 'END:VEVENT');
  store.sweep();
  for (const b of store.listBookings()) {
    if (b.propertyId === pid && (b.status === 'confirmed' || b.status === 'hold')) push(b.id, b.checkIn, b.checkOut, 'Reserved (direct)');
  }
  for (const b of store.listBlocks()) if (b.propertyId === pid) push(b.id, b.from, b.to, 'Blocked');
  out.push('END:VCALENDAR');
  return out.join('\r\n') + '\r\n';
}

export const tokenMatches = (token) => {
  if (!env.icalToken || !token) return false;
  const a = crypto.createHash('sha256').update(token).digest();
  const b = crypto.createHash('sha256').update(env.icalToken).digest();
  return crypto.timingSafeEqual(a, b);
};

async function syncOne({ pid, name, url }) {
  const key = `${pid}/${name}`;
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(15000), headers: { 'User-Agent': 'Renthouse-CalendarSync/1.0' } });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const text = await res.text();
    if (text.length > 2_000_000) throw new Error('Calendar feed too large');
    if (!text.includes('BEGIN:VCALENDAR')) throw new Error('Not an iCal feed');
    store.setExternal(key, { syncedAt: Date.now(), error: null, ranges: parseIcal(text) });
  } catch (err) {
    // Keep the previous ranges: stale data is safer than suddenly freeing blocked dates.
    const prev = store.externalState()[key] || {};
    store.setExternal(key, { ranges: prev.ranges || [], syncedAt: prev.syncedAt || null, error: `${err.message} (${new Date().toISOString()})` });
    console.error(`[ical] sync failed for ${key}: ${err.message}`);
  }
}

// Import feeds come from each property's "icalImports": [{ "name": "airbnb", "url": "…" }].
// A feed may give "url" directly, or "urlEnv": the NAME of an environment variable holding the private link
// (so secret calendar links never go into the public repository).
const feeds = () => properties.flatMap((p) => (p.icalImports || [])
  .map((f) => ({ pid: p.slug, name: f.name, url: f.url || (f.urlEnv && process.env[f.urlEnv]) || '' }))
  .filter((f) => f.name && f.url));

let lastSync = 0;
let inflight = null;
export async function syncAll() {
  if (!feeds().length) return;
  inflight ||= Promise.all(feeds().map(syncOne)).finally(() => { lastSync = Date.now(); inflight = null; });
  await inflight;
}
export async function ensureFresh(maxAgeMs) {
  if (feeds().length && Date.now() - lastSync > maxAgeMs) await syncAll();
}
