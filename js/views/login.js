// Sign-in screen. Real mode: email + password. Demo mode: pick a fake user.
import { store } from '../state.js';
import { esc, $ } from '../utils/ui.js';

export function mount(root) {
  const demo = store.backend.mode === 'demo';
  root.innerHTML = `
    <div class="login">
      <div class="card">
        <h1>Lead Tracker</h1>
        ${demo ? demoForm() : `
          <p class="muted">Sign in with your email and password.</p>
          <form id="login-form" class="stack" novalidate>
            <label class="field"><span>Email</span>
              <input type="email" id="email" name="username" autocomplete="username" required placeholder="you@company.com"></label>
            <label class="field"><span>Password</span>
              <input type="password" id="password" name="password" autocomplete="current-password" required></label>
            <button class="btn btn-primary" id="send">Sign in</button>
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
    const password = $('#password', root).value;
    if (!password) { msg.textContent = 'Enter your password.'; msg.className = 'small overdue'; return; }
    $('#send', root).disabled = true;
    try {
      await store.backend.signIn(email, password);
      msg.className = 'small muted';
      msg.textContent = 'Signing in…';
      location.reload();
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
