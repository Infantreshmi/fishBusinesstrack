import { state } from './api.js';

/** Tiny DOM builder: h('div', {class: 'x', onclick: fn}, child, ...) */
export function h(tag, attrs = {}, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs ?? {})) {
    if (v === undefined || v === null || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2), v);
    else if (k === 'style' || k === 'list' || k === 'form' || k.startsWith('data-') || k.includes('-')) {
      el.setAttribute(k, v === true ? '' : String(v));
    } else if (k in el) el[k] = v;
    else el.setAttribute(k, v === true ? '' : String(v));
  }
  for (const child of children.flat(Infinity)) {
    if (child === null || child === undefined || child === false) continue;
    el.append(child instanceof Node ? child : document.createTextNode(String(child)));
  }
  return el;
}

export function money(amount, currency = state.currency) {
  if (amount === null || amount === undefined) return '—';
  const locale = currency === 'INR' ? 'en-IN' : undefined;
  return new Intl.NumberFormat(locale, { style: 'currency', currency, maximumFractionDigits: 2 }).format(amount);
}

export function kg(value) {
  if (value === null || value === undefined) return '—';
  return `${Number(value).toLocaleString('en-IN', { maximumFractionDigits: 3 })} kg`;
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

export function fmtDate(value) {
  if (!value) return '—';
  const [y, m, d] = String(value).slice(0, 10).split('-').map(Number);
  return `${String(d).padStart(2, '0')} ${MONTHS[m - 1]} ${y}`;
}

export function fmtDateTime(value) {
  if (!value) return '—';
  const time = String(value).slice(11, 16);
  return time ? `${fmtDate(value)} ${time}` : fmtDate(value);
}

export function monthLabel(ym) {
  const [y, m] = ym.split('-').map(Number);
  return `${MONTHS[m - 1]} ${String(y).slice(2)}`;
}

export function currentMonth() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
}

export function monthBounds(ym) {
  const [y, m] = ym.split('-').map(Number);
  const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
  const pad = (n) => String(n).padStart(2, '0');
  return { from: `${y}-${pad(m)}-01`, to: `${y}-${pad(m)}-${pad(last)}` };
}

export function toast(message, kind = 'ok') {
  const box = document.getElementById('toasts');
  const el = h('div', { class: `toast ${kind}`, role: 'status' }, message);
  box.append(el);
  setTimeout(() => el.remove(), kind === 'error' ? 6000 : 3000);
}

export function pageHeader(title, ...actions) {
  return h('header', { class: 'page-head' }, h('h1', {}, title), h('div', { class: 'actions' }, actions));
}

export function card(title, ...children) {
  return h('section', { class: 'card' }, title ? h('h2', {}, title) : null, children);
}

/** columns: [{ label, cell(row) -> node|string, num?: boolean }] */
export function dataTable(columns, rows, { onRowClick, empty = 'Nothing here yet.' } = {}) {
  if (!rows || rows.length === 0) return h('p', { class: 'empty' }, empty);
  const thead = h(
    'thead',
    {},
    h(
      'tr',
      {},
      columns.map((c) => h('th', { class: c.num ? 'num' : '' }, c.label)),
    ),
  );
  const tbody = h(
    'tbody',
    {},
    rows.map((row) =>
      h(
        'tr',
        {
          class: onRowClick ? 'clickable' : '',
          onclick: onRowClick ? () => onRowClick(row) : null,
        },
        columns.map((c) => h('td', { class: c.num ? 'num' : '' }, c.cell(row))),
      ),
    ),
  );
  return h('div', { class: 'table-wrap' }, h('table', {}, thead, tbody));
}

export function badge(text, tone = '') {
  return h('span', { class: `badge ${tone}` }, text);
}

export function statusBadge(status, labels) {
  const tone = { returned: 'good', at_sea: 'warn', planned: '', cancelled: 'muted', settled: 'good' }[status] ?? '';
  return badge(labels?.[status] ?? status, tone);
}

export function stat(label, value, tone = '') {
  return h('div', { class: `stat ${tone}` }, h('div', { class: 'stat-label' }, label), h('div', { class: 'stat-value' }, value));
}

export const canWrite = () => ['admin', 'manager'].includes(state.user?.role);
export const isAdmin = () => state.user?.role === 'admin';

export function errorBox(message) {
  return h('div', { class: 'notice error', role: 'alert' }, message);
}

export function loading() {
  return h('p', { class: 'loading' }, 'Loading…');
}
