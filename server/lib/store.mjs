// JSON-file store. Every mutating function is synchronous (no `await` between the availability
// check and the insert), so inside a single Node process two requests can never both claim the
// same dates. Run ONE instance of the server (see README).
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { env } from './env.mjs';
import { overlaps } from './dates.mjs';

fs.mkdirSync(env.dataDir, { recursive: true });
const FILE = path.join(env.dataDir, 'db.json');

const db = fs.existsSync(FILE) ? JSON.parse(fs.readFileSync(FILE, 'utf8')) : {};
db.bookings ||= [];   // direct bookings, holds and requests
db.blocks ||= [];     // manual blocks by the owner
db.external ||= {};   // iCal imports: { [source]: { syncedAt, error, ranges: [{from,to}] } }

/** Full copy of all bookings, blocks and synced calendars (used for backups). */
export const snapshot = () => JSON.stringify(db, null, 2);

export function save() {
  const tmp = `${FILE}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(db, null, 2));
  fs.renameSync(tmp, FILE);
}

const ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
export function newRef() {
  let s = 'FDV-';
  for (const b of crypto.randomBytes(8)) s += ALPHABET[b % ALPHABET.length];
  return s;
}

/** Releases holds that were never paid. */
export function sweep(now = Date.now()) {
  let changed = false;
  for (const b of db.bookings) {
    if (b.status === 'hold' && b.holdExpiresAt < now) { b.status = 'expired'; changed = true; }
  }
  if (changed) save();
}

/** Records saved before multi-property support belong to the first property. */
export function migrate(defaultPid) {
  let changed = false;
  for (const b of [...db.bookings, ...db.blocks]) if (!b.propertyId) { b.propertyId = defaultPid; changed = true; }
  for (const key of Object.keys(db.external)) {
    if (!key.includes('/')) { db.external[`${defaultPid}/${key}`] = db.external[key]; delete db.external[key]; changed = true; }
  }
  if (changed) save();
}

/** Every date range that cannot be booked for one property. */
export function occupied(pid) {
  sweep();
  const out = [];
  for (const b of db.bookings) {
    if (b.propertyId === pid && (b.status === 'confirmed' || b.status === 'hold')) out.push({ from: b.checkIn, to: b.checkOut, kind: b.status });
  }
  for (const b of db.blocks) if (b.propertyId === pid) out.push({ from: b.from, to: b.to, kind: 'block' });
  for (const [key, src] of Object.entries(db.external)) {
    if (!key.startsWith(`${pid}/`)) continue;
    for (const r of src.ranges || []) out.push({ from: r.from, to: r.to, kind: `ical:${key}` });
  }
  return out;
}

export const isFree = (pid, checkIn, checkOut) => !occupied(pid).some((r) => overlaps(checkIn, checkOut, r.from, r.to));

/** Atomically claims the dates. Returns the booking, or null if the dates are no longer free. */
export function claim(booking) {
  if (!booking.propertyId || !isFree(booking.propertyId, booking.checkIn, booking.checkOut)) return null;
  db.bookings.push(booking);
  save();
  return booking;
}

export const findByRef = (ref) => db.bookings.find((b) => b.ref === ref);
/** Confirmed bookings and active holds that used a discount code (for maxUses). */
export const codeUses = (code) => { sweep(); return db.bookings.filter((b) => b.discountCode === code && (b.status === 'confirmed' || b.status === 'hold')).length; };
export const findBySession = (id) => db.bookings.find((b) => b.stripeSessionId === id);

export function update(booking, patch) {
  Object.assign(booking, patch);
  save();
  return booking;
}

export function addRequest(booking) { db.bookings.push(booking); save(); return booking; }

export function addBlock({ propertyId, from, to, note }) {
  const block = { id: crypto.randomUUID(), propertyId, from, to, note: String(note || '').slice(0, 200) };
  db.blocks.push(block);
  save();
  return block;
}
export function removeBlock(id) {
  const i = db.blocks.findIndex((b) => b.id === id);
  if (i < 0) return false;
  db.blocks.splice(i, 1);
  save();
  return true;
}

// External (iCal) calendars are keyed "<propertyId>/<source name>".
export const setExternal = (key, value) => { db.external[key] = value; save(); };
export const externalState = () => db.external;
export const listBookings = () => db.bookings;
export const listBlocks = () => db.blocks;
