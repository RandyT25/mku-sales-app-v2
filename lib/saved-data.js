// Last downloaded data, kept on the phone so the app opens with no signal.
// Same hand-rolled IndexedDB style as lib/write-queue.js, in its own database.
// Records are {key, owner, at, value}. The 'rep' record is written after every
// successful server check, so its `at` is the time of the last one.
// Classic global script: index.html, lib/auth.js and lib/dashboard-data.js use it.
const _SD_MAX_AGE = 7 * 864e5;

// Only for the rep who downloaded it, and only within 7 days of the last server check.
function usable(rec, owner, lastCheckAt, now) {
  return !!rec && !!owner && rec.owner === owner && now - lastCheckAt <= _SD_MAX_AGE;
}

// Signed-in user id, read without network. null = no session on this phone.
function _sdOwner() {
  try { return JSON.parse(localStorage.getItem('mkuv2-auth'))?.user?.id || null; } catch (e) { return null; }
}

let _sdGen = 0; // goes up on clear(), so a download that began before it is not written after it
let _sdPersistAsked = false;

// Runs fn(store, done) in one transaction. Never throws and never hangs: storage
// trouble (quota, private mode, a stuck database) only costs the offline copy.
function _sdRun(mode, fn) {
  const work = new Promise((resolve, reject) => {
    const open = indexedDB.open('mkuv2-saved', 1);
    open.onupgradeneeded = () => open.result.createObjectStore('records', { keyPath: 'key' });
    open.onerror = () => reject(open.error);
    open.onsuccess = () => {
      const db = open.result;
      let result;
      try {
        const tx = db.transaction('records', mode);
        tx.oncomplete = () => { db.close(); resolve(result); };
        tx.onabort = () => { db.close(); reject(tx.error); };
        fn(tx.objectStore('records'), r => { result = r; });
      } catch (e) { db.close(); reject(e); }
    };
  });
  const stuck = new Promise((_, reject) => setTimeout(reject, 8000, new Error('storage timeout')));
  return Promise.race([work, stuck]).catch(e => { console.warn('SavedData:', e); });
}

// The record for `key`, or null. Finding data that may no longer be shown deletes all of it.
async function sdGet(key) {
  const found = await _sdRun('readonly', (store, done) => {
    const rec = store.get(key), check = store.get('rep');
    check.onsuccess = () => done({ rec: rec.result, checkedAt: check.result?.at });
  });
  if (!found?.rec) return null;
  if (usable(found.rec, _sdOwner(), found.checkedAt, Date.now())) return found.rec;
  await sdClear();
  return null;
}

// Pass `gen` from before the download started.
async function sdPut(key, value, gen = _sdGen) {
  await _sdRun('readwrite', store => {
    const owner = _sdOwner();
    if (owner && gen === _sdGen) store.put({ key, owner, at: Date.now(), value });
  });
  if (!_sdPersistAsked) { _sdPersistAsked = true; navigator.storage?.persist?.().catch(() => {}); }
}

function sdClear() {
  _sdGen++;
  return _sdRun('readwrite', store => { store.clear(); });
}

window.SavedData = { get: sdGet, put: sdPut, clear: sdClear, usable, gen: () => _sdGen };
