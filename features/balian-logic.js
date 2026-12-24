// Pure logic for Intel → Balian. No DOM, no network — scripts/test-balian.mjs
// imports it under plain Node.
//
//   Active  = bought Balian water in one of the latest 2 months of the sales feed.
//   Stopped = bought earlier in the feed, not in those months.
//   Never   = customer in the feed with no Balian water.
// Status and last month use every loaded month; quantities and values use the last 12.

export const STATUS = {
  never:   { label: 'Never',   tone: 'bad' },
  stopped: { label: 'Stopped', tone: 'warn' },
  active:  { label: 'Active',  tone: 'good' },
};
const RECENT_MONTHS = 2;
const SUM_MONTHS = 12;
const DEPOSIT = /deposit|embalas|crate|return bottle|retur/i; // deposit, embalase/embalasi, crates, bottle returns

const norm = v => String(v || '').trim().replace(/\s+/g, ' ').toUpperCase();
export const custKey = (name, area) => norm(name) + '|' + norm(area);
export const pct = (n, d) => (d ? Math.round((n / d) * 1000) / 10 : null);

// Water actually bought. `c.balian` is the pipeline's complete list; older
// customers.js only has the top-50 `products`, used until it is regenerated.
export const balianRows = c => (c.balian || (c.products || []).filter(p => /balian/i.test(p.name)))
  .filter(p => !DEPOSIT.test(p.name));

// Feed entries -> one customer per name + area, with status and per-product totals.
// `months` is CUSTOMERS.months (calendar order, latest last).
export function buildCustomers(entries, months) {
  const recent = new Set(months.slice(-RECENT_MONTHS));
  const by = new Map();
  for (const c of entries) {
    const key = custKey(c.name, c.area);
    if (!by.has(key)) by.set(key, { key, name: c.name, area: c.area || '', group: c.group || '', sales: c.sales, code: c.code, rows: [] });
    by.get(key).rows.push(...balianRows(c));
  }
  return [...by.values()].map(c => {
    const items = new Map();
    let last = -1;
    for (const r of c.rows) {
      const m = months.indexOf(r.month);
      last = Math.max(last, m);
      if (m >= 0 && m < months.length - SUM_MONTHS) continue; // older than the sum window
      const it = items.get(r.name) || { name: r.name, qty: 0, value: 0, last: -1 };
      it.qty += r.qty; it.value += r.value; it.last = Math.max(it.last, m);
      items.set(r.name, it);
    }
    const list = [...items.values()].map(i => ({ ...i, last: months[i.last] || '' })).sort((a, b) => b.value - a.value);
    return { ...c, items: list, lastMonth: months[last] || '',
      qty: list.reduce((n, i) => n + i.qty, 0), value: list.reduce((n, i) => n + i.value, 0),
      status: !c.rows.length ? 'never' : c.rows.some(r => recent.has(r.month)) ? 'active' : 'stopped' };
  });
}

export function counts(customers) {
  const o = { total: customers.length, active: 0, stopped: 0, never: 0, qty: 0, value: 0 };
  for (const c of customers) { o[c.status]++; o.qty += c.qty; o.value += c.value; }
  o.activePct = pct(o.active, o.total);
  return o;
}

// counts() per value of `field` (area, group), biggest first.
export function breakdown(customers, field) {
  const by = new Map();
  for (const c of customers) {
    const k = c[field] || '—';
    if (!by.has(k)) by.set(k, []);
    by.get(k).push(c);
  }
  return [...by].map(([name, list]) => ({ name, ...counts(list) })).sort((a, b) => b.total - a.total || a.name.localeCompare(b.name));
}

export function monthly(customers, months) {
  return months.slice(-SUM_MONTHS).map(month => {
    const o = { month, customers: 0, qty: 0, value: 0 };
    for (const c of customers) {
      const rows = c.rows.filter(r => r.month === month);
      if (!rows.length) continue;
      o.customers++;
      for (const r of rows) { o.qty += r.qty; o.value += r.value; }
    }
    return o;
  });
}

export function byProduct(customers) {
  const by = new Map();
  for (const c of customers) for (const i of c.items) {
    const p = by.get(i.name) || { name: i.name, customers: 0, qty: 0, value: 0 };
    p.customers++; p.qty += i.qty; p.value += i.value;
    by.set(i.name, p);
  }
  return [...by.values()].sort((a, b) => b.value - a.value);
}

// Feedback rows are append-only: newest per rep + customer is the current answer.
export function latestFeedback(rows) {
  const by = new Map();
  for (const r of [...rows].sort((a, b) => b.created_at.localeCompare(a.created_at))) {
    const k = r.rep_id + '|' + custKey(r.customers?.name, r.customers?.area);
    if (!by.has(k)) by.set(k, { ...r, key: custKey(r.customers?.name, r.customers?.area) });
  }
  return [...by.values()];
}

export function topCounts(values, limit = 5) {
  const m = new Map();
  for (const raw of values) {
    const label = String(raw ?? '').trim();
    if (!label) continue;
    const cur = m.get(label.toLowerCase()) || { label, count: 0 };
    cur.count++; m.set(label.toLowerCase(), cur);
  }
  return [...m.values()].sort((a, b) => b.count - a.count || a.label.localeCompare(b.label)).slice(0, limit);
}
