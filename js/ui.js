// Small interface helpers: elements, icons, menus, dialogs, messages.
import { native, saveFile } from './native.js';

export const $ = (s, r = document) => r.querySelector(s);

export function el(tag, props = {}, ...kids) {
  const [name, ...cls] = tag.split('.');
  const e = document.createElement(name || 'div');
  if (cls.length) e.className = cls.join(' ');
  for (const [k, v] of Object.entries(props)) {
    if (v == null || v === false) continue;
    if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
    else if (k === 'style') e.style.cssText = v;
    else if (k === 'html') e.innerHTML = v; // only ever used with our own icon strings
    else if (k in e && k !== 'list' && typeof v !== 'string') e[k] = v;
    else e.setAttribute(k, v === true ? '' : v);
  }
  e.append(...kids.flat().filter(k => k != null && k !== false));
  return e;
}

const P = {
  back: 'M15 5l-7 7 7 7', plus: 'M12 5v14M5 12h14', close: 'M6 6l12 12M18 6L6 18', more: 'M5 12h.01M12 12h.01M19 12h.01', check: 'M5 12.5l4.5 4.5L19 7.5',
  undo: 'M8 5L4 9l4 4M4 9h10a6 6 0 010 12h-3', redo: 'M16 5l4 4-4 4M20 9H10a6 6 0 000 12h3',
  pages: 'M4 4h6v7H4zM14 4h6v7h-6zM4 14h6v6H4zM14 14h6v6h-6z', bookmark: 'M7 4h10v16l-5-4-5 4z', share: 'M12 15V4M8 7.5L12 3.5l4 4M6 11H5v9h14v-9h-1', mic: 'M12 4a3 3 0 013 3v4a3 3 0 01-6 0V7a3 3 0 013-3zM6 11a6 6 0 0012 0M12 17v3',
  pen: 'M12 3l5 9-3 7h-4l-3-7zM12 3v9M10 21h4', pencil: 'M4 20l1.2-4.6L16.5 4.1l3.4 3.4L8.6 18.8zM14 6.6l3.4 3.4', hl: 'M8 13l7-9 5 4-7 9H9zM9 17l-3 3H3l5-7', eraser: 'M9 20l-5.5-5.5L13 5l7 7-8 8zM8 10l7 7M9 20h11',
  lasso: 'M12 4c5 0 8 2.4 8 5.5S17 15 12 15s-8-2.400-8-5.500S7 4 12 4zM7.500 14.200c-1.500 1-1.500 3 0 3.300s2.500 1 1.500 3', shape: 'M4 13h8v7H4zM16 10a4 4 0 100-8 4 4 0 000 8zM16 14l4 6h-6z', tape: 'M3 9h18v6H3zM3 9l2 2-2 2 2 2M21 9l-2 2 2 2-2 2', text: 'M5 7V5h14v2M12 5v14M9 19h6', image: 'M4 5h16v14H4zM4 16l5-5 4 4 2-2 5 5M15.500 9.500h.01', laser: 'M4 20L14 10M17 3v3M17 11v3M12.500 7h2M19.500 7h2', hand: 'M8 12V6a1.500 1.500 0 013 0v5-7a1.500 1.500 0 013 0v7-5a1.500 1.500 0 013 0v8a6 6 0 01-6 6c-3 0-4-1.500-6-5l-1.500-2.500c-.8-1.500 1-2.500 2-1.300z',
  folder: 'M3 6h6l2 2h10v11H3z', star: 'M12 4l2.500 5.200 5.700.8-4.100 4 1 5.700-5.100-2.700-5.100 2.700 1-5.700-4.100-4 5.700-.8z', trash: 'M5 7h14M10 7V4h4v3M7 7l1 13h8l1-13', search: 'M11 18a7 7 0 100-14 7 7 0 000 14zM16 16l5 5', book: 'M6 3h13v18H6zM6 3v18M10 7h5', board: 'M3 5h18v12H3zM8 21l4-4 4 4', bolt: 'M13 3L5 14h6l-1 7 8-11h-6z', import: 'M12 4v11M8 11l4 4 4-4M5 19h14', gear: 'M12 15a3 3 0 100-6 3 3 0 000 6zM12 3v3M12 18v3M3 12h3M18 12h3M5.600 5.600l2.200 2.200M16.200 16.200l2.200 2.200M5.600 18.400l2.200-2.200M16.200 7.800l2.200-2.200',
  play: 'M8 5l11 7-11 7z', pause: 'M8 5v14M16 5v14', stop: 'M7 7h10v10H7z', up: 'M6 15l6-6 6 6', down: 'M6 9l6 6 6-6', copy: 'M9 9h11v11H9zM5 15H4V4h11v1', edit: 'M4 20l1-4L16 5l3 3L8 19z', all: 'M4 5h7v14H4zM13 5h7v14h-7z', restore: 'M4 12a8 8 0 108-8 8 8 0 00-6 2.700M5 3v4h4', side: 'M3 5h18v14H3zM9 5v14', move: 'M3 6h6l2 2h10v11H3zM10 13.500h6M13.500 11l2.500 2.500-2.500 2.500', paste: 'M8 5H5v16h14V5h-3M8 3h8v4H8z', save: 'M12 4v10M8 10l4 4 4-4M4 16v4h16v-4', paper: 'M5 3h14v18H5zM8 8h8M8 12h8M8 16h8',
};
export const icon = (n, fill) => `<svg viewBox="0 0 24 24" aria-hidden="true" class="ic${fill ? ' fill' : ''}${n === 'more' ? ' dots' : ''}"><path d="${P[n]}"/></svg>`;
export const btn = (ic, label, on, cls = '') => el('button.ib' + (cls && '.' + cls), { type: 'button', 'aria-label': label, title: label, html: icon(ic), onclick: on });

let toastT;
export function toast(msg, action, fn, ms = 3200) {
  const t = $('#toast');
  t.replaceChildren(el('span', {}, msg), action ? el('button', { type: 'button', onclick: () => { t.classList.remove('on'); fn(); } }, action) : '');
  t.classList.add('on'); clearTimeout(toastT);
  if (ms) toastT = setTimeout(() => t.classList.remove('on'), action ? 6000 : ms);
}
export const hideToast = () => $('#toast').classList.remove('on');

let popEl;
export function closePop() { if (popEl) { popEl.back.remove(); popEl.box.remove(); popEl.onclose?.(); popEl = null; } }
export function pop(anchor, content, { cls = '', onclose } = {}) {
  closePop();
  const back = el('div.pop-back', { onpointerdown: e => { e.preventDefault(); closePop(); } });
  const box = el('div.pop' + (cls && '.' + cls), { role: 'dialog' }, content);
  document.body.append(back, box);
  const place = () => {
    const a = anchor.getBoundingClientRect?.() || anchor, b = box.getBoundingClientRect(), W = innerWidth, H = innerHeight;
    box.style.left = Math.max(10, Math.min(W - b.width - 10, a.left + a.width / 2 - b.width / 2)) + 'px';
    const below = a.bottom + 8;
    box.style.top = (below + b.height < H - 10 ? below : Math.max(10, a.top - b.height - 8 > 10 ? a.top - b.height - 8 : H - b.height - 10)) + 'px';
  };
  place();
  popEl = { back, box, onclose, place };
  return box;
}
export const replacePop = c => { if (popEl) { popEl.box.replaceChildren(...[c].flat()); popEl.place(); } };

export function menu(anchor, items) {
  pop(anchor, items.filter(Boolean).map(i => i === '-' ? el('hr') :
    el('button.mi' + (i.danger ? '.danger' : ''), { type: 'button', onclick: () => { closePop(); i.do(); } },
      el('span.mi-ic', { html: icon(i.icon || 'more', i.fill) }), el('span', {}, i.label), i.on ? el('span.mi-on', { html: icon('check') }) : null)), { cls: 'menu' });
}

// A dialog that resolves with the value of the pressed button (null when dismissed).
export function sheet({ title, body, actions = [], cls = '' }) {
  return new Promise(res => {
    let out = null;
    const d = el('dialog' + (cls && '.' + cls));
    const done = v => { out = v; d.close(); };
    const form = el('form', { method: 'dialog', onsubmit: e => { e.preventDefault(); const p = actions.find(a => a.primary); if (p) done(p.value ? p.value() : true); } },
      title ? el('h2', {}, title) : null, typeof body === 'function' ? body(done) : body,
      el('div.acts', {}, actions.map(a => el('button.btn' + (a.primary ? '.primary' : '') + (a.danger ? '.danger' : ''), { type: a.primary ? 'submit' : 'button', onclick: a.primary ? null : () => done(a.value ? a.value() : null) }, a.label))));
    d.append(form);
    d.addEventListener('close', () => { d.remove(); res(out); });
    d.addEventListener('pointerdown', e => { const r = d.getBoundingClientRect(); if (e.target === d && (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom)) d.close(); });
    document.body.append(d); d.showModal();
    const f = d.querySelector('input[type=text]'); if (f) { f.focus(); f.select(); } else document.activeElement?.blur?.();
  });
}
export async function ask(title, value = '', ok = 'Save') {
  const i = el('input', { type: 'text', value, maxlength: '120', autocomplete: 'off', 'aria-label': title });
  const v = await sheet({ title, body: i, actions: [{ label: 'Cancel' }, { label: ok, primary: true, value: () => i.value.trim() }] });
  return v || null;
}
export const confirm = (title, text, ok, danger = true) =>
  sheet({ title, body: el('p', {}, text), actions: [{ label: 'Cancel' }, { label: ok, primary: true, danger, value: () => true }] });

export function pick(accept, multiple) {
  return new Promise(res => {
    const i = el('input', { type: 'file', accept, multiple: !!multiple, style: 'position:fixed;left:-99px;opacity:0' });
    document.body.append(i);
    i.addEventListener('change', () => { res([...i.files]); i.remove(); });
    i.addEventListener('cancel', () => { res([]); i.remove(); });
    i.click();
  });
}

// Safari only opens the share sheet from a direct tap, so a finished file is offered with a button.
export async function offerFile(blob, name) {
  if (native) { try { return await saveFile(blob, name); } catch (e) { toast('The file could not be saved: ' + (e.message || e), null, null, 6000); return false; } }
  const file = new File([blob], name, { type: blob.type });
  const size = blob.size > 1e6 ? (blob.size / 1e6).toFixed(1) + ' MB' : Math.ceil(blob.size / 1e3) + ' KB';
  const canShare = !!navigator.canShare?.({ files: [file] });
  return sheet({
    title: 'Your file is ready',
    body: done => el('div', {}, el('p', {}, `${name} · ${size}`),
      canShare ? el('button.btn.primary.wide', { type: 'button', onclick: async () => { try { await navigator.share({ files: [file] }); done(true); } catch (e) { if (e.name !== 'AbortError') toast('Sharing failed. Use Download instead.'); } } }, 'Save or share') : null,
      el('button.btn.wide' + (canShare ? '' : '.primary'), { type: 'button', onclick: () => { const u = URL.createObjectURL(blob); const a = el('a', { href: u, download: name }); document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(u), 60000); done(true); } }, 'Download')),
    actions: [{ label: 'Close' }],
  });
}
export const safeName = s => (s || 'Untitled').replace(/[\\/:*?"<>|]+/g, ' ').trim().slice(0, 80) || 'Untitled';
export const clock = s => { s = Math.max(0, Math.floor(s)); return `${s >= 3600 ? Math.floor(s / 3600) + ':' : ''}${String(Math.floor(s / 60) % 60).padStart(s >= 3600 ? 2 : 1, '0')}:${String(s % 60).padStart(2, '0')}`; };
export function ago(t) {
  const d = (Date.now() - t) / 864e5;
  if (d < 1 && new Date(t).getDate() === new Date().getDate()) return new Date(t).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  return new Date(t).toLocaleDateString([], { day: 'numeric', month: 'short', year: d > 300 ? 'numeric' : undefined });
}
