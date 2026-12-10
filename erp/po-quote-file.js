export function quoteFile(row) {
  const url = row?.quote_file_url;
  if (typeof url !== 'string' || !url.startsWith('https://')) return null;
  try {
    if (!new URL(url).hostname) return null;
  } catch { return null; }
  return { url, name: row.quote_file_name || 'ใบเสนอราคา' };
}

export function matchesQuoteFilter(row, filter) {
  return !filter || Boolean(quoteFile(row)) === (filter === 'attached');
}

// A failed replacement retains the last successful choice, including an explicit removal.
export function quoteDraft(row) {
  const existing = quoteFile(row);
  let file = existing, failed = false;
  return {
    get file() { return file; },
    get failed() { return failed; },
    get changed() { return file?.url !== existing?.url || file?.name !== existing?.name; },
    choose(next) { file = next; failed = false; },
    uploadFailed() { failed = true; },
  };
}
