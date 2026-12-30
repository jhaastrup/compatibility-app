import { CONFIG } from './config.js';
import './install.js'; // installing it on a phone, and the service worker

export { CONFIG };

export const isConfigured =
  !CONFIG.SUPABASE_URL.includes('YOUR-PROJECT') && !CONFIG.SUPABASE_ANON_KEY.startsWith('YOUR-');

// Until Supabase is set up, the app runs in demo mode: everything is stored
// in this browser only, so it can be tried locally with no setup.
export const isDemo = !isConfigured;
// "Report" on a match needs report_match() in the database. Until it's live, only
// demo mode shows it.
export const SAFETY_READY = isDemo;
// "Delete my account" (About you) uses delete_account(), live since 30 Dec 2026
// (supabase/delete-account.sql).
export const DELETE_READY = true;

// "Support Compatible": one tip button. In Africa it opens Bachs (naira, or the
// local currency Bachs offers); everywhere else Selar (dollars). Only plain https
// links are used; if one isn't set, the other is used everywhere.
const httpsOnly = (url) => (/^https:\/\/[^\s"'<>]+$/.test(url || '') ? url : '');
export const TIP_URL = httpsOnly(CONFIG.TIP_URL);         // Bachs
export const TIP_URL_USD = httpsOnly(CONFIG.TIP_URL_USD); // Selar
export const HAS_TIP = Boolean(TIP_URL || TIP_URL_USD);

// Where someone is, for the tip: their device's time zone (instant, and right for
// a Nigerian on a VPN), or the country Explore last saw their network in.
const AFRICA = new Set(('DZ AO BJ BW BF BI CV CM CF TD KM CG CD CI DJ EG GQ ER SZ ET GA GM GH GN GW KE LS LR '
  + 'LY MG MW ML MR MU MA MZ NA NE NG RW ST SN SC SL SO ZA SS SD TZ TG TN UG ZM ZW EH RE YT SH').split(' '));
const AFRICA_ZONES = new Set(['Atlantic/Cape_Verde', 'Atlantic/St_Helena', 'Indian/Antananarivo', 'Indian/Comoro',
  'Indian/Mahe', 'Indian/Mauritius', 'Indian/Mayotte', 'Indian/Reunion']);
const COUNTRY_KEY = 'visitor-country'; // { code, at }: from Explore (browse_quizzes' visitor_country)
export function rememberCountry(code) {
  if (!/^[A-Z]{2}$/.test(code || '')) return;
  try { localStorage.setItem(COUNTRY_KEY, JSON.stringify({ code, at: Date.now() })); } catch { /* private mode */ }
}
function seenCountry() {
  try {
    const s = JSON.parse(localStorage.getItem(COUNTRY_KEY) || 'null');
    if (s && /^[A-Z]{2}$/.test(s.code) && Date.now() - Number(s.at) < 30 * 24 * 60 * 60 * 1000) return s.code;
  } catch { /* ignore */ }
  return null;
}
function timeZone() {
  try { return Intl.DateTimeFormat().resolvedOptions().timeZone || ''; } catch { return ''; }
}
// { url, label, place: 'africa' | 'world' }, or null when no tip link is set.
export function tipChoice() {
  if (!HAS_TIP) return null;
  const tz = timeZone();
  const country = seenCountry();
  const africa = tz.startsWith('Africa/') || AFRICA_ZONES.has(tz) || (!!country && AFRICA.has(country));
  const url = africa ? (TIP_URL || TIP_URL_USD) : (TIP_URL_USD || TIP_URL);
  const nigeria = country ? country === 'NG' : tz === 'Africa/Lagos';
  if (url === TIP_URL_USD) return { url, label: 'Tip in $', place: 'world' };
  return { url, label: nigeria ? 'Tip in ₦' : 'Send a tip', place: 'africa' };
}

// Sponsor slot (CONFIG.SPONSOR): null when not set, when its link isn't a plain
// https link, or once its `until` date has passed.
export const SPONSOR = (() => {
  const s = CONFIG.SPONSOR;
  if (!s || !s.title || !httpsOnly(s.url)) return null;
  if (s.until && Date.now() > Date.parse(s.until)) return null;
  return s;
})();

// The sponsor's link with utm_ tags; `spot` says where on Compatible it was clicked.
function sponsorUrl(spot) {
  const u = new URL(SPONSOR.url);
  u.searchParams.set('utm_source', 'compatiblequiz');
  u.searchParams.set('utm_medium', 'sponsored');
  if (SPONSOR.campaign) u.searchParams.set('utm_campaign', SPONSOR.campaign);
  u.searchParams.set('utm_content', spot);
  return u.href;
}

export function sponsorCard(spot) {
  if (!SPONSOR) return '';
  return `<aside class="sponsor-card" aria-label="Sponsored">
    <p class="sponsor-label">Sponsored</p>
    <h3 class="sponsor-title">${escapeHtml(SPONSOR.title)}</h3>
    <p class="sponsor-text">${escapeHtml(SPONSOR.text)}</p>
    <a class="btn btn-secondary btn-sm sponsor-cta" href="${escapeHtml(sponsorUrl(spot))}" target="_blank" rel="noopener sponsored">${escapeHtml(SPONSOR.cta || 'Learn more')} &rarr;</a>
    ${SPONSOR.note ? `<p class="sponsor-note">${escapeHtml(SPONSOR.note)}</p>` : ''}
  </aside>`;
}

// Static pages: <div data-sponsor="spot-name" hidden></div> is filled with the card.
if (SPONSOR && typeof document !== 'undefined') {
  document.querySelectorAll('[data-sponsor]').forEach((el) => {
    el.innerHTML = sponsorCard(el.dataset.sponsor);
    el.hidden = false;
  });
}

// Points every <a data-tip-link> at the tip link for where they are (tipChoice),
// with its label in the link's [data-tip-label] when it has one.
export function wireTipLinks(root = document) {
  const tip = tipChoice();
  root.querySelectorAll('a[data-tip-link]').forEach((a) => {
    a.hidden = !tip;
    if (!tip) return;
    a.href = tip.url; a.target = '_blank'; a.rel = 'noopener';
    a.dataset.tipPlace = tip.place;
    const label = a.querySelector('[data-tip-label]');
    if (label) label.textContent = tip.label;
  });
}

// Elements marked data-tip stay hidden until a tip link is set in config.js.
if (HAS_TIP && typeof document !== 'undefined') {
  document.querySelectorAll('[data-tip]').forEach((el) => { el.hidden = false; });
  wireTipLinks();
}

export const sb = isConfigured
  ? (await import('https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2/+esm'))
    .createClient(CONFIG.SUPABASE_URL, CONFIG.SUPABASE_ANON_KEY)
  : (await import('./demo.js')).createDemoClient(); // demo code only loads in demo mode

// A time of day as "1:00 AM", whatever language the browser is set to: in
// Nigeria (en-NG) and the UK, toLocaleTimeString writes just "1:00", with no AM or PM.
export function clockTime(value) {
  const t = new Date(value);
  if (Number.isNaN(t.getTime())) return '';
  const h = t.getHours();
  return `${h % 12 || 12}:${String(t.getMinutes()).padStart(2, '0')} ${h < 12 ? 'AM' : 'PM'}`;
}

export function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#039;');
}

export const $ = (sel, root = document) => root.querySelector(sel);
export const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];

const isLocal = ['localhost', '127.0.0.1', ''].includes(location.hostname);

export function quizLink(slug) {
  if (CONFIG.PRETTY_LINKS && !isLocal) return `${location.origin}/q/${slug}`;
  return `${location.origin}/quiz.html?u=${encodeURIComponent(slug)}`;
}

export function slugify(text) {
  return String(text || '')
    .toLowerCase()
    .normalize('NFKD').replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 30)
    .replace(/-+$/g, '');
}

export function storage(kind = 'local') {
  try {
    const s = kind === 'session' ? window.sessionStorage : window.localStorage;
    const probe = '__probe__';
    s.setItem(probe, '1');
    s.removeItem(probe);
    return {
      get(key) { try { return JSON.parse(s.getItem(key)); } catch { return null; } },
      set(key, val) { try { s.setItem(key, JSON.stringify(val)); } catch { /* ignore */ } },
      remove(key) { try { s.removeItem(key); } catch { /* ignore */ } },
    };
  } catch {
    const mem = new Map();
    return { get: (k) => mem.get(k) ?? null, set: (k, v) => mem.set(k, v), remove: (k) => mem.delete(k) };
  }
}

export function toast(message, kind = 'info') {
  let host = $('#toast-host');
  if (!host) {
    host = document.createElement('div');
    host.id = 'toast-host';
    host.setAttribute('aria-live', 'polite');
    document.body.appendChild(host);
  }
  const el = document.createElement('div');
  el.className = `toast toast-${kind}`;
  el.textContent = message;
  host.appendChild(el);
  setTimeout(() => el.classList.add('toast-out'), 2600);
  setTimeout(() => el.remove(), 3000);
}

export function timeAgo(iso) {
  const s = Math.max(1, Math.round((Date.now() - new Date(iso).getTime()) / 1000));
  if (s < 60) return 'just now';
  const m = Math.round(s / 60); if (m < 60) return `${m} min ago`;
  const h = Math.round(m / 60); if (h < 24) return `${h} hr ago`;
  const d = Math.round(h / 24); if (d < 7) return `${d} day${d > 1 ? 's' : ''} ago`;
  return new Date(iso).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });
}

export function waChatLink(e164, text) {
  const digits = String(e164).replace(/\D/g, '');
  return `https://wa.me/${digits}${text ? `?text=${encodeURIComponent(text)}` : ''}`;
}

export function waShareLink(text) {
  return `https://wa.me/?text=${encodeURIComponent(text)}`;
}

// A new post on X with the text and link filled in (X's web intent).
export function xShareLink(text, url) {
  return `https://x.com/intent/tweet?text=${encodeURIComponent(text)}&url=${encodeURIComponent(url)}`;
}

export async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.style.position = 'absolute';
    ta.style.left = '-9999px';
    document.body.appendChild(ta);
    ta.select();
    let ok = false;
    try { ok = document.execCommand('copy'); } catch { ok = false; }
    ta.remove();
    return ok;
  }
}

export function setupBanner() {
  if (!isDemo) return;
  const bar = document.createElement('div');
  bar.className = 'setup-banner';
  bar.innerHTML = '<strong>Demo mode</strong> — everything is saved in this browser only. '
    + 'Add your Supabase details in <code>js/config.js</code> to go live. '
    + '<button type="button" class="btn btn-ghost btn-sm" id="demo-reset">Reset demo</button>';
  document.body.prepend(bar);
  bar.querySelector('#demo-reset').addEventListener('click', (e) => {
    const btn = e.currentTarget;
    if (btn.dataset.confirm !== 'yes') {
      btn.dataset.confirm = 'yes';
      btn.textContent = 'Click again to erase all demo data';
      return;
    }
    import('./demo.js').then(({ resetDemo }) => {
      resetDemo();
      location.href = '/';
    });
  });
}

export async function requireSession() {
  const { data } = await sb.auth.getSession();
  if (!data.session) {
    // If Google (or an expired link) sent someone back with an error, tell
    // the sign-in page so it can explain instead of silently starting over.
    const back = new URLSearchParams(location.hash.slice(1) || location.search.slice(1));
    location.replace(back.get('error') ? '/login.html?signin=failed' : '/login.html');
    return null;
  }
  return data.session;
}

// Set on the sign-in page when someone ticks "I'm 18 or older" and then
// signs in with Google, so the dashboard can record it with their account.
export const ADULT_KEY = 'compatible-adult-confirmed-at';

// Age and gender for Explore. Signed-in people can keep them on their account
// (from the dashboard, or the first time they fill them in on Explore) so
// Explore doesn't ask on every visit. Kept in the account's metadata. The age
// is never shown and is saved with the day it was given, so it goes up by
// itself each year. The gender also puts their quiz under Men or Women in Explore
// (explore_gender_public), so people can filter by it; Explore's list picks
// that up within 2 minutes (supabase/explore-list.sql).
// shown: true / false once they've chosen, null if they saved a gender before
// it could be shown (22-23 Dec) and haven't been asked yet.
export function aboutFromUser(user) {
  const m = user?.user_metadata || {};
  const age = Number(m.explore_age);
  if (!Number.isInteger(age) || age < 18 || age > 99) return null;
  const set = Date.parse(m.explore_age_set || '');
  const years = Number.isFinite(set) ? Math.max(0, Math.floor((Date.now() - set) / (365.25 * 864e5))) : 0;
  const gender = m.explore_gender === 'male' || m.explore_gender === 'female' ? m.explore_gender : null;
  const shown = typeof m.explore_gender_public === 'boolean' ? m.explore_gender_public : null;
  return { age: Math.min(age + years, 99), gender, shown };
}

// about: { age, gender, shown } to save, or null to forget them. shown is
// whether the gender shows on their quiz in Explore (yes unless they said no).
// Resolves to true when saved.
export async function saveAboutToAccount(about) {
  const data = about
    ? {
        explore_age: about.age,
        explore_age_set: new Date().toISOString().slice(0, 10),
        explore_gender: about.gender || null,
        explore_gender_public: about.gender ? about.shown !== false : null,
      }
    : { explore_age: null, explore_age_set: null, explore_gender: null, explore_gender_public: null, explore_state: null };
  const { error } = await sb.auth.updateUser({ data }).then((r) => r, () => ({ error: true }));
  return !error;
}

// Nigeria's 36 states and the FCT, by their ISO 3166-2:NG codes, for "Your state"
// (About you, the builder) and Explore's State filter. A creator's state shows on
// their quiz in Explore and puts it first for people in the same state
// (supabase/explore-states.sql). We don't guess it from the network: in Nigeria
// most mobile data shows as Lagos wherever the phone is.
export const NG_STATES = [
  ['AB', 'Abia'], ['FC', 'Abuja (FCT)'], ['AD', 'Adamawa'], ['AK', 'Akwa Ibom'], ['AN', 'Anambra'], ['BA', 'Bauchi'],
  ['BY', 'Bayelsa'], ['BE', 'Benue'], ['BO', 'Borno'], ['CR', 'Cross River'], ['DE', 'Delta'], ['EB', 'Ebonyi'],
  ['ED', 'Edo'], ['EK', 'Ekiti'], ['EN', 'Enugu'], ['GO', 'Gombe'], ['IM', 'Imo'], ['JI', 'Jigawa'], ['KD', 'Kaduna'],
  ['KN', 'Kano'], ['KT', 'Katsina'], ['KE', 'Kebbi'], ['KO', 'Kogi'], ['KW', 'Kwara'], ['LA', 'Lagos'], ['NA', 'Nasarawa'],
  ['NI', 'Niger'], ['OG', 'Ogun'], ['ON', 'Ondo'], ['OS', 'Osun'], ['OY', 'Oyo'], ['PL', 'Plateau'], ['RI', 'Rivers'],
  ['SO', 'Sokoto'], ['TA', 'Taraba'], ['YO', 'Yobe'], ['ZA', 'Zamfara'],
];
const STATE_NAMES = new Map(NG_STATES);
export const stateName = (code) => STATE_NAMES.get(String(code || '').toUpperCase()) || null;
export const validState = (code) => (stateName(code) ? String(code).toUpperCase() : null);

// Whether to offer a state: their network was last seen in Nigeria (Explore),
// or, before that's known, their phone is set to Nigerian time.
export function inNigeria() {
  const country = seenCountry();
  return country ? country === 'NG' : timeZone() === 'Africa/Lagos';
}

export function stateFromUser(user) {
  return validState(user?.user_metadata?.explore_state);
}

// Saves (or, with null, removes) the state on the account. Resolves to true when saved.
export async function saveStateToAccount(code) {
  const { error } = await sb.auth.updateUser({ data: { explore_state: validState(code) } }).then((r) => r, () => ({ error: true }));
  return !error;
}

// <option>s for a state select: a first option, then the states A to Z.
export function stateOptions(selected, first = 'Choose your state') {
  const pick = validState(selected);
  return `<option value="">${escapeHtml(first)}</option>`
    + NG_STATES.map(([code, name]) => `<option value="${code}"${code === pick ? ' selected' : ''}>${escapeHtml(name)}</option>`).join('');
}

// The account as Auth has it now. A session saved in this browser can be
// older than a change made on another device (for example "About you").
export async function currentUser() {
  const { data } = await sb.auth.getUser().then((r) => r, () => ({ data: null }));
  return data?.user || null;
}

// The words for a saved gender (a letter, then the word).
export const GENDER_LETTER = { male: ['M', 'Man'], female: ['F', 'Woman'] };
// "• F" for the line under a quiz in a list, read out as "Woman". Nothing for
// creators who don't show their gender.
export function genderHtml(g) {
  const [letter, word] = (Object.hasOwn(GENDER_LETTER, g) && GENDER_LETTER[g]) || [];
  return letter ? ` <span>&bull; <span role="img" aria-label="${word}">${letter}</span></span>` : '';
}

// Common dialling codes. The first match for the visitor's time zone is preselected.
export const DIAL_CODES = [
  { code: '234', label: '+234 Nigeria', zones: ['Africa/Lagos'] },
  { code: '233', label: '+233 Ghana', zones: ['Africa/Accra'] },
  { code: '254', label: '+254 Kenya', zones: ['Africa/Nairobi'] },
  { code: '27', label: '+27 South Africa', zones: ['Africa/Johannesburg'] },
  { code: '256', label: '+256 Uganda', zones: ['Africa/Kampala'] },
  { code: '255', label: '+255 Tanzania', zones: ['Africa/Dar_es_Salaam'] },
  { code: '237', label: '+237 Cameroon', zones: ['Africa/Douala'] },
  { code: '221', label: '+221 Senegal', zones: ['Africa/Dakar'] },
  { code: '20', label: '+20 Egypt', zones: ['Africa/Cairo'] },
  { code: '44', label: '+44 United Kingdom', zones: ['Europe/London'] },
  { code: '353', label: '+353 Ireland', zones: ['Europe/Dublin'] },
  { code: '1', label: '+1 US / Canada', zones: ['America/'] },
  { code: '49', label: '+49 Germany', zones: ['Europe/Berlin'] },
  { code: '33', label: '+33 France', zones: ['Europe/Paris'] },
  { code: '31', label: '+31 Netherlands', zones: ['Europe/Amsterdam'] },
  { code: '971', label: '+971 UAE', zones: ['Asia/Dubai'] },
  { code: '91', label: '+91 India', zones: ['Asia/Kolkata', 'Asia/Calcutta'] },
  { code: '61', label: '+61 Australia', zones: ['Australia/'] },
];

export function guessDialCode() {
  let tz = '';
  try { tz = Intl.DateTimeFormat().resolvedOptions().timeZone || ''; } catch { tz = ''; }
  const hit = DIAL_CODES.find((d) => d.zones.some((z) => tz === z || (z.endsWith('/') && tz.startsWith(z))));
  return hit ? hit.code : '234';
}

// Turns "0801 234 5678" + "234" into "+2348012345678".
export function toE164(dialCode, local) {
  const raw = String(local || '').trim();
  if (raw.startsWith('+')) return '+' + raw.replace(/\D/g, '');
  if (raw.startsWith('00')) return '+' + raw.replace(/\D/g, '').slice(2);
  const digits = raw.replace(/\D/g, '').replace(/^0+/, '');
  return `+${dialCode}${digits}`;
}

export const IMPORTANCE = {
  dealbreaker: { label: 'Dealbreaker', hint: 'They must pick an answer you accept' },
  important: { label: 'Important', hint: 'Counts a lot towards the score' },
  nice: { label: 'Nice to have', hint: 'Counts a little' },
};

// How matches can reach a creator. Order here is the order shown everywhere.
export const METHOD_ORDER = ['instagram', 'snapchat', 'x', 'whatsapp', 'email'];
export const CONTACT_METHODS = {
  instagram: { label: 'Instagram', field: 'Instagram handle', via: 'Instagram' },
  snapchat: { label: 'Snapchat', field: 'Snapchat username', via: 'Snapchat' },
  x: { label: 'X', field: 'X (Twitter) handle', via: 'X' },
  whatsapp: { label: 'WhatsApp', field: 'WhatsApp number', via: 'WhatsApp' },
  email: { label: 'Email', field: 'Email', via: 'email' },
};
export const isHandleMethod = (m) => m === 'instagram' || m === 'snapchat' || m === 'x';

// Accepts "@name", "name" or a pasted profile link and returns just the handle.
export function normalizeHandle(method, raw) {
  let v = String(raw || '').trim();
  v = v.replace(/^(https?:\/\/)?(www\.|m\.|mobile\.)?(instagram\.com|instagr\.am|x\.com|twitter\.com)\//i, '');
  v = v.replace(/^(https?:\/\/)?(www\.)?snapchat\.com\/(add\/)?/i, ''); // snapchat.com/add/name or snapchat.com/@name
  v = v.replace(/[/?#].*$/, '');
  v = v.replace(/^@+/, '');
  return method === 'instagram' || method === 'snapchat' ? v.toLowerCase() : v;
}

export function isValidHandle(method, handle) {
  if (method === 'instagram') return /^[a-z0-9._]{1,30}$/.test(handle) && /[a-z0-9]/.test(handle);
  // Snapchat: 3 to 15 characters, starting with a letter and ending with a letter or number.
  if (method === 'snapchat') return /^[a-z][a-z0-9._-]{1,13}[a-z0-9]$/.test(handle);
  return /^[A-Za-z0-9_]{1,15}$/.test(handle);
}

export function profileLink(method, handle) {
  const h = encodeURIComponent(handle);
  if (method === 'instagram') return `https://www.instagram.com/${h}/`;
  if (method === 'snapchat') return `https://www.snapchat.com/add/${h}`;
  return `https://x.com/${h}`;
}
