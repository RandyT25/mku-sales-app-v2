// Rupiah inputs: dots are thousands, and typing keeps the digits intact.
const fs = require('fs'), assert = require('assert');
const src = fs.readFileSync('lib/app-core.js', 'utf8');
const code = src.slice(src.indexOf('const fmt ='), src.indexOf('const fmtShort'));
const { fmt, parseRp, onRpInput } = new Function(code + 'return { fmt, parseRp, onRpInput };')();

for (const s of ['15.400', 'Rp 15.400', '15400', '15,400', '15.400,50']) assert.strictEqual(parseRp(s), 15400, s);
assert.strictEqual(parseRp('Rp 15.40'), 1540);
assert.strictEqual(parseRp(''), 0);
assert.strictEqual(parseRp('abc'), 0);

const el = (value, at = value.length) => ({ value, selectionStart: at, setSelectionRange(i) { this.selectionStart = i; } });
const type = keys => {
  const e = el('');
  for (const k of keys) {
    const at = e.selectionStart;
    e.value = e.value.slice(0, at) + k + e.value.slice(at);
    e.selectionStart = at + 1;
    onRpInput(e);
  }
  return e.value;
};
assert.strictEqual(type('15400'), fmt(15400));
assert.strictEqual(type('15,400'), fmt(15400));
assert.strictEqual(parseRp(type('15400,50')), 15400);

const mid = el('Rp 195.400', 5); // typed "9" after the "1" of "Rp 15.400"
onRpInput(mid);
assert.deepStrictEqual([mid.value, mid.selectionStart], ['Rp 195.400', 5]);
console.log('ok');
