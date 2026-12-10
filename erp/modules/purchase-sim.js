import { cardPeek } from '../card-peek.js';
import { user, can, confirmBox, fmt, h, pageHeader, round2, toast } from '../core.js';

const TITLE = 'จำลองค่าขนส่ง';
const DISCLAIMER = 'ประมาณการคร่าว ๆ ไม่ใช่ราคาจริงจากผู้ขนส่ง';
const ratesKey = () => 'erp-shiprates:' + user().id;
// Rates saved before they became per-account (one shared key per browser): still read until this account saves or resets its own.
const SHARED_RATES_KEY = 'erp-shiprates';
const VAT_RATE = 0.07;
const MONEY_LIMIT = Number.MAX_SAFE_INTEGER / 100;
const LOW_VALUE_CEILING = 1500;
const LOW_VALUE_NOTE = 'ไทยยกเลิกเกณฑ์ยกเว้นทั่วไปสำหรับของนำเข้าไม่เกิน 1,500 บาท ตั้งแต่ 1 ม.ค. 2569 ยอดไม่เสียอากรและ VAT ด้านล่างเป็นกรณีสมมติ';
const VAT_NOTE = 'VAT นำเข้าอาจใช้เป็นภาษีซื้อได้เมื่อเข้าเงื่อนไขและมีหลักฐาน';
const FX_DEFAULTS = { USD: 35, EUR: 38, JPY: 0.24, CNY: 4.8, GBP: 44, THB: 1, SGD: 26, HKD: 4.5, AUD: 23, KRW: 0.026, CHF: 40, CAD: 25, TWD: 1.1 };
const MODES = {
  courier: { label: 'พัสดุด่วน', divisor: 5000, breaks: [0, 10, 30], clearance: 500 },
  air: { label: 'ขนส่งทางอากาศ', divisor: 6000, breaks: [0, 45, 100], clearance: 2200 },
  sea: { label: 'เรือแบบไม่เต็มตู้ (LCL)', clearance: 2500 },
};
const REGIONS = {
  china: { label: 'จีน', days: ['2–4', '3–6', '11–17'] },
  northeast: { label: 'ญี่ปุ่น / เกาหลีใต้', days: ['2–5', '3–7', '10–18'] },
  southeast: { label: 'เอเชียตะวันออกเฉียงใต้', days: ['2–4', '3–6', '8–15'] },
  europe: { label: 'ยุโรป', days: ['4–7', '5–10', '30–50'] },
  usa: { label: 'สหรัฐอเมริกา', days: ['4–8', '6–12', '35–55'] },
  other: { label: 'ภูมิภาคอื่น', days: ['4–10', '6–14', '20–55'] },
};
const TERMS = {
  EXW: 'ผู้ซื้อจ่ายค่าขนส่งจากต้นทาง ประกัน และค่าใช้จ่ายนำเข้า',
  FOB: 'ผู้ขายรับผิดชอบต้นทางจนขึ้นเรือ ผู้ซื้อจ่ายค่าระวาง ประกัน และค่าใช้จ่ายนำเข้า',
  CIF: 'กรอกยอดใบเสนอราคาที่รวมค่าระวางและประกันแล้ว ผู้ซื้อจ่ายค่าปลายทางที่แยกเก็บและค่าใช้จ่ายนำเข้า',
  DDP: 'กรอกยอดใบเสนอราคาถึงจุดส่งมอบที่ตกลง ผู้ขายรับผิดชอบค่าขนส่งและภาษีนำเข้าตามเงื่อนไข',
};
const MARITIME_NOTE = 'FOB และ CIF ใช้กับทางเรือและทางน้ำ ยอดพัสดุด่วนและทางอากาศจึงใช้เทียบภายใต้สมมติฐานเท่านั้น';

function lane(courierRates, courierMinimum, airRates, airMinimum, seaRate, origin, destination) {
  return {
    courier: { rates: courierRates, minimum: courierMinimum },
    air: { rates: airRates, minimum: airMinimum },
    sea: { perCbm: seaRate, origin, destination },
  };
}

// Illustrative THB budgets, not vendor tariffs. China air/LCL use public PVG–BKK/China–Thailand
// references as a starting point; other air/LCL lanes are extrapolations. Courier ranges
// are rounded estimates informed by the DHL Thailand 2026 import guide and its zones.
export const DEFAULT_RATES = {
  china: lane([650, 490, 420], 2850, [140, 100, 82], 2500, 450, 1200, 1700),
  northeast: lane([760, 680, 620], 3100, [180, 135, 110], 3200, 950, 1500, 1700),
  southeast: lane([640, 490, 410], 2850, [145, 115, 95], 2700, 600, 1100, 1600),
  europe: lane([1150, 1030, 820], 3700, [270, 220, 180], 5000, 2400, 2500, 2200),
  usa: lane([1000, 865, 760], 3250, [320, 260, 215], 6000, 2900, 2800, 2400),
  other: lane([1350, 1150, 950], 4400, [280, 230, 190], 5500, 2200, 2400, 2100),
};

// Amounts are nonnegative. Scale the floating-point tolerance before the ERP's
// cent rounding so decimal half-cent values (e.g. 638.175) round up.
const money = (value) => round2(value + Number.EPSILON * value);

function weightPrice(weight, tariff, breaks) {
  const current = breaks.findLastIndex((limit) => weight >= limit);
  let best = { billed: weight, rate: tariff.rates[current], tier: breaks[current] };
  for (let i = current + 1; i < breaks.length; i++) {
    // Paying for a higher weight break can be cheaper than the current tier.
    if (breaks[i] * tariff.rates[i] < best.billed * best.rate) {
      best = { billed: breaks[i], rate: tariff.rates[i], tier: breaks[i] };
    }
  }
  const linehaul = money(best.billed * best.rate);
  return { ...best, linehaul: Math.max(linehaul, tariff.minimum), minimumApplied: linehaul < tariff.minimum };
}

/** Calculate one mode from a validated shipment and its selected regional tariff. */
export function estimateImport(input, mode, table = DEFAULT_RATES) {
  const { gross, region, term, quantity, currency, exchangeRate, value, cartons, length, width, height } = input;
  const service = MODES[mode], tariff = table[region][mode];
  const cm3 = cartons * length * width * height;
  const cbm = cm3 / 1000000, tonnes = gross / 1000;
  const sea = mode === 'sea';
  const volumetric = sea ? null : cm3 / service.divisor;
  const chargeable = sea ? Math.max(1, cbm, tonnes) : Math.max(gross, volumetric);
  const pricing = sea
    ? { billed: chargeable, rate: tariff.perCbm, linehaul: money(chargeable * tariff.perCbm) }
    : weightPrice(chargeable, tariff, service.breaks);
  const referenceFreight = money(pricing.linehaul + (sea ? tariff.origin + tariff.destination : 0));

  // CIF and DDP inputs are the seller's all-in quote at the named point. Do not add
  // the seller's freight, insurance or (for DDP) import charges a second time.
  const ddp = term === 'DDP', includedFreight = term === 'CIF' || ddp;
  const quote = money(value * (currency === 'THB' ? 1 : exchangeRate));
  const linehaul = includedFreight ? 0 : pricing.linehaul;
  const origin = sea && term === 'EXW' ? tariff.origin : 0;
  const destination = sea && !ddp ? tariff.destination : 0;
  const freight = money(linehaul + origin + destination);
  const insurance = includedFreight ? 0 : money((quote + freight) * input.insuranceRate / 100);
  const cif = ddp ? null : term === 'CIF' ? quote : money(quote + freight + insurance);
  const duty = ddp ? 0 : money(cif * input.dutyRate / 100);
  const vat = ddp ? 0 : money((cif + duty) * VAT_RATE);
  const clearance = ddp ? 0 : money(input.clearance ?? service.clearance);
  const local = ddp ? 0 : money(input.local);
  const beforeVat = money(quote + freight + insurance + duty + clearance + local);
  const total = money(beforeVat + vat);
  const exempt = mode === 'courier' && cif !== null && cif <= LOW_VALUE_CEILING
    ? money(beforeVat - duty) : null;
  return {
    mode, quote, linehaul, origin, destination, freight, referenceFreight, insurance, cif, duty, vat, clearance, local,
    beforeVat, total, unitBeforeVat: money(beforeVat / quantity), unit: money(total / quantity),
    share: total ? freight / total * 100 : 0, exempt,
    exemptUnit: exempt === null ? null : money(exempt / quantity),
    cbm, tonnes, volumetric, chargeable, pricing, minimum: tariff.minimum,
    days: REGIONS[region].days[Object.keys(MODES).indexOf(mode)],
  };
}

function validRate(value) {
  return Number.isFinite(value) && value >= 0 && value <= MONEY_LIMIT;
}

function validTariff(tariff, mode) {
  if (!tariff) return false;
  if (mode === 'sea') return [tariff.perCbm, tariff.origin, tariff.destination].every(validRate);
  return validRate(tariff.minimum) && Array.isArray(tariff.rates) &&
    tariff.rates.length === MODES[mode].breaks.length &&
    tariff.rates.every(validRate);
}

function readRates() {
  const rates = structuredClone(DEFAULT_RATES);
  try {
    const saved = JSON.parse(localStorage.getItem(ratesKey()) ?? localStorage.getItem(SHARED_RATES_KEY));
    for (const region of Object.keys(REGIONS)) {
      for (const mode of Object.keys(MODES)) {
        const tariff = saved?.[region]?.[mode];
        if (validTariff(tariff, mode)) rates[region][mode] = tariff;
      }
    }
  } catch {
    // Storage may be blocked, or the saved JSON may have been edited by hand.
  }
  return rates;
}

function options(entries, value, name) {
  const select = h('select', { name }, entries.map(([key, label]) => h('option', { value: key }, label)));
  select.value = value;
  return select;
}

function numberInput(name, value = '', { min = 0, step = 'any', placeholder } = {}) {
  return h('input', { name, type: 'number', value: String(value), min, step, placeholder, inputmode: step === 1 ? 'numeric' : 'decimal' });
}

function field(label, control, help) {
  control.id = 'ship-sim-' + control.name;
  const hintId = control.id + '-hint';
  if (help) control.setAttribute('aria-describedby', hintId);
  return h('div', { class: 'field' }, h('label', { for: control.id }, label), control,
    help ? h('div', { class: 'help', id: hintId }, help) : null);
}

function rateEditor(readCurrent, apply) {
  const region = options(Object.entries(REGIONS).map(([id, r]) => [id, r.label]), 'china', 'rate_region');
  const cards = h('div', { class: 'ship-sim-rate-grid' });
  const form = h('form', { class: 'stack' });
  let readRegion;
  function draw() {
    const table = readCurrent()[region.value];
    const fields = {};
    cards.replaceChildren(...Object.entries(MODES).map(([mode, service]) => {
      const tariff = table[mode];
      if (mode === 'sea') {
        const perCbm = numberInput('sea_rate', tariff.perCbm, { step: 0.01, min: 0 });
        const origin = numberInput('sea_origin', tariff.origin, { step: 0.01, min: 0 });
        const destination = numberInput('sea_destination', tariff.destination, { step: 0.01, min: 0 });
        for (const control of [perCbm, origin, destination]) control.required = true;
        fields.sea = () => ({ perCbm: perCbm.valueAsNumber, origin: origin.valueAsNumber, destination: destination.valueAsNumber });
        return h('fieldset', { class: 'ship-sim-rate' }, h('legend', null, service.label),
          field('อัตราต่อ ลบ.ม. หรือ ตัน (บาท)', perCbm),
          field('ค่าต้นทางต่อเที่ยว (บาท)', origin), field('ค่าปลายทางต่อเที่ยว (บาท)', destination));
      }
      const rates = tariff.rates.map((value, i) => numberInput(mode + '_rate_' + i, value, { step: 0.01, min: 0 }));
      const minimum = numberInput(mode + '_minimum', tariff.minimum, { step: 0.01, min: 0 });
      for (const control of [...rates, minimum]) control.required = true;
      fields[mode] = () => ({ rates: rates.map((control) => control.valueAsNumber), minimum: minimum.valueAsNumber });
      return h('fieldset', { class: 'ship-sim-rate' }, h('legend', null, service.label),
        rates.map((control, i) => field(i === 0 ? 'ต่ำกว่า ' + service.breaks[1] + ' กก. (บาท/กก.)'
          : 'ตั้งแต่ ' + service.breaks[i] + ' กก. (บาท/กก.)', control)),
        field('ค่าระวางขั้นต่ำ (บาท)', minimum));
    }));
    readRegion = () => Object.fromEntries(Object.entries(fields).map(([mode, read]) => [mode, read()]));
  }
  region.addEventListener('change', draw);
  form.addEventListener('submit', (event) => {
    event.preventDefault();
    const edited = readRegion();
    if (!Object.entries(edited).every(([mode, tariff]) => validTariff(tariff, mode))) {
      toast('กรอกอัตราและค่าบริการเป็นตัวเลขตั้งแต่ 0 ขึ้นไป', 'err');
      return;
    }
    try {
      const next = readRates();
      next[region.value] = edited;
      localStorage.setItem(ratesKey(), JSON.stringify(next));
      apply(next);
      toast('บันทึกอัตรา' + REGIONS[region.value].label + ' สำหรับบัญชีนี้แล้ว');
    } catch {
      toast('บันทึกอัตราไม่ได้ เบราว์เซอร์ไม่อนุญาตให้จัดเก็บข้อมูล', 'err');
    }
  });
  const reset = async () => {
    const yes = await confirmBox('คืนอัตราเริ่มต้นทุกภูมิภาคของบัญชีนี้บนเครื่องนี้หรือไม่', { okText: 'คืนค่าเริ่มต้น' });
    if (!yes) return;
    try {
      localStorage.setItem(ratesKey(), '{}');   // an own empty set, so the old shared rates do not come back
      apply(structuredClone(DEFAULT_RATES));
      draw();
      toast('คืนอัตราเริ่มต้นทุกภูมิภาคแล้ว');
    } catch {
      toast('คืนค่าไม่ได้ เบราว์เซอร์ไม่อนุญาตให้จัดเก็บข้อมูล', 'err');
    }
  };
  form.append(field('ภูมิภาคที่ต้องการปรับ', region), cards, h('div', { class: 'ship-sim-actions' },
    h('button', { class: 'btn primary', type: 'submit' }, 'บันทึกอัตราของภูมิภาคนี้'),
    h('button', { class: 'btn', type: 'button', onclick: reset }, 'คืนอัตราเริ่มต้นทั้งหมด')));
  draw();
  return h('details', { class: 'card ship-sim-rate-panel' },
    h('summary', null, 'ปรับอัตราค่าขนส่ง'),
    h('p', { class: 'muted' }, 'อัตราบันทึกเฉพาะบัญชีนี้ในเบราว์เซอร์นี้ เลือกภูมิภาคแล้วบันทึกก่อนเปลี่ยนภูมิภาค'), form);
}

const baht = (value) => fmt.money(value) + ' บาท';
const modeEntries = Object.entries(MODES).map(([mode, details]) => [mode, details.label]);

function pricingNote(result, input) {
  const { mode, pricing } = result;
  if (mode === 'sea') {
    return 'ปริมาตร ' + (input.cartons ? fmt.num(result.cbm, 3) + ' ลบ.ม.' : 'ไม่ระบุ') +
      ' · น้ำหนัก ' + fmt.num(result.tonnes, 3) + ' ตัน · คิดค่าระวาง ' + fmt.num(result.chargeable, 3) +
      ' หน่วย (ขั้นต่ำ 1) × ' + baht(pricing.rate) + ' ต่อ ลบ.ม. หรือ ตัน';
  }
  const basis = input.cartons
    ? 'น้ำหนักตามขนาด ' + fmt.num(result.volumetric, 2) + ' กก. (หาร ' + fmt.num(MODES[mode].divisor, 0) + ')'
    : 'ใช้เฉพาะน้ำหนักรวม';
  const band = pricing.tier ? 'ขั้น ' + pricing.tier + ' กก. ขึ้นไป' : 'ขั้นแรก';
  const minimum = pricing.minimumApplied ? ' · ใช้ขั้นต่ำ ' + baht(result.minimum) : '';
  return basis + ' · น้ำหนักคิดค่าขนส่ง ' + fmt.num(result.chargeable, 2) + ' กก. · คิดราคา ' +
    fmt.num(pricing.billed, 2) + ' กก. × ' + baht(pricing.rate) + ' ต่อ กก. (' + band + ')' + minimum;
}

function breakdown(result, input) {
  const { term } = input, sea = result.mode === 'sea';
  const quoteLabel = term === 'CIF' || term === 'DDP' ? 'ยอดใบเสนอราคา ' + term : 'มูลค่าสินค้า';
  const insuranceLabel = term === 'CIF' || term === 'DDP' ? 'ค่าประกันที่ผู้ซื้อจ่ายเพิ่ม'
    : 'ค่าประกัน (' + fmt.num(input.insuranceRate, 2) + '%)';
  return [
    [quoteLabel, baht(result.quote)],
    ['ค่าระวางที่ผู้ซื้อจ่าย', baht(result.linehaul)],
    ...(sea ? [['ค่าต้นทางที่ผู้ซื้อจ่าย', baht(result.origin)], ['ค่าปลายทางที่ผู้ซื้อจ่าย', baht(result.destination)]] : []),
    [insuranceLabel, baht(result.insurance)],
    ['ฐานภาษี (CIF)', result.cif === null ? 'แยกยอดจากราคา DDP ไม่ได้' : baht(result.cif)],
    ['อากรขาเข้า' + (term === 'DDP' ? '' : ' (' + fmt.num(input.dutyRate, 2) + '%)'), baht(result.duty)],
    ['VAT นำเข้า (7%) ที่จ่ายเพิ่ม', baht(result.vat)],
    ['ค่าดำเนินพิธีการ / ค่าบริการ', baht(result.clearance)],
    ['ค่าจัดส่งในไทย', baht(result.local)],
  ];
}

function assumptions(result, input) {
  const notes = [];
  if (!input.cartons) notes.push('ไม่ระบุขนาดกล่อง ค่าขนส่งอาจสูงขึ้นหากคิดตามปริมาตร');
  if (input.term === 'FOB' || input.term === 'CIF') notes.push(MARITIME_NOTE);
  if (input.term === 'DDP') notes.push('ยอดก่อนและหลัง VAT ที่ต้องจ่ายเพิ่มเท่ากัน เพราะแยก VAT ที่รวมในราคา DDP ไม่ได้');
  if (result.mode === 'sea' && ['EXW', 'FOB'].includes(input.term)) {
    notes.push('ราคาทางเรือแบบ EXW/FOB ใช้ค่าต้นทางและค่าปลายทางที่ผู้ซื้อจ่ายเป็นส่วนหนึ่งของค่าขนส่งเพื่อประมาณฐาน CIF');
  }
  return notes;
}

function comparison(results, selected, choose) {
  return h('section', { class: 'card ship-sim-compare' }, h('h3', null, 'เปรียบเทียบวิธีขนส่ง'),
    h('div', { class: 'ship-sim-compare-grid' }, results.map((result) => {
      const active = result.mode === selected;
      return cardPeek(h('article', { class: 'ship-sim-choice' + (active ? ' active' : '') },
        h('h4', null, MODES[result.mode].label), h('p', { class: 'muted' }, 'ประมาณ ' + result.days + ' วัน'),
        h('dl', null,
          h('dt', null, 'ค่าขนส่งอ้างอิงเต็ม'), h('dd', null, baht(result.referenceFreight)),
          h('dt', null, 'ค่าขนส่งที่ผู้ซื้อจ่าย'), h('dd', null, baht(result.freight)),
          h('dt', null, 'ต้นทุนไม่รวม VAT ที่จ่ายเพิ่ม'), h('dd', null, baht(result.beforeVat)),
          h('dt', null, 'ต้นทุนรวม VAT ที่จ่ายเพิ่ม'), h('dd', null, h('strong', null, baht(result.total))),
          h('dt', null, 'ต่อหน่วย (รวม VAT ที่จ่ายเพิ่ม)'), h('dd', null, baht(result.unit))),
        h('button', { class: 'btn' + (active ? ' primary' : ''), type: 'button', disabled: active,
          onclick: () => choose(result.mode), 'aria-label': 'เลือก ' + MODES[result.mode].label }, active ? 'กำลังดู' : 'ดูรายละเอียด')),()=>({
          title:MODES[result.mode].label,value:baht(result.total),detail:'ต้นทุนประมาณการรวม VAT ที่จ่ายเพิ่ม',
          facts:[['ระยะเวลา',result.days+' วัน'],['ค่าขนส่งที่ผู้ซื้อจ่าย',baht(result.freight)],['ต่อหน่วย',baht(result.unit)]],
          onAll:()=>choose(result.mode),actionLabel:'ดูประมาณการ'
        }));
    })));
}

function estimateCard(result, input) {
  const metrics = [
    ['รวม VAT ที่จ่ายเพิ่ม', baht(result.total)],
    ['ไม่รวม VAT ที่จ่ายเพิ่ม', baht(result.beforeVat)],
    ['ต่อหน่วย (รวม / ไม่รวม VAT ที่จ่ายเพิ่ม)', fmt.money(result.unit) + ' / ' + baht(result.unitBeforeVat)],
    ['สัดส่วนค่าขนส่งที่ผู้ซื้อจ่าย', fmt.num(result.share, 1) + '% ของต้นทุนรวม VAT'],
  ];
  return h('section', { class: 'card ship-sim-estimate', 'aria-label': 'รายละเอียดต้นทุน' },
    h('h3', { tabindex: -1 }, 'ประมาณการ · ' + MODES[result.mode].label),
    h('p', { class: 'ship-sim-context muted' },
      REGIONS[input.region].label + ' · ' + input.term + ' · ' + fmt.num(input.quantity, 0) + ' หน่วย · น้ำหนักรวม ' +
      fmt.num(input.gross, 2) + ' กก. · ประมาณ ' + result.days + ' วัน'),
    h('p', { class: 'muted ship-sim-basis' },
      fmt.money(input.value) + ' ' + input.currency + ' × ' + input.exchangeRate + ' บาท',
      input.cartons ? ' · กล่อง ' + [input.length, input.width, input.height].join(' × ') + ' ซม. × ' + input.cartons : ''),
    h('p', { class: 'muted ship-sim-basis' }, pricingNote(result, input),
      h('br'), 'ค่าขนส่งอ้างอิงเต็ม ' + baht(result.referenceFreight)),
    h('dl', { class: 'ship-sim-metrics' }, metrics.map(([label, value]) =>
      cardPeek(h('div', null, h('dt', null, label), h('dd', null, value)),()=>({title:label,value,detail:MODES[result.mode].label,rows:breakdown(result,input)})))),
    h('table', { class: 'ship-sim-breakdown', 'aria-label': 'รายการประมาณการเป็นเงินบาท' },
      h('thead', null, h('tr', null, h('th', { scope: 'col' }, 'รายการ'), h('th', { scope: 'col' }, 'ประมาณการ (บาท)'))),
      h('tbody', null, breakdown(result, input).map(([label, value]) =>
        h('tr', null, h('th', { scope: 'row' }, label), h('td', null, value))))),
    result.exempt === null ? null : h('div', { class: 'ship-sim-low' },
      h('h4', null, 'เปรียบเทียบพัสดุด่วนมูลค่าไม่เกิน 1,500 บาท'),
      h('p', null, LOW_VALUE_NOTE),
      h('dl', null,
        h('dt', null, 'ตามเกณฑ์ทั่วไป (รวมภาษี)'), h('dd', null, baht(result.total)),
        h('dt', null, 'สมมติยกเว้นทั้งอากรและ VAT'), h('dd', null, baht(result.exempt)),
        h('dt', null, 'ต่อหน่วยเมื่อสมมติยกเว้น'), h('dd', null, baht(result.exemptUnit)))),
    h('p', { class: 'muted ship-sim-notes' }, VAT_NOTE,
      assumptions(result, input).map((note) => [h('br'), note])));
}

function plainSummary(result, input, choices) {
  const dimensions = input.cartons
    ? [input.length, input.width, input.height].join(' × ') + ' ซม. × ' + input.cartons + ' กล่อง'
    : 'ไม่ระบุขนาดกล่อง';
  return [
    TITLE + ' — ' + DISCLAIMER,
    MODES[result.mode].label + ' / ' + REGIONS[input.region].label + ' / ' + input.term + ' / ประมาณ ' + result.days + ' วัน',
    fmt.money(input.value) + ' ' + input.currency + ' × ' + input.exchangeRate + ' บาท · ' + input.quantity + ' หน่วย · ' +
      fmt.num(input.gross, 2) + ' กก. · ' + dimensions,
    pricingNote(result, input), 'ค่าขนส่งอ้างอิงเต็ม ' + baht(result.referenceFreight),
    ...breakdown(result, input).map(([label, value]) => label + ' ' + value),
    'ต้นทุนรวม VAT ที่จ่ายเพิ่ม ' + baht(result.total) + ' / ต่อหน่วย ' + baht(result.unit),
    'ต้นทุนไม่รวม VAT ที่จ่ายเพิ่ม ' + baht(result.beforeVat) + ' / ต่อหน่วย ' + baht(result.unitBeforeVat),
    'สัดส่วนค่าขนส่งที่ผู้ซื้อจ่าย ' + fmt.num(result.share, 1) + '% ของต้นทุนรวม VAT',
    ...(result.exempt === null ? [] : [LOW_VALUE_NOTE,
      'สมมติยกเว้นทั้งอากรและ VAT ' + baht(result.exempt) + ' / ต่อหน่วย ' + baht(result.exemptUnit)]),
    '', 'เปรียบเทียบต้นทุนรวม VAT ที่จ่ายเพิ่ม',
    ...choices.map((other) => MODES[other.mode].label + ' ' + baht(other.total) + ' / ประมาณ ' + other.days + ' วัน'),
    VAT_NOTE, ...assumptions(result, input),
  ].join('\n');
}

function readShipment(controls, defaultClearance) {
  const number = (key) => controls[key].valueAsNumber;
  const value = number('value'), quantity = number('quantity'), gross = number('gross');
  const { currency, region, term } = Object.fromEntries(['currency', 'region', 'term'].map((key) => [key, controls[key].value]));
  const exchangeRate = currency === 'THB' ? 1 : number('exchange');
  if (!validRate(value) || !Number.isSafeInteger(quantity) || quantity <= 0 ||
    !validRate(gross) || gross <= 0 || !validRate(exchangeRate) || exchangeRate <= 0) {
    return { error: 'กรอกมูลค่า อัตราแลกเปลี่ยนที่มากกว่า 0 จำนวนหน่วยเต็ม และน้ำหนักรวมที่มากกว่า 0' };
  }
  const length = number('length'), width = number('width'), height = number('height');
  const hasDimensions = ['length', 'width', 'height', 'cartons'].some((key) =>
    controls[key].value !== '' || controls[key].validity.badInput);
  const cartons = hasDimensions ? (controls.cartons.value === '' ? 1 : number('cartons')) : 0;
  if (hasDimensions && (![length, width, height].every((n) => validRate(n) && n > 0) ||
    !Number.isSafeInteger(cartons) || cartons <= 0)) {
    return { error: 'กรอกขนาดกล่องให้ครบทั้ง 3 ด้านและให้แต่ละด้านมากกว่า 0 จำนวนกล่องต้องเป็นจำนวนเต็มบวก' };
  }
  const ddp = term === 'DDP';
  const dutyRate = ddp ? 0 : number('duty');
  const insuranceRate = ddp || term === 'CIF' ? 0 : number('insurance');
  const clearance = ddp || defaultClearance ? null : number('clearance');
  const local = ddp ? 0 : number('local');
  if (![dutyRate, insuranceRate].every(validRate) ||
    (clearance !== null && !validRate(clearance)) || !validRate(local)) {
    return { error: 'กรอกอัตราอากร ประกัน และค่าบริการเป็นตัวเลขตั้งแต่ 0 ขึ้นไป' };
  }
  return {
    value, currency, exchangeRate, quantity, gross, region, term, dutyRate, insuranceRate, clearance, local, cartons,
    length: hasDimensions ? length : 0, width: hasDimensions ? width : 0, height: hasDimensions ? height : 0,
  };
}

export function mountPurchaseSimulator(el) {
  let sheet = document.querySelector('link[data-erp-ship-sim]');
  if (!sheet) {
    sheet = h('link', { rel: 'stylesheet', href: new URL('./purchase-sim.css', import.meta.url).href, 'data-erp-ship-sim': true });
    document.head.append(sheet);
  }
  const root = h('div', { class: 'ship-sim' });
  el.append(root);
  // Show the page only once its stylesheet is in: the unstyled first paint made the whole form jump.
  if (!sheet.sheet) {
    root.style.visibility = 'hidden';
    const show = () => { root.style.visibility = ''; };
    sheet.addEventListener('load', show, { once: true });
    sheet.addEventListener('error', show, { once: true });
    setTimeout(show, 2000);
  }
  pageHeader(root, { title: TITLE, subtitle: DISCLAIMER });

  let rateTable = readRates();
  let defaultClearance = true;
  let currentSummary = '';
  const controls = {
    value: numberInput('goods_value', '', { placeholder: 'เช่น 1000' }),
    currency: options(Object.keys(FX_DEFAULTS).map((code) => [code, code]), 'USD', 'currency'),
    exchange: numberInput('exchange_rate', FX_DEFAULTS.USD),
    quantity: numberInput('quantity', 1, { min: 1, step: 1 }),
    gross: numberInput('gross_weight', '', { placeholder: 'เช่น 12.5' }),
    region: options(Object.entries(REGIONS).map(([id, r]) => [id, r.label]), 'china', 'origin_region'),
    mode: options(modeEntries, 'courier', 'shipping_mode'),
    term: options(Object.keys(TERMS).map((code) => [code, code]), 'EXW', 'incoterm'),
    length: numberInput('carton_length'),
    width: numberInput('carton_width'),
    height: numberInput('carton_height'),
    cartons: numberInput('cartons', '', { min: 1, step: 1, placeholder: '1' }),
    duty: numberInput('duty_rate', 10),
    insurance: numberInput('insurance_rate', 0.5),
    clearance: numberInput('clearance', MODES.courier.clearance),
    local: numberInput('local_delivery', 0),
  };
  const termNote = h('p', { class: 'ship-sim-term muted' });
  const useDefault = h('button', { class: 'btn small', type: 'button', onclick: () => {
    defaultClearance = true;
    draw();
  } }, 'ใช้ค่าบริการเริ่มต้นตามวิธีขนส่ง');
  const form = h('form', { class: 'card ship-sim-form', onsubmit: (event) => event.preventDefault() },
    h('h3', null, 'ข้อมูลที่ใช้ประมาณการ'),
    h('div', { class: 'ship-sim-fields' },
      field('มูลค่ารวมตามใบเสนอราคา', controls.value), field('สกุลเงิน', controls.currency),
      field('อัตราแลกเปลี่ยน (บาทต่อ 1 หน่วยเงิน)', controls.exchange, 'ค่าเริ่มต้นเป็นตัวอย่าง แก้ไขได้ ไม่มีการดึงอัตราปัจจุบัน'),
      field('จำนวนสินค้า (หน่วย)', controls.quantity), field('น้ำหนักรวมทั้งบรรจุภัณฑ์ (กก.)', controls.gross),
      field('ภูมิภาคต้นทาง', controls.region), field('วิธีขนส่ง', controls.mode),
      field('เงื่อนไขส่งมอบ (Incoterm)', controls.term)),
    termNote,
    h('fieldset', { class: 'ship-sim-cartons' }, h('legend', null, 'ขนาดกล่อง (ถ้ามี)'),
      h('div', { class: 'ship-sim-fields' },
        field('ยาว (ซม.)', controls.length), field('กว้าง (ซม.)', controls.width),
        field('สูง (ซม.)', controls.height), field('จำนวนกล่องขนาดเดียวกัน', controls.cartons))),
    h('div', { class: 'ship-sim-fields' },
      field('อากรขาเข้า (%)', controls.duty, '10% เป็นตัวอย่าง ปรับตามพิกัดสินค้าและสิทธิ์ที่ใช้'),
      field('ค่าประกัน (%)', controls.insurance, 'คิดจากมูลค่าสินค้ารวมค่าขนส่ง'),
      field('ค่าดำเนินพิธีการ / ค่าบริการ (บาท)', controls.clearance, 'ถ้าปรับเอง จะใช้ค่าเดียวกันในทุกวิธีที่เทียบ'),
      field('ค่าจัดส่งในไทย (บาท)', controls.local)),
    useDefault);
  const resultHost = h('div', { class: 'ship-sim-result' });
  const compareHost = h('div', { class: 'ship-sim-comparisons' });
  const copyFallback = h('textarea', { class: 'input', 'aria-label': 'ข้อความสรุปสำหรับคัดลอก', rows: 8, readOnly: true, hidden: true });
  const copy = h('button', { class: 'btn', type: 'button', disabled: true, onclick: async () => {
    const text = currentSummary;
    try {
      await navigator.clipboard.writeText(text);
      toast('คัดลอกสรุปแล้ว');
    } catch {
      if (text !== currentSummary) return;
      copyFallback.hidden = false;
      copyFallback.value = text;
      copyFallback.focus();
      copyFallback.select();
    }
  } }, 'คัดลอกสรุป');
  const print = h('button', { class: 'btn', type: 'button', disabled: true, onclick: () => window.print() }, 'พิมพ์สรุป');
  root.append(h('div', { class: 'ship-sim-workspace' }, form, resultHost),
    compareHost, h('div', { class: 'ship-sim-actions ship-sim-output-actions' }, copy, print), copyFallback);

  function draw() {
    const { mode, term, currency } = controls;
    const ddp = term.value === 'DDP';
    termNote.textContent = TERMS[term.value];
    controls.exchange.disabled = currency.value === 'THB';
    for (const key of ['duty', 'clearance', 'local']) controls[key].disabled = ddp;
    controls.insurance.disabled = ddp || term.value === 'CIF';
    if (defaultClearance) controls.clearance.value = MODES[mode.value].clearance;
    useDefault.hidden = defaultClearance || ddp;
    copyFallback.hidden = true;
    const input = readShipment(controls, defaultClearance);
    const results = input.error ? [] : modeEntries.map(([id]) => estimateImport(input, id, rateTable));
    const selected = results.find((result) => result.mode === mode.value);
    if (!selected || results.some((result) => !validRate(result.total))) {
      resultHost.replaceChildren(h('section', { class: 'card ship-sim-empty' }, h('h3', null, 'ผลประมาณการ'),
        h('p', { class: 'muted' }, input.error || 'ยอดสูงเกินกว่าที่ระบบประมาณการได้')));
      compareHost.replaceChildren();
      currentSummary = '';
      copy.disabled = print.disabled = true;
      return;
    }
    resultHost.replaceChildren(estimateCard(selected, input));
    compareHost.replaceChildren(comparison(results, mode.value, (id) => {
      mode.value = id;
      draw();
      resultHost.querySelector('h3').focus();
    }));
    currentSummary = plainSummary(selected, input, results);
    copy.disabled = print.disabled = false;
  }

  form.addEventListener('input', (event) => {
    if (event.target === controls.currency) controls.exchange.value = FX_DEFAULTS[controls.currency.value];
    if (event.target === controls.clearance) defaultClearance = false;
    draw();
  });
  if (can('delete')) root.append(rateEditor(() => rateTable, (rates) => {
    rateTable = rates;
    draw();
  }));
  draw();
}
