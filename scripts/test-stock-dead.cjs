// Dead stock = out of stock and no sales in the last 3 months.
const fs = require('fs'), assert = require('assert');
const src = fs.readFileSync('lib/app-core.js', 'utf8');
const isDeadStock = new Function(src.match(/^const isDeadStock = .*$/m)[0] + 'return isDeadStock;')();

assert.strictEqual(isDeadStock({ st: 'out', avg3m: 0 }), true);
assert.strictEqual(isDeadStock({ st: 'out', avg3m: 99 }), false);
assert.strictEqual(isDeadStock({ st: 'critical', avg3m: 0 }), false);
assert.strictEqual(isDeadStock({ st: 'out' }), true);
console.log('ok');
