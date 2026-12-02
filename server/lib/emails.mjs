// Email content for guests and the owner. `c` is the property configuration of the booking.
import { company, ownerEmail } from './config.mjs';
import { formatDate } from './dates.mjs';
import { sendMail } from './mail.mjs';

const brand = () => company.brand?.name || 'Renthouse';
const money = (cents, currency = 'EUR') => new Intl.NumberFormat('en-IE', { style: 'currency', currency }).format(cents / 100);
const stayLines = (b, c) => [
  `Property:  ${c.name}`,
  `Reference: ${b.ref}`,
  `Check-in:  ${formatDate(b.checkIn)}${c.policies?.checkIn ? ` (${c.policies.checkIn})` : ''}`,
  `Check-out: ${formatDate(b.checkOut)}${c.policies?.checkOut ? ` (${c.policies.checkOut})` : ''}`,
  `Guests:    ${b.guests}`,
  ...(b.discountCode ? [`Discount:  ${b.discountCode}${b.pricing?.discount ? ` (−${money(b.pricing.discount.amount, b.pricing.currency)})` : ''}`] : []),
];
const contactLine = () => [company.contact?.email, company.contact?.whatsapp && `WhatsApp +${String(company.contact.whatsapp).replace(/\D/g, '')}`]
  .filter(Boolean).join(' · ');
const guestBlock = (g) => [`Name:  ${g.name}`, `Email: ${g.email}`, g.phone && `Phone: ${g.phone}`, g.message && `Message: ${g.message}`].filter(Boolean).join('\n');

export async function bookingConfirmed(b, c) {
  const p = b.pricing;
  const paid = [`Total: ${money(p.total, p.currency)}`, `Paid online: ${money(p.dueNow, p.currency)}`];
  if (p.balance > 0) paid.push(`Balance due: ${money(p.balance, p.currency)}`);
  await sendMail({
    to: b.guest.email,
    replyTo: ownerEmail(),
    subject: `Booking confirmed – ${c.name} (${b.ref})`,
    text: [`Dear ${b.guest.name},`, '', `Thank you – your direct booking at ${c.name} is confirmed.`, '',
      ...stayLines(b, c), '', ...paid, '', `Address: ${c.address.street}, ${c.address.city}`,
      c.policies?.cancellation ? `\nCancellation: ${c.policies.cancellation}` : '',
      '', `Questions? ${contactLine() || 'Reply to this email.'}`, '', brand()].join('\n'),
  });
  await sendMail({
    to: ownerEmail(),
    replyTo: b.guest.email,
    subject: `New booking ${b.ref} – ${c.name}: ${b.checkIn} → ${b.checkOut}`,
    text: [...stayLines(b, c), '', guestBlock(b.guest), '', ...paid].join('\n'),
  });
}

export async function requestReceived(b, c) {
  await sendMail({
    to: b.guest.email,
    replyTo: ownerEmail(),
    subject: `We received your request – ${c.name} (${b.ref})`,
    text: [`Dear ${b.guest.name},`, '', 'Thank you for your request. This is not yet a confirmed booking – we will reply personally shortly.', '',
      ...stayLines(b, c), '', `Questions? ${contactLine() || 'Reply to this email.'}`, '', brand()].join('\n'),
  });
  await sendMail({
    to: ownerEmail(),
    replyTo: b.guest.email,
    subject: `Booking REQUEST ${b.ref} – ${c.name}: ${b.checkIn} → ${b.checkOut}`,
    text: [...stayLines(b, c), '', guestBlock(b.guest),
      b.pricing ? `\nQuoted total: ${money(b.pricing.total, b.pricing.currency)}` : '',
      '\nDates are NOT blocked for requests. Reply to the guest to continue.'].join('\n'),
  });
}

export const paymentConflict = (b, c, reason) => sendMail({
  to: ownerEmail(),
  subject: `ACTION NEEDED: payment received but booking ${b.ref} needs attention`,
  text: [reason, '', ...stayLines(b, c), '', guestBlock(b.guest),
    '', 'Check the payment in your Stripe dashboard and refund or re-arrange the stay.'].join('\n'),
});

export const contactMessage = ({ name, email, message, property }) => sendMail({
  to: ownerEmail(), replyTo: email,
  subject: `Website enquiry from ${name}${property ? ` – ${property}` : ''}`,
  text: [`Name: ${name}`, `Email: ${email}`, property ? `Property: ${property}` : '', '', message].filter((l) => l !== '').join('\n'),
});
