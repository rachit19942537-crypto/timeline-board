import { h } from '../core.js';

document.head.append(h('link', { rel: 'stylesheet', href: new URL('./module-layout.css', import.meta.url).href }));

export function heading(title, purpose, ...actions) {
  return h('header', { class: 'page-head' },
    h('div', { class: 'titles' }, h('h2', null, title), h('p', { class: 'subtitle' }, purpose)),
    actions.some(Boolean) ? h('div', { class: 'actions' }, ...actions) : null);
}

export function manageLink(route, label) {
  return h('a', { class: 'module-manage', href: '#/' + route }, label, h('span', { 'aria-hidden': 'true' }, ' →'));
}
