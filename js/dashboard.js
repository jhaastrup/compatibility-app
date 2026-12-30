import {
  sb, $, $$, escapeHtml, quizLink, waChatLink, waShareLink, xShareLink, copyText, toast, timeAgo,
  requireSession, setupBanner, CONTACT_METHODS, isHandleMethod, profileLink, ADULT_KEY,
  aboutFromUser, saveAboutToAccount, GENDER_LETTER, currentUser, SAFETY_READY, DELETE_READY,
  inNigeria, stateFromUser, saveStateToAccount, stateOptions, stateName, clockTime,
} from './lib.js';
import { bandFor, vennSvg } from './score-card.js';
import { setupPush, forgetThisDevice } from './push.js';
import { isInstalled } from './install.js';

setupBanner();

// On phones the install card sits right under the header, where people see it, and in the
// installed app so does the notifications card while notifications are off. On wide
// screens, and once notifications are on, they stay in the grid lower down.
// Once someone has a match, notifications matter most, so while they're off (or need the
// app installed, on an iPhone) the card asks for them: on a phone right after the matches,
// on a wide screen first thing below them. The install card then waits lower down.
const phoneWidth = window.matchMedia('(max-width: 899.98px)');
let pushOff = false;
let pushState = null;
let pushAsked = false;    // counted once a visit
const pushAsks = () => matches.length > 0 && (pushState === 'off' || pushState === 'needs-install');
function placePrompts() {
  const head = $('#head'); const install = $('.d-install'); const push = $('#push-card'); const about = $('#about-card');
  if (!head || !install || !push || !about) return;
  const ask = pushAsks();
  push.classList.toggle('d-push--ask', ask);
  push.classList.toggle('tl-tile--coral', ask);
  push.classList.toggle('tl-tile--cream', !ask);
  $('#push-title').textContent = ask ? 'Know the moment someone matches' : 'Notifications';
  // An iPhone in the browser: the ask already explains installing, so not twice.
  $('#app').classList.toggle('d-ask-install', ask && pushState === 'needs-install');
  if (ask) {
    if (phoneWidth.matches) $('#matches-section').after(push); else $('.d-grid').prepend(push);
    about.before(install);
    if (!pushAsked) { pushAsked = true; tally('push_ask_shown'); }
  } else if (phoneWidth.matches) {
    head.after(install);
    if (isInstalled() && pushOff) install.after(push); else about.before(push);
  } else {
    about.before(push);
    about.before(install);
  }
}
// What the ask says, with their matches in it.
function pushTexts() {
  if (!pushAsks()) return null;
  const n = matches.length;
  const have = `You have ${n} match${n === 1 ? '' : 'es'}.`;
  return {
    off: [`${have} Turn on notifications to hear the moment someone new matches, so nobody waits on you.`, 'Turn on notifications'],
    'needs-install': [`${have} On iPhone, notifications work in the app: add Compatible to your home screen, open it from there and turn them on.`, 'How to add it'],
  };
}
const tally = (kind) => sb.rpc('count_explore', { p_kind: kind }).then(() => {}, () => {});
phoneWidth.addEventListener?.('change', placePrompts);

let quizzes = [];
let stats = {};
let matches = [];
let questionsByQuiz = {};
let statusFilter = 'new';
let quizFilter = 'all';
let openId = null;      // the match being looked at
let showAll = false;    // the list starts short, so their quizzes stay close
let answersOpen = false;
let reporting = null;   // the match being reported: { id, sent }
const FIRST = 5;
const ARROW = '<span class="tl-arrow" aria-hidden="true"><svg viewBox="0 0 24 24"><path d="M5 12h14M13 6l6 6-6 6"/></svg></span>';
// On a computer a match opens beside the list; on a phone it gets its own screen.
const wide = window.matchMedia('(min-width: 900px)');

const session = await requireSession();
if (session) start();

// ---------------------------------------------------------------- screens
// home, match (phones only), about, and leave (deleting the account). The browser's Back button moves between them.
let homeScroll = 0;
let gone = false;       // the account was just deleted
function showView(view) {
  const app = $('#app');
  if (app.dataset.view === 'home') homeScroll = window.scrollY;
  app.dataset.view = view;
  $('#home').hidden = view === 'about' || view === 'leave';
  $('#about').hidden = view !== 'about';
  $('#leave').hidden = view !== 'leave';
  window.scrollTo({ top: view === 'home' ? homeScroll : 0 });
}
function openView(view) {
  history.pushState({ view }, '');
  showView(view);
  $({ about: '#about-title', leave: '#leave-title' }[view] || '#match-title')?.focus({ preventScroll: true });
}
function goHome() {
  if (history.state?.view) history.back(); else showView('home');
}

// Google sign-ins can't carry the 18+ confirmation, so the sign-in page
// keeps it in this browser and we save it to the account here.
function saveAdultConfirmation() {
  let pending = null;
  try { pending = localStorage.getItem(ADULT_KEY); } catch { return; }
  if (!pending) return;
  if (session.user.user_metadata?.adult_confirmed_at) {
    try { localStorage.removeItem(ADULT_KEY); } catch { /* ignore */ }
    return;
  }
  sb.auth.updateUser({ data: { adult_confirmed_at: pending } }).then(({ error }) => {
    if (!error) { try { localStorage.removeItem(ADULT_KEY); } catch { /* ignore */ } }
  });
}

function start() {
  saveAdultConfirmation();
  setupGift();
  setupAbout();
  placePrompts();
  // notifications about new matches (js/push.js)
  setupPush($('#push-card'), {
    texts: pushTexts,
    onState: (now) => {
      if (now === 'on' && pushAsks()) tally('push_ask_on'); // turned on from the ask
      pushState = now;
      pushOff = now === 'off';
      placePrompts();
    },
  });
  // Country only, for the owner's "Where people are from" stats.
  sb.rpc('record_country').then(() => {}, () => {});
  $('#who').textContent = session.user.email || '';
  history.replaceState(null, '');
  window.addEventListener('popstate', (e) => {
    if (gone) { location.replace('/'); return; }
    const from = $('#app').dataset.view;
    const view = e.state?.view === 'match' && !openId ? 'home' : e.state?.view || 'home';
    showView(view);
    if (from === 'leave' && view === 'about') $('#open-leave').focus({ preventScroll: true });
    if (view !== 'home') return;
    const back = from === 'about' ? $('#open-about') : $(`#matches [data-open="${openId}"]`);
    back?.focus({ preventScroll: true });
  });
  $('#open-about').addEventListener('click', () => openView('about'));
  $('#about-edit').addEventListener('click', () => openView('about'));
  $('#about-back').addEventListener('click', goHome);
  wide.addEventListener('change', () => { if (quizzes.length) renderMatches(); });
  $('#signout').addEventListener('click', async () => {
    await forgetThisDevice().catch(() => {}); // this phone stops getting this account's notifications
    await sb.auth.signOut();
    location.href = '/';
  });
  $('#leave-row').hidden = !DELETE_READY;
  $('#open-leave').addEventListener('click', () => { renderLeave(); openView('leave'); });
  $('#quiz-filter').addEventListener('change', (e) => { quizFilter = e.target.value; freshList(); });
  loadAll();
  // Only the site owner sees the link to the owner dashboard.
  sb.rpc('is_admin').then(({ data }) => { if (data === true) $('#admin-link').hidden = false; });
}

// ---------------------------------------------------------------- delete my account
function renderLeave() {
  const n = matches.length;
  const live = quizzes.some((q) => q.is_published);
  const many = quizzes.length > 1;
  const goes = [
    many ? `Your ${quizzes.length} quizzes, and their links stop working` : quizzes.length ? 'Your quiz, and its link stops working' : '',
    n ? `Your ${n === 1 ? 'match' : `${n} matches`} and how to reach ${n === 1 ? 'them' : 'them all'}` : '',
    quizzes.length ? 'Every answer people gave you' : '',
    'Your sign-in, and any extra quizzes you have left',
  ].filter(Boolean);
  $('#leave').innerHTML = `<div class="d-first">
      <section class="tl-tile tl-tile--coral">
        <div class="q-top"><button type="button" class="tl-disc" id="leave-back" aria-label="Back to About you"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M19 12H5M11 18l-6-6 6-6"/></svg></button><span class="d-back">About you</span></div>
        <div class="d-title"><h1 id="leave-title" tabindex="-1">Delete your account</h1><p>This is for good. We can’t bring anything back.</p></div>
      </section>
      <div class="d-side">
        <section class="tl-tile tl-tile--cream">
          <form class="tl-form" id="leave-form" novalidate>
            <div class="d-goes"><h2>What will be deleted</h2><ul>${goes.map((g) => `<li>${g}</li>`).join('')}</ul></div>
            <div class="tl-field">
              <label for="leave-word">Type <b>delete</b> to confirm</label>
              <input id="leave-word" class="input" autocomplete="off" autocapitalize="off" spellcheck="false" aria-describedby="leave-err">
              <p id="leave-err" class="error-text" role="alert" hidden></p>
            </div>
            <div>
              <button type="submit" class="tl-btn"><span>Delete my account</span>${ARROW}</button>
              <button type="button" class="tl-text-btn" id="leave-keep">Keep my account</button>
            </div>
          </form>
        </section>
        ${live ? `<section class="d-ground"><h3>Just need a break?</h3>
          <p>You can switch your ${many ? 'quizzes' : 'quiz'} off instead. Your matches stay, and you can turn ${many ? 'them' : 'it'} back on later.</p>
          <button type="button" class="tl-pill" id="leave-pause">Switch my ${many ? 'quizzes' : 'quiz'} off</button></section>` : ''}
      </div>
    </div>`;
  const back = () => history.back();
  $('#leave-back').onclick = back;
  $('#leave-keep').onclick = back;
  const err = $('#leave-err');
  const say = (text) => { err.textContent = text; err.hidden = false; };
  $('#leave-form').onsubmit = async (e) => {
    e.preventDefault();
    err.hidden = true;
    if ($('#leave-word').value.trim().toLowerCase() !== 'delete') {
      say('Type the word delete, then press the button again.');
      $('#leave-word').focus();
      return;
    }
    const btn = $('#leave-form [type="submit"]');
    btn.disabled = true;
    const { error } = await sb.rpc('delete_account').then((r) => r, () => ({ error: true }));
    if (error) { btn.disabled = false; say('We couldn’t delete your account. Nothing has changed. Please try again.'); return; }
    await sb.auth.signOut().catch(() => {});
    gone = true;
    quizzes = [];
    matches = [];
    $('#home').innerHTML = '';
    $('#about').innerHTML = '';
    $('#leave').innerHTML = `<section class="tl-tile tl-tile--coral d-bye"><div class="d-title"><h1 id="leave-title" tabindex="-1">Your account is deleted</h1>
      <p>Thanks for trying Compatible. You’re welcome back any time.</p><a class="tl-btn" href="/"><span>Go to the home page</span>${ARROW}</a></div></section>`;
    $('#leave-title').focus({ preventScroll: true });
  };
  if (live) $('#leave-pause').onclick = async (e) => {
    const btn = e.currentTarget;
    btn.disabled = true;
    const { error } = await sb.from('quizzes').update({ is_published: false }).in('id', quizzes.map((q) => q.id));
    if (error) { btn.disabled = false; toast('Couldn’t switch it off. Try again.', 'error'); return; }
    location.reload();
  };
}

// A gift of extra quizzes today for signed-in people (supabase/christmas-gift.sql).
// get_gift() is null when there's none, so the card stays hidden.
async function setupGift() {
  const card = $('#gift-card');
  if (!card) return;
  const { data: gift } = await sb.rpc('get_gift').then((r) => r, () => ({ data: null }));
  const extra = Number(gift?.quizzes) || 0;
  if (!extra) return;
  const limit = Number(gift.limit) || 0;
  const left = Math.max(0, Number(gift.left_today) || 0);
  const until = clockTime(gift.ends_at);
  const christmas = new Date().getMonth() === 11 && [24, 25, 26].includes(new Date().getDate());
  $('#gift-title').textContent = christmas ? 'Merry Christmas! A gift for you' : 'A gift for you';
  const when = until ? ` until ${until}` : ' today';
  const quizzesWord = (n) => `${n} ${n === 1 ? 'quiz' : 'quizzes'}`;
  $('#gift-text').innerHTML = left > 0
    ? `You have <b>${extra} extra quizzes</b> today, so you can take ${limit} instead of ${limit - extra}. <b>${quizzesWord(left)} left</b>${escapeHtml(when)}.`
    : `You&rsquo;ve used all ${limit} of today&rsquo;s quizzes, including your ${extra} extra ones. Thanks for being here.`;
  $('#gift-go').hidden = left === 0;
  card.hidden = false;
}

// "About you": the age and gender Explore uses, saved on the account (lib.js).
// The gender also shows on their quiz in Explore as M or F, and lets people find it by Men or Women, unless they untick it.
// People who saved a gender before it could be shown are asked once (about-ask).
function setupAbout() {
  const card = $('#about-card');
  if (!card) return;
  const age = $('#about-age');
  const err = $('#about-err');
  const show = $('#about-show');
  let saved = aboutFromUser(session.user);
  let savedState = stateFromUser(session.user);
  let gender = null;
  // "Your state": for people in Nigeria, or anyone who already saved one.
  const stateSel = $('#about-state');
  const offerState = () => inNigeria() || !!savedState;
  const paintState = () => {
    $('#about-state-row').hidden = !offerState();
    stateSel.innerHTML = stateOptions(savedState, 'Not saying');
    $('#state-ask').hidden = !(inNigeria() && !savedState);
    $('#state-ask-pick').innerHTML = stateOptions(null);
  };
  const letter = (g) => (GENDER_LETTER[g] || ['M'])[0];
  const group = (g) => (g === 'female' ? 'Women' : 'Men');
  const paint = () => {
    $$('#about-gender [data-gender]').forEach((b) => {
      const on = (b.dataset.gender || null) === gender;
      b.setAttribute('aria-pressed', on);
      b.setAttribute('aria-checked', on);
    });
    $('#about-show-row').hidden = !gender;
    $('#about-show-letter').textContent = letter(gender);
    $('#about-show-group').textContent = group(gender);
  };
  const fill = (about) => {
    saved = about;
    age.value = about?.age ?? '';
    gender = about?.gender ?? null;
    show.checked = about?.shown === true;
    paint();
    $('#about-clear').hidden = !about;
    $('#about-edit').textContent = about ? 'Change' : 'Add';
    $('#about-summary').textContent = about
      ? [about.age, about.gender ? GENDER_LETTER[about.gender][1].toLowerCase() : '', stateName(savedState) || ''].filter(Boolean).join(', ')
      : `${stateName(savedState) ? `${stateName(savedState)}. ` : ''}Add your age once, and Explore won’t keep asking.`;
    const ask = !!(about?.gender && about.shown === null);
    $('#about-ask').hidden = !ask;
    if (ask) $('#about-ask-letter').textContent = letter(about.gender);
  };
  fill(saved);
  paintState();
  card.hidden = false;
  // About to ask for their state? Check first that they haven't added it on another device.
  if (!$('#state-ask').hidden) {
    currentUser().then((fresh) => {
      if (!fresh) return;
      savedState = stateFromUser(fresh);
      paintState();
      fill(aboutFromUser(fresh) || saved);
    });
  }
  const stateSaved = (code) => `Saved. Explore shows quizzes from ${stateName(code)} first, and your quiz shows under ${stateName(code)} within a few minutes.`;
  $('#state-ask').addEventListener('submit', async (e) => {
    e.preventDefault();
    const pick = $('#state-ask-pick');
    if (!pick.value) { pick.focus(); return; }
    if (!(await saveStateToAccount(pick.value))) { toast('Couldn\u2019t save that. Try again.', 'error'); return; }
    savedState = pick.value;
    paintState();
    fill(saved);
    toast(stateSaved(savedState));
  });
  // About to ask? Check first that they haven't answered on another device.
  if (saved?.gender && saved.shown === null) {
    currentUser().then((fresh) => { if (fresh) fill(aboutFromUser(fresh)); });
  }

  $$('#about-gender [data-gender]').forEach((b) => b.addEventListener('click', () => {
    const was = gender;
    gender = b.dataset.gender || null;
    if (gender && !was) show.checked = true; // adding a gender shows it, unless they untick
    paint();
  }));
  const save = async (about, done) => {
    if (!(await saveAboutToAccount(about))) { toast('Couldn\u2019t save that. Try again.', 'error'); return false; }
    fill(aboutFromUser({ user_metadata: {
      explore_age: about.age, explore_age_set: new Date().toISOString().slice(0, 10),
      explore_gender: about.gender, explore_gender_public: about.gender ? about.shown !== false : null } }));
    toast(done);
    return true;
  };
  $('#about-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const v = Number(age.value);
    if (!Number.isInteger(v) || v < 18 || v > 99) {
      err.textContent = Number.isInteger(v) && v > 0 && v < 18
        ? 'Compatible is for adults, so this needs to be 18 or more.'
        : 'Enter your age in years.';
      err.hidden = false;
      age.focus();
      return;
    }
    err.hidden = true;
    const btn = $('#about-save');
    btn.disabled = true;
    // The state is saved on its own, and only when it changed.
    const pickState = offerState() ? (stateSel.value || null) : savedState;
    if (pickState !== savedState) {
      if (!(await saveStateToAccount(pickState))) { toast('Couldn\u2019t save that. Try again.', 'error'); btn.disabled = false; return; }
      savedState = pickState;
      paintState();
    }
    await save({ age: v, gender, shown: show.checked },
      gender && show.checked ? `Saved. \u201c${letter(gender)}\u201d shows on your quiz in Explore within a few minutes.` : 'Saved. Explore will use this.');
    btn.disabled = false;
  });
  $('#about-ask-yes').addEventListener('click', () => saved && save({ ...saved, shown: true },
    `Done. \u201c${letter(saved.gender)}\u201d shows on your quiz in Explore within a few minutes.`));
  $('#about-ask-no').addEventListener('click', () => saved && save({ ...saved, shown: false }, 'OK, your gender stays off your quiz.'));
  $('#about-clear').addEventListener('click', async () => {
    if (!(await saveAboutToAccount(null))) { toast('Couldn\u2019t do that. Try again.', 'error'); return; }
    savedState = null;
    paintState();
    fill(null);
    err.hidden = true;
    toast('Forgotten. Explore will ask again.');
  });
}

async function loadAll() {
  const [qz, st] = await Promise.all([
    sb.from('quizzes').select('*').order('created_at'),
    sb.rpc('my_quiz_stats'),
  ]);

  // Ask only for this creator's quizzes. The access rules would hide other
  // people's rows anyway, but without this filter the database has to read
  // every creator's questions and matches to find them.
  const ids = (qz.data || []).map((q) => q.id);
  const none = { data: [], error: null };
  const [mt, qs] = ids.length ? await Promise.all([
    sb.from('matches')
      .select('id, quiz_id, name, contact_method, contact_value, note, score, status, created_at, attempt:attempts(answers)')
      .in('quiz_id', ids)
      .order('created_at', { ascending: false }),
    sb.from('questions').select('id, quiz_id, prompt, options, accepted, importance, position')
      .in('quiz_id', ids)
      .order('position'),
  ]) : [none, none];

  if (qz.error || mt.error || qs.error) {
    $('#home').hidden = true;
    $('#loading').hidden = false;
    $('#loading').innerHTML = `
      <section class="tl-tile tl-tile--pink q-main"><div class="q-text">
        <h1>Couldn’t load your dashboard</h1>
        <p>Check your connection and try again.</p>
        <button type="button" class="tl-btn" id="reload"><span>Try again</span>${ARROW}</button>
      </div></section>`;
    $('#reload').onclick = loadAll;
    return;
  }

  quizzes = qz.data || [];
  stats = Object.fromEntries((st.data || []).map((s) => [s.quiz_id, s]));
  matches = mt.data || [];
  questionsByQuiz = {};
  (qs.data || []).forEach((q) => { (questionsByQuiz[q.quiz_id] ||= []).push(q); });

  if (!matches.some((m) => m.status === 'new')) statusFilter = 'all';
  const name = quizzes[0]?.display_name || session.user.email || '?';
  $('#open-about').textContent = (Array.from(name.trim())[0] || '?').toUpperCase();
  $('#loading').hidden = true;
  $('#home').hidden = ['about', 'leave'].includes($('#app').dataset.view);
  renderQuizzes();
  renderMatches();
  placePrompts();
  refreshPushText();
}

// The heading says what's new.
function renderHead() {
  const live = quizzes.some((q) => q.is_published);
  const fresh = matches.filter((m) => m.status === 'new').length;
  const [title, sub] = !quizzes.length ? ['Make your first quiz', 'Pick your questions, choose the answers you’d accept, and get a link to share. It takes about three minutes.']
    : fresh ? [`${fresh} new match${fresh === 1 ? '' : 'es'}`, 'They took your quiz and lined up with you.']
      : matches.length ? ['Your matches', 'You’re all caught up.']
        : live ? ['No matches yet', quizzes.some(helpNote) ? 'People are taking your quiz. Here’s what could help.' : 'Your quiz is live. It just needs people.']
          : ['Almost there', 'Publish your quiz to get a link you can share.'];
  $('#title').textContent = title;
  $('#subtitle').textContent = sub;
  const state = !quizzes.length ? 'new' : matches.length ? 'matches' : 'waiting';
  $('#first').dataset.state = state;
}

// ---------------------------------------------------------------- take another quiz (opt-in)
// Live quizzes that aren't suggested to other people yet get a one-tap prompt.
// "Not now" hides it for that quiz in this browser.
const exploreDismissKey = (id) => `explore-not-now:${id}`;
function exploreDismissed(id) {
  try { return !!localStorage.getItem(exploreDismissKey(id)); } catch { return false; }
}
function exploreNote(q) {
  if (!q.is_published || !('in_explore' in q)) return ''; // database not updated yet
  if (q.in_explore && q.explore_hidden) {
    return `<section class="tl-tile tl-tile--cream"><p>We&rsquo;ve stopped suggesting this quiz to other people because several of them reported it. Your own link still works.</p></section>`;
  }
  if (q.in_explore || exploreDismissed(q.id)) return '';
  return `
    <section class="tl-tile tl-tile--cream">
      <h3>Let people near you find ${quizzes.length > 1 ? escapeHtml(quizTitle(q)) : 'it'}</h3>
      <p class="tl-quiet">It will appear on the Explore page, and we&rsquo;ll suggest it to people in your country when they finish someone else&rsquo;s quiz. You can switch it off any time in Edit.</p>
      <div class="d-pills">
        <button type="button" class="tl-pill tl-pill--solid" data-explore-on="${q.id}">Show my quiz</button>
        <button type="button" class="tl-pill" data-explore-later="${q.id}">Not now</button>
      </div>
    </section>`;
}
// People take the quiz but nobody matches: what in their own settings makes it hard.
const HELP_AFTER = 5;
function helpNote(q) {
  const s = stats[q.id];
  if (!q.is_published || !s || s.completions < HELP_AFTER || Number(s.matched) > 0) return '';
  const qs = questionsByQuiz[q.id] || [];
  const breakers = qs.filter((x) => x.importance === 'dealbreaker').length;
  const strict = qs.filter((x) => (x.accepted || []).length === 1 && x.options.length > 2).length;
  const tips = [
    breakers && s.completions < BREAKER_MIN && [`You have ${breakers} dealbreaker${breakers === 1 ? '' : 's'}`, 'Missing even one rules someone out, whatever their score.', 'questions'],
    q.threshold >= 70 && [`People need ${q.threshold}% to match`, 'A lower number lets in people who agree with you on most things.', 'matches'],
    strict > 1 && [`${strict} questions accept only one answer`, 'Tick any other answers you’d be happy with.', 'questions'],
    q.max_age - q.min_age < 8 && [`You’re only open to ages ${q.min_age} to ${q.max_age}`, 'A wider range gives you more people.', 'who'],
  ].filter(Boolean).slice(0, 3);
  if (!tips.length) return '';
  return `<section class="tl-tile tl-tile--cream d-help">
      <h3>${s.completions} people took ${quizzes.length > 1 ? escapeHtml(quizTitle(q)) : 'your quiz'}, but nobody matched</h3>
      <p class="tl-quiet">That’s fine if you’re being choosy. If you’d like more matches, you could change one of these.</p>
      <ul>${tips.map(([what, why, step]) => `<li><div><b>${what}</b><small>${why}</small></div><a class="tl-pill" href="/builder.html?id=${q.id}#${step}" aria-label="Change: ${what}">Change</a></li>`).join('')}</ul>
    </section>`;
}
function wireExploreNotes(host) {
  $$('[data-explore-on]', host).forEach((b) => b.addEventListener('click', async () => {
    b.disabled = true;
    const id = b.dataset.exploreOn;
    const { error } = await sb.from('quizzes').update({ in_explore: true }).eq('id', id);
    if (error) {
      b.disabled = false;
      toast('Couldn’t switch that on. Please try again.');
      return;
    }
    const q = quizzes.find((x) => x.id === id);
    if (q) q.in_explore = true;
    renderQuizzes();
    toast('Done. People near you can now find your quiz.');
  }));
  $$('[data-explore-later]', host).forEach((b) => b.addEventListener('click', () => {
    try { localStorage.setItem(exploreDismissKey(b.dataset.exploreLater), '1'); } catch { /* ignore */ }
    renderQuizzes();
  }));
}

// ---------------------------------------------------------------- quizzes
const quizTitle = (q) => (quizzes.length === 1 ? 'Your quiz' : q.headline || `${q.display_name}’s quiz`);

// `lead`: nobody has matched yet, so sharing the link is the thing to do.
function quizCard(q, lead, tone) {
  const s = stats[q.id] || { views: 0, completions: 0, matched: 0, contacts: 0 };
  const link = quizLink(q.slug);
  const n = (questionsByQuiz[q.id] || []).length;
  const count = `${n} question${n === 1 ? '' : 's'}`;
  if (!q.is_published) {
    return `
      <section class="tl-tile tl-tile--${lead ? 'coral' : 'cream'}" data-quiz="${q.id}">
        <div class="d-head"><h2>${escapeHtml(quizTitle(q))}</h2><span class="d-tag d-tag--line">Draft</span></div>
        <p>${count}. Nobody can open it until you publish it.</p>
        <div class="d-pills d-push">
          <a class="tl-pill tl-pill--solid" href="/builder.html?id=${q.id}#publish">Finish and publish</a>
          <a class="tl-pill" href="/builder.html?id=${q.id}">Edit</a>
        </div>
      </section>`;
  }
  const share = `Are you a match for me? Take my compatibility quiz \u{1F495} ${link}`;
  // Live for 2 days or more with nobody matched yet: share it again.
  const days = Math.floor((Date.now() - Date.parse(q.created_at)) / 86400000);
  const nudge = lead && days >= 2 && !Number(s.matched);
  const leadText = nudge
    ? `It’s been ${days} days and nobody has matched yet. Share it again: put it on your WhatsApp status and post it on X, where most people find quizzes.`
    : 'Matches show up here as soon as someone lines up with you.';
  return `
    <section class="tl-tile tl-tile--${lead ? 'coral' : tone}" data-quiz="${q.id}">
      <div class="d-head"><h2>${lead ? (nudge ? 'Share it again' : 'Send it to someone') : escapeHtml(quizTitle(q))}</h2><span class="d-tag">Live</span></div>
      <p>${lead ? leadText : `<span title="Estimated from a sample of visits, to save database space">${count}, about ${s.views} view${Number(s.views) === 1 ? '' : 's'}</span>`}</p>
      <div class="d-link">
        <input readonly value="${escapeHtml(link)}" aria-label="Your quiz link">
        <button type="button" class="tl-pill tl-pill--solid" data-copy="${escapeHtml(link)}">Copy</button>
      </div>
      <div class="d-pills">
        <a class="tl-pill${nudge ? ' tl-pill--solid' : ''}" href="${escapeHtml(waShareLink(share))}" target="_blank" rel="noopener" aria-label="Share on WhatsApp"${nudge ? ' data-share-nudge' : ''}>WhatsApp</a>
        <a class="tl-pill${nudge ? ' tl-pill--solid' : ''}" href="${escapeHtml(xShareLink('Are you a match for me? Take my compatibility quiz \u{1F495}', link))}" target="_blank" rel="noopener" aria-label="Share on X"${nudge ? ' data-share-nudge' : ''}>X</a>
        <a class="tl-pill" href="${escapeHtml(link)}" target="_blank" rel="noopener">Preview</a>
        <a class="tl-pill" href="/builder.html?id=${q.id}">Edit</a>
      </div>
      <dl class="d-nums">
        ${[[s.completions, 'took it'], [s.matched, 'matched'], [s.contacts, 'left a contact']].map(([v, t]) => `<div><dt>${t}</dt><dd>${v}</dd></div>`).join('')}
      </dl>
    </section>`;
}

function renderQuizzes() {
  renderHead();
  $('#new-quiz').hidden = quizzes.length === 0 || quizzes.length >= 5;
  // With no matches yet, the quiz to share (or publish) sits beside the heading.
  const lead = matches.length ? null : quizzes.find((q) => q.is_published) || quizzes[0] || null;
  $('#lead').innerHTML = lead ? quizCard(lead, true) + breakerSlot(lead) + helpNote(lead) + exploreNote(lead) : '';
  const rest = quizzes.filter((q) => q !== lead);
  const firstLive = rest.find((q) => q.is_published);
  $('#quizzes').innerHTML = rest.map((q) => quizCard(q, false, q === firstLive ? 'pink' : 'cream') + breakerSlot(q) + helpNote(q) + exploreNote(q)).join('');

  $$('#home [data-copy]').forEach((b) => b.addEventListener('click', async () => {
    toast((await copyText(b.dataset.copy)) ? 'Link copied' : 'Couldn’t copy. Select the link and copy it.');
  }));
  $$('#home [data-share-nudge]').forEach((a) => a.addEventListener('click', () => tally('share_nudge')));
  wireExploreNotes($('#home'));
  fillBreakers();
}

// ---------------------------------------------------------------- the dealbreaker that turns people away
// Once BREAKER_MIN people have taken a quiz, my_dealbreaker_misses (supabase/growth-dec30.sql)
// says how many of its last 300 takers each dealbreaker ruled out. If one rules out half
// of them or more, the dashboard says so and offers to make it a nice-to-have.
const BREAKER_MIN = 10;
const BREAKER_SHARE = 0.5;
const breakerKeepKey = (quizId, questionId) => `dealbreaker-keep:${quizId}:${questionId}`;
const breakerFor = {};    // quiz id -> its worst dealbreaker, or null; looked up once a visit
function breakerSlot(q) {
  const s = stats[q.id];
  const has = (questionsByQuiz[q.id] || []).some((x) => x.importance === 'dealbreaker');
  return q.is_published && has && s && s.completions >= BREAKER_MIN ? `<div data-breaker="${q.id}" hidden></div>` : '';
}
function breakerHtml(q, b) {
  const pct = Math.round((100 * b.missed) / b.answered);
  return `<section class="tl-tile tl-tile--cream d-help d-breaker">
      <h3>Question ${Number(b.position) + 1} turns most people away</h3>
      <p class="tl-quiet">${pct}% of the last ${b.answered} people who took ${quizzes.length > 1 ? escapeHtml(quizTitle(q)) : 'your quiz'} answered &ldquo;${escapeHtml(b.prompt)}&rdquo; in a way your dealbreaker rules out, however well the rest lined up. As a nice-to-have, it would still count towards their score without ruling them out.</p>
      <div class="d-pills">
        <a class="tl-pill tl-pill--solid" href="/builder.html?id=${q.id}#questions">Make it a nice-to-have</a>
        <button type="button" class="tl-pill" data-breaker-keep="${q.id}:${b.question_id}">Keep it</button>
      </div>
    </section>`;
}
async function fillBreakers() {
  for (const slot of $$('#home [data-breaker]')) {
    const id = slot.dataset.breaker;
    if (!(id in breakerFor)) {
      const { data } = await sb.rpc('my_dealbreaker_misses', { p_quiz: id }).then((r) => r, () => ({ data: null }));
      const worst = (Array.isArray(data) ? data : [])
        .filter((b) => b.answered >= BREAKER_MIN && b.missed / b.answered >= BREAKER_SHARE)[0] || null;
      breakerFor[id] = worst;
    }
    const b = breakerFor[id];
    const q = quizzes.find((x) => x.id === id);
    let kept = false;
    try { kept = !!(b && localStorage.getItem(breakerKeepKey(id, b.question_id))); } catch { /* ignore */ }
    if (!b || !q || kept || !slot.isConnected) continue;
    slot.innerHTML = breakerHtml(q, b);
    slot.hidden = false;
    slot.querySelector('[data-breaker-keep]').addEventListener('click', () => {
      try { localStorage.setItem(breakerKeepKey(id, b.question_id), '1'); } catch { /* ignore */ }
      slot.hidden = true;
      slot.innerHTML = '';
    });
  }
}

// ---------------------------------------------------------------- matches
// A different filter starts the list again.
function freshList() {
  openId = null;
  showAll = false;
  answersOpen = false;
  renderMatches();
}

function renderMatches() {
  renderHead();
  const section = $('#matches-section');
  section.hidden = matches.length === 0;
  if (section.hidden) { $('#match').innerHTML = ''; return; }

  const inQuiz = matches.filter((m) => quizFilter === 'all' || m.quiz_id === quizFilter);
  const counts = { new: 0, contacted: 0, archived: 0 };
  inQuiz.forEach((m) => { counts[m.status] += 1; });

  const filters = [['new', 'New'], ['contacted', 'Contacted'], ['archived', 'Archived'], ['all', 'All']];
  $('#status-filter').innerHTML = filters.map(([key, label]) => {
    const n = key === 'all' ? inQuiz.length : counts[key];
    return `<button type="button" data-filter="${key}" aria-pressed="${statusFilter === key}">${label} ${n}</button>`;
  }).join('');
  $$('[data-filter]').forEach((b) => b.addEventListener('click', () => { 
    statusFilter = b.dataset.filter;
    freshList();
    $(`[data-filter="${statusFilter}"]`).focus();
  }));

  const qf = $('#quiz-filter');
  qf.hidden = quizzes.length < 2;
  if (!qf.hidden) {
    qf.innerHTML = `<option value="all">All quizzes</option>${quizzes.map((q) =>
      `<option value="${q.id}" ${quizFilter === q.id ? 'selected' : ''}>${escapeHtml(q.display_name)} (${escapeHtml(q.slug)})</option>`).join('')}`;
  }

  renderNextStep();
  const list = inQuiz.filter((m) => statusFilter === 'all' || m.status === statusFilter);
  // On a computer one match is always open beside the list.
  if (!matches.some((m) => m.id === openId)) openId = null;
  if (!openId && wide.matches) openId = list[0]?.id || null;

  const shown = showAll ? list : list.slice(0, FIRST);
  $('#matches').innerHTML = list.length === 0 ? '<p class="tl-quiet">Nothing here right now.</p>'
    : `${shown.map(matchRow).join('')}${list.length > shown.length ? `<button type="button" class="tl-pill d-all" id="show-all">Show all ${list.length}</button>` : ''}`;
  $$('#matches [data-open]').forEach((b) => b.addEventListener('click', () => {
    openId = b.dataset.open;
    reporting = null;
    answersOpen = false;
    renderMatches();
    if (wide.matches) $(`#matches [data-open="${openId}"]`)?.focus({ preventScroll: true });
    else openView('match');
  }));
  $('#show-all')?.addEventListener('click', () => {
    showAll = true;
    renderMatches();
    $$('#matches [data-open]')[FIRST]?.focus();
  });

  const m = matches.find((x) => x.id === openId);
  $('#match').innerHTML = m ? matchCard(m) : '';
  if (m) wireMatchActions($('#match'));
}

// On a phone, above the list: the best new match and the one thing to do, so nobody has
// to open each match to find out what's next. (On a computer one is always open beside it.)
function renderNextStep() {
  const host = $('#next-step');
  if (!host) return;
  const fresh = matches.filter((m) => m.status === 'new');
  const best = fresh.slice().sort((a, b) => b.score - a.score || Date.parse(b.created_at) - Date.parse(a.created_at))[0];
  if (!best || wide.matches) { host.hidden = true; host.innerHTML = ''; return; }
  const c = contactFor(best);
  host.innerHTML = `
    <p class="d-next-label">${fresh.length === 1 ? 'Your new match' : `Start with your best new match (of ${fresh.length})`}</p>
    <div class="d-next-who">${miniVenn(best.score)}<span class="d-who"><b>${escapeHtml(best.name)}</b><small>${escapeHtml([timeAgo(best.created_at), CONTACT_METHODS[best.contact_method]?.label].filter(Boolean).join(', '))}</small></span><span class="d-score">${best.score}%</span></div>
    <a class="tl-btn" href="${escapeHtml(c.href)}" target="_blank" rel="noopener" data-reach="${best.id}"><span>${escapeHtml(c.label)}</span>${ARROW}</a>
    <button type="button" class="tl-text-btn" data-open-next="${best.id}">See their answers first</button>`;
  host.hidden = false;
  host.querySelector('[data-reach]').addEventListener('click', () => reached(best.id));
  host.querySelector('[data-open-next]').addEventListener('click', () => {
    openId = best.id;
    answersOpen = true;
    renderMatches();
    openView('match');
  });
}

// They tapped the button to get in touch: that match counts as contacted.
async function reached(id) {
  tally('match_reach');
  const m = matches.find((x) => x.id === id);
  if (!m || m.status !== 'new') return;
  const { error } = await sb.from('matches').update({ status: 'contacted' }).eq('id', id);
  if (error) return;
  m.status = 'contacted';
  // A moment later, so the chat or profile opens first.
  setTimeout(() => { renderMatches(); refreshPushText(); toast(`Moved ${m.name} to Contacted`); }, 600);
}
function refreshPushText() {
  // The ask's "You have N matches" line: setupPush paints it from pushTexts().
  const card = $('#push-card');
  const t = pushTexts();
  if (!card || !t || !t[pushState]) return;
  const text = card.querySelector('[data-push-text]');
  if (text) text.textContent = t[pushState][0];
}

// Two small circles that overlap as much as the score, in its colour.
function miniVenn(score) {
  const b = bandFor(score);
  const off = 3 + ((100 - score) / 100) * 17;
  return `<span class="d-mini" style="background:${b.bg}" aria-hidden="true"><svg viewBox="0 0 62 44"><circle cx="${31 - off}" cy="22" r="17" fill="${b.ink}" opacity=".45"/><circle cx="${31 + off}" cy="22" r="17" fill="${b.ink}" opacity=".75"/></svg></span>`;
}

const quizOf = (m) => quizzes.find((q) => q.id === m.quiz_id);
const fromQuiz = (m) => (quizzes.length > 1 && quizOf(m) ? `${quizOf(m).display_name} (${quizOf(m).slug})` : '');

function matchRow(m) {
  const about = [timeAgo(m.created_at), CONTACT_METHODS[m.contact_method]?.label, fromQuiz(m)].filter(Boolean).join(', ');
  return `<button type="button" class="d-row" data-open="${m.id}"${m.id === openId ? ' aria-current="true"' : ''}>
      ${miniVenn(m.score)}
      <span class="d-who"><b>${escapeHtml(m.name)}${m.status === 'new' ? '<i class="d-dot"></i><span class="mo-sr"> (new)</span>' : ''}</b><small>${escapeHtml(about)}</small></span>
      <span class="d-score">${m.score}%</span>
    </button>`;
}

// How to reach a match: the link, what its button says, and what Copy copies.
// Button labels use the first name, cut short, so they fit on a phone.
const firstName = (name) => {
  const first = Array.from(String(name || '').trim().split(/\s+/)[0] || 'them');
  return first.length > 14 ? `${first.slice(0, 13).join('')}…` : first.join('');
};
function contactFor(m) {
  const who = firstName(m.name);
  const quiz = quizOf(m);
  const creator = quiz ? quiz.display_name : 'me';
  const greeting = `Hi ${m.name}! It’s ${creator} — we matched on my compatibility quiz \u{1F60A}`;
  const method = m.contact_method;
  const isHandle = isHandleMethod(method);
  if (isHandle) {
    return {
      href: profileLink(method, m.contact_value),
      label: { instagram: `Message ${who} on Instagram`, snapchat: `Add ${who} on Snapchat` }[method] || `Message ${who} on X`,
      copyLabel: 'Copy handle',
      shownValue: `@${m.contact_value}`,
    };
  }
  if (method === 'whatsapp') {
    return { href: waChatLink(m.contact_value, greeting), label: `Message ${who} on WhatsApp`, copyLabel: 'Copy number', shownValue: m.contact_value };
  }
  return {
    href: `mailto:${m.contact_value}?subject=${encodeURIComponent('We matched!')}&body=${encodeURIComponent(greeting)}`,
    label: `Email ${who}`,
    copyLabel: 'Copy email',
    shownValue: m.contact_value,
  };
}

function matchCard(m) {
  const method = m.contact_method;
  const { href: contactHref, label: contactLabel, copyLabel, shownValue } = contactFor(m);
  const b = bandFor(m.score);
  const letters = Array.from((m.name || '').trim().split(/\s+/)[0] || 'Them');
  const short = letters.length > 11 ? `${letters.slice(0, 10).join('')}…` : letters.join('');

  return `
    <section class="tl-tile tl-tile--cream d-card" data-id="${m.id}">
      <div class="q-top">
        <button type="button" class="tl-disc" data-act="back" aria-label="Back to matches"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M19 12H5M11 18l-6-6 6-6"/></svg></button>
        <span class="d-back">Matches</span>
        <span class="q-count">${timeAgo(m.created_at)}</span>
      </div>
      <div class="d-venn">${vennSvg(m.score, escapeHtml(short))}</div>
      <div>
        <h2 id="match-title" tabindex="-1">You and ${escapeHtml(m.name)}</h2>
        ${m.note ? `<p class="d-note${m.note.length > 110 ? ' d-note--long' : ''}">“${escapeHtml(m.note)}”</p>` : ''}
        <p class="d-contact">${CONTACT_METHODS[method]?.label || 'Contact'}: <b>${escapeHtml(shownValue)}</b>${fromQuiz(m) ? `<br>From ${escapeHtml(fromQuiz(m))}` : ''}</p>
      </div>
      <div>
        <p class="d-care">Take your time getting to know them. Meet somewhere public the first time, and never send money.</p>
        <a class="tl-btn" href="${escapeHtml(contactHref)}" target="_blank" rel="noopener" data-reach="${m.id}"><span>${escapeHtml(contactLabel)}</span>${ARROW}</a>
        ${reporting && reporting.id === m.id ? reportPanel(m) : `<div class="d-pills">
          <button type="button" class="tl-pill" data-act="copy" data-value="${escapeHtml(shownValue)}">${copyLabel}</button>
          ${m.status === 'new' ? '<button type="button" class="tl-pill" data-act="status" data-status="contacted">Mark contacted</button>' : ''}
          ${m.status !== 'archived' ? '<button type="button" class="tl-pill" data-act="status" data-status="archived">Archive</button>' : '<button type="button" class="tl-pill" data-act="status" data-status="new">Restore</button>'}
          <span class="d-del" data-del-wrap><button type="button" class="tl-pill" data-act="delete">Delete</button></span>
          ${SAFETY_READY ? '<button type="button" class="tl-pill" data-act="report">Report</button>' : ''}
          ${(questionsByQuiz[m.quiz_id] || []).length ? `<button type="button" class="tl-pill d-answers-btn" data-act="answers" aria-expanded="${answersOpen}">${answersOpen ? 'Hide' : 'See'} their answers</button>` : ''}
        </div>`}
      </div>
    </section>
    ${answersBlock(m)}`;
}

// Reporting someone who matched. It goes to the owner of Compatible, never to them.
const MATCH_REASONS = [
  ['rude', 'Rude or threatening'], ['money', 'Asked for money'], ['fake', 'Fake or wrong details'],
  ['underage', 'Under 18'], ['other', 'Something else'],
];
function reportPanel(m) {
  const name = escapeHtml(m.name);
  if (reporting.sent) {
    return `<div class="d-report"><h3 tabindex="-1">Thanks for telling us</h3><p>We’ll look into it. Do you want to delete ${name} from your matches?</p>
      <div class="d-pills"><button type="button" class="tl-pill d-danger" data-act="report-delete">Yes, delete</button><button type="button" class="tl-pill" data-act="report-close">Keep</button></div></div>`;
  }
  return `<div class="d-report"><h3 tabindex="-1">What’s wrong?</h3><p>${name} won’t know you reported them.</p>
    <div class="d-pills">${MATCH_REASONS.map(([k, label]) => `<button type="button" class="tl-pill" data-act="report-send" data-reason="${k}">${label}</button>`).join('')}
      <button type="button" class="tl-pill" data-act="report-close">Cancel</button></div></div>`;
}
function setReporting(next) {
  reporting = next;
  renderMatches();
  $(next ? '#match .d-report h3' : '#match [data-act="report"]')?.focus({ preventScroll: true });
  if (next) $('#match .d-report').scrollIntoView({ block: 'nearest' });
}
async function deleteMatch(id) {
  const { error } = await sb.from('matches').delete().eq('id', id);
  if (error) { toast('Couldn’t delete. Try again.', 'error'); renderMatches(); return; }
  matches = matches.filter((x) => x.id !== id);
  toast('Deleted');
  if (!matches.length) renderQuizzes();
  leaveMatch();
}

function answersBlock(m) {
  const qs = questionsByQuiz[m.quiz_id] || [];
  const given = (m.attempt && m.attempt.answers) || {};
  if (qs.length === 0) return '';
  const rows = qs.map((q) => {
    const a = given[q.id];
    if (a === undefined || a === null) {
      return `<li><i class="no">–</i><span><b>${escapeHtml(q.prompt)}</b><small>Not answered (question added later)</small></span></li>`;
    }
    const accepted = (q.accepted || []).includes(Number(a));
    return `<li><i class="${accepted ? 'ok' : 'no'}" role="img" aria-label="${accepted ? 'An answer you accept' : 'Not one of your answers'}">${accepted ? '✓' : '×'}</i>
      <span><b>${escapeHtml(q.prompt)}</b><small>${escapeHtml(q.options[a] ?? 'Answer no longer exists')}</small></span></li>`;
  }).join('');
  return `<section class="tl-tile tl-tile--cream d-answers${answersOpen ? ' is-open' : ''}"><h3 id="answers-title" tabindex="-1">${escapeHtml(m.name)}’s answers</h3><ul>${rows}</ul></section>`;
}

function wireMatchActions(host) {
  $$('[data-reach]', host).forEach((a) => a.addEventListener('click', () => reached(a.dataset.reach)));
  $$('[data-act]', host).forEach((btn) => btn.addEventListener('click', async () => {
    const card = btn.closest('[data-id]');
    const id = card.dataset.id;
    const act = btn.dataset.act;

    if (act === 'back') { goHome(); return; }

    if (act === 'report') { setReporting({ id }); return; }
    if (act === 'report-close') { setReporting(null); return; }
    if (act === 'report-delete') { btn.disabled = true; await deleteMatch(id); return; }
    if (act === 'report-send') {
      $$('[data-act="report-send"]', host).forEach((b) => { b.disabled = true; });
      const { error } = await sb.rpc('report_match', { p_match: id, p_reason: btn.dataset.reason }).then((r) => r, () => ({ error: true }));
      if (error) { toast('Couldn’t send that. Try again.', 'error'); renderMatches(); return; }
      setReporting({ id, sent: true });
      return;
    }

    if (act === 'answers') {
      answersOpen = !answersOpen;
      renderMatches();
      $('#match [data-act="answers"]').focus({ preventScroll: true });
      if (answersOpen) $('.d-answers').scrollIntoView({ block: 'nearest', behavior: 'smooth' });
      return;
    }

    if (act === 'copy') {
      toast((await copyText(btn.dataset.value)) ? 'Copied' : 'Couldn’t copy');
      return;
    }

    if (act === 'status') {
      btn.disabled = true;
      const status = btn.dataset.status;
      const { error } = await sb.from('matches').update({ status }).eq('id', id);
      if (error) { btn.disabled = false; toast('Couldn’t update. Try again.', 'error'); return; }
      const m = matches.find((x) => x.id === id);
      if (m) m.status = status;
      toast(status === 'contacted' ? 'Marked as contacted' : status === 'archived' ? 'Archived' : 'Moved back to New');
      if (status === 'archived') leaveMatch(); else renderMatches();
      return;
    }

    if (act === 'delete') {
      const wrap = btn.closest('[data-del-wrap]');
      wrap.innerHTML = `<b>Delete for good?</b>
        <button type="button" class="tl-pill d-danger" data-confirm="yes">Yes, delete</button>
        <button type="button" class="tl-pill" data-confirm="no">Keep</button>`;
      wrap.querySelector('[data-confirm="no"]').focus();
      wrap.querySelector('[data-confirm="no"]').onclick = () => renderMatches();
      wrap.querySelector('[data-confirm="yes"]').onclick = async (ev) => {
        ev.currentTarget.disabled = true;
        await deleteMatch(id);
      };
    }
  }));
}

// Archived or deleted: a phone goes back to the list, a computer opens the next one.
function leaveMatch() {
  const list = $$('#matches [data-open]').map((b) => b.dataset.open);
  const next = list[list.indexOf(openId) + 1] || list[list.indexOf(openId) - 1] || null;
  openId = wide.matches ? next : null;
  answersOpen = false;
  renderMatches();
  if (!wide.matches && $('#app').dataset.view === 'match') goHome();
}
