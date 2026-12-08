/** Hash-based router. Pages are functions (params, query) => Promise<Node>. */

let routes = [];
let last = null;
let token = 0;
let mountPoint = null;

export function setRoutes(table) {
  routes = table;
}

export function setMount(el) {
  mountPoint = el;
}

export function go(hash) {
  if (location.hash === hash) rerender();
  else location.hash = hash;
}

export async function rerender() {
  if (last) await show(last.fn, last.params, last.query);
}

async function show(fn, params, query) {
  const my = ++token;
  last = { fn, params, query };
  mountPoint.replaceChildren(h1('Loading…'));
  try {
    const node = await fn(params, query);
    if (my === token) mountPoint.replaceChildren(node);
  } catch (err) {
    if (my === token) mountPoint.replaceChildren(errorView(err));
  }
}

function h1(text) {
  const p = document.createElement('p');
  p.className = 'loading';
  p.textContent = text;
  return p;
}

function errorView(err) {
  const box = document.createElement('div');
  box.className = 'notice error';
  box.setAttribute('role', 'alert');
  box.textContent = err?.message ?? 'Something went wrong.';
  return box;
}

export function currentPath() {
  return (location.hash.replace(/^#/, '') || '/').split('?')[0];
}

export function dispatch() {
  const raw = location.hash.replace(/^#/, '') || '/dashboard';
  const [path, search = ''] = raw.split('?');
  const query = new URLSearchParams(search);
  for (const [re, fn] of routes) {
    const m = re.exec(path);
    if (m) {
      show(fn, m.slice(1), query);
      return path;
    }
  }
  show(() => document.createTextNode('Page not found.'), [], query);
  return path;
}
