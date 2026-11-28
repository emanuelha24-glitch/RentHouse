// Stay validation and price quotes. Money is handled in integer cents.
import { isISO, addDays, diffDays, todayIn, eachNight } from './dates.mjs';

const toCents = (v) => Math.round(Number(v) * 100);

export const pricingReady = (cfg) => Number(cfg.rates?.baseNightly) > 0;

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
  return null;
}

export function buildQuote(cfg, { checkIn, checkOut, guests }) {
  const r = cfg.rates;
  const nights = diffDays(checkIn, checkOut);
  const byRate = new Map();
  for (const night of eachNight(checkIn, checkOut)) {
    const rate = toCents(seasonFor(cfg, night)?.nightly ?? r.baseNightly);
    byRate.set(rate, (byRate.get(rate) || 0) + 1);
  }
  const lines = [...byRate].map(([unit, qty]) => ({ key: 'stay', qty, unit, amount: unit * qty }));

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
      touristTaxNote = { perPersonPerNight: unit, maxNights: Number(tax.maxNights) || null };
    }
  }

  const total = lines.reduce((sum, l) => sum + l.amount, 0);
  const pct = Math.min(100, Math.max(1, Number(cfg.payment?.depositPercent) || 100));
  const dueNow = pct === 100 ? total : Math.round((total * pct) / 100);

  return {
    currency: bookingRules(cfg).currency,
    checkIn, checkOut, nights, guests,
    lines, total, dueNow, balance: total - dueNow, depositPercent: pct, touristTaxNote,
  };
}
