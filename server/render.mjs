// Server-side rendering of the company home page, property pages and legal pages.
// All content comes from config/company.json and config/properties/*.json — nothing is invented.
import fs from 'node:fs';
import path from 'node:path';
import { env, paymentsReady } from './lib/env.mjs';
import { company, properties, whatsappUrl } from './lib/config.mjs';
import { pricingReady, bookingRules } from './lib/pricing.mjs';
import { todayIn } from './lib/dates.mjs';

export const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const ld = (data) => JSON.stringify(data).replaceAll('<', '\\u003c');

const ICONS = {
  terrace: '<path d="M3 20h18M5 20V10l7-6 7 6v10M9 20v-6h6v6"/>',
  bed: '<path d="M3 18v-8a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2v8M3 14h18M3 18v2m18-2v2M7 8V6h4v2"/>',
  bath: '<path d="M4 12h16v3a4 4 0 0 1-4 4H8a4 4 0 0 1-4-4v-3zM6 12V6a2 2 0 0 1 4 0M7 19l-1 2m11-2 1 2"/>',
  kitchen: '<path d="M6 3v8a2 2 0 0 0 2 2v8M10 3v6M6 7h4M17 3c-2 2-2 6 0 8v10"/>',
  wash: '<rect x="4" y="3" width="16" height="18" rx="2"/><circle cx="12" cy="13" r="4"/><path d="M8 6.5h.01M11 6.5h.01"/>',
  dryer: '<rect x="4" y="3" width="16" height="18" rx="2"/><circle cx="12" cy="13" r="4"/><path d="M10 13c1-1.5 3 1.5 4 0"/>',
  key: '<circle cx="8" cy="14" r="4"/><path d="m11 11 9-9M17 5l3 3M14 8l2 2"/>',
  quiet: '<path d="M12 21s-7-6.2-7-11a7 7 0 0 1 14 0c0 4.8-7 11-7 11z"/><circle cx="12" cy="10" r="2.5"/>',
  wifi: '<path d="M2 9a15 15 0 0 1 20 0M5 12.5a10 10 0 0 1 14 0M8.5 16a5 5 0 0 1 7 0M12 19.5h.01"/>',
  ac: '<path d="M12 2v20M4.9 4.9l14.2 14.2M2 12h20M4.9 19.1 19.1 4.9"/>',
};
const icon = (name) => `<svg class="ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICONS[name] || ICONS.key}</svg>`;

const brand = company.brand;
const MARK = '<img class="mark" src="/brand/renthouse-mark.png" width="151" height="190" alt="" aria-hidden="true">';
const MARK_WHITE = '<img class="mark" src="/brand/renthouse-mark-white.png" width="151" height="190" alt="" aria-hidden="true">';

// ---------- property helpers ----------
const addressLine = (c) => [c.address.street, [c.address.postalCode, c.address.city].filter(Boolean).join(' '), 'Italy'].filter(Boolean).join(', ');
const imagesOf = (c) => (c.images || []).filter((i) => i.file && fs.existsSync(path.join(env.publicDir, 'images', i.file)));
const realImagesOf = (c) => imagesOf(c).filter((i) => !i.placeholder);
const heroOf = (c) => { const im = realImagesOf(c); return im.find((i) => i.hero) || im[0] || null; };
const instant = (c) => paymentsReady() && pricingReady(c) && bookingRules(c).maxGuests;
const money0 = (v, cur = 'EUR') => new Intl.NumberFormat('en-IE', { style: 'currency', currency: cur, maximumFractionDigits: 0 }).format(v);
const fromPrice = (c) => {
  if (!pricingReady(c)) return null;
  const today = todayIn();
  const all = [Number(c.rates.baseNightly), ...(c.rates.seasonal || []).filter((s) => s.to >= today).map((s) => Number(s.nightly))].filter((n) => n > 0);
  return all.length ? Math.min(...all) : null;
};
const facts = (c) => {
  const p = c.property || {};
  return [p.bedrooms && `${p.bedrooms} bedroom${p.bedrooms > 1 ? 's' : ''}`, p.bathrooms && `${p.bathrooms} bathroom${p.bathrooms > 1 ? 's' : ''}`,
    p.maxGuests && `Up to ${p.maxGuests} guests`].filter(Boolean);
};

// Responsive <img>: srcset when a smaller version exists, intrinsic size to avoid layout shift.
const imgTag = (i, { cls = '', sizes = '100vw', eager = false } = {}) => {
  const src = `/images/${esc(i.file)}`;
  const srcset = i.small && i.width ? ` srcset="/images/${esc(i.small)} 600w, ${src} ${Number(i.width)}w" sizes="${sizes}"` : '';
  const dims = i.width && i.height ? ` width="${Number(i.width)}" height="${Number(i.height)}"` : '';
  const load = eager ? ' fetchpriority="high"' : ' loading="lazy"';
  return `<img${cls ? ` class="${cls}"` : ''} src="${src}"${srcset}${dims} alt="${esc(i.alt || '')}"${load} decoding="async">`;
};
const preload = (i, sizes) => (i
  ? `<link rel="preload" as="image" href="/images/${esc(i.file)}"${i.small && i.width ? ` imagesrcset="/images/${esc(i.small)} 600w, /images/${esc(i.file)} ${Number(i.width)}w" imagesizes="${sizes}"` : ''}>`
  : '');
const ogImage = (i) => (i
  ? `<meta property="og:image" content="${esc(env.siteUrl)}/images/${esc(i.og || i.file)}"><meta property="og:image:alt" content="${esc(i.alt || '')}">`
  : '');

// ---------- shared components ----------
function header(kind) {
  const nav = {
    home: [['#properties', 'Properties'], ['#how', 'How it works'], ['#why-direct', 'Why direct'], ['#faq', 'FAQ'], ['#contact', 'Contact']],
    property: [['/#properties', 'All properties'], ['#apartment', 'Apartment'], ['#gallery', 'Gallery'], ['#location', 'Location'], ['#faq', 'FAQ']],
    legal: [['/#properties', 'Properties'], ['/#how', 'How it works'], ['/#contact', 'Contact']],
  }[kind];
  const cta = kind === 'property' ? '#book' : kind === 'home' ? '#search' : '/#search';
  return `<header class="site-header${kind === 'legal' ? ' is-solid' : ''}${kind === 'home' ? ' site-header--home' : ''}" id="top"><div class="wrap header__in">
    <a class="brand" href="/" aria-label="${esc(brand.name)}, home">
      <img class="brand__logo brand__logo--light" src="/brand/renthouse-horizontal-white.png" width="793" height="174" alt="${esc(brand.name)}">
      <img class="brand__logo brand__logo--dark" src="/brand/renthouse-horizontal.png" width="793" height="174" alt="" aria-hidden="true">
    </a>
    <nav id="nav" class="nav" aria-label="Main">${nav.map(([h, t]) => `<a href="${h}">${t}</a>`).join('')}</nav>
    <a class="btn btn--gold btn--sm header__cta" href="${cta}">Book Direct</a>
    <button type="button" class="menu-btn" aria-expanded="false" aria-controls="nav"><span class="sr">Menu</span><i></i><i></i></button>
  </div></header>`;
}

function footer() {
  const l = company.legal || {}, s = company.social || {}, c = company.contact || {};
  const social = [['Instagram', s.instagram], ['Facebook', s.facebook]].filter(([, u]) => u)
    .map(([n, u]) => `<a href="${esc(u)}" rel="noopener" target="_blank">${n}</a>`).join('');
  const details = [l.businessName, l.businessAddress, l.vatNumber && `VAT ${l.vatNumber}`].filter(Boolean);
  const contact = [c.email && `<a href="mailto:${esc(c.email)}">${esc(c.email)}</a>`, whatsappUrl() && `<a href="${esc(whatsappUrl())}" target="_blank" rel="noopener">WhatsApp</a>`].filter(Boolean);
  return `<footer class="footer"><div class="wrap footer__grid">
    <div><img class="footer__logo" src="/brand/renthouse-logo-white.png" width="690" height="501" alt="${esc(brand.name)} – ${esc(brand.tagline || '')}" loading="lazy">
      <p>Short-term rental apartments, booked direct.</p>
      ${details.length ? `<p class="muted">${details.map(esc).join(' · ')}</p>` : ''}${contact.length ? `<p>${contact.join(' · ')}</p>` : ''}</div>
    <nav aria-label="Our properties"><p class="footer__h">Properties</p>${properties.map((p) => `<a href="/properties/${p.slug}">${esc(p.name)}</a>`).join('')}</nav>
    <nav aria-label="Company"><p class="footer__h">${esc(brand.name)}</p><a href="/#search">Book direct</a><a href="/#how">How it works</a><a href="/#contact">Contact</a>${social}</nav>
    <nav aria-label="Legal"><p class="footer__h">Legal</p><a href="/privacy">Privacy Policy</a><a href="/terms">Terms &amp; Conditions</a><button type="button" class="linklike" data-open-consent>Cookie settings</button></nav>
  </div><div class="wrap footer__base"><p>© ${new Date().getFullYear()} ${esc(l.businessName || brand.name)}. All rights reserved.</p></div></footer>`;
}

const contactButtons = (c) => {
  const k = company.contact || {};
  const out = [];
  const wa = whatsappUrl(c ? `Hello! I'd like to ask about ${c.name}.` : `Hello ${brand.name}! I have a question about a stay.`);
  if (wa) out.push(`<a class="btn btn--wa" href="${esc(wa)}" target="_blank" rel="noopener">WhatsApp us</a>`);
  if (k.email) out.push(`<a class="btn btn--ghost" href="mailto:${esc(k.email)}">${esc(k.email)}</a>`);
  if (k.phone) out.push(`<a class="btn btn--ghost" href="tel:${esc(String(k.phone).replace(/[^\d+]/g, ''))}">${esc(k.phone)}</a>`);
  return out.join('') || '<p class="muted">Send us a message with the form and we will reply by email.</p>';
};

const reviewCards = (list, withProperty = false) => `<div class="reviews">${list.map((r) => `
  <figure class="review card reveal">
    ${r.rating ? `<div class="stars" role="img" aria-label="${esc(r.rating)} out of 5">${'★'.repeat(Math.round(r.rating))}</div>` : ''}
    <blockquote><p>${esc(r.text)}</p></blockquote>
    <figcaption><strong>${esc(r.author)}</strong>${r.origin ? `, ${esc(r.origin)}` : ''}${r.date ? ` · ${esc(r.date)}` : ''}${r.source ? ` · via ${r.url ? `<a href="${esc(r.url)}" rel="noopener nofollow" target="_blank">${esc(r.source)}</a>` : esc(r.source)}` : ''}${withProperty && r.property ? `<br><a href="/properties/${esc(r.slug)}">${esc(r.property)}</a>` : ''}</figcaption>
  </figure>`).join('')}</div>`;

const faqHtml = (items) => items.map(([q, a]) => `<details class="faq__item"><summary>${esc(q)}</summary><p>${esc(a)}</p></details>`).join('');

// ---------- home page components ----------
/** Options for the "Property" picker in the booking bar. */
function propertyOptions() {
  const thumb = (c) => {
    const h = heroOf(c);
    return h ? `<img src="/images/${esc(h.small || h.file)}" alt="" width="56" height="56" loading="lazy" decoding="async">` : MARK;
  };
  const opt = (value, name, sub, media, checked) => `<label class="popt">
      <input type="radio" name="property" value="${esc(value)}"${checked ? ' checked' : ''}>
      <span class="popt__media">${media}</span>
      <span class="popt__text"><strong>${esc(name)}</strong><small>${esc(sub)}</small></span>
    </label>`;
  return opt('', 'All properties', `${properties.length} apartment${properties.length > 1 ? 's' : ''} · compare availability`, '<span class="popt__all" aria-hidden="true">✦</span>', true)
    + properties.map((c) => opt(c.slug, c.name, [c.city || c.address.city, ...facts(c).slice(0, 2)].join(' · '), thumb(c), false)).join('');
}

function propertyCard(c) {
  const h = heroOf(c);
  const from = fromPrice(c);
  return `<article class="pcard reveal" data-slug="${esc(c.slug)}">
    <a class="pcard__media" href="/properties/${esc(c.slug)}" tabindex="-1" aria-hidden="true">
      ${h ? imgTag(h, { sizes: '(min-width: 980px) 380px, (min-width: 720px) 50vw, 100vw' }) : `<span class="pcard__ph">${MARK}</span>`}
      <span class="pcard__badge" data-badge hidden></span>
    </a>
    <div class="pcard__body">
      <p class="pcard__city">${esc(c.city || c.address.city)}</p>
      <h3 class="pcard__name"><a href="/properties/${esc(c.slug)}">${esc(c.name)}</a></h3>
      ${c.summary ? `<p class="pcard__sum">${esc(c.summary)}</p>` : ''}
      <ul class="pcard__facts">${facts(c).map((f) => `<li>${esc(f)}</li>`).join('')}</ul>
      <div class="pcard__foot">
        <p class="pcard__price" data-price>${from ? `From <strong>${money0(from, c.rates.currency)}</strong> / night` : 'Price on request'}</p>
        <p class="pcard__status" data-status aria-live="polite"></p>
      </div>
      <a class="btn btn--dark btn--block" href="/properties/${esc(c.slug)}#book" data-book>Check dates &amp; book</a>
    </div>
  </article>`;
}

function homeReviews() {
  const all = properties.flatMap((p) => (p.reviews || []).map((r) => ({ ...r, property: p.name, slug: p.slug })));
  if (!all.length) return '';
  return `<section class="section section--sand" id="reviews" aria-labelledby="rev-title"><div class="wrap">
    <header class="section__head reveal">${MARK}<p class="eyebrow eyebrow--dark">Guest reviews</p><h2 id="rev-title">What our guests say</h2></header>
    ${reviewCards(all.slice(0, 6), true)}</div></section>`;
}

const homeFaq = () => faqHtml([
  ['How do I book?', 'Enter your dates and number of guests in the search at the top of the page, choose an apartment that is available, then confirm your stay on its page. You see the full price before you book.'],
  ['Why book direct instead of through a platform?', 'Booking with us directly means no platform service fee is added at checkout, and you deal with the people who manage your apartment from the first message to check-out.'],
  ['How do payments work?', 'Online payments are processed by Stripe over an encrypted connection. We never see or store your card details.'],
  ['Is there a city tax?', 'Yes. Florence charges a city tax of €6 per person per night, for up to 7 nights, and children under 12 are exempt. It is not included in the price and is paid on site.'],
  ['What is the cancellation policy?', 'You can cancel until 1 day before check-in and receive a refund of everything you paid, minus the payment processing fee charged by Stripe, which we cannot recover. Cancellations after that are not refunded.'],
  ['Can I ask a question before booking?', 'Of course. Use the contact form, email or WhatsApp and we will reply personally.'],
  ['Where can I find check-in times, parking and house rules?', 'Each apartment has its own page with its facilities, location and frequently asked questions.'],
]);


// ---------- photo gallery: preview on the page + full "photo tour" grouped by area ----------
const slug = (t) => String(t).toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'other';

/** Groups photos by their "area" (e.g. "Kitchen"), in the order of c.photoAreas, then first appearance. */
function photoAreas(c, images) {
  const order = (c.photoAreas || []).map(String);
  const groups = new Map();
  for (const name of order) groups.set(name, []);
  for (const i of images) {
    const name = i.area || 'Other';
    if (!groups.has(name)) groups.set(name, []);
    groups.get(name).push(i);
  }
  return [...groups].filter(([, list]) => list.length).map(([name, list]) => ({ id: slug(name), name, list }));
}

const photoBtn = (i, n, cls, sizes) => `<button type="button" class="${cls}${i.placeholder ? ' is-placeholder' : ''}" data-full="/images/${esc(i.file)}" data-alt="${esc(i.alt || '')}" data-caption="${esc([i.area, i.caption].filter(Boolean).join(' · '))}" aria-label="Open photo ${n + 1}: ${esc(i.caption || i.alt || '')}">${imgTag(i, { sizes })}</button>`;

function galleryPreview(c, images, all = images) {
  if (!images.length) return '<p class="center muted">Photography of the apartment is coming soon.</p>';
  const few = images.length < 3;
  const shown = images.slice(0, 5);
  const grid = `<div class="gallery${few ? ' gallery--few' : ''}" id="gallery-grid" data-photo-group>${shown.map((i, n) =>
    photoBtn(i, n, `g-item${n === 0 && !few ? ' g-item--wide' : ''}`, few ? '(min-width: 720px) 460px, 100vw' : '(min-width: 720px) 50vw, 100vw')).join('')}</div>`;
  const areas = photoAreas(c, all);
  const realCount = images.length;
  const button = `<p class="center gallery__more"><button type="button" class="btn btn--ghost" data-open-tour>
      <svg class="ico ico--sm" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" aria-hidden="true"><rect x="3" y="3" width="7" height="7" rx="1"/><rect x="14" y="3" width="7" height="7" rx="1"/><rect x="3" y="14" width="7" height="7" rx="1"/><rect x="14" y="14" width="7" height="7" rx="1"/></svg>
      View all photos <span class="muted">(${areas.length} area${areas.length > 1 ? 's' : ''})</span></button></p>`;
  const note = images.length < 5 ? '<p class="center muted gallery__note">More photos of the apartment are coming soon.</p>' : '';
  return grid + button + note;
}

const countLabel = (a) => {
  const n = a.list.filter((i) => !i.placeholder).length;
  return n ? `${n} photo${n > 1 ? 's' : ''}` : 'Photos coming soon';
};

function photoTour(c, images) {
  if (!images.length) return '';
  const areas = photoAreas(c, images);
  const chips = (active) => `<nav class="tour__chips" aria-label="Areas">${areas.map((a) =>
    `<button type="button" class="tour__chip${a.id === active ? ' is-active' : ''}" data-area="${a.id}"${a.id === active ? ' aria-current="true"' : ''}>${esc(a.name)}</button>`).join('')}</nav>`;
  const tiles = areas.map((a) => `<button type="button" class="tour__tile" data-area="${a.id}">
      <span class="tour__tile-img${a.list[0].placeholder ? ' is-placeholder' : ''}">${imgTag(a.list[0], { sizes: '(min-width: 720px) 300px, 50vw' })}</span>
      <strong>${esc(a.name)}</strong><small>${countLabel(a)}</small></button>`).join('');
  const sections = areas.map((a) => `<section class="tour__area" data-view="area" data-area-id="${a.id}" aria-labelledby="tour-${a.id}" hidden>
      ${chips(a.id)}
      <h2 id="tour-${a.id}">${esc(a.name)}</h2>
      <p class="muted">${countLabel(a)}</p>
      <div class="tour__grid" data-photo-group>${a.list.map((i, n) => photoBtn(i, n, `tour__photo${n === 0 ? ' tour__photo--wide' : ''}`, '(min-width: 720px) 50vw, 100vw')).join('')}</div>
    </section>`).join('');
  return `<dialog id="tour" class="tour" aria-labelledby="tour-title">
    <div class="tour__bar">
      <button type="button" class="tour__back" data-tour-back hidden>‹ All areas</button>
      <p id="tour-title" class="tour__title">${esc(c.name)} · Photo tour</p>
      <button type="button" class="tour__close" data-tour-close aria-label="Close photo tour">×</button>
    </div>
    <div class="tour__body">
      <section class="tour__overview" data-view="overview">
        <h2>Explore the apartment</h2>
        <p class="muted">Choose an area to see its photos.</p>
        <div class="tour__tiles">${tiles}</div>
      </section>
      ${sections}
    </div>
  </dialog>`;
}

// ---------- property page components ----------
const propertyParts = (c) => {
  const p = c.property || {};
  const images = imagesOf(c);
  const hero = heroOf(c);
  const pol = c.policies || {};
  const ok = instant(c);
  const coords = c.coordinates;
  const addr = addressLine(c);
  return {
    heroMedia: hero ? imgTag(hero, { cls: 'hero__img', sizes: '(min-width: 980px) 46vw, 100vw', eager: true }) : '',
    heroPreload: preload(hero, '(min-width: 980px) 46vw, 100vw'),
    ogImage: ogImage(hero),
    highlights: (c.highlights || []).map((h) => `<li>${esc(h)}</li>`).join(''),
    description: (c.description || []).map((t) => `<p>${esc(t)}</p>`).join(''),
    amenities: (c.amenities || []).map((a) => `<li class="amenity">${icon(a.icon)}<span><strong>${esc(a.title)}</strong>${a.sub ? `<small>${esc(a.sub)}</small>` : ''}</span></li>`).join(''),
    bedrooms: p.bedroomDetails?.length ? `<ul class="bedrooms">${p.bedroomDetails.map((b) => `<li><strong>${esc(b.name)}</strong> ${esc(b.beds)}</li>`).join('')}</ul>` : '',
    registration: [c.legal?.cin && `CIN ${c.legal.cin}`, c.legal?.cir && `CIR ${c.legal.cir}`].filter(Boolean).map((t) => `<p class="fine">${esc(t)}</p>`).join(''),
    gallery: galleryPreview(c, images.filter((i) => !i.placeholder), images),
    photoTour: photoTour(c, images),
    locCard: (() => {
      const q = encodeURIComponent(addr);
      const pin = '<svg viewBox="0 0 24 24" width="26" height="26" aria-hidden="true"><path d="M12 22s7-6.2 7-12a7 7 0 1 0-14 0c0 5.8 7 12 7 12Z" fill="none" stroke="currentColor" stroke-width="1.4"/><circle cx="12" cy="10" r="2.6" fill="none" stroke="currentColor" stroke-width="1.4"/></svg>';
      const apple = '<svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true"><path fill="currentColor" d="M16.4 12.6c0-2.5 2-3.6 2.1-3.7-1.2-1.7-3-1.9-3.6-2-1.5-.2-3 .9-3.8.9-.8 0-2-.9-3.3-.9-1.7 0-3.3 1-4.2 2.5-1.8 3.1-.5 7.7 1.3 10.2.8 1.2 1.8 2.6 3.1 2.6 1.3-.1 1.7-.8 3.3-.8 1.5 0 1.9.8 3.3.8 1.4 0 2.2-1.2 3-2.5 1-1.4 1.4-2.8 1.4-2.8s-2.6-1-2.6-4.3ZM14 5.1c.7-.8 1.2-2 1-3.1-1 0-2.2.7-2.9 1.5-.6.7-1.2 1.9-1 3 1.1.1 2.2-.6 2.9-1.4Z"/></svg>';
      const street = c.address.street;
      return `<div class="loc-card reveal">
        <div class="loc-card__pin">${pin}</div>
        <p class="loc-card__eyebrow">The address</p>
        <p class="loc-card__addr serif">${esc(street || 'Central Florence')}</p>
        <p class="loc-card__city">${esc(street ? [c.address.city, c.address.region].filter(Boolean).join(', ') : 'Full address coming soon')}</p>
        ${street ? `<div class="loc-card__btns">
          <a class="btn btn--dark loc-card__apple" href="https://maps.apple.com/?daddr=${q}&amp;dirflg=w" target="_blank" rel="noopener">${apple} Open in Apple Maps</a>
          <a class="btn btn--ghost" href="https://www.google.com/maps/dir/?api=1&amp;destination=${q}&amp;travelmode=walking" target="_blank" rel="noopener">Google Maps</a>
        </div>` : ''}
      </div>`;
    })(),
    reviews: c.reviews?.length ? reviewCards(c.reviews) : `<div class="reviews-empty card"><p class="serif">Guest reviews will appear here.</p>
      <p class="muted">We only publish genuine reviews from guests who stayed with us. Have a question before you book? We are happy to answer it directly.</p>
      <a class="btn btn--ghost" href="#contact">Ask us anything</a></div>`,
    faq: faqHtml([
      ['How does booking direct work?', ok
        ? 'Choose your dates in the booking section, check the full price breakdown and pay securely online. You receive a confirmation email straight away.'
        : 'Choose your dates in the booking section and send us your request. We reply personally to confirm availability and the next steps.'],
      ['What are the check-in and check-out times?', pol.checkIn || pol.checkOut
        ? `Check-in: ${pol.checkIn || 'to be confirmed'}. Check-out: ${pol.checkOut || 'to be confirmed'}. Need something different? Message us and we will do our best.`
        : 'Check-in and check-out times are confirmed with your booking. If you would like an earlier arrival or later departure, just ask us.'],
      ['Is there parking?', pol.parking || 'Parking options depend on the area, so please ask us before you travel and we will advise on the best option for your plans.'],
      ...(c.rates?.touristTax?.perPersonPerNight ? [['Is there a city tax?', `Yes. The city tax is €${c.rates.touristTax.perPersonPerNight} per person per night${c.rates.touristTax.maxNights ? `, for up to ${c.rates.touristTax.maxNights} nights` : ''}${c.rates.touristTax.exemptUnderAge ? `, and children under ${c.rates.touristTax.exemptUnderAge} are exempt` : ''}. It is not included in the price and is paid on site.`]] : []),,
      ...(p.entirePlace ? [['Will I share the apartment with other guests?', 'No. The apartment is rented exclusively to one group at a time.']] : []),
      ['How do payments work?', ok
        ? `Payment is processed by Stripe over an encrypted connection. We never see or store your card details.${c.payment?.depositPercent < 100 ? ` A ${c.payment.depositPercent}% deposit is charged now; the balance is shown in your booking summary.` : ''}`
        : 'We will send you payment instructions when we confirm your request. Nothing is charged when you submit it.'],
      ['What is your cancellation policy?', pol.cancellation || 'Cancellation terms are set out in our Terms & Conditions and confirmed with your booking.'],
    ]),
    contactButtons: contactButtons(c),
    otherProperties: properties.length > 1
      ? `<section class="section" aria-labelledby="more-title"><div class="wrap"><header class="section__head reveal">${MARK}<p class="eyebrow eyebrow--dark">${esc(brand.name)}</p><h2 id="more-title">More places to stay</h2></header>
         <div class="pgrid">${properties.filter((o) => o.slug !== c.slug).slice(0, 3).map(propertyCard).join('')}</div></div></section>`
      : '',
    jsonld: ld({
      '@context': 'https://schema.org', '@type': 'VacationRental', name: c.name, description: c.seo.description || c.summary,
      url: `${env.siteUrl}/properties/${c.slug}`, brand: { '@type': 'Brand', name: brand.name },
      address: { '@type': 'PostalAddress', streetAddress: c.address.street, addressLocality: c.address.city, addressRegion: c.address.region, addressCountry: c.address.country, ...(c.address.postalCode ? { postalCode: c.address.postalCode } : {}) },
      ...(coords?.lat ? { geo: { '@type': 'GeoCoordinates', latitude: coords.lat, longitude: coords.lng } } : {}),
      ...(images.some((i) => !i.placeholder) ? { image: images.filter((i) => !i.placeholder).map((i) => `${env.siteUrl}/images/${i.file}`) } : {}),
      containsPlace: { '@type': 'Accommodation', ...(p.entirePlace ? { additionalType: 'EntirePlace' } : {}), numberOfBedrooms: p.bedrooms, numberOfBathroomsTotal: p.bathrooms,
        ...(p.maxGuests ? { occupancy: { '@type': 'QuantitativeValue', maxValue: p.maxGuests } } : {}) },
    }),
    vars: {
      slug: c.slug, name: c.name, tagline: c.tagline, lead: c.lead || c.summary, city: c.city || c.address.city, addressLine: addr,
      seoTitle: c.seo.title || `${c.name} | ${brand.name}`, seoDescription: c.seo.description || c.summary,
      canonical: `${env.siteUrl}/properties/${c.slug}`, locationTitle: c.locationTitle || `Where you will stay in ${c.city || c.address.city}`,
      heroClass: hero ? 'hero hero--light hero--photo' : 'hero hero--light',
    },
  };
};

// ---------- page assembly ----------
const homeHero = () => {
  const i = company.heroImage ? { file: company.heroImage, alt: '' } : heroOf(properties[0]);
  return i && fs.existsSync(path.join(env.publicDir, 'images', i.file)) ? i : null;
};

function context(kind, c) {
  const common = {
    raw: { header: header(kind), footer: footer(), mark: MARK, markWhite: MARK_WHITE },
    vars: {
      brandName: brand.name, brandTagline: brand.tagline || '', siteUrl: env.siteUrl, today: new Date().toISOString().slice(0, 10),
      legalName: company.legal?.businessName || brand.name, propertyCount: properties.length,
      maxGuests: Math.max(...properties.map((p) => Number(p.property?.maxGuests) || 6)),
    },
  };
  const ig = company.social?.instagram;
  common.raw.comingSoonLinks = [
    ig && `<a href="${esc(ig)}" target="_blank" rel="noopener">Instagram</a>`,
    company.contact?.email && `<a href="mailto:${esc(company.contact.email)}">Email</a>`,
    whatsappUrl() && `<a href="${esc(whatsappUrl(`Ciao ${brand.name}!`))}" target="_blank" rel="noopener">WhatsApp</a>`,
  ].filter(Boolean).join('');
  common.raw.contactEmail = company.contact?.email ? `<a href="mailto:${esc(company.contact.email)}">${esc(company.contact.email)}</a>` : 'the contact form on our website';
  if (kind === 'home') {
    const h = homeHero();
    Object.assign(common.raw, {
      heroMedia: h ? imgTag(h, { cls: 'hero__img', sizes: '100vw', eager: true }) : '',
      heroPreload: preload(h, '100vw'), ogImage: ogImage(h),
      propertyCards: properties.map(propertyCard).join(''), propertyOptions: propertyOptions(), homeReviews: homeReviews(), faq: homeFaq(), contactButtons: contactButtons(null),
      jsonld: ld({
        '@context': 'https://schema.org', '@graph': [
          { '@type': 'Organization', name: brand.name, url: `${env.siteUrl}/`, logo: `${env.siteUrl}/brand/renthouse-logo.png`, slogan: brand.tagline,
            ...(company.contact?.email ? { email: company.contact.email } : {}) },
          { '@type': 'ItemList', itemListElement: properties.map((p, n) => ({ '@type': 'ListItem', position: n + 1, url: `${env.siteUrl}/properties/${p.slug}`, name: p.name })) },
        ],
      }),
    });
    Object.assign(common.vars, { seoTitle: company.seo?.title || brand.name, seoDescription: company.seo?.description || '', heroClass: h ? 'hero hero--home hero--photo' : 'hero hero--home' });
  }
  if (kind === 'property') {
    const parts = propertyParts(c);
    Object.assign(common.vars, parts.vars);
    delete parts.vars;
    Object.assign(common.raw, parts);
  }
  return common;
}

const cache = new Map();
export function renderPage(file, kind = 'legal', property = null) {
  if (!cache.has(file)) cache.set(file, fs.readFileSync(path.join(env.publicDir, file), 'utf8'));
  const { raw, vars } = context(kind, property);
  return cache.get(file).replace(/\{\{\{(\w+)\}\}\}|\{\{(\w+)\}\}/g, (_, r, v) => (r ? (raw[r] ?? '') : esc(vars[v] ?? '')));
}

export const robotsTxt = () => `User-agent: *\nAllow: /\nDisallow: /api/\nSitemap: ${env.siteUrl}/sitemap.xml\n`;
export const sitemapXml = (comingSoon = false) => comingSoon
  ? `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n  <url><loc>${env.siteUrl}/</loc></url>\n</urlset>\n`
  : `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${
  ['/', ...properties.map((p) => `/properties/${p.slug}`), '/privacy', '/terms']
    .map((u) => `  <url><loc>${env.siteUrl}${u}</loc></url>`).join('\n')}\n</urlset>\n`;
