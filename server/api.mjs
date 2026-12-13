// REST API: search across properties, per-property availability/quotes/reservations,
// Stripe webhook, contact form, admin.
import crypto from 'node:crypto';
import { env, paymentsReady } from './lib/env.mjs';
import { company, properties, getProperty, whatsappUrl } from './lib/config.mjs';
import { addDays, eachNight, todayIn, diffDays } from './lib/dates.mjs';
import { bookingRules, buildQuote, pricingReady, validateStay, minNightsFor, findDiscount, normalizeCode, nightlyRate } from './lib/pricing.mjs';
import * as store from './lib/store.mjs';
import * as ical from './lib/ical.mjs';
import * as stripe from './lib/stripe.mjs';
import * as emails from './lib/emails.mjs';

const HOLD_MS = 33 * 60 * 1000;   // a hold outlives its Stripe session (31 min) by 2 minutes
const SESSION_SEC = 31 * 60;      // Stripe requires >= 30 minutes

store.migrate(properties[0].slug);

/** 'pay' = instant online booking. Otherwise guests send a request and dates are NOT blocked. */
export const bookingMode = (c) =>
  paymentsReady() && pricingReady(c) && bookingRules(c).maxGuests ? 'pay' : 'request';

// ---------- helpers ----------
const json = (res, status, body) => {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(body));
};
const buckets = new Map();
export function limited(key, max, windowMs) {
  const now = Date.now();
  const hits = (buckets.get(key) || []).filter((t) => now - t < windowMs);
  if (hits.length >= max) { buckets.set(key, hits); return true; }
  hits.push(now);
  buckets.set(key, hits);
  return false;
}
setInterval(() => { for (const [k, v] of buckets) if (!v.some((t) => Date.now() - t < 3600e3)) buckets.delete(k); }, 600e3).unref();

const str = (v, max) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const pickStay = (b = {}) => ({ checkIn: str(b.checkIn, 10), checkOut: str(b.checkOut, 10), guests: Number(b.guests) });

function parseGuest(g = {}) {
  const guest = { name: str(g.name, 100), email: str(g.email, 254).toLowerCase(), phone: str(g.phone, 40), message: str(g.message, 1000) };
  if (guest.name.length < 2) return { error: 'invalid_name' };
  if (!EMAIL.test(guest.email)) return { error: 'invalid_email' };
  if (guest.phone && !/^[+()\d][\d\s().-]{5,}$/.test(guest.phone)) return { error: 'invalid_phone' };
  return { guest };
}

const holdsByIp = new Map(); // ref -> ip (memory only; used to stop calendar "hold-bombing")
const activeHolds = (pred) => store.listBookings().filter((b) => b.status === 'hold' && pred(b));

// ---------- payment lifecycle ----------
async function confirmPaid(session) {
  const ref = session.metadata?.ref || session.client_reference_id;
  const booking = (ref && store.findByRef(ref)) || store.findBySession(session.id);
  if (!booking) { console.error(`[stripe] paid session ${session.id} has no matching booking`); return; }
  if (booking.status === 'confirmed') return; // idempotent
  const c = getProperty(booking.propertyId) || { name: booking.propertyId, address: {}, policies: {} };

  const amountOk = session.amount_total === booking.pricing.dueNow && String(session.currency).toUpperCase() === booking.pricing.currency;
  if (!amountOk) {
    store.update(booking, { status: 'conflict', note: 'amount mismatch' });
    await emails.paymentConflict(booking, c, `Stripe reported ${session.amount_total} ${session.currency} but ${booking.pricing.dueNow} was expected.`);
    return;
  }
  // A hold normally still exists. If it expired just before payment landed, only confirm when still free.
  if (booking.status !== 'hold' && !store.isFree(booking.propertyId, booking.checkIn, booking.checkOut)) {
    store.update(booking, { status: 'conflict', paymentIntent: session.payment_intent, note: 'paid after hold expired; dates taken' });
    await emails.paymentConflict(booking, c, 'The guest paid after the hold expired and the dates were taken meanwhile. A refund is needed.');
    return;
  }
  store.update(booking, { status: 'confirmed', paymentIntent: session.payment_intent || null, confirmedAt: Date.now() });
  await emails.bookingConfirmed(booking, c);
}

function releaseHold(session) {
  const booking = store.findBySession(session?.id) || store.findByRef(session?.metadata?.ref);
  if (booking?.status === 'hold') store.update(booking, { status: 'expired' });
}

/** Availability + price for one property and stay. */
const resolveCode = (c, stay, code) => (code ? findDiscount(company.discounts, code, c, stay, store.codeUses) : {});

function check(c, stay, code = '') {
  const error = validateStay(c, stay);
  if (error) return { available: false, error, minNights: minNightsFor(c, stay.checkIn) };
  if (!store.isFree(c.slug, stay.checkIn, stay.checkOut)) return { available: false, error: 'unavailable' };
  const d = resolveCode(c, stay, code);
  return {
    available: true, nights: diffDays(stay.checkIn, stay.checkOut),
    quote: pricingReady(c) ? buildQuote(c, stay, d.discount) : null,
    code: code ? { code: normalizeCode(code), applied: Boolean(d.discount), error: d.error || null, minNights: d.minNights || null } : null,
  };
}

// ---------- routes ----------
export const routes = [];
const route = (method, pattern, handler) =>
  routes.push({ method, re: new RegExp(`^${pattern.replace(/:(\w+)/g, '(?<$1>[^/]+)')}$`), handler });

/** Routes under /api/properties/:slug resolve the property first. */
const propertyRoute = (method, sub, handler) => route(method, `/api/properties/:slug${sub}`, (ctx) => {
  const c = getProperty(ctx.params.slug);
  return c ? handler({ ...ctx, c }) : json(ctx.res, 404, { error: 'property_not_found' });
});

// Search all properties for a stay: /api/search?checkIn=YYYY-MM-DD&checkOut=YYYY-MM-DD&guests=2
route('GET', '/api/search', async ({ res, url, ip }) => {
  if (limited(`search:${ip}`, 60, 60_000)) return json(res, 429, { error: 'rate_limited' });
  await ical.ensureFresh(120_000).catch(() => {});
  const stay = pickStay(Object.fromEntries(url.searchParams));
  const results = properties.map((c) => {
    const r = check(c, stay);
    return {
      slug: c.slug, available: r.available, error: r.error || null, minNights: r.minNights || null,
      total: r.quote?.total ?? null, currency: r.quote?.currency ?? null, nights: r.quote?.nights ?? r.nights ?? null,
    };
  });
  json(res, 200, { checkIn: stay.checkIn, checkOut: stay.checkOut, guests: stay.guests, results });
});

propertyRoute('GET', '/availability', async ({ res, c }) => {
  await ical.ensureFresh(120_000).catch(() => {});
  const rules = bookingRules(c);
  const today = todayIn();
  const until = addDays(today, rules.windowDays);
  const end = addDays(until, rules.maxNights);
  const blocked = new Set();
  for (const r of store.occupied(c.slug)) {
    for (const night of eachNight(r.from > today ? r.from : today, r.to < end ? r.to : end)) blocked.add(night);
  }
  // Nights with no published price cannot be booked online, so the calendar shows them as unavailable.
  if (pricingReady(c)) for (const night of eachNight(today, end)) if (nightlyRate(c, night) === null) blocked.add(night);
  // Price per night (whole euros) for every bookable night, shown under each date in the calendar.
  const prices = {};
  if (pricingReady(c)) for (const night of eachNight(today, addDays(until, 1))) {
    const rate = blocked.has(night) ? null : nightlyRate(c, night);
    if (rate) prices[night] = Math.round(rate);
  }
  json(res, 200, {
    today, until,
    unavailableNights: [...blocked].sort(),
    prices,
    rules: { ...rules, maxGuests: rules.maxGuests || 6 },
    mode: bookingMode(c),
    pricingReady: pricingReady(c),
    depositPercent: Number(c.payment?.depositPercent) || 100,
    seasonalMinNights: (c.rates.seasonal || []).filter((s) => s.minNights).map((s) => ({ from: s.from, to: s.to, minNights: s.minNights })),
    cancellation: c.policies?.cancellation || null,
    whatsappUrl: whatsappUrl(`Hello! I'd like to ask about ${c.name}.`),
  });
});

propertyRoute('POST', '/quote', async ({ res, body, ip, c }) => {
  if (limited(`quote:${ip}`, 60, 60_000)) return json(res, 429, { error: 'rate_limited' });
  await ical.ensureFresh(120_000).catch(() => {});
  const r = check(c, pickStay(body), str(body?.code, 30));
  if (!r.available) return json(res, r.error === 'unavailable' ? 409 : 422, { error: r.error, minNights: r.minNights });
  if (!r.quote) return json(res, 200, { pricingReady: false, nights: r.nights, code: r.code });
  json(res, 200, { pricingReady: true, quote: r.quote, code: r.code });
});

propertyRoute('POST', '/reserve', async ({ res, body, ip, c }) => {
  if (limited(`reserve:${ip}`, 10, 3600_000)) return json(res, 429, { error: 'rate_limited' });
  if (body?.website) return json(res, 200, { ok: true }); // honeypot: silently drop bots
  const stay = pickStay(body);
  const err = validateStay(c, stay);
  if (err) return json(res, 422, { error: err });
  const { guest, error } = parseGuest(body.guest);
  if (error) return json(res, 422, { error });
  if (body.acceptTerms !== true) return json(res, 422, { error: 'terms_required' });

  await ical.ensureFresh(120_000).catch(() => {});
  const code = str(body.code, 30);
  const d = resolveCode(c, stay, code);
  if (d.error) return json(res, 422, { error: d.error, minNights: d.minNights || null });
  const quote = pricingReady(c) ? buildQuote(c, stay, d.discount) : null;
  const base = { id: crypto.randomUUID(), ref: store.newRef(), propertyId: c.slug, ...stay, guest, pricing: quote,
    discountCode: d.discount?.code || null, createdAt: Date.now() };

  // ----- request mode: nothing is blocked, owner follows up personally -----
  if (bookingMode(c) !== 'pay') {
    if (!store.isFree(c.slug, stay.checkIn, stay.checkOut)) return json(res, 409, { error: 'unavailable' });
    const booking = store.addRequest({ ...base, status: 'request' });
    await emails.requestReceived(booking, c);
    return json(res, 200, { mode: 'request', ref: booking.ref });
  }

  // ----- instant booking: claim dates first (atomic), then take payment -----
  if (activeHolds((b) => b.guest.email === guest.email).length >= 2 || activeHolds((b) => holdsByIp.get(b.ref) === ip).length >= 3) {
    return json(res, 429, { error: 'too_many_holds' });
  }
  const booking = store.claim({ ...base, status: 'hold', holdExpiresAt: Date.now() + HOLD_MS });
  if (!booking) return json(res, 409, { error: 'unavailable' });
  holdsByIp.set(booking.ref, ip);

  try {
    const page = `${env.siteUrl}/properties/${c.slug}`;
    const session = await stripe.createCheckoutSession({
      ref: booking.ref,
      amount: quote.dueNow,
      currency: quote.currency,
      description: `${c.name} – ${stay.checkIn} to ${stay.checkOut}${quote.balance ? ' (deposit)' : ''}`,
      email: guest.email,
      successUrl: `${page}?booking=success&ref=${booking.ref}#confirmation`,
      cancelUrl: `${page}?booking=cancelled&ref=${booking.ref}#book`,
      expiresAt: Math.floor(Date.now() / 1000) + SESSION_SEC,
    });
    store.update(booking, { stripeSessionId: session.id });
    json(res, 200, { mode: 'pay', ref: booking.ref, url: session.url });
  } catch (e) {
    console.error(`[stripe] checkout creation failed: ${e.message}`);
    store.update(booking, { status: 'cancelled' }); // free the dates again
    json(res, 502, { error: 'payments_unavailable' });
  }
});

route('GET', '/api/bookings/:ref', async ({ res, params }) => {
  store.sweep();
  const b = store.findByRef(params.ref);
  if (!b) return json(res, 404, { error: 'not_found' });
  json(res, 200, { ref: b.ref, status: b.status, property: getProperty(b.propertyId)?.name || null,
    checkIn: b.checkIn, checkOut: b.checkOut, guests: b.guests,
    total: b.pricing?.total ?? null, paid: b.pricing?.dueNow ?? null, currency: b.pricing?.currency ?? null });
});

// Called when a guest returns from Stripe via "back"/cancel: frees the dates immediately.
route('POST', '/api/bookings/:ref/release', async ({ res, params, ip }) => {
  if (limited(`release:${ip}`, 20, 3600_000)) return json(res, 429, { error: 'rate_limited' });
  const b = store.findByRef(params.ref);
  if (b?.status === 'hold' && b.stripeSessionId) {
    try {
      await stripe.expireSession(b.stripeSessionId); // makes the payment page unusable first
      store.update(b, { status: 'expired' });
    } catch (e) { console.error(`[stripe] could not expire session: ${e.message}`); }
  }
  json(res, 200, { ok: true });
});

route('POST', '/api/stripe/webhook', async ({ req, res, raw }) => {
  let event;
  try { event = stripe.verifyWebhook(raw, req.headers['stripe-signature']); }
  catch (e) { return json(res, 400, { error: e.message }); }
  const obj = event.data.object;
  try {
    if (event.type === 'checkout.session.completed' && obj.payment_status === 'paid') await confirmPaid(obj);
    else if (event.type === 'checkout.session.async_payment_succeeded') await confirmPaid(obj);
    else if (event.type === 'checkout.session.expired' || event.type === 'checkout.session.async_payment_failed') releaseHold(obj);
  } catch (e) {
    console.error(`[stripe] webhook handling failed: ${e.stack}`);
    return json(res, 500, { error: 'handler_failed' }); // Stripe retries
  }
  json(res, 200, { received: true });
});

route('POST', '/api/contact', async ({ res, body, ip }) => {
  if (limited(`contact:${ip}`, 5, 3600_000)) return json(res, 429, { error: 'rate_limited' });
  if (body?.website) return json(res, 200, { ok: true });
  const name = str(body?.name, 100), email = str(body?.email, 254), message = str(body?.message, 3000);
  if (name.length < 2 || !EMAIL.test(email) || message.length < 5) return json(res, 422, { error: 'invalid' });
  if (body.consent !== true) return json(res, 422, { error: 'consent_required' });
  const property = getProperty(str(body.property, 80))?.name || '';
  await emails.contactMessage({ name, email, message, property });
  json(res, 200, { ok: true });
});

// ---------- admin (Bearer ADMIN_TOKEN) ----------
const isAdmin = (req) => {
  const given = (req.headers.authorization || '').replace(/^Bearer\s+/i, '');
  if (!env.adminToken || !given) return false;
  const h = (s) => crypto.createHash('sha256').update(s).digest();
  return crypto.timingSafeEqual(h(given), h(env.adminToken));
};
const admin = (method, pattern, handler) => route(method, pattern, (ctx) => (isAdmin(ctx.req) ? handler(ctx) : json(ctx.res, 401, { error: 'unauthorized' })));

admin('GET', '/api/admin/bookings', async ({ res }) => {
  store.sweep();
  json(res, 200, { bookings: store.listBookings(), blocks: store.listBlocks(), external: store.externalState() });
});
admin('POST', '/api/admin/blocks', async ({ res, body }) => {
  const c = getProperty(str(body?.property, 80));
  if (!c) return json(res, 422, { error: 'property_required' });
  const stay = pickStay({ checkIn: body?.from, checkOut: body?.to, guests: 1 });
  if (!(stay.checkIn < stay.checkOut)) return json(res, 422, { error: 'invalid_dates' });
  json(res, 201, store.addBlock({ propertyId: c.slug, from: stay.checkIn, to: stay.checkOut, note: body.note }));
});
admin('DELETE', '/api/admin/blocks/:id', async ({ res, params }) =>
  json(res, store.removeBlock(params.id) ? 200 : 404, { ok: true }));
admin('POST', '/api/admin/bookings/:ref/cancel', async ({ res, params }) => {
  const b = store.findByRef(params.ref);
  if (!b) return json(res, 404, { error: 'not_found' });
  store.update(b, { status: 'cancelled' }); // refunds are issued from the Stripe dashboard
  json(res, 200, { ok: true });
});
admin('POST', '/api/admin/sync', async ({ res }) => { await ical.syncAll(); json(res, 200, { external: store.externalState() }); });
