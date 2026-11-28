// Run: node --test scripts/test-balian.mjs   (stdlib only, no install)
import test from 'node:test';
import assert from 'node:assert/strict';
import { balianRows, buildCustomers, counts, monthly, byProduct, latestFeedback } from '../features/balian-logic.js';

const M = ['August', 'September', 'October', 'November'];
const row = (month, name = 'BALIAN Glass Still (750 ml x 12)', qty = 1, value = 100) => ({ name, month, qty, value });
const cust = (name, rows, extra = {}) => ({ name, area: 'UBUD', balian: rows, ...extra });

test('deposit and embalase items never count', () => {
  const c = cust('A', [row('November', 'BALIAN Crate Still 330 ml (Deposit)'), row('November', 'BALIAN Embalase Botol'), row('November', 'BALIAN Embalasi Botol Kaca'), row('November', 'BALIAN Return Bottle Glass 330 ml')]);
  assert.deepEqual(balianRows(c), []);
  assert.equal(buildCustomers([c], M)[0].status, 'never');
});

test('falls back to products when the pipeline field is absent; an empty field wins', () => {
  const products = [row('November'), row('November', 'Pizza Topping')];
  assert.equal(balianRows({ products }).length, 1);
  assert.equal(balianRows({ balian: [], products }).length, 0);
});

test('active = latest two months, otherwise stopped or never', () => {
  const s = buildCustomers([cust('A', [row('October')]), cust('B', [row('September')]), cust('C', [])], M);
  assert.deepEqual(s.map(c => c.status), ['active', 'stopped', 'never']);
  assert.equal(s[1].lastMonth, 'September');
  assert.deepEqual(counts(s), { total: 3, active: 1, stopped: 1, never: 1, qty: 2, value: 200, activePct: 33.3 });
});

test('same outlet under two salespeople is one customer with summed sales', () => {
  const [c, ...rest] = buildCustomers([cust('Hotel  X', [row('August')]), cust('HOTEL X', [row('November')])], M);
  assert.equal(rest.length, 0);
  assert.deepEqual([c.status, c.qty, c.items[0].last], ['active', 2, 'November']);
  assert.equal(monthly([c], M)[0].customers, 1);
  assert.deepEqual(byProduct([c]).map(p => [p.customers, p.value]), [[1, 200]]);
});

test('newest answer per rep and customer wins', () => {
  const f = (rep_id, created_at, feedback_status) => ({ rep_id, created_at, feedback_status, customers: { name: 'A', area: 'UBUD' } });
  const out = latestFeedback([f('r1', '2026-11-01', 'interested'), f('r1', '2026-11-05', 'price_too_high'), f('r2', '2026-11-02', 'needs_sample')]);
  assert.deepEqual(out.map(r => r.feedback_status), ['price_too_high', 'needs_sample']);
});
