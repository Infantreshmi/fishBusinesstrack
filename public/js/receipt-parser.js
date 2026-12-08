/**
 * Turns raw OCR text from a bill into suggested expense fields.
 * Pure function (no DOM), so it runs in the browser and in Node tests.
 * Every suggestion is shown to the user for review before saving.
 */

const TOTAL_KEYWORDS = [
  /\b(grand\s*total|total\s*amount|amount\s*payable|net\s*payable|total\s*payable|amount\s*due|net\s*amount|bill\s*amount|to\s*pay)\b/i,
];
const WEAK_TOTAL_KEYWORDS = [/\btotal\b/i, /\bamount\b/i];
const NOT_A_TOTAL = /\b(sub\s*-?\s*total|tax|change|tendered|balance|discount|saving|qty|quantity)\b/i;

const CATEGORY_RULES = [
  [/\b(diesel|hsd|petrol|fuel|bunk)\b/i, 'fuel_diesel'],
  [/\b(ice|ice\s*block|crushed\s*ice)\b/i, 'ice'],
  [/\b(lubricant|lube|engine\s*oil|gear\s*oil)\b/i, 'engine_oil'],
  [/\b(food|grocery|groceries|rice|vegetables?|canteen|restaurant|mess|provisions|bakery|masala)\b/i, 'food_crew'],
  [/\b(repairs?|service\s*centre|service\s*center|workshop|mechanic|maintenance)\b/i, 'maintenance_repair'],
  [/\b(spares?|spare\s*parts|bearings?|filters?|gaskets?)\b/i, 'spares'],
  [/\b(licen[cs]es?|permits?|registration\s*fee)\b/i, 'license_permits'],
  [/\b(port|landing|harbou?r|jetty)\b/i, 'port_fees'],
  [/\b(insurance|premium|policy)\b/i, 'insurance'],
  [/\b(bait|hooks?)\b/i, 'bait'],
  [/\b(cold\s*box|thermocole|thermocol|insulated|cold\s*storage)\b/i, 'cold_storage'],
  [/\b(transport|freight|lorry|truck|fare|transit)\b/i, 'transport'],
  [/\b(wages?|salary|advance)\b/i, 'crew_wages'],
];

const MONTHS = { jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12 };

const isValidDate = (y, m, d) => {
  if (m < 1 || m > 12 || d < 1 || y < 2000 || y > 2100) return false;
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
};

const iso = (y, m, d) => `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;

const lastAmountOn = (line) => {
  const tokens = line.match(/\d[\d,]*(?:\.\d{1,2})?/g) ?? [];
  for (let i = tokens.length - 1; i >= 0; i -= 1) {
    const n = Number(tokens[i].replace(/,/g, ''));
    if (Number.isFinite(n) && n > 0) return n;
  }
  return null;
};

export function findTotal(lines) {
  for (const re of TOTAL_KEYWORDS) {
    for (const line of lines) {
      if (!re.test(line)) continue;
      const n = lastAmountOn(line);
      if (n !== null) return { amount: n, confidence: 'high' };
    }
  }
  for (const re of WEAK_TOTAL_KEYWORDS) {
    for (const line of lines) {
      if (!re.test(line) || NOT_A_TOTAL.test(line)) continue;
      const n = lastAmountOn(line);
      if (n !== null) return { amount: n, confidence: 'medium' };
    }
  }
  // Fallback: the largest amount that has paise, which is usually the bill total.
  let best = null;
  for (const line of lines) {
    for (const tok of line.match(/\d[\d,]*\.\d{2}\b/g) ?? []) {
      const n = Number(tok.replace(/,/g, ''));
      if (Number.isFinite(n) && (best === null || n > best)) best = n;
    }
  }
  return best === null ? { amount: null, confidence: 'none' } : { amount: best, confidence: 'low' };
}

export function findDate(text) {
  const iso1 = /\b(20\d{2})[-/.](\d{1,2})[-/.](\d{1,2})\b/.exec(text);
  if (iso1 && isValidDate(+iso1[1], +iso1[2], +iso1[3])) return iso(+iso1[1], +iso1[2], +iso1[3]);

  const monthFirst = /\b(\d{1,2})[-\s]?(jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)[a-z]*\.?[-\s,]*(\d{2,4})\b/i.exec(text);
  if (monthFirst) {
    const y = normaliseYear(monthFirst[3]);
    const m = MONTHS[monthFirst[2].slice(0, 3).toLowerCase()];
    if (isValidDate(y, m, +monthFirst[1])) return iso(y, m, +monthFirst[1]);
  }

  const monthName = /\b(jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)[a-z]*\.?\s+(\d{1,2}),?\s+(\d{2,4})\b/i.exec(text);
  if (monthName) {
    const y = normaliseYear(monthName[3]);
    const m = MONTHS[monthName[1].slice(0, 3).toLowerCase()];
    if (isValidDate(y, m, +monthName[2])) return iso(y, m, +monthName[2]);
  }

  const numeric = /\b(\d{1,2})[-/.\s](\d{1,2})[-/.\s](\d{4}|\d{2})\b/.exec(text);
  if (numeric) {
    const a = +numeric[1];
    const b = +numeric[2];
    const y = normaliseYear(numeric[3]);
    // Day first is the default. Use month first only when the first number cannot be a month.
    const [d, m] = a > 12 && b <= 12 ? [a, b] : b > 12 && a <= 12 ? [b, a] : [a, b];
    if (isValidDate(y, m, d)) return iso(y, m, d);
  }
  return null;
}

const normaliseYear = (raw) => (raw.length === 2 ? 2000 + Number(raw) : Number(raw));

export function findVendor(lines) {
  const skip = /\b(invoice|receipt|bill|tax|gst|gstin|tel|phone|mob|date|time|www|cashier|thank|address|regd|no)\b|@|\d{6,}/i;
  for (const line of lines.slice(0, 6)) {
    const letters = (line.match(/[A-Za-z]/g) ?? []).length;
    if (letters < 3 || skip.test(line)) continue;
    if (letters / line.length < 0.5) continue;
    return line.replace(/[^\w &.'()-]/g, '').trim().slice(0, 80);
  }
  return '';
}

export function guessCategory(text) {
  for (const [re, category] of CATEGORY_RULES) {
    if (re.test(text)) return category;
  }
  return null;
}

export function findQuantity(text) {
  const m = /(\d+(?:\.\d+)?)\s*(kgs?|kilo(?:gram)?s?|ltrs?|litres?|liters?|l|pcs|nos|bags?)\b/i.exec(text);
  if (!m) return { quantity: null, unit: null };
  const raw = m[2].toLowerCase();
  let unit = raw;
  if (/^kg|kilo/.test(raw)) unit = 'kg';
  else if (/^(l|ltr|ltrs|litre|litres|liter|liters)$/.test(raw)) unit = 'litre';
  else if (/^bags?$/.test(raw)) unit = 'bag';
  return { quantity: Number(m[1]), unit };
}

/** Main entry point. Returns suggestions; any field may be null. */
export function parseReceiptText(rawText = '') {
  const text = String(rawText).replace(/\r/g, '');
  const lines = text
    .split('\n')
    .map((l) => l.replace(/\s+/g, ' ').trim())
    .filter(Boolean);

  const total = findTotal(lines);
  const vendor = findVendor(lines);
  const { quantity, unit } = findQuantity(text);

  return {
    amount: total.amount,
    amountConfidence: total.confidence,
    date: findDate(text),
    vendor,
    category: guessCategory(text),
    quantity,
    unit,
    description: vendor ? `Bill from ${vendor}` : '',
  };
}
