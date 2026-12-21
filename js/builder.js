import {
  sb, CONFIG, $, $$, escapeHtml, slugify, quizLink, toast, copyText, requireSession, setupBanner, IMPORTANCE, METHOD_ORDER,
} from './lib.js';
import { CATEGORIES, STARTER_PROMPTS, findBankQuestion } from './question-bank.js';

setupBanner();
$$('[data-app-name]').forEach((el) => { el.textContent = CONFIG.APP_NAME; });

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
const qErrors = new Map();    // question id -> what to fix, after a save attempt
const CHECK_SVG = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg>';

const uid = () => {
  if (window.crypto?.randomUUID) return crypto.randomUUID();
  const b = crypto.getRandomValues(new Uint8Array(16));
  b[6] = (b[6] & 0x0f) | 0x40; b[8] = (b[8] & 0x3f) | 0x80;
  const h = [...b].map((x) => x.toString(16).padStart(2, '0')).join('');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
};

const linkPrefix = () => quizLink('').replace(/^https?:\/\//, '');

const session = await requireSession();
if (session) init();

// ---------------------------------------------------------------- load
async function init() {
  $('#slug-prefix').textContent = linkPrefix();

  if (quizId) {
    const [qRes, qsRes] = await Promise.all([
      sb.from('quizzes').select('*').eq('id', quizId).maybeSingle(),
      sb.from('questions').select('id, prompt, options, accepted, importance, position').eq('quiz_id', quizId).order('position'),
    ]);
    if (qRes.error || qsRes.error) {
      $('#loading').innerHTML = `<div class="panel empty"><h2>Couldn’t load this quiz</h2><p>Check your connection and try again.</p><button class="btn btn-primary" onclick="location.reload()">Try again</button></div>`;
      return;
    }
    if (!qRes.data) {
      $('#loading').innerHTML = `<div class="panel empty"><h2>Quiz not found</h2><p>It may have been deleted.</p><a class="btn btn-primary" href="/dashboard.html">Back to dashboard</a></div>`;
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
    $('#page-title').textContent = 'Edit your quiz';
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
  if (STEPS[step] === 'publish') $('#is_published').focus({ preventScroll: true });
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
    b.classList.toggle('is-done', done);
    if (on) b.setAttribute('aria-current', 'step'); else b.removeAttribute('aria-current');
    b.querySelector('.bd-dot').innerHTML = done ? CHECK_SVG : String(k + 1);
  });
  $('#bd-count').textContent = `Step ${step + 1} of ${STEPS.length}`;
}

function goStep(k, { scroll = true } = {}) {
  if (!(k >= 0)) return;
  step = Math.min(STEPS.length - 1, k);
  $$('.bd-pane').forEach((pane) => { pane.hidden = pane.dataset.step !== STEPS[step]; });
  updateSteps();
  if (STEPS[step] === 'questions') $$('.q-prompt, .q-opt-input').forEach(autosize); // measured once visible
  history.replaceState(null, '', `${location.pathname}${location.search}#${STEPS[step]}`);
  if (scroll) $('#bd-steps').scrollIntoView({ block: 'start', behavior: 'smooth' });
}

const stepOf = (el) => STEPS.indexOf(el?.closest('[data-step]')?.dataset.step);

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
  $('#threshold-value').textContent = `${quiz.threshold}%`;
  METHOD_ORDER.forEach((m) => { $(`#m-${m}`).checked = quiz.contact_methods.includes(m); });
  $('#notify').checked = quiz.notify_by_email;
  $('#in_explore').checked = !!quiz.in_explore;
  $('#explore-stopped').hidden = !(quiz.in_explore && quiz.explore_hidden);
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
    $('#threshold-value').textContent = `${quiz.threshold}%`;
    markDirty();
  });

  METHOD_ORDER.forEach((m) => $(`#m-${m}`).addEventListener('change', () => {
    quiz.contact_methods = METHOD_ORDER.filter((x) => $(`#m-${x}`).checked);
    $('#e-methods').hidden = true;
    markDirty();
  }));

  $('#notify').addEventListener('change', (e) => { quiz.notify_by_email = e.target.checked; markDirty(); });
  $('#in_explore').addEventListener('change', (e) => { quiz.in_explore = e.target.checked; markDirty(); });
  $('#is_published').addEventListener('change', (e) => { quiz.is_published = e.target.checked; markDirty(); });
  $('#pub-copy').addEventListener('click', async () => {
    toast((await copyText($('#pub-link-input').value)) ? 'Link copied' : 'Couldn’t copy. Select the link and copy it.');
  });
  $('#bar-pill').addEventListener('click', () => {
    goStep(STEPS.indexOf('publish'));
    $('#is_published').focus({ preventScroll: true });
  });
  // Step bar and the Back / Next buttons.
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
    const bank = $('#bank');
    bank.hidden = !bank.hidden;
    $('#toggle-bank').textContent = bank.hidden ? 'Browse question ideas' : 'Hide question ideas';
    if (!bank.hidden) bank.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  });
  $('#close-bank').addEventListener('click', () => {
    $('#bank').hidden = true;
    $('#toggle-bank').textContent = 'Browse question ideas';
  });

  $('#q-list').addEventListener('input', onQuestionInput);
  $('#q-list').addEventListener('click', onQuestionClick);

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
  const live = $('#is_published').checked;
  const status = $('#save-status');
  status.classList.toggle('dirty', dirty);
  status.textContent = saving ? 'Saving…' : dirty ? 'Unsaved changes' : quizId ? 'All changes saved' : 'Not saved yet';
  $('#save').textContent = live && !publishedInDb ? 'Save & publish' : 'Save';
  const preview = $('#preview');
  preview.hidden = !quizId || !originalSlug;
  if (!preview.hidden) preview.href = quizLink(originalSlug);
  updatePublishPanel();
  updateSteps();
}

function setPill(el, kind, text) {
  el.className = el.className.replace(/\bpill-(live|draft|pending)\b/g, '').trim();
  el.classList.add(`pill-${kind}`);
  el.textContent = text;
}

// The status card at the top: is the quiz live, and what's left to do.
function updatePublishPanel() {
  const want = $('#is_published').checked;
  const short = Math.max(0, MIN_TO_PUBLISH - questions.length);
  let state;
  let title;
  let sub;
  let pill;

  if (want && publishedInDb) {
    state = 'live'; pill = ['live', '● Live']; title = 'Your quiz is live';
    sub = dirty ? 'Anyone with your link can take it. Save to update what they see.' : 'Anyone with your link can take it.';
  } else if (want) {
    state = 'pending'; pill = ['pending', 'Not live yet']; title = 'Almost live';
    sub = short ? 'Add a few more questions, then save to go live.' : 'Save to put your quiz live and get your link.';
  } else if (publishedInDb) {
    state = 'pending'; pill = ['live', '● Live']; title = 'Taking your quiz offline';
    sub = 'Save to hide it. Your link will stop working until you switch it back on.';
  } else {
    state = 'draft'; pill = ['pending', 'Draft']; title = 'Your quiz is a draft';
    sub = 'Only you can see it. Switch on “Make it live”, then save, to get a link you can share.';
  }

  const panel = $('#publish-panel');
  panel.dataset.state = state;
  setPill($('#pub-pill'), ...pill);
  $('#pub-title').textContent = title;
  $('#pub-sub').textContent = sub;

  const check = $('#pub-check');
  check.hidden = publishedInDb || !short;
  check.textContent = `You need at least ${MIN_TO_PUBLISH} questions to go live. You have ${questions.length}.`;

  const showLink = want && publishedInDb && !!originalSlug;
  $('#pub-link').hidden = !showLink;
  if (showLink) $('#pub-link-input').value = quizLink(originalSlug);

  const pending = want !== publishedInDb && !(want && short);
  $('#pub-actions').hidden = !pending;
  $('#pub-save').textContent = want ? 'Save & publish' : 'Save & take offline';
  $('#pub-save').disabled = saving;

  setPill($('#bar-pill'), publishedInDb ? 'live' : 'pending', publishedInDb ? '● Live' : 'Draft');
}

function showPublishPanel() {
  goStep(STEPS.indexOf('publish'), { scroll: false });
  const panel = $('#publish-panel');
  panel.scrollIntoView({ behavior: 'smooth', block: 'start' });
  panel.classList.remove('pulse');
  void panel.offsetWidth; // restart the animation
  panel.classList.add('pulse');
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
    if (data) setSlugStatus('ok', `${linkPrefix()}${s} is free ✓`);
    else setSlugStatus('taken', 'That link is taken. Try another.');
  }, 350);
}

// ---------------------------------------------------------------- questions
function renderQuestions() {
  const host = $('#q-list');
  $('#q-count').textContent = questions.length ? `(${questions.length}/${MAX_QUESTIONS})` : '';
  $('#add-starter').hidden = questions.length > 0;
  $('#add-custom').disabled = questions.length >= MAX_QUESTIONS;

  if (questions.length === 0) {
    host.innerHTML = '<p class="hint">No questions yet. Start with a ready-made set, browse ideas, or write your own.</p>';
    renderBank();
    return;
  }

  host.innerHTML = questions.map((q, i) => (q.id === openQid ? questionEditor(q, i) : questionRow(q, i))).join('');
  $$('.q-prompt, .q-opt-input', host).forEach(autosize);
  renderBank();
}

// A closed question: its number, text, answers and how much it matters. Tap to edit.
function answersSummary(q) {
  const joined = q.options.map((o) => o.trim()).filter(Boolean).join(' · ');
  return joined && joined.length <= 34 ? joined : `${q.options.length} answers, ${q.accepted.length} you’d accept`;
}
function questionRow(q, i) {
  const err = qErrors.get(q.id);
  return `
    <div class="bd-qrow${err ? ' has-error' : ''}" data-qid="${q.id}">
      <button type="button" class="bd-qrow-btn" data-act="open" aria-expanded="false" aria-label="Edit question ${i + 1}${err ? `: ${escapeHtml(err)}` : ''}">
        <span class="bd-qnum" aria-hidden="true">${i + 1}</span>
        <span class="bd-qmain">
          <span class="bd-qtext">${q.prompt.trim() ? escapeHtml(q.prompt) : '<em>Untitled question</em>'}</span>
          <span class="bd-qmeta"><span class="bd-chip bd-chip-${q.importance}">${IMPORTANCE[q.importance].label}</span><span class="bd-qsub">${escapeHtml(err || answersSummary(q))}</span></span>
        </span>
        <svg class="bd-qgo" viewBox="0 0 24 24" aria-hidden="true"><path d="M9 6l6 6-6 6"/></svg>
      </button>
    </div>`;
}

// The open question: write it, its answers (they wrap), which you'd accept, and how much it matters.
function questionEditor(q, i) {
  return `
    <div class="q-card bd-qedit" data-qid="${q.id}">
      <div class="q-head">
        <span class="q-num">Question ${i + 1}</span>
        <div class="q-tools">
          <button type="button" class="icon-btn" data-act="up" aria-label="Move question ${i + 1} up" ${i === 0 ? 'disabled' : ''}>↑</button>
          <button type="button" class="icon-btn" data-act="down" aria-label="Move question ${i + 1} down" ${i === questions.length - 1 ? 'disabled' : ''}>↓</button>
          <button type="button" class="icon-btn" data-act="remove" aria-label="Remove question ${i + 1}">✕</button>
        </div>
      </div>
      <textarea class="textarea q-prompt" data-field="prompt" rows="1" maxlength="200" placeholder="Ask something…" aria-label="Question ${i + 1}">${escapeHtml(q.prompt)}</textarea>
      <p class="hint bd-ahint">For each answer, choose whether you’d accept it.</p>
      ${q.options.map((o, j) => `
        <div class="opt-row">
          <textarea class="input q-opt-input" rows="1" data-field="option" data-j="${j}" maxlength="80" placeholder="Answer ${j + 1}" aria-label="Question ${i + 1}, answer ${j + 1}">${escapeHtml(o)}</textarea>
          <button type="button" class="bd-accept" data-act="accept" data-j="${j}" aria-pressed="${q.accepted.includes(j)}"
                  aria-label="Accept answer ${j + 1}">${q.accepted.includes(j) ? 'I’d accept' : 'Not for me'}</button>
          <button type="button" class="icon-btn" data-act="remove-opt" data-j="${j}" aria-label="Remove answer ${j + 1}" ${q.options.length <= 2 ? 'disabled' : ''}>✕</button>
        </div>`).join('')}
      ${q.options.length < 6 ? '<button type="button" class="btn btn-ghost btn-sm" data-act="add-opt" style="margin-top:0.5rem">+ Add an answer</button>' : ''}
      <div class="q-foot">
        <div class="seg" role="group" aria-label="How much question ${i + 1} matters">
          ${Object.entries(IMPORTANCE).map(([k, v]) => `<button type="button" data-act="importance" data-k="${k}" aria-pressed="${q.importance === k}">${v.label}</button>`).join('')}
        </div>
        <span class="hint">${IMPORTANCE[q.importance].hint}</span>
      </div>
      <p class="error-text" data-err ${qErrors.get(q.id) ? '' : 'hidden'} style="margin-top:0.6rem">${escapeHtml(qErrors.get(q.id) || '')}</p>
      <div class="bd-qdone"><button type="button" class="btn btn-secondary btn-sm" data-act="close">Done</button></div>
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
  card.classList.remove('has-error');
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

  if (btn.dataset.act === 'open' || btn.dataset.act === 'close') {
    openQid = btn.dataset.act === 'open' ? q.id : null;
    renderQuestions();
    const card = $(`[data-qid="${q.id}"]`);
    if (openQid) {
      card.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
      card.querySelector('[data-field="prompt"]').focus({ preventScroll: true });
    } else card.querySelector('[data-act="open"]')?.focus();
    return;
  }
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
      toast('Question removed');
      break;
    default:
      return;
  }
  markDirty();
  const keepId = q.id;
  const act = btn.dataset.act;
  renderQuestions();

  // Put focus back somewhere sensible after re-rendering.
  const card = $(`[data-qid="${keepId}"]`);
  if (!card) return;
  if (act === 'add-opt') {
    const inputs = $$('[data-field="option"]', card);
    inputs[inputs.length - 1]?.focus();
  } else if (act === 'up' || act === 'down') {
    (card.querySelector(`[data-act="${act}"]:not([disabled])`) || card.querySelector('[data-act="remove"]')).focus();
    card.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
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
  if (!quiet || !openQid) openQid = q.id;
  markDirty();
  renderQuestions();
  if (!quiet) {
    const card = $(`[data-qid="${q.id}"]`);
    card.scrollIntoView({ behavior: 'smooth', block: 'center' });
    if (focusPrompt) card.querySelector('[data-field="prompt"]').focus({ preventScroll: true });
  }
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
    openQid = questions.find((q) => q.accepted.length === 0)?.id ?? openQid;
    renderQuestions();
    toast(`Added ${added} questions. Now choose the answers you’d accept.`);
    $('#q-list').scrollIntoView({ behavior: 'smooth', block: 'start' });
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
      <div class="bank-item">
        <div><p>${escapeHtml(q.prompt)}</p><small>${q.options.map(escapeHtml).join(' · ')}</small></div>
        <button type="button" class="btn ${added ? 'btn-ghost' : 'btn-secondary'} btn-sm" data-bank="${k}" ${added ? 'disabled' : ''}>${added ? 'Added ✓' : 'Add'}</button>
      </div>`;
  }).join('');
  $$('[data-bank]').forEach((b) => b.addEventListener('click', () => {
    const q = cat.questions[Number(b.dataset.bank)];
    const added = addQuestion(q, { quiet: true });
    if (added) {
      openQid = added.id;
      renderQuestions();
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
  if (q.accepted.length === 0) return 'Tick at least one answer you’d accept.';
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
    const card = $(`[data-qid="${qErrors.has(openQid) ? openQid : badId}"]`);
    card.classList.add('has-error');
    flag(card.querySelector('[data-field="prompt"]') || card.querySelector('[data-act="open"]'));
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
      $('#page-title').textContent = 'Edit your quiz';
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
      toast('Saved. Your quiz is live! Copy your link and share it.');
      showPublishPanel();
    } else if (justUnpublished) {
      toast('Saved. Your quiz is offline now.');
    } else if (wantLive) {
      toast('Saved');
    } else if (questions.length >= MIN_TO_PUBLISH) {
      toast('Saved as a draft. Nobody can see it until you make it live.');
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
    <span class="fine">Delete this quiz and all its matches?</span>
    <button type="button" class="btn btn-danger btn-sm" id="del-yes">Yes, delete</button>
    <button type="button" class="btn btn-ghost btn-sm" id="del-no">Keep it</button>`;
  $('#del-no').onclick = () => {
    wrap.innerHTML = '<button type="button" class="btn btn-danger btn-sm" id="delete-quiz">Delete quiz</button>';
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
