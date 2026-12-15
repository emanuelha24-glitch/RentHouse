// Desktop only: replaces the browser's built-in date picker in the home search bar with the
// site's own two-month range calendar. Phones keep their native picker (it works best there).
import { $ } from './util.js';
import { DateRangePicker, addDays, shortDate } from './calendar.js';

const DESKTOP = '(min-width: 720px) and (pointer: fine)';

// Availability + nightly prices per property, loaded once per page view.
const cache = new Map();
const loadAvail = (slug) => {
  if (!cache.has(slug)) {
    cache.set(slug, fetch(`/api/properties/${encodeURIComponent(slug)}/availability`, { headers: { Accept: 'application/json' } })
      .then((r) => (r.ok ? r.json() : null)).catch(() => null));
  }
  return cache.get(slug);
};

export function enhanceDates(form, { checkIn, checkOut, today, slugs = [], selected = () => '' }) {
  if (!window.matchMedia(DESKTOP).matches) return { sync() {} };

  const fields = [checkIn, checkOut].map((input, i) => {
    const wrap = input.closest('.search__f');
    const label = wrap.querySelector('span');
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'search__date';
    btn.setAttribute('aria-haspopup', 'dialog');
    btn.setAttribute('aria-expanded', 'false');
    btn.setAttribute('aria-controls', 'date-pop');
    label.id ||= `date-label-${i}`;
    btn.setAttribute('aria-labelledby', label.id);
    input.type = 'hidden'; // keeps the YYYY-MM-DD value the search uses
    input.after(btn);
    // The whole field is clickable (the field is a <label>, so stop it re-focusing the input).
    wrap.addEventListener('click', (e) => { e.preventDefault(); open(i === 0 ? 'in' : 'out'); });
    return { input, wrap, btn };
  });

  const pop = document.createElement('div');
  pop.id = 'date-pop';
  pop.className = 'date-pop';
  pop.setAttribute('role', 'dialog');
  pop.setAttribute('aria-label', 'Choose your check-in and check-out dates');
  pop.hidden = true;
  pop.innerHTML = `
    <div class="date-pop__head">
      <p class="date-pop__title">Select your dates</p>
      <p class="date-pop__sum" aria-live="polite"></p>
    </div>
    <p class="date-pop__note" hidden>Lowest price per night across our apartments.</p>
    <div class="calendar date-pop__cal"></div>
    <div class="date-pop__foot">
      <p class="date-pop__hint" role="status"></p>
      <button type="button" class="linklike date-pop__clear">Clear dates</button>
      <button type="button" class="btn btn--dark btn--sm date-pop__done">Done</button>
    </div>`;
  form.append(pop);

  const sum = $('.date-pop__sum', pop);
  const hint = $('.date-pop__hint', pop);
  let closeTimer = null;

  const picker = new DateRangePicker($('.date-pop__cal', pop), {
    months: 1,
    onChange: ({ checkIn: ci, checkOut: co }) => {
      checkIn.value = ci || '';
      checkOut.value = co || '';
      hint.textContent = ci && !co ? 'Now choose your check-out date.' : '';
      sync();
      clearTimeout(closeTimer);
      if (ci && co) closeTimer = setTimeout(() => close(true), 350);
    },
    onHint: (t) => { hint.textContent = t; },
  });
  const base = { today, until: addDays(today, 540), unavailable: new Set(), minNights: 1, maxNights: 60, seasonal: [], prices: {} };
  picker.setData(base);
  const note = $('.date-pop__note', pop);

  // Show nightly prices under each date: the chosen property's own prices and booked nights,
  // or with "All properties" the lowest price per night (a night is shown as booked only when every property is booked).
  let loadId = 0;
  async function loadPrices() {
    const slug = selected();
    const want = slug ? [slug] : slugs;
    const id = ++loadId;
    const list = (await Promise.all(want.map(loadAvail))).filter(Boolean);
    if (id !== loadId || !list.length) return;
    const prices = {};
    for (const a of list) for (const [d, p] of Object.entries(a.prices || {})) if (!(prices[d] <= p)) prices[d] = p;
    const busySets = list.map((a) => new Set(a.unavailableNights || []));
    const unavailable = new Set([...busySets[0]].filter((d) => busySets.every((s) => s.has(d))));
    const until = list.map((a) => a.until).sort().at(-1) || base.until;
    note.hidden = Boolean(slug) || list.length < 2 || !Object.keys(prices).length;
    picker.setData({ ...base, until, unavailable, prices,
      minNights: slug ? list[0].rules?.minNights || 1 : 1,
      maxNights: slug ? list[0].rules?.maxNights || 60 : 60,
      seasonal: slug ? list[0].seasonalMinNights || [] : [] });
  }
  form.addEventListener('change', (e) => { if (e.target.name === 'property') loadPrices(); });
  loadPrices();

  function sync() {
    const ci = checkIn.value, co = checkOut.value;
    fields[0].btn.textContent = ci ? shortDate(ci) : 'Add date';
    fields[1].btn.textContent = co ? shortDate(co) : 'Add date';
    fields.forEach((f) => f.btn.classList.toggle('is-empty', !f.input.value));
    const nights = ci && co ? Math.round((Date.parse(co) - Date.parse(ci)) / 864e5) : 0;
    sum.textContent = nights ? `${nights} night${nights > 1 ? 's' : ''}` : '';
  }

  function open(which) {
    clearTimeout(closeTimer);
    const ci = checkIn.value, co = checkOut.value;
    if (ci && co) picker.preset(ci, co);
    hint.textContent = which === 'out' && !ci ? 'Choose your check-in date first.' : '';
    // Align the calendar under the check-in field.
    pop.style.left = `${fields[0].wrap.offsetLeft}px`;
    pop.hidden = false;
    fields.forEach((f, i) => {
      f.btn.setAttribute('aria-expanded', 'true');
      f.wrap.classList.toggle('is-active', (which === 'in') === (i === 0));
    });
    requestAnimationFrame(() => {
      pop.querySelector('.day[tabindex="0"]')?.focus({ preventScroll: true });
      const r = pop.getBoundingClientRect();
      if (r.bottom > window.innerHeight - 12) window.scrollBy({ top: r.bottom - window.innerHeight + 24, behavior: 'smooth' });
    });
  }

  function close(focusNext = false) {
    if (pop.hidden) return;
    pop.hidden = true;
    fields.forEach((f) => { f.btn.setAttribute('aria-expanded', 'false'); f.wrap.classList.remove('is-active'); });
    if (focusNext) form.querySelector('select[name="guests"]')?.focus();
  }

  $('.date-pop__done', pop).addEventListener('click', () => close(true));
  $('.date-pop__clear', pop).addEventListener('click', () => { picker.clear(); hint.textContent = ''; });
  pop.addEventListener('click', (e) => e.stopPropagation());
  document.addEventListener('click', (e) => { if (!fields.some((f) => f.wrap.contains(e.target))) close(); });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !pop.hidden) { close(); fields[0].btn.focus(); } });

  sync();
  return { sync };
}
