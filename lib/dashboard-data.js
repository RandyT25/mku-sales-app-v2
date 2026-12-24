// Loads sales/customer/delivery data through the auth-gated dashboard-proxy
// Edge Function instead of fetching the (now-private) MKU-MKS-Area-Dashboard
// repo directly from the browser. See supabase/functions/dashboard-proxy.
import { supabase } from './supabase-client.js';

const PROXY_URL = 'https://hwgrswtahduyqxfokbwj.supabase.co/functions/v1/dashboard-proxy';

async function _authedFetch(qs, { binary = false, timeout = 0 } = {}) {
  const { data: { session } } = await supabase.auth.getSession();
  if (!session) throw { code: 'no_session' };
  const abort = new AbortController(); // also cuts off a stalled body
  if (timeout) setTimeout(() => abort.abort(), timeout);
  const resp = await fetch(`${PROXY_URL}?${qs}`, {
    signal: abort.signal,
    headers: { Authorization: `Bearer ${session.access_token}` },
    cache: 'no-store',
  });
  if (!resp.ok) throw { code: 'proxy_error', status: resp.status };
  return binary ? resp.arrayBuffer() : resp.text();
}

export async function hasSession() {
  const { data: { session } } = await supabase.auth.getSession();
  return !!session;
}

// Executes fetched JS text in true global scope — same effect as the old
// <script src="...github.io/.../data_sales.js"> loading (const RAW=…,
// var CUSTOMERS=… land as bare-identifier globals either way), just sourced
// from the proxy response body instead of a public URL, since a plain
// <script src> tag can't carry an Authorization header.
//
// data_sales.js declares its top-level variable with `const` — fine the
// first time, but re-injecting a second <script> tag with the same `const
// RAW = ...` throws "Identifier 'RAW' has already been declared" (top-level
// let/const in classic scripts share one lexical record across every
// <script> tag in the document, unlike var). Since a refresh needs to run
// this exact code more than once per page load (manual refresh button,
// reconnect, resume-from-background — see _refreshCurrentScreen in
// lib/app-core.js), rewrite the leading `const`/`let` declaration into a
// plain `window.X = ` assignment before executing — safe to repeat any
// number of times, and still lands as both a bare global identifier and a
// window property either way.
export function runInlineScript(code) {
  const rewritten = code.replace(/^(const|let|var)\s+(\w+)\s*=/, 'window.$2 =');
  const s = document.createElement('script');
  s.textContent = rewritten;
  document.head.appendChild(s);
  document.head.removeChild(s); // execution is synchronous for non-src scripts
}

function _sanitizeRawSO() {
  if (window.RAW && Array.isArray(window.RAW.so)) {
    const seen = new Set();
    window.RAW.so = window.RAW.so.filter(r => {
      const key = `${r.date || ''}|${r.no_so || ''}|${r.product || ''}|${r.so_pcs || 0}|${r.unit || ''}|${r.revenue || 0}|${r.customer || ''}|${r.sales || ''}`;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
  }
}

export async function loadSales() {
  // No data.js fallback: that file is ~41 MB and froze phones when the
  // primary fetch hiccuped. Fail instead and let the Retry button handle it.
  runInlineScript(await _authedFetch('type=jsfile&file=data_sales.js'));
  _sanitizeRawSO();
}

const _customersPart = async (part, year) =>
  JSON.parse(await _authedFetch('type=customers&part=' + part + (year ? '&year=' + year : ''),
    // Only older years time out: they must never hold up the current one.
    { timeout: year ? (part === 'core' ? 20_000 : 60_000) : 0 }));

// Empty-bottle returns and crate deposits are not products; no screen shows them.
// Samples are not purchases, so they are kept apart from `products`.
const _splitLines = lines => {
  const real = (lines || []).filter(l => !/deposit/i.test(l.name));
  return { products: real.filter(l => !/sample/i.test(l.name)), samples: real.filter(l => /sample/i.test(l.name)) };
};

function _attachProducts(core, products) {
  for (const [rep, byCode] of Object.entries(products)) {
    for (const [code, extra] of Object.entries(byCode)) {
      const c = core.by_rep?.[rep]?.customers?.[code];
      if (c) Object.assign(c, extra, _splitLines(extra.products));
    }
  }
  // New object identity: app-core's flattened-customer cache keys on it.
  return { ...core, hasProducts: true };
}

// Older years into `cache` (year -> core). Returns those to merge, newest first.
async function _loadOlder(current, cache, withProducts, get) {
  const years = (current.years || []).filter(y => y !== current.year).sort((a, b) => b - a);
  let failed = false;
  await Promise.all(years.map(async year => {
    try {
      let core = cache.get(year);
      if (!core) {
        core = await get('core', year);
        // A proxy that ignores `year` answers with the current file.
        if (core.year !== year) throw new Error(`asked for ${year}, got ${core.year}`);
        cache.set(year, core);
      }
      if (withProducts && !core.hasProducts) cache.set(year, _attachProducts(core, await get('products', year)));
    } catch (e) {
      failed = true;
      console.warn('customer history', year, e);
    }
  }));
  // A year without its history would read as "never bought", so leave it out until it loads.
  return { older: years.map(y => cache.get(y)).filter(c => c && (!withProducts || c.hasProducts)), failed };
}

const _balianLines = c => c.balian || (c.products || []).filter(p => /balian/i.test(p.name));

// An older year's customer: months become "December 2026", and `total` (current year only) is 0.
function _asOlder(c, year) {
  const at = m => m && `${m} ${year}`;
  const out = { ...c, total: 0, last_month: at(c.last_month),
    monthly: Object.fromEntries(Object.entries(c.monthly || {}).map(([m, v]) => [at(m), v])) };
  for (const k of ['products', 'samples', 'balian'])
    if (c[k]) out[k] = c[k].map(line => ({ ...line, month: at(line.month) }));
  return out;
}

// Current year + older cores (newest first), matched by rep + customer code. Mutates neither.
function _mergeYears(current, older) {
  if (!current.year) return current;
  const by_rep = { ...current.by_rep };
  let months = current.months || [];
  for (const core of older) {
    months = [...(core.months || []).map(m => `${m} ${core.year}`), ...months];
    for (const [rep, data] of Object.entries(core.by_rep || {})) {
      const customers = { ...by_rep[rep]?.customers };
      for (const [code, raw] of Object.entries(data.customers || {})) {
        const old = _asOlder(raw, core.year), cur = customers[code];
        if (!cur) { customers[code] = old; continue; }
        const c = customers[code] = { ...cur, monthly: { ...old.monthly, ...cur.monthly }, last_month: cur.last_month || old.last_month };
        for (const k of ['products', 'samples']) if (cur[k] || old[k]) c[k] = [...(cur[k] || []), ...(old[k] || [])];
        if (cur.balian || old.balian) c.balian = [..._balianLines(cur), ..._balianLines(old)];
      }
      by_rep[rep] = { ...data, ...by_rep[rep], customers };
    }
  }
  return { ...current, by_rep, months, loadedYears: [current.year, ...older.map(c => c.year)] };
}

// Names, areas and revenue only. Purchase history is ~80% of the data and is
// fetched by loadCustomerProducts() when a screen first needs it.
let _current = null; // newest year on its own; window.CUSTOMERS is it plus the older years
const _olderYears = new Map(); // successes only, so a failed year is retried on the next load

async function _publish(current) {
  const { older, failed } = await _loadOlder(current, _olderYears, !!current.hasProducts, _customersPart);
  _current = current;
  window.CUSTOMERS = _mergeYears(current, older);
  if (failed) window.showToast?.('Could not load older sales history');
}

export async function loadCustomers() {
  let core;
  try {
    core = await _customersPart('core');
  } catch (e) {
    if (e.status !== 400) throw e;
    // Proxy not redeployed yet: fall back to the full file.
    runInlineScript(await _authedFetch('type=jsfile&file=customers.js'));
    for (const r of Object.values(window.CUSTOMERS.by_rep || {}))
      for (const c of Object.values(r.customers || {})) Object.assign(c, _splitLines(c.products));
    window.CUSTOMERS.hasProducts = true;
    return;
  }
  // A refresh keeps history if this session already had it.
  await _publish(window.CUSTOMERS?.hasProducts ? _attachProducts(core, await _customersPart('products')) : core);
}

let _productsPromise = null;
export function loadCustomerProducts() {
  if (window.CUSTOMERS?.hasProducts) return Promise.resolve();
  _productsPromise ||= (async () => {
    if (!window.CUSTOMERS) { await loadCustomers(); window._customersReady = true; }
    if (window.CUSTOMERS.hasProducts) return;
    const products = await _customersPart('products');
    await _publish(_attachProducts(_current, products));
  })().finally(() => { _productsPromise = null; });
  return _productsPromise;
}

export async function loadFJExcel(filename) {
  return _authedFetch('type=fj&file=' + encodeURIComponent(filename), { binary: true });
}

// Lists uploads/ so the caller can check which delivery files actually exist
// before fetching, instead of guessing forward through several dates.
export async function listFJFiles() {
  return JSON.parse(await _authedFetch('type=list'));
}

window.DashboardData = { hasSession, runInlineScript, loadSales, loadCustomers, loadCustomerProducts, loadFJExcel, listFJFiles };
