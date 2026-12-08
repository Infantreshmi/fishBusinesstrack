import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { HttpError, readBody } from './http.js';
import { audit, DEFAULT_RULES, getSetting, setSetting } from './db.js';
import {
  clearLoginFailures,
  clearSessionCookie,
  createSession,
  destroySession,
  hashPassword,
  loginBlocked,
  recordLoginFailure,
  sessionCookie,
  userCount,
  verifyPassword,
} from './auth.js';
import { ADMIN_ROLES, RESOURCES, USER_ROLES, WRITE_ROLES, resourceMeta } from './resources.js';
import { deleteRecord, getRaw, getView, listRows, saveRecord, serialize, toCsv } from './crud.js';
import { validateRules } from './finance.js';
import {
  fundingSummary,
  normalizeEntry,
  normalizeGold,
  normalizeLiability,
  saveBankSnapshot,
  saveBoat,
} from './funding.js';
import {
  boatProfitability,
  buildSettlement,
  dashboard,
  getDistributionRules,
  getSettlement,
  listSettlements,
  monthRange,
  parsePeriod,
  presentSettlement,
  saveSettlement,
  speciesSummary,
} from './reports.js';

const MAX_RECEIPT_BYTES = 10 * 1024 * 1024;
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function registerRoutes(r, { db, uploadsDir, config }) {
  const secure = Boolean(config.secureCookies);

  const publicUser = (u) => ({
    id: u.id,
    name: u.name,
    email: u.email,
    role: u.role,
    partner_id: u.partner_id ?? null,
  });

  const toId = (raw) => {
    const n = Number(raw);
    if (!Number.isInteger(n) || n <= 0) throw new HttpError(404, 'Not found');
    return n;
  };

  const requireText = (value, label, max = 200) => {
    const s = String(value ?? '').trim();
    if (!s) throw new HttpError(400, `${label} is required`);
    if (s.length > max) throw new HttpError(400, `${label} is too long`);
    return s;
  };

  const requireEmail = (value) => {
    const s = String(value ?? '').trim().toLowerCase();
    if (!EMAIL.test(s) || s.length > 200) throw new HttpError(400, 'Enter a valid email address');
    return s;
  };

  const requirePassword = (value) => {
    const s = String(value ?? '');
    if (s.length < 8) throw new HttpError(400, 'Password must be at least 8 characters');
    if (s.length > 200) throw new HttpError(400, 'Password is too long');
    return s;
  };

  // ---------- Auth ----------

  r.get('/api/auth/status', { public: true }, (ctx) => {
    ctx.json(200, {
      setup_required: userCount(db) === 0,
      user: ctx.user ? publicUser(ctx.user) : null,
    });
  });

  r.post('/api/auth/setup', { public: true }, async (ctx) => {
    if (userCount(db) > 0) throw new HttpError(409, 'Setup is already complete. Please sign in.');
    const body = await ctx.readJson();
    const name = requireText(body.name, 'Name', 120);
    const email = requireEmail(body.email);
    const password = requirePassword(body.password);
    const hash = await hashPassword(password);
    const id = Number(
      db
        .prepare("INSERT INTO users (name, email, password_hash, role) VALUES (?, ?, ?, 'admin')")
        .run(name, email, hash).lastInsertRowid,
    );
    audit(db, id, 'setup', 'users', id, null);
    ctx.setCookie(sessionCookie(createSession(db, id), { secure }));
    ctx.json(201, publicUser(db.prepare('SELECT * FROM users WHERE id = ?').get(id)));
  });

  r.post('/api/auth/login', { public: true }, async (ctx) => {
    const body = await ctx.readJson();
    const email = String(body.email ?? '').trim().toLowerCase();
    const key = `${ctx.ip}|${email}`;
    if (loginBlocked(key)) {
      throw new HttpError(429, 'Too many failed sign-in attempts. Please wait 15 minutes and try again.');
    }
    const row = db.prepare('SELECT * FROM users WHERE email = ?').get(email);
    const ok =
      row && row.active === 1 && (await verifyPassword(String(body.password ?? ''), row.password_hash));
    if (!ok) {
      recordLoginFailure(key);
      throw new HttpError(401, 'Email or password is incorrect');
    }
    clearLoginFailures(key);
    ctx.setCookie(sessionCookie(createSession(db, row.id), { secure }));
    ctx.json(200, publicUser(row));
  });

  r.post('/api/auth/logout', { public: true }, (ctx) => {
    if (ctx.token) destroySession(db, ctx.token);
    ctx.setCookie(clearSessionCookie({ secure }));
    ctx.json(200, { ok: true });
  });

  r.post('/api/auth/change-password', {}, async (ctx) => {
    const body = await ctx.readJson();
    const row = db.prepare('SELECT * FROM users WHERE id = ?').get(ctx.user.id);
    if (!(await verifyPassword(String(body.current ?? ''), row.password_hash))) {
      throw new HttpError(400, 'Current password is incorrect');
    }
    const password = requirePassword(body.password);
    db.prepare('UPDATE users SET password_hash = ? WHERE id = ?').run(await hashPassword(password), row.id);
    audit(db, row.id, 'change_password', 'users', row.id, null);
    ctx.json(200, { ok: true });
  });

  // ---------- Users (admin) ----------

  r.get('/api/users', { roles: ADMIN_ROLES }, (ctx) => {
    ctx.json(
      200,
      db
        .prepare('SELECT id, name, email, role, partner_id, active, created_at FROM users ORDER BY name')
        .all()
        .map((u) => ({ ...u, active: u.active === 1 })),
    );
  });

  r.post('/api/users', { roles: ADMIN_ROLES }, async (ctx) => {
    const body = await ctx.readJson();
    const name = requireText(body.name, 'Name', 120);
    const email = requireEmail(body.email);
    const password = requirePassword(body.password);
    const role = String(body.role ?? '');
    if (!(role in USER_ROLES)) throw new HttpError(400, 'Choose a valid role');
    const partnerId = body.partner_id ? toId(body.partner_id) : null;
    const hash = await hashPassword(password);
    const id = Number(
      db
        .prepare('INSERT INTO users (name, email, password_hash, role, partner_id) VALUES (?, ?, ?, ?, ?)')
        .run(name, email, hash, role, partnerId).lastInsertRowid,
    );
    audit(db, ctx.user.id, 'create', 'users', id, role);
    ctx.json(201, publicUser(db.prepare('SELECT * FROM users WHERE id = ?').get(id)));
  });

  r.patch('/api/users/:id', { roles: ADMIN_ROLES }, async (ctx) => {
    const id = toId(ctx.params.id);
    const body = await ctx.readJson();
    const row = db.prepare('SELECT * FROM users WHERE id = ?').get(id);
    if (!row) throw new HttpError(404, 'User not found');

    const next = {
      name: 'name' in body ? requireText(body.name, 'Name', 120) : row.name,
      role: 'role' in body ? String(body.role) : row.role,
      active: 'active' in body ? (body.active ? 1 : 0) : row.active,
      partner_id: 'partner_id' in body ? (body.partner_id ? toId(body.partner_id) : null) : row.partner_id,
    };
    if (!(next.role in USER_ROLES)) throw new HttpError(400, 'Choose a valid role');
    if (id === ctx.user.id && (next.role !== 'admin' || next.active !== 1)) {
      throw new HttpError(400, 'You cannot remove your own admin access');
    }
    let hash = row.password_hash;
    if (body.password) hash = await hashPassword(requirePassword(body.password));

    db.prepare('UPDATE users SET name = ?, role = ?, active = ?, partner_id = ?, password_hash = ? WHERE id = ?').run(
      next.name,
      next.role,
      next.active,
      next.partner_id,
      hash,
      id,
    );
    if (next.active === 0) db.prepare('DELETE FROM sessions WHERE user_id = ?').run(id);
    audit(db, ctx.user.id, 'update', 'users', id, Object.keys(body).join(','));
    ctx.json(200, publicUser(db.prepare('SELECT * FROM users WHERE id = ?').get(id)));
  });

  // ---------- Settings & metadata ----------

  r.get('/api/settings', {}, (ctx) => {
    ctx.json(200, {
      distribution: getDistributionRules(db),
      currency_code: getSetting(db, 'currency_code') ?? 'INR',
    });
  });

  r.put('/api/settings', { roles: ADMIN_ROLES }, async (ctx) => {
    const body = await ctx.readJson();
    if (body.distribution !== undefined) {
      let rules;
      try {
        rules = validateRules({ ...DEFAULT_RULES, ...body.distribution });
      } catch (err) {
        if (err instanceof RangeError) throw new HttpError(400, err.message);
        throw err;
      }
      setSetting(db, 'distribution', rules);
    }
    if (body.currency_code !== undefined) {
      const code = String(body.currency_code).trim().toUpperCase();
      if (!/^[A-Z]{3}$/.test(code)) throw new HttpError(400, 'Currency must be a 3-letter code such as INR or USD');
      setSetting(db, 'currency_code', code);
    }
    audit(db, ctx.user.id, 'update', 'settings', null, Object.keys(body).join(','));
    ctx.json(200, {
      distribution: getDistributionRules(db),
      currency_code: getSetting(db, 'currency_code') ?? 'INR',
    });
  });

  r.get('/api/meta', {}, (ctx) => {
    ctx.json(200, { resources: resourceMeta(), user_roles: USER_ROLES });
  });

  // ---------- Generic master & transaction resources ----------

  for (const [name, def] of Object.entries(RESOURCES)) {
    const detailOf = (id) => {
      const row = getView(db, def, id);
      if (!row) throw new HttpError(404, `${def.singular} not found`);
      const out = serialize(def, row);
      if (def.detail) def.detail(db, row, out);
      return out;
    };

    r.get(`/api/${name}`, {}, (ctx) => ctx.json(200, listRows(db, def, ctx.query)));

    r.get(`/api/${name}/:id`, {}, (ctx) => ctx.json(200, detailOf(toId(ctx.params.id))));

    r.post(`/api/${name}`, { roles: WRITE_ROLES }, async (ctx) => {
      const body = await ctx.readJson();
      const id = saveRecord({ db, def, user: ctx.user, body });
      ctx.json(201, detailOf(id));
    });

    r.patch(`/api/${name}/:id`, { roles: WRITE_ROLES }, async (ctx) => {
      const id = toId(ctx.params.id);
      const body = await ctx.readJson();
      saveRecord({ db, def, user: ctx.user, body, id });
      ctx.json(200, detailOf(id));
    });

    r.del(`/api/${name}/:id`, { roles: ADMIN_ROLES }, (ctx) => {
      deleteRecord({ db, def, user: ctx.user, id: toId(ctx.params.id) });
      ctx.json(200, { ok: true });
    });
  }

  // ---------- CSV export ----------

  r.get('/api/export/:name', {}, (ctx) => {
    const def = RESOURCES[ctx.params.name];
    if (!def) throw new HttpError(404, 'Unknown export');
    const items = listRows(db, def, ctx.query);
    const columns = [];
    for (const item of items) {
      for (const key of Object.keys(item)) if (!columns.includes(key)) columns.push(key);
    }
    const today = new Date().toISOString().slice(0, 10);
    send(ctx, 200, 'text/csv; charset=utf-8', toCsv(items, columns), `${ctx.params.name}-${today}.csv`);
  });

  // ---------- Receipts (bill photos & PDFs) ----------

  r.get('/api/receipts', {}, (ctx) => {
    const rows = db
      .prepare(
        `SELECT rc.id, rc.original_name, rc.mime, rc.size_bytes, rc.uploaded_at,
           EXISTS (SELECT 1 FROM expenses x WHERE x.receipt_id = rc.id) AS linked
         FROM receipts rc ORDER BY rc.id DESC LIMIT 300`,
      )
      .all();
    ctx.json(
      200,
      rows.map((rc) => ({ ...rc, linked: rc.linked === 1, url: `/api/receipts/${rc.id}/file` })),
    );
  });

  r.post('/api/receipts', { roles: WRITE_ROLES }, async (ctx) => {
    const buf = await readBody(ctx.req, MAX_RECEIPT_BYTES);
    const kind = sniffFileType(buf);
    if (!kind) throw new HttpError(415, 'Unsupported file. Upload a JPG, PNG, WEBP or PDF bill.');
    if (buf.length === 0) throw new HttpError(400, 'The file is empty');

    let originalName = 'bill';
    try {
      originalName = decodeURIComponent(String(ctx.req.headers['x-filename'] ?? 'bill')).slice(0, 120);
    } catch {
      originalName = 'bill';
    }
    const storageName = `${crypto.randomUUID()}.${kind.ext}`;
    fs.mkdirSync(uploadsDir, { recursive: true });
    await fs.promises.writeFile(path.join(uploadsDir, storageName), buf, { mode: 0o600 });
    try {
      const id = Number(
        db
          .prepare(
            `INSERT INTO receipts (original_name, mime, size_bytes, storage_name, uploaded_by)
             VALUES (?, ?, ?, ?, ?)`,
          )
          .run(originalName, kind.mime, buf.length, storageName, ctx.user.id).lastInsertRowid,
      );
      audit(db, ctx.user.id, 'create', 'receipts', id, kind.mime);
      ctx.json(201, {
        id,
        original_name: originalName,
        mime: kind.mime,
        size_bytes: buf.length,
        url: `/api/receipts/${id}/file`,
      });
    } catch (err) {
      await fs.promises.unlink(path.join(uploadsDir, storageName)).catch(() => {});
      throw err;
    }
  });

  r.get('/api/receipts/:id/file', {}, async (ctx) => {
    const rc = db.prepare('SELECT * FROM receipts WHERE id = ?').get(toId(ctx.params.id));
    if (!rc) throw new HttpError(404, 'Receipt not found');
    const data = await fs.promises.readFile(path.join(uploadsDir, rc.storage_name)).catch(() => null);
    if (!data) throw new HttpError(404, 'Receipt file is missing from storage');
    const safeName = (rc.original_name || 'receipt').replace(/[^\w.\- ]/g, '_');
    // Images display inline. PDFs always download so they never render inside the app's origin.
    const disposition = rc.mime.startsWith('image/') ? 'inline' : 'attachment';
    send(ctx, 200, rc.mime, data, safeName, disposition);
  });

  r.patch('/api/receipts/:id', { roles: WRITE_ROLES }, async (ctx) => {
    const id = toId(ctx.params.id);
    const body = await ctx.readJson();
    if (!db.prepare('SELECT id FROM receipts WHERE id = ?').get(id)) throw new HttpError(404, 'Receipt not found');
    const text = body.ocr_text === undefined ? null : String(body.ocr_text).slice(0, 20000);
    const fields =
      body.ocr_fields === undefined ? null : JSON.stringify(body.ocr_fields).slice(0, 5000);
    db.prepare(
      'UPDATE receipts SET ocr_text = COALESCE(?, ocr_text), ocr_fields = COALESCE(?, ocr_fields) WHERE id = ?',
    ).run(text, fields, id);
    ctx.json(200, { ok: true });
  });

  r.del('/api/receipts/:id', { roles: ADMIN_ROLES }, async (ctx) => {
    const id = toId(ctx.params.id);
    const rc = db.prepare('SELECT * FROM receipts WHERE id = ?').get(id);
    if (!rc) throw new HttpError(404, 'Receipt not found');
    db.prepare('DELETE FROM receipts WHERE id = ?').run(id);
    await fs.promises.unlink(path.join(uploadsDir, rc.storage_name)).catch(() => {});
    audit(db, ctx.user.id, 'delete', 'receipts', id, null);
    ctx.json(200, { ok: true });
  });

  // ---------- Dashboard & reports ----------

  // ---------- Boat & personal funding (owner/admin only; separate from trip profit) ----------

  const FUND_ROLES = ADMIN_ROLES;
  // Validation errors are RangeError from funding.js; show them as 400 with the message.
  const checked = (fn) => {
    try {
      return fn();
    } catch (err) {
      if (err instanceof RangeError) throw new HttpError(400, err.message);
      throw err;
    }
  };
  const fundRow = (table, id) => {
    const row = db.prepare(`SELECT * FROM ${table} WHERE id = ?`).get(toId(id));
    if (!row) throw new HttpError(404, 'Not found');
    return row;
  };

  r.get('/api/funding', { roles: FUND_ROLES }, (ctx) => {
    ctx.json(200, {
      summary: fundingSummary(db),
      entries: db.prepare('SELECT * FROM fund_entries ORDER BY entry_date DESC, id DESC').all(),
    });
  });

  r.put('/api/funding/boat', { roles: FUND_ROLES }, async (ctx) => {
    const body = await ctx.readJson();
    const boat = checked(() => saveBoat(db, body));
    audit(db, ctx.user.id, 'update', 'funding_boat', null, boat.name);
    ctx.json(200, boat);
  });

  r.put('/api/funding/bank', { roles: FUND_ROLES }, async (ctx) => {
    const body = await ctx.readJson();
    checked(() => saveBankSnapshot(db, body));
    audit(db, ctx.user.id, 'update', 'funding_bank', null, null);
    ctx.json(200, fundingSummary(db).bank);
  });

  const fundCrud = (path, table, normalize) => {
    r.post(`/api/funding/${path}`, { roles: FUND_ROLES }, async (ctx) => {
      const body = await ctx.readJson();
      const data = checked(() => normalize(body));
      const cols = Object.keys(data);
      const id = Number(
        db.prepare(`INSERT INTO ${table} (${cols.join(', ')}) VALUES (${cols.map(() => '?').join(', ')})`).run(...cols.map((c) => data[c])).lastInsertRowid,
      );
      audit(db, ctx.user.id, 'create', table, id, null);
      ctx.json(201, fundRow(table, id));
    });
    r.patch(`/api/funding/${path}/:id`, { roles: FUND_ROLES }, async (ctx) => {
      fundRow(table, ctx.params.id);
      const body = await ctx.readJson();
      const data = checked(() => normalize(body));
      const cols = Object.keys(data);
      db.prepare(`UPDATE ${table} SET ${cols.map((c) => `${c} = ?`).join(', ')} WHERE id = ?`).run(
        ...cols.map((c) => data[c]),
        toId(ctx.params.id),
      );
      audit(db, ctx.user.id, 'update', table, toId(ctx.params.id), null);
      ctx.json(200, fundRow(table, ctx.params.id));
    });
    r.del(`/api/funding/${path}/:id`, { roles: FUND_ROLES }, (ctx) => {
      fundRow(table, ctx.params.id);
      db.prepare(`DELETE FROM ${table} WHERE id = ?`).run(toId(ctx.params.id));
      audit(db, ctx.user.id, 'delete', table, toId(ctx.params.id), null);
      ctx.json(200, { ok: true });
    });
  };
  fundCrud('entries', 'fund_entries', normalizeEntry);
  fundCrud('liabilities', 'fund_liabilities', normalizeLiability);
  fundCrud('gold', 'fund_gold', normalizeGold);

  r.get('/api/dashboard', {}, (ctx) => ctx.json(200, dashboard(db, ctx.query.get('month'))));

  const periodFromQuery = (query) => {
    if (query.get('from') || query.get('to')) return parsePeriod(query.get('from'), query.get('to'));
    const m = monthRange();
    return { from: m.from, to: m.to };
  };

  r.get('/api/reports/boats', {}, (ctx) => {
    const { from, to } = periodFromQuery(ctx.query);
    ctx.json(200, { from, to, rows: boatProfitability(db, from, to) });
  });

  r.get('/api/reports/species', {}, (ctx) => {
    const { from, to } = periodFromQuery(ctx.query);
    ctx.json(200, { from, to, rows: speciesSummary(db, from, to) });
  });

  // ---------- Settlements (profit distribution) ----------

  r.get('/api/settlements/preview', {}, (ctx) => {
    const { from, to } = parsePeriod(ctx.query.get('from'), ctx.query.get('to'));
    ctx.json(200, presentSettlement(buildSettlement(db, from, to)));
  });

  r.get('/api/settlements', {}, (ctx) => ctx.json(200, listSettlements(db)));

  r.get('/api/settlements/:id', {}, (ctx) => {
    const s = getSettlement(db, toId(ctx.params.id));
    if (!s) throw new HttpError(404, 'Settlement not found');
    ctx.json(200, s);
  });

  r.get('/api/settlements/:id/statement.csv', {}, (ctx) => {
    const s = getSettlement(db, toId(ctx.params.id));
    if (!s) throw new HttpError(404, 'Settlement not found');
    const rows = s.lines.map((l) => ({
      period_from: s.period.from,
      period_to: s.period.to,
      kind: l.kind,
      name: l.name,
      pool_share_pct: l.pool_share_pct,
      amount: l.amount,
    }));
    const columns = ['period_from', 'period_to', 'kind', 'name', 'pool_share_pct', 'amount'];
    send(ctx, 200, 'text/csv; charset=utf-8', toCsv(rows, columns), `settlement-${s.id}.csv`);
  });

  r.post('/api/settlements', { roles: ADMIN_ROLES }, async (ctx) => {
    const body = await ctx.readJson();
    const { from, to } = parsePeriod(body.from, body.to);
    const note = body.note ? String(body.note).slice(0, 500) : null;
    const id = saveSettlement(db, ctx.user, from, to, note);
    ctx.json(201, getSettlement(db, id));
  });
}

/** Sends a body with download or inline headers. Handlers use this instead of ctx.json for files. */
function send(ctx, status, contentType, body, filename, disposition = 'attachment') {
  ctx.res.writeHead(status, {
    'Content-Type': contentType,
    'Content-Length': Buffer.byteLength(body),
    'Content-Disposition': `${disposition}; filename="${filename}"`,
    'Cache-Control': 'private, no-store',
    'X-Content-Type-Options': 'nosniff',
  });
  ctx.res.end(body);
}

/** Detects JPEG, PNG, WEBP or PDF by magic bytes. The declared Content-Type is ignored. */
export function sniffFileType(buf) {
  if (buf.length < 12) return null;
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return { ext: 'jpg', mime: 'image/jpeg' };
  if (buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) {
    return { ext: 'png', mime: 'image/png' };
  }
  if (buf.subarray(0, 4).toString('latin1') === 'RIFF' && buf.subarray(8, 12).toString('latin1') === 'WEBP') {
    return { ext: 'webp', mime: 'image/webp' };
  }
  if (buf.subarray(0, 4).toString('latin1') === '%PDF') return { ext: 'pdf', mime: 'application/pdf' };
  return null;
}
