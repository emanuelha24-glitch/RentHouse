import { initConsent } from './consent.js';
import { initHeader, initReveal, initStickyCta, initLightbox, initMap, initContactForm } from './ui.js';
import { initBooking } from './booking.js';
import { initSearch } from './search.js';
import { initPhotoTour } from './photo-tour.js';

document.documentElement.classList.add('js');
try {
  const code = new URLSearchParams(location.search).get('code');
  if (code) sessionStorage.setItem('rh_code', code.trim().toUpperCase().slice(0, 30));
} catch { /* private mode */ }
initConsent();
initHeader();
initReveal();
initStickyCta();
initLightbox();
initMap();
initContactForm();
initSearch();
initPhotoTour();
initBooking();
