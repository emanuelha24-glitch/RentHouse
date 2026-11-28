// Company configuration (config/company.json) and one file per property (config/properties/*.json).
// To add a property: copy a property file, change the slug, fill in the details, restart.
import fs from 'node:fs';
import path from 'node:path';
import { env } from './env.mjs';

const read = (f) => JSON.parse(fs.readFileSync(f, 'utf8'));

export const company = read(path.join(env.configDir, 'company.json'));
company.brand ||= { name: 'Renthouse' };

const dir = path.join(env.configDir, 'properties');

/** Each property is merged with company-wide settings (contact, legal, payment defaults). */
export const properties = fs.readdirSync(dir)
  .filter((f) => f.endsWith('.json'))
  .map((f) => {
    const p = read(path.join(dir, f));
    p.slug ||= f.replace(/\.json$/, '');
    if (!/^[a-z0-9-]+$/.test(p.slug)) throw new Error(`Invalid slug "${p.slug}" in ${f}`);
    return {
      images: [], nearby: [], reviews: [], amenities: [], highlights: [], description: [], icalImports: [],
      ...p,
      brand: company.brand,
      contact: company.contact || {},
      social: company.social || {},
      legal: { ...(company.legal || {}), ...(p.legal || {}) },
      payment: p.payment || company.payment || { depositPercent: 100 },
      policies: p.policies || {},
      seo: p.seo || {},
    };
  })
  .filter((p) => p.published !== false)
  .sort((a, b) => (a.order ?? 99) - (b.order ?? 99) || a.name.localeCompare(b.name));

if (!properties.length) throw new Error('No properties found in config/properties/');

const bySlug = new Map(properties.map((p) => [p.slug, p]));
export const getProperty = (slug) => bySlug.get(slug) || null;

export const ownerEmail = () => env.ownerEmail || company.contact?.email || '';
export const whatsappUrl = (text) => {
  const digits = String(company.contact?.whatsapp || '').replace(/\D/g, '');
  if (!digits) return '';
  return `https://wa.me/${digits}${text ? `?text=${encodeURIComponent(text)}` : ''}`;
};
