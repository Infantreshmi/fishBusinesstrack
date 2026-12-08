import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createApp } from '../src/app.js';
import { openDatabase } from '../src/db.js';
import { hashPassword } from '../src/auth.js';

const here = path.dirname(fileURLToPath(import.meta.url));
let server;
let base;
let db;
let tmp;
let admin;
let viewer;

async function call(method, url, { body, cookie, raw, rawType, filename, csrf = true } = {}) {
  const headers = {};
  if (cookie) headers.Cookie = cookie;
  if (csrf) headers['X-Requested-With'] = 'tests';
  let payload;
  if (raw !== undefined) {
    payload = raw;
    headers['Content-Type'] = rawType ?? 'application/octet-stream';
    if (filename) headers['X-Filename'] = encodeURIComponent(filename);
  } else if (body !== undefined) {
    headers['Content-Type'] = 'application/json';
    payload = JSON.stringify(body);
  }
  const res = await fetch(base + url, { method, headers, body: payload });
  const buf = Buffer.from(await res.arrayBuffer());
  let json = null;
  try {
    json = JSON.parse(buf.toString('utf8'));
  } catch {
    json = null;
  }
  return { status: res.status, json, buf, text: buf.toString('utf8'), headers: res.headers };
}

const sessionOf = (res) => {
  const raw = res.headers.get('set-cookie') ?? '';
  return raw.split(';')[0];
};

before(async () => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'fishtrack-test-'));
  db = openDatabase(':memory:');
  server = http.createServer(
    createApp({
      db,
      uploadsDir: path.join(tmp, 'uploads'),
      publicDir: path.resolve(here, '..', 'public'),
    }),
  );
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  base = `http://127.0.0.1:${server.address().port}`;
});

after(() => {
  server.close();
  db.close();
  fs.rmSync(tmp, { recursive: true, force: true });
});

test('fresh install asks for setup and blocks anonymous access', async () => {
  const status = await call('GET', '/api/auth/status');
  assert.equal(status.json.setup_required, true);

  const boats = await call('GET', '/api/boats');
  assert.equal(boats.status, 401);
});

test('mutating requests without the CSRF header are refused', async () => {
  const res = await call('POST', '/api/auth/setup', {
    csrf: false,
    body: { name: 'Owner', email: 'owner@example.com', password: 'longenough1' },
  });
  assert.equal(res.status, 403);
});

test('setup creates the first admin and signs them in', async () => {
  const res = await call('POST', '/api/auth/setup', {
    body: { name: 'Owner', email: 'Owner@Example.com', password: 'longenough1' },
  });
  assert.equal(res.status, 201);
  assert.equal(res.json.role, 'admin');
  assert.equal(res.json.email, 'owner@example.com');
  admin = sessionOf(res);
  assert.ok(admin.startsWith('ft_session='));

  const again = await call('POST', '/api/auth/setup', {
    body: { name: 'Eve', email: 'eve@example.com', password: 'longenough1' },
  });
  assert.equal(again.status, 409);
});

test('wrong password is rejected, correct password signs in', async () => {
  const bad = await call('POST', '/api/auth/login', {
    body: { email: 'owner@example.com', password: 'wrong-password' },
  });
  assert.equal(bad.status, 401);

  const ok = await call('POST', '/api/auth/login', {
    body: { email: 'owner@example.com', password: 'longenough1' },
  });
  assert.equal(ok.status, 200);
  admin = sessionOf(ok);
});

test('settings are readable and can be changed by admin only', async () => {
  const s = await call('GET', '/api/settings', { cookie: admin });
  assert.equal(s.status, 200);
  assert.equal(s.json.currency_code, 'INR');
  assert.deepEqual(s.json.distribution, { reserve_pct: 10, owners_pct: 65, employees_pct: 25 });

  const bad = await call('PUT', '/api/settings', {
    cookie: admin,
    body: { distribution: { reserve_pct: 20, owners_pct: 65, employees_pct: 25 } },
  });
  assert.equal(bad.status, 400);
  assert.match(bad.json.error, /add up to 100/);

  const ok = await call('PUT', '/api/settings', {
    cookie: admin,
    body: { distribution: { reserve_pct: 10, owners_pct: 65, employees_pct: 25 }, currency_code: 'inr' },
  });
  assert.equal(ok.status, 200);
  assert.equal(ok.json.currency_code, 'INR');
});

test('master data: partners, crew, boat', async () => {
  const partners = [
    ['Owner (you)', 50000],
    ['Mother', 25000],
    ['Second partner', 25000],
  ];
  for (const [name, capital] of partners) {
    const res = await call('POST', '/api/partners', { cookie: admin, body: { name, capital } });
    assert.equal(res.status, 201);
  }
  const list = await call('GET', '/api/partners', { cookie: admin });
  const shares = Object.fromEntries(list.json.map((p) => [p.name, p.share_pct]));
  assert.equal(shares['Owner (you)'], 50);
  assert.equal(shares['Mother'], 25);
  assert.equal(shares['Second partner'], 25);

  const crew = [
    ['Captain', 'captain', 2],
    ['Fisherman A', 'fisherman', 1],
    ['Fisherman B', 'fisherman', 1],
  ];
  for (const [name, role_title, share_units] of crew) {
    const res = await call('POST', '/api/employees', {
      cookie: admin,
      body: { name, role_title, share_units, daily_wage: 800 },
    });
    assert.equal(res.status, 201);
  }

  const boat = await call('POST', '/api/boats', {
    cookie: admin,
    body: { name: 'Sea Pearl', registration_no: 'KA-01-MM-1234', engine_hp: 120, capacity: 1500 },
  });
  assert.equal(boat.status, 201);
  assert.equal(boat.json.capacity, 1500);
});

test('rejects invalid input with a helpful message', async () => {
  const res = await call('POST', '/api/expenses', {
    cookie: admin,
    body: { expense_date: '2026-02-30', category: 'ice', amount: 100 },
  });
  assert.equal(res.status, 400);
  assert.match(res.json.error, /valid date/);

  const neg = await call('POST', '/api/expenses', {
    cookie: admin,
    body: { expense_date: '2026-03-10', category: 'ice', amount: -5 },
  });
  assert.equal(neg.status, 400);
});

let tripId;
test('trip with crew, catches and expenses computes profit', async () => {
  const boats = await call('GET', '/api/boats', { cookie: admin });
  const boatId = boats.json[0].id;
  const employees = (await call('GET', '/api/employees', { cookie: admin })).json;
  const crew = employees.map((e) => e.id);

  const trip = await call('POST', '/api/trips', {
    cookie: admin,
    body: {
      boat_id: boatId,
      departed_at: '2026-03-08T05:30',
      returned_at: '2026-03-10T16:00',
      fishing_ground: 'Off Malpe',
      status: 'returned',
      crew,
    },
  });
  assert.equal(trip.status, 201);
  tripId = trip.json.id;
  assert.equal(trip.json.crew.length, 3);

  const c1 = await call('POST', '/api/catches', {
    cookie: admin,
    body: { trip_id: tripId, species: 'Seer fish', weight: 12.5, price_per_kg: 450 },
  });
  assert.equal(c1.status, 201);
  assert.equal(c1.json.amount, 5625);

  const c2 = await call('POST', '/api/catches', {
    cookie: admin,
    body: { trip_id: tripId, species: 'Mackerel', weight: 8, price_per_kg: 300 },
  });
  assert.equal(c2.json.amount, 2400);

  for (const body of [
    { expense_date: '2026-03-08', category: 'fuel_diesel', amount: 3000, trip_id: tripId, quantity: 300, unit: 'litre' },
    { expense_date: '2026-03-08', category: 'ice', amount: 500, trip_id: tripId, quantity: 40, unit: 'kg' },
  ]) {
    const res = await call('POST', '/api/expenses', { cookie: admin, body });
    assert.equal(res.status, 201);
  }

  const detail = await call('GET', `/api/trips/${tripId}`, { cookie: admin });
  assert.equal(detail.json.catch_kg, 20.5);
  assert.equal(detail.json.revenue, 8025);
  assert.equal(detail.json.expenses, 3500);
  assert.equal(detail.json.profit, 4525);
});

test('a returned trip must have a return time', async () => {
  const boatId = (await call('GET', '/api/boats', { cookie: admin })).json[0].id;
  const res = await call('POST', '/api/trips', {
    cookie: admin,
    body: { boat_id: boatId, departed_at: '2026-03-12T05:00', status: 'returned' },
  });
  assert.equal(res.status, 400);
  assert.match(res.json.error, /return/);
});

test('settlement preview matches the agreed split', async () => {
  const res = await call('GET', '/api/settlements/preview?from=2026-03-01&to=2026-03-31', { cookie: admin });
  assert.equal(res.status, 200);
  const s = res.json;
  assert.equal(s.revenue, 8025);
  assert.equal(s.expenses, 3500);
  assert.equal(s.net_profit, 4525);
  assert.equal(s.reserve, 452.5);
  assert.equal(s.owners_pool, 2941.25);
  assert.equal(s.employees_pool, 1131.25);

  const total = s.lines.reduce((a, l) => a + l.amount, 0);
  assert.ok(Math.abs(total - (s.owners_pool + s.employees_pool)) < 0.005);

  const owner = s.lines.find((l) => l.name === 'Owner (you)');
  const captain = s.lines.find((l) => l.name === 'Captain');
  assert.equal(owner.pool_share_pct, 50);
  assert.equal(captain.pool_share_pct, 50);
});

test('saving a settlement freezes it and blocks overlapping periods', async () => {
  const saved = await call('POST', '/api/settlements', {
    cookie: admin,
    body: { from: '2026-03-01', to: '2026-03-31', note: 'March' },
  });
  assert.equal(saved.status, 201);
  assert.equal(saved.json.distributable, 4525);
  assert.equal(saved.json.lines.length, 6);

  const overlap = await call('POST', '/api/settlements', {
    cookie: admin,
    body: { from: '2026-03-15', to: '2026-04-10' },
  });
  assert.equal(overlap.status, 409);

  const csv = await call('GET', `/api/settlements/${saved.json.id}/statement.csv`, { cookie: admin });
  assert.match(csv.text, /Owner \(you\)/);
});

test('loss periods carry forward into the next settlement', async () => {
  // April: an expense with no catches, so a loss.
  await call('POST', '/api/expenses', {
    cookie: admin,
    body: { expense_date: '2026-04-05', category: 'insurance', amount: 10000 },
  });
  const april = await call('POST', '/api/settlements', {
    cookie: admin,
    body: { from: '2026-04-01', to: '2026-04-30' },
  });
  assert.equal(april.json.carry_out, -10000);
  assert.equal(april.json.distributable, 0);

  // May has no activity, so the carried loss of 10,000 is still outstanding and nothing is shared.
  const may = await call('GET', '/api/settlements/preview?from=2026-05-01&to=2026-05-31', { cookie: admin });
  assert.equal(may.json.carry_in, -10000);
  assert.equal(may.json.distributable, 0);
});

test('viewers can read but not change data', async () => {
  const hash = await hashPassword('viewerpass1');
  db.prepare("INSERT INTO users (name, email, password_hash, role) VALUES ('Viewer', 'viewer@example.com', ?, 'viewer')").run(hash);
  const login = await call('POST', '/api/auth/login', {
    body: { email: 'viewer@example.com', password: 'viewerpass1' },
  });
  viewer = sessionOf(login);

  const read = await call('GET', '/api/trips', { cookie: viewer });
  assert.equal(read.status, 200);

  const write = await call('POST', '/api/boats', { cookie: viewer, body: { name: 'Hack' } });
  assert.equal(write.status, 403);

  const users = await call('GET', '/api/users', { cookie: viewer });
  assert.equal(users.status, 403);

  const settle = await call('POST', '/api/settlements', {
    cookie: viewer,
    body: { from: '2026-06-01', to: '2026-06-30' },
  });
  assert.equal(settle.status, 403);
});

test('bill upload accepts real image types only and returns the bytes unchanged', async () => {
  const jpeg = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(64, 7)]);
  const up = await call('POST', '/api/receipts', {
    cookie: admin,
    raw: jpeg,
    rawType: 'image/jpeg',
    filename: 'diesel bill.jpg',
  });
  assert.equal(up.status, 201);
  assert.equal(up.json.mime, 'image/jpeg');

  const file = await call('GET', up.json.url, { cookie: admin });
  assert.equal(file.status, 200);
  assert.ok(file.buf.equals(jpeg));

  const notImage = await call('POST', '/api/receipts', {
    cookie: admin,
    raw: Buffer.from('<script>alert(1)</script> not an image at all'),
    rawType: 'image/jpeg',
  });
  assert.equal(notImage.status, 415);
});

test('dashboard and boat report reflect the month', async () => {
  const dash = await call('GET', '/api/dashboard?month=2026-03', { cookie: admin });
  assert.equal(dash.json.revenue, 8025);
  assert.equal(dash.json.profit, 4525);
  assert.equal(dash.json.catch_kg, 20.5);
  assert.equal(dash.json.by_species.length, 2);

  const boats = await call('GET', '/api/reports/boats?from=2026-03-01&to=2026-03-31', { cookie: admin });
  assert.equal(boats.json.rows[0].profit, 4525);
});

test('CSV export neutralises spreadsheet formulas', async () => {
  await call('POST', '/api/buyers', { cookie: admin, body: { name: '=HYPERLINK("http://x")' } });
  const csv = await call('GET', '/api/export/buyers', { cookie: admin });
  assert.equal(csv.status, 200);
  assert.match(csv.text, /'=HYPERLINK/);
});

test('deleting a boat that has trips is refused, not silently broken', async () => {
  const boatId = (await call('GET', '/api/boats', { cookie: admin })).json[0].id;
  const res = await call('DELETE', `/api/boats/${boatId}`, { cookie: admin });
  assert.equal(res.status, 409);
});

test('logout ends the session', async () => {
  await call('POST', '/api/auth/logout', { cookie: admin });
  const after = await call('GET', '/api/auth/status', { cookie: admin });
  assert.equal(after.json.user, null);
});
