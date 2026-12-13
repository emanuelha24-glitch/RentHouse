// Booking widget: live availability → quote → guest details → Stripe Checkout (or request).
import { $, esc, money, api, EMAIL_RE } from './util.js';
import { DateRangePicker, shortDate, longDate, diffDays } from './calendar.js';

const CODE_ERRORS = {
  invalid_code: 'This code isn\u2019t valid. Please check it and try again.',
  code_expired: 'This code has expired.',
  code_used_up: 'This code has already been fully used.',
  code_not_for_property: 'This code isn\u2019t valid for this apartment.',
  code_min_nights: (n) => `This code is valid for stays of at least ${n} nights.`,
};
const codeError = (e, n) => (typeof CODE_ERRORS[e] === 'function' ? CODE_ERRORS[e](n) : CODE_ERRORS[e] || CODE_ERRORS.invalid_code);

const ERRORS = {
  unavailable: 'Sorry, those dates are no longer available. Please choose different dates.',
  min_nights: 'Your stay is shorter than the minimum stay for these dates.',
  max_nights: 'Your stay is longer than the maximum we can take online. Please contact us.',
  past_date: 'Please choose a check-in date in the future.',
  too_far: 'Bookings are not open that far ahead yet.',
  no_rate: 'These dates are not open for online booking yet. Message us on WhatsApp and we will help.',
  invalid_guests: 'Please check the number of guests.',
  invalid_name: 'Please enter your full name.',
  invalid_email: 'Please enter a valid email address.',
  invalid_phone: 'Please check your phone number.',
  terms_required: 'Please accept the Terms & Conditions to continue.',
  rate_limited: 'Too many attempts. Please wait a little and try again.',
  too_many_holds: 'You already have bookings in progress. Please complete or wait for them to expire.',
  payments_unavailable: 'Online payment is temporarily unavailable. Please try again shortly or contact us.',
  network: 'We could not reach the server. Please check your connection and try again.',
};

export function initBooking() {
  const root = $('#booking');
  if (!root) return;
  const API = `/api/properties/${encodeURIComponent(root.dataset.slug)}`;

  const el = {
    out: { in: $('#out-in'), out: $('#out-out') },
    gVal: $('#g-val'), gMinus: $('#g-minus'), gPlus: $('#g-plus'),
    quote: $('#quote'), hint: $('#hint'), form: $('#guest-form'), fields: $('#guest-fields'),
    cta: $('#cta'), msg: $('#msg'), policy: $('#policy'), waLine: $('#wa-line'), wa: $('#wa-link'),
    conf: $('#confirmation'), cal: $('#calendar'),
  };
  const s = { avail: null, guests: 2, quote: null, state: 'idle', seq: 0, code: '' };

  // ---------- discount code ----------
  const promo = {
    toggle: $('#promo-toggle'), box: $('#promo-box'), input: $('#promo-input'), apply: $('#promo-apply'),
    applied: $('#promo-applied'), remove: $('#promo-remove'), msg: $('#promo-msg'),
  };
  const promoMsg = (text, ok = false) => { promo.msg.hidden = !text; promo.msg.textContent = text || ''; promo.msg.classList.toggle('is-ok', ok); };
  const remember = (code) => { try { code ? sessionStorage.setItem('rh_code', code) : sessionStorage.removeItem('rh_code'); } catch { /* private mode */ } };
  function showPromoState(applied) {
    promo.applied.hidden = !applied;
    promo.box.hidden = Boolean(applied) || promo.toggle.getAttribute('aria-expanded') !== 'true';
    promo.toggle.hidden = Boolean(applied);
    if (applied) promo.applied.querySelector('span').textContent = `\u2713 Code ${s.code} applied`;
  }
  function openPromo() {
    promo.toggle.setAttribute('aria-expanded', 'true');
    promo.box.hidden = false;
    promo.input.focus();
  }
  function applyCode(raw) {
    const code = String(raw || '').trim().toUpperCase().slice(0, 30);
    if (!code) { promoMsg('Please enter a code.'); return; }
    s.code = code;
    remember(code);
    const { checkIn, checkOut } = picker.value;
    if (checkIn && checkOut) onDates(picker.value);
    else { promoMsg(`Code ${code} saved \u2013 choose your dates to see the discount.`, true); }
  }
  function removeCode() {
    s.code = ''; remember(''); promo.input.value = ''; promoMsg('');
    showPromoState(false);
    const { checkIn, checkOut } = picker.value;
    if (checkIn && checkOut) onDates(picker.value);
  }
  promo.toggle.addEventListener('click', () => (promo.box.hidden ? openPromo() : (promo.box.hidden = true, promo.toggle.setAttribute('aria-expanded', 'false'))));
  promo.apply.addEventListener('click', () => applyCode(promo.input.value));
  promo.input.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); applyCode(promo.input.value); } });
  promo.remove.addEventListener('click', removeCode);
  function handleCodeResult(c) {
    if (!c) return;
    if (c.applied) { promoMsg(''); showPromoState(true); return; }
    if (c.error) {
      promoMsg(codeError(c.error, c.minNights));
      s.code = ''; remember('');
      showPromoState(false);
      openPromo();
    }
  }

  const picker = new DateRangePicker(el.cal, {
    onChange: onDates,
    onHint: (t) => { el.hint.textContent = t; },
  });

  // ---------- helpers ----------
  const showMsg = (text, ok = false) => {
    el.msg.hidden = !text;
    el.msg.textContent = text || '';
    el.msg.classList.toggle('is-ok', ok);
  };

  function setCta() {
    const { checkIn, checkOut } = picker.value;
    const ready = s.state === 'ready';
    el.fields.disabled = !ready;
    el.cta.disabled = !ready;
    if (!checkIn || !checkOut) el.cta.textContent = 'Select your dates';
    else if (s.state === 'loading') el.cta.textContent = 'Checking availability…';
    else if (s.state === 'busy') el.cta.textContent = 'Please wait…';
    else if (!ready) el.cta.textContent = 'Choose different dates';
    else if (s.avail.mode === 'pay') el.cta.textContent = `Reserve & pay ${money(s.quote.dueNow, s.quote.currency)} securely`;
    else el.cta.textContent = 'Send booking request';
  }

  function renderQuote(q) {
    const label = (l) => (l.key === 'stay' ? `${l.qty} ${l.qty === 1 ? 'night' : 'nights'} × ${money(l.unit, q.currency)}`
      : l.key === 'discount' ? `Discount <small>${esc(l.code)}${l.percent ? ` \u00b7 ${l.percent}% off the nightly rate` : ''}</small>`
      : l.key === 'cleaning' ? 'Cleaning fee'
      : `Tourist tax <small>${l.qty} person-nights × ${money(l.unit, q.currency)}</small>`);
    let html = q.lines.map((l) => `<div class="quote__row${l.key === 'discount' ? ' quote__row--discount' : ''}"><span>${label(l)}</span><span>${l.amount < 0 ? '\u2212' + money(-l.amount, q.currency) : money(l.amount, q.currency)}</span></div>`).join('');
    html += `<div class="quote__row quote__row--total"><span>Total</span><span>${money(q.total, q.currency)}</span></div>`;
    if (q.balance > 0) {
      html += `<div class="quote__row quote__row--due"><span>Due now (${q.depositPercent}%)</span><span>${money(q.dueNow, q.currency)}</span></div>`
        + `<div class="quote__row"><span>Balance</span><span>${money(q.balance, q.currency)}</span></div>`;
    }
    if (q.touristTaxNote) {
      const t = q.touristTaxNote;
      html += `<p class="quote__note">Local tourist tax of ${money(t.perPersonPerNight, q.currency)} per person per night${t.maxNights ? ` (up to ${t.maxNights} nights)` : ''} is paid at the apartment and is not included above.${t.exemptUnderAge ? ` Children under ${t.exemptUnderAge} are exempt.` : ''}</p>`;
    }
    el.quote.innerHTML = html;
  }

  // ---------- date selection → quote ----------
  async function onDates({ checkIn, checkOut }) {
    showMsg('');
    el.out.in.textContent = checkIn ? shortDate(checkIn) : 'Select a date';
    el.out.out.textContent = checkOut ? shortDate(checkOut) : 'Select a date';
    s.quote = null;
    el.quote.innerHTML = '';
    if (!checkIn || !checkOut) {
      s.state = 'idle';
      el.hint.textContent = checkIn ? 'Now choose your check-out date.' : minStayHint();
      return setCta();
    }
    el.hint.textContent = '';
    s.state = 'loading';
    setCta();
    const seq = ++s.seq;
    const { ok, status, data } = await api(`${API}/quote`, { method: 'POST', body: { checkIn, checkOut, guests: s.guests, ...(s.code ? { code: s.code } : {}) } });
    if (seq !== s.seq) return; // a newer selection superseded this one
    if (!ok) {
      s.state = 'error';
      el.quote.innerHTML = `<p class="quote__err" role="alert">${esc(ERRORS[data.error] || ERRORS.network)}</p>`;
      if (status === 409) loadAvailability();
      return setCta();
    }
    s.state = 'ready';
    handleCodeResult(data.code);
    if (data.pricingReady) { s.quote = data.quote; renderQuote(data.quote); }
    else {
      s.quote = { dueNow: 0, currency: 'EUR' };
      el.quote.innerHTML = `<p class="quote__note">${diffDays(checkIn, checkOut)} nights. Rates are confirmed personally: send your request and we will reply with a quote. Nothing is charged now.</p>`;
    }
    setCta();
    if (window.innerWidth < 980) $('.panel').scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  }

  const minStayHint = () => (s.avail?.rules.minNights > 1 ? `Minimum stay: ${s.avail.rules.minNights} nights.` : '');

  // ---------- guests ----------
  function setGuests(n) {
    const max = s.avail?.rules.maxGuests || 6;
    s.guests = Math.min(max, Math.max(1, n));
    el.gVal.textContent = s.guests;
    el.gMinus.disabled = s.guests <= 1;
    el.gPlus.disabled = s.guests >= max;
    const { checkIn, checkOut } = picker.value;
    if (checkIn && checkOut) onDates(picker.value);
  }
  el.gMinus.addEventListener('click', () => setGuests(s.guests - 1));
  el.gPlus.addEventListener('click', () => setGuests(s.guests + 1));

  // ---------- availability (real time) ----------
  async function loadAvailability() {
    const { ok, data } = await api(`${API}/availability`);
    if (!ok) {
      if (!s.avail) el.cal.innerHTML = '<p class="quote__err">We could not load availability. <button type="button" class="linklike" id="retry">Try again</button> or contact us directly.</p>';
      $('#retry')?.addEventListener('click', loadAvailability);
      return;
    }
    const first = !s.avail;
    s.avail = data;
    const cleared = picker.setData({
      today: data.today, until: data.until, unavailable: new Set(data.unavailableNights),
      minNights: data.rules.minNights, maxNights: data.rules.maxNights, seasonal: data.seasonalMinNights, prices: data.prices || {},
    });
    if (first) { setGuests(s.guests); el.hint.textContent = minStayHint(); applySearch(); }
    if (cleared) showMsg('Those dates were just booked by someone else. Please choose new dates.');
    el.policy.textContent = [data.mode === 'request' ? 'Nothing is charged when you send a request.' : '', data.cancellation ? `Cancellation: ${data.cancellation}` : ''].filter(Boolean).join(' ');
    if (data.whatsappUrl) { el.waLine.hidden = false; el.wa.href = data.whatsappUrl; }
  }
  setInterval(() => { if (!document.hidden && s.state !== 'busy') loadAvailability(); }, 60_000);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) loadAvailability(); });

  // ---------- submit ----------
  el.form.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (s.state !== 'ready') return;
    const f = new FormData(el.form);
    const guest = { name: f.get('name').trim(), email: f.get('email').trim(), phone: f.get('phone').trim(), message: f.get('message').trim() };
    const problems = [];
    if (guest.name.length < 2) problems.push(['name', ERRORS.invalid_name]);
    if (!EMAIL_RE.test(guest.email)) problems.push(['email', ERRORS.invalid_email]);
    if (!f.get('terms')) problems.push(['terms', ERRORS.terms_required]);
    for (const n of ['name', 'email', 'terms']) el.form.elements[n].removeAttribute('aria-invalid');
    if (problems.length) {
      problems.forEach(([n]) => el.form.elements[n].setAttribute('aria-invalid', 'true'));
      el.form.elements[problems[0][0]].focus();
      return showMsg(problems[0][1]);
    }
    showMsg('');
    s.state = 'busy';
    setCta();
    const { checkIn, checkOut } = picker.value;
    const { ok, data } = await api(`${API}/reserve`, { method: 'POST', body: { checkIn, checkOut, guests: s.guests, guest, acceptTerms: true, website: f.get('website'), ...(s.code ? { code: s.code } : {}) } });
    if (!ok) {
      s.state = 'ready';
      setCta();
      showMsg(ERRORS[data.error] || (data.error?.startsWith('code_') || data.error === 'invalid_code' ? codeError(data.error, data.minNights) : ERRORS.network));
      if (data.error === 'unavailable') loadAvailability();
      if (data.error?.startsWith('code_') || data.error === 'invalid_code') { s.code = ''; remember(''); showPromoState(false); }
      return;
    }
    if (data.mode === 'pay' && data.url) { window.location.assign(data.url); return; }
    showConfirmation({ title: 'Request received', intro: 'Thank you. This is not yet a confirmed booking. We will reply to you by email shortly.', ref: data.ref, stay: { checkIn, checkOut, guests: s.guests } });
    picker.clear();
    el.form.reset();
  });

  // ---------- confirmation panel & return from Stripe ----------
  function showConfirmation({ title, intro, ref, stay, total }) {
    el.conf.hidden = false;
    el.conf.innerHTML = `<h3>${esc(title)}</h3><p class="muted">${esc(intro)}</p>${stay ? `<dl>
      ${ref ? `<dt>Reference</dt><dd>${esc(ref)}</dd>` : ''}
      <dt>Check-in</dt><dd>${esc(longDate(stay.checkIn))}</dd><dt>Check-out</dt><dd>${esc(longDate(stay.checkOut))}</dd>
      <dt>Guests</dt><dd>${esc(stay.guests)}</dd>${total ? `<dt>Total</dt><dd>${esc(total)}</dd>` : ''}</dl>` : ''}`;
    el.conf.scrollIntoView({ block: 'center', behavior: 'smooth' });
    el.conf.focus({ preventScroll: true });
  }

  async function handleReturn() {
    const q = new URLSearchParams(location.search);
    const ref = q.get('ref') || '';
    const kind = q.get('booking');
    if (!kind || !/^FDV-[A-Z0-9]{8}$/.test(ref)) return;
    history.replaceState(null, '', location.pathname);
    if (kind === 'cancelled') {
      await api(`/api/bookings/${ref}/release`, { method: 'POST' });
      showConfirmation({ title: 'Payment cancelled', intro: 'No payment was taken and your dates have been released. You can choose your dates again whenever you like.' });
      return loadAvailability();
    }
    showConfirmation({ title: 'Finalising your booking…', intro: 'Your payment is being confirmed. This usually takes a few seconds.' });
    for (let i = 0; i < 20; i++) {
      const { ok, data } = await api(`/api/bookings/${ref}`);
      if (ok && data.status === 'confirmed') {
        return showConfirmation({ title: 'Booking confirmed', intro: 'Thank you! A confirmation email is on its way to you.', ref: data.ref, stay: data, total: money(data.total, data.currency) });
      }
      if (ok && ['cancelled', 'conflict'].includes(data.status)) break;
      await new Promise((r) => setTimeout(r, 2000));
    }
    showConfirmation({ title: 'Payment received', intro: 'We are still finalising your booking. You will receive a confirmation email shortly. If you do not, please contact us and quote your reference: ' + ref });
  }

  // Dates chosen in the home-page search arrive as ?checkIn=…&checkOut=…&guests=…
  function applySearch() {
    const q = new URLSearchParams(location.search);
    // Discount code from a link (?code=INSTA10) or remembered from the home page.
    let code = q.get('code');
    if (!code) { try { code = sessionStorage.getItem('rh_code'); } catch { /* private mode */ } }
    if (code) { promo.input.value = code.toUpperCase(); openPromo(); s.code = code.trim().toUpperCase().slice(0, 30); remember(s.code); promoMsg(`Code ${s.code} will be applied when you choose your dates.`, true); }
    const g = Number(q.get('guests'));
    if (g) setGuests(g);
    const ci = q.get('checkIn'), co = q.get('checkOut');
    if (!/^\d{4}-\d{2}-\d{2}$/.test(ci || '') || !/^\d{4}-\d{2}-\d{2}$/.test(co || '')) return;
    if (!picker.preset(ci, co)) showMsg('Sorry, the dates you searched are not available here. Please choose other dates.');
  }

  setCta();
  loadAvailability().then(handleReturn);
}
