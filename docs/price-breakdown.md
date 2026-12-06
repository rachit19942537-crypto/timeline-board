# แตกราคา (price breakdown) in the ERP

The old "ระบบแตกราคา" site (Google Sheets + Apps Script) now runs inside the ERP: menu **ใบเสนอราคา → แตกราคา**
(`#/price/breakdown`). Same screens, words and behaviour; ERP sign-in, ERP rights, data in Supabase.

## How it is built

| Part | File |
| --- | --- |
| The old one-file app with the ERP skin; its server calls replaced | `price-breakdown.html` |
| ERP module: shows the page in an iframe, mirrors its address, asks before leaving unsaved work | `erp/modules/price.js` |
| The old calls (`bootstrap`, `saveContract`, `saveRows`, …) answered by Supabase | `erp/price-api.js` |
| Price math, row mapping, role mapping (shared by page, adapter, importer, tests) | `erp/price-data.js` |
| Tables, rights, functions, picture bucket | `supabase/migrations/0024_price_breakdown.sql` |
| Workbook → SQL | `tools/import-price-breakdown.mjs` |
| Tests | `erp/price-breakdown.test.mjs` |

The page was embedded (like `cost.html`), not rebuilt: about 2,200 lines of screen logic that staff already know stay
as they are, and only the layer that talked to Apps Script was replaced. `price-breakdown.html` is now the source of
that page: edit it directly. Opened on its own it goes to `index.html#/price/breakdown/…`.

Addresses: `#/price/breakdown/<page>` where `<page>` is the old route (`compare/PT`, `contracts`, `contract/C0005`,
`report`, `catalog/I001`, `dashboard`, `settings`), so a reload or a shared link opens the same screen.

## Rights

One menu right, `price/breakdown`, in the group ใบเสนอราคา (ตั้งค่า → ผู้ใช้ระบบ). The database checks the same right
(`erp_price_access()`, `erp_price_write()`), so hiding the menu entry also closes the data.

| ERP role | In the page | Can do |
| --- | --- | --- |
| admin, manager | ผู้ดูแล | everything, including the lists in ตั้งค่า |
| staff | แก้ไขได้ | jobs, lines, serials, catalog items, pictures |
| viewer | ดูอย่างเดียว | read, print, export; no cost column, no edit buttons |

Cost is closed in the database, not only on the screen: the column `erp_price_items.cost_unit` is not readable
through the table by any signed-in account. The lines with their cost come only from `erp_price_lines()`, which gives
`cost_unit` to accounts that may edit and leaves it out for a view-only account.

Two people on the same job: every save carries the time the page last saw for that job. When somebody else saved it
in between, nothing is written and the page says who saved it and asks to reload; what was typed stays in the browser
and is offered back after the reload.

## Rollout

1. **Migration**: run `supabase/migrations/0024_price_breakdown.sql` (idempotent; creates the `erp_price_*` tables,
   functions and the private bucket `erp-price-images`).
2. **Import**: export the workbook as JSON (`{ "Contracts": [[header…], [row…]…], "Items": …, "Serials": …,
   "Catalog": …, "Lists": …, "Log": … }`, `Log` optional, `Users` ignored) and run

   ```
   node tools/import-price-breakdown.mjs workbook.json price-import.sql --images=price-images.tsv
   ```

   It prints row counts and the sums of `Contracts.budget_total`, `Contracts.sale_total` and `Items.price_total` to
   compare with the sheets, and every row it skipped with the reason. Run `price-import.sql` in the SQL editor.
   `--dry-run` prints only. Keep the workbook, the SQL and the picture list out of the repository.
3. **Pictures**: `price-images.tsv` lists `code <TAB> Drive file id`. Copy each file into the bucket
   **`erp-price-images`** as **`catalog/<code>.<ext>`** (for example `catalog/I001.jpg`; the code exactly as in the
   list, extension in lower case), then run `select public.erp_price_link_images();` — it points every catalog item at
   its file and returns how many items have a picture. Safe to run again after adding files.
4. **Web**: deploy the branch. Check with an admin, a staff and a view-only account: the table opens, ✎ แก้ไข →
   type a price → "บันทึกแล้ว ✓", a picture shows, the view-only account has no edit buttons.
5. Switch the old site off (or make the sheet read-only) on the same day, so nobody keeps typing there.

The import is keyed by the old ids and can be run again, but it **puts the sheet values back**: lines and serials of an
imported job that are not in the workbook are removed and edited fields are overwritten. Run it again only before staff
start to work in the ERP. Pictures that are already linked are kept.

Ids the tables accept: jobs `C0001…`, lines `IT00001…`, serials `SN00001…`; the importer stops and names the rows when
an id has another shape.

## Rollback

- Web only: revert the commit (menu entry, module, page). The tables can stay; nothing else reads them.
- Database: the commented block at the end of `0024_price_breakdown.sql` drops the functions, the six tables and the
  storage policies. Export the tables first when jobs were entered in the ERP. The bucket and its files are removed
  in the Storage dashboard (SQL cannot delete stored files).
- The old site is not touched by any of this and keeps working until it is switched off.

## What changed for staff

- No PIN screen and no user list in the page: accounts and rights are the ERP's.
- "เปลี่ยนลิงก์ฐานข้อมูล", the Google Sheet links, demo mode and the "อัปเดต Code.gs" hints are gone.
- The page always loads fresh data (the old copy kept in the browser is gone); unsaved typing is still kept in the
  browser per account and offered back, as before.
- Deleting a job or a catalog item hides it (soft delete); an administrator can bring it back in the database
  (`deleted_at = null`). There is no trash screen.
- Light theme only: the page does not follow the ERP's dark mode.
- Fixed on the way: "⇩ Excel/CSV" of the compare table threw an error in the old source (a comment had swallowed a
  statement).

## Not ported / known limits

- The old `Users` sheet (PIN sign-in) — replaced by ERP accounts, never imported.
- The `Log` sheet is imported into `erp_price_log` and new saves are logged there, but there is no screen for it.
- The well/serial list of a job has no such check between two people: the last save wins, as in the old site.
- HEIC and TIFF pictures are still converted with two libraries loaded from cdn.jsdelivr.net when such a file is picked.
- Export is CSV (opens in Excel), as before; there is no .xlsx export.
