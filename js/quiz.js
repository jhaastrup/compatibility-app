import {
  sb, CONFIG, escapeHtml, $, $$, storage, DIAL_CODES, guessDialCode, toE164, setupBanner, isDemo, TIP_URL, TIP_URL_USD, sponsorCard,
  quizLink,
  CONTACT_METHODS, METHOD_ORDER, isHandleMethod, normalizeHandle, isValidHandle,
} from './lib.js';

const app = $('#app');
const store = storage();
const slug = readSlug();

let quiz = null;
let age = null;
let gender = null; // only asked when the creator chose Men or Women; never saved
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
  `<div class="progress-container" aria-hidden="true"><div class="progress-bar" style="width:${Math.round(fraction * 100)}%"></div></div>`;

const nameHtml = () => escapeHtml(quiz?.display_name || 'them');

// Tip links: "Tip in ₦" (Bachs) and "Tip in $" (Selar), each shown only when its link is set
// in config.js, and never in creator previews.
const TIPS = [['₦', TIP_URL], ['$', TIP_URL_USD]].filter(([, url]) => url);
const showTips = () => TIPS.length > 0 && !quiz?.preview;
const tipLink = (cls, label, url) =>
  `<a class="${cls}" href="${escapeHtml(url)}" target="_blank" rel="noopener">${label}</a>`;

// Sponsor card on end screens (never in creator previews).
const sponsor = (spot) => (quiz?.preview ? '' : sponsorCard(spot));

// Small links under the welcome screen.
const tipLine = () => (showTips()
  ? `<p class="fine tip-line">Keep us running with a tip: ${TIPS.map(([cur, url]) => tipLink('link', `Tip in ${cur}`, url)).join(' &middot; ')}</p>`
  : '');

const TIP_HEART = '<svg class="tip-heart" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 21s-7.2-4.5-9.6-9.1A5.6 5.6 0 0 1 12 5.9a5.6 5.6 0 0 1 9.6 6c-2.4 4.6-9.6 9.1-9.6 9.1z" fill="currentColor"/></svg>';
// The bigger version for end screens: one line on why, then the buttons.
const tipBlock = (why = 'Compatible is free. Tips help us keep it running and raise the daily limits.') => (showTips()
  ? `<p class="fine tip-why">${why}</p>
    <div class="tip-pair">${TIPS.map(([cur, url]) => tipLink('btn btn-tip', `${TIP_HEART}Tip in ${cur}`, url)).join('')}</div>`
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
const tipButtons = () => `<div class="tip-pair">${TIPS.map(([cur, url]) => tipLink('btn btn-tip-strong', `${TIP_HEART}Tip in ${cur}`, url)).join('')}</div>`;
const tipThanks = () => `<p class="fine tip-thanks">${TIP_HEART}<span>Thanks for supporting Compatible.</span></p>`;

// After a match is sent: "Enjoying Compatible?" and the tip buttons, every
// time (someone who tipped before can still tip again).
const tipCard = () => {
  if (!showTips()) return '';
  return `<section class="tip-card" aria-labelledby="tip-card-title">
      <p class="tip-card-title" id="tip-card-title">Enjoying Compatible?</p>
      <p class="tip-card-text">Tip us to help keep the servers running and Compatible free for everyone.</p>
      ${tipButtons()}
    </section>`;
};
function wireTipCard() {
  $$('.tip-card a', app).forEach((a) => a.addEventListener('click', () => {
    store.set(TIPPED_KEY, Date.now());
    countTip('tip_sent');
  }));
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
  store.set('quizzes-today', { day: todayUtc(), n });
}

async function load() {
  setupBanner();
  if (!slug) {
    renderMessage('\u{1F50D}', 'Quiz not found', 'This link looks incomplete. Check it and try again.', { cta: true });
    return;
  }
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
  renderWelcome();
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
    renderMessage('⏳', 'That’s it for today', 'You’ve taken as many quizzes as you can today. Come back tomorrow to take more.', { cta: true, extra: tip });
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
    <img class="logo-hero" src="/img/logo-mark.svg" width="76" height="76" alt="">
    <h1>${headline}</h1>
    <p class="subtitle" style="white-space:pre-line">${intro}</p>
    <button class="btn btn-primary btn-full" id="start">Begin the quiz</button>
    <p class="fine" style="margin-top:1rem">${count} questions &middot; about ${mins} min &middot; 18+ only</p>
    <p class="fine" style="margin-top:0.5rem">By starting, you agree that your answers are used to check if you and ${nameHtml()} match. Some questions may be personal. <a class="link" href="/privacy.html" target="_blank" rel="noopener">Privacy notice</a></p>
    ${madeWith()}
    ${reportBlock()}
  `);
  $('#start').onclick = renderAge;
  wireReport();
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
    if (v < 18) {
      renderMessage('\u{1F319}', 'This quiz is for adults', 'You need to be 18 or older to take it.');
      return;
    }
    if (quiz.ask_gender && !gender) {
      const gErr = $('#gender-err');
      gErr.textContent = 'Choose one to continue.';
      gErr.hidden = false;
      $('[data-gender]', app).focus();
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
  };
}

// ---------------------------------------------------------------- questions
function renderQuestion() {
  const q = quiz.questions[index];
  const total = quiz.questions.length;
  const chosen = answers[q.id];
  const compact = q.options.length === 2 && q.options.every((o) => o.length <= 14);

  const isLast = index === total - 1;

  // Tap an answer to select it, then Next. Both answers look the same until
  // one is picked, so the layout never nudges people towards an answer.
  render(`
    ${progress(index / total)}
    <p class="question-counter">Question ${index + 1} of ${total}</p>
    <h2 class="question-text" id="q-text">${escapeHtml(q.prompt)}</h2>
    <div class="option-list${compact ? ' two' : ''}" role="group" aria-labelledby="q-text">${q.options.map((o, i) =>
      `<button type="button" class="option-btn${chosen === i ? ' selected' : ''}" data-i="${i}" aria-pressed="${chosen === i}">${escapeHtml(o)}</button>`).join('')}</div>
    <div class="q-nav">
      <button type="button" class="btn btn-ghost btn-sm" id="back">← Back</button>
      <button type="button" class="btn btn-primary" id="next" ${chosen === undefined ? 'disabled' : ''}>${isLast ? 'See if we match' : 'Next →'}</button>
    </div>
  `);

  const next = $('#next');
  $$('[data-i]', app).forEach((btn) => {
    btn.addEventListener('click', () => {
      answers[q.id] = Number(btn.dataset.i);
      $$('[data-i]', app).forEach((b) => {
        const on = b === btn;
        b.classList.toggle('selected', on);
        b.setAttribute('aria-pressed', String(on));
      });
      next.disabled = false;
    });
  });
  next.onclick = () => {
    if (answers[q.id] === undefined) return;
    next.disabled = true;
    if (isLast) submitAnswers();
    else { index += 1; renderQuestion(); }
  };
  $('#back').onclick = () => {
    if (index === 0) renderAge();
    else { index -= 1; renderQuestion(); }
  };
}

// ---------------------------------------------------------------- scoring
async function submitAnswers() {
  render(`
    <div style="padding:2rem 0">
      <div class="spinner" role="status" aria-label="Checking"></div>
      <p class="subtitle" style="margin:0">Checking your compatibility…</p>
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
      if (quiz?.visitor_limit != null) countTakenToday(quiz.visitor_limit);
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

  render(`
    ${progress(1)}
    <h2 class="result-title"><span class="match-emoji" aria-hidden="true">✨</span> It’s a match! <span class="match-emoji" aria-hidden="true">✨</span></h2>
    <div class="score-display">${Number(pending.score)}%</div>
    ${pending.common.length ? `
      <p class="eyebrow" style="margin-bottom:0.75rem">Where you two line up</p>
      <ul class="common-list">${pending.common.map((c) => `<li>${escapeHtml(c)}</li>`).join('')}</ul>` : ''}
    <p class="subtitle">Leave your details and ${n} can reach out to you.</p>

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
        <p class="hint" id="c-handle-hint">Your handle or a link to your profile. ${n} will be able to see your public profile.</p>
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

      <div class="field">
        <label class="check"><input type="checkbox" id="c-consent" aria-describedby="e-consent">
          <span>I agree to share my name, contact details and quiz answers with ${n} so they can reach me.
          <a class="link" href="/privacy.html" target="_blank" rel="noopener">Privacy notice</a></span></label>
        <p id="e-consent" class="error-text" hidden></p>
      </div>

      <p id="e-form" class="error-text" role="alert" hidden></p>
      <button class="btn btn-primary btn-full" type="submit" id="c-submit">Send to ${n}</button>
    </form>
  `);

  $('#c-dial').value = guessDialCode();
  if (!resumed) celebrate();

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
        showErr('e-handle', method === 'instagram'
          ? 'That doesn\u2019t look like an Instagram handle. Use letters, numbers, dots or underscores.'
          : 'That doesn\u2019t look like an X handle. Use up to 15 letters, numbers or underscores.');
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
    <div class="heart-icon" aria-hidden="true">\u{1F48C}</div>
    <h2 class="result-title">Sent!</h2>
    <p class="subtitle">${nameHtml()} has your details now. If it feels right, they’ll reach out on ${CONTACT_METHODS[method]?.via || 'the details you left'}.${isHandleMethod(method) ? ' Keep an eye on your message requests too.' : ''} Good luck!</p>
    ${tipCard()}
    ${isDemo
      ? '<a class="btn btn-primary btn-full" href="/dashboard.html">Demo: see this match in the dashboard</a>'
      : '<a class="btn btn-secondary btn-full" href="/">Make your own quiz</a>'}
    ${exploreSlot()}
    ${sponsor('quiz-sent')}
    ${reportBlock()}
  `);
  wireTipCard();
  afterRender();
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
