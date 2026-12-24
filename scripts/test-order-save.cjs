// The unsent order survives logout/reload, stays with its rep, and view-as never touches it.
const fs = require('fs'), assert = require('assert');
const src = fs.readFileSync('lib/app-core.js', 'utf8');
const code = src.slice(src.indexOf('const orderKey'), src.indexOf('\n}\n', src.indexOf('function loadOrder')) + 3);

const store = {}, els = { 'order-cust': { value: '' }, 'order-notes': { value: '' } };
const app = new Function('localStorage', 'document', `
  const PRODUCTS = [{ id: 'A' }, { id: 'B' }], window = {};
  let currentRep = null, orderItems = {}, orderByUnit = {};
  const onOrderCustInput = () => {}, updateOrderBadge = () => saveOrder();
  ${code}
  return {
    save: saveOrder,
    login(repId, viewing) { currentRep = { repId }; window._viewingAs = viewing; loadOrder(); },
    set(items, byUnit) { orderItems = items; orderByUnit = byUnit; },
    get: () => [orderItems, orderByUnit],
  };`)(
  { getItem: k => store[k] ?? null, setItem: (k, v) => { store[k] = v; }, removeItem: k => { delete store[k]; } },
  { getElementById: id => els[id] });
const fields = () => [els['order-cust'].value, els['order-notes'].value];
const type = (cust, notes) => { els['order-cust'].value = cust; els['order-notes'].value = notes; };

app.login(1);
app.set({ A: 2 }, { A: true }); type('Cafe', 'pagi'); app.save();
const saved = store.mkuv2_order_1;

app.login(2); // other rep sees nothing of rep 1's
assert.deepStrictEqual([app.get(), fields()], [[{}, {}], ['', '']]);
assert.strictEqual(store.mkuv2_order_1, saved);

app.login(1); // round trip
assert.deepStrictEqual([app.get(), fields()], [[{ A: 2 }, { A: true }], ['Cafe', 'pagi']]);

app.login(1, true); // view-as neither reads nor writes
assert.deepStrictEqual([app.get(), fields()], [[{}, {}], ['', '']]);
app.set({ B: 9 }, {}); app.save(); app.set({}, {}); app.save();
assert.strictEqual(store.mkuv2_order_1, saved);

app.login(1);
app.set({}, {}); type('', ''); app.save(); // empty order removes the key
assert(!('mkuv2_order_1' in store));

store.mkuv2_order_1 = JSON.stringify({ items: { A: 1, GONE: 3, B: 0 } }); // unknown ids dropped
app.login(1);
assert.deepStrictEqual(app.get()[0], { A: 1 });
console.log('ok');
