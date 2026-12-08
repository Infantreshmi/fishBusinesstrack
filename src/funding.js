/**
 * Boat purchase and personal funding ledger.
 *
 * Kept deliberately separate from trip profit: nothing here touches trips, settlements
 * or partner profit shares. Money is integer cents, weights are integer milligrams.
 *
 * Two "pots" hold real money:
 *   salary  - your own salary money (usable by you)
 *   loan    - loan and partner money (for boat and loan payments, NOT personal)
 * "other" entries are real events that never passed through either pot
 * (for example, a boat advance paid directly from a bank loan).
 */
import { getSetting, setSetting } from './db.js';

export const FUND_POTS = ['salary', 'loan', 'other'];
export const FUND_CATEGORIES = [
  'salary',
  'loan',
  'gold',
  'emi',
  'interest',
  'charge',
  'expense',
  'partner',
  'boat',
  'unverified',
  'other',
];
export const PARTNER_TREATMENTS = ['share', 'loan', 'unknown'];

export const FUNDING_SCHEMA = `
CREATE TABLE IF NOT EXISTS fund_entries (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  entry_date    TEXT    NOT NULL,
  pot           TEXT    NOT NULL CHECK (pot IN ('salary','loan','other')),
  category      TEXT    NOT NULL CHECK (category IN ('salary','loan','gold','emi','interest','charge','expense','partner','boat','unverified','other')),
  label         TEXT    NOT NULL,
  amount_cents  INTEGER NOT NULL CHECK (amount_cents <> 0),
  proof         TEXT,
  created_at    TEXT    NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS fund_liabilities (
  id                INTEGER PRIMARY KEY AUTOINCREMENT,
  name              TEXT    NOT NULL,
  lender            TEXT,
  in_whose_name     TEXT,
  outstanding_cents INTEGER NOT NULL CHECK (outstanding_cents >= 0),
  status            TEXT    NOT NULL DEFAULT 'open' CHECK (status IN ('open','closed')),
  note              TEXT
);

CREATE TABLE IF NOT EXISTS fund_gold (
  id                INTEGER PRIMARY KEY AUTOINCREMENT,
  label             TEXT    NOT NULL,
  principal_cents   INTEGER NOT NULL CHECK (principal_cents > 0),
  old_rate_cents    INTEGER NOT NULL CHECK (old_rate_cents > 0),
  new_rate_cents    INTEGER NOT NULL CHECK (new_rate_cents > 0),
  note              TEXT
);
`;

const toPaise = (rupees) => Math.round(Number(rupees) * 100);

/** Weight in milligrams implied by a loan at an old margin rate (cents per gram). */
export function impliedWeightMg(principalCents, oldRateCentsPerG) {
  return Math.round((principalCents * 1000) / oldRateCentsPerG);
}

/** Loan value at the new rate, rounded down to whole rupees (lenders do not round up). */
export function repledgeValueCents(weightMg, newRateCentsPerG) {
  const cents = Math.floor((weightMg * newRateCentsPerG) / 1000);
  return Math.floor(cents / 100) * 100;
}

function goldRows(db) {
  return db
    .prepare('SELECT * FROM fund_gold ORDER BY id')
    .all()
    .map((g) => {
      const weightMg = impliedWeightMg(g.principal_cents, g.old_rate_cents);
      const repledgeCents = repledgeValueCents(weightMg, g.new_rate_cents);
      return {
        ...g,
        weight_mg: weightMg,
        repledge_cents: repledgeCents,
        capacity_loss_cents: g.principal_cents - repledgeCents,
      };
    });
}

/** Full picture for the funding page. Pure read; safe to call often. */
export function fundingSummary(db) {
  const entries = db.prepare('SELECT * FROM fund_entries ORDER BY entry_date, id').all();
  const sumWhere = (fn) => entries.filter(fn).reduce((a, e) => a + e.amount_cents, 0);

  const salaryCents = sumWhere((e) => e.pot === 'salary');
  const loanPotCents = sumWhere((e) => e.pot === 'loan');
  const unverifiedCents = sumWhere((e) => e.category === 'unverified');
  const loanVerifiedCents = loanPotCents - unverifiedCents;

  const snapshot = getSetting(db, 'funding_bank_snapshot') ?? null;
  let bank = null;
  if (snapshot) {
    // Entries dated after the snapshot happened after the bank balance was read, so add them back.
    // Unverified differences are excluded on purpose: the point is to show what the bank does not explain.
    const after = sumWhere(
      (e) => e.entry_date > snapshot.date && (e.pot === 'salary' || e.pot === 'loan') && e.category !== 'unverified',
    );
    const computed = salaryCents + loanVerifiedCents - after;
    bank = {
      date: snapshot.date,
      balance_cents: snapshot.balance_cents,
      computed_cents: computed,
      difference_cents: snapshot.balance_cents - computed,
    };
  }

  const boat = getSetting(db, 'funding_boat') ?? {
    name: '',
    price_cents: 0,
    partner_share_cents: 0,
    planned_loan_cents: 0,
    partner_treatment: 'share',
  };
  const boatPaidCents = -sumWhere((e) => e.category === 'boat');
  const partnerPaidCents = sumWhere((e) => e.category === 'partner');
  const remainingPriceCents = boat.price_cents - boatPaidCents;
  const partnerRemainingCents = boat.partner_share_cents - partnerPaidCents;
  const gap = partnerRemainingCents + boat.planned_loan_cents - remainingPriceCents;

  const liabilities = db.prepare("SELECT * FROM fund_liabilities WHERE status = 'open' ORDER BY id").all();
  const liabilitiesCents = liabilities.reduce((a, l) => a + l.outstanding_cents, 0);

  // If the partner money is a loan (not share capital), it must be repaid, so it reduces what you really hold.
  const partnerOwedCents = boat.partner_treatment === 'loan' ? partnerPaidCents : 0;
  const cashInHandCents = salaryCents + loanPotCents;
  const gold = goldRows(db);
  const repledgeTotalCents = gold.reduce((a, g) => a + g.repledge_cents, 0);

  return {
    pots: {
      salary_cents: salaryCents,
      loan_cents: loanPotCents,
      loan_verified_cents: loanVerifiedCents,
      unverified_cents: unverifiedCents,
    },
    cash_in_hand_cents: cashInHandCents,
    partner_owed_cents: partnerOwedCents,
    after_liabilities_cents: cashInHandCents - partnerOwedCents - liabilitiesCents,
    bank,
    gold: {
      rows: gold,
      repledge_total_cents: repledgeTotalCents,
      // Cash already lost in gold moves (negative gold entries) plus lower future borrowing on the same jewellery.
      margin_effect_cents:
        gold.reduce((a, g) => a + g.capacity_loss_cents, 0) - sumWhere((e) => e.category === 'gold'),
    },
    boat: {
      ...boat,
      paid_cents: boatPaidCents,
      remaining_price_cents: remainingPriceCents,
      partner_paid_cents: partnerPaidCents,
      partner_remaining_cents: partnerRemainingCents,
      funding_gap_cents: gap,
    },
    liabilities: {
      items: liabilities,
      total_cents: liabilitiesCents,
    },
    entries_count: entries.length,
  };
}

export function saveBoat(db, input) {
  const treatment = String(input.partner_treatment ?? 'share');
  if (!PARTNER_TREATMENTS.includes(treatment)) throw new RangeError('partner_treatment is invalid');
  const boat = {
    name: String(input.name ?? '').trim().slice(0, 120),
    price_cents: toPaise(input.price),
    partner_share_cents: toPaise(input.partner_share),
    planned_loan_cents: toPaise(input.planned_loan),
    partner_treatment: treatment,
  };
  for (const k of ['price_cents', 'partner_share_cents', 'planned_loan_cents']) {
    if (!Number.isInteger(boat[k]) || boat[k] < 0) throw new RangeError(`${k} must be zero or more`);
  }
  setSetting(db, 'funding_boat', boat);
  return boat;
}

export function saveBankSnapshot(db, input) {
  const date = String(input.date ?? '');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new RangeError('Snapshot date must be YYYY-MM-DD');
  const balance = toPaise(input.balance);
  if (!Number.isInteger(balance)) throw new RangeError('Balance must be a number');
  setSetting(db, 'funding_bank_snapshot', { date, balance_cents: balance });
}

/** Validates one entry from the API. Amount is signed: money in is positive, money out is negative. */
export function normalizeEntry(input) {
  const pot = String(input.pot ?? '');
  const category = String(input.category ?? '');
  if (!FUND_POTS.includes(pot)) throw new RangeError('Choose which pot this is: salary, loan or other');
  if (!FUND_CATEGORIES.includes(category)) throw new RangeError('Choose a valid category');
  const date = String(input.entry_date ?? '');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new RangeError('Date must be YYYY-MM-DD');
  const label = String(input.label ?? '').trim();
  if (!label) throw new RangeError('Label is required');
  if (label.length > 200) throw new RangeError('Label is too long');
  const amount = toPaise(input.amount);
  if (!Number.isInteger(amount) || amount === 0) throw new RangeError('Amount must be a non-zero number');
  const proof = String(input.proof ?? '').trim().slice(0, 200) || null;
  return { entry_date: date, pot, category, label, amount_cents: amount, proof };
}

export function normalizeLiability(input) {
  const name = String(input.name ?? '').trim();
  if (!name) throw new RangeError('Loan name is required');
  const outstanding = toPaise(input.outstanding);
  if (!Number.isInteger(outstanding) || outstanding < 0) throw new RangeError('Outstanding must be zero or more');
  const status = input.status === 'closed' ? 'closed' : 'open';
  return {
    name: name.slice(0, 120),
    lender: String(input.lender ?? '').trim().slice(0, 120) || null,
    in_whose_name: String(input.in_whose_name ?? '').trim().slice(0, 120) || null,
    outstanding_cents: outstanding,
    status,
    note: String(input.note ?? '').trim().slice(0, 300) || null,
  };
}

export function normalizeGold(input) {
  const label = String(input.label ?? '').trim();
  if (!label) throw new RangeError('Label is required');
  const principal = toPaise(input.principal);
  const oldRate = toPaise(input.old_rate);
  const newRate = toPaise(input.new_rate);
  if (!Number.isInteger(principal) || principal <= 0) throw new RangeError('Loan amount must be more than zero');
  if (!Number.isInteger(oldRate) || oldRate <= 0) throw new RangeError('Old rate per gram must be more than zero');
  if (!Number.isInteger(newRate) || newRate <= 0) throw new RangeError('New rate per gram must be more than zero');
  return {
    label: label.slice(0, 120),
    principal_cents: principal,
    old_rate_cents: oldRate,
    new_rate_cents: newRate,
    note: String(input.note ?? '').trim().slice(0, 300) || null,
  };
}
