// Small DOM helpers: escaping, toasts, dialogs. No dependencies.

export const $ = (sel, root = document) => root.querySelector(sel);
export const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];

const ESC = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
/** Escape text for safe use inside HTML (always use this for data from the database). */
export const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ESC[c]);

export function debounce(fn, ms = 200) {
  let t;
  return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); };
}

// ---- toasts ---------------------------------------------------------------
function toastHost() {
  let el = document.getElementById('toasts');
  if (!el) {
    el = document.createElement('div');
    el.id = 'toasts';
    el.setAttribute('role', 'status');
    el.setAttribute('aria-live', 'polite');
    document.body.append(el);
  }
  return el;
}

/** toast('Saved'), or with an action button: toast('Deleted', { action: { label: 'Undo', fn } }) */
export function toast(message, { action, ms = 4500, kind = 'info' } = {}) {
  const el = document.createElement('div');
  el.className = `toast toast-${kind}`;
  const text = document.createElement('span');
  text.textContent = message;
  el.append(text);
  const close = () => { clearTimeout(timer); el.remove(); };
  if (action) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'btn btn-sm';
    b.textContent = action.label;
    b.addEventListener('click', () => { close(); action.fn(); });
    el.append(b);
  }
  toastHost().append(el);
  const timer = setTimeout(close, action ? Math.max(ms, 8000) : ms);
  return close;
}

// ---- dialogs ----------------------------------------------------------------
/** Opens a native <dialog>. Returns { el, close }. body is trusted HTML (escape data yourself). */
export function dialog({ title, body, wide = false, onClose }) {
  const el = document.createElement('dialog');
  el.className = wide ? 'modal wide' : 'modal';
  el.setAttribute('aria-labelledby', 'dlg-title');
  el.innerHTML = `
    <form method="dialog" class="modal-head">
      <h2 id="dlg-title">${esc(title)}</h2>
      <button class="icon-btn" aria-label="Close">✕</button>
    </form>
    <div class="modal-body">${body}</div>`;
  document.body.append(el);
  el.addEventListener('close', () => { el.remove(); onClose?.(); });
  el.showModal();
  return { el, close: () => el.close() };
}

/** Type-to-confirm dialog for irreversible actions. Resolves true / false. */
export function confirmTyped({ title, message, word = 'DELETE', confirmLabel = 'Delete forever' }) {
  return new Promise((resolve) => {
    let done = false;
    const d = dialog({
      title,
      body: `
        <p>${message}</p>
        <label class="field"><span>Type <strong>${esc(word)}</strong> to confirm</span>
          <input id="typed-confirm" autocomplete="off" spellcheck="false"></label>
        <div class="row end">
          <button class="btn" data-act="cancel">Cancel</button>
          <button class="btn btn-danger" data-act="ok" disabled>${esc(confirmLabel)}</button>
        </div>`,
      onClose: () => { if (!done) resolve(false); },
    });
    const input = $('#typed-confirm', d.el);
    const ok = $('[data-act=ok]', d.el);
    input.addEventListener('input', () => { ok.disabled = input.value.trim() !== word; });
    $('[data-act=cancel]', d.el).addEventListener('click', () => d.close());
    ok.addEventListener('click', () => { done = true; resolve(true); d.close(); });
    input.focus();
  });
}

/** Is the user typing into a field right now? (keyboard shortcuts stay out of the way) */
export function isTyping(target = document.activeElement) {
  if (!target) return false;
  const tag = target.tagName;
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || target.isContentEditable;
}
