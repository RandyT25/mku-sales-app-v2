// Splits customers.js (`var CUSTOMERS = {...};`, valid JSON inside) so phones
// can boot without the per-customer purchase history (~80% of the file).
export function splitCustomers(text) {
  const core = JSON.parse(text.slice(text.indexOf('{'), text.lastIndexOf('}') + 1));
  const products = {};
  for (const [rep, data] of Object.entries(core.by_rep || {})) {
    for (const [code, c] of Object.entries(data.customers || {})) {
      (products[rep] ??= {})[code] = { products: c.products, balian: c.balian };
      delete c.products;
      delete c.balian;
    }
  }
  return { core, products };
}
