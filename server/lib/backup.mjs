// Daily backup: emails a full copy of all bookings to the owner, so nothing is lost
// even if the hosting provider has a problem. Restore by putting the file back as data/db.json.
import fs from 'node:fs';
import path from 'node:path';
import { env, mailReady } from './env.mjs';
import { ownerEmail } from './config.mjs';
import { sendMail } from './mail.mjs';
import * as store from './store.mjs';

const MARK = path.join(env.dataDir, 'last-backup.txt');
const DAY = 24 * 3600 * 1000;

export async function backupIfDue(now = Date.now()) {
  if (!mailReady() || !ownerEmail()) return false;
  const last = Number(fs.existsSync(MARK) ? fs.readFileSync(MARK, 'utf8') : 0) || 0;
  if (now - last < DAY) return false;
  const date = new Date(now).toISOString().slice(0, 10);
  const json = store.snapshot();
  const res = await sendMail({
    to: ownerEmail(),
    subject: `Renthouse website backup ${date}`,
    text: 'Attached is the daily backup of all website bookings.\n\nKeep this email. To restore, upload the attached file to the server as data/db.json (or ask your developer).',
    attachments: [{ filename: `renthouse-bookings-${date}.json`, content: Buffer.from(json).toString('base64') }],
  });
  if (res.delivered) fs.writeFileSync(MARK, String(now));
  return res.delivered;
}

/** Checks every hour; sends at most one backup per 24 hours (also right after a restart if one is due). */
export function startBackups() {
  const run = () => backupIfDue().catch((e) => console.error(`[backup] ${e.message}`));
  setTimeout(run, 60_000).unref();
  setInterval(run, 3600_000).unref();
}
