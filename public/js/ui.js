// Page chrome: header, mobile menu, reveal animations, sticky CTA, lightbox, map, contact form.
import { $, $$, api, EMAIL_RE } from './util.js';
import { getConsent, setConsent, onConsent } from './consent.js';

export function initHeader() {
  const header = $('.site-header');
  const nav = $('#nav');
  const btn = $('.menu-btn');
  if (!header) return;
  const onScroll = () => header.classList.toggle('is-solid', window.scrollY > 40 || nav?.classList.contains('is-open') || header.dataset.solid === '1');
  if (header.classList.contains('is-solid')) header.dataset.solid = '1';
  onScroll();
  window.addEventListener('scroll', onScroll, { passive: true });
  if (!btn) return;
  const toggle = (open) => { btn.setAttribute('aria-expanded', String(open)); nav.classList.toggle('is-open', open); onScroll(); };
  btn.addEventListener('click', () => toggle(btn.getAttribute('aria-expanded') !== 'true'));
  nav.addEventListener('click', (e) => { if (e.target.closest('a')) toggle(false); });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') toggle(false); });
  window.matchMedia('(min-width: 980px)').addEventListener?.('change', () => toggle(false));
}

export function initReveal() {
  const items = $$('.reveal');
  if (!('IntersectionObserver' in window) || !items.length) { document.documentElement.classList.remove('js'); return; }
  const io = new IntersectionObserver((entries) => entries.forEach((en) => { if (en.isIntersecting) { en.target.classList.add('is-in'); io.unobserve(en.target); } }), { threshold: 0.12 });
  items.forEach((i) => io.observe(i));
}

export function initStickyCta() {
  const cta = $('.sticky-cta');
  const zones = $$('[data-hide-sticky]'); // hide the floating button while a booking area is on screen
  if (!cta || !zones.length || !('IntersectionObserver' in window)) return;
  const hidden = new Set();
  const io = new IntersectionObserver((entries) => {
    entries.forEach((e) => (e.isIntersecting ? hidden.add(e.target) : hidden.delete(e.target)));
    cta.classList.toggle('is-on', hidden.size === 0);
  });
  zones.forEach((n) => io.observe(n));
}

export function initLightbox() {
  const dlg = $('#lightbox');
  if (!dlg) return;
  const img = $('img', dlg), cap = $('figcaption', dlg);
  let items = [], i = 0;
  const show = (n) => {
    i = (n + items.length) % items.length;
    const it = items[i].dataset;
    img.src = it.full; img.alt = it.alt || '';
    cap.textContent = [it.caption || it.alt || '', items.length > 1 ? `${i + 1} / ${items.length}` : ''].filter(Boolean).join('  ·  ');
  };
  // Any [data-full] photo opens the viewer; arrows move within its own group (e.g. one area).
  document.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-full]');
    if (!btn) return;
    items = $$('[data-full]', btn.closest('[data-photo-group]') || document);
    show(items.indexOf(btn));
    dlg.showModal();
  });
  $('.lb-close', dlg).addEventListener('click', () => dlg.close());
  $('.lb-prev', dlg).addEventListener('click', () => show(i - 1));
  $('.lb-next', dlg).addEventListener('click', () => show(i + 1));
  dlg.addEventListener('click', (e) => { if (e.target === dlg) dlg.close(); });
  dlg.addEventListener('keydown', (e) => { if (e.key === 'ArrowLeft') show(i - 1); if (e.key === 'ArrowRight') show(i + 1); });
  // Swipe on phones
  let x0 = null;
  dlg.addEventListener('touchstart', (e) => { x0 = e.touches[0].clientX; }, { passive: true });
  dlg.addEventListener('touchend', (e) => {
    if (x0 === null) return;
    const dx = e.changedTouches[0].clientX - x0;
    if (Math.abs(dx) > 40) show(i + (dx < 0 ? 1 : -1));
    x0 = null;
  });
}

export function initMap() {
  const box = $('#map');
  if (!box) return;
  const placeholder = box.innerHTML;
  const load = () => {
    if ($('iframe', box)) return;
    const f = document.createElement('iframe');
    f.src = box.dataset.src;
    f.title = 'Map showing the location of the apartment';
    f.loading = 'lazy';
    f.referrerPolicy = 'no-referrer-when-downgrade';
    box.replaceChildren(f);
  };
  const restore = () => { box.innerHTML = placeholder; $('#load-map', box).addEventListener('click', () => setConsent({ maps: true })); };
  $('#load-map', box).addEventListener('click', () => setConsent({ maps: true }));
  onConsent((c) => { if (c.maps) load(); else if ($('iframe', box)) restore(); });
}

export function initContactForm() {
  const form = $('#contact-form');
  if (!form) return;
  const msg = $('#contact-msg');
  const say = (t, ok) => { msg.hidden = !t; msg.textContent = t; msg.classList.toggle('is-ok', !!ok); };
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const f = new FormData(form);
    const body = { name: f.get('name').trim(), email: f.get('email').trim(), message: f.get('message').trim(), consent: !!f.get('consent'), website: f.get('website'), property: f.get('property') || '' };
    if (body.name.length < 2 || !EMAIL_RE.test(body.email) || body.message.length < 5) return say('Please fill in your name, a valid email and a message.');
    if (!body.consent) return say('Please tick the box to agree to the use of your details.');
    const btn = $('button[type="submit"]', form);
    btn.disabled = true;
    const { ok, data } = await api('/api/contact', { method: 'POST', body });
    btn.disabled = false;
    if (ok) { form.reset(); say('Thank you! Your message has been sent. We will reply by email soon.', true); }
    else say(data.error === 'rate_limited' ? 'Too many messages. Please try again later.' : 'Sorry, we could not send your message. Please try again or use another contact option.');
  });
}
