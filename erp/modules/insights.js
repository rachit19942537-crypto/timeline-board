import { h, user, fmt } from '../core.js';
import { routeAllowed } from '../nav.js';
import { tabs } from '../insights-tabs.js';
import * as kit from '../insights-kit.js';
const title = 'วิเคราะห์และพยากรณ์';
const overview = { key: 'overview', label: 'ภาพรวม' };
const allowed = (tab) => tab.needs.every((route) => routeAllowed(user(), route));
const load = (tab) => import('./insights-' + tab.key + '.js');
function setup(host, ctx, key) {
  const style = new URL('./insights.css', import.meta.url).href;
  if (!document.querySelector('link[href="' + style + '"]'))
    document.head.append(h('link', { rel: 'stylesheet', href: style }));
  const visible = tabs.filter(allowed);
  const tab = [overview, ...visible].find((t) => t.key === key);
  if (!tab || !visible.length) {
    host.replaceChildren(kit.empty('ไม่มีสิทธิ์เปิดหน้านี้'));
    return;
  }
  const controller = new AbortController();
  const context = {
    ...ctx,
    kit,
    today: fmt.today(),
    signal: controller.signal,
    allowed: (route) => routeAllowed(user(), route),
  };
  const panel = h('div', { class: 'ins-body' });
  const href = (t) => '#/insights/' + t.key;
  host.replaceChildren(
    h(
      'div',
      { class: 'insights' },
      h('h1', null, title),
      h(
        'nav',
        { 'aria-label': 'หัวข้อวิเคราะห์' },
        [overview, ...visible].map((t) =>
          h('a', { href: href(t), 'aria-current': t === tab ? 'page' : null }, t.label),
        ),
      ),
      panel,
    ),
  );
  let mounted;
  async function render() {
    if (tab === overview) {
      const grid = h('div', { class: 'ins-grid' });
      panel.append(grid);
      await Promise.all(
        visible.map(async (t) => {
          const body = h('div', {}, kit.empty('กำลังอ่านข้อมูล'));
          grid.append(h('a', { class: 'ins-section', href: href(t) }, h('h2', null, t.label), body));
          try {
            const mod = await load(t);
            if (!mod.meta.needs.every(context.allowed)) throw Error();
            const data = await mod.summary?.(context);
            if (!controller.signal.aborted)
              body.replaceChildren(
                ...(data
                  ? [kit.kpi(data.label, data.value), kit.badge(data.confidence, data.count, data.from, data.to)]
                  : [kit.empty('ยังไม่พร้อม')]),
              );
          } catch {
            body.replaceChildren(kit.empty('ยังไม่พร้อม'));
          }
        }),
      );
    } else {
      panel.append(kit.empty('กำลังอ่านข้อมูล'));
      const mod = await load(tab);
      if (controller.signal.aborted) return;
      if (!mod.meta.needs.every(context.allowed)) throw Error();
      panel.replaceChildren();
      mounted = await mod.mount(panel, context);
      if (controller.signal.aborted) mounted?.stop?.();
    }
  }
  render().catch(() => panel.replaceChildren(kit.empty('ยังไม่พร้อม กรุณาลองเปิดหัวข้อนี้อีกครั้ง')));
  return () => {
    controller.abort();
    mounted?.stop?.();
  };
}
export default {
  id: 'insights',
  title,
  pages: [overview, ...tabs].map((tab) => ({
    id: tab.key,
    title: tab.label,
    mount: (host, ctx) => setup(host, ctx, tab.key),
  })),
};
