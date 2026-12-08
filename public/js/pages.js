import { api, qs, state } from './api.js';
import {
  badge,
  canWrite,
  card,
  currentMonth,
  dataTable,
  errorBox,
  fmtDate,
  fmtDateTime,
  h,
  isAdmin,
  kg,
  monthBounds,
  monthLabel,
  money,
  pageHeader,
  stat,
  statusBadge,
  toast,
} from './ui.js';
import { openForm, openRecordForm, receiptPanel } from './forms.js';
import { go, rerender } from './router.js';

const todayISO = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};
const nowLocal = () => `${todayISO()}T${String(new Date().getHours()).padStart(2, '0')}:${String(new Date().getMinutes()).padStart(2, '0')}`;

const confirmDelete = (what) => window.confirm(`Delete ${what}? This cannot be undone.`);

function enumLabel(resource, key, value) {
  const field = state.meta.resources[resource]?.fields.find((f) => f.key === key);
  return field?.options?.find((o) => o.value === value)?.label ?? value ?? '—';
}

const profitCell = (n) => h('span', { class: n >= 0 ? 'good-text' : 'bad-text' }, money(n));

function btn(label, onclick, cls = 'ghost small') {
  return h('button', { type: 'button', class: `btn ${cls}`, onclick }, label);
}

function filterBar(fields, onApply) {
  const inputs = fields.map((f) =>
    h(
      'label',
      { class: 'filter' },
      h('span', {}, f.label),
      f.options
        ? h('select', { name: f.key }, h('option', { value: '' }, 'All'), f.options.map((o) => h('option', { value: o.value, selected: o.value === f.value }, o.label)))
        : h('input', { name: f.key, type: f.type ?? 'date', value: f.value ?? '' }),
    ),
  );
  const form = h(
    'form',
    {
      class: 'filters',
      onsubmit: (e) => {
        e.preventDefault();
        const values = Object.fromEntries(new FormData(form).entries());
        onApply(values);
      },
    },
    inputs,
    h('button', { type: 'submit', class: 'btn ghost' }, 'Apply'),
  );
  return form;
}

// ---------- Dashboard ----------

export async function dashboard(_p, query) {
  const month = query.get('month') || currentMonth();
  const d = await api('GET', `/api/dashboard${qs({ month })}`);
  const pct = (v, max) => `${Math.max(0, Math.min(100, Math.round((v / max) * 100)))}%`;

  const maxTrend = Math.max(1, ...d.trend.flatMap((t) => [t.revenue, t.expenses]));
  const trend = h(
    'div',
    { class: 'trend', role: 'img', 'aria-label': 'Revenue and expenses for the last six months' },
    d.trend.map((t) =>
      h(
        'div',
        { class: 'trend-col' },
        h(
          'div',
          { class: 'trend-bars' },
          h('div', { class: 'bar rev', style: `height:${pct(t.revenue, maxTrend)}`, title: `Revenue ${money(t.revenue)}` }),
          h('div', { class: 'bar exp', style: `height:${pct(t.expenses, maxTrend)}`, title: `Expenses ${money(t.expenses)}` }),
        ),
        h('div', { class: 'trend-label' }, monthLabel(t.month)),
      ),
    ),
  );
  const legend = h('div', { class: 'legend' }, h('span', { class: 'dot rev' }, 'Revenue'), h('span', { class: 'dot exp' }, 'Expenses'));

  const maxCat = Math.max(1, ...d.by_category.map((c) => c.amount));
  const cats = d.by_category.length
    ? h(
        'ul',
        { class: 'bars' },
        d.by_category.map((c) =>
          h(
            'li',
            {},
            h('div', { class: 'bar-row' }, h('span', {}, enumLabel('expenses', 'category', c.category)), h('strong', {}, money(c.amount))),
            h('div', { class: 'bar-track' }, h('div', { class: 'bar-fill', style: `width:${pct(c.amount, maxCat)}` })),
          ),
        ),
      )
    : h('p', { class: 'empty' }, 'No expenses recorded for this month.');

  const species = dataTable(
    [
      { label: 'Species', cell: (r) => r.species },
      { label: 'Kg', num: true, cell: (r) => kg(r.kg) },
      { label: 'Revenue', num: true, cell: (r) => money(r.amount) },
    ],
    d.by_species,
    { empty: 'No sales recorded for this month.' },
  );

  const recent = dataTable(
    [
      { label: 'Departed', cell: (t) => fmtDateTime(t.departed_at) },
      { label: 'Boat', cell: (t) => t.boat_name },
      { label: 'Status', cell: (t) => statusBadge(t.status, state.meta.resources.trips.fields.find((f) => f.key === 'status').options.reduce((o, x) => ({ ...o, [x.value]: x.label }), {})) },
      { label: 'Revenue', num: true, cell: (t) => money(t.revenue) },
      { label: 'Expenses', num: true, cell: (t) => money(t.expenses) },
      { label: 'Profit', num: true, cell: (t) => profitCell(t.profit) },
    ],
    d.recent_trips,
    { onRowClick: (t) => go(`#/trips/${t.id}`), empty: 'No trips yet. Add your first trip.' },
  );

  const actions = canWrite()
    ? [
        btn('+ New trip', () => newTrip(), 'primary'),
        btn('📷 Scan a bill', () => go('#/expenses?scan=1'), 'primary'),
        btn('Settle a period', () => go('#/settlements')),
      ]
    : [];

  return h(
    'div',
    { class: 'page' },
    pageHeader('Dashboard', h('input', { type: 'month', value: d.month, 'aria-label': 'Month', onchange: (e) => go(`#/dashboard?month=${e.target.value}`) }), actions),
    h(
      'div',
      { class: 'kpis' },
      stat('Revenue', money(d.revenue)),
      stat('Expenses', money(d.expenses)),
      stat('Net profit', money(d.profit), d.profit >= 0 ? 'good' : 'bad'),
      stat('Fish sold (kg)', kg(d.catch_kg)),
      stat('Trips at sea / planned', String(d.open_trips.length)),
      stat('Bills not yet linked', String(d.unlinked_receipts), d.unlinked_receipts ? 'warn' : ''),
    ),
    card('Last six months', legend, trend),
    h('div', { class: 'two-col' }, card('Where the money goes', cats), card('Catch by species', species)),
    card('Recent trips', recent),
    d.open_trips.length
      ? card('Boats out now', h('ul', { class: 'plain' }, d.open_trips.map((t) => h('li', {}, `${t.boat_name} · ${fmtDateTime(t.departed_at)} · ${t.fishing_ground ?? 'ground not set'}`))))
      : null,
  );
}

// ---------- Trips ----------

async function newTrip() {
  const saved = await openRecordForm({ resource: 'trips', presets: { status: 'planned', departed_at: nowLocal() } });
  if (saved) go(`#/trips/${saved.id}`);
}

export async function trips(_p, query) {
  const [boats, rows] = await Promise.all([
    api('GET', '/api/boats'),
    api('GET', `/api/trips${qs({ status: query.get('status'), boat_id: query.get('boat_id') })}`),
  ]);
  const statusOptions = state.meta.resources.trips.fields.find((f) => f.key === 'status').options;
  const bar = filterBar(
    [
      { key: 'status', label: 'Status', options: statusOptions, value: query.get('status') ?? '' },
      { key: 'boat_id', label: 'Boat', options: boats.map((b) => ({ value: String(b.id), label: b.name })), value: query.get('boat_id') ?? '' },
    ],
    (v) => go(`#/trips${qs(v)}`),
  );
  return h(
    'div',
    { class: 'page' },
    pageHeader('Trips', canWrite() ? btn('+ New trip', newTrip, 'primary') : null),
    bar,
    card(
      null,
      dataTable(
        [
          { label: 'Departed', cell: (t) => fmtDateTime(t.departed_at) },
          { label: 'Boat', cell: (t) => t.boat_name },
          { label: 'Fishing ground', cell: (t) => t.fishing_ground ?? '—' },
          { label: 'Status', cell: (t) => statusBadge(t.status, statusLabels()) },
          { label: 'Catch', num: true, cell: (t) => kg(t.catch_kg) },
          { label: 'Revenue', num: true, cell: (t) => money(t.revenue) },
          { label: 'Expenses', num: true, cell: (t) => money(t.expenses) },
          { label: 'Profit', num: true, cell: (t) => profitCell(t.profit) },
        ],
        rows,
        { onRowClick: (t) => go(`#/trips/${t.id}`), empty: 'No trips match these filters.' },
      ),
    ),
  );
}

function statusLabels() {
  return Object.fromEntries(state.meta.resources.trips.fields.find((f) => f.key === 'status').options.map((o) => [o.value, o.label]));
}

export async function tripDetail([id]) {
  const [t, catches, expenses] = await Promise.all([
    api('GET', `/api/trips/${id}`),
    api('GET', `/api/catches${qs({ trip_id: id })}`),
    api('GET', `/api/expenses${qs({ trip_id: id })}`),
  ]);
  const writable = canWrite();

  const crew = t.crew?.length
    ? h('div', { class: 'chips' }, t.crew.map((c) => h('span', { class: 'chip' }, `${c.name} · ${enumLabel('employees', 'role_title', c.role_title)}`)))
    : h('p', { class: 'muted' }, 'No crew recorded for this trip.');

  const editBtn = writable
    ? btn('Edit trip', async () => {
        const saved = await openRecordForm({ resource: 'trips', id: t.id });
        if (saved) rerender();
      })
    : null;
  const delBtn = isAdmin()
    ? btn('Delete trip', async () => {
        if (!confirmDelete('this trip with its catches and expenses unlinked')) return;
        await api('DELETE', `/api/trips/${t.id}`).catch((e) => toast(e.message, 'error'));
        go('#/trips');
      }, 'danger small')
    : null;

  const catchRows = dataTable(
    [
      { label: 'Species', cell: (c) => c.species },
      { label: 'Grade', cell: (c) => c.grade ?? '—' },
      { label: 'Weight', num: true, cell: (c) => kg(c.weight_kg) },
      { label: 'Price / kg', num: true, cell: (c) => money(c.price_per_kg) },
      { label: 'Amount', num: true, cell: (c) => money(c.amount) },
      { label: 'Buyer', cell: (c) => c.buyer_name ?? '—' },
      {
        label: '',
        cell: (c) =>
          writable
            ? h('span', { class: 'row-actions' }, btn('Edit', async () => {
                if (await openRecordForm({ resource: 'catches', id: c.id })) rerender();
              }), isAdmin() ? btn('Delete', async () => {
                if (!confirmDelete('this catch')) return;
                await api('DELETE', `/api/catches/${c.id}`).then(rerender).catch((e) => toast(e.message, 'error'));
              }, 'danger small') : null)
            : null,
      },
    ],
    catches,
    { empty: 'No catches logged yet.' },
  );

  const expenseRows = dataTable(
    [
      { label: 'Date', cell: (e) => fmtDate(e.expense_date) },
      { label: 'Category', cell: (e) => enumLabel('expenses', 'category', e.category) },
      { label: 'Vendor / details', cell: (e) => [e.vendor, e.description].filter(Boolean).join(' · ') || '—' },
      { label: 'Amount', num: true, cell: (e) => money(e.amount) },
      { label: 'Bill', cell: (e) => (e.receipt_id ? h('a', { href: `/api/receipts/${e.receipt_id}/file`, target: '_blank', rel: 'noopener' }, '📎 View') : '—') },
      {
        label: '',
        cell: (e) =>
          writable
            ? h('span', { class: 'row-actions' }, btn('Edit', async () => {
                if (await openRecordForm({ resource: 'expenses', id: e.id, hide: ['receipt_id'], extra: receiptPanel })) rerender();
              }))
            : null,
      },
    ],
    expenses,
    { empty: 'No expenses linked to this trip.' },
  );

  const revenue = t.revenue;
  const ctxInput = writable
    ? h('div', { class: 'actions' },
        btn('+ Add catch', async () => {
          if (await openRecordForm({ resource: 'catches', presets: { trip_id: t.id }, hide: ['trip_id'] })) rerender();
        }, 'primary'),
        btn('📷 Add expense / bill', async () => {
          if (await openRecordForm({ resource: 'expenses', presets: { trip_id: t.id, expense_date: todayISO() }, hide: ['trip_id', 'receipt_id'], extra: receiptPanel })) rerender();
        }, 'primary'),
      )
    : null;

  return h(
    'div',
    { class: 'page' },
    h('p', {}, h('a', { href: '#/trips', class: 'back' }, '← All trips')),
    pageHeader(`${t.boat_name} · ${fmtDateTime(t.departed_at)}`, editBtn, delBtn),
    card(
      null,
      h(
        'div',
        { class: 'facts' },
        h('div', {}, h('span', { class: 'muted' }, 'Status'), h('div', {}, statusBadge(t.status, statusLabels()))),
        h('div', {}, h('span', { class: 'muted' }, 'Returned'), h('div', {}, fmtDateTime(t.returned_at))),
        h('div', {}, h('span', { class: 'muted' }, 'Fishing ground'), h('div', {}, t.fishing_ground ?? '—')),
        h('div', {}, h('span', { class: 'muted' }, 'Notes'), h('div', {}, t.notes ?? '—')),
      ),
      h('h3', {}, 'Crew'),
      crew,
    ),
    h(
      'div',
      { class: 'kpis' },
      stat('Fish caught', kg(t.catch_kg)),
      stat('Revenue', money(revenue)),
      stat('Expenses', money(t.expenses)),
      stat('Profit', money(t.profit), t.profit >= 0 ? 'good' : 'bad'),
    ),
    card('Catches', ctxInput ?? null, catchRows),
    card('Trip expenses', expenseRows),
  );
}

// ---------- Expenses ----------

export async function expenses(_p, query) {
  const range = monthBounds(currentMonth());
  const filters = {
    from: query.get('from') ?? range.from,
    to: query.get('to') ?? range.to,
    category: query.get('category') ?? '',
  };
  const rows = await api('GET', `/api/expenses${qs({ from: filters.from, to: filters.to, category: filters.category })}`);
  const total = rows.reduce((s, r) => s + r.amount, 0);
  const catOptions = state.meta.resources.expenses.fields.find((f) => f.key === 'category').options;

  const openNew = async () => {
    if (await openRecordForm({ resource: 'expenses', presets: { expense_date: todayISO() }, hide: ['receipt_id'], extra: receiptPanel })) rerender();
  };

  const bar = filterBar(
    [
      { key: 'from', label: 'From', type: 'date', value: filters.from },
      { key: 'to', label: 'To', type: 'date', value: filters.to },
      { key: 'category', label: 'Category', options: catOptions, value: filters.category },
    ],
    (v) => go(`#/expenses${qs(v)}`),
  );

  const page = h(
    'div',
    { class: 'page' },
    pageHeader('Expenses', canWrite() ? btn('📷 Scan a bill', openNew, 'primary') : null, canWrite() ? btn('+ Add manually', openNew) : null),
    bar,
    h('p', { class: 'summary' }, `${rows.length} expense${rows.length === 1 ? '' : 's'} · total ${money(total)}`),
    card(
      null,
      dataTable(
        [
          { label: 'Date', cell: (e) => fmtDate(e.expense_date) },
          { label: 'Category', cell: (e) => enumLabel('expenses', 'category', e.category) },
          { label: 'Vendor', cell: (e) => e.vendor ?? '—' },
          { label: 'Details', cell: (e) => [e.description, e.quantity ? `${e.quantity} ${e.unit ?? ''}`.trim() : null].filter(Boolean).join(' · ') || '—' },
          { label: 'Boat', cell: (e) => e.boat_name ?? '—' },
          { label: 'Amount', num: true, cell: (e) => money(e.amount) },
          { label: 'Bill', cell: (e) => (e.receipt_id ? h('a', { href: `/api/receipts/${e.receipt_id}/file`, target: '_blank', rel: 'noopener' }, '📎') : '—') },
          {
            label: '',
            cell: (e) =>
              canWrite()
                ? h('span', { class: 'row-actions' }, btn('Edit', async () => {
                    if (await openRecordForm({ resource: 'expenses', id: e.id, hide: ['receipt_id'], extra: receiptPanel })) rerender();
                  }), isAdmin() ? btn('Delete', async () => {
                    if (!confirmDelete('this expense')) return;
                    await api('DELETE', `/api/expenses/${e.id}`).then(rerender).catch((err) => toast(err.message, 'error'));
                  }, 'danger small') : null)
                : null,
          },
        ],
        rows,
        { empty: 'No expenses in this period. Scan a bill to add one.' },
      ),
    ),
  );

  if (query.get('scan') === '1' && canWrite()) setTimeout(openNew, 0);
  return page;
}

// ---------- Settlements ----------

function settlementView(s, { showLinesOnly = false } = {}) {
  const partners = s.lines.filter((l) => l.kind === 'partner');
  const crew = s.lines.filter((l) => l.kind === 'employee');
  const rows = [
    ['Revenue (returned trips)', s.revenue],
    ['Expenses in period', s.expenses],
    ['Net profit', s.net_profit],
    ['Carried from previous loss', s.carry_in],
    ['Distributable now', s.distributable],
    [`Reserve kept in business (${s.rules.reserve_pct}%)`, s.reserve],
    [`Owners / partners pool (${s.rules.owners_pct}%)`, s.owners_pool],
    [`Employee profit pool (${s.rules.employees_pct}%)`, s.employees_pool],
  ];
  const summary = h(
    'table',
    { class: 'summary-table' },
    h('tbody', {}, rows.map(([label, value]) => h('tr', {}, h('th', {}, label), h('td', { class: 'num' }, money(value))))),
  );
  const notes = [];
  if (s.carry_out < 0) notes.push(`Loss of ${money(-s.carry_out)} carried to the next period.`);
  if (s.employees_source) notes.push(`Employee pool shared among: ${s.employees_source}.`);
  return h(
    'div',
    { class: 'settlement' },
    h('div', { class: 'two-col' }, card('Summary', summary), card('Shares by partner', dataTable(
      [
        { label: 'Partner', cell: (l) => l.name },
        { label: 'Share of owners pool', num: true, cell: (l) => `${l.pool_share_pct}%` },
        { label: 'Amount', num: true, cell: (l) => money(l.amount) },
      ],
      partners,
      { empty: 'No active partners. Add partners and capital first.' },
    ), h('p', { class: 'help' }, 'Partner shares follow each partner’s capital contribution.'))),
    card('Crew profit share', dataTable(
      [
        { label: 'Crew member', cell: (l) => l.name },
        { label: 'Share of employee pool', num: true, cell: (l) => `${l.pool_share_pct}%` },
        { label: 'Amount', num: true, cell: (l) => money(l.amount) },
      ],
      crew,
      { empty: 'No crew share in this period.' },
    )),
    notes.length ? h('ul', { class: 'notes' }, notes.map((n) => h('li', {}, n))) : null,
  );
}

export async function settlements(_p, query) {
  const range = monthBounds(query.get('month') || currentMonth());
  const from = query.get('from') ?? range.from;
  const to = query.get('to') ?? range.to;
  const history = await api('GET', '/api/settlements');
  const result = h('div', { class: 'result' });

  const fromIn = h('input', { type: 'date', value: from, name: 'from' });
  const toIn = h('input', { type: 'date', value: to, name: 'to' });
  const note = h('input', { type: 'text', name: 'note', maxlength: 500, placeholder: 'e.g. March 2026 settlement' });

  const runPreview = async () => {
    result.replaceChildren(h('p', { class: 'loading' }, 'Calculating…'));
    try {
      const s = await api('GET', `/api/settlements/preview${qs({ from: fromIn.value, to: toIn.value })}`);
      const saveBtn = isAdmin()
        ? h(
            'div',
            { class: 'save-box' },
            h('label', { class: 'field' }, h('span', { class: 'field-label' }, 'Note (optional)'), note),
            btn('Save this settlement', async () => {
              if (!window.confirm('Saving freezes this settlement and its figures. Continue?')) return;
              try {
                const saved = await api('POST', '/api/settlements', { from: fromIn.value, to: toIn.value, note: note.value || null });
                toast('Settlement saved');
                go(`#/settlements/${saved.id}`);
              } catch (err) {
                toast(err.message, 'error');
              }
            }, 'primary'),
            h('p', { class: 'help' }, 'Saved settlements cannot be edited. Corrections are made by adding a new period.'),
          )
        : h('p', { class: 'help' }, 'Only admins can save a settlement.');
      result.replaceChildren(settlementView(s), saveBtn);
    } catch (err) {
      result.replaceChildren(errorBox(err.message));
    }
  };

  const onSubmit = (e) => {
    e.preventDefault();
    runPreview();
  };

  queueMicrotask(runPreview);

  return h(
    'div',
    { class: 'page' },
    pageHeader('Profit settlement'),
    card(
      'Choose a period',
      h('form', { class: 'filters', onsubmit: onSubmit }, h('label', { class: 'filter' }, h('span', {}, 'From'), fromIn), h('label', { class: 'filter' }, h('span', {}, 'To'), toIn), h('button', { type: 'submit', class: 'btn primary' }, 'Preview')),
      h('p', { class: 'help' }, `Revenue counts catches from trips returned in the period. Expenses count bills dated in the period. Split: ${state.distribution.reserve_pct}% reserve · ${state.distribution.owners_pct}% partners · ${state.distribution.employees_pct}% crew.`),
    ),
    result,
    card(
      'Saved settlements',
      dataTable(
        [
          { label: 'Period', cell: (s) => `${fmtDate(s.period.from)} → ${fmtDate(s.period.to)}` },
          { label: 'Net profit', num: true, cell: (s) => profitCell(s.net_profit) },
          { label: 'Distributed', num: true, cell: (s) => money(s.distributable) },
          { label: 'Carried forward', num: true, cell: (s) => money(s.carry_out) },
          { label: 'Saved by', cell: (s) => s.created_by_name ?? '—' },
          { label: 'Saved on', cell: (s) => fmtDate(s.created_at) },
        ],
        history,
        { onRowClick: (s) => go(`#/settlements/${s.id}`), empty: 'No settlements saved yet.' },
      ),
    ),
  );
}

export async function settlementDetail([id]) {
  const s = await api('GET', `/api/settlements/${id}`);
  return h(
    'div',
    { class: 'page' },
    h('p', {}, h('a', { href: '#/settlements', class: 'back' }, '← All settlements')),
    pageHeader(
      `Settlement · ${fmtDate(s.period.from)} → ${fmtDate(s.period.to)}`,
      h('a', { class: 'btn ghost', href: `/api/settlements/${s.id}/statement.csv` }, 'Download CSV'),
    ),
    h('p', { class: 'muted' }, `Saved ${fmtDateTime(s.created_at)}${s.created_by_name ? ` by ${s.created_by_name}` : ''}${s.note ? ` · ${s.note}` : ''}`),
    settlementView(s),
  );
}

// ---------- Reports ----------

export async function reports(_p, query) {
  const range = monthBounds(currentMonth());
  const from = query.get('from') ?? range.from;
  const to = query.get('to') ?? range.to;
  const [boats, species] = await Promise.all([
    api('GET', `/api/reports/boats${qs({ from, to })}`),
    api('GET', `/api/reports/species${qs({ from, to })}`),
  ]);
  const bar = filterBar(
    [
      { key: 'from', label: 'From', type: 'date', value: from },
      { key: 'to', label: 'To', type: 'date', value: to },
    ],
    (v) => go(`#/reports${qs(v)}`),
  );
  const exportLink = (name, label) => h('a', { class: 'btn ghost small', href: `/api/export/${name}${qs({ from, to })}` }, label);
  return h(
    'div',
    { class: 'page' },
    pageHeader('Reports', exportLink('expenses', '⬇ Expenses CSV'), exportLink('catches', '⬇ Catches CSV'), exportLink('trips', '⬇ Trips CSV')),
    bar,
    card(
      'Profit by boat',
      dataTable(
        [
          { label: 'Boat', cell: (r) => r.boat },
          { label: 'Trips', num: true, cell: (r) => String(r.trips) },
          { label: 'Catch', num: true, cell: (r) => kg(r.catch_kg) },
          { label: 'Revenue', num: true, cell: (r) => money(r.revenue) },
          { label: 'Expenses', num: true, cell: (r) => money(r.expenses) },
          { label: 'Profit', num: true, cell: (r) => profitCell(r.profit) },
        ],
        boats.rows,
        { empty: 'No boats yet.' },
      ),
    ),
    card(
      'Catch by species (returned trips)',
      dataTable(
        [
          { label: 'Species', cell: (r) => r.species },
          { label: 'Catches', num: true, cell: (r) => String(r.catches) },
          { label: 'Weight', num: true, cell: (r) => kg(r.kg) },
          { label: 'Avg price / kg', num: true, cell: (r) => money(r.avg_price_per_kg) },
          { label: 'Revenue', num: true, cell: (r) => money(r.revenue) },
        ],
        species.rows,
        { empty: 'No sales in this period.' },
      ),
    ),
  );
}

// ---------- Masters (boats, partners, crew, buyers, equipment) ----------

const MASTER_TITLES = { boats: 'Boats', partners: 'Partners & capital', employees: 'Crew & employees', buyers: 'Buyers', equipment: 'Equipment & cold boxes' };

export async function master([name]) {
  const meta = state.meta.resources[name];
  const rows = await api('GET', `/api/${name}`);
  const cols = (meta.columns ?? []).map((key) => {
    const field = meta.fields.find((f) => f.key === key);
    const label = field?.label ?? COMPUTED[key] ?? key;
    return {
      label,
      num: field?.type === 'money' || field?.type === 'kg',
      cell: (row) => cellValue(name, key, row),
    };
  });
  const actions = {
    label: '',
    cell: (row) =>
      canWrite()
        ? h('span', { class: 'row-actions' }, btn('Edit', async () => {
            if (await openRecordForm({ resource: name, id: row.id })) rerender();
          }), isAdmin() ? btn('Delete', async () => {
            if (!confirmDelete(`“${row.name ?? meta.singular}”`)) return;
            await api('DELETE', `/api/${name}/${row.id}`).then(rerender).catch((e) => toast(e.message, 'error'));
          }, 'danger small') : null)
        : null,
  };
  const addBtn = canWrite()
    ? btn(`+ Add ${meta.singular.toLowerCase()}`, async () => {
        if (await openRecordForm({ resource: name })) rerender();
      }, 'primary')
    : null;
  const note = name === 'partners'
    ? h('p', { class: 'help' }, 'Record each partner’s capital contribution. Profit shares are calculated from these amounts, so the owner who put in 50% of capital receives 50% of the owners’ pool.')
    : name === 'employees'
      ? h('p', { class: 'help' }, 'Profit-share units decide how the crew pool is divided. For example, captain 2 and each crew member 1. Set to 0 for people who should not share in profit.')
      : null;
  return h(
    'div',
    { class: 'page' },
    pageHeader(MASTER_TITLES[name] ?? meta.label, addBtn),
    note,
    card(null, dataTable([...cols, actions], rows, { empty: `No ${meta.label.toLowerCase()} yet.` })),
  );
}

const COMPUTED = { share_pct: 'Profit share', boat_name: 'Boat', amount: 'Amount', capacity: 'Capacity (kg)' };

function cellValue(resource, key, row) {
  const meta = state.meta.resources[resource];
  const field = meta.fields.find((f) => f.key === key);
  const v = row[key];
  if (key === 'share_pct') return v === null || v === undefined ? '—' : `${v}%`;
  if (!field) return v ?? '—';
  switch (field.type) {
    case 'money':
      return money(v);
    case 'kg':
      return kg(v);
    case 'bool':
      return badge(v ? 'Yes' : 'No', v ? 'good' : 'muted');
    case 'enum':
      return enumLabel(resource, key, v);
    case 'date':
      return fmtDate(v);
    case 'datetime':
      return fmtDateTime(v);
    default:
      return v ?? '—';
  }
}

// ---------- Admin: users, settings, account ----------

export async function users() {
  const [rows, partners] = await Promise.all([api('GET', '/api/users'), api('GET', '/api/partners')]);
  const partnerName = (id) => partners.find((p) => p.id === id)?.name ?? '—';
  const roles = state.meta.user_roles;
  const roleOptions = Object.entries(roles).map(([value, label]) => ({ value, label }));

  const editUser = async (u) => {
    const linkPartner = { key: 'partner_id', label: 'Linked partner (optional)', type: 'ref', ref: 'partners', help: 'Used to link a partner’s login to their own record.' };
    const role = { key: 'role', label: 'Role', type: 'enum', required: true, options: roleOptions };
    const fields = u
      ? [
          { key: 'name', label: 'Name', type: 'text', required: true },
          { key: 'email', label: 'Email', type: 'text', disabled: true },
          role,
          linkPartner,
          { key: 'active', label: 'Can sign in', type: 'bool' },
          { key: 'password', label: 'New password (leave blank to keep)', type: 'password', help: 'At least 8 characters.' },
        ]
      : [
          { key: 'name', label: 'Name', type: 'text', required: true },
          { key: 'email', label: 'Email', type: 'text', required: true },
          role,
          linkPartner,
          { key: 'password', label: 'Temporary password', type: 'password', required: true, help: 'At least 8 characters. Share it privately.' },
        ];
    const saved = await openForm({
      title: u ? `Edit ${u.name}` : 'Add user',
      fields,
      values: u ? { ...u } : { role: 'viewer' },
      submit: (body) => {
        if (body.password === null) delete body.password;
        if (body.partner_id === null) body.partner_id = null;
        return u ? api('PATCH', `/api/users/${u.id}`, body) : api('POST', '/api/users', body);
      },
    });
    if (saved) {
      toast('User saved');
      rerender();
    }
  };

  return h(
    'div',
    { class: 'page' },
    pageHeader('Users & access', btn('+ Add user', () => editUser(null), 'primary')),
    card(
      null,
      h('p', { class: 'help' }, 'Admins manage everything. Managers enter trips, catches and bills. Viewers, such as partners, can see reports and settlements but not change them.'),
      dataTable(
        [
          { label: 'Name', cell: (u) => u.name },
          { label: 'Email', cell: (u) => u.email },
          { label: 'Role', cell: (u) => roles[u.role] ?? u.role },
          { label: 'Linked partner', cell: (u) => partnerName(u.partner_id) },
          { label: 'Access', cell: (u) => badge(u.active ? 'Active' : 'Disabled', u.active ? 'good' : 'muted') },
          { label: '', cell: (u) => btn('Edit', () => editUser(u)) },
        ],
        rows,
      ),
    ),
  );
}

export async function settings() {
  const s = await api('GET', '/api/settings');
  const d = s.distribution;
  const reserve = h('input', { type: 'number', step: '0.01', min: '0', max: '100', value: d.reserve_pct, name: 'reserve_pct' });
  const owners = h('input', { type: 'number', step: '0.01', min: '0', max: '100', value: d.owners_pct, name: 'owners_pct' });
  const employees = h('input', { type: 'number', step: '0.01', min: '0', max: '100', value: d.employees_pct, name: 'employees_pct' });
  const currency = h('input', { type: 'text', maxlength: 3, value: s.currency_code, name: 'currency_code', style: 'text-transform:uppercase' });
  const total = h('strong', {}, '');
  const updateTotal = () => {
    const sum = [reserve, owners, employees].reduce((a, el) => a + Number(el.value || 0), 0);
    total.textContent = `${Math.round(sum * 100) / 100}%`;
    total.className = Math.abs(sum - 100) < 1e-9 ? 'good-text' : 'bad-text';
  };
  [reserve, owners, employees].forEach((el) => el.addEventListener('input', updateTotal));
  updateTotal();
  const msg = h('div');

  const form = h(
    'form',
    {
      class: 'form-grid',
      onsubmit: async (e) => {
        e.preventDefault();
        msg.replaceChildren();
        try {
          await api('PUT', '/api/settings', {
            distribution: { reserve_pct: Number(reserve.value), owners_pct: Number(owners.value), employees_pct: Number(employees.value) },
            currency_code: currency.value,
          });
          state.currency = currency.value.toUpperCase();
          state.distribution = { reserve_pct: Number(reserve.value), owners_pct: Number(owners.value), employees_pct: Number(employees.value) };
          toast('Settings saved');
        } catch (err) {
          msg.replaceChildren(errorBox(err.message));
        }
      },
    },
    h('label', { class: 'field' }, h('span', { class: 'field-label' }, 'Reserve kept in the business (%)'), reserve, h('small', { class: 'help' }, 'Money kept for repairs, new nets and bad seasons.')),
    h('label', { class: 'field' }, h('span', { class: 'field-label' }, 'Owners & partners pool (%)'), owners, h('small', { class: 'help' }, 'Shared between partners by their capital contribution.')),
    h('label', { class: 'field' }, h('span', { class: 'field-label' }, 'Employee profit pool (%)'), employees, h('small', { class: 'help' }, 'Shared among crew by profit-share units.')),
    h('label', { class: 'field' }, h('span', { class: 'field-label' }, 'Currency code'), currency, h('small', { class: 'help' }, 'For example INR, USD or EUR.')),
    h('p', { class: 'span-2' }, 'Total of the three pools: ', total, ' (must be exactly 100%)'),
    msg,
    h('div', { class: 'form-actions span-2' }, h('button', { type: 'submit', class: 'btn primary' }, 'Save settings')),
  );

  return h(
    'div',
    { class: 'page' },
    pageHeader('Profit rules & currency'),
    card('How profit is shared', h('p', {}, 'Each settlement first sets aside the reserve. The rest is split between the owners/partners pool and the employee pool. Losses are carried into the next period and are recovered before any profit is paid out.'), form),
  );
}

export function account() {
  const cur = h('input', { type: 'password', autocomplete: 'current-password', required: true, name: 'current' });
  const next = h('input', { type: 'password', autocomplete: 'new-password', required: true, minlength: 8, name: 'password' });
  const msg = h('div');
  return h(
    'div',
    { class: 'page narrow' },
    pageHeader('Your account'),
    card(
      'Change password',
      h(
        'form',
        {
          class: 'form-stack',
          onsubmit: async (e) => {
            e.preventDefault();
            msg.replaceChildren();
            try {
              await api('POST', '/api/auth/change-password', { current: cur.value, password: next.value });
              cur.value = '';
              next.value = '';
              toast('Password changed');
            } catch (err) {
              msg.replaceChildren(errorBox(err.message));
            }
          },
        },
        h('label', { class: 'field' }, h('span', { class: 'field-label' }, 'Current password'), cur),
        h('label', { class: 'field' }, h('span', { class: 'field-label' }, 'New password (8+ characters)'), next),
        msg,
        h('button', { type: 'submit', class: 'btn primary' }, 'Update password'),
      ),
    ),
  );
}

export function notFound() {
  return h('div', { class: 'page' }, h('p', {}, 'That page does not exist.'), h('a', { href: '#/dashboard' }, 'Go to the dashboard'));
}

export { MASTER_TITLES };
