// The Nestlé rows must match the sales sheet: one per salesperson, nothing lost.
const assert = require('assert'), fs = require('fs');
const src = fs.readFileSync(__dirname + '/../lib/app-core.js', 'utf8');
const fn = name => src.match(new RegExp(`function ${name}\\([\\s\\S]*?\\n}`))[0];
const config = src.match(/const REP_CONFIG = \[[\s\S]*?\n\];/)[0];
const merge = new Function(`${config}\n${fn('feedDisplayName')}\n${fn('mergeNestleAreas')}\nreturn mergeNestleAreas;`)();
const out = merge([
  { area: 'NP-1', sales: 'Ridwan', target: 866943500, achievement: 658720562 },
  { area: 'NP-2', sales: 'Widi', target: 0, achievement: 0 },
  { area: 'NP-3', sales: 'Gek Mas', target: 1190173408, achievement: 906543369 },
]);
assert.deepStrictEqual(out.map(n => [n.sales, n.area, n.pct]), [['Ridwan', 'NP-1 & 2', 76], ['Gek Mas', 'NP-3, 4 & 5', 76]]);
assert.strictEqual(out.reduce((t, n) => t + n.achievement, 0), 1565263931);
// if NP-2 ever carries a figure again it is added to Ridwan, not dropped
assert.strictEqual(merge([{ sales: 'Ridwan', target: 1, achievement: 1 }, { sales: 'Widi', target: 1, achievement: 0 }])[0].pct, 50);
console.log('ok');
