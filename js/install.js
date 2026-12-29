// Installing Compatible on a phone (it's a PWA: site.webmanifest, sw.js).
//
// Chrome on Android, and Chrome or Edge on a computer, can offer to install it themselves:
// we keep that offer ("beforeinstallprompt") and use it when someone taps "Install the
// app". Without one (iPhones never make it; on Android, Chrome often waits, and Samsung
// Internet, Opera and Firefox don't make it), the same button opens a short sheet with the
// steps: Share, then Add to Home Screen on an iPhone; the menu, then Install app on
// Android. Inside the Instagram, X or Facebook browser nothing can be installed, so the
// sheet says to open the page in Safari or Chrome first.
//
// Anything marked data-install shows only when installing is possible here (and not
// once it's installed: in the app itself, and on Android also back in the browser, which
// shares the app's storage, so the "app-installed" note set by the app is seen there). data-install-card does too, and also hides for a month after
// its "Not now" (data-install-later). lib.js loads this on every page.

const LATER_KEY = 'install-later';
const LATER_MS = 30 * 24 * 60 * 60 * 1000;
// Set when the app is installed or opened; renewed each time it's opened. After 60 days
// without the app being opened it no longer counts, in case it was removed.
const INSTALLED_KEY = 'app-installed';
const INSTALLED_MS = 60 * 24 * 60 * 60 * 1000;
let offer = null; // the browser's own install offer, until it's used

const ua = typeof navigator === 'undefined' ? '' : navigator.userAgent;
const isIOS = /iphone|ipad|ipod/i.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1);
const isAndroid = !isIOS && /Android/i.test(ua);
const inAppBrowser = /Instagram|FBAN|FBAV|FB_IAB|Twitter|Snapchat|TikTok|musical_ly|Line\//i.test(ua);

export const isInstalled = () => typeof window !== 'undefined'
  && (window.matchMedia('(display-mode: standalone)').matches || window.navigator.standalone === true);

// 'prompt' (the browser can install it), 'ios', 'ios-inapp', 'android', 'android-inapp',
// or null (nothing to offer: a computer whose browser can't install it).
export function installMode() {
  if (isInstalled() || installedEarlier()) return null;
  if (offer) return 'prompt';
  if (isIOS) return inAppBrowser ? 'ios-inapp' : 'ios';
  if (isAndroid) return inAppBrowser ? 'android-inapp' : 'android';
  return null;
}

function installedEarlier() {
  try { return Date.now() - Number(localStorage.getItem(INSTALLED_KEY)) < INSTALLED_MS; } catch { return false; }
}
function noteInstalled(yes) {
  try { if (yes) localStorage.setItem(INSTALLED_KEY, String(Date.now())); else localStorage.removeItem(INSTALLED_KEY); } catch { /* private mode */ }
}

// Counting installs (supabase/app-installs.sql): anonymous. A random id for this device,
// kept in its own storage, says when the app was installed (browsers that tell us) and,
// at most once a day, that it was opened from the home screen. No account is attached.
const DEVICE_KEY = 'app-device';
const OPEN_DAY_KEY = 'app-open-day';
const platform = isIOS ? 'ios' : isAndroid ? 'android' : 'desktop';

function deviceId() {
  try {
    let id = localStorage.getItem(DEVICE_KEY);
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(id || '')) {
      id = crypto.randomUUID();
      localStorage.setItem(DEVICE_KEY, id);
    }
    return id;
  } catch { return null; } // private mode, or a browser without randomUUID
}

async function countInstall(event) {
  const id = deviceId();
  if (!id) return;
  try {
    const { sb } = await import('./lib.js'); // not imported at the top: lib.js loads this file
    await sb.rpc('record_app_event', { p_device: id, p_event: event, p_platform: platform });
  } catch { /* a count missed is fine */ }
}

function countOpen() {
  const today = new Date().toISOString().slice(0, 10);
  try {
    if (localStorage.getItem(OPEN_DAY_KEY) === today) return;
    localStorage.setItem(OPEN_DAY_KEY, today);
  } catch { return; }
  countInstall('opened');
}

function laterRecently() {
  try { return Date.now() - Number(localStorage.getItem(LATER_KEY)) < LATER_MS; } catch { return false; }
}

// Shows or hides the install buttons and cards under root, and wires the new ones.
export function wireInstall(root = document) {
  const mode = installMode();
  root.querySelectorAll('[data-install]').forEach((el) => {
    el.hidden = !mode;
    if (el.dataset.installWired) return;
    el.dataset.installWired = '1';
    el.addEventListener('click', (e) => { e.preventDefault(); install(); });
  });
  root.querySelectorAll('[data-install-card]').forEach((card) => {
    card.hidden = !mode || laterRecently();
    const later = card.querySelector('[data-install-later]');
    if (later && !later.dataset.installWired) {
      later.dataset.installWired = '1';
      later.addEventListener('click', () => {
        try { localStorage.setItem(LATER_KEY, String(Date.now())); } catch { /* private mode */ }
        card.hidden = true;
      });
    }
  });
}

async function install() {
  if (offer) {
    const asked = offer;
    offer = null;
    asked.prompt();
    try { await asked.userChoice; } catch { /* closed */ }
    wireInstall();
    return;
  }
  const mode = installMode();
  if (mode) openSheet(mode);
}

const SHARE_ICON = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 15V3M7.5 7.5 12 3l4.5 4.5M7 11H5.5A1.5 1.5 0 0 0 4 12.5v7A1.5 1.5 0 0 0 5.5 21h13a1.5 1.5 0 0 0 1.5-1.5v-7a1.5 1.5 0 0 0-1.5-1.5H17"/></svg>';
// Chrome's menu button on Android: three dots.
const MENU_ICON = '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="5" r="1.6" fill="#e8929a" stroke="none"/><circle cx="12" cy="12" r="1.6" fill="#e8929a" stroke="none"/><circle cx="12" cy="19" r="1.6" fill="#e8929a" stroke="none"/></svg>';

const SHEETS = {
  ios: `<h2 id="install-title">Add Compatible to your home screen</h2>
      <ol><li>Tap <b>Share</b> <span class="inst-icon">${SHARE_ICON}</span> at the bottom of Safari (in Chrome, it's at the top).</li>
      <li>Scroll down and tap <b>Add to Home Screen</b>.</li>
      <li>Tap <b>Add</b>. Compatible opens from your home screen like an app.</li></ol>`,
  'ios-inapp': `<h2 id="install-title">Open Compatible in Safari first</h2>
      <p>This page is open inside another app, which can't add it to your home screen.</p>
      <ol><li>Tap <b>•••</b> or the menu, then <b>Open in Safari</b> (or <b>Open in browser</b>).</li>
      <li>In Safari, tap <b>Share</b> <span class="inst-icon">${SHARE_ICON}</span>, then <b>Add to Home Screen</b>.</li></ol>`,
  android: `<h2 id="install-title">Add Compatible to your home screen</h2>
      <ol><li>Tap the menu <span class="inst-icon">${MENU_ICON}</span> at the top right of Chrome (in Samsung Internet, it's <b>☰</b> at the bottom).</li>
      <li>Tap <b>Install app</b> or <b>Add to Home screen</b>.</li>
      <li>Tap <b>Install</b> (or <b>Add</b>). Compatible opens from your home screen like an app.</li></ol>`,
  'android-inapp': `<h2 id="install-title">Open Compatible in Chrome first</h2>
      <p>This page is open inside another app, which can't add it to your home screen.</p>
      <ol><li>Tap <span class="inst-icon">${MENU_ICON}</span> or <b>•••</b>, then <b>Open in Chrome</b> (or <b>Open in browser</b>).</li>
      <li>In Chrome, tap the menu <span class="inst-icon">${MENU_ICON}</span>, then <b>Install app</b> or <b>Add to Home screen</b>.</li></ol>`,
};

function openSheet(mode) {
  let sheet = document.getElementById('install-sheet');
  if (!sheet) {
    sheet = document.createElement('dialog');
    sheet.id = 'install-sheet';
    sheet.className = 'inst-sheet';
    sheet.setAttribute('aria-labelledby', 'install-title');
    document.body.append(sheet);
    sheet.addEventListener('click', (e) => { if (e.target === sheet) sheet.close(); }); // a tap outside closes it
  }
  sheet.innerHTML = `${SHEETS[mode] || SHEETS.ios}
      <button type="button" class="inst-ok">Got it</button>`;
  sheet.querySelector('.inst-ok').addEventListener('click', () => sheet.close());
  if (typeof sheet.showModal === 'function') sheet.showModal(); else sheet.setAttribute('open', '');
  sheet.querySelector('.inst-ok').focus();
}

if (typeof window !== 'undefined') {
  window.addEventListener('beforeinstallprompt', (e) => {
    noteInstalled(false); // browsers only offer this while it isn't installed (or after it was removed)
    e.preventDefault(); // we show our own button instead of the browser's banner
    offer = e;
    wireInstall();
  });
  window.addEventListener('appinstalled', () => { offer = null; noteInstalled(true); wireInstall(); countInstall('installed'); });
  if (isInstalled()) { noteInstalled(true); countOpen(); } // opened as the app
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', () => wireInstall());
  else wireInstall();

  // The service worker: a page for when there's no connection, and fonts, icons and flags
  // kept on the phone. Pages, scripts and data always come fresh from the network.
  if ('serviceWorker' in navigator) {
    window.addEventListener('load', () => { navigator.serviceWorker.register('/sw.js').catch(() => {}); });
  }
}
