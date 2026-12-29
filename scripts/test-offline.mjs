// Offline: sw.js's file list is complete and it picks network or saved copy correctly;
// saved data is shown only to its owner and for 7 days; saved delivery rows stay visible.
import assert from 'node:assert';
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import vm from 'node:vm';

const root = new URL('../', import.meta.url);
const scope = 'https://x.test/app/';
const on = {}, store = new Map(), pdfs = new Map();
let net, timeout = false;
const key = r => new URL(r.url || r, scope).href;
const cache = {
  match: async (r, o) => store.get(o.ignoreSearch ? key(r).split('?')[0] : key(r)),
  put: async (r, v) => store.set(key(r), v),
};
const deleted = [];
const pdfCache = { match: async r => pdfs.get(key(r).split('?')[0]), put: async () => assert.fail('sw.js must not save PDFs') };
const ctx = vm.createContext({
  URL, Set, console: { warn() {} }, clearTimeout() {},
  setTimeout: (f, ms, a) => { if (timeout) queueMicrotask(() => f(a)); },
  Request: class { constructor(u) { this.url = new URL(u, scope).href; } },
  caches: { open: async n => n === 'pdfs' ? pdfCache : cache, keys: async () => ['old', 'shell', 'pdfs'], delete: async k => deleted.push(k) },
  fetch: r => net(r),
  addEventListener: (t, f) => { on[t] = f; },
  registration: { scope }, clients: { claim() {} }, skipWaiting() {},
});
ctx.self = ctx;
vm.runInContext(readFileSync(new URL('sw.js', root), 'utf8'), ctx);

// 1. File list matches the repo.
const files = [...vm.runInContext('FILES', ctx)];
for (const f of files) assert(existsSync(new URL(f, root)), `sw.js lists a missing file: ${f}`);
for (const dir of ['lib', 'features', 'data', 'styles'])
  for (const f of readdirSync(new URL(dir, root), { recursive: true }))
    if (/\.(js|css)$/.test(f)) assert(files.includes(`${dir}/${f}`), `sw.js is missing: ${dir}/${f}`);

// 2. Fetch behaviour.
const at = ms => ({ get: () => new Date(ms).toUTCString() });
const res = (body, status = 200, ms = 1e9) => ({ body, status, ok: status < 300, headers: at(ms), clone: () => ({ arrayBuffer: async () => body }) });
const get = async (url, extra = {}) => {
  let p;
  on.fetch({ request: { url: key(url), method: 'GET', mode: 'cors', ...extra }, clientId: extra.client, resultingClientId: extra.opens, respondWith: x => { p = x; } });
  return p && (await p).body;
};
const save = async extra => { let p; on.message({ data: { type: 'save-shell', extra }, waitUntil: x => { p = x; } }); await p; };
const online = async () => res('new'), offline = async () => { throw new Error('offline'); };
const esm = 'https://esm.sh/a?target=es2022', nav = { mode: 'navigate' };

let waited; on.activate({ waitUntil: x => { waited = x; } }); await waited;
assert.deepEqual(deleted, ['old']);

net = offline;
await assert.rejects(get('lib/auth.js?v=1'), /offline/); // nothing saved yet
net = async () => res('saved');
await save([esm, esm, 'https://evil.test/x.js']);
assert.equal(store.size, files.length + 1);

net = online;
assert.equal(await get('./', { ...nav, opens: 'A' }), 'new');
assert.equal(await get('lib/auth.js?v=2', { client: 'A' }), 'new');
for (const fail of [offline, async () => res('bad', 503)]) {
  net = fail;
  assert.equal(await get('lib/auth.js?v=2', { client: 'A' }), 'saved');
  assert.equal(await get(esm, { client: 'A' }), 'saved');
}
net = async () => ({ status: 200, ok: true, headers: at(1e9), clone: () => ({ arrayBuffer: () => new Promise(() => {}) }) }); // body stalls
timeout = true;
assert.equal(await get('lib/auth.js', { client: 'A' }), 'saved');
timeout = false;
net = offline;
assert.equal(await get('./?x=1', { ...nav, opens: 'B' }), 'saved');
net = online; // signal returns mid-boot: B stays on the saved version, A does not
assert.equal(await get('lib/auth.js?v=2', { client: 'B' }), 'saved');
assert.equal(await get(esm, { client: 'B' }), 'saved');
assert.equal(await get('lib/auth.js?v=2', { client: 'A' }), 'new');

// A save that fails halfway leaves the old copy whole.
net = async r => { if (key(r).endsWith('toolkit.js')) throw new Error('drop'); return res('half'); };
await save([]);
assert.equal(store.get(key('lib/auth.js')).body, 'saved');

// Files from two deploys are not stored together.
net = async r => res('mixed', 200, key(r).endsWith('toolkit.js') ? 2e9 : 1e9);
await save([]);
assert.equal(store.get(key('lib/auth.js')).body, 'saved');

// A page from a newer deploy never gets files from the older saved copy.
net = async () => res('next deploy', 200, 2e9);
assert.equal(await get('./', { ...nav, opens: 'C' }), 'next deploy');
net = offline;
await assert.rejects(get('lib/auth.js', { client: 'C' }), /offline/);
assert.equal(await get(esm, { client: 'C' }), 'saved'); // version is in the address

// Broken storage never costs a good network answer.
net = online;
const open = ctx.caches.open;
ctx.caches.open = async () => { throw new Error('storage'); };
assert.equal(await get('./', { ...nav, opens: 'D' }), 'new');
assert.equal(await get('MKU%20Price%20List.pdf', nav), 'new');
ctx.caches.open = open;

// Left alone entirely.
net = online;
assert.equal(await get('https://abc.supabase.co/rest/v1/reps'), undefined);
assert.equal(await get('lib/auth.js', { method: 'POST' }), undefined);
assert.equal(await get('MKU Price List.pdf?save'), undefined); // the Save download

// PDFs: network first, saved copy only when the network fails.
const pl = 'MKU%20Price%20List.pdf';
assert.equal(await get(pl, nav), 'new');
net = offline;
await assert.rejects(get(pl, nav), /offline/); // not saved
timeout = true; net = online;
assert.equal(await get(pl, nav), 'new'); // nothing saved: no time limit
timeout = false;
pdfs.set(key(pl), res('kept'));
assert.equal(await get(pl, nav), 'new');
assert.equal(await get(pl, { cache: 'default' }), 'new');
for (const fail of [offline, async () => res('bad', 503)]) {
  net = fail;
  assert.equal(await get(pl, nav), 'kept');
  assert.equal(await get(pl), 'kept'); // Share, Range
}
net = () => new Promise(() => {}); // no headers
timeout = true;
assert.equal(await get(pl, nav), 'kept');
timeout = false;
net = async () => ({ ...res('big'), clone: () => assert.fail('PDF body must not be waited for') });
assert.equal(await get(pl, nav), 'big');

// The Save button's list and sizes match the linked, existing files.
const html = readFileSync(new URL('index.html', root), 'utf8');
const sizes = vm.runInNewContext(`(${readFileSync(new URL('lib/app-core.js', root), 'utf8').match(/const PDF_BYTES = (\{[\s\S]*?\});/)[1]})`);
for (const [, f] of html.matchAll(/href="([^"]+\.pdf)"/g)) assert(f in sizes, `not saved for offline: ${f}`);
for (const [f, n] of Object.entries(sizes))
  assert(Math.abs(statSync(new URL(encodeURI(f), root)).size - n) < n * 0.1, `update PDF_BYTES: ${f}`);
// 3. Saved data: same owner, checked with the server in the last 7 days.
const sd = vm.createContext({ console, setTimeout });
sd.window = sd;
vm.runInContext(readFileSync(new URL('lib/saved-data.js', root), 'utf8'), sd);
const day = 864e5, now = Date.now(), usable = (rec, owner, days) => sd.SavedData.usable(rec, owner, now - days * day, now);
assert.equal(usable({ owner: 'a' }, 'a', 6), true);
assert.equal(usable({ owner: 'a' }, 'a', 8), false);
assert.equal(usable({ owner: 'a' }, 'b', 0), false);
assert.equal(usable({ owner: null }, null, 0), false); // signed out
assert.equal(usable(undefined, 'a', 0), false);
assert.equal(sd.SavedData.usable({ owner: 'a' }, 'a', undefined, now), false); // never checked

// 4. Delivery rows saved on an earlier day: shown as of that day, hidden without it.
const core = readFileSync(new URL('lib/app-core.js', root), 'utf8');
const fn = name => core.match(new RegExp(`function ${name}\\([\\s\\S]*?\\n}`))[0];
const fj = { };
const [stale, flag, note] = new Function('window', '_fjLookupRevenue', `
  ${core.match(/const _savedDay = .*/)[0]}
  ${['_fjToday', '_parseFJDate', 'isFJStale', '_fjFlagPartialUnfulfilled', '_fjSavedNote'].map(fn).join('\n')}
  return [isFJStale, _fjFlagPartialUnfulfilled, _fjSavedNote];`)(fj, () => ({ value: 1, tier: 'exact' }));
for (const ago of [1, 3]) {
  const saved = new Date(); saved.setDate(saved.getDate() - ago); saved.setHours(17, 40);
  const lines = [{ delivery_date: new Date(saved), ket: 'UNFULFILLED', nama_brg: 'x', qty_so: 1 }];
  fj._fjSavedAt = 0;
  assert.deepEqual([stale(lines), flag(lines).length, note()], [true, 0, '']);
  fj._fjSavedAt = +saved;
  assert.deepEqual([stale(lines), flag(lines).length], [false, 1]);
  assert.match(note(), new RegExp(`Delivery file saved ${saved.getDate()} \\w{3}, not today's`));
}
fj._fjSavedAt = now;
assert.equal(note(), ''); // saved today

// 5. index.html's boot script: a saved boot updates in the background, and delivery
// files that exist but can't be fetched never replace the saved rows.
const script = html.split('<script>').map(s => s.split('</script>')[0]).find(s => s.includes('function _bootAuth')).replace('_boot().catch(_dataFailed);', '');
for (const ric of [undefined, (f, o) => { assert(o.timeout > 0); f(); }]) {
  const calls = [], puts = [];
  const w = vm.createContext({
    console: { warn() {}, error() {} }, Date, setInterval() {}, clearInterval() {}, setTimeout: f => f(), requestIdleCallback: ric,
    document: { getElementById: () => null }, _showLogin() {}, buildLogin() {}, XLSX: {}, _usingSaved: true,
    _refreshCurrentScreen: () => calls.push('refresh'),
    SavedData: { gen: () => 0, get: async () => ({ at: 5, value: [['saved'], []] }), put: k => puts.push(k) },
    DashboardData: { loadCustomers: async o => { calls.push(o.saved); return 1; } },
  });
  w.window = w;
  vm.runInContext(script, w);
  w._showLogin = () => {};
  w._bootAuth();
  await new Promise(r => setTimeout(r, 5));
  assert.deepEqual(calls, [true, 'refresh']);
  const today = new Date().getDate(), bad = async () => { throw { status: 502 }; };
  for (const [list, file] of [[bad, bad], [async () => [`MKU ${today}.xlsx`], bad]]) {
    Object.assign(w.DashboardData, { listFJFiles: list, loadFJExcel: file });
    await w._reloadFJ(true);
    assert.deepEqual([w._fjNetErr, w.FJ_MKU[0], w._fjSavedAt, puts.length], [true, 'saved', 5, 0]);
  }
  w.DashboardData.listFJFiles = async () => []; // really nothing uploaded
  await w._reloadFJ(true);
  assert.deepEqual([w._fjNetErr, puts.length], [false, 1]);
}

// 6. Write queue: each rep's items are sent only in that rep's session.
let user = 'A', items = [
  { id: 1, owner: 'A', type: 'a', payload: {} }, { id: 2, owner: 'B', type: 'b', payload: {} },
  { id: 3, type: 'old-a', payload: { rep_id: 'repA' } }, { id: 4, type: 'old-b', payload: { repId: 'repB' } },
  { id: 5, type: 'old', payload: {} }, { id: 6, owner: null, type: 'nobody', payload: {} }, { id: 7, owner: 'A', type: 'a2', payload: {} },
];
const wq = vm.createContext({ console, _sdOwner: () => user, currentRep: { repId: 'repB' } });
wq.window = wq;
vm.runInContext(readFileSync(new URL('lib/write-queue.js', root), 'utf8'), wq);
Object.assign(wq, { _wqGetAll: async () => items, _wqRemove: async id => { items = items.filter(i => i.id !== id); } });
const drain = async (who, during = () => {}) => {
  const sent = [];
  user = who; wq.currentRep = who && { repId: 'rep' + who };
  await wq.WriteQueue.drain(async i => { sent.push(i.type); during(); });
  return sent.join();
};
assert.equal(await drain('A', () => { user = 'B'; wq.currentRep = { repId: 'repB' }; }), 'a,b,old-b,old'); // B signs in after A's first item
assert.equal(items.map(i => i.type).join(), 'old-a,nobody,a2'); // kept
assert.equal(await drain(null), '');
assert.equal(await wq.WriteQueue.pending(), 0);
assert.equal(await drain('A'), 'old-a,a2');
console.log('offline: all passed');
