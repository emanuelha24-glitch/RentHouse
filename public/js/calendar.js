// Accessible check-in / check-out range picker. Dates are "YYYY-MM-DD" strings (no timezone drift).
// Calendar days are NIGHTS: a stay of 20 → 23 occupies nights 20, 21, 22; check-out may fall on
// a day that is booked as someone else's check-in (same-day turnover).
const pad = (n) => String(n).padStart(2, '0');
const utc = (s) => Date.parse(`${s}T00:00:00Z`);
export const addDays = (s, n) => new Date(utc(s) + n * 864e5).toISOString().slice(0, 10);
export const diffDays = (a, b) => Math.round((utc(b) - utc(a)) / 864e5);

const dayFmt = new Intl.DateTimeFormat('en-GB', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });
const monthFmt = new Intl.DateTimeFormat('en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' });
const shortFmt = new Intl.DateTimeFormat('en-GB', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
export const longDate = (s) => dayFmt.format(new Date(`${s}T12:00:00Z`));
export const shortDate = (s) => shortFmt.format(new Date(`${s}T12:00:00Z`));

const monthStart = (s) => `${s.slice(0, 7)}-01`;
const addMonths = (s, n) => { const d = new Date(utc(monthStart(s))); d.setUTCMonth(d.getUTCMonth() + n); return d.toISOString().slice(0, 10); };

export class DateRangePicker {
  constructor(root, { onChange, onHint, months = 0 }) {
    this.months = months; // 0 = automatic (1 on phones, 2 on wider screens)
    this.root = root;
    this.onChange = onChange;
    this.onHint = onHint || (() => {});
    this.checkIn = null;
    this.checkOut = null;
    this.data = null;
    this.view = null;
    this.focusDate = null;
    root.addEventListener('click', (e) => this._click(e));
    root.addEventListener('keydown', (e) => this._key(e));
    window.matchMedia('(min-width: 720px)').addEventListener?.('change', () => this.render());
  }

  get value() { return { checkIn: this.checkIn, checkOut: this.checkOut }; }

  /** data: { today, until, unavailable:Set, minNights, maxNights, seasonal:[{from,to,minNights}] }. Returns true if the selection was cleared. */
  setData(data) {
    this.data = data;
    this.view ||= monthStart(data.today);
    let cleared = false;
    if (this.checkIn && !this._nightFree(this.checkIn)) cleared = true;
    if (this.checkIn && this.checkOut) {
      for (let d = this.checkIn; d < this.checkOut; d = addDays(d, 1)) if (data.unavailable.has(d)) cleared = true;
    }
    if (cleared) { this.checkIn = this.checkOut = null; }
    this.render();
    if (cleared) this.onChange(this.value);
    return cleared;
  }

  /** Selects a stay programmatically. Returns false if the dates are not selectable. */
  preset(checkIn, checkOut) {
    if (!this.data || !this._state(checkIn).ok) return false;
    this.checkIn = checkIn; this.checkOut = null;
    if (!(checkOut > checkIn) || !this._state(checkOut).ok) { this.checkIn = null; this.render(); return false; }
    this.checkOut = checkOut;
    this.view = `${checkIn.slice(0, 7)}-01`;
    this.render();
    this.onChange(this.value);
    return true;
  }

  clear() { this.checkIn = this.checkOut = null; this.render(); this.onChange(this.value); }

  _nightFree(d) { const { today, until, unavailable } = this.data; return d >= today && d <= until && !unavailable.has(d); }

  _minNights(checkIn) {
    const seasonal = (this.data.seasonal || []).find((s) => checkIn >= s.from && checkIn <= s.to);
    return Math.max(this.data.minNights, seasonal?.minNights || 0);
  }

  /** Latest valid check-out for the chosen check-in (end of the free run, capped by max stay). */
  _maxOut(checkIn) {
    let out = checkIn;
    for (let k = 1; k <= this.data.maxNights; k++) {
      if (this.data.unavailable.has(addDays(checkIn, k - 1))) break;
      out = addDays(checkIn, k);
    }
    return out;
  }

  /** { ok, reason } for a clicked / rendered day. */
  _state(d) {
    const { today, until, unavailable } = this.data;
    if (d < today) return { ok: false, reason: '' };
    if (this.checkIn && !this.checkOut) {
      if (d === this.checkIn) return { ok: true };
      if (d < this.checkIn) return this._nightFree(d) ? { ok: true } : { ok: false, reason: 'That date is not available.' };
      const min = this._minNights(this.checkIn);
      if (d < addDays(this.checkIn, min)) return { ok: false, reason: `Minimum stay for these dates is ${min} night${min > 1 ? 's' : ''}.` };
      if (d > this._maxOut(this.checkIn)) {
        const blocked = [...Array(this.data.maxNights)].some((_, k) => unavailable.has(addDays(this.checkIn, k)) && addDays(this.checkIn, k) < d);
        return { ok: false, reason: blocked ? 'Your stay would include nights that are already booked.' : `Maximum stay is ${this.data.maxNights} nights.` };
      }
      return { ok: true };
    }
    return this._nightFree(d) ? { ok: true } : { ok: false, reason: d > until ? 'Bookings are not open that far ahead yet.' : 'That date is not available.' };
  }

  _pick(d) {
    const st = this._state(d);
    if (!st.ok) { this.onHint(st.reason); return; }
    if (this.checkIn && !this.checkOut && d > this.checkIn) this.checkOut = d;
    else if (d === this.checkIn && !this.checkOut) { this.checkIn = null; }
    else { this.checkIn = d; this.checkOut = null; }
    this.focusDate = d;
    this.render();
    this.onChange(this.value);
  }

  _click(e) {
    const nav = e.target.closest('[data-nav]');
    if (nav && !nav.disabled) { this.view = addMonths(this.view, Number(nav.dataset.nav)); this.render(); return; }
    const day = e.target.closest('.day');
    if (day) this._pick(day.dataset.date);
  }

  _key(e) {
    const day = e.target.closest?.('.day');
    if (!day) return;
    const step = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 }[e.key];
    if (!step) return;
    e.preventDefault();
    const next = addDays(day.dataset.date, step);
    if (next < this.data.today || next > addDays(this.data.until, 1)) return;
    this.focusDate = next;
    const n = this._monthsShown();
    if (next < this.view) this.view = monthStart(next);
    else if (next >= addMonths(this.view, n)) this.view = addMonths(monthStart(next), -(n - 1));
    this.render();
  }

  _monthsShown() { return this.months || (window.matchMedia('(min-width: 720px)').matches ? 2 : 1); }

  _monthHTML(first) {
    const [y, m] = first.split('-').map(Number);
    const offset = (new Date(Date.UTC(y, m - 1, 1)).getUTCDay() + 6) % 7;
    const days = new Date(Date.UTC(y, m, 0)).getUTCDate();
    const { today, unavailable } = this.data;
    let html = `<div class="cal__month"><div class="cal__title" id="m-${first}">${monthFmt.format(new Date(`${first}T12:00:00Z`))}</div>`
      + '<div class="cal__grid" role="group" aria-labelledby="m-' + first + '">'
      + ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].map((d) => `<span class="cal__dow" aria-hidden="true">${d}</span>`).join('')
      + '<span></span>'.repeat(offset);
    for (let n = 1; n <= days; n++) {
      const d = `${y}-${pad(m)}-${pad(n)}`;
      const st = this._state(d);
      const isStart = d === this.checkIn, isEnd = d === this.checkOut;
      const inRange = this.checkIn && this.checkOut && d > this.checkIn && d < this.checkOut;
      const cls = ['day',
        d < today && 'is-past',
        !st.ok && unavailable.has(d) && d >= today && 'is-busy',
        d === today && 'is-today',
        isStart && 'is-start', isEnd && 'is-end', inRange && 'is-range'].filter(Boolean).join(' ');
      const status = isStart ? 'check-in' : isEnd ? 'check-out' : st.ok ? 'available' : unavailable.has(d) ? 'unavailable' : 'not selectable';
      const price = this._nightFree(d) ? (this.data.prices || {})[d] : null;
      html += `<button type="button" class="${cls}${price ? ' has-price' : ''}" data-date="${d}" tabindex="-1" aria-disabled="${!st.ok}" aria-pressed="${isStart || isEnd}" aria-label="${longDate(d)}, ${status}${price ? `, €${price} per night` : ''}"><span class="day__n">${n}</span>${price ? `<span class="day__p" aria-hidden="true">€${price}</span>` : ''}</button>`;
    }
    return `${html}</div></div>`;
  }

  render() {
    if (!this.data) return;
    const hadFocus = this.root.contains(document.activeElement); // capture before the DOM is replaced
    const n = this._monthsShown();
    const first = monthStart(this.data.today);
    const lastView = addMonths(monthStart(this.data.until), -(n - 1));
    const months = [...Array(n)].map((_, i) => this._monthHTML(addMonths(this.view, i))).join('');
    this.root.innerHTML = `<div class="cal__top">
        <button type="button" class="cal__nav" data-nav="-1" aria-label="Previous month" ${this.view <= first ? 'disabled' : ''}>‹</button>
        <button type="button" class="cal__nav" data-nav="1" aria-label="Next month" ${this.view >= lastView ? 'disabled' : ''}>›</button>
      </div><div class="cal__months">${months}</div>`;
    // Roving tabindex: exactly one day is in the tab order.
    const target = (this.focusDate && this.root.querySelector(`[data-date="${this.focusDate}"]`))
      || (this.checkIn && this.root.querySelector(`[data-date="${this.checkIn}"]`))
      || this.root.querySelector('.day[aria-disabled="false"]');
    if (target) {
      target.tabIndex = 0;
      if (hadFocus) target.focus({ preventScroll: true });
    }
  }
}
