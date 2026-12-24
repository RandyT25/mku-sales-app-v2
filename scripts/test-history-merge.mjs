// Older years of customer history merged into the current one.
import fs from 'fs';
import assert from 'assert';

const src = fs.readFileSync('lib/dashboard-data.js', 'utf8');
const [load, merge] = new Function(src.slice(src.indexOf('const _splitLines'), src.indexOf('// Names, areas and revenue only')) + ';return [_loadOlder, _mergeYears]')();

const line = (name, month) => ({ name, month });
const files = {
  2026: {
    core: { year: 2026, months: ['November', 'December'], by_rep: {
      A: { customers: { 1: { name: 'X', total: 90, last_month: 'December', monthly: { December: 90 } }, 2: { name: 'Gone', total: 7, last_month: 'November', monthly: { November: 7 } } } },
      B: { customers: { 3: { name: 'OldRep', total: 1, monthly: {} } } },
    } },
    products: { A: { 1: { products: [line('BALIAN', 'December'), line('Sample cup', 'November'), line('Crate Deposit', 'December')] } } },
  },
};
const calls = [];
const get = async (part, year) => { calls.push(`${part} ${year}`); return structuredClone(files[year][part]); };
const current = () => ({ year: 2027, years: [2027, 2026], months: ['January'], hasProducts: true, by_rep: { A: { customers: {
  1: { name: 'X', total: 5, last_month: 'January', monthly: { January: 5 }, products: [line('p', 'January')], samples: [], balian: [line('BALIAN', 'January')] },
} } } });

const cache = new Map(), now = current();
let { older, failed } = await load(now, cache, true, get);
const all = merge(now, older);
const x = all.by_rep.A.customers[1], gone = all.by_rep.A.customers[2];
assert.strictEqual(failed, false);
assert.deepStrictEqual(all.months, ['November 2026', 'December 2026', 'January']);
assert.deepStrictEqual(all.loadedYears, [2027, 2026]);
assert.strictEqual(x.total, 5);
assert.strictEqual(x.last_month, 'January');
assert.deepStrictEqual(x.monthly, { 'December 2026': 90, January: 5 });
assert.deepStrictEqual(x.products.map(p => p.month), ['January', 'December 2026']);
assert.deepStrictEqual(x.samples.map(p => p.month), ['November 2026']);
assert.deepStrictEqual(x.balian.map(p => p.month), ['January', 'December 2026']);
assert.deepStrictEqual([gone.total, gone.last_month, gone.monthly], [0, 'November 2026', { 'November 2026': 7 }]);
assert.strictEqual(all.by_rep.B.customers[3].total, 0);
assert.deepStrictEqual(now, current(), 'current year was mutated');

// Cached years are not refetched, and merging again does not double anything.
calls.length = 0;
assert.deepStrictEqual(merge(now, (await load(now, cache, true, get)).older), all);
assert.deepStrictEqual(calls, []);

// A proxy that ignores `year` is rejected, not cached, and asked again next time.
const empty = new Map(), stale = async (part) => { calls.push(part); return current(); };
for (let i = 0; i < 2; i++) ({ older, failed } = await load(now, empty, true, stale));
assert.deepStrictEqual([older, failed, empty.size, calls], [[], true, 0, ['core', 'core']]);
assert.deepStrictEqual(merge(now, older).months, ['January']);

// A year whose products fail is left out while products are wanted, then retried. Other years still load.
files[2025] = { core: { year: 2025, months: ['December'], by_rep: {} }, products: {} };
const two = { ...current(), years: [2027, 2026, 2025] }, partial = new Map();
const flaky = async (part, year) => {
  if (part === 'products' && year === 2026) throw new Error('timeout');
  return get(part, year);
};
({ older, failed } = await load(two, partial, true, flaky));
assert.deepStrictEqual([older.map(c => c.year), failed], [[2025], true]);
assert.deepStrictEqual((await load(two, partial, false, flaky)).older.map(c => c.year), [2026, 2025]);
calls.length = 0;
({ older, failed } = await load(two, partial, true, get));
assert.deepStrictEqual([older.map(c => c.year), failed, calls], [[2026, 2025], false, ['products 2026']]);

// One year (or no `years`): no requests, same data.
calls.length = 0;
for (const years of [undefined, [2027]]) {
  const one = { ...current(), years };
  assert.deepStrictEqual((await load(one, new Map(), true, get)).older, []);
  const { loadedYears, ...same } = merge(one, []);
  assert.deepStrictEqual(same, one);
}
assert.deepStrictEqual(calls, []);
console.log('ok: customer years');
