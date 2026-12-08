/**
 * Pure money and profit-sharing logic. No database access here, so it is easy to test.
 *
 * All amounts are integer cents. Weights are integer grams.
 */

/** Converts a major-unit amount (e.g. 12.345 rupees) to integer cents, rounding half up. */
export function toCents(amount) {
  return Math.round(Number((amount * 100).toFixed(6)));
}

/** Converts kilograms to integer grams. */
export function kgToGrams(kg) {
  return Math.round(Number((kg * 1000).toFixed(6)));
}

/** Revenue of one catch: weight (grams) x price per kg (cents), in cents. */
export function catchAmountCents(weightG, pricePerKgCents) {
  return Math.round((weightG * pricePerKgCents) / 1000);
}

/**
 * Splits `total` (integer) across `weights` so the parts add up exactly to `total`.
 * Uses the largest-remainder method. If every weight is zero, the split is equal.
 */
export function allocate(total, weights) {
  if (!Number.isInteger(total) || total < 0) {
    throw new RangeError('allocate: total must be a non-negative integer');
  }
  if (weights.length === 0) return [];
  let w = weights.map((x) => {
    if (!Number.isFinite(x) || x < 0) throw new RangeError('allocate: weights must be >= 0');
    return x;
  });
  let sum = w.reduce((a, b) => a + b, 0);
  if (sum <= 0) {
    w = w.map(() => 1);
    sum = w.length;
  }
  const raw = w.map((x) => (total * x) / sum);
  const out = raw.map((r) => Math.floor(r));
  const remainder = total - out.reduce((a, b) => a + b, 0);
  const order = raw
    .map((r, i) => [r - out[i], i])
    .sort((a, b) => b[0] - a[0] || a[1] - b[1]);
  for (let k = 0; k < remainder; k += 1) out[order[k][1]] += 1;
  return out;
}

/** Percentages must be non-negative and add up to exactly 100. */
export function validateRules(rules) {
  const keys = ['reserve_pct', 'owners_pct', 'employees_pct'];
  for (const k of keys) {
    const v = rules[k];
    if (typeof v !== 'number' || !Number.isFinite(v) || v < 0 || v > 100) {
      throw new RangeError(`${k} must be a number between 0 and 100`);
    }
  }
  const sum = keys.reduce((a, k) => a + rules[k], 0);
  if (Math.abs(sum - 100) > 1e-9) {
    throw new RangeError(`Reserve, owners and employees percentages must add up to 100 (now ${sum})`);
  }
  return keys.reduce((o, k) => ({ ...o, [k]: rules[k] }), {});
}

/**
 * Computes a settlement for one period.
 *
 *  net          = revenue - expenses
 *  effective    = net + carryIn           (a previous loss is carried forward)
 *  if effective <= 0: nothing is distributed, the loss carries to the next period
 *  else effective is split into reserve / owners pool / employees pool by the rules.
 *  Owners pool is split across partners by capital contributed.
 *  Employees pool is split across crew by share units.
 *  If there are no partners (or no crew), that pool goes to the reserve so nothing is lost.
 */
export function computeSettlement({
  revenueCents,
  expensesCents,
  carryInCents = 0,
  rules,
  partners,
  employees,
}) {
  const netCents = revenueCents - expensesCents;
  const effective = netCents + carryInCents;
  const base = { revenueCents, expensesCents, carryInCents, netCents };

  if (effective <= 0) {
    return {
      ...base,
      carryOutCents: effective,
      distributableCents: 0,
      reserveCents: 0,
      ownersPoolCents: 0,
      employeesPoolCents: 0,
      lines: [],
    };
  }

  const [reserveSplit, ownersSplit, employeesSplit] = allocate(effective, [
    rules.reserve_pct,
    rules.owners_pct,
    rules.employees_pct,
  ]);
  let reserveCents = reserveSplit;
  let ownersPoolCents = ownersSplit;
  let employeesPoolCents = employeesSplit;

  const lines = [];

  if (partners.length === 0) {
    reserveCents += ownersPoolCents;
    ownersPoolCents = 0;
  }
  if (employees.length === 0) {
    reserveCents += employeesPoolCents;
    employeesPoolCents = 0;
  }

  if (partners.length > 0) {
    const capitals = partners.map((p) => p.capital_cents);
    const totalCapital = capitals.reduce((a, b) => a + b, 0);
    const weights = totalCapital > 0 ? capitals : capitals.map(() => 1);
    const weightSum = weights.reduce((a, b) => a + b, 0);
    const amounts = allocate(ownersPoolCents, weights);
    partners.forEach((p, i) => {
      lines.push({
        kind: 'partner',
        refId: p.id,
        name: p.name,
        poolSharePct: round2((weights[i] / weightSum) * 100),
        amountCents: amounts[i],
      });
    });
  }

  if (employees.length > 0) {
    const units = employees.map((e) => e.share_units);
    const unitSum = units.reduce((a, b) => a + b, 0);
    const amounts = allocate(employeesPoolCents, units);
    employees.forEach((e, i) => {
      lines.push({
        kind: 'employee',
        refId: e.id,
        name: e.name,
        poolSharePct: round2((units[i] / unitSum) * 100),
        amountCents: amounts[i],
      });
    });
  }

  return {
    ...base,
    carryOutCents: 0,
    distributableCents: effective,
    reserveCents,
    ownersPoolCents,
    employeesPoolCents,
    lines,
  };
}

export function round2(n) {
  return Math.round(n * 100) / 100;
}
