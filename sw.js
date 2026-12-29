// Offline shell: keeps one saved copy of the app's own files so it opens with
// no signal. Network always comes first, so a deploy shows on the next open; an
// earlier cache-first version got phones stuck on old code. Sales data
// (supabase.co) is never touched here. PDFs are only saved when the rep taps
// "Save PDFs for offline" (cache 'pdfs', filled by the page); never from here.
// scripts/test-offline.mjs fails if a file is missing from this list.
const FILES = [
  './', 'styles/app.css', 'manifest.json',
  'logo-mku-mks.png', 'icons/icon-192.png', 'icons/logo-nestle.svg',
  'lib/app-core.js', 'lib/auth.js', 'lib/dashboard-data.js', 'lib/i18n.js',
  'lib/photo-url.js', 'lib/rep-alias.js', 'lib/saved-data.js', 'lib/supabase-client.js',
  'lib/write-queue.js', 'lib/vendor/xlsx.full.min.js',
  'features/admin-actions.js', 'features/announcements.js',
  'features/balian-logic.js', 'features/balian-ui.js',
  'features/competitor-intel.js', 'features/customer-identity.js',
  'features/customer-relations.js', 'features/deals.js',
  'features/rep-profile.js', 'features/samples-logic.js', 'features/samples.js',
  'features/slow-moving-dash.js', 'features/slow-moving-logic.js',
  'features/slow-moving-metrics.js', 'features/slow-moving-ui.js',
  'features/slow-moving.js',
  'data/announcements.js', 'data/products.js', 'data/stock_map.js',
  'data/toolkit.js',
];
const ESM = 'https://esm.sh/'; // supabase-js and the modules it pulls in

// Pages opened from the saved copy: all their files come from it too, so one
// page load never mixes versions.
// ponytail: lost if the browser kills the worker; those pages then go back to
// network first. Boot keeps the worker awake, so only late files are exposed.
// The other direction: pages from a newer deploy than the saved copy never
// fall back to it. Both sets are also lost when a new sw.js takes over.
const savedClients = new Set(), newerClients = new Set();
// Pages stamps every file with its deploy time, a few seconds apart.
const deployed = r => Date.parse(r?.headers.get('last-modified'));
const DEPLOY_GAP = 60000;

self.addEventListener('install', () => self.skipWaiting());
// Must NOT navigate open clients: that forced a reload mid-boot on every update.
self.addEventListener('activate', e => {
  e.waitUntil(
    caches.keys()
      .then(keys => Promise.all(keys.filter(k => k !== 'shell' && k !== 'pdfs').map(k => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

// Sent by index.html after each good boot. Everything is downloaded and checked
// before anything is stored, so a dropped connection or a half-finished deploy
// leaves the previous complete copy in place.
self.addEventListener('message', e => {
  if (e.data?.type === 'save-shell') e.waitUntil(saveShell(e.data.extra || []));
});
async function saveShell(extra) {
  const reqs = [...FILES.map(f => new Request(f, { cache: 'no-cache' })),
    ...[...new Set(extra)].filter(u => u.startsWith(ESM)).map(u => new Request(u))];
  try {
    const got = await Promise.all(reqs.map(fetchWhole));
    if (got.some(r => !r.ok)) throw new Error('bad status');
    const times = got.slice(0, FILES.length).map(deployed).filter(Boolean);
    // A local server dates each file by its last edit, so no check there.
    const local = ['localhost', '127.0.0.1'].includes(new URL(registration.scope).hostname);
    if (!local && Math.max(...times) - Math.min(...times) > DEPLOY_GAP) throw new Error('files from two deploys');
    const c = await caches.open('shell');
    await Promise.all(reqs.map((r, i) => c.put(r, got[i])));
  } catch (err) { console.warn('offline copy not updated:', err); }
}

self.addEventListener('fetch', e => {
  const req = e.request, esm = req.url.startsWith(ESM);
  if (req.method !== 'GET') return;
  if (!esm && !req.url.startsWith(self.registration.scope)) return;
  const url = new URL(req.url);
  if (!esm && url.pathname.endsWith('.pdf')) {
    // '?save' is the page's "Save" download: network only, never the old copy.
    if (url.search !== '?save') e.respondWith(pdf(req));
    return;
  }
  e.respondWith(answer(e, req, esm));
});

// Network first. The 10s limit is for response headers only, so a slow large
// download is never cut off. A Range request answered from the saved copy gets
// the whole file (200), which is allowed.
async function pdf(req) {
  const saved = await caches.open('pdfs').then(c => c.match(req.url, { ignoreSearch: true, ignoreVary: true })).catch(() => {});
  const net = fetch(req);
  if (!saved) return net;
  let timer;
  const late = new Promise((_, no) => { timer = setTimeout(no, 10000, new Error('slow network')); });
  try {
    const res = await Promise.race([net, late]);
    return res.status < 500 ? res : saved;
  } catch { return saved; } finally { clearTimeout(timer); }
}

async function answer(e, req, esm) {
  const nav = req.mode === 'navigate';
  // esm.sh queries pick a different file; ours are only the ?v= cache-buster.
  // Those have the version in the address, so they suit pages of any deploy.
  // Broken storage counts as nothing saved: it must not cost a good network answer.
  const saved = async () => {
    if (!esm && newerClients.has(e.clientId)) return;
    try { return await (await caches.open('shell')).match(nav ? './' : req, { ignoreSearch: !esm, ignoreVary: true }); } catch { /* see above */ }
  };
  if (!nav && savedClients.has(e.clientId)) {
    const hit = await saved();
    if (hit) return hit;
  }
  const net = fetchWhole(req);
  net.catch(() => {}); // may fail after the saved copy was already used
  let timer;
  const late = new Promise((_, no) => { timer = setTimeout(no, nav ? 4000 : 10000, new Error('slow network')); });
  try {
    const res = await Promise.race([net, late]);
    if (res.status < 500) {
      if (nav && deployed(res) - deployed(await saved()) > DEPLOY_GAP) newerClients.add(e.resultingClientId);
      return res;
    }
  } catch { /* offline or too slow: use the saved copy */ } finally { clearTimeout(timer); }
  const hit = await saved();
  if (!hit) return net; // nothing saved yet: keep waiting for the network
  if (nav) savedClients.add(e.resultingClientId);
  return hit;
}

// Reads the body to the end, so a download that stalls halfway counts as slow.
async function fetchWhole(req) {
  const res = await fetch(req);
  await res.clone().arrayBuffer();
  return res;
}
