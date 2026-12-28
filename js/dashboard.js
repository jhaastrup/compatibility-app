import {
  sb, $, $$, escapeHtml, quizLink, waChatLink, waShareLink, xShareLink, copyText, toast, timeAgo,
  requireSession, setupBanner, CONTACT_METHODS, isHandleMethod, profileLink, ADULT_KEY,
  aboutFromUser, saveAboutToAccount, GENDER_LETTER, currentUser,
} from './lib.js';
import { bandFor, vennSvg } from './score-card.js';

setupBanner();

let quizzes = [];
let stats = {};
let matches = [];
let questionsByQuiz = {};
let statusFilter = 'new';
let quizFilter = 'all';
let openId = null;      // the match being looked at
let showAll = false;    // the list starts short, so their quizzes stay close
let answersOpen = false;
const FIRST = 5;
const ARROW = '<span class="tl-arrow" aria-hidden="true"><svg viewBox="0 0 24 24"><path d="M5 12h14M13 6l6 6-6 6"/></svg></span>';
// On a computer a match opens beside the list; on a phone it gets its own screen.
const wide = window.matchMedia('(min-width: 900px)');

const session = await requireSession();
if (session) start();

// ---------------------------------------------------------------- screens
// home, match (phones only) and about. The browser's Back button moves between them.
let homeScroll = 0;
function showView(view) {
  const app = $('#app');
  if (app.dataset.view === 'home') homeScroll = window.scrollY;
  app.dataset.view = view;
  $('#home').hidden = view === 'about';
  $('#about').hidden = view !== 'about';
  window.scrollTo({ top: view === 'home' ? homeScroll : 0 });
}
function openView(view) {
  history.pushState({ view }, '');
  showView(view);
  $(view === 'about' ? '#about-title' : '#match-title')?.focus({ preventScroll: true });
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
  // Country only, for the owner's "Where people are from" stats.
  sb.rpc('record_country').then(() => {}, () => {});
  $('#who').textContent = session.user.email || '';
  history.replaceState(null, '');
  window.addEventListener('popstate', (e) => {
    const from = $('#app').dataset.view;
    const view = e.state?.view === 'match' && !openId ? 'home' : e.state?.view || 'home';
    showView(view);
    if (view !== 'home') return;
    const back = from === 'about' ? $('#open-about') : $(`#matches [data-open="${openId}"]`);
    back?.focus({ preventScroll: true });
  });
  $('#open-about').addEventListener('click', () => openView('about'));
  $('#about-edit').addEventListener('click', () => openView('about'));
  $('#about-back').addEventListener('click', goHome);
  wide.addEventListener('change', () => { if (quizzes.length) renderMatches(); });
  $('#signout').addEventListener('click', async () => {
    await sb.auth.signOut();
    location.href = '/';
  });
  $('#quiz-filter').addEventListener('change', (e) => { quizFilter = e.target.value; freshList(); });
  loadAll();
  // Only the site owner sees the link to the owner dashboard.
  sb.rpc('is_admin').then(({ data }) => { if (data === true) $('#admin-link').hidden = false; });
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
  let until = '';
  try { until = new Date(gift.ends_at).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }); } catch { /* old browser */ }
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
// The gender also lets people find their quiz by Men or Women in Explore, unless they untick it.
// People who saved a gender before it could be shown are asked once (about-ask).
function setupAbout() {
  const card = $('#about-card');
  if (!card) return;
  const age = $('#about-age');
  const err = $('#about-err');
  const show = $('#about-show');
  let saved = aboutFromUser(session.user);
  let gender = null;
  const group = (g) => (g === 'female' ? 'Women' : 'Men');
  const paint = () => {
    $$('#about-gender [data-gender]').forEach((b) => {
      const on = (b.dataset.gender || null) === gender;
      b.setAttribute('aria-pressed', on);
      b.setAttribute('aria-checked', on);
    });
    $('#about-show-row').hidden = !gender;
    $('#about-show-letter').textContent = group(gender);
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
      ? [about.age, about.gender ? GENDER_LETTER[about.gender][1].toLowerCase() : ''].filter(Boolean).join(', ')
      : 'Add your age once, and Explore won’t keep asking.';
    const ask = !!(about?.gender && about.shown === null);
    $('#about-ask').hidden = !ask;
    if (ask) $('#about-ask-letter').textContent = group(about.gender);
  };
  fill(saved);
  card.hidden = false;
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
    await save({ age: v, gender, shown: show.checked },
      gender && show.checked ? `Saved. Your quiz comes up under \u201c${group(gender)}\u201d in Explore within a few minutes.` : 'Saved. Explore will use this.');
    btn.disabled = false;
  });
  $('#about-ask-yes').addEventListener('click', () => saved && save({ ...saved, shown: true },
    `Done. Your quiz comes up under \u201c${group(saved.gender)}\u201d in Explore within a few minutes.`));
  $('#about-ask-no').addEventListener('click', () => saved && save({ ...saved, shown: false }, 'OK, your gender stays off your quiz.'));
  $('#about-clear').addEventListener('click', async () => {
    if (!(await saveAboutToAccount(null))) { toast('Couldn\u2019t do that. Try again.', 'error'); return; }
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
  $('#home').hidden = $('#app').dataset.view === 'about';
  renderQuizzes();
  renderMatches();
}

// The heading says what's new.
function renderHead() {
  const live = quizzes.some((q) => q.is_published);
  const fresh = matches.filter((m) => m.status === 'new').length;
  const [title, sub] = !quizzes.length ? ['Make your first quiz', 'Pick your questions, choose the answers you’d accept, and get a link to share. It takes about three minutes.']
    : fresh ? [`${fresh} new match${fresh === 1 ? '' : 'es'}`, 'They took your quiz and lined up with you.']
      : matches.length ? ['Your matches', 'You’re all caught up.']
        : live ? ['No matches yet', 'Your quiz is live. It just needs people.']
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
  return `
    <section class="tl-tile tl-tile--${lead ? 'coral' : tone}" data-quiz="${q.id}">
      <div class="d-head"><h2>${lead ? 'Send it to someone' : escapeHtml(quizTitle(q))}</h2><span class="d-tag">Live</span></div>
      <p>${lead ? 'Matches show up here as soon as someone lines up with you.' : `<span title="Estimated from a sample of visits, to save database space">${count}, about ${s.views} view${Number(s.views) === 1 ? '' : 's'}</span>`}</p>
      <div class="d-link">
        <input readonly value="${escapeHtml(link)}" aria-label="Your quiz link">
        <button type="button" class="tl-pill tl-pill--solid" data-copy="${escapeHtml(link)}">Copy</button>
      </div>
      <div class="d-pills">
        <a class="tl-pill" href="${escapeHtml(waShareLink(share))}" target="_blank" rel="noopener" aria-label="Share on WhatsApp">WhatsApp</a>
        <a class="tl-pill" href="${escapeHtml(xShareLink('Are you a match for me? Take my compatibility quiz \u{1F495}', link))}" target="_blank" rel="noopener" aria-label="Share on X">X</a>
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
  $('#lead').innerHTML = lead ? quizCard(lead, true) + exploreNote(lead) : '';
  const rest = quizzes.filter((q) => q !== lead);
  const firstLive = rest.find((q) => q.is_published);
  $('#quizzes').innerHTML = rest.map((q) => quizCard(q, false, q === firstLive ? 'pink' : 'cream') + exploreNote(q)).join('');

  $$('#home [data-copy]').forEach((b) => b.addEventListener('click', async () => {
    toast((await copyText(b.dataset.copy)) ? 'Link copied' : 'Couldn’t copy. Select the link and copy it.');
  }));
  wireExploreNotes($('#home'));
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

  const list = inQuiz.filter((m) => statusFilter === 'all' || m.status === statusFilter);
  // On a computer one match is always open beside the list.
  if (!matches.some((m) => m.id === openId)) openId = null;
  if (!openId && wide.matches) openId = list[0]?.id || null;

  const shown = showAll ? list : list.slice(0, FIRST);
  $('#matches').innerHTML = list.length === 0 ? '<p class="tl-quiet">Nothing here right now.</p>'
    : `${shown.map(matchRow).join('')}${list.length > shown.length ? `<button type="button" class="tl-pill d-all" id="show-all">Show all ${list.length}</button>` : ''}`;
  $$('#matches [data-open]').forEach((b) => b.addEventListener('click', () => {
    openId = b.dataset.open;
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

function matchCard(m) {
  const quiz = quizOf(m);
  const creator = quiz ? quiz.display_name : 'me';
  const greeting = `Hi ${m.name}! It’s ${creator} — we matched on my compatibility quiz \u{1F60A}`;
  const method = m.contact_method;
  const isHandle = isHandleMethod(method);
  let contactHref;
  let contactLabel;
  let copyLabel = 'Copy handle';
  if (isHandle) {
    contactHref = profileLink(method, m.contact_value);
    contactLabel = { instagram: 'View Instagram profile', snapchat: 'Add on Snapchat' }[method] || 'View X profile';
  } else if (method === 'whatsapp') {
    contactHref = waChatLink(m.contact_value, greeting);
    contactLabel = 'Say hi on WhatsApp';
    copyLabel = 'Copy number';
  } else {
    contactHref = `mailto:${m.contact_value}?subject=${encodeURIComponent('We matched!')}&body=${encodeURIComponent(greeting)}`;
    contactLabel = 'Send an email';
    copyLabel = 'Copy email';
  }
  const shownValue = isHandle ? `@${m.contact_value}` : m.contact_value;
  const b = bandFor(m.score);
  const letters = Array.from((m.name || '').trim().split(/\s+/)[0] || 'Them');
  const short = letters.length > 11 ? `${letters.slice(0, 10).join('')}…` : letters.join('');

  return `
    <section class="tl-tile d-card" data-id="${m.id}" style="background:${b.bg};color:${b.ink};--band:${b.bg};--band-ink:${b.ink}">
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
        <a class="tl-btn" href="${escapeHtml(contactHref)}" target="_blank" rel="noopener"><span>${contactLabel}</span>${ARROW}</a>
        <div class="d-pills">
          <button type="button" class="tl-pill" data-act="copy" data-value="${escapeHtml(shownValue)}">${copyLabel}</button>
          ${m.status === 'new' ? '<button type="button" class="tl-pill" data-act="status" data-status="contacted">Mark contacted</button>' : ''}
          ${m.status !== 'archived' ? '<button type="button" class="tl-pill" data-act="status" data-status="archived">Archive</button>' : '<button type="button" class="tl-pill" data-act="status" data-status="new">Restore</button>'}
          <span class="d-del" data-del-wrap><button type="button" class="tl-pill" data-act="delete">Delete</button></span>
          ${(questionsByQuiz[m.quiz_id] || []).length ? `<button type="button" class="tl-pill d-answers-btn" data-act="answers" aria-expanded="${answersOpen}">${answersOpen ? 'Hide' : 'See'} their answers</button>` : ''}
        </div>
      </div>
    </section>
    ${answersBlock(m)}`;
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
  $$('[data-act]', host).forEach((btn) => btn.addEventListener('click', async () => {
    const card = btn.closest('[data-id]');
    const id = card.dataset.id;
    const act = btn.dataset.act;

    if (act === 'back') { goHome(); return; }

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
        const { error } = await sb.from('matches').delete().eq('id', id);
        if (error) { toast('Couldn’t delete. Try again.', 'error'); renderMatches(); return; }
        matches = matches.filter((x) => x.id !== id);
        toast('Deleted');
        if (!matches.length) renderQuizzes();
        leaveMatch();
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
