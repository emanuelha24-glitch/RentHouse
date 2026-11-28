// Minimal Stripe client (Checkout Sessions + webhook verification) using fetch. No SDK needed.
import crypto from 'node:crypto';
import { env } from './env.mjs';

async function call(path, params = {}) {
  const res = await fetch(env.stripeApi + path, {
    method: 'POST',
    headers: { Authorization: `Bearer ${env.stripeKey}`, 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams(params),
    signal: AbortSignal.timeout(15000),
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(new Error(json.error?.message || `Stripe error ${res.status}`), { status: res.status });
  return json;
}

export function createCheckoutSession({ ref, amount, currency, description, email, successUrl, cancelUrl, expiresAt }) {
  return call('/v1/checkout/sessions', {
    mode: 'payment',
    'payment_method_types[0]': 'card', // cards + Apple Pay / Google Pay; keeps payment instant so holds stay accurate
    customer_email: email,
    client_reference_id: ref,
    success_url: successUrl,
    cancel_url: cancelUrl,
    expires_at: String(expiresAt),
    locale: 'auto',
    'metadata[ref]': ref,
    'payment_intent_data[description]': description,
    'payment_intent_data[metadata][ref]': ref,
    'line_items[0][quantity]': '1',
    'line_items[0][price_data][currency]': currency.toLowerCase(),
    'line_items[0][price_data][unit_amount]': String(amount),
    'line_items[0][price_data][product_data][name]': description,
  });
}

export const expireSession = (id) => call(`/v1/checkout/sessions/${encodeURIComponent(id)}/expire`);

/** Verifies the Stripe-Signature header against the raw body and returns the parsed event. */
export function verifyWebhook(rawBody, header, toleranceSec = 300) {
  if (!env.stripeWebhookSecret || !header) throw new Error('missing signature');
  const parts = Object.fromEntries(header.split(',').map((p) => p.split('=')));
  const t = parts.t;
  const sigs = header.split(',').filter((p) => p.startsWith('v1=')).map((p) => p.slice(3));
  if (!t || !sigs.length) throw new Error('bad signature header');
  if (Math.abs(Date.now() / 1000 - Number(t)) > toleranceSec) throw new Error('timestamp outside tolerance');
  const expected = crypto.createHmac('sha256', env.stripeWebhookSecret).update(`${t}.${rawBody.toString('utf8')}`).digest('hex');
  const ok = sigs.some((s) => s.length === expected.length && crypto.timingSafeEqual(Buffer.from(s), Buffer.from(expected)));
  if (!ok) throw new Error('signature mismatch');
  return JSON.parse(rawBody.toString('utf8'));
}
