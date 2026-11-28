// GDPR / ePrivacy consent manager. The site itself sets NO cookies. Only the optional embedded
// map (a third party) needs consent; the choice is stored in localStorage (strictly necessary).
import { $ } from './util.js';

const KEY = 'fdv-consent-v1';
const read = () => { try { return JSON.parse(localStorage.getItem(KEY)) || { maps: false, decided: false }; } catch { return { maps: false, decided: false }; } };
let state = read();
const listeners = new Set();

export const getConsent = () => state;
export function setConsent(patch) {
  state = { ...state, ...patch, decided: true, at: new Date().toISOString() };
  try { localStorage.setItem(KEY, JSON.stringify(state)); } catch { /* private mode: keep in memory */ }
  listeners.forEach((fn) => fn(state));
}
export const onConsent = (fn) => { listeners.add(fn); fn(state); };

function closeBanner() { $('#consent')?.remove(); }

function openBanner(focus = false) {
  if ($('#consent')) return;
  const box = document.createElement('div');
  box.id = 'consent';
  box.className = 'consent';
  box.setAttribute('role', 'dialog');
  box.setAttribute('aria-labelledby', 'consent-title');
  box.innerHTML = `
    <h2 id="consent-title">Your privacy</h2>
    <p>We do not use advertising or analytics cookies. One optional feature, the interactive map, loads content from a third party (Google or OpenStreetMap), which can receive your IP address. See our <a href="/privacy">Privacy Policy</a>.</p>
    <div class="consent__opts" hidden>
      <label><input type="checkbox" checked disabled><span><strong>Necessary</strong><br>Remembers this choice. Always on.</span></label>
      <label><input type="checkbox" id="consent-maps"><span><strong>Interactive map</strong><br>Loads an embedded map from a third party.</span></label>
    </div>
    <div class="consent__btns">
      <button type="button" class="btn btn--dark" data-act="reject">Reject optional</button>
      <button type="button" class="btn btn--ghost" data-act="custom">Customise</button>
      <button type="button" class="btn btn--dark" data-act="accept">Accept all</button>
    </div>`;
  document.body.append(box);
  $('#consent-maps', box).checked = state.maps;
  box.addEventListener('click', (e) => {
    const act = e.target.closest('[data-act]')?.dataset.act;
    if (!act) return;
    if (act === 'accept') { setConsent({ maps: true }); closeBanner(); }
    else if (act === 'reject') { setConsent({ maps: false }); closeBanner(); }
    else if (act === 'custom') {
      const opts = $('.consent__opts', box);
      if (opts.hidden) { opts.hidden = false; e.target.textContent = 'Save choices'; }
      else { setConsent({ maps: $('#consent-maps', box).checked }); closeBanner(); }
    }
  });
  if (focus) $('[data-act="reject"]', box).focus();
}

export function initConsent() {
  if (!state.decided) openBanner();
  document.addEventListener('click', (e) => { if (e.target.closest('[data-open-consent]')) openBanner(true); });
}
