// Loads sales/customer/delivery data through the auth-gated dashboard-proxy
// Edge Function instead of fetching the (now-private) MKU-MKS-Area-Dashboard
// repo directly from the browser. See supabase/functions/dashboard-proxy.
import { supabase } from './supabase-client.js';

const PROXY_URL = 'https://hwgrswtahduyqxfokbwj.supabase.co/functions/v1/dashboard-proxy';

async function _authedFetch(qs, { binary = false } = {}) {
  const { data: { session } } = await supabase.auth.getSession();
  if (!session) throw { code: 'no_session' };
  const resp = await fetch(`${PROXY_URL}?${qs}`, {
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

const _customersPart = async part => JSON.parse(await _authedFetch('type=customers&part=' + part));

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

// Names, areas and revenue only. Purchase history is ~80% of the data and is
// fetched by loadCustomerProducts() when a screen first needs it.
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
  window.CUSTOMERS = window.CUSTOMERS?.hasProducts ? _attachProducts(core, await _customersPart('products')) : core;
}

let _productsPromise = null;
export function loadCustomerProducts() {
  if (window.CUSTOMERS?.hasProducts) return Promise.resolve();
  _productsPromise ||= (async () => {
    if (!window.CUSTOMERS) { await loadCustomers(); window._customersReady = true; }
    if (window.CUSTOMERS.hasProducts) return;
    const products = await _customersPart('products');
    window.CUSTOMERS = _attachProducts(window.CUSTOMERS, products);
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
