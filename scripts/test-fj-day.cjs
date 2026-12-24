// Self-check for _loadFJDay's filename handling: node scripts/test-fj-day.cjs
const assert = require('assert');
const fs = require('fs');
const src = fs.readFileSync(__dirname + '/../index.html', 'utf8');
const fn = src.slice(src.indexOf('async function _loadFJDay'), src.indexOf('// Try days +1'));

// files: name -> 'fresh' | 'stale'
async function run(files, day) {
  const window = {}, tried = [];
  const load = new Function('window', '_fjFileList', '_loadFJExcel', '_fjIsStale', fn + 'return _loadFJDay;')(
    window,
    async () => files && Object.keys(files),
    async (f, v) => { tried.push(f); window[v] = files && files[f] ? [files[f]] : []; },
    rows => rows[0] !== 'fresh'
  );
  return { ok: await load('MKU', day, 'V'), rows: window.V, tried };
}

(async () => {
  let r = await run({ 'MKU 09.xls': 'fresh' }, 9);
  assert.deepStrictEqual(r, { ok: true, rows: ['fresh'], tried: ['MKU 09.xls'] });

  r = await run({ 'MKU 9.xlsx': 'stale', 'MKU 09.xls': 'fresh' }, 9);
  assert.deepStrictEqual(r, { ok: true, rows: ['fresh'], tried: ['MKU 9.xlsx', 'MKU 09.xls'] });

  r = await run(null, 12); // unknown listing: every candidate is requested
  assert.deepStrictEqual(r.tried, ['MKU 12.xlsx', 'MKU 12.xls']);

  r = await run({ 'MKU 9.xls': 'stale' }, 9);
  assert.deepStrictEqual(r, { ok: false, rows: [], tried: ['MKU 9.xls'] });

  console.log('test-fj-day: OK');
})().catch(e => { console.error(e); process.exit(1); });
