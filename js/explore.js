// Explore: browse live quizzes from people who switched on "Show my quiz to
// people near me", filtered by the visitor's age (and gender, if they say) and
// by country. Uses browse_quizzes() in supabase/browse.sql.
import {
  sb, CONFIG, $, $$, escapeHtml, storage, quizLink, setupBanner, tipChoice, rememberCountry, wireTipLinks, toast,
  aboutFromUser, saveAboutToAccount, GENDER_LETTER, currentUser,
} from './lib.js';
import { mountOffer, takeReturnCode, confirmReturn, waitingHtml, testerOffer, toppedUpToday } from './unlock.js';

const session = storage('session');
const local = storage();
const PAGE = 24; // the most browse_quizzes returns; each load costs about the same whatever the size
const ME_KEY = 'explore-me';    // { age, gender } for this browser tab only
const SEED_KEY = 'explore-seed'; // keeps the order the same while paging
const LIST_KEY = 'explore-list'; // the list as last loaded, for coming back to it
const FROM_KEY = 'explore-from'; // "Quizzes from": 'male', 'female' or everyone (null)
const LIST_MS = 10 * 60 * 1000;

setupBanner();
$$('[data-app-name]').forEach((el) => { el.textContent = CONFIG.APP_NAME; });
$('#year').textContent = new Date().getFullYear();

const app = $('#explore-app');
let me = session.get(ME_KEY);       // set here, or by a quiz the visitor took in this tab
let user = null;                    // the signed-in account, if any (its saved age wins over the tab's)
let from = ['male', 'female'].includes(session.get(FROM_KEY)) ? session.get(FROM_KEY) : null;
let country = null;                 // null = the visitor's own country, 'ALL' = everywhere
let loaded = [];
let total = 0;
let busy = false;
let tester = false;                 // a test account for paying for more (js/unlock.js)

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
      <p class="panel-sub">${user
        ? 'So we only show quizzes you could match. We&rsquo;ll remember it on your account, so Explore won&rsquo;t ask again. You can change it in your dashboard.'
        : 'So we only show quizzes you could match. We don&rsquo;t save it. Saved your age on your dashboard? <a class="link" href="/login.html">Sign in</a> and Explore won&rsquo;t ask.'}</p>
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
          ${user ? '<p class="field-hint">If you have a quiz, this shows on it in Explore as M or F.</p>' : ''}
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
    if (user) {
      // Keep a "don't show my gender" they chose on the dashboard, maybe on another device.
      const about = { ...me };
      currentUser()
        .then((fresh) => saveAboutToAccount({ ...about, shown: aboutFromUser(fresh || user)?.shown === false ? false : true }))
        .then((ok) => { if (ok) toast('Saved to your account. Explore won\u2019t ask again.'); });
    }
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
  if (from) args.p_from = from;
  const { data, error } = await sb.rpc('browse_quizzes', args).then((r) => r, () => ({ error: true }));
  busy = false;
  if (error || !data) {
    app.innerHTML = `<div class="panel empty"><h2>Couldn&rsquo;t load quizzes</h2><p class="panel-sub">Check your connection and try again.</p><button type="button" class="btn btn-secondary" id="retry">Try again</button></div>`;
    $('#retry').onclick = () => load(true);
    return;
  }
  // Their network's country also picks the tip link (Bachs in Africa, Selar elsewhere).
  if (data.visitor_country) { rememberCountry(data.visitor_country); wireTipLinks(); }
  // Used up today, though this browser hasn't counted them itself (a new one,
  // or a different browser on the same phone): the database knows.
  const limit = Number(data.limit);
  if (data.left_today === 0 && Number.isFinite(limit)) {
    local.set('quizzes-today', { day: new Date().toISOString().slice(0, 10), n: limit, limit });
    session.remove(LIST_KEY);
    renderUsedUp();
    return;
  }
  // Skip any already shown (the order can shift a little when quizzes fill up).
  const seen = new Set(loaded.map((q) => q.slug));
  loaded = loaded.concat((data.quizzes || []).filter((q) => q && !seen.has(q.slug)));
  total = Number(data.total) || 0;
  saveList(data);
  render(data);
}

// ---------------------------------------------------------------- coming back to the list
// Most visits here are people coming back from a quiz they opened from this
// list. For 10 minutes this tab shows the list it already has, minus the
// quizzes taken since, instead of asking the database again. A quiz that
// filled up in the meantime says so when it's opened.
function saveList(data) {
  const { quizzes, ...rest } = data;
  session.set(LIST_KEY, { at: Date.now(), age: me.age, gender: me.gender ?? null, from, seed: seed(), country, data: rest, loaded, total });
}

function showSavedList() {
  const s = session.get(LIST_KEY);
  const old = Date.now() - Number(s?.at);
  if (!s || !(old >= 0 && old < LIST_MS) || !s.data || !Array.isArray(s.loaded)) return false;
  if (s.age !== me.age || (s.gender ?? null) !== (me.gender ?? null) || (s.from ?? null) !== from || s.seed !== seed()) return false;
  const taken = new Set(takenSlugs());
  const kept = s.loaded.filter((q) => q && q.slug && !taken.has(q.slug));
  if (!kept.length) return false;
  const gone = s.loaded.length - kept.length;
  country = s.country ?? null;
  loaded = kept;
  total = Math.max(kept.length, (Number(s.total) || 0) - gone);
  render({ ...s.data, all_total: Math.max(0, (Number(s.data.all_total) || 0) - gone) });
  return true;
}

// ---------------------------------------------------------------- used up for today
// quiz.js keeps today's count (UTC days) and the daily limit in this browser.
// Once today's quizzes are used up there's nothing here they could take, so
// the list isn't loaded at all. The database still enforces the limit.
function usedUpToday() {
  const t = local.get('quizzes-today');
  return !!t && t.day === new Date().toISOString().slice(0, 10)
    && t.limit != null && Number(t.n) >= Number(t.limit);
}

function renderUsedUp() {
  const next = new Date();
  next.setUTCHours(24, 0, 0, 0); // the limit resets at midnight UTC
  let at = '';
  try { at = next.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }); } catch { /* old browser */ }
  const when = at ? `after ${escapeHtml(at)}` : 'tomorrow';
  // free: today's free quizzes used. paid: a top-up's too (another can be bought,
  // up to 3 a day). max: every top-up for today used as well.
  const text = (state) => ({
    paid: 'You&rsquo;ve used today&rsquo;s quizzes, including the extra ones.',
    max: `You&rsquo;ve used today&rsquo;s quizzes, including the extra ones. Come back ${when} to take more, or make your own quiz so people can find you.`,
  }[state] || `You&rsquo;ve taken as many quizzes as you can today. Come back ${when} to take more, or make your own quiz so people can find you.`);
  const paid = toppedUpToday();
  app.innerHTML = `
    <div class="panel empty ex-done">
      <h2>That&rsquo;s it for today</h2>
      <p class="panel-sub" id="used-up-text">${text(paid ? 'paid' : 'free')}</p>
      <a class="btn btn-primary" href="/">Make your own quiz</a>
    </div>
    <div class="unlock" id="unlock" hidden></div>
    <div id="used-up-tip"${paid ? ' hidden' : ''}>${tipCard()}</div>`;
  // "Want to take more today?" (js/unlock.js), in place of the tip card while it's offered.
  // Once they've used every top-up for today too: no payment or tip ask.
  mountOffer($('#unlock'), {
    tip: $('#used-up-tip'),
    onUnlocked: showList,
    onToppedUp: () => { $('#used-up-text').innerHTML = text('max'); $('#used-up-tip').hidden = true; },
  });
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

// A small flag for the creator's country (img/flags, from flag-icons, MIT).
// The country's name is its alt text and tooltip.
function flag(code) {
  const c = String(code || '').toLowerCase();
  if (!/^[a-z]{2}$/.test(c) || c === 'xx' || c === 't1') return '';
  const name = escapeHtml(regionName(code) || code);
  return `<img class="ex-flag" src="/img/flags/${c}.png" width="21" height="16" alt="${name}" title="${name}" loading="lazy" onerror="this.remove()">`;
}

// The same colour for the same name every time.
function hue(name) {
  let h = 0;
  for (const ch of String(name || '')) h = (h + ch.codePointAt(0)) % 997;
  return h % 4;
}

const ARROW = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12h14M13 6l6 6-6 6"/></svg>';
const HEART = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 21s-7.2-4.5-9.6-9.1A5.6 5.6 0 0 1 12 5.9a5.6 5.6 0 0 1 9.6 6c-2.4 4.6-9.6 9.1-9.6 9.1z" fill="currentColor"/></svg>';

function card(q, visitorCountry) {
  const n = Math.max(1, Number(q.questions) || 1);
  const mins = Math.max(1, Math.round((n * 10) / 60));
  const title = q.headline || `Are you a match for ${q.display_name}?`;
  const url = new URL(quizLink(q.slug));
  url.searchParams.set('from', 'browse');
  const name = String(q.display_name || '');
  const initial = escapeHtml((Array.from(name.trim())[0] || '?').toUpperCase());
  // "M" or "F" when the creator shows their gender (dashboard, About you).
  const g = GENDER_LETTER[q.creator_gender];
  const sex = g ? `<span class="ex-sex ex-sex-${g[0].toLowerCase()}" title="${g[1]}"><span aria-hidden="true">${g[0]}</span><span class="sr-only">${g[1]}</span></span>` : '';
  const near = visitorCountry && q.country === visitorCountry ? '<span class="ex-near">Near you</span>' : '';
  // The age range they're looking for ("18+" when it's open-ended).
  const lo = Number(q.min_age);
  const hi = Number(q.max_age);
  const ages = Number.isInteger(lo) && Number.isInteger(hi)
    ? `<span class="ex-ages">${hi >= 99 ? `${lo}+` : `Ages ${lo}–${hi}`}</span>` : '';
  // Two of their questions, as a taste of the quiz.
  const sample = Array.isArray(q.sample) ? q.sample.filter((x) => typeof x === 'string' && x.trim()).slice(0, 2) : [];
  const chips = sample.length
    ? `<span class="ex-chips">${sample.map((x) => `<span class="ex-chip">${escapeHtml(x)}</span>`).join('')}</span>` : '';
  return `<a class="ex-card" href="${escapeHtml(url.pathname + url.search)}">
      <span class="ex-head">
        <span class="ex-avatar ex-hue-${hue(name)}" aria-hidden="true">${initial}</span>
        <span class="ex-who"><span class="ex-name-row"><span class="ex-name">${escapeHtml(name)}</span>${sex}</span><span class="ex-place">${flag(q.country)}${near}${ages}</span></span>
      </span>
      <span class="ex-title">${escapeHtml(title)}</span>
      ${chips}
      <span class="ex-foot"><span>${n} questions &middot; about ${mins} min</span><span class="ex-take">Take quiz${ARROW}</span></span>
    </a>`;
}

// "Explore is free. Tips keep it that way." with the tip button, after the third card.
// One button: Bachs in Africa, Selar elsewhere (lib.js tipChoice).
const tipCard = () => {
  const tip = tipChoice();
  return tip ? `<div class="ex-tip">
    <span class="ex-tip-heart" aria-hidden="true">${HEART}</span>
    <p class="ex-tip-text"><b>Explore is free</b><span>Tips keep it that way.</span></p>
    <span class="ex-tip-btns"><a href="${escapeHtml(tip.url)}" target="_blank" rel="noopener" data-tip-place="${tip.place}">${escapeHtml(tip.label)}</a></span>
  </div>` : '';
};

function cardsHtml(data) {
  const cards = loaded.map((q) => card(q, data.visitor_country));
  cards.splice(Math.min(3, cards.length), 0, tipCard());
  return cards.join('');
}

function render(data) {
  const here = data.country ? regionName(data.country) : null;
  const who = `${me.age}${me.gender === 'male' ? ' · man' : me.gender === 'female' ? ' · woman' : ''}`;
  let body;
  if (loaded.length) {
    body = `<div class="ex-grid">${cardsHtml(data)}</div>
      ${loaded.length < total ? '<div class="browse-more"><button type="button" class="btn btn-secondary" id="more">Show more</button></div>' : ''}`;
  } else if (from) {
    body = `<div class="panel empty">
        <h2>No quizzes from ${from === 'male' ? 'men' : 'women'} fit you yet</h2>
        <p class="panel-sub">Creators have only just started showing their gender, so more appear every day.</p>
        <button type="button" class="btn btn-secondary" id="see-everyone">Show everyone</button>
      </div>`;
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
      <div class="browse-filters">
        <label class="browse-filter">
          <span class="field-label">Country</span>
          <select class="select" id="country">${countryOptions(data)}</select>
        </label>
        <label class="browse-filter">
          <span class="field-label">Quizzes from</span>
          <select class="select" id="from">
            <option value=""${from ? '' : ' selected'}>Everyone</option>
            <option value="male"${from === 'male' ? ' selected' : ''}>Men</option>
            <option value="female"${from === 'female' ? ' selected' : ''}>Women</option>
          </select>
        </label>
      </div>
      <p class="browse-who">Showing quizzes for ${escapeHtml(who)} &middot; <button type="button" class="link-btn" id="change">Change</button></p>
    </div>
    <p class="browse-count" role="status">${total === 1 ? '1 quiz' : `${total} quizzes`}${from ? ` from ${from === 'male' ? 'men' : 'women'}` : here ? ' from people' : ''}${here ? ` in ${escapeHtml(here)}` : ''}${from ? '<span class="browse-note"> &middot; only creators who show their gender</span>' : ''}${me?.age ? '<span class="browse-note"> &middot; closest to your age first</span>' : ''}</p>
    ${tester ? '<div class="unlock" id="unlock-test" hidden></div>' : ''}
    ${body}`;
  if (tester) mountOffer($('#unlock-test'), { onUnlocked: () => { tester = false; $('#unlock-test')?.remove(); } });
  $('#country').addEventListener('change', (e) => { country = e.target.value; load(true); });
  $('#from').addEventListener('change', (e) => {
    from = ['male', 'female'].includes(e.target.value) ? e.target.value : null;
    session.set(FROM_KEY, from);
    load(true);
  });
  const everyone = $('#see-everyone');
  if (everyone) everyone.addEventListener('click', () => { from = null; session.set(FROM_KEY, null); load(true); });
  $('#change').addEventListener('click', () => renderAboutYou());
  const more = $('#more');
  if (more) more.addEventListener('click', () => { more.disabled = true; load(false); });
  const seeAll = $('#see-all');
  if (seeAll) seeAll.addEventListener('click', () => { country = 'ALL'; load(true); });
}

// ---------------------------------------------------------------- start
function showList() {
  if (usedUpToday()) renderUsedUp();
  else if (me && Number(me.age) >= 18) { if (!showSavedList()) load(true); }
  else renderAboutYou();
}

(async () => {
  const { data } = await sb.auth.getSession().then((r) => r, () => ({ data: null }));
  user = data?.session?.user || null;
  if (user) {
    $('#nav-signin').textContent = 'Dashboard';
    $$('a[href="/login.html"]').forEach((a) => { a.href = '/dashboard.html'; });
  }
  // Signed in with an age saved on the account: no need to ask.
  let saved = aboutFromUser(user);
  // Saved on another device since this browser last refreshed its sign-in
  // (that can take up to an hour): ask Auth for the account as it is now, once a tab.
  if (user && !saved && !me && !session.get('explore-fresh')) {
    session.set('explore-fresh', 1);
    const fresh = await currentUser();
    if (fresh) { user = fresh; saved = aboutFromUser(fresh); }
  }
  if (saved) {
    me = saved;
    session.set(ME_KEY, me);
  }
  count('browse_view');
  if (user) tester = await testerOffer();
  // Back from paying for 5 more today: wait for the payment to be confirmed.
  const code = takeReturnCode();
  if (code) await confirmReturn(code, () => { app.innerHTML = `<div class="panel empty">${waitingHtml}</div>`; });
  showList();
})();

// The back button can bring this page back exactly as it was left. Catch up
// without asking the database: used up for today, or a quiz taken since.
addEventListener('pageshow', (e) => {
  if (!e.persisted) return;
  if (usedUpToday()) { renderUsedUp(); return; }
  const taken = new Set(takenSlugs());
  if (me && loaded.some((q) => taken.has(q.slug))) showSavedList();
});
