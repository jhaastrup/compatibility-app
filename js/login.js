import { sb, CONFIG, $, escapeHtml, setupBanner, isDemo, ADULT_KEY } from './lib.js';

setupBanner();

const { data: existing } = await sb.auth.getSession();
if (existing.session) location.replace('/dashboard.html');

const googleOn = !!CONFIG.GOOGLE_SIGN_IN;
// EMAIL SIGN-IN: OFF for now. Google is the only way in, so the Google
// button always shows. To turn email back on, uncomment the EMAIL SIGN-IN
// blocks here and in login.html.
$('#google-block').hidden = false;
/* EMAIL SIGN-IN: OFF
if (googleOn) {
  $('#google-block').hidden = false;
  $('#lead').textContent = 'Sign in with Google, or get a sign-in link by email. No password needed. Already have an account? Same thing.';
  $('#send').classList.replace('btn-primary', 'btn-secondary');
}
*/

if (isDemo) {
  $('#lead').textContent = 'Demo mode: nothing is sent. Use Google and you’ll go straight to your dashboard.';
  /* EMAIL SIGN-IN: OFF
  $('#lead').textContent = 'Demo mode: nothing is sent. Use Google or any email and you’ll go straight to your dashboard.';
  $('#send').textContent = 'Continue';
  */
}

if (new URLSearchParams(location.search).get('signin') === 'failed') {
  $('#e-form').textContent = 'Sign-in didn’t finish. Please try again.';
  $('#e-form').hidden = false;
}

// EMAIL SIGN-IN: OFF
// const email = $('#email');
const adult = $('#adult');

/* EMAIL SIGN-IN: OFF (lockButton is only used by the email form)
function lockButton(btn, seconds) {
  const label = btn.textContent;
  let left = Math.min(Math.max(seconds, 5), 300);
  btn.disabled = true;
  const tick = () => {
    if (left <= 0) {
      btn.disabled = false;
      btn.textContent = label;
      return;
    }
    btn.textContent = `Try again in ${left}s`;
    left -= 1;
    setTimeout(tick, 1000);
  };
  tick();
}
*/

// EMAIL SIGN-IN: OFF. Was: [email, adult].forEach(...)
[adult].forEach((el) => el.addEventListener('input', () => {
  $(`#${el.getAttribute('aria-describedby')}`).hidden = true;
  el.classList.remove('invalid');
}));

function checkAdult() {
  if (adult.checked) return true;
  $('#e-adult').textContent = 'You need to be 18 or older to use this.';
  $('#e-adult').hidden = false;
  adult.focus();
  return false;
}

$('#google').addEventListener('click', async () => {
  ['e-adult', 'e-form'].forEach((id) => { $(`#${id}`).hidden = true; });
  if (!checkAdult()) return;
  // Google sign-in can't carry the 18+ confirmation itself, so remember it
  // here and the dashboard saves it to the account after the redirect.
  try { localStorage.setItem(ADULT_KEY, new Date().toISOString()); } catch { /* private mode */ }
  const btn = $('#google');
  btn.disabled = true;
  $('#google-label').textContent = 'Opening Google…';
  const { error } = await sb.auth.signInWithOAuth({
    provider: 'google',
    options: { redirectTo: `${location.origin}/dashboard.html` },
  });
  if (error) {
    console.error('Google sign-in failed:', error.status, error.message);
    btn.disabled = false;
    $('#google-label').textContent = 'Continue with Google';
    $('#e-form').textContent = 'Couldn’t open Google sign-in. Please try again.';
    $('#e-form').hidden = false;
  }
});

// With the email form off, the form only holds the 18+ box and the Google
// button, so it should never submit the page.
$('#login').addEventListener('submit', (e) => e.preventDefault());

/* EMAIL SIGN-IN: OFF
$('#login').addEventListener('submit', async (e) => {
  e.preventDefault();
  ['e-email', 'e-adult', 'e-form'].forEach((id) => { $(`#${id}`).hidden = true; });
  const value = email.value.trim();
  let ok = true;
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(value)) {
    $('#e-email').textContent = value ? 'That email doesn’t look right.' : 'Enter your email.';
    $('#e-email').hidden = false;
    email.classList.add('invalid');
    ok = false;
  }
  if (!adult.checked) {
    $('#e-adult').textContent = 'You need to be 18 or older to use this.';
    $('#e-adult').hidden = false;
    ok = false;
  }
  if (!ok) return;

  const btn = $('#send');
  btn.disabled = true;
  btn.textContent = 'Sending…';

  const { error } = await sb.auth.signInWithOtp({
    email: value,
    options: {
      emailRedirectTo: `${location.origin}/dashboard.html`,
      data: { adult_confirmed_at: new Date().toISOString() },
    },
  });

  btn.disabled = false;
  btn.textContent = isDemo ? 'Continue' : 'Send me a sign-in link';

  if (!error && isDemo) {
    location.href = '/dashboard.html';
    return;
  }

  if (error) {
    console.error('Sign-in email failed:', error.status, error.code, error.message);
    const text = error.message || '';
    const useGoogle = googleOn && !isDemo;
    let msg;
    if (error.status === 429 || /rate|limit|seconds/i.test(text)) {
      // Rate limited. Lock the button for a while: every extra tap counts
      // against the same limit, including for others on the same network.
      const wait = Number((text.match(/(\d+)\s*second/) || [])[1]) || 60;
      msg = useGoogle
        ? 'Sign-in links are paused for a moment because lots of people are signing in. Use Continue with Google above to get in straight away.'
        : 'Lots of people are signing in right now, so new links are paused for a moment. The button will unlock shortly. No need to keep tapping.';
      lockButton(btn, wait);
    } else if (/not authorized|sending|smtp|email/i.test(text) || (error.status || 0) >= 500) {
      msg = useGoogle
        ? 'We can’t send sign-in emails right now. That’s on our side, not yours. Please use Continue with Google above instead.'
        : 'We couldn’t send your sign-in email just now. That’s on our side, not yours. Please try again in a few minutes.';
    } else {
      msg = 'Couldn’t send the link. Check the email address and try again.';
    }
    $('#e-form').textContent = msg;
    $('#e-form').hidden = false;
    return;
  }

  $('#app').innerHTML = `
    <div class="screen-enter">
      <div class="heart-icon" aria-hidden="true">\u{1F48C}</div>
      <h2 class="result-title">Check your inbox</h2>
      <p class="subtitle">We sent a sign-in link to <strong>${escapeHtml(value)}</strong>. Open it on this device to get started. It can take a minute, and it might land in spam.</p>
      <a class="btn btn-secondary btn-full" href="/login.html">Use a different email</a>
    </div>`;
});
*/
