// A typed quantity: whole number sets it, 0 removes the line, anything else restores the old one.
const fs = require('fs'), assert = require('assert');
const src = fs.readFileSync('lib/app-core.js', 'utf8');
const cut = name => src.slice(src.indexOf(`function ${name}(`), src.indexOf('\n}\n', src.indexOf(`function ${name}(`)) + 3);
const app = new Function(`
  let orderItems = { A: 2 }, orderByUnit = { A: true }, badge = 0, renders = 0;
  const updateOrderBadge = () => badge++, renderOrder = () => renders++;
  ${cut('changeQty')}${cut('setQty')}
  return { setQty, state: () => [orderItems, orderByUnit, badge, renders] };`)();
app.setQty('A', ' 30 ');
assert.deepStrictEqual(app.state(), [{ A: 30 }, { A: true }, 1, 1]);
for (const bad of ['', 'x', '-3', '1.5']) app.setQty('A', bad);
assert.deepStrictEqual(app.state(), [{ A: 30 }, { A: true }, 1, 5]);
app.setQty('A', '0');
assert.deepStrictEqual(app.state(), [{}, {}, 2, 6]);
const fmtShort = new Function(src.match(/^const fmtShort = [\s\S]*?^};/m)[0] + 'return fmtShort;')();
assert.deepStrictEqual([1.5e9, 2.5e6, 45e3].map(fmtShort), ['Rp 1.50M', 'Rp 2.5Jt', 'Rp 45rb']);
console.log('ok');
