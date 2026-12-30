// Notifications about new matches, on the dashboard's "Notifications" card.
//
// Turning them on asks the phone's permission, then saves this device's push address
// (save_push_subscription). The push-matches Edge Function sends them, in batches every
// 2 minutes, at most one every 10 minutes per creator (supabase/push-notifications.sql).
// On an iPhone they only work in the installed app (iOS 16.4 or later), so there the card
// first explains how to install it.
import { sb, isDemo } from './lib.js';
import { isInstalled, wireInstall } from './install.js';

const ua = navigator.userAgent;
const isIOS = /iphone|ipad|ipod/i.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1);
const supported = () => 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;

function keyBytes(b64u) {
  const s = b64u.replace(/-/g, '+').replace(/_/g, '/');
  const bin = atob(s + '='.repeat((4 - (s.length % 4)) % 4));
  return Uint8Array.from(bin, (c) => c.charCodeAt(0));
}
const sameKey = (buf, b64u) => {
  if (!buf) return false;
  const a = new Uint8Array(buf); const b = keyBytes(b64u);
  return a.length === b.length && a.every((x, i) => x === b[i]);
};

async function registration() {
  const reg = await navigator.serviceWorker.getRegistration();
  return reg || navigator.serviceWorker.register('/sw.js');
}
async function currentSub() {
  const reg = await navigator.serviceWorker.getRegistration();
  return reg ? reg.pushManager.getSubscription() : null;
}
async function save(sub) {
  const j = sub.toJSON();
  const { data, error } = await sb.rpc('save_push_subscription', { p_endpoint: j.endpoint, p_p256dh: j.keys?.p256dh, p_auth: j.keys?.auth })
    .then((r) => r, () => ({ error: true }));
  return !error && data?.ok === true;
}

// 'needs-install' (an iPhone, in the browser), 'unsupported', 'blocked', 'on' or 'off'.
async function state() {
  if (!supported()) return isIOS && !isInstalled() ? 'needs-install' : 'unsupported';
  if (Notification.permission === 'denied') return 'blocked';
  const sub = await currentSub();
  if (!sub || Notification.permission !== 'granted') return 'off';
  const { data } = await sb.rpc('push_status', { p_endpoint: sub.endpoint }).then((r) => r, () => ({ data: null }));
  if (data === true) return 'on';
  return (await save(sub)) ? 'on' : 'off'; // the phone kept it, the account didn't (another sign-in): save it again
}

// Signing out: this device stops getting the account's notifications.
export async function forgetThisDevice() {
  if (!supported()) return;
  const sub = await currentSub().catch(() => null);
  if (!sub) return;
  await sb.rpc('delete_push_subscription', { p_endpoint: sub.endpoint }).then(() => {}, () => {});
  await sub.unsubscribe().catch(() => {});
}

const TEXT = {
  'needs-install': ['On iPhone, notifications work in the app. Add Compatible to your home screen, open it from there, and turn them on.', 'How to add it'],
  off: ['Get a notification on this phone when someone matches you.', 'Turn on notifications'],
  on: ['Notifications are on for this device. You’ll hear about new matches within a few minutes.', 'Turn off'],
  blocked: ['Notifications are blocked for Compatible on this device. You can allow them in your phone’s settings.', ''],
};

// onState(now) is told each state the card shows, so the page can place the card.
// texts(): the page's own wording for some states ({ off: [line, button] }), or null.
export async function setupPush(card, { onState, texts } = {}) {
  if (!card) return;
  const { data: key } = await sb.rpc('push_public_key').then((r) => r, () => ({ data: null }));
  if (!key && !isDemo) return; // the keys aren't made yet: nothing to offer
  const text = card.querySelector('[data-push-text]');
  const btn = card.querySelector('[data-push-btn]');
  const note = card.querySelector('[data-push-note]');
  let now = await state().catch(() => 'unsupported');

  const paint = () => {
    card.hidden = now === 'unsupported';
    onState?.(now);
    if (card.hidden) return;
    const [line, label] = texts?.()?.[now] || TEXT[now];
    text.textContent = line;
    btn.hidden = !label;
    btn.textContent = label;
    btn.classList.toggle('tl-pill--solid', now === 'off' || now === 'needs-install');
    // On an iPhone in the browser, the button opens the install steps (js/install.js).
    if (now === 'needs-install') btn.setAttribute('data-install', ''); else btn.removeAttribute('data-install');
    if (now === 'needs-install') wireInstall(card);
  };
  paint();

  btn.addEventListener('click', async () => {
    if (now === 'needs-install') return; // install.js handles it
    note.textContent = '';
    btn.disabled = true;
    try {
      if (now === 'on') {
        await forgetThisDevice();
        now = 'off';
      } else {
        // Asked straight away, while the tap still counts: iPhones need that.
        const answer = await Notification.requestPermission();
        if (answer !== 'granted') { now = answer === 'denied' ? 'blocked' : 'off'; return; }
        const reg = await registration();
        await navigator.serviceWorker.ready;
        let sub = await reg.pushManager.getSubscription();
        if (sub && !sameKey(sub.options?.applicationServerKey, key)) { await sub.unsubscribe(); sub = null; }
        if (!sub) sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes(key) });
        if (await save(sub)) now = 'on';
        else note.textContent = 'That didn’t work. Please try again.';
      }
    } catch {
      note.textContent = 'That didn’t work on this device. Please try again.';
    } finally {
      btn.disabled = false;
      paint();
    }
  });
}
