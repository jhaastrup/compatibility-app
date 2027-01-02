// =====================================================================
// Demo mode: an in-browser stand-in for Supabase.
// Used automatically while js/config.js still has placeholder values,
// so the whole app can be clicked through locally with no setup.
// Everything is saved in this browser's localStorage only.
// Scoring and validation mirror supabase/schema.sql.
// =====================================================================

import { STARTER_PROMPTS } from './question-bank.js';

const KEY = 'compatible-demo-db-v1';
const SLUG_RE = /^[a-z0-9][a-z0-9-]{1,28}[a-z0-9]$/;
const RESERVED = ['admin', 'api', 'app', 'about', 'assets', 'builder', 'css', 'dashboard', 'help',
  'index', 'js', 'login', 'logout', 'privacy', 'quiz', 'settings', 'signup', 'static', 'support', 'terms', 'www'];
const WEIGHTS = { dealbreaker: 5, important: 3, nice: 1 };
const QUIZ_UPDATABLE = ['slug', 'display_name', 'headline', 'intro', 'min_age', 'max_age', 'seeking', 'threshold',
  'contact_methods', 'notify_by_email', 'is_published', 'in_explore'];

const fresh = () => ({ users: [], session: null, quizzes: [], questions: [], attempts: [], matches: [], daily: {}, unlocks: [] });
// Like the live site: 5 quizzes a visitor a day (UTC), and paying for more (supabase/unlocks.sql).
const VISITOR_LIMIT = 5;
// Outside Africa (supabase/tips-abroad.sql): 15 a day and a tip ask after 5, no top-up,
// until the dollar packs are on (supabase/usd-unlocks.sql): then 5 a day and $2 / $3 / $5 packs.
// Demo: set db.abroad = true in the demo db to try it, and db.usd = true as well for the dollar packs.
const ABROAD_LIMIT = 15;
const tipBatches = (db) => !!db.abroad && !db.usd;
const visitorLimit = (db) => (tipBatches(db) ? ABROAD_LIMIT : VISITOR_LIMIT);
const TIERS = {
  NGN: [{ quizzes: 5, price: 300 }, { quizzes: 8, price: 800 }, { quizzes: 15, price: 1000 }],
  USD: [{ quizzes: 5, price: 2 }, { quizzes: 8, price: 3 }, { quizzes: 15, price: 5 }],
};
const currencyFor = (db) => (db.abroad && db.usd ? 'USD' : 'NGN');
const utcDay = () => new Date().toISOString().slice(0, 10);
const clone = (x) => JSON.parse(JSON.stringify(x));
const nowIso = () => new Date().toISOString();
const ok = (data) => ({ data, error: null });
const fail = (message, code = 'P0001') => ({ data: null, error: { message, code, details: null, hint: null } });

function load() {
  try { return { ...fresh(), ...(JSON.parse(localStorage.getItem(KEY)) || {}) }; } catch { return fresh(); }
}
function save(db) {
  try { localStorage.setItem(KEY, JSON.stringify(db)); } catch { /* storage full or blocked */ }
}
function uuid() {
  if (window.crypto?.randomUUID) return crypto.randomUUID();
  const b = crypto.getRandomValues(new Uint8Array(16));
  b[6] = (b[6] & 0x0f) | 0x40; b[8] = (b[8] & 0x3f) | 0x80;
  const h = [...b].map((x) => x.toString(16).padStart(2, '0')).join('');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}
const toInt = (v) => (typeof v === 'number' && Number.isInteger(v) ? v
  : typeof v === 'string' && /^-?\d+$/.test(v.trim()) ? Number(v) : null);

export function resetDemo() {
  try { localStorage.removeItem(KEY); } catch { /* ignore */ }
}

function quizProblem(db, q) {
  if (!SLUG_RE.test(q.slug || '') || RESERVED.includes(q.slug)) {
    return fail('new row for relation "quizzes" violates check constraint "quizzes_slug_check"', '23514');
  }
  if (db.quizzes.some((x) => x.slug === q.slug && x.id !== q.id)) {
    return fail('duplicate key value violates unique constraint "quizzes_slug_key"', '23505');
  }
  const name = String(q.display_name || '');
  if (name.length < 1 || name.length > 40) return fail('display_name check failed', '23514');
  if (q.headline && q.headline.length > 80) return fail('headline check failed', '23514');
  if (q.intro && q.intro.length > 400) return fail('intro check failed', '23514');
  if (!Number.isInteger(q.min_age) || !Number.isInteger(q.max_age) || q.min_age < 18 || q.max_age > 99 || q.max_age < q.min_age) {
    return fail('age_range_valid check failed', '23514');
  }
  if (!['male', 'female', 'both'].includes(q.seeking ?? 'both')) return fail('quizzes_seeking_check failed', '23514');
  if (!Number.isInteger(q.threshold) || q.threshold < 0 || q.threshold > 100) return fail('threshold check failed', '23514');
  if (!Array.isArray(q.contact_methods) || q.contact_methods.length < 1
      || q.contact_methods.some((m) => !['instagram', 'snapchat', 'x', 'whatsapp', 'email'].includes(m))) {
    return fail('contact_methods check failed', '23514');
  }
  return null;
}

function splitTop(s) {
  const out = []; let depth = 0; let cur = '';
  for (const ch of s) {
    if (ch === '(') depth += 1;
    if (ch === ')') depth -= 1;
    if (ch === ',' && depth === 0) { out.push(cur.trim()); cur = ''; } else cur += ch;
  }
  if (cur.trim()) out.push(cur.trim());
  return out;
}

export function createDemoClient() {
  // ---------------------------------------------------------------- auth
  const auth = {
    async getSession() {
      return { data: { session: load().session }, error: null };
    },
    // Like Auth's getUser(): the account as stored now, not as the session saved it.
    async getUser() {
      const db = load();
      if (!db.session) return { data: { user: null }, error: { message: 'Not signed in' } };
      const row = db.users.find((u) => u.id === db.session.user.id);
      return { data: { user: { ...db.session.user, user_metadata: { ...(row?.user_metadata || db.session.user.user_metadata || {}) } } }, error: null };
    },
    async signInWithOtp({ email }) {
      const db = load();
      const addr = String(email || '').trim().toLowerCase();
      let user = db.users.find((u) => u.email === addr);
      if (!user) { user = { id: uuid(), email: addr, created_at: nowIso() }; db.users.push(user); }
      user.last_sign_in_at = nowIso();
      db.session = { access_token: 'demo', token_type: 'bearer', user: { id: user.id, email: user.email } };
      save(db);
      return { data: {}, error: null };
    },
    // Demo stand-in for Google: signs in as a made-up Gmail user.
    async signInWithOAuth({ options } = {}) {
      await auth.signInWithOtp({ email: 'demo.user@gmail.com' });
      location.href = options?.redirectTo || '/dashboard.html';
      return { data: {}, error: null };
    },
    async updateUser({ data } = {}) {
      const db = load();
      if (!db.session) return { data: { user: null }, error: { message: 'Not signed in' } };
      db.session.user.user_metadata = { ...(db.session.user.user_metadata || {}), ...(data || {}) };
      const row = db.users.find((u) => u.id === db.session.user.id); // so Explore sees it, like auth.users
      if (row) row.user_metadata = { ...db.session.user.user_metadata };
      save(db);
      return { data: { user: db.session.user }, error: null };
    },
    async signOut() {
      const db = load();
      db.session = null;
      save(db);
      return { error: null };
    },
  };

  // ---------------------------------------------------------------- tables
  class Query {
    constructor(table) {
      this.table = table;
      this.op = 'select';
      this.cols = '*';
      this.returning = false;
      this.filters = [];
      this.orders = [];
      this.mode = 'many';
      this.payload = null;
    }

    select(cols = '*') {
      if (this.op === 'select') this.cols = cols; else { this.returning = true; this.cols = cols; }
      return this;
    }
    insert(p) { this.op = 'insert'; this.payload = p; return this; }
    update(p) { this.op = 'update'; this.payload = p; return this; }
    delete() { this.op = 'delete'; return this; }
    eq(col, val) { this.filters.push((r) => String(r[col]) === String(val)); return this; }
    in(col, vals) { const set = new Set(vals.map(String)); this.filters.push((r) => set.has(String(r[col]))); return this; }
    order(col, { ascending = true } = {}) { this.orders.push([col, ascending]); return this; }
    single() { this.mode = 'single'; return this; }
    maybeSingle() { this.mode = 'maybe'; return this; }
    then(resolve, reject) { return Promise.resolve().then(() => this.run()).then(resolve, reject); }

    project(db, row) {
      if (this.cols === '*' || !this.cols) return clone(row);
      const out = {};
      for (const item of splitTop(this.cols)) {
        if (item === '*') { Object.assign(out, clone(row)); continue; }
        const m = item.match(/^(?:([a-z_]+):)?([a-z_]+)\(([^)]*)\)$/);
        if (m) {
          const [, alias = m[2], table, cols] = m;
          const fk = `${table.replace(/s$/, '')}_id`;
          const target = (db[table] || []).find((x) => x.id === row[fk]);
          out[alias] = target ? Object.fromEntries(cols.split(',').map((c) => c.trim()).filter(Boolean).map((c) => [c, clone(target[c])])) : null;
        } else {
          out[item] = clone(row[item] ?? null);
        }
      }
      return out;
    }

    shape(rows) {
      if (this.mode === 'single') {
        return rows.length === 1 ? ok(rows[0]) : fail('JSON object requested, multiple (or no) rows returned', 'PGRST116');
      }
      if (this.mode === 'maybe') {
        return rows.length > 1 ? fail('JSON object requested, multiple (or no) rows returned', 'PGRST116') : ok(rows[0] ?? null);
      }
      return ok(rows);
    }

    run() {
      const db = load();
      const me = db.session?.user?.id;
      if (!me || !['quizzes', 'questions', 'attempts', 'matches'].includes(this.table)) {
        return fail('permission denied', '42501');
      }
      const mine = new Set(db.quizzes.filter((q) => q.owner_id === me).map((q) => q.id));
      const visible = (r) => (this.table === 'quizzes' ? r.owner_id === me : mine.has(r.quiz_id));
      const matches = (r) => visible(r) && this.filters.every((f) => f(r));

      if (this.op === 'select') {
        let rows = db[this.table].filter(matches);
        for (const [c, asc] of [...this.orders].reverse()) {
          rows = [...rows].sort((a, b) => (a[c] < b[c] ? -1 : a[c] > b[c] ? 1 : 0) * (asc ? 1 : -1));
        }
        return this.shape(rows.map((r) => this.project(db, r)));
      }

      if (this.op === 'insert') {
        if (this.table !== 'quizzes') return fail('permission denied', '42501');
        const p = this.payload || {};
        if (db.quizzes.filter((q) => q.owner_id === me).length >= 5) return fail('You can have up to 5 quizzes.');
        const quiz = {
          id: uuid(), owner_id: me, slug: p.slug, display_name: p.display_name,
          headline: p.headline ?? null, intro: p.intro ?? null,
          min_age: p.min_age ?? 18, max_age: p.max_age ?? 99, seeking: p.seeking ?? 'both', threshold: p.threshold ?? 70,
          contact_methods: p.contact_methods ?? ['instagram', 'x'],
          notify_by_email: p.notify_by_email ?? true, is_published: !!p.is_published, in_explore: !!p.in_explore,
          view_count: 0, created_at: nowIso(), updated_at: nowIso(),
        };
        const problem = quizProblem(db, quiz);
        if (problem) return problem;
        db.quizzes.push(quiz);
        save(db);
        return this.returning ? this.shape([this.project(db, quiz)]) : ok(null);
      }

      if (this.op === 'update') {
        const p = this.payload || {};
        const targets = db[this.table].filter(matches);
        for (const row of targets) {
          if (this.table === 'quizzes') {
            const bad = Object.keys(p).find((k) => !QUIZ_UPDATABLE.includes(k));
            if (bad) return fail(`permission denied for column ${bad}`, '42501');
            const next = { ...row, ...p, updated_at: nowIso() };
            const problem = quizProblem(db, next);
            if (problem) return problem;
            Object.assign(row, next);
          } else if (this.table === 'matches') {
            if (Object.keys(p).some((k) => k !== 'status')) return fail('permission denied', '42501');
            if (!['new', 'contacted', 'archived'].includes(p.status)) return fail('status check failed', '23514');
            row.status = p.status;
          } else {
            return fail('permission denied', '42501');
          }
        }
        save(db);
        return ok(null);
      }

      if (this.op === 'delete') {
        const targets = new Set(db[this.table].filter(matches).map((r) => r.id));
        if (this.table === 'quizzes') {
          db.quizzes = db.quizzes.filter((q) => !targets.has(q.id));
          db.questions = db.questions.filter((q) => !targets.has(q.quiz_id));
          db.attempts = db.attempts.filter((a) => !targets.has(a.quiz_id));
          db.matches = db.matches.filter((m) => !targets.has(m.quiz_id));
        } else if (this.table === 'matches') {
          db.matches = db.matches.filter((m) => !targets.has(m.id));
        } else {
          return fail('permission denied', '42501');
        }
        save(db);
        return ok(null);
      }
      return fail('unsupported', '42601');
    }
  }

  // ---------------------------------------------------------------- functions
  const findQuiz = (db, slug, me) => db.quizzes.find((q) => q.slug === String(slug || '').trim().toLowerCase()
    && (q.is_published || q.owner_id === me));
  const quizQuestions = (db, quizId) => db.questions.filter((q) => q.quiz_id === quizId)
    .sort((a, b) => a.position - b.position || (a.created_at < b.created_at ? -1 : 1));
  // Like browse_quizzes(): two questions for the Explore card, preferring ones
  // that aren't from the ready-made starter set.
  const sampleQuestions = (db, quizId) => quizQuestions(db, quizId)
    .map((x, i) => ({ prompt: x.prompt, i, common: STARTER_PROMPTS.includes(x.prompt) }))
    .sort((a, b) => Number(a.common) - Number(b.common) || a.i - b.i)
    .slice(0, 2).map((x) => x.prompt.slice(0, 90));

  const RPC = {
    get_public_quiz({ p_slug }, db, me) {
      const quiz = findQuiz(db, p_slug, me);
      if (!quiz) return ok(null);
      quiz.view_count += 1;
      save(db);
      return ok({
        slug: quiz.slug, display_name: quiz.display_name, headline: quiz.headline, intro: quiz.intro,
        min_age: quiz.min_age, max_age: quiz.max_age, ask_gender: (quiz.seeking ?? 'both') !== 'both',
        contact_methods: [...quiz.contact_methods],
        is_published: quiz.is_published,
        visitor_limit: visitorLimit(db),
        tip_at: tipBatches(db) ? VISITOR_LIMIT : null,
        preview: false, // in demo you play the visitor, so you can see the whole flow
        questions: quizQuestions(db, quiz.id).map((q) => ({ id: q.id, prompt: q.prompt, options: [...q.options] })),
      });
    },

    submit_attempt({ p_slug, p_age, p_answers, p_gender }, db, me) {
      const age = toInt(p_age);
      if (age === null || age < 18) return ok({ ok: false, error: 'adults_only' });
      if (age > 120) return ok({ ok: false, error: 'invalid_age' });
      if (!p_answers || typeof p_answers !== 'object' || Array.isArray(p_answers)) return ok({ ok: false, error: 'invalid_answers' });
      const quiz = findQuiz(db, p_slug, me);
      if (!quiz) return ok({ ok: false, error: 'not_found' });
      const seeking = quiz.seeking ?? 'both';
      if (seeking !== 'both' && !['male', 'female'].includes(p_gender)) return ok({ ok: false, error: 'gender_required' });
      db.daily = db.daily || {};
      const taken = db.daily[utcDay()] || 0;
      if (taken >= visitorLimit(db)) return ok({ ok: false, error: 'visitor_daily_limit' });

      let total = 0; let earned = 0; let failedDealbreaker = false;
      const common = []; const clean = {};
      for (const q of quizQuestions(db, quiz.id)) {
        const w = WEIGHTS[q.importance];
        total += w;
        const a = toInt(p_answers[q.id]);
        if (a !== null) clean[q.id] = a;
        if (a !== null && q.accepted.includes(a)) {
          earned += w;
          if (q.importance !== 'nice' && common.length < 3) common.push(q.prompt);
        } else if (q.importance === 'dealbreaker') {
          failedDealbreaker = true;
        }
      }
      if (total === 0) return ok({ ok: false, error: 'not_found' });

      const score = Math.round((100 * earned) / total);
      let reason = null;
      if (age < quiz.min_age || age > quiz.max_age) reason = 'age';
      else if (seeking !== 'both' && p_gender !== seeking) reason = 'gender';
      else if (failedDealbreaker) reason = 'dealbreaker';
      else if (score < quiz.threshold) reason = 'score';

      const token = reason === null ? uuid() : null;
      db.attempts.push({
        id: uuid(), quiz_id: quiz.id, age, answers: clean, score, matched: reason === null, reason,
        contact_token: token, token_used: false, ip_hash: null, created_at: nowIso(),
      });
      db.daily[utcDay()] = taken + 1;
      save(db);

      if (reason === null) {
        return ok({ ok: true, matched: true, score, token, common, contact_methods: [...quiz.contact_methods] });
      }
      return ok({ ok: true, matched: false, reason: reason === 'age' ? 'age' : 'not_compatible' });
    },

    submit_contact({ p_token, p_name, p_method, p_value, p_note, p_consent }, db) {
      if (p_consent !== true) return ok({ ok: false, error: 'consent_required' });
      const attempt = db.attempts.find((a) => a.contact_token && a.contact_token === p_token);
      if (!attempt || !attempt.matched) return ok({ ok: false, error: 'invalid_token' });
      if (attempt.token_used) return ok({ ok: false, error: 'already_submitted' });
      if (Date.now() - new Date(attempt.created_at).getTime() > 2 * 60 * 60 * 1000) return ok({ ok: false, error: 'expired' });
      const quiz = db.quizzes.find((q) => q.id === attempt.quiz_id);
      if (!p_method || !quiz.contact_methods.includes(p_method)) return ok({ ok: false, error: 'method_not_allowed' });

      const name = String(p_name || '').trim();
      if (name.length < 1 || name.length > 60) return ok({ ok: false, error: 'invalid_name' });
      const note = String(p_note || '').trim() || null;
      if (note && note.length > 500) return ok({ ok: false, error: 'note_too_long' });

      let value = String(p_value || '').trim();
      if (p_method === 'instagram' || p_method === 'x') {
        value = value
          .replace(/^(https?:\/\/)?(www\.|m\.|mobile\.)?(instagram\.com|instagr\.am|x\.com|twitter\.com)\//i, '')
          .replace(/[/?#].*$/, '')
          .replace(/^@+/, '');
        if (p_method === 'instagram') {
          value = value.toLowerCase();
          if (!/^[a-z0-9._]{1,30}$/.test(value) || !/[a-z0-9]/.test(value)) return ok({ ok: false, error: 'invalid_instagram' });
        } else if (!/^[A-Za-z0-9_]{1,15}$/.test(value)) {
          return ok({ ok: false, error: 'invalid_x' });
        }
      } else if (p_method === 'snapchat') {
        value = value
          .replace(/^(https?:\/\/)?(www\.)?snapchat\.com\/(add\/)?/i, '')
          .replace(/[/?#].*$/, '')
          .replace(/^@+/, '')
          .toLowerCase();
        if (!/^[a-z][a-z0-9._-]{1,13}[a-z0-9]$/.test(value)) return ok({ ok: false, error: 'invalid_snapchat' });
      } else if (p_method === 'email') {
        value = value.toLowerCase();
        if (value.length > 254 || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(value)) return ok({ ok: false, error: 'invalid_email' });
      } else {
        value = value.replace(/[\s().-]/g, '');
        if (!/^\+[1-9]\d{7,14}$/.test(value)) return ok({ ok: false, error: 'invalid_whatsapp' });
      }

      db.matches.push({
        id: uuid(), quiz_id: quiz.id, attempt_id: attempt.id, name, contact_method: p_method,
        contact_value: value, note, score: attempt.score, consent_at: nowIso(), status: 'new', created_at: nowIso(),
      });
      attempt.token_used = true;
      save(db);
      return ok({ ok: true });
    },

    slug_available({ p_slug }, db, me) {
      if (!me) return fail('permission denied', '42501');
      const s = String(p_slug || '').trim().toLowerCase();
      return ok(SLUG_RE.test(s) && !RESERVED.includes(s) && !db.quizzes.some((q) => q.slug === s && q.owner_id !== me));
    },

    save_questions({ p_quiz_id, p_questions }, db, me) {
      if (!me) return fail('permission denied', '42501');
      const quiz = db.quizzes.find((q) => q.id === p_quiz_id && q.owner_id === me);
      if (!quiz) return fail('Quiz not found');
      if (!Array.isArray(p_questions)) return fail('Questions must be a list');
      if (p_questions.length > 30) return fail('A quiz can have up to 30 questions');

      const existing = new Map(db.questions.filter((q) => q.quiz_id === quiz.id).map((q) => [q.id, q]));
      const next = [];
      for (const [i, raw] of p_questions.entries()) {
        const prompt = String(raw.prompt || '').trim();
        const options = (raw.options || []).map((o) => String(o).trim());
        const accepted = (raw.accepted || []).map(toInt);
        const importance = raw.importance || 'important';
        const valid = prompt.length >= 1 && prompt.length <= 200
          && options.length >= 2 && options.length <= 6 && !options.includes('') && options.join('|').length <= 600
          && accepted.length >= 1 && accepted.every((a) => a !== null && a >= 0 && a < options.length)
          && ['dealbreaker', 'important', 'nice'].includes(importance);
        if (!valid) return fail('new row for relation "questions" violates check constraint', '23514');
        next.push({
          id: raw.id || uuid(), quiz_id: quiz.id, position: i, prompt, options, accepted, importance,
          created_at: existing.get(raw.id)?.created_at || nowIso(),
        });
      }
      db.questions = db.questions.filter((q) => q.quiz_id !== quiz.id).concat(next);
      save(db);
      return ok(null);
    },

    record_country() {
      return ok(null); // no network country in demo mode
    },

    // Mirrors explore_quizzes() in supabase/explore.sql, without countries or
    // daily counts. In demo you play every role, so your own quizzes are
    // suggested too (the real one never suggests a creator's own quiz).
    explore_quizzes({ p_exclude = [], p_age = null, p_gender = null, p_limit = 3 }, db) {
      const skip = new Set((p_exclude || []).map((x) => String(x).toLowerCase()));
      const list = db.quizzes
        .filter((q) => q.is_published && q.in_explore && !skip.has(q.slug))
        .filter((q) => p_age == null || (p_age >= q.min_age && p_age <= q.max_age))
        .filter((q) => !['male', 'female'].includes(p_gender) || (q.seeking ?? 'both') === 'both' || q.seeking === p_gender)
        .sort(() => Math.random() - 0.5)
        .slice(0, Math.min(Math.max(p_limit || 3, 1), 6))
        .map((q) => ({
          slug: q.slug, display_name: q.display_name, headline: q.headline || null,
          questions: quizQuestions(db, q.id).length, local: false,
        }));
      return ok({ country: null, quizzes: list });
    },

    // Mirrors browse_quizzes() in supabase/browse.sql and supabase/explore-states.sql,
    // without daily counts or a seeded order. A demo quiz's country is its `country`
    // field (none by default), the visitor's is db.visitor_country. Your own quizzes show too, as above.
    browse_quizzes({ p_country = null, p_age = null, p_gender = null, p_exclude = [], p_offset = 0, p_limit = 12, p_from = null, p_state = null, p_near = null }, db, me) {
      const STATES = 'AB AD AK AN BA BY BE BO CR DE EB ED EK EN FC GO IM JI KD KN KT KE KO KW LA NA NI OG ON OS OY PL RI SO TA YO ZA'.split(' ');
      const ngState = (x) => (STATES.includes(String(x || '').toUpperCase()) ? String(x).toUpperCase() : null);
      const countryOf = (q) => q.country || null;
      const stateOf = (q) => (countryOf(q) === 'NG' ? ngState(db.users.find((u) => u.id === q.owner_id)?.user_metadata?.explore_state) : null);
      const visitorCountry = db.visitor_country || null;
      const pick = p_country == null ? visitorCountry : String(p_country).toUpperCase() === 'ALL' ? null : String(p_country).toUpperCase();
      const pickState = pick === 'NG' ? ngState(p_state) : null;
      const near = ngState(p_near);
      const skip = new Set((p_exclude || []).map((x) => String(x).toLowerCase()));
      // The creator's gender, only when they show it (like explore_list.creator_gender).
      const shownGender = (q) => {
        const m = db.users.find((u) => u.id === q.owner_id)?.user_metadata || {};
        return ['male', 'female'].includes(m.explore_gender) && m.explore_gender_public === true ? m.explore_gender : null;
      };
      const all = db.quizzes
        .filter((q) => q.is_published && q.in_explore && !skip.has(q.slug))
        .filter((q) => p_age == null || (p_age >= q.min_age && p_age <= q.max_age))
        .filter((q) => !['male', 'female'].includes(p_gender) || (q.seeking ?? 'both') === 'both' || q.seeking === p_gender)
        .filter((q) => !['male', 'female'].includes(p_from) || shownGender(q) === p_from);
      // Best age fit first, as on the live site: the creator's saved age inside the
      // range on your own quiz, or close to yours; else how central you are in theirs.
      const savedAge = (q) => {
        const m = db.users.find((u) => u.id === q.owner_id)?.user_metadata || {};
        const a = Number(m.explore_age);
        return Number.isInteger(a) && a >= 18 && a <= 99 ? a : null;
      };
      const mine = me ? db.quizzes.find((q) => q.owner_id === me && q.is_published) : null;
      const fit = (q) => {
        if (p_age == null) return 0;
        const c = savedAge(q);
        if (c != null && mine) {
          const out = Math.max(mine.min_age - c, c - mine.max_age, 0);
          return out === 0 ? 0 : Math.min(3, 1 + Math.floor((out - 1) / 3));
        }
        if (c != null) return Math.min(3, Math.floor(Math.abs(c - p_age) / 3));
        return Math.min(3, Math.floor((Math.abs(2 * p_age - q.min_age - q.max_age) + Math.floor(Math.max(0, q.max_age - q.min_age - 15) / 2)) / 6));
      };
      const inCountry = all.filter((q) => !pick || countryOf(q) === pick);
      const chosen = inCountry.filter((q) => !pickState || stateOf(q) === pickState);
      const far = (q) => (near && stateOf(q) === near ? 0 : 1);
      chosen.sort((a, b) => far(a) - far(b) || fit(a) - fit(b) || Number(savedAge(a) == null) - Number(savedAge(b) == null));
      const count = (list, key) => {
        const m = new Map();
        list.forEach((q) => { const k = key(q); if (k) m.set(k, (m.get(k) || 0) + 1); });
        return [...m].map(([code, n]) => ({ code, n }));
      };
      const page = chosen.slice(Math.max(0, p_offset || 0), Math.max(0, p_offset || 0) + Math.min(Math.max(p_limit || 12, 1), 24))
        .map((q) => ({
          slug: q.slug, display_name: q.display_name, headline: q.headline || null, questions: quizQuestions(db, q.id).length, country: countryOf(q),
          state: stateOf(q), min_age: q.min_age, max_age: q.max_age, sample: sampleQuestions(db, q.id), creator_gender: shownGender(q),
        }));
      const left = Math.max(0, visitorLimit(db) - ((db.daily || {})[utcDay()] || 0));
      return ok({
        visitor_country: visitorCountry, country: pick, state: pickState, total: chosen.length, all_total: all.length,
        countries: count(all, countryOf).sort((a, b) => b.n - a.n),
        states: pick === 'NG' ? count(inCountry, stateOf).sort((a, b) => a.code.localeCompare(b.code)) : null,
        quizzes: page, limit: visitorLimit(db), left_today: left,
      });
    },

    count_explore({ p_kind }, db) {
      // Demo: nothing leaves the browser; a tally is kept here so the counters can be checked.
      db.counted = { ...(db.counted || {}), [p_kind]: ((db.counted || {})[p_kind] || 0) + 1 };
      save(db);
      return ok(null);
    },

    // The brand card in Explore (supabase/sponsored-cards.sql). Demo: a made-up brand,
    // and its views and clicks tallied here like the counters above.
    active_sponsored_card({ p_placement }) {
      if (p_placement !== 'explore') return ok(null);
      return ok({ id: 'demo-card', brand: 'Mama Tee\u2019s Kitchen', headline: 'Found your match? Bring them to dinner.', line: 'Dinner for two on Fridays, \u20a618,000.', button: 'Book a table', url: 'https://example.com/', button_bg: '#e4dccb', button_fg: '#233d32' });
    },
    count_sponsored({ p_kind }, db) {
      db.counted = { ...(db.counted || {}), [`ad_${p_kind}`]: ((db.counted || {})[`ad_${p_kind}`] || 0) + 1 };
      save(db);
      return ok(null);
    },

    // Notifications (supabase/push-notifications.sql). Demo: a made-up key, and the
    // devices kept in this browser; nothing is ever sent.
    push_public_key() {
      return ok('BDezoRKqSBPN74sTQ3f2kfddlHi4QBSjDJKSd5Owu3uZCw3goqcYy6EoY3wg3ZWfmjMp9Z6ydiD0mxbshrgCnz4');
    },
    save_push_subscription({ p_endpoint }, db, me) {
      if (!me) return ok({ ok: false, error: 'signed_out' });
      db.push = (db.push || []).filter((p) => p.endpoint !== p_endpoint).concat({ endpoint: p_endpoint, user_id: me });
      save(db);
      return ok({ ok: true });
    },
    push_status({ p_endpoint }, db, me) {
      return ok((db.push || []).some((p) => p.endpoint === p_endpoint && p.user_id === me));
    },
    // Install counting (supabase/app-installs.sql). Demo: kept in this browser.
    record_app_event({ p_device, p_event, p_platform }, db) {
      db.appEvents = (db.appEvents || []).concat({ device: p_device, event: p_event, platform: p_platform, at: new Date().toISOString() });
      save(db);
      return ok(null);
    },
    delete_push_subscription({ p_endpoint }, db, me) {
      db.push = (db.push || []).filter((p) => !(p.endpoint === p_endpoint && p.user_id === me));
      save(db);
      return ok(null);
    },

    // More quizzes today (supabase/unlocks.sql). Demo: no real payment; a started
    // checkout counts as paid 3 seconds after demo_pay_unlock.
    get_unlock_offer(args, db) {
      const max = 3; // unlock_max_per_day
      const done = (db.unlocks || []).filter((u) => u.used_day === utcDay()).length;
      const used = done >= max;
      const waiting = (db.unlocks || []).some((u) => u.status === 'pending' && u.pay_at && Date.now() >= u.pay_at && u.lost);
      const left = Math.max(0, visitorLimit(db) - ((db.daily || {})[utcDay()] || 0));
      const currency = currencyFor(db);
      return ok({ mode: 'on', abroad: !!db.abroad, currency, usd_mode: db.usd ? 'on' : 'off', tiers: TIERS[currency].map((t) => ({ ...t, currency })), used_today: used, topups_today: done, topups_max: max, topups_left: Math.max(0, max - done), paid_waiting: waiting, limit: visitorLimit(db), left_today: left });
    },
    create_unlock({ p_tier }, db) {
      db.unlocks = db.unlocks || [];
      if (![5, 8, 15].includes(p_tier)) return ok({ ok: false, error: 'bad_tier' });
      if (db.unlocks.filter((u) => u.used_day === utcDay()).length >= 3) return ok({ ok: false, error: 'already_today' });
      const code = (uuid() + uuid()).replace(/-/g, '');
      db.unlocks.push({ code, tier: p_tier, quizzes: p_tier, status: 'pending', pay_at: null, used_day: null, currency: currencyFor(db) });
      save(db);
      return ok({ ok: true, code });
    },
    demo_pay_unlock({ p_code }, db) {
      const u = (db.unlocks || []).find((x) => x.code === p_code);
      if (u) { u.pay_at = Date.now() + 3000; save(db); }
      return ok(null);
    },
    // A gift of extra quizzes today for signed-in people (supabase/christmas-gift.sql).
    // Demo: db.gift = the number of extra quizzes; none by default.
    get_gift(args, db) {
      const extra = Number(db.gift) || 0;
      if (!db.session || !extra) return ok(null);
      const end = new Date(); end.setUTCHours(24, 0, 0, 0);
      const limit = VISITOR_LIMIT + extra;
      return ok({ quizzes: extra, ends_at: end.toISOString().replace(/\.\d+Z$/, 'Z'), limit, left_today: Math.max(0, limit - ((db.daily || {})[utcDay()] || 0)) });
    },
    // Stands in for asking Bachs (unlock-checkout, action 'verify'). Demo: u.paying
    // marks a bank transfer sent but not confirmed yet.
    demo_bachs_check({ p_code }, db) {
      const u = (db.unlocks || []).find((x) => x.code === p_code);
      if (!u) return ok({ status: 'unknown' });
      if (u.status !== 'pending') return ok({ status: u.status });
      return ok({ status: 'pending', paying: !!u.paying && !(u.pay_at && Date.now() >= u.pay_at) });
    },
    claim_paid_unlocks(args, db) {
      // Demo: a paid checkout whose code this browser lost (u.lost) is added here.
      let total = 0;
      for (const u of db.unlocks || []) {
        if (u.status === 'pending' && u.pay_at && Date.now() >= u.pay_at && u.lost) {
          u.status = 'used'; u.used_day = utcDay(); total += u.quizzes || 5;
        }
      }
      if (total) { db.daily = db.daily || {}; db.daily[utcDay()] = (db.daily[utcDay()] || 0) - total; save(db); }
      return ok({ status: total ? 'unlocked' : 'none', quizzes: total });
    },
    redeem_unlock({ p_code }, db) {
      const u = (db.unlocks || []).find((x) => x.code === p_code);
      if (!u) return ok({ status: 'unknown' });
      if (u.status === 'pending' && u.pay_at && Date.now() >= u.pay_at) u.status = 'paid';
      if (u.status === 'pending') return ok({ status: 'pending' });
      const n = u.quizzes || 5;
      if (u.status === 'used') return ok({ status: u.used_day === utcDay() ? 'unlocked' : 'used', quizzes: n, again: true });
      db.daily = db.daily || {};
      db.daily[utcDay()] = (db.daily[utcDay()] || 0) - n;
      u.status = 'used';
      u.used_day = utcDay();
      save(db);
      return ok({ status: 'unlocked', quizzes: n });
    },

    get_site_stats(args, db) {
      const countries = new Set(db.attempts.map((a) => a.country).filter((c) => /^[A-Z]{2}$/.test(c || '')));
      return ok({
        quizzes_taken: db.attempts.length, matches: db.attempts.filter((a) => a.matched).length,
        countries: countries.size, updated_at: new Date().toISOString(),
      });
    },

    report_quiz({ p_slug, p_reason }, db) {
      if (!['offensive', 'sexual', 'spam', 'underage', 'other'].includes(p_reason)) return fail('invalid_reason', '22023');
      if (!findQuiz(db, p_slug, null)) return fail('quiz_not_found', 'P0002');
      return ok('ok'); // demo: nothing is stored
    },

    // For a creator, about someone who matched with them.
    report_match({ p_match, p_reason }, db, me) {
      if (!['rude', 'money', 'fake', 'underage', 'other'].includes(p_reason)) return fail('invalid_reason', '22023');
      const m = db.matches.find((x) => x.id === p_match);
      if (!m || db.quizzes.find((q) => q.id === m.quiz_id)?.owner_id !== me) return fail('match_not_found', 'P0002');
      return ok('ok'); // demo: nothing is stored
    },

    // The account and everything that belongs to it.
    delete_account(_args, db, me) {
      if (!me) return fail('permission denied', '42501');
      const mine = new Set(db.quizzes.filter((q) => q.owner_id === me).map((q) => q.id));
      ['questions', 'attempts', 'matches'].forEach((t) => { db[t] = db[t].filter((r) => !mine.has(r.quiz_id)); });
      db.quizzes = db.quizzes.filter((q) => !mine.has(q.id));
      db.users = db.users.filter((u) => u.id !== me);
      db.session = null;
      save(db);
      return ok('ok');
    },

    save_quota() {
      return ok({ used: 0, limit: null }); // no daily limits in demo mode
    },

    is_admin(_args, _db, me) {
      return ok(!!me); // in demo mode, whoever is signed in is the owner
    },

    // Money made (supabase/admin-revenue.sql). Demo: the paid top-ups, at the demo prices.
    admin_revenue(_args, db, me) {
      if (!me) return fail('not_allowed', '42501');
      const price = { NGN: { 5: 300, 8: 800, 15: 1000 }, USD: { 5: 2, 8: 3, 15: 5 } };
      const day = new Date().toLocaleDateString('en-CA', { timeZone: 'Africa/Lagos' });
      const out = { rate: 1525, ngn_today: 0, ngn_total: 0, ngn_sales_today: 0, ngn_sales: 0, usd_today: 0, usd_total: 0, usd_sales_today: 0, usd_sales: 0, other_sales: 0, first_sale: null };
      (db.unlocks || []).filter((u) => u.used_day || (u.pay_at && Date.now() >= u.pay_at)).forEach((u) => {
        const cur = u.currency || 'NGN';
        const k = cur === 'USD' ? 'usd' : 'ngn';
        const amount = price[cur]?.[u.tier] || 0;
        const today = new Date(u.pay_at || Date.now()).toLocaleDateString('en-CA', { timeZone: 'Africa/Lagos' }) === day;
        out[`${k}_total`] += amount; out[`${k}_sales`] += 1;
        if (today) { out[`${k}_today`] += amount; out[`${k}_sales_today`] += 1; }
      });
      return ok(out);
    },

    // App installs (supabase/admin-installs.sql). Demo: the devices this browser recorded.
    admin_installs(_args, db, me) {
      if (!me) return fail('not_allowed', '42501');
      const ev = db.appEvents || [];
      const devices = new Set(ev.map((e) => e.device));
      const by = (p) => new Set(ev.filter((e) => e.platform === p).map((e) => e.device)).size;
      return ok({ total: devices.size, today: devices.size, ios: by('ios'), android: by('android'), desktop: by('desktop'),
        opened_today: new Set(ev.filter((e) => e.event === 'opened').map((e) => e.device)).size,
        opened_7d: new Set(ev.filter((e) => e.event === 'opened').map((e) => e.device)).size,
        since: ev[0]?.at || null, push_devices: (db.push || []).length, push_people: new Set((db.push || []).map((x) => x.user_id)).size });
    },

    // Mirrors admin_stats() in supabase/admin.sql.
    admin_stats({ p_days }, db, me) {
      if (!me) return fail('not_allowed', '42501');
      const days = Math.min(365, Math.max(1, toInt(p_days) ?? 30));
      const DAY = 86400000;
      const lagos = new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Lagos' });
      const dayOf = (iso) => lagos.format(iso ? new Date(iso) : new Date());
      const keys = Array.from({ length: days }, (_, i) => lagos.format(new Date(Date.now() - (days - 1 - i) * DAY)));
      const first = keys[0];
      const prevFirst = lagos.format(new Date(Date.now() - (2 * days - 1) * DAY));
      const inPeriod = (x) => dayOf(x.created_at) >= first;
      const inPrev = (x) => { const k = dayOf(x.created_at); return k >= prevFirst && k < first; };
      const inPeriodOrRecent = inPeriod;
      const count = (list, f = () => true) => list.filter(f).length;
      const today = dayOf();
      const weekAgo = Date.now() - 7 * DAY;
      const qCount = (id) => db.questions.filter((q) => q.quiz_id === id).length;
      const live = db.quizzes.filter((q) => q.is_published);
      const matched = db.attempts.filter((a) => a.matched);
      const ownerOf = new Map(db.quizzes.map((q) => [q.id, q.owner_id]));
      const avg = (xs) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null);
      const liveQs = live.map((q) => qCount(q.id)).filter((n) => n > 0);
      const avgQ = avg(liveQs);
      const avgScore = avg(db.attempts.map((a) => a.score));
      const avgMatch = avg(matched.map((a) => a.score));
      const by = (list, field, values) => Object.fromEntries(values.map((v) => [v, count(list, (x) => x[field] === v)]));

      return ok({
        generated_at: nowIso(),
        days,
        timezone: 'Africa/Lagos',
        totals: {
          creators: db.users.length,
          active_today: count(db.users, (u) => u.last_sign_in_at && dayOf(u.last_sign_in_at) === today),
          active_7d: count(db.users, (u) => u.last_sign_in_at && new Date(u.last_sign_in_at).getTime() >= weekAgo),
          // Demo has no sessions, so "last seen" is the last sign-in.
          returning_today: count(db.users, (u) => u.last_sign_in_at && dayOf(u.created_at) < today && dayOf(u.last_sign_in_at) === today),
          returning_7d: count(db.users, (u) => u.last_sign_in_at && new Date(u.last_sign_in_at).getTime() >= weekAgo && dayOf(u.last_sign_in_at) > dayOf(u.created_at)),
          returned_ever: count(db.users, (u) => u.last_sign_in_at && dayOf(u.last_sign_in_at) > dayOf(u.created_at)),
          signed_up_before_today: count(db.users, (u) => dayOf(u.created_at) < today),
          creators_with_quiz: new Set(db.quizzes.map((q) => q.owner_id)).size,
          creators_live: new Set(live.map((q) => q.owner_id)).size,
          creators_with_match: new Set(db.matches.map((m) => ownerOf.get(m.quiz_id))).size,
          quizzes: db.quizzes.length,
          quizzes_live: live.length,
          drafts: db.quizzes.length - live.length,
          drafts_ready: count(db.quizzes, (q) => !q.is_published && qCount(q.id) >= 3),
          avg_questions: avgQ == null ? null : Math.round(avgQ * 10) / 10,
          views: db.quizzes.reduce((n, q) => n + (q.view_count || 0), 0),
          attempts: db.attempts.length,
          matched: matched.length,
          contacts: db.matches.length,
          avg_score: avgScore == null ? null : Math.round(avgScore),
          avg_match_score: avgMatch == null ? null : Math.round(avgMatch),
        },
        period: {
          signups: count(db.users, inPeriod),
          quizzes: count(db.quizzes, inPeriod),
          attempts: count(db.attempts, inPeriod),
          matched: count(matched, inPeriod),
          contacts: count(db.matches, inPeriod),
          prev_signups: count(db.users, inPrev),
          prev_quizzes: count(db.quizzes, inPrev),
          prev_attempts: count(db.attempts, inPrev),
          prev_matched: count(matched, inPrev),
          prev_contacts: count(db.matches, inPrev),
        },
        daily: keys.map((day) => {
          const on = (x) => dayOf(x.created_at) === day;
          return {
            day,
            signups: count(db.users, on),
            quizzes: count(db.quizzes, on),
            attempts: count(db.attempts, on),
            matched: count(matched, on),
            contacts: count(db.matches, on),
          };
        }),
        reasons: by(db.attempts.filter((a) => !a.matched), 'reason', ['age', 'gender', 'dealbreaker', 'score']),
        ages: {
          '18-24': count(db.attempts, (a) => a.age >= 18 && a.age <= 24),
          '25-29': count(db.attempts, (a) => a.age >= 25 && a.age <= 29),
          '30-34': count(db.attempts, (a) => a.age >= 30 && a.age <= 34),
          '35-39': count(db.attempts, (a) => a.age >= 35 && a.age <= 39),
          '40-49': count(db.attempts, (a) => a.age >= 40 && a.age <= 49),
          '50+': count(db.attempts, (a) => a.age >= 50),
        },
        contact_methods: by(db.matches, 'contact_method', ['instagram', 'snapchat', 'x', 'whatsapp', 'email']),
        methods_offered: Object.fromEntries(['instagram', 'snapchat', 'x', 'whatsapp', 'email']
          .map((m) => [m, count(live, (q) => (q.contact_methods || []).includes(m))])),
        follow_up: by(db.matches, 'status', ['new', 'contacted', 'archived']),
        seeking: Object.fromEntries(['female', 'male', 'both'].map((k) => {
          const qs = live.filter((q) => (q.seeking ?? 'both') === k);
          const ids = new Set(qs.map((q) => q.id));
          const takers = db.attempts.filter((a) => ids.has(a.quiz_id) && inPeriod(a));
          return [k, { quizzes: qs.length, attempts: takers.length, matched: count(takers, (a) => a.matched) }];
        })),
        countries: (() => {
          const tally = (rows) => Object.entries(rows.reduce((acc, r) => {
            if (r.country) acc[r.country] = (acc[r.country] || 0) + 1;
            return acc;
          }, {})).map(([country, n]) => ({ country, n })).sort((a, b) => b.n - a.n || a.country.localeCompare(b.country));
          const takers = db.attempts.filter(inPeriodOrRecent);
          const creators = db.creator_countries || [];
          return {
            since: db.countries_since || nowIso(),
            your_country: null,
            takers: tally(takers),
            takers_unknown: count(takers, (a) => !a.country && a.country !== undefined),
            creators: tally(creators),
            creators_unknown: count(creators, (r) => !r.country),
            creators_not_seen: db.users.filter((u) => !creators.some((r) => r.user_id === u.id)).length,
          };
        })(),
        top_quizzes: live.map((q) => ({
          slug: q.slug,
          display_name: q.display_name,
          views: q.view_count || 0,
          attempts: count(db.attempts, (a) => a.quiz_id === q.id),
          matched: count(matched, (a) => a.quiz_id === q.id),
          contacts: count(db.matches, (m) => m.quiz_id === q.id),
          created_at: q.created_at,
        })).sort((a, b) => b.attempts - a.attempts || b.views - a.views).slice(0, 10),
      });
    },

    // Which dealbreakers rule out the most takers (supabase/growth-dec30.sql), from the demo's attempts.
    my_dealbreaker_misses({ p_quiz }, db, me) {
      const quiz = db.quizzes.find((q) => q.id === p_quiz && me && q.owner_id === me);
      if (!quiz) return ok([]);
      const takers = db.attempts.filter((a) => a.quiz_id === quiz.id).slice(-300);
      const out = db.questions.filter((x) => x.quiz_id === quiz.id && x.importance === 'dealbreaker').map((x) => {
        const answered = takers.filter((a) => a.answers && x.id in a.answers);
        const missed = answered.filter((a) => !(x.accepted || []).includes(Number(a.answers[x.id])));
        return { question_id: x.id, position: x.position, prompt: x.prompt, answered: answered.length, missed: missed.length };
      });
      return ok(out.sort((a, b) => b.missed - a.missed || a.position - b.position));
    },

    my_quiz_stats(_args, db, me) {
      if (!me) return fail('permission denied', '42501');
      return ok(db.quizzes.filter((q) => q.owner_id === me).map((q) => ({
        quiz_id: q.id,
        views: q.view_count,
        completions: db.attempts.filter((a) => a.quiz_id === q.id).length,
        matched: db.attempts.filter((a) => a.quiz_id === q.id && a.matched).length,
        contacts: db.matches.filter((m) => m.quiz_id === q.id).length,
      })));
    },
  };

  return {
    isDemo: true,
    auth,
    from: (table) => new Query(table),
    async rpc(name, args = {}) {
      const fn = RPC[name];
      if (!fn) return fail(`function ${name} not found`, 'PGRST202');
      const db = load();
      return fn(args, db, db.session?.user?.id || null);
    },
  };
}
