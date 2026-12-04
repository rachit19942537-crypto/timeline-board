// Each page holds its own cache. Signed URLs stay in memory and expire after five minutes.
export function companyForPreview(storage) {
  const cache = new Map();
  const expiresIn = 300;
  async function image(id, path) {
    if (!path) return null;
    const key = JSON.stringify([id, path]);
    const now = Date.now();
    const cached = cache.get(key);
    if (cached && now < cached.refreshAt) return cached.request;
    const request = (async () => {
      try {
        const { data, error } = await storage.from('erp-quotation-files').createSignedUrl(path, expiresIn);
        return error ? null : data?.signedUrl || null;
      } catch {
        return null;
      }
    })();
    cache.set(key, { request, refreshAt: now + (expiresIn - 30) * 1000 });
    const url = await request;
    if (!url && cache.get(key)?.request === request) cache.delete(key);
    return url;
  }
  return async (company) => {
    const [signature_url, stamp_url] = await Promise.all([
      image(company.id, company.signature_path),
      image(company.id, company.stamp_path),
    ]);
    return { ...company, signature_url, stamp_url };
  };
}
