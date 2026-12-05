// Times _fjLookupRevenue against real sales data and checks it matches HEAD's results.
// Usage: node scripts/test-fj-lookup.mjs [path/to/data_sales.js]
import fs from 'fs';
import assert from 'assert';
import { execSync } from 'child_process';

const dataFile = process.argv[2] || '../MKU-MKS-Area-Dashboard/docs/data_sales.js';
if (!fs.existsSync(dataFile)) { console.log('skip: no data_sales.js'); process.exit(0); }
const RAW = new Function(fs.readFileSync(dataFile, 'utf8') + ';return RAW')();
const PRODUCTS = new Function(fs.readFileSync('data/products.js', 'utf8') + ';return PRODUCTS')();
const load = src => new Function('RAW', 'PRODUCTS',
  src.slice(src.indexOf('// normalize internal whitespace'), src.indexOf('function _extractDigits')) +
  src.slice(Math.max(src.indexOf('const _tokCache'), 0) || src.indexOf('function _tok('), src.indexOf('function buildTomorrowDeliveryHtml')) +
  ';return _fjLookupRevenue')(RAW, PRODUCTS);
const before = load(execSync('git show 96499ed:lib/app-core.js', { maxBuffer: 1e7 }).toString());
const after = load(fs.readFileSync('lib/app-core.js', 'utf8'));

// 300 delivery-like lines: exact hits, other-order hits, fuzzy names, misses.
const args = Array.from({ length: 300 }, (_, i) => {
  const s = RAW.so[(i * 37) % RAW.so.length];
  const p = String(s.product || '');
  return [
    [s.no_so, p, p, 2, s.unit], ['SO-X', p, p, 3, s.unit],
    ['SO-X', 'zz', p.split(' ').slice(0, 2).join(' ') + ' extra', 1, s.unit],
    ['SO-X', 'zz', p.slice(0, 14), 1, 'KTN'], ['SO-X', 'zz', 'nothing matches ' + i, 1, 'KG'],
  ][i % 5];
});
const run = fn => { const t = performance.now(); const out = args.map(a => fn(...a)); return [out, performance.now() - t]; };
const [a, ta] = run(before), [b, tb] = run(after);
assert.deepStrictEqual(b, a);
console.log(`ok: ${args.length} lines, ${RAW.so.length} SO rows: before ${ta.toFixed(0)}ms, after ${tb.toFixed(0)}ms`);
