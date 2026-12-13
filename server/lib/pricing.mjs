// Stay validation and price quotes. Money is handled in integer cents.
import { isISO, addDays, diffDays, todayIn, eachNight } from './dates.mjs';

const toCents = (v) => Math.round(Number(v) * 100);

const priced = (s) => Number(s.nightly) > 0;
export const pricingReady = (cfg) => Number(cfg.rates?.baseNightly) > 0 || (cfg.rates?.seasonal || []).some(priced);

export function bookingRules(cfg) {
  const r = cfg.rates || {};
  return {
    currency: r.currency || 'EUR',
    minNights: Math.max(1, Number(r.minNights) || 1),
    maxNights: Number(r.maxNights) || 30,
    maxGuests: Number(cfg.property?.maxGuests) || null,
    windowDays: Number(r.bookingWindowDays) || 540,
    leadDays: Number(r.leadDays) || 0,
  };
}

const seasonFor = (cfg, night) =>
  (cfg.rates?.seasonal || []).find((s) => night >= s.from && night <= s.to) || null;

const WEEKEND = new Set([5, 6]); // Friday and Saturday nights
const weekday = (iso) => new Date(`${iso}T00:00:00Z`).getUTCDay();

/**
 * Price in euros for one night (the night that starts on `night`), or null when no price is set.
 * rates.seasonal: [{ "from": "2027-01-05", "to": "2027-01-31", "nightly": 175, "weekend": 185 }]
 * "weekend" (optional) applies to Friday and Saturday nights. Nights outside every priced range
 * use rates.baseNightly; with no baseNightly they cannot be booked online.
 */
export function nightlyRate(cfg, night) {
  const s = (cfg.rates?.seasonal || []).find((x) => priced(x) && night >= x.from && night <= x.to);
  if (s) return Number(s.weekend) > 0 && WEEKEND.has(weekday(night)) ? Number(s.weekend) : Number(s.nightly);
  const base = Number(cfg.rates?.baseNightly);
  return base > 0 ? base : null;
}

export const minNightsFor = (cfg, checkIn) =>
  Math.max(bookingRules(cfg).minNights, Number(seasonFor(cfg, checkIn)?.minNights) || 0);

/** Returns an error code, or null when the stay is acceptable. */
export function validateStay(cfg, { checkIn, checkOut, guests }, today = todayIn()) {
  const rules = bookingRules(cfg);
  if (!isISO(checkIn) || !isISO(checkOut)) return 'invalid_dates';
  const nights = diffDays(checkIn, checkOut);
  if (nights < 1) return 'invalid_dates';
  if (checkIn < addDays(today, rules.leadDays)) return 'past_date';
  if (checkIn > addDays(today, rules.windowDays)) return 'too_far';
  if (nights < minNightsFor(cfg, checkIn)) return 'min_nights';
  if (nights > rules.maxNights) return 'max_nights';
  const g = Number(guests);
  if (!Number.isInteger(g) || g < 1 || g > (rules.maxGuests || 20)) return 'invalid_guests';
  if (pricingReady(cfg) && eachNight(checkIn, checkOut).some((n) => nightlyRate(cfg, n) === null)) return 'no_rate';
  return null;
}

export function buildQuote(cfg, { checkIn, checkOut, guests }, discount = null) {
  const r = cfg.rates;
  const nights = diffDays(checkIn, checkOut);
  const byRate = new Map();
  for (const night of eachNight(checkIn, checkOut)) {
    const rate = toCents(nightlyRate(cfg, night));
    byRate.set(rate, (byRate.get(rate) || 0) + 1);
  }
  const lines = [...byRate].map(([unit, qty]) => ({ key: 'stay', qty, unit, amount: unit * qty }));

  // Discount codes apply to the nightly rate only (not cleaning fee or tourist tax).
  let applied = null;
  if (discount) {
    const stayTotal = lines.reduce((sum, l) => sum + l.amount, 0);
    const amount = discount.percent > 0
      ? Math.round((stayTotal * Math.min(discount.percent, 100)) / 100)
      : Math.min(toCents(discount.amount || 0), stayTotal);
    if (amount > 0) {
      lines.push({ key: 'discount', code: discount.code, percent: discount.percent || null, qty: 1, unit: -amount, amount: -amount });
      applied = { code: discount.code, amount };
    }
  }

  if (Number(r.cleaningFee) > 0) {
    const fee = toCents(r.cleaningFee);
    lines.push({ key: 'cleaning', qty: 1, unit: fee, amount: fee });
  }

  const tax = r.touristTax || {};
  let touristTaxNote = null;
  if (Number(tax.perPersonPerNight) > 0) {
    const taxNights = Math.min(nights, Number(tax.maxNights) || nights);
    const unit = toCents(tax.perPersonPerNight);
    if (tax.mode === 'online') {
      lines.push({ key: 'tourist_tax', qty: guests * taxNights, unit, amount: unit * guests * taxNights });
    } else if (tax.mode === 'onsite') {
      touristTaxNote = { perPersonPerNight: unit, maxNights: Number(tax.maxNights) || null, exemptUnderAge: Number(tax.exemptUnderAge) || null };
    }
  }

  const total = lines.reduce((sum, l) => sum + l.amount, 0);
  const pct = Math.min(100, Math.max(1, Number(cfg.payment?.depositPercent) || 100));
  const dueNow = pct === 100 ? total : Math.round((total * pct) / 100);

  return {
    currency: bookingRules(cfg).currency,
    checkIn, checkOut, nights, guests,
    lines, total, dueNow, balance: total - dueNow, depositPercent: pct, touristTaxNote, discount: applied,
  };
}

export const normalizeCode = (v) => String(v || '').trim().toUpperCase().slice(0, 30);

/**
 * Checks a discount code. Codes live in config/company.json → "discounts", e.g.
 * { "code": "INSTA10", "percent": 10, "validUntil": "2027-01-31", "minNights": 2, "maxUses": 20, "properties": ["florence-duomo-view"] }
 * Use "amount": 50 instead of "percent" for a fixed €50 off. Returns { discount } or { error, minNights? }.
 */
export function findDiscount(list, rawCode, cfg, { checkIn, checkOut }, usesOf, today = todayIn()) {
  const code = normalizeCode(rawCode);
  if (!/^[A-Z0-9_-]{2,30}$/.test(code)) return { error: 'invalid_code' };
  const d = (list || []).find((x) => normalizeCode(x.code) === code);
  if (!d || d.active === false || !(Number(d.percent) > 0 || Number(d.amount) > 0)) return { error: 'invalid_code' };
  if (Array.isArray(d.properties) && d.properties.length && !d.properties.includes(cfg.slug)) return { error: 'code_not_for_property' };
  if (d.validFrom && today < d.validFrom) return { error: 'invalid_code' };
  if (d.validUntil && today > d.validUntil) return { error: 'code_expired' };
  if (Number(d.minNights) > 0 && diffDays(checkIn, checkOut) < Number(d.minNights)) return { error: 'code_min_nights', minNights: Number(d.minNights) };
  if (Number(d.maxUses) > 0 && usesOf(code) >= Number(d.maxUses)) return { error: 'code_used_up' };
  return { discount: { code, percent: Number(d.percent) || 0, amount: Number(d.amount) || 0 } };
}
