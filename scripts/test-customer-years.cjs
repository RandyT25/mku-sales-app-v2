// Several years of customer history: the window shows one year at a time.
const assert = require('assert'), fs = require('fs');
const src = fs.readFileSync(__dirname + '/../lib/app-core.js', 'utf8');
const fn = name => src.match(new RegExp(`function ${name}\\([\\s\\S]*?\\n}`))[0];
const block = src.match(/const multiYear =[\s\S]*?const custView = .*\n/)[0];
const short = src.match(/const MONTH_SHORT = \{[\s\S]*?\n\};/)[0];
const els = {};
const el = id => els[id] ||= { innerHTML: '', textContent: '', classList: { toggle() {} } };
const load = loadedYears => new Function('CUSTOMERS', 'document', 'fmtShort', `
  let _custModalYear = null, _custModalMonth = null, sold, given;
  const _renderSamples = s => given = s, _renderHistory = c => sold = c.products;
  ${short}\n${block}\n${fn('_renderMonthBars')}\n${fn('_renderCustYear')}
  return { monthShort, render: (c, y) => { _custModalYear = y || null; _renderCustYear(c); return { sold, given }; } };`)(
  { year: 2027, loadedYears, months: loadedYears ? ['December 2026', 'January'] : ['January'] },
  { getElementById: el }, String);

const c = { total: 50, monthly: { 'December 2026': 900, January: 50 },
  products: [{ month: 'December 2026' }, { month: 'January' }], samples: [{ month: 'December 2026' }] };

const two = load([2027, 2026]);
assert.strictEqual(two.monthShort('December 2026'), 'Dec 2026');
let r = two.render(c);
assert.match(els['cm-years'].innerHTML, /aria-pressed="true"[^>]*>2027<b>50<\/b>.*aria-pressed="false"[^>]*>2026<b>900<\/b>/);
assert.strictEqual(els['cm-bars-readout'].textContent, 'Jan · 50');
assert.ok(!els['cm-monthly-rev'].innerHTML.includes('Dec'));
assert.deepStrictEqual([r.sold.length, r.given.length], [1, 0]);
r = two.render(c, 2026);
assert.strictEqual(els['cm-bars-readout'].textContent, 'Dec 2026 · 900');
assert.ok(!els['cm-monthly-rev'].innerHTML.includes('Jan'));
assert.deepStrictEqual([r.sold[0].month, r.given.length], ['December 2026', 1]);

r = load(undefined).render({ ...c, monthly: { January: 50 } });
assert.strictEqual(els['cm-years'].innerHTML, '');
assert.strictEqual(r.sold, c.products);
// A rep's buckets merge in the window exactly as they do in the list.
const rec = (y, v) => ({ name: 'Toko', total: v, monthly: { [y]: v }, last_month: y, products: [{ month: y }], samples: [] });
const resolve = by_rep => new Function('CUSTOMERS', 'REP_CONFIG', 'currentRep', `
  const monthIdx = m => m.includes(' ') ? -1 : 1;
  ${fn('mergeDuplicateCustomers')}\n${fn('resolveRepCustomerRecord')}
  return resolveRepCustomerRecord('Ridwan', '1');`)({ by_rep }, [{ name: 'Ridwan', aliases: ['Widi'] }], null);
const one = rec('January', 5);
assert.strictEqual(resolve({ Ridwan: { customers: { 1: one } } }), one);
const m = resolve({ Ridwan: { customers: { 1: one } }, Widi: { customers: { 1: rec('December 2026', 7) } } });
assert.deepStrictEqual(m.monthly, { January: 5, 'December 2026': 7 });
assert.deepStrictEqual([m.total, m.last_month, m.products.length, one.products.length], [12, 'January', 2, 1]);

// Portfolios with only older-year history don't decide whose order it is.
const canggu = (loadedYears, monthly) => new Function('CUSTOMERS', `
  const _norm = s => s.toLowerCase();
  ${fn('_isCanggu2Order')}\n return _isCanggu2Order('Cafe X');`)(
  { loadedYears, by_rep: { 'Taufik 2': { customers: { a: { name: 'Cafe X', monthly } } } } });
assert.strictEqual(canggu([2027, 2026], { January: 1 }), true);
assert.strictEqual(canggu([2027, 2026], { 'December 2026': 1 }), false);
assert.strictEqual(canggu(undefined, undefined), true);
console.log('ok');
