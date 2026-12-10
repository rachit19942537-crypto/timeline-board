import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';

// Exercise the actual control without loading the browser-only Supabase client.
const source = readFileSync(new URL('./status-menu.js', import.meta.url), 'utf8')
  .replace(/^import .*?;$/m, '').replaceAll('export function ', 'function ');

test('one menu, keyboard navigation, cancellation and saving only the selected change', async () => {
  let document;
  class Element extends EventTarget {
    constructor(attrs = {}) { super(); this.attrs = attrs; this.children = []; this.style = {}; }
    append(child) { this.children.push(child); child.parent = this; }
    remove() { this.parent.children = this.parent.children.filter(n => n !== this); this.parent = null; }
    get isConnected() { return Boolean(this.parent); }
    getBoundingClientRect() { return { left: 0, top: 20, bottom: 50 }; }
    getAttribute(name) { return this.attrs[name]; }
    setAttribute(name, value) { this.attrs[name] = value; }
    focus() { document.activeElement = this; }
    closest() { return null; }
  }
  document = new EventTarget();
  document.body = new Element();
  const calls = [], errors = [];
  const sandbox = vm.createContext({ document, window: Object.assign(new EventTarget(), {innerWidth:360, innerHeight:800}),
    h: (_,attrs) => new Element(attrs), icon: () => null, dbError: e => e.message, toast: e => errors.push(e) });
  const menu = vm.runInContext(source + '\nactiveMenu', sandbox);
  const btn = menu({active:true}, ['เปิด','ปิด'], async active => calls.push(active));
  const other = menu({active:true}, ['เปิด','ปิด'], async () => { throw Error('บันทึกไม่สำเร็จ'); });
  const host = new Element();
  host.append(btn); host.append(other);
  const click = el => el.dispatchEvent(new Event('click'));
  const key = name => document.dispatchEvent(Object.assign(new Event('keydown'), {key:name}));
  click(btn); click(other);
  assert.equal(document.body.children.length, 1);
  assert.equal(btn.getAttribute('aria-expanded'), 'false');
  key('Escape');
  assert.equal(document.activeElement, other);
  click(btn);
  assert.equal(document.activeElement.getAttribute('aria-checked'), 'true');
  click(document.activeElement);
  assert.deepEqual(calls, []);
  click(btn); key('ArrowDown'); click(document.activeElement);
  assert.deepEqual(calls, [false]);
  click(other); key('End'); click(document.activeElement);
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(errors, ['บันทึกไม่สำเร็จ']);
  assert.equal(other.disabled, false);
  assert.equal(document.body.children.length, 0);
});
