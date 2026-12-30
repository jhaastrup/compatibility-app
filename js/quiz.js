import {
  sb, CONFIG, escapeHtml, $, $$, storage, DIAL_CODES, guessDialCode, toE164, setupBanner, isDemo, tipChoice, sponsorCard,
  quizLink, toast, aboutFromUser, copyText,
  CONTACT_METHODS, METHOD_ORDER, isHandleMethod, normalizeHandle, isValidHandle, genderHtml,
} from './lib.js';
import { mountOffer, takeReturnCode, confirmReturn, waitingHtml, toppedUpToday, todayMeter, resetAt, earlyOffer } from './unlock.js';
import { bandFor, drawScoreCard, vennSvg } from './score-card.js';

const app = $('#app');
const store = storage();
const slug = readSlug();

let quiz = null;
let age = null;
let gender = null; // only asked when the creator chose Men or Women; never saved
let known = null;  // { age, gender, from } already given: on Explore in this tab, or saved on the account
let index = 0;
const answers = {}; // { questionId: optionIndex }

function readSlug() {
  const fromQuery = new URLSearchParams(location.search).get('u');
  if (fromQuery) return fromQuery.trim().toLowerCase();
  const m = location.pathname.match(/\/q\/([^/?#]+)/);
  return m ? decodeURIComponent(m[1]).trim().toLowerCase() : '';
}

function render(html, cls = '') {
  app.innerHTML = `<div class="q-screen ${cls}">${html}</div>`;
  const focusEl = app.querySelector('[data-autofocus]');
  if (focusEl) focusEl.focus({ preventScroll: true });
  window.scrollTo({ top: 0 });
}

const nameHtml = () => escapeHtml(quiz?.display_name || 'them');

const initialOf = (name) => escapeHtml((Array.from(String(name || '?').trim())[0] || '?').toUpperCase());
const ownerName = () => `<span class="q-owner">${nameHtml()}’s quiz</span>`;
// A name short enough to sit inside a circle or a small label; otherwise the initial.
const shortName = () => {
  const n = String(quiz?.display_name || '').trim();
  return n && Array.from(n).length <= 9 ? escapeHtml(n) : initialOf(n);
};

// The two circles tell the story: apart at the start, meeting while the answers
// are checked, further apart when it isn't a match. `far` is half their distance.
function pairHtml(far, { checking = false } = {}) {
  const them = quiz ? shortName() : '';
  const c = 170;
  const you = quiz ? 'You' : '';
  if (checking) {
    return `<div class="q-pair" aria-hidden="true"><svg viewBox="0 0 340 180"><defs><clipPath id="q-you"><circle cx="${c - far}" cy="90" r="80"/></clipPath></defs>
      <circle cx="${c - far}" cy="90" r="80" fill="#fdf6f014" stroke="#fdf6f059" stroke-width="1.5"/><g class="q-move"><circle cx="${c + far}" cy="90" r="80" fill="#c4616c4d"/></g>
      <g clip-path="url(#q-you)"><g class="q-move"><circle cx="${c + far}" cy="90" r="80" fill="#c4616c"/></g></g>
      <text x="${c - far - 30}" y="98" font-size="25">You</text><g class="q-move"><text x="${c + far + 30}" y="98" font-size="25">${them}</text></g></svg></div>`;
  }
  return `<div class="q-pair" aria-hidden="true"><svg viewBox="0 0 340 180"><circle cx="${c - far}" cy="90" r="80" fill="#fdf6f014" stroke="#fdf6f059" stroke-width="1.5"/><circle cx="${c + far}" cy="90" r="80" class="q-other" fill="#c4616c"/>
    <text x="${c - far}" y="99" font-size="26">${you}</text><text x="${c + far}" y="99" font-size="26">${them}</text></svg></div>`;
}

// Who the tip card speaks for.
const FOUNDER = 'Adejoke';

const ICON_CHECK = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg>';
const ICON_BACK = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M19 12H5M11 18l-6-6 6-6"/></svg>';
const ICON_GO = '<span class="tl-arrow" aria-hidden="true"><svg viewBox="0 0 24 24"><path d="M5 12h14M13 6l6 6-6 6"/></svg></span>';
const ICON_CLOSE = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg>';
const LOGO = '<a class="q-logo" href="/" aria-label="Compatible, home"><svg class="logo-mark" viewBox="0 0 106 101" aria-hidden="true"><use href="/img/logo-mark.svg#mark"/></svg><svg class="logo-word" viewBox="0 0 657 143" aria-hidden="true"><use href="/img/logo.svg#logo"/></svg></a>';
const backBtn = (label = 'Back') => `<button type="button" class="tl-disc" id="back" aria-label="${label}">${ICON_BACK}</button>`;
// Big buttons: `label` is HTML. cls: '', 'tl-btn--light' or 'tl-btn--line'.
const btnHtml = (label, { id = '', cls = '', type = 'button', off = false } = {}) =>
  `<button type="${type}" class="tl-btn ${cls}"${id ? ` id="${id}"` : ''}${off ? ' disabled' : ''}><span>${label}</span>${ICON_GO}</button>`;
const linkHtml = (label, href, cls = '') => `<a class="tl-btn ${cls}" href="${href}"><span>${label}</span>${ICON_GO}</a>`;
// "Make your own quiz": straight to signing up (signed in, the sign-in page sends them on to
// their dashboard), counted as make_own (supabase/growth-dec30.sql).
const MAKE_OWN = '/login.html';
const makeOwnHtml = (label, cls = '') => `<a class="tl-btn ${cls}" href="${MAKE_OWN}" data-make-own><span>${label}</span>${ICON_GO}</a>`;
const ICON_SHARE = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 12v7a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-7"/><path d="M16 6l-4-4-4 4"/><path d="M12 2v13"/></svg>';
const ICON_GIFT = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M20 12v9H4v-9M2 7h20v5H2zM12 21V7M12 7H8a2.5 2.5 0 1 1 0-5c2.8 0 4 5 4 5zM12 7h4a2.5 2.5 0 1 0 0-5c-2.8 0-4 5-4 5z"/></svg>';

// One tip button for where they are (lib.js tipChoice): Bachs in Africa ("Tip in ₦"
// in Nigeria), Selar everywhere else ("Tip in $"). Never in creator previews.
const TIP = tipChoice();
const showTips = () => !!TIP && !quiz?.preview;
const tipLink = (cls, label) =>
  `<a class="${cls}" href="${escapeHtml(TIP.url)}" target="_blank" rel="noopener" data-tip-place="${TIP.place}">${label}</a>`;

// Sponsor card on end screens (never in creator previews).
const sponsor = (spot) => (quiz?.preview ? '' : sponsorCard(spot));

// Small links under the welcome screen.
const tipLine = () => (showTips()
  ? `<p class="fine tip-line">Keep us running with a tip: ${tipLink('link', escapeHtml(TIP.label))}</p>`
  : '');

const TIP_HEART = '<svg class="tip-heart" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 21s-7.2-4.5-9.6-9.1A5.6 5.6 0 0 1 12 5.9a5.6 5.6 0 0 1 9.6 6c-2.4 4.6-9.6 9.1-9.6 9.1z" fill="currentColor"/></svg>';
// The bigger version for end screens: one line on why, then the buttons.
const tipBlock = (why = 'Compatible is free. Tips help us keep it running and raise the daily limits.') => (showTips()
  ? `<section class="q-note"><h3>Enjoying ${escapeHtml(CONFIG.APP_NAME)}?</h3><p>${why}</p>
    <div class="tip-pair">${tipLink('tl-pill', `${TIP_HEART}${escapeHtml(TIP.label)}`)}</div></section>`
  : '');

// Tips are on trust: Bachs and Selar can't tell us who paid, so tapping a
// tip button counts as a tip in this browser for 30 days.
const TIPPED_KEY = 'tipped-at';
const TIP_MEMORY_MS = 30 * 24 * 60 * 60 * 1000;
function tippedRecently() {
  const at = Number(store.get(TIPPED_KEY));
  return Number.isFinite(at) && at > 0 && Date.now() - at < TIP_MEMORY_MS;
}
// Daily totals of tip taps, kept with the Explore totals (supabase/tip-counts.sql):
// tip_ask_shown, tip_nomatch, tip_nothanks, tip_sent.
const countTip = (kind) => countExplore(kind);
const tipButtons = () => `<div class="tip-pair">${tipLink('tl-pill tl-pill--solid', `${TIP_HEART}${escapeHtml(TIP.label)}`)}</div>`;
const tipThanks = () => `<p class="fine tip-thanks">${TIP_HEART}<span>Thanks for supporting Compatible.</span></p>`;

// After a match is sent: a screen of its own, "Glad you found a match", a note
// from Adejoke with the tip as the big button and a small "Maybe later". It says
// at the top that the details were sent, and either button goes on to the "Sent
// to …" screen. A tip there shows 6 suggestions instead of 3 (that line only
// shows once we know there are more than 3 to give, and to people who haven't
// tipped lately). Someone who tipped in the last day goes straight to "Sent".
const TIP_AGAIN_MS = 24 * 60 * 60 * 1000;
function tippedToday() {
  const at = Number(store.get(TIPPED_KEY));
  return Number.isFinite(at) && at > 0 && Date.now() - at < TIP_AGAIN_MS;
}
function renderMatchTip(method) {
  const offer = canExplore() && !tippedRecently();
  const via = CONTACT_METHODS[method]?.via;
  render(`
    <div class="q-row q-tipbreak">
      <section class="tl-tile tl-tile--pink q-main" id="match-tip" aria-labelledby="match-tip-title">
        <div class="q-top">${LOGO}<span class="q-sent">${ICON_CHECK}<span>Sent to ${nameHtml()}</span></span></div>
        <div class="q-thanks" aria-hidden="true">${TIP_HEART}</div>
        <div class="q-text">
          <p class="tl-small">A note from ${escapeHtml(FOUNDER)}</p>
          <h1 id="match-tip-title" tabindex="-1">Glad you found a match</h1>
          <p>I built ${escapeHtml(CONFIG.APP_NAME)} on my own and keep it free for everyone. If it helped you today, a small tip pays for the servers so more people can find their match too.</p>
          ${offer ? `<p class="q-reward" id="tip-reward" hidden>${ICON_GIFT}<span><b>A thank-you:</b> tip and we’ll show you 6 quizzes you’re likely to match, instead of 3.</span></p>` : ''}
          ${tipLink('tl-btn q-tip-btn', `<span>${escapeHtml(TIP.label)}</span><span class="tl-arrow" aria-hidden="true">${TIP_HEART}</span>`)}
          <button type="button" class="tip-skip" id="tip-later">Maybe later</button>
        </div>
      </section>
      <div class="q-side">
        <section class="tl-tile tl-tile--coral q-upnext">
          <span class="q-tick" aria-hidden="true">${ICON_CHECK}</span>
          <h2>Sent to ${nameHtml()}</h2>
          <p>${nameHtml()} has your details now. If it feels right, they’ll reach out${via ? ` on ${escapeHtml(via)}` : ''}.</p>
        </section>
      </div>
    </div>`);
  const card = $('#match-tip', app);
  $('#match-tip-title', card).focus({ preventScroll: true });
  // Promise 6 only when there are more than 3 to show.
  if (offer) loadExplore().then((data) => {
    const reward = $('#tip-reward', card);
    if (reward && Array.isArray(data?.quizzes) && data.quizzes.length > 3) reward.hidden = false;
  });
  const next = () => showSent(method);
  $$('a[data-tip-place]', card).forEach((a) => a.addEventListener('click', () => {
    store.set(TIPPED_KEY, Date.now());
    countTip('tip_sent');
    const more = $('#tip-reward', card) && !$('#tip-reward', card).hidden;
    // After the browser has opened the tip page in a new tab.
    setTimeout(() => {
      card.innerHTML = `<div class="q-top">${LOGO}<span class="q-sent">${ICON_CHECK}<span>Sent to ${nameHtml()}</span></span></div>
        <div class="q-thanks" aria-hidden="true">${TIP_HEART}</div>
        <div class="q-text"><h1 tabindex="-1" id="tip-thanks-title">Thank you</h1>
        <p>Thank you for supporting ${escapeHtml(CONFIG.APP_NAME)}. It really helps.${more ? ' Here are more quizzes you’re likely to match.' : ''}</p>
        ${btnHtml('Carry on', { id: 'tip-go' })}</div>`;
      $('#tip-go', card).addEventListener('click', next);
      $('#tip-thanks-title', card).focus({ preventScroll: true });
    }, 0);
  }));
  $('#tip-later', card).addEventListener('click', next);
}

// Outside Africa there's no top-up yet (Bachs only takes naira), so they get
// quiz.visitor_limit (15) a day instead of 5, in batches of quiz.tip_at (5):
// after each batch, a note asks for a tip before the next quiz, with a small
// "Maybe later". A tip can't be checked (Selar doesn't tell us), so either
// button carries on to the next batch; the last batch ends with "That's it for
// today". The database still enforces the 15 (supabase/tips-abroad.sql).
const TIP_BREAK_KEY = 'tip-break'; // { day, next }: ask again once today's count reaches next
const tipBatch = () => Number(quiz?.tip_at);
function tipBreakDue() {
  const batch = tipBatch();
  if (!showTips() || quiz.preview || !Number.isFinite(batch) || batch <= 0) return false;
  const n = takenToday();
  const limit = Number(quiz.visitor_limit);
  if (Number.isFinite(limit) && n >= limit) return false;
  const b = store.get(TIP_BREAK_KEY);
  const next = b && b.day === todayUtc() ? Number(b.next) : batch;
  return Number.isFinite(next) && n >= next;
}
function renderTipBreak() {
  const batch = tipBatch();
  const n = takenToday();
  const limit = Number(quiz.visitor_limit);
  const left = Number.isFinite(limit) ? Math.max(0, limit - n) : batch;
  const nextBatch = Math.min(batch, left);
  const last = left <= batch;
  // Asked again after the next batch, whichever button they press.
  const done = () => store.set(TIP_BREAK_KEY, { day: todayUtc(), next: (Math.floor(n / batch) + 1) * batch });
  const carryOn = () => { if (!resumeAnswers()) renderWelcome(); };
  const title = n <= batch ? `That’s your first ${n} quizzes` : `That’s ${n} quizzes today`;
  const next = last ? `Your last ${nextBatch} for today are next.` : `${nextBatch} more are next.`;
  countTip('tip_abroad_shown');
  // The tip is the big button; "Maybe later" carries on. Beside it on a computer: the quiz that's next.
  render(`
    <div class="q-row q-tipbreak">
      <section class="tl-tile tl-tile--pink q-main" id="tip-break" aria-labelledby="tip-break-title">
        <div class="q-top">${LOGO}</div>
        ${todayMeter(n, Number.isFinite(limit) ? limit : n + nextBatch, batch)}
        <div class="q-thanks" aria-hidden="true">${TIP_HEART}</div>
        <div class="q-text">
          <p class="tl-small">A note from ${escapeHtml(FOUNDER)}</p>
          <h1 id="tip-break-title">${title}</h1>
          <p>I built ${escapeHtml(CONFIG.APP_NAME)} on my own and keep it free for everyone. If you’re enjoying it, a small tip pays for the servers that keep it running. ${next}</p>
          ${tipLink('tl-btn q-tip-btn', `<span>${escapeHtml(TIP.label)}</span><span class="tl-arrow" aria-hidden="true">${TIP_HEART}</span>`)}
          <button type="button" class="tip-skip" id="tip-later">Maybe later</button>
          <p class="tl-small tl-quiet">${Number.isFinite(limit) ? `Up to ${limit} quizzes a day, in batches of ${batch}.` : ''}</p>
        </div>
      </section>
      <div class="q-side">
        <section class="tl-tile tl-tile--cream q-upnext">
          <p class="tl-small">Up next</p>
          <h2>${quiz.headline ? escapeHtml(quiz.headline) : `Are you a match for ${nameHtml()}?`}</h2>
          <p class="tl-quiet">${nameHtml()}’s quiz &middot; ${(quiz.questions || []).length} question${(quiz.questions || []).length === 1 ? '' : 's'}</p>
        </section>
      </div>
    </div>`);
  const card = $('#tip-break', app);
  $$('a[data-tip-place]', card).forEach((a) => a.addEventListener('click', () => {
    store.set(TIPPED_KEY, Date.now());
    done();
    countTip('tip_abroad_sent');
    // After the browser has opened the tip page in a new tab.
    setTimeout(() => {
      card.innerHTML = `<div class="q-top">${LOGO}</div>
        <div class="q-thanks" aria-hidden="true">${TIP_HEART}</div>
        <div class="q-text"><h1 tabindex="-1" id="tip-thanks-title">Thank you</h1><p>Thank you for supporting ${escapeHtml(CONFIG.APP_NAME)}. It really helps. Enjoy your next ${nextBatch}.</p>
        ${btnHtml(`Carry on to ${nameHtml()}’s quiz`, { id: 'tip-go' })}</div>`;
      $('#tip-go', card).addEventListener('click', carryOn);
      $('#tip-thanks-title', card).focus({ preventScroll: true });
    }, 0);
  }));
  $('#tip-later', card).addEventListener('click', () => {
    done();
    countTip('tip_abroad_later');
    carryOn();
  });
}

// No match: "Tip and we'll show you more quizzes you're likely to match with",
// with a small "No thank you". A tip shows up to 6 suggestions, No thank you
// the usual 3. Without suggestions to offer it's the ordinary tip block.
let tipAskState = null; // null | 'asking' | 'tipped' | 'skipped'
function tipAskHtml() {
  tipAskState = null;
  if (!showTips()) return '';
  if (!canExplore()) return tipBlock();
  if (tippedRecently()) return tipThanks();
  tipAskState = 'asking';
  return `<section class="tl-tile tl-tile--cream" id="tip-ask" aria-labelledby="tip-ask-title">
      <h3 id="tip-ask-title">Find someone you match with</h3>
      <p class="tl-quiet" style="margin-top:10px">Tip Compatible and we’ll show you more quizzes from people you’re likely to match with.</p>
      ${tipButtons()}
      <button type="button" class="tip-skip" id="tip-skip">No thank you</button>
    </section>`;
}
function wireTipAsk() {
  const ask = $('#tip-ask', app);
  if (!ask) return;
  $$('a', ask).forEach((a) => a.addEventListener('click', () => {
    if (tipAskState !== 'asking') return;
    tipAskState = 'tipped';
    store.set(TIPPED_KEY, Date.now());
    countTip('tip_nomatch');
    ask.outerHTML = tipThanks();
    showSuggestions();
  }));
  $('#tip-skip', ask).addEventListener('click', () => {
    if (tipAskState !== 'asking') return;
    tipAskState = 'skipped';
    countTip('tip_nothanks');
    ask.remove();
    showSuggestions();
    $('#explore-title')?.focus();
  });
}

// Beside a quiz's welcome (under it on a phone): make one yourself.
const ownQuiz = () => `<section class="tl-tile tl-tile--cream q-own">
    ${LOGO}
    <svg class="q-own-pair" viewBox="0 0 340 180" aria-hidden="true"><circle cx="86" cy="90" r="78" fill="#c4616c59"/><circle cx="254" cy="90" r="77" fill="none" stroke="#fdf6f080" stroke-width="2" stroke-dasharray="7 8"/><text x="86" y="99" font-size="28">You</text><text x="254" y="108" font-size="52">?</text></svg>
    <div>
      <h2>Create your own quiz</h2>
      <p>Ask what matters to you. Only people who match can leave you a way to reach them.</p>
      ${makeOwnHtml('Create your quiz', 'tl-btn--line')}
    </div>
  </section>`;

// ---------------------------------------------------------------- take another quiz
// End screens suggest up to 3 other live quizzes, people in the visitor's
// country first (explore_quizzes in supabase/explore.sql). Only quizzes whose
// creators switched on "Show my quiz to people near me" are ever suggested.
// Never in creator previews, and not once the visitor has used up today's quizzes.
// from=explore: opened from an end-of-quiz suggestion; from=browse: from the Explore page.
const fromParam = new URLSearchParams(location.search).get('from');
// Daily totals of how often suggestions and Explore are used (supabase/browse.sql).
const sourceKind = fromParam === 'browse' ? 'browse' : fromParam === 'explore' ? 'suggest' : null;
const EXPLORE_URL = ['localhost', '127.0.0.1', ''].includes(location.hostname) ? '/explore.html' : '/explore';
const countExplore = (kind) => sb.rpc('count_explore', { p_kind: kind }).then(() => {}, () => {});
// "Make your own quiz": counted before leaving (waiting at most a moment for it).
document.addEventListener('click', (e) => {
  const a = e.target.closest?.('a[data-make-own]');
  if (!a || e.metaKey || e.ctrlKey || e.shiftKey || e.button > 0) return;
  e.preventDefault();
  Promise.race([countExplore('make_own'), new Promise((r) => { setTimeout(r, 400); })])
    .then(() => { location.href = a.href; });
});

// Quizzes this visitor has already taken in this browser, so they aren't suggested again.
function takenSlugs() {
  const out = new Set([slug]);
  try {
    for (let i = 0; i < localStorage.length; i += 1) {
      const k = localStorage.key(i);
      if (k && k.startsWith('taken:')) out.add(k.slice(6));
    }
  } catch { /* storage blocked */ }
  return [...out].slice(-200);
}

const canExplore = () => !!quiz && !quiz.preview
  && !(quiz.visitor_limit != null && takenToday() >= quiz.visitor_limit);
const exploreSlot = ({ more = false } = {}) => (canExplore()
  ? `<section class="explore tl-tile tl-tile--cream" id="explore" aria-labelledby="explore-title"${more ? ' data-more="1"' : ''} hidden></section>` : '');

function exploreHref(s) {
  const url = new URL(quizLink(s));
  url.searchParams.set('from', 'explore');
  return url.pathname + url.search;
}
function regionName(code) {
  try { return new Intl.DisplayNames(['en'], { type: 'region' }).of(code) || null; } catch { return null; }
}

let explorePromise = null; // one request per page view
let exploreData = null;     // { data, list } once loaded
function loadExplore() {
  if (!explorePromise) {
    const args = { p_exclude: takenSlugs(), p_limit: 6 };
    if (age) args.p_age = age;
    if (gender) args.p_gender = gender;
    explorePromise = sb.rpc('explore_quizzes', args)
      .then(({ data, error }) => (error ? null : data), () => null);
  }
  return explorePromise;
}
async function fillExplore() {
  const box = $('#explore');
  if (!box) return;
  const data = await loadExplore();
  const list = Array.isArray(data?.quizzes) ? data.quizzes : [];
  if (!box.isConnected) return;
  const ask = $('#tip-ask', app);
  if (ask && tipAskState === 'asking') {
    // Only promise "more" when there are more than the usual 3 to give.
    if (list.length <= 3) {
      tipAskState = null;
      ask.outerHTML = tipBlock();
    } else {
      exploreData = { data, list };
      countTip('tip_ask_shown');
      return; // wait for Tip or No thank you
    }
  }
  if (!list.length) return;
  exploreData = { data, list };
  showSuggestions();
}

// Draws the suggestions: up to 6 after a tip (or for someone who tipped
// recently, on the no-match screen), otherwise 3.
function showSuggestions() {
  const box = $('#explore');
  if (!box || !exploreData || !box.isConnected) return;
  // The asking screen shows nothing until Tip or No thank you.
  if ($('#tip-ask', app) && tipAskState === 'asking') return;
  const more = box.dataset.more === '1' && tippedRecently();
  const { data } = exploreData;
  const list = exploreData.list.slice(0, more ? 6 : 3);
  const anyLocal = list.some((q) => q.local);
  const place = anyLocal && data.country ? regionName(data.country) : null;
  const mixed = anyLocal && !list.every((q) => q.local);
  const sub = place
    ? (mixed ? `From people in ${place} first` : `From people in ${place}`)
    : 'From other people on Compatible';
  box.innerHTML = `
    <h3 class="explore-title" id="explore-title" tabindex="-1">${more ? 'More quizzes you could match with' : 'Take another quiz'}</h3>
    <p class="explore-sub">${escapeHtml(sub)}</p>
    <div class="explore-list">${list.map((q) => {
      const n = Math.max(1, Number(q.questions) || 1);
      const from = regionName(q.country || (q.local && data.country) || null);
      const title = q.headline || `Are you a match for ${q.display_name}?`;
      return `<a class="tl-row" href="${escapeHtml(exploreHref(q.slug))}">
        <span class="tl-avatar" aria-hidden="true">${initialOf(q.display_name)}</span>
        <span class="explore-text"><span class="explore-name">${escapeHtml(title)}</span>
        <span class="explore-meta">${escapeHtml(q.display_name)}${from ? `, ${escapeHtml(from)}` : ''}${genderHtml(q.creator_gender)} &bull; ${n} question${n === 1 ? '' : 's'}</span></span>
      </a>`;
    }).join('')}</div>
    <a class="tl-pill" href="${EXPLORE_URL}">See more quizzes</a>`;
  box.hidden = false;
}

// "Report this quiz", on every quiz. After 3 reports
// from different people a quiz stops being suggested (report_quiz).
const REPORT_REASONS = [
  ['offensive', 'Hateful or offensive'],
  ['sexual', 'Sexual or explicit'],
  ['spam', 'Spam or a scam'],
  ['underage', 'Made by someone under 18'],
  ['other', 'Something else'],
];
const reportBlock = () => {
  if (!quiz || quiz.preview) return '';
  if (store.get(`reported:${slug}`)) return '<p class="fine report-done">Thanks, you reported this quiz.</p>';
  return `<details class="report">
      <summary class="fine">Report this quiz</summary>
      <p class="fine">What&rsquo;s wrong with it?</p>
      <div class="report-reasons">${REPORT_REASONS.map(([k, label]) =>
        `<button type="button" class="tl-pill" data-report="${k}">${label}</button>`).join('')}</div>
    </details>`;
};
function wireReport() {
  const box = $('.report', app);
  if (!box) return;
  $$('[data-report]', box).forEach((b) => b.addEventListener('click', async () => {
    $$('[data-report]', box).forEach((x) => { x.disabled = true; });
    const { error } = await sb.rpc('report_quiz', { p_slug: slug, p_reason: b.dataset.report })
      .then((r) => r, () => ({ error: true }));
    if (error) {
      $$('[data-report]', box).forEach((x) => { x.disabled = false; });
      if (!$('.report-err', box)) box.insertAdjacentHTML('beforeend', '<p class="fine error-text report-err">Couldn&rsquo;t send that. Please try again.</p>');
      return;
    }
    store.set(`reported:${slug}`, true);
    box.outerHTML = '<p class="fine report-done">Thanks for telling us. We&rsquo;ll stop suggesting quizzes that people report.</p>';
  }));
}

// After any render: fill in suggestions and wire up the report link, if present.
function afterRender() {
  fillExplore();
  wireReport();
}

// Every end screen has the same shape: a message in a big tile, then tiles beside
// it (`side`), then notes straight on the background (`below`).
function endScreen(main, { side = '', below = '', tone = 'pink', cls = '' } = {}) {
  render(`
    <div class="q-row">
      <section class="tl-tile tl-tile--${tone} q-main">${main}</section>
      <div class="q-side">${side}</div>
    </div>
    <div class="q-grounds">${below}</div>`, cls);
}

function renderMessage(title, text, { retry, cta, explore = false, side = '', below = '', tone = 'pink' } = {}) {
  endScreen(`
    <div class="q-top">${LOGO}</div>
    ${pairHtml(101)}
    <div class="q-text">
      <h1>${escapeHtml(title)}</h1>
      <p id="message">${escapeHtml(text)}</p>
      ${retry ? btnHtml('Try again', { id: 'retry' }) : ''}
      ${explore ? linkHtml('See other quizzes', EXPLORE_URL) : ''}
      ${cta ? makeOwnHtml('Make your own quiz', explore ? 'tl-btn--line' : '') : ''}
    </div>`, { side, below, tone });
  if (retry) $('#retry').onclick = retry;
  afterRender();
}

// ---------------------------------------------------------------- load
// Visitors load the quiz with get_public_quiz_cached: a read-only call that
// writes nothing, so opening a link costs the database no disk writes (views
// are sampled separately below). Signed-in creators previewing their own
// quiz, demo mode, and any failure use get_public_quiz instead.
// ("cached" = the read-only route; there is no Netlify function any more.)
async function fetchQuiz() {
  if (!isDemo) {
    const { data: auth } = await sb.auth.getSession();
    if (!auth?.session) {
      const { data, error } = await sb.rpc('get_public_quiz_cached', { p_slug: slug });
      if (!error) return { data, error: null, cached: true };
    }
  }
  const { data, error } = await sb.rpc('get_public_quiz', { p_slug: slug });
  return { data, error, cached: false };
}

// Quizzes this visitor has taken today (UTC), so the daily limit can be shown
// before they start. The database still enforces the limit.
const todayUtc = () => new Date().toISOString().slice(0, 10);
function takenToday() {
  const t = store.get('quizzes-today');
  return t && t.day === todayUtc() ? t.n : 0;
}
function countTakenToday(n = takenToday() + 1) {
  // The limit is kept too, so the Explore page knows when today's are used up.
  store.set('quizzes-today', { day: todayUtc(), n, limit: quiz?.visitor_limit ?? null });
}
// The database says today's are used up (maybe taken in another browser):
// note it here, so Explore shows "That's it for today" instead of quizzes.
function markUsedUp() {
  const limit = quiz?.visitor_limit ?? null;
  const n = Math.max(takenToday(), limit ?? 0);
  store.set('quizzes-today', { day: todayUtc(), n, limit: limit ?? n });
}

async function load() {
  setupBanner();
  if (!slug) {
    renderMessage('Quiz not found', 'This link looks incomplete. Check it and try again.', { cta: true, explore: true });
    return;
  }
  // Back from paying for 5 more today (js/unlock.js): wait for the payment to be confirmed.
  const code = takeReturnCode();
  if (code) await confirmReturn(code, () => render(waitingHtml));
  const { data, error, cached } = await fetchQuiz();
  if (error) {
    renderMessage('Something went wrong', 'We couldn’t load this quiz. Please try again in a moment.', { retry: load });
    return;
  }
  if (!data || !Array.isArray(data.questions) || data.questions.length === 0) {
    renderMessage('Quiz not found', 'This quiz doesn’t exist or isn’t live yet.', { cta: true, explore: true });
    return;
  }
  quiz = data;
  document.title = `Are you a match for ${quiz.display_name}?`;

  if (quiz.preview) {
    const bar = document.createElement('div');
    bar.className = 'setup-banner';
    bar.textContent = quiz.is_published
      ? 'Preview: you\u2019re signed in as the creator, so nothing you do here is saved or counted.'
      : 'Preview of your draft. Only you can see it until you publish. Nothing here is saved.';
    document.body.prepend(bar);
    renderWelcome();
    return;
  }

  const pending = store.get(`pending:${slug}`);
  if (pending && Date.now() - pending.at < 110 * 60 * 1000) {
    renderMatch(pending, { resumed: true });
    return;
  }
  store.remove(`pending:${slug}`);

  const taken = isDemo ? null : store.get(`taken:${slug}`);
  if (taken === 'sent' || taken === 'match') {
    renderMessage('You’ve already matched', `You matched with ${quiz.display_name} and shared your details. Fingers crossed!`, { cta: true, side: exploreSlot() });
    return;
  }
  if (taken === 'nomatch') {
    renderMessage('You’ve taken this one', `You’ve already taken ${quiz.display_name}’s quiz. Why not make your own and see who matches with you?`, { cta: true, side: exploreSlot() });
    return;
  }
  if (quiz.closed_today) {
    showDailyLimit(quiz.closed_today);
    return;
  }
  if (cached && quiz.visitor_limit != null && takenToday() >= quiz.visitor_limit) {
    showDailyLimit('visitor');
    return;
  }
  if (cached) {
    // Count 1 in N visits (N comes from the database); it adds N each time.
    const every = Math.max(1, Number(quiz.view_sample) || 1);
    if (Math.random() < 1 / every) sb.rpc('record_view', { p_slug: slug }).then(() => {}, () => {});
  }
  if (sourceKind && !quiz.preview) countExplore(`${sourceKind}_open`);
  if (!quiz.preview) known = await findKnown();
  if (resumeAnswers()) return;
  if (tipBreakDue()) { renderTipBreak(); return; }
  renderWelcome();
}

// Finished the quiz, hit today's limit and went to pay for 5 more: the
// answers wait here (this browser only, 2 hours) so they don't redo it.
const RESUME_MS = 2 * 60 * 60 * 1000;
function keepAnswers() {
  if (!quiz || age == null || !quiz.questions.every((q) => answers[q.id] !== undefined)) return;
  store.set(`resume:${slug}`, { age, gender, answers: { ...answers }, at: Date.now() });
}
function resumeAnswers() {
  const r = store.get(`resume:${slug}`);
  if (!r) return false;
  if (!(Date.now() - Number(r.at) < RESUME_MS) || !r.answers
    || !quiz.questions.every((q) => Number.isInteger(r.answers[q.id]) && r.answers[q.id] >= 0 && r.answers[q.id] < q.options.length)) {
    store.remove(`resume:${slug}`);
    return false;
  }
  render(`
    <div class="q-row"><section class="tl-tile tl-tile--pink q-main">
      <div class="q-top">${ownerName()}</div>
      ${pairHtml(88)}
      <div class="q-text">
        <h1>Your answers are still here</h1>
        <p>You finished ${nameHtml()}’s quiz before you topped up. See if you two match.</p>
        ${btnHtml('See if we match', { id: 'resume' })}
        ${btnHtml('Start again', { id: 'restart', cls: 'tl-btn--line' })}
      </div>
    </section></div>`);
  $('#resume').onclick = () => {
    store.remove(`resume:${slug}`);
    age = r.age;
    gender = ['male', 'female'].includes(r.gender) ? r.gender : null;
    Object.assign(answers, r.answers);
    index = quiz.questions.length - 1;
    submitAnswers();
  };
  $('#restart').onclick = () => { store.remove(`resume:${slug}`); renderWelcome(); };
  return true;
}

// Daily limits keep the service free to run. 'quiz': this quiz has had all
// the answers it can take today. 'visitor': this person has taken enough today.
function showDailyLimit(kind) {
  // The moment people hit a limit is when a tip matters most, so it's a button here.
  const tip = tipBlock('Compatible is free, so we cap how many quizzes can be answered each day to keep it running. Tips help us raise the limit.')
    + sponsor(kind === 'quiz' ? 'quiz-full' : 'quiz-visitor-limit');
  if (kind === 'quiz') {
    renderMessage('Full for today', `${quiz?.display_name || 'This'}’s quiz has had all the answers it can take today. Come back tomorrow and try again.`, { cta: true, tone: 'coral', side: exploreSlot(), below: tip + reportBlock() });
  } else {
    markUsedUp();
    renderLimit();
  }
}

// "That's it for today": today's quizzes as bars, when they can come back, then the
// way to more. In Nigeria and the rest of Africa that's a top-up ("Want to take more
// today?", js/unlock.js); abroad, and once the top-ups are used, a note asking for a tip.
// Topped up today: another top-up can be bought (up to 3 a day), with no tip ask.
// Once every top-up for today is used too: the plain screen.
function renderLimit() {
  const t = store.get('quizzes-today');
  const limit = Math.max(Number(quiz?.visitor_limit) || 0, t && t.day === todayUtc() ? Number(t.limit) || 0 : 0);
  const n = Math.max(takenToday(), limit);
  const at = resetAt();
  const back = at ? `after ${at}` : 'tomorrow';
  const usedExtra = 'You’ve used today’s quizzes, including the extra ones.';
  const usedAll = `${usedExtra} Come back ${back} to take more.`;
  const paid = toppedUpToday();
  const tip = showTips() && !paid ? `<section class="tl-tile tl-tile--pink q-tipcard" id="limit-tip" aria-labelledby="limit-tip-title">
      <p class="tl-small">A note from ${escapeHtml(FOUNDER)}</p>
      <h2 id="limit-tip-title">Enjoyed today’s quizzes?</h2>
      <p>I built ${escapeHtml(CONFIG.APP_NAME)} on my own and keep it free for everyone. A small tip pays for the servers, so the daily limits can go up.</p>
      ${tipLink('tl-btn q-tip-btn', `<span>${escapeHtml(TIP.label)}</span><span class="tl-arrow" aria-hidden="true">${TIP_HEART}</span>`)}
    </section>` : '';
  endScreen(`
    <div class="q-top">${LOGO}${at ? `<span class="q-reset">Back at ${escapeHtml(at)}</span>` : ''}</div>
    ${todayMeter(n, n, Number(quiz?.tip_at) || 5)}
    <div class="q-text">
      <h1>That’s it for today</h1>
      <p id="message">${paid ? usedExtra : `You’ve taken as many quizzes as you can today. Come back ${back} to take more.`}</p>
      ${makeOwnHtml('Make your own quiz', 'tl-btn--line')}
    </div>`, {
    tone: 'coral', side: `<div class="unlock tl-tile tl-tile--cream" id="unlock" hidden></div>${tip}`,
    below: sponsor('quiz-visitor-limit'),
  });
  afterRender();
  const tipTile = $('#limit-tip', app);
  if (tipTile) {
    $$('a[data-tip-place]', tipTile).forEach((a) => a.addEventListener('click', () => {
      store.set(TIPPED_KEY, Date.now());
      countTip('tip_sent');
      setTimeout(() => {
        tipTile.innerHTML = `<div class="q-thanks" aria-hidden="true">${TIP_HEART}</div><h2 tabindex="-1" id="limit-thanks">Thank you</h2><p>Thank you for supporting ${escapeHtml(CONFIG.APP_NAME)}. See you ${at ? `after ${escapeHtml(at)}` : 'tomorrow'}.</p>`;
        $('#limit-thanks', tipTile).focus({ preventScroll: true });
      }, 0);
    }));
  }
  // "Want to take more today?" (js/unlock.js), in place of the tip while it's offered.
  mountOffer($('#unlock'), {
    tip: tipTile, slug, from: fromParam, beforeLeave: keepAnswers,
    onUnlocked: () => { if (!resumeAnswers()) renderWelcome(); },
    onToppedUp: () => { $('#message').textContent = usedAll; if (tipTile) tipTile.hidden = true; },
  });
}

// ---------------------------------------------------------------- welcome + age
// The ages this creator is looking for, in words. '' means everyone.
function ageRange() {
  const { min_age: lo, max_age: hi } = quiz;
  if (!Number.isInteger(lo) || !Number.isInteger(hi) || (lo <= 18 && hi >= 99)) return '';
  if (lo === hi) return `age ${lo}`;
  return hi >= 99 ? `ages ${lo} and over` : `ages ${lo} to ${hi}`;
}
const outsideAges = (v) => v < quiz.min_age || v > quiz.max_age;

// Opened from the Explore list: a back arrow to the list, in case they change their mind.
function exploreBack() {
  if (sourceKind !== 'browse' || quiz.preview) return '';
  return `<a class="tl-disc q-to-explore" href="${EXPLORE_URL}" id="to-explore" aria-label="Back to Explore">${ICON_BACK}</a>`;
}

// How many quizzes they have left today, on the first screen ("3 of 5 quizzes
// left today"): this browser's count, or the database's once it has been asked.
// None for the owner's preview. With 1 or 2 left, in Nigeria and the rest of
// Africa: "Get more for today", which opens the top-up offer (js/unlock.js)
// beside the quiz, so they can buy before they run out.
// Abroad the day comes in rounds of 5 with a tip ask between them
// (renderTipBreak), so the count is the round's: every day starts with 5, and
// with 1 or 2 left, "Tip for more" (a tip there stands for this round's ask, so
// the next 5 follow straight on). It can be ignored: the ask still comes at 5.
const LOW_LEFT = 2;
function roundToday() {
  const batch = tipBatch();
  const limit = Number(quiz?.visitor_limit);
  if (!showTips() || !(batch > 0) || !Number.isFinite(limit) || limit <= 0) return null;
  const n = Math.max(0, takenToday());
  const b = store.get(TIP_BREAK_KEY);
  const next = b && b.day === todayUtc() ? Number(b.next) : batch;
  const end = Math.min(limit, Number.isFinite(next) && next > n ? next : (Math.floor(n / batch) + 1) * batch);
  const size = end - Math.floor((end - 1) / batch) * batch; // 5, or what's left of the day in its last round
  return { batch: size, left: Math.max(0, end - n), end, more: end > batch, last: end >= limit, step: batch };
}
function roundHtml(r) {
  let bars = '';
  for (let i = 0; i < r.batch; i += 1) bars += `<i${i < r.left ? ' class="on"' : ''}></i>`;
  const text = `${r.left} of ${r.batch}${r.more ? ' more' : ''} quizzes left today`;
  const tip = r.left <= LOW_LEFT && r.left > 0
    ? tipLink('tl-pill tl-pill--solid q-more', `${TIP_HEART}<span>${r.last ? escapeHtml(TIP.label) : 'Tip for more'}</span>`)
    : '';
  return `<div class="q-left${r.left <= LOW_LEFT ? ' q-left--low' : ''}" id="left-today">
      <span class="q-left-bars" aria-hidden="true"><span>${bars}</span></span>
      <span class="q-left-n">${text}</span>
      ${tip}
    </div>`;
}
function wireRound(r) {
  const a = $('#left-today a[data-tip-place]', app);
  if (!a) return;
  a.addEventListener('click', () => {
    store.set(TIPPED_KEY, Date.now());
    countTip('tip_sent');
    // This round's ask is answered: no tip screen at the end of it.
    if (!r.last) store.set(TIP_BREAK_KEY, { day: todayUtc(), next: r.end + r.step });
    // After the browser has opened the tip page in a new tab.
    setTimeout(() => {
      if (!a.isConnected) return;
      a.outerHTML = `<span class="q-left-thanks" role="status">${TIP_HEART}<span>Thank you!${r.last ? '' : ` Your next ${Math.min(r.step, Number(quiz.visitor_limit) - r.end)} follow straight on.`}</span></span>`;
    }, 0);
  });
}
function leftToday() {
  const limit = Number(quiz?.visitor_limit);
  if (quiz?.preview || !Number.isFinite(limit) || limit <= 0) return null;
  return Math.max(0, limit - takenToday());
}
function leftHtml(left) {
  const limit = Number(quiz.visitor_limit);
  const total = Math.max(limit, left);
  const extra = left > limit || toppedUpToday();
  const groups = [];
  for (let start = 0; total <= 30 && start < total; start += 5) {
    let bars = '';
    for (let i = start; i < Math.min(total, start + 5); i += 1) bars += `<i${i < left ? ' class="on"' : ''}></i>`;
    groups.push(`<span>${bars}</span>`);
  }
  const text = extra ? `${left} quiz${left === 1 ? '' : 'zes'} left today` : `${left} of ${limit} quizzes left today`;
  return `<div class="q-left${left <= LOW_LEFT ? ' q-left--low' : ''}" id="left-today">
      ${groups.length ? `<span class="q-left-bars" aria-hidden="true">${groups.join('')}</span>` : ''}
      <span class="q-left-n">${text}</span>
      <button type="button" class="tl-pill tl-pill--solid q-more" id="get-more" hidden>Get more for today</button>
    </div>`;
}
function wireLeft(left) {
  const row = $('#left-today', app);
  if (!row || left > LOW_LEFT || tipBatch() > 0) return; // tip batches: abroad, where there are no top-ups yet
  earlyOffer().then(({ offer, left: known, limit }) => {
    if (!row.isConnected) return;
    // The database counts every device a signed-in visitor uses.
    if (known != null && limit && known !== left && known > 0) {
      store.set('quizzes-today', { day: todayUtc(), n: limit - known, limit });
      row.outerHTML = leftHtml(known);
      wireLeft(known);
      return;
    }
    const btn = $('#get-more', row);
    if (!offer || !btn) return;
    btn.hidden = false;
    btn.addEventListener('click', async () => {
      const slot = $('#unlock', app);
      btn.disabled = true;
      await mountOffer(slot, {
        early: true, slug, from: fromParam,
        onUnlocked: () => renderWelcome(),
        onToppedUp: () => { btn.remove(); toast('You’ve used all of today’s top-ups. Come back tomorrow for more.'); },
      });
      if (!btn.isConnected) return;
      btn.disabled = false;
      if (slot.hidden) return;
      btn.hidden = true;
      const still = matchMedia('(prefers-reduced-motion: reduce)').matches;
      slot.scrollIntoView({ behavior: still ? 'auto' : 'smooth', block: 'start' });
      $('.unlock-title', slot)?.focus({ preventScroll: true });
    });
  });
}

function renderWelcome() {
  const headline = quiz.headline ? escapeHtml(quiz.headline) : `Are you a match for ${nameHtml()}?`;
  const intro = quiz.intro
    ? escapeHtml(quiz.intro)
    : 'A quick, thoughtful quiz to see if you two are compatible. Answer honestly. There are no wrong answers, only real ones.';
  const count = quiz.questions.length;
  const mins = Math.max(1, Math.round((count * 10) / 60));
  // We already know their age and it doesn't fit: say so now, not after they start.
  const wrongAge = !!known && !quiz.preview && outsideAges(known.age);
  const round = roundToday();
  const left = round ? null : leftToday();
  render(`
    <div class="q-row">
      <section class="tl-tile tl-tile--pink q-main${headline.length > 48 ? ' q-long' : ''}">
        <div class="q-top">${exploreBack()}${ownerName()}</div>
        ${pairHtml(88)}
        <div class="q-text">
          <h1>${headline}</h1>
          <p style="white-space:pre-line">${intro}</p>
          ${wrongAge ? `<div class="q-ages">
            <h2>${nameHtml()} is looking for ${ageRange()}</h2>
            <p>You’re ${known.age}, so this quiz can’t match you. There are others that can.</p>
            ${linkHtml('See other quizzes', EXPLORE_URL)}
            <p>Not ${known.age}? <a class="link" href="#" id="change-about">Change your age</a></p>
          </div>` : `<ul class="q-facts"><li>${ageRange() ? `For ${ageRange()}` : 'Any age, 18+'}</li><li>${count} question${count === 1 ? '' : 's'}</li><li>About ${mins} min</li></ul>
          ${round ? roundHtml(round) : left != null ? leftHtml(left) : ''}
          ${btnHtml('Begin the quiz', { id: 'start' })}
          ${known ? `<p class="tl-small">Taking it as ${known.age}${quiz.ask_gender && known.gender ? `, ${known.gender === 'male' ? 'a man' : 'a woman'}` : ''} &middot; <a class="link" href="#" id="change-about">Change</a></p>` : ''}
          <p class="tl-small q-agree">By starting, you agree to our <a class="link" href="/terms.html" target="_blank" rel="noopener">terms</a> and that your answers are used to check if you and ${nameHtml()} match. Some questions may be personal. <a class="link" href="/privacy.html" target="_blank" rel="noopener">Privacy notice</a></p>`}
        </div>
      </section>
      <div class="q-aside">
        <div class="unlock tl-tile tl-tile--cream" id="unlock" hidden></div>
        ${ownQuiz()}
        <div class="tl-ground q-legal">${tipLine()}${reportBlock()}</div>
      </div>
    </div>`);
  // Age already given (Explore in this tab, or saved on the account): go
  // straight to the questions, unless this quiz needs a gender we don't have.
  if (!wrongAge) $('#start').onclick = () => {
    if (known && (!quiz.ask_gender || known.gender)) {
      if (quiz.ask_gender) gender = known.gender;
      useAge(known.age);
    } else {
      if (known) age = known.age;
      renderAge();
    }
  };
  if (!wrongAge && round) wireRound(round);
  else if (!wrongAge && left != null) wireLeft(left);
  $('#change-about')?.addEventListener('click', (e) => {
    e.preventDefault();
    if (known) { age = known.age; if (quiz.ask_gender) gender = known.gender || gender; }
    known = null;
    renderAge();
  });
  // Straight back to the list they came from, where it was, when that's the page before.
  $('#to-explore')?.addEventListener('click', (e) => {
    let prev = null;
    try { prev = document.referrer ? new URL(document.referrer) : null; } catch { /* no referrer */ }
    if (prev && prev.origin === location.origin && /^\/explore(\.html)?$/.test(prev.pathname) && history.length > 1) {
      e.preventDefault();
      history.back();
    }
  });
  wireReport();
}

// What this visitor already told us: on Explore in this tab (also set by a
// quiz taken in this tab), or saved on their account ("About you").
async function findKnown() {
  const t = storage('session').get('explore-me');
  const g = (x) => (x === 'male' || x === 'female' ? x : null);
  if (t && Number.isInteger(Number(t.age)) && Number(t.age) >= 18 && Number(t.age) <= 99) {
    return { age: Number(t.age), gender: g(t.gender), from: 'explore' };
  }
  const { data } = await sb.auth.getSession().then((r) => r, () => ({ data: null }));
  const a = aboutFromUser(data?.session?.user);
  return a ? { age: a.age, gender: g(a.gender), from: 'account' } : null;
}

// The age checks, whether typed here or already known.
function useAge(v) {
  if (v < 18) {
    renderMessage('This quiz is for adults', 'You need to be 18 or older to take it.');
    return;
  }
  // Lets Explore show quizzes that fit them without asking again (this tab only).
  const tab = storage('session');
  tab.set('explore-me', { age: v, gender: gender || tab.get('explore-me')?.gender || null });
  if (outsideAges(v)) {
    age = v; // only used to suggest quizzes they can take
    renderNoMatch('age');
    return;
  }
  age = v;
  index = 0;
  renderQuestion();
}

function renderAge() {
  render(`
    <div class="q-row">
      <section class="tl-tile tl-tile--coral q-ask">
        <div class="q-top">${backBtn()}${ownerName()}</div>
        <div class="q-text"><p>First, a quick check</p><h1>${quiz.ask_gender ? 'A bit about you' : 'How old are you?'}</h1></div>
      </section>
      <section class="tl-tile tl-tile--cream" style="flex-grow:1">
        <form id="age-form" class="tl-form" style="flex:1" novalidate>
          <div class="tl-field">
            <label for="age">${quiz.ask_gender ? 'How old are you?' : 'Your age'}</label>
            <input id="age" class="input" type="number" inputmode="numeric" min="1" max="120"
                   placeholder="Age" aria-describedby="age-err" value="${age ?? ''}" data-autofocus>
            <p id="age-err" class="error-text" hidden></p>
          </div>
          ${quiz.ask_gender ? `
          <div class="tl-field">
            <p class="label" id="gender-label">I’m a</p>
            <div class="tl-chips" role="radiogroup" aria-labelledby="gender-label" aria-describedby="gender-why gender-err" id="gender">
              <button type="button" role="radio" data-gender="male" aria-checked="${gender === 'male'}" aria-pressed="${gender === 'male'}">Man</button>
              <button type="button" role="radio" data-gender="female" aria-checked="${gender === 'female'}" aria-pressed="${gender === 'female'}">Woman</button>
            </div>
            <p id="gender-why" class="hint">This quiz needs this to check if you could match.</p>
            <p id="gender-err" class="error-text" hidden></p>
          </div>` : ''}
          <div class="q-push">${btnHtml('Continue', { type: 'submit' })}</div>
        </form>
      </section>
    </div>`);
  $('#back').onclick = renderWelcome;
  const input = $('#age');
  const err = $('#age-err');
  input.addEventListener('input', () => { err.hidden = true; input.classList.remove('invalid'); });
  $$('[data-gender]', app).forEach((b) => b.addEventListener('click', () => {
    gender = b.dataset.gender;
    $$('[data-gender]', app).forEach((x) => {
      const on = x === b;
      x.setAttribute('aria-checked', String(on));
      x.setAttribute('aria-pressed', String(on));
    });
    $('#gender-err').hidden = true;
  }));
  $('#age-form').onsubmit = (e) => {
    e.preventDefault();
    const v = Number(input.value);
    if (!input.value || !Number.isInteger(v) || v < 1 || v > 120) {
      err.textContent = 'Enter your age in years.';
      err.hidden = false;
      input.classList.add('invalid');
      input.focus();
      return;
    }
    if (v >= 18 && quiz.ask_gender && !gender) {
      const gErr = $('#gender-err');
      gErr.textContent = 'Choose one to continue.';
      gErr.hidden = false;
      $('[data-gender]', app).focus();
      return;
    }
    useAge(v);
  };
}

// ---------------------------------------------------------------- questions
function renderQuestion() {
  const q = quiz.questions[index];
  const total = quiz.questions.length;
  const chosen = answers[q.id];
  const isLast = index === total - 1;

  // Tap an answer and the next question follows on its own. The last one waits
  // for "See if we match", because answers can only be sent once. All answers
  // look the same until one is picked, so the layout never nudges anyone.
  render(`
    <div class="q-row q-question">
      <section class="tl-tile tl-tile--coral q-ask${isLast ? ' has-next' : ''}${q.prompt.length > 60 ? ' q-long' : ''}">
        <div class="q-top">${backBtn(index === 0 ? 'Back' : 'Previous question')}${ownerName()}<span class="q-count">${index + 1} of ${total}</span></div>
        <h1 id="q-text"><span class="mo-sr">Question ${index + 1} of ${total}. </span>${escapeHtml(q.prompt)}</h1>
        <div class="q-bars" aria-hidden="true">${quiz.questions.map((_, i) => `<i${i <= index ? ' class="on"' : ''}></i>`).join('')}</div>
      </section>
      <div class="tl-tile tl-tile--cream q-reply${q.options.length > 6 ? ' q-many' : ''}">
        <div class="q-opts" role="group" aria-labelledby="q-text">${q.options.map((o, i) =>
          `<button type="button" class="q-opt${chosen === i ? ' selected' : ''}" data-i="${i}" aria-pressed="${chosen === i}"><span>${escapeHtml(o)}</span><span class="q-dot">${ICON_CHECK}</span></button>`).join('')}</div>
        <div class="q-foot">
          ${isLast ? btnHtml('See if we match', { id: 'next', off: chosen === undefined }) : ''}
          <p class="q-hint">${isLast ? 'Pick your answer, then see if you match.' : 'Tap an answer to move on.'}</p>
        </div>
      </div>
    </div>`);

  let moving = false;
  $$('[data-i]', app).forEach((btn) => {
    btn.addEventListener('click', () => {
      if (moving) return;
      answers[q.id] = Number(btn.dataset.i);
      $$('[data-i]', app).forEach((b) => {
        const on = b === btn;
        b.classList.toggle('selected', on);
        b.setAttribute('aria-pressed', String(on));
      });
      if (isLast) { $('#next').disabled = false; return; }
      moving = true; // a quick second tap can't skip a question
      setTimeout(() => {
        if (!btn.isConnected) return; // they went back in the meantime
        index += 1;
        renderQuestion();
      }, 320);
    });
  });
  if (isLast) {
    const next = $('#next');
    next.onclick = () => {
      if (answers[q.id] === undefined) return;
      next.disabled = true;
      submitAnswers();
    };
  }
  $('#back').onclick = () => {
    if (index === 0) renderAge();
    else { index -= 1; renderQuestion(); }
  };
}

// ---------------------------------------------------------------- scoring
async function submitAnswers() {
  render(`
    <div class="q-row"><section class="tl-tile tl-tile--coral q-main q-checking" role="status">
      ${pairHtml(50, { checking: true })}
      <h1>Checking if you match</h1>
    </section></div>`);

  const args = { p_slug: slug, p_age: age, p_answers: answers };
  if (gender) args.p_gender = gender;
  const { data, error } = await sb.rpc('submit_attempt', args);
  if (error || !data) {
    renderMessage('Something went wrong', 'We couldn’t check your answers. Your answers are still here, so try again.', { retry: submitAnswers });
    return;
  }
  if (!data.ok) {
    if (data.error === 'quiz_daily_limit') {
      showDailyLimit('quiz');
    } else if (data.error === 'visitor_daily_limit') {
      showDailyLimit('visitor');
    } else if (data.error === 'rate_limited') {
      renderMessage('Take a breather', 'This quiz has been taken a few times from your network today. Try again tomorrow.');
    } else if (data.error === 'gender_required') {
      // The creator changed their settings while this person was taking it.
      quiz.ask_gender = true;
      renderAge();
    } else if (data.error === 'adults_only') {
      renderMessage('This quiz is for adults', 'You need to be 18 or older to take it.');
    } else if (data.error === 'not_found') {
      renderMessage('Quiz not found', 'This quiz has been taken down or changed. Sorry about that.', { cta: true });
    } else {
      renderMessage('Something went wrong', 'We couldn’t check your answers. Please try again.', { retry: submitAnswers });
    }
    return;
  }

  if (data.preview) {
    if (data.matched) {
      renderMatch({
        token: null, preview: true, score: data.score,
        common: Array.isArray(data.common) ? data.common : [],
        methods: data.contact_methods, at: Date.now(),
      });
    } else {
      renderNoMatch(data.reason, data.preview_reason);
    }
    return;
  }

  countTakenToday();
  if (sourceKind) countExplore(`${sourceKind}_done`);
  if (data.matched) {
    const pending = {
      token: data.token,
      score: data.score,
      common: Array.isArray(data.common) ? data.common : [],
      methods: Array.isArray(data.contact_methods) ? data.contact_methods : quiz.contact_methods,
      at: Date.now(),
    };
    store.set(`pending:${slug}`, pending);
    renderMatch(pending);
    return;
  }
  store.set(`taken:${slug}`, 'nomatch');
  renderNoMatch(data.reason);
}

const PREVIEW_REASONS = {
  age: 'the age is outside your range',
  gender: 'they\u2019re not who you\u2019re looking for (men or women)',
  dealbreaker: 'at least one dealbreaker wasn\u2019t answered your way',
  score: 'the score was below your match threshold',
};

function renderNoMatch(reason, previewReason) {
  const text = reason === 'age'
    ? 'It’s only about age, and says nothing else about you. There are other quizzes that can match you.'
    : 'Your answers didn’t line up closely enough this time. That says nothing bad about you, just that you two want different things.';
  endScreen(`
    <div class="q-top">${LOGO}</div>
    ${pairHtml(101)}
    <div class="q-text">
      <h1>${reason === 'age' && ageRange() ? `${nameHtml()} is looking for ${ageRange()}` : 'Not this time'}</h1>
      <p>${escapeHtml(text)}</p>
      ${reason === 'age' && !quiz.preview ? `${linkHtml('See other quizzes', EXPLORE_URL)}<p class="tl-small">Not ${age}? <a class="link" href="#" id="fix-age">Change your age</a></p>` : ''}
      ${reason !== 'age' && !quiz.preview ? `${makeOwnHtml('Make your own quiz')}<p class="tl-small">See who lines up with what you want. It takes about three minutes.</p>` : ''}
      ${previewReason ? `<p class="tl-small">Preview only: no match because ${PREVIEW_REASONS[previewReason] || 'of the answers'}. Visitors don’t see this reason.</p>` : ''}
      ${quiz.preview ? btnHtml('Try again', { id: 'again' }) : ''}
      ${isDemo ? '<button type="button" class="tl-pill" id="demo-again" style="margin-top:16px">Demo: take it again</button>' : ''}
    </div>`, quiz.preview ? {} : {
    side: tipAskHtml() + exploreSlot({ more: true }),
    below: `${reason === 'age' ? `<section class="q-note"><h3>Make your own quiz</h3><p>Build yours in a couple of minutes and see who matches with you.</p>${makeOwnHtml('Create your quiz', 'tl-btn--light')}</section>` : ''}
      ${sponsor('quiz-no-match')}${reportBlock()}`,
  });
  wireTipAsk();
  afterRender();
  $('#fix-age')?.addEventListener('click', (e) => { e.preventDefault(); known = null; renderAge(); });
  if (isDemo) {
    $('#demo-again').onclick = () => { Object.keys(answers).forEach((k) => delete answers[k]); renderWelcome(); };
  }
  if (quiz.preview) $('#again').onclick = () => { Object.keys(answers).forEach((k) => delete answers[k]); renderWelcome(); };
}

// ---------------------------------------------------------------- match + contact
const scoreOf = (pending) => Math.max(0, Math.min(100, Math.round(Number(pending.score) || 0)));

// The score first, then one next step: leave your details, or share the score.
function renderMatch(pending, { resumed = false } = {}) {
  const n = nameHtml();
  const score = scoreOf(pending);
  const band = bandFor(score);
  render(`
    <div class="q-row">
      <section class="tl-tile tl-tile--cream q-main q-score">
        <div class="q-top">${LOGO}<span class="q-who">Your score with ${n}</span></div>
        ${vennSvg(score, shortName())}
      </section>
      <section class="tl-tile tl-tile--cream"><div class="q-text q-push">
        <h1>It’s a match</h1>
        <p class="tl-quiet">You and ${n} line up on what matters most. Only ${n} sees your details, and if it feels right, they’ll reach out.</p>
        ${btnHtml('Leave your details', { id: 'details' })}
      </div></section>
    </div>
    ${pending.common.length || !pending.preview ? `<div class="q-row q-lower">
      ${pending.common.length ? `<section class="tl-ground q-lineup" aria-labelledby="lineup-title">
        <h3 id="lineup-title">Where you line up</h3>
        <ul>${pending.common.map((c) => `<li>${ICON_CHECK}<span>${escapeHtml(c)}</span></li>`).join('')}</ul>
      </section>` : ''}
      ${pending.preview ? '' : `<button type="button" class="tl-tile tl-tile--pink q-mini" id="share"><span>Share my score<span class="tl-disc" aria-hidden="true">${ICON_SHARE}</span></span><img id="share-mini" alt=""></button>`}
    </div>` : ''}`, `q-match${resumed ? '' : ' q-fresh'}`);
  app.firstElementChild.style.cssText = `--band:${band.bg};--tick:${band.min ? band.bg : band.you};--tick-ink:${band.deep}`;
  if (!resumed) celebrate();
  $('#details').onclick = () => renderDetails(pending);
  const shareBtn = $('#share');
  if (shareBtn) {
    prepareShareImage(score).then((pic) => { const img = $('#share-mini'); if (pic && img) img.src = pic.url; });
    shareBtn.onclick = () => openShare(score);
  }
}

// What they typed, kept if they go back to look at the score.
let draft = {};
function renderDetails(pending) {
  const offered = pending.methods && pending.methods.length ? pending.methods : quiz.contact_methods;
  const methods = METHOD_ORDER.filter((m) => offered.includes(m));
  let method = methods.includes(draft.method) ? draft.method : methods[0];
  const n = nameHtml();

  render(`
    <div class="q-row">
    <section class="tl-tile tl-tile--pink">
      <div class="q-top">${backBtn('Back to your score')}<span>Your score</span></div>
      <div class="q-text">
        <h1 id="form-title" tabindex="-1">Leave your details for ${n}</h1>
        <p>Only ${n} sees them. If it feels right, they’ll reach out.</p>
      </div>
    </section>
    <section class="tl-tile tl-tile--cream" aria-labelledby="form-title">
    <form id="contact" class="tl-form" novalidate>
      <div class="tl-field">
        <label for="c-name">Your first name</label>
        <input id="c-name" class="input" maxlength="60" autocomplete="given-name" aria-describedby="e-name">
        <p id="e-name" class="error-text" hidden></p>
      </div>

      ${methods.length > 1 ? `
      <div class="tl-field">
        <span class="label" id="m-label">How should ${n} reach you?</span>
        <div class="tl-chips" role="group" aria-labelledby="m-label">
          ${methods.map((m) => `<button type="button" data-m="${m}" aria-pressed="${m === method}">${CONTACT_METHODS[m].label}</button>`).join('')}
        </div>
      </div>` : ''}

      <div class="tl-field" id="f-handle" ${!isHandleMethod(method) ? 'hidden' : ''}>
        <label for="c-handle" id="c-handle-label">${isHandleMethod(method) ? CONTACT_METHODS[method].field : 'Handle'}</label>
        <div class="handle-input" id="c-handle-wrap">
          <span aria-hidden="true">@</span>
          <input id="c-handle" class="input" autocapitalize="off" autocorrect="off" spellcheck="false" maxlength="120"
                 placeholder="yourhandle" aria-describedby="e-handle c-handle-hint">
        </div>
        <p class="hint" id="c-handle-hint">${method === 'snapchat' ? 'Your username or your Snapchat link.' : `Your handle or a link to your profile. ${n} will be able to see your public profile.`}</p>
        <p id="e-handle" class="error-text" hidden></p>
      </div>

      <div class="tl-field" id="f-wa" ${method !== 'whatsapp' ? 'hidden' : ''}>
        <label for="c-phone">WhatsApp number</label>
        <div class="row">
          <select id="c-dial" class="select dial" aria-label="Country code">
            ${DIAL_CODES.map((d) => `<option value="${d.code}">${escapeHtml(d.label)}</option>`).join('')}
          </select>
          <input id="c-phone" class="input" type="tel" inputmode="tel" autocomplete="tel-national" placeholder="801 234 5678" aria-describedby="e-phone">
        </div>
        <p id="e-phone" class="error-text" hidden></p>
      </div>

      <div class="tl-field" id="f-em" ${method !== 'email' ? 'hidden' : ''}>
        <label for="c-email">Email</label>
        <input id="c-email" class="input" type="email" autocomplete="email" placeholder="you@example.com" aria-describedby="e-email">
        <p id="e-email" class="error-text" hidden></p>
      </div>

      <div class="tl-field">
        <label for="c-note">A note for ${n} <span class="hint">(optional)</span></label>
        <textarea id="c-note" class="textarea" maxlength="500" placeholder="Say hi, or share something about you…"></textarea>
      </div>

      <div class="q-safety" role="note" aria-labelledby="safety-title">
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3l7 3v5c0 4.4-3 8.3-7 9.5C8 19.3 5 15.4 5 11V6z"/><path d="M12 8v4.5M12 15.8v.2"/></svg>
        <div>
          <b id="safety-title">Before you share</b>
          <p>${escapeHtml(CONFIG.APP_NAME)} only helps you and ${n} find each other. Anything that happens after this, like chats, calls or meeting up, happens outside ${escapeHtml(CONFIG.APP_NAME)}, and ${escapeHtml(CONFIG.APP_NAME)} isn’t responsible for it. Only share your details if you’re sure, and take care when getting to know someone new.</p>
        </div>
      </div>

      <div class="tl-field">
        <label class="check"><input type="checkbox" id="c-consent" aria-describedby="e-consent">
          <span>I agree to share my name, contact details and quiz answers with ${n} so they can reach me, and I understand that what happens after that is between us, not ${escapeHtml(CONFIG.APP_NAME)}.
          <a class="link" href="/privacy.html" target="_blank" rel="noopener">Privacy notice</a></span></label>
        <p id="e-consent" class="error-text" hidden></p>
      </div>

      <p id="e-form" class="error-text" role="alert" hidden></p>
      ${btnHtml(`Send to ${n}`, { id: 'c-submit', type: 'submit' })}
    </form>
    </section>
    </div>`, 'q-details');

  $('#c-dial').value = guessDialCode();
  const KEPT = ['c-name', 'c-handle', 'c-dial', 'c-phone', 'c-email', 'c-note'];
  KEPT.forEach((id) => { if (draft[id]) $(`#${id}`).value = draft[id]; });
  $('#back').onclick = () => {
    draft = { method };
    KEPT.forEach((id) => { draft[id] = $(`#${id}`).value; });
    renderMatch(pending, { resumed: true });
  };
  $('#form-title').focus({ preventScroll: true });

  const showErr = (id, msg, inputId) => {
    const el = $(`#${id}`);
    el.textContent = msg;
    el.hidden = false;
    if (inputId) $(`#${inputId}`).classList.add('invalid');
  };
  const clearErrs = () => {
    $$('.error-text', app).forEach((e) => { e.hidden = true; });
    $$('.invalid', app).forEach((e) => e.classList.remove('invalid'));
  };
  $$('input, textarea, select', app).forEach((el) => el.addEventListener('input', () => {
    const errId = (el.getAttribute('aria-describedby') || '').split(' ')[0];
    if (errId) $(`#${errId}`).hidden = true;
    el.classList.remove('invalid');
    if (el.id === 'c-handle') $('#c-handle-wrap').classList.remove('invalid');
  }));

  // A pasted profile link tidies itself to just the handle.
  const tidyHandle = () => {
    const el = $('#c-handle');
    if (!el || !isHandleMethod(method)) return;
    const h = normalizeHandle(method, el.value);
    if (h && h !== el.value && isValidHandle(method, h)) el.value = h;
  };
  $('#c-handle').addEventListener('blur', tidyHandle);
  $('#c-handle').addEventListener('paste', () => setTimeout(tidyHandle, 0));

  $$('[data-m]', app).forEach((b) => b.addEventListener('click', () => {
    method = b.dataset.m;
    $$('[data-m]', app).forEach((x) => x.setAttribute('aria-pressed', String(x === b)));
    $('#f-wa').hidden = method !== 'whatsapp';
    $('#f-em').hidden = method !== 'email';
    $('#f-handle').hidden = !isHandleMethod(method);
    if (isHandleMethod(method)) {
      $('#c-handle-label').textContent = CONTACT_METHODS[method].field;
      $('#c-handle-hint').textContent = method === 'snapchat'
        ? 'Your username or your Snapchat link.'
        : `Your handle or a link to your profile. ${quiz.display_name} will be able to see your public profile.`;
      $('#e-handle').hidden = true;
      $('#c-handle-wrap').classList.remove('invalid');
    }
  }));

  $('#contact').onsubmit = async (e) => {
    e.preventDefault();
    clearErrs();
    const name = $('#c-name').value.trim();
    const note = $('#c-note').value.trim();
    const consent = $('#c-consent').checked;
    let value = '';
    let ok = true;
    let firstBad = null;

    if (!name) { showErr('e-name', 'Add your first name.', 'c-name'); ok = false; firstBad ??= '#c-name'; }

    if (isHandleMethod(method)) {
      const raw = $('#c-handle').value.trim();
      value = normalizeHandle(method, raw);
      const site = CONTACT_METHODS[method].label;
      if (!raw) { showErr('e-handle', `Add your ${site} handle.`); $('#c-handle-wrap').classList.add('invalid'); ok = false; firstBad ??= '#c-handle'; }
      else if (!isValidHandle(method, value)) {
        showErr('e-handle', {
          instagram: 'That doesn\u2019t look like an Instagram handle. Use letters, numbers, dots or underscores.',
          snapchat: 'That doesn\u2019t look like a Snapchat username. Use 3 to 15 letters, numbers, dots, dashes or underscores, starting with a letter.',
        }[method] || 'That doesn\u2019t look like an X handle. Use up to 15 letters, numbers or underscores.');
        $('#c-handle-wrap').classList.add('invalid'); ok = false; firstBad ??= '#c-handle';
      }
    } else if (method === 'whatsapp') {
      const raw = $('#c-phone').value.trim();
      value = toE164($('#c-dial').value, raw);
      if (!raw) { showErr('e-phone', 'Add your WhatsApp number.', 'c-phone'); ok = false; firstBad ??= '#c-phone'; }
      else if (!/^\+[1-9]\d{7,14}$/.test(value)) { showErr('e-phone', 'That number doesn’t look right. Check the country code and digits.', 'c-phone'); ok = false; firstBad ??= '#c-phone'; }
    } else {
      value = $('#c-email').value.trim();
      if (!value) { showErr('e-email', 'Add your email.', 'c-email'); ok = false; firstBad ??= '#c-email'; }
      else if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(value)) { showErr('e-email', 'That email doesn’t look right.', 'c-email'); ok = false; firstBad ??= '#c-email'; }
    }

    if (!consent) { showErr('e-consent', 'Tick this so we can pass your details on.'); ok = false; firstBad ??= '#c-consent'; }
    if (!ok) { $(firstBad)?.focus(); return; }

    if (pending.preview) {
      showErr('e-form', 'Preview only: in the real quiz, this sends their details to your dashboard.');
      return;
    }

    const btn = $('#c-submit');
    btn.disabled = true;
    const btnText = $('span', btn);
    btnText.textContent = 'Sending…';

    const { data, error } = await sb.rpc('submit_contact', {
      p_token: pending.token, p_name: name, p_method: method, p_value: value, p_note: note || null, p_consent: true,
    });

    btn.disabled = false;
    btnText.textContent = `Send to ${quiz.display_name}`;

    if (error || !data) { showErr('e-form', 'Couldn’t send just now. Check your connection and try again.'); return; }
    if (data.ok || data.error === 'already_submitted') { finish(method); return; }

    switch (data.error) {
      case 'invalid_instagram':
      case 'invalid_snapchat':
      case 'invalid_x':
        showErr('e-handle', 'That handle doesn\u2019t look right. Check it and try again.');
        $('#c-handle-wrap').classList.add('invalid');
        break;
      case 'invalid_whatsapp': showErr('e-phone', 'That number doesn’t look right. Use the full number with country code.', 'c-phone'); break;
      case 'invalid_email': showErr('e-email', 'That email doesn’t look right.', 'c-email'); break;
      case 'invalid_name': showErr('e-name', 'Add your first name (up to 60 characters).', 'c-name'); break;
      case 'note_too_long': showErr('e-form', 'Your note is a bit long. Keep it under 500 characters.'); break;
      case 'consent_required': showErr('e-consent', 'Tick this so we can pass your details on.'); break;
      case 'expired':
      case 'invalid_token':
        store.remove(`pending:${slug}`);
        renderMessage('This match timed out', 'For safety, matches have to be claimed within two hours. Please take the quiz again.', {
          retry: () => { Object.keys(answers).forEach((k) => delete answers[k]); renderWelcome(); },
        });
        break;
      default: showErr('e-form', 'Something went wrong. Please try again.');
    }
  };
}

function finish(method) {
  store.remove(`pending:${slug}`);
  store.set(`taken:${slug}`, 'sent');
  if (showTips() && !tippedToday()) renderMatchTip(method);
  else showSent(method);
}
function showSent(method) {
  endScreen(`
    <span class="q-tick" aria-hidden="true">${ICON_CHECK}</span>
    <div class="q-text" style="padding-top:60px">
      <h1>Sent to ${nameHtml()}</h1>
      <p>${nameHtml()} has your details now. If it feels right, they’ll reach out on ${CONTACT_METHODS[method]?.via || 'the details you left'}.${method === 'snapchat' ? ' Keep an eye on your friend requests too.' : isHandleMethod(method) ? ' Keep an eye on your message requests too.' : ''} Good luck!</p>
      <p><b>Want to know if ${nameHtml()} matches you too?</b> Make your own quiz, and send it back when they get in touch.</p>
      ${isDemo ? linkHtml('Demo: see this match', '/dashboard.html') : makeOwnHtml('Make your own quiz')}
    </div>`, {
    tone: 'coral',
    side: exploreSlot({ more: true }),
    below: sponsor('quiz-sent') + reportBlock(),
  });
  afterRender();
}

// ---------------------------------------------------------------- share card
// "Share my score" opens the picture (js/score-card.js, 1080 x 1440) with ways to
// share or save it. It never names the quiz owner. The picture is drawn as soon as the
// match shows, because some phones only allow sharing straight after the tap.
let sharePic = null; // { score, promise of { blob, url } }

function prepareShareImage(score) {
  if (sharePic?.score === score) return sharePic.promise;
  const promise = drawScoreCard(score)
    .then((blob) => ({ blob, url: URL.createObjectURL(blob) }))
    .catch(() => null);
  sharePic = { score, promise };
  return promise;
}

function openShare(score) {
  const band = bandFor(score);
  const box = document.createElement('dialog');
  box.className = 'q-share';
  box.style.setProperty('--band', band.bg);
  box.setAttribute('aria-labelledby', 'share-title');
  box.innerHTML = `
    <div class="q-share-head"><h2 id="share-title">Share your score</h2><button type="button" class="tl-disc" data-close aria-label="Close">${ICON_CLOSE}</button></div>
    <div class="q-share-pic"><img alt="${score}% compatible. ${escapeHtml(band.lines.join(' '))}"></div>
    <div class="tl-tile tl-tile--cream q-share-do">
      <p class="tl-quiet">Your picture never names ${nameHtml()}.</p>
      ${btnHtml('Share the picture', { id: 'share-go' })}
      <div class="q-share-more"><button type="button" class="tl-text-btn" id="share-save">Save picture</button><button type="button" class="tl-text-btn" id="share-copy">Copy link</button></div>
    </div>`;
  document.body.appendChild(box);
  const gone = () => { box.remove(); $('#share')?.focus(); };
  if (box.showModal) box.showModal(); else box.setAttribute('open', ''); // older phones have no dialog window
  box.addEventListener('close', gone);
  $('[data-close]', box).onclick = () => (box.close ? box.close() : gone());
  const show = () => prepareShareImage(score).then((pic) => { if (pic) $('img', box).src = pic.url; });
  show();
  const say = (m, kind) => { toast(m, kind); box.appendChild($('#toast-host')); }; // above the open window
  const withPic = async (use) => {
    const pic = await prepareShareImage(score);
    if (!pic) { say('Couldn’t make the picture. Try again.', 'error'); sharePic = null; show(); return; }
    await use(pic);
  };
  const save = (pic) => {
    const a = document.createElement('a');
    a.href = pic.url;
    a.download = `compatible-${score}.png`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    say('Picture saved. Post it to your story!');
  };
  $('#share-save', box).onclick = () => withPic(save);
  $('#share-copy', box).onclick = async () => {
    say(await copyText('https://compatiblequiz.com') ? 'Link copied.' : 'Couldn’t copy the link.');
  };
  $('#share-go', box).onclick = () => withPic(async (pic) => {
    const file = new File([pic.blob], `compatible-${score}.png`, { type: 'image/png' });
    const text = `I matched ${score}% on a ${CONFIG.APP_NAME} quiz. Make yours at compatiblequiz.com`;
    try {
      if (navigator.canShare?.({ files: [file] })) {
        await navigator.share({ files: [file], text });
        return;
      }
    } catch (e) {
      if (e?.name === 'AbortError') return; // they closed the share sheet
    }
    save(pic); // no file sharing here (most computers)
  });
}

function celebrate() {
  if (typeof window.confetti !== 'function') return;
  if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  const end = Date.now() + 2500;
  const colors = ['#c4616c', '#e8929a', '#d4a574', '#fdf6f0'];
  (function frame() {
    window.confetti({ particleCount: 3, angle: 60, spread: 55, origin: { x: 0, y: 0.7 }, colors });
    window.confetti({ particleCount: 3, angle: 120, spread: 55, origin: { x: 1, y: 0.7 }, colors });
    if (Date.now() < end) requestAnimationFrame(frame);
  }());
}

load();
