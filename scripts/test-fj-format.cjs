// Both warehouse layouts must load into the same row shape.
// Usage: NODE_PATH=<dir with xlsx installed> node scripts/test-fj-format.cjs
const fs = require('fs'), assert = require('assert'), XLSX = require('xlsx');
const html = fs.readFileSync('index.html', 'utf8');
const src = html.slice(html.indexOf('const _FJ_OLD_COLS'), html.indexOf('async function _loadFJExcel'));
const rows = new Function('XLSX', src + ';return _fjSheetRows')(XLSX);
const old = rows(XLSX.utils.aoa_to_sheet([
  ['Sales Order'], [],
  ['No. Urut', 'Tgl. Kirim', 'No. SO', 'Nama Customer', 'Nama Sales', 'Kode Brg', 'Nama Barang', 'Nama Merk', 'SO(Kg)', 'Sat Std', 'BS(Pcs)', 'KETERANGAN'],
  ['1.', '24-12-2026', 'SO-1', 'Cafe', 'Rep', 'A1', 'Flour', 'DRY', 4, 'KG', 0, 'KOSONG'],
  ['', '', '', '', '', 'A2', 'Tea', 'DRY', 1, 'BOX', 1, 'FULLFILED'],
]));
assert.strictEqual(old.length, 2);
assert.deepStrictEqual([old[0]['Nama Cust'], old[0]['Nama Brg'], old[0]['Qty SO'], old[0]['Qty BS'], old[0].KET], ['Cafe', 'Flour', 4, 0, 'UNFULFILLED']);
assert.strictEqual(old[0]['Tgl. Kirim'].getDate(), 24);
assert.strictEqual(old[1].KET, 'FULFILLED');
const now = rows(XLSX.utils.aoa_to_sheet([['No. SO', 'Nama Cust', 'KET'], ['SO-1', 'Cafe', ' UNFULFILLED']]));
assert.strictEqual(now[0]['Nama Cust'], 'Cafe');
const mku = rows(XLSX.utils.aoa_to_sheet([['Sales Order'], [], ['Tgl. Kirim', 'No. SO', 'Nama Customer', 'Keterangan'], ['26-12-2026', 'SO-1', 'Cafe', 'KOSONG']]));
assert.deepStrictEqual([mku[0]['Nama Cust'], mku[0]['Tgl. Kirim'].getDate(), mku[0].KET], ['Cafe', 26, 'UNFULFILLED']);
console.log('ok');
