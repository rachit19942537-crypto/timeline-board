# แตกราคา (price breakdown) in the ERP

The old "ระบบแตกราคา" site (Google Sheets + Apps Script) now runs inside the ERP: main menu **แตกราคา**
(`#/price/breakdown`). Same screens, words and behaviour; ERP sign-in, ERP rights, data in Supabase.

## How it is built

| Part | File |
| --- | --- |
| The old one-file app with the ERP skin; its server calls replaced | `price-breakdown.html` |
| ERP module: shows the page in an iframe, mirrors its address, asks before leaving unsaved work | `erp/modules/price.js` |
| The old calls (`bootstrap`, `saveContract`, `saveRows`, …) answered by Supabase | `erp/price-api.js` |
| Price math, row mapping, role mapping (shared by page, adapter, importer, tests) | `erp/price-data.js` |
| Tables, rights, functions | `supabase/migrations/0024_price_breakdown.sql` |
| Pictures in Google Drive: the picture column belongs to the function, Storage path retired | `supabase/migrations/0026_price_images_drive.sql` |
| Edge function for the pictures (view, add, replace, remove) | `supabase/functions/erp-price-image/` |
| Workbook → SQL | `tools/import-price-breakdown.mjs` |
| Tests | `erp/price-breakdown.test.mjs`, `erp/price-image.test.mjs` |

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

## Pictures (Google Drive)

The picture of each catalog item is a file in Google Drive, as in the old site. `erp_price_catalog.image` holds the
Drive file id. Staff add, replace and remove a picture exactly as before (📷 on a line or on the item; HEIC and TIFF
are converted in the browser; the picture is shrunk to a 1000 px JPEG before it is sent).

- **Server side only.** The browser never talks to Google and holds no Google key. The edge function
  `erp-price-image` does it, with the same secret as `erp-drive` (`GOOGLE_DRIVE_CREDENTIALS`) and that function's
  token and config code (imported, `erp-drive` itself is unchanged). It checks the caller's JWT and the price right
  itself: `erp_price_access()` to view, `erp_price_write()` to add, replace or remove.
- **Private.** No file is shared by link. To show a picture the function reads the file with the ERP's Google account
  and streams the bytes to the signed-in user. It serves only a file that a catalog item points at.
- **Only the function writes `image`** (service role). A signed-in user cannot set the column, so nobody can point an
  item at some other Drive file and read it through the function.
- **Folder.** New pictures are created in the folder of the secret `PRICE_IMAGE_FOLDER_ID` (a folder id or a folder
  address), named `<code>-<yyyymmddhhmmss>.jpg`. Without the secret, existing pictures still show and adding one
  answers "ยังไม่ได้ตั้งโฟลเดอร์เก็บรูปใน Google Drive…".
- **Replace / remove.** The item is pointed at the new file (or at none). The old file goes to the **Drive trash**
  (restorable for 30 days) only when it lives in the price folder; a file anywhere else is left untouched and only
  unlinked. Nothing is ever deleted for good.
- **Speed.** One size is served (uploads are at most 1000 px, about 0.2 MB), no Drive thumbnail call. The page draws a
  grey box first, fetches at most four pictures at a time, and keeps each picture in the browser's Cache Storage
  (`erp-price-images-v1`), so a picture is fetched from Drive once per device; a replaced picture is a new file id.
  Pictures therefore stay on the device after sign-out, like any private page a browser has cached.

Google scope: the credential of `erp-drive` is used as it is. With the scope `drive.file` (what `erp-drive` asks for)
Google lets the ERP open **only files and folders that the ERP's OAuth client created**. That has two consequences
to check on Dev before the deploy:

1. The folder of `PRICE_IMAGE_FOLDER_ID` must be one the ERP created. Let the function create it: as an administrator
   call the action `make_folder` (below); it answers the new folder's id (folder "ERP แตกราคา - รูปสินค้า", inside
   `GOOGLE_DRIVE_ROOT_FOLDER_ID` when that secret is set). A folder made by hand in Drive answers
   "บัญชี Drive ของระบบเข้าโฟลเดอร์เก็บรูปไม่ได้…" on upload.
2. The pictures of the old site were created by the old Apps Script, not by the ERP. Under `drive.file` Google
   answers "not found" for them and the page shows no picture for those items (it offers 📷 again). To show them
   without copying, the refresh token needs a scope that can read existing files: add
   `https://www.googleapis.com/auth/drive.readonly` to the consent and issue a new refresh token for the same Google
   account (it must own or be shared on the old files). The other way is to add those pictures again through the ERP.

## Rollout

1. **Migrations**: `0024_price_breakdown.sql`, then `0026_price_images_drive.sql` (both idempotent).
2. **Function**: `supabase functions deploy erp-price-image` (JWT verification on, see `supabase/config.toml`).
   Secrets: `GOOGLE_DRIVE_CREDENTIALS` (already set for `erp-drive`), `PRICE_IMAGE_FOLDER_ID` (new),
   `GOOGLE_DRIVE_ROOT_FOLDER_ID` (optional, already used by `erp-drive`). `SUPABASE_URL`, `SUPABASE_ANON_KEY` and
   `SUPABASE_SERVICE_ROLE_KEY` are given by the platform.
3. **Import**: export the workbook as JSON (`{ "Contracts": [[header…], [row…]…], "Items": …, "Serials": …,
   "Catalog": …, "Lists": …, "Log": … }`, `Log` optional, `Users` ignored) and run

   ```
   node tools/import-price-breakdown.mjs workbook.json price-import.sql
   ```

   It prints row counts and the sums of `Contracts.budget_total`, `Contracts.sale_total` and `Items.price_total` to
   compare with the sheets, and every row it skipped with the reason. Run `price-import.sql` in the SQL editor.
   `--dry-run` prints only. The Drive file id in the Catalog sheet's `image` column is imported as it is: no picture is
   copied. `--images=file` also writes the list `code <TAB> Drive file id` as a report. Keep the workbook, the SQL and
   that list out of the repository.
4. **Web**: deploy the branch. Check with an admin, a staff and a view-only account: the table opens, ✎ แก้ไข →
   type a price → "บันทึกแล้ว ✓", a picture shows, the view-only account has no edit buttons.
5. Switch the old site off (or make the sheet read-only) on the same day, so nobody keeps typing there.
6. Optional: delete the empty bucket `erp-price-images` in the Storage dashboard (0024 created it; 0026 removed its
   policies; SQL may not delete a bucket).

### Testing the pictures on Dev

With a signed-in ERP session (browser console on the ERP page, `sb` = the Supabase client of `erp/core.js`, or curl
with the user's JWT):

1. `sb.functions.invoke('erp-price-image', { body: { action: 'status' } })` → `{ ok, drive: true, folder: false }`.
2. As admin: `{ action: 'make_folder' }` → `{ folder_id }`; set the secret `PRICE_IMAGE_FOLDER_ID` to it; `status` →
   `folder: true`.
3. In แตกราคา → ราคาที่เคยขาย press 📷 on an item, pick a JPG (and once a HEIC from an iPhone): "ใส่รูป … แล้ว", the
   thumbnail appears, the file is in the Drive folder, not shared, and `erp_price_catalog.image` holds its id.
4. Click the thumbnail → 📷 เปลี่ยนรูป: a new file appears, the old one is in the Drive trash. → 🗑 ลบรูป: the item has
   no picture, the file is in the trash.
5. Reload the page: thumbnails appear at once (browser store); in another browser they load from the function.
6. View-only account: pictures show, no 📷, and `{ action: 'upload', … }` answers 403 `not_allowed`.
7. An imported item of the old site: does its picture show? If not, see "Google scope" above.
8. Remove the secret `PRICE_IMAGE_FOLDER_ID`: existing pictures still show, adding one shows the Thai message.

The import is keyed by the old ids and can be run again, but it **puts the sheet values back**: lines and serials of an
imported job that are not in the workbook are removed and edited fields are overwritten. Run it again only before staff
start to work in the ERP. An item that already has a picture in the ERP keeps it.

Ids the tables accept: jobs `C0001…`, lines `IT00001…`, serials `SN00001…`; the importer stops and names the rows when
an id has another shape.

## Rollback

- Web only: revert the commit (menu entry, module, page). The tables can stay; nothing else reads them.
- Pictures back to Storage: the commented block at the end of `0026_price_images_drive.sql`, then 0024 again, and the
  web version before this change. The Drive files are not touched by a rollback.
- Database: the commented block at the end of `0024_price_breakdown.sql` drops the functions and the six tables.
  Export the tables first when jobs were entered in the ERP.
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
