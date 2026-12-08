import { catchAmountCents } from './finance.js';
import { HttpError } from './http.js';

/**
 * Declarative description of every master and transaction entity.
 * The generic CRUD engine (crud.js) and the web UI both read these definitions.
 *
 * Field types:
 *   text | textarea | int | num | money (major units in API, cents in DB)
 *   kg (kilograms in API, grams in DB) | date | datetime | bool | enum | ref
 */

const defaultCol = (key, type) => {
  if (type === 'money') return `${key}_cents`;
  if (type === 'kg') return `${key}_g`;
  return key;
};

const f = (key, label, type, extra = {}) => ({
  key,
  label,
  type,
  col: defaultCol(key, type),
  ...extra,
});

const opts = (map) => Object.entries(map).map(([value, label]) => ({ value, label }));
const bad = (message) => new HttpError(400, message);

export const EXPENSE_CATEGORIES = {
  fuel_diesel: 'Diesel / fuel',
  ice: 'Ice',
  cold_storage: 'Cold box & cold storage',
  food_crew: 'Food for crew',
  crew_wages: 'Crew wages & advances',
  bait: 'Bait & hooks',
  engine_oil: 'Engine oil & lubricants',
  maintenance_repair: 'Repairs & maintenance',
  spares: 'Spare parts',
  license_permits: 'Licences & permits',
  port_fees: 'Port & landing fees',
  insurance: 'Insurance',
  transport: 'Transport & logistics',
  other: 'Other',
};

export const EQUIPMENT_KINDS = {
  cold_box: 'Cold box',
  ice_machine: 'Ice machine',
  engine: 'Engine',
  generator: 'Generator',
  net: 'Fishing net',
  gps_sonar: 'GPS / fish finder',
  winch: 'Winch',
  other: 'Other',
};

export const EMPLOYEE_ROLES = {
  captain: 'Captain',
  engineer: 'Engineer',
  fisherman: 'Fisherman',
  cook: 'Cook',
  helper: 'Helper',
  other: 'Other',
};

export const TRIP_STATUSES = {
  planned: 'Planned',
  at_sea: 'At sea',
  returned: 'Returned',
  cancelled: 'Cancelled',
};

export const EQUIPMENT_STATUSES = {
  active: 'In service',
  repair: 'Under repair',
  retired: 'Retired',
};

export const USER_ROLES = {
  admin: 'Admin (full access)',
  manager: 'Manager (enters data)',
  viewer: 'Viewer (read only)',
};

export const WRITE_ROLES = ['admin', 'manager'];
export const ADMIN_ROLES = ['admin'];

export const RESOURCES = {
  boats: {
    label: 'Boats',
    singular: 'Boat',
    table: 'boats',
    alias: 'b',
    select: 'SELECT b.* FROM boats b',
    order: 'b.name',
    filters: { active: { sql: 'b.active = ?' } },
    columns: ['name', 'registration_no', 'engine_hp', 'capacity', 'active'],
    fields: [
      f('name', 'Boat name', 'text', { required: true, max: 120 }),
      f('registration_no', 'Registration no.', 'text', { max: 60 }),
      f('engine_hp', 'Engine power (HP)', 'int', { min: 0 }),
      f('capacity', 'Hold capacity (kg)', 'kg'),
      f('notes', 'Notes', 'textarea'),
      f('active', 'Active', 'bool'),
    ],
  },

  partners: {
    label: 'Partners',
    singular: 'Partner',
    table: 'partners',
    alias: 'p',
    select: 'SELECT p.* FROM partners p',
    order: 'p.name',
    filters: { active: { sql: 'p.active = ?' } },
    columns: ['name', 'phone', 'capital', 'share_pct', 'active'],
    afterList(rows, items) {
      const active = rows.filter((r) => r.active === 1);
      const total = active.reduce((s, r) => s + r.capital_cents, 0);
      rows.forEach((r, i) => {
        items[i].share_pct =
          total > 0 && r.active === 1 ? Math.round((r.capital_cents / total) * 10000) / 100 : null;
      });
    },
    fields: [
      f('name', 'Partner name', 'text', { required: true, max: 120 }),
      f('phone', 'Phone', 'text', { max: 30 }),
      f('capital', 'Capital contributed', 'money', {
        help: 'Shares are calculated from the capital amounts. Put in the real amounts and the percentages follow.',
      }),
      f('notes', 'Notes', 'textarea'),
      f('active', 'Active', 'bool'),
    ],
  },

  employees: {
    label: 'Crew & employees',
    singular: 'Employee',
    table: 'employees',
    alias: 'e',
    select: 'SELECT e.* FROM employees e',
    order: 'e.name',
    filters: { active: { sql: 'e.active = ?' } },
    columns: ['name', 'role_title', 'phone', 'daily_wage', 'share_units', 'active'],
    fields: [
      f('name', 'Name', 'text', { required: true, max: 120 }),
      f('role_title', 'Role', 'enum', { options: opts(EMPLOYEE_ROLES), required: true }),
      f('phone', 'Phone', 'text', { max: 30 }),
      f('daily_wage', 'Daily wage', 'money'),
      f('share_units', 'Profit-share units', 'int', {
        min: 0,
        help: 'Relative weight in the employee profit pool. Captain 2, crew 1, 0 = no share.',
      }),
      f('active', 'Active', 'bool'),
    ],
  },

  buyers: {
    label: 'Buyers',
    singular: 'Buyer',
    table: 'buyers',
    alias: 'bu',
    select: 'SELECT bu.* FROM buyers bu',
    order: 'bu.name',
    filters: {},
    columns: ['name', 'phone', 'address'],
    fields: [
      f('name', 'Buyer / market name', 'text', { required: true, max: 120 }),
      f('phone', 'Phone', 'text', { max: 30 }),
      f('address', 'Address', 'textarea', { max: 500 }),
      f('notes', 'Notes', 'textarea'),
    ],
  },

  equipment: {
    label: 'Equipment & cold boxes',
    singular: 'Equipment',
    table: 'equipment',
    alias: 'eq',
    select: `SELECT eq.*, b.name AS boat_name FROM equipment eq LEFT JOIN boats b ON b.id = eq.boat_id`,
    order: 'eq.name',
    filters: { boat_id: { sql: 'eq.boat_id = ?' }, status: { sql: 'eq.status = ?' } },
    columns: ['name', 'kind', 'boat_name', 'purchase_date', 'cost', 'status'],
    fields: [
      f('name', 'Name / description', 'text', { required: true, max: 120 }),
      f('kind', 'Type', 'enum', { options: opts(EQUIPMENT_KINDS), required: true }),
      f('boat_id', 'Boat', 'ref', { ref: 'boats' }),
      f('purchase_date', 'Purchase date', 'date'),
      f('cost', 'Cost', 'money'),
      f('status', 'Status', 'enum', { options: opts(EQUIPMENT_STATUSES), required: true }),
      f('notes', 'Notes', 'textarea'),
    ],
    extra: (row, out) => {
      out.boat_name = row.boat_name ?? null;
    },
  },

  trips: {
    label: 'Trips',
    singular: 'Trip',
    table: 'trips',
    alias: 't',
    crew: true,
    select: `SELECT t.*, b.name AS boat_name,
        (SELECT COALESCE(SUM(c.weight_g), 0) FROM catches c WHERE c.trip_id = t.id) AS catch_g,
        (SELECT COALESCE(SUM(c.amount_cents), 0) FROM catches c WHERE c.trip_id = t.id) AS revenue_cents,
        (SELECT COALESCE(SUM(x.amount_cents), 0) FROM expenses x WHERE x.trip_id = t.id) AS expense_cents
      FROM trips t JOIN boats b ON b.id = t.boat_id`,
    order: 't.departed_at DESC, t.id DESC',
    filters: {
      boat_id: { sql: 't.boat_id = ?' },
      status: { sql: 't.status = ?' },
      from: { sql: 't.departed_at >= ?', map: (v) => `${v}T00:00` },
      to: { sql: 't.departed_at <= ?', map: (v) => `${v}T23:59` },
    },
    columns: ['departed_at', 'boat_name', 'fishing_ground', 'status'],
    fields: [
      f('boat_id', 'Boat', 'ref', { ref: 'boats', required: true }),
      f('departed_at', 'Departure', 'datetime', { required: true }),
      f('returned_at', 'Return', 'datetime'),
      f('fishing_ground', 'Fishing ground', 'text', { max: 120 }),
      f('status', 'Status', 'enum', { options: opts(TRIP_STATUSES), required: true }),
      f('notes', 'Notes', 'textarea'),
    ],
    derive(db, m) {
      if (m.returned_at && m.departed_at && m.returned_at < m.departed_at) {
        throw bad('The return time cannot be before the departure time');
      }
      if (m.status === 'returned' && !m.returned_at) {
        throw bad('Enter the return date and time for a returned trip');
      }
      return {};
    },
    detail(db, row, out) {
      out.crew = db
        .prepare(
          `SELECT e.id, e.name, e.role_title FROM trip_crew tc
           JOIN employees e ON e.id = tc.employee_id WHERE tc.trip_id = ? ORDER BY e.name`,
        )
        .all(row.id);
    },
    extra: (row, out) => {
      out.boat_name = row.boat_name;
      out.catch_kg = row.catch_g / 1000;
      out.revenue = row.revenue_cents / 100;
      out.expenses = row.expense_cents / 100;
      out.profit = (row.revenue_cents - row.expense_cents) / 100;
    },
  },

  catches: {
    label: 'Catches',
    singular: 'Catch',
    table: 'catches',
    alias: 'c',
    select: `SELECT c.*, bu.name AS buyer_name, b.name AS boat_name, t.departed_at AS trip_departed
      FROM catches c
      JOIN trips t ON t.id = c.trip_id
      JOIN boats b ON b.id = t.boat_id
      LEFT JOIN buyers bu ON bu.id = c.buyer_id`,
    order: 't.departed_at DESC, c.id DESC',
    filters: {
      trip_id: { sql: 'c.trip_id = ?' },
      species: { sql: 'c.species LIKE ?', map: (v) => `%${v}%` },
      buyer_id: { sql: 'c.buyer_id = ?' },
      from: { sql: 't.departed_at >= ?', map: (v) => `${v}T00:00` },
      to: { sql: 't.departed_at <= ?', map: (v) => `${v}T23:59` },
    },
    columns: ['species', 'grade', 'weight', 'price_per_kg', 'amount', 'buyer_name'],
    fields: [
      f('trip_id', 'Trip', 'ref', { ref: 'trips', required: true }),
      f('species', 'Fish species', 'text', { required: true, max: 80 }),
      f('grade', 'Grade / size', 'text', { max: 40 }),
      f('weight', 'Weight (kg)', 'kg', { required: true, positive: true }),
      f('price_per_kg', 'Price per kg', 'money', {
        help: 'Leave empty if not sold yet. Amount = weight x price per kg.',
      }),
      f('buyer_id', 'Buyer', 'ref', { ref: 'buyers' }),
      f('notes', 'Notes', 'textarea'),
    ],
    derive(db, m) {
      if (!(m.weight_g > 0)) throw bad('Weight must be greater than 0');
      return { amount_cents: catchAmountCents(m.weight_g, m.price_per_kg_cents ?? 0) };
    },
    extra: (row, out) => {
      out.amount = row.amount_cents / 100;
      out.weight_kg = row.weight_g / 1000;
      out.buyer_name = row.buyer_name ?? null;
      out.boat_name = row.boat_name;
    },
  },

  expenses: {
    label: 'Expenses',
    singular: 'Expense',
    table: 'expenses',
    alias: 'x',
    select: `SELECT x.*, b.name AS boat_name FROM expenses x LEFT JOIN boats b ON b.id = x.boat_id`,
    order: 'x.expense_date DESC, x.id DESC',
    filters: {
      from: { sql: 'x.expense_date >= ?' },
      to: { sql: 'x.expense_date <= ?' },
      category: { sql: 'x.category = ?' },
      boat_id: { sql: 'x.boat_id = ?' },
      trip_id: { sql: 'x.trip_id = ?' },
    },
    columns: ['expense_date', 'category', 'vendor', 'description', 'amount', 'boat_name'],
    fields: [
      f('expense_date', 'Date', 'date', { required: true }),
      f('category', 'Category', 'enum', { options: opts(EXPENSE_CATEGORIES), required: true }),
      f('vendor', 'Vendor / shop', 'text', { max: 120 }),
      f('description', 'Description', 'text', { max: 200 }),
      f('quantity', 'Quantity', 'num', { min: 0 }),
      f('unit', 'Unit', 'text', { max: 20, help: 'e.g. litre, kg, bag, pcs' }),
      f('amount', 'Amount', 'money', { required: true }),
      f('boat_id', 'Boat (optional)', 'ref', { ref: 'boats' }),
      f('trip_id', 'Trip (optional)', 'ref', { ref: 'trips' }),
      f('receipt_id', 'Receipt', 'ref', { ref: 'receipts' }),
      f('notes', 'Notes', 'textarea'),
    ],
    derive(db, m) {
      // An expense booked against a trip always belongs to that trip's boat, so boat reports stay correct.
      if (!m.trip_id) return {};
      const trip = db.prepare('SELECT boat_id FROM trips WHERE id = ?').get(m.trip_id);
      if (!trip) throw bad('The selected trip does not exist');
      return { boat_id: trip.boat_id };
    },
    extra: (row, out) => {
      out.amount = row.amount_cents / 100;
      out.boat_name = row.boat_name ?? null;
    },
  },
};

/** Read-only export list for the CSV download endpoints (all masters and transactions). */
export const EXPORTABLE = Object.keys(RESOURCES);

export function resourceMeta() {
  const out = {};
  for (const [name, def] of Object.entries(RESOURCES)) {
    out[name] = {
      label: def.label,
      singular: def.singular,
      crew: Boolean(def.crew),
      columns: def.columns ?? null,
      fields: def.fields.map(({ key, label, type, required, options, ref, help, min, max }) => ({
        key,
        label,
        type,
        required: Boolean(required),
        options,
        ref,
        help,
        min,
        max,
      })),
    };
  }
  return out;
}
