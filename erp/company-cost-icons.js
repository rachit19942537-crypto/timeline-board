// Which picture and which colour a cost group and a cost category wear on the company-cost screens.
// Pure: no DOM. The screen turns ICON_PATHS[name] into an <svg class="icon"> exactly as icon() in core.js does
// (24 × 24 box, line icons, no fill). Chosen by code, so the database needs no icon column; a group or a
// category an administrator adds later gets the neutral picture. Colour never carries the meaning alone:
// every place that shows the tile shows the name beside it.

export const ICON_PATHS = {
  // groups
  people: '<circle cx="9" cy="8" r="3.5"/><path d="M2.5 20a6.5 6.5 0 0 1 13 0"/><path d="M16 4.8a3.5 3.5 0 0 1 0 6.4M17.5 14a6.5 6.5 0 0 1 4 6"/>',
  ledger: '<rect x="2.5" y="6" width="19" height="12" rx="2"/><circle cx="12" cy="12" r="2.6"/><path d="M6 10v4M18 10v4"/>',
  route: '<circle cx="6" cy="18" r="2.5"/><circle cx="18" cy="6" r="2.5"/><path d="M8.5 18H15a3.5 3.5 0 0 0 0-7H9a3.5 3.5 0 0 1 0-7h6.5"/>',
  monitor: '<rect x="3" y="4.5" width="18" height="12" rx="2"/><path d="M8.5 20.5h7M12 16.5v4"/>',
  'hand-heart': '<path d="M15.5 10s-3.4-2.1-3.4-4.5a1.9 1.9 0 0 1 3.4-1.200 1.9 1.9 0 0 1 3.4 1.200c0 2.400-3.400 4.500-3.400 4.500z"/><path d="M2.500 13.500h3l4.200 2h3.800a1.500 1.500 0 0 1 0 3h-4"/><path d="M2.500 19.500h2.500l5 1.500 10-4.200a1.600 1.600 0 0 0-1.500-2.800l-4.300 1.600"/>',
  // categories
  wallet: '<path d="M3.5 7.500A2.500 2.500 0 0 1 6 5h11.500v3"/><path d="M3.500 7.500V17A2.500 2.500 0 0 0 6 19.500h14.500V8H6a2.500 2.500 0 0 1-2.500-.5z"/><path d="M16.200 13.750h.6"/>',
  cap: '<path d="M2.500 9.500 12 5l9.500 4.500L12 14z"/><path d="M6.500 11.800V16c1.500 1.500 3.400 2.200 5.500 2.200s4-.7 5.500-2.200v-4.200"/><path d="M21.500 9.500v5"/>',
  percent: '<path d="M6 3.500h12v17l-2-1.500-2 1.500-2-1.500-2 1.500-2-1.500-2 1.500z"/><path d="m9.500 14 5-5.500"/><circle cx="9.700" cy="9" r="1"/><circle cx="14.300" cy="13.500" r="1"/>',
  book: '<path d="M5 4.500A1.500 1.500 0 0 1 6.500 3H19v15H6.500A1.500 1.500 0 0 0 5 19.500z"/><path d="M5 19.500A1.500 1.500 0 0 0 6.500 21H19v-3"/><path d="M9 7.500h6M9 11h6"/>',
  coins: '<ellipse cx="9" cy="7" rx="5.500" ry="2.500"/><path d="M3.500 7v4c0 1.400 2.500 2.500 5.500 2.500M3.500 11v4c0 1.400 2.500 2.500 5.500 2.500"/><ellipse cx="15.500" cy="14" rx="5" ry="2.300"/><path d="M10.500 14v3.500c0 1.300 2.200 2.300 5 2.300s5-1 5-2.300V14"/>',
  truck: '<path d="M2.500 6.500h11v10h-11zM13.500 10h4l3 3v3.500h-7"/><circle cx="6.500" cy="17.500" r="1.800"/><circle cx="17" cy="17.500" r="1.800"/>',
  ship: '<path d="M3 15.500h18l-2.200 4.500H5.200z"/><path d="M6 15.500V10.500h12v5M9 10.500V6.500h6v4M12 6.500v-3"/>',
  plane: '<path d="M17.800 19.200 16 11l3.500-3.500C21 6 21.500 4 21 3c-1-.5-3 0-4.500 1.500L13 8 4.800 6.200c-.5-.1-.9.1-1.100.5l-.3.5c-.2.500-.1 1 .3 1.300L9 12l-2 3H4l-1 1 3 2 2 3 1-1v-3l3-2 3.500 5.300c.3.400.8.500 1.300.3l.5-.2c.4-.3.6-.7.5-1.200z"/>',
  bolt: '<path d="M13 2.500 5 13.500h6l-1 8 8-11h-6z"/>',
  chip: '<rect x="6.500" y="6.500" width="11" height="11" rx="2"/><path d="M10 10h4v4h-4zM9.500 3v3.500M14.500 3v3.500M9.500 17.500V21M14.500 17.500V21M3 9.500h3.500M3 14.500h3.500M17.500 9.500H21M17.500 14.500H21"/>',
  repeat: '<path d="M17 3.500 20.500 7 17 10.500"/><path d="M3.500 11V9.500A2.500 2.500 0 0 1 6 7h14.500"/><path d="M7 20.500 3.500 17 7 13.500"/><path d="M20.500 13v1.500A2.500 2.500 0 0 1 18 17H3.500"/>',
  heart: '<path d="M12 20.500s-7.500-4.600-7.500-10A4.300 4.300 0 0 1 12 7.600a4.300 4.300 0 0 1 7.500 2.900c0 5.400-7.500 10-7.500 10z"/>',
  // anything an administrator adds later
  tag: '<path d="M3.500 12V4.500H11l9.500 9.500-7.500 7.500z"/><circle cx="7.800" cy="8.800" r="1.300"/>',
};

const GROUP = {
  people: { icon: 'people', tone: 'violet' },
  finance: { icon: 'ledger', tone: 'green' },
  travel: { icon: 'route', tone: 'orange' },
  office: { icon: 'monitor', tone: 'sky' },
  social: { icon: 'hand-heart', tone: 'pink' },
};
const CATEGORY = {
  salary: 'wallet',
  training: 'cap',
  tax: 'percent',
  accounting: 'book',
  'petty-cash': 'coins',
  transport: 'truck',
  shipping: 'ship',
  flights: 'plane',
  utilities: 'bolt',
  ai: 'chip',
  subscriptions: 'repeat',
  donations: 'heart',
};

export const DEFAULT_ICON = 'tag';
export const DEFAULT_TONE = 'slate';
/** The tones a group tile can wear; each is a pair of tokens in company-costs.css (.cc-tone-<name>). */
export const TONES = ['violet', 'green', 'orange', 'sky', 'pink', 'slate'];

/** Icon name of a cost group (code as in erp_cost_groups.code). */
export const groupIcon = (code) => GROUP[code]?.icon || DEFAULT_ICON;
/** Tone name of a cost group; an unknown group is slate. */
export const groupTone = (code) => GROUP[code]?.tone || DEFAULT_TONE;
/** Icon name of a cost category (code as in erp_cost_categories.code). */
export const categoryIcon = (code) => CATEGORY[code] || DEFAULT_ICON;
