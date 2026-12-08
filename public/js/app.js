import { api, setUnauthorizedHandler, state } from './api.js';
import { h, toast, errorBox } from './ui.js';
import { currentPath, dispatch, setMount, setRoutes } from './router.js';
import * as pages from './pages.js';
import { funding } from './funding.js';
import { lang, t, toggleLang } from './i18n.js';

document.documentElement.lang = lang() === 'ta' ? 'ta' : 'en';

const root = document.getElementById('app');

const ROUTES = [
  [/^\/?$/, pages.dashboard],
  [/^\/dashboard$/, pages.dashboard],
  [/^\/trips$/, pages.trips],
  [/^\/trips\/(\d+)$/, pages.tripDetail],
  [/^\/expenses$/, pages.expenses],
  [/^\/settlements$/, pages.settlements],
  [/^\/settlements\/(\d+)$/, pages.settlementDetail],
  [/^\/reports$/, pages.reports],
  [/^\/m\/(boats|partners|employees|buyers|equipment)$/, pages.master],
  [/^\/users$/, pages.users],
  [/^\/settings$/, pages.settings],
  [/^\/account$/, pages.account],
  [/^\/funding$/, funding],
];

const NAV = [
  { group: null, items: [['#/dashboard', 'Dashboard', '📊']] },
  { group: 'Operations', items: [['#/trips', 'Trips', '⛵'], ['#/expenses', 'Expenses & bills', '🧾'], ['#/settlements', 'Profit settlement', '🤝'], ['#/reports', 'Reports', '📈']] },
  { group: 'Setup', items: [['#/m/boats', 'Boats', '🚤'], ['#/m/partners', 'Partners & capital', '💼'], ['#/m/employees', 'Crew', '👥'], ['#/m/buyers', 'Buyers', '🏪'], ['#/m/equipment', 'Equipment', '🧊']] },
  { group: 'Admin', adminOnly: true, items: [['#/funding', t('nav.funding'), '🪙'], ['#/users', 'Users & access', '🔐'], ['#/settings', 'Profit rules', '⚙️']] },
];

setRoutes(ROUTES);

async function boot() {
  const status = await api('GET', '/api/auth/status');
  if (status.setup_required) return showAuth('setup');
  if (!status.user) return showAuth('login');
  state.user = status.user;
  await loadAppData();
  showShell();
  dispatch();
  return undefined;
}

async function loadAppData() {
  const [meta, settings] = await Promise.all([api('GET', '/api/meta'), api('GET', '/api/settings')]);
  state.meta = meta;
  state.currency = settings.currency_code;
  state.distribution = settings.distribution;
}

function showAuth(mode) {
  const msg = h('div');
  const name = h('input', { name: 'name', autocomplete: 'name', required: true, maxlength: 120 });
  const email = h('input', { name: 'email', type: 'email', autocomplete: 'username', required: true });
  const password = h('input', {
    name: 'password',
    type: 'password',
    required: true,
    minlength: mode === 'setup' ? 8 : undefined,
    autocomplete: mode === 'setup' ? 'new-password' : 'current-password',
  });

  const form = h(
    'form',
    {
      class: 'auth-form',
      onsubmit: async (e) => {
        e.preventDefault();
        msg.replaceChildren();
        const submit = form.querySelector('button[type=submit]');
        submit.disabled = true;
        try {
          if (mode === 'setup') {
            await api('POST', '/api/auth/setup', { name: name.value, email: email.value, password: password.value });
          } else {
            await api('POST', '/api/auth/login', { email: email.value, password: password.value });
          }
          await boot();
        } catch (err) {
          msg.replaceChildren(errorBox(err.message));
        } finally {
          submit.disabled = false;
        }
      },
    },
    mode === 'setup'
      ? [
          h('p', { class: 'help' }, 'Welcome. Create the owner account to start. You can add partners, staff and other users afterwards.'),
          h('label', { class: 'field' }, h('span', { class: 'field-label' }, 'Your name'), name),
        ]
      : null,
    h('label', { class: 'field' }, h('span', { class: 'field-label' }, 'Email'), email),
    h('label', { class: 'field' }, h('span', { class: 'field-label' }, mode === 'setup' ? 'Password (8+ characters)' : 'Password'), password),
    msg,
    h('button', { type: 'submit', class: 'btn primary wide' }, mode === 'setup' ? 'Create owner account' : 'Sign in'),
  );

  root.replaceChildren(
    h(
      'div',
      { class: 'auth' },
      h('div', { class: 'auth-card' }, h('div', { class: 'brand-mark', 'aria-hidden': 'true' }, '🐟'), h('h1', {}, 'FishTrack'), h('p', { class: 'muted' }, 'Fishing business management'), form),
    ),
  );
  (mode === 'setup' ? name : email).focus();
}

function showShell() {
  const user = state.user;
  const nav = h(
    'nav',
    { class: 'nav', 'aria-label': 'Main' },
    NAV.filter((g) => !g.adminOnly || user.role === 'admin').map((g) =>
      h(
        'div',
        { class: 'nav-group' },
        g.group ? h('div', { class: 'nav-title' }, g.group) : null,
        g.items.map(([href, label, icon]) =>
          h('a', { href, class: 'nav-link', 'data-href': href }, h('span', { 'aria-hidden': 'true' }, icon), ` ${label}`),
        ),
      ),
    ),
    h(
      'div',
      { class: 'nav-foot' },
      h('a', { href: '#/account', class: 'nav-link', 'data-href': '#/account' }, '👤 Account'),
      h('button', { type: 'button', class: 'nav-link as-button', onclick: toggleLang }, `🌐 ${t('lang.toggle')}`),
      h('button', { type: 'button', class: 'nav-link as-button', onclick: signOut }, '↩ Sign out'),
      h('div', { class: 'who' }, user.name, h('span', { class: 'role' }, user.role)),
    ),
  );

  const main = h('main', { id: 'view', class: 'view', tabindex: '-1' });
  root.replaceChildren(
    h(
      'div',
      { class: 'shell' },
      h('header', { class: 'topbar' }, h('a', { href: '#/dashboard', class: 'brand' }, '🐟 FishTrack'), h('button', { type: 'button', class: 'icon-btn menu', 'aria-label': 'Menu', onclick: () => root.querySelector('.shell').classList.toggle('open') }, '☰')),
      h('aside', { class: 'sidebar' }, h('a', { href: '#/dashboard', class: 'brand desktop' }, '🐟 FishTrack'), nav),
      main,
    ),
  );
  setMount(main);
  markActive();
}

function markActive() {
  const path = currentPath();
  for (const a of document.querySelectorAll('.nav-link[data-href]')) {
    const href = a.dataset.href.replace(/^#/, '');
    const active = href === path || (href !== '/dashboard' && path.startsWith(href) && href.length > 1) || (path === '/' && href === '/dashboard');
    a.classList.toggle('active', Boolean(active));
    if (active) a.setAttribute('aria-current', 'page');
    else a.removeAttribute('aria-current');
  }
  root.querySelector('.shell')?.classList.remove('open');
}

async function signOut() {
  await api('POST', '/api/auth/logout').catch(() => {});
  state.user = null;
  boot();
}

window.addEventListener('hashchange', () => {
  if (state.user) {
    markActive();
    dispatch();
  }
});

setUnauthorizedHandler(() => {
  if (state.user) {
    state.user = null;
    toast('Your session has ended. Please sign in again.', 'error');
    boot();
  }
});

boot().catch((err) => {
  root.replaceChildren(errorBox(`Could not start FishTrack: ${err.message}`));
});
