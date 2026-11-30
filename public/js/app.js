import { initConsent } from './consent.js';
import { initHeader, initReveal, initStickyCta, initLightbox, initMap, initContactForm } from './ui.js';
import { initBooking } from './booking.js';
import { initSearch } from './search.js';
import { initPhotoTour } from './photo-tour.js';

document.documentElement.classList.add('js');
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
