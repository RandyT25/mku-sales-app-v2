// Photo columns store the bucket's public-form URL. The buckets are private,
// so screens show a short-lived signed URL instead. Signed URLs are for
// display only: never save one to the database.
const TTL_SECONDS = 12 * 3600;

export function photoPath(url, bucket) {
  try {
    const marker = `/object/public/${bucket}/`;
    const i = url.indexOf(marker);
    // decodeURI, not decodeURIComponent: getPublicUrl() builds these with encodeURI.
    return i === -1 ? null : decodeURI(url.slice(i + marker.length)) || null;
  } catch (e) { return null; }
}

// Map of stored URL -> signed URL. Never throws; a photo that cannot be signed
// is simply missing from the map.
export async function signPhotos(client, bucket, urls) {
  const signed = new Map();
  try {
    const paths = new Map(urls.map(u => [u, photoPath(u, bucket)]).filter(([, p]) => p));
    if (!paths.size) return signed;
    const { data, error } = await client.storage.from(bucket).createSignedUrls([...new Set(paths.values())], TTL_SECONDS);
    if (error) throw error;
    const byPath = new Map(data.filter(d => d.signedUrl && !d.error).map(d => [d.path, d.signedUrl]));
    for (const [u, p] of paths) if (byPath.has(p)) signed.set(u, byPath.get(p));
  } catch (e) { console.warn('signPhotos failed:', e?.message || e); }
  return signed;
}
