/**
 * Creates a demo database with an owner login, partners (50/25/25 capital), crew, a boat,
 * a few trips, catches and expenses, so you can try every screen.
 *
 *   npm run seed                     -> writes to ./data (refuses if data already exists)
 *   DATA_DIR=/tmp/demo npm run seed  -> writes elsewhere
 */
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { hashPassword } from '../src/auth.js';
import { openDatabase } from '../src/db.js';
import { RESOURCES } from '../src/resources.js';
import { saveRecord } from '../src/crud.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const dataDir = process.env.DATA_DIR ?? path.join(root, 'data');
const db = openDatabase(path.join(dataDir, 'fishtrack.db'));

if (db.prepare('SELECT COUNT(*) AS n FROM users').get().n > 0) {
  console.error('The database already has users. Delete the data folder first if you want a fresh demo.');
  process.exit(1);
}

const PASSWORD = 'demo-password-123';
const ownerId = Number(
  db
    .prepare("INSERT INTO users (name, email, password_hash, role) VALUES ('Demo Owner', 'owner@example.com', ?, 'admin')")
    .run(await hashPassword(PASSWORD)).lastInsertRowid,
);
const admin = { id: ownerId };

const save = (resource, body, id) => saveRecord({ db, def: RESOURCES[resource], user: admin, body, id });

save('partners', { name: 'Owner (you)', capital: 500000, phone: '' });
save('partners', { name: 'Partner — mother', capital: 250000 });
save('partners', { name: 'Partner — second investor', capital: 250000 });

const captain = save('employees', { name: 'Captain Ravi', role_title: 'captain', daily_wage: 1200, share_units: 2 });
const f1 = save('employees', { name: 'Fisherman Suresh', role_title: 'fisherman', daily_wage: 800, share_units: 1 });
const f2 = save('employees', { name: 'Fisherman Mohan', role_title: 'fisherman', daily_wage: 800, share_units: 1 });
const crew = [captain, f1, f2];

const boat = save('boats', { name: 'Sea Pearl', registration_no: 'KA-01-MM-1234', engine_hp: 120, capacity: 1500 });
const buyer = save('buyers', { name: 'Malpe Fish Market', phone: '' });
save('equipment', { name: 'Insulated cold box 500 L', kind: 'cold_box', boat_id: boat, cost: 18000, purchase_date: '2026-01-15', status: 'active' });

const trips = [
  { dep: '2026-03-02T05:30', ret: '2026-03-04T17:00', ground: 'Off Malpe', catches: [['Seer fish', 42.5, 650], ['Mackerel', 88, 240], ['Pomfret', 9.2, 900]], costs: [['fuel_diesel', '2026-03-02', 9800, 'Diesel 320 L', 320, 'litre'], ['ice', '2026-03-02', 1600, 'Ice blocks', 80, 'kg'], ['food_crew', '2026-03-02', 1100, 'Crew rations', null, null]] },
  { dep: '2026-03-12T05:00', ret: '2026-03-14T16:30', ground: 'Karwar line', catches: [['Tuna', 61, 520], ['Sardine', 130, 180]], costs: [['fuel_diesel', '2026-03-12', 11200, 'Diesel 365 L', 365, 'litre'], ['maintenance_repair', '2026-03-13', 2400, 'Winch repair', null, null]] },
  { dep: '2026-04-06T05:00', ret: '2026-04-08T18:00', ground: 'Off Malpe', catches: [['Seer fish', 35, 700], ['Prawns', 14, 1100]], costs: [['fuel_diesel', '2026-04-06', 9400, 'Diesel 310 L', 310, 'litre'], ['ice', '2026-04-06', 1500, 'Ice blocks', 75, 'kg']] },
];

for (const t of trips) {
  const tripId = save('trips', {
    boat_id: boat,
    departed_at: t.dep,
    returned_at: t.ret,
    fishing_ground: t.ground,
    status: 'returned',
    crew,
    notes: '',
  });
  for (const [species, kgs, price] of t.catches) {
    save('catches', { trip_id: tripId, species, weight: kgs, price_per_kg: price, buyer_id: buyer });
  }
  for (const [category, date, amount, description, quantity, unit] of t.costs) {
    save('expenses', { expense_date: date, category, amount, description, quantity, unit, trip_id: tripId, vendor: '' });
  }
}

save('expenses', { expense_date: '2026-03-01', category: 'insurance', amount: 6000, description: 'Boat insurance (annual)', vendor: 'Marine insurer' });
save('expenses', { expense_date: '2026-04-02', category: 'license_permits', amount: 2500, description: 'Fishing licence renewal', vendor: 'Fisheries office' });

db.close();
console.log('Demo data created.');
console.log(`Sign in with owner@example.com / ${PASSWORD}`);
console.log('Change this password after your first sign-in (Account page).');
