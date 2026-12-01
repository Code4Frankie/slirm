// Small UI building blocks. Each returns a DOM node.
import { h, mount } from './dom.js';
import { icon } from './icons.js';

const cx = (...a) => a.filter(Boolean).join(' ');

// ---- Button ----
/** Button({ variant: 'primary'|'outline'|'ghost'|'danger', size: 'sm'|'lg', block, onclick, type, disabled }, ...children). Has .setLoading(bool). */
export function Button(props = {}, ...kids) {
  const { variant = 'primary', size, block, class: cls, ...rest } = props;
  const b = h('button', { type: 'button', ...rest, class: cx('btn', `btn-${variant}`, size && `btn-${size}`, block && 'btn-block', cls) }, ...kids);
  let spinner = null;
  let wasDisabled = false;
  b.setLoading = (on) => {
    if (on && !spinner) { spinner = icon('loader', 'icon spin'); b.prepend(spinner); wasDisabled = b.disabled; b.disabled = true; }
    else if (!on && spinner) { spinner.remove(); spinner = null; b.disabled = wasDisabled; }
  };
  return b;
}
/** LinkButton: an <a> that looks like a button (client-side navigation through the router). */
export const LinkButton = (props = {}, ...kids) => {
  const { variant = 'primary', size, block, class: cls, ...rest } = props;
  return h('a', { ...rest, class: cx('btn', `btn-${variant}`, size && `btn-${size}`, block && 'btn-block', cls) }, ...kids);
};

/** Run an async action with the button showing a spinner; errors go to onError (default: console). */
export async function run(btn, fn, onError) {
  btn?.setLoading?.(true);
  try { return await fn(); } catch (e) { if (onError) onError(e); else console.error(e); } finally { btn?.setLoading?.(false); }
}

// ---- Layout bits ----
export const Card = (cls, ...kids) => h('div', { class: cx('card', cls) }, ...kids);
export const Badge = (tone, text, cls) => h('span', { class: cx('badge', tone, cls) }, text);
export const Spinner = (label = 'Loading') => h('div', { role: 'status', class: 'spinner' }, icon('loader', 'icon spin'), `${label}…`);
export const Empty = (text) => h('p', { class: 'empty' }, text);

export function Alert(tone = 'info', title, ...kids) {
  return h('div', { role: tone === 'error' ? 'alert' : 'status', class: cx('alert', tone) },
    title && h('p', { class: 'title' }, title), kids.length > 0 && h('div', null, ...kids));
}

/** A slot for messages under a form: .error(err), .success(text), .warn(text), .clear(). */
export function Notice() {
  const el = h('div', { 'aria-live': 'polite' });
  el.error = (e) => mount(el, Alert('error', null, e?.message ?? String(e)));
  el.success = (t) => mount(el, Alert('success', null, t));
  el.warn = (t) => mount(el, Alert('warn', null, t));
  el.clear = () => mount(el);
  return el;
}

export function Stat(label, value, sub) {
  return Card('stat', h('p', { class: 'label' }, label), h('p', { class: 'value' }, value), sub && h('p', { class: 'sub' }, sub));
}

// ---- Forms ----
let uid = 0;
export const nextId = (p = 'f') => `${p}${++uid}`;

/** Field({ label, hint, error, id }, control). If the control has no id one is given, so the label is connected to it. */
export function Field({ label, hint, error, id }, control) {
  const fid = id ?? control.id ?? nextId();
  if (!control.id) control.id = fid;
  return h('div', { class: 'field' }, h('label', { for: fid }, label), control,
    hint && !error && h('p', { class: 'hint' }, hint), error && h('p', { role: 'alert', class: 'error' }, error));
}
export const Input = (props = {}) => h('input', { ...props, class: cx('control', props.class) });
/** Select({ value, ... }, items) where items are strings or [value, label] pairs. */
export function Select(props = {}, items = []) {
  return h('select', { ...props, class: cx('control', props.class) }, items.map((it) => (Array.isArray(it) ? h('option', { value: it[0] }, it[1]) : h('option', { value: it }, it))));
}
/** A checkbox with its label text. */
export const Check = (props, ...label) => h('label', { class: cx('check', props.boxed && 'boxed') }, h('input', { type: 'checkbox', ...props, boxed: undefined }), h('span', null, ...label));

// ---- Table ----
/** Table(head, rows). head: strings or { t, right, sr }. rows: arrays of cells (node | string | { v, right, class }) or { cells, class }. */
export function Table(head, rows) {
  const th = (c) => (typeof c === 'string' ? h('th', { scope: 'col' }, c) : h('th', { scope: 'col', class: c.right ? 'right' : '' }, c.sr ? h('span', { class: 'sr-only' }, c.t) : c.t));
  const td = (c) => (c !== null && typeof c === 'object' && !(c instanceof Node) && !Array.isArray(c) && 'v' in c ? h('td', { class: cx(c.right && 'right', c.class), colspan: c.colspan }, c.v) : h('td', null, c));
  return h('div', { class: 'table-wrap' }, h('table', { class: 'table' },
    h('thead', null, h('tr', null, head.map(th))),
    h('tbody', null, rows.map((r) => (Array.isArray(r) ? h('tr', null, r.map(td)) : h('tr', { class: r.class }, r.cells.map(td)))))));
}

export function Pager({ page, limit, total, onPage }) {
  const pages = Math.max(1, Math.ceil(total / limit));
  const from = total === 0 ? 0 : (page - 1) * limit + 1;
  return h('div', { class: 'pager' },
    h('span', null, `Showing ${from} to ${Math.min(page * limit, total)} of ${total.toLocaleString()}`),
    h('div', { class: 'row gap-2' },
      Button({ variant: 'outline', disabled: page <= 1, onclick: () => onPage(page - 1) }, 'Previous'),
      Button({ variant: 'outline', disabled: page >= pages, onclick: () => onPage(page + 1) }, 'Next')));
}

// ---- Modal ----
/** openModal({ title, wide }, (close) => [nodes]) -> { close }. Closes on Escape or a click outside. */
export function openModal({ title, wide, onClose }, content) {
  const previous = document.activeElement;
  const close = () => { overlay.remove(); document.removeEventListener('keydown', onKey); onClose?.(); previous?.focus?.(); };
  const onKey = (e) => { if (e.key === 'Escape') close(); };
  const body = typeof content === 'function' ? content(close) : content;
  const dialog = h('div', { role: 'dialog', 'aria-modal': 'true', 'aria-label': title, class: cx('modal', wide && 'wide'), tabindex: '-1', onclick: (e) => e.stopPropagation() }, h('h2', null, title), body);
  const overlay = h('div', { class: 'overlay', onclick: close }, dialog);
  document.body.append(overlay);
  document.addEventListener('keydown', onKey);
  (dialog.querySelector('input, select, button') ?? dialog).focus();
  return { close, dialog };
}

// ---- Async loading ----
/** Show a spinner in `el`, run `fn`, then render its result into `el`. A newer call on the same element wins (stale answers are dropped). */
export async function loadInto(el, fn, render, label) {
  const seq = (el._seq = (el._seq ?? 0) + 1);
  mount(el, Spinner(label));
  try {
    const data = await fn();
    if (el._seq === seq) mount(el, render(data));
  } catch (e) {
    if (el._seq === seq) mount(el, Alert('error', null, e.message));
  }
}

/** The heading block most staff pages start with. */
export const PageHead = (title, sub, ...actions) =>
  h('div', { class: 'page-head' }, h('div', null, h('h1', null, title), sub && h('p', { class: 'small muted' }, sub)), actions.length > 0 && h('div', { class: 'row gap-2 wrap' }, ...actions));

/** Debounce a function. */
export const debounce = (fn, ms) => { let t; return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); }; };
