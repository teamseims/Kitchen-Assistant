import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as M from '../js/model.js';

function menu() {
  return M.mkMenu({
    title: 'Test',
    serveAt: '2026-12-24T18:30',
    dishes: [
      { name: 'A', ingredients: [{ name: 'a1' }, { name: 'a2' }, { name: 'a3' }], steps: [{ text: 's1', offset: -60, duration: 30 }, { text: 's2', offset: -30, duration: 30 }] },
      { name: 'B', ingredients: [{ name: 'b1' }], steps: [{ text: 't1', offset: -90, duration: 10 }] },
    ],
  });
}

test('a dish is finished when all steps are done and all ingredients used', () => {
  const m = menu();
  const [a, b] = m.dishes;
  b.steps[0].done = true;
  M.syncCompletion(m, 1000);
  assert.equal(b.completedAt, 0, 'ingredient not used yet');
  M.setUsed(b.ingredients[0], true, 1000);
  M.syncCompletion(m, 1000);
  assert.equal(b.completedAt, 1000);
  assert.deepEqual(M.dishOrder(m).map((d) => d.name), ['A', 'B']);
  a.steps.forEach((s) => (s.done = true));
  a.ingredients.forEach((i) => M.setUsed(i, true, 2000));
  M.syncCompletion(m, 2000);
  assert.deepEqual(M.dishOrder(m).map((d) => d.name), ['B', 'A'], 'last finished goes last');
  a.steps[0].done = false;
  M.syncCompletion(m, 3000);
  assert.equal(a.completedAt, 0, 'reopened');
  assert.deepEqual(M.dishOrder(m).map((d) => d.name), ['A', 'B']);
});

test('bought does not count toward finishing', () => {
  const m = menu();
  const b = m.dishes[1];
  b.ingredients[0].bought = true;
  b.steps[0].done = true;
  M.syncCompletion(m);
  assert.equal(b.completedAt, 0);
});

test('used ingredients sink to the bottom of their dish in the order used', () => {
  const m = menu();
  const a = m.dishes[0];
  M.setUsed(a.ingredients[1], true, 10);
  M.setUsed(a.ingredients[0], true, 20);
  assert.deepEqual(M.ingredientOrder(a).map((i) => i.name), ['a3', 'a2', 'a1']);
});

test('steps sort by time and get a status from the clock', () => {
  const m = menu();
  const all = M.allSteps(m).map((x) => x.step.text);
  assert.deepEqual(all, ['t1', 's1', 's2']);
  const serve = M.serveDate(m).getTime();
  const s1 = m.dishes[0].steps[0];
  assert.equal(M.stepStatus(m, s1, serve - 61 * 60000), 'future');
  assert.equal(M.stepStatus(m, s1, serve - 50 * 60000), 'now');
  assert.equal(M.stepStatus(m, s1, serve - 20 * 60000), 'late');
  s1.done = true;
  assert.equal(M.stepStatus(m, s1, serve), 'done');
});

test('moving the serving time moves every step', () => {
  const m = menu();
  const before = M.stepStartMs(m, m.dishes[0].steps[0]);
  M.shiftServe(m, 30);
  assert.equal(m.serveAt, '2026-12-24T19:00');
  assert.equal(M.stepStartMs(m, m.dishes[0].steps[0]) - before, 30 * 60000);
});

test('import adds dishes, or replaces the menu and the example', () => {
  const state = M.normalizeState({ menu: menu() });
  const parsed = { kind: 'menu', title: 'Ny', serveAt: '2026-12-25T12:00', dishes: [{ name: 'C', ingredients: [], steps: [{ text: 'x', offset: -10, duration: 10 }] }], warnings: [] };
  M.applyImport(state, parsed, 'add', -30);
  assert.deepEqual(state.menu.dishes.map((d) => d.name), ['A', 'B', 'C']);
  assert.equal(state.menu.dishes[2].steps[0].offset, -40);
  assert.equal(state.menu.serveAt, '2026-12-24T18:30', 'adding keeps the serving time');
  M.applyImport(state, parsed, 'replace');
  assert.deepEqual(state.menu.dishes.map((d) => d.name), ['C']);
  assert.equal(state.menu.serveAt, '2026-12-25T12:00');
  assert.equal(state.menu.title, 'Ny');

  const ex = M.sampleState(new Date(2026, 11, 21, 12, 0));
  assert.equal(ex.menu.example, true);
  M.applyImport(ex, parsed, 'add');
  assert.deepEqual(ex.menu.dishes.map((d) => d.name), ['C'], 'the example menu is replaced');
  assert.equal(ex.menu.example, false);
});

test('sample menu is for Christmas Eve at 18:30 and loads cleanly', () => {
  const s = M.sampleState(new Date(2026, 11, 21, 12, 0));
  assert.equal(s.menu.serveAt, '2026-12-24T18:30');
  assert.equal(s.menu.dishes.length, 5);
  const first = M.allSteps(s.menu)[0];
  assert.equal(new Date(M.stepStartMs(s.menu, first.step)).getDate(), 23);
});

test('normalizeState survives junk', () => {
  const s = M.normalizeState({ menu: { dishes: [{ steps: [{ offset: 'x', duration: null }] }] }, alarms: [{ endsAt: 0 }, { label: 'ok', endsAt: 5 }], settings: { speech: false } });
  assert.equal(s.menu.dishes[0].steps[0].offset, 0);
  assert.equal(s.menu.dishes[0].steps[0].duration, 0);
  assert.equal(s.alarms.length, 1);
  assert.equal(s.settings.speech, false);
  assert.equal(s.settings.stepChime, true);
});

test('shopping list lists what is not bought', () => {
  const m = menu();
  m.dishes[0].ingredients[0].bought = true;
  const list = M.shoppingList(m);
  assert.match(list, /^A:\n- a2\n- a3\n\nB:\n- b1$/);
});
