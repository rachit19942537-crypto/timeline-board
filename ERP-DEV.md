# ERP Survey — developer guide (read fully before writing code)

New company ERP for Survey Engineer Intertech, built by extending the Timeline Board app.
Team lead and integrator: **Manager**. Everyone else builds one module and hands it back.

## Rules for every contributor
- Work on your own branch `erp-<module>` cut from `erp`, in your own clone. Never push to `main` (it deploys to the live site). Never push to `erp` either: Manager merges.
- Do **not** run SQL that changes the database, deploy functions, change Supabase/Vercel/GitHub settings, or delete anything. Need a schema change? Put it in `supabase/migrations/proposed_<module>.sql` and say so in your report; Manager reviews and applies it.
- Touch only your own files (`erp/modules/<your module>*.js`, optional `erp/modules/<your module>.css`). If you need a change in `erp/core.js`, `erp/core.css`, `index.html` or another module, do not edit it: describe the change in your report.
- No build step, no frameworks, no new CDN dependencies. Plain ES modules, plain DOM, the helpers in `erp/core.js`.
- All user-facing text in Thai. Code, comments, commit messages in English.
- Never put a key, PIN or password in code, commits, or reports.

## Stack and layout
Static site on Vercel (no build). Database + login: Supabase project "ERP Survey". Browser talks to Supabase directly with `supabase-js` v2 (loaded from esm.sh), protected by row-level security.

```
index.html                 ERP shell page: theme, fonts, loads erp/app.js
timeline.html              the original Timeline Board page, shown inside the shell (iframe)
erp/core.js                Supabase client, session, permissions, UI kit  ← the only shared API
erp/core.css               the design system: tokens (light default, dark) and shared components — see "Design system"
erp/app.js                 boot, login, app shell (sidebar, top bar, user menu), hash router, route guard
erp/nav.js                 the menu: groups, labels, routes, role rules, per-user menu visibility — see "Navigation"
erp/modules/registry.js    list of modules (Manager edits)
erp/modules/home.js        home (overview): period and answers, follow-up lines, two charts, details folded away
erp/modules/home-exec.js   numbers of the overview (period switch, the big answers, two charts, detail cards)
erp/modules/home-follow.js "ต้องติดตามวันนี้": FOLLOW_UPS, one entry per line — other modules add their line here
erp/home-data.js           pure functions for the words of the overview (period in words, what is left, follow-up lines)
erp/exec-data.js           pure functions behind the executive view and the chart sentences (periods, sums, Thai sentences)
erp/modules/admin.js       users + company settings (reference module — copy its patterns)
erp/modules/projects.js    projects + milestones            → Gemini 1
erp/modules/project-analysis.js  ภาพรวมโครงการ: which company got which job (page projects/analysis)
erp/bids-data.js           pure rules of a job's bid facts and outcome (list, analysis, chatbot, importer)
erp/modules/sales.js       customers, products, quotations  → ChatGPT 1
erp/modules/purchase.js    suppliers, purchase orders, shipments → ChatGPT 2
erp/modules/finance.js     invoices, receipts, expenses, profit report → Claude 1
supabase/migrations/       SQL, source of truth for the schema (0001_erp_foundation.sql)
supabase/functions/erp-auth/index.ts   login service
```

## Module contract
Each module file default-exports:
```js
export default {
  id: 'sales',              // url segment, [a-z]+
  title: 'ขาย',             // name of the module (not shown in the menu: the menu is defined in erp/nav.js)
  pages: [
    { id: 'quotations', title: 'ใบเสนอราคา', mount(el, ctx) { /* render into el */ } },
    { id: 'customers',  title: 'ลูกค้า',      mount(el, ctx) { ... } },
  ],
};
```
- Route: `#/<module id>/<page id>[/<param>...]`. `mount(el, ctx)` is called every time the route changes to that page; `el` is empty. `ctx = { params: string[], navigate(path) }`, e.g. `ctx.navigate('sales/quotations/' + id)`.
- `mount` may be async. It may return a cleanup function, called before the next page mounts.
- A page must work on a phone (≥ 360 px wide) and a desktop.

## core.js API (import from '../core.js')
```js
sb                       // supabase client with the logged-in session
user()                   // { id, name, role } of the logged-in ERP user (id = erp_users.id)
can(action)              // action: 'write' (admin, manager, staff) | 'delete' (admin, manager) | 'admin' (admin)
h(tag, attrs, ...kids)   // element builder. attrs: { class, style, onclick, dataset, ... }; kids: nodes, strings, arrays, null
toast(message, type)     // type 'ok' (default) | 'err' | 'info'
confirmBox(message, { okText, cancelText, danger, title })   // Promise<boolean>
closeModals()            // the shell calls it on every route change: dialogs opened on the page the user left are closed (a confirm answers "no")
setLeaveGuard(fn)        // a page with unsaved input registers `async () => boolean` (true = leave); the shell asks it before Back, a menu link or a typed address changes the page, and clears it on every page change. `openForm()` registers its own while it holds typed input
formDraft(kind, key)     // local autosave of a long form, per signed-in user: `.read(version)` → state or null (dropped when it belongs to another user, to another version of the record, or is older than 7 days), `.write(state, version)`, `.drop()`. Write it debounced while the user types, drop it on save and on discard; `dropFormDrafts()` runs at sign-out. Never store secrets in it. Used by the quotation form (`erp/modules/quotation-workflow.js`).
pageHeader(el, { title, subtitle, actions }) // actions: [{ label, onClick, primary, danger }] — hide write actions when !can('write')
dataTable(el, { columns, rows, onRow, empty, search, pageSize })
   // columns: [{ key, label, align: 'left'|'right'|'center', format: (value, row) => string|Node, width }]
   // search: array of keys to filter with the built-in search box. Returns { update(rows) }.
openForm({ title, fields, values, onSubmit, submitText, wide, extra })
   // fields: [{ key, label, type, required, options, placeholder, min, step, full, help }]
   // type: 'text' | 'textarea' | 'number' | 'money' | 'date' | 'select' | 'checkbox'
   // options (select): [{ value, label }]. onSubmit: async (values) => {}; throw to keep the dialog open and show the error.
   // extra: (bodyEl, api) => {} to add custom content (e.g. an items editor). Returns Promise<values|null>.
itemsEditor(el, { items, onChange, products, readOnly })
   // line items for quotations / POs / invoices. items: [{ product_id, description, qty, unit, unit_price, amount }]
   // keeps amount = round(qty * unit_price, 2); returns { getItems(), subtotal() }
lookup(name)             // cached lists for selects: 'customers' | 'suppliers' | 'products' | 'projects' | 'users' → Promise<row[]>
lookup.clear(name)       // call after you insert/update/delete rows of that list
nextDocNo(type)          // Promise<string>, e.g. nextDocNo('PJ') → 'PJ-2026-0001'. Call only when really saving a new record. Not for QT/PO/INV (see Saving documents).
company()                // Promise<row of erp_company>
printDoc({ title, bodyHtml, issuer, pageLabel })  // opens a print view (A4, Thai font) with the company header; issuer = the erp_company row of the issuing company (omitted → company 1); pageLabel (e.g. 'ใบแจ้งหนี้ INV-0022 · BDS') is printed at the foot of every sheet with `หน้า x / y`
fmt.money(n)   fmt.num(n, digits)   fmt.date(d)   fmt.dateInput(d)   fmt.today()
statusBadge(status, map) // map: { draft: ['ร่าง', 'gray'], ... } colors: gray blue green amber red purple
dbError(error)           // turn a Supabase error into a Thai message (use in catch blocks, then toast(..., 'err'))
round2(n)
```
More in core.js (read the file; `admin.js` uses most of it):
- `saveDocument(kind, { id, header, items, expectedUpdatedAt })` wraps `erp_save_document`, returns its data or throws the Supabase error.
- `esc(s)`, `loadingBox(el, text)`, `emptyBox(el, { icon, title, text })`, `ROLE_LABEL`, `fmt.dateTime(d)`, `company.clear()`.
- `openForm` field options: `validate(value, values)` (return a Thai message to refuse), `nullable`, `max`, `maxlength`, `disabled`; extra type `pin`. Empty text returns `''` unless `nullable: true` (then `null`): use `nullable` for optional unique columns (`code`, `sku`), or the second empty value fails as a duplicate. Esc on a changed form asks before discarding.
- `dataTable`: `rows: null` shows a loading state; dotted keys such as `customer.name`; click a header to sort.
- `itemsEditor`: option `priceKey` (`'cost'` for purchase orders), `setItems(items)`; Enter moves to the next line.
- A page may define `visible()` to hide itself from this user (menu entry and URL: the shell shows "ไม่มีสิทธิ์เปิดหน้านี้").
- The menu is not built from modules. A new page needs an entry in `MENU` of `erp/nav.js` (group, label, optional `need`); until then it is appended to its module's group under `page.title`. `icon` and `order` on a module are ignored.
- Page ids are fixed (the dashboard links to them): projects `list`, `milestones`; sales `quotations`, `customers`, `products`; purchase `orders`, `shipments`, `suppliers`; finance `invoices`, `receipts`, `expenses`, `profit`.

A write refused by row-level security returns **no error and zero rows**. After every `update` / `delete` add `.select()` and check that a row came back; if none, tell the user it was not saved.

Always check `error` on every Supabase call; on failure show `toast(dbError(error), 'err')` and keep the user's input. Never fail silently.

## Data rules
- Money: `numeric(14,2)`, Thai baht unless a PO says otherwise. Round with `round2`. VAT default from `company().vat_rate` (7).
- Dates are plain dates (`YYYY-MM-DD`) in Thailand time. Show with `fmt.date` (e.g. 4 ธ.ค. 2569).
- Parent + items documents (quotation, PO, invoice): save ONLY through the database function `erp_save_document` (one transaction: header + lines, totals computed by the database, document number issued inside, nothing half-saved). Never insert/update/delete `erp_*_items` rows or the money columns of the parent directly. See "Saving documents" below.
- Receipts: just insert/update/delete `erp_receipts` rows. A database trigger keeps `erp_invoices.paid_amount` and status (`issued`/`partial`/`paid`) in step and refuses `overpaid` and `invoice_not_open` (receipt on a draft or void invoice). Do not write `paid_amount` yourself; re-read the invoice after a receipt change.
- Invoice rules are enforced by the database (migration 0005): delete only while `draft`; `draft → issued` needs lines and total > 0 (`no_items`); `issued → void` only without receipts (`has_receipts`); any other status change by a client is refused (`bad_status`); `partial` / `paid` and `paid_amount` are set only by the receipts trigger. Milestone status (`invoiced` / `paid` / back to `delivered` or `pending`) follows its invoices automatically. `erp_project_summary` also has `invoiced_total` (incl. VAT) and `received_net` (VAT taken out).
- One project per quotation (unique index on `erp_projects.quotation_id`): a second insert fails with code `23505`.
- Delete only with `confirmBox`. Prefer status "cancelled/void" over deleting documents that have a number.
- Document numbers: QT quotation, PJ project, PO purchase order, SH shipment, INV invoice, RC receipt, EX expense.
- Do not load whole tables forever: order by date desc and `limit(500)`; add a search box.

## Roles (enforced by the database, mirror them in the UI)
| role | read | add / edit | delete | users & settings |
|---|---|---|---|---|
| admin | ✓ | ✓ | ✓ | ✓ |
| manager | ✓ | ✓ | ✓ | — |
| staff | ✓ | ✓ | — | — |
| viewer | ✓ | — | — | — |

## Tables (all in `public`; full definition in supabase/migrations/0001_erp_foundation.sql)
Common columns on most tables: `id uuid`, `created_by`, `created_at`, `updated_at`.
- `erp_users` id, name, role, active (read-only from the browser)
- `erp_company` single row: name, name_en, address, tax_id, phone, email, vat_rate
- `erp_customers` code, name, tax_id, address, contact_name, phone, email, note, active
- `erp_suppliers` code, name, country, currency, tax_id, address, contact_name, phone, email, note, active
- `erp_products` sku, name, description, unit, cost, price, supplier_id, active
- `erp_quotations` doc_no, doc_date, valid_until, customer_id, title, status (draft sent won lost cancelled), subtotal, discount, vat_rate, vat_amount, total, terms, note
- `erp_quotation_items` quotation_id, line_no, product_id, description, qty, unit, unit_price, amount
- `erp_projects` code, name, customer_id, quotation_id, status (planning active on_hold done cancelled), contract_value, start_date, end_date, manager_id, note
- `erp_milestones` project_id, seq, title, due_date, percent, amount, status (pending delivered invoiced paid), delivered_date, note
- `erp_purchase_orders` doc_no, doc_date, supplier_id, project_id, status (draft ordered partial received cancelled), currency, exchange_rate, subtotal, vat_rate, vat_amount, total, expected_date, note
- `erp_po_items` po_id, line_no, product_id, description, qty, unit, unit_price, amount
- `erp_shipments` ref_no, po_id, forwarder, incoterm, tracking_no, etd, eta, arrived_date, status (booked in_transit customs arrived delivered cancelled), freight_cost, duty_cost, other_cost, note
- `erp_invoices` doc_no, doc_date, due_date, customer_id, project_id, milestone_id, quotation_id, status (draft issued partial paid void), subtotal, vat_rate, vat_amount, wht_rate, wht_amount, total, paid_amount, note
- `erp_invoice_items` invoice_id, line_no, description, qty, unit, unit_price, amount
- `erp_receipts` doc_no, doc_date, invoice_id, amount, wht_amount, method (transfer cheque cash other), bank_ref, note
- `erp_expenses` doc_no, doc_date, category, description, project_id, supplier_id, po_id, amount, vat_amount, paid, paid_date, note
- view `erp_project_summary` project_id, code, name, status, contract_value, invoiced, received, po_cost, import_cost, expense_cost

Money formulas: `subtotal = Σ item.amount − discount (quotations)`, `vat_amount = round2(subtotal × vat_rate / 100)`, `total = subtotal + vat_amount`. Invoices: `wht_amount = round2(subtotal × wht_rate / 100)`; amount the customer pays = `total − wht_amount`; `paid_amount` = Σ receipts (amount + wht_amount); status becomes `partial` / `paid` accordingly.

## Saving documents (quotation, PO, invoice)
```js
const { data, error } = await sb.rpc('erp_save_document', {
  p_kind: 'quotation',              // 'quotation' | 'po' | 'invoice'
  p_id: id ?? null,                 // null = new document (always pass the key, even when null)
  p_header: { customer_id, doc_date, valid_until, title, discount, vat_rate, terms, note },
  p_items: [{ product_id, description, qty, unit, unit_price }],   // display order; at least 1, at most 300
  p_expected_updated_at: loadedRow?.updated_at ?? null,            // pass back exactly the string you loaded
});
// data = { id, doc_no, status, updated_at, subtotal, discount, vat_rate, vat_amount, wht_rate, wht_amount, total }
```
- Header keys read per kind (others are ignored; status, doc_no and totals never come from the client):
  - quotation: `doc_date, valid_until, customer_id, title, discount, vat_rate, terms, note`
  - po: `doc_date, supplier_id, project_id, currency, exchange_rate, vat_rate, expected_date, note` (THB forces exchange_rate 1)
  - invoice: `doc_date, due_date, customer_id, project_id, milestone_id, quotation_id, vat_rate, wht_rate, note` (lines have no product_id)
- New documents start as `draft`. Editable only while: quotation `draft`/`sent`, PO `draft`/`ordered`, invoice `draft`. Change status with a normal `update` of the parent's `status` column.
- Retry-safe create (recommended): for a new document generate the id once when the form opens (`crypto.randomUUID()`), send it as `p_id` with `p_expected_updated_at: null`. If the row does not exist it is created with that id; if the first try did get through (lost connection), the same call updates it, so saving again never creates a duplicate. After the first success keep the returned `updated_at` and send it on later saves. An unknown id together with a non-null `p_expected_updated_at` raises `not_found`.
- Do not call `nextDocNo` for QT / PO / INV: the function issues the number. (Still use `nextDocNo` for PJ, SH, RC, EX.)
- Errors arrive in `error.message`: `not_allowed`, `no_items`, `too_many_items`, `bad_number`, `customer_required`, `supplier_required`, `not_found`, `conflict` (someone else saved it first: tell the user to reload, keep their input), `locked_status`. `dbError(error)` turns all of these into Thai.
- Show the user the totals returned by the function (they are what is stored); your live totals must use the same formulas.

## Database hardening (0006)
- Only `erp_save_document` writes document lines, numbers, parties and financial fields. A negative line is allowed when the resulting subtotal is nonnegative. Status, dates and notes still use the existing rules.
- Delete a quotation, PO or invoice only in draft. Deleting a linked project, milestone, PO or quotation can return foreign-key error `23503`.
- Save the rollback SQL using the read-only query at the end of 0006. Apply 0006, then deploy the matching `erp-auth` function. The old bundle can perform first setup, but cannot add further users during the rollout. Only the service role calls `erp_auth_create`: pass `p_setup: true` for the first admin or `false` for an authenticated admin creating another user. Any existing ERP user closes public setup. Last-admin removal and first setup require the default READ COMMITTED isolation so a waiting transaction sees the previous commit. Existing accounts are untouched.

## Running locally
`npx serve -l 5173 .` (or `python -m http.server 5173`) in the repo root, open http://localhost:5173/ . Log in with the test account Manager gave you. The database is the real (still empty) project: create test rows freely, prefix their names with `TEST-`, and list in your report what you left behind.

## Definition of done for a module
1. Every page loads with zero console errors, with empty tables and with data.
2. Create, edit, (cancel/)delete work and survive a page reload; totals in the database equal the lines.
3. Errors from the database are shown in Thai and never lose what the user typed.
4. Viewer role sees no write buttons; staff sees no delete buttons.
5. Usable at 390 px and 1440 px width; consistent with `admin.js` look and feel.
6. Report: what you built, files, what you tested and how, known gaps, proposed schema changes, test rows left behind.

## Multi-company and quotation merge

Stage 1 supplies the schema and import contract. Port the **old screens into ERP modules with the same look and steps**. Keep the old company's document layouts, wording, price grid and preview tabs. The ERP supplies authentication, role checks and links to projects, invoices and receipts. A company is the **issuer**. Customers, products and vendors are shared across all four issuers.

### Company and form settings

`erp_company` now has four rows. Stable ids are **1 SEI, 2 BDS, 3 SH, 4 SWE**. Migration 0007 retains the SEI row and seeds the other three with their codes. Import supplies the real settings. Existing `company()` and the original settings form still select id 1. For the port, read the issuer by the document's `company_id`, cache by id and clear the matching entry after edits. Leave the no-argument helper compatible with SEI. No cross-company segregation of staff is implied; the original shared ERP roles apply.

| Original setting | ERP field / interpretation |
|---|---|
| Company `id, short, name, en, address, tax, phone, email` | `erp_company.code, short_name, name, name_en, address, tax_id, phone, email`. Foreign keys use the numeric id. |
| `color, prefix, vatMode, approver, approverRole` | `color, prefix, vat_mode, approver, approver_role`. The old display prefix and the prefix printed in a document number are separate. |
| `signature, stamp` and their `DriveId, DriveUrl` fields | `signature_path, stamp_path` are private object keys. `asset_sources` retains old identifiers/URLs for reconciliation. Inline PNGs or locally provided files can be uploaded by the importer. Generate a short-lived URL when rendering. |
| `records.positions[].id, stamp, signature` | Join by company code. `stamp_position, signature_position` store the original `{x,y,w,h}` percentages, including decimals. If missing, use that company's old template defaults. |
| `company.po.{prefix,sep,next,nextYear,payment,place,orderedBy,terms}` | `po_settings` retains the complete object. `po_prefix, po_separator` control issued numbers. Save a new yearly floor with `erp_set_number_floor(c,k,year_suffix,next_value)` as manager/admin. |
| `nextNumbers[code], poNextNumbers[code]` | Import the observed prefix/separator and **next** number. Counters store the **last** sequence by issuer, kind and two-digit Buddhist year. A configured floor applies only to its year. |

The allocator uses the Bangkok issue year, not a backdated form date. Quote defaults are `QTN{YY}-{NNN}` for SEI and `{YY}/{NNN}` for BDS, SH and SWE. PO defaults are `DPS{YY}-{NNN}`, `B{YY}/{NNN}`, `{YY}/{NNN}` and `SW{YY}/{NNN}` respectively. The old PO settings' year-69 floors are 141, 31, 11 and 52. Snapshot settings supersede template defaults. Future years start at 001. Numbers expand past 999. A manual number, an archived quote or an imported trashed document raises the matching high-water mark if its year/sequence suffix is larger. An automatic number is consumed only on commit. Invoice, receipt, project and expense numbers retain their existing ERP formats; the old app supplied no competing formats for them.

### Field map for historical documents

| Original record | Destination and use |
|---|---|
| `records.customers[]` | `erp_customers`. Map `id,name,address,tax,phone,contact,email,note` to `id,name,address,tax_id,phone,contact_name,email,note`. |
| `products[]`, `vendors[]` | `erp_products(id,name,unit,price,sku,description)`; `erp_suppliers(id,name,address,tax_id,contact_name,phone,email,note)`. On all three masters `deletedAt` supplies `deleted_at` and clears `active`. Old library trash/restore must update both fields. |
| `quotes[].id, company, no, manualNo, status, batchId, deletedAt` | `erp_quotations.id, company_id, doc_no, manual_no, status, batch_id, deleted_at`. One header per issuing company. Same request and batch can have several quotations. Number uniqueness is per issuer, separately for quotes and POs, including the trash. Whitespace around a number is ignored for uniqueness; its original spelling is retained. |
| `date, detail.date, createdAt, updatedAt, sentAt, lineSentAt, history` | Preserve the displayed `date_label`. Use the ISO date in `detail.date` first, then the source date, including Thai Buddhist years, to fill `doc_date`. An unrecognised date is reported and left null. Store the three event fields `created_at, sent_at, line_sent_at`, update timestamp and original history array. If a source system timestamp is absent, an ERP insertion timestamp is bookkeeping; the source copy records the absence. |
| `detail.customerId, customer, address, phone, project, dateFromDocument, date, validity, delivery, payment, companies, requestId, vatMode` | `customer_id` links a matching library record. The complete detail object excluding its item array is the contemporaneous `form_data` for printing, including free-text party details and the original validity/delivery strings. `title` is the project text, `terms` the payment text, `request_id` the request key, `vat_mode` the effective price mode. Missing library references remain null; the importer reports nonempty unmatched IDs. No matching by a similar name. |
| `detail.items[]` | `erp_quotation_items` in original order. `name,qty,unit,prices[issuer],amount` map to `description,qty,unit,unit_price,amount`. `item_data` retains the whole line, covering `prices` for **all** issuers, numbering, section headings and multiline descriptions. A missing historical line amount is null. |
| `purchaseOrders[].id, company, no, manualNo, date, deliveryDate, vendorId, note, status, history, deletedAt, createdAt, updatedAt` | `erp_purchase_orders` with the same identities/number and timestamp conventions, plus `doc_date, expected_date, supplier_id, note`. `form_data` retains `vendorName, vendorAddress, vendorTax, vendorContact, vendorPhone, place, payment, ref, refDate, orderedBy, approver, approverRole` and the other source fields except items. Keep these document-time values when the vendor card later changes. |
| PO `items[].name,qty,unit,price,amount` | Ordered `erp_po_items.description,qty,unit,unit_price,amount` and exact original `item_data`. |
| Historical `subtotal, discount, after, net, vat, shipping, total` | Old subtotal **before** discount goes to `goods_amount`; `net` goes to ERP `subtotal` (tax base). PO `after` is `after_discount`; remaining fields map to `discount,vat_amount,shipping,total`. Most sampled quotes supply just `total`. Missing tax base/VAT/line amount stay null. Report unexplained differences; never “correct” a historical total with a new calculation. A later intentional edit is a new version calculated by the save RPC. The service-only import log retains the original. |
| AppSheet `requests.json.requests[]` | `erp_quotation_requests` with a **text** primary key. `id,row,customer,contact,product,spec,due,channel,qty,budget,fiscalYear,note,mode,status,price,address,attention,prices,quoteNo,pdf` map to their snake-case names, except `row → sheet_row`. Keep user-entered qty/budget/prices/due as source text/JSON, including blanks. A sheet row with no id uses the internal key `sheet-row:<row>`; its original blank id stays in `sheet_data`. |
| `records.requests[].id,done,doneAt,customer,product,note` | Merge the independent completion mark by id into `done,done_at,mark_data`. Keep `sheet_data` separately so the mark note cannot overwrite the request note. Keep mark-only rows; a historic quote pointing to a missing request gets a reported placeholder. Find resulting quotations by `request_id`, independently of the sheet's free-text `quote_no`. |
| `records.archives[]` + `archives.json.archives[]` | Join on source id into `erp_quotation_archives`. `company,no,date,type,mime,size,state,sha256,detail,hasExtracted,createdAt,updatedAt` feed typed fields. `name` stays the original filename. Keep Drive id/URL, original file URL and extracted Drive id in `source_refs`. The separate listing takes precedence on overlapping metadata; both records remain in the source log. `file_path,extracted_path` remain null until verified files are present in private Storage. Inline extracted JSON, if supplied, is handled as a file. |
| Optional top-level `snapshot.legacy[]` | `erp_quotation_legacy_rows`. This is the separate read-only sheet projection in `legacy-quotes.js`. Retain source order, repeated/missing ids/numbers and the complete source row. Never merge these rows into operational quotation numbers. |

Valid source UUIDs are retained; non-UUID master/document/archive ids have deterministic, namespaced UUIDs. Source keys remain in the service-only import log. Requests keep text ids directly. An older quote lacking an id uses the original frontend's company/number/array-index identity. The owner should use the same frozen snapshot for retries.

### Workflow and write contract

| Object | Old statuses displayed to staff | ERP interpretation |
|---|---|---|
| Quote | `draft` ฉบับร่าง → `ready` เสร็จเรียบร้อย → `sent_line` ส่งลูกค้าแล้ว · จบงาน; also `cancelled` ยกเลิก | Store the original status directly. `ready` means ready to send; `sent_line` does not imply a contract win or a project. Existing ERP `sent,won,lost` remain distinct downstream states. |
| PO | `draft` ฉบับร่าง, `issued` ออกแล้ว · รอส่งผู้ขาย, `sent` ส่งผู้ขายแล้ว · รอของ, `received` รับของครบแล้ว, `cancelled` ยกเลิก | Preserve each state; the ERP's pre-existing `ordered,partial` remain valid. Both issuance and sending contribute to the original waiting dashboard. |
| Request | Empty sheet status, mark, draft links and finished links are independent | Follow the old priority: a linked untrashed non-draft means ทำแล้ว, then a manual done mark means ทำแล้ว, then an empty-status request with draft links shows the draft count; otherwise render the sheet status or รอทำ. Use all issuers' links. A draft removes the request from the to-do queue. The old “3 บริษัท” preset selects SEI, BDS and SWE. |

Pre-existing *old-app* labels are normalised exactly as in its `migrateStatus` before import: `pending,awaiting_approval,approved → ready`; `changes_requested → draft`; `sent,accepted,rejected → sent_line`. The original label remains in the source log. Do not apply this conversion to existing ERP status updates.

* Use `erp_save_document(kind,id,header,items,expected_updated_at)` with the **existing named RPC parameters** (`p_kind,p_id,p_header,p_items,p_expected_updated_at`). Extend the header with `company_id`, `vat_mode`, `form_data`, `status` and optionally `manual_number`. Quote headers also accept `request_id,batch_id`. PO headers accept `discount,shipping`. Each line accepts the existing fields and `item_data`. Supply numeric zero for a new heading’s quantity/price. Use the typed line fields for that issuer’s price; `item_data.prices` retains the other companies’ edit values. Send the **full edited form and all lines**; use stable UUIDs and pass the returned timestamp on edits. A missing issuer on a new standalone document defaults to SEI for old clients; preserve the loaded issuer on edit.
* For one save spanning companies call `erp_save_quotation_batch(p_documents)` with one to four entries `{id,header,items,expected_updated_at}`. Give all entries the same nonempty `header.batch_id`, distinct company ids and stable document UUIDs. Each line's `unit_price` is the value for that issuer; retain the complete price grid in `item_data.prices`. Any stale sibling or failed line rolls back the entire group, including allocations. Results are in company-id order.
* The four original static quote issuer profiles all default to inclusive. Initialise the new quote form with the selected issuer’s setting and send its effective VAT mode explicitly for each document. Omitting VAT mode on any RPC save or edit uses exclusive prices for compatibility with old ERP screens. PO forms default to exclusive; invoices always use exclusive prices. In satang, sum the individually rounded extensions, subtract discount and compute VAT. For inclusive pricing, VAT is the rounded discounted amount × rate ÷ (100 + rate); the tax base is the remainder. Exclusive pricing adds VAT to the base. PO mode `none` uses 0 VAT. Add PO shipping **after** VAT. An explicit quote draft can contain zero lines. A free-text customer/vendor is valid with a name in `form_data.customer/vendorName`. An invoice still requires a master customer.
* Soft trash/restore uses `erp_set_document_trash(p_kind,p_id,p_deleted,p_expected_updated_at)`. Filter active queries with `.is('deleted_at', null)`; trash queries use `.not('deleted_at','is',null)`. A trashed row retains its original status, number and relations. Permanent delete requires a trashed draft and the existing FK checks. Status changes and manual renumbering append history. Never infer successful LINE delivery just from a click.
* `company_id` is on quotes, POs, projects, invoices, receipts and expenses. A receipt inherits from its invoice; projects and expenses inherit from their supplied parents. Linked invoices/POs inherit when omitted in the save call. Composite FKs reject mixed issuers and a milestone that belongs to a different project. Masters remain shared. `erp_project_summary.company_id` enables filtering. PO cost includes net plus shipping converted at the recorded exchange rate; trashed purchase costs and their shipments are excluded. Show `po_missing_cost_count` when a project's PO tax base is unavailable, so a partial cost sum is recognisable.
* Active ERP users read issuer settings, requests, archives and the private bucket `erp-quotation-files`. Admin/manager/staff can edit requests/archives and upload under `archives/`. Admin/manager can edit issuer settings and company assets under `companies/`, set number floors, trash/restore or purge eligible drafts. Viewer is read-only. Historical source logs and import RPCs are service-only. Never expose a service credential to an ERP module.

### Decisions to review before switching the old staff interface

| Existing boundary | Effect on the port |
|---|---|
| 0004–0006 atomic save, permissions and stale timestamp | Editable old statuses, including sent quotes and issued/received POs, may be reopened in 0007. The ERP-added `won/lost` and PO `partial` stay locked for document saves. A stale version must be reloaded; show the Thai conflict and preserve typed input. |
| 0004 requires items and master parties; 0006 protects fields and rejects a negative document | Support old free-text party details and explicit quote drafts with zero lines. Final quote/PO saves require items; cap at 300, impose numeric bounds and reject negative document subtotals. Old PO discount UI caps discount at the goods value; cap the displayed input or explain the error before save. |
| Old system allowed manual numbers and local preview | Port the manual-number fields, including edits. An archive reservation blocks a new manual quote number; trashed numbered documents also reserve their number. The preview is provisional. Conflicting numbers must be reported without losing the form. There is no supported direct write to number, company, money, or line tables. |
| Old shared app offered staff trash/restore and permanent purge in its menus | Draft/ready/sent/issued/received can be **soft** deleted without losing status. The ERP delete role restricts these actions to admin/manager. Permanent purge of a non-draft or a document referenced by finance/project rows is refused. Manager should decide whether staff should ever get a dedicated soft-trash permission. |
| Existing ERP totals and UI assumed one company, exclusive VAT, non-null master and tax base | Before exposing old data, update selectors, dashboard queries, null handling, print header, status filters, trash filtering and backup inventory. Display missing source figures as unavailable. For historical printing, show the original stored amount; label any preview reconstruction separately. Do not present a missing subtotal as zero or automatically create a zero-value project from it. |
| Digital files and delivery | A Drive reference identifies a source; it does not contain the bytes. Never send an ERP login token, private object URL with a long expiry or raw sheet URL to a LINE group. Use the owner's approved delivery workflow and track delivery before setting `sent_line`. |

### Running the owner import

1. Use one snapshot folder with `state.json` (or `snapshot.json`, `records.json`, or the filename passed to `--state`), `requests.json` and `archives.json`. The state contains `records`, optionally `nextNumbers,poNextNumbers,legacy`. The two companion exports may be arrays or objects containing `requests` / `archives`. Header-only masked structure samples are for field mapping, never input for production.
2. From a private tools directory with Node 22+ and `pg@8` installed, run `node /path/to/supabase/import/old_quotation_import.mjs /snapshot --dry-run`. This reads local files only. Check each original array’s count (including sheet rows versus completion marks), missing/unmatched links, missing file count and amounts. Mismatch references are one-based positions in the source quote/PO array; line mismatches include the line position. No amounts, names or document numbers are printed.
3. Supply optional `assets.json` as an array, for example `[{"owner":"SEI","kind":"signature","path":"media/sei-signature.png"},{"owner":"<source archive id>","kind":"file","path":"media/original.pdf"}]`. Company kinds are `signature,stamp`; archive kinds are `file,extracted`. A path must resolve inside the folder. Original archive checksum is checked if supplied. Embedded signature/stamp PNG data and inline archive extraction JSON also work. Drive-only references are counted as missing until the owner supplies the bytes. The importer never fetches the old service or Drive.
4. Set `ERP_IMPORT_DATABASE_URL` to a PostgreSQL connection able to assume `service_role`. A PostgREST API key is not a SQL connection string. For file bytes also set `ERP_SUPABASE_URL` and `ERP_STORAGE_SERVICE_KEY` for the same project. Keep values in the invoking environment. Remove `--dry-run` to import. SQL writes run in one transaction with a transaction-level import lock. Unsupported statuses, duplicate active/trash numbers, lossy historical header currency precision or a changed previously imported source abort the transaction. The source ledger skips identical records, including documents edited in the ERP since import.
5. Storage uploads follow the committed database transaction. Content-hash paths, compare-on-conflict uploads and conditional bindings make reruns safe after a network failure. Retry verification reads the authenticated object endpoint. The binding must find the object in this database's Storage metadata. [Private Storage downloads](https://supabase.com/docs/guides/storage/serving/downloads) A different existing asset is never overwritten. Rerun with the same source files plus any newly supplied local assets. Compare `planned,inserted,skipped,lineCounts,assetsAvailable,assetsMissing` against the private inventory before switching staff. Preserve a backup and freeze old writes for the owner's final export.

### UI port in four independent parts

| Owner area and disjoint files | Screens and acceptance checks |
|---|---|
| Quote workflow, `erp/modules/quotation-workflow.js`, `quotation-workflow.css` | **ภาพรวม, คำขอใบเสนอราคา, สร้างใบเสนอราคา, ฉบับร่าง, ใบเสนอราคาทั้งหมด, ถังขยะ**. Copy the cards, old draft groups, request completion marks, company selector, per-company prices, manual-number entry and preview tabs. Use batch save. Add project/invoice actions after the old workflow. |
| Masters and archive, `erp/modules/quotation-library.js`, `quotation-library.css` | **นำเข้าข้อมูลเก่า, ลูกค้าและสินค้า, ตั้งค่าบริษัท**. Port the separate read-only legacy sheet projection, per-company signer/stamp position editor, archived original/parsed file and old extraction/review screens. Local PDF text and Excel parsing can stay client-side. Optional AI extraction needs an authenticated server/Edge function for provider credentials. |
| Purchase workspace, `erp/modules/quotation-purchase.js`, `quotation-purchase.css` | Separate **ใบสั่งซื้อ** area with **ภาพรวมประวัติการจัดซื้อ (sums of the imported old reports, see “ประวัติการจัดซื้อ”), สร้างใบสั่งซื้อ, ใบสั่งซื้อทั้งหมด, รอรับของ, ทะเบียนผู้ขาย, ตั้งค่าใบสั่งซื้อ, ถังขยะ**. Preserve the issuer-specific forms, separate issuance/sending, delivery, shipping and manual/floor settings. |
| Printing and delivery, `erp/quotation-print.js`, `erp/quotation-print.css`, `supabase/functions/quotation-delivery/` | Port the four original paper templates, multi-page measurements, company logos, Thai number-to-words, approval/stamp coordinates, inclusive price captions, PO-specific layout and first-page thumbnail. Browser print needs no Edge function. For the same downloadable PDFs as the old server, use an authenticated rendering endpoint or an Edge function that calls a PDF renderer. LINE messaging needs a server/Edge function for secrets, recipient rules and retry tracking; mark sent only after confirmed delivery. |

Manager owns shell/registry integration and the existing ERP modules' compatibility edits. Keep source data and cached documents out of unscoped browser storage. Check the four print templates against originals with the owner before switching. Source references for the port are the original static [quote workflow](https://quotation-vercel-gray.vercel.app/app.js), [requests](https://quotation-vercel-gray.vercel.app/requests.js), [PO workspace](https://quotation-vercel-gray.vercel.app/po.js), [cloud state adapter](https://quotation-vercel-gray.vercel.app/cloud-app.js) and [read-only legacy projection](https://quotation-vercel-gray.vercel.app/legacy-quotes.js).

The reproducible acceptance suite is `supabase/tests/0007_multi_company.mjs`. Run it from a disposable tools directory with `pg@8` and `embedded-postgres@17.11.0-beta.19` installed. It starts its own loopback PostgreSQL, uses synthetic records and removes its cluster. Storage policy tests run on the real PostgreSQL engine with stand-in Storage tables; the binary upload test uses a stub transport. It does not connect to either production system.

### Quotation preview interface

The quote workflow owns the dialog, issuer tabs and save confirmation. It calls `await renderQuotationPreview(host, {company, document, items, provisional})` from `erp/quotation-print.js` for one issuer per host. `company` is the full `erp_company` row. `document` uses `erp_quotations` column names including `doc_no,doc_date,title,vat_mode,vat_rate,subtotal,vat_amount,discount,total,terms,form_data`; `form_data` uses the old detail keys. `items` are ordered `erp_quotation_items`-shaped rows with `item_data`. A new document can have no committed id or number. `provisional` identifies an automatic number preview. The renderer may add PDF/print controls inside its own host. It must not save documents, navigate, or require a database read to preview an unsaved form. Optional delivery export `sendQuotationToLine({quotationId,expectedUpdatedAt})` is called only after an explicit send confirmation; when provided it owns secure delivery and status persistence and must reject unconfirmed delivery. Without the export, the workflow offers the old manual “ส่งแล้ว · ปิดงาน” action.

### Printed forms (`erp/quotation-print.js`)

Files: `erp/quotation-print.js`, `erp/quotation-print.css`, `erp/quotation-assets/` (the four old page images `template-<code>.png`, the two PO logos, the free fallback font `Sarabun-Regular.woff2` with its licence `Sarabun-OFL.txt`) and the test page `erp/quotation-print.test.html` (made-up data, no login, no database; its header lists the URL options).

```js
import { renderQuotationPreview, renderPurchaseOrderPreview } from '../quotation-print.js';
const view = await renderQuotationPreview(host, { company, document, items, provisional });      // contract above, unchanged
const view = await renderPurchaseOrderPreview(host, { company, document, items, provisional });  // same conventions
// view = { pageCount, fileName, kind, print() }   print() opens the browser print dialog (also the button inside the host)
```

- **Company.** `company.code` selects the form (`SEI, BDS, SH, SWE`; any other code throws a Thai error, shown in the host). Quotation letterheads are part of the page image, exactly as in the old app, so a changed address or logo needs a new image. PO forms are text and read `name, name_en, address, tax_id, phone, email, approver, approver_role` from the row; `po_settings.{phone,fax,email,tax,addressEn}` override the old forms' built-in facts.
- **Signature and stamp.** The caller resolves the private paths and passes short-lived URLs as `company.signature_url` and `company.stamp_url` (https, blob or data image). Nothing is drawn when one is missing. Boxes come from `stamp_position` / `signature_position` (`{x,y,w,h}` in percent of the sheet), otherwise the old defaults. The PO forms have fixed boxes.
- **Quotation document.** `form_data` wins: `customer, address, phone, project, date, validity, delivery, payment`; fallbacks are `document.customer.{name,address}`, `title`, `doc_date`, `terms`. With no usable date the stored `date_label` is printed. Lines: `description, qty, unit, unit_price, amount`, `item_data.isTitle` (bold heading, restarts numbering), `item_data.no` (printed number). A multi-line description keeps its lines and may continue on the next page.
- **PO document.** `doc_no, doc_date, expected_date, vat_mode (exclusive | inclusive | none), vat_rate, currency, note`, and `form_data.{vendorName, vendorAddress, vendorTax, vendorContact, vendorPhone, place, payment, ref, refDate, orderedBy, approver}`; fallback for the vendor fields is `document.supplier.{name,address,tax_id,contact_name,phone}`.
- **Amounts are printed, not recalculated.** When the document has any of `subtotal, vat_amount, total` (PO: also `goods_amount, after_discount`) those stored values are printed as they are and `null` prints as a blank. Only a document with none of these keys (a form that has not been saved) is calculated, with the save RPC's formula. The same rule holds per line for `amount` (key present = printed as stored, `null` = blank). So pass the saved row as loaded, and for an unsaved form either omit the keys or pass the live totals.
- **Currency (purchase orders).** `document.currency` missing, empty or `THB` prints the baht form exactly as before. Any other code (the purchase screens accept any three-letter code; USD, EUR, GBP, CNY, JPY, KRW, SGD, HKD, AUD, CAD, CHF and MYR have Thai names) prints the stored amounts in that currency and never converts them: the code is added to the two price column headings (`ราคาต่อหน่วย (USD)`, `Unit (USD)`), put before the grand total (`USD 802.50`), and the amount in words is written in that currency in Thai (`แปดร้อยสองดอลลาร์สหรัฐห้าสิบเซนต์`, `…ถ้วน` for a whole amount). A currency without a minor unit (JPY, KRW) prints whole numbers (`160,500`, `หนึ่งแสนหกหมื่นห้าร้อยเยนถ้วน`); a stored fraction is still shown. A code without a Thai name prints the number in words followed by the code. `exchange_rate` is not printed (it is for the accounts, not for the vendor). VAT lines follow the stored document as for baht. `thaiAmountText(value, currency)` is exported for other screens. Quotations are always in baht: `erp_quotations` has no currency column and the captions are part of the page image, so `renderQuotationPreview` ignores `currency`.
- **Differences from the old paper, on purpose.** A quotation discount prints as an extra line "ส่วนลด" under the items (the old quotation forms had no discount). A document with `provisional: true` or without a number carries a small red mark at the top of every sheet, also on paper. The VAT caption uses `vat_rate` where the caption is text (SH, SWE, PO); on SEI and BDS quotations "7%" is part of the page image.
- **Fonts.** The old quotation forms are set in Cordia New (SEI), Browallia New (BDS) and Angsana New (SH, SWE). These are Microsoft fonts and are **not in the repository** (no licence to redistribute; `erp/quotation-assets/*.ttf` is git-ignored, do not add them). The stylesheet takes each one from the computer with `local()`; Windows has all three, so the office PCs print the exact old look and download no font. On a computer without them (phone, Mac, Linux) the bundled Sarabun (SIL Open Font License) stands in: one `@font-face` family per original (`"QTN … Fallback"`), scaled with `size-adjust` separately for Thai, for digits and punctuation, and for Latin, with `ascent-override` / `descent-override` set to the original's line metrics. Every position still comes from the old coordinates; measured against the Windows fonts on the test documents the page counts and line breaks are the same and text ends within about 1 % of the same place, but the letter shapes are Sarabun's, so **the exact old look needs the three Windows fonts installed**. The numbers were measured in Chrome and live in the `@font-face` rules at the top of `quotation-print.css`; `quotation-print.js` reads those rules and registers the same faces on the page, because a shadow root ignores `@font-face`. The PO forms use Tahoma and are not affected. A changed address or logo on a quotation still needs a new template image (see Company above).
- **Isolation and safety.** The stylesheet is the old app's cascade and is loaded only into the host's shadow root and the print iframe, so it cannot restyle the ERP and the ERP theme cannot restyle the paper. Every value is HTML-escaped. The module never saves, navigates or reads the database, and measures in an off-screen element, so it can render into a hidden tab.
- **Print / PDF.** `print()` copies the finished sheets into a hidden iframe and calls the browser's print dialog: A4 portrait, `@page` margin 0 (no browser header/footer), one sheet per page; "Save as PDF" there gives the PDF, named `<number> <job or vendor> <code>`. Users should keep "Background graphics" on and scale at 100 %.
- **A4 pages.** Every page is A4 portrait (210 × 297 mm), in the preview and in the PDF. A PO sheet is drawn at 760 × 1075 px, which is A4. A quotation sheet `.pdf-sheet` is the old form in its own proportions, and every field, stamp and signature position is a percentage of that box: SEI, BDS and SWE were drawn on US Letter (ratio 0.7727), SH on A4. A form is never stretched; `quoteSheet` wraps it in `.pdf-page` (A4 box, `aspect-ratio: 210 / 297`), where it stands at full width in the middle of the height, so a Letter form has 12.6 mm of white paper above and below and SH fills the page. `.pdf-page` carries the preview scale, the gap between pages and the page break; code that needs the form's coordinate box (the stamp position editor) keeps reading `.pdf-sheet`. In print the paper is 760 px wide with `zoom: 1.0434`: Chrome lays an A4 page out as 793.28 × 1122.56 px, so a larger factor makes the sheet wider than the page (shrunk document or an empty extra page). A true A4 quotation form for SEI, BDS or SWE needs a redrawn page image and new coordinates; that changes the form's look and is the owner's decision.
- **Not built (needs a server and secrets).** (1) *Server-made PDF* like the old `/api/pdf`: an authenticated Edge Function that receives a quotation/PO id, loads the rows with the caller's JWT (RLS), renders the same HTML with a headless browser service and returns or stores the PDF in `erp-quotation-files`; needs a renderer (hosted Chromium) and its key as a function secret. (2) *LINE delivery*: an Edge Function holding the LINE channel token and target group id as secrets, which makes the PDF as in (1), creates a short-lived signed link, pushes the message, records the result and sets `sent_line` only after LINE confirms; never from the browser. Until then `sendQuotationToLine` is exported as `null` (not a function), so the workflow keeps its manual "ส่งแล้ว · ปิดงาน" action. (3) The old first-page thumbnail was not found in the old front-end code and is not ported.
## Module: cost (import cost and profit)

`cost.html` is the owner's import-cost page, unchanged in look and calculation. `erp/modules/cost.js` shows it in an iframe. Menu entry **คิดต้นทุนนำเข้า** (`cost/history` is off the menu; the page has its own history tab). Routes: `#/cost/calc` (the tool) and `#/cost/history` (same page, saved-jobs view). Opened on its own, `cost.html` goes to `#/cost/calc`. **เมนูหลัก** goes to `#/home`.

Saved jobs are rows in `erp_cost_reports` (`supabase/migrations/0008_erp_cost_reports.sql`), not a Google Sheet. `company` is a text code (SEI, BDS, SH, SWE; the old form also lists PC) with no foreign key, because migration 0007 is adding companies. `state` (jsonb) is the whole form. The other columns are for the history list. Read: any active ERP user. Insert and update: admin, manager, staff. Delete: admin, manager. A viewer can calculate and open a saved job, and cannot save or delete. Staff cannot delete.

The shell keeps one `page.frame` iframe and does not change its address after Timeline has used it, so this module mounts its own iframe and clears the page padding instead of setting `frame`.

The quotation AI button still posts `action: "extract"` to the existing Apps Script web app. The OpenAI key stays in that script (`OPENAI_API_KEY`), not in this page. Attaching a file posts `action: "uploadFile"` to the same URL. History list, load, save and delete do not call it.

`supabase/import/cost_history_import.mjs` copies an old snapshot into `erp_cost_reports`. The folder holds `list.json` (the old list response) and `records/<id>.json` (each old load response). It reads `ERP_IMPORT_DATABASE_URL`, stores the old id in `state.legacy_id`, and skips an id that is already stored. `--dry-run` prints counts only.

## Module: price (แตกราคา, price breakdown)

`price-breakdown.html` is the staff's old price-breakdown site (Google Sheets + Apps Script) with the ERP skin; `erp/modules/price.js` shows it in an iframe, like the cost module. Menu entry **แตกราคา** in the group ใบเสนอราคา, route `price/breakdown`; the page's own routes follow as `#/price/breakdown/<compare/PT | contracts | contract/C0005 | report | catalog/I001 | dashboard | settings>` (the module mirrors them with `history.replaceState`, so no remount). Opened on its own, the page goes to the ERP shell.

The page still calls `api(action, payload)` as it did against Apps Script; `erp/price-api.js` answers those calls from Supabase (`erp_price_bootstrap`, `erp_price_save_contract`, `erp_price_delete_contract`, `erp_price_save_serials`, `erp_price_save_catalog`, `erp_price_delete_catalog`, table `erp_price_lists`, edge function `erp-price-image`). `erp/price-data.js` holds the price math (% change, reference column, totals, "does the breakdown add up"), the page-row ↔ database-row mapping and the role mapping (admin and manager → `admin`, staff → `editor`, viewer → `viewer`). Do not add a server call to the page that bypasses the adapter.

Tables (`supabase/migrations/0024_price_breakdown.sql`): `erp_price_contracts` (C0001…), `erp_price_items` (IT00001…), `erp_price_serials` (SN00001…), `erp_price_catalog` (code), `erp_price_lists` (type + value), `erp_price_log`. The old ids are the keys. Jobs and catalog items are soft-deleted (`deleted_at`); lines and serials of a job are replaced as a whole on save and get new ids. Read: `erp_price_access()` = admin, or the menu entry `price/breakdown` is enabled for the user. Write: the same plus role admin, manager or staff. `erp_price_items.cost_unit` is not selectable through the table by anyone; read lines through `erp_price_lines()` (security definer: checks the menu right itself, gives `cost_unit` to writers only). `erp_price_save_contract(p_contract, p_items, p_expected)` refuses with `changed_elsewhere` when another person saved the job after the `updated_at` the page last saw; the adapter keeps and sends that time. Pictures (0026): private Google Drive files, `erp_price_catalog.image` = Drive file id. The edge function `supabase/functions/erp-price-image` (imports token and config code from `erp-drive`, secrets `GOOGLE_DRIVE_CREDENTIALS` + `PRICE_IMAGE_FOLDER_ID`) checks the JWT and the price right, streams a picture that a catalog item points at, and adds, replaces (old file → Drive trash when it is in the price folder) and removes pictures. Only the function writes `image` (service role; the column is closed to signed-in users and `erp_price_save_catalog` ignores it). The adapter shows a placeholder, loads four at a time and keeps pictures in Cache Storage `erp-price-images-v1`. Tests: `node --test erp/price-image.test.mjs`.

Rollout, importer (`tools/import-price-breakdown.mjs`), rollback and what was not ported: `docs/price-breakdown.md`. Tests: `node --test erp/price-breakdown.test.mjs`.

## Projects and bidding jobs are one record ("โครงการกับงานประมูลคืออันเดียวกัน")

The owner's old bidding dashboard ("ระบบวิเคราะห์งานประมูลราชการ", a Google Sheet behind a static page) first came into the ERP as a module of its own (`erp_bids`, menu entry งานประมูล). The owner then said a bidding job and a project are the same thing, so since migration 0017 **one job = one row of `erp_projects`, seen in one place**: the menu group โครงการ has รายการโครงการ (`projects/list`), ภาพรวมโครงการ (`projects/analysis`) and งวดงานและส่งมอบ (`projects/milestones`), and there is no bidding menu, list or form any more.

- **Table** `erp_projects` (`supabase/migrations/0017_projects_bids_merge.sql`) gained the fields of the bidding sheet: `fiscal_year_label` (the year exactly as written, "70", "70 / งบกองทุน 69": what the screens group by), `fiscal_year` and `budget_source` (derived from it), `dept_code`, `dept_name`, `product`, `quantity`, `unit_price`, `bid_result` (`null` = not recorded, `won`, `lost`, `not_joined`), `winner` (who got the job when it was not us; empty when won: the winner is then `company_id`), `runner_up`, `bid_date`, `source_ref` (unique; stable key of an imported row), `bid_id` (unique; the `erp_bids` row the project was made from) and `updated_by`. `contract_value` is the job total as recorded (the sheet's "ราคารวม": not always quantity × unit price, and the sheet does not say whether it includes VAT; the note of an imported project says so; nothing multiplies or divides it). Trigger `erp_projects_bid_fill` tidies the text (`dept_code`, `winner`, `runner_up` upper case with single spaces, so "Rid " = "RID"), derives `fiscal_year` / `budget_source`, empties `winner` for a won job, forces `status = 'cancelled'` for `lost` / `not_joined` (check `erp_projects_not_won_is_stopped`) and stamps `updated_by` when an ERP user updates the row (null = untouched import). `erp_issue_project_code()` gives the next `PJ-<year>-<nnnn>` to SQL that runs without an ERP user (migration, import file); the app cannot call it. PJ numbers are one counter per year for all companies, as before.
- **`erp_bids` is an archive.** The migration made one project per bid row (company = the company of ours that won, else the one that was runner-up, else company 1; name = the job, else the product; won → `planning`, so the sign waits at "ได้รับงาน"; lost / not joined → stopped) and nothing reads or writes the table any more. Its policies and `erp_my_menu_group()` are unchanged. Drop it in a later migration once the release is confirmed. `erp_files` rows with `owner_type = 'bid'` (none were ever uploaded from a screen) are not moved.
- **Rights**: the bid fields follow the policies `erp_projects` has had since 0001 (read: any active ERP user; write: admin, manager, staff; delete: admin, manager). The stricter read rule of `erp_bids` (menu group `projects`) went with the table; the page ภาพรวมโครงการ is still hidden per account through the menu key.
- **Rules** `erp/bids-data.js` (pure; tests `node erp/bids-data.test.mjs`): `jobResult(project, quotationStatus)` is the one place that says what a project counts as — the recorded `bid_result` wins; without one, a project that is active or done, or whose quotation was won, is `won`; planning or on hold is `pending` ("รอผล", in no rate); cancelled by hand has no outcome and is not a job of the analysis. `projectJob()` / `projectJobs()` turn project rows into the rows the analysis, the filters and the CSV read (`job_title` = project name, `total` = contract value, `winner` = our company code when won). Also `tidy`, `norm`, `num`, `splitYear`, `yearLabel`, `yearOptions`, `deptOptions`, `filterBids`, `summarise`, `toCsv`, and for the importer `parseCsv`, `rowsToBids`, `assignKeys`, `deriveResult`. The year filter matches the whole year text, as the old page did. Words on every screen and in the chatbot: ได้รับงาน / ไม่ได้งาน / ไม่ได้เข้าร่วม / รอผล (`RESULTS`, `PENDING`, `RESULT_LABEL`).
- **One form**: `openProjectForm()` in `erp/modules/projects.js` ("เพิ่มโครงการ" / "แก้ไขโครงการ") has the required field บริษัท and, under the heading "งานประมูล / การเสนองาน", the optional bid fields. Contract value follows quantity × unit price until somebody types a value. Choosing ไม่ได้งาน / ไม่ได้เข้าร่วม locks the status to ยกเลิก (with a note why) and opens the field ผู้ได้งาน. `erp/modules/project-analysis.js` uses the same form for its "เพิ่มโครงการ" button.
- **List** (`projects/list`): under the project name a line with year, department, product, quantity × unit price and runner-up when recorded; filters for year and department appear when any project has them; the status filter and the chips of the station count line gain ไม่ได้งาน / ไม่ได้เข้าร่วม only when such projects exist; the sum of contract values leaves jobs we did not get out and says how many.
- **Project page** (`projects/list/<id>`): card "ข้อมูลงานประมูล" under the station sign (only when a bid fact is recorded), next to documents, guarantees and the money summary. An id that is no project is looked up as `erp_projects.bid_id`, so an old link `#/bids/list/<bid id>` lands on the project made from that bid.
- **Station sign**: a job with `bid_result` `lost` / `not_joined` ends at station 1 "เสนอราคา" — `projectStations()` returns `hold: 'lost' | 'not_joined'`, `holdLabel` "ไม่ได้งาน" / "ไม่ได้เข้าร่วม", every later station `next`, and a sentence that names who got the job. The view draws it as a deliberate end, not as a job on hold: a cross in the station, the word "จบที่นี่", later stations "ไม่ได้ไปต่อ" on a dashed line, red for ไม่ได้งาน and grey for ไม่ได้เข้าร่วม, no blinking (`.pst.ended`, `.pst-mini.ended` in `project-stations.css`). `bid_result = 'won'` counts stations 1 and 2 as passed without a quotation. The 48 earlier cases of `erp/project-stations.test.mjs` are unchanged; 9 cases cover these states.
- **Analysis** `erp/modules/project-analysis.js` + `project-analysis.css` (`projects/analysis`, title ภาพรวมโครงการ): filters ปีงบ / กรม, the sentence "กำลังดู …", KPI cards, bar cards by company / department / year / product / outcome through `chartCard`, the table "บริษัทไหนได้งานอะไร" (company × department | year | product) and the sortable list; a bar or a cell narrows the list, a row opens the project; CSV and print kept. Our companies are drawn in their company colour (`erp/company-colour.js`), every other name in grey. Groups without a value ("ไม่ระบุกรม", "ยังไม่ทราบผล") go last and are never named as the largest.
- **Menu keys and old links**: `erp/modules/bids.js` is now only two redirects — `#/bids/analysis` → `#/projects/analysis`, `#/bids/list` → `#/projects/list` (a tail such as a bid id is carried over, see above). The per-account key of the page is now `projects/analysis`: migration 0017 added it to every account that had `bids/analysis` hidden and left the old key in the list (harmless: it hides nothing by itself, and the rights dialog keeps keys it does not know). `nav.js` keeps `bids/analysis` and `bids/list` in `OFF_MENU` under the new pages, so the redirects follow the visibility of the page they lead to. Links in old chatbot answers (`bids/list/<id>`) still open.
- **Import** `tools/import-bids.mjs`: `node tools/import-bids.mjs <sheet.csv> [--out file.sql] [--report file.md] [--dry-run]`. Reads the CSV only and writes one SQL file plus a report (rows, skipped lines, totals per fiscal year / department / winner, warnings); it never connects to a database. The SQL writes `erp_projects`: a job is found by `source_ref` ("sheet:" + hash of year text | department | job | product; a corrected price keeps the key, a renamed job becomes a new row). A new job becomes one project with the next PJ number; a job already there only gets corrected quantity, unit price, total, runner-up and winner, and only while nobody changed the project in the ERP (`updated_by` null) and it has not started; company, outcome, status and name are never changed by a re-run; a job whose old `erp_bids` row exists is never created a second time; nothing is deleted. Never commit a real or masked sheet: every file of this repository is served by the web site.
- **Overview** (`erp/modules/home-workflow.js`, block การไหลของงาน): the stage โครงการ shows "วางแผนหรือกำลังทำ" (projects planning or active) and "ได้งานแล้ว ยังไม่เริ่ม" (`bid_result = 'won'` and `status = 'planning'`, link to `projects/analysis`). "ต้องติดตามวันนี้" (`home-follow.js`) reads milestones only and did not change.
- **Chatbot**: `search_bids` and `bid_summary` (group `projects`, one marked block of `supabase/functions/erp-chat/tools.js`) are thin views of `erp_projects` built with `projectJobs()`, so their numbers equal the page. They cite `projects/list/<id>` with the project code — the same link `search_projects` gives, so a job is answered once; `search_projects` adds `bid_result` in words when an outcome is recorded. Both tools are hidden when `projects/analysis` or the old `bids/analysis` is hidden for the account.

## Job number ("เลขจ๊อบ"): one job ties the PO, the income register and the LG

Owner's rule (2026-12-06): a won project has a job number, and purchase orders, income rows and letters of guarantee of that job are tied together. The link itself is `project_id` (it existed on all three tables); the job number is how people name and find the project.

- **Migration** `supabase/migrations/0028_job_link.sql` (idempotent, rollback notes at the end). `erp_projects.job_no`: typed by hand, stored upper case without spaces (`erp_job_key`), unique among projects, loose shape `^[A-Z0-9][A-Z0-9._/-]{2,19}$` (the usual number is J + company letter + 2-digit Buddhist year + 3 digits, old ones are longer), refused when `bid_result` is `lost` / `not_joined`. No automatic numbering.
- **Income register**: a row whose `job_no` matches exactly one project is linked by the database (`erp_income_job_link` on the row, `erp_projects_job_link` when a project gets, changes or loses its number or is deleted). `erp_income_jobs.project_linked_by_job` (not writable by signed-in users) tells an automatic link from one a person chose; only automatic links are ever moved or removed. `select * from public.erp_job_link_all();` (SQL editor only) repeats the whole matching and answers `linked`, `unlinked`.
- **Old purchase history**: nothing stored, no row changed. `erp_job_history(p_job)` (invoker, so the history's read rule applies) returns the rows whose `job` cell names the number; a cell with several numbers ("JS69001, JW69002", separated by comma, semicolon or line break) counts in full for each job.
- **New POs and LG** keep `project_id`, chosen in the form.
- **Rules** `erp/job-link.js` (pure part mirrors the SQL; tests `node --test erp/job-link.test.mjs`): `jobKey`, `jobKeys`, `jobProblem`, `projectLabel` ("JS69001 · code · name"), `matchesJobSearch`, the three summaries of the project page, `loadJobProjects` (falls back to "no job numbers" while 0028 is not installed), `jobPicker(select)` (search box over a project `<select>`: number or name, the chosen option stays, a single hit is chosen), `attachJobList` (suggestions for the JOB box of the income form).
- **Screens**: project form field "เลขจ๊อบ" (disabled for a job that was not won; the other project is named when the number is taken); project list shows the number under the code and searches it; PO form (domestic and import) and LG form have the search box above the project list; PO list, LG list and LG page show `งาน <number>` linking to the project (class `.job-tag` in `erp/core.css`); income register links JOB to the project.
- **Project page** `erp/modules/project-job.js`: section "งานนี้" under the overview card replaces the PO card and the LG card — purchase orders (live POs in baht via `poBaht`, cancelled ones left out, plus the old history by job number), income rows (full amount, received, outstanding, %), LG (held, returned, expiry). Each block follows the menu right of its page: POs `quotation-purchase/domestic` / `import` / `purchase/orders`, history `quotation-purchase/history`, income `finance/income-register`, LG `finance/guarantees`.
- **Offline check of the migration**: embedded PostgreSQL, all migrations in order, 10 groups (keys, uniqueness, lost job, matching both ways, chosen links untouched, re-run, delete, history, rights).

## Staff name per login account and the access log ("ชื่อพนักงาน" + "ประวัติการเข้าใช้งาน")

Owner's rule (2026-12-07): each login gets the employee's name, the name is shown at sign-in, and access is logged.

- **Migration** `supabase/migrations/0029_staff_login_log.sql` (idempotent, rollback notes at the end). `erp_users.staff_name`, `position` (both may be empty; at most 120 characters; written only by `erp-auth` with the service role, like every column of `erp_users`). Table `erp_access_log` (`at`, `event`, `user_id`, `login_name` as typed, `actor_id`, `detail`, `ip`, `agent`): RLS on, one policy (read, administrators), no write grant for a browser role; the service role may insert and read, nobody may update or delete a row except `erp_access_log_purge(days)` (administrator or service role, default 365, never under 90). `erp_access_last_logins()` gives the last successful sign-in per account (administrators). `erp_auth_verify` keeps its checks and its lock and adds, for the log only, `log` (`login_unknown` / `login_inactive` / `login_bad_pin` / `login_locked`) and, on success, `staff_name` and `position`.
- **Function** `supabase/functions/erp-auth/index.ts` + `log.js` (plain JS, shared with the tests). Every sign-in attempt, sign-out (`action: 'logout'`, sent by the browser before it drops its session), PIN change, PIN reset and account creation / edit writes one row. **Never in the log: a PIN, right or wrong.** A failed write never fails the request (`writeLog` swallows it), so the function also runs before 0029 is installed. The reason kept for the log is not sent to the browser: an unknown name, a closed account and a wrong PIN still answer the same "ชื่อหรือ PIN ไม่ถูกต้อง". The staff name leaves the function only after the PIN was right. IP = `cf-connecting-ip`, else `x-real-ip`, else the first hop of `x-forwarded-for`; the device is shortened to "Chrome 126 · Windows".
- **Rules** `erp/access-log.js` (pure; tests `node --test erp/access-log.test.mjs`, which also load the real `index.ts` against a double of Supabase): `staffName(u)` (staff name, else login name) — use it wherever a person is named; event labels and filters; Thai-day ranges; CSV with formula protection (a typed login name is untrusted text).
- **Screens**: after a correct name + PIN the card "ยินดีต้อนรับ คุณ…" (position, last sign-in) shows for about two seconds or until the button is pressed (`welcome()` in `erp/app.js`); the sign-in form itself never shows a staff name. Top bar, user menu and the greeting of ภาพรวม use `staffName`. ตั้งค่า → ผู้ใช้ระบบ: fields ชื่อพนักงาน / ตำแหน่ง on create and edit (administrator), column เข้าใช้ล่าสุด. ตั้งค่า → ประวัติการเข้าใช้งาน (`admin/access-log`, `need: 'admin'`, `erp/modules/access-log.js`): summary (people in today, failed attempts in 7 days), filters (person, event, dates), 50 rows a page, CSV export (at most 10,000 rows a time). Read only.
- **Rollout**: migration and function may go in either order (each works without the other); the web needs neither to open, but shows names and the log only when both are in. No schedule is set for the retention; the migration file has the `pg_cron` line to use.
- **Not done here**: what people open or change inside the ERP is not logged (only sign-in, sign-out and account events).

## A purchase order can be edited after it was issued ("แก้ไขใบสั่งซื้อที่ออกแล้ว")

Owner's rule (2026-12-08): an order that was issued, sent to the supplier or received can still be edited.

- **Rules** `erp/po-edit.js` (pure; tests `node --test erp/po-edit.test.mjs`): `canEditPo(order, write)` — every status but `cancelled`, never from the trash, only with the right to write; `saveStatus(original, draft)` — an order past `issued` (`ordered`, `sent`, `partial`, `received`) is saved with the status it has and has no "บันทึกฉบับร่าง" button; `editNotice(status)` — the warning on top of the form for `sent`, `partial`, `received` (it informs, it does not block). Both screens use them: the list and the form in `erp/modules/quotation-purchase.js`, and the button "แก้ไขใบสั่งซื้อ" of `erp/modules/purchase.js`. The edits are listed in Thai (when · who · status then · total before → after) on the form and, for everybody who may read the order, in the section "ประวัติการแก้ไขหลังออกใบ" of the detail page (`purchase/orders/<id>`).
- **Migration** `supabase/migrations/0030_po_edit_after_issue.sql` (idempotent, rollback notes at the end; test `supabase/tests/0030_po_edit_after_issue.sql`, for a disposable database). Only the purchase-order path of `erp_save_document` changes: `partial` is no longer locked, `cancelled` is locked in the database too, an order past `issued` keeps its status whatever the header says, and every save of an order that is not a draft adds `{"edit": true, "status", "at", "by", "total_before", "total_after"}` to its `history`. Status entries keep their shape (`{from, to}`); code that looks for a status change must test for `to`, as the list does.
- **Receiving is a status, not a quantity.** There is no receipt table and `erp_po_items` has no received quantity, so the lines of a received order can be replaced without losing a receiving record, and nothing can be checked against "already received". If receiving per line is added later, the save must refuse a quantity under the received one.
- **What stays**: the number (unless the person types another one in the field เลขที่, as before), the project and job, the shipments (`erp_shipments.po_id`) and with them the purchase type, the version check (`conflict`), the trash lock. Dashboards, เงินออก, the project cost (`erp_project_summary`) and the import cards read the order live; nothing is cached.

## The issuing company of a purchase order can be changed on edit ("เปลี่ยนบริษัทผู้ออกใบสั่งซื้อ")

Owner's rule (2026-12-08): when an order is edited, any company of the group can be chosen as its issuer, as on a new order.

- **Migration** `supabase/migrations/0031_po_change_company.sql` (idempotent, rollback notes at the end; test `supabase/tests/0031_po_change_company.sql`). Purchase-order path of `erp_save_document` only; quotations and invoices still answer `bad_company`.
- **Number.** The old number belongs to the old company. Without a typed number the order takes the next number of the new company when it is saved (`erp_issue_company_number`); a typed number is used as typed. The old company's counter is never moved back. The unique rule (company, number) decides about duplicates, as before. A change of number also makes the status trigger add `{from, to, oldNo, newNo}` with `from = to`: code that looks for a real status change must ignore such an entry (the list does).
- **Project.** A project belongs to one company (foreign key `(project_id, company_id)`), so the form takes a project of the old company off the order and says so; the database refuses one with `project_other_company`. The order then no longer shows under that job number until a project of the new company is chosen. Job links, the income register and LG are tied to the project, not to the order: nothing of them changes.
- **Payments.** `erp_expenses.po_id` carries the company of the order (foreign key `(po_id, company_id)`). An order with any such row cannot change company (`po_has_expenses`); nothing is moved silently. The form asks for such rows when it opens and closes the company choice with the reason under it. Shipments have no company and follow their order.
- **Form** (`erp/modules/quotation-purchase.js`, rules in `erp/po-edit.js`: `companyMoved`, `typedNumber`, `companyNoticeLines`): the company choice is open on edit; choosing another company empties the number box (placeholder = the next number of that company), filters the projects, puts the new company's approver under the signature and shows a warning under the choice. Everything else the person typed stays. Choosing the original company again restores the number, the project and the approver. The preview and the print take letterhead, signature and stamp from the chosen company.
- **History.** The edit entry also carries `company_before`, `company_after` (codes), `no_before`, `no_after`, and is written for a draft too when the company changes; the form and the detail page show it in Thai.

## Design system

Source: `erp/core.css` (the only shared stylesheet). One look for the whole app: calm, flat, business. White surfaces on a light grey page, one blue for actions, colour only where it carries meaning (status, money that is late). No gradients, no glass, no emoji as icons. Light is the default theme; dark is `:root[data-theme="dark"]` (`index.html` always sets `data-theme` to `light` or `dark`).

**Screen skin and tone (`erp/vivid.css`, screen only): blue and white.** `vivid.css` is loaded after `core.css` and re-defines the colour tokens for the screen; print keeps `core.css`. The owner asked for a blue and white tone, so:
- One blue family carries brand, sidebar head, banners, primary actions, KPI tiles, tabs, links and focus: `--navy-deep`, `--navy`, `--royal-deep`, `--royal`, `--azure`, `--steel`, `--sky`, `--sky-soft`, `--blue-grey`. Surfaces are white and very light blue-grey (`--bg-0`, `--bg-2`, `--area-wash`).
- No purple, orange, pink, teal or lime as decoration. Green, amber and red (`--success*`, `--warning*`, `--danger*`) are used only for meaning: done or positive, waiting, overdue / delete / negative. `.badge.purple` is a navy tint.
- The page body of every module is blue: each group sets `--area` (`[data-area]`) to a shade of blue for its banner, buttons, table heads and washes. Every `--area` value must keep 4.5:1 as text on `--area-wash` and under white text.
- **Menu colours.** The owner asked for the menu to be told apart by colour, so each of the ten main groups has one hue, `--m-home … --m-help` (blue, sky, violet, orange, teal, green, gold, pink, slate, olive; pastel versions in the dark theme). `.nav [data-group]` and `.shell[data-area]` turn it into `--hue`, `--hue-ink` (text on the tint) and `--hue-wash` (the tint). The hue is used only for: the icon tile, the active/open tint and left mark, the sub-menu guide line and the count pills in the side menu, and the icon tile of the page in the top bar crumb and in the page title. Nothing in the page body may use `--hue`, with one exception the owner asked for: the line of a station strip (next bullet); these are identity colours for icon tiles, not status colours. A new hue must keep 4.5:1 for white (dark theme: `--night`) on it and for its ink on its tint.
- **Station strips ("ป้ายสถานี").** The owner asked to see where a job is "like the station strip in a skytrain". `erp/project-stations.js` is the one place that decides it, as pure functions with tests (`node erp/project-stations.test.mjs`): `projectStations()` for a job (เสนอราคา → ได้รับงาน → สั่งซื้อ/นำเข้า → รับของ → ส่งมอบงาน → วางบิล → รับเงินครบ → ปิดงาน) and `poStations()` for a purchase order (ร่าง → ออกใบสั่งซื้อ → ส่งผู้ขาย → [ขนส่ง → ศุลกากร for imports] → รับของครบ). Stations are derived from rows that already exist (project status, linked quotation, purchase orders, shipments, milestones, invoices, receipts) and are read-only: there is no stored station, no new field, and no control on the strip changes a status. A station is `done` only when the rows prove it; a station with nothing recorded is `skipped` when a later one is done; the current station is the first that is neither; `on_hold` / `cancelled` grey the line and name the station the job stopped at. A bidding job we did not get (`bid_result` `lost` / `not_joined`) ends at station 1 with its own look (cross, "จบที่นี่", red or grey; see "Projects and bidding jobs are one record"). Lateness (red pill with days) comes from the quotation's valid-until date, a PO's expected date, a milestone's due date or an invoice's due date. `erp/modules/project-stations-view.js` + `project-stations.css` draw it: `stationStrip()` (full strip, each station a button with its documents), `miniStrip()` (dots for a list row) and `stationCountLine()` (jobs per station, used as the "which station" filter on the project list). The frame of a strip (top edge, chips) takes `--hue` of the module it is shown in (teal in projects, orange in purchasing). Each station has a colour of its own, as the owner asked: `STATION_TONE` in the view maps a station key to one of nine tokens `--s-violet … --s-slate` in `project-stations.css`, which point at the menu hues `--m-*` (so they have a dark version and pass 4.5:1 under white / `--night`). A job goes once round the colour wheel (violet, pink, orange, gold, green, teal, sky, blue); a purchase order follows its badge colours (slate, blue, orange, sky, gold, green). The line between two stations is a gradient of their colours; the waiting line wears the colour of the current station (`--cur`). Colour never carries the meaning alone (name and number are always there) and red stays reserved for "late". The current station blinks (lamp, two rings, glowing label, a light running to the next station; dots in lists blink softly): one blink is 1.4 s, it stops while the pointer or keyboard focus is on the strip, does not run for jobs on hold or cancelled, and is off under `prefers-reduced-motion`. Below 720 px the full strip stands upright. Change a rule in `project-stations.js` and its test together, and keep the help text (`help.js`, topics โครงการ and จัดซื้อและนำเข้า) and `STATION_RULE` in step.
- **Station strip of a guarantee letter (LG).** The same sign, not a second implementation: `guaranteeStations()` in `erp/project-stations.js` (tests: `node erp/guarantee-stations.test.mjs`) and the same view functions. It decides nothing: it is given the `st` and `days` that `classify()` in `erp/guarantee-rules.js` worked out and only says which of five stations that status is — `pend` → รอออกหนังสือ, `ok` → ออกแล้ว ยังมีผล, `warn` (90 days or fewer) → ใกล้ครบกำหนด, `late` and `old` → ครบกำหนด รอรับคืน with the days overdue as the red note (`late.short` "เลย N วัน"; `old` also carries the red flag "หมดอายุเกิน 1 ปี"), `done` → every station passed. `na` (start date, no end date) stays at ออกแล้ว ยังมีผล with the amber flag "ไม่ระบุวันสิ้นสุด" and is counted apart (`bucket: 'no_end'`), because the register does not count it as a letter in force (`isActive`) either; so station 2 + station 3 = the KPI "เงินค้ำที่ยังมีผล", station 3 = "ครบใน 90 วัน", station 4 = "เลยกำหนด ยังไม่คืน". A letter returned before its end date shows ใกล้ครบกำหนด / ครบกำหนด รอรับคืน as `skipped`. `erp/modules/guarantees.js` shows it in three places: `stationStrip()` on the detail page, `stationCountLine()` ("หนังสืออยู่ที่สถานีไหน") at the top of the list tab — its numbers follow the other filters, the station picked narrows the list, the CSV export and the print of that tab only, and it is not kept in the address — and `miniStrip()` under the status badge of every table row. For this `stationCountLine()` takes `stations`, `title`, `hint`, `label`, `unit`, `chips` and `fit` (a short line that stays on a phone screen), and `stationStrip()` takes `docWord` / `empty`; the defaults are the job line, unchanged. A change of the status rules belongs in `guarantee-rules.js`; here only the station of a status, with its test, the help text (topic ติดตามหนังสือค้ำประกัน) and `LG_STATION_RULE`.
- Charts: series colours are `--chart-1…5` in `charts.css` (navy, sky, royal, pale, blue-grey), ordered so neighbours differ in depth; series are named on the chart or in its key and lines differ by dash. A chart asks for green/amber/red by name (`spec.colors`, see `quoteColors` / `poColors`) only for done, lost and cancelled. Billed, received and spent use navy, sky and blue-grey on the overview, in the monthly table and in the finance chart.
- `erp/survey-terrain.png` is drawn in green; it is shown grey with `mix-blend-mode: luminosity`, so it takes the blue of the band behind it. Company marks (`.ql-mark`) keep the colour saved with each company, and `cost.html` keeps its own colours.

**Rules for module CSS**
- Use the tokens below; do not write raw hex colours, raw font sizes or new shadows. A colour that must differ between themes needs a token, not a `[data-theme]` override in the module.
- Every variable and class name that existed before the refresh still works (`--panel`, `--panel-strong`, `--border`, `--muted`, `--accent`, `--modal-bg`, `.card`, `.stat`, `.grid`, `.badge`, `.dt…`, `.modal…`, `.field`, `.items…`, `.totals`, …). `--accent`, `--modal-bg`, `--header-bg`, `--sidebar-bg`, `--aurora*` are now flat colours and exist only for old code: do not use them in new code.
- Prefix module classes (`qw-`, `qpo-`, `fin-`, …). Never restyle a shared class globally from a module file.
- Text sizes: nothing under 12 px; body text 14 to 15 px. Thai needs line-height 1.5 or more for running text.
- Every interactive element keeps the shared focus ring (`:focus-visible`); do not remove outlines. Touch targets are at least 44 px high under 800 px width.
- Contrast: text tokens are AA (4.5:1) on the surfaces listed with them. Coloured text goes on its `-soft` background or on a surface, never on another colour.

**Tokens**

| Group | Tokens | Use |
|---|---|---|
| Surfaces | `--bg-0` page, `--bg-1` surface (cards, sidebar, dialogs), `--bg-2` sunken (table head, segmented control), `--panel` card, `--panel-strong` hover / raised part, `--row-hover`, `--input-bg`, `--backdrop` | aliases `--surface`, `--surface-2`, `--surface-hover` |
| Lines | `--border`, `--border-strong` (inputs, buttons) | 1 px only |
| Text | `--text`, `--muted` (labels, secondary), `--dim` (hints, placeholders) | all AA on `--bg-0`, `--bg-1`, `--bg-2` |
| Brand | `--primary` (links, active marks), `--primary-strong`, `--primary-soft` + `--primary-text` (tinted background + its text), `--btn-primary-bg`, `--btn-primary-hover`, `--on-primary` | one primary button per view |
| States | `--success`, `--warning`, `--danger`, `--info` each with `-soft` (background) and `-text` (text on that background); `--violet-soft/-text`, `--neutral-soft/-text`; `--danger-hover` | old names `--emerald`, `--amber`, `--rose`, `--purple` are text-safe colours of the same hues |
| Focus | `--focus`, `--focus-ring` | inputs use the ring, everything else the outline |
| Type | `--font` (`'Anuphan'`), `--mono`; sizes `--fs-xs` 12, `--fs-sm` 13, `--fs-md` 14, `--fs-base` 15, `--fs-lg` 16, `--fs-xl` 18, `--fs-2xl` 22, `--fs-3xl` 28; `--lh` 1.6, `--lh-snug` 1.45, `--lh-tight` 1.38; weights `--fw-normal` (400), `--fw-semibold` (600), `--fw-bold` (700) (`--fw-medium` aliases `--fw-normal`) | page title `--fs-2xl`, section title `--fs-lg`, card title `--fs-base`, table and form text `--fs-md`, hints `--fs-sm` |
| Space | `--sp-1` 4, `--sp-2` 8, `--sp-3` 12, `--sp-4` 16, `--sp-5` 20, `--sp-6` 24, `--sp-8` 32, `--sp-10` 40, `--sp-12` 48 | gaps and padding on the 4 px grid |
| Shape | `--radius-sm` 6, `--radius-md` 8 (controls), `--radius` 10 (cards), `--radius-lg` 14 (dialogs), `--radius-full`; `--control-h` 38, `--control-h-sm` 32, `--control-h-lg` 44 | |
| Elevation | `--shadow-xs` (cards, buttons), `--shadow-sm` (hover), `--shadow-md` (`--shadow`), `--shadow-lg` (dialogs, menus, toasts) | |
| Layout | `--sidebar-w` 256, `--topbar-h` 56, `--page-max` 1280, `--page-pad` 28 / 20 / 14 | |

**Components** (class → what it is)

| Area | Classes |
|---|---|
| Buttons | `.btn` (default, outlined), `.btn.primary`, `.btn.danger`, `.btn.ghost` (no border), `.btn.subtle` (tinted), sizes `.small` `.large`, `.block`; `.btn-group`; `.icon-btn` (square, icon only, needs `aria-label`) |
| Inputs | `.input` on `input`, `select`, `textarea` (also `.input.small`); inside `.field` no class is needed. `.field` = label + control + `.help` / `.err`; `.field.full`, `.field.check`, `.field.invalid`, `.req`; `.form-grid` (2 columns, 1 on phones); `.form-section` (titled block inside a long form); `.form-error` (`.info` for a neutral note); `.action-bar` (sticky save row of a full-page form) |
| Page header | `.page-head` > `.titles` (`h2`, `.subtitle`) + `.actions` — use `pageHeader()` from core.js |
| Section header | `.section-head` > `h3`, `.note`, `.actions` |
| Filter bar | `.filter-bar`: search input (`.input.grow`), selects, then `.count` on the right. Sits directly above its table or list |
| Cards | `.card` (padded), `.card.pad-0` with `.card-head` (`h3`, `.note`) + `.card-body`, `.card.flat` |
| Numbers | `.kpi-grid` > `.kpi` (`.kpi-label` with `.kpi-ico`, `.kpi-value` (+ `small` unit), `.kpi-hint`; states `.ok` `.warn` `.danger`); older `.grid` > `.card.stat` (`.k` `.v` `.d`) still works |
| Charts | `.card.chart-card` > `.card-head` + `.chart-box` (min-height 260 px; the chart fills it) |
| Lists | `.list` > `.list-row` (`.l` with `.a` main / `.b` secondary, `.r` right side, `.late`) |
| Tables | `dataTable()` output (`.dt-tools`, `.dt-scroll`, `table.dt`, `.dt-pager`); hand-made tables: `.table-wrap` > `table.table` (same look); cells `.right` `.center` |
| Status | `.badge` + `gray blue green amber red purple` (`statusBadge()`), optional `.dot`; `.chip` (filter pill, `.active`) |
| Tabs | `.tabs` > `.tab` (`.active` or `aria-selected="true"`): views of one page. `.seg` > buttons: a small switch between two or three modes |
| Dialogs | `openForm()` / `confirmBox()` output: `.modal-backdrop` > `.modal` (`.wide`, `.narrow`) > `.modal-head`, `.modal-body`, `.modal-foot` (`.left`). A sheet from the bottom under 600 px |
| Messages | `toast()`; `.alert` + `info ok warn err` (inline); `.empty` (`.big` icon, `.t` title, text; `.small`); `.loading`; `.skeleton`; `.spinner` |
| Popover menu | `.menu-wrap` > trigger + `.menu` > `.menu-item` (`.danger`), `.menu-sep`, `.menu-head` |
| Utilities | `.muted` `.dim` `.right` `.center` `.nowrap` `.truncate` `.num` `.mono` `.row` `.spacer` `.stack` `.sr-only` `.divider` `.text-ok` `.text-warn` `.text-err` `.grid-2` `.grid-3` `.kv` `.totals` `.icon` |

**Page pattern.** `pageHeader` (title = the menu label, one line of subtitle at most, primary action on the right) → optional KPI row → `.filter-bar` → table or cards. Full-page forms: sections in cards, `.action-bar` at the bottom with the primary button last. Dialog forms: `openForm`.

**Responsive rules** (check 1440, 768, 390)
- Above 960 px: fixed sidebar + top bar. At 960 px and below the sidebar is a drawer opened from the top bar.
- 600 px and below: one column (`.form-grid`, `.grid-2`, `.grid-3`), KPI cards two per row, page padding 14 px, dialogs become bottom sheets, header actions fill the row.
- A page never scrolls sideways. Wide tables scroll inside `.dt-scroll` / `.table-wrap`.
- Reserve the height of things that load later (`.kpi-value`, `.chart-box`, `.skeleton`) so the page does not jump.

**Icons.** `icon(name, cls?)` from core.js returns an inline SVG (`.icon`, `.icon.sm`, `.icon.lg`; it takes the text colour). Names: `home calendar quote cart folder money calculator database settings help menu close sun moon chevron chevron-down logout key alert lock compass offline truck clock inbox chart check plus flag users arrow search trash edit info print download upload eye copy refresh filter sort-up sort-down dot`. `pageHeader` actions and `emptyBox` take an icon name in `icon`. Do not use emoji as icons; add a path to `ICONS` in core.js when a new one is needed.

### Navigation (`erp/nav.js`)

The menu is defined once, in `erp/nav.js`. `erp/app.js` draws it; a module's `title`, `icon` and `order` no longer place anything in the sidebar, and `page.title` is only the fallback name of a page that nav.js does not list. To add, move or rename a menu entry, edit `MENU` in nav.js and nothing else.

- `NAV_GROUPS = [{ key, label }]`: the ten main groups in display order. Keys are stored per user (`erp_users.menu_groups`) and **never change once released**: `home`, `timeline`, `quotation`, `purchase`, `projects`, `finance`, `cost`, `master`, `settings`, `help`. Labels may change.
- `MENU[key] = [{ route, label, need?, right?, rightLabel? }]`: `route` is `module/page`; `need` is a `can()` permission (`write`, `delete`, `admin`). `right` names another entry whose tick this entry follows: it has no tick of its own in the rights dialog (`menuCatalog()` leaves it out) and it is shown, opened and blocked together with that entry. `rightLabel` is the wording of the tick when one tick covers more than the entry's own page. Use it when two pages read the same data, so that the menu, the row policies and the chat tool cannot disagree (the purchase history is the example). An entry shows when the role allows it, the module offers the page (`page.visible()`), and the group is visible for the user. A group with one entry is a single link.
- `OFF_MENU`: pages that left the menu. They still open by URL and from links inside pages; each names its group and the menu entry to highlight (`under`). A page whose `under` entry (or that entry's `right`) is hidden for the account is blocked too. A removed page keeps its address by a module page `{ id, title, redirect: 'module/page' }` (the shell follows it) plus its `OFF_MENU` line: `quotation-purchase/dashboard` (the removed “ภาพรวมจัดซื้อ”) → `quotation-purchase/history-overview`.
- A route that is listed nowhere (a page added to a module later) gets its group from the module id (`MODULE_GROUP`) and is appended to that group in the sidebar automatically, so a new page is never unreachable. List it in `MENU` to give it a proper place and label.
- Helpers: `menuCatalog()`, `routeAllowed(profile, path)`, `routeInfo(route)` → `{ group, groupLabel, label, under, inMenu, need }`, `buildMenu(profile, hasPage)`, `knownRoutes()`, `PIN_ROUTE`.

| Menu group (key) | Entries → route |
|---|---|
| ภาพรวม (`home`) | `home/dashboard` |
| Timeline งาน (`timeline`) | `timeline/board` |
| ใบเสนอราคา (`quotation`) | คำขอใบเสนอราคา `quotation/requests` · สร้างใบเสนอราคา `quotation/create` (write) · ฉบับร่าง `quotation/drafts` · ใบเสนอราคาทั้งหมด `quotation/quotes` (group landing) · ข้อมูลเก่า `quotation/legacy` · ถังขยะ `quotation/trash` · ตั้งค่าใบเสนอราคา `quotation/settings` |
| จัดซื้อและนำเข้า (`purchase`) | ภาพรวมประวัติการจัดซื้อ `quotation-purchase/history-overview` (right: `quotation-purchase/history`) · สร้างใบสั่งซื้อ `quotation-purchase/create` (write) · ใบสั่งซื้อในประเทศ `quotation-purchase/domestic` · ใบสั่งซื้อต่างประเทศ `quotation-purchase/import` · รอรับของ `quotation-purchase/receive` · ประวัติการสั่งซื้อ `quotation-purchase/history` · การขนส่งนำเข้า `purchase/shipments` · จำลองค่าขนส่ง `purchase/simulate` · ถังขยะ `quotation-purchase/trash` · ตั้งค่าใบสั่งซื้อ `quotation-purchase/settings` |
| โครงการ (`projects`) | รายการโครงการ `projects/list` · งวดงานและส่งมอบ `projects/milestones` |
| การเงิน (`finance`) | ใบแจ้งหนี้ `finance/invoices` · รับชำระเงิน `finance/receipts` · ค่าใช้จ่าย `finance/expenses` · รายงานกำไร `finance/profit` |
| คิดต้นทุนนำเข้า (`cost`) | `cost/calc` |
| ข้อมูลหลัก (`master`) | ลูกค้า `sales/customers` · สินค้าและบริการ `sales/products` · ผู้ขาย `purchase/suppliers` · บริษัท `quotation/company` |
| ตั้งค่า (`settings`) | ผู้ใช้ระบบ `admin/users` · หมวดเอกสาร `admin/doc-types` (admin) · สำรองข้อมูล `admin/backup` (admin) |
| คู่มือ (`help`) | `help/guide` |

Left the menu, still routable (group, highlighted entry): `sales/quotations` (quotation, ใบเสนอราคาทั้งหมด) · `purchase/orders` (purchase, ใบสั่งซื้อทั้งหมด) · `quotation/library` (master, ลูกค้า) · `quotation-purchase/vendors` (master, ผู้ขาย) · `admin/company` (master, บริษัท) · `cost/history` (cost, คิดต้นทุนนำเข้า; the cost page has its own history tab) · `admin/pin` (no group: opened from the user menu, always allowed).

Both document settings link to ข้อมูลหลัก → บริษัท (`quotation/company`) for shared company and signer data, signatures and stamps. The old `admin/company` address opens the same company screen. PO settings retain the original `settings` group permission and the unchanged `quotation-purchase/settings` item key. The old `quotation/dashboard` address opens `quotation/quotes` with its year filter retained when both menu keys are allowed.

**Per-user menu visibility.** In ตั้งค่า → ผู้ใช้ระบบ → ตั้งสิทธิ์เมนู, an administrator selects groups and individual entries or copies the choices from another account. Migration 0009's `menu_groups text[]` still contains the allowed groups (`NULL` means all groups); migration 0014's `menu_hidden text[]` contains unchecked `module/page` keys. Existing group-only settings still allow ภาพรวม and คู่มือ. Migration 0014 allows those entries to be unchecked explicitly. The administrator always sees all menus and every role can open เปลี่ยน PIN. Hidden links and tabs are removed from view and a direct route displays “ไม่มีสิทธิ์เข้าเมนูนี้”. Older routes that combine multiple lists require visible menus for each list. Home skips blocks for hidden menus. Changes reach the account when it next loads the ERP. Chat tools check the same menu rules on each request. Existing database row policies still determine data access and changes independently of these menu settings.

**Shell.** Sidebar (brand, groups; the open page's group is open and marked and closes again when you leave it; a group opened by hand stays open and is remembered in `localStorage['erp-nav-open']`), top bar (menu button at 960 px and below, "group › page", theme switch, user button with a menu: change PIN, sign out), drawer on small screens (Esc or a tap outside closes it), "skip to content" link for keyboards. `timeline.html` inside the shell hides its own logo, title and theme switch (`html.embedded`).

**Home (overview).** One reading order, top to bottom; written for a reader who does not read charts. `erp/modules/home.js` only places the blocks:
1. **Period and answers** (`mountExec({ today, visible })` of `erp/modules/home-exec.js` → `{ top, charts, detailTopics, showDetail(host), stop() }`). One period switch (เดือนนี้ / ปีนี้ / ปีก่อน / เลือกปี, Buddhist-era years, kept in `localStorage['erp-home-period']`); beside it the period in words (`periodWords`: `ตั้งแต่ 1 ธ.ค. ถึง 31 ธ.ค. 2569 · เทียบกับเดือนก่อน`). Then at most five answer cards (`.ov-card`, `data-answer`): **เงินเข้า − เงินออก = เหลือ** for the period (`in`, `out`, `net`; the signs between the cards are CSS) and, under their own heading "ยอดค้าง ณ วันนี้", **ลูกค้ายังค้างจ่ายเรา** (`owed`) and **เรายังต้องจ่าย** (`owe`). Each card: the name, the amount (`plainMoney`), one sentence that says what the number is, the comparison in words (arrow icon + word badge — colour is never the only signal) and "ดูรายการ" to the filtered list. An account without the money menus gets `invoiced` or `quoted` instead. "ตัวเลขเหล่านี้นับอย่างไร" under the cards holds the definitions (`HOW` in home-exec.js) — keep jargon (VAT, the date a number is counted by) there, not on the cards.
2. **ต้องติดตามวันนี้** (`mountFollow(el, { today, visible })` of `erp/modules/home-follow.js`). One line in words per kind of work, overdue first (`followLine`, `followOrder` in `erp/home-data.js`): red "เกินกำหนด", amber "ใกล้ถึงกำหนด", blue "รออยู่". A click opens the rows (each links to its document; the last link opens the full list). Lines with nothing to do are named in one closing line. **To add a line from another module, add one entry to `FOLLOW_UPS`** (the top of that file documents the fields); the icon tile takes the menu colour of the entry's `group`. A query there returns only what needs attention — the complete lists live on the module pages.
3. **Charts** — at most two (`.ov-chart`): quotations per month and profit per job. The bold title is the conclusion (first clause of the story's sentence, `splitSay`), the rest of the sentence sits under it; every bar carries its amount in baht (`barMoney`: to the baht, `1.2 ล้าน` from one million up; the full amount opens on hover, tap or focus); one line says how to read the bars. No legend, no unit to look up.
4. **ดูรายละเอียดเพิ่ม** — link buttons to the module pages and one closed fold "กราฟและตัวเลขแบบละเอียด". On first open it draws the detail cards of home-exec.js (billed against received and spent, how long customers owe, purchase orders waiting by step; `.exec-card` with a question, a sentence `.exec-say`, `.hbars`, "อ่านกราฟนี้อย่างไร") and loads `charts-home.js`.

Rules for this page: a number appears once (the answers do not repeat in a chart; the follow-up lines count only what is late or due soon — for purchase orders everything still waiting — while the answers count everything); every figure links to the list that adds up to it (`periodRoute()` for period lists, `finance/receipts/outstanding`, `finance/expenses/unpaid`, `quotation-purchase/receive/waiting/year/all`); a block is shown and queried only when its menu is visible for the account (`routeAllowed`).
- `context()` of `erp/chart-data.js` keeps ONE answer per table: a second question to the same table with another filter needs its own `context()` (see `unpaid` in home-exec.js), or it silently gets the first answer;
- every number and sentence comes from `erp/exec-data.js` (no DOM, no database: rows in, plain objects out). Change a rule there and add the case to the hand-computed checks (`node erp/exec-data.test.mjs`; cases: normal, sparse, extreme). The words only the overview uses (period in words, "เหลือ", "เรายังต้องจ่าย", follow-up lines) are in `erp/home-data.js` (`node erp/home-data.test.mjs`);
- definitions: quotations without drafts, cancelled and trashed ones, dated by the date on the document; invoices issued/partial/paid by document date with VAT; receipts = cash received; expenses = amount + VAT of the expense register, counted when paid, by the payment date (purchase orders are not counted as expenses); "เหลือ" = receipts − paid expenses of the period (not a bank balance); "เรายังต้องจ่าย" = amount + VAT of expenses not marked paid, every date (the "ค้างจ่าย" card of `finance/expenses/unpaid` shows the same sum); receivables aged from the due date, or the invoice date when no due date is set (same rule as the receivables page); purchase orders waiting = issued, sent, ordered, partial, in baht at the rate on the document, split domestic/import; job profit = `net` of the cost reports dated in the period.

### Glossary (words the interface uses)

| Thai on screen | Meaning | Do not write |
|---|---|---|
| ภาพรวม | overview page of the app or of one area | แดชบอร์ด, Dashboard |
| ใบเสนอราคา | quotation (all four issuing companies) | ใบเสนอราคา 4 บริษัท |
| ใบสั่งซื้อ | purchase order (all four companies) | ใบสั่งซื้อ 4 บริษัท, PO in labels |
| คำขอใบเสนอราคา | a customer's request waiting for a quotation | request |
| ฉบับร่าง | a document not issued yet | ร่าง alone as a menu name, draft |
| ถังขยะ | soft-deleted documents that can be restored | ลบถาวร for this place |
| ข้อมูลเก่า | quotations brought over from the old system (read only) | นำเข้าข้อมูลเก่า as a menu name, legacy |
| จัดซื้อและนำเข้า | purchasing and import | จัดซื้อ/นำเข้า |
| รอรับของ | purchase orders whose goods have not all arrived | ค้างรับ |
| การขนส่งนำเข้า | import shipments | การขนส่ง/นำเข้า |
| งวดงาน | a project milestone (delivery and billing step) | milestone |
| ใบแจ้งหนี้ / รับชำระเงิน / ค่าใช้จ่าย | invoice / receipt of payment / expense | |
| ลูกหนี้เกินกำหนดชำระ | invoices past their due date, amount still unpaid | ค้างชำระ for the overdue part only |
| ข้อมูลหลัก | registers: ลูกค้า, สินค้าและบริการ, ผู้ขาย, บริษัท | ทะเบียน…, master data |
| ผู้ขาย | supplier / vendor | ซัพพลายเออร์, ทะเบียนผู้ขาย |
| บริษัท | the issuing companies and their document settings | ข้อมูลบริษัท, ตั้งค่าบริษัท |
| ผู้ใช้ระบบ | user accounts | users |
| สิทธิ์ (ผู้ดูแลระบบ, ผู้จัดการ, พนักงาน, ดูอย่างเดียว) | role | role |
| เปลี่ยน PIN | change one's own PIN (user menu) | เปลี่ยน PIN ของฉัน |
| คู่มือ | help | Help |
| บันทึก / ยกเลิก / ลบ / แก้ไข / ดูทั้งหมด / ลองใหม่ | standard button words | ตกลง for saving, Submit |
| ไม่มีสิทธิ์เปิดหน้านี้ | the page exists but this account may not open it | |
| ไม่พบหน้านี้ | the address matches no page | 404 |

Wording rules: short labels without symbols (`/`, `+`, `›`) or English where a Thai word exists (Timeline, PIN and document numbers stay); a label names the thing, not how it is built; no emoji; amounts end with the unit (บาท, ใบ, รายการ); messages say what happened and what to do next.

## Charts

Every chart card reads without a legend lesson: a sentence computed from the chart's numbers on top (`summary(spec)`; set `spec.say` to write your own), one unit named above the chart (บาท / พันบาท / ล้านบาท chosen from the largest value, short plain numbers on ticks and labels), and the value on or beside the bars. A spec with one series and type `horizontal` or `donut` is drawn as plain rows — name, bar, value (`donut`: plus each part's share) — so long names wrap and no legend is needed; `spec.colors` (token names per label) colours the rows and `spec.notes` (one short text per label) puts a word under each value. Month and multi-series charts stay SVG and carry the total above each column (on narrow columns every n-th and always the largest); a column group is at most 64 px wide, so one or two categories do not become a slab. Line charts give each series its own dash style and show it in the key. An empty card says that the chart appears once the chosen period has entries. A value far above the rest gets a note in words. Keep to these types on pages for managers: horizontal bars for rankings, vertical bars for months, one line for a trend.

Rules the sentences and bars follow: a tie names no winner (`มากที่สุดเท่ากัน 2 รายการ: A และ B`, `ทุกรายการเท่ากัน`) and no bar is highlighted; a series whose name already contains “รวม” is not followed by a second “รวม”; a total that covers only part of the documents says so in `spec.say`. Bars show a rounded amount, so every money bar opens its full amount (with satang) on hover, tap and keyboard focus: `exactRow(row, text)` marks a row and `barTips(container)` shows the tip (both exported by `erp/charts.js`; the overview bars in `home-exec.js` use them too).

**Quoted value** means the same on every page (home and charts): quotations not in the trash, without drafts and cancelled ones — `quoted(row)` in `erp/chart-data.js`. A count that includes drafts is shown apart and labelled (`ฉบับร่าง n ใบ`).

`erp/charts.js` loads its own stylesheet. Call `chartCard(host, title, caption)` to reserve a card and obtain a draw function. Pass `{type, unit, labels, series:[{name, values}]}` to draw. Labels and values share an index. Set a missing value to null (a gap), and use an actual 0 for zero. Types: `bar`, `horizontal`, `grouped`, `stacked`, `line`, `area`, `donut` (one nonnegative series) and `sparkline`. An empty or failed source displays “ยังไม่มีข้อมูล”. A mark exposes the same value on pointer hover and keyboard focus. The data table includes all categories, including those whose axis label was shortened. The graphic observes its own width and its theme, and disconnects observers when removed. Open `erp/charts.test.html` to inspect every type with synthetic data in both themes.

Each block exports `async render(host, ctx)`. Give it an empty host and the page context. To mount a block from a module, use `chartSlot(() => import('./charts-finance.js'), { ...ctx, part: 'aging' })`. A slot with page content below it passes `{ reserve: 'one' }` as third argument (the height of one card is held while it loads) or `{ reserve: 4 }` for that many cards (two per row on a wide screen); a slot under a list is shown once the list is drawn — content must not jump when a chart arrives. A caller that manages its own lifecycle can call the returned cleanup when navigating away. Home passes `today` (Bangkok YYYY-MM-DD) and `parts` selected by menu visibility. A chart for a hidden menu never mounts or queries data. In tests, `ctx.sb` can supply the chart data client.

`module-layout.js` also exports `loadFailed(message, retry)` (the card shown when a whole page could not load, with one “ลองใหม่” button) and `savingNote(form, on)` (the visible “กำลังบันทึก…” note beside a form that is `inert` while its save runs; call it with `true` before the request and `false` in `finally`).

| Page | Data and grouping |
|---|---|
| Home | The overview (see "Home (overview)" under Design system). Behind the fold "กราฟและตัวเลขแบบละเอียด", after the detail cards: active (non-trashed) quotation headers for the last 12 months of totals, all current statuses, and five customers by value in the current Thai fiscal year. Active PO statuses and the cost charts are gated independently (open invoice balances are the detail card "ลูกค้าค้างจ่ายนานแค่ไหน"). |
| Purchase dashboard | Non-trashed PO headers, company codes and supplier names. Monthly and supplier values use the document total including VAT. Foreign amounts are converted at the rate stored on each document, rounded to satang per document. A missing foreign rate has no baht value. Waiting ages use the document date for issued/sent/ordered/partial orders. |
| Finance | Invoice list compares non-draft, non-void invoice totals with actual receipt cash (without withholding tax) by the respective document dates. Receivables groups balance by due date, falling back to invoice date. Expenses uses the fiscal year to date before VAT. Gross profit uses the project summary's pre-VAT invoiced amount minus PO, import and project expense cost and omits projects flagged as missing PO cost. |
| Cost | On Home under the cost group, leaving the full-height cost calculator and history untouched. One read of cost report summaries supplies annual totals, the ten highest and lowest net/sales percentages for positive sales, and counts by company. Missing company is “ไม่ระบุ”. |

Monthly series include the current calendar month and its eleven predecessors. Fiscal years begin October 1 and display the Buddhist year in which they end. Old quotations use their stored total; the date shown on the quotation (Thai display date if valid, otherwise doc_date) drives grouping. The fiscal year on a cost report takes precedence over its cost date. Named funding periods keep the label used in the history register; only a blank year falls back to the date. Header lists use ordered 500-row keyset pages. There are no line-item, JSON state or attachment reads. Each chart block shares pending queries within its mount; navigation reloads the data.

## ประวัติการจัดซื้อ (รายงานเก่า)

ตาราง `erp_purchase_history` (migration 0020) เก็บใบสั่งซื้อย้อนหลังที่นำเข้าจากรายงานเก่า แยกจากใบสั่งซื้อปัจจุบันทั้งหมด แบ่งสองประเภทด้วยช่อง `kind` = `domestic` | `import` (migration 0022; แถวที่มีก่อน 0022 เป็น `domestic` ทั้งหมด) วิธีนำเข้าอยู่ใน [คู่มือนำเข้า](docs/purchase-history-import-th.md) มีสองหน้า:

- **ภาพรวมประวัติการจัดซื้อ** `#/quotation-purchase/history-overview[/<ปี พ.ศ.|all>[/<บริษัท|all>[/<import|all>]]]` (`erp/modules/purchase-history-overview.js` + `.css`) แทนหน้า «ภาพรวมจัดซื้อ» เดิมที่เจ้าของให้เอาออก ที่อยู่เดิม `quotation-purchase/dashboard/...` พามาที่หน้านี้
- **ประวัติการสั่งซื้อ** (ทะเบียนและหน้ารายละเอียด) `#/quotation-purchase/history[/find/<ตัวกรอง>]`, `.../history/doc/<id>` (`erp/modules/purchase-history.js`)

**สิทธิ์ตัวเดียว** ทั้งสองหน้า หน้ารายละเอียด นโยบายแถวของตาราง (`erp_po_history_access()` ใน migration 0021) และเครื่องมือแชท `search_purchase_history` ใช้คีย์เมนู `quotation-purchase/history` ตัวเดียว (ในหน้าตั้งสิทธิ์เมนูคือช่อง «ประวัติการสั่งซื้อ (ภาพรวมและทะเบียน)») ไม่ขึ้นกับเมนูใบสั่งซื้อในประเทศอีกต่อไป migration 0021 ไม่เปิดสิทธิ์ให้ใครเพิ่ม: บัญชีที่เคยถูกซ่อนเมนูในประเทศจะถูกซ่อนคีย์ใหม่ด้วย ผู้ดูแลติ๊กเปิดให้ทีหลังได้ ค่าคงที่ `HISTORY_ROUTE` อยู่ใน `erp/purchase-history-data.js` ห้ามเขียนคีย์นี้ซ้ำที่อื่น

**ตัวเลขของหน้าภาพรวม** มาจาก RPC `erp_po_history_overview(p_year, p_buyer, p_kind)` (security invoker, คืน jsonb ราว 4 KB; `p_kind` null = ทุกประเภท) รวมยอดในฐานข้อมูลครั้งเดียว หน้าไม่ดึง `lines` มาที่เบราว์เซอร์ และเก็บคำตอบไว้ในหน่วยความจำ 5 นาทีต่อปี × บริษัท × ประเภท (ปุ่ม «รีเฟรช» อ่านใหม่) กติกาที่ต้องคงไว้:

- ใบที่ไม่มียอดสุทธิ **นับในจำนวนใบ แต่ไม่อยู่ในยอดเงิน** และหน้าต้องบอกจำนวนใบที่ขาดเสมอ (แถบเตือนด้านบน, การ์ดยอดรวม, หมายเหตุใต้กราฟ) ยอดรวมของกลุ่มที่ไม่มียอดเลยเป็น `null` ไม่ใช่ 0 ใบที่ไม่มีวันที่จัดปีตามปีของรายงานและไม่อยู่ในกราฟรายเดือน
- ปีคือ `report_year` (พ.ศ. ของรายงาน) ไม่ใช่ปีของ `doc_date` · กราฟรายปีไม่เปลี่ยนตามปีที่เลือก (กรองเฉพาะบริษัท) และกราฟบริษัทไม่เปลี่ยนตามบริษัทที่เลือก (กรองเฉพาะปี) เพื่อให้เห็นตำแหน่งของสิ่งที่เลือก · กราฟรายเดือนมีเมื่อเลือกปี
- ผู้ขายนับตามชื่อที่พิมพ์ (ตัดช่องว่างหัวท้าย) · มูลค่าสินค้าคือจำนวนเงินตามบรรทัดรายการ ก่อนภาษีและส่วนลดท้ายใบ จึงไม่เท่ายอดสุทธิของใบ
- ทุกแท่งและการ์ดเป็นลิงก์ไปทะเบียนด้วยตัวกรองเดียวกัน (`historyHref()`); ชื่อจากกราฟใช้ตัวกรองแบบตรงทั้งชื่อ `vendor_is` / `item_is` (แสดงเป็นป้ายที่กดออกได้ในทะเบียน) เพื่อให้จำนวนใบในทะเบียนเท่ากับตัวเลขบนแท่ง ส่วนช่องที่ผู้ใช้พิมพ์เองยังเป็นการค้นแบบ «มีคำนี้» · `missing=net|date|po` คือใบที่ขาดข้อมูลนั้น
- ทะเบียนมีข้อความว่างสามแบบ: «ยังไม่มีประวัติจากรายงานเก่า» (ยังไม่เคยนำเข้าเลย), «ยังไม่มีประวัติใบสั่งซื้อ<ประเภท>จากรายงานเก่า» (ประเภทนั้นยังไม่เคยนำเข้า) กับ «ไม่พบประวัติที่ตรงกับตัวกรอง»
- **ในประเทศ / ต่างประเทศ (0022):** ทั้งสองหน้ามีแท็บ ในประเทศ · ต่างประเทศ · ทั้งหมด บนสุด พร้อมจำนวนใบ เปิดมาที่ **ในประเทศ** ประเภทอยู่ในที่อยู่: ทะเบียน `find/kind=import|all&…` ภาพรวมเป็นส่วนที่สามของที่อยู่ (ไม่ระบุ = ในประเทศ) ลิงก์เจาะลึกทุกตัวคงประเภทไว้ (`overviewHref(year, buyer, kind)`, `historyHref({kind, …})`) · `filterHistory()` ที่ไม่ส่ง `kind` = ทุกประเภท (ผู้ช่วยแชทค้นทั้งสองประเภท เว้นแต่ระบุ)
- **สกุลเงิน:** `net` = ยอดสุทธิเป็น **บาท** เสมอ · ใบต่างสกุลเงินมี `currency` (รหัส 3 ตัว; null = บาท, ไม่เก็บ `THB`), `fx_rate` (บาทต่อ 1 หน่วย), `net_foreign` · ใบที่มี `net_foreign` แต่ไม่มีอัตรา มี `net` = null: แสดง «รวมเป็นบาทไม่ได้» นับในจำนวนใบ ไม่อยู่ในยอดบาท (`missing=rate`, `totals.no_rate`) · **ห้ามบวกยอดต่างสกุลเงินรวมกัน**: กราฟ «ซื้อเป็นเงินสกุลไหนเท่าไร» แสดงยอดในสกุลของตัวเองทีละสกุล ความยาวแท่งเทียบจากยอดที่แปลงเป็นบาทได้ (`netState()`, `currencySummary()`) · มูลค่าสินค้าของใบต่างสกุลเงิน = จำนวนเงินบรรทัด × อัตราของใบ ไม่มีอัตรา = ไม่มีมูลค่า
- ประเภทที่ยังไม่เคยนำเข้าขึ้นข้อความของตัวเอง «ยังไม่มีประวัติใบสั่งซื้อต่างประเทศจากรายงานเก่า» (`data-empty="kind"`) ไม่ใช่ข้อความตัวกรอง · ตัวกรองและรายการปี/บริษัท/สกุลเงินมาจาก `erp_po_history_filters(p_kind)` ซึ่งคืน `kinds: {domestic: n, import: n}` ด้วย
- unique ของตารางคือ (`kind`, `source_ref`) ตัวนำเข้า `tools/import-purchase-history.mjs` ต้องระบุ `--header-unit=satang|baht` และรับ `--kind=domestic|import` (ดูคู่มือนำเข้า: รูปแบบไฟล์ต่างประเทศยังเป็นข้อสมมติจนกว่าจะได้ไฟล์จริง)
- ฟังก์ชันล้วน (ที่อยู่ ตัวกรอง เทียบปี ส่วนแบ่ง ประเภท สกุลเงิน) อยู่ใน `erp/purchase-history-data.js` และทดสอบใน `erp/purchase-history.test.mjs` รวมกรณีเปิด/ซ่อนสิทธิ์ตัวเดียว

ตัวเลข **ใบสั่งซื้อปัจจุบัน** ไม่ได้อยู่ในหน้านี้: อยู่ที่หน้าแรก (การไหลของงาน, กราฟ «สถานะใบสั่งซื้อ») และรายการใบสั่งซื้อ ตัวช่วยของลิงก์เหล่านั้นอยู่ใน `erp/purchase-scope.js` (เดิมชื่อ `purchase-overview-data.js`) เครื่องมือแชท `purchase_totals` และกราฟ «สถานะใบสั่งซื้อ» ของหน้าแรกตามสิทธิ์ของรายการใบสั่งซื้อทั้งสองทะเบียน (`quotation-purchase/list`)

## ทะเบียนหนังสือค้ำประกัน (LG)

เมนูการเงินเปิดทะเบียนที่ `#/finance/guarantees/list` วิธีนำเข้า CSV นิยามของตัวเลข เกณฑ์เตือน และวิธีตรวจยอดอยู่ใน [คู่มือทะเบียน LG](tools/guarantees.md)

## ค่าใช้จ่ายบริษัท

เมนู การเงิน → ค่าใช้จ่ายบริษัท ใช้ `finance/company-costs` เป็นสิทธิ์เมนู หน้ารายงานเทียบปี พ.ศ. กับปีก่อนตามข้อมูลของบริษัทและหมวดที่บัญชีนั้นอ่านได้ ยอดรายเดือนใช้ตัวเลขที่บันทึก รวมบริจาคจริงรายปีเฉพาะยอดรวมประจำปีและส่วนแบ่งทั้งห้ากลุ่ม ตารางรายเดือนเว้นช่องว่างเมื่อไม่มีรายการ ประมาณการและคงเหลือจากชีตบริจาคแสดงไว้สำหรับเทียบ ตัวเลขจากตารางข้างชีตอยู่ในส่วนอ้างอิงของตนเอง

หน้าจอ (`erp/modules/company-costs.js` + `.css`) ออกแบบให้อ่านจบใน 5 วินาที:

- **ภาพรวม** ตอบ 4 ข้อก่อน: ปีนี้จ่ายไปเท่าไร, เทียบปีก่อน, กลุ่ม/หมวดที่จ่ายมากที่สุด, เดือนที่จ่ายสูงสุด แล้วมีกราฟ 2 อัน (สัดส่วน และรายเดือน) หัวข้อของกราฟคือข้อสรุป กดกลุ่ม → หมวด → รายการ เพื่อเจาะลง ที่อยู่ของหน้าเปลี่ยนตาม (ปุ่ม Back ใช้ได้)
- **เทียบปีก่อน** ใช้ `yearComparison()`: เทียบเฉพาะหมวดที่มีข้อมูลทั้งสองปี และเฉพาะเดือน ม.ค. ถึงเดือนล่าสุดที่ปีที่เลือกมีข้อมูล (`lastMonthWithData()`) หน้าจอบอกเสมอว่าเทียบกี่หมวด ช่วงไหน และไม่นับหมวดใด ถ้าไม่มีหมวดร่วมจะเขียนว่า «เทียบไม่ได้» ไม่รวมยอดบริจาค
- **ไอคอน** ของกลุ่มและหมวดมาจากรหัสใน `erp/company-cost-icons.js` (ไม่เก็บในฐานข้อมูล) หมวดหรือกลุ่มที่ผู้ดูแลเพิ่มเองใช้ไอคอนป้ายและสีเทากลาง สีพื้นของไอคอนเป็นสีประจำกลุ่ม (สีของเมนู `--m-*`) และมีชื่อกำกับทุกที่ สีไม่ใช่ตัวบอกสถานะ
- **ความเร็ว** ทะเบียนถูกอ่านครั้งเดียวต่อการเข้าหน้า (ทีละ 1,000 แถว) แล้วเก็บในหน่วยความจำของหน้า การเปลี่ยนแท็บ ปี บริษัท ตัวกรอง หรือการเจาะลงไม่อ่านฐานข้อมูลอีก อ่านใหม่เมื่อบันทึก ลบ กู้คืน กด «รีเฟรช» เปลี่ยนบัญชี หรือกลับเข้าหน้าหลังเกิน 5 นาที ตารางประกอบบริจาคและรายการสิทธิ์อ่านเมื่อเปิดแท็บนั้นครั้งแรก
- **ลบ** เป็นการลบแบบกู้คืนได้ (ตั้ง `deleted_at` ซึ่งทุกรายงานข้ามอยู่แล้ว) ผู้ที่บันทึกได้ลบและกู้คืนได้จาก «รายการที่ลบแล้ว» ท้ายแท็บ การลบถาวรทำที่ฐานข้อมูลเท่านั้น
- ข้อความ «ยอดรวมไม่รวมเงินเดือนและผลตอบแทน» แสดงทุกแท็บ (และในหัวกระดาษเมื่อพิมพ์) เมื่อบัญชีอ่านหมวดเงินเดือนไม่ได้
- ลิงก์เดิม `finance/company-costs/<แท็บ>/<ปี>/<บริษัท|all>/<กลุ่ม|all>/<หมวด|all>/<รายการ>` ใช้ได้เหมือนเดิม (ผู้ช่วย ERP อ้างอยู่)

เงินเดือนเป็นหมวดจำกัดเสมอ ผู้ดูแลให้หรือถอนสิทธิ์ตามบัญชีในแท็บ «ตั้งค่าหมวดและสิทธิ์» บทบาทผู้จัดการหรือเจ้าหน้าที่เพียงอย่างเดียวอ่านเงินเดือนไม่ได้ ผู้มีสิทธิ์อ่านที่เป็น viewer ยังคงอ่านอย่างเดียว หน้าจอ CSV และเครื่องมือ `search_company_costs` / `company_cost_summary` ใช้สิทธิ์แถวข้อมูลของผู้ถาม บัญชีที่ปิดเมนูนี้จะอ่านทะเบียนผ่าน API ไม่ได้ การถอนสิทธิ์หมวดยังเปลี่ยนขอบเขตประวัติที่แชทส่งให้โมเดลในคำถามถัดไป

### ลำดับเปิดใช้สำหรับ Manager

1. ตรวจสาขาและรัน `node --test` กับไฟล์ `erp/*.test.mjs` ทั้งหมด สำรองฐานปลายทาง ตรวจว่ามี migrations 0012 และ 0014 แล้ว ใช้ `supabase/migrations/0018_company_costs.sql` เพียงครั้งเดียวต่อฐาน Dev ได้รับ migration แล้ว
2. เก็บไฟล์ CSV ทั้ง 12 ในโฟลเดอร์ส่วนตัว ใช้ชื่อ salary, training, tax, accounting, petty-cash, transport, shipping, flights, utilities, ai, subscriptions และ donations ตามด้วย .csv โปรแกรมรองรับ -masked.csv สำหรับทดสอบ เลือกไฟล์ชุดเดียวต่อหมวด
3. สร้างรายงานก่อน ตรวจจำนวนแถว เหตุผลที่ข้าม คำเตือนและยอดแต่ละหมวด × ปี × บริษัทเทียบต้นฉบับจนถึงสตางค์ เก็บรายงานที่ตรวจแล้วเป็น baseline ส่วนตัว ชุด SQL และรายงานจากข้อมูลจริงมีข้อมูลเงินเดือน
4. สร้าง SQL ด้วย baseline ของไฟล์จริงชุดเดียวกัน แล้วรันด้วยบัญชีฐานข้อมูลสำหรับนำเข้าของ Manager ตรวจซ้ำว่ารายการที่แก้ใน ERP ไม่เปลี่ยน นำเข้าสองครั้งแล้วจำนวนแถวต้องเท่าเดิม
5. ตรวจ RLS ด้วยบัญชีทดสอบ สี่บทบาท และกรณีให้/ถอนสิทธิ์ก่อนเปิดเมนูให้พนักงาน จากนั้น bundle และ deploy `erp-chat` พร้อม `verify_jwt` ตาม `supabase/functions/erp-chat/README.md` โดยใช้ปลายทาง Dev ก่อน นำหน้าเว็บรุ่นเดียวกันขึ้น Dev ทดสอบยอดเงินเดือนจากบัญชีที่ได้รับและไม่ได้รับสิทธิ์ทั้งหน้าเว็บและแชท
6. เมื่อเจ้าของยืนยันยอดจริง ให้ทำตามลำดับเดิมบน production โดยตรวจ project ref ก่อนใช้ migration นำเข้าข้อมูล ติดตั้งฟังก์ชัน และปล่อยหน้าเว็บ ให้สิทธิ์หมวดจำกัดเฉพาะบัญชีที่เจ้าของระบุ

```powershell
node tools/import-company-costs.mjs $csvFolder --dry-run "--report=$reviewedReport"
node tools/import-company-costs.mjs $csvFolder $sqlOutput "--expect=$reviewedReport" "--report=$runReport"
if ($LASTEXITCODE) { throw 'ตรวจยอดนำเข้าไม่ผ่าน' }
psql "$env:ERP_IMPORT_DATABASE_URL" -v ON_ERROR_STOP=1 -f "$sqlOutput"
```

คีย์ของยอดรายเดือนประกอบด้วยหมวด ปี เดือน บริษัท รายการ และผู้ขายหรือบริการ แถวที่มีคีย์เดียวกันรวมเป็นหนึ่งยอดรายเดือน หากเปลี่ยนองค์ประกอบคีย์ในไฟล์ต้นทาง จะได้รายการใหม่ ให้ตรวจรายการเก่าก่อนนำเข้าชุดที่เปลี่ยนโครงสร้าง การนำเข้าซ้ำจะปรับยอดเฉพาะแถวจากต้นทางที่ยังไม่ได้แก้ใน ERP และไม่ลบรายการใด ยอดบริจาคใช้คีย์ปีและบริษัท อนุรักษ์ยอดคงเหลือที่ระบุเดิมควบคู่กับยอดคำนวณ ตารางประกอบอ้างแถวต้นฉบับ

**เงินออกในหน้าแรก** ยังคำนวณจากเอกสารที่จ่ายแล้วตามวันที่จ่าย ข้อเสนอสำหรับอนาคตคือเชื่อมยอดรายเดือนกับเลขเอกสารจ่ายหรือหลักฐานธนาคาร พร้อมหักรายการซ้ำและระบุวันที่จ่ายจริงก่อนใช้ในกระแสเงินสด
