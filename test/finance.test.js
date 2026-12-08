import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  allocate,
  catchAmountCents,
  computeSettlement,
  kgToGrams,
  toCents,
  validateRules,
} from '../src/finance.js';

const RULES = { reserve_pct: 10, owners_pct: 65, employees_pct: 25 };

test('toCents and kgToGrams round exactly (no float drift)', () => {
  assert.equal(toCents(0.285), 29);
  assert.equal(toCents(1234.56), 123456);
  assert.equal(kgToGrams(1.2345), 1235);
  assert.equal(kgToGrams(12), 12000);
});

test('catch amount = weight x price per kg', () => {
  // 12.5 kg at Rs 450.00 per kg = Rs 5,625.00
  assert.equal(catchAmountCents(12500, 45000), 562500);
  assert.equal(catchAmountCents(1000, 0), 0);
});

test('allocate always sums exactly to the total (largest remainder)', () => {
  const parts = allocate(100, [1, 1, 1]);
  assert.deepEqual(parts, [34, 33, 33]);
  assert.equal(parts.reduce((a, b) => a + b, 0), 100);

  const shares = allocate(999_999, [50, 25, 25]);
  assert.equal(shares.reduce((a, b) => a + b, 0), 999_999);
});

test('allocate falls back to equal split when all weights are zero', () => {
  assert.deepEqual(allocate(10, [0, 0]), [5, 5]);
  assert.deepEqual(allocate(0, [3, 1]), [0, 0]);
  assert.deepEqual(allocate(5, []), []);
});

test('validateRules requires percentages to add to 100', () => {
  assert.deepEqual(validateRules(RULES), RULES);
  assert.throws(() => validateRules({ ...RULES, reserve_pct: 5 }), /add up to 100/);
  assert.throws(() => validateRules({ ...RULES, owners_pct: -1 }), /between 0 and 100/);
});

const PARTNERS = [
  { id: 1, name: 'Owner (you)', capital_cents: 5_000_000 }, // 50%
  { id: 2, name: 'Mother', capital_cents: 2_500_000 }, // 25%
  { id: 3, name: 'Partner 2', capital_cents: 2_500_000 }, // 25%
];
const CREW = [
  { id: 10, name: 'Captain', share_units: 2 },
  { id: 11, name: 'Fisherman A', share_units: 1 },
  { id: 12, name: 'Fisherman B', share_units: 1 },
];

test('profit split: 10% reserve, 65% owners by capital, 25% crew by units', () => {
  // Revenue Rs 1,00,000, expenses Rs 40,000 => net Rs 60,000
  const s = computeSettlement({
    revenueCents: 10_000_000,
    expensesCents: 4_000_000,
    rules: RULES,
    partners: PARTNERS,
    employees: CREW,
  });

  assert.equal(s.netCents, 6_000_000);
  assert.equal(s.distributableCents, 6_000_000);
  assert.equal(s.reserveCents, 600_000);
  assert.equal(s.ownersPoolCents, 3_900_000);
  assert.equal(s.employeesPoolCents, 1_500_000);
  assert.equal(s.reserveCents + s.ownersPoolCents + s.employeesPoolCents, s.distributableCents);

  const byName = Object.fromEntries(s.lines.map((l) => [l.name, l.amountCents]));
  // Owners pool 39,000 split 50 / 25 / 25
  assert.equal(byName['Owner (you)'], 1_950_000);
  assert.equal(byName['Mother'], 975_000);
  assert.equal(byName['Partner 2'], 975_000);
  // Employee pool 15,000 split 2 / 1 / 1 (units total 4): captain 7,500, each fisherman 3,750
  assert.equal(byName['Captain'], 750_000);
  assert.equal(byName['Fisherman A'], 375_000);
  assert.equal(byName['Fisherman B'], 375_000);

  const lineTotal = s.lines.reduce((a, l) => a + l.amountCents, 0);
  assert.equal(lineTotal, s.ownersPoolCents + s.employeesPoolCents);
});

test('a loss distributes nothing and carries forward', () => {
  const s = computeSettlement({
    revenueCents: 1_000_000,
    expensesCents: 1_500_000,
    rules: RULES,
    partners: PARTNERS,
    employees: CREW,
  });
  assert.equal(s.netCents, -500_000);
  assert.equal(s.distributableCents, 0);
  assert.equal(s.carryOutCents, -500_000);
  assert.equal(s.lines.length, 0);
});

test('carried-forward loss is recovered before profit is distributed', () => {
  const s = computeSettlement({
    revenueCents: 1_000_000,
    expensesCents: 400_000, // net +6,00,000
    carryInCents: -500_000, // previous loss
    rules: RULES,
    partners: PARTNERS,
    employees: CREW,
  });
  assert.equal(s.distributableCents, 100_000);
  assert.equal(s.carryOutCents, 0);
  assert.equal(
    s.lines.reduce((a, l) => a + l.amountCents, 0) + s.reserveCents,
    100_000,
  );
});

test('with no partners the owners pool moves to the reserve, nothing is lost', () => {
  const s = computeSettlement({
    revenueCents: 100_000,
    expensesCents: 0,
    rules: RULES,
    partners: [],
    employees: CREW,
  });
  assert.equal(s.ownersPoolCents, 0);
  assert.equal(s.reserveCents + s.employeesPoolCents, 100_000);
  assert.equal(s.reserveCents, 75_000);
});

test('odd amounts still add up to the cent', () => {
  for (let profit = 1; profit <= 300; profit += 7) {
    const s = computeSettlement({
      revenueCents: profit,
      expensesCents: 0,
      rules: RULES,
      partners: PARTNERS,
      employees: CREW,
    });
    const paid = s.lines.reduce((a, l) => a + l.amountCents, 0);
    assert.equal(paid + s.reserveCents, profit, `profit ${profit}`);
  }
});
