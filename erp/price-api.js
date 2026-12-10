// Price breakdown: the page's old server calls (bootstrap, saveContract, saveRows …) answered by Supabase.
// The page price-breakdown.html was written against a Google Apps Script endpoint; this adapter keeps the same
// actions, payloads and answers, so the screens work unchanged while the data lives in the erp_price_* tables
// (migration 0024). Writes that touch several rows go through one database function each (one transaction).
import { IMAGE_FUNCTION, IMAGE_CACHE, IMAGE_PLACEHOLDER, isDriveId, TABLES, fromDb, toDb } from './price-data.js';

const LOADS_AT_ONCE = 4;   // pictures fetched at the same time

/**
 * sb = Supabase client of the signed-in ERP user.
 * explain(error) → the Thai message to show · autoSku(name, brand, used) → SKU for a new catalog item without one.
 * onImage(id, address) is called when a picture has arrived ('' when it cannot be opened), so the page can swap the
 *   placeholder it drew. cacheStore = the browser's CacheStorage (pictures are kept on this device between visits).
 * → { call(action, payload), imageUrl(driveFileId) }
 *
 * Pictures are Google Drive files; erp_price_catalog.image is the Drive file id. They are private in Drive: the edge
 * function erp-price-image checks the caller and streams the bytes, and adds, replaces and removes pictures.
 */
export function createPriceApi(sb, { explain = (e) => e?.message || String(e), autoSku = () => '', onImage = () => {},
  cacheStore = globalThis.caches, makeUrl = (blob) => URL.createObjectURL(blob) } = {}) {
  const urls = new Map();    // Drive file id → address of the loaded picture ('' = cannot be opened)
  const waiting = [];        // ids still to load
  const asked = new Set();
  let running = 0;
  const seen = new Map();   // job id → the updated_at the page last got; sent back on save to catch a save by somebody else
  const check = ({ data, error }) => {
    if (error) {
      if (/changed_elsewhere/.test(error.message || '')) {
        const who = String(error.hint || '').replace(/^saved by\s*/, '').trim();
        throw new Error(`งานนี้ถูกบันทึกโดย${who ? ' ' + who : 'คนอื่น'}ไปก่อนแล้ว จึงยังไม่ได้บันทึกของคุณ — กดโหลดหน้าใหม่ (F5) เพื่อดูข้อมูลล่าสุด ตัวเลขที่คุณพิมพ์ค้างยังเก็บไว้ในเครื่องนี้`);
      }
      throw new Error(explain(error));
    }
    return data;
  };
  const rpc = async (fn, args) => check(await sb.rpc(fn, args));

  // the picture function answers a failure with { code, message } (Thai) in the body of a non-2xx response
  async function picture(body) {
    const { data, error } = await sb.functions.invoke(IMAGE_FUNCTION, { body });
    if (error) {
      let told = null;
      try { told = await error.context?.json?.(); } catch { /* no JSON body */ }
      const e = new Error(told?.message || 'ติดต่อระบบรูปภาพไม่ได้ ลองใหม่อีกครั้ง');
      e.code = told?.code || 'unreachable';
      throw e;
    }
    return data;
  }
  const cacheKey = (id) => 'https://erp-price-image.invalid/' + id;
  async function openCache() { try { return cacheStore ? await cacheStore.open(IMAGE_CACHE) : null; } catch { return null; } }
  async function loadPicture(id) {
    const cache = await openCache();
    let blob = null;
    try { const hit = await cache?.match(cacheKey(id)); if (hit) blob = await hit.blob(); } catch { /* read it from the server */ }
    if (!blob) {
      const data = await picture({ action: 'view', id });
      blob = data instanceof Blob ? data : new Blob([data]);
      if (!blob.size) throw new Error('empty');
      try { await cache?.put(cacheKey(id), new Response(blob, { headers: { 'Content-Type': 'application/octet-stream' } })); } catch { /* shown, not kept */ }
    }
    return makeUrl(blob);
  }
  function pump() {
    while (running < LOADS_AT_ONCE && waiting.length) {
      const id = waiting.shift();
      running++;
      loadPicture(id).then((url) => url, () => '').then((url) => {
        running--; urls.set(id, url);
        try { onImage(id, url); } catch { /* the page redraws later */ }
        pump();
      });
    }
  }
  async function forget(id) { urls.delete(id); asked.delete(id); try { await (await openCache())?.delete(cacheKey(id)); } catch { /* stays until it is replaced */ } }

  const actions = {
    async bootstrap() {
      const d = await rpc('erp_price_bootstrap');
      const rows = (name, list) => (list || []).map((row) => fromDb(name, row));
      const tables = { Contracts: rows('Contracts', d.contracts), Items: rows('Items', d.items), Serials: rows('Serials', d.serials),
        Catalog: rows('Catalog', d.catalog), Lists: rows('Lists', d.lists), Users: [] };
      tables.Contracts.forEach((c, i) => { c._priceVersion = { id: c.id, at: d.contracts[i].updated_at }; });
      seen.clear();
      for (const row of d.contracts || []) seen.set(row.id, row.updated_at);
      for (const [id, url] of urls) if (!url) { urls.delete(id); asked.delete(id); }   // try again what could not be opened
      return { tables, write: !!d.write };
    },

    mergeRows(args) { return rpc('erp_price_merge_rows', args); },
    undoMerge({ receipt }) { return rpc('erp_price_undo_merge', { p_receipt: receipt }); },

    async editRowText({ items, patch }) {
      const first = items[0];
      const { _catalogCode, ...versions } = await rpc(('spec' in patch || 'brand' in patch || 'model' in patch) ? 'erp_price_edit_row_details' : 'erp_price_edit_row_text', {
        p_code: first.catalog_code || '', p_old_name: first.name, p_patch: patch,
        p_expected: Object.fromEntries(items.map(it => [it.id, { name: it.name, spec: it.spec || '' }])),
      });
      for (const [id, version] of Object.entries(versions)) seen.set(id, version);
      return { catalogCode: _catalogCode, versions };
    },

    async saveContract({ contract, items, renames = [] }) {
      const args = {
        p_contract: toDb('Contracts', { ...contract, id: contract?.id || '' }),
        p_items: Array.isArray(items) ? items.map((item) => toDb('Items', item)) : null,
        p_expected: (contract?.id && (contract._priceVersion?.id === contract.id ? contract._priceVersion.at : seen.get(contract.id))) || null,
      };
      if (contract?.id && !args.p_expected) throw new Error('ไม่พบรุ่นของงาน กรุณาโหลดหน้าใหม่ก่อนบันทึก');
      if (renames.length) {
        args.p_renames = renames.map(change => ({
          code:change.code, old_name:change.oldName, ...change.patch,
          expected:Object.fromEntries(change.items.map(it => [it.id,{name:it.name,spec:it.spec || ''}]))
        }));
        const names = new Map(renames.flatMap(change => change.items.map(it => [it.id,change])));
        args.p_items = args.p_items.map(it => {
          const change = names.get(it.id);
          return change && (it.catalog_code || '') === change.code ? {...it,...change.patch} : it;
        });
      }
      const d = await rpc(renames.length ? 'erp_price_save_contract_rename' : 'erp_price_save_contract', args);
      const synced = (d.renames || []).map(({_catalogCode,...versions}) => {
        for (const [id, at] of Object.entries(versions)) seen.set(id, at);
        return {catalogCode:_catalogCode, versions};
      });
      if (d.contract?.id) seen.set(d.contract.id, d.contract.updated_at);
      return { ...(synced.length ? {renames:synced} : {}), contract: { ...fromDb('Contracts', d.contract), _priceVersion: { id: d.contract.id, at: d.contract.updated_at } }, items: (d.items || []).map((row) => fromDb('Items', row)) };
    },

    async deleteContract({ id }) { await rpc('erp_price_delete_contract', { p_id: id }); seen.delete(id); return {}; },

    async saveSerials({ contract_id: contractId, rows }) {
      const d = await rpc('erp_price_save_serials', { p_contract_id: contractId, p_rows: (rows || []).map((row) => toDb('Serials', row)) });
      return { rows: (d || []).map((row) => fromDb('Serials', row)) };
    },

    async saveRows({ table, rows }) {
      if (!Array.isArray(rows) || !rows.length) return { rows: [] };
      if (table === 'Lists') {
        const body = rows.map((row) => ({ label: '', list_group: '', ...toDb('Lists', row), sort: toDb('Lists', row).sort ?? 0 }));
        check(await sb.from(TABLES.Lists.table).upsert(body, { onConflict: 'type,value' }));
        return { rows };
      }
      if (table === 'Catalog') {
        const used = [];
        const body = rows.map((row) => {
          const out = toDb('Catalog', row);
          // a new item, or a row sent with a blank SKU, gets one made from its name (a partial row such as { code, image } does not)
          if (!out.sku && (!out.code || 'sku' in out)) { out.sku = autoSku(row.name, row.brand, used) || ''; used.push(out.sku); }
          return out;
        });
        const saved = await rpc('erp_price_save_catalog', { p_rows: body });
        return { rows: (saved || []).map((row) => fromDb('Catalog', row)) };
      }
      if (table === 'Items') {   // a few lines changed in place (their job is not saved as a whole)
        for (const row of rows) {
          const { id, ...rest } = toDb('Items', row);
          if (!id) throw new Error('บรรทัดนี้ยังไม่มีรหัส บันทึกงานก่อนแล้วลองใหม่');
          check(await sb.from(TABLES.Items.table).update(rest).eq('id', id));
        }
        return { rows };
      }
      throw new Error('ส่วนนี้ไม่ได้ใช้ใน ERP (' + table + ')');
    },

    async deleteRow({ table, key }) {
      if (table === 'Lists') check(await sb.from(TABLES.Lists.table).delete().eq('type', key.type).eq('value', String(key.value)));
      else if (table === 'Catalog') await rpc('erp_price_delete_catalog', { p_code: key });
      else throw new Error('ส่วนนี้ไม่ได้ใช้ใน ERP (' + table + ')');
      return {};
    },

    // data = base64 of the picture the page already shrank to a JPEG. The function puts it in the Drive folder,
    // points the item at the new file and moves the old one to the Drive trash.
    async uploadImage({ code, data, mime = 'image/jpeg' }) {
      const res = await picture({ action: 'upload', code, data, mime });
      return { code, image: res.image };
    },

    async removeImage({ code }) {
      const before = check(await sb.from(TABLES.Catalog.table).select('image').eq('code', code).maybeSingle());
      await picture({ action: 'remove', code });
      if (before?.image) await forget(before.image);
      return { code, image: '' };
    },

    async ping() { return {}; },
  };

  return {
    async call(action, payload = {}) {
      if (!actions[action]) throw new Error('ส่วนนี้ไม่ได้ใช้ใน ERP (' + action + ')');
      return actions[action](payload);
    },
    /**
     * The address to show a picture: '' when the item has none or it cannot be opened, a grey placeholder while it is
     * on its way (onImage tells when it has arrived), then the address of the loaded picture.
     * A data: or http(s) value is shown as it is.
     */
    imageUrl(value) {
      const v = String(value || '').trim();
      if (!v) return '';
      if (/^(data:|https?:|blob:)/.test(v)) return v;
      if (!isDriveId(v)) return '';
      if (urls.has(v)) return urls.get(v);
      if (!asked.has(v)) { asked.add(v); waiting.push(v); pump(); }
      return IMAGE_PLACEHOLDER + '#' + v;
    },
  };
}
