// A quantity must be priced as what it says: cartons or kg/pcs.
const fs = require('fs'), assert = require('assert');
const src = fs.readFileSync('lib/app-core.js', 'utf8');
const fn = src.slice(src.indexOf('const hasCase'), src.indexOf('\n}\n', src.indexOf('function orderLine')) + 3);
const orderLine = new Function(fn + ';return orderLine')();
const P = new Function(fs.readFileSync('data/products.js', 'utf8') + ';return PRODUCTS')();
const get = id => P.find(p => p.id === id);
const line = (id, qty, byUnit) => { const l = orderLine(get(id), qty, byUnit); return [l.unit, l.price, l.total]; };
assert.deepStrictEqual(line('MKU001', 3), ['Carton', 490000, 1470000]);
assert.deepStrictEqual(line('MKU001', 3, true), ['Kg', 49000, 147000]);
assert.deepStrictEqual(line('MKU001', 6, true), ['Kg', 49000, 294000]);
assert.deepStrictEqual(line('MKU001', 6), ['Carton', 490000, 5880000 / 2]); // 6 cartons: no discount);
assert.deepStrictEqual(line('MKU001', 11), ['Carton', 490000, 5390000]);
assert.deepStrictEqual(line('MKS005', 2), ['Sack', 321900, 643800]);
assert.deepStrictEqual(line('MKS038', 1), ['Carton', 1072260, 1072260]);
assert.deepStrictEqual(line('MKS175', 1, true), ['Pcs', 224775, 224775]);
assert.deepStrictEqual(line('MKS203', 1), ['Crate', 180000, 180000]);
assert.deepStrictEqual(line('MKS190', 1), ['Carton', 825840, 825840]);
assert.deepStrictEqual(line('MKS190', 1, true), ['Pcs', 137640, 137640]);
assert.deepStrictEqual(line('MKS214', 1), ['Carton', 15000000, 15000000]);
assert.deepStrictEqual(line('MKS215', 1, true), ['Kg', 31250, 31250]);
console.log('ok');
// Every product must have a price, and every carton price must add up.
for (const p of P) {
  assert(p.priceUnit > 0, p.id + ' has no price');
  const m = p.packaging.toLowerCase().match(/(\d+)\s*x\s*([\d.]+)\s*(kg|gr|g|ml)?/);
  if (!m || !p.priceCase || p.priceCase === p.priceUnit) continue;
  const qty = p.unit === 'Kg' ? m[1] * m[2] * (/^(g|gr|ml)$/.test(m[3] || '') ? 0.001 : 1) : +m[1];
  assert(Math.abs(p.priceUnit * qty - p.priceCase) <= Math.max(12, p.priceCase * 0.0005), p.id + ' carton price does not add up');
}
console.log('all carton prices add up');
