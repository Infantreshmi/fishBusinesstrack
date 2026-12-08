/**
 * Loads boat and personal funding figures from a JSON file on YOUR computer.
 *
 *   node scripts/import-funding.js path/to/funding.json
 *
 * The JSON file holds personal finance data. Keep it outside the repository, and never commit it.
 * Refuses to run if funding data already exists, so it cannot double-enter figures.
 *
 * File format (amounts in rupees; negative = money out):
 * {
 *   "boat":        { "name": "...", "price": 7500000, "partner_share": 2500000, "planned_loan": 3550000, "partner_treatment": "unknown" },
 *   "bank":        { "date": "2026-12-07", "balance": 100000 },
 *   "entries":     [ { "entry_date": "2026-12-07", "pot": "loan", "category": "gold", "label": "...", "amount": -1823000, "proof": "..." } ],
 *   "liabilities": [ { "name": "...", "lender": "...", "in_whose_name": "...", "outstanding": 445000, "note": "..." } ],
 *   "gold":        [ { "label": "...", "principal": 1100000, "old_rate": 9430, "new_rate": 8530, "note": "..." } ]
 * }
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { openDatabase, setSetting, tx } from '../src/db.js';
import {
  normalizeEntry,
  normalizeGold,
  normalizeLiability,
  saveBankSnapshot,
  saveBoat,
} from '../src/funding.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const dataDir = process.env.DATA_DIR ?? path.join(root, 'data');
const file = process.argv[2];
if (!file) {
  console.error('Usage: node scripts/import-funding.js <funding.json>');
  process.exit(1);
}

const input = JSON.parse(fs.readFileSync(file, 'utf8'));
const db = openDatabase(path.join(dataDir, 'fishtrack.db'));

const existing = ['fund_entries', 'fund_liabilities', 'fund_gold'].reduce(
  (n, t) => n + db.prepare(`SELECT COUNT(*) AS c FROM ${t}`).get().c,
  0,
);
if (existing > 0) {
  console.error('Funding data already exists in this database. Nothing was imported.');
  db.close();
  process.exit(1);
}

tx(db, () => {
  if (input.boat) saveBoat(db, input.boat);
  if (input.bank) saveBankSnapshot(db, input.bank);
  for (const e of input.entries ?? []) {
    const d = normalizeEntry(e);
    db.prepare(
      'INSERT INTO fund_entries (entry_date, pot, category, label, amount_cents, proof) VALUES (?, ?, ?, ?, ?, ?)',
    ).run(d.entry_date, d.pot, d.category, d.label, d.amount_cents, d.proof);
  }
  for (const l of input.liabilities ?? []) {
    const d = normalizeLiability(l);
    db.prepare(
      'INSERT INTO fund_liabilities (name, lender, in_whose_name, outstanding_cents, status, note) VALUES (?, ?, ?, ?, ?, ?)',
    ).run(d.name, d.lender, d.in_whose_name, d.outstanding_cents, d.status, d.note);
  }
  for (const g of input.gold ?? []) {
    const d = normalizeGold(g);
    db.prepare(
      'INSERT INTO fund_gold (label, principal_cents, old_rate_cents, new_rate_cents, note) VALUES (?, ?, ?, ?, ?)',
    ).run(d.label, d.principal_cents, d.old_rate_cents, d.new_rate_cents, d.note);
  }
  setSetting(db, 'funding_imported_from', path.basename(file));
});

console.log(
  `Imported ${input.entries?.length ?? 0} entries, ${input.liabilities?.length ?? 0} loans, ${input.gold?.length ?? 0} jewellery rows.`,
);
db.close();
