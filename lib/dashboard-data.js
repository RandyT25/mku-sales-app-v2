// Loads sales/customer/delivery data through the auth-gated dashboard-proxy
// Edge Function instead of fetching the (now-private) MKU-MKS-Area-Dashboard
// repo directly from the browser. See supabase/functions/dashboard-proxy.
import { supabase } from './supabase-client.js';

const PROXY_URL = 'https://hwgrswtahduyqxfokbwj.supabase.co/functions/v1/dashboard-proxy';

// Limited as a whole: with an expired session and no signal, getSession() alone
// can take 30s. Text answers are also kept on the phone, keyed by query string.
async function _authedFetch(qs, { binary = false, timeout = 90_000 } = {}) {
  const gen = window.SavedData.gen();
  const abort = new AbortController(); // also cuts off a stalled body
  let timer;
  const late = new Promise((_, no) => {
    timer = setTimeout(() => { no(new Error('timeout: ' + qs)); abort.abort(); }, timeout);
  });
  const load = async () => {
    const { data: { session } } = await supabase.auth.getSession();
    if (!session) throw { code: 'no_session' };
    const resp = await fetch(`${PROXY_URL}?${qs}`, {
      signal: abort.signal,
      headers: { Authorization: `Bearer ${session.access_token}` },
      cache: 'no-store',
    });
    if (!resp.ok) throw { code: 'proxy_error', status: resp.status };
    if (binary) return resp.arrayBuffer();
    const text = await resp.text();
    window.SavedData.put(qs, text, gen);
    return text;
  };
  try { return await Promise.race([load(), late]); } finally { clearTimeout(timer); }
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

const SALES = 'type=jsfile&file=data_sales.js';
let _salesText = null; // what window.RAW was made from

// `saved`: use only the copy on this phone; returns when it was saved, or null if
// there is none. Otherwise always downloads, and throws if that fails.
export async function loadSales({ saved } = {}) {
  // No data.js fallback: that file is ~41 MB and froze phones when the
  // primary fetch hiccuped. Fail instead and let the Retry button handle it.
  const rec = saved ? await window.SavedData.get(SALES) : { value: await _authedFetch(SALES) };
  if (!rec) return null;
  if (rec.value !== _salesText) {
    runInlineScript(rec.value);
    _sanitizeRawSO();
    _salesText = rec.value;
  }
  if (window.RAW?.latest) return rec.at;
  if (saved) return null;
  throw new Error('sales file has no data');
}

const HOUR = 3600e3, WEEK = 7 * 24 * HOUR;
const _custQs = (part, year) => 'type=customers&part=' + part + (year ? '&year=' + year : '');
const CORE = _custQs('core'), PRODUCTS = _custQs('products');

// An older year never changes much: the saved copy does for a week, or for any
// time with `saved`, which never downloads.
async function _yearText(part, year, saved) {
  const rec = await window.SavedData.get(_custQs(part, year));
  if (rec && (saved || Date.now() - rec.at < WEEK)) return rec.value;
  if (saved) throw new Error('not saved'); // don't hold up the saved screens
  // Shorter limit: older years must never hold up the current one.
  return _authedFetch(_custQs(part, year), { timeout: part === 'core' ? 20_000 : 60_000 });
}
const _customersPart = async (part, year, saved) => JSON.parse(await _yearText(part, year, saved));

// Current year's purchase history to go with `core` (text). A saved copy counts
// only if it was downloaded for that same core.
async function _productsText(core, maxAge) {
  const rec = await window.SavedData.get(PRODUCTS);
  if (rec && maxAge === Infinity) return rec.value;
  if (rec && Date.now() - rec.at < maxAge && (await window.SavedData.get('products-for'))?.value === core) return rec.value;
  const gen = window.SavedData.gen();
  const text = await _authedFetch(PRODUCTS);
  window.SavedData.put('products-for', core, gen);
  return text;
}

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
let _shown = {}; // {core, products} texts it was made from, to skip parsing the same again; `failed`: a year is missing
const _olderYears = new Map(); // successes only, so a failed year is retried on the next load

// With `base`, does nothing if newer data than that was shown meanwhile.
async function _publish(current, shown, saved, base) {
  const { older, failed } = await _loadOlder(current, _olderYears, !!current.hasProducts, (part, year) => _customersPart(part, year, saved));
  if (base && _current !== base) return;
  _current = current;
  _shown = { ...shown, failed };
  window.CUSTOMERS = _mergeYears(current, older);
  if (failed) window.showToast?.('Could not load older sales history');
}

// `saved`: only the copy on this phone, whatever its age; throws if there is none.
// Returns when the data was downloaded, 0 if an older year is missing (so the caller asks again soon).
export async function loadCustomers({ saved } = {}) {
  let core, at = Date.now();
  if (saved) {
    const rec = await window.SavedData.get(CORE);
    if (!rec) throw new Error('no saved customers');
    core = rec.value; at = rec.at;
  } else try {
    core = await _authedFetch(CORE);
  } catch (e) {
    if (e.status !== 400) throw e;
    // Proxy not redeployed yet: fall back to the full file.
    runInlineScript(await _authedFetch('type=jsfile&file=customers.js'));
    for (const r of Object.values(window.CUSTOMERS.by_rep || {}))
      for (const c of Object.values(r.customers || {})) Object.assign(c, _splitLines(c.products));
    window.CUSTOMERS.hasProducts = true;
    return at;
  }
  // A refresh keeps history if this session already had it.
  const products = window.CUSTOMERS?.hasProducts ? await _productsText(core, saved ? Infinity : HOUR) : null;
  if (!_shown.failed && core === _shown.core && (!products || products === _shown.products)) return at;
  const parsed = JSON.parse(core);
  await _publish(products ? _attachProducts(parsed, JSON.parse(products)) : parsed, { core, products }, saved);
  return _shown.failed ? 0 : at;
}

let _productsPromise = null;
export function loadCustomerProducts() {
  if (window.CUSTOMERS?.hasProducts) return Promise.resolve();
  _productsPromise ||= (async () => {
    if (!window.CUSTOMERS) { await loadCustomers({ saved: window._usingSaved }); window._customersReady = true; }
    while (!window.CUSTOMERS.hasProducts) { // again if a refresh brought newer customers meanwhile
      const core = _shown.core, current = _current, saved = window._usingSaved;
      const products = await _productsText(core, saved ? Infinity : HOUR);
      if (_current === current) await _publish(_attachProducts(current, JSON.parse(products)), { core, products }, saved, current);
    }
  })().finally(() => { _productsPromise = null; });
  return _productsPromise;
}

// Downloads what the screens have not asked for yet, one file at a time and
// without parsing it, so every customer's history opens offline. True once
// everything is really on the phone.
let _offlinePromise = null;
export function saveForOffline() {
  _offlinePromise ||= (async () => {
    const core = await window.SavedData.get(CORE);
    if (!core || !_current) return false;
    await _productsText(core.value, WEEK);
    const older = (_current.years || []).filter(y => y !== _current.year);
    for (const year of older) for (const part of ['core', 'products']) await _yearText(part, year);
    const keys = ['rep', SALES, PRODUCTS, ...older.flatMap(y => [_custQs('core', y), _custQs('products', y)])];
    for (const key of keys) if (!await window.SavedData.get(key)) return false;
    return true;
  })().catch(e => { console.warn('saveForOffline', e); return false; })
    .finally(() => { _offlinePromise = null; });
  return _offlinePromise;
}

export async function loadFJExcel(filename) {
  return _authedFetch('type=fj&file=' + encodeURIComponent(filename), { binary: true });
}

// Lists uploads/ so the caller can check which delivery files actually exist
// before fetching, instead of guessing forward through several dates.
export async function listFJFiles() {
  return JSON.parse(await _authedFetch('type=list'));
}

window.DashboardData = { hasSession, runInlineScript, loadSales, loadCustomers, loadCustomerProducts, saveForOffline, loadFJExcel, listFJFiles };
