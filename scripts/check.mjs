// `npm run check` — lists what is still missing before the site can take instant bookings.
import { env, paymentsReady, mailReady } from '../server/lib/env.mjs';
import { company, properties } from '../server/lib/config.mjs';
import { pricingReady } from '../server/lib/pricing.mjs';
import { bookingMode } from '../server/api.mjs';

const line = (ok, label) => console.log(`${ok ? '✔' : '✘'}  ${label}`);
console.log('COMPANY (config/company.json, .env)');
line(paymentsReady(), 'Stripe keys (STRIPE_SECRET_KEY, STRIPE_WEBHOOK_SECRET)');
line(mailReady(), 'Email delivery (RESEND_API_KEY, MAIL_FROM)');
line(!!company.contact?.email, 'Contact email (contact.email)');
line(!!company.contact?.whatsapp, 'WhatsApp number (contact.whatsapp)');
line(!!company.legal?.businessName, 'Business name / VAT (legal)');
line(!!env.icalToken, 'Calendar export token (ICAL_EXPORT_TOKEN)');
line(env.siteUrl.startsWith('https://'), 'Public HTTPS URL (SITE_URL)');

for (const p of properties) {
  console.log(`\nPROPERTY ${p.name} (config/properties/${p.slug}.json)`);
  line(pricingReady(p), 'Nightly prices (rates.seasonal or rates.baseNightly)');
  line(!!p.property?.maxGuests, 'Max guests (property.maxGuests)');
  line(!!(p.policies.checkIn && p.policies.checkOut), 'Check-in / check-out times (policies)');
  line(!!p.policies.cancellation, 'Cancellation policy (policies.cancellation)');
  line(!!p.rates?.touristTax?.mode, 'Tourist tax (rates.touristTax)');
  line(!!p.legal?.cin, 'CIN code (legal.cin)');
  line(p.images.length >= 5, `Photos (${p.images.length}; aim for 5+)`);
  line(p.icalImports.length > 0, 'Calendar import feeds (icalImports)');
  console.log(`   Booking mode: ${bookingMode(p) === 'pay' ? 'INSTANT (online payment)' : 'REQUEST (no payment; dates not blocked until you confirm)'}`);
  console.log(`   iCal export: ${env.siteUrl}/calendar/${p.slug}/<ICAL_EXPORT_TOKEN>.ics`);
}
process.exit(0);
