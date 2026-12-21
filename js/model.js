// App state: the menu (dishes with ingredients and steps), alarms and settings.
// Step times are stored as minutes relative to the serving time, so moving the
// serving time moves the whole plan.

import { uid, parseLocal, toLocalStr } from './util.js';
import { sampleMenu } from './sample.js';

export const STORAGE_KEY = 'koekkenassistent.v1';
export const PALETTE = ['#c0392b', '#2563eb', '#d97706', '#7c3aed', '#0f8a5f', '#db2777', '#0e7490', '#65a30d', '#9a3412', '#475569'];

const str = (v) => (v == null ? '' : String(v).trim());
const num = (v) => (Number.isFinite(+v) ? +v : 0);

export function defaultServeAt(now = new Date()) {
  const d = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 18, 30);
  if (d <= now) d.setDate(d.getDate() + 1);
  return toLocalStr(d);
}

export const defaultSettings = () => ({ stepChime: true, speech: true, wakeLock: true, appKey: '' });

export function mkIngredient(i) {
  return {
    id: i.id || uid('i'),
    qty: str(i.qty),
    unit: str(i.unit),
    name: str(i.name) || '?',
    note: str(i.note),
    used: !!i.used,
    bought: !!i.bought,
    usedAt: num(i.usedAt),
  };
}

export function mkStep(s) {
  const dur = s.duration == null || s.duration === '' ? 0 : Math.max(0, Math.round(num(s.duration)));
  return {
    id: s.id || uid('s'),
    text: str(s.text),
    offset: Math.round(num(s.offset)),
    duration: dur,
    est: !!s.est,
    done: !!s.done,
  };
}

export function mkDish(d, colorIndex = 0) {
  return {
    id: d.id || uid('d'),
    name: str(d.name) || 'Ret',
    note: str(d.note),
    color: /^#[0-9a-f]{6}$/i.test(d.color || '') ? d.color : PALETTE[colorIndex % PALETTE.length],
    ingredients: (Array.isArray(d.ingredients) ? d.ingredients : []).map(mkIngredient),
    steps: (Array.isArray(d.steps) ? d.steps : []).map(mkStep),
    completedAt: num(d.completedAt),
  };
}

export function mkMenu(m = {}) {
  return {
    title: str(m.title) || 'Min menu',
    serveAt: parseLocal(m.serveAt) ? toLocalStr(parseLocal(m.serveAt)) : defaultServeAt(),
    example: !!m.example,
    dishes: (Array.isArray(m.dishes) ? m.dishes : []).map((d, i) => mkDish(d, i)),
  };
}

export function mkAlarm(a) {
  return {
    id: a.id || uid('a'),
    label: str(a.label) || 'Alarm',
    endsAt: num(a.endsAt),
    total: Math.max(0, num(a.total)),
    stepId: a.stepId || '',
  };
}

export function normalizeState(s) {
  s = s && typeof s === 'object' ? s : {};
  return {
    v: 1,
    menu: mkMenu(s.menu),
    alarms: (Array.isArray(s.alarms) ? s.alarms : []).map(mkAlarm).filter((a) => a.endsAt > 0),
    announced: Array.isArray(s.announced) ? s.announced.filter((k) => typeof k === 'string').slice(-300) : [],
    settings: { ...defaultSettings(), ...(s.settings && typeof s.settings === 'object' ? s.settings : {}) },
  };
}

export function sampleState(now = new Date()) {
  const st = normalizeState({});
  st.menu = mkMenu(sampleMenu(now));
  syncCompletion(st.menu);
  return st;
}

export function load() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) return normalizeState(JSON.parse(raw));
  } catch {
    /* storage missing or corrupt: start fresh */
  }
  return null;
}

export function save(state) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    return true;
  } catch {
    return false;
  }
}

// ---------- derived values ----------

export const serveDate = (menu) => parseLocal(menu.serveAt) || new Date();
export const stepStartMs = (menu, step) => serveDate(menu).getTime() + step.offset * 60000;

export function isComplete(d) {
  if (!d.steps.length && !d.ingredients.length) return false;
  return d.steps.every((s) => s.done) && d.ingredients.every((i) => i.used);
}

export function progress(d) {
  return {
    stepsDone: d.steps.filter((s) => s.done).length,
    steps: d.steps.length,
    used: d.ingredients.filter((i) => i.used).length,
    ings: d.ingredients.length,
    bought: d.ingredients.filter((i) => i.bought).length,
  };
}

// Stamp completedAt when a dish becomes complete, clear it when it is reopened.
export function syncCompletion(menu, now = Date.now()) {
  for (const d of menu.dishes) {
    const c = isComplete(d);
    if (c && !d.completedAt) d.completedAt = now;
    if (!c && d.completedAt) d.completedAt = 0;
  }
}

// Unfinished dishes in menu order, then finished ones in the order they were finished.
export function dishOrder(menu) {
  const open = menu.dishes.filter((d) => !d.completedAt);
  const done = menu.dishes.filter((d) => d.completedAt).sort((a, b) => a.completedAt - b.completedAt);
  return [...open, ...done];
}

// Unused ingredients first, used ones sink to the bottom in the order they were used.
export function ingredientOrder(d) {
  const open = d.ingredients.filter((i) => !i.used);
  const used = d.ingredients.filter((i) => i.used).sort((a, b) => (a.usedAt || 0) - (b.usedAt || 0));
  return [...open, ...used];
}

export function stepOrder(steps) {
  return steps
    .map((s, i) => [s, i])
    .sort((a, b) => a[0].offset - b[0].offset || a[1] - b[1])
    .map((x) => x[0]);
}

export function allSteps(menu) {
  const list = [];
  menu.dishes.forEach((d, di) => d.steps.forEach((s, si) => list.push({ step: s, dish: d, k: di * 10000 + si })));
  return list.sort((a, b) => a.step.offset - b.step.offset || a.k - b.k);
}

// done | future | now | late
export function stepStatus(menu, step, now) {
  if (step.done) return 'done';
  const start = stepStartMs(menu, step);
  if (now < start) return 'future';
  const end = start + Math.max(1, step.duration) * 60000;
  return now < end ? 'now' : 'late';
}

export const findDish = (menu, id) => menu.dishes.find((d) => d.id === id) || null;

export function findStep(menu, id) {
  for (const d of menu.dishes) {
    const s = d.steps.find((x) => x.id === id);
    if (s) return { dish: d, step: s };
  }
  return null;
}

export function findIngredient(menu, id) {
  for (const d of menu.dishes) {
    const i = d.ingredients.find((x) => x.id === id);
    if (i) return { dish: d, ing: i };
  }
  return null;
}

// ---------- changes ----------

export function setUsed(ing, used, now = Date.now()) {
  ing.used = used;
  ing.usedAt = used ? now : 0;
}

export function shiftServe(menu, minutes) {
  menu.serveAt = toLocalStr(new Date(serveDate(menu).getTime() + minutes * 60000));
}

export function shiftDish(dish, minutes) {
  dish.steps.forEach((s) => (s.offset += minutes));
}

export function resetProgress(menu, alsoBought) {
  for (const d of menu.dishes) {
    d.completedAt = 0;
    d.steps.forEach((s) => (s.done = false));
    d.ingredients.forEach((i) => {
      i.used = false;
      i.usedAt = 0;
      if (alsoBought) i.bought = false;
    });
  }
}

// parsed = result of parse.parseImport / parseImportObject. mode: 'add' | 'replace'
export function applyImport(state, parsed, mode, shiftMinutes = 0) {
  if (parsed.kind === 'backup') {
    state.menu = mkMenu(parsed.menu);
    state.announced = [];
    syncCompletion(state.menu);
    return state.menu.dishes;
  }
  const replace = mode === 'replace' || state.menu.example;
  const base = replace ? 0 : state.menu.dishes.length;
  const dishes = parsed.dishes.map((d, i) => {
    const dish = mkDish(d, base + i);
    if (shiftMinutes) shiftDish(dish, shiftMinutes);
    return dish;
  });
  if (replace) {
    state.menu = mkMenu({ title: parsed.title || 'Min menu', serveAt: parsed.serveAt || state.menu.serveAt });
    state.menu.dishes = dishes;
    state.announced = [];
  } else {
    if (!state.menu.dishes.length && parsed.serveAt) state.menu.serveAt = parsed.serveAt;
    state.menu.dishes.push(...dishes);
  }
  state.menu.example = false;
  syncCompletion(state.menu);
  return dishes;
}

export function shoppingList(menu) {
  const lines = [];
  for (const d of menu.dishes) {
    const items = d.ingredients.filter((i) => !i.bought);
    if (!items.length) continue;
    lines.push(`${d.name}:`);
    for (const i of items) lines.push(`- ${[i.qty, i.unit, i.name].filter(Boolean).join(' ')}${i.note ? ` (${i.note})` : ''}`);
    lines.push('');
  }
  return lines.join('\n').trim();
}
