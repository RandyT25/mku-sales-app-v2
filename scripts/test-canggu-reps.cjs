// Canggu 1 (Taufik) and Canggu 2 (Iwan, filed as "Taufik 2") must never mix.
const assert = require('assert'), fs = require('fs'), vm = require('vm');
const src = fs.readFileSync(__dirname + '/../lib/app-core.js', 'utf8');
const cut = (a, b) => src.slice(src.indexOf(a), src.indexOf(b));
const ctx = { CUSTOMERS: { by_rep: { 'Taufik 2': { customers: { a: { name: 'Cafe Canggu' } } } } } };
vm.createContext(ctx);
vm.runInContext(cut('const REP_CONFIG', '\n];') + '\n];\n' + cut('function salesNameMatches', '// Groups raw spreadsheet') +
  cut('function _norm(', 'function getTodaySO') + ';this.R=REP_CONFIG;this.s=salesNameMatches;this.o=repOrderMatches', ctx);
const by = n => ctx.R.find(r => r.name === n), iwan = by('Iwan'), taufik = by('Taufik');
const order = (r, sales, cust) => ctx.o(sales, cust, null, r.name, r.aliases);
assert(order(iwan, 'TAUFIK 2', 'x') && !order(taufik, 'TAUFIK 2', 'x'));
assert(order(taufik, 'Taufik 1', 'x') && !order(iwan, 'Taufik 1', 'x'));
assert(order(iwan, 'Dewi Kristiani', 'Cafe Canggu'), 'Canggu order filed under the old name');
assert(!order(iwan, 'Dewi Kristiani', 'Nusa Hotel'), 'Nusa Dua order stays with Dewi');
assert(ctx.s('Dewi Kristiani', 'Iwan', iwan.aliases, 'CANGGU 2') && ctx.s('TAUFIK 2', 'Iwan', iwan.aliases, 'CANGGU 2'));
console.log('ok');
