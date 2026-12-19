// Explore: browse live quizzes from people who switched on "Show my quiz to
// people near me", filtered by the visitor's age (and gender, if they say) and
// by country. Uses browse_quizzes() in supabase/browse.sql.
import { sb, CONFIG, $, $$, escapeHtml, storage, quizLink, setupBanner } from './lib.js';

const session = storage('session');
const PAGE = 12;
const ME_KEY = 'explore-me';    // { age, gender } for this browser tab only
const SEED_KEY = 'explore-seed'; // keeps the order the same while paging

setupBanner();
$$('[data-app-name]').forEach((el) => { el.textContent = CONFIG.APP_NAME; });
$('#year').textContent = new Date().getFullYear();

const app = $('#explore-app');
let me = session.get(ME_KEY);       // set here, or by a quiz the visitor took in this tab
let country = null;                 // null = the visitor's own country, 'ALL' = everywhere
let loaded = [];
let total = 0;
let busy = false;

function seed() {
  let s = session.get(SEED_KEY);
  if (!s) {
    s = Math.random().toString(36).slice(2, 10);
    session.set(SEED_KEY, s);
  }
  return s;
}

// Quizzes this visitor has already taken in this browser.
function takenSlugs() {
  const out = [];
  try {
    for (let i = 0; i < localStorage.length; i += 1) {
      const k = localStorage.key(i);
      if (k && k.startsWith('taken:')) out.push(k.slice(6));
    }
  } catch { /* storage blocked */ }
  return out.slice(-200);
}

function regionName(code) {
  if (!code) return null;
  try { return new Intl.DisplayNames(['en'], { type: 'region' }).of(code) || code; } catch { return code; }
}

const count = (kind) => sb.rpc('count_explore', { p_kind: kind }).then(() => {}, () => {});

// ---------------------------------------------------------------- step 1: about you
function renderAboutYou(message = '') {
  const g = me?.gender ?? null;
  app.innerHTML = `
    <form class="panel explore-about" id="about" novalidate>
      <h2>First, a bit about you</h2>
      <p class="panel-sub">So we only show quizzes you could match. We don&rsquo;t save it.</p>
      <div class="explore-about-fields">
        <div class="field">
          <label for="age" class="field-label">How old are you?</label>
          <input id="age" class="input explore-age" type="number" inputmode="numeric" min="18" max="99" required value="${me?.age ?? ''}" aria-describedby="age-err">
        </div>
        <div class="field">
          <p class="field-label" id="gender-label">I&rsquo;m a <span class="optional">(optional)</span></p>
          <div class="seg" role="radiogroup" aria-labelledby="gender-label">
            <button type="button" role="radio" data-gender="male" aria-checked="${g === 'male'}" aria-pressed="${g === 'male'}">Man</button>
            <button type="button" role="radio" data-gender="female" aria-checked="${g === 'female'}" aria-pressed="${g === 'female'}">Woman</button>
            <button type="button" role="radio" data-gender="" aria-checked="${!g}" aria-pressed="${!g}">Skip</button>
          </div>
        </div>
      </div>
      <p id="age-err" class="error-text" ${message ? '' : 'hidden'}>${escapeHtml(message)}</p>
      <button type="submit" class="btn btn-primary">Show quizzes</button>
    </form>`;
  let picked = g;
  $$('[data-gender]', app).forEach((b) => b.addEventListener('click', () => {
    picked = b.dataset.gender || null;
    $$('[data-gender]', app).forEach((x) => {
      const on = x === b;
      x.setAttribute('aria-pressed', on);
      x.setAttribute('aria-checked', on);
    });
  }));
  $('#about').addEventListener('submit', (e) => {
    e.preventDefault();
    const v = Number($('#age').value);
    if (!Number.isInteger(v) || v < 1 || v > 120) {
      renderAboutYou('Enter your age in years.');
      $('#age').focus();
      return;
    }
    if (v < 18) {
      app.innerHTML = `<div class="panel empty"><h2>Compatible is for adults</h2><p class="panel-sub">You need to be 18 or older to take quizzes here.</p></div>`;
      return;
    }
    me = { age: Math.min(v, 99), gender: picked };
    session.set(ME_KEY, me);
    country = null;
    load(true);
  });
  $('#age').focus();
}

// ---------------------------------------------------------------- step 2: the quizzes
async function load(fresh) {
  if (busy) return;
  busy = true;
  if (fresh) {
    loaded = [];
    app.innerHTML = '<div class="spinner" role="status" aria-label="Loading"></div>';
  }
  const args = { p_country: country, p_age: me.age, p_exclude: takenSlugs(), p_seed: seed(), p_offset: loaded.length, p_limit: PAGE };
  if (me.gender) args.p_gender = me.gender;
  const { data, error } = await sb.rpc('browse_quizzes', args).then((r) => r, () => ({ error: true }));
  busy = false;
  if (error || !data) {
    app.innerHTML = `<div class="panel empty"><h2>Couldn&rsquo;t load quizzes</h2><p class="panel-sub">Check your connection and try again.</p><button type="button" class="btn btn-secondary" id="retry">Try again</button></div>`;
    $('#retry').onclick = () => load(true);
    return;
  }
  loaded = loaded.concat(data.quizzes || []);
  total = Number(data.total) || 0;
  render(data);
}

function countryOptions(data) {
  const mine = data.visitor_country;
  const list = (data.countries || []).slice();
  // The visitor's own country first, even with nothing in it yet.
  if (mine && !list.some((c) => c.code === mine)) list.unshift({ code: mine, n: 0 });
  list.sort((a, b) => (a.code === mine ? -1 : b.code === mine ? 1 : 0));
  const current = data.country; // null = all
  const opts = list.map((c) => `<option value="${escapeHtml(c.code)}" ${current === c.code ? 'selected' : ''}>${escapeHtml(regionName(c.code))} (${c.n})</option>`);
  opts.push(`<option value="ALL" ${current ? '' : 'selected'}>All countries (${Number(data.all_total) || 0})</option>`);
  return opts.join('');
}

function card(q, showCountry) {
  const n = Math.max(1, Number(q.questions) || 1);
  const mins = Math.max(1, Math.round((n * 10) / 60));
  const title = q.headline || `Are you a match for ${q.display_name}?`;
  const url = new URL(quizLink(q.slug));
  url.searchParams.set('from', 'browse');
  const place = showCountry && q.country ? ` &middot; ${escapeHtml(regionName(q.country))}` : '';
  return `<a class="browse-card" href="${escapeHtml(url.pathname + url.search)}">
      <span class="browse-name">${escapeHtml(q.display_name)}</span>
      <span class="browse-title">${escapeHtml(title)}</span>
      <span class="browse-meta">${n} questions &middot; about ${mins} min${place}</span>
    </a>`;
}

function render(data) {
  const here = data.country ? regionName(data.country) : null;
  const who = `${me.age}${me.gender === 'male' ? ' · man' : me.gender === 'female' ? ' · woman' : ''}`;
  let body;
  if (loaded.length) {
    body = `<div class="browse-grid">${loaded.map((q) => card(q, !data.country)).join('')}</div>
      ${loaded.length < total ? '<div class="browse-more"><button type="button" class="btn btn-secondary" id="more">Show more</button></div>' : ''}`;
  } else if (data.country && Number(data.all_total) > 0) {
    body = `<div class="panel empty">
        <h2>No quizzes from ${escapeHtml(here)} fit you yet</h2>
        <p class="panel-sub">There ${Number(data.all_total) === 1 ? 'is 1 quiz' : `are ${Number(data.all_total)} quizzes`} you could take from people in other countries.</p>
        <button type="button" class="btn btn-secondary" id="see-all">See all countries</button>
      </div>`;
  } else {
    body = `<div class="panel empty">
        <h2>No quizzes fit you yet</h2>
        <p class="panel-sub">New quizzes are added every day. Check back soon, or make your own so people can find you.</p>
      </div>`;
  }
  app.innerHTML = `
    <div class="browse-bar">
      <label class="browse-filter">
        <span class="field-label">Country</span>
        <select class="select" id="country">${countryOptions(data)}</select>
      </label>
      <p class="browse-who">Showing quizzes for ${escapeHtml(who)} &middot; <button type="button" class="link-btn" id="change">Change</button></p>
    </div>
    <p class="browse-count" role="status">${total === 1 ? '1 quiz' : `${total} quizzes`}${here ? ` from people in ${escapeHtml(here)}` : ''}</p>
    ${body}`;
  $('#country').addEventListener('change', (e) => { country = e.target.value; load(true); });
  $('#change').addEventListener('click', () => renderAboutYou());
  const more = $('#more');
  if (more) more.addEventListener('click', () => { more.disabled = true; load(false); });
  const seeAll = $('#see-all');
  if (seeAll) seeAll.addEventListener('click', () => { country = 'ALL'; load(true); });
}

// ---------------------------------------------------------------- start
(async () => {
  const { data } = await sb.auth.getSession();
  if (data?.session) {
    $('#nav-signin').textContent = 'Dashboard';
    $$('a[href="/login.html"]').forEach((a) => { a.href = '/dashboard.html'; });
  }
})();
count('browse_view');
if (me && Number(me.age) >= 18) load(true);
else renderAboutYou();
