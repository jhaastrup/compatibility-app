import {
  sb, CONFIG, escapeHtml, $, $$, storage, DIAL_CODES, guessDialCode, toE164, setupBanner, isDemo, tipChoice, sponsorCard,
  quizLink, toast, aboutFromUser,
  CONTACT_METHODS, METHOD_ORDER, isHandleMethod, normalizeHandle, isValidHandle,
} from './lib.js';
import { mountOffer, takeReturnCode, confirmReturn, waitingHtml, toppedUpToday } from './unlock.js';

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

function render(html) {
  app.innerHTML = `<div class="screen-enter">${html}</div>`;
  const focusEl = app.querySelector('[data-autofocus]');
  if (focusEl) focusEl.focus({ preventScroll: true });
  window.scrollTo({ top: 0 });
}

const progress = (fraction) =>
  `<div class="qz-bar" aria-hidden="true"><span style="width:${Math.round(fraction * 100)}%"></span></div>`;

const nameHtml = () => escapeHtml(quiz?.display_name || 'them');

// The quiz owner's initial in a small circle, and "Tobi's quiz".
const initialHtml = () => escapeHtml((Array.from(String(quiz?.display_name || '?').trim())[0] || '?').toUpperCase());
const ownerChip = () =>
  `<span class="qz-owner"><span class="qz-avatar" aria-hidden="true">${initialHtml()}</span><span class="qz-owner-name">${nameHtml()}’s quiz</span></span>`;

// Who the tip card speaks for.
const FOUNDER = 'Adejoke';

const ICON_CHECK = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg>';
const ICON_BACK = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M15 18l-6-6 6-6"/></svg>';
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
  ? `<p class="fine tip-why">${why}</p>
    <div class="tip-pair">${tipLink('btn btn-tip', `${TIP_HEART}${escapeHtml(TIP.label)}`)}</div>`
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
const tipButtons = () => `<div class="tip-pair">${tipLink('btn btn-tip-strong', `${TIP_HEART}${escapeHtml(TIP.label)}`)}</div>`;
const tipThanks = () => `<p class="fine tip-thanks">${TIP_HEART}<span>Thanks for supporting Compatible.</span></p>`;

// After a match is sent: a note from Adejoke with the tip buttons, every time
// (someone who tipped before can still tip again). Like the no-match ask, a tip
// unlocks 6 suggestions instead of 3; that line only shows once we know there
// are more than 3 to give (fillExplore) and to people who haven't tipped lately.
const tipCard = () => {
  if (!showTips()) return '';
  const offer = canExplore() && !tippedRecently();
  return `<section class="qz-tipcard" id="tip-card" aria-labelledby="tip-card-title">
      <div class="qz-tipcard-head">
        <span class="qz-tipcard-avatar" aria-hidden="true">${escapeHtml(FOUNDER[0])}</span>
        <div><p class="qz-tipcard-from">A note from ${escapeHtml(FOUNDER)}</p><h3 class="qz-tipcard-title" id="tip-card-title">Glad you found a match</h3></div>
      </div>
      <p class="qz-tipcard-text">I built ${escapeHtml(CONFIG.APP_NAME)} on my own and keep it free. If it helped you today, a tip pays for the servers so more people can find their match too.</p>
      ${offer ? `<p class="qz-tipcard-reward" id="tip-reward" hidden>${ICON_GIFT}<span><b>A thank-you:</b> tip and we’ll show you 6 quizzes you’re likely to match, instead of 3.</span></p>` : ''}
      <div class="qz-tipcard-btns">${tipLink('btn qz-tip-main', `${TIP_HEART}${escapeHtml(TIP.label)}`)}</div>
      <button type="button" class="tip-skip" id="tip-later">Maybe later</button>
    </section>`;
};
function wireTipCard() {
  const card = $('#tip-card', app);
  if (!card) return;
  $$('a', card).forEach((a) => a.addEventListener('click', () => {
    store.set(TIPPED_KEY, Date.now());
    countTip('tip_sent');
    const unlocked = $('#tip-reward', card) && !$('#tip-reward', card).hidden;
    // After the browser has opened the tip page in a new tab.
    setTimeout(() => {
      card.innerHTML = `<p class="qz-tipcard-thanks">${TIP_HEART}<span>Thank you for supporting ${escapeHtml(CONFIG.APP_NAME)}.${unlocked ? ' Here are more quizzes you’re likely to match.' : ''}</span></p>`;
      showSuggestions();
    }, 0);
  }));
  $('#tip-later', card).addEventListener('click', () => {
    card.remove();
    $('#explore-title')?.focus();
  });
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
  render(`
    <section class="qz-tipcard qz-tipbreak" id="tip-break" aria-labelledby="tip-break-title">
      <div class="qz-tipcard-head">
        <span class="qz-tipcard-avatar" aria-hidden="true">${escapeHtml(FOUNDER[0])}</span>
        <div><p class="qz-tipcard-from">A note from ${escapeHtml(FOUNDER)}</p><h1 class="qz-tipcard-title" id="tip-break-title">${title}</h1></div>
      </div>
      <p class="qz-tipcard-text">I built ${escapeHtml(CONFIG.APP_NAME)} on my own and keep it free for everyone. If you’re enjoying it, a small tip pays for the servers that keep it running. ${next}</p>
      <div class="qz-tipcard-btns">${tipLink('btn qz-tip-main', `${TIP_HEART}${escapeHtml(TIP.label)}`)}</div>
      <button type="button" class="tip-skip" id="tip-later">Maybe later</button>
      <p class="fine qz-tipbreak-left">${Number.isFinite(limit) ? `Up to ${limit} quizzes a day, in batches of ${batch}.` : ''}</p>
    </section>`);
  const card = $('#tip-break', app);
  $$('a[data-tip-place]', card).forEach((a) => a.addEventListener('click', () => {
    store.set(TIPPED_KEY, Date.now());
    done();
    countTip('tip_abroad_sent');
    // After the browser has opened the tip page in a new tab.
    setTimeout(() => {
      card.innerHTML = `<p class="qz-tipcard-thanks">${TIP_HEART}<span>Thank you for supporting ${escapeHtml(CONFIG.APP_NAME)}. Enjoy your next ${nextBatch}.</span></p>
        <button type="button" class="btn btn-primary btn-full" id="tip-go" style="margin-top:1rem">Carry on to ${nameHtml()}’s quiz</button>`;
      $('#tip-go', card).addEventListener('click', carryOn);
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
  return `<section class="tip-ask" id="tip-ask" aria-labelledby="tip-ask-title">
      <p class="tip-ask-title" id="tip-ask-title">Find someone you match with</p>
      <p class="tip-ask-text">Tip Compatible and we’ll show you more quizzes from people you’re likely to match with.</p>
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

const madeWith = () =>
  `<p class="fine made-with">Made with ${escapeHtml(CONFIG.APP_NAME)} &middot; <a class="link" href="/">Make your own</a></p>${tipLine()}`;

// ---------------------------------------------------------------- take another quiz
// End screens suggest up to 3 other live quizzes, people in the visitor's
// country first (explore_quizzes in supabase/explore.sql). Only quizzes whose
// creators switched on "Show my quiz to people near me" are ever suggested.
// Never in creator previews, and not once the visitor has used up today's quizzes.
// from=explore: opened from an end-of-quiz suggestion; from=browse: from the Explore page.
const fromParam = new URLSearchParams(location.search).get('from');
const fromExplore = fromParam === 'explore' || fromParam === 'browse';
// Daily totals of how often suggestions and Explore are used (supabase/browse.sql).
const sourceKind = fromParam === 'browse' ? 'browse' : fromParam === 'explore' ? 'suggest' : null;
const EXPLORE_URL = ['localhost', '127.0.0.1', ''].includes(location.hostname) ? '/explore.html' : '/explore';
const countExplore = (kind) => sb.rpc('count_explore', { p_kind: kind }).then(() => {}, () => {});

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
  ? `<section class="explore" id="explore" aria-labelledby="explore-title"${more ? ' data-more="1"' : ''} hidden></section>` : '');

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
async function fillExplore() {
  const box = $('#explore');
  if (!box) return;
  if (!explorePromise) {
    const args = { p_exclude: takenSlugs(), p_limit: 6 };
    if (age) args.p_age = age;
    if (gender) args.p_gender = gender;
    explorePromise = sb.rpc('explore_quizzes', args)
      .then(({ data, error }) => (error ? null : data), () => null);
  }
  const data = await explorePromise;
  const list = Array.isArray(data?.quizzes) ? data.quizzes : [];
  if (!box.isConnected) return;
  // The sent screen's tip card: promise 6 only when there are more than 3.
  const reward = $('#tip-reward', app);
  if (reward && list.length > 3) reward.hidden = false;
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
      const mins = Math.max(1, Math.round((n * 10) / 60));
      const title = q.headline || `Are you a match for ${q.display_name}?`;
      return `<a class="explore-card" href="${escapeHtml(exploreHref(q.slug))}">
        <span class="explore-name">${escapeHtml(title)}</span>
        <span class="explore-meta">${escapeHtml(q.display_name)} &middot; ${n} questions &middot; about ${mins} min${mixed && q.local ? ' &middot; <span class="explore-near">Near you</span>' : ''}</span>
      </a>`;
    }).join('')}</div>
    <p class="explore-all"><a class="link" href="${EXPLORE_URL}">See more quizzes</a></p>`;
  box.hidden = false;
}

// "Report this quiz" for people who arrived from a suggestion. After 3 reports
// from different people a quiz stops being suggested (report_quiz).
const REPORT_REASONS = [
  ['offensive', 'Hateful or offensive'],
  ['sexual', 'Sexual or explicit'],
  ['spam', 'Spam or a scam'],
  ['underage', 'Made by someone under 18'],
  ['other', 'Something else'],
];
const reportBlock = () => {
  if (!fromExplore || quiz?.preview) return '';
  if (store.get(`reported:${slug}`)) return '<p class="fine report-done">Thanks, you reported this quiz.</p>';
  return `<details class="report">
      <summary class="fine">Report this quiz</summary>
      <p class="fine">What&rsquo;s wrong with it?</p>
      <div class="report-reasons">${REPORT_REASONS.map(([k, label]) =>
        `<button type="button" class="btn btn-ghost btn-sm" data-report="${k}">${label}</button>`).join('')}</div>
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

function renderMessage(icon, title, text, { retry, cta, extra = '' } = {}) {
  render(`
    <div class="not-match-icon" aria-hidden="true">${icon}</div>
    <h2 class="result-title">${escapeHtml(title)}</h2>
    <p class="subtitle">${escapeHtml(text)}</p>
    ${retry ? '<button class="btn btn-primary btn-full" id="retry">Try again</button>' : ''}
    ${cta ? '<a class="btn btn-primary btn-full" href="/">Make your own quiz</a>' : ''}
    ${extra}
  `);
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
    renderMessage('\u{1F50D}', 'Quiz not found', 'This link looks incomplete. Check it and try again.', { cta: true });
    return;
  }
  // Back from paying for 5 more today (js/unlock.js): wait for the payment to be confirmed.
  const code = takeReturnCode();
  if (code) await confirmReturn(code, () => render(waitingHtml));
  const { data, error, cached } = await fetchQuiz();
  if (error) {
    renderMessage('⚠️', 'Something went wrong', 'We couldn’t load this quiz. Please try again in a moment.', { retry: load });
    return;
  }
  if (!data || !Array.isArray(data.questions) || data.questions.length === 0) {
    renderMessage('\u{1F50D}', 'Quiz not found', 'This quiz doesn’t exist or isn’t live yet.', { cta: true });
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
    renderMessage('\u{1F48C}', 'You’ve already matched', `You matched with ${quiz.display_name} and shared your details. Fingers crossed!`, { cta: true, extra: exploreSlot() });
    return;
  }
  if (taken === 'nomatch') {
    renderMessage('\u{1F319}', 'You’ve taken this one', `You’ve already taken ${quiz.display_name}’s quiz. Why not make your own and see who matches with you?`, { cta: true, extra: exploreSlot() });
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
    <span class="qz-avatar qz-avatar-lg" aria-hidden="true">${initialHtml()}</span>
    <p class="qz-welcome-owner">${nameHtml()}’s quiz</p>
    <h1>Your answers are still here</h1>
    <p class="subtitle">You finished ${nameHtml()}’s quiz before you topped up. See if you two match.</p>
    <button class="btn btn-primary btn-full" id="resume">See if we match</button>
    <button class="btn btn-ghost btn-full" id="restart" style="margin-top:0.6rem">Start again</button>
  `);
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
    renderMessage('⏳', 'Full for today', `${quiz?.display_name || 'This'}’s quiz has had all the answers it can take today. Come back tomorrow and try again.`, { cta: true, extra: exploreSlot() + tip + reportBlock() });
  } else {
    markUsedUp();
    // Topped up today: another top-up can be bought (up to 3 a day), with no tip ask.
    // Once every top-up for today is used too: the plain screen.
    const usedExtra = 'You’ve used today’s quizzes, including the extra ones.';
    const usedAll = `${usedExtra} Come back tomorrow to take more.`;
    const paid = toppedUpToday();
    renderMessage('⏳', 'That’s it for today', paid ? usedExtra : 'You’ve taken as many quizzes as you can today. Come back tomorrow to take more.', {
      cta: true, extra: `<div class="unlock" id="unlock" hidden></div><div id="limit-tip"${paid ? ' hidden' : ''}>${tip}</div>`,
    });
    // "Want to take more today?" (js/unlock.js), in place of the tip while it's offered.
    mountOffer($('#unlock'), {
      tip: $('#limit-tip'), slug, from: fromParam, beforeLeave: keepAnswers,
      onUnlocked: () => { if (!resumeAnswers()) renderWelcome(); },
      onToppedUp: () => { $('#app .subtitle').textContent = usedAll; $('#limit-tip').hidden = true; },
    });
  }
}

// ---------------------------------------------------------------- welcome + age
function renderWelcome() {
  const headline = quiz.headline ? escapeHtml(quiz.headline) : `Are you a match for ${nameHtml()}?`;
  const intro = quiz.intro
    ? escapeHtml(quiz.intro)
    : 'A quick, thoughtful quiz to see if you two are compatible. Answer honestly — there are no wrong answers, only real ones.';
  const count = quiz.questions.length;
  const mins = Math.max(1, Math.round((count * 10) / 60));
  render(`
    <span class="qz-avatar qz-avatar-lg" aria-hidden="true">${initialHtml()}</span>
    <p class="qz-welcome-owner">${nameHtml()}’s quiz</p>
    <h1>${headline}</h1>
    <p class="subtitle" style="white-space:pre-line">${intro}</p>
    <button class="btn btn-primary btn-full" id="start">Begin the quiz</button>
    ${known ? `<p class="fine qz-known" style="margin-top:1rem">Taking it as ${known.age}${quiz.ask_gender && known.gender ? `, ${known.gender === 'male' ? 'a man' : 'a woman'}` : ''} &middot; <a class="link" href="#" id="change-about">Change</a></p>` : ''}
    <p class="fine" style="margin-top:${known ? '0.5rem' : '1rem'}">${count} questions &middot; about ${mins} min &middot; 18+ only</p>
    <p class="fine" style="margin-top:0.5rem">By starting, you agree that your answers are used to check if you and ${nameHtml()} match. Some questions may be personal. <a class="link" href="/privacy.html" target="_blank" rel="noopener">Privacy notice</a></p>
    ${madeWith()}
    ${reportBlock()}
  `);
  // Age already given (Explore in this tab, or saved on the account): go
  // straight to the questions, unless this quiz needs a gender we don't have.
  $('#start').onclick = () => {
    if (known && (!quiz.ask_gender || known.gender)) {
      if (quiz.ask_gender) gender = known.gender;
      useAge(known.age);
    } else {
      if (known) age = known.age;
      renderAge();
    }
  };
  $('#change-about')?.addEventListener('click', (e) => {
    e.preventDefault();
    if (known) { age = known.age; if (quiz.ask_gender) gender = known.gender || gender; }
    known = null;
    renderAge();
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
    renderMessage('\u{1F319}', 'This quiz is for adults', 'You need to be 18 or older to take it.');
    return;
  }
  // Lets Explore show quizzes that fit them without asking again (this tab only).
  const tab = storage('session');
  tab.set('explore-me', { age: v, gender: gender || tab.get('explore-me')?.gender || null });
  if (v < quiz.min_age || v > quiz.max_age) {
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
    ${progress(0)}
    <p class="question-counter">First, a quick check</p>
    <h2 class="question-text">${quiz.ask_gender ? 'A bit about you' : 'How old are you?'}</h2>
    <form id="age-form" class="form-stack" novalidate>
      ${quiz.ask_gender ? '<label for="age" class="field-label">How old are you?</label>' : ''}
      <input id="age" class="input pill age-input" type="number" inputmode="numeric" min="1" max="120"
             placeholder="Age" aria-label="Your age" aria-describedby="age-err" value="${age ?? ''}" data-autofocus>
      <p id="age-err" class="error-text" hidden></p>
      ${quiz.ask_gender ? `
        <p class="field-label" id="gender-label">I&rsquo;m a</p>
        <div class="seg full" role="radiogroup" aria-labelledby="gender-label" aria-describedby="gender-err" id="gender">
          <button type="button" role="radio" data-gender="male" aria-checked="${gender === 'male'}" aria-pressed="${gender === 'male'}">Man</button>
          <button type="button" role="radio" data-gender="female" aria-checked="${gender === 'female'}" aria-pressed="${gender === 'female'}">Woman</button>
        </div>
        <p id="gender-err" class="error-text" hidden></p>` : ''}
      <button class="btn btn-primary btn-full" type="submit">Continue</button>
    </form>
  `);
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
  const compact = q.options.length === 2 && q.options.every((o) => o.length <= 14);

  const isLast = index === total - 1;

  // Tap an answer and the next question follows on its own. The last one waits
  // for "See if we match", because answers can only be sent once. All answers
  // look the same until one is picked, so the layout never nudges anyone.
  render(`
    <div class="qz-top">
      <button type="button" class="qz-back" id="back" aria-label="${index === 0 ? 'Back' : 'Previous question'}">${ICON_BACK}</button>
      ${ownerChip()}
      <span class="qz-count" aria-hidden="true">${index + 1} / ${total}</span>
    </div>
    ${progress(index / total)}
    <div class="qz-q">
      <p class="qz-tag">Question ${index + 1} of ${total}</p>
      <h2 class="qz-prompt" id="q-text">${escapeHtml(q.prompt)}</h2>
      <div class="qz-options${compact ? ' two' : ''}" role="group" aria-labelledby="q-text">${q.options.map((o, i) =>
        `<button type="button" class="qz-opt${chosen === i ? ' selected' : ''}" data-i="${i}" aria-pressed="${chosen === i}"><span>${escapeHtml(o)}</span>${ICON_CHECK.replace('<svg ', '<svg class="qz-opt-check" ')}</button>`).join('')}</div>
      ${isLast ? `<button type="button" class="btn btn-primary btn-full qz-next" id="next" ${chosen === undefined ? 'disabled' : ''}>See if we match</button>` : ''}
      <p class="qz-hint">${isLast ? 'Pick your answer, then see if you match.' : 'Tap an answer to move on.'}</p>
    </div>
  `);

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
    <div class="qz-checking" role="status">
      <svg viewBox="0 0 72 72" aria-hidden="true"><circle cx="36" cy="36" r="32" fill="none" stroke="rgba(253,246,240,0.15)" stroke-width="4"/><path class="qz-spin" d="M36 4a32 32 0 0 1 32 32" fill="none" stroke="#f0848d" stroke-width="4" stroke-linecap="round"/><path d="M36 46s-10-6.2-10-12.8a5.4 5.4 0 0 1 10-3 5.4 5.4 0 0 1 10 3C46 39.8 36 46 36 46z" fill="#fdf6f0"/></svg>
      <h2>Checking if you match…</h2>
    </div>`);

  const args = { p_slug: slug, p_age: age, p_answers: answers };
  if (gender) args.p_gender = gender;
  const { data, error } = await sb.rpc('submit_attempt', args);
  if (error || !data) {
    renderMessage('⚠️', 'Something went wrong', 'We couldn’t check your answers. Your answers are still here, so try again.', { retry: submitAnswers });
    return;
  }
  if (!data.ok) {
    if (data.error === 'quiz_daily_limit') {
      showDailyLimit('quiz');
    } else if (data.error === 'visitor_daily_limit') {
      showDailyLimit('visitor');
    } else if (data.error === 'rate_limited') {
      renderMessage('⏳', 'Take a breather', 'This quiz has been taken a few times from your network today. Try again tomorrow.');
    } else if (data.error === 'gender_required') {
      // The creator changed their settings while this person was taking it.
      quiz.ask_gender = true;
      renderAge();
    } else if (data.error === 'adults_only') {
      renderMessage('\u{1F319}', 'This quiz is for adults', 'You need to be 18 or older to take it.');
    } else if (data.error === 'not_found') {
      renderMessage('\u{1F50D}', 'Quiz not found', 'This quiz has been taken down or changed. Sorry about that.', { cta: true });
    } else {
      renderMessage('⚠️', 'Something went wrong', 'We couldn’t check your answers. Please try again.', { retry: submitAnswers });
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
    ? `${quiz.display_name} is looking for someone in a different age range this time. Wishing you the best on your search.`
    : 'Your answers didn’t line up closely enough this time. That says nothing bad about you — just that you two want different things.';
  render(`
    ${progress(1)}
    <div class="not-match-icon" aria-hidden="true">\u{1F319}</div>
    <h2 class="result-title">Not this time</h2>
    <p class="subtitle">${escapeHtml(text)}</p>
    ${previewReason ? `<p class="hint" style="margin:-1rem 0 1.5rem">Preview only: no match because ${PREVIEW_REASONS[previewReason] || 'of the answers'}. Visitors don\u2019t see this reason.</p>` : ''}
    ${quiz.preview
      ? '<button class="btn btn-primary btn-full" id="again">Try again</button>'
      : `${tipAskHtml()}
    ${exploreSlot({ more: true })}
    <a class="btn btn-secondary btn-full nomatch-make" href="/">Make your own quiz</a>
    <p class="fine" style="margin-top:1rem">Build yours in a couple of minutes and see who matches with you.</p>
    ${sponsor('quiz-no-match')}
    ${reportBlock()}`}
  `);
  wireTipAsk();
  afterRender();
  if (isDemo) {
    app.querySelector('.screen-enter').insertAdjacentHTML('beforeend',
      '<button class="btn btn-ghost btn-sm" id="demo-again" style="margin-top:1rem">Demo: take it again</button>');
    $('#demo-again').onclick = () => { Object.keys(answers).forEach((k) => delete answers[k]); renderWelcome(); };
  }
  if (quiz.preview) $('#again').onclick = () => { Object.keys(answers).forEach((k) => delete answers[k]); renderWelcome(); };
}

// ---------------------------------------------------------------- match + contact
function renderMatch(pending, { resumed = false } = {}) {
  const offered = pending.methods && pending.methods.length ? pending.methods : quiz.contact_methods;
  const methods = METHOD_ORDER.filter((m) => offered.includes(m));
  let method = methods[0];
  const n = nameHtml();
  const score = Math.max(0, Math.min(100, Math.round(Number(pending.score) || 0)));
  const ringLen = 2 * Math.PI * 78;
  const arc = ((score / 100) * ringLen).toFixed(1);

  render(`
    <section class="qz-match-top">
      <div class="qz-ring">
        <svg viewBox="0 0 178 178" aria-hidden="true">
          <defs><linearGradient id="qz-ring-g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#f6c9a0"/><stop offset="1" stop-color="#f0848d"/></linearGradient></defs>
          <circle cx="89" cy="89" r="78" fill="none" stroke="rgba(253,246,240,0.12)" stroke-width="12"/>
          <circle class="qz-ring-arc" cx="89" cy="89" r="78" fill="none" stroke="url(#qz-ring-g)" stroke-width="12" stroke-linecap="round"
                  stroke-dasharray="${arc} ${ringLen.toFixed(1)}" style="--qz-ring-len:${arc}" transform="rotate(-90 89 89)"/>
        </svg>
        <div class="qz-ring-in"><span class="qz-ring-num">${score}%</span><span class="qz-ring-label">Compatible</span></div>
      </div>
      <h2 class="result-title">It’s a match</h2>
      <p class="subtitle">You and ${n} line up on what matters most.</p>
      ${pending.preview ? '' : `<button type="button" class="qz-share" id="share">${ICON_SHARE}Share my score</button>`}
    </section>
    ${pending.common.length ? `
      <section class="qz-lineup" aria-labelledby="lineup-title">
        <p class="qz-lineup-title" id="lineup-title">Where you line up</p>
        <ul>${pending.common.map((c) => `<li>${ICON_CHECK}<span>${escapeHtml(c)}</span></li>`).join('')}</ul>
      </section>` : ''}

    <section class="qz-form-card" aria-labelledby="form-title">
    <h2 id="form-title">Leave your details for ${n}</h2>
    <p>Only ${n} sees them. If it feels right, they’ll reach out.</p>
    <form id="contact" class="form-stack" novalidate>
      <div class="field">
        <label for="c-name">Your first name</label>
        <input id="c-name" class="input" maxlength="60" autocomplete="given-name" aria-describedby="e-name">
        <p id="e-name" class="error-text" hidden></p>
      </div>

      ${methods.length > 1 ? `
      <div class="field">
        <span class="label" id="m-label">How should ${n} reach you?</span>
        <div class="seg full${methods.length > 2 ? ' grid2' : ''}" role="group" aria-labelledby="m-label">
          ${methods.map((m) => `<button type="button" data-m="${m}" aria-pressed="${m === method}">${CONTACT_METHODS[m].label}</button>`).join('')}
        </div>
      </div>` : ''}

      <div class="field" id="f-handle" ${!isHandleMethod(method) ? 'hidden' : ''}>
        <label for="c-handle" id="c-handle-label">${isHandleMethod(method) ? CONTACT_METHODS[method].field : 'Handle'}</label>
        <div class="handle-input" id="c-handle-wrap">
          <span aria-hidden="true">@</span>
          <input id="c-handle" class="input" autocapitalize="off" autocorrect="off" spellcheck="false" maxlength="120"
                 placeholder="yourhandle" aria-describedby="e-handle c-handle-hint">
        </div>
        <p class="hint" id="c-handle-hint">${method === 'snapchat' ? 'Your username or your Snapchat link.' : `Your handle or a link to your profile. ${n} will be able to see your public profile.`}</p>
        <p id="e-handle" class="error-text" hidden></p>
      </div>

      <div class="field" id="f-wa" ${method !== 'whatsapp' ? 'hidden' : ''}>
        <label for="c-phone">WhatsApp number</label>
        <div class="row">
          <select id="c-dial" class="select dial" aria-label="Country code">
            ${DIAL_CODES.map((d) => `<option value="${d.code}">${escapeHtml(d.label)}</option>`).join('')}
          </select>
          <input id="c-phone" class="input" type="tel" inputmode="tel" autocomplete="tel-national" placeholder="801 234 5678" aria-describedby="e-phone">
        </div>
        <p id="e-phone" class="error-text" hidden></p>
      </div>

      <div class="field" id="f-em" ${method !== 'email' ? 'hidden' : ''}>
        <label for="c-email">Email</label>
        <input id="c-email" class="input" type="email" autocomplete="email" placeholder="you@example.com" aria-describedby="e-email">
        <p id="e-email" class="error-text" hidden></p>
      </div>

      <div class="field">
        <label for="c-note">A note for ${n} <span class="hint">(optional)</span></label>
        <textarea id="c-note" class="textarea" maxlength="500" placeholder="Say hi, or share something about you…"></textarea>
      </div>

      <div class="qz-safety" role="note" aria-labelledby="safety-title">
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3l7 3v5c0 4.4-3 8.3-7 9.5C8 19.3 5 15.4 5 11V6z"/><path d="M12 8v4.5M12 15.8v.2"/></svg>
        <div>
          <p class="qz-safety-title" id="safety-title">Before you share</p>
          <p>${escapeHtml(CONFIG.APP_NAME)} only helps you and ${n} find each other. Anything that happens after this, like chats, calls or meeting up, happens outside ${escapeHtml(CONFIG.APP_NAME)}, and ${escapeHtml(CONFIG.APP_NAME)} isn’t responsible for it. Only share your details if you’re sure, and take care when getting to know someone new.</p>
        </div>
      </div>

      <div class="field">
        <label class="check"><input type="checkbox" id="c-consent" aria-describedby="e-consent">
          <span>I agree to share my name, contact details and quiz answers with ${n} so they can reach me, and I understand that what happens after that is between us, not ${escapeHtml(CONFIG.APP_NAME)}.
          <a class="link" href="/privacy.html" target="_blank" rel="noopener">Privacy notice</a></span></label>
        <p id="e-consent" class="error-text" hidden></p>
      </div>

      <p id="e-form" class="error-text" role="alert" hidden></p>
      <button class="btn btn-primary btn-full" type="submit" id="c-submit">Send to ${n}</button>
    </form>
    </section>
  `);

  $('#c-dial').value = guessDialCode();
  if (!resumed) celebrate();
  const shareBtn = $('#share');
  if (shareBtn) {
    prepareShareImage(score);
    shareBtn.onclick = () => shareScore(score, shareBtn);
  }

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
    btn.textContent = 'Sending…';

    const { data, error } = await sb.rpc('submit_contact', {
      p_token: pending.token, p_name: name, p_method: method, p_value: value, p_note: note || null, p_consent: true,
    });

    btn.disabled = false;
    btn.textContent = `Send to ${quiz.display_name}`;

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
        renderMessage('⏳', 'This match timed out', 'For safety, matches have to be claimed within two hours. Please take the quiz again.', {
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
  render(`
    <div class="qz-sent-icon" aria-hidden="true">${ICON_CHECK}</div>
    <h2 class="result-title">Sent to ${nameHtml()}</h2>
    <p class="subtitle">${nameHtml()} has your details now. If it feels right, they’ll reach out on ${CONTACT_METHODS[method]?.via || 'the details you left'}.${method === 'snapchat' ? ' Keep an eye on your friend requests too.' : isHandleMethod(method) ? ' Keep an eye on your message requests too.' : ''} Good luck!</p>
    ${tipCard()}
    ${exploreSlot({ more: true })}
    ${isDemo
      ? '<a class="btn btn-primary btn-full" href="/dashboard.html" style="margin-top:1.5rem">Demo: see this match in the dashboard</a>'
      : '<a class="btn btn-secondary btn-full" href="/" style="margin-top:1.5rem">Make your own quiz</a>'}
    ${sponsor('quiz-sent')}
    ${reportBlock()}
  `);
  wireTipCard();
  afterRender();
}

// ---------------------------------------------------------------- share card
// "Share my score" makes a story-sized picture (1080 x 1920) and opens the
// phone's share sheet, or saves the picture where sharing files isn't possible.
// It never names the quiz owner. Everything sits between y 250 and 1670, clear of
// the story bars Instagram and WhatsApp draw on top. The picture is drawn as soon as the match
// shows, because some phones only allow sharing straight after the tap.
let sharePic = null; // { score, promise }

function prepareShareImage(score) {
  if (sharePic?.score === score) return sharePic.promise;
  const promise = drawShareImage(score).catch(() => null);
  sharePic = { score, promise };
  return promise;
}

function wrapLines(ctx, text, maxWidth) {
  const words = text.split(' ');
  const lines = [];
  let line = '';
  words.forEach((w) => {
    const test = line ? `${line} ${w}` : w;
    if (ctx.measureText(test).width > maxWidth && line) { lines.push(line); line = w; } else line = test;
  });
  if (line) lines.push(line);
  return lines;
}

async function drawShareImage(score) {
  const W = 1080;
  const H = 1920;
  const c = document.createElement('canvas');
  c.width = W;
  c.height = H;
  const x = c.getContext('2d');
  try {
    await Promise.race([
      Promise.all([
        document.fonts.load('700 200px "Playfair Display"'),
        document.fonts.load('600 44px Inter'),
        document.fonts.load('700 64px Inter'),
      ]),
      new Promise((r) => { setTimeout(r, 2500); }),
    ]);
  } catch { /* draw with fallback fonts */ }
  const serif = '"Playfair Display", Georgia, serif';
  const sans = 'Inter, system-ui, sans-serif';

  // Background and two soft glows
  const bg = x.createLinearGradient(0, 0, W * 0.4, H);
  bg.addColorStop(0, '#5c1f2a');
  bg.addColorStop(0.55, '#2a0f16');
  bg.addColorStop(1, '#1a0a0e');
  x.fillStyle = bg;
  x.fillRect(0, 0, W, H);
  const glow = (cx, cy, r, rgb, a) => {
    const g = x.createRadialGradient(cx, cy, 0, cx, cy, r);
    g.addColorStop(0, `rgba(${rgb},${a})`);
    g.addColorStop(1, `rgba(${rgb},0)`);
    x.fillStyle = g;
    x.fillRect(0, 0, W, H);
  };
  glow(W - 60, 120, 620, '240,132,141', 0.38);
  glow(80, H - 160, 560, '212,165,116', 0.3);

  x.textAlign = 'center';
  x.textBaseline = 'alphabetic';

  // Logo: ring with a heart, and the name
  const name = CONFIG.APP_NAME;
  x.font = `700 58px ${serif}`;
  const nameW = x.measureText(name).width;
  const lx = W / 2 - (nameW + 84) / 2 + 30;
  const ly = 290;
  x.lineWidth = 6;
  x.strokeStyle = '#e8929a';
  x.beginPath(); x.arc(lx, ly, 30, 0, Math.PI * 2); x.stroke();
  x.fillStyle = '#fdf6f0';
  x.beginPath();
  x.moveTo(lx, ly + 15);
  x.bezierCurveTo(lx - 22, ly + 2, lx - 20, ly - 18, lx - 8, ly - 17);
  x.bezierCurveTo(lx - 3, ly - 16, lx, ly - 11, lx, ly - 8);
  x.bezierCurveTo(lx, ly - 11, lx + 3, ly - 16, lx + 8, ly - 17);
  x.bezierCurveTo(lx + 20, ly - 18, lx + 22, ly + 2, lx, ly + 15);
  x.fill();
  x.textAlign = 'left';
  x.fillText(name, lx + 54, ly + 20);
  x.textAlign = 'center';

  // "I just matched"
  x.fillStyle = '#f1cfa6';
  x.font = `600 44px ${sans}`;
  if ('letterSpacing' in x) x.letterSpacing = '7px';
  x.fillText('I JUST MATCHED', W / 2, 420);
  if ('letterSpacing' in x) x.letterSpacing = '0px';

  // Score ring
  const cx = W / 2;
  const cy = 700;
  const r = 230;
  x.lineCap = 'round';
  x.lineWidth = 32;
  x.strokeStyle = 'rgba(253,246,240,0.12)';
  x.beginPath(); x.arc(cx, cy, r, 0, Math.PI * 2); x.stroke();
  const ring = x.createLinearGradient(cx - r, cy - r, cx + r, cy + r);
  ring.addColorStop(0, '#f6c9a0');
  ring.addColorStop(1, '#f0848d');
  x.strokeStyle = ring;
  x.beginPath(); x.arc(cx, cy, r, -Math.PI / 2, -Math.PI / 2 + (Math.PI * 2 * score) / 100); x.stroke();
  x.fillStyle = '#fdf6f0';
  x.font = `700 ${score >= 100 ? 136 : 168}px ${serif}`;
  x.textBaseline = 'middle';
  x.fillText(`${score}%`, cx, cy + 8);
  x.textBaseline = 'alphabetic';

  // "on someone's Compatible quiz"
  x.font = `700 76px ${serif}`;
  wrapLines(x, `on someone’s ${name} quiz`, 700).forEach((l, i) => x.fillText(l, W / 2, 1080 + i * 92));
  x.fillStyle = 'rgba(253,246,240,0.82)';
  x.font = `400 42px ${sans}`;
  wrapLines(x, 'Think we’d match? Make your own quiz and find out who you line up with.', 860)
    .forEach((l, i) => x.fillText(l, W / 2, 1290 + i * 58));

  // Bottom card: where to make one
  const bx = 90;
  const by = 1460;
  const bw = W - 180;
  const bh = 190;
  x.fillStyle = '#fdf6f0';
  x.beginPath();
  if (x.roundRect) x.roundRect(bx, by, bw, bh, 48); else x.rect(bx, by, bw, bh);
  x.fill();
  x.fillStyle = '#8a4a52';
  x.font = `600 42px ${sans}`;
  x.fillText('Make yours, free', W / 2, by + 74);
  x.fillStyle = '#2d1118';
  x.font = `700 66px ${sans}`;
  x.fillText('compatiblequiz.com', W / 2, by + 148);

  return new Promise((resolve, reject) => {
    c.toBlob((blob) => (blob ? resolve(blob) : reject(new Error('no image'))), 'image/png');
  });
}

async function shareScore(score, btn) {
  if (btn.disabled) return;
  const text = `I matched ${score}% on a ${CONFIG.APP_NAME} quiz. Make yours at compatiblequiz.com`;
  const done = sharePic?.score === score ? sharePic.promise : prepareShareImage(score);
  const blob = await done;
  if (!blob) { toast('Couldn’t make the picture. Try again.', 'error'); sharePic = null; return; }
  const file = new File([blob], `compatible-${score}.png`, { type: 'image/png' });
  try {
    if (navigator.canShare?.({ files: [file] })) {
      await navigator.share({ files: [file], text });
      return;
    }
  } catch (e) {
    if (e?.name === 'AbortError') return; // they closed the share sheet
  }
  // No file sharing here (most computers): save the picture instead.
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = file.name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
  toast('Picture saved. Post it to your story!');
}

function celebrate() {
  if (typeof window.confetti !== 'function') return;
  if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  const end = Date.now() + 2500;
  const colors = ['#c4616c', '#e8929a', '#ff6b7a', '#d4a574', '#fdf6f0'];
  (function frame() {
    window.confetti({ particleCount: 3, angle: 60, spread: 55, origin: { x: 0, y: 0.7 }, colors });
    window.confetti({ particleCount: 3, angle: 120, spread: 55, origin: { x: 1, y: 0.7 }, colors });
    if (Date.now() < end) requestAnimationFrame(frame);
  }());
}

load();
