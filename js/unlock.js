// "More quizzes today": once today's free quizzes are used up, a visitor can pay
// for 5, 8 or 15 more quizzes that day, once a day. Payment is
// by Bachs: create_unlock() in supabase/unlocks.sql gives this browser a code,
// the unlock-checkout function opens the Bachs checkout, bachs-webhook marks it
// paid, and redeem_unlock() adds the quizzes when they come back. The prices
// and Bachs products are in app_private_settings (unlock_price_5, unlock_product_5, ...).
// Outside Africa the packs are in dollars ($2 / $3 / $5: unlock_price_usd_5,
// unlock_product_usd_5, ...) once unlock_usd_mode is 'on' (supabase/usd-unlocks.sql),
// with a tip (Selar) offered as the alternative.
// Shown only while unlock_mode is 'on', or 'test' for the accounts listed in
// unlock_testers (they also get it at the top of Explore). Used by explore.js and quiz.js.
import { sb, CONFIG, storage, isDemo, toast, clockTime, escapeHtml, tipChoice } from './lib.js';

const local = storage();
const session = storage('session');
const CODE_KEY = 'unlock-code';       // { code, at, paid }: started (paid: came back from checkout), not added yet
const APPLIED_KEY = 'unlock-applied'; // { day, code }: already added to this browser's count
const KEEP_MS = 2 * 24 * 60 * 60 * 1000; // a paid code can be used for 2 days
// A checkout lasts 60 minutes, but Bachs can confirm a bank transfer hours later
// (on 25 Dec, up to 4 hours after the checkout opened), so keep it for a day.
const PENDING_MS = 24 * 60 * 60 * 1000;

const params = new URLSearchParams(location.search);

const count = (kind) => sb.rpc('count_explore', { p_kind: kind }).then(() => {}, () => {});
const sleep = (ms) => new Promise((r) => { setTimeout(r, ms); });
const todayUtc = () => new Date().toISOString().slice(0, 10);
const naira = (n) => `₦${Number(n).toLocaleString('en-NG')}`;
const dollars = (n) => `$${Number(n).toLocaleString('en-US', { maximumFractionDigits: 2 })}`;
// A pack's price in its own currency: naira in Africa, dollars elsewhere.
const money = (t) => (t.currency === 'USD' ? dollars(t.price) : naira(t.price));

function storedCode() {
  const s = local.get(CODE_KEY);
  if (!s || !/^[0-9a-f]{64}$/.test(s.code || '') || !(Date.now() - Number(s.at) < KEEP_MS)) {
    local.remove(CODE_KEY);
    return null;
  }
  return s;
}

// Bachs sends them back with ?unlock=<code> after paying (or ?unlock_cancelled=1).
// Returns the code, taken out of the address.
export function takeReturnCode() {
  if (!params.has('unlock') && !params.has('unlock_cancelled')) return null;
  const url = new URL(location.href);
  // Bachs adds checkout_id; it may join it with "?" instead of "&".
  const m = String(params.get('unlock') || '').match(/^[0-9a-f]{64}/);
  const cancelled = params.has('unlock_cancelled');
  ['unlock', 'unlock_cancelled', 'checkout_id'].forEach((k) => url.searchParams.delete(k));
  history.replaceState(history.state, '', url.pathname + url.search + url.hash);
  if (cancelled) {
    local.remove(CODE_KEY); // that checkout wasn't paid
    toast('No payment was made.');
    return null;
  }
  if (!m) return null;
  // Kept in case it needs checking again (a link opened in another browser works too).
  const s = storedCode();
  local.set(CODE_KEY, { code: m[0], at: s?.code === m[0] ? s.at : Date.now(), paid: true });
  return m[0];
}

// This browser's count of today's quizzes goes down too, so the pages let them in.
function addToToday(code, quizzes) {
  const done = local.get(APPLIED_KEY);
  if (done && done.code === code) return;
  const t = local.get('quizzes-today');
  const n = t && t.day === todayUtc() ? Number(t.n) || 0 : 0;
  local.set('quizzes-today', { day: todayUtc(), n: n - quizzes, limit: t?.limit ?? null });
  local.set(APPLIED_KEY, { day: todayUtc(), code });
}

// Bought while signed in, but back in a browser where they aren't: the quizzes
// are on their account, to use once they sign in here (or where they bought).
let onAccount = 0;

async function redeemOnce(code) {
  const { data, error } = await sb.rpc('redeem_unlock', { p_code: code }).then((r) => r, () => ({ error: true }));
  const status = error || !data ? 'error' : data.status;
  const quizzes = Number(data?.quizzes) || 5;
  if (status === 'unlocked' && data.here === false) {
    infoPromise = null;
    if (!data.again) count('unlock_done');
    local.remove(CODE_KEY);
    onAccount = quizzes;
    return { status: 'on_account', quizzes };
  }
  if (status === 'unlocked') {
    infoPromise = null; // used today now
    if (!data.again) count('unlock_done');
    addToToday(code, quizzes);
    local.remove(CODE_KEY);
  } else if (['used', 'expired', 'unknown'].includes(status)) {
    local.remove(CODE_KEY);
  } else if (status === 'pending') {
    const s = storedCode();
    if (s && Date.now() - Number(s.at) > PENDING_MS) local.remove(CODE_KEY);
  }
  return { status, quizzes };
}

// Ask Bachs directly whether the checkout was paid (unlock-checkout with
// action 'verify'), so a late or missing webhook doesn't keep them waiting.
// Bachs also says whether a payment is on its way (paying: a bank transfer
// sent but not confirmed yet), so they aren't asked to pay a second time.
async function askBachs(code) {
  if (isDemo) {
    const { data } = await sb.rpc('demo_bachs_check', { p_code: code }).then((r) => r, () => ({ data: null }));
    return data || null;
  }
  return fetch(`${CONFIG.SUPABASE_URL}/functions/v1/unlock-checkout`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ code, action: 'verify' }),
  }).then((r) => r.json(), () => null).catch(() => null);
}
const paying = new Set();    // codes with a payment on its way, by Bachs's last answer on this page
const payAnyway = new Set(); // codes they said they didn't pay for ("Didn't pay?")
async function checkPaid(code, ask) {
  let r = await redeemOnce(code);
  if (r.status === 'pending' && ask) {
    const b = await askBachs(code);
    if (b?.paying) paying.add(code);
    else if (b) paying.delete(code);
    r = await redeemOnce(code);
  }
  return r;
}

// Paid but never added here (the code was lost, or they left before coming
// back): claim_paid_unlocks() adds every payment this visitor made today.
async function claimPaid() {
  const { data } = await sb.rpc('claim_paid_unlocks').then((r) => r, () => ({ data: null }));
  const quizzes = Number(data?.quizzes) || 0;
  if (data?.status !== 'unlocked' || !quizzes) return 0;
  infoPromise = null;
  count('unlock_done');
  addToToday(`claim-${Date.now()}`, quizzes);
  return quizzes;
}

const thanks = (quizzes) => toast(`Thank you! You can take ${quizzes} more quizzes today.`, 'success');

// Back from checkout: wait for the payment to be confirmed (usually a second or two).
// Returns true once the quizzes are added; otherwise the limit screen shows
// where the payment stands (mountOffer below).
export async function confirmReturn(code, showWaiting) {
  showWaiting();
  const until = Date.now() + 60 * 1000;
  for (let i = 0; ; i += 1) {
    const r = await checkPaid(code, i % 3 === 0); // asks Bachs at once, then every few tries
    if (r.status === 'unlocked') { thanks(r.quizzes); return true; }
    if (r.status === 'on_account') {
      toast(`Thank you! Your ${r.quizzes} extra quizzes are on your account. Sign in to use them here.`, 'success');
      return false;
    }
    if (r.status !== 'pending' || Date.now() > until) {
      if (r.status === 'used') toast('That payment has already been used.', 'error');
      if (r.status === 'expired') toast('That payment is too old to use now.', 'error');
      return false;
    }
    await sleep(2500);
  }
}

export const waitingHtml = `<section class="tl-tile tl-tile--pink unlock-wait" role="status">
    <span class="unlock-spin" aria-hidden="true"></span>
    <h2>Confirming your payment&hellip;</h2>
    <p class="unlock-text">This usually takes a few seconds. Your extra quizzes are added as soon as it&rsquo;s confirmed.</p>
  </section>`;

// When today's limit resets (midnight UTC) in their own time: "1:00 AM" in Lagos, "midnight" in London.
export function resetAt() {
  const next = new Date();
  next.setUTCHours(24, 0, 0, 0);
  if (next.getHours() === 0 && next.getMinutes() === 0) return 'midnight';
  return clockTime(next);
}

// Today's quizzes as bars, in batches (5 at a time abroad): "5 of 15 quizzes today".
// Used at the top of the limit screens and the tip notes abroad.
export function todayMeter(n, limit, batch = 5) {
  const total = Math.max(0, Math.round(Number(limit) || 0));
  const done = Math.max(0, Math.min(total, Math.round(Number(n) || 0)));
  if (!total) return '';
  const size = Math.max(1, Math.round(Number(batch) || 5));
  const groups = [];
  if (total <= 30) {
    for (let start = 0; start < total; start += size) {
      const bars = [];
      for (let i = start; i < Math.min(total, start + size); i += 1) bars.push(`<i${i < done ? ' class="on"' : ''}></i>`);
      groups.push(`<span>${bars.join('')}</span>`);
    }
  }
  return `<div class="q-today" role="img" aria-label="${done} of ${total} quizzes taken today">
    <p class="q-today-n" aria-hidden="true"><b>${done}</b><span>of ${total} quizzes today</span></p>
    ${groups.length ? `<div class="q-today-bars" aria-hidden="true">${groups.join('')}</div>` : ''}
  </div>`;
}

const asked = new Set(); // codes already checked with Bachs on this page
let infoPromise = null;
const getInfo = () => {
  infoPromise ??= sb.rpc('get_unlock_offer').then(({ data }) => data || null, () => null);
  return infoPromise;
};
async function getOffer() {
  const data = await getInfo();
  // Outside Africa: the dollar packs once they're on (supabase/usd-unlocks.sql).
  // Until then no top-up: they get more quizzes a day instead, and the limit
  // screens keep their tip ask (supabase/tips-abroad.sql).
  if (!data || (data.abroad && data.currency !== 'USD') || data.used_today || !Array.isArray(data.tiers) || !data.tiers.length) return null;
  if (data.mode === 'on' || (data.mode === 'test' && data.tester)) return data;
  return null;
}
// Topped up at least once today in this browser (the limit screens then say
// "including the extra ones" and leave out the tip ask). Up to
// unlock_max_per_day top-ups a day (3); once all are used, the database's
// used_today is true and the screens are the plain "That's it for today".
export function toppedUpToday() {
  const d = local.get(APPLIED_KEY);
  return !!d && d.day === todayUtc();
}
// A test account (unlock_testers) while unlock_mode is 'test': the offer goes
// at the top of Explore too, so it can be tried without using up the day first.
export async function testerOffer() {
  const offer = await getOffer();
  return !!offer && offer.mode === 'test';
}
// Before the limit, on a quiz's first screen when 1 or 2 are left: whether a
// top-up can be bought now, and the database's count of what's left today
// (a signed-in visitor's count covers every device). Asked only then, so most
// visits don't make the extra call.
export async function earlyOffer() {
  const info = await getInfo();
  const left = Number(info?.left_today);
  return { offer: !!(await getOffer()), left: Number.isFinite(left) ? left : null, limit: Number(info?.limit) || null };
}

const tierHtml = (t) => `<span class="unlock-n">${Number(t.quizzes)}</span><span class="unlock-word">more quizzes</span><span class="unlock-price">${money(t)}</span>`;
const timesWord = (n) => (n === 1 ? 'once more' : `${n} more times`);
const offerHtml = (offer, early) => {
  const usd = offer.currency === 'USD';
  // Abroad, the tip (Selar) stays on offer as the other way to help: the limit
  // screens hide their own tip card while this shows.
  const tip = usd && !early ? tipChoice() : null;
  const done = Number(offer.topups_today) || 0;
  const left = Number(offer.topups_left);
  const max = Number(offer.topups_max) || 1;
  const quizzesLeft = Number(offer.left_today) || 0;
  return `
  ${offer.mode === 'test' ? '<p class="unlock-testnote">Test mode: only your account can see this</p>'
    : usd && offer.usd_mode === 'test' ? '<p class="unlock-testnote">Test mode: only your account sees the dollar prices</p>' : ''}
  <p class="unlock-title" tabindex="-1">${early ? 'Get more quizzes for today' : done > 0 ? 'Want to keep going?' : 'Want to take more today?'}</p>
  <p class="unlock-text">${early
    ? `The extra quizzes are added to the ${quizzesLeft === 1 ? 'one' : quizzesLeft} you have left, so you can keep going.`
    : done > 0 && left > 0
      ? `You can top up ${timesWord(left)} today.`
      : 'Get more quizzes today and help keep Compatible running.'}</p>
  <div class="unlock-tiers">${offer.tiers.map((t) => `<button type="button" class="unlock-tier" data-tier="${Number(t.quizzes)}" aria-label="${Number(t.quizzes)} more quizzes for ${money(t)}">${tierHtml(t)}</button>`).join('')}</div>
  <p class="unlock-fine">${usd
    ? 'Paid securely through Bachs.'
    : 'Paid securely through Bachs by card or bank transfer. A transfer can take a while to confirm.'} ${max === 1 ? 'One top-up a day.' : `Up to ${max} top-ups a day.`}${tip
    ? `<br>Not today? <a class="unlock-again" href="${escapeHtml(tip.url)}" target="_blank" rel="noopener" data-tip-place="${tip.place}">Leave a tip instead</a> and come back after ${escapeHtml(resetAt())} for ${Number(offer.limit) || 5} more free.`
    : ''}</p>
  <p class="unlock-error" role="alert" hidden></p>`;
};

const pendingHtml = `
  <p class="unlock-title"><span class="unlock-spin unlock-spin--small" aria-hidden="true"></span>Confirming your payment&hellip;</p>
  <p class="unlock-text">Your extra quizzes are added as soon as it&rsquo;s confirmed. A bank transfer can take a while, sometimes a few hours, so there&rsquo;s no need to pay again. You can come back later.</p>
  <div class="unlock-do"><button type="button" class="tl-pill tl-pill--solid" id="unlock-check">Check again</button></div>
  <p class="unlock-fine">Didn&rsquo;t send the payment? <button type="button" class="unlock-again" id="unlock-again">See the prices</button><br>If you pay again and both go through, you get the quizzes from both.</p>`;

const onAccountHtml = (quizzes) => `
  <p class="unlock-title">Your payment went through</p>
  <p class="unlock-text">Your ${Number(quizzes)} extra quizzes are on your account. Sign in here to use them, or go back to where you paid.</p>
  <div class="unlock-do"><a class="tl-pill tl-pill--solid" href="/login.html">Sign in</a></div>`;

const laterHtml = `
  <p class="unlock-title">You&rsquo;ve already topped up today</p>
  <p class="unlock-text">Your other payment is saved. Come back tomorrow and it adds its quizzes then.</p>`;

const ERRORS = {
  already_today: 'You’ve used all of today’s top-ups. Come back tomorrow for more.',
  rate_limited: 'Too many tries from your network today. Try again tomorrow.',
};

// The offer on a limit screen. slot: an empty element; tip: the tip card it
// replaces while shown (so there's one ask, not two). slug/from: send them
// back to this quiz instead of Explore. beforeLeave: runs just before checkout.
// onUnlocked(quizzes): the extra quizzes were added. onToppedUp: they've had all
// of today's top-ups (the database says so), so there's nothing more to offer.
// early: opened from "Get more for today" while they still have quizzes left,
// so the offer shows anyway (the top-up adds to what's left).
export async function mountOffer(slot, opts = {}, tries = 0) {
  const { tip = null, slug = null, from = null, beforeLeave = null, onUnlocked, onToppedUp, early = false } = opts;
  if (!slot) return;
  const show = (html) => {
    slot.innerHTML = html;
    slot.hidden = false;
    if (tip) tip.hidden = true;
  };
  if (onAccount) { show(onAccountHtml(onAccount)); return; }
  // Waiting for a payment: "Confirming", checked again every 15 seconds for a
  // few minutes, and on every visit until it's confirmed.
  const showPending = (code) => {
    show(pendingHtml);
    const check = slot.querySelector('#unlock-check');
    const again = () => {
      clearTimeout(timer);
      check.disabled = true;
      check.textContent = 'Checking…';
      mountOffer(slot, opts, tries + 1);
    };
    check.addEventListener('click', again);
    slot.querySelector('#unlock-again').addEventListener('click', () => {
      clearTimeout(timer);
      payAnyway.add(code);
      mountOffer(slot, opts, tries + 1);
    });
    const timer = tries < 12 ? setTimeout(() => { if (check.isConnected) again(); }, 15000) : null;
  };
  const s = storedCode();
  if (s) {
    // Came back from checkout, or left before Bachs confirmed (a slow transfer):
    // ask Bachs directly, once per page for a code they didn't come back with,
    // and each time while a payment is on its way.
    const r = await checkPaid(s.code, !!s.paid || paying.has(s.code) || !asked.has(s.code));
    asked.add(s.code);
    if (!slot.isConnected) return;
    if (r.status === 'unlocked') { thanks(r.quizzes); onUnlocked?.(r.quizzes); return; }
    if (r.status === 'on_account') { show(onAccountHtml(r.quizzes)); return; }
    if (r.status === 'pending' && (storedCode()?.paid || paying.has(s.code)) && !payAnyway.has(s.code)) {
      showPending(s.code);
      return;
    }
    if (r.status === 'already_today') { show(laterHtml); return; }
  }
  const info = await getInfo();
  // The database says there are quizzes left today (added in another browser
  // after paying, or by hand): this browser catches up and carries on.
  const left = Number(info?.left_today) || 0;
  const limit = Number(info?.limit);
  if (!early && left > 0 && Number.isFinite(limit) && slot.isConnected) {
    local.set('quizzes-today', { day: todayUtc(), n: limit - left, limit });
    onUnlocked?.(left);
    return;
  }
  if (info?.paid_waiting) {
    const quizzes = await claimPaid();
    if (quizzes && slot.isConnected) { thanks(quizzes); onUnlocked?.(quizzes); return; }
  }
  // All of today's top-ups used (unlock_max_per_day): nothing more to offer.
  if (info?.used_today) { if (slot.isConnected) onToppedUp?.(); return; }
  const offer = await getOffer();
  if (!offer || !slot.isConnected) return;
  show(offerHtml(offer, early));
  count('unlock_shown');
  slot.querySelector('a[data-tip-place]')?.addEventListener('click', () => {
    local.set('tipped-at', Date.now());
    count('tip_sent');
  });
  const error = slot.querySelector('.unlock-error');
  slot.querySelectorAll('[data-tier]').forEach((btn) => btn.addEventListener('click', async () => {
    const buttons = slot.querySelectorAll('[data-tier]');
    buttons.forEach((b) => { b.disabled = true; });
    const label = btn.innerHTML;
    btn.textContent = 'Opening…';
    error.hidden = true;
    const fail = (message) => {
      error.textContent = message;
      error.hidden = false;
      buttons.forEach((b) => { b.disabled = false; });
      btn.innerHTML = label;
    };
    // Already paid for the last checkout but came back before Bachs sent them
    // here? Add that one instead of starting a second payment. Still on its way
    // (a transfer not confirmed yet)? Say so, instead of opening a second checkout.
    const prev = storedCode();
    if (prev && !payAnyway.has(prev.code)) {
      const r = await checkPaid(prev.code, true);
      if (!slot.isConnected) return;
      if (r.status === 'unlocked') { thanks(r.quizzes); onUnlocked?.(r.quizzes); return; }
      if (r.status === 'on_account') { show(onAccountHtml(r.quizzes)); return; }
      if (r.status === 'pending' && paying.has(prev.code)) { showPending(prev.code); return; }
    }
    count('unlock_start');
    const { data, error: rpcError } = await sb.rpc('create_unlock', { p_tier: Number(btn.dataset.tier) })
      .then((r) => r, () => ({ error: true }));
    if (rpcError || !data?.ok) {
      fail(ERRORS[data?.error] || 'Payments aren’t available right now. Please try again later.');
      return;
    }
    local.set(CODE_KEY, { code: data.code, at: Date.now() });
    const body = { code: data.code };
    if (slug) body.slug = slug;
    if (from) body.from = from;
    let url = null;
    if (isDemo) {
      // Demo: no real checkout. The "payment" is confirmed a few seconds later.
      await sb.rpc('demo_pay_unlock', { p_code: data.code });
      const back = slug ? `/quiz.html?u=${encodeURIComponent(slug)}${from ? `&from=${encodeURIComponent(from)}` : ''}&` : '/explore.html?';
      url = `${back}unlock=${data.code}`;
    } else {
      const out = await fetch(`${CONFIG.SUPABASE_URL}/functions/v1/unlock-checkout`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      }).then((r) => r.json(), () => null).catch(() => null);
      url = typeof out?.checkout_url === 'string' && /^https:\/\//.test(out.checkout_url) ? out.checkout_url : null;
    }
    if (!url) {
      local.remove(CODE_KEY);
      fail('We couldn’t open the payment page. Please try again.');
      return;
    }
    beforeLeave?.();
    location.href = url;
  }));
}
