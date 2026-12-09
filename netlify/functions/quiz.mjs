// Serves a live quiz's public questions from Netlify's cache, so opening a
// quiz link doesn't reach the database for every visitor. With the cache
// header below, a quiz shared on X costs about one database read a minute,
// however many people open it.
//
// Address: /api/quiz?slug=<quiz link name>
// The quiz page (js/quiz.js) falls back to the database by itself if this
// ever fails, and creators previewing their own quiz skip it.
//
// Uses the same public settings as the website (js/config.js). The
// publishable key is meant to be public; the database rules protect the data.
import { CONFIG } from '../../js/config.js';

const SLUG = /^[a-z0-9][a-z0-9-]{1,28}[a-z0-9]$/;

function reply(body, status, cdnCache) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      // Browsers always ask again; Netlify's shared cache answers them.
      'Cache-Control': 'public, max-age=0, must-revalidate',
      'Netlify-CDN-Cache-Control': cdnCache,
      'Netlify-Vary': 'query=slug',
    },
  });
}

export default async (req) => {
  const slug = (new URL(req.url).searchParams.get('slug') || '').trim().toLowerCase();
  if (!SLUG.test(slug)) {
    return reply(null, 404, 'public, durable, s-maxage=300');
  }

  let res;
  try {
    res = await fetch(`${CONFIG.SUPABASE_URL}/rest/v1/rpc/get_public_quiz_cached`, {
      method: 'POST',
      headers: {
        apikey: CONFIG.SUPABASE_ANON_KEY,
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      body: JSON.stringify({ p_slug: slug }),
      signal: AbortSignal.timeout(8000),
    });
  } catch {
    res = null;
  }
  if (!res || !res.ok) {
    // Never cache a failure: the page falls back to the database instead.
    return reply({ error: 'unavailable' }, 502, 'no-store');
  }

  const quiz = await res.json();
  if (!quiz) {
    // Not live (or no such quiz). Short cache, so a quiz that has just gone
    // live shows up quickly.
    return reply(null, 404, 'public, durable, s-maxage=30');
  }
  // Fresh for 60 seconds; for 5 minutes after that, the old copy is served
  // while a new one is fetched in the background.
  return reply(quiz, 200, 'public, durable, s-maxage=60, stale-while-revalidate=300');
};

export const config = {
  path: '/api/quiz',
};
