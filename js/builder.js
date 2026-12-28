import {
  sb, $, $$, escapeHtml, slugify, quizLink, toast, copyText, requireSession, setupBanner, IMPORTANCE, METHOD_ORDER, CONTACT_METHODS,
  inNigeria, stateFromUser, saveStateToAccount, stateOptions, stateName,
} from './lib.js';
import { bandFor, vennSvg } from './score-card.js';
import { CATEGORIES, STARTER_PROMPTS, findBankQuestion } from './question-bank.js';

setupBanner();

const SLUG_RE = /^[a-z0-9][a-z0-9-]{1,28}[a-z0-9]$/;
const MAX_QUESTIONS = 30;
const MIN_TO_PUBLISH = 3;

const params = new URLSearchParams(location.search);
let quizId = params.get('id');
let originalSlug = null;
let publishedInDb = false;
// Whether the database has the "Show my quiz to people near me" column yet
// (supabase/explore.sql). Until it does, the switch is only saved when on.
let exploreInDb = false;
let quiz = {
  display_name: '', slug: '', headline: '', intro: '', min_age: 18, max_age: 99, seeking: 'both', threshold: 70,
  contact_methods: ['instagram', 'x'], notify_by_email: true, is_published: false, in_explore: false,
};
let questions = [];
let dirty = false;
let saving = false;
let slugTouched = false;
let slugState = 'idle';
let slugTimer = null;
let slugSeq = 0;
let bankCat = CATEGORIES[0].id;
let nudgedDraft = false;

// The editor is split into steps; only one shows at a time. Each step's
// name is also the page's #hash, so /builder.html?id=…#publish opens Publish.
const STEPS = ['basics', 'who', 'questions', 'matches', 'publish'];
let step = 0;
let openQid = null;           // the question open for editing; the rest show as a list
let bankOpen = false;         // smaller screens: the ideas show in place of the list
const qErrors = new Map();    // question id -> what to fix, after a save attempt
const CHECK_SVG = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg>';

const ICON_GO = '<span class="tl-arrow" aria-hidden="true"><svg viewBox="0 0 24 24"><path d="M5 12h14M13 6l6 6-6 6"/></svg></span>';
// With room, the open question sits beside the list; otherwise it takes its place.
const wide = window.matchMedia('(min-width: 1200px)');

const uid = () => {
  if (window.crypto?.randomUUID) return crypto.randomUUID();
  const b = crypto.getRandomValues(new Uint8Array(16));
  b[6] = (b[6] & 0x0f) | 0x40; b[8] = (b[8] & 0x3f) | 0x80;
  const h = [...b].map((x) => x.toString(16).padStart(2, '0')).join('');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
};

const linkPrefix = () => quizLink('').replace(/^https?:\/\//, '');

const session = await requireSession();
let myState = stateFromUser(session.user); // "Your state", saved on the account (setupState)
if (session) init();

const problem = (title, text, action) =>
  `<section class="tl-tile tl-tile--pink q-main"><div class="q-text"><h1>${title}</h1><p>${text}</p>${action}</div></section>`;

// ---------------------------------------------------------------- load
async function init() {
  $('#slug-prefix').textContent = linkPrefix();

  if (quizId) {
    const [qRes, qsRes] = await Promise.all([
      sb.from('quizzes').select('*').eq('id', quizId).maybeSingle(),
      sb.from('questions').select('id, prompt, options, accepted, importance, position').eq('quiz_id', quizId).order('position'),
    ]);
    if (qRes.error || qsRes.error) {
      $('#loading').innerHTML = problem('Couldn’t load this quiz', 'Check your connection and try again.', '<button type="button" class="tl-btn" onclick="location.reload()">Try again</button>');
      return;
    }
    if (!qRes.data) {
      $('#loading').innerHTML = problem('Quiz not found', 'It may have been deleted.', '<a class="tl-btn" href="/dashboard.html">Back to dashboard</a>');
      return;
    }
    exploreInDb = 'in_explore' in qRes.data;
    quiz = { ...quiz, ...qRes.data, headline: qRes.data.headline || '', intro: qRes.data.intro || '' };
    originalSlug = quiz.slug;
    publishedInDb = quiz.is_published;
    slugTouched = true;
    slugState = 'ok';
    questions = (qsRes.data || []).map((x) => ({
      id: x.id, prompt: x.prompt, options: [...x.options], accepted: [...x.accepted], importance: x.importance,
    }));
    $('#danger').hidden = false;
    document.title = `Edit: ${quiz.display_name}`;
  }

  fillForm();
  renderQuestions();
  renderBank();
  wire();
  $('#loading').hidden = true;
  $('#builder').hidden = false;
  $$('.q-prompt').forEach(autosize);
  let resizeTimer;
  window.addEventListener('resize', () => {
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(() => $$('.q-prompt').forEach(autosize), 150);
  });
  if (quizId) setSlugStatus('ok', 'This is your current link.');
  updateSaveBar();
  const fromHash = STEPS.indexOf(location.hash.slice(1));
  goStep(fromHash >= 0 ? fromHash : (quizId ? STEPS.indexOf('questions') : 0), { scroll: false });
}

// ---------------------------------------------------------------- steps
function stepDone(k) {
  switch (STEPS[k]) {
    case 'basics': return !!quiz.display_name.trim() && slugState === 'ok';
    case 'who': return Number.isInteger(quiz.min_age) && Number.isInteger(quiz.max_age)
      && quiz.min_age >= 18 && quiz.max_age <= 99 && quiz.min_age <= quiz.max_age;
    case 'questions': return questions.length >= MIN_TO_PUBLISH && questions.every((q) => !questionError(q));
    case 'matches': return quiz.contact_methods.length > 0;
    case 'publish': return publishedInDb && $('#is_published').checked;
    default: return false;
  }
}

function updateSteps() {
  const bar = $('#bd-steps');
  if (!bar) return;
  $$('.bd-step', bar).forEach((b, k) => {
    const on = k === step;
    const done = !on && stepDone(k);
    b.classList.toggle('is-on', on);
    b.classList.toggle('is-past', k < step);
    b.classList.toggle('is-done', done);
    if (on) b.setAttribute('aria-current', 'step'); else b.removeAttribute('aria-current');
    b.querySelector('.bd-dot').innerHTML = done ? CHECK_SVG : String(k + 1);
  });
  updateHead();
}

// The coloured tile: what this screen is, and where Back goes.
function updateHead() {
  const name = STEPS[step];
  const i = name === 'questions' ? questions.findIndex((q) => q.id === openQid) : -1;
  const inBank = name === 'questions' && bankOpen && i < 0;
  const inside = !wide.matches && (i >= 0 || inBank); // a screen within the Questions step
  const live = publishedInDb;
  const n = questions.length;
  const short = n < MIN_TO_PUBLISH;
  const count = `${n} of ${MAX_QUESTIONS}`;
  const [title, sub] = {
    basics: ['The basics', 'What people see when they open your link.'],
    who: ['Who are you looking for?', 'Anyone outside this won’t match. Everyone must be 18 or older.'],
    questions: ['Your questions', `${count}. ${short ? `You need at least ${MIN_TO_PUBLISH} to go live. ` : ''}The answers you’d accept stay private.`],
    matches: ['How can they reach you?', 'Only people who match are asked.'],
    publish: live
      ? ['Your quiz is live', dirty ? 'Anyone with your link can take it. Save to update what they see.'
        : `Send it to someone. If you two line up, ${quiz.notify_by_email ? 'you’ll hear from us' : 'you’ll see it on your dashboard'}.`]
      : short ? ['Almost there', `You need at least ${MIN_TO_PUBLISH} questions to go live. You have ${n}.`]
        : ['Ready to go live?', 'Only you can see your quiz for now.'],
  }[name];
  $('#page-title').textContent = inside ? (inBank ? 'Need an idea?' : `Question ${i + 1}`) : title;
  $('#page-sub').textContent = sub;
  $('#page-sub').hidden = inside;
  $('#back-label').textContent = inside ? (inBank || !bankOpen ? 'Your questions' : 'Ideas') : (step === 0 || (name === 'publish' && live) ? 'Dashboard' : 'Back');
  $('#bd-count').textContent = inside ? '' : name === 'publish' && live ? 'Live' : `${STEPS[step][0].toUpperCase()}${STEPS[step].slice(1)}, ${step + 1} of ${STEPS.length}`;
  const form = $('#builder');
  form.classList.toggle('is-inside', inside);
  form.classList.toggle('is-editing', i >= 0);
  form.classList.toggle('is-bank', inBank);
  form.classList.toggle('is-live', name === 'publish' && live);
  const coral = inside || (name === 'publish' && live);
  $('#head').classList.toggle('tl-tile--coral', coral);
  $('#head').classList.toggle('tl-tile--pink', !coral);
}

function goBack() {
  if ($('#builder').classList.contains('is-inside')) {
    if (openQid && questions.some((q) => q.id === openQid)) closeQuestion();
    else closeBank();
  } else if (step === 0 || $('#builder').classList.contains('is-live')) location.href = '/dashboard.html';
  else goStep(step - 1);
}

// A new screen starts at the top, with its title read out.
function toTop() {
  window.scrollTo({ top: 0 });
  $('#page-title').focus({ preventScroll: true });
}

function goStep(k, { scroll = true } = {}) {
  if (!(k >= 0)) return;
  step = Math.min(STEPS.length - 1, k);
  if (scroll) { openQid = null; bankOpen = false; renderQuestions(); }
  askOffline(false);
  $$('.bd-pane').forEach((pane) => { pane.hidden = pane.dataset.step !== STEPS[step]; });
  updateSteps();
  if (STEPS[step] === 'questions') $$('.q-prompt, .q-opt-input').forEach(autosize); // measured once visible
  history.replaceState(null, '', `${location.pathname}${location.search}#${STEPS[step]}`);
  if (scroll) toTop();
}

const stepOf = (el) => STEPS.indexOf(el?.closest('[data-step]')?.dataset.step);

// The score circles move together as the slider goes up, in the colour people will see.
function showThreshold() {
  const v = quiz.threshold;
  const band = bandFor(v);
  $('#threshold-value').textContent = `${v}%`;
  $('#threshold-venn').innerHTML = vennSvg(v);
  // The circles keep the score's colours; the card itself stays a calm dark tile.
  $('#threshold-card').style.cssText = '';
  $('#threshold').style.setProperty('--at', `${((v - 40) / 60) * 100}%`);
}

function setSeeking(value) {
  quiz.seeking = value;
  $$('#seeking [data-seeking]').forEach((b) => {
    const on = b.dataset.seeking === value;
    b.setAttribute('aria-checked', String(on));
    b.setAttribute('aria-pressed', String(on));
    b.tabIndex = on ? 0 : -1;
  });
}

function fillForm() {
  $('#display_name').value = quiz.display_name;
  $('#slug').value = quiz.slug;
  $('#headline').value = quiz.headline;
  $('#intro').value = quiz.intro;
  $('#min_age').value = quiz.min_age;
  $('#max_age').value = quiz.max_age;
  setSeeking(quiz.seeking || 'both');
  $('#threshold').value = quiz.threshold;
  showThreshold();
  METHOD_ORDER.forEach((m) => { $(`#m-${m}`).checked = quiz.contact_methods.includes(m); });
  $('#notify').checked = quiz.notify_by_email;
  $('#in_explore').checked = !!quiz.in_explore;
  $('#explore-stopped').hidden = !(quiz.in_explore && quiz.explore_hidden);
  showStateRow();
  $('#is_published').checked = quiz.is_published;
  updateHeadlinePlaceholder();
}

function updateHeadlinePlaceholder() {
  $('#headline').placeholder = `Are you a match for ${quiz.display_name.trim() || 'me'}?`;
}

// ---------------------------------------------------------------- events
function wire() {
  const form = $('#builder');

  $('#display_name').addEventListener('input', (e) => {
    quiz.display_name = e.target.value;
    clearFieldError('display_name');
    updateHeadlinePlaceholder();
    if (!slugTouched) {
      quiz.slug = slugify(quiz.display_name);
      $('#slug').value = quiz.slug;
      scheduleSlugCheck();
    }
    markDirty();
  });

  $('#slug').addEventListener('input', (e) => {
    slugTouched = true;
    const cleaned = e.target.value.toLowerCase().replace(/[^a-z0-9-]+/g, '-').replace(/-{2,}/g, '-').slice(0, 30);
    if (cleaned !== e.target.value) e.target.value = cleaned;
    quiz.slug = cleaned;
    scheduleSlugCheck();
    markDirty();
  });

  $('#headline').addEventListener('input', (e) => { quiz.headline = e.target.value; markDirty(); });
  $('#intro').addEventListener('input', (e) => { quiz.intro = e.target.value; markDirty(); });

  ['min_age', 'max_age'].forEach((id) => $(`#${id}`).addEventListener('input', (e) => {
    quiz[id] = e.target.value === '' ? null : Number(e.target.value);
    $('#e-age').hidden = true;
    $('#min_age').classList.remove('invalid');
    $('#max_age').classList.remove('invalid');
    markDirty();
  }));

  $$('#seeking [data-seeking]').forEach((b) => b.addEventListener('click', () => {
    if (quiz.seeking === b.dataset.seeking) return;
    setSeeking(b.dataset.seeking);
    markDirty();
  }));
  $('#seeking').addEventListener('keydown', (e) => {
    const order = ['male', 'female', 'both'];
    const step = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[e.key];
    if (!step) return;
    e.preventDefault();
    const next = order[(order.indexOf(quiz.seeking) + step + order.length) % order.length];
    setSeeking(next);
    $(`#seeking [data-seeking="${next}"]`).focus();
    markDirty();
  });

  $('#threshold').addEventListener('input', (e) => {
    quiz.threshold = Number(e.target.value);
    showThreshold();
    markDirty();
  });

  METHOD_ORDER.forEach((m) => $(`#m-${m}`).addEventListener('change', () => {
    quiz.contact_methods = METHOD_ORDER.filter((x) => $(`#m-${x}`).checked);
    $('#e-methods').hidden = true;
    markDirty();
  }));

  $('#notify').addEventListener('change', (e) => { quiz.notify_by_email = e.target.checked; markDirty(); });
  $('#in_explore').addEventListener('change', (e) => { quiz.in_explore = e.target.checked; markDirty(); showStateRow(); });
  setupState();
  $('#publish').addEventListener('click', () => setLive(true));
  $('#offline').addEventListener('click', () => { askOffline(true); $('#offline-no').focus(); });
  $('#offline-no').addEventListener('click', () => { askOffline(false); $('#offline').focus(); });
  $('#offline-yes').addEventListener('click', () => setLive(false));
  $('#back').addEventListener('click', goBack);
  wide.addEventListener('change', () => { updateHead(); $$('.q-prompt, .q-opt-input').forEach(autosize); });
  $('#pub-copy').addEventListener('click', async () => {
    toast((await copyText($('#pub-link-input').value)) ? 'Link copied' : 'Couldn’t copy. Select the link and copy it.');
  });
  // Steps, the Next buttons and the summary's rows.
  form.addEventListener('click', (e) => {
    const go = e.target.closest('[data-go]');
    if (!go) return;
    e.preventDefault();
    goStep(Number(go.dataset.go));
  });

  form.addEventListener('submit', save);
  form.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && (e.target.tagName === 'INPUT' || e.target.classList.contains('q-prompt') || e.target.classList.contains('q-opt-input'))) e.preventDefault();
  });

  $('#add-starter').addEventListener('click', addStarterSet);
  $('#add-custom').addEventListener('click', () => {
    addQuestion({ prompt: '', options: ['Yes', 'No'] }, { focusPrompt: true });
  });
  $('#toggle-bank').addEventListener('click', () => {
    openQid = null;
    bankOpen = true;
    renderQuestions();
    if (wide.matches) $('#bank-cats button').focus(); else toTop();
  });
  $('#close-bank').addEventListener('click', closeBank);

  $('#q-edit').addEventListener('input', onQuestionInput);
  $('#q-pane').addEventListener('click', onQuestionClick);

  $('#delete-quiz').addEventListener('click', confirmDelete);

  window.addEventListener('beforeunload', (e) => {
    if (dirty) { e.preventDefault(); e.returnValue = ''; }
  });
}

function markDirty() {
  dirty = true;
  updateSaveBar();
}

function updateSaveBar() {
  $('#save-status').textContent = saving ? 'Saving…' : !quizId ? 'Not saved yet' : `${publishedInDb ? 'Live' : 'Draft'}, ${dirty ? 'not saved' : 'all saved'}`;
  const preview = $('#preview');
  preview.hidden = !quizId || !originalSlug;
  if (!preview.hidden) preview.href = quizLink(originalSlug);
  updatePublishPanel();
  updateSteps();
}

// The Publish step: a summary while it's a draft, the link once it's live.
function updatePublishPanel() {
  const short = questions.length < MIN_TO_PUBLISH;
  $('#publish').hidden = short;
  $('#publish').disabled = saving;
  $('#need-questions').hidden = !short;
  $('#offline-yes').disabled = saving;
  if (publishedInDb && originalSlug) $('#pub-link-input').value = quizLink(originalSlug);

  const breakers = questions.filter((q) => q.importance === 'dealbreaker').length;
  const name = quiz.display_name.trim();
  const who = { male: 'Men', female: 'Women', both: 'Everyone' }[quiz.seeking] || 'Everyone';
  const rows = [
    [0, name ? `${name}’s quiz` : 'No name yet', quiz.slug ? `${linkPrefix()}${quiz.slug}` : 'No link yet'],
    [1, `${who}, ${quiz.min_age ?? '?'} to ${quiz.max_age ?? '?'}`, `${quiz.threshold}% or more`],
    [2, `${questions.length} question${questions.length === 1 ? '' : 's'}`, `${breakers || 'No'} dealbreaker${breakers === 1 ? '' : 's'}`],
    [3, 'Matches reach you on', quiz.contact_methods.map((m) => CONTACT_METHODS[m].label).join(', ') || 'Nothing picked'],
  ];
  $('#summary').innerHTML = rows.map(([k, a, b]) =>
    `<button type="button" class="tl-row c-sum" data-go="${k}"><span>${escapeHtml(a)}</span><span>${escapeHtml(b)}</span></button>`).join('');
}

function askOffline(on) {
  $('#offline-ask').hidden = !on;
  $('#live-actions').hidden = on;
}

// Publish and Take offline save everything at once. If the save doesn't go
// through, it goes back to how it was, so a later Save can't publish by surprise.
async function setLive(want) {
  if (saving) return;
  $('#is_published').checked = want;
  quiz.is_published = want;
  await save();
  if (publishedInDb !== want) {
    $('#is_published').checked = publishedInDb;
    quiz.is_published = publishedInDb;
    updateSaveBar();
  }
}

function showPublishPanel() {
  goStep(STEPS.indexOf('publish'));
}

// ---------------------------------------------------------------- slug
function setSlugStatus(state, text) {
  slugState = state;
  const el = $('#slug-status');
  el.textContent = text;
  el.classList.toggle('good', state === 'ok');
  el.classList.toggle('bad', state === 'taken' || state === 'invalid');
  $('#slug-wrap').classList.toggle('invalid', state === 'taken' || state === 'invalid');
  updateSteps();
}

function scheduleSlugCheck() {
  clearTimeout(slugTimer);
  const s = quiz.slug;
  slugSeq += 1;
  if (!s) { setSlugStatus('invalid', 'Pick a link name.'); return; }
  if (!SLUG_RE.test(s)) {
    setSlugStatus('invalid', s.length < 3 ? 'Use at least 3 characters.' : 'Letters, numbers and dashes only, not starting or ending with a dash.');
    return;
  }
  if (s === originalSlug) { setSlugStatus('ok', 'This is your current link.'); return; }
  setSlugStatus('checking', 'Checking…');
  const seq = slugSeq;
  slugTimer = setTimeout(async () => {
    const { data, error } = await sb.rpc('slug_available', { p_slug: s });
    if (seq !== slugSeq) return;
    if (error) { setSlugStatus('idle', ''); return; }
    if (data) setSlugStatus('ok', `${linkPrefix()}${s} is available`);
    else setSlugStatus('taken', 'That link is taken. Try another.');
  }, 350);
}

// ---------------------------------------------------------------- questions
function renderList() {
  $('#q-list').innerHTML = questions.length ? questions.map(questionRow).join('')
    : '<h3>No questions yet</h3><p class="tl-quiet">Start with a ready-made set, browse ideas, or write your own.</p>';
}

function renderQuestions() {
  $('#add-starter').hidden = questions.length > 0;
  $('#add-custom').disabled = questions.length >= MAX_QUESTIONS;
  renderList();
  const i = questions.findIndex((q) => q.id === openQid);
  if (i < 0) openQid = null;
  $('#q-edit').innerHTML = i < 0 ? '' : questionEditor(questions[i], i);
  renderBank();
  updateHead();
  $$('.q-prompt, .q-opt-input').forEach(autosize);
}

function openQuestion(id, { write = false } = {}) {
  openQid = id;
  renderQuestions();
  if (!wide.matches) toTop();
  // On a phone the keyboard only opens straight away for a question they're writing.
  if (write || wide.matches) $('#q-edit [data-field="prompt"]').focus({ preventScroll: true });
}

function closeQuestion() {
  const id = openQid;
  openQid = null;
  renderQuestions();
  if (wide.matches || !bankOpen) showRow(id); else toTop();
}

function closeBank() {
  bankOpen = false;
  renderQuestions();
  toTop();
}

// Back to the list where they left it.
function showRow(id) {
  const row = $(`#q-list [data-qid="${id}"]`);
  row?.scrollIntoView({ block: wide.matches ? 'nearest' : 'center' });
  row?.focus({ preventScroll: true });
}

function answersSummary(q) {
  const joined = q.options.map((o) => o.trim()).filter(Boolean).join(' · ');
  return joined && joined.length <= 34 ? joined : `${q.options.length} answers, ${q.accepted.length} you’d accept`;
}
function questionRow(q, i) {
  const err = qErrors.get(q.id);
  const open = q.id === openQid;
  return `
    <button type="button" class="tl-row c-q${open ? ' on' : ''}" data-qid="${q.id}" data-act="open"${open ? ' aria-current="true"' : ''}>
      <span class="c-num" aria-hidden="true">${i + 1}</span>
      <span class="c-qmain"><span class="mo-sr">Edit question ${i + 1}: </span>
        <span class="c-qtext">${q.prompt.trim() ? escapeHtml(q.prompt) : 'Untitled question'}</span>
        <span class="c-qmeta${err ? ' error-text' : ''}">${err ? escapeHtml(err) : `<span class="c-tag c-tag-${q.importance}">${IMPORTANCE[q.importance].label}</span>${escapeHtml(answersSummary(q))}`}</span>
      </span>
    </button>`;
}

// The open question: write it, its answers (they wrap), which you'd accept, and how much it matters.
function questionEditor(q, i) {
  const err = qErrors.get(q.id);
  return `
    <div class="c-edit" data-qid="${q.id}">
      <div class="c-tools">
        <h2 class="c-wide">Question ${i + 1}</h2>
        <button type="button" data-act="up" aria-label="Move question ${i + 1} up" ${i === 0 ? 'disabled' : ''}>↑</button>
        <button type="button" data-act="down" aria-label="Move question ${i + 1} down" ${i === questions.length - 1 ? 'disabled' : ''}>↓</button>
        <button type="button" class="c-remove" data-act="remove">Remove</button>
      </div>
      <p class="s-alert" data-err ${err ? '' : 'hidden'}>${escapeHtml(err || '')}</p>
      <textarea class="textarea q-prompt" data-field="prompt" rows="1" maxlength="200" placeholder="Ask something…" aria-label="Question ${i + 1}">${escapeHtml(q.prompt)}</textarea>
      <div>
        <p class="label">Which answers would you accept?</p>
        ${q.options.map((o, j) => `
        <div class="c-ans">
          <textarea class="q-opt-input" rows="1" data-field="option" data-j="${j}" maxlength="80" placeholder="Answer ${j + 1}" aria-label="Question ${i + 1}, answer ${j + 1}">${escapeHtml(o)}</textarea>
          <button type="button" class="c-yes" data-act="accept" data-j="${j}" aria-pressed="${q.accepted.includes(j)}"
                  aria-label="Accept answer ${j + 1}">${q.accepted.includes(j) ? 'I’d accept' : 'Not for me'}</button>
          <button type="button" class="c-x" data-act="remove-opt" data-j="${j}" aria-label="Remove answer ${j + 1}" ${q.options.length <= 2 ? 'disabled' : ''}>✕</button>
        </div>`).join('')}
        ${q.options.length < 6 ? '<button type="button" class="tl-text-btn c-add" data-act="add-opt">+ Add an answer</button>' : ''}
      </div>
      <div class="tl-field">
        <p class="label">How much does it matter?</p>
        <div class="tl-chips" role="group" aria-label="How much question ${i + 1} matters">
          ${Object.entries(IMPORTANCE).map(([k, v]) => `<button type="button" data-act="importance" data-k="${k}" aria-pressed="${q.importance === k}">${v.label}</button>`).join('')}
        </div>
        <p class="hint">${IMPORTANCE[q.importance].hint}</p>
      </div>
      <div class="c-next"><button type="button" class="tl-btn" data-act="close"><span>Done</span>${ICON_GO}</button></div>
    </div>`;
}

function autosize(el) {
  if (!el.offsetParent) return; // hidden: measure once visible
  el.style.height = 'auto';
  el.style.height = `${el.scrollHeight + 2}px`;
}

function findQ(el) {
  const card = el.closest('[data-qid]');
  if (!card) return {};
  const i = questions.findIndex((q) => q.id === card.dataset.qid);
  return { card, i, q: questions[i] };
}

function onQuestionInput(e) {
  const { card, q } = findQ(e.target);
  if (!q) return;
  if (e.target.dataset.field === 'prompt') {
    if (/\n/.test(e.target.value)) e.target.value = e.target.value.replace(/\s*\n+\s*/g, ' ');
    q.prompt = e.target.value;
    autosize(e.target);
  }
  if (e.target.dataset.field === 'option') {
    if (/\n/.test(e.target.value)) e.target.value = e.target.value.replace(/\s*\n+\s*/g, ' ');
    q.options[Number(e.target.dataset.j)] = e.target.value;
    autosize(e.target);
  }
  qErrors.delete(q.id);
  renderList();
  const err = card.querySelector('[data-err]');
  if (err) err.hidden = true;
  markDirty();
}

function onQuestionClick(e) {
  const btn = e.target.closest('[data-act]');
  if (!btn) return;
  const { i, q } = findQ(btn);
  if (!q) return;
  const j = Number(btn.dataset.j);

  if (btn.dataset.act === 'open') { openQuestion(q.id); return; }
  if (btn.dataset.act === 'close') { closeQuestion(); return; }
  qErrors.delete(q.id);

  switch (btn.dataset.act) {
    case 'accept':
      q.accepted = q.accepted.includes(j) ? q.accepted.filter((a) => a !== j) : [...q.accepted, j].sort((a, b) => a - b);
      break;
    case 'add-opt':
      if (q.options.length >= 6) return;
      q.options.push('');
      break;
    case 'remove-opt':
      if (q.options.length <= 2) return;
      q.options.splice(j, 1);
      q.accepted = q.accepted.filter((a) => a !== j).map((a) => (a > j ? a - 1 : a));
      break;
    case 'importance':
      q.importance = btn.dataset.k;
      break;
    case 'up':
      if (i > 0) [questions[i - 1], questions[i]] = [questions[i], questions[i - 1]];
      break;
    case 'down':
      if (i < questions.length - 1) [questions[i + 1], questions[i]] = [questions[i], questions[i + 1]];
      break;
    case 'remove':
      questions.splice(i, 1);
      if (openQid === q.id) openQid = null;
      markDirty();
      renderQuestions();
      toTop();
      toast('Question removed');
      return;
    default:
      return;
  }
  markDirty();
  const keepId = q.id;
  const act = btn.dataset.act;
  renderQuestions();

  // Put focus back somewhere sensible after re-rendering.
  const card = $(`#q-edit [data-qid="${keepId}"]`);
  if (!card) return;
  if (act === 'add-opt') {
    const inputs = $$('[data-field="option"]', card);
    inputs[inputs.length - 1]?.focus();
  } else if (act === 'up' || act === 'down') {
    (card.querySelector(`[data-act="${act}"]:not([disabled])`) || card.querySelector('[data-act="remove"]')).focus();
    if (wide.matches) $(`#q-list [data-qid="${keepId}"]`)?.scrollIntoView({ block: 'nearest' });
  } else if (act === 'accept') {
    card.querySelector(`[data-act="accept"][data-j="${j}"]`)?.focus();
  } else if (act === 'importance') {
    card.querySelector(`[data-act="importance"][data-k="${btn.dataset.k}"]`)?.focus();
  }
}

function addQuestion(base, { focusPrompt = false, quiet = false } = {}) {
  if (questions.length >= MAX_QUESTIONS) {
    toast(`You can have up to ${MAX_QUESTIONS} questions.`, 'error');
    return null;
  }
  const q = { id: uid(), prompt: base.prompt, options: [...base.options], accepted: [], importance: 'important' };
  questions.push(q);
  if (!quiet) openQuestion(q.id, { write: focusPrompt }); else renderQuestions();
  markDirty();
  return q;
}

function addStarterSet() {
  let added = 0;
  STARTER_PROMPTS.forEach((p) => {
    if (questions.some((q) => q.prompt === p)) return;
    const bank = findBankQuestion(p);
    if (bank && addQuestion(bank, { quiet: true })) added += 1;
  });
  if (added) {
    openQid = wide.matches ? questions.find((q) => q.accepted.length === 0)?.id ?? null : null;
    renderQuestions();
    toTop();
    toast(`Added ${added} questions. Now choose the answers you’d accept.`);
  }
}

// ---------------------------------------------------------------- bank
function renderBank() {
  const cats = $('#bank-cats');
  if (!cats) return;
  cats.innerHTML = CATEGORIES.map((c) =>
    `<button type="button" data-cat="${c.id}" aria-pressed="${bankCat === c.id}">${escapeHtml(c.name)}</button>`).join('');
  $$('[data-cat]', cats).forEach((b) => b.addEventListener('click', () => { bankCat = b.dataset.cat; renderBank(); }));

  const cat = CATEGORIES.find((c) => c.id === bankCat);
  $('#bank-items').innerHTML = cat.questions.map((q, k) => {
    const added = questions.some((x) => x.prompt.trim() === q.prompt);
    return `
      <div class="c-idea">
        <div><p class="c-qtext">${escapeHtml(q.prompt)}</p><small>${q.options.map(escapeHtml).join(' · ')}</small></div>
        <button type="button" class="tl-pill" data-bank="${k}" ${added ? 'disabled' : ''}>${added ? 'Added ✓' : 'Add'}</button>
      </div>`;
  }).join('');
  $$('[data-bank]').forEach((b) => b.addEventListener('click', () => {
    const q = cat.questions[Number(b.dataset.bank)];
    const added = addQuestion(q, { quiet: true });
    if (added) {
      openQuestion(added.id);
      toast('Added. Choose the answers you’d accept.');
    }
  }));
}

// ---------------------------------------------------------------- validation
function fieldError(id, msg) {
  const el = $(`#e-${id}`);
  if (el) { el.textContent = msg; el.hidden = false; }
  $(`#${id}`)?.classList.add('invalid');
}

function clearFieldError(id) {
  const el = $(`#e-${id}`);
  if (el) el.hidden = true;
  $(`#${id}`)?.classList.remove('invalid');
}

function questionError(q) {
  if (!q.prompt.trim()) return 'Write the question.';
  const opts = q.options.map((o) => o.trim());
  if (opts.some((o) => !o)) return 'Fill in every answer, or remove the empty one.';
  if (new Set(opts.map((o) => o.toLowerCase())).size !== opts.length) return 'Two answers are the same.';
  if (q.accepted.length === 0) return 'Choose at least one answer you’d accept.';
  return null;
}

function validateAll() {
  let firstBad = null;
  const flag = (el) => { if (!firstBad) firstBad = el; };

  if (!quiz.display_name.trim()) { fieldError('display_name', 'Add your name.'); flag($('#display_name')); }

  if (slugState === 'taken' || slugState === 'invalid' || !SLUG_RE.test(quiz.slug)) {
    if (slugState !== 'taken') setSlugStatus('invalid', quiz.slug ? 'Letters, numbers and dashes only, 3–30 characters.' : 'Pick a link name.');
    flag($('#slug'));
  }

  const lo = quiz.min_age;
  const hi = quiz.max_age;
  if (!Number.isInteger(lo) || !Number.isInteger(hi) || lo < 18 || hi > 99 || lo > hi) {
    $('#e-age').textContent = lo < 18 ? 'Everyone must be 18 or older.' : 'Use ages from 18 to 99, youngest first.';
    $('#e-age').hidden = false;
    $('#min_age').classList.add('invalid');
    $('#max_age').classList.add('invalid');
    flag($('#min_age'));
  }

  if (quiz.contact_methods.length === 0) {
    $('#e-methods').textContent = 'Pick at least one way for matches to reach you.';
    $('#e-methods').hidden = false;
    flag($('#m-instagram'));
  }

  qErrors.clear();
  questions.forEach((q) => { const msg = questionError(q); if (msg) qErrors.set(q.id, msg); });
  if (qErrors.size) {
    const badId = questions.find((q) => qErrors.has(q.id)).id;
    if (!firstBad) openQid = badId;
    renderQuestions();
    flag($('#q-edit [data-field="prompt"]') || $(`#q-list [data-qid="${badId}"]`));
  } else {
    renderQuestions();
  }

  if ($('#is_published').checked && questions.length < MIN_TO_PUBLISH && !firstBad) {
    toast(`Add at least ${MIN_TO_PUBLISH} questions before publishing.`, 'error');
    flag($('#add-custom'));
  }

  if (firstBad) {
    goStep(stepOf(firstBad), { scroll: false });
    if (STEPS[step] === 'questions') $$('.q-prompt, .q-opt-input').forEach(autosize);
    firstBad.scrollIntoView({ behavior: 'smooth', block: 'center' });
    firstBad.focus({ preventScroll: true });
    return false;
  }
  return true;
}

// ---------------------------------------------------------------- save
// "Your state" (people in Nigeria, or anyone who already saved one), under the
// Explore switch while it's on. It's saved on the account straight away, not
// with the quiz: it's the same for all their quizzes (lib.js saveStateToAccount).
function showStateRow() {
  $('#state-row').hidden = !(quiz.in_explore && (inNigeria() || myState));
}
function setupState() {
  const sel = $('#my-state');
  sel.innerHTML = stateOptions(myState, 'Not saying');
  showStateRow();
  sel.addEventListener('change', async () => {
    const pick = sel.value || null;
    if (!(await saveStateToAccount(pick))) {
      toast('Couldn\u2019t save your state. Try again.', 'error');
      sel.value = myState || '';
      return;
    }
    myState = pick;
    toast(pick ? `Saved. Your quiz shows under ${stateName(pick)} in Explore within a few minutes.` : 'Removed. Your quiz no longer shows a state.');
  });
}

async function save(e) {
  e?.preventDefault();
  if (saving) return;
  if (!validateAll()) return;

  saving = true;
  $('#save').disabled = true;
  updateSaveBar();

  // Creators can save a limited number of times a day. Check first, so a
  // save is never left half done.
  const { data: quota } = await sb.rpc('save_quota');
  if (quota && quota.limit !== null && quota.used >= quota.limit) {
    toast(`You’ve saved ${quota.limit} times today, the daily limit. Your changes are still here; save them tomorrow.`, 'error');
    saving = false;
    $('#save').disabled = false;
    updateSaveBar();
    return;
  }

  const wantLive = $('#is_published').checked;
  const fields = {
    display_name: quiz.display_name.trim(),
    slug: quiz.slug,
    headline: quiz.headline.trim() || null,
    intro: quiz.intro.trim() || null,
    min_age: quiz.min_age,
    max_age: quiz.max_age,
    seeking: quiz.seeking || 'both',
    threshold: quiz.threshold,
    contact_methods: quiz.contact_methods,
    notify_by_email: quiz.notify_by_email,
  };
  // New quizzes start with it off in the database, so it only needs sending when on.
  if (exploreInDb || quiz.in_explore) fields.in_explore = !!quiz.in_explore;

  try {
    if (!quizId) {
      const { data, error } = await sb.from('quizzes').insert({ ...fields, is_published: false }).select('id').single();
      if (error) throw error;
      quizId = data.id;
      history.replaceState(null, '', `/builder.html?id=${quizId}#${STEPS[step]}`);
      $('#danger').hidden = false;
    } else {
      const { error } = await sb.from('quizzes').update(wantLive ? fields : { ...fields, is_published: false }).eq('id', quizId);
      if (error) throw error;
    }

    const payload = questions.map((q) => ({
      id: q.id,
      prompt: q.prompt.trim(),
      options: q.options.map((o) => o.trim()),
      accepted: [...new Set(q.accepted)].sort((a, b) => a - b),
      importance: q.importance,
    }));
    const { error: qErr } = await sb.rpc('save_questions', { p_quiz_id: quizId, p_questions: payload });
    if (qErr) throw qErr;

    if (wantLive && !publishedInDb) {
      const { error } = await sb.from('quizzes').update({ is_published: true }).eq('id', quizId);
      if (error) throw error;
    }

    const justPublished = wantLive && !publishedInDb;
    const justUnpublished = !wantLive && publishedInDb;
    publishedInDb = wantLive;
    originalSlug = quiz.slug;
    setSlugStatus('ok', 'This is your current link.');
    dirty = false;
    if (justPublished) {
      showPublishPanel();
      toast('Your quiz is live! Copy your link and share it.');
    } else if (justUnpublished) {
      askOffline(false);
      toast('Your quiz is offline now.');
    } else if (wantLive) {
      toast('Saved');
    } else if (questions.length >= MIN_TO_PUBLISH) {
      toast('Saved as a draft. Nobody can see it until you publish it.');
      if (!nudgedDraft) { nudgedDraft = true; showPublishPanel(); }
    } else {
      toast(`Saved as a draft. Add at least ${MIN_TO_PUBLISH} questions to go live.`);
    }
  } catch (err) {
    handleSaveError(err);
  } finally {
    saving = false;
    $('#save').disabled = false;
    updateSaveBar();
  }
}

function handleSaveError(err) {
  const msg = String(err?.message || '');
  if (err?.code === '23505' || /duplicate key.*slug/i.test(msg)) {
    setSlugStatus('taken', 'That link is taken. Try another.');
    goStep(STEPS.indexOf('basics'), { scroll: false });
    $('#slug').scrollIntoView({ behavior: 'smooth', block: 'center' });
    $('#slug').focus({ preventScroll: true });
    toast('That link is already taken.', 'error');
  } else if (/slug/i.test(msg) && err?.code === '23514') {
    setSlugStatus('invalid', 'That link name isn’t allowed. Try another.');
    toast('That link name isn’t allowed.', 'error');
  } else if (/daily_save_limit/i.test(msg)) {
    toast('You’ve reached today’s save limit. Your changes are still here; save them tomorrow.', 'error');
  } else if (/up to 5 quizzes/i.test(msg)) {
    toast('You can have up to 5 quizzes.', 'error');
  } else if (/JWT|not authenticated|permission/i.test(msg)) {
    toast('You’ve been signed out. Sign in again to save.', 'error');
  } else {
    toast('Couldn’t save. Check your connection and try again.', 'error');
    console.error(err);
  }
}

// ---------------------------------------------------------------- delete
function confirmDelete() {
  const wrap = $('#delete-wrap');
  wrap.innerHTML = `
    <p><b>Delete this quiz and all its matches?</b></p>
    <button type="button" class="tl-pill tl-pill--solid" id="del-yes">Yes, delete</button>
    <button type="button" class="tl-pill" id="del-no">Keep it</button>`;
  $('#del-no').onclick = () => {
    wrap.innerHTML = '<button type="button" class="tl-pill" id="delete-quiz">Delete quiz</button>';
    $('#delete-quiz').onclick = confirmDelete;
  };
  $('#del-yes').onclick = async () => {
    $('#del-yes').disabled = true;
    const { error } = await sb.from('quizzes').delete().eq('id', quizId);
    if (error) { toast('Couldn’t delete. Try again.', 'error'); $('#del-yes').disabled = false; return; }
    dirty = false;
    location.href = '/dashboard.html';
  };
}
