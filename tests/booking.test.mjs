// End-to-end tests against a fake Stripe + fake mail API. Run: npm test
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'fdv-'));
const cfgDir = path.join(tmp, 'config');
fs.mkdirSync(path.join(cfgDir, 'properties'), { recursive: true });
const company = JSON.parse(fs.readFileSync(new URL('../config/company.json', import.meta.url)));
company.contact.email = 'owner@example.com';
company.discounts = [
  { code: 'TEST10', percent: 10, minNights: 3 },
  { code: 'FIFTY', amount: 50 },
  { code: 'OLD', percent: 20, validUntil: '2020-01-01' },
  { code: 'ONLYSECOND', percent: 5, properties: ['second-flat'] },
];
fs.writeFileSync(path.join(cfgDir, 'company.json'), JSON.stringify(company));
const base = JSON.parse(fs.readFileSync(new URL('../config/properties/florence-duomo-view.json', import.meta.url)));
base.property.maxGuests = 6;
base.rates.baseNightly = 200;
base.rates.seasonal = [];
base.rates.cleaningFee = 80;
base.rates.minNights = 2;
base.rates.touristTax = { mode: 'onsite', perPersonPerNight: 5, maxNights: 7 };
base.icalImports = [{ name: 'airbnb', url: 'FEED' }];
// A second property proves bookings are isolated per property.
const second = { ...base, slug: 'second-flat', name: 'Second Flat', order: 2, icalImports: [] };

// Fake Stripe + Resend + iCal feed
const sessions = new Map();
const fake = http.createServer((req, res) => {
  let body = '';
  req.on('data', (c) => (body += c));
  req.on('end', () => {
    if (req.url === '/v1/checkout/sessions') {
      const p = new URLSearchParams(body);
      const s = { id: `cs_${crypto.randomUUID()}`, url: 'https://checkout.example/pay', amount_total: Number(p.get('line_items[0][price_data][unit_amount]')), currency: p.get('line_items[0][price_data][currency]'), metadata: { ref: p.get('metadata[ref]') } };
      sessions.set(s.id, s);
      return res.end(JSON.stringify(s));
    }
    if (req.url.endsWith('/expire')) return res.end('{}');
    if (req.url === '/emails') return res.end('{"id":"x"}');
    if (req.url === '/feed.ics') return res.end('BEGIN:VCALENDAR\nBEGIN:VEVENT\nDTSTART;VALUE=DATE:20991010\nDTEND;VALUE=DATE:20991013\nUID:a\nEND:VEVENT\nEND:VCALENDAR');
    res.statusCode = 404; res.end('{}');
  });
});
await new Promise((r) => fake.listen(0, r));
const F = `http://127.0.0.1:${fake.address().port}`;

base.icalImports[0].url = `${F}/feed.ics`;
fs.writeFileSync(path.join(cfgDir, 'properties', 'florence-duomo-view.json'), JSON.stringify(base));
fs.writeFileSync(path.join(cfgDir, 'properties', 'second-flat.json'), JSON.stringify(second));

Object.assign(process.env, {
  CONFIG_DIR: cfgDir, DATA_DIR: path.join(tmp, 'data'),
  STRIPE_SECRET_KEY: 'sk_test', STRIPE_WEBHOOK_SECRET: 'whsec_test', STRIPE_API_BASE: F,
  RESEND_API_KEY: 're_test', RESEND_API_BASE: F, MAIL_FROM: 'a@b.c', ADMIN_TOKEN: 'adm', ICAL_EXPORT_TOKEN: 'tok',
});
const { createServer } = await import('../server/index.mjs');
const { addDays, todayIn } = await import('../server/lib/dates.mjs');
const server = createServer();
let U;
before(async () => { await new Promise((r) => server.listen(0, r)); U = `http://127.0.0.1:${server.address().port}`; });
after(() => { server.close(); fake.close(); });

const post = (p, body, headers = {}) => fetch(U + p, { method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: typeof body === 'string' ? body : JSON.stringify(body) });
const P1 = '/api/properties/florence-duomo-view', P2 = '/api/properties/second-flat';
const d0 = addDays(todayIn(), 30), d3 = addDays(d0, 3);
const guest = { name: 'Ada Lovelace', email: 'ada@example.com' };
const signed = (event) => {
  const raw = JSON.stringify(event), t = Math.floor(Date.now() / 1000);
  const sig = crypto.createHmac('sha256', 'whsec_test').update(`${t}.${raw}`).digest('hex');
  return post('/api/stripe/webhook', raw, { 'Stripe-Signature': `t=${t},v1=${sig}` });
};

test('pages render without unreplaced placeholders', async () => {
  for (const p of ['/', '/properties/florence-duomo-view', '/properties/second-flat', '/privacy', '/terms']) {
    const html = await (await fetch(U + p)).text();
    assert.ok(!/\{\{/.test(html), `placeholders left in ${p}`);
  }
});

test('quote is correct', async () => {
  const r = await post(`${P1}/quote`, { checkIn: d0, checkOut: d3, guests: 4 });
  const { quote } = await r.json();
  assert.equal(quote.total, 3 * 20000 + 8000);
  assert.ok(quote.touristTaxNote);
});

test('min nights enforced', async () => {
  const r = await post(`${P1}/quote`, { checkIn: d0, checkOut: addDays(d0, 1), guests: 2 });
  assert.equal(r.status, 422);
});

test('no double booking under concurrency, payment confirms, overlap rejected', async () => {
  const body = { checkIn: d0, checkOut: d3, guests: 2, guest, acceptTerms: true };
  const results = await Promise.all([1, 2, 3, 4, 5].map((i) => post(`${P1}/reserve`, { ...body, guest: { ...guest, email: `g${i}@x.io` } })));
  const ok = results.filter((r) => r.status === 200);
  assert.equal(ok.length, 1, 'exactly one hold wins');
  const { ref } = await ok[0].json();
  const s = [...sessions.values()].find((x) => x.metadata.ref === ref);
  assert.equal(s.amount_total, 68000);
  const w = await signed({ type: 'checkout.session.completed', data: { object: { ...s, payment_status: 'paid', client_reference_id: ref } } });
  assert.equal(w.status, 200);
  const b = await (await fetch(`${U}/api/bookings/${ref}`)).json();
  assert.equal(b.status, 'confirmed');
  const overlap = await post(`${P1}/reserve`, { ...body, checkIn: addDays(d0, 2), checkOut: addDays(d0, 5) });
  assert.equal(overlap.status, 409);
  const turnover = await post(`${P1}/quote`, { checkIn: d3, checkOut: addDays(d3, 2), guests: 2 });
  assert.equal(turnover.status, 200, 'same-day turnover allowed');
});

test('forged webhook rejected', async () => {
  const r = await post('/api/stripe/webhook', '{}', { 'Stripe-Signature': 't=1,v1=abc' });
  assert.equal(r.status, 400);
});

test('iCal import blocks dates and export feed works', async () => {
  const a = await (await fetch(`${U}${P1}/availability`)).json();
  assert.ok(a.unavailableNights.includes(d0));
  const r = await post(`${P1}/quote`, { checkIn: '2099-10-11', checkOut: '2099-10-14', guests: 2 });
  assert.ok([409, 422].includes(r.status));
  const feed = await fetch(`${U}/calendar/florence-duomo-view/tok.ics`);
  assert.equal(feed.status, 200);
  assert.match(await feed.text(), /Reserved \(direct\)/);
  assert.equal((await fetch(`${U}/calendar/florence-duomo-view/wrong.ics`)).status, 404);
});

test('admin requires token', async () => {
  assert.equal((await fetch(`${U}/api/admin/bookings`)).status, 401);
  assert.equal((await fetch(`${U}/api/admin/bookings`, { headers: { Authorization: 'Bearer adm' } })).status, 200);
});

test('properties are isolated and search reports availability per property', async () => {
  const other = await post(`${P2}/quote`, { checkIn: d0, checkOut: d3, guests: 2 });
  assert.equal(other.status, 200, 'second property still free on dates booked at the first');
  const r = await (await fetch(`${U}/api/search?checkIn=${d0}&checkOut=${d3}&guests=2`)).json();
  const by = Object.fromEntries(r.results.map((x) => [x.slug, x]));
  assert.equal(by['florence-duomo-view'].available, false);
  assert.equal(by['second-flat'].available, true);
  assert.equal(by['second-flat'].total, 68000);
  assert.equal((await fetch(`${U}/properties/nope`)).status, 404);
  assert.equal((await fetch(`${U}/api/properties/nope/availability`)).status, 404);
});

test('daily backup is emailed with an attachment, at most once a day', async () => {
  const { backupIfDue } = await import('../server/lib/backup.mjs');
  assert.equal(await backupIfDue(Date.now()), true);
  assert.equal(await backupIfDue(Date.now() + 1000), false, 'not twice in one day');
  assert.equal(await backupIfDue(Date.now() + 25 * 3600 * 1000), true);
});

test('discount codes: applied to nightly rate only, validated on the server, charged correctly', async () => {
  const start = addDays(d0, 40), end = addDays(start, 3);
  const q = async (code, ci = start, co = end, P = P2) => (await post(`${P}/quote`, { checkIn: ci, checkOut: co, guests: 2, code })).json();
  const ok = await q('test10');
  assert.equal(ok.code.applied, true);
  assert.equal(ok.quote.discount.amount, 6000, '10% of 3 x 200');
  assert.equal(ok.quote.total, 60000 - 6000 + 8000, 'cleaning fee not discounted');
  assert.equal((await q('FIFTY')).quote.total, 60000 - 5000 + 8000);
  const bad = await q('NOPE');
  assert.equal(bad.code.error, 'invalid_code');
  assert.equal(bad.quote.total, 68000, 'full price when code is invalid');
  assert.equal((await q('OLD')).code.error, 'code_expired');
  assert.equal((await q('TEST10', start, addDays(start, 2))).code.error, 'code_min_nights');
  assert.equal((await q('ONLYSECOND', addDays(d0, 50), addDays(d0, 53), P1)).code.error, 'code_not_for_property');
  const r = await post(`${P2}/reserve`, { checkIn: start, checkOut: end, guests: 2, guest: { name: 'Code User', email: 'code@x.io' }, acceptTerms: true, code: 'TEST10' });
  assert.equal(r.status, 200);
  const { ref } = await r.json();
  const s2 = [...sessions.values()].find((x) => x.metadata.ref === ref);
  assert.equal(s2.amount_total, 62000, 'Stripe charged the discounted total');
  const rejected = await post(`${P2}/reserve`, { checkIn: addDays(end, 5), checkOut: addDays(end, 8), guests: 2, guest: { name: 'Code User', email: 'code2@x.io' }, acceptTerms: true, code: 'NOPE' });
  assert.equal(rejected.status, 422);
});

test('prices by date: weekend rate, base fallback, unpriced nights not bookable', async () => {
  const { nightlyRate, validateStay, buildQuote, pricingReady } = await import('../server/lib/pricing.mjs');
  const cfg = { slug: 'x', property: { maxGuests: 4 }, rates: { minNights: 1, maxNights: 30, seasonal: [
    { from: '2030-01-07', to: '2030-01-13', nightly: 175, weekend: 185 },
  ] } };
  assert.equal(pricingReady(cfg), true);
  assert.equal(nightlyRate(cfg, '2030-01-10'), 175); // Thursday
  assert.equal(nightlyRate(cfg, '2030-01-11'), 185); // Friday
  assert.equal(nightlyRate(cfg, '2030-01-12'), 185); // Saturday
  assert.equal(nightlyRate(cfg, '2030-01-13'), 175); // Sunday
  assert.equal(nightlyRate(cfg, '2030-01-14'), null);
  const today = '2029-12-01';
  assert.equal(validateStay(cfg, { checkIn: '2030-01-10', checkOut: '2030-01-13', guests: 2 }, today), null);
  assert.equal(validateStay(cfg, { checkIn: '2030-01-12', checkOut: '2030-01-15', guests: 2 }, today), 'no_rate');
  const q = buildQuote(cfg, { checkIn: '2030-01-10', checkOut: '2030-01-13', guests: 2 });
  assert.equal(q.total, (175 + 185 + 185) * 100);
  cfg.rates.baseNightly = 150;
  assert.equal(nightlyRate(cfg, '2030-01-14'), 150);
  assert.equal(validateStay(cfg, { checkIn: '2030-01-12', checkOut: '2030-01-15', guests: 2 }, today), null);
});
