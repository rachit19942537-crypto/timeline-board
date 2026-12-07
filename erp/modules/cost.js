import { can, dataTable, dbError, fmt, h, loadingBox, pageHeader, sb } from '../core.js';
import { context, dateKey } from '../chart-data.js';
import { overviewPeriod, periodChip } from '../overview-period.js';

async function periodHistory(el, ctx, range) {
  pageHeader(el, { title: 'ประวัติการคิดต้นทุน', subtitle: 'งานในช่วงวันที่คิดต้นทุนที่เลือกจากภาพรวม' });
  const content = h('div');
  el.append(periodChip(range, 'cost/history', 'ตามวันที่คิดต้นทุน'), content);
  loadingBox(content);
  try {
    const source = await context(ctx).rows('erp_cost_reports', 'cost_date,job_name,company,net');
    const rows = source.map(row => ({ ...row, date: dateKey(row.cost_date) }))
      .filter(row => row.date >= range.from && row.date < range.to)
      .sort((a, b) => b.date.localeCompare(a.date) || a.id.localeCompare(b.id));
    const total = rows.reduce((sum, row) => sum + Math.round(Number(row.net || 0) * 100), 0) / 100;
    content.replaceChildren(h('p', { class: 'note' }, rows.length + ' งาน · กำไรสุทธิรวม ' + fmt.money(total) + ' บาท'));
    const table = h('div');
    content.append(table);
    dataTable(table, { rows, columns: [
      { key: 'job_name', label: 'งาน', format: (name, row) => h('a', { href: '#/cost/calc/job/' + row.id }, name || 'ไม่ระบุชื่องาน') },
      { key: 'date', label: 'วันที่คิดต้นทุน', format: v => fmt.date(v) },
      { key: 'company', label: 'บริษัท', format: v => v || 'ไม่ระบุ' },
      { key: 'net', label: 'กำไรสุทธิ (บาท)', align: 'right', format: v => v == null ? '—' : fmt.money(v) },
    ], empty: 'ไม่มีงานที่คิดต้นทุนในช่วงนี้' });
  } catch (error) { content.replaceChildren(h('p', { class: 'alert err' }, dbError(error))); }
}

// Import cost & profit. The owner's page (cost.html) stays as it is and is shown in an iframe.
// The shell keeps a single page.frame iframe and does not swap its address, so this module
// mounts its own iframe and drops the page padding so the tool fills the content area.

// Skin only, and only inside the ERP on a phone: the history table of the old tool is 1,000+ px wide, so each row
// is laid out as a card with the job, the net profit and the open button in the first visible area.
// The old page itself (cost.html) is not changed: same cells, same words, same buttons; the column names are the old headers.
const PHONE_HISTORY = `@media (max-width: 640px) {
  #view-history .scroll { overflow: visible; border: 0; box-shadow: none; }
  #tblHist, #tblHist tbody { display: block; }
  #tblHist thead { display: none; }
  #tblHist tr { display: grid; grid-template-columns: minmax(0, 1fr) auto; gap: 3px 12px; padding: 12px; margin: 0 0 10px; border: 1px solid var(--line); border-radius: 12px; background: var(--card); }
  #tblHist td, #tblHist td.lbl { display: block; grid-column: 1; position: static; min-width: 0; padding: 0; border: 0; background: none; box-shadow: none; text-align: left; white-space: normal; overflow-wrap: anywhere; font-size: var(--erp-fs-sm, 13px); }
  #tblHist tbody td.lbl:nth-child(n) { min-width: 0; }
  #tblHist td:nth-child(5) { grid-row: 1; font-size: var(--erp-fs-md, 14px); font-weight: var(--erp-fw-semibold, 600); }
  #tblHist td:nth-child(11) { grid-column: 2; grid-row: 1; text-align: right; white-space: nowrap; font-size: var(--erp-fs-md, 14px); }
  #tblHist td:nth-child(12) { display: flex; flex-direction: column; align-items: stretch; gap: 6px; grid-column: 2; grid-row: 2 / span 6; align-self: start; padding-top: 6px; text-align: center; }
  #tblHist td:nth-child(12) .mini { min-height: 40px; margin: 0; padding: 9px 12px; font-size: var(--erp-fs-sm, 13px); text-align: center; }
  #tblHist td:nth-child(1), #tblHist td:nth-child(2), #tblHist td:nth-child(n+7):nth-child(-n+10) { color: var(--muted); font-size: var(--erp-fs-xs, 12px); }
  #tblHist td:nth-child(2)::before { content: 'ปีงบ '; }
  #tblHist td:nth-child(7)::before { content: 'จำนวน '; }
  #tblHist td:nth-child(8)::before { content: 'เรท '; }
  #tblHist td:nth-child(9)::before { content: 'Sales '; }
  #tblHist td:nth-child(10)::before { content: 'ต้นทุนรวม '; }
  #tblHist td:nth-child(11)::before { content: 'กำไรสุทธิ'; display: block; font-size: var(--erp-fs-xs, 12px); font-weight: var(--erp-fw-normal, 400); color: var(--muted); }
}`;
function mountCost(view) {
  return (el, ctx) => {
    const range = overviewPeriod(ctx.params);
    if (view === 'history' && range) return periodHistory(el, ctx, range);
    const page = el.parentElement;
    const prev = page.getAttribute('style');
    page.setAttribute('style', 'padding:0;overflow:hidden;display:flex;flex-direction:column');
    el.style.cssText = 'flex:1;display:flex;min-height:0;max-width:none;margin:0;height:100%';
    const frame = document.createElement('iframe');
    frame.readQuotation = async file => {
      const { data: auth } = await sb.auth.getSession();
      if (!auth?.session) throw Error('กรุณาเข้าสู่ระบบ ERP แล้วเปิดเมนูคิดต้นทุนนำเข้า');
      const body = new Blob([await file.arrayBuffer()], { type: file.type });
      const { data, error } = await sb.functions.invoke('erp-cost-ai', {
        body, headers: { 'Content-Type': file.type || 'application/octet-stream' },
      });
      if (error) {
        const reply = await error.context?.json?.().catch(() => null);
        if (reply?.ok === false && reply.message) throw Error(reply.message);
        if (error.context?.status === 401) throw Error('กรุณาเข้าสู่ระบบ ERP อีกครั้ง');
        throw Error('เชื่อมต่อบริการอ่านใบเสนอราคาไม่ได้ กรุณาลองอีกครั้งหรือแจ้งผู้ดูแล');
      }
      if (!data?.ok || !data.fields) throw Error('อ่านเอกสารไม่ได้ กรุณาตรวจไฟล์แล้วลองใหม่');
      return data.fields;
    };
    frame.src = 'cost.html#' + view;
    frame.title = view === 'history' ? 'ประวัติต้นทุนนำเข้า' : 'คิดต้นทุนนำเข้า';
    frame.style.cssText = 'flex:1;border:0;width:100%;height:100%;min-height:0;background:var(--bg-0)';
    // The standalone calculator can also be opened without the ERP shell.
    const syncTheme = () => {
      const root = frame.contentDocument?.documentElement;
      if (!root) return;
      if (!frame.contentDocument.getElementById('erp-history-phone')) {
        const style = frame.contentDocument.createElement('style');
        style.id = 'erp-history-phone';
        style.textContent = PHONE_HISTORY;
        frame.contentDocument.head.append(style);
      }
      root.dataset.erpTheme = document.documentElement.dataset.theme;
      const colors = getComputedStyle(document.documentElement);
      for (const token of ['bg-0','bg-1','bg-2','text','muted','border','primary','row-hover','radius','font','fs-xs','fs-sm','fs-md','fs-base','fs-lg','fw-normal','fw-semibold','fw-bold']) {
        root.style.setProperty('--erp-' + token, colors.getPropertyValue('--' + token));
      }
    };
    const observer = new MutationObserver(syncTheme);
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
    let historyObserver;
    function prepareFrame() {
      syncTheme();
      const doc = frame.contentDocument, tool = frame.contentWindow;
      const requested = ctx.params[0] === 'job' ? ctx.params[1] : '';
      let opened = false;
      const refresh = () => {
        if (!opened && requested && tool.dbReady?.()) {
          opened = true;
          tool.loadRecord(requested);
        }
        if (can('write')) return;
        for (const b of doc.querySelectorAll('#tblHist button[onclick^="loadRecord"]')) {
          if (b.textContent !== 'ดูรายละเอียด') b.textContent = 'ดูรายละเอียด';
        }
        const note = doc.querySelector('#histNote');
        if (note?.textContent.includes('กด "แก้ไข"')) note.textContent = note.textContent.replace('กด "แก้ไข"', 'กด "ดูรายละเอียด"');
      };
      historyObserver?.disconnect();
      historyObserver = new MutationObserver(refresh);
      for (const id of ['dbStatus', 'tblHist', 'histNote']) {
        const node = doc.getElementById(id);
        if (node) historyObserver.observe(node, { childList: true, subtree: true });
      }
      refresh();
    }
    frame.addEventListener('load', prepareFrame);
    el.append(frame);
    return () => {
      observer.disconnect();
      historyObserver?.disconnect();
      frame.removeEventListener('load', prepareFrame);
      if (prev == null) page.removeAttribute('style');
      else page.setAttribute('style', prev);
    };
  };
}

export default {
  id: 'cost',
  title: 'คิดต้นทุนนำเข้า',
  icon: 'calculator',
  order: 36,
  pages: [
    { id: 'calc', title: 'คิดต้นทุน', mount: mountCost('calc') },
    { id: 'history', title: 'ประวัติต้นทุนนำเข้า', mount: mountCost('history') },
  ],
};
