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
index.html                 ERP shell: login screen, sidebar, page area (loads erp/app.js)
timeline.html              the original Timeline Board page, shown inside the shell (iframe)
erp/core.js                Supabase client, session, permissions, UI kit  ← the only shared API
erp/core.css               shared styles (dark theme, same CSS variables as Timeline)
erp/app.js                 boot, login, sidebar, hash router
erp/modules/registry.js    list of modules (Manager edits)
erp/modules/home.js        dashboard (Manager)
erp/modules/admin.js       users + company settings (reference module — copy its patterns)
erp/modules/projects.js    projects + milestones            → Gemini 1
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
  title: 'ขาย',             // sidebar group title
  icon: '🧾',               // one emoji or short text
  order: 20,                // sidebar order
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
confirmBox(message, { okText, danger })      // Promise<boolean>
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
printDoc({ title, bodyHtml })  // opens a print view (A4, Thai font) with the company header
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
- A page may define `visible()` to hide itself from the sidebar.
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

## Module: cost (import cost and profit)

`cost.html` is the owner's import-cost page, unchanged in look and calculation. `erp/modules/cost.js` shows it in an iframe. Sidebar group **คิดต้นทุนนำเข้า**. Routes: `#/cost/calc` (the tool) and `#/cost/history` (same page, saved-jobs view). Opened on its own, `cost.html` goes to `#/cost/calc`. **เมนูหลัก** goes to `#/home`.

Saved jobs are rows in `erp_cost_reports` (`supabase/migrations/0008_erp_cost_reports.sql`), not a Google Sheet. `company` is a text code (SEI, BDS, SH, SWE; the old form also lists PC) with no foreign key, because migration 0007 is adding companies. `state` (jsonb) is the whole form. The other columns are for the history list. Read: any active ERP user. Insert and update: admin, manager, staff. Delete: admin, manager. A viewer can calculate and open a saved job, and cannot save or delete. Staff cannot delete.

The shell keeps one `page.frame` iframe and does not change its address after Timeline has used it, so this module mounts its own iframe and clears the page padding instead of setting `frame`.

The quotation AI button still posts `action: "extract"` to the existing Apps Script web app. The OpenAI key stays in that script (`OPENAI_API_KEY`), not in this page. Attaching a file posts `action: "uploadFile"` to the same URL. History list, load, save and delete do not call it.

`supabase/import/cost_history_import.mjs` copies an old snapshot into `erp_cost_reports`. The folder holds `list.json` (the old list response) and `records/<id>.json` (each old load response). It reads `ERP_IMPORT_DATABASE_URL`, stores the old id in `state.legacy_id`, and skips an id that is already stored. `--dry-run` prints counts only.
