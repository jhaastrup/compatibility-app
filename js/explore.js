// Explore: browse live quizzes from people who switched on "Show my quiz to
// people near me", filtered by the visitor's age (and gender, if they say) and
// by country. Uses browse_quizzes() in supabase/browse.sql.
import {
  sb, CONFIG, $, $$, escapeHtml, storage, quizLink, setupBanner, tipChoice, rememberCountry, wireTipLinks, toast,
  aboutFromUser, saveAboutToAccount, currentUser, genderHtml, NG_STATES, stateName, validState, stateFromUser,
} from './lib.js';
import { mountOffer, takeReturnCode, confirmReturn, waitingHtml, testerOffer, toppedUpToday, todayMeter, resetAt } from './unlock.js';
import { wireInstall } from './install.js';

const session = storage('session');
const local = storage();
const PAGE = 24; // the most browse_quizzes returns; each load costs about the same whatever the size
const ME_KEY = 'explore-me';    // { age, gender } for this browser tab only
const SEED_KEY = 'explore-seed'; // keeps the order the same while paging
const LIST_KEY = 'explore-list'; // the list as last loaded, for coming back to it
const FROM_KEY = 'explore-from'; // "Quizzes from": 'male', 'female' or everyone (null)
const STATE_KEY = 'explore-state'; // the State filter (Nigeria), or null for all states
const NEAR_KEY = 'explore-near';   // the last state they picked: its quizzes come first under "All of Nigeria"
const LIST_MS = 10 * 60 * 1000;

setupBanner();
$$('[data-app-name]').forEach((el) => { el.textContent = CONFIG.APP_NAME; });
$('#year').textContent = new Date().getFullYear();

const app = $('#explore-app');
let me = session.get(ME_KEY);       // set here, or by a quiz the visitor took in this tab
let user = null;                    // the signed-in account, if any (its saved age wins over the tab's)
let from = ['male', 'female'].includes(session.get(FROM_KEY)) ? session.get(FROM_KEY) : null;
let country = null;                 // null = the visitor's own country, 'ALL' = everywhere
let state = validState(session.get(STATE_KEY)); // a state to show only (Nigeria), or null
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

const ARROW = '<span class="tl-arrow" aria-hidden="true"><svg viewBox="0 0 24 24"><path d="M5 12h14M13 6l6 6-6 6"/></svg></span>';
const TIP_HEART = '<svg class="tip-heart" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 21s-7.2-4.5-9.6-9.1A5.6 5.6 0 0 1 12 5.9a5.6 5.6 0 0 1 9.6 6c-2.4 4.6-9.6 9.1-9.6 9.1z" fill="currentColor"/></svg>';

// The pink tile at the top stays put; each state changes its words (HTML) and
// what's under them. States: about, loading, list, empty, done, stop, error.
function setHead(state, title, text, tools = '') {
  $('#app').dataset.state = state;
  $('#title').innerHTML = title;
  $('#subtitle').innerHTML = text;
  $('#tools').innerHTML = tools;
}

// Who they'd like to meet: everyone, or creators who show they're a man or a woman.
// The same choice on the first screen and above the list.
const INTERESTED = [['', 'Everyone'], ['male', 'Men'], ['female', 'Women']];
const interestedHtml = () => `<div class="tl-field" id="interested" role="group" aria-labelledby="interested-label">
    <p class="label" id="interested-label">I&rsquo;m interested in</p>
    <div class="tl-chips">${INTERESTED.map(([v, t]) => `<button type="button" data-from="${v}" aria-pressed="${(from || '') === v}">${t}</button>`).join('')}</div>
  </div>`;
function onInterested(then) {
  $$('#interested [data-from]').forEach((b) => b.addEventListener('click', () => {
    if ((from || '') === b.dataset.from) return;
    from = b.dataset.from || null;
    session.set(FROM_KEY, from);
    $$('#interested [data-from]').forEach((x) => x.setAttribute('aria-pressed', x === b));
    then?.();
  }));
}

const count = (kind) => sb.rpc('count_explore', { p_kind: kind }).then(() => {}, () => {});

// ---------------------------------------------------------------- sponsored card
// One brand's card in the list (sponsored_cards, supabase/sponsored-cards.sql), as on
// the rate card: "Sponsored", the brand, one line and a button. It sits after the
// third quiz and never more than one shows. A view counts once a page load, when half
// the card is on screen; a click counts when its button is pressed.
const AD_KEY = 'explore-ad';
let ad = null;      // { id, brand, headline?, line, button, url, button_bg?, button_fg? } or null
let adSeen = false; // its view is counted for this page load

async function loadAd() {
  const saved = session.get(AD_KEY);
  if (saved && Date.now() - saved.at < LIST_MS) { ad = saved.card; return; }
  const { data } = await sb.rpc('active_sponsored_card', { p_placement: 'explore' }).then((r) => r, () => ({ data: null }));
  ad = data && data.id && /^https:\/\//.test(String(data.url || '')) ? data : null;
  session.set(AD_KEY, { at: Date.now(), card: ad });
}

const adCount = (kind) => { if (ad) sb.rpc('count_sponsored', { p_card: ad.id, p_kind: kind }).then(() => {}, () => {}); };

// With a headline, the brand moves into the small label ("Sponsored · Brand") and the
// headline is the big line; without one, the brand is the big line, as on the rate card.
function adHtml() {
  const label = ad.headline ? `Sponsored · ${escapeHtml(ad.brand)}` : 'Sponsored';
  // The brand's own button colours, when the card has them (two #rrggbb values).
  const hex = (c) => (/^#[0-9a-f]{6}$/i.test(String(c || '')) ? c : null);
  const bg = hex(ad.button_bg), fg = hex(ad.button_fg);
  const brand = bg && fg ? ` x-ad-btn-brand" style="--ad-btn-bg:${bg};--ad-btn-fg:${fg}` : '';
  return `<div class="x-ad" data-ad>
      <small>${label}</small>
      <h3>${escapeHtml(ad.headline || ad.brand)}</h3>
      <p>${escapeHtml(ad.line)}</p>
      <a class="x-ad-btn${brand}" href="${escapeHtml(ad.url)}" target="_blank" rel="sponsored noopener" data-ad-link>${escapeHtml(ad.button)}</a>
    </div>`;
}

// Puts the card into the list on screen, if there is one and it isn't there yet.
function placeAd() {
  const ul = app.querySelector('.x-list ul');
  if (!ad || !ul || ul.querySelector('[data-ad]')) return;
  const li = document.createElement('li');
  li.className = 'x-ad-item';
  li.innerHTML = adHtml();
  ul.insertBefore(li, ul.children[3] || null);
  li.querySelector('[data-ad-link]').addEventListener('click', () => adCount('click'));
  if (adSeen) return;
  if (!('IntersectionObserver' in window)) { adSeen = true; adCount('view'); return; }
  const seen = new IntersectionObserver((entries) => {
    if (!entries.some((e) => e.isIntersecting) || adSeen) return;
    adSeen = true;
    seen.disconnect();
    adCount('view');
  }, { threshold: 0.5 });
  seen.observe(li.firstElementChild);
}

loadAd().then(placeAd);

// ---------------------------------------------------------------- step 1: about you
function renderAboutYou(focus = false) {
  setHead('about', 'Find your kind of person', 'Take someone&rsquo;s quiz. If you match, you can leave them a way to reach you.');
  app.innerHTML = `
    <form class="tl-tile tl-tile--cream tl-form x-about" id="about" novalidate>
      <div class="tl-field">
        <label for="age">How old are you?</label>
        <input id="age" class="input" type="number" inputmode="numeric" min="18" max="99" required value="${me?.age ?? ''}" aria-describedby="age-err age-hint">
        <p id="age-err" class="error-text" role="alert" hidden></p>
        <p class="hint" id="age-hint">${user
          ? 'So we only show quizzes you could match. We&rsquo;ll remember it on your account, so Explore won&rsquo;t ask again. You can change it in your dashboard.'
          : 'So we only show quizzes you could match. We don&rsquo;t save it. Saved your age on your dashboard? <a class="link" href="/login.html">Sign in</a> and Explore won&rsquo;t ask.'}</p>
      </div>
      ${interestedHtml()}
      <button type="submit" class="tl-btn"><span>Show quizzes</span>${ARROW}</button>
    </form>`;
  onInterested();
  $('#about').addEventListener('submit', (e) => {
    e.preventDefault();
    const v = Number($('#age').value);
    if (!Number.isInteger(v) || v < 1 || v > 120) {
      $('#age-err').textContent = 'Enter your age in years.';
      $('#age-err').hidden = false;
      $('#age').classList.add('invalid');
      $('#age').focus();
      return;
    }
    if (v < 18) {
      setHead('stop', 'Compatible is for adults', 'You need to be 18 or older to take quizzes here.');
      app.innerHTML = '';
      $('#title').focus();
      return;
    }
    // Their own gender is only known if a quiz asked for it, or it's on their account.
    me = { age: Math.min(v, 99), gender: me?.gender ?? null };
    session.set(ME_KEY, me);
    if (user) {
      // Only the age is asked here: keep the gender, and whether it shows, as set on the dashboard.
      const about = { ...me };
      currentUser()
        .then((fresh) => {
          const kept = aboutFromUser(fresh || user);
          return saveAboutToAccount({ age: about.age, gender: kept ? kept.gender : about.gender, shown: kept?.shown !== false });
        })
        .then((ok) => { if (ok) toast('Saved to your account. Explore won\u2019t ask again.'); });
    }
    country = null;
    load(true);
    scrollTo(0, 0);
  });
  // Not on a first visit: a phone's keyboard would cover the page.
  if (focus) $('#age').focus();
}

// ---------------------------------------------------------------- step 2: the quizzes
async function load(fresh) {
  if (busy) return;
  busy = true;
  if (fresh) {
    loaded = [];
    $('#app').dataset.state = 'loading';
    app.innerHTML = '<div class="spinner" role="status" aria-label="Loading"></div>';
  }
  const args = { p_country: country, p_age: me.age, p_exclude: takenSlugs(), p_seed: seed(), p_offset: loaded.length, p_limit: PAGE };
  if (me.gender) args.p_gender = me.gender;
  if (from) args.p_from = from;
  if (state) args.p_state = state;
  if (nearState()) args.p_near = nearState();
  const { data, error } = await sb.rpc('browse_quizzes', args).then((r) => r, () => ({ error: true }));
  busy = false;
  if (error || !data) {
    setHead('error', 'Couldn&rsquo;t load quizzes', 'Check your connection and try again.', `<button type="button" class="tl-btn" id="retry"><span>Try again</span>${ARROW}</button>`);
    app.innerHTML = '';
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
// Their own state: saved on their account, or the last one they picked here.
const nearState = () => stateFromUser(user) || validState(session.get(NEAR_KEY));

function saveList(data) {
  const { quizzes, ...rest } = data;
  session.set(LIST_KEY, { at: Date.now(), age: me.age, gender: me.gender ?? null, from, seed: seed(), country, state, near: nearState(), data: rest, loaded, total });
}

function showSavedList() {
  const s = session.get(LIST_KEY);
  const old = Date.now() - Number(s?.at);
  if (!s || !(old >= 0 && old < LIST_MS) || !s.data || !Array.isArray(s.loaded)) return false;
  if (s.age !== me.age || (s.gender ?? null) !== (me.gender ?? null) || (s.from ?? null) !== from || s.seed !== seed()) return false;
  if ((s.state ?? null) !== state || (s.near ?? null) !== nearState()) return false;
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
  const at = resetAt(); // the limit resets at midnight UTC
  const when = at ? `after ${escapeHtml(at)}` : 'tomorrow';
  const t = local.get('quizzes-today');
  const limit = Number(t?.limit) || 0;
  // free: today's free quizzes used. paid: a top-up's too (another can be bought,
  // up to 3 a day). max: every top-up for today used as well.
  const text = (state) => ({
    paid: 'You&rsquo;ve used today&rsquo;s quizzes, including the extra ones.',
    max: `You&rsquo;ve used today&rsquo;s quizzes, including the extra ones. Come back ${when} to take more, or make your own quiz so people can find you.`,
  }[state] || `You&rsquo;ve taken as many quizzes as you can today. Come back ${when} to take more, or make your own quiz so people can find you.`);
  const paid = toppedUpToday();
  setHead('done', 'That&rsquo;s it for today', text(paid ? 'paid' : 'free'),
    `${todayMeter(Math.max(Number(t?.n) || 0, limit), Math.max(Number(t?.n) || 0, limit), 5)}<a class="tl-btn tl-btn--line" href="/"><span>Make your own quiz</span>${ARROW}</a>`);
  // The way to more: a top-up in Africa (js/unlock.js); abroad, a note asking for a tip.
  const tip = tipChoice();
  app.innerHTML = `
    <div class="unlock tl-tile tl-tile--cream" id="unlock" hidden></div>
    ${tip && !paid ? `<section class="tl-tile tl-tile--coral q-tipcard x-tipcard" id="used-up-tip" aria-labelledby="used-up-tip-title">
      <p class="tl-small">A note from Adejoke</p>
      <h2 id="used-up-tip-title">Enjoyed today&rsquo;s quizzes?</h2>
      <p>I built Compatible on my own and keep it free for everyone. A small tip pays for the servers, so the daily limits can go up.</p>
      <a class="tl-btn q-tip-btn" href="${escapeHtml(tip.url)}" target="_blank" rel="noopener" data-tip-place="${tip.place}"><span>${escapeHtml(tip.label)}</span><span class="tl-arrow" aria-hidden="true">${TIP_HEART}</span></a>
    </section>` : '<div id="used-up-tip" hidden></div>'}`;
  $('#used-up-tip a[data-tip-place]')?.addEventListener('click', () => {
    local.set('tipped-at', Date.now());
    setTimeout(() => {
      $('#used-up-tip').innerHTML = `<div class="q-thanks" aria-hidden="true">${TIP_HEART}</div><h2>Thank you</h2><p>Thank you for supporting Compatible. See you ${when}.</p>`;
    }, 0);
  });
  // "Want to take more today?" (js/unlock.js), in place of the tip card while it's offered.
  // Once they've used every top-up for today too: no payment or tip ask.
  mountOffer($('#unlock'), {
    tip: $('#used-up-tip'),
    onUnlocked: showList,
    onToppedUp: () => { $('#subtitle').innerHTML = text('max'); $('#used-up-tip').hidden = true; },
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

// The State filter, under Country while Nigeria is shown: all states first, then
// each state A to Z with its number of quizzes (states with none too, so people
// can see there's nothing there yet).
function stateOptions(data) {
  const counts = new Map((data.states || []).map((x) => [x.code, Number(x.n) || 0]));
  // The first choice is every quiz in Nigeria, with or without a state. It carries no number:
  // Nigeria's is beside the country and in the title, and most creators haven't added their
  // state yet, so the states' numbers add up to far less.
  const opts = [`<option value="" ${state ? '' : 'selected'}>All of Nigeria</option>`];
  NG_STATES.forEach(([code, name]) => {
    opts.push(`<option value="${code}" ${state === code ? 'selected' : ''}>${escapeHtml(name)} (${(counts.get(code) || 0).toLocaleString('en')})</option>`);
  });
  return opts.join('');
}

// A small flag for the creator's country (img/flags, from flag-icons, MIT).
// The country's name is its alt text and tooltip.
function flagHtml(code) {
  const c = String(code || '').toLowerCase();
  if (!/^[a-z]{2}$/.test(c) || c === 'xx' || c === 't1') return '';
  const name = escapeHtml(regionName(c.toUpperCase()) || c.toUpperCase());
  return ` <img class="x-flag" src="/img/flags/${c}.png" width="20" height="15" alt="${name}" title="${name}" loading="lazy" onerror="this.remove()">`;
}

// One quiz in the list. Everyone gets the same size of row.
function rowHtml(q) {
  const n = Math.max(1, Number(q.questions) || 1);
  const url = new URL(quizLink(q.slug));
  url.searchParams.set('from', 'browse');
  const name = String(q.display_name || '');
  const initial = (Array.from(name.trim())[0] || '?').toUpperCase();
  // No age range: the list only holds quizzes that fit the visitor's age.
  // Their state after the flag; "Near you" when it's the visitor's own.
  const st = stateName(q.state);
  const near = st && !state && q.state === nearState() ? ' <span class="x-near">Near you</span>' : st ? ` ${escapeHtml(st)}` : '';
  return `<li><a class="tl-row" href="${escapeHtml(url.pathname + url.search)}">
      <span class="tl-avatar" aria-hidden="true">${escapeHtml(initial)}</span>
      <span class="x-text"><b>${escapeHtml(q.headline || `Are you a match for ${name}?`)}</b><small>${escapeHtml(name)}${flagHtml(q.country)}${near}${genderHtml(q.creator_gender)} <span>&bull; ${n} question${n === 1 ? '' : 's'}</span></small></span>
    </a></li>`;
}

// "Explore is free. Tips keep it that way." with the tip button, under the list.
// One button: Bachs in Africa, Selar elsewhere (lib.js tipChoice).
// Under the list: get the app (js/install.js shows it only where it can be installed).
const installCard = `<div class="x-tip x-install" data-install-card hidden>
    <div><h3>Get the app</h3><p>Find quizzes from your home screen.</p></div>
    <div class="d-pills"><button type="button" class="tl-pill" data-install>Install</button><button type="button" class="tl-text-btn" data-install-later>Not now</button></div>
  </div>`;

const tipCard = () => {
  const tip = tipChoice();
  return tip ? `<div class="x-tip">
    <div><h3>Explore is free</h3><p>Tips keep it that way.</p></div>
    <a class="tl-pill" href="${escapeHtml(tip.url)}" target="_blank" rel="noopener" data-tip-place="${tip.place}">${escapeHtml(tip.label)}</a>
  </div>` : '';
};

function render(data) {
  const here = data.country ? regionName(data.country) : null;
  const picked = document.activeElement; // a filter keeps the keyboard's place
  const keep = picked?.id === 'country' ? '#country' : picked?.id === 'state' ? '#state' : picked?.dataset?.from != null ? `[data-from="${picked.dataset.from}"]` : null;
  const button = (id, label) => `<button type="button" class="tl-btn" id="${id}"><span>${label}</span>${ARROW}</button>`;
  const none = (title, text, action = '') => `<section class="tl-tile tl-tile--cream x-next"><h2>${title}</h2><p>${text}</p>${action}</section>`;
  let body;
  if (loaded.length) {
    body = `<section class="tl-tile tl-tile--cream x-list">
        <ul>${loaded.map(rowHtml).join('')}</ul>
        ${loaded.length < total ? '<button type="button" class="tl-pill" id="more">Show more</button>' : ''}
      </section>${tipCard()}${installCard}`;
  } else if (from) {
    body = none(`No quizzes from ${from === 'male' ? 'men' : 'women'} fit you yet`, 'Creators have only just started showing their gender, so more appear every day.', button('see-everyone', 'Show everyone'));
  } else if (data.state) {
    const all = Number((data.countries || []).find((c) => c.code === 'NG')?.n) || 0;
    body = none(`No quizzes from ${escapeHtml(stateName(data.state))} fit you yet`, all
      ? `There ${all === 1 ? 'is 1 quiz' : `are ${all.toLocaleString('en')} quizzes`} you could take from people in other states. Creators have only just started adding their state, so more appear every day.`
      : 'Creators have only just started adding their state, so more appear every day.', all ? button('see-states', 'See all states') : '');
  } else if (data.country && Number(data.all_total) > 0) {
    const n = Number(data.all_total);
    body = none(`No quizzes from ${escapeHtml(here)} fit you yet`, `There ${n === 1 ? 'is 1 quiz' : `are ${n.toLocaleString('en')} quizzes`} you could take from people in other countries.`, button('see-all', 'See all countries'));
  } else {
    body = none('No quizzes fit you yet', 'New quizzes are added every day. Check back soon, or make your own so people can find you.');
  }
  setHead(loaded.length ? 'list' : 'empty', loaded.length ? `${total.toLocaleString('en')} ${total === 1 ? 'quiz' : 'quizzes'}` : 'Explore',
    `For age ${Number(me.age)}. <button type="button" class="x-change" id="change">Change</button>${from ? '<br>Only includes people who show their gender.' : ''}`,
    `${interestedHtml()}
      <div class="x-places">
        <div class="tl-field"><label for="country">Country</label><select class="select" id="country">${countryOptions(data)}</select></div>
        ${data.country === 'NG' ? `<div class="tl-field"><label for="state">State</label><select class="select" id="state">${stateOptions(data)}</select></div>` : ''}
      </div>`);
  app.innerHTML = `${tester ? '<div class="unlock tl-tile tl-tile--cream" id="unlock-test" hidden></div>' : ''}${body}`;
  wireInstall(app);
  placeAd();
  if (keep) $(keep)?.focus();
  if (tester) mountOffer($('#unlock-test'), { onUnlocked: () => { tester = false; $('#unlock-test')?.remove(); } });
  $('#country').addEventListener('change', (e) => { country = e.target.value; setState(null); load(true); });
  $('#state')?.addEventListener('change', (e) => { setState(e.target.value); load(true); });
  $('#see-states')?.addEventListener('click', () => { setState(null); load(true); });
  onInterested(() => load(true));
  const everyone = $('#see-everyone');
  if (everyone) everyone.addEventListener('click', () => { from = null; session.set(FROM_KEY, null); load(true); });
  $('#change').addEventListener('click', () => { renderAboutYou(true); scrollTo(0, 0); });
  const next = $('#more');
  if (next) {
    next.addEventListener('click', async () => {
      const n = loaded.length;
      next.disabled = true;
      await load(false);
      $$('.x-list .tl-row')[n]?.focus({ preventScroll: true });
    });
  }
  const seeAll = $('#see-all');
  if (seeAll) seeAll.addEventListener('click', () => { country = 'ALL'; load(true); });
}

// Picking a state shows only its quizzes, and, back on all states, puts them first.
function setState(code) {
  state = validState(code);
  session.set(STATE_KEY, state);
  if (state) session.set(NEAR_KEY, state);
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
  if (code) await confirmReturn(code, () => { setHead('loading', 'One moment', ''); app.innerHTML = waitingHtml; });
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
