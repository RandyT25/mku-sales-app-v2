// Run: node --test scripts/test-photo-url.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { photoPath, signPhotos } from '../lib/photo-url.js';

const base = 'https://x.supabase.co/storage/v1/object/public/';
const url = (bucket, path) => encodeURI(`${base}${bucket}/${path}`); // same as getPublicUrl()
const client = reply => ({ storage: { from: () => ({ createSignedUrls: async (paths, ttl) => reply(paths, ttl) }) } });

test('photoPath', () => {
  assert.equal(photoPath(url('rep-photos', 'r1/1-my photo.jpg'), 'rep-photos'), 'r1/1-my photo.jpg');
  assert.equal(photoPath(url('rep-photos', 'r1/50%23 a.jpg'), 'rep-photos'), 'r1/50%23 a.jpg');
  assert.equal(photoPath(url('rep-photos', 'r1/a.jpg'), 'intel-photos'), null);
  assert.equal(photoPath(null, 'rep-photos'), null);
  assert.equal(photoPath(base + 'rep-photos/r1/bad%.jpg', 'rep-photos'), null);
});

test('signPhotos maps stored URLs, skips the unsignable', async () => {
  const good = url('intel-photos', 'r1/a b.jpg'), gone = url('intel-photos', 'r1/gone.jpg');
  const map = await signPhotos(client((paths, ttl) => {
    assert.deepEqual(paths, ['r1/a b.jpg', 'r1/gone.jpg']);
    assert.equal(ttl, 43200);
    return { data: [{ path: paths[1], signedUrl: null, error: 'not found' }, { path: paths[0], signedUrl: 'signed-a', error: null }], error: null };
  }), 'intel-photos', [good, null, gone, good, url('rep-photos', 'x.jpg'), base + 'intel-photos/%.jpg']);
  assert.deepEqual([...map], [[good, 'signed-a']]);
});

test('signPhotos never throws', async () => {
  const u = [url('rep-photos', 'a.jpg')];
  assert.equal((await signPhotos(client(() => ({ data: null, error: new Error('denied') })), 'rep-photos', u)).size, 0);
  assert.equal((await signPhotos(client(() => { throw new Error('offline'); }), 'rep-photos', u)).size, 0);
  assert.equal((await signPhotos(client(() => assert.fail('no call expected')), 'rep-photos', [null])).size, 0);
});
