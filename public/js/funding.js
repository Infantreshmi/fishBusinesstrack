import { api, state } from './api.js';
import { card, dataTable, errorBox, fmtDate, h, pageHeader, stat, toast } from './ui.js';
import { rerender } from './router.js';
import { t } from './i18n.js';

const todayISO = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};
const rupees = (paise) => (paise === null || paise === undefined ? 0 : paise / 100);
const WHOLE = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 0 });
const money0 = (paise) => WHOLE.format(rupees(paise));
const toneOf = (paise) => (paise < 0 ? 'bad' : paise > 0 ? 'good' : '');

const field = (label, input) => h('label', { class: 'field' }, h('span', { class: 'field-label' }, label), input);
const select = (name, options, value) =>
  h(
    'select',
    { name },
    options.map(([v, label]) => h('option', { value: v, selected: v === value ? true : undefined }, label)),
  );

async function save(method, url, body, msgEl) {
  msgEl?.replaceChildren();
  try {
    await api(method, url, body);
    toast(t('msg.saved'));
    rerender();
  } catch (err) {
    msgEl?.replaceChildren(errorBox(err.message));
  }
}

async function remove(url) {
  if (!window.confirm(t('msg.confirm'))) return;
  try {
    await api('DELETE', url);
    toast(t('msg.deleted'));
    rerender();
  } catch (err) {
    toast(err.message, 'error');
  }
}

function summaryCards(s) {
  const b = s.boat;
  return h(
    'div',
    { class: 'stats' },
    stat(t('f.salary'), money0(s.pots.salary_cents), toneOf(s.pots.salary_cents)),
    stat(t('f.loanPot'), money0(s.pots.loan_cents), toneOf(s.pots.loan_cents)),
    stat(t('f.verified'), money0(s.pots.loan_verified_cents)),
    stat(t('f.unverified'), money0(s.pots.unverified_cents), s.pots.unverified_cents ? 'warn' : ''),
    stat(t('f.cash'), money0(s.cash_in_hand_cents), toneOf(s.cash_in_hand_cents)),
    stat(t('f.partnerOwed'), money0(s.partner_owed_cents), s.partner_owed_cents ? 'bad' : ''),
    stat(t('f.liabilities'), money0(s.liabilities.total_cents), 'warn'),
    stat(t('f.after'), money0(s.after_liabilities_cents), toneOf(s.after_liabilities_cents)),
    stat(t('f.boatRemaining'), money0(b.remaining_price_cents)),
    stat(t('f.partnerRemaining'), money0(b.partner_remaining_cents), b.partner_remaining_cents ? 'warn' : ''),
    stat(t('f.gap'), money0(b.funding_gap_cents), toneOf(b.funding_gap_cents)),
    stat(t('f.goldEffect'), money0(s.gold.margin_effect_cents), 'bad'),
    s.bank ? stat(t('f.bankDiff'), money0(s.bank.difference_cents), s.bank.difference_cents ? 'warn' : 'good') : null,
    stat(t('f.repledge'), money0(s.gold.repledge_total_cents)),
  );
}

function entriesCard(entries, canEdit) {
  const form = h(
    'form',
    {
      class: 'form-grid',
      onsubmit: (e) => {
        e.preventDefault();
        const f = new FormData(form);
        const amount = Number(f.get('amount'));
        const signed = f.get('direction') === 'out' ? -Math.abs(amount) : Math.abs(amount);
        save(
          'POST',
          '/api/funding/entries',
          {
            entry_date: f.get('entry_date'),
            pot: f.get('pot'),
            category: f.get('category'),
            label: f.get('label'),
            amount: signed,
            proof: f.get('proof'),
          },
          msg,
        );
      },
    },
    field(t('form.date'), h('input', { type: 'date', name: 'entry_date', value: todayISO(), required: true })),
    field(t('form.pot'), select('pot', [['salary', t('pot.salary')], ['loan', t('pot.loan')], ['other', t('pot.other')]], 'loan')),
    field(
      t('form.category'),
      select(
        'category',
        ['salary', 'loan', 'gold', 'emi', 'interest', 'charge', 'expense', 'partner', 'boat', 'unverified', 'other'].map((c) => [c, t(`cat.${c}`)]),
        'other',
      ),
    ),
    field(t('form.label'), h('input', { name: 'label', required: true, maxlength: 200, placeholder: 'Loan closed / கடன் முடிந்தது' })),
    field(t('form.direction'), select('direction', [['in', t('form.in')], ['out', t('form.out')]], 'out')),
    field(t('form.amount'), h('input', { name: 'amount', type: 'number', min: 0, step: '0.01', required: true })),
    field(t('form.proof'), h('input', { name: 'proof', maxlength: 200, placeholder: 'Closure letter, receipt no.' })),
    h('div', { class: 'form-actions' }, h('button', { type: 'submit', class: 'btn primary' }, t('form.add'))),
  );
  const msg = h('div');
  const columns = [
    { label: t('col.date'), cell: (r) => fmtDate(r.entry_date) },
    { label: t('col.pot'), cell: (r) => t(`pot.${r.pot}`) },
    { label: t('col.type'), cell: (r) => t(`cat.${r.category}`) },
    { label: t('col.label'), cell: (r) => r.label },
    { label: t('col.amount'), num: true, cell: (r) => h('span', { class: r.amount_cents < 0 ? 'bad-text' : 'good-text' }, money0(r.amount_cents)) },
    { label: t('col.proof'), cell: (r) => r.proof ?? '' },
  ];
  if (canEdit) columns.push({ label: '', cell: (r) => h('button', { type: 'button', class: 'btn ghost small', onclick: () => remove(`/api/funding/entries/${r.id}`) }, t('form.delete')) });
  return card(
    t('sec.entries'),
    h('p', { class: 'help' }, t('msg.signNote')),
    canEdit ? form : null,
    msg,
    dataTable(columns, entries, { empty: t('msg.none') }),
  );
}

function liabilitiesCard(items, canEdit) {
  const all = items;
  const form = h(
    'form',
    {
      class: 'form-grid',
      onsubmit: (e) => {
        e.preventDefault();
        const f = new FormData(form);
        save(
          'POST',
          '/api/funding/liabilities',
          {
            name: f.get('name'),
            lender: f.get('lender'),
            in_whose_name: f.get('in_whose_name'),
            outstanding: Number(f.get('outstanding')),
            note: f.get('note'),
          },
          msg,
        );
      },
    },
    field(t('form.name'), h('input', { name: 'name', required: true, maxlength: 120 })),
    field(t('form.lender'), h('input', { name: 'lender', maxlength: 120 })),
    field(t('form.whose'), h('input', { name: 'in_whose_name', maxlength: 120 })),
    field(t('form.outstanding'), h('input', { name: 'outstanding', type: 'number', min: 0, step: '0.01', required: true })),
    field(t('form.note'), h('input', { name: 'note', maxlength: 300 })),
    h('div', { class: 'form-actions' }, h('button', { type: 'submit', class: 'btn primary' }, t('form.add.liab'))),
  );
  const msg = h('div');
  const columns = [
    { label: t('col.name'), cell: (r) => r.name },
    { label: t('col.lender'), cell: (r) => r.lender ?? '' },
    { label: t('col.whose'), cell: (r) => r.in_whose_name ?? '' },
    { label: t('col.outstanding'), num: true, cell: (r) => money0(r.outstanding_cents) },
    { label: t('col.status'), cell: (r) => (r.status === 'open' ? t('form.open') : t('form.closedStatus')) },
  ];
  if (canEdit) {
    columns.push({
      label: t('col.actions'),
      cell: (r) =>
        h(
          'span',
          { class: 'actions' },
          h(
            'button',
            { type: 'button', class: 'btn ghost small', onclick: () => save('PATCH', `/api/funding/liabilities/${r.id}`, { status: r.status === 'open' ? 'closed' : 'open' }) },
            r.status === 'open' ? t('form.close') : t('form.reopen'),
          ),
          h('button', { type: 'button', class: 'btn ghost small', onclick: () => remove(`/api/funding/liabilities/${r.id}`) }, t('form.delete')),
        ),
    });
  }
  return card(t('sec.liab'), canEdit ? form : null, msg, dataTable(columns, all, { empty: t('msg.none') }));
}

function goldCard(rows, canEdit) {
  const form = h(
    'form',
    {
      class: 'form-grid',
      onsubmit: (e) => {
        e.preventDefault();
        const f = new FormData(form);
        save(
          'POST',
          '/api/funding/gold',
          {
            label: f.get('label'),
            principal: Number(f.get('principal')),
            old_rate: Number(f.get('old_rate')),
            new_rate: Number(f.get('new_rate')),
            note: f.get('note'),
          },
          msg,
        );
      },
    },
    field(t('form.label'), h('input', { name: 'label', required: true, maxlength: 120, placeholder: 'Jewellery / நகை' })),
    field(t('form.principal'), h('input', { name: 'principal', type: 'number', min: 1, step: '0.01', required: true })),
    field(t('form.oldRate'), h('input', { name: 'old_rate', type: 'number', min: 1, step: '0.01', required: true })),
    field(t('form.newRate'), h('input', { name: 'new_rate', type: 'number', min: 1, step: '0.01', required: true })),
    field(t('form.note'), h('input', { name: 'note', maxlength: 300 })),
    h('div', { class: 'form-actions' }, h('button', { type: 'submit', class: 'btn primary' }, t('form.add.gold'))),
  );
  const msg = h('div');
  const columns = [
    { label: t('form.label'), cell: (r) => r.label },
    { label: t('form.principal'), num: true, cell: (r) => money0(r.principal_cents) },
    { label: t('col.weight'), num: true, cell: (r) => `${(r.weight_mg / 1000).toFixed(2)} g` },
    { label: t('col.repledge'), num: true, cell: (r) => money0(r.repledge_cents) },
    { label: t('col.loss'), num: true, cell: (r) => h('span', { class: 'bad-text' }, money0(-r.capacity_loss_cents)) },
  ];
  if (canEdit) columns.push({ label: '', cell: (r) => h('button', { type: 'button', class: 'btn ghost small', onclick: () => remove(`/api/funding/gold/${r.id}`) }, t('form.delete')) });
  return card(t('sec.gold'), h('p', { class: 'help' }, t('msg.gramsNote')), canEdit ? form : null, msg, dataTable(columns, rows, { empty: t('msg.none') }));
}

function boatCard(s, canEdit) {
  const b = s.boat;
  const msg = h('div');
  const form = h(
    'form',
    {
      class: 'form-grid',
      onsubmit: (e) => {
        e.preventDefault();
        const f = new FormData(form);
        save(
          'PUT',
          '/api/funding/boat',
          {
            name: f.get('name'),
            price: Number(f.get('price')),
            partner_share: Number(f.get('partner_share')),
            planned_loan: Number(f.get('planned_loan')),
            partner_treatment: f.get('partner_treatment'),
          },
          msg,
        );
      },
    },
    field(t('form.boatName'), h('input', { name: 'name', value: b.name ?? '', maxlength: 120 })),
    field(t('form.price'), h('input', { name: 'price', type: 'number', min: 0, step: '0.01', value: rupees(b.price_cents) })),
    field(t('form.partnerShare'), h('input', { name: 'partner_share', type: 'number', min: 0, step: '0.01', value: rupees(b.partner_share_cents) })),
    field(t('form.plannedLoan'), h('input', { name: 'planned_loan', type: 'number', min: 0, step: '0.01', value: rupees(b.planned_loan_cents) })),
    field(
      t('form.treatment'),
      select('partner_treatment', [['share', t('form.share')], ['loan', t('form.loanT')], ['unknown', t('form.unknown')]], b.partner_treatment),
    ),
    h('div', { class: 'form-actions' }, h('button', { type: 'submit', class: 'btn primary' }, t('form.save.boat'))),
  );
  const summaryLines = h(
    'ul',
    { class: 'plain-list' },
    h('li', {}, `${t('f.boatRemaining')}: ${money0(b.remaining_price_cents)}`),
    h('li', {}, `${t('f.partnerRemaining')}: ${money0(b.partner_remaining_cents)}`),
    h('li', {}, `${t('f.gap')}: ${money0(b.funding_gap_cents)}`),
  );
  return card(t('sec.boat'), summaryLines, canEdit ? form : null, msg);
}

function bankCard(s, canEdit) {
  const bank = s.bank;
  const msg = h('div');
  const form = h(
    'form',
    {
      class: 'form-grid',
      onsubmit: (e) => {
        e.preventDefault();
        const f = new FormData(form);
        save('PUT', '/api/funding/bank', { date: f.get('date'), balance: Number(f.get('balance')) }, msg);
      },
    },
    field(t('form.snapshotDate'), h('input', { type: 'date', name: 'date', value: bank?.date ?? todayISO(), required: true })),
    field(t('form.bankBalance'), h('input', { name: 'balance', type: 'number', min: 0, step: '0.01', value: bank ? rupees(bank.balance_cents) : '', required: true })),
    h('div', { class: 'form-actions' }, h('button', { type: 'submit', class: 'btn primary' }, t('form.save.bank'))),
  );
  const lines = bank
    ? h(
        'ul',
        { class: 'plain-list' },
        h('li', {}, `${fmtDate(bank.date)}: ${money0(bank.balance_cents)}`),
        h('li', {}, `${t('f.bankDiff')}: ${money0(bank.difference_cents)}`),
      )
    : null;
  return card(t('sec.bank'), h('p', { class: 'help' }, t('form.bankHelp')), lines, canEdit ? form : null, msg);
}

export async function funding() {
  const canEdit = ['admin'].includes(state.user?.role);
  let data;
  try {
    data = await api('GET', '/api/funding');
  } catch (err) {
    return h('div', {}, pageHeader(t('f.title')), errorBox(err.message));
  }
  const s = data.summary;
  return h(
    'div',
    { class: 'funding' },
    pageHeader(t('f.title')),
    h('p', { class: 'help' }, t('f.note')),
    summaryCards(s),
    h('div', { class: 'two-col' }, boatCard(s, canEdit), bankCard(s, canEdit)),
    entriesCard(data.entries, canEdit),
    liabilitiesCard(s.liabilities.items, canEdit),
    goldCard(s.gold.rows, canEdit),
  );
}
