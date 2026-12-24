// Month maths must survive the year change: feed year vs "Month YYYY".
const assert = require('assert'), fs = require('fs');
const src = fs.readFileSync(__dirname + '/../lib/app-core.js', 'utf8');
const fn = name => src.match(new RegExp(`function ${name}\\([\\s\\S]*?\\n}`))[0];
const names = src.match(/const MONTH_ORDER_NAMES = \[[\s\S]*?\n\];/)[0];
const load = (year, month) => new Function('CUSTOMERS', 'RAW',
  `${names}\n${fn('monthIdx')}\n${fn('getGrowth')}\n${fn('monthsSinceLastOrder')}\nreturn { getGrowth, since: m => monthsSinceLastOrder({ last_month: m }) };`)({ year }, { month });

const jan = load(2026, 'January 2027');
assert.strictEqual(jan.since('December'), 1);
assert.strictEqual(jan.since('November'), 2);
const dec = load(2026, 'December 2026');
assert.strictEqual(dec.since('December'), 0);
assert.strictEqual(dec.since('October'), 2);
assert.strictEqual(dec.since(undefined), 99);
assert.strictEqual(load(2027, 'January 2027').getGrowth({ 'December 2026': 100, January: 150 }), 50);
console.log('ok');
