# Renthouse: multi-property direct-booking website

A company website for Renthouse with a property search and one page per apartment, plus a built-in booking engine: live availability, price quotes, double-booking protection, Stripe payments, email confirmations, and two-way iCal sync with Airbnb, Booking.com, Vrbo or any channel manager. It needs Node.js 20+ and has **no npm dependencies**.

```bash
cp .env.example .env      # fill in your keys
npm start                 # http://localhost:3000
npm run check             # shows what is still missing
npm test                  # end-to-end tests (fake Stripe), including double-booking
```

## How it is organised

- `/`: the Renthouse home page. Guests enter dates and the number of guests, see which apartments are free and their total price, then go straight to booking.
- `/properties/<slug>`: one page per apartment, with its calendar, price breakdown, gallery, map, FAQ and booking form. Dates searched on the home page arrive already selected.
- `config/company.json`: brand, contact, WhatsApp, social links, legal details (business name, VAT), default payment settings, optional `heroImage` for the home page.
- `config/properties/<slug>.json`: one file per apartment.

### Add a new property (no code changes)

1. Copy `config/properties/florence-duomo-view.json` to `config/properties/<new-slug>.json` (lowercase letters, numbers and hyphens).
2. Change `slug`, `name`, `city`, `address`, `summary`, `tagline`, `lead`, `description`, `highlights`, `amenities`, `property` (bedrooms, bathrooms, maxGuests), `rates`, `policies`, `nearby`, `legal.cin`, `icalImports`, and add its photos to `public/images/`.
3. Restart the server. It then appears on the home page, in the search, in the footer and in the sitemap, with its own calendar and iCal feed. Each property's bookings are fully separate.

Set `"published": false` to hide a property, and `"order"` to sort them. Icons available for `amenities`: terrace, bed, bath, kitchen, wash, dryer, key, quiet, wifi, ac.

### Still to fill in for Florence Duomo View

Nightly rate, cleaning fee, minimum stay, maximum guests, check-in/out times, cancellation policy, tourist tax, CIN, more photos and calendar feeds. Also the company contact and legal details. Run `npm run check` to see the full list per property.

Reviews go in each property's `"reviews"` array, and only genuine ones: `{ "author": "…", "date": "May 2026", "rating": 5, "text": "…", "source": "Airbnb", "url": "…" }`. The home page shows reviews from all properties automatically; the section stays hidden while there are none.

## Booking modes (switches automatically)

- **Request mode** (current): guests pick dates and send a request. Nothing is charged and **dates are not blocked**. You get an email and confirm personally.
- **Instant mode**: switches on once a nightly rate, max guests and Stripe keys are all set. Booking works like this:
  1. The guest picks dates.
  2. The server re-checks availability and places a 33-minute hold on the dates.
  3. The guest pays on Stripe Checkout.
  4. A signed webhook confirms the booking and the confirmation emails are sent.
  
  If the guest abandons or cancels, the hold is released. Two guests can never hold the same nights (tested with simultaneous requests).

## External services you need to connect

1. **Stripe** (payments; card, Apple Pay and Google Pay, SCA compliant). Create an account, then:
   - Put `STRIPE_SECRET_KEY` in `.env`.
   - Add a webhook pointing to `https://YOUR-DOMAIN/api/stripe/webhook` with the events `checkout.session.completed`, `checkout.session.expired`, `checkout.session.async_payment_succeeded` and `checkout.session.async_payment_failed`.
   - Copy its signing secret into `STRIPE_WEBHOOK_SECRET`.
   - Test with `sk_test_…` keys first. Card data never touches your server.
2. **Resend** (email confirmations). Verify your domain, then set `RESEND_API_KEY`, `MAIL_FROM` and `OWNER_EMAIL`. Until then, emails are written to `data/outbox.log`.
3. **Calendar sync (prevents double bookings across platforms)**
   - *Import*: in each platform's calendar settings, copy its iCal export URL into that property's `icalImports` in `config/properties/<slug>.json`. The site re-syncs every 10 minutes and before every quote or booking.
   - *Export*: set `ICAL_EXPORT_TOKEN` and paste `https://YOUR-DOMAIN/calendar/<property-slug>/<token>.ics` (one per property) into each platform's "import calendar".
   - Note: platforms pull iCal feeds on their own schedule (often 1 to 3 hours), so a small window of risk remains. For zero lag, use a channel manager (e.g. Smoobu, Lodgify, Beds24, Octorate) as the single source of truth and connect it here via its iCal feed. Or replace the booking section with that provider's widget.
4. **Hosting**: any Node host with a persistent disk (Render, Railway, Fly.io, a VPS). Requirements:
   - HTTPS.
   - `SITE_URL` set to your domain.
   - `TRUST_PROXY=1` behind a proxy.
   - `DATA_DIR` on persistent storage (bookings live in `renthouse-data/db.json`; back it up).
   - Run **one instance only**. Double-booking protection relies on a single process.

## Owner admin API (Bearer `ADMIN_TOKEN`)

```bash
curl -H "Authorization: Bearer $ADMIN_TOKEN" https://YOUR-DOMAIN/api/admin/bookings
curl -X POST -H "Authorization: Bearer $ADMIN_TOKEN" -H "Content-Type: application/json" \
     -d '{"property":"florence-duomo-view","from":"2027-01-10","to":"2027-01-14","note":"Maintenance"}' https://YOUR-DOMAIN/api/admin/blocks
curl -X POST -H "Authorization: Bearer $ADMIN_TOKEN" https://YOUR-DOMAIN/api/admin/bookings/FDV-XXXXXXXX/cancel   # refund in Stripe
```

## Built in

- **SEO**: server-rendered HTML, meta and Open Graph tags, Organization + `VacationRental` JSON-LD, sitemap, robots.txt.
- **Performance**: system fonts (no font requests), lazy images, gzip, about 15 KB of JS.
- **Accessibility**: keyboard-navigable calendar, ARIA labels, skip link, reduced-motion support, visible focus.
- **Security**: strict CSP, rate limits, honeypot spam filter, verified webhook signatures, timing-safe tokens.
- **GDPR**:
  - No analytics or ad cookies.
  - The map loads only after consent.
  - Privacy policy and terms pages.
  - Consent checkboxes on all forms.
  - The Privacy and Terms pages are solid templates. Have them reviewed for your specific business setup.

## Coming-soon mode

Set `COMING_SOON=1` and visitors see only the coming-soon page (`public/coming-soon.html`, picture in `public/images/coming-soon.*`). All booking functions are switched off. Privacy/terms pages, the health check (`/healthz`), the Stripe webhook and calendar feeds keep working.

To see the full site yourself while it is hidden, set `PREVIEW_KEY` and open `https://www.yourdomain.it/?preview=<PREVIEW_KEY>` once; that browser then shows the full site for 30 days.

Launch day: change `COMING_SOON` to `0` (or delete it) in your hosting settings and restart. No upload needed.

## Daily backup

Once email is set up (Resend), the server emails `OWNER_EMAIL` a full copy of all bookings every 24 hours. To restore, put that file back as `renthouse-data/db.json` in the data folder and restart.

## Hosting on Hostinger (recommended)

1. Put this folder in a private GitHub repository.
2. hPanel → Websites → Add website → Node.js app → connect GitHub and pick the repository (it redeploys automatically on every change).
3. Node.js 22, start command `npm start`.
4. Environment variables: `DATA_DIR` = a folder OUTSIDE the app (e.g. `/home/<user>/renthouse-data`), `SITE_URL`, `TRUST_PROXY=1`, `ADMIN_TOKEN`, `ICAL_EXPORT_TOKEN`, `COMING_SOON=1`, `PREVIEW_KEY`, and later the Stripe and Resend keys.
5. Keep the site awake: a free uptime monitor (e.g. HetrixTools) checking `https://www.yourdomain.it/healthz` every 1–5 minutes.

## Photo tour (photos grouped by area)

Each photo in a property's `images` list can have an `"area"`, e.g. `"Kitchen"`, `"Bedroom 1"`, `"Terrace & Duomo view"`.
The gallery shows the first photos plus a **View all photos** button that opens the photo tour: one tile per area, then the photos of the chosen area.
The order of areas follows `photoAreas` in the property file; areas without photos are hidden automatically.

## Discount codes

Add codes to `config/company.json` → `"discounts"`:

```json
"discounts": [
  { "code": "INSTA10", "percent": 10, "validUntil": "2027-01-31", "minNights": 2, "maxUses": 20 },
  { "code": "WELCOME50", "amount": 50, "properties": ["florence-duomo-view"] }
]
```

`percent` or `amount` (euros) applies to the nightly rate only. Optional: `validFrom`, `validUntil`, `minNights`, `maxUses`, `properties`, `"active": false`.
Guests type the code in the booking box, or use a link such as `https://renthouse-firenze.com/?code=INSTA10` which fills it in automatically.
