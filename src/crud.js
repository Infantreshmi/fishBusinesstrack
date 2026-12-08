import { audit, tx } from './db.js';
import { HttpError } from './http.js';

const isRealDate = (s) => {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
  if (!m) return false;
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const dt = new Date(Date.UTC(y, mo - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === mo - 1 && dt.getUTCDate() === d;
};

const toNumber = (raw, label) => {
  const n = typeof raw === 'number' ? raw : Number(String(raw).replace(/[,\s]/g, ''));
  if (!Number.isFinite(n)) throw new HttpError(400, `${label} must be a number`);
  return n;
};

const toCentsValue = (n) => Math.round(Number((n * 100).toFixed(6)));

/** Validates and converts one API value into its database representation. */
export function coerce(f, raw) {
  if (raw === null || raw === undefined || raw === '') {
    if (f.required) throw new HttpError(400, `${f.label} is required`);
    return null;
  }
  switch (f.type) {
    case 'text':
    case 'textarea': {
      const s = String(raw).trim();
      if (!s) {
        if (f.required) throw new HttpError(400, `${f.label} is required`);
        return null;
      }
      if (s.length > (f.max ?? 2000)) throw new HttpError(400, `${f.label} is too long`);
      return s;
    }
    case 'int': {
      const n = toNumber(raw, f.label);
      if (!Number.isInteger(n) || n < (f.min ?? 0)) {
        throw new HttpError(400, `${f.label} must be a whole number, ${f.min ?? 0} or more`);
      }
      return n;
    }
    case 'num': {
      const n = toNumber(raw, f.label);
      if (n < (f.min ?? 0)) throw new HttpError(400, `${f.label} must be ${f.min ?? 0} or more`);
      return n;
    }
    case 'money': {
      const n = toNumber(raw, f.label);
      if (n < 0) throw new HttpError(400, `${f.label} cannot be negative`);
      return toCentsValue(n);
    }
    case 'kg': {
      const n = toNumber(raw, f.label);
      if (n < 0 || (f.positive && n === 0)) {
        throw new HttpError(400, `${f.label} must be ${f.positive ? 'greater than 0' : '0 or more'}`);
      }
      return Math.round(Number((n * 1000).toFixed(6)));
    }
    case 'date': {
      const s = String(raw).trim();
      if (!isRealDate(s)) throw new HttpError(400, `${f.label} must be a valid date (YYYY-MM-DD)`);
      return s;
    }
    case 'datetime': {
      const m = /^(\d{4}-\d{2}-\d{2})(?:[T ](\d{2}):(\d{2}))?/.exec(String(raw).trim());
      if (!m || !isRealDate(m[1]) || (m[2] && (Number(m[2]) > 23 || Number(m[3]) > 59))) {
        throw new HttpError(400, `${f.label} must be a valid date and time`);
      }
      return `${m[1]}T${m[2] ?? '00'}:${m[3] ?? '00'}`;
    }
    case 'bool':
      return raw === true || raw === 1 || raw === '1' || raw === 'true' ? 1 : 0;
    case 'enum':
      if (!f.options.some((o) => o.value === raw)) throw new HttpError(400, `${f.label} is not a valid choice`);
      return String(raw);
    case 'ref': {
      const n = Number(raw);
      if (!Number.isInteger(n) || n <= 0) throw new HttpError(400, `${f.label} is not valid`);
      return n;
    }
    default:
      throw new Error(`Unknown field type ${f.type}`);
  }
}

/** Converts a database value into its API representation (cents to major units, grams to kg). */
export function fromDb(f, v) {
  if (v === null || v === undefined) return null;
  switch (f.type) {
    case 'money':
      return v / 100;
    case 'kg':
      return v / 1000;
    case 'bool':
      return v === 1;
    default:
      return v;
  }
}

export function serialize(def, row) {
  const out = { id: row.id };
  for (const field of def.fields) out[field.key] = fromDb(field, row[field.col]);
  if (def.extra) def.extra(row, out);
  return out;
}

export function listRows(db, def, query) {
  const where = [];
  const params = [];
  for (const [name, filter] of Object.entries(def.filters ?? {})) {
    const value = query.get(name);
    if (value === null || value === '') continue;
    where.push(filter.sql);
    params.push(filter.map ? filter.map(value) : value);
  }
  const sql = `${def.select}${where.length ? ` WHERE ${where.join(' AND ')}` : ''} ORDER BY ${def.order}`;
  const rows = db.prepare(sql).all(...params);
  const items = rows.map((row) => serialize(def, row));
  if (def.afterList) def.afterList(rows, items);
  return items;
}

export function getRaw(db, def, id) {
  return db.prepare(`SELECT * FROM ${def.table} WHERE id = ?`).get(id) ?? null;
}

export function getView(db, def, id) {
  return db.prepare(`${def.select} WHERE ${def.alias}.id = ?`).get(id) ?? null;
}

/** Creates or updates a record. `id` undefined means create. Returns the new id. */
export function saveRecord({ db, def, user, body, id }) {
  const partial = id !== undefined;
  const existing = partial ? getRaw(db, def, id) : null;
  if (partial && !existing) throw new HttpError(404, `${def.singular} not found`);

  const values = {};
  for (const field of def.fields) {
    if (!(field.key in body)) {
      if (!partial && field.required) throw new HttpError(400, `${field.label} is required`);
      continue;
    }
    values[field.col] = coerce(field, body[field.key]);
  }
  if (def.derive) {
    Object.assign(values, def.derive(db, { ...(existing ?? {}), ...values }, body));
  }

  const cols = Object.keys(values);
  let rowId = id;
  tx(db, () => {
    if (partial) {
      if (cols.length) {
        db.prepare(`UPDATE ${def.table} SET ${cols.map((c) => `${c} = ?`).join(', ')} WHERE id = ?`).run(
          ...cols.map((c) => values[c]),
          id,
        );
      }
    } else if (cols.length) {
      const res = db
        .prepare(
          `INSERT INTO ${def.table} (${cols.join(', ')}) VALUES (${cols.map(() => '?').join(', ')})`,
        )
        .run(...cols.map((c) => values[c]));
      rowId = Number(res.lastInsertRowid);
    } else {
      rowId = Number(db.prepare(`INSERT INTO ${def.table} DEFAULT VALUES`).run().lastInsertRowid);
    }

    if (def.crew && Array.isArray(body.crew)) {
      db.prepare('DELETE FROM trip_crew WHERE trip_id = ?').run(rowId);
      const ids = [...new Set(body.crew.map(Number))];
      for (const employeeId of ids) {
        if (!Number.isInteger(employeeId) || employeeId <= 0) {
          throw new HttpError(400, 'Crew list contains an invalid employee');
        }
        db.prepare('INSERT INTO trip_crew (trip_id, employee_id) VALUES (?, ?)').run(rowId, employeeId);
      }
    }

    audit(db, user.id, partial ? 'update' : 'create', def.table, rowId, cols.join(','));
  });
  return rowId;
}

export function deleteRecord({ db, def, user, id }) {
  const existing = getRaw(db, def, id);
  if (!existing) throw new HttpError(404, `${def.singular} not found`);
  tx(db, () => {
    db.prepare(`DELETE FROM ${def.table} WHERE id = ?`).run(id);
    audit(db, user.id, 'delete', def.table, id, null);
  });
}

/** CSV with formula-injection protection (cells starting with = + - @ are prefixed). */
export function toCsv(rows, columns) {
  const esc = (v) => {
    if (v === null || v === undefined) return '';
    let s = typeof v === 'boolean' ? (v ? 'yes' : 'no') : String(v);
    if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
    return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const lines = [columns.map(esc).join(',')];
  for (const row of rows) lines.push(columns.map((c) => esc(row[c])).join(','));
  return `﻿${lines.join('\r\n')}\r\n`;
}
