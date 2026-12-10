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
