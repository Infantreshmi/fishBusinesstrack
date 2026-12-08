import { HttpError } from './http.js';
import { audit, DEFAULT_RULES, getSetting, tx } from './db.js';
import { computeSettlement, validateRules } from './finance.js';

const DATE = /^\d{4}-\d{2}-\d{2}$/;

export function parsePeriod(from, to) {
  if (!DATE.test(from || '') || !DATE.test(to || '')) {
    throw new HttpError(400, 'Enter the period as from and to dates (YYYY-MM-DD)');
  }
  if (from > to) throw new HttpError(400, 'The start date must be on or before the end date');
  return { from, to };
}

export function getDistributionRules(db) {
  return { ...DEFAULT_RULES, ...(getSetting(db, 'distribution') ?? {}) };
}

/**
 * Builds the settlement figures for a period without saving anything.
 *  - Revenue: catches on trips with status 'returned' and a return date inside the period.
 *  - Expenses: expenses dated inside the period (whether or not they are linked to a trip).
 *  - Employees sharing the employee pool: active crew with share units > 0 who sailed in the
 *    period. If no crew is recorded, all active employees with share units > 0 are used.
 *  - Partners sharing the owners pool: all active partners, by capital contributed.
 *  - Periods must not overlap and must start after the last settlement.
 */
export function buildSettlement(db, from, to) {
  const last = db
    .prepare('SELECT period_end, carry_out_cents FROM settlements ORDER BY period_end DESC, id DESC LIMIT 1')
    .get();
  if (last && from <= last.period_end) {
    throw new HttpError(
      409,
      `This period overlaps a saved settlement. The next period must start after ${last.period_end}.`,
    );
  }

  const revenueCents = db
    .prepare(
      `SELECT COALESCE(SUM(c.amount_cents), 0) AS s FROM catches c
       JOIN trips t ON t.id = c.trip_id
       WHERE t.status = 'returned' AND substr(t.returned_at, 1, 10) BETWEEN ? AND ?`,
    )
    .get(from, to).s;

  const expensesCents = db
    .prepare('SELECT COALESCE(SUM(amount_cents), 0) AS s FROM expenses WHERE expense_date BETWEEN ? AND ?')
    .get(from, to).s;

  let employees = db
    .prepare(
      `SELECT DISTINCT e.id, e.name, e.share_units FROM trip_crew tc
       JOIN trips t ON t.id = tc.trip_id
       JOIN employees e ON e.id = tc.employee_id
       WHERE t.status = 'returned' AND substr(t.returned_at, 1, 10) BETWEEN ? AND ?
         AND e.active = 1 AND e.share_units > 0
       ORDER BY e.name`,
    )
    .all(from, to);
  let employeesSource = 'crew on returned trips in this period';
  if (employees.length === 0) {
    employees = db
      .prepare('SELECT id, name, share_units FROM employees WHERE active = 1 AND share_units > 0 ORDER BY name')
      .all();
    employeesSource = 'all active employees (no crew recorded for this period)';
  }

  const partners = db
    .prepare('SELECT id, name, capital_cents FROM partners WHERE active = 1 ORDER BY name')
    .all();

  const rules = getDistributionRules(db);
  const carryInCents = last ? last.carry_out_cents : 0;

  const result = computeSettlement({
    revenueCents,
    expensesCents,
    carryInCents,
    rules,
    partners,
    employees,
  });

  return {
    period: { from, to },
    rules,
    employeesSource,
    partnersCount: partners.length,
    employeesCount: employees.length,
    ...result,
  };
}

/** Converts internal cents-based figures into the API shape (major units). */
export function presentSettlement(s) {
  const m = (c) => c / 100;
  return {
    period: s.period,
    rules: s.rules,
    employees_source: s.employeesSource,
    revenue: m(s.revenueCents),
    expenses: m(s.expensesCents),
    carry_in: m(s.carryInCents),
    net_profit: m(s.netCents),
    distributable: m(s.distributableCents),
    carry_out: m(s.carryOutCents),
    reserve: m(s.reserveCents),
    owners_pool: m(s.ownersPoolCents),
    employees_pool: m(s.employeesPoolCents),
    lines: s.lines.map((l) => ({
      kind: l.kind,
      ref_id: l.refId,
      name: l.name,
      pool_share_pct: l.poolSharePct,
      amount: m(l.amountCents),
    })),
  };
}

export function saveSettlement(db, user, from, to, note) {
  const period = parsePeriod(from, to);
  let rules;
  try {
    rules = validateRules(getDistributionRules(db));
  } catch (err) {
    if (err instanceof RangeError) throw new HttpError(400, err.message);
    throw err;
  }
  return tx(db, () => {
    const s = buildSettlement(db, period.from, period.to);
    const res = db
      .prepare(
        `INSERT INTO settlements (period_start, period_end, revenue_cents, expenses_cents, carry_in_cents,
           net_cents, carry_out_cents, distributable_cents, reserve_cents, owners_pool_cents,
           employees_pool_cents, rules_json, note, created_by)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        period.from,
        period.to,
        s.revenueCents,
        s.expensesCents,
        s.carryInCents,
        s.netCents,
        s.carryOutCents,
        s.distributableCents,
        s.reserveCents,
        s.ownersPoolCents,
        s.employeesPoolCents,
        JSON.stringify(rules),
        note ?? null,
        user.id,
      );
    const settlementId = Number(res.lastInsertRowid);
    const insertLine = db.prepare(
      `INSERT INTO settlement_lines (settlement_id, kind, ref_id, name, pool_share_pct, amount_cents)
       VALUES (?, ?, ?, ?, ?, ?)`,
    );
    for (const l of s.lines) {
      insertLine.run(settlementId, l.kind, l.refId, l.name, l.poolSharePct, l.amountCents);
    }
    audit(db, user.id, 'create', 'settlements', settlementId, `${period.from}..${period.to}`);
    return settlementId;
  });
}

export function listSettlements(db) {
  return db
    .prepare(
      `SELECT s.*, u.name AS created_by_name FROM settlements s
       LEFT JOIN users u ON u.id = s.created_by ORDER BY s.period_end DESC, s.id DESC`,
    )
    .all()
    .map(presentSettlementRow);
}

export function getSettlement(db, id) {
  const row = db
    .prepare(
      `SELECT s.*, u.name AS created_by_name FROM settlements s
       LEFT JOIN users u ON u.id = s.created_by WHERE s.id = ?`,
    )
    .get(id);
  if (!row) return null;
  const lines = db
    .prepare('SELECT * FROM settlement_lines WHERE settlement_id = ? ORDER BY kind, amount_cents DESC, name')
    .all(id);
  return {
    ...presentSettlementRow(row),
    lines: lines.map((l) => ({
      kind: l.kind,
      ref_id: l.ref_id,
      name: l.name,
      pool_share_pct: l.pool_share_pct,
      amount: l.amount_cents / 100,
    })),
  };
}

function presentSettlementRow(r) {
  const m = (c) => c / 100;
  return {
    id: r.id,
    period: { from: r.period_start, to: r.period_end },
    revenue: m(r.revenue_cents),
    expenses: m(r.expenses_cents),
    carry_in: m(r.carry_in_cents),
    net_profit: m(r.net_cents),
    carry_out: m(r.carry_out_cents),
    distributable: m(r.distributable_cents),
    reserve: m(r.reserve_cents),
    owners_pool: m(r.owners_pool_cents),
    employees_pool: m(r.employees_pool_cents),
    rules: JSON.parse(r.rules_json),
    note: r.note,
    created_at: r.created_at,
    created_by_name: r.created_by_name ?? null,
  };
}

function monthRange(month) {
  const m = /^(\d{4})-(\d{2})$/.exec(month || '');
  const now = new Date();
  const y = m ? Number(m[1]) : now.getFullYear();
  const mo = m ? Number(m[2]) : now.getMonth() + 1;
  if (mo < 1 || mo > 12) throw new HttpError(400, 'Month must be in the form YYYY-MM');
  const pad = (n) => String(n).padStart(2, '0');
  const last = new Date(Date.UTC(y, mo, 0)).getUTCDate();
  return {
    month: `${y}-${pad(mo)}`,
    from: `${y}-${pad(mo)}-01`,
    to: `${y}-${pad(mo)}-${pad(last)}`,
  };
}

/** Dashboard figures for one month plus a six month trend. */
export function dashboard(db, monthParam) {
  const r = monthRange(monthParam);
  const one = (sql, ...p) => db.prepare(sql).get(...p);

  const revenue = one(
    `SELECT COALESCE(SUM(c.amount_cents),0) AS s, COALESCE(SUM(c.weight_g),0) AS g FROM catches c
     JOIN trips t ON t.id = c.trip_id
     WHERE t.status = 'returned' AND substr(t.returned_at,1,10) BETWEEN ? AND ?`,
    r.from,
    r.to,
  );
  const expenses = one(
    'SELECT COALESCE(SUM(amount_cents),0) AS s FROM expenses WHERE expense_date BETWEEN ? AND ?',
    r.from,
    r.to,
  ).s;

  const openTrips = db
    .prepare(
      `SELECT t.id, t.departed_at, t.status, t.fishing_ground, b.name AS boat_name
       FROM trips t JOIN boats b ON b.id = t.boat_id
       WHERE t.status IN ('planned','at_sea') ORDER BY t.departed_at`,
    )
    .all();

  const byCategory = db
    .prepare(
      `SELECT category, SUM(amount_cents) AS s FROM expenses
       WHERE expense_date BETWEEN ? AND ? GROUP BY category ORDER BY s DESC`,
    )
    .all(r.from, r.to)
    .map((x) => ({ category: x.category, amount: x.s / 100 }));

  const bySpecies = db
    .prepare(
      `SELECT c.species, SUM(c.weight_g) AS g, SUM(c.amount_cents) AS s FROM catches c
       JOIN trips t ON t.id = c.trip_id
       WHERE t.status = 'returned' AND substr(t.returned_at,1,10) BETWEEN ? AND ?
       GROUP BY c.species ORDER BY g DESC`,
    )
    .all(r.from, r.to)
    .map((x) => ({ species: x.species, kg: x.g / 1000, amount: x.s / 100 }));

  const recentTrips = db
    .prepare(
      `SELECT t.id, t.departed_at, t.returned_at, t.status, b.name AS boat_name,
         (SELECT COALESCE(SUM(c.amount_cents),0) FROM catches c WHERE c.trip_id = t.id) AS revenue_cents,
         (SELECT COALESCE(SUM(x.amount_cents),0) FROM expenses x WHERE x.trip_id = t.id) AS expense_cents
       FROM trips t JOIN boats b ON b.id = t.boat_id ORDER BY t.departed_at DESC LIMIT 6`,
    )
    .all()
    .map((t) => ({
      id: t.id,
      departed_at: t.departed_at,
      returned_at: t.returned_at,
      status: t.status,
      boat_name: t.boat_name,
      revenue: t.revenue_cents / 100,
      expenses: t.expense_cents / 100,
      profit: (t.revenue_cents - t.expense_cents) / 100,
    }));

  const unlinkedReceipts = one(
    `SELECT COUNT(*) AS n FROM receipts rc WHERE NOT EXISTS (SELECT 1 FROM expenses x WHERE x.receipt_id = rc.id)`,
  ).n;

  const trend = monthTrend(db, r.month, 6);

  return {
    month: r.month,
    from: r.from,
    to: r.to,
    revenue: revenue.s / 100,
    expenses: expenses / 100,
    profit: (revenue.s - expenses) / 100,
    catch_kg: revenue.g / 1000,
    open_trips: openTrips,
    by_category: byCategory,
    by_species: bySpecies,
    recent_trips: recentTrips,
    unlinked_receipts: unlinkedReceipts,
    trend,
  };
}

function monthTrend(db, endMonth, count) {
  const [y, m] = endMonth.split('-').map(Number);
  const months = [];
  for (let i = count - 1; i >= 0; i -= 1) {
    const d = new Date(Date.UTC(y, m - 1 - i, 1));
    months.push(`${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`);
  }
  const rev = Object.fromEntries(
    db
      .prepare(
        `SELECT substr(t.returned_at,1,7) AS m, SUM(c.amount_cents) AS s FROM catches c
         JOIN trips t ON t.id = c.trip_id WHERE t.status = 'returned' AND t.returned_at IS NOT NULL
         GROUP BY m`,
      )
      .all()
      .map((x) => [x.m, x.s]),
  );
  const exp = Object.fromEntries(
    db
      .prepare('SELECT substr(expense_date,1,7) AS m, SUM(amount_cents) AS s FROM expenses GROUP BY m')
      .all()
      .map((x) => [x.m, x.s]),
  );
  return months.map((mo) => ({
    month: mo,
    revenue: (rev[mo] ?? 0) / 100,
    expenses: (exp[mo] ?? 0) / 100,
  }));
}

export function boatProfitability(db, from, to) {
  const rows = db
    .prepare(
      `SELECT b.id, b.name,
         (SELECT COALESCE(SUM(c.amount_cents),0) FROM catches c JOIN trips t ON t.id = c.trip_id
            WHERE t.boat_id = b.id AND t.status = 'returned' AND substr(t.returned_at,1,10) BETWEEN ? AND ?) AS revenue_cents,
         (SELECT COALESCE(SUM(c.weight_g),0) FROM catches c JOIN trips t ON t.id = c.trip_id
            WHERE t.boat_id = b.id AND t.status = 'returned' AND substr(t.returned_at,1,10) BETWEEN ? AND ?) AS catch_g,
         (SELECT COALESCE(SUM(x.amount_cents),0) FROM expenses x
            WHERE x.boat_id = b.id AND x.expense_date BETWEEN ? AND ?) AS expense_cents,
         (SELECT COUNT(*) FROM trips t WHERE t.boat_id = b.id AND t.status = 'returned'
            AND substr(t.returned_at,1,10) BETWEEN ? AND ?) AS trips
       FROM boats b ORDER BY b.name`,
    )
    .all(from, to, from, to, from, to, from, to);
  return rows.map((r) => ({
    boat_id: r.id,
    boat: r.name,
    trips: r.trips,
    catch_kg: r.catch_g / 1000,
    revenue: r.revenue_cents / 100,
    expenses: r.expense_cents / 100,
    profit: (r.revenue_cents - r.expense_cents) / 100,
  }));
}

export function speciesSummary(db, from, to) {
  return db
    .prepare(
      `SELECT c.species, SUM(c.weight_g) AS g, SUM(c.amount_cents) AS s, COUNT(*) AS n,
         CASE WHEN SUM(c.weight_g) > 0 THEN SUM(c.amount_cents) * 1.0 / SUM(c.weight_g) * 1000 ELSE 0 END AS avg_price_cents
       FROM catches c JOIN trips t ON t.id = c.trip_id
       WHERE t.status = 'returned' AND substr(t.returned_at,1,10) BETWEEN ? AND ?
       GROUP BY c.species ORDER BY g DESC`,
    )
    .all(from, to)
    .map((r) => ({
      species: r.species,
      catches: r.n,
      kg: r.g / 1000,
      revenue: r.s / 100,
      avg_price_per_kg: Math.round(r.avg_price_cents) / 100,
    }));
}

export { monthRange };
