// Installing Compatible on a phone (it's a PWA: site.webmanifest, sw.js).
//
// Android, and Chrome or Edge on a computer, offer to install it themselves: we keep that
// offer ("beforeinstallprompt") and use it when someone taps "Install the app". iPhones
// can't be asked, so the same button opens a short sheet: Share, then Add to Home
// Screen. Inside the Instagram, X or Facebook browser nothing can be installed, so the
// sheet says to open the page in Safari first.
//
// Anything marked data-install shows only when installing is possible here (and not
// once it's installed). data-install-card does too, and also hides for a month after
// its "Not now" (data-install-later). lib.js loads this on every page.

const LATER_KEY = 'install-later';
const LATER_MS = 30 * 24 * 60 * 60 * 1000;
let offer = null; // the browser's own install offer, until it's used

const ua = typeof navigator === 'undefined' ? '' : navigator.userAgent;
const isIOS = /iphone|ipad|ipod/i.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1);
const inAppBrowser = /Instagram|FBAN|FBAV|FB_IAB|Twitter|Snapchat|TikTok|musical_ly|Line\//i.test(ua);

export const isInstalled = () => typeof window !== 'undefined'
  && (window.matchMedia('(display-mode: standalone)').matches || window.navigator.standalone === true);

// 'prompt' (the browser can install it), 'ios', 'ios-inapp', or null (nothing to offer).
export function installMode() {
  if (isInstalled()) return null;
  if (offer) return 'prompt';
  if (isIOS) return inAppBrowser ? 'ios-inapp' : 'ios';
  return null;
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
  if (isIOS) openSheet(inAppBrowser);
}

const SHARE_ICON = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 15V3M7.5 7.5 12 3l4.5 4.5M7 11H5.5A1.5 1.5 0 0 0 4 12.5v7A1.5 1.5 0 0 0 5.5 21h13a1.5 1.5 0 0 0 1.5-1.5v-7a1.5 1.5 0 0 0-1.5-1.5H17"/></svg>';

function openSheet(inApp) {
  let sheet = document.getElementById('install-sheet');
  if (!sheet) {
    sheet = document.createElement('dialog');
    sheet.id = 'install-sheet';
    sheet.className = 'inst-sheet';
    sheet.setAttribute('aria-labelledby', 'install-title');
    document.body.append(sheet);
    sheet.addEventListener('click', (e) => { if (e.target === sheet) sheet.close(); }); // a tap outside closes it
  }
  sheet.innerHTML = inApp
    ? `<h2 id="install-title">Open Compatible in Safari first</h2>
      <p>This page is open inside another app, which can't add it to your home screen.</p>
      <ol><li>Tap <b>•••</b> or the menu, then <b>Open in Safari</b> (or <b>Open in browser</b>).</li>
      <li>In Safari, tap <b>Share</b> <span class="inst-icon">${SHARE_ICON}</span>, then <b>Add to Home Screen</b>.</li></ol>
      <button type="button" class="inst-ok">Got it</button>`
    : `<h2 id="install-title">Add Compatible to your home screen</h2>
      <ol><li>Tap <b>Share</b> <span class="inst-icon">${SHARE_ICON}</span> at the bottom of Safari (in Chrome, it's at the top).</li>
      <li>Scroll down and tap <b>Add to Home Screen</b>.</li>
      <li>Tap <b>Add</b>. Compatible opens from your home screen like an app.</li></ol>
      <button type="button" class="inst-ok">Got it</button>`;
  sheet.querySelector('.inst-ok').addEventListener('click', () => sheet.close());
  if (typeof sheet.showModal === 'function') sheet.showModal(); else sheet.setAttribute('open', '');
  sheet.querySelector('.inst-ok').focus();
}

if (typeof window !== 'undefined') {
  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault(); // we show our own button instead of the browser's banner
    offer = e;
    wireInstall();
  });
  window.addEventListener('appinstalled', () => { offer = null; wireInstall(); });
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', () => wireInstall());
  else wireInstall();

  // The service worker: a page for when there's no connection, and fonts, icons and flags
  // kept on the phone. Pages, scripts and data always come fresh from the network.
  if ('serviceWorker' in navigator) {
    window.addEventListener('load', () => { navigator.serviceWorker.register('/sw.js').catch(() => {}); });
  }
}
