import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openDatabase, setSetting } from '../src/db.js';
import {
  fundingSummary,
  impliedWeightMg,
  normalizeEntry,
  normalizeGold,
  repledgeValueCents,
  saveBankSnapshot,
  saveBoat,
} from '../src/funding.js';

// Synthetic figures only (rupees). Round numbers keep the expected values easy to check by hand.
const RUPEES = (n) => n * 100;

// Each row: [entry date, pot, category, label, signed rupees]
const ENTRIES = [
  ['2026-12-07', 'salary', 'salary', 'Opening salary balance', 100000],
  ['2026-12-07', 'salary', 'expense', 'Sample expense', -10000],
  ['2026-12-07', 'loan', 'loan', 'Sample loan credited', 200000],
  ['2026-12-07', 'loan', 'gold', 'Sample gold loan closed', -150000],
  ['2026-12-07', 'loan', 'gold', 'Sample gold loan received', 100000],
  ['2026-12-07', 'loan', 'loan', 'Sample loan closed', -50000],
  ['2026-12-07', 'loan', 'emi', 'Sample EMI closed', -20000],
  ['2026-12-07', 'loan', 'partner', 'Sample partner payment', 30000],
  ['2026-12-08', 'loan', 'emi', 'Sample closure after snapshot', -10000],
  ['2026-12-07', 'loan', 'unverified', 'Sample unexplained difference', 5000],
  ['2026-12-07', 'other', 'boat', 'Sample boat payment', -100000],
  ['2026-12-07', 'other', 'partner', 'Sample partner advance', 10000],
];

function seeded() {
  const db = openDatabase(':memory:');
  const ins = db.prepare(
    'INSERT INTO fund_entries (entry_date, pot, category, label, amount_cents) VALUES (?, ?, ?, ?, ?)',
  );
  for (const [date, pot, cat, label, rupees] of ENTRIES) ins.run(date, pot, cat, label, RUPEES(rupees));
  saveBoat(db, {
    name: 'Sample boat',
    price: 1000000,
    partner_share: 300000,
    planned_loan: 500000,
    partner_treatment: 'share',
  });
  saveBankSnapshot(db, { date: '2026-12-07', balance: 205000 });
  db.prepare('INSERT INTO fund_gold (label, principal_cents, old_rate_cents, new_rate_cents) VALUES (?, ?, ?, ?)').run(
    'Sample jewellery',
    RUPEES(100000),
    RUPEES(1000),
    RUPEES(800),
  );
  db.prepare(
    "INSERT INTO fund_liabilities (name, lender, in_whose_name, outstanding_cents) VALUES ('Sample loan A', 'Sample bank', 'Owner', ?)",
  ).run(RUPEES(300000));
  db.prepare(
    "INSERT INTO fund_liabilities (name, lender, in_whose_name, outstanding_cents) VALUES ('Sample loan B', 'Sample bank', 'Other person', ?)",
  ).run(RUPEES(100000));
  return db;
}

test('implied weight and re-pledge value use whole units and round down', () => {
  const weight = impliedWeightMg(RUPEES(100000), RUPEES(1000));
  assert.equal(weight, 100000); // 100 g
  assert.equal(repledgeValueCents(weight, RUPEES(800)), RUPEES(80000));
  // Rounds down to whole rupees, never up.
  assert.equal(repledgeValueCents(116649, 853000), 99501500);
});

test('salary and loan pots add up from the entries', () => {
  const s = fundingSummary(seeded());
  assert.equal(s.pots.salary_cents, RUPEES(90000));
  assert.equal(s.pots.loan_cents, RUPEES(105000));
  assert.equal(s.pots.unverified_cents, RUPEES(5000));
  assert.equal(s.pots.loan_verified_cents, RUPEES(100000));
  assert.equal(s.cash_in_hand_cents, RUPEES(195000));
});

test('bank difference shows the unexplained amount, not zero', () => {
  const s = fundingSummary(seeded());
  assert.equal(s.bank.computed_cents, RUPEES(200000));
  assert.equal(s.bank.difference_cents, RUPEES(5000));
});

test('boat, partner, gold and liabilities add up', () => {
  const s = fundingSummary(seeded());
  assert.equal(s.boat.remaining_price_cents, RUPEES(900000));
  assert.equal(s.boat.partner_remaining_cents, RUPEES(260000));
  assert.equal(s.boat.funding_gap_cents, RUPEES(-140000));
  assert.equal(s.gold.repledge_total_cents, RUPEES(80000));
  assert.equal(s.gold.margin_effect_cents, RUPEES(70000)); // 20,000 lower value + 50,000 cash gap
  assert.equal(s.liabilities.total_cents, RUPEES(400000));
});

test('partner money treated as a loan reduces what you really hold', () => {
  const db = seeded();
  saveBoat(db, {
    name: 'Sample boat',
    price: 1000000,
    partner_share: 300000,
    planned_loan: 500000,
    partner_treatment: 'loan',
  });
  const s = fundingSummary(db);
  assert.equal(s.partner_owed_cents, RUPEES(40000));
  assert.equal(s.after_liabilities_cents, RUPEES(195000 - 40000 - 400000));
});

test('boat and partner settings reject bad input', () => {
  const db = openDatabase(':memory:');
  assert.throws(() => saveBoat(db, { price: -5, partner_share: 0, planned_loan: 0 }), /zero or more/);
  assert.throws(() => saveBoat(db, { price: 1, partner_share: 1, planned_loan: 1, partner_treatment: 'gift' }), /invalid/);
  assert.throws(() => saveBankSnapshot(db, { date: '08/12/2026', balance: 1 }), /YYYY-MM-DD/);
});

test('entries validate pot, category, date, label and a non-zero amount', () => {
  const ok = normalizeEntry({ entry_date: '2026-12-08', pot: 'loan', category: 'emi', label: 'Sample EMI', amount: -95000 });
  assert.equal(ok.amount_cents, -9500000);
  assert.throws(() => normalizeEntry({ entry_date: '2026-12-08', pot: 'bank', category: 'emi', label: 'x', amount: 1 }), /pot/);
  assert.throws(() => normalizeEntry({ entry_date: '2026-12-08', pot: 'loan', category: 'tips', label: 'x', amount: 1 }), /category/);
  assert.throws(() => normalizeEntry({ entry_date: '08-12-2026', pot: 'loan', category: 'emi', label: 'x', amount: 1 }), /YYYY-MM-DD/);
  assert.throws(() => normalizeEntry({ entry_date: '2026-12-08', pot: 'loan', category: 'emi', label: 'x', amount: 0 }), /non-zero/);
});

test('gold rows need positive rates and loan amount', () => {
  assert.throws(() => normalizeGold({ label: 'x', principal: 0, old_rate: 9430, new_rate: 8530 }), /more than zero/);
  assert.throws(() => normalizeGold({ label: 'x', principal: 1, old_rate: 0, new_rate: 8530 }), /more than zero/);
});

test('saved boat settings are read back by the summary', () => {
  const db = openDatabase(':memory:');
  setSetting(db, 'funding_boat', { name: 'x', price_cents: 100, partner_share_cents: 0, planned_loan_cents: 0, partner_treatment: 'share' });
  assert.equal(fundingSummary(db).boat.price_cents, 100);
});
