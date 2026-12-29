// Self-check for the Manager/Bisdev team sales card: node scripts/test-team-so.cjs
const assert = require('assert');
const fs = require('fs');
const src = fs.readFileSync(__dirname + '/../lib/app-core.js', 'utf8');
const cut = (a, b) => src.slice(src.indexOf(a), src.indexOf(b, src.indexOf(a)));
const line = { date: '2026-12-26', sales: 'A', customer: 'X', revenue: 10, product: 'p' };
const RAW = { latest: '2026-12-26', so: [line, line, { ...line, sales: 'B', revenue: 30 }, { ...line, date: '2026-12-25' }] };
const { getTodaySO, buildTeamSOHtml } = new Function('RAW', 'repOrderMatches', 'escHtml', 'fmtShort', 'fmtQty', 'getProductName', 'teamRepName',
  cut('function getTodaySO', 'function getFJData') + cut('const isHiddenSales', 'function teamRepName') + cut('function buildTeamSOHtml', '// ════') + 'return { getTodaySO, buildTeamSOHtml };')(
  RAW, sales => sales === 'A', String, String, String, String, s => s);

assert.equal(getTodaySO().length, 2);       // everyone, duplicates and older days dropped
assert.equal(getTodaySO('A').length, 1);    // a rep still sees only their own
const html = buildTeamSOHtml(getTodaySO());
assert(html.includes('Sales · 26 Dec · 40 (2 reps)'));
assert(html.indexOf('▸ B') < html.indexOf('▸ A')); // biggest first
assert(buildTeamSOHtml([]).includes('No orders recorded yet'));

// Bisdev split.
const stock = { d: { MKU: [{ code: 'B1', name: 'Flour', cat: 'Bakery' }, { code: 'D1', name: 'Syrup', cat: 'Beverage' },
  { code: 'N1', name: 'Milo', cat: 'Nestle' }, { code: 'M1', name: 'Beef', cat: 'Frozen Meat' }], MKS: [] } };
const div = new Function('RAW', cut('let _catFor', '// Manager/Bisdev: the latest') + 'return productDivision;')({ stock_by_date: stock });
assert.deepStrictEqual([div('b1'), div('', 'Syrup'), div('N1'), div('M1'), div('?', 'Unlisted Butter'), div('?', 'BALIAN Glass')],
  ['bakery', 'beverage', null, 'food', 'food', null]);
const team = new Function('REP_CONFIG', 'repOrderMatches', 'feedDisplayName',
  cut('function teamRepName', 'function buildUnfulfilledByRepHtml') + 'return teamRepName;')(
  [{ name: 'Picrom' }], (s, c, w, n) => s.startsWith(n), s => s);
assert.deepStrictEqual([team('Picrom Stalyon'), team('NN Picrom'), team('')], ['Picrom', 'NN Picrom', 'Unknown']);
assert(!buildTeamSOHtml([{ ...line, sales: 'Fahmi' }, { ...line, sales: '' }, line]).includes('Fahmi'));
assert(buildTeamSOHtml([{ ...line, sales: 'Fahmi' }, { ...line, sales: 'Management Bali' }]).includes('No orders recorded yet'));
console.log('ok');
