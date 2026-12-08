import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseReceiptText } from '../public/js/receipt-parser.js';

test('diesel bunk bill: amount, date, vendor, fuel category and litres', () => {
  const text = `
SHREE DIESEL BUNK
Malpe, Udupi
GSTIN 29ABCDE1234F1Z5
Invoice No: 4411
Date: 07/12/2026 10:42
HSD Diesel 300.00 Ltr @ 92.50
Total Qty: 300.00 Ltr
Sub Total 27750.00
GST 0.00
Grand Total 27,750.00
Thank you`;
  const r = parseReceiptText(text);
  assert.equal(r.amount, 27750);
  assert.equal(r.amountConfidence, 'high');
  assert.equal(r.date, '2026-12-07');
  assert.equal(r.vendor, 'SHREE DIESEL BUNK');
  assert.equal(r.category, 'fuel_diesel');
  assert.equal(r.quantity, 300);
  assert.equal(r.unit, 'litre');
});

test('ice supplier bill with month-name date', () => {
  const text = `Ice Factory Malpe
Ice block 40 kg
12-Dec-2026
TOTAL 1,200.50
Cash 1,200.50`;
  const r = parseReceiptText(text);
  assert.equal(r.amount, 1200.5);
  assert.equal(r.date, '2026-12-12');
  assert.equal(r.category, 'ice');
  assert.equal(r.unit, 'kg');
  assert.equal(r.quantity, 40);
});

test('subtotal and tax lines are not mistaken for the total', () => {
  const text = `Fresh Mart
Sub Total 900.00
Tax 45.00
Amount 945.00`;
  const r = parseReceiptText(text);
  assert.equal(r.amount, 945);
});

test('falls back to the largest paise amount when no total keyword exists', () => {
  const text = `Spare Parts Shop
Bearing 250.00
Filter 1,100.75
Gasket 80.00`;
  const r = parseReceiptText(text);
  assert.equal(r.amount, 1100.75);
  assert.equal(r.amountConfidence, 'low');
  assert.equal(r.category, 'spares');
});

test('ISO dates and US-style dates are handled', () => {
  assert.equal(parseReceiptText('Date 2026-03-10 TOTAL 10.00').date, '2026-03-10');
  // 12/25/2026 can only be month-first, so it is read that way.
  assert.equal(parseReceiptText('Date 12/25/2026 TOTAL 10.00').date, '2026-12-25');
  // 10 Mar 2026
  assert.equal(parseReceiptText('10 Mar 2026 TOTAL 10.00').date, '2026-03-10');
});

test('impossible dates are rejected rather than guessed', () => {
  assert.equal(parseReceiptText('Date 31/02/2026 TOTAL 5.00').date, null);
});

test('empty or unreadable text returns empty suggestions', () => {
  const r = parseReceiptText('');
  assert.equal(r.amount, null);
  assert.equal(r.date, null);
  assert.equal(r.vendor, '');
  assert.equal(r.category, null);
  assert.equal(r.amountConfidence, 'none');
});

test('food and licence bills map to the right categories', () => {
  assert.equal(parseReceiptText('Crew Canteen\nRice 5 kg\nTOTAL 640.00').category, 'food_crew');
  assert.equal(parseReceiptText('Fisheries Dept\nFishing licence renewal\nTOTAL 2500').category, 'license_permits');
});
