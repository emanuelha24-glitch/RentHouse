// Home page: search all properties for a stay and update each property card with live
// availability and the total price, linking straight to booking with the dates pre-selected.
import { $, $$, api, money } from './util.js';
import { addDays, shortDate } from './calendar.js';
import { enhanceDates } from './date-popover.js';

const REASONS = {
  unavailable: 'Not available for these dates',
  min_nights: (r) => `Minimum stay ${r.minNights} nights`,
  max_nights: 'Stay too long to book online – contact us',
  invalid_guests: 'Too many guests for this apartment',
  too_far: 'Not open for booking yet',
  no_rate: 'Not open online yet – message us',
  past_date: 'Please choose future dates',
  invalid_dates: 'Please check your dates',
};

export function initSearch() {
  const form = $('#search');
  if (!form) return;
  const { checkIn, checkOut, guests } = form.elements;
  const summary = $('#search-summary');
  const grid = $('#pgrid');
  const today = new Date().toLocaleDateString('en-CA', { timeZone: 'Europe/Rome' });

  // Guests dropdown 1..max (largest apartment)
  const max = Number(guests.dataset.max) || 6;
  guests.innerHTML = Array.from({ length: max }, (_, i) => `<option value="${i + 1}">${i + 1} guest${i ? 's' : ''}</option>`).join('');
  guests.value = String(Math.min(2, max));

  checkIn.min = today;
  checkOut.min = addDays(today, 1);
  checkIn.addEventListener('change', () => {
    if (!checkIn.value) return;
    checkOut.min = addDays(checkIn.value, 1);
    if (!checkOut.value || checkOut.value <= checkIn.value) checkOut.value = addDays(checkIn.value, 3);
  });

  // Desktop: the site's own two-month calendar instead of the browser's date picker.
  const dates = enhanceDates(form, {
    checkIn, checkOut, today,
    slugs: $$('input[name="property"]', form).map((r) => r.value).filter(Boolean),
    selected: () => $$('input[name="property"]', form).find((r) => r.checked)?.value || '',
  });

  // ---- Property picker ----
  const pField = $('.search__f--p', form), pBtn = $('#prop-btn'), pPanel = $('#prop-panel'), pValue = $('#prop-value');
  const radios = $$('input[name="property"]', form);
  const selected = () => radios.find((r) => r.checked)?.value || '';
  const openPanel = (open) => {
    pPanel.hidden = !open;
    pBtn.setAttribute('aria-expanded', String(open));
    if (open) (radios.find((r) => r.checked) || radios[0]).focus();
  };
  const syncLabel = () => {
    const r = radios.find((x) => x.checked);
    pValue.textContent = r ? r.closest('.popt').querySelector('strong').textContent : 'All properties';
    $('.search__btn', form).textContent = selected() ? 'Book this property' : 'Search availability';
  };
  pField.addEventListener('click', (e) => { if (!pPanel.contains(e.target)) openPanel(pPanel.hidden); });
  radios.forEach((r) => {
    r.addEventListener('change', syncLabel);
    // Mouse/touch pick closes the list; arrow keys only move the selection.
    r.closest('.popt').addEventListener('click', (e) => { if (e.detail) setTimeout(() => { openPanel(false); pBtn.focus(); }, 0); });
    r.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); openPanel(false); pBtn.focus(); } });
  });
  document.addEventListener('click', (e) => { if (!pField.contains(e.target)) openPanel(false); });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !pPanel.hidden) { openPanel(false); pBtn.focus(); } });

  const cards = () => $$('.pcard', grid);
  const resetCards = () => cards().forEach((card) => {
    card.classList.remove('is-available', 'is-unavailable');
    $('[data-status]', card).textContent = '';
    $('[data-badge]', card).hidden = true;
    const link = $('[data-book]', card);
    link.href = `/properties/${card.dataset.slug}#book`;
    link.textContent = 'Check dates & book';
  });

  async function run({ scroll = true } = {}) {
    const ci = checkIn.value, co = checkOut.value, g = guests.value;
    // One property chosen: go straight to its booking calendar (dates pre-selected if given).
    const slug = selected();
    if (slug) {
      const qs = new URLSearchParams({ guests: g });
      if (ci && co && co > ci) { qs.set('checkIn', ci); qs.set('checkOut', co); }
      location.assign(`/properties/${encodeURIComponent(slug)}?${qs}#book`);
      return;
    }
    if (!ci || !co || co <= ci) {
      summary.textContent = 'Please choose a check-in date and a later check-out date.';
      (ci ? checkOut : checkIn).focus();
      return;
    }
    const btn = $('.search__btn', form);
    btn.disabled = true;
    btn.textContent = 'Searching…';
    const qs = new URLSearchParams({ checkIn: ci, checkOut: co, guests: g });
    const { ok, data } = await api(`/api/search?${qs}`);
    btn.disabled = false;
    btn.textContent = selected() ? 'Book this property' : 'Search availability';
    if (!ok) { summary.textContent = 'We could not check availability right now. Please try again or contact us.'; return; }

    history.replaceState(null, '', `?${qs}#properties`);
    resetCards();
    const bySlug = new Map(data.results.map((r) => [r.slug, r]));
    let available = 0;
    for (const card of cards()) {
      const r = bySlug.get(card.dataset.slug);
      if (!r) continue;
      const status = $('[data-status]', card), badge = $('[data-badge]', card), link = $('[data-book]', card);
      if (r.available) {
        available += 1;
        card.classList.add('is-available');
        badge.hidden = false;
        badge.textContent = 'Available';
        status.textContent = r.total != null
          ? `${money(r.total, r.currency)} total · ${r.nights} night${r.nights > 1 ? 's' : ''}`
          : `${r.nights} nights · price on request`;
        link.href = `/properties/${card.dataset.slug}?${qs}#book`;
        link.textContent = 'Book these dates';
      } else {
        card.classList.add('is-unavailable');
        const reason = REASONS[r.error];
        status.textContent = typeof reason === 'function' ? reason(r) : reason || 'Not available';
        link.href = `/properties/${card.dataset.slug}?guests=${g}#book`;
        link.textContent = 'See other dates';
      }
    }
    // Available apartments first
    cards().sort((a, b) => Number(b.classList.contains('is-available')) - Number(a.classList.contains('is-available')))
      .forEach((c) => grid.append(c));
    const total = cards().length;
    summary.textContent = `${available} of ${total} apartment${total > 1 ? 's' : ''} available · ${shortDate(ci)} – ${shortDate(co)} · ${g} guest${g > 1 ? 's' : ''}`;
    summary.classList.add('is-results');
    $('#change-search').hidden = false;
    grid.classList.add('has-results');
    $('#properties').classList.add('has-search');
    if (scroll) summary.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  form.addEventListener('submit', (e) => { e.preventDefault(); run(); });

  // Restore a shared/bookmarked search: /?checkIn=…&checkOut=…&guests=…
  const q = new URLSearchParams(location.search);
  if (q.get('checkIn') && q.get('checkOut')) {
    checkIn.value = q.get('checkIn');
    checkOut.value = q.get('checkOut');
    dates.sync();
    if (q.get('guests')) guests.value = q.get('guests');
    run({ scroll: false });
  }
}
