import { h, sb, openModal, confirmBox, dbError, toast } from '../core.js';
import { classify, registerTotals, similarBrand, missingBrand } from '../sales-history-data.js';

export const configTables = { rules: 'erp_sales_product_rules', aliases: 'erp_sales_brand_aliases' };
const btn = (text, action) => h('button', { type: 'button', class: 'btn', onclick: action }, text);
const field = (name, input) => h('label', {}, name, input);
const input = (value = '', type = 'text') => h('input', { class: 'input', type, value });
const option = (value, text) => h('option', { value }, text);
const money = new Intl.NumberFormat('th-TH', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

export function openProductSettings(state, refresh) {
  const modal = openModal({ title: 'ตั้งค่าการแยกสินค้า', size: 'wide' });
  modal.body.classList.add('sp-settings');
  const tabs = h('div', { class: 'sh-chips' }),
    content = h('div');
  modal.body.append(tabs, content);
  modal.foot.append(btn('ปิด', modal.close));
  let busy = false;
  async function save(kind, old, values) {
    if (busy) return;
    try {
      busy = true;
      const table = sb.from(configTables[kind]);
      const query = old
        ? (values ? table.update(values) : table.delete()).eq('id', old.id).eq('updated_at', old.updated_at)
        : table.insert(values);
      const result = await query.select('id');
      if (result.error) throw Error(dbError(result.error));
      if (!result.data?.length) throw Error('รายการเปลี่ยนแล้ว กรุณาเปิดการตั้งค่าใหม่');
      modal.close();
      await refresh();
    } catch (error) {
      toast(error.message, 'err');
    } finally {
      busy = false;
    }
  }
  function edit(kind, old = null, suggestion = null) {
    const rulesMode = kind === 'rules';
    const draftId = old?.id || crypto.randomUUID();
    const dimension = h(
      'select',
      { class: 'input' },
      option('group', 'กลุ่มสินค้า'),
      option('workKind', 'ลักษณะงาน'),
    );
    dimension.value = old?.dimension || 'group';
    const name = input(old?.label ?? old?.alias ?? suggestion?.[0]);
    const priority = input(old?.priority ?? 100, 'number');
    const words = h('textarea', { class: 'input', rows: 3 }, old?.keywords?.join(', ') || '');
    const canonical = input(old?.canonical ?? suggestion?.[1]);
    const preview = h('p', { class: 'sp-preview', 'aria-live': 'polite' });
    const values = () =>
      rulesMode
        ? {
            dimension: dimension.value,
            label: name.value.trim(),
            priority: Number(priority.value),
            keywords: [
              ...new Set(
                words.value
                  .split(/[,\n]+/)
                  .map((s) => s.trim())
                  .filter(Boolean),
              ),
            ],
          }
        : { alias: name.value.trim(), canonical: canonical.value.trim() };
    function predict() {
      const v = values();
      const trial = { ...v, id: draftId };
      const marker = '\u0000preview';
      const rules = rulesMode
        ? [...state.rules.filter((r) => r.id !== old?.id), { ...trial, label: marker }]
        : state.rules;
      const aliases = rulesMode
        ? state.aliases
        : [...state.aliases.filter((a) => a.id !== old?.id), { ...trial, canonical: marker }];
      const hits = state.rows.filter(
        (r) =>
          classify(r, rules, aliases)[rulesMode ? v.dimension : 'brand'] ===
          (rulesMode ? marker : marker.toUpperCase()),
      );
      const { count, totals } = registerTotals(hits, state.exclude);
      preview.textContent =
        'กฎนี้จะจับคู่ ' +
        hits.length +
        ' รายการ · นับในยอด ' +
        count +
        ' บิล · ก่อน VAT ' +
        (totals.amount_before_vat == null ? '—' : money.format(totals.amount_before_vat) + ' บาท');
    }
    const editor = h(
      'div',
      { class: 'sp-editor', oninput: predict },
      field(rulesMode ? 'ชื่อกลุ่ม' : 'ชื่อยี่ห้อต้นทาง', name),
      ...(rulesMode
        ? [
            field('ประเภทกฎ', dimension),
            field('ลำดับ (เลขน้อยใช้ก่อน)', priority),
            field('คำค้น คั่นด้วยจุลภาคหรือขึ้นบรรทัดใหม่', words),
          ]
        : [field('รวมเป็นยี่ห้อ', canonical)]),
      preview,
      btn('บันทึก', () => {
        const v = values();
        if (
          rulesMode
            ? !v.label || !v.keywords.length || !priority.value || !Number.isSafeInteger(v.priority)
            : !v.alias || !v.canonical
        )
          return toast('กรอกข้อมูลให้ครบและตรวจลำดับ', 'err');
        if (!rulesMode) {
          let next = v.canonical.toLowerCase();
          const seen = new Set([v.alias.toLowerCase()]);
          while (next) {
            if (seen.has(next)) return toast('ชื่อเทียบวนกลับมาที่ชื่อเดิม', 'err');
            seen.add(next);
            next = state.aliases
              .find((a) => a.id !== old?.id && a.alias.trim().toLowerCase() === next)
              ?.canonical.trim()
              .toLowerCase();
          }
        }
        save(kind, old, old ? v : { ...v, id: draftId });
      }),
      btn('กลับ', () => show(kind)),
    );
    content.replaceChildren(editor);
    predict();
    name.focus();
  }
  function show(kind) {
    const isRule = kind === 'rules';
    const entries = isRule
      ? [...state.rules].sort((a, b) => a.priority - b.priority || a.id.localeCompare(b.id))
      : state.aliases;
    const list = h(
      'ul',
      { class: 'sp-config-list' },
      entries.map((row) =>
        h(
          'li',
          {},
          h(
            'span',
            {},
            isRule
              ? row.priority +
                  ' · ' +
                  (row.dimension === 'group' ? 'กลุ่มสินค้า' : 'ลักษณะงาน') +
                  ' · ' +
                  row.label
              : row.alias + ' → ' + row.canonical,
            isRule ? h('small', {}, row.keywords.join(', ')) : null,
          ),
          btn('แก้ไข', () => edit(kind, row)),
          btn('ลบ', async () => {
            if (await confirmBox('ลบ ' + (row.label || row.alias) + '?', { danger: true }))
              save(kind, row, null);
          }),
        ),
      ),
    );
    content.replaceChildren(
      btn(isRule ? 'เพิ่มกฎ' : 'เพิ่มชื่อเทียบ', () => edit(kind)),
      list,
    );
    if (!isRule) {
      const counts = new Map();
      for (const r of state.rows)
        if (r.product.brand !== missingBrand)
          counts.set(r.product.brand, (counts.get(r.product.brand) || 0) + 1);
      const brands = [...counts.keys()].sort(
        (a, b) => counts.get(b) - counts.get(a) || a.localeCompare(b, 'th'),
      );
      const pairs = [];
      for (let i = 0; i < brands.length; i++)
        for (const other of brands.slice(i + 1))
          if (similarBrand(brands[i], other)) pairs.push([other, brands[i]]);
      content.append(
        h('h4', {}, 'ชื่อที่สะกดใกล้กัน'),
        h('p', {}, 'ตรวจชื่อก่อนรวม ระบบเสนอชื่อที่พบบ่อยกว่าเป็นชื่อหลัก'),
        pairs.length
          ? h(
              'ul',
              { class: 'sp-config-list' },
              pairs.map(([from, to]) =>
                h(
                  'li',
                  {},
                  h('span', {}, from + ' → ' + to + ' · ' + counts.get(from) + ' บิล'),
                  btn('รวมยี่ห้อ', () =>
                    save(
                      'aliases',
                      state.aliases.find((a) => a.alias.trim().toUpperCase() === from),
                      { alias: from, canonical: to },
                    ),
                  ),
                ),
              ),
            )
          : h('p', {}, 'ยังไม่พบคู่ที่สะกดใกล้กัน'),
      );
    }
  }
  tabs.append(
    btn('กฎและลำดับ', () => show('rules')),
    btn('ชื่อเทียบยี่ห้อ', () => show('aliases')),
  );
  show('rules');
  modal.focusFirst();
}
