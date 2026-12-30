import { sb, CONFIG, $, $$, escapeHtml, quizLink, requireSession, setupBanner } from './lib.js';

setupBanner();
$$('[data-app-name]').forEach((el) => { el.textContent = CONFIG.APP_NAME; });

const SERIES = [
  { key: 'attempts', name: 'Took a quiz', color: 'var(--series-1)' },
  { key: 'matched', name: 'Matched', color: 'var(--series-2)' },
  { key: 'signups', name: 'New creators', color: 'var(--series-3)' },
];

const content = $('#content');
let days = 30;
let stats = null;
let loading = false;

const fmt = (n) => Number(n || 0).toLocaleString('en-GB');
const regionName = (() => {
  try {
    const names = new Intl.DisplayNames(['en'], { type: 'region' });
    return (code) => { try { return names.of(code) || code; } catch { return code; } };
  } catch { return (code) => code; }
})();
const flag = (code) => (/^[A-Z]{2}$/.test(code)
  ? String.fromCodePoint(...[...code].map((ch) => 0x1F1E6 + ch.charCodeAt(0) - 65))
  : '');
const pct = (part, whole) => (whole > 0 ? Math.round((100 * part) / whole) : 0);
const naira = (n) => `₦${Math.round(Number(n) || 0).toLocaleString('en-GB')}`;
const dollars = (n) => `$${(Number(n) || 0).toLocaleString('en-US', { maximumFractionDigits: 2 })}`;
const periodName = () => (days === 7 ? 'last 7 days' : `last ${days} days`);
const dayLabel = (iso, opts = { day: 'numeric', month: 'short' }) =>
  new Date(`${iso}T12:00:00Z`).toLocaleDateString('en-GB', { ...opts, timeZone: 'UTC' });

const session = await requireSession();
if (session) start();

async function start() {
  const { data: isAdmin, error } = await sb.rpc('is_admin');
  if (error || !isAdmin) {
    content.innerHTML = `
      <div class="panel empty">
        <h2>This page is only for the site owner</h2>
        <p>Your account doesn’t have access to the owner dashboard.</p>
        <a class="tl-pill tl-pill--solid" href="/dashboard.html">Back to your dashboard</a>
      </div>`;
    return;
  }
  $('#toolbar').hidden = false;
  $('#menu').hidden = false;
  $$('[data-days]').forEach((b) => b.addEventListener('click', () => {
    days = Number(b.dataset.days);
    $$('[data-days]').forEach((x) => x.setAttribute('aria-pressed', String(x === b)));
    load();
  }));
  $('#refresh').addEventListener('click', load);

  let resizeTimer;
  window.addEventListener('resize', () => {
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(() => { if (stats) drawLineChart(); }, 150);
  });
  load();
}

async function load() {
  if (loading) return;
  loading = true;
  if (stats) content.classList.add('refreshing');
  $('#refresh').disabled = true;
  // Money made and app installs (admin_revenue, admin_installs) come separately,
  // so the rest still shows if either fails.
  const [{ data, error }, revenue, installs] = await Promise.all([
    sb.rpc('admin_stats', { p_days: days }),
    sb.rpc('admin_revenue').then((r) => r.data || null, () => null),
    sb.rpc('admin_installs').then((r) => r.data || null, () => null),
  ]);
  loading = false;
  $('#refresh').disabled = false;
  content.classList.remove('refreshing');
  if (error || !data) {
    console.error('admin_stats failed:', error);
    if (!stats) {
      content.innerHTML = `
        <div class="panel empty">
          <h2>Couldn’t load the numbers</h2>
          <p>Check your connection and try again.</p>
          <button type="button" class="tl-pill tl-pill--solid" id="retry">Try again</button>
        </div>`;
      $('#retry').onclick = load;
    }
    return;
  }
  stats = { ...data, revenue, installs };
  $('#updated').textContent = `Updated ${new Date(data.generated_at).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })}`;
  render();
}

// ---------------------------------------------------------------- layout
const PAGES = {
  overview: { name: 'Overview', html: overviewPage },
  people: { name: 'People', html: peoplePage },
  matching: { name: 'Matching', html: matchingPage },
  quizzes: { name: 'Quizzes', html: quizzesPage },
};
const wide = window.matchMedia('(min-width: 1200px)'); // the side panel sits beside the numbers
let page = PAGES[location.hash.slice(1)] ? location.hash.slice(1) : 'overview';
let open = null; // the number whose detail is in the side panel; null shows today

function render() {
  content.innerHTML = PAGES[page].html(stats.totals, stats.period);
  $('#title').textContent = PAGES[page].name;
  $$('#menu a').forEach((a) => {
    if (a.hash === `#${page}`) a.setAttribute('aria-current', 'page');
    else a.removeAttribute('aria-current');
  });
  $$('[data-kpi]', content).forEach((b) => b.addEventListener('click', () => showDetail(b.dataset.kpi)));
  drawLineChart();
  renderSide();
}

window.addEventListener('hashchange', () => {
  const next = location.hash.slice(1) || 'overview';
  if (!PAGES[next] || next === page) return;
  page = next;
  open = null;
  if (!stats) return;
  render();
  window.scrollTo(0, 0);
});

// Money made from quiz packs: naira, dollars, and both together in naira. Each
// shows what's been made since sales began, with today (Lagos time) under it.
function moneyToday(r) {
  return Number(r.ngn_today) + Number(r.usd_today) * (Number(r.rate) || 0);
}
function moneySection() {
  const r = stats.revenue;
  if (!r) return '';
  const rate = Number(r.rate) || 0;
  const sales = (today, all) => `${fmt(today)} sale${Number(today) === 1 ? '' : 's'} today · ${fmt(all)} in all`;
  return `
    <section class="kpis kpis--3" aria-label="Money made">
      ${staticTile('Made in naira', naira(r.ngn_total), `${naira(r.ngn_today)} today`, sales(r.ngn_sales_today, r.ngn_sales))}
      ${staticTile('Made in dollars', dollars(r.usd_total), `${dollars(r.usd_today)} today`, sales(r.usd_sales_today, r.usd_sales))}
      ${staticTile('Total, in naira', naira(Number(r.ngn_total) + Number(r.usd_total) * rate), `${naira(moneyToday(r))} today`, `Dollars counted at ${naira(rate)} to $1`)}
    </section>
    <p class="fine a-tile-note">Quiz packs paid through Bachs, as buyers paid them, since sales began on 24 December. Today is Lagos time. Tips aren’t included: they go straight to Bachs and Selar.</p>`;
}
// The installed app (js/install.js counts each device once: supabase/app-installs.sql).
function appSection() {
  const a = stats.installs;
  if (!a) return '';
  const kinds = [[a.ios, 'iPhone'], [a.android, 'Android'], [a.desktop, 'computer']]
    .filter(([n]) => Number(n) > 0).map(([n, name]) => `${fmt(n)} ${name}`).join(' · ');
  const since = a.since ? new Date(a.since).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', timeZone: 'Africa/Lagos' }) : null;
  return `
    <section class="kpis kpis--2" aria-label="The app">
      ${staticTile('App installs', fmt(a.total), `+${fmt(a.today)} today`, kinds || 'None counted yet')}
      ${staticTile('Opened the app today', fmt(a.opened_today), `${fmt(a.opened_7d)} in the last 7 days`, `${fmt(a.push_devices)} ${Number(a.push_devices) === 1 ? 'device has' : 'devices have'} match notifications on`)}
    </section>
    <p class="fine a-tile-note">Installs are counted from ${since ? escapeHtml(since) : 'when the counter went live'}: anyone who installed before then is counted the next time they open the app. Each phone or computer counts once.</p>`;
}
// A number with nothing more to open (money made, the app).
function staticTile(label, value, sub, more) {
  return `
    <div class="panel kpi kpi--static">
      <span class="kpi-label">${escapeHtml(label)}</span>
      <span class="kpi-value">${escapeHtml(value)}</span>
      <span class="kpi-sub">${escapeHtml(sub)}</span>
      <span class="kpi-delta">${escapeHtml(more)}</span>
    </div>`;
}

function overviewPage(t, p) {
  return `
    ${moneySection()}
    ${appSection()}
    <section class="kpis" aria-label="Headline numbers">
      ${kpi('takers', 'Quiz takers', t.attempts, p.attempts, p.prev_attempts, 'took a quiz')}
      ${kpi('matches', 'Matches', t.matched, p.matched, p.prev_matched, 'matched')}
      ${kpi('creators', 'Creators', t.creators, p.signups, p.prev_signups, 'signed up')}
      ${kpi('contacts', 'Contacts left', t.contacts, p.contacts, p.prev_contacts, 'left a contact')}
    </section>
    <section class="panel" aria-labelledby="h-activity">
      <h2 id="h-activity">Activity per day</h2>
      <p class="panel-sub">${escapeHtml(capitalise(periodName()))}, Lagos time. Hover or tap the chart for a day’s numbers.</p>
      <div class="legend">${SERIES.map((s) => `<span><i style="background:${s.color}"></i>${escapeHtml(s.name)}</span>`).join('')}</div>
      <div class="chart" id="line-chart"></div>
      <details class="table-toggle">
        <summary>Show as a table</summary>
        <div class="table-wrap">${dailyTable()}</div>
      </details>
    </section>
    <section class="panel" aria-labelledby="h-visitors">
        <h2 id="h-visitors">From visit to contact</h2>
        <p class="panel-sub">Everyone who opened a quiz link, all time.</p>
        ${barList([
          { name: 'Opened a quiz', value: t.views },
          { name: 'Took the quiz', value: t.attempts, note: `${pct(t.attempts, t.views)}% of opens` },
          { name: 'Matched', value: t.matched, note: `${pct(t.matched, t.attempts)}% of takers` },
          { name: 'Left a contact', value: t.contacts, note: `${pct(t.contacts, t.matched)}% of matches` },
        ])}
      </section>
    <p class="fine">“Opened a quiz” counts every time a quiz page loads, not unique people. Creators previewing their own quiz aren’t counted anywhere.</p>`;
}

function peoplePage(t, p) {
  return `
    <section class="kpis kpis--2" aria-label="Headline numbers">
      ${kpi('creators', 'Creators', t.creators, p.signups, p.prev_signups, 'signed up')}
      ${returningKpi(t)}
    </section>
    ${countriesSection()}
    <section class="panel" aria-labelledby="h-ages">
        <h2 id="h-ages">Ages of quiz takers</h2>
        <p class="panel-sub">Everyone who took a quiz, all time.</p>
        ${barList(Object.entries(stats.ages).map(([band, value]) => ({ name: band, value })), { empty: 'Nobody has taken a quiz yet.' })}
      </section>
    <section class="panel" aria-labelledby="h-returning">
      <h2 id="h-returning">Do creators come back?</h2>
      <p class="panel-sub">A creator is returning when they use Compatible on a later day than the one they signed up on (Lagos time). Counted from sign-ins and app activity, so these are minimums.</p>
      ${barList([
        { name: 'Active today', value: t.active_today, note: 'signed in or used the app today' },
        { name: 'Came back today', value: t.returning_today, note: `${pct(t.returning_today, t.active_today)}% of today’s active creators` },
        { name: 'Came back in the last 7 days', value: t.returning_7d, note: `${pct(t.returning_7d, t.active_7d)}% of this week’s active creators` },
        { name: 'Ever came back', value: t.returned_ever, note: `${pct(t.returned_ever, t.signed_up_before_today)}% of creators who signed up before today` },
      ])}
    </section>`;
}

function matchingPage() {
  return `
    <section class="panel" aria-labelledby="h-reasons">
        <h2 id="h-reasons">Why people don’t match</h2>
        <p class="panel-sub">Quiz takers who didn’t match, all time.</p>
        ${barList(sortDesc([
          { name: 'Missed a dealbreaker', value: stats.reasons.dealbreaker },
          { name: 'Score too low', value: stats.reasons.score },
          { name: 'Outside the age range', value: stats.reasons.age },
          { name: 'Not the gender wanted', value: stats.reasons.gender || 0 },
        ]), { empty: 'No non-matches yet.' })}
      </section>
    ${seekingPanel()}
    <div class="grid-2">
      <section class="panel" aria-labelledby="h-methods">
        <h2 id="h-methods">How matches want to be reached</h2>
        <p class="panel-sub">Contacts left, all time. Under each: how many live quizzes offer it.</p>
        ${barList(sortDesc([
          { name: 'Instagram', value: stats.contact_methods.instagram, sub: `offered by ${fmt(stats.methods_offered.instagram)}` },
          { name: 'Snapchat', value: stats.contact_methods.snapchat ?? 0, sub: `offered by ${fmt(stats.methods_offered.snapchat ?? 0)}` },
          { name: 'X', value: stats.contact_methods.x, sub: `offered by ${fmt(stats.methods_offered.x)}` },
          { name: 'WhatsApp', value: stats.contact_methods.whatsapp, sub: `offered by ${fmt(stats.methods_offered.whatsapp)}` },
          { name: 'Email', value: stats.contact_methods.email, sub: `offered by ${fmt(stats.methods_offered.email)}` },
        ]), { empty: 'No contacts left yet.' })}
      </section>
      <section class="panel" aria-labelledby="h-follow">
        <h2 id="h-follow">Do creators follow up?</h2>
        <p class="panel-sub">What creators marked each contact as, all time.</p>
        ${barList([
          { name: 'Still new', value: stats.follow_up.new },
          { name: 'Contacted', value: stats.follow_up.contacted },
          { name: 'Archived', value: stats.follow_up.archived },
        ], { empty: 'No contacts left yet.' })}
      </section>
    </div>`;
}

function quizzesPage(t, p) {
  return `
    <section class="kpis kpis--1" aria-label="Headline number">
      ${kpi('quizzes', 'Quizzes', t.quizzes, p.quizzes, p.prev_quizzes, 'created', `${fmt(t.quizzes_live)} live, ${fmt(t.drafts)} draft`)}
    </section>
    <section class="panel" aria-labelledby="h-top">
      <h2 id="h-top">Busiest live quizzes</h2>
      <p class="panel-sub">Top 10 by quiz takers, all time.</p>
      ${topTable()}
    </section>
    <section class="panel" aria-labelledby="h-creators">
        <h2 id="h-creators">From sign-up to first match</h2>
        <p class="panel-sub">How far creators get, all time.</p>
        ${barList([
          { name: 'Signed up', value: t.creators },
          { name: 'Made a quiz', value: t.creators_with_quiz, note: `${pct(t.creators_with_quiz, t.creators)}% of creators` },
          { name: 'Went live', value: t.creators_live, note: `${pct(t.creators_live, t.creators_with_quiz)}% of quiz makers` },
          { name: 'Got a contact', value: t.creators_with_match, note: `${pct(t.creators_with_match, t.creators_live)}% of live creators` },
        ])}
      </section>
    ${healthPanel()}`;
}

// ---------------------------------------------------------------- side panel
// Today's numbers, or the detail behind a number that was tapped.
function showDetail(key) {
  open = open === key ? null : key;
  renderSide();
  if (open && !wide.matches) {
    const side = $('#side');
    side.focus({ preventScroll: true });
    side.scrollIntoView({ block: 'start', behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
  }
}

function renderSide() {
  const side = $('#side');
  side.hidden = false;
  side.innerHTML = open ? detailHtml(open) : todayHtml();
  $$('[data-kpi]', content).forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.kpi === open)));
  $('#side-back')?.addEventListener('click', () => {
    const tile = $(`[data-kpi="${open}"]`, content);
    open = null;
    renderSide();
    tile?.focus({ preventScroll: true });
    if (!wide.matches) tile?.scrollIntoView({ block: 'center' });
  });
}

// Rows of a name and a number. Nothing to show gives '' so its heading goes too.
const facts = (title, rows) => (rows.length ? `
  ${title ? `<h3>${escapeHtml(title)}</h3>` : ''}
  <dl>${rows.map(([name, value]) => `<div><dt>${escapeHtml(name)}</dt><dd>${escapeHtml(String(value))}</dd></div>`).join('')}</dl>` : '');
// The same, as each one's share of the total, biggest first.
function shares(title, rows, { sort = true, max = 5 } = {}) {
  const total = rows.reduce((sum, [, n]) => sum + (Number(n) || 0), 0);
  const list = rows.filter(([, n]) => n > 0);
  if (sort) list.sort((a, b) => b[1] - a[1]);
  return facts(title, list.slice(0, max).map(([name, n]) => [name, `${pct(n, total)}%`]));
}
const reasonRows = () => [
  ['Missed a dealbreaker', stats.reasons.dealbreaker], ['Score too low', stats.reasons.score],
  ['Outside the age range', stats.reasons.age], ['Not the gender wanted', stats.reasons.gender || 0],
];
const placeRows = (list, unknown) => [...(list || []).map((r) => [regionName(r.country), r.n]), ['Unknown', unknown || 0]];

function todayHtml() {
  const t = stats.totals;
  const d = stats.daily[stats.daily.length - 1] || {};
  const missed = reasonRows().sort((a, b) => b[1] - a[1])[0];
  const notes = [
    t.drafts_ready > 0 && `${fmt(t.drafts_ready)} quiz${t.drafts_ready === 1 ? ' is' : 'zes are'} ready but not live.`,
    missed[1] > 0 && `Most common reason for no match: ${missed[0].toLowerCase()}.`,
  ].filter(Boolean);
  return `
    <h2>Today</h2>
    ${facts('', [...(stats.revenue ? [['Money made', naira(moneyToday(stats.revenue))]] : []), ...(stats.installs ? [['New app installs', fmt(stats.installs.today)]] : []), ['Took a quiz', fmt(d.attempts)], ['Matched', fmt(d.matched)], ['Left a contact', fmt(d.contacts)], ['New creators', fmt(d.signups)], ['Creators active', fmt(t.active_today)], ['Creators who came back', fmt(t.returning_today)]])}
    ${notes.length ? `<div class="a-notes"><h3>Worth a look</h3>${notes.map((n) => `<p>${escapeHtml(n)}</p>`).join('')}</div>` : ''}`;
}

function detailHtml(key) {
  const t = stats.totals;
  const p = stats.period;
  const c = stats.countries;
  const when = periodName();
  const d = {
    takers: () => ['Quiz takers', t.attempts, `${fmt(p.attempts)} took a quiz in the ${when}.`,
      shares(`Where they’re from, ${when}`, placeRows(c?.takers, c?.takers_unknown))
      + shares('Their ages, all time', Object.entries(stats.ages).map(([band, n]) => [band.replace('-', ' to ').replace('50+', '50 and over'), n]), { sort: false, max: 6 })],
    matches: () => ['Matches', t.matched, `${fmt(p.matched)} matched in the ${when}.`,
      facts('All time', [['Of quiz takers', `${pct(t.matched, t.attempts)}%`], ...(t.avg_match_score != null ? [['Average score', `${t.avg_match_score}%`]] : []), ['Left a contact', `${pct(t.contacts, t.matched)}%`]])
      + shares('Why the others didn’t match', reasonRows())],
    creators: () => ['Creators', t.creators, `${fmt(p.signups)} signed up in the ${when}.`,
      facts('How far they get, all time', [['Made a quiz', fmt(t.creators_with_quiz)], ['Went live', fmt(t.creators_live)], ['Got a contact', fmt(t.creators_with_match)]])
      + shares('Where they’re from', placeRows(c?.creators, c?.creators_unknown))],
    contacts: () => ['Contacts left', t.contacts, `${fmt(p.contacts)} left a contact in the ${when}.`,
      shares('How to reach them', ['Instagram', 'Snapchat', 'X', 'WhatsApp', 'Email'].map((n) => [n, stats.contact_methods[n.toLowerCase()] ?? 0]))
      + shares('What creators did next', [['Still new', stats.follow_up.new], ['Contacted', stats.follow_up.contacted], ['Archived', stats.follow_up.archived]], { sort: false })],
    returning: () => ['Came back today', t.returning_today, `${pct(t.returning_today, t.active_today)}% of the creators active today.`,
      facts('Over time', [['Last 7 days', fmt(t.returning_7d)], ['Ever came back', fmt(t.returned_ever)], ['Share of creators', `${pct(t.returned_ever, t.signed_up_before_today)}%`]])],
    quizzes: () => ['Quizzes', t.quizzes, `${fmt(p.quizzes)} created in the ${when}.`,
      facts('Right now', [['Live', fmt(t.quizzes_live)], ['Draft', fmt(t.drafts)], ['Draft, but ready', fmt(t.drafts_ready)], ['Questions, on average', t.avg_questions ?? '–']])
      + facts('Live quizzes looking for', stats.seeking ? [['Women', 'female'], ['Men', 'male'], ['Everyone', 'both']].map(([n, k]) => [n, fmt(stats.seeking[k]?.quizzes)]) : [])],
  }[key]();
  return `
    <p class="a-crumb">${escapeHtml(d[0])}</p>
    <h2>${fmt(d[1])}</h2>
    <p>${escapeHtml(d[2])}</p>
    ${d[3]}
    <button type="button" class="tl-pill a-push" id="side-back">Back to today</button>`;
}

function capitalise(s) { return s.charAt(0).toUpperCase() + s.slice(1); }

// Headline tile for returning creators (no period comparison: see "Do creators come back?").
function returningKpi(t) {
  return kpiTile('returning', 'Returning creators', t.returning_today, 'came back today',
    `<span class="kpi-delta">${fmt(t.returning_7d)} in the last 7 days · ${pct(t.returned_ever, t.signed_up_before_today)}% have ever come back</span>`);
}

function kpi(key, label, total, now, before, verb, extra) {
  let delta = `Same as the ${days} days before`;
  if (now > before) delta = `▲ up from ${fmt(before)} the ${days} days before`;
  else if (now < before) delta = `▼ down from ${fmt(before)} the ${days} days before`;
  return kpiTile(key, label, total, `+${fmt(now)} ${verb} in the ${periodName()}`,
    `<span class="kpi-delta">${delta}</span>${extra ? `<span class="kpi-delta">${escapeHtml(extra)}</span>` : ''}`);
}

// A number that opens its detail in the side panel.
function kpiTile(key, label, value, sub, more) {
  return `
    <button type="button" class="panel kpi" data-kpi="${key}" aria-pressed="false">
      <span class="kpi-label">${escapeHtml(label)}</span>
      <span class="kpi-value">${fmt(value)}</span>
      <span class="kpi-sub">${escapeHtml(sub)}</span>
      ${more}
    </button>`;
}

function sortDesc(rows) { return [...rows].sort((a, b) => b.value - a.value); }

// Horizontal bars, one hue, value at the tip.
function barList(rows, { empty } = {}) {
  const max = Math.max(0, ...rows.map((r) => Number(r.value) || 0));
  if (max === 0 && empty) return `<p class="empty-note">${escapeHtml(empty)}</p>`;
  return `<div class="bars">${rows.map((r) => {
    const v = Number(r.value) || 0;
    const w = max > 0 ? Math.max(v > 0 ? 1.5 : 0, (100 * v) / max) : 0;
    const label = `${r.name}: ${fmt(v)}${r.note || r.sub ? `, ${r.note || r.sub}` : ''}`;
    const small = r.note || r.sub;
    return `
      <div class="bar-row" role="img" aria-label="${escapeHtml(label)}">
        <div class="bar-name">${r.icon ? `<span aria-hidden="true">${r.icon}</span> ` : ''}${escapeHtml(r.name)}${small ? `<small>${escapeHtml(small)}</small>` : ''}</div>
        <div class="bar-track">
          <div class="bar" style="width:${w.toFixed(2)}%"></div>
          <span class="bar-val">${fmt(v)}</span>
        </div>
      </div>`;
  }).join('')}</div>`;
}

// Top 8 countries, then "Other" and "Unknown", each with its share.
function countryRows(list, unknown) {
  const total = list.reduce((sum, r) => sum + r.n, 0) + (unknown || 0);
  const share = (n) => `${pct(n, total)}%`;
  const rows = list.slice(0, 8).map((r) => ({ icon: flag(r.country), name: regionName(r.country), value: r.n, note: share(r.n) }));
  const rest = list.slice(8);
  if (rest.length) {
    const n = rest.reduce((sum, r) => sum + r.n, 0);
    rows.push({ name: `Other (${rest.length} countries)`, value: n, note: share(n) });
  }
  if (unknown) rows.push({ name: 'Unknown', value: unknown, note: `${share(unknown)}, country not detected` });
  return rows;
}

function countriesSection() {
  const c = stats.countries;
  if (!c) return ''; // admin.sql hasn't been re-run yet
  const since = new Date(c.since).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
  const check = c.your_country
    ? `Country detection is working: you’re connecting from ${flag(c.your_country)} ${escapeHtml(regionName(c.your_country))}.`
    : 'Country detection isn’t working right now: your own visit shows as unknown.';
  return `
    <div class="grid-2">
      <section class="panel" aria-labelledby="h-countries-takers">
        <h2 id="h-countries-takers">Where quiz takers are from</h2>
        <p class="panel-sub">${escapeHtml(capitalise(periodName()))}. Recorded since ${escapeHtml(since)}.</p>
        ${barList(countryRows(c.takers, c.takers_unknown), { empty: 'Nobody has taken a quiz since recording started.' })}
      </section>
      <section class="panel" aria-labelledby="h-countries-creators">
        <h2 id="h-countries-creators">Where creators are from</h2>
        <p class="panel-sub">Creators who’ve opened their dashboard since ${escapeHtml(since)}.${c.creators_not_seen ? ` ${fmt(c.creators_not_seen)} haven’t been back yet.` : ''}</p>
        ${barList(countryRows(c.creators, c.creators_unknown), { empty: 'No creators have opened their dashboard since recording started.' })}
      </section>
    </div>
    <p class="fine">${check} Countries come from network addresses, so people using a VPN show up where their VPN is.</p>`;
}

function seekingPanel() {
  const s = stats.seeking;
  if (!s) return ''; // admin.sql hasn't been re-run yet
  const row = (key, name) => {
    const g = s[key] || { quizzes: 0, attempts: 0, matched: 0 };
    const note = g.attempts
      ? `${fmt(g.attempts)} took ${g.quizzes === 1 ? 'it' : 'them'}, ${pct(g.matched, g.attempts)}% matched`
      : 'nobody took them in this period';
    return { name, value: g.quizzes, note: g.quizzes ? note : undefined };
  };
  const gender = stats.reasons.gender || 0;
  return `
    <section class="panel" aria-labelledby="h-seeking">
      <h2 id="h-seeking">Who creators are looking for</h2>
      <p class="panel-sub">Live quizzes by their “Looking for” setting. Quiz takers and matches are for the ${escapeHtml(periodName())}.</p>
      ${barList([row('female', 'Women'), row('male', 'Men'), row('both', 'Everyone')], { empty: 'No live quizzes yet.' })}
      <p class="fine">${gender
        ? `${fmt(gender)} quiz taker${gender === 1 ? ' wasn’t' : 's weren’t'} the gender a creator wanted, all time. They’re counted under “Why people don’t match”.`
        : 'Nobody has been turned away for gender yet.'}</p>
    </section>`;
}

function healthPanel() {
  const t = stats.totals;
  // The "sign-in emails today" meter was removed when email sign-in was switched
  // off (Google only). Bring it back from git history if email sign-in returns.
  return `
    <section class="panel" aria-labelledby="h-health">
      <h2 id="h-health">Health check</h2>
      <p class="panel-sub">Things to keep an eye on.</p>
      <div class="facts">
        <div class="fact"><b>${fmt(t.active_7d)}</b><span>creators active in the last 7 days</span></div>
        <div class="fact"><b>${t.avg_questions ?? '–'}</b><span>questions per live quiz, on average</span></div>
        <div class="fact"><b>${t.avg_score != null ? `${t.avg_score}%` : '–'}</b><span>average quiz score</span></div>
        <div class="fact"><b>${t.avg_match_score != null ? `${t.avg_match_score}%` : '–'}</b><span>average score when matched</span></div>
      </div>
      ${t.drafts_ready > 0 ? `
        <div class="draft-note callout">
          <p><b>${fmt(t.drafts_ready)} draft${t.drafts_ready === 1 ? '' : 's'} ready but not live.</b> ${t.drafts_ready === 1 ? 'It has' : 'They have'} 3 or more questions but ${t.drafts_ready === 1 ? 'hasn’t' : 'haven’t'} been switched live. Worth a nudge if you know who made ${t.drafts_ready === 1 ? 'it' : 'them'}.</p>
        </div>` : ''}
    </section>`;
}

function topTable() {
  const rows = stats.top_quizzes || [];
  if (!rows.length) return '<p class="empty-note">No live quizzes yet.</p>';
  return `
    <div class="table-wrap" style="max-height:none">
      <table class="data-table">
        <thead><tr><th scope="col">Quiz</th><th scope="col">Opens</th><th scope="col">Took it</th><th scope="col">Matched</th><th scope="col">Match rate</th><th scope="col">Contacts</th></tr></thead>
        <tbody>${rows.map((q) => `
          <tr>
            <td><a href="${escapeHtml(quizLink(q.slug))}" target="_blank" rel="noopener">${escapeHtml(q.display_name)}</a><small>/q/${escapeHtml(q.slug)}</small></td>
            <td>${fmt(q.views)}</td>
            <td>${fmt(q.attempts)}</td>
            <td>${fmt(q.matched)}</td>
            <td>${q.attempts ? `${pct(q.matched, q.attempts)}%` : '–'}</td>
            <td>${fmt(q.contacts)}</td>
          </tr>`).join('')}
        </tbody>
      </table>
    </div>`;
}

function dailyTable() {
  const rows = [...stats.daily].reverse();
  return `
    <table class="data-table">
      <thead><tr><th scope="col">Day</th>${SERIES.map((s) => `<th scope="col">${escapeHtml(s.name)}</th>`).join('')}<th scope="col">Contacts</th><th scope="col">Quizzes made</th></tr></thead>
      <tbody>${rows.map((d) => `
        <tr><td>${escapeHtml(dayLabel(d.day, { weekday: 'short', day: 'numeric', month: 'short' }))}</td>${SERIES.map((s) => `<td>${fmt(d[s.key])}</td>`).join('')}<td>${fmt(d.contacts)}</td><td>${fmt(d.quizzes)}</td></tr>`).join('')}
      </tbody>
    </table>`;
}

// ---------------------------------------------------------------- line chart
function niceMax(v) {
  if (v <= 4) return 4;
  const pow = 10 ** Math.floor(Math.log10(v));
  for (const m of [1, 2, 2.5, 5, 10]) {
    if (m * pow >= v) return m * pow;
  }
  return 10 * pow;
}

function drawLineChart() {
  const host = $('#line-chart');
  if (!host) return;
  const data = stats.daily;
  const W = Math.max(280, host.clientWidth);
  const H = 240;
  const m = { top: 10, right: 12, bottom: 28, left: 34 };
  const iw = W - m.left - m.right;
  const ih = H - m.top - m.bottom;
  const n = data.length;
  const maxV = niceMax(Math.max(0, ...data.flatMap((d) => SERIES.map((s) => d[s.key]))));
  const ticks = [4, 5, 2].find((k) => maxV % k === 0) || 4;
  const x = (i) => m.left + (n <= 1 ? iw / 2 : (i * iw) / (n - 1));
  const y = (v) => m.top + ih - (v / maxV) * ih;

  // Gridlines and y ticks (whole numbers)
  let grid = '';
  for (let k = 0; k <= ticks; k += 1) {
    const v = (maxV / ticks) * k;
    if (!Number.isInteger(v)) continue;
    const yy = y(v);
    grid += `<line x1="${m.left}" x2="${W - m.right}" y1="${yy}" y2="${yy}" stroke="${k === 0 ? 'var(--axis)' : 'var(--grid)'}" stroke-width="1" />`;
    grid += `<text x="${m.left - 8}" y="${yy + 4}" text-anchor="end" font-size="11" fill="var(--quiet)" style="font-variant-numeric:tabular-nums">${fmt(v)}</text>`;
  }

  // X labels: about 5 evenly spaced days, always the first and last
  const want = W < 480 ? 3 : 5;
  const step = Math.max(1, Math.round((n - 1) / (want - 1)));
  let xl = '';
  for (let i = 0; i < n; i += step) {
    if (n - 1 - i < step / 2 && i !== n - 1) continue;
    xl += xLabel(i);
  }
  xl += xLabel(n - 1);
  function xLabel(i) {
    const anchor = i === 0 ? 'start' : i === n - 1 ? 'end' : 'middle';
    return `<text x="${x(i)}" y="${H - 8}" text-anchor="${anchor}" font-size="11" fill="var(--quiet)">${escapeHtml(dayLabel(data[i].day))}</text>`;
  }

  const lines = SERIES.map((s) => {
    const pts = data.map((d, i) => `${x(i).toFixed(1)},${y(d[s.key]).toFixed(1)}`).join(' ');
    const last = data[n - 1];
    return `<polyline points="${pts}" fill="none" stroke="${s.color}" stroke-width="2" stroke-linejoin="round" stroke-linecap="round" />
      <circle cx="${x(n - 1)}" cy="${y(last[s.key])}" r="4" fill="${s.color}" stroke="var(--chart-surface)" stroke-width="2" />`;
  }).join('');

  host.innerHTML = `
    <svg viewBox="0 0 ${W} ${H}" height="${H}" role="img" aria-label="Daily quiz takers, matches and new creators for the ${escapeHtml(periodName())}. Full numbers in the table below.">
      ${grid}${xl}
      <g aria-hidden="true">${lines}</g>
      <line class="cross" x1="0" x2="0" y1="${m.top}" y2="${m.top + ih}" stroke="var(--quiet)" stroke-width="1" visibility="hidden" />
      <g class="cross-dots" visibility="hidden">${SERIES.map((s) => `<circle r="4" fill="${s.color}" stroke="var(--chart-surface)" stroke-width="2" data-k="${s.key}" />`).join('')}</g>
      <rect class="hit" x="${m.left}" y="${m.top}" width="${iw}" height="${ih}" fill="transparent" tabindex="0" aria-label="Chart: use left and right arrow keys to move between days" />
    </svg>
    <div class="tip" hidden></div>`;

  const svg = host.querySelector('svg');
  const hit = host.querySelector('.hit');
  const cross = host.querySelector('.cross');
  const dots = host.querySelector('.cross-dots');
  const tip = host.querySelector('.tip');
  let current = n - 1;

  function show(i) {
    current = Math.max(0, Math.min(n - 1, i));
    const d = data[current];
    const cx = x(current);
    cross.setAttribute('x1', cx); cross.setAttribute('x2', cx);
    cross.setAttribute('visibility', 'visible');
    dots.setAttribute('visibility', 'visible');
    dots.querySelectorAll('circle').forEach((c) => {
      c.setAttribute('cx', cx);
      c.setAttribute('cy', y(d[c.dataset.k]));
    });
    tip.replaceChildren();
    const head = document.createElement('div');
    head.className = 'tip-day';
    head.textContent = dayLabel(d.day, { weekday: 'short', day: 'numeric', month: 'short' });
    tip.appendChild(head);
    SERIES.forEach((s) => {
      const row = document.createElement('div');
      row.className = 'tip-row';
      const key = document.createElement('i');
      key.style.background = s.color;
      const val = document.createElement('b');
      val.textContent = fmt(d[s.key]);
      const name = document.createElement('span');
      name.textContent = s.name;
      row.append(key, val, name);
      tip.appendChild(row);
    });
    tip.hidden = false;
    const scale = svg.getBoundingClientRect().width / W;
    const px = cx * scale;
    const tw = tip.offsetWidth;
    const left = px + 14 + tw > host.clientWidth ? px - 14 - tw : px + 14;
    tip.style.left = `${Math.max(0, left)}px`;
    tip.style.top = `${m.top * scale}px`;
  }
  function hide() {
    cross.setAttribute('visibility', 'hidden');
    dots.setAttribute('visibility', 'hidden');
    tip.hidden = true;
  }
  function indexAt(evt) {
    const r = svg.getBoundingClientRect();
    const sx = ((evt.clientX - r.left) / r.width) * W;
    return n <= 1 ? 0 : Math.round(((sx - m.left) / iw) * (n - 1));
  }
  hit.addEventListener('pointermove', (e) => show(indexAt(e)));
  hit.addEventListener('pointerdown', (e) => show(indexAt(e)));
  hit.addEventListener('pointerleave', (e) => { if (e.pointerType === 'mouse') hide(); });
  hit.addEventListener('focus', () => show(current));
  hit.addEventListener('blur', hide);
  hit.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowLeft') { e.preventDefault(); show(current - 1); }
    if (e.key === 'ArrowRight') { e.preventDefault(); show(current + 1); }
    if (e.key === 'Home') { e.preventDefault(); show(0); }
    if (e.key === 'End') { e.preventDefault(); show(n - 1); }
  });
}
