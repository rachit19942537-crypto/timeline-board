// Price breakdown ("แตกราคา"): the pure rules. No DOM, no network: the page price-breakdown.html, the Supabase
// adapter erp/price-api.js, the importer tools/import-price-breakdown.mjs and the tests all use these functions.

/** The one menu right of the price breakdown (menu entry, row policies of migration 0024). */
export const PRICE_ROUTE = 'price/breakdown';
/** Item pictures are private Google Drive files; erp_price_catalog.image is the Drive file id. */
export const IMAGE_FUNCTION = 'erp-price-image';   // edge function that shows, adds, replaces and removes them
export const IMAGE_CACHE = 'erp-price-images-v1';  // pictures kept in this browser between visits
export const isDriveId = (v) => /^[A-Za-z0-9_-]{10,200}$/.test(String(v ?? ''));
/** Shown in place of a picture that is still loading (the page swaps it; see onImage in erp/price-api.js). */
export const IMAGE_PLACEHOLDER = 'data:image/svg+xml,' + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="48" height="48"><rect width="48" height="48" fill="#eef1f6"/></svg>');

/* ------------------------------------------------------------------ numbers and price math */
/** A number from a cell: 1200, "1,200.50" → number; blank or text → 0 (the rule of the old sheet app). */
export function num(v) {
  const x = parseFloat(String(v ?? '').replace(/,/g, ''));
  return Number.isNaN(x) ? 0 : x;
}

/** Percent change of a price against its reference; null when there is no reference price. */
export function pctChange(value, reference) {
  const ref = num(reference);
  if (!ref) return null;
  return (num(value) - ref) / ref * 100;
}

/**
 * What the compare table says under a price: { kind: 'none' } (no reference), 'same' (under 0.05 %), 'up' or 'down',
 * with pct = the change in percent.
 */
export function pctState(value, reference) {
  const pct = pctChange(value, reference);
  if (pct === null) return { kind: 'none', pct: null };
  if (Math.abs(pct) < 0.05) return { kind: 'same', pct };
  return { kind: pct > 0 ? 'up' : 'down', pct };
}

/**
 * The reference of column `index`: the nearest column to the left that has a price for the same row.
 * prices = the unit price of that row in every column, left to right (blank or 0 = the column has no price).
 */
export function referencePrice(prices, index) {
  for (let j = index - 1; j >= 0; j--) if (num(prices[j])) return num(prices[j]);
  return 0;
}

/** Sum of the line totals of a job. */
export const itemsTotal = (items) => (items || []).reduce((sum, item) => sum + num(item.price_total), 0);

/** The total row compares the average per set, because the number of sets differs from year to year. */
export const perSet = (total, qty) => (num(qty) ? num(total) / num(qty) : num(total));

export const PLAN_STATUS = ['แผนราคา', 'เสนอราคา'];

/**
 * Does the breakdown add up to the sale amount of the job?
 * → { k: 'none' | 'ok' | 'bad', why: 'no_items' | 'no_sale' | 'match' | 'over' | 'short', sum, diff }
 * A difference under 1 baht counts as equal. A plan or quotation without a sale amount is "not priced yet", not "over".
 */
export function contractCheck(contract, items) {
  const sum = itemsTotal(items), sale = num(contract?.sale_total);
  if (!items || !items.length) return { k: 'none', why: 'no_items', sum, diff: -sale };
  const diff = sum - sale;
  if (!sale && PLAN_STATUS.includes(contract?.status)) return { k: 'none', why: 'no_sale', sum, diff };
  if (Math.abs(diff) < 1) return { k: 'ok', why: 'match', sum, diff: 0 };
  return { k: 'bad', why: diff > 0 ? 'over' : 'short', sum, diff };
}

/** A suggested price is rounded to 10 baht from 1,000 baht up, else to the satang. */
export const roundPrice = (v) => (v >= 1000 ? Math.round(v / 10) * 10 : Math.round(v * 100) / 100);

/* ------------------------------------------------------------------ page rows ↔ database rows */
// The page keeps the row shape of the old sheets: every missing value is '' and numbers are numbers.
// text = columns stored as text ('' when blank) · number = numeric columns (null when blank)
// rename = page key → database column (the sheets call it "group", which is a reserved word in SQL)
export const TABLES = {
  Contracts: {
    table: 'erp_price_contracts', key: 'id',
    text: ['id', 'brand', 'product', 'fiscal_year', 'company', 'agency', 'contract_no', 'contract_ref', 'description',
      'cable_length', 'status', 'note', 'contract_date'],
    number: ['qty', 'budget_unit', 'budget_total', 'sale_unit', 'sale_total'],
    stamp: ['created_at', 'updated_at'], readOnly: ['updated_by'],
  },
  Items: {
    table: 'erp_price_items', key: 'id',
    text: ['id', 'contract_id', 'group', 'catalog_code', 'name', 'spec', 'unit', 'note'],
    number: ['seq', 'qty', 'cost_unit', 'price_unit', 'price_total'],
    rename: { group: 'item_group' },
  },
  Serials: {
    table: 'erp_price_serials', key: 'id',
    text: ['id', 'contract_id', 'model', 'serial_logger', 'serial_sensor', 'station_no', 'well_no', 'zone', 'east', 'north',
      'lat', 'lng', 'location', 'subdistrict', 'district', 'province', 'drill_date', 'drill_depth', 'dev_depth',
      'screen_len', 'well_size', 'pipe_type', 'wl_after', 'wl_now', 'note'],
    number: ['seq'],
  },
  Catalog: {
    table: 'erp_price_catalog', key: 'code',
    text: ['code', 'sku', 'name', 'brand', 'unit', 'category', 'note', 'image'],
    number: ['default_price'], flag: ['active'],
  },
  Lists: {
    table: 'erp_price_lists', key: null,
    text: ['type', 'value', 'label', 'group'],
    number: ['sort'],
    rename: { group: 'list_group' },
  },
};

const BANGKOK = 7 * 3600e3;
/** A database timestamp as the old sheets wrote it: Buddhist year, Bangkok time, "2569-12-06 14:03:11". */
export function stamp(ts) {
  if (!ts) return '';
  const d = new Date(ts);
  if (Number.isNaN(d.getTime())) return String(ts);
  const t = new Date(d.getTime() + BANGKOK);
  const p = (n) => String(n).padStart(2, '0');
  return `${t.getUTCFullYear() + 543}-${p(t.getUTCMonth() + 1)}-${p(t.getUTCDate())} ${p(t.getUTCHours())}:${p(t.getUTCMinutes())}:${p(t.getUTCSeconds())}`;
}

/** A sheet timestamp ("2569-01-10 09:00:00", Buddhist or Christian year, Bangkok time) as ISO with offset; '' when unreadable. */
export function stampToIso(text) {
  const m = String(text ?? '').trim().match(/^(\d{4})-(\d{1,2})-(\d{1,2})(?:[ T](\d{1,2}):(\d{2})(?::(\d{2}))?)?/);
  if (!m) return '';
  let year = Number(m[1]);
  if (year > 2400) year -= 543;
  const p = (n) => String(n ?? 0).padStart(2, '0');
  const iso = `${year}-${p(m[2])}-${p(m[3])}T${p(m[4])}:${p(m[5])}:${p(m[6])}+07:00`;
  return Number.isNaN(new Date(iso).getTime()) ? '' : iso;
}

/** A database row in the shape the page works with. */
export function fromDb(name, row) {
  const def = TABLES[name], out = {};
  const col = (key) => def.rename?.[key] || key;
  for (const key of def.text) out[key] = row[col(key)] ?? '';
  for (const key of def.number) { const v = row[col(key)]; out[key] = v === null || v === undefined || v === '' ? '' : Number(v); }
  for (const key of def.flag || []) out[key] = row[key] === false ? 'N' : 'Y';
  for (const key of def.stamp || []) out[key] = stamp(row[key]);
  for (const key of def.readOnly || []) out[key] = row[key] ?? '';
  return out;
}

/** A blank numeric cell is null in the database; a number with commas is cleaned; text that is no number is null. */
export function cleanNumber(v) {
  if (v === null || v === undefined) return null;
  if (typeof v === 'number') return Number.isFinite(v) ? v : null;
  const s = String(v).replace(/,/g, '').trim();
  if (s === '' || !/^[+-]?(\d+\.?\d*|\.\d+)$/.test(s)) return null;
  return Number(s);
}

/**
 * A page row as the database takes it: only the keys the page sent (a missing key is left as it is in the database),
 * database column names, '' for blank text, null for blank numbers. Keys the table does not have are dropped.
 */
export function toDb(name, row) {
  const def = TABLES[name], out = {};
  const col = (key) => def.rename?.[key] || key;
  for (const key of def.text) if (key in row) out[col(key)] = row[key] === null || row[key] === undefined ? '' : String(row[key]);
  for (const key of def.number) if (key in row) out[col(key)] = cleanNumber(row[key]);
  for (const key of def.flag || []) if (key in row) out[key] = !['N', 'FALSE', '0'].includes(String(row[key] ?? 'Y').toUpperCase());
  return out;
}

/** ERP role → the role names the page was written with: admin (lists and settings), editor (jobs and prices), viewer. */
export function pageRole(erpRole) {
  if (erpRole === 'admin' || erpRole === 'manager') return 'admin';
  if (erpRole === 'staff') return 'editor';
  return 'viewer';
}

// Line text belongs to the contract. Only the explicit SKU picker changes its catalog link.
export function editItemText(item, field, value) {
  if (!item || !['name', 'spec'].includes(field)) return false;
  if ((field === 'name' && !value.trim()) || item[field] === value) return false;
  item[field] = value;
  return true;
}

// Membership uses the same exact key as the comparison table, including hidden jobs.
export function priceRowKey(item) {
  const code = item.catalog_code;
  return code ? (/^[ns]:/.test(code) ? 's:' + code : code) : 'n:' + item.name;
}
export function priceRowGroups(items, contracts, product) {
  const jobs = contracts && new Set(contracts.filter(c => c.product === product).map(c => c.id));
  const groups = new Map();
  for (const item of items) {
    if (!item.catalog_code && jobs && !jobs.has(item.contract_id)) continue;
    const key = priceRowKey(item);
    if (!groups.has(key)) groups.set(key, { items: [], jobs: new Set() });
    const group = groups.get(key);
    group.items.push(item);
    group.jobs.add(item.contract_id);
  }
  return groups;
}

// Freeze the reviewed source and target memberships, even when only one job moves.
export function mergeRowRequest(source, sourceItems, target, targetItems, job = null) {
  return {
    p_source: source, p_target_id: target.id, p_job: job,
    p_expected: Object.fromEntries([...sourceItems, ...targetItems].map(it => [
      it.id, [it.contract_id, it.catalog_code || '', it.name, it.spec || '',
        it.price_total === '' || it.price_total == null ? null : Number(it.price_total)]
    ]))
  };
}

// Same letters at the start of a SKU (GPS100 and GPS200) are one family. Display order only.
export function skuFamily(sku) {
  const text = String(sku || '').toUpperCase().replace(/[^A-Z0-9]+/g, '');
  const letters = text.match(/^[A-Z]+/);
  return letters ? letters[0] : text;
}

export function nameFold(value) {
  return String(value || '').normalize('NFC').replace(/\s+/g, ' ').trim().toLowerCase();
}

// 1 when the names match, lower when they only share pieces. Used to list likely rows first.
export function nameLikeness(a, b) {
  a = nameFold(a).replace(/\s/g, '');
  b = nameFold(b).replace(/\s/g, '');
  if (!a || !b) return 0;
  if (a === b) return 1;
  if (a.includes(b) || b.includes(a)) return 0.85;
  const grams = (s) => {
    const out = new Set();
    for (let i = 0; i < s.length - 1; i++) out.add(s.slice(i, i + 2));
    return out;
  };
  const left = grams(a), right = grams(b);
  if (!left.size || !right.size) return 0;
  let shared = 0;
  for (const gram of left) if (right.has(gram)) shared++;
  return (2 * shared) / (left.size + right.size);
}

// Years where the move would leave two lines on one job. Same rule as the merge dialog's later check.
export function mergeClashYears(moved, targetJobIds, yearOf) {
  const counts = new Map();
  for (const it of moved) counts.set(it.contract_id, (counts.get(it.contract_id) || 0) + 1);
  const years = [];
  for (const [id, count] of counts) {
    if (targetJobIds.has(id) || count > 1) years.push(String(yearOf(id) || id));
  }
  return [...new Set(years)].sort();
}

// Likely rows first (same SKU family, then a similar name). Rows that cannot merge stay last.
export function rankMergeTargets(source, targets) {
  const score = (target) => {
    const family = source.sku && target.sku && skuFamily(source.sku) === skuFamily(target.sku) ? 2 : 0;
    return family + nameLikeness(source.name, target.name);
  };
  return [...targets].sort((a, b) => {
    if (!!a.blocked !== !!b.blocked) return a.blocked ? 1 : -1;
    const diff = score(b) - score(a);
    if (diff) return diff;
    return String(a.name).localeCompare(String(b.name), 'th');
  });
}

// Keep job-specific names visible wherever a shared SKU labels several sales.
export function jobNames(row, cols) {
  return cols.filter(c => row.cells[c.id] && row.cells[c.id].name !== row.name)
    .map(c => 'ปี ' + c.fiscal_year + ': ' + row.cells[c.id].name);
}
export function catalogAliases(history, master) {
  return [...new Set(history.map(r => r.it.name).filter(name => name && name !== master))];
}

// Use all jobs for this SKU, even when the user hides a comparison column.
export function rowIdentity(group, master, contracts) {
  const sorted = [...group.items].sort((a, b) =>
    String(contracts.get(b.contract_id)?.fiscal_year || '').localeCompare(String(contracts.get(a.contract_id)?.fiscal_year || '')) ||
    b.contract_id.localeCompare(a.contract_id) || String(a.id).localeCompare(String(b.id)));
  const name = sorted.find(it => it.name === master)?.name || sorted[0].name;
  const names = [...new Set(sorted.map(it => it.name))];
  const labels = names.length < 2 ? [] : names.map(label => {
    const jobs = [...new Set(sorted.filter(it => it.name === label).map(it => it.contract_id))];
    // no contract numbers in the item column (the owner asked on 2026-12-10): the years tell the jobs apart
    const years = [...new Set(jobs.map(id => contracts.get(id)?.fiscal_year).filter(Boolean))];
    return label + (years.length ? ' · ปี ' + years.join(', ') : '');
  });
  return { name, names, labels };
}

export function splitItemSpec(spec) {
  const text = String(spec || '').trim();
  const cut = text.search(/[|/]/);
  return cut < 0 ? [text, ''] : [text.slice(0, cut).trim(), text.slice(cut + 1).trim()];
}

export function joinItemSpec(brand, model) {
  if (/[|/]/.test(brand)) throw new Error('ช่องยี่ห้อใช้ / หรือ | ไม่ได้ กรุณาใส่ส่วนหลังในช่องรุ่น');
  return model.trim() ? (brand.trim() + ' / ' + model.trim()).trim() : brand.trim();
}

export function applyRowText(db, edits, items, patch, {catalogCode, versions}) {
  const master = db.Catalog.find(c => c.code === catalogCode);
  if (master && 'brand' in patch) master.brand = patch.brand.trim();
  if (master && 'spec' in patch) master.brand = splitItemSpec(patch.spec)[0];
  if (master && patch.name) master.name = patch.name;
  for (const job of db.Contracts) {
    if (versions[job.id]) job._priceVersion = { id: job.id, at: versions[job.id] };
  }
  for (const item of items) {
    const {brand,model,...fields} = patch;
    if (brand !== undefined || model !== undefined) {
      const [oldBrand,oldModel] = splitItemSpec(item.spec);
      fields.spec = joinItemSpec(brand ?? oldBrand, model ?? oldModel);
    }
    Object.assign(item, fields);
    const copy = edits?.[item.contract_id]?.items.find(it => it.id === item.id);
    if (copy) Object.assign(copy, fields);
  }
}

// Compare persisted identities, so picking a different SKU or adding an item never renames its master.
export function contractRowRenames(contractId, draft, persisted, contracts) {
  const byId = new Map(persisted.map(it => [it.id, it]));
  const groups = priceRowGroups(persisted, contracts, contracts?.find(c => c.id === contractId)?.product), changes = new Map();
  for (const it of draft) {
    const before = byId.get(it.id);
    if (!contractId || !before || before.contract_id !== contractId || before.catalog_code !== it.catalog_code) continue;
    const key = priceRowKey(before);
    for (const field of ['name','spec']) {
      const value = it[field] || '';
      if ((before[field] || '') === value) continue;
      const change = changes.get(key) || { code:before.catalog_code || '', oldName:before.name, patch:{}, items:groups.get(key).items };
      if (field in change.patch && change.patch[field] !== value)
        throw new Error('รายการเดียวกันมีค่าใหม่ต่างกัน กรุณาตรวจชื่อและรายละเอียดก่อนบันทึก');
      change.patch[field] = value;
      changes.set(key, change);
    }
  }
  return [...changes.values()];
}
