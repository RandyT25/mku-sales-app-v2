// splitCustomers + the client's re-attach must reproduce customers.js exactly.
// Usage: node scripts/test-customer-split.mjs [path/to/customers.js]
import fs from 'fs';
import assert from 'assert';
import { splitCustomers } from '../supabase/functions/dashboard-proxy/split.js';

const sample = 'var CUSTOMERS = {"months":["May"],"by_rep":{"A":{"customers":{"1":{"name":"X","total":5,"products":[{"name":"p"}],"balian":[]},"2":{"name":"Y"}}}}};\n';
const file = process.argv[2] || '../MKU-MKS-Area-Dashboard/docs/customers.js';
const src = fs.readFileSync('lib/dashboard-data.js', 'utf8');
const [attach, splitLines] = new Function(src.slice(src.indexOf('const _splitLines'), src.indexOf('// Names, areas and revenue only')) + ';return [_attachProducts, _splitLines]')();

for (const text of [sample, ...(fs.existsSync(file) ? [fs.readFileSync(file, 'utf8')] : [])]) {
  const original = new Function(text + ';return CUSTOMERS')();
  const { core, products } = splitCustomers(text);
  // The client keeps deposits out and samples apart, so expect the same here.
  for (const [rep, byCode] of Object.entries(products))
    for (const code of Object.keys(byCode)) {
      const c = original.by_rep[rep].customers[code];
      Object.assign(c, splitLines(c.products));
    }
  assert(!/"products":\[\{/.test(JSON.stringify(core.by_rep)), 'core still has history');
  const sizes = [JSON.stringify(core).length, JSON.stringify(products).length];
  const { hasProducts, ...merged } = attach(core, JSON.parse(JSON.stringify(products)));
  assert.strictEqual(hasProducts, true);
  assert.deepStrictEqual(JSON.parse(JSON.stringify(merged)), original);
  console.log(`ok: ${text.length} bytes -> core ${sizes[0]}, products ${sizes[1]}`);
}
