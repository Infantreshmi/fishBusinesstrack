import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { FUNDING_SCHEMA } from './funding.js';

/**
 * Money is stored as integer minor units (paise/cents) and weights as integer grams,
 * so profit and partner shares add up exactly with no floating-point drift.
 */
const SCHEMA = `
CREATE TABLE IF NOT EXISTS partners (
  id             INTEGER PRIMARY KEY AUTOINCREMENT,
  name           TEXT    NOT NULL,
  phone          TEXT,
  capital_cents  INTEGER NOT NULL DEFAULT 0 CHECK (capital_cents >= 0),
  notes          TEXT,
  active         INTEGER NOT NULL DEFAULT 1
);

CREATE TABLE IF NOT EXISTS users (
  id             INTEGER PRIMARY KEY AUTOINCREMENT,
  name           TEXT    NOT NULL,
  email          TEXT    NOT NULL UNIQUE,
  password_hash  TEXT    NOT NULL,
  role           TEXT    NOT NULL CHECK (role IN ('admin','manager','viewer')),
  partner_id     INTEGER REFERENCES partners(id) ON DELETE SET NULL,
  active         INTEGER NOT NULL DEFAULT 1,
  created_at     TEXT    NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS sessions (
  token       TEXT    PRIMARY KEY,
  user_id     INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at  INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS boats (
  id               INTEGER PRIMARY KEY AUTOINCREMENT,
  name             TEXT    NOT NULL,
  registration_no  TEXT,
  engine_hp        INTEGER,
  capacity_g       INTEGER,
  notes            TEXT,
  active           INTEGER NOT NULL DEFAULT 1
);

CREATE TABLE IF NOT EXISTS employees (
  id                 INTEGER PRIMARY KEY AUTOINCREMENT,
  name               TEXT    NOT NULL,
  role_title         TEXT    NOT NULL DEFAULT 'fisherman',
  phone              TEXT,
  daily_wage_cents   INTEGER NOT NULL DEFAULT 0 CHECK (daily_wage_cents >= 0),
  share_units        INTEGER NOT NULL DEFAULT 1 CHECK (share_units >= 0),
  active             INTEGER NOT NULL DEFAULT 1
);

CREATE TABLE IF NOT EXISTS buyers (
  id       INTEGER PRIMARY KEY AUTOINCREMENT,
  name     TEXT    NOT NULL,
  phone    TEXT,
  address  TEXT,
  notes    TEXT
);

CREATE TABLE IF NOT EXISTS equipment (
  id             INTEGER PRIMARY KEY AUTOINCREMENT,
  name           TEXT    NOT NULL,
  kind           TEXT    NOT NULL DEFAULT 'other',
  boat_id        INTEGER REFERENCES boats(id) ON DELETE SET NULL,
  purchase_date  TEXT,
  cost_cents     INTEGER NOT NULL DEFAULT 0 CHECK (cost_cents >= 0),
  status         TEXT    NOT NULL DEFAULT 'active',
  notes          TEXT
);

CREATE TABLE IF NOT EXISTS trips (
  id              INTEGER PRIMARY KEY AUTOINCREMENT,
  boat_id         INTEGER NOT NULL REFERENCES boats(id),
  departed_at     TEXT    NOT NULL,            -- local time, 'YYYY-MM-DDTHH:MM'
  returned_at     TEXT,                        -- local time, 'YYYY-MM-DDTHH:MM'
  fishing_ground  TEXT,
  status          TEXT    NOT NULL DEFAULT 'planned',
  notes           TEXT,
  created_at      TEXT    NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS trip_crew (
  trip_id      INTEGER NOT NULL REFERENCES trips(id) ON DELETE CASCADE,
  employee_id  INTEGER NOT NULL REFERENCES employees(id),
  PRIMARY KEY (trip_id, employee_id)
);

CREATE TABLE IF NOT EXISTS catches (
  id                    INTEGER PRIMARY KEY AUTOINCREMENT,
  trip_id               INTEGER NOT NULL REFERENCES trips(id) ON DELETE CASCADE,
  species               TEXT    NOT NULL,
  grade                 TEXT,
  weight_g              INTEGER NOT NULL CHECK (weight_g > 0),
  price_per_kg_cents    INTEGER NOT NULL DEFAULT 0 CHECK (price_per_kg_cents >= 0),
  amount_cents          INTEGER NOT NULL DEFAULT 0 CHECK (amount_cents >= 0),
  buyer_id              INTEGER REFERENCES buyers(id) ON DELETE SET NULL,
  notes                 TEXT
);

CREATE TABLE IF NOT EXISTS receipts (
  id             INTEGER PRIMARY KEY AUTOINCREMENT,
  original_name  TEXT,
  mime           TEXT    NOT NULL,
  size_bytes     INTEGER NOT NULL,
  storage_name   TEXT    NOT NULL UNIQUE,
  uploaded_by    INTEGER REFERENCES users(id) ON DELETE SET NULL,
  uploaded_at    TEXT    NOT NULL DEFAULT (datetime('now')),
  ocr_text       TEXT,
  ocr_fields     TEXT
);

CREATE TABLE IF NOT EXISTS expenses (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  expense_date  TEXT    NOT NULL,              -- 'YYYY-MM-DD'
  category      TEXT    NOT NULL,
  description   TEXT,
  vendor        TEXT,
  quantity      REAL,
  unit          TEXT,
  amount_cents  INTEGER NOT NULL CHECK (amount_cents >= 0),
  boat_id       INTEGER REFERENCES boats(id) ON DELETE SET NULL,
  trip_id       INTEGER REFERENCES trips(id) ON DELETE SET NULL,
  receipt_id    INTEGER REFERENCES receipts(id) ON DELETE SET NULL,
  notes         TEXT,
  created_by    INTEGER REFERENCES users(id) ON DELETE SET NULL
);

CREATE TABLE IF NOT EXISTS settings (
  key    TEXT PRIMARY KEY,
  value  TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS settlements (
  id                    INTEGER PRIMARY KEY AUTOINCREMENT,
  period_start          TEXT    NOT NULL,
  period_end            TEXT    NOT NULL,
  revenue_cents         INTEGER NOT NULL,
  expenses_cents        INTEGER NOT NULL,
  carry_in_cents        INTEGER NOT NULL,
  net_cents             INTEGER NOT NULL,
  carry_out_cents       INTEGER NOT NULL,
  distributable_cents   INTEGER NOT NULL,
  reserve_cents         INTEGER NOT NULL,
  owners_pool_cents     INTEGER NOT NULL,
  employees_pool_cents  INTEGER NOT NULL,
  rules_json            TEXT    NOT NULL,
  note                  TEXT,
  created_at            TEXT    NOT NULL DEFAULT (datetime('now')),
  created_by            INTEGER REFERENCES users(id) ON DELETE SET NULL
);

CREATE TABLE IF NOT EXISTS settlement_lines (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  settlement_id INTEGER NOT NULL REFERENCES settlements(id) ON DELETE CASCADE,
  kind          TEXT    NOT NULL CHECK (kind IN ('partner','employee')),
  ref_id        INTEGER,
  name          TEXT    NOT NULL,
  pool_share_pct REAL   NOT NULL,
  amount_cents  INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS audit_log (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id     INTEGER REFERENCES users(id) ON DELETE SET NULL,
  action      TEXT    NOT NULL,
  entity      TEXT    NOT NULL,
  entity_id   INTEGER,
  detail      TEXT,
  at          TEXT    NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_trips_boat ON trips(boat_id);
CREATE INDEX IF NOT EXISTS idx_trips_departed ON trips(departed_at);
CREATE INDEX IF NOT EXISTS idx_catches_trip ON catches(trip_id);
CREATE INDEX IF NOT EXISTS idx_expenses_date ON expenses(expense_date);
CREATE INDEX IF NOT EXISTS idx_expenses_category ON expenses(category);
`;

export const DEFAULT_RULES = Object.freeze({ reserve_pct: 10, owners_pct: 65, employees_pct: 25 });

export function openDatabase(file) {
  if (file !== ':memory:') fs.mkdirSync(path.dirname(file), { recursive: true });
  const db = new DatabaseSync(file);
  db.exec('PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;');
  if (file !== ':memory:') db.exec('PRAGMA journal_mode = WAL;');
  db.exec(SCHEMA);
  db.exec(FUNDING_SCHEMA);
  const seed = db.prepare('INSERT OR IGNORE INTO settings (key, value) VALUES (?, ?)');
  seed.run('distribution', JSON.stringify(DEFAULT_RULES));
  seed.run('currency_code', JSON.stringify('INR'));
  return db;
}

/** Runs fn inside a transaction; rolls back if it throws. */
export function tx(db, fn) {
  db.exec('BEGIN IMMEDIATE');
  try {
    const result = fn();
    db.exec('COMMIT');
    return result;
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}

export function audit(db, userId, action, entity, entityId, detail) {
  db.prepare(
    'INSERT INTO audit_log (user_id, action, entity, entity_id, detail) VALUES (?, ?, ?, ?, ?)',
  ).run(userId ?? null, action, entity, entityId ?? null, detail == null ? null : String(detail));
}

export function getSetting(db, key) {
  const row = db.prepare('SELECT value FROM settings WHERE key = ?').get(key);
  return row ? JSON.parse(row.value) : null;
}

export function setSetting(db, key, value) {
  db.prepare(
    'INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value',
  ).run(key, JSON.stringify(value));
}
