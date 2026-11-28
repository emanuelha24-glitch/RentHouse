// Transactional email through the Resend HTTP API. Without credentials, messages are appended to
// data/outbox.log so nothing is lost while you are still setting things up.
import fs from 'node:fs';
import path from 'node:path';
import { env, mailReady } from './env.mjs';

export async function sendMail({ to, subject, text, replyTo, attachments }) {
  if (!to) return { delivered: false };
  if (mailReady()) {
    try {
      const res = await fetch(`${env.resendApi}/emails`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${env.resendKey}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ from: env.mailFrom, to: [to], subject, text, ...(replyTo ? { reply_to: replyTo } : {}), ...(attachments ? { attachments } : {}) }),
        signal: AbortSignal.timeout(15000),
      });
      if (res.ok) return { delivered: true };
      console.error(`[mail] provider returned ${res.status}`);
    } catch (err) {
      console.error(`[mail] send failed: ${err.message}`);
    }
  }
  fs.appendFileSync(path.join(env.dataDir, 'outbox.log'), JSON.stringify({ at: new Date().toISOString(), to, subject, text }) + '\n');
  return { delivered: false };
}
