import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { CHART_PALETTE, CHART_PALETTE_DARK, chartColour, colourFor, coloursFor, seriesColour, stageColour } from './chart-palette.js';

const hex = (value) => /^#[0-9a-f]{6}$/.test(value);

test('twelve distinct colours, then a new step so neighbours never repeat', () => {
  assert.equal(CHART_PALETTE.length, 12);
  assert.equal(CHART_PALETTE_DARK.length, 12);
  assert.equal(new Set(CHART_PALETTE).size, 12);
  assert.equal(new Set(CHART_PALETTE_DARK).size, 12);
  for (const colour of [...CHART_PALETTE, ...CHART_PALETTE_DARK]) assert.ok(hex(colour));
  for (let i = 0; i < 24; i++) {
    assert.notEqual(chartColour(i, 'light'), chartColour(i + 1, 'light'));
    assert.notEqual(chartColour(i, 'dark'), chartColour(i + 1, 'dark'));
  }
  assert.equal(chartColour(0, 'light'), CHART_PALETTE[0]);
  assert.notEqual(chartColour(12, 'light'), chartColour(0, 'light'));
});

test('the same name keeps one colour, and two different neighbours do not share it', () => {
  assert.equal(colourFor('ลูกค้า ก', 'light'), colourFor('ลูกค้า ก', 'light'));
  assert.equal(colourFor('  ลูกค้า ก  ', 'light'), colourFor('ลูกค้า ก', 'light'));
  assert.notEqual(colourFor('ลูกค้า ก', 'light'), colourFor('ลูกค้า ก', 'dark'));
  const keys = ['เอ', 'บี', 'ซี', 'ดี', 'อี', 'เอ'];
  const paints = coloursFor(keys, 'light');
  for (let i = 1; i < paints.length; i++) {
    if (keys[i] !== keys[i - 1]) assert.notEqual(paints[i], paints[i - 1]);
  }
  assert.equal(paints[0], paints[5]);
  const clash = coloursFor(['same-slot', 'same-slot'], 'light');
  assert.equal(clash[0], clash[1]);
});

test('profit stays green and a project stage keeps its meaning colour', () => {
  assert.equal(seriesColour('กำไรสุทธิ', 'light'), '#15803d');
  assert.equal(seriesColour('กำไรสุทธิ', 'dark'), '#6ee7a8');
  assert.equal(seriesColour('กำไรขั้นต้น', 'light'), '#15803d');
  assert.equal(stageColour('paid', 'light'), '#15803d');
  assert.equal(stageColour('cancelled', 'light'), '#b91c1c');
  assert.equal(stageColour('pending', 'light'), '#b45309');
});

test('the stylesheet and the cost sheet use the same first colours', () => {
  const css = fs.readFileSync(new URL('./charts.css', import.meta.url), 'utf8');
  const cost = fs.readFileSync(new URL('../cost.html', import.meta.url), 'utf8');
  const price = fs.readFileSync(new URL('../price-breakdown.html', import.meta.url), 'utf8');
  for (const colour of CHART_PALETTE) {
    assert.ok(css.includes(colour), colour);
    assert.ok(cost.includes(colour), colour);
    assert.ok(price.includes(colour), colour);
  }
  for (const colour of CHART_PALETTE_DARK) assert.ok(css.includes(colour), colour);
  assert.ok(price.includes('erpChartColourFor'));
  assert.ok(cost.includes('function costInk'));
});
