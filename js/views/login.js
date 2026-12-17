// Sign-in screen. Real mode: email magic link. Demo mode: pick a fake user.
import { store } from '../state.js';
import { esc, $ } from '../utils/ui.js';

export function mount(root) {
  const demo = store.backend.mode === 'demo';
  root.innerHTML = `
    <div class="login">
      <div class="card">
        <h1>Lead Tracker</h1>
        ${demo ? demoForm() : `
          <p class="muted">Sign in with your email. We'll send you a one-time link; no password needed.</p>
          <form id="login-form" class="stack" novalidate>
            <label class="field"><span>Email</span>
              <input type="email" id="email" autocomplete="email" required placeholder="you@company.com"></label>
            <button class="btn btn-primary" id="send">Email me a sign-in link</button>
            <p id="msg" class="small" role="status"></p>
          </form>`}
      </div>
    </div>`;

  if (demo) {
    root.addEventListener('click', async (e) => {
      const b = e.target.closest('[data-email]');
      if (!b) return;
      await store.backend.signIn(b.dataset.email);
      location.reload();
    });
    return;
  }
  const form = $('#login-form', root);
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const email = $('#email', root).value.trim();
    const msg = $('#msg', root);
    if (!/^\S+@\S+\.\S+$/.test(email)) { msg.textContent = 'Enter a valid email address.'; msg.className = 'small overdue'; return; }
    $('#send', root).disabled = true;
    try {
      await store.backend.signIn(email);
      msg.className = 'small muted';
      msg.textContent = 'If that email is on the allow-list, a sign-in link is on its way. Check your inbox (and spam).';
    } catch (err) {
      msg.className = 'small overdue';
      msg.textContent = err.message;
      $('#send', root).disabled = false;
    }
  });
}

function demoForm() {
  const users = store.backend.demoUsers();
  return `
    <p class="muted"><strong>Demo mode.</strong> No database is connected, so this uses fake data stored in your browser.
      Open the app in a second tab as the other role to see how the two people see things.</p>
    <div class="stack">${users.map((u) => `
      <button class="btn btn-primary" data-email="${esc(u.email)}">Continue as ${esc(u.name)} <span class="pill">${esc(u.role)}</span></button>`).join('')}
    </div>`;
}
