import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

test('migration 0039 stores a link only and does not replace document save', async () => {
  const [sql, screen, ui, print] = await Promise.all([
    readFile(new URL('../supabase/migrations/0039_po_quote_file.sql', import.meta.url), 'utf8'),
    readFile(new URL('./modules/quotation-purchase.js', import.meta.url), 'utf8'),
    readFile(new URL('./po-quote-ui.js', import.meta.url), 'utf8'),
    readFile(new URL('./quotation-print.js', import.meta.url), 'utf8'),
  ]);
  assert.match(sql, /erp_po_set_quote_file/);
  assert.match(sql, /not in \('admin', 'manager', 'staff'\)/);
  assert.match(sql, /\^https:\/\//);
  assert.doesNotMatch(sql, /create or replace function public\.erp_save_document/);
  assert.match(screen, /erp_po_set_quote_file/);
  assert.match(screen, /quote_file_url/);
  assert.match(ui, /uploadQuotation/);
  assert.doesNotMatch(print, /quote_file_url/);
});

test('only complete HTTPS links can be shown or counted as attached', async () => {
  const { quoteFile, matchesQuoteFilter } = await import('./po-quote-file.js');
  for (const url of [null, 'http://example.invalid', 'javascript:void(0)', 'https://']) {
    const row = { quote_file_url:url };
    assert.equal(quoteFile(row), null);
    assert.equal(matchesQuoteFilter(row, 'attached'), false);
    assert.equal(matchesQuoteFilter(row, 'missing'), true);
  }
  assert.equal(matchesQuoteFilter({quote_file_url:'https://example.invalid/test.pdf'}, 'attached'), true);
});

test('a failed replacement keeps the prior file and a saved removal is explicit', async () => {
  const { quoteDraft } = await import('./po-quote-file.js');
  const draft = quoteDraft({quote_file_url:'https://example.invalid/a',quote_file_name:'a.pdf'});
  draft.uploadFailed();
  assert.equal(draft.changed, false);
  assert.equal(draft.failed, true);
  assert.equal(draft.file.name, 'a.pdf');
  draft.choose(null);
  assert.equal(draft.changed, true);
  assert.equal(draft.failed, false);
  assert.equal(draft.file, null);
  draft.choose({url:'https://example.invalid/b',name:'b.pdf'});
  draft.uploadFailed();
  assert.equal(draft.file.name, 'b.pdf');
});
