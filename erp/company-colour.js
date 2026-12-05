import { h } from './core.js';

const defaults = { SEI: '#1f4e9a', BDS: '#0f766e', SH: '#b45309', SWE: '#7c3aed' };
const white = [255, 255, 255], black = [0, 0, 0], night = [17, 24, 39];
const rgb = hex => hex.slice(1).match(/../g).map(part => parseInt(part, 16));
const hex = values => '#' + values.map(value => value.toString(16).padStart(2, '0')).join('');
const mix = (from, to, fraction) => from.map((value, i) => Math.round(value + (to[i] - value) * fraction));
const luminance = values => values
  .map(value => value / 255)
  .map(value => value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4)
  .reduce((sum, value, i) => sum + value * [0.2126, 0.7152, 0.0722][i], 0);
const contrast = (a, b) => {
  const x = luminance(a), y = luminance(b);
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
};

const readableInk = (colour, tint, toward) => {
  for (let i = 0; i < 10; i++) {
    const ink = mix(colour, toward, i / 10);
    if (contrast(ink, tint) >= 4.5) return hex(ink);
  }
  return hex(toward);
};

export function companyColours(company) {
  const saved = String(company?.color ?? '').trim().toLowerCase();
  const colour = /^#[0-9a-f]{6}$/.test(saved) ? saved
    : /^#[0-9a-f]{3}$/.test(saved) ? '#' + [...saved.slice(1)].map(digit => digit + digit).join('')
    : Object.hasOwn(defaults, company?.code) ? defaults[company.code] : '#64748b';
  const base = rgb(colour);
  const light = mix(white, base, 0.13), dark = mix(night, base, 0.30);
  return {
    colour,
    text: contrast(base, white) >= contrast(base, black) ? '#ffffff' : '#000000',
    light: { tint: hex(light), ink: readableInk(base, light, black) },
    dark: { tint: hex(dark), ink: readableInk(base, dark, white) },
  };
}

export function colourCompanyElement(element, company) {
  const { colour, light, dark } = companyColours(company);
  element.dataset.companyColour = company?.code || '';
  for (const [name, value] of Object.entries({
    colour, 'light-tint': light.tint, 'light-ink': light.ink, 'dark-tint': dark.tint, 'dark-ink': dark.ink,
  })) element.style.setProperty('--company-' + name, value);
  return element;
}

export const companyDot = () => h('i', { class: 'company-dot', 'aria-hidden': 'true' });

export function companyChip(company, empty = '—') {
  if (!company?.code) return empty;
  return colourCompanyElement(h('span', { class: 'company-chip' }, companyDot(), company.code), company);
}

export function colourCompanyRow(row, companies = []) {
  const colours = [...new Set(companies.filter(company => company?.code).map(company => companyColours(company).colour))];
  if (!colours.length) return row;
  row.classList.add('company-row');
  row.style.setProperty('--company-colour', colours[0]);
  const stripes = colours.map((colour, i) => `${colour} ${100 * i / colours.length}% ${100 * (i + 1) / colours.length}%`);
  row.style.setProperty('--company-stripe', 'linear-gradient(' + (colours.length === 1 ? colours.concat(colours).join(', ') : stripes.join(', ')) + ')');
  if (colours.length > 1) row.classList.add('company-row-multi');
  return row;
}

export function companySelect(companies, { label, key = 'id', onChange } = {}) {
  const select = h('select', { class: 'input company-select', 'aria-label': label });
  const paint = () => {
    const company = companies.find(row => String(row[key]) === select.value);
    if (company) colourCompanyElement(select, company);
    else delete select.dataset.companyColour;
  };
  function refresh(next) {
    const saved = select.value;
    companies = next;
    select.replaceChildren(h('option', { value: '' }, 'ทุกบริษัท'), ...companies.map(company =>
      colourCompanyElement(h('option', { value: company[key] }, '● ' + company.code), company)));
    select.value = [...select.options].some(option => option.value === saved) ? saved : '';
    paint();
  }
  select.addEventListener('change', event => { paint(); onChange?.(event); });
  refresh(companies);
  return { select, refresh };
}
