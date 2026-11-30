// HTTP server: security headers, static files (gzip), rendered pages, API router.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { pathToFileURL } from 'node:url';
import { env } from './lib/env.mjs';
import * as ical from './lib/ical.mjs';
import { startBackups } from './lib/backup.mjs';
import { routes, limited, bookingMode } from './api.mjs';
import { renderPage, robotsTxt, sitemapXml } from './render.mjs';
import { properties, getProperty } from './lib/config.mjs';

// Shown on /healthz so you can confirm which version is live after an update.
const APP_VERSION = JSON.parse(fs.readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version;
import crypto from 'node:crypto';

// ---- coming-soon mode ----
const previewCookie = () => crypto.createHash('sha256').update(`preview:${env.previewKey}`).digest('hex').slice(0, 32);
const hasPreview = (req) => Boolean(env.previewKey) && (req.headers.cookie || '').split(/;\s*/).includes(`rh_preview=${previewCookie()}`);
// While coming soon, these keep working: legal pages, assets, health check, payment webhook, calendar feeds.
const OPEN_DURING_COMING_SOON = /^\/(privacy|terms|healthz|robots\.txt|sitemap\.xml|api\/stripe\/webhook|calendar\/|css\/|js\/|images\/|brand\/|favicon|apple-touch-icon)/;

const MIME = {
  '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg',
  '.webp': 'image/webp', '.avif': 'image/avif', '.ico': 'image/x-icon', '.woff2': 'font/woff2', '.txt': 'text/plain; charset=utf-8',
};
const COMPRESSIBLE = new Set(['.html', '.css', '.js', '.json', '.svg', '.txt', '.xml']);

const SECURITY_HEADERS = {
  'Content-Security-Policy': [
    "default-src 'self'", "script-src 'self'", "style-src 'self'", "img-src 'self' data:",
    "connect-src 'self'", 'frame-src https://www.google.com https://www.openstreetmap.org',
    "base-uri 'self'", "form-action 'self'", "frame-ancestors 'none'", "object-src 'none'",
  ].join('; '),
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'strict-origin-when-cross-origin',
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=(), payment=(self)',
  ...(env.siteUrl.startsWith('https') ? { 'Strict-Transport-Security': 'max-age=31536000; includeSubDomains' } : {}),
};

function send(req, res, status, body, type, extra = {}) {
  const headers = { ...SECURITY_HEADERS, 'Content-Type': type, ...extra };
  const buf = Buffer.isBuffer(body) ? body : Buffer.from(body);
  if (/^text\/|json|svg|xml/.test(type) && buf.length > 1024 && /\bgzip\b/.test(req.headers['accept-encoding'] || '')) {
    headers['Content-Encoding'] = 'gzip';
    headers.Vary = 'Accept-Encoding';
    const z = zlib.gzipSync(buf);
    res.writeHead(status, { ...headers, 'Content-Length': z.length });
    return res.end(req.method === 'HEAD' ? undefined : z);
  }
  res.writeHead(status, { ...headers, 'Content-Length': buf.length });
  res.end(req.method === 'HEAD' ? undefined : buf);
}

function readBody(req, limit = 64 * 1024) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', (c) => {
      size += c.length;
      if (size > limit) { reject(Object.assign(new Error('too large'), { status: 413 })); req.destroy(); return; }
      chunks.push(c);
    });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

const clientIp = (req) =>
  (env.trustProxy && req.headers['x-forwarded-for']?.split(',')[0].trim()) || req.socket.remoteAddress || 'unknown';

const fileCache = new Map();
function serveStatic(req, res, pathname) {
  const rel = path.normalize(decodeURIComponent(pathname)).replace(/^([/\\])+/, '');
  const file = path.join(env.publicDir, rel);
  const ext = path.extname(file).toLowerCase();
  if (!file.startsWith(env.publicDir + path.sep) || rel.split(path.sep).some((s) => s.startsWith('.')) || ext === '.html') return false;
  let stat;
  try { stat = fs.statSync(file); } catch { return false; }
  if (!stat.isFile()) return false;
  const key = `${file}:${stat.mtimeMs}`;
  if (!fileCache.has(key)) fileCache.set(key, fs.readFileSync(file));
  // Scripts and styles: browsers must re-check every time (cheap 304 via ETag), so updates appear at once.
  // Images rarely change and are cached for a week.
  const etag = `"${stat.size.toString(36)}-${Math.floor(stat.mtimeMs).toString(36)}"`;
  const long = rel.startsWith('images' + path.sep) || rel.startsWith('brand' + path.sep);
  const headers = { 'Cache-Control': long ? 'public, max-age=604800' : 'no-cache', ETag: etag };
  if (req.headers['if-none-match'] === etag) {
    res.writeHead(304, { ...SECURITY_HEADERS, ...headers });
    res.end();
    return true;
  }
  send(req, res, 200, fileCache.get(key), MIME[ext] || 'application/octet-stream', headers);
  return true;
}

export function createServer() {
  return http.createServer(async (req, res) => {
    try {
      const url = new URL(req.url, 'http://x');
      const { pathname } = url;
      const ip = clientIp(req);

      // ---- API ----
      // ---- coming-soon mode ----
      if (env.comingSoon) {
        const key = url.searchParams.get('preview');
        if (key !== null && env.previewKey) {
          const ok = crypto.timingSafeEqual(crypto.createHash('sha256').update(key).digest(), crypto.createHash('sha256').update(env.previewKey).digest());
          res.writeHead(302, {
            ...SECURITY_HEADERS, Location: pathname, 'Cache-Control': 'no-store',
            ...(ok ? { 'Set-Cookie': `rh_preview=${previewCookie()}; Path=/; Max-Age=2592000; HttpOnly; SameSite=Lax${env.siteUrl.startsWith('https') ? '; Secure' : ''}` } : {}),
          });
          return res.end();
        }
        if (!hasPreview(req) && !OPEN_DURING_COMING_SOON.test(pathname)) {
          if (pathname.startsWith('/api/')) return send(req, res, 503, '{"error":"coming_soon"}', 'application/json', { 'Cache-Control': 'no-store' });
          if (pathname !== '/') { res.writeHead(302, { ...SECURITY_HEADERS, Location: '/' }); return res.end(); }
          return send(req, res, 200, renderPage('coming-soon.html'), MIME['.html'], { 'Cache-Control': 'no-cache', Vary: 'Cookie' });
        }
      }

      if (pathname.startsWith('/api/')) {
        for (const r of routes) {
          if (r.method !== req.method) continue;
          const m = pathname.match(r.re);
          if (!m) continue;
          const raw = ['POST', 'PUT', 'DELETE'].includes(req.method) ? await readBody(req) : Buffer.alloc(0);
          let body = null;
          if (raw.length && !pathname.endsWith('/webhook')) {
            try { body = JSON.parse(raw.toString('utf8')); } catch { return send(req, res, 400, '{"error":"bad_json"}', 'application/json'); }
          }
          return await r.handler({ req, res, url, params: m.groups || {}, raw, body, ip });
        }
        return send(req, res, 404, '{"error":"not_found"}', 'application/json', { 'Cache-Control': 'no-store' });
      }

      if (req.method !== 'GET' && req.method !== 'HEAD') return send(req, res, 405, 'Method not allowed', 'text/plain');

      // ---- pages ----
      const html = (body) => send(req, res, 200, body, MIME['.html'], { 'Cache-Control': 'no-cache' });
      if (pathname === '/') return html(renderPage('home.html', 'home'));
      if (pathname === '/privacy' || pathname === '/terms') return html(renderPage(`${pathname.slice(1)}.html`));
      const prop = pathname.match(/^\/properties\/([a-z0-9-]+)\/?$/);
      if (prop && getProperty(prop[1])) return html(renderPage('property.html', 'property', getProperty(prop[1])));
      if (pathname === '/robots.txt') return send(req, res, 200, robotsTxt(), MIME['.txt']);
      if (pathname === '/sitemap.xml') return send(req, res, 200, sitemapXml(env.comingSoon), 'application/xml; charset=utf-8');
      if (pathname === '/healthz') return send(req, res, 200, JSON.stringify({ ok: true, version: APP_VERSION, properties: properties.map((p) => ({ slug: p.slug, mode: bookingMode(p) })) }), 'application/json');

      // ---- iCal feed for Airbnb / Booking.com / channel managers ----
      // /calendar/<property-slug>/<ICAL_EXPORT_TOKEN>.ics
      const feed = pathname.match(/^\/calendar\/([a-z0-9-]+)\/([\w-]+)\.ics$/);
      if (feed) {
        const c = getProperty(feed[1]);
        if (limited(`ical:${ip}`, 120, 3600_000) || !c || !ical.tokenMatches(feed[2])) return send(req, res, 404, 'Not found', 'text/plain');
        return send(req, res, 200, ical.buildIcal(c.slug, `${c.name} – direct bookings`), 'text/calendar; charset=utf-8', { 'Cache-Control': 'no-store' });
      }

      if (serveStatic(req, res, pathname)) return;
      send(req, res, 404, renderPage('404.html'), MIME['.html']);
    } catch (err) {
      if (err.status === 413) return send(req, res, 413, '{"error":"too_large"}', 'application/json');
      console.error(err);
      if (!res.headersSent) send(req, res, 500, '{"error":"server"}', 'application/json');
    }
  });
}

/** Starts the web server (used by ./index.js, the entry file hosting providers look for). */
export function start() {
  if (globalThis.__renthouseServer) return globalThis.__renthouseServer;
  const server = createServer();
  globalThis.__renthouseServer = server;
  server.listen(env.port, () => {
    console.log(`Renthouse running at ${env.siteUrl}  (data folder: ${env.dataDir}${env.comingSoon ? ', COMING SOON mode' : ''})`);
    for (const p of properties) console.log(`  /properties/${p.slug}  (booking mode: ${bookingMode(p)})`);
    ical.syncAll().catch(() => {});
    setInterval(() => ical.syncAll().catch(() => {}), 10 * 60_000).unref();
    startBackups();
  });
  return server;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) start();
