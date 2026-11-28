// Booking widget: live availability → quote → guest details → Stripe Checkout (or request).
import { $, esc, money, api, EMAIL_RE } from './util.js';
import { DateRangePicker, shortDate, longDate, diffDays } from './calendar.js';

const ERRORS = {
  unavailable: 'Sorry, those dates are no longer available. Please choose different dates.',
  min_nights: 'Your stay is shorter than the minimum stay for these dates.',
  max_nights: 'Your stay is longer than the maximum we can take online. Please contact us.',
  past_date: 'Please choose a check-in date in the future.',
  too_far: 'Bookings are not open that far ahead yet.',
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
  const s = { avail: null, guests: 2, quote: null, state: 'idle', seq: 0 };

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
      : l.key === 'cleaning' ? 'Cleaning fee'
      : `Tourist tax <small>${l.qty} person-nights × ${money(l.unit, q.currency)}</small>`);
    let html = q.lines.map((l) => `<div class="quote__row"><span>${label(l)}</span><span>${money(l.amount, q.currency)}</span></div>`).join('');
    html += `<div class="quote__row quote__row--total"><span>Total</span><span>${money(q.total, q.currency)}</span></div>`;
    if (q.balance > 0) {
      html += `<div class="quote__row quote__row--due"><span>Due now (${q.depositPercent}%)</span><span>${money(q.dueNow, q.currency)}</span></div>`
        + `<div class="quote__row"><span>Balance</span><span>${money(q.balance, q.currency)}</span></div>`;
    }
    if (q.touristTaxNote) {
      const t = q.touristTaxNote;
      html += `<p class="quote__note">Local tourist tax of ${money(t.perPersonPerNight, q.currency)} per person per night${t.maxNights ? ` (up to ${t.maxNights} nights)` : ''} is paid at the apartment and is not included above.</p>`;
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
    const { ok, status, data } = await api(`${API}/quote`, { method: 'POST', body: { checkIn, checkOut, guests: s.guests } });
    if (seq !== s.seq) return; // a newer selection superseded this one
    if (!ok) {
      s.state = 'error';
      el.quote.innerHTML = `<p class="quote__err" role="alert">${esc(ERRORS[data.error] || ERRORS.network)}</p>`;
      if (status === 409) loadAvailability();
      return setCta();
    }
    s.state = 'ready';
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
      minNights: data.rules.minNights, maxNights: data.rules.maxNights, seasonal: data.seasonalMinNights,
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
    const { ok, data } = await api(`${API}/reserve`, { method: 'POST', body: { checkIn, checkOut, guests: s.guests, guest, acceptTerms: true, website: f.get('website') } });
    if (!ok) {
      s.state = 'ready';
      setCta();
      showMsg(ERRORS[data.error] || ERRORS.network);
      if (data.error === 'unavailable') loadAvailability();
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
    const g = Number(q.get('guests'));
    if (g) setGuests(g);
    const ci = q.get('checkIn'), co = q.get('checkOut');
    if (!/^\d{4}-\d{2}-\d{2}$/.test(ci || '') || !/^\d{4}-\d{2}-\d{2}$/.test(co || '')) return;
    if (!picker.preset(ci, co)) showMsg('Sorry, the dates you searched are not available here. Please choose other dates.');
  }

  setCta();
  loadAvailability().then(handleReturn);
}
