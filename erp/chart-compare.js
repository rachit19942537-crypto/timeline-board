// Keep exact inputs separate from abbreviated axis labels. A negative base uses its
// magnitude, so a move from -100 to -60 reads as an increase of 40 (40%).
const exact = new Intl.NumberFormat('th-TH', { maximumFractionDigits: 10 });
const cash = new Intl.NumberFormat('th-TH', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const percent = new Intl.NumberFormat('th-TH', { maximumFractionDigits: 2 });

export function comparison(first, second, unit) {
  const baht = unit === 'บาท';
  // For amounts already in whole satang, subtract integer satang to avoid
  // floating-point noise. Keep any finer source precision until formatting.
  const cents = baht && [first, second].every(v => {
    const n = Math.round(v * 100);
    return Number.isSafeInteger(n) && n / 100 === v;
  });
  const a = cents ? Math.round(first * 100) : first;
  const b = cents ? Math.round(second * 100) : second;
  const delta = b - a;
  const amount = (v, suffix = unit) => (baht ? cash : exact).format(v) + ' ' + suffix;
  const direction = delta > 0 ? 'มากกว่า' : delta < 0 ? 'น้อยกว่า' : 'เท่ากัน';
  const difference = baht && !cents && delta && Math.abs(delta) < .005 ? 'น้อยกว่า 0.01 บาท'
    : amount(Math.abs(delta) / (cents ? 100 : 1), unit === '%' ? 'จุดเปอร์เซ็นต์' : unit);
  const rate = a ? Math.abs(delta) / Math.abs(a) * 100 : null;
  const relative = !a ? 'ฐานเป็นศูนย์ จึงคำนวณเปอร์เซ็นต์ไม่ได้'
    : (delta && rate < .005 ? 'น้อยกว่า 0.01' : percent.format(rate)) + '% ของ' + (a < 0 ? 'ค่าสัมบูรณ์ของฐานแรก' : 'ฐานแรก');
  return { amounts: [amount(first), amount(second)], direction, difference, relative };
}

function part(tag, cls, text) {
  const el = document.createElement(tag);
  el.className = cls;
  if (text != null) el.textContent = text;
  return el;
}

// All selection state belongs to one drawing. Replacing the chart drops the pair.
export function compareColumns(wrap, list, rows, unit) {
  const bars = [...list.children];
  const toolbar = part('div', 'compare-tools');
  const toggle = part('button', 'compare-mode', 'เทียบ 2 แท่ง');
  const reset = part('button', 'compare-clear', 'ล้าง');
  toggle.type = reset.type = 'button';
  const output = part('div', 'compare-result');
  output.setAttribute('role', 'status');
  output.setAttribute('aria-atomic', 'true');
  // Keep clicks on the result out of the enclosing summary card.
  output.tabIndex = toolbar.tabIndex = -1;
  toolbar.append(toggle, reset);
  const track = wrap.querySelector('.chart-track-scroll');
  wrap.insertBefore(toolbar, track);
  track.after(output);

  const attrs = ['role', 'href', 'aria-label'];
  const saved = bars.map(bar => attrs.map(name => bar.getAttribute(name)));
  let active = false, picks = [];
  const watcher = new ResizeObserver(() => {
    // The remainder and even the number of bars can change on a narrow card.
    if (picks.some(i => !bars[i].getClientRects().length)) clear();
  });
  const name = i => (rows[i].other ? 'ยอดรวมกลุ่ม ' : '') + rows[i].label;
  function show() {
    output.replaceChildren();
    reset.disabled = !picks.length;
    for (const [i, bar] of bars.entries()) {
      const order = picks.indexOf(i);
      if (order >= 0) bar.dataset.pick = order + 1;
      else delete bar.dataset.pick;
      if (!active) continue;
      bar.setAttribute('aria-pressed', String(order >= 0));
      bar.setAttribute('aria-label', (order < 0 ? 'เลือก ' : 'เลือกแล้ว ลำดับ ' + (order + 1) + ' ') + bar.dataset.exact);
    }
    if (!active) return;
    if (!picks.length) {
      output.textContent = 'เลือกแท่งแรกเป็นฐาน แล้วเลือกอีกแท่งเพื่อเทียบ';
      return;
    }
    const [a, b] = picks;
    const data = comparison(rows[a].value, rows[b ?? a].value, unit);
    for (const [order, i] of picks.entries()) {
      const line = part('div', 'compare-item');
      line.append(part('span', '', (order + 1) + ' · ' + name(i)), part('strong', '', data.amounts[order]));
      output.append(line);
    }
    if (b == null) output.append(part('span', 'compare-hint', 'เลือกแท่งที่สองเพื่อดูส่วนต่าง'));
    else {
      const message = data.direction === 'เท่ากัน' ? 'เท่ากัน · ส่วนต่าง ' : 'แท่งที่ 2 ' + data.direction + 'แท่งแรก ';
      const result = part('div', 'compare-delta');
      result.append(part('strong', '', message + data.difference), part('span', '', data.relative));
      output.append(result);
    }
  }
  function clear() {
    watcher.disconnect();
    picks = [];
    show();
  }
  function mode(on) {
    active = on;
    wrap.classList.toggle('is-comparing', on);
    toggle.setAttribute('aria-pressed', String(on));
    toggle.textContent = on ? 'ออกจากการเทียบ' : 'เทียบ 2 แท่ง';
    output.hidden = reset.hidden = !on;
    const tip = wrap.querySelector('.chart-tip');
    if (tip) tip.hidden = true;
    for (const [i, bar] of bars.entries()) {
      if (on) {
        bar.setAttribute('role', 'button');
        bar.removeAttribute('href');
      } else {
        bar.removeAttribute('aria-pressed');
        attrs.forEach((attr, k) => {
          const value = saved[i][k];
          if (value == null) bar.removeAttribute(attr);
          else bar.setAttribute(attr, value);
        });
      }
    }
    clear();
  }
  function select(event) {
    if (!active || (event.type === 'keydown' && !['Enter', ' '].includes(event.key))) return;
    const bar = event.target.closest('.vcol');
    const i = bars.indexOf(bar);
    if (i < 0) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    if (event.repeat) return;
    if (picks.includes(i)) picks = picks.filter(n => n !== i);
    else picks = picks.length ? [picks[0], i] : [i];
    watcher.disconnect();
    for (const pos of picks) watcher.observe(bars[pos]);
    show();
  }
  toggle.addEventListener('click', () => mode(!active));
  reset.addEventListener('click', () => { clear(); toggle.focus({ preventScroll: true }); });
  list.addEventListener('click', select, true);
  list.addEventListener('keydown', select, true);
  wrap.addEventListener('keydown', e => {
    if (!active || e.key !== 'Escape') return;
    e.stopPropagation();
    mode(false);
    toggle.focus({ preventScroll: true });
  });
  mode(false);
}
