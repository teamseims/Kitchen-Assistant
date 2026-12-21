// Turns recipes into dish drafts for the app.
// Sources: the app's own JSON format (made by Claude), schema.org/Recipe data from
// recipe websites, and plain recipe text. Pure functions, no DOM, so Node can test them.
//
// A draft dish: { name, note, ingredients: [{qty, unit, name, note}],
//                 steps: [{text, offset, duration, est}] }
// offset = minutes relative to the serving time (negative = before), duration = minutes,
// est = true when the duration is a guess.

import { parseLocal } from './util.js';

const FRAC = { '½': 0.5, '¼': 0.25, '¾': 0.75, '⅓': 1 / 3, '⅔': 2 / 3, '⅛': 0.125 };

// ---------- text cleanup ----------

const NAMED = {
  amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', ndash: '–', mdash: '—', hellip: '…',
  aelig: 'æ', AElig: 'Æ', oslash: 'ø', Oslash: 'Ø', aring: 'å', Aring: 'Å', deg: '°',
  frac12: '½', frac14: '¼', frac34: '¾', eacute: 'é', rsquo: '’', lsquo: '‘', rdquo: '”', ldquo: '“', times: '×',
};

export function decodeEntities(s) {
  return String(s).replace(/&(#x[0-9a-f]+|#\d+|[a-z]+[0-9]*);/gi, (m, e) => {
    if (e[0] === '#') {
      const n = e[1].toLowerCase() === 'x' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      return Number.isFinite(n) && n > 0 && n <= 0x10ffff ? String.fromCodePoint(n) : m;
    }
    return NAMED[e] ?? NAMED[e.toLowerCase()] ?? m;
  });
}

export function cleanText(s) {
  return decodeEntities(
    String(s ?? '')
      .replace(/<br\s*\/?>/gi, '\n')
      .replace(/<\/(p|li|div|h\d)>/gi, '\n')
      .replace(/<[^>]+>/g, ' '),
  )
    .replace(/[ \t\u00a0]+/g, ' ')
    .replace(/ *\n */g, '\n')
    .trim();
}

const pick = (o, ...keys) => {
  if (!o || typeof o !== 'object') return undefined;
  for (const k of keys) if (o[k] != null && o[k] !== '') return o[k];
  return undefined;
};
const arr = (v) => (v == null ? [] : Array.isArray(v) ? v : [v]);

// ---------- durations ----------

function numVal(str) {
  if (str == null) return 0;
  let s = String(str).trim();
  let v = 0;
  const fm = /[½¼¾⅓⅔⅛]/.exec(s);
  if (fm) {
    v += FRAC[fm[0]];
    s = s.replace(fm[0], '').trim();
  }
  if (s) v += parseFloat(s.replace(',', '.')) || 0;
  return v;
}

const N = String.raw`(\d+(?:[.,]\d+)?\s*[½¼¾]?|[½¼¾])`;
const RANGE = String.raw`${N}(?:\s*(?:-|–|til|à)\s*${N})?`;
const END = String.raw`(?![a-zæøå])`;
const H_RE = new RegExp(RANGE + String.raw`\s*(?:timer|time|tim\.|t\.|t|hours?|hrs?|h)` + END, 'g');
const M_RE = new RegExp(RANGE + String.raw`\s*(?:minutter|minut|min\.?|minutes?|mins?)` + END, 'g');
const S_RE = new RegExp(RANGE + String.raw`\s*(?:sekunder|sek\.?|seconds?|secs?)` + END, 'g');

// Minutes mentioned in a step text ("steg i 1 time og 15 min" -> 75). null if none.
export function estimateDuration(text) {
  let s = ' ' + String(text || '').toLowerCase() + ' ';
  let total = 0;
  let found = false;
  const take = (re, fn) => {
    s = s.replace(re, (...m) => {
      const v = fn(m);
      if (v > 0) {
        total += v;
        found = true;
      }
      return ' ';
    });
  };
  take(/halvanden\s+time/g, () => 90);
  take(/(?:en|et)\s+halv(?:t)?\s+time/g, () => 30);
  take(/(\d+|tre|to)\s+kvarter/g, (m) => (m[1] === 'tre' ? 3 : m[1] === 'to' ? 2 : +m[1]) * 15);
  take(/(?:et\s+)?kvarter/g, () => 15);
  take(/(?:et\s+par|to)\s+timer/g, () => 120);
  take(/(?:et\s+par|nogle|få)\s+minutter/g, () => 3);
  take(/natten\s+over|over\s+natten/g, () => 480);
  take(/(?:en|én)\s+time(?![a-zæøå])/g, () => 60);
  take(H_RE, (m) => numVal(m[2] ?? m[1]) * 60);
  take(M_RE, (m) => numVal(m[2] ?? m[1]));
  take(S_RE, (m) => numVal(m[2] ?? m[1]) / 60);
  return found ? Math.max(1, Math.min(4320, Math.round(total))) : null;
}

// ISO 8601 duration ("PT1H30M") -> minutes
export function parseIsoDuration(v) {
  const s = String(v ?? '').trim();
  const m = /^P(?:\d+Y)?(?:\d+M)?(?:\d+W)?(?:(\d+(?:\.\d+)?)D)?(?:T(?:(\d+(?:\.\d+)?)H)?(?:(\d+(?:\.\d+)?)M)?(?:(\d+(?:\.\d+)?)S)?)?$/i.exec(s);
  if (!m) return null;
  const min = (+(m[1] || 0)) * 1440 + (+(m[2] || 0)) * 60 + (+(m[3] || 0)) + (+(m[4] || 0)) / 60;
  return min > 0 ? Math.round(min) : null;
}

export function parseDurationSpec(v) {
  if (v == null || v === '') return null;
  if (typeof v === 'number') return v > 0 ? Math.round(v) : 0;
  const s = String(v).trim();
  if (/^\d+(?:[.,]\d+)?$/.test(s)) return Math.round(parseFloat(s.replace(',', '.')));
  const hm = /^(\d+):(\d{2})$/.exec(s);
  if (hm) return +hm[1] * 60 + +hm[2];
  const iso = parseIsoDuration(s);
  if (iso != null) return iso;
  return estimateDuration(s);
}

// ---------- ingredient lines ----------

const UNITS = {
  g: 'g', gr: 'g', gram: 'g', kg: 'kg', kilo: 'kg', kilogram: 'kg', mg: 'mg',
  l: 'l', liter: 'l', dl: 'dl', deciliter: 'dl', cl: 'cl', centiliter: 'cl', ml: 'ml', milliliter: 'ml',
  spsk: 'spsk', spiseske: 'spsk', spiseskefuld: 'spsk', spiseskeer: 'spsk',
  tsk: 'tsk', teske: 'tsk', teskefuld: 'tsk', teskeer: 'tsk',
  stk: 'stk', styk: 'stk', fed: 'fed', bundt: 'bundt', bdt: 'bundt',
  dåse: 'dåse', dåser: 'dåser', ds: 'dåse', pakke: 'pakke', pakker: 'pakker', pk: 'pakke',
  pose: 'pose', poser: 'poser', glas: 'glas', flaske: 'flaske', flasker: 'flasker', bakke: 'bakke', bakker: 'bakker',
  skive: 'skive', skiver: 'skiver', kvist: 'kvist', kviste: 'kviste', stilk: 'stilk', stilke: 'stilke',
  knivspids: 'knivspids', knsp: 'knivspids', nip: 'nip', håndfuld: 'håndfuld', håndfulde: 'håndfulde',
  stang: 'stang', stænger: 'stænger', plade: 'plade', plader: 'plader', blad: 'blad', blade: 'blade',
  terning: 'terning', terninger: 'terninger', hoved: 'hoved', hoveder: 'hoveder', cm: 'cm',
  cup: 'cup', cups: 'cups', tbsp: 'tbsp', tsp: 'tsp', oz: 'oz', lb: 'lb', lbs: 'lb',
};

const QN = String.raw`(?:\d+\s+\d+\s*\/\s*\d+|\d+\s*\/\s*\d+|\d+(?:[.,]\d+)?\s*[½¼¾⅓⅔⅛]?|[½¼¾⅓⅔⅛])`;
const QTY_RE = new RegExp(String.raw`^(?:ca\.?\s*|cirka\s*|omkring\s*)?${QN}(?:\s*(?:-|–|til)\s*${QN})?(?=\s|[a-zæøå]|$)`, 'i');
const WORD_QTY = { halvanden: '1½', 'en halv': '½', 'et halvt': '½', 'et par': '2', en: '1', et: '1', 'én': '1', 'ét': '1', to: '2', tre: '3', fire: '4', fem: '5', seks: '6', syv: '7', otte: '8', ni: '9', ti: '10', tolv: '12' };
const WORD_QTY_RE = /^(halvanden|en halv|et halvt|et par|en|et|én|ét|to|tre|fire|fem|seks|syv|otte|ni|ti|tolv)\s+(?=\S)/i;
export const QTY_START = new RegExp(String.raw`^(?:ca\.?\s*)?${QN}`, 'i');

const FRAC_STR = { '1/2': '½', '1/4': '¼', '3/4': '¾', '1/3': '⅓', '2/3': '⅔', '1/8': '⅛' };

function normalizeQty(q) {
  return q
    .replace(/cirka|omkring/i, 'ca.')
    .replace(/ca\.?\s*/i, 'ca. ')
    .replace(/(\d+)\s+(\d+)\s*\/\s*(\d+)/, (_, w, a, b) => w + (FRAC_STR[`${a}/${b}`] || ` ${a}/${b}`))
    .replace(/(\d+)\s*\/\s*(\d+)/g, (_, a, b) => FRAC_STR[`${a}/${b}`] || `${a}/${b}`)
    .replace(/\s*(?:-|–|til)\s*/g, '-')
    .replace(/(\d)\.(\d)/g, '$1,$2')
    .replace(/(\d)\s+([½¼¾⅓⅔⅛])/g, '$1$2')
    .replace(/\s+/g, ' ')
    .trim();
}

export function isGroupLabel(line) {
  const s = String(line || '').trim();
  return /:\s*$/.test(s) && s.length <= 48 && !QTY_START.test(s);
}

// "250 g smør, blødt" -> {qty:'250', unit:'g', name:'smør', note:'blødt'}
export function parseIngredientLine(line) {
  let s = String(line || '')
    .replace(/^\s*(?:[-*•–·]|\d{1,2}[.)])\s+/, '')
    .replace(/^\s*\[[ xX]?\]\s*/, '')
    .replace(/\*\*|__|`/g, '')
    .trim();
  const original = s;
  const notes = [];
  s = s
    .replace(/\(([^)]*)\)/g, (_, n) => {
      if (n.trim()) notes.push(n.trim());
      return ' ';
    })
    .replace(/\s+/g, ' ')
    .trim();
  let qty = '';
  let unit = '';
  const m = QTY_RE.exec(s);
  if (m) {
    qty = normalizeQty(m[0]);
    s = s.slice(m[0].length).trim();
  } else {
    const w = WORD_QTY_RE.exec(s);
    if (w) {
      qty = WORD_QTY[w[1].toLowerCase()];
      s = s.slice(w[0].length).trim();
    }
  }
  if (qty) {
    const um = /^([a-zæøå]+)\.?(?=\s|$)/i.exec(s);
    if (um && UNITS[um[1].toLowerCase()]) {
      unit = UNITS[um[1].toLowerCase()];
      s = s.slice(um[0].length).trim();
    }
    const c = s.indexOf(',');
    if (c > 0) {
      notes.unshift(s.slice(c + 1).trim());
      s = s.slice(0, c).trim();
    }
  }
  if (!s) {
    // the line was only an amount, e.g. "2 stk"; keep it readable
    s = original;
    qty = '';
    unit = '';
  }
  return { qty, unit, name: s, note: notes.filter(Boolean).join('; ') };
}

export function ingredientsFromLines(lines) {
  const out = [];
  let group = '';
  for (const raw of lines) {
    const line = cleanText(raw);
    if (!line) continue;
    if (isGroupLabel(line)) {
      group = line.replace(/:\s*$/, '').trim().toLowerCase();
      continue;
    }
    const ing = parseIngredientLine(line);
    if (group && !ing.note) ing.note = group;
    out.push(ing);
  }
  return out;
}

// ---------- scheduling ----------

// Give every step without an offset a start time. Steps without any times are planned
// backwards so the last one ends at `end` (serving time = 0).
export function fillOffsets(steps, end = 0) {
  const known = steps.map((s, i) => (s.offset != null ? i : -1)).filter((i) => i >= 0);
  if (!known.length) {
    let t = end;
    for (let i = steps.length - 1; i >= 0; i--) {
      t -= steps[i].duration || 0;
      steps[i].offset = t;
    }
    return steps;
  }
  const first = known[0];
  let t = steps[first].offset;
  for (let i = first - 1; i >= 0; i--) {
    t -= steps[i].duration || 0;
    steps[i].offset = t;
  }
  for (let i = first + 1; i < steps.length; i++) {
    if (steps[i].offset == null) {
      const p = steps[i - 1];
      steps[i].offset = p.offset + (p.duration || 0);
    }
  }
  return steps;
}

// Steps without a duration get a share of the recipe's total time, else 5 min.
// Waiting steps with no time in the recipe: a rough guess beats the 5-minute default.
const WAIT_GUESS = [
  [/(^|[^a-zæøå])(køl\S* (helt |godt |lidt )?(af|ned)|afkøl)/i, 60],
  [/(^|[^a-zæøå])(hæve|hæver|hævet|efterhæv)/i, 45],
  [/(^|[^a-zæøå])(hvile|hviler|trække|trækker)([^a-zæøå]|$)/i, 15],
];

export function fillDurations(steps, total) {
  if (!total) {
    for (const s of steps) {
      if (s.duration != null) continue;
      const guess = WAIT_GUESS.find(([re]) => re.test(s.text || ''));
      if (guess) {
        s.duration = guess[1];
        s.est = true;
      }
    }
  }
  const unknown = steps.filter((s) => s.duration == null);
  if (!unknown.length) return steps;
  const known = steps.reduce((a, s) => a + (s.duration || 0), 0);
  let per = 5;
  if (total && total > known) per = Math.min(60, Math.max(2, Math.round((total - known) / unknown.length)));
  unknown.forEach((s) => {
    s.duration = per;
    s.est = true;
  });
  return steps;
}

// ---------- schema.org Recipe ----------

const typeOf = (x) => arr(x && x['@type']).map(String).join(' ');

export function findRecipes(node, out = [], depth = 0) {
  if (!node || depth > 10) return out;
  if (Array.isArray(node)) {
    node.forEach((n) => findRecipes(n, out, depth + 1));
    return out;
  }
  if (typeof node === 'object') {
    if (/(^|\s|\/)Recipe(\s|$)/i.test(typeOf(node))) {
      out.push(node);
      return out;
    }
    for (const k of ['@graph', 'mainEntity', 'mainEntityOfPage', 'itemListElement', 'item', 'hasPart']) {
      if (node[k] && typeof node[k] === 'object') findRecipes(node[k], out, depth + 1);
    }
  }
  return out;
}

function splitStepText(s) {
  let parts = String(s)
    .split(/\n+/)
    .map((t) => t.trim())
    .filter(Boolean);
  if (parts.length === 1) {
    const inline = parts[0].split(/\s(?=\d{1,2}[.)]\s+[A-ZÆØÅ])/);
    if (inline.length > 1) parts = inline;
  }
  return parts.map((t) => t.replace(/^\s*(?:trin\s*)?\d{1,2}[.):]\s*/i, '').trim()).filter((t) => t.length > 1);
}

function flattenInstructions(x, out, prefix, usePrefix) {
  if (x == null) return out;
  if (typeof x === 'string') {
    splitStepText(cleanText(x)).forEach((t) => out.push(usePrefix && prefix ? `${prefix}: ${t}` : t));
    return out;
  }
  if (Array.isArray(x)) {
    x.forEach((y) => flattenInstructions(y, out, prefix, usePrefix));
    return out;
  }
  if (typeof x === 'object') {
    if (/HowToSection/i.test(typeOf(x)) || (x.itemListElement && !x.text)) {
      flattenInstructions(x.itemListElement, out, cleanText(x.name || '') || prefix, usePrefix);
      return out;
    }
    const t = x.text || x.name || x.description;
    if (t) flattenInstructions(String(t), out, prefix, usePrefix);
  }
  return out;
}

// "Risalamande - Opskrift på den bedste ris a la mande" -> "Risalamande": web pages often add
// a search-engine tagline to the recipe name.
export function shortName(name) {
  const parts = String(name || '').split(/\s+[-–—|·]\s+/);
  while (parts.length > 1 && /opskrift|recipe/i.test(parts[parts.length - 1])) parts.pop();
  return parts.join(' - ').trim();
}

export function recipeFromSchema(r) {
  const name = shortName(cleanText(r.name || r.headline || '')) || 'Opskrift';
  const ingredients = ingredientsFromLines(arr(r.recipeIngredient || r.ingredients).map(String));
  const ins = r.recipeInstructions;
  const sections = arr(ins).filter((x) => x && /HowToSection/i.test(typeOf(x))).length;
  const texts = flattenInstructions(ins, [], '', sections > 1);
  const steps = texts.map((t) => {
    const d = estimateDuration(t);
    return { text: t, offset: null, duration: d, est: d == null };
  });
  const total =
    parseIsoDuration(r.totalTime) ||
    (parseIsoDuration(r.prepTime) || 0) + (parseIsoDuration(r.cookTime) || 0) ||
    null;
  fillDurations(steps, total);
  fillOffsets(steps, 0);
  const y = cleanText(arr(r.recipeYield)[0] ?? '');
  return { name, note: y ? `Portioner: ${y}` : '', ingredients, steps };
}

// ---------- the app's JSON format ----------

function relMinutes(v) {
  if (typeof v === 'number') return Math.round(v);
  const s = String(v).trim().replace('−', '-');
  const sign = s.startsWith('-') ? -1 : 1;
  const body = s.replace(/^[+-]/, '').trim();
  const hm = /^(\d+):(\d{2})$/.exec(body);
  if (hm) return sign * (+hm[1] * 60 + +hm[2]);
  if (/^\d+(?:[.,]\d+)?$/.test(body)) return sign * Math.round(parseFloat(body.replace(',', '.')));
  const d = estimateDuration(body);
  return d != null ? sign * d : null;
}

function startToOffset(start, day, planned) {
  if (typeof start === 'number') return Math.round(start);
  const s = String(start).trim();
  if (/^[+\-−]/.test(s)) return relMinutes(s);
  const full = parseLocal(s);
  if (full && /\d[T ]\d/.test(s)) return Math.round((full - planned) / 60000);
  const m = /^(?:kl\.?\s*)?(\d{1,2})[:.](\d{2})$/i.exec(s);
  if (m) {
    const d = new Date(planned.getFullYear(), planned.getMonth(), planned.getDate() + day, +m[1], +m[2]);
    return Math.round((d - planned) / 60000);
  }
  return null;
}

function stepOffset(x, planned) {
  const rel = pick(x, 'offset', 'forskydning', 'relativ', 'relative');
  if (rel != null) {
    const v = relMinutes(rel);
    if (v != null) return v;
  }
  const before = pick(x, 'minutterFørServering', 'minutterForServering', 'minutter_foer_servering', 'førServering', 'minutesBeforeServing');
  if (before != null) {
    const v = relMinutes(before);
    if (v != null) return -Math.abs(v);
  }
  const start = pick(x, 'start', 'starttid', 'kl', 'klokken', 'startTime', 'tidspunkt', 'tid', 'time');
  if (start == null) return null;
  const day = parseInt(pick(x, 'dag', 'day') ?? 0, 10) || 0;
  return startToOffset(start, day, planned);
}

function serveFrom(v, ctxServe) {
  if (v == null) return null;
  const s = String(v).trim();
  const full = parseLocal(s);
  if (full && /\d[T ]\d/.test(s)) return full;
  const m = /^(?:kl\.?\s*)?(\d{1,2})[:.](\d{2})$/i.exec(s);
  if (m && ctxServe) return new Date(ctxServe.getFullYear(), ctxServe.getMonth(), ctxServe.getDate(), +m[1], +m[2]);
  return null;
}

function ingredientFromAny(x) {
  if (typeof x === 'string') return parseIngredientLine(x);
  const name = cleanText(pick(x, 'navn', 'name', 'ingrediens', 'ingredient', 'vare', 'tekst', 'text') ?? '');
  let qty = pick(x, 'mængde', 'maengde', 'amount', 'qty', 'quantity', 'antal');
  qty = qty == null ? '' : String(qty).trim().replace(/(\d)\.(\d)/g, '$1,$2');
  const unit = String(pick(x, 'enhed', 'unit') ?? '').trim();
  const note = cleanText(pick(x, 'note', 'bemærkning', 'kommentar', 'comment', 'noter') ?? '');
  if (!qty && !unit && QTY_START.test(name)) {
    const p = parseIngredientLine(name);
    if (note) p.note = p.note ? `${p.note}; ${note}` : note;
    return p;
  }
  return { qty, unit, name: name || '?', note };
}

function dishFromAny(d, i, planned) {
  if (typeof d !== 'object' || !d) return null;
  if (/Recipe/i.test(typeOf(d)) && !pick(d, 'trin', 'steps', 'ingredienser')) return recipeFromSchema(d);
  const name = cleanText(pick(d, 'navn', 'name', 'titel', 'title', 'ret', 'element') ?? '') || `Ret ${i + 1}`;
  const ingRaw = arr(pick(d, 'ingredienser', 'ingredients', 'recipeIngredient', 'ingrediens'));
  const ingredients = [];
  let group = '';
  for (const x of ingRaw) {
    if (typeof x === 'string' && isGroupLabel(x)) {
      group = x.replace(/:\s*$/, '').trim().toLowerCase();
      continue;
    }
    const ing = ingredientFromAny(x);
    if (group && !ing.note) ing.note = group;
    if (ing.name) ingredients.push(ing);
  }
  const stepRaw = arr(pick(d, 'trin', 'steps', 'instructions', 'fremgangsmåde', 'recipeInstructions', 'instruktioner'));
  const steps = [];
  for (const x of stepRaw) {
    if (typeof x === 'string') {
      const text = cleanText(x);
      if (text) steps.push({ text, offset: null, duration: estimateDuration(text), est: false });
      continue;
    }
    if (!x || typeof x !== 'object') continue;
    const text = cleanText(pick(x, 'tekst', 'text', 'beskrivelse', 'description', 'handling', 'name', 'navn') ?? '');
    if (!text) continue;
    let duration = parseDurationSpec(pick(x, 'varighed', 'duration', 'minutter', 'minutes', 'varighedMin', 'durationMinutes'));
    if (duration == null) duration = estimateDuration(text);
    steps.push({ text, offset: stepOffset(x, planned), duration, est: false });
  }
  steps.forEach((s) => {
    if (s.duration == null) s.est = true;
  });
  fillDurations(steps, null);
  fillOffsets(steps, 0);
  const note = cleanText(pick(d, 'note', 'noter', 'bemærkning', 'portioner') ?? '');
  return { name, note, ingredients, steps };
}

// Find JSON in pasted text (inside a ``` block or between the first { and last }).
export function extractJson(text) {
  const t = String(text || '').trim().replace(/^\uFEFF/, '');
  const candidates = [];
  const fence = /```(?:json)?\s*([\s\S]*?)```/i.exec(t);
  if (fence) candidates.push(fence[1]);
  candidates.push(t);
  const i = t.search(/[[{]/);
  if (i >= 0) {
    const close = t[i] === '{' ? '}' : ']';
    const j = t.lastIndexOf(close);
    if (j > i) candidates.push(t.slice(i, j + 1));
  }
  for (const c of candidates) {
    try {
      const v = JSON.parse(c.replace(/[“”]/g, '"'));
      if (v && typeof v === 'object') return v;
    } catch {
      /* try the next candidate */
    }
  }
  return undefined;
}

// ctx.serveAt = the current menu's serving time ("YYYY-MM-DDTHH:MM").
// Returns { kind, title, serveAt, dishes, warnings } (+ menu for kind 'backup').
export function parseImportObject(obj, ctx = {}) {
  const ctxServe = parseLocal(ctx.serveAt) || new Date();
  if (obj && obj.menu && Array.isArray(obj.menu.dishes)) {
    return { kind: 'backup', menu: obj.menu, title: obj.menu.title || '', serveAt: obj.menu.serveAt || null, dishes: obj.menu.dishes, warnings: [] };
  }
  if (Array.isArray(obj)) obj = { retter: obj };
  let dishesRaw = pick(obj, 'retter', 'dishes', 'elementer', 'recipes', 'opskrifter', 'menu');
  if (!Array.isArray(dishesRaw)) dishesRaw = null;
  let title = pick(obj, 'menu', 'titel', 'title', 'menunavn');
  title = typeof title === 'string' ? cleanText(title) : '';
  const planned = serveFrom(pick(obj, 'servering', 'serveringstid', 'serve', 'serveAt', 'serving'), ctxServe);
  let dishes;
  if (!dishesRaw) {
    const recipes = findRecipes(obj);
    if (recipes.length) dishes = recipes.map(recipeFromSchema);
    else if (pick(obj, 'trin', 'steps', 'ingredienser', 'ingredients')) dishes = [dishFromAny(obj, 0, planned || ctxServe)];
    else dishes = [];
  } else {
    dishes = dishesRaw.map((d, i) => dishFromAny(d, i, planned || ctxServe)).filter(Boolean);
  }
  return {
    kind: 'menu',
    title,
    serveAt: planned ? toLocal(planned) : null,
    dishes,
    warnings: draftWarnings(dishes),
  };
}

const p2 = (n) => String(n).padStart(2, '0');
const toLocal = (d) => `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())}T${p2(d.getHours())}:${p2(d.getMinutes())}`;

function draftWarnings(dishes) {
  const w = [];
  if (!dishes.length) w.push('Fandt ingen retter.');
  for (const d of dishes) {
    if (!d.steps.length) w.push(`${d.name}: ingen trin fundet.`);
    if (!d.ingredients.length) w.push(`${d.name}: ingen ingredienser fundet.`);
    const est = d.steps.filter((s) => s.est).length;
    if (est) w.push(`${d.name}: varigheden er gættet for ${est} trin.`);
  }
  return w;
}

// ---------- plain text ----------

const ING_WORDS = '(?:ingredienser|ingrediens|ingredienserne|du skal bruge|det skal du bruge|indkøbsliste|ingredients)';
const STEP_WORDS = '(?:fremgangsmåde|sådan gør du|tilberedning|metode|instruktioner|vejledning|trin for trin|trin|instructions|method|directions|preparation)';
const ING_HEAD = new RegExp(`^${ING_WORDS}(?![a-zæøå])`, 'i');
const STEP_HEAD = new RegExp(`^${STEP_WORDS}(?![a-zæøå])`, 'i');
// The same words alone on a line count as a heading even without a colon.
const ING_LINE = new RegExp(`^${ING_WORDS}(?:\\s+(?:til|for)\\s+\\d+\\s*\\S*)?$`, 'i');
const STEP_LINE = new RegExp(`^${STEP_WORDS}$`, 'i');
const isIngHead = (x) => (x.headingish && ING_HEAD.test(x.label)) || (!x.bullet && ING_LINE.test(x.label));
const isStepHead = (x) => (x.headingish && STEP_HEAD.test(x.label)) || (!x.bullet && STEP_LINE.test(x.label));
const SKIP_HEAD = /^(tips?|noter?|bemærk|serveringsforslag|næringsindhold|nutrition|kilde|god fornøjelse)\b/i;
const DAY_HEAD = /^(dagen før|aftenen før|to dage før|2 dage før|selve dagen|på dagen|serveringsdagen?|samme dag|juleaften)\b/i;
const TIME_START = /^(?:kl\.?\s*)?(\d{1,2})[:.](\d{2})(?!\d)\s*(?:[-–:|]\s*)?/i;

function dayFromHead(label) {
  const s = label.toLowerCase();
  if (/^(to|2) dage før/.test(s)) return -2;
  if (/^(dagen|aftenen) før/.test(s)) return -1;
  return 0;
}

export function parseRecipeText(text, ctx = {}) {
  const planned = parseLocal(ctx.serveAt) || new Date();
  const lines = String(text || '').replace(/\r/g, '').split('\n');
  const dishes = [];
  let dish = null;
  let mode = null;
  let group = '';
  let day = 0;
  let title = '';
  let candidate = '';
  const newDish = (name) => {
    dish = { name: name || '', note: '', ingredients: [], steps: [] };
    dishes.push(dish);
    mode = null;
    group = '';
    candidate = '';
  };
  const ensure = () => {
    if (!dish) newDish(candidate);
    return dish;
  };

  const info = (raw) => {
    const isMdHead = /^\s*#{1,6}\s+/.test(raw);
    const isBoldLine = /^\s*(\*\*|__)[^*_]+(\*\*|__)\s*:?\s*$/.test(raw);
    const bullet = /^\s*(?:[-*•–·]|\d{1,2}[.)])\s+/.test(raw);
    const numbered = /^\s*\d{1,2}[.)]\s+/.test(raw);
    const line = raw
      .replace(/^\s*#{1,6}\s+/, '')
      .replace(/^\s*>\s?/, '')
      .replace(/^\s*(?:[-*•–·]|\d{1,2}[.)])\s+/, '')
      .replace(/^\s*\[[ xX]?\]\s*/, '')
      .replace(/\*\*|__|`/g, '')
      .trim();
    const colonEnd = /:\s*$/.test(line);
    const label = line.replace(/:\s*$/, '').trim();
    const short = label.length <= 48 && !/[.!?]$/.test(label);
    const headingish = isMdHead || isBoldLine || (colonEnd && short && !bullet);
    return { isMdHead, bullet, numbered, line, colonEnd, label, short, headingish };
  };
  const nextInfo = (i) => {
    for (let j = i + 1; j < lines.length; j++) if (lines[j].trim()) return info(lines[j]);
    return null;
  };

  for (let i = 0; i < lines.length; i++) {
    const raw = lines[i];
    if (!raw.trim()) continue;
    const cur = info(raw);
    const { isMdHead, bullet, numbered, line, colonEnd, label, short, headingish } = cur;
    if (!line || /^[-*•–·.,:;]+$/.test(line)) continue;

    // A short plain line right before "Ingredienser" names the next recipe.
    const dishHasContent = dish && (dish.ingredients.length || dish.steps.length);
    if (!headingish && !bullet && short && !TIME_START.test(line) && (!dish || dishHasContent) && !/\b(personer|portioner|pers\.)\b/i.test(line)) {
      const nx = nextInfo(i);
      if (nx && isIngHead(nx)) {
        newDish(label);
        continue;
      }
    }

    if (isIngHead(cur)) {
      if (dish && dish.steps.length) newDish(candidate);
      ensure();
      mode = 'ing';
      group = '';
      continue;
    }
    if (isStepHead(cur)) {
      ensure();
      mode = 'step';
      continue;
    }
    const inlineLabel = (/^\s*(?:\*\*|__)([^*_]+?)(?:\*\*|__)/.exec(raw)?.[1] || '').replace(/:\s*$/, '');
    if ((headingish && SKIP_HEAD.test(label)) || (inlineLabel && SKIP_HEAD.test(inlineLabel))) {
      mode = 'skip';
      continue;
    }
    if (headingish && DAY_HEAD.test(label) && label.length <= 40) {
      day = dayFromHead(label);
      if (mode === 'skip') mode = null;
      continue;
    }
    if (headingish) {
      if (mode === 'ing' && (colonEnd || /^til\s/i.test(label)) && !isMdHead) {
        group = label.toLowerCase();
        continue;
      }
      if (!title && !dishes.length && isMdHead && /^#\s/.test(raw.trim())) title = label;
      newDish(label);
      continue;
    }
    if (mode === 'skip') continue;
    if (mode !== 'ing' && TIME_START.test(line)) {
      if (!dish) newDish(candidate || 'Tidsplan');
      dish.steps.push(stepFromLine(line, planned, day));
      continue;
    }
    if (mode === 'ing' || (mode !== 'step' && bullet && !numbered && QTY_START.test(line))) {
      const ing = parseIngredientLine(line);
      if (group && !ing.note) ing.note = group;
      ensure().ingredients.push(ing);
      continue;
    }
    if (mode === 'step' || numbered || TIME_START.test(line)) {
      ensure().steps.push(stepFromLine(line, planned, day));
      continue;
    }
    if (!bullet && short && mode === null) candidate = label;
  }

  const out = dishes.filter((d) => d.ingredients.length || d.steps.length);
  // ctx.title: the page title, when the text comes from a recipe page.
  const single = shortName(ctx.title || '') || title;
  out.forEach((d, i) => {
    if (!d.name) d.name = out.length === 1 && single ? single : `Ret ${i + 1}`;
    fillDurations(d.steps, null);
    fillOffsets(d.steps, 0);
  });
  return { kind: 'menu', title, serveAt: null, dishes: out, warnings: draftWarnings(out) };
}

function stepFromLine(text, planned, day) {
  const m = TIME_START.exec(text);
  let offset = null;
  let body = text;
  if (m && +m[1] < 24 && +m[2] < 60) {
    body = text.slice(m[0].length).trim() || text;
    const d = new Date(planned.getFullYear(), planned.getMonth(), planned.getDate() + day, +m[1], +m[2]);
    offset = Math.round((d - planned) / 60000);
  }
  const duration = estimateDuration(body);
  return { text: body, offset, duration, est: duration == null };
}

// Pasted text: JSON first, then plain text.
export function parseImport(text, ctx = {}) {
  const json = extractJson(text);
  if (json !== undefined) return { ...parseImportObject(json, ctx), source: 'json' };
  return { ...parseRecipeText(text, ctx), source: 'text' };
}
