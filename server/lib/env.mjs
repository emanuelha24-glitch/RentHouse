// Environment + paths. Zero dependencies: a tiny .env loader is included.
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');

const dotenv = path.join(ROOT, '.env');
if (fs.existsSync(dotenv)) {
  for (const line of fs.readFileSync(dotenv, 'utf8').split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/);
    if (m && !(m[1] in process.env)) process.env[m[1]] = m[2].replace(/^(["'])(.*)\1$/, '$2');
  }
}

const e = process.env;

// Bookings are stored OUTSIDE the app folder when possible, so re-uploads and updates never erase them.
// Uses the first folder that can actually be written to.
function pickDataDir() {
  let home = '';
  try { home = os.homedir(); } catch { /* no home folder */ }
  const expand = (p) => (home ? p.replace(/^~(?=$|[\\/])/, home) : p);
  const candidates = [
    e.DATA_DIR && expand(e.DATA_DIR),
    home && path.join(home, 'renthouse-data'),
    path.join(ROOT, '..', 'renthouse-data'),
    path.join(ROOT, 'data'),
  ].filter(Boolean).map((p) => path.resolve(p));
  for (const dir of candidates) {
    try {
      fs.mkdirSync(dir, { recursive: true });
      const probe = path.join(dir, '.write-test');
      fs.writeFileSync(probe, 'ok');
      fs.unlinkSync(probe);
      return dir;
    } catch (err) {
      console.warn(`[data] cannot use ${dir}: ${err.code || err.message}`);
    }
  }
  return candidates[candidates.length - 1];
}
const parseJson = (s, fallback) => { try { return s ? JSON.parse(s) : fallback; } catch { return fallback; } };

export const env = {
  port: Number(e.PORT || 3000),
  siteUrl: (e.SITE_URL || `http://localhost:${e.PORT || 3000}`).replace(/\/+$/, ''),
  // Bookings live OUTSIDE the app folder by default (~/renthouse-data), so re-uploads and updates never erase them.
  dataDir: pickDataDir(),
  configDir: path.resolve(e.CONFIG_DIR || path.join(ROOT, 'config')),
  publicDir: path.join(ROOT, 'public'),
  trustProxy: e.TRUST_PROXY === '1',
  stripeKey: e.STRIPE_SECRET_KEY || '',
  stripeWebhookSecret: e.STRIPE_WEBHOOK_SECRET || '',
  stripeApi: e.STRIPE_API_BASE || 'https://api.stripe.com',
  resendKey: e.RESEND_API_KEY || '',
  resendApi: e.RESEND_API_BASE || 'https://api.resend.com',
  mailFrom: e.MAIL_FROM || '',
  ownerEmail: e.OWNER_EMAIL || '',
  adminToken: e.ADMIN_TOKEN || '',
  // Coming-soon mode: COMING_SOON=1 shows only the coming-soon page and switches booking off.
  // PREVIEW_KEY: open https://your-site/?preview=<key> once to see the full site on that browser.
  comingSoon: e.COMING_SOON === '1' || e.COMING_SOON === 'true',
  previewKey: e.PREVIEW_KEY || '',
  icalToken: e.ICAL_EXPORT_TOKEN || '',
};

export const paymentsReady = () => Boolean(env.stripeKey && env.stripeWebhookSecret);
export const mailReady = () => Boolean(env.resendKey && env.mailFrom);
