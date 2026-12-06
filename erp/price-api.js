// Price breakdown: the page's old server calls (bootstrap, saveContract, saveRows …) answered by Supabase.
// The page price-breakdown.html was written against a Google Apps Script endpoint; this adapter keeps the same
// actions, payloads and answers, so the screens work unchanged while the data lives in the erp_price_* tables
// (migration 0024). Writes that touch several rows go through one database function each (one transaction).
import { IMAGE_BUCKET, imagePath, TABLES, fromDb, toDb } from './price-data.js';

const SIGNED_FOR = 24 * 3600;   // seconds a picture address stays valid; "โหลดข้อมูลใหม่" makes new ones

/**
 * sb = Supabase client of the signed-in ERP user.
 * explain(error) → the Thai message to show · autoSku(name, brand, used) → SKU for a new catalog item without one.
 * → { call(action, payload), imageUrl(objectName) }
 */
export function createPriceApi(sb, { explain = (e) => e?.message || String(e), autoSku = () => '' } = {}) {
  const urls = new Map();   // object name → signed address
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
  const images = () => sb.storage.from(IMAGE_BUCKET);

  async function sign(paths) {
    const list = [...new Set(paths.filter(Boolean))];
    if (!list.length) return;
    try {
      const { data, error } = await images().createSignedUrls(list, SIGNED_FOR);
      if (error) return;   // pictures are an extra: the tables still open without them
      for (const row of data || []) if (row.signedUrl && !row.error) urls.set(row.path, row.signedUrl);
    } catch { /* offline or Storage not set up yet */ }
  }

  const actions = {
    async bootstrap() {
      const d = await rpc('erp_price_bootstrap');
      const rows = (name, list) => (list || []).map((row) => fromDb(name, row));
      const tables = { Contracts: rows('Contracts', d.contracts), Items: rows('Items', d.items), Serials: rows('Serials', d.serials),
        Catalog: rows('Catalog', d.catalog), Lists: rows('Lists', d.lists), Users: [] };
      urls.clear(); seen.clear();
      for (const row of d.contracts || []) seen.set(row.id, row.updated_at);
      await sign(tables.Catalog.map((c) => c.image));
      return { tables, write: !!d.write };
    },

    async saveContract({ contract, items }) {
      const d = await rpc('erp_price_save_contract', {
        p_contract: toDb('Contracts', { ...contract, id: contract?.id || '' }),
        p_items: Array.isArray(items) ? items.map((item) => toDb('Items', item)) : null,
        p_expected: (contract?.id && seen.get(contract.id)) || null,
      });
      if (d.contract?.id) seen.set(d.contract.id, d.contract.updated_at);
      return { contract: fromDb('Contracts', d.contract), items: (d.items || []).map((row) => fromDb('Items', row)) };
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

    // data = base64 of the picture the page already shrank to a JPEG
    async uploadImage({ code, data, mime = 'image/jpeg' }) {
      const ext = mime === 'image/png' ? 'png' : 'jpg';
      const path = imagePath(code, ext);
      const before = check(await sb.from(TABLES.Catalog.table).select('image').eq('code', code).maybeSingle());
      if (!before) throw new Error('ไม่พบรายการ');
      const bytes = Uint8Array.from(atob(data), (ch) => ch.charCodeAt(0));
      check(await images().upload(path, new Blob([bytes], { type: mime }), { upsert: true, contentType: mime, cacheControl: '60' }));
      await rpc('erp_price_save_catalog', { p_rows: [{ code, image: path }] });
      if (before.image && before.image !== path) { try { await images().remove([before.image]); } catch { /* the old file stays */ } }
      urls.delete(path);
      await sign([path]);
      return { code, image: path };
    },

    async removeImage({ code }) {
      const before = check(await sb.from(TABLES.Catalog.table).select('image').eq('code', code).maybeSingle());
      await rpc('erp_price_save_catalog', { p_rows: [{ code, image: '' }] });
      if (before?.image) { try { await images().remove([before.image]); } catch { /* the file stays, the item no longer points at it */ } urls.delete(before.image); }
      return { code, image: '' };
    },

    async ping() { return {}; },
  };

  return {
    async call(action, payload = {}) {
      if (!actions[action]) throw new Error('ส่วนนี้ไม่ได้ใช้ใน ERP (' + action + ')');
      return actions[action](payload);
    },
    /** The address to show a stored picture ('' until it is known). A data: or http(s) value is shown as it is. */
    imageUrl(value) {
      const v = String(value || '').trim();
      if (!v) return '';
      if (/^(data:|https?:|blob:)/.test(v)) return v;
      return urls.get(v) || '';
    },
  };
}
