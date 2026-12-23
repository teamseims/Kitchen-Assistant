// Køkkenassistent: the UI. State lives in model.js and is saved to localStorage on every change.

import { esc, hhmm, dateLabel, longDateLabel, fmtDur, fmtCountdown, dayDiff, dayWord, DAYS, toDateStr, parseLocal } from './util.js';
import * as M from './model.js';
import * as P from './parse.js';
import { lcdSvg, dialSvg } from './clock.js';
import * as S from './sound.js';
import { CLAUDE_INSTRUCTION } from './instruction.js';
import { IMPORT_ENDPOINT, APP_VERSION } from './config.js';

const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];

const svg = (d) => `<svg class="ic" viewBox="0 0 24 24" aria-hidden="true">${d}</svg>`;
const I = {
  check: svg('<path d="M5 12.5l4.5 4.5L19 7.5"/>'),
  timer: svg('<circle cx="12" cy="13.5" r="7.5"/><path d="M12 9.5v4l2.5 2M9.5 3h5"/>'),
  plus: svg('<path d="M12 5v14M5 12h14"/>'),
  x: svg('<path d="M6 6l12 12M18 6L6 18"/>'),
  copy: svg('<rect x="8.5" y="8.5" width="11" height="11" rx="2"/><path d="M15.5 8.5V6a1.5 1.5 0 00-1.5-1.5H6A1.5 1.5 0 004.5 6v8A1.5 1.5 0 006 15.5h2.5"/>'),
};

let state = M.load() || M.sampleState();
const ui = {
  tab: 'alle',
  edit: false,
  expanded: new Set(),
  filter: 'alle',
  ringing: new Map(),
  spokenAt: new Map(),
  imp: null,
  claude: null,
};
const dlg = $('#dlg');

// ---------- saving and rendering ----------

let saveTimer = 0;
function persist() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => M.save(state), 120);
}

// skip: panes not to redraw (the one the user is typing in)
function commit(skip = []) {
  M.syncCompletion(state.menu);
  persist();
  render(skip);
}

function render(skip = []) {
  const f = document.activeElement;
  const keep = f && f.dataset && f.dataset.act && f.matches('input, textarea, select')
    ? { act: f.dataset.act, id: f.closest('[data-id]')?.dataset.id, dish: f.dataset.dish, a: f.selectionStart, b: f.selectionEnd }
    : null;
  if (!skip.includes('bar')) renderBar();
  if (!skip.includes('ing')) renderIngredients();
  renderTabs();
  if (!skip.includes('steps')) renderSteps();
  renderAlarms();
  renderDishes();
  renderBanner();
  renderClock(true);
  live();
  if (keep && !document.activeElement?.matches('input, textarea, select')) {
    const sel = keep.id ? `[data-id="${keep.id}"] [data-act="${keep.act}"]` : `[data-act="${keep.act}"]`;
    const el = $(sel);
    if (el) {
      el.focus({ preventScroll: true });
      try {
        if (keep.a != null) el.setSelectionRange(keep.a, keep.b);
      } catch {
        /* not a text field */
      }
    }
  }
}

function renderBar() {
  const m = state.menu;
  const sd = M.serveDate(m);
  const t = $('.bar-title');
  if (ui.edit) {
    if (!$('#titleInput')) t.innerHTML = `<input id="titleInput" data-act="title" value="${esc(m.title)}" aria-label="Menuens navn" enterkeyhint="done">`;
  } else {
    t.innerHTML = `<h1 id="menuTitle">${esc(m.title)}</h1>${m.example ? '<span class="tag">Eksempel</span>' : ''}`;
  }
  $('#serveBtn').innerHTML = `<span class="lbl">Servering</span><b>${esc(dateLabel(sd))} kl. ${hhmm(sd)}</b>`;
  const eb = $('#editBtn');
  eb.textContent = ui.edit ? 'Færdig' : 'Rediger';
  eb.classList.toggle('on', ui.edit);
  $('#soundBtn').hidden = S.audioReady();
}

const ingLine = (i) => [i.qty, i.unit, i.name].filter(Boolean).join(' ') + (i.note ? `, ${i.note}` : '');

function ingRow(d, i) {
  if (ui.edit) {
    return `<div class="ing edit" data-id="${i.id}">
      <input data-act="editIng" value="${esc(ingLine(i))}" placeholder="Fx 250 g smør, blødt" aria-label="Ingrediens" enterkeyhint="done">
      <button type="button" class="icon-btn del" data-act="delIng" aria-label="Slet ingrediens">${I.x}</button></div>`;
  }
  const amount = [i.qty, i.unit].filter(Boolean).join(' ');
  return `<div class="ing ${i.used ? 'used' : ''}" data-id="${i.id}">
    <button type="button" class="cb cb-used ${i.used ? 'on' : ''}" data-act="used" aria-pressed="${i.used}" aria-label="Brugt: ${esc(i.name)}">${I.check}</button>
    <div class="itxt" data-act="used">${amount ? `<span class="q">${esc(amount)}</span> ` : ''}${esc(i.name)}${i.note ? ` <small>${esc(i.note)}</small>` : ''}</div>
    <button type="button" class="cb cb-bought ${i.bought ? 'on' : ''}" data-act="bought" aria-pressed="${i.bought}" aria-label="Købt: ${esc(i.name)}">${I.check}</button>
  </div>`;
}

function renderIngredients() {
  const box = $('#ingList');
  const dishes = M.dishOrder(state.menu);
  if (!dishes.length) {
    box.innerHTML = `<p class="empty">Ingen retter endnu. Tryk på <b>Importér</b> for at hente en opskrift, eller på <b>Rediger</b> for at skrive en selv.</p>`;
    renderCopyBtn();
    return;
  }
  const html = dishes
    .map((d) => {
      const done = !!d.completedAt;
      const open = !done || ui.expanded.has(d.id) || ui.edit;
      const p = M.progress(d);
      let ings = M.ingredientOrder(d);
      if (ui.filter === 'mangler' && !ui.edit) {
        ings = ings.filter((i) => !i.bought);
        if (!ings.length) return '';
      }
      const count = done ? `${I.check}færdig` : `${p.used}/${p.ings}`;
      const head = `<button type="button" class="grp ${done ? 'done' : ''}" data-act="grp" data-dish="${d.id}" style="--c:${d.color}" aria-expanded="${open}">
        <span class="dot"></span><span class="gname">${esc(d.name)}</span><span class="gcount">${count}</span></button>`;
      const rows = open ? ings.map((i) => ingRow(d, i)).join('') : '';
      const add = ui.edit ? `<button type="button" class="addrow" data-act="addIng" data-dish="${d.id}">${I.plus}Ingrediens</button>` : '';
      return `<section class="igrp">${head}${rows}${add}</section>`;
    })
    .join('');
  box.innerHTML = html || `<p class="empty">Alt er købt.</p>`;
  renderCopyBtn();
}

function renderCopyBtn() {
  $('#copyList').innerHTML =
    ui.filter === 'mangler' && !ui.edit ? `<button type="button" class="btn small" data-act="copyList">${I.copy}Kopiér listen</button>` : '';
  $$('[data-act="filter"]').forEach((b) => b.classList.toggle('on', b.dataset.filter === ui.filter));
}

function renderTabs() {
  const ds = state.menu.dishes;
  if (ui.tab !== 'alle' && !ds.some((d) => d.id === ui.tab)) ui.tab = 'alle';
  const tabs = [`<button type="button" class="tab ${ui.tab === 'alle' ? 'on' : ''}" data-act="tab" data-tab="alle" style="--c:var(--btn)">Alle</button>`];
  for (const d of ds) {
    tabs.push(`<button type="button" class="tab ${ui.tab === d.id ? 'on' : ''} ${d.completedAt ? 'done' : ''}" data-act="tab" data-tab="${d.id}" style="--c:${d.color}">${d.completedAt ? I.check : ''}${esc(d.name)}</button>`);
  }
  if (ui.edit) tabs.push(`<button type="button" class="tab add" data-act="addDish" style="--c:var(--line)">${I.plus}Ny ret</button>`);
  const nav = $('#tabs');
  const x = nav.scrollLeft;
  nav.innerHTML = tabs.join('');
  nav.scrollLeft = x;
}

function dishEditor(d) {
  const shifts = [-60, -15, 15, 60].map((v) => `<button type="button" class="btn small" data-act="shiftDish" data-dish="${d.id}" data-min="${v}">${v < 0 ? '−' : '+'}${fmtDur(Math.abs(v))}</button>`).join('');
  return `<div class="dish-edit" data-id="${d.id}">
    <label>Rettens navn<input data-act="dishName" data-dish="${d.id}" value="${esc(d.name)}" enterkeyhint="done"></label>
    <div class="row"><span>Flyt alle rettens trin</span>${shifts}</div>
    <div class="row"><button type="button" class="btn small danger" data-act="delDish" data-dish="${d.id}">Slet retten</button></div>
  </div>`;
}

function stepRow(s, d, start, showDish) {
  const dishLabel = showDish ? `<span class="st-dish">${esc(d.name)}</span>` : '';
  if (ui.edit) {
    const diff = dayDiff(start, M.serveDate(state.menu));
    const days = [...new Set([-2, -1, 0, 1, diff])].sort((a, b) => a - b);
    const opts = days.map((v) => `<option value="${v}" ${v === diff ? 'selected' : ''}>${v === 0 ? 'Serveringsdag' : dayWord(v)}</option>`).join('');
    return `<div class="step edit" data-id="${s.id}" style="--c:${d.color}">
      <div class="se-top">
        <select data-act="stepDay" aria-label="Dag">${opts}</select>
        <input type="time" data-act="stepTime" value="${hhmm(start)}" aria-label="Starttid">
        <label class="se-dur"><input type="number" inputmode="numeric" min="0" max="4320" data-act="stepDur" value="${s.duration}" aria-label="Varighed i minutter">min</label>
        ${dishLabel}
        <button type="button" class="icon-btn del" data-act="delStep" aria-label="Slet trin">${I.x}</button>
      </div>
      <textarea data-act="stepText" rows="2" placeholder="Hvad skal der gøres?" aria-label="Trinnets tekst">${esc(s.text)}</textarea>
    </div>`;
  }
  const dur = s.duration ? `${s.est ? '~' : ''}${fmtDur(s.duration)}` : '';
  return `<div class="step ${s.done ? 'is-done' : ''}" data-id="${s.id}" style="--c:${d.color}">
    <div class="st-time"><b>${hhmm(start)}</b><small></small></div>
    <div class="st-body" data-act="done">${dishLabel}<p class="st-text">${esc(s.text)}</p></div>
    <div class="st-dur">${esc(dur)}</div>
    <button type="button" class="st-timer" data-act="stepTimer" aria-label="Start timer for trinnet">${I.timer}<span class="st-cd"></span></button>
  </div>`;
}

function renderSteps() {
  const box = $('#stepList');
  const m = state.menu;
  const sd = M.serveDate(m);
  const dish = ui.tab === 'alle' ? null : M.findDish(m, ui.tab);
  const items = dish ? M.stepOrder(dish.steps).map((s) => ({ step: s, dish })) : M.allSteps(m);
  let html = dish && ui.edit ? dishEditor(dish) : '';
  if (dish && dish.note && !ui.edit) html += `<p class="empty">${esc(dish.note)}</p>`;
  if (!items.length) {
    html += `<p class="empty">${dish ? 'Ingen trin endnu.' : 'Ingen trin endnu. Importér en opskrift, eller tryk på Rediger og tilføj en ret.'}</p>`;
  }
  // One block per day, so a day's sticky heading leaves with its last step.
  let lastDay = null;
  for (const { step, dish: d } of items) {
    const start = new Date(sd.getTime() + step.offset * 60000);
    const diff = dayDiff(start, sd);
    if (diff !== lastDay) {
      if (lastDay !== null) html += '</div>';
      html += `<div class="dayblock"><div class="dayhead">${esc(longDateLabel(start))} · ${diff ? esc(dayWord(diff)) : 'serveringsdag'}</div>`;
      lastDay = diff;
    }
    html += stepRow(step, d, start, !dish);
  }
  if (lastDay !== null) html += '</div>';
  if (dish && ui.edit) html += `<button type="button" class="addrow" data-act="addStep" data-dish="${dish.id}">${I.plus}Trin</button>`;
  box.innerHTML = html;
  $('#nextStepBtn').hidden = ui.edit || !box.querySelector('.step:not(.is-done)');
}

function renderDishes() {
  const m = state.menu;
  const ds = M.dishOrder(m);
  $('#dishList').innerHTML = ds.length
    ? ds
        .map((d) => {
          const p = M.progress(d);
          const done = !!d.completedAt;
          return `<button type="button" class="dish ${done ? 'done' : ''}" data-act="tab" data-tab="${d.id}" style="--c:${d.color}">
            <span class="dn">#${m.dishes.indexOf(d) + 1}</span><span class="dot"></span>
            <span class="dname">${esc(d.name)}<small>${p.stepsDone}/${p.steps} trin · ${p.used}/${p.ings} ingredienser</small></span>
            <span class="dcheck ${done ? 'on' : ''}" role="img" aria-label="${done ? 'Færdig' : 'Ikke færdig'}">${done ? I.check : ''}</span></button>`;
        })
        .join('')
    : `<p class="empty">Ingen retter endnu.</p>`;
}

// Each alarm keeps the same note colour and tilt (used by the post-it style) for as long as it exists.
function noteLook(id) {
  let h = 0;
  for (const ch of id) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return { note: h % 4, tilt: (((h >>> 3) % 7) - 3) * 0.45 };
}

function renderAlarms() {
  const now = Date.now();
  const list = [...state.alarms].sort((a, b) => a.endsAt - b.endsAt);
  $('#alarmList').innerHTML = list.length
    ? list
        .map((a) => {
          const look = noteLook(a.id);
          return `<div class="alarm note${look.note} ${a.endsAt <= now ? 'ring' : ''}" style="--tilt:${look.tilt.toFixed(2)}deg" data-id="${a.id}">
      <div class="al-top"><b class="al-label">${esc(a.label)}</b><span class="al-cd"></span></div>
      <div class="al-bar"><i></i></div>
      <div class="al-btns"><span class="al-at">kl. ${hhmm(new Date(a.endsAt))}</span>
        <button type="button" data-act="snooze" data-min="1">+1 min</button>
        <button type="button" data-act="snooze" data-min="5">+5 min</button>
        <button type="button" class="al-stop" data-act="stopAlarm"></button></div>
    </div>`;
        })
        .join('')
    : `<p class="empty">Ingen alarmer. Tryk på ${I.timer} ved et trin for at starte en timer med trinnets tid, eller på Ny.</p>`;
  updateAlarmCountdowns(now);
}

function updateAlarmCountdowns(now) {
  for (const el of $$('#alarmList .alarm')) {
    const a = state.alarms.find((x) => x.id === el.dataset.id);
    if (!a) continue;
    const left = a.endsAt - now;
    const ringing = left <= 0;
    el.classList.toggle('ring', ringing);
    const cd = ringing ? '0:00' : fmtCountdown(left);
    const cdEl = el.querySelector('.al-cd');
    if (cdEl.textContent !== cd) cdEl.textContent = cd;
    const at = `${ringing ? 'Tiden gik ud' : 'Ringer'} kl. ${hhmm(new Date(a.endsAt))}`;
    const atEl = el.querySelector('.al-at');
    if (atEl.textContent !== at) atEl.textContent = at;
    const pct = a.total > 0 ? Math.min(100, Math.max(0, 100 - (left / a.total) * 100)) : 100;
    el.querySelector('.al-bar i').style.width = `${pct}%`;
    const stop = el.querySelector('.al-stop');
    const label = ringing ? 'Stop' : 'Slet';
    if (stop.textContent !== label) stop.textContent = label;
  }
}

function renderBanner() {
  const b = $('#ringBanner');
  const list = state.alarms.filter((a) => ui.ringing.has(a.id));
  b.hidden = !list.length;
  if (!list.length) {
    b.innerHTML = '';
    return;
  }
  b.innerHTML = list
    .map(
      (a) => `<div class="rb-item" data-id="${a.id}"><div class="rb-text">${esc(a.label)}<small>Tiden er gået · kl. ${hhmm(new Date(a.endsAt))}</small></div>
      <button type="button" data-act="snooze" data-min="1">+1 min</button>
      <button type="button" data-act="snooze" data-min="5">+5 min</button>
      <button type="button" class="rb-stop" data-act="stopAlarm">Stop</button></div>`,
    )
    .join('');
}

const relText = (ms) => {
  const min = Math.round(Math.abs(ms) / 60000);
  let t;
  if (min < 1) return 'nu';
  if (min >= 36 * 60) t = `${Math.round(min / 1440)} dage`;
  else t = fmtDur(min);
  return ms > 0 ? `om ${t}` : `for ${t} siden`;
};

let clockKey = '';
function renderClock(force) {
  const now = new Date();
  const key = `${now.getHours()}:${now.getMinutes()}:${now.getSeconds()}`;
  if (!force && key === clockKey) return;
  clockKey = key;
  $('#lcdDigits').innerHTML = lcdSvg(now, now.getSeconds() % 2 === 0);
  $('#lcdDate').textContent = `${DAYS[now.getDay()].toUpperCase()} ${now.getDate()}.${now.getMonth() + 1}`;
  $('#lcdAlm').classList.toggle('on', state.alarms.length > 0);
  const sd = M.serveDate(state.menu);
  $('#dial').innerHTML = dialSvg(now, sd);
  const time = hhmm(now);
  if ($('#kcTime').textContent !== time) $('#kcTime').textContent = time;
  const day = longDateLabel(now);
  if ($('#kcDate').textContent !== day) $('#kcDate').textContent = day;
  const sameDay = dayDiff(sd, now) === 0;
  $('#serveInfo').innerHTML = `<span>Servering <b>kl. ${hhmm(sd)}</b>${sameDay ? '' : ` ${esc(dateLabel(sd))}`}</span><span>${esc(relText(sd - now))}</span>`;
}

// ---------- live status (every second) ----------

function live() {
  const now = Date.now();
  const m = state.menu;
  const sdMs = M.serveDate(m).getTime();
  let nextId = null;
  let nextStart = Infinity;
  for (const d of m.dishes) {
    for (const s of d.steps) {
      if (s.done) continue;
      const st = sdMs + s.offset * 60000;
      if (st > now && st < nextStart) {
        nextStart = st;
        nextId = s.id;
      }
    }
  }
  const timers = new Map(state.alarms.filter((a) => a.stepId).map((a) => [a.stepId, a]));
  for (const el of $$('#stepList .step')) {
    if (el.classList.contains('edit')) continue;
    const r = M.findStep(m, el.dataset.id);
    if (!r) continue;
    const st = M.stepStatus(m, r.step, now);
    const isNext = r.step.id === nextId;
    el.classList.toggle('st-now', st === 'now');
    el.classList.toggle('st-late', st === 'late');
    el.classList.toggle('st-next', isNext);
    const small = el.querySelector('.st-time small');
    const txt = st === 'now' ? 'nu' : st === 'late' ? 'forsinket' : isNext ? relText(nextStart - now) : '';
    if (small.textContent !== txt) small.textContent = txt;
    const a = timers.get(r.step.id);
    el.classList.toggle('has-timer', !!a);
    const cd = el.querySelector('.st-cd');
    const t = a ? (a.endsAt <= now ? 'slut' : fmtCountdown(a.endsAt - now)) : '';
    if (cd.textContent !== t) cd.textContent = t;
  }
  updateAlarmCountdowns(now);
  renderClock();
  const sb = $('#soundBtn');
  if (sb.hidden !== S.audioReady()) sb.hidden = S.audioReady();
}

// Scrolls the step list so the step sits just below its day's sticky heading.
function scrollToStep(el, smooth = false) {
  const head = el.closest('.dayblock')?.querySelector('.dayhead');
  const top = Math.max(0, el.offsetTop - (head ? head.offsetHeight : 0));
  const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
  $('#stepList').scrollTo({ top, behavior: smooth && !calm ? 'smooth' : 'auto' });
}

function scrollToCurrent() {
  const el = $('#stepList .step.st-now') || $('#stepList .step.st-late') || $('#stepList .step:not(.is-done)');
  if (el) scrollToStep(el);
}

// ---------- alarms ----------

const firstSentence = (t) => {
  const m = /^(.+?[.!?])(\s|$)/.exec(t);
  const s = m ? m[1] : t;
  return s.length > 70 ? `${s.slice(0, 67)}…` : s;
};

function addAlarm({ label, minutes, endsAt, stepId = '' }) {
  const now = Date.now();
  const end = endsAt ?? now + minutes * 60000;
  const a = M.mkAlarm({ label, endsAt: end, total: end - now, stepId });
  state.alarms.push(a);
  commit();
  toast(`Alarm: ${a.label} kl. ${hhmm(new Date(end))}`);
  return a;
}

function stopAlarm(id) {
  state.alarms = state.alarms.filter((a) => a.id !== id);
  ui.ringing.delete(id);
  ui.spokenAt.delete(id);
  commit();
}

function snooze(id, min) {
  const a = state.alarms.find((x) => x.id === id);
  if (!a) return;
  a.endsAt = Date.now() + min * 60000;
  a.total = min * 60000;
  ui.ringing.delete(id);
  commit();
}

function startStepTimer(stepId) {
  const r = M.findStep(state.menu, stepId);
  if (!r) return;
  const label = `${r.dish.name}: ${firstSentence(r.step.text)}`;
  const running = state.alarms.find((a) => a.stepId === stepId);
  if (running) {
    const left = running.endsAt - Date.now();
    toast({
      text: left > 0 ? `Timeren kører: ${fmtCountdown(left)} tilbage.` : 'Timeren er gået.',
      actions: [{ label: 'Stop timer', fn: () => stopAlarm(running.id) }],
    });
    return;
  }
  if (!r.step.duration) {
    openAlarmDialog({ label, stepId });
    return;
  }
  addAlarm({ label, minutes: r.step.duration, stepId });
}

function checkStepChimes(now) {
  if (!state.settings.stepChime) return;
  const sdMs = M.serveDate(state.menu).getTime();
  for (const d of state.menu.dishes) {
    for (const s of d.steps) {
      if (s.done) continue;
      const st = sdMs + s.offset * 60000;
      if (st > now || now - st >= 120000) continue;
      const key = `${s.id}@${st}`;
      if (state.announced.includes(key)) continue;
      state.announced.push(key);
      if (state.announced.length > 300) state.announced.splice(0, state.announced.length - 300);
      persist();
      S.chime();
      if (state.settings.speech) S.say(`${d.name}. ${s.text}`);
      const actions = [];
      if (s.duration) actions.push({ label: `Start timer ${fmtDur(s.duration)}`, fn: () => startStepTimer(s.id) });
      actions.push({ label: 'OK', ghost: true });
      toast({ title: `Nu: ${d.name}`, text: s.text, ms: 90000, actions });
    }
  }
}

function tick() {
  const now = Date.now();
  let changed = false;
  for (const a of state.alarms) {
    if (a.endsAt <= now && !ui.ringing.has(a.id)) {
      ui.ringing.set(a.id, now);
      changed = true;
    }
  }
  for (const id of [...ui.ringing.keys()]) {
    if (!state.alarms.some((a) => a.id === id)) {
      ui.ringing.delete(id);
      changed = true;
    }
  }
  if (changed) {
    renderAlarms();
    renderBanner();
  }
  if (ui.ringing.size) {
    S.alarmBeep();
    if (state.settings.speech) {
      for (const id of ui.ringing.keys()) {
        if (now - (ui.spokenAt.get(id) || 0) < 45000) continue;
        const a = state.alarms.find((x) => x.id === id);
        if (a) S.say(`${a.label}. Tiden er gået.`);
        ui.spokenAt.set(id, now);
        break;
      }
    }
  }
  checkStepChimes(now);
  live();
}

function loop() {
  try {
    tick();
  } finally {
    setTimeout(loop, 1000 - (Date.now() % 1000) + 10);
  }
}

// ---------- toasts ----------

function toast(opts) {
  if (typeof opts === 'string') opts = { text: opts };
  const el = document.createElement('div');
  el.className = 'toast';
  el.innerHTML = `<div class="t-text">${opts.title ? `<b>${esc(opts.title)}</b>` : ''}${esc(opts.text)}</div>`;
  for (const a of opts.actions || []) {
    const b = document.createElement('button');
    b.type = 'button';
    b.textContent = a.label;
    if (a.ghost) b.className = 'ghost';
    b.addEventListener('click', () => {
      el.remove();
      a.fn?.();
    });
    el.append(b);
  }
  $('#toasts').append(el);
  setTimeout(() => el.remove(), opts.ms ?? 4500);
  const all = $$('#toasts .toast');
  if (all.length > 3) all[0].remove();
}

function undoable(label, fn) {
  const snap = JSON.stringify(state.menu);
  fn();
  commit();
  toast({
    text: label,
    ms: 12000,
    actions: [
      {
        label: 'Fortryd',
        fn: () => {
          state.menu = M.mkMenu(JSON.parse(snap));
          commit();
        },
      },
    ],
  });
}

async function copyText(text, msg) {
  try {
    await navigator.clipboard.writeText(text);
    toast(msg);
  } catch {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.setAttribute('readonly', '');
    ta.style.cssText = 'position:fixed;top:0;left:0;opacity:0;';
    document.body.append(ta);
    ta.select();
    ta.setSelectionRange(0, text.length);
    let ok = false;
    try {
      ok = document.execCommand('copy');
    } catch {
      ok = false;
    }
    ta.remove();
    toast(ok ? msg : 'Kunne ikke kopiere.');
  }
}

// ---------- dialogs ----------

function openDialog(html) {
  dlg.innerHTML = html;
  if (!dlg.open) dlg.showModal();
}
function closeDialog() {
  if (dlg.open) dlg.close();
  ui.imp = null;
}
dlg.addEventListener('click', (e) => {
  if (e.target === dlg) closeDialog();
});
dlg.addEventListener('close', () => {
  ui.imp = null;
});

const sheet = (title, body) =>
  `<div class="sheet"><header><h2>${esc(title)}</h2><button type="button" class="icon-btn" data-act="close" aria-label="Luk">${I.x}</button></header><div class="sheet-body">${body}</div></div>`;

function openServe() {
  const sd = M.serveDate(state.menu);
  const shifts = [-60, -30, -15, -5, 5, 15, 30, 60]
    .map((v) => `<button type="button" data-act="shiftServe" data-min="${v}">${v < 0 ? '−' : '+'}${Math.abs(v)} min</button>`)
    .join('');
  openDialog(
    sheet(
      'Servering',
      `<p class="hint">Alle trin har deres tid i forhold til serveringen. Flytter du serveringen, flytter hele planen med.</p>
      <div class="row2"><label class="fld">Dato<input type="date" id="svDate" value="${toDateStr(sd)}"></label>
      <label class="fld">Klokkeslæt<input type="time" id="svTime" value="${hhmm(sd)}"></label></div>
      <div><h3>Skub hele planen</h3><div class="chips">${shifts}</div></div>
      <p class="msg" id="svInfo"></p>
      <div class="btns"><button type="button" class="btn primary" data-act="close">Færdig</button></div>`,
    ),
  );
  updServeDialog();
}

function updServeDialog() {
  const info = $('#svInfo');
  if (!info) return;
  const sd = M.serveDate(state.menu);
  $('#svDate').value = toDateStr(sd);
  $('#svTime').value = hhmm(sd);
  const steps = M.allSteps(state.menu);
  if (!steps.length) {
    info.textContent = `Servering ${longDateLabel(sd)} kl. ${hhmm(sd)}.`;
    return;
  }
  const first = new Date(sd.getTime() + steps[0].step.offset * 60000);
  info.textContent = `Servering ${longDateLabel(sd)} kl. ${hhmm(sd)}. Første trin ${longDateLabel(first)} kl. ${hhmm(first)}.`;
}

function openAlarmDialog(pre = {}) {
  ui.alarmStep = pre.stepId || '';
  const quick = [1, 2, 3, 5, 8, 10, 12, 15, 20, 25, 30, 40, 45, 60, 90]
    .map((m) => `<button type="button" data-act="alQuick" data-min="${m}">${m < 60 ? `${m} min` : fmtDur(m)}</button>`)
    .join('');
  openDialog(
    sheet(
      'Ny alarm',
      `<label class="fld">Navn<input id="alLabel" value="${esc(pre.label || '')}" placeholder="Fx kartoflerne" enterkeyhint="done"></label>
      <div><h3>Start nu</h3><div class="chips">${quick}</div></div>
      <div class="row2"><label class="fld">Andet antal minutter<input id="alMin" type="number" inputmode="numeric" min="1" max="1440"></label>
      <label class="fld">Eller et klokkeslæt<input id="alAt" type="time"></label></div>
      <p class="msg err" id="alErr" hidden></p>
      <div class="btns"><button type="button" class="btn primary" data-act="alStart">Start alarm</button></div>`,
    ),
  );
}

function alarmFromDialog(minutes) {
  const label = $('#alLabel').value.trim() || 'Alarm';
  if (minutes) {
    addAlarm({ label, minutes, stepId: ui.alarmStep });
    closeDialog();
    return;
  }
  const min = parseInt($('#alMin').value, 10);
  const at = $('#alAt').value;
  if (min > 0) {
    addAlarm({ label, minutes: min, stepId: ui.alarmStep });
    closeDialog();
    return;
  }
  const m = /^(\d{1,2}):(\d{2})/.exec(at);
  if (m) {
    const now = new Date();
    const d = new Date(now.getFullYear(), now.getMonth(), now.getDate(), +m[1], +m[2]);
    if (d <= now) d.setDate(d.getDate() + 1);
    addAlarm({ label, endsAt: d.getTime(), stepId: ui.alarmStep });
    closeDialog();
    return;
  }
  const err = $('#alErr');
  err.hidden = false;
  err.textContent = 'Vælg et antal minutter eller et klokkeslæt.';
}

// ---------- import ----------

const importCtx = () => ({ serveAt: state.menu.serveAt });

// Asks the import service whether Claude is set up and whether this app's key fits.
async function claudeStatus() {
  if (ui.claude) return ui.claude;
  const key = state.settings.appKey;
  try {
    const r = await fetch(`${IMPORT_ENDPOINT}?status=1`, { headers: key ? { 'x-app-key': key } : {} });
    const j = await r.json();
    ui.claude = { reachable: true, claude: !!j.claude, configured: !!j.claudeConfigured };
  } catch {
    ui.claude = { reachable: false, claude: false, configured: false };
  }
  return ui.claude;
}

function claudeHint(c) {
  if (!c) return 'Tjekker import-tjenesten…';
  if (!c.reachable) return 'Import-tjenesten kunne ikke nås lige nu. Tjek internettet.';
  if (c.claude) return 'Claude er klar. Claude læser sider uden opskriftsformat og tekst, du sætter ind.';
  if (c.configured) return 'Claude er sat op på import-tjenesten, men app-nøglen mangler eller er forkert.';
  return 'Claude er ikke sat op. Links fra de store opskriftssider virker uden Claude.';
}

function openImport() {
  ui.imp = { tab: 'link', result: null, busy: false, msg: '', err: false, url: '', text: '' };
  renderImport();
  claudeStatus().then(() => {
    if (ui.imp && !ui.imp.result) renderImport();
  });
}

function renderImport() {
  const imp = ui.imp;
  if (!imp) return;
  if (imp.result) {
    renderPreview();
    return;
  }
  const claude = ui.claude?.claude;
  const tabs = `<div class="seg"><button type="button" data-act="impTab" data-tab="link" class="${imp.tab === 'link' ? 'on' : ''}">Fra et link</button><button type="button" data-act="impTab" data-tab="text" class="${imp.tab === 'text' ? 'on' : ''}">Fra Claude eller tekst</button></div>`;
  const link = `<label class="fld">Link til opskriften<input type="url" id="impUrl" value="${esc(imp.url)}" placeholder="https://" autocomplete="off" autocapitalize="off" spellcheck="false" enterkeyhint="go"></label>
    <p class="hint">Virker med de fleste store opskriftssider, fordi de lægger opskriften ind i siden i et fast format.${claude ? ' Sider uden det format læses af Claude.' : ''} Hvis en side ikke kan læses, så brug fanen "Fra Claude eller tekst".</p>
    <div class="btns"><button type="button" class="btn primary" data-act="impFetch" ${imp.busy ? 'disabled' : ''}>${imp.busy ? 'Henter…' : 'Hent opskrift'}</button></div>${imp.busy && claude ? '<p class="hint">Hvis Claude skal læse siden, kan det tage et par minutter.</p>' : ''}`;
  const text = `<ol class="howto">
      <li>Kopiér instruktionen, og sæt den ind i Claude-chatten sammen med opskriften eller dine links og tidspunktet for serveringen.<br><button type="button" class="btn" data-act="copyInstr">${I.copy}Kopiér instruktion til Claude</button></li>
      <li>Kopiér Claudes svar (kodeblokken), og sæt det ind herunder. Du kan også sætte en almindelig opskriftstekst ind.</li>
    </ol>
    <label class="fld">Indsæt her<textarea id="impText" spellcheck="false" autocapitalize="off">${esc(imp.text)}</textarea></label>
    <div class="btns"><button type="button" class="btn primary" data-act="impParse">Læs teksten</button>${claude ? `<button type="button" class="btn" data-act="impClaude" ${imp.busy ? 'disabled' : ''}>${imp.busy ? 'Claude arbejder…' : 'Lad Claude tolke teksten'}</button>` : ''}</div>${imp.busy ? '<p class="hint">Claude læser teksten. Det kan tage et par minutter.</p>' : ''}`;
  const msg = imp.msg ? `<p class="msg ${imp.err ? 'err' : ''}">${esc(imp.msg)}</p>` : '';
  openDialog(sheet('Importér opskrift', tabs + (imp.tab === 'link' ? link : text) + msg));
}

function previewRange(d, sd) {
  if (!d.steps.length) return '';
  const starts = d.steps.map((s) => s.offset);
  const ends = d.steps.map((s) => s.offset + (s.duration || 0));
  const a = new Date(sd.getTime() + Math.min(...starts) * 60000);
  const b = new Date(sd.getTime() + Math.max(...ends) * 60000);
  const day = (x) => (dayDiff(x, sd) ? ` (${dateLabel(x)})` : '');
  return `${hhmm(a)}${day(a)} til ${hhmm(b)}${day(b)}`;
}

function renderPreview() {
  const imp = ui.imp;
  const p = imp.result;
  const menuServe = M.serveDate(state.menu);
  const fresh = state.menu.example || !state.menu.dishes.length;
  if (p.kind === 'backup') {
    openDialog(
      sheet(
        'Gendan menu',
        `<p>Teksten er en kopi af en hel menu: <b>${esc(p.title)}</b> med ${p.dishes.length} retter.</p>
        <div class="btns"><button type="button" class="btn primary" data-act="impApply" data-mode="replace">Erstat min menu med den</button><button type="button" class="btn" data-act="impBack">Tilbage</button></div>`,
      ),
    );
    return;
  }
  const sd = (fresh && p.serveAt && parseLocal(p.serveAt)) || menuServe;
  const dishes = p.dishes
    .map(
      (d, i) => `<div class="pv-dish"><span class="dot" style="--c:${M.PALETTE[(fresh ? i : state.menu.dishes.length + i) % M.PALETTE.length]}"></span><b>${esc(d.name)}</b>
      <span class="meta">${d.ingredients.length} ingredienser · ${d.steps.length} trin${d.steps.length ? ` · ${esc(previewRange(d, sd))}` : ''}</span></div>`,
    )
    .join('');
  const warn = p.warnings.length ? `<ul class="warn-list">${p.warnings.map((w) => `<li>${esc(w)}</li>`).join('')}</ul>` : '';
  let serveNote = '';
  if (p.serveAt && !fresh && p.serveAt !== state.menu.serveAt) {
    const ps = parseLocal(p.serveAt);
    serveNote = `<p class="hint">Opskriften er planlagt til servering ${esc(dateLabel(ps))} kl. ${hhmm(ps)}. Tilføjer du den, flyttes trinnene, så de passer til din servering kl. ${hhmm(menuServe)}. Erstatter du menuen, bruges ${hhmm(ps)}.</p>`;
  } else if (p.serveAt && fresh) {
    const ps = parseLocal(p.serveAt);
    serveNote = `<p class="hint">Servering ${esc(longDateLabel(ps))} kl. ${hhmm(ps)}.</p>`;
  }
  const planned = p.source !== 'json' || imp.from === 'link';
  const shift = planned
    ? `<label class="fld">Hvornår skal retten være klar?<select id="pvShift">
        <option value="0">Til serveringen</option><option value="-30">30 min før serveringen</option><option value="-60">1 time før serveringen</option>
        <option value="60">1 time efter serveringen (dessert)</option><option value="120">2 timer efter serveringen</option></select></label>
       <p class="hint">Tiderne er regnet baglæns fra det tidspunkt. Du kan rette dem bagefter under Rediger.</p>`
    : '';
  const buttons = fresh
    ? `<button type="button" class="btn primary" data-act="impApply" data-mode="replace">${state.menu.example ? 'Erstat eksempelmenuen' : 'Brug som menu'}</button>`
    : `<button type="button" class="btn primary" data-act="impApply" data-mode="add">Tilføj til menuen</button><button type="button" class="btn" data-act="impApply" data-mode="replace">Erstat menuen</button>`;
  const title = p.dishes.length === 1 ? 'Fundet: 1 ret' : `Fundet: ${p.dishes.length} retter`;
  openDialog(
    sheet(
      title,
      `${p.title && p.dishes.length > 1 ? `<p><b>${esc(p.title)}</b></p>` : ''}<div class="pv">${dishes}</div>${serveNote}${warn}${shift}
      <div class="btns">${p.dishes.length ? buttons : ''}<button type="button" class="btn" data-act="impBack">Tilbage</button></div>`,
    ),
  );
}

function applyImportResult(mode) {
  const p = ui.imp?.result;
  if (!p) return;
  const shift = parseInt($('#pvShift')?.value || '0', 10) || 0;
  const before = JSON.stringify(state.menu);
  const added = M.applyImport(state, p, mode, shift);
  closeDialog();
  ui.tab = added.length === 1 ? added[0].id : 'alle';
  ui.expanded.clear();
  commit();
  scrollToCurrent();
  toast({
    text: added.length === 1 ? `${added[0].name} er importeret.` : `${added.length} retter er importeret.`,
    ms: 12000,
    actions: [
      {
        label: 'Fortryd',
        fn: () => {
          state.menu = M.mkMenu(JSON.parse(before));
          commit();
        },
      },
    ],
  });
}

function impMessage(msg, err = true) {
  ui.imp.msg = msg;
  ui.imp.err = err;
  ui.imp.busy = false;
  renderImport();
}

// The import service stops a request after 150 s, so the app waits a little less.
async function callImport(body, ms = 140000) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), ms);
  try {
    const headers = { 'content-type': 'application/json' };
    if (state.settings.appKey) headers['x-app-key'] = state.settings.appKey;
    const res = await fetch(IMPORT_ENDPOINT, { method: 'POST', headers, body: JSON.stringify(body), signal: ctrl.signal });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || `Serveren svarede med fejl ${res.status}.`);
    return data;
  } catch (e) {
    if (e.name === 'AbortError') throw new Error('Det tog for lang tid. Prøv igen.');
    if (e instanceof TypeError) throw new Error('Kunne ikke få forbindelse til import-tjenesten. Tjek internettet.');
    throw e;
  } finally {
    clearTimeout(timer);
  }
}

async function importLink() {
  const input = $('#impUrl');
  const url = (input?.value || '').trim();
  ui.imp.url = url;
  if (!/^https?:\/\/\S+\.\S+/i.test(url)) {
    impMessage('Indsæt et helt link, der starter med https://');
    return;
  }
  ui.imp.busy = true;
  ui.imp.msg = '';
  renderImport();
  try {
    const data = await callImport({ url, serveAt: state.menu.serveAt });
    let parsed;
    if (data.menu) parsed = P.parseImportObject(data.menu, importCtx());
    else if (data.recipes?.length) parsed = P.parseImportObject({ '@graph': data.recipes }, importCtx());
    else if (data.text) {
      // The page had no recipe data, so the app reads its text.
      parsed = P.parseRecipeText(data.text, { ...importCtx(), title: data.title || '' });
      // A recipe page has both ingredients and steps; anything else is menus and teasers.
      parsed.dishes = parsed.dishes.filter((d) => d.ingredients.length && d.steps.length);
      if (!parsed.dishes.length) throw new Error('Fandt ingen opskrift på siden. Kopiér opskriften, og brug fanen "Fra Claude eller tekst".');
      parsed.warnings = ['Siden havde ingen opskriftsdata, så appen har læst sidens tekst. Tjek ingredienser og trin.', ...parsed.warnings];
    } else throw new Error('Fandt ingen opskrift på siden.');
    if (!parsed.dishes.length) throw new Error('Fandt ingen opskrift på siden.');
    let host = '';
    try {
      host = new URL(url).hostname.replace(/^www\./, '');
    } catch {
      host = '';
    }
    if (host) parsed.dishes.forEach((d) => (d.note = [d.note, `Kilde: ${host}`].filter(Boolean).join(' · ')));
    if (!ui.imp) return;
    ui.imp.busy = false;
    ui.imp.from = 'link';
    ui.imp.result = { ...parsed, source: data.source || 'link' };
    renderImport();
  } catch (e) {
    if (ui.imp) impMessage(e.message || 'Noget gik galt.');
  }
}

async function importText(useClaude) {
  const text = ($('#impText')?.value || '').trim();
  ui.imp.text = text;
  if (!text) {
    impMessage('Sæt først en tekst ind.');
    return;
  }
  if (!useClaude) {
    const parsed = P.parseImport(text, importCtx());
    if (!parsed.dishes.length) {
      impMessage('Kunne ikke finde en opskrift i teksten. Brug instruktionen til Claude, så kommer opskriften i det rigtige format.');
      return;
    }
    ui.imp.from = 'text';
    ui.imp.result = parsed;
    renderImport();
    return;
  }
  ui.imp.busy = true;
  ui.imp.msg = '';
  renderImport();
  try {
    const data = await callImport({ text, serveAt: state.menu.serveAt });
    if (!data.menu) throw new Error('Claude fandt ingen opskrift i teksten.');
    const parsed = P.parseImportObject(data.menu, importCtx());
    if (!ui.imp) return;
    ui.imp.busy = false;
    ui.imp.from = 'claude';
    ui.imp.result = { ...parsed, source: 'json' };
    renderImport();
  } catch (e) {
    if (ui.imp) impMessage(e.message || 'Noget gik galt.');
  }
}

// ---------- settings ----------

function openSettings() {
  const st = state.settings;
  const sw = (key, label) => `<label class="sw"><input type="checkbox" data-set="${key}" ${st[key] ? 'checked' : ''}>${label}</label>`;
  const wake = S.wakeSupported() ? (S.awake() ? 'Skærmen holdes tændt nu.' : 'Skærmen holdes tændt, når du har trykket på skærmen.') : 'Denne enhed kan ikke holde skærmen tændt fra appen. Sæt Autolås til Aldrig under Indstillinger > Skærm og lysstyrke.';
  const claude = ui.claude;
  openDialog(
    sheet(
      'Indstillinger',
      `<div><h3>Lyd og skærm</h3>
        ${sw('stepChime', 'Lyd og besked, når et trin skal begynde')}
        ${sw('speech', 'Læs alarmer og trin højt')}
        ${sw('wakeLock', 'Hold skærmen tændt')}
        <p class="hint">${esc(wake)} Alarmer ringer kun, mens appen er åben på skærmen.</p>
        <div class="btns"><button type="button" class="btn" data-act="testSound">Test lyden</button></div></div>
      <div><h3>Afkrydsninger</h3><div class="btns">
        <button type="button" class="btn" data-act="resetCooking">Nulstil brugt og trin</button>
        <button type="button" class="btn" data-act="resetAll">Nulstil alt, også købt</button></div></div>
      <div><h3>Menu</h3><div class="btns">
        <button type="button" class="btn" data-act="copyBackup">${I.copy}Kopiér menuen som backup</button>
        <button type="button" class="btn" data-act="loadSample">Vis eksempelmenuen</button>
        <button type="button" class="btn danger" data-act="clearMenu">Ryd menuen</button></div>
        <p class="hint">En kopieret backup kan sættes ind igen under Importér, fanen "Fra Claude eller tekst".</p></div>
      <div><h3>Claude på import-tjenesten (valgfrit)</h3>
        <p class="hint" id="claudeHint">${esc(claudeHint(claude))}</p>
        <label class="fld">App-nøgle<input type="password" id="appKey" value="${esc(st.appKey)}" autocomplete="off" autocapitalize="off" spellcheck="false"></label></div>
      <p class="ver">Køkkenassistent ${esc(APP_VERSION)}</p>`,
    ),
  );
  if (!ui.claude) {
    claudeStatus().then((c) => {
      const hint = $('#claudeHint');
      if (hint) hint.textContent = claudeHint(c);
    });
  }
}

// ---------- events ----------

const idOf = (el) => el.closest('[data-id]')?.dataset.id;

const CLICK = {
  used(el) {
    const r = M.findIngredient(state.menu, idOf(el));
    if (!r) return;
    M.setUsed(r.ing, !r.ing.used);
    commit();
  },
  bought(el) {
    const r = M.findIngredient(state.menu, idOf(el));
    if (!r) return;
    r.ing.bought = !r.ing.bought;
    commit();
  },
  grp(el) {
    const d = M.findDish(state.menu, el.dataset.dish);
    if (!d || !d.completedAt || ui.edit) return;
    if (ui.expanded.has(d.id)) ui.expanded.delete(d.id);
    else ui.expanded.add(d.id);
    renderIngredients();
  },
  filter(el) {
    ui.filter = el.dataset.filter;
    renderIngredients();
  },
  copyList() {
    const list = M.shoppingList(state.menu);
    copyText(list ? `Indkøbsliste: ${state.menu.title}\n\n${list}` : 'Alt er købt.', 'Indkøbslisten er kopieret.');
  },
  tab(el) {
    ui.tab = el.dataset.tab;
    renderTabs();
    renderSteps();
    live();
    scrollToCurrent();
    $(`#tabs [data-tab="${ui.tab}"]`)?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  },
  // The first step in the list that is not crossed out
  nextStep() {
    const el = $('#stepList .step:not(.is-done):not(.edit)');
    if (!el) {
      toast('Alle trin er krydset af.');
      return;
    }
    scrollToStep(el, true);
    el.classList.remove('flash');
    void el.offsetWidth; // restart the highlight if it is already running
    el.classList.add('flash');
    el.addEventListener('animationend', () => el.classList.remove('flash'), { once: true });
  },
  done(el) {
    const r = M.findStep(state.menu, idOf(el));
    if (!r) return;
    r.step.done = !r.step.done;
    commit();
  },
  stepTimer: (el) => startStepTimer(idOf(el)),
  addAlarm: () => openAlarmDialog(),
  alQuick: (el) => alarmFromDialog(+el.dataset.min),
  alStart: () => alarmFromDialog(0),
  snooze: (el) => snooze(idOf(el), +el.dataset.min),
  stopAlarm: (el) => stopAlarm(idOf(el)),
  serve: () => openServe(),
  shiftServe(el) {
    M.shiftServe(state.menu, +el.dataset.min);
    commit();
    updServeDialog();
  },
  import: () => openImport(),
  impTab(el) {
    ui.imp.url = $('#impUrl')?.value ?? ui.imp.url;
    ui.imp.text = $('#impText')?.value ?? ui.imp.text;
    ui.imp.tab = el.dataset.tab;
    ui.imp.msg = '';
    renderImport();
  },
  impFetch: () => importLink(),
  impParse: () => importText(false),
  impClaude: () => importText(true),
  impApply: (el) => applyImportResult(el.dataset.mode),
  impBack() {
    ui.imp.result = null;
    ui.imp.msg = '';
    renderImport();
  },
  copyInstr: () => copyText(CLAUDE_INSTRUCTION, 'Instruktionen er kopieret. Sæt den ind i Claude-chatten.'),
  edit() {
    ui.edit = !ui.edit;
    if (!ui.edit) {
      document.activeElement?.blur?.();
      for (const d of state.menu.dishes) {
        d.ingredients = d.ingredients.filter((i) => i.name.trim());
        d.steps = d.steps.filter((s) => s.text.trim());
      }
    }
    commit();
  },
  settings: () => openSettings(),
  async sound() {
    await S.unlock();
    renderBar();
    if (S.audioReady()) {
      S.chime();
      toast('Lyden er slået til.');
    } else {
      toast('Lyden kunne ikke slås til. Tjek, at lyden er skruet op.');
    }
  },
  async testSound() {
    await S.unlock();
    S.alarmBeep();
    setTimeout(S.alarmBeep, 1000);
    if (state.settings.speech) setTimeout(() => S.say('Sådan lyder en alarm.'), 1800);
  },
  close: () => closeDialog(),
  addIng(el) {
    const d = M.findDish(state.menu, el.dataset.dish);
    if (!d) return;
    const i = { ...M.mkIngredient({ name: 'x' }), name: '' };
    d.ingredients.push(i);
    commit();
    $(`[data-id="${i.id}"] input`)?.focus();
  },
  delIng(el) {
    const r = M.findIngredient(state.menu, idOf(el));
    if (!r) return;
    r.dish.ingredients = r.dish.ingredients.filter((i) => i !== r.ing);
    commit();
  },
  addStep(el) {
    const d = M.findDish(state.menu, el.dataset.dish);
    if (!d) return;
    const last = M.stepOrder(d.steps).at(-1);
    const s = M.mkStep({ text: '', offset: last ? last.offset + last.duration : -30, duration: 10 });
    d.steps.push(s);
    commit();
    $(`[data-id="${s.id}"] textarea`)?.focus();
  },
  delStep(el) {
    const r = M.findStep(state.menu, idOf(el));
    if (!r) return;
    r.dish.steps = r.dish.steps.filter((s) => s !== r.step);
    commit();
  },
  addDish() {
    const d = M.mkDish({ name: 'Ny ret' }, state.menu.dishes.length);
    state.menu.dishes.push(d);
    ui.tab = d.id;
    commit();
    const input = $('[data-act="dishName"]');
    input?.focus();
    input?.select();
  },
  delDish(el) {
    const d = M.findDish(state.menu, el.dataset.dish);
    if (!d) return;
    undoable(`${d.name} er slettet.`, () => {
      state.menu.dishes = state.menu.dishes.filter((x) => x !== d);
      ui.tab = 'alle';
    });
  },
  shiftDish(el) {
    const d = M.findDish(state.menu, el.dataset.dish);
    if (!d) return;
    const min = +el.dataset.min;
    M.shiftDish(d, min);
    commit();
    toast(`${d.name} er flyttet ${min > 0 ? 'senere' : 'tidligere'}: ${fmtDur(Math.abs(min))}.`);
  },
  resetCooking() {
    closeDialog();
    undoable('Brugt og trin er nulstillet.', () => M.resetProgress(state.menu, false));
  },
  resetAll() {
    closeDialog();
    undoable('Alle afkrydsninger er nulstillet.', () => M.resetProgress(state.menu, true));
  },
  copyBackup: () => copyText(JSON.stringify({ v: 1, menu: state.menu }), 'Menuen er kopieret.'),
  loadSample() {
    closeDialog();
    undoable('Eksempelmenuen er vist.', () => {
      state.menu = M.sampleState().menu;
      state.announced = [];
      ui.tab = 'alle';
    });
  },
  clearMenu() {
    closeDialog();
    undoable('Menuen er ryddet.', () => {
      state.menu = M.mkMenu({ title: 'Min menu', serveAt: state.menu.serveAt });
      ui.tab = 'alle';
    });
  },
};

// Changing the example menu makes it the user's own menu.
const EDIT_ACTS = new Set(['addIng', 'delIng', 'addStep', 'delStep', 'addDish', 'delDish', 'shiftDish']);

const CHANGE = {
  title(el) {
    state.menu.title = el.value.trim() || 'Min menu';
    commit(['bar']);
  },
  editIng(el) {
    const r = M.findIngredient(state.menu, idOf(el));
    if (!r) return;
    const v = el.value.trim();
    if (!v) r.ing.name = '';
    else {
      const p = P.parseIngredientLine(v);
      Object.assign(r.ing, { qty: p.qty, unit: p.unit, name: p.name, note: p.note });
    }
    commit(['ing']);
  },
  stepText(el) {
    const r = M.findStep(state.menu, idOf(el));
    if (!r) return;
    r.step.text = el.value.trim();
    commit(['steps']);
  },
  stepDur(el) {
    const r = M.findStep(state.menu, idOf(el));
    if (!r) return;
    r.step.duration = Math.max(0, Math.round(+el.value || 0));
    r.step.est = false;
    commit(['steps']);
  },
  stepTime: (el) => setStepStart(el),
  stepDay: (el) => setStepStart(el),
  dishName(el) {
    const d = M.findDish(state.menu, el.dataset.dish);
    if (!d) return;
    d.name = el.value.trim() || 'Ret';
    commit(['steps']);
  },
};

function setStepStart(el) {
  const row = el.closest('.step');
  const r = M.findStep(state.menu, row.dataset.id);
  if (!r) return;
  const day = +row.querySelector('[data-act="stepDay"]').value || 0;
  const m = /^(\d{1,2}):(\d{2})/.exec(row.querySelector('[data-act="stepTime"]').value);
  if (!m) return;
  const sd = M.serveDate(state.menu);
  const d = new Date(sd.getFullYear(), sd.getMonth(), sd.getDate() + day, +m[1], +m[2]);
  r.step.offset = Math.round((d - sd) / 60000);
  commit(['steps']);
}

document.addEventListener('click', (e) => {
  const el = e.target.closest('[data-act]');
  if (!el) return;
  const fn = CLICK[el.dataset.act];
  if (!fn) return;
  if (EDIT_ACTS.has(el.dataset.act)) state.menu.example = false;
  fn(el, e);
});

document.addEventListener('change', (e) => {
  const el = e.target;
  if (el.dataset.set) {
    state.settings[el.dataset.set] = el.checked;
    if (el.dataset.set === 'wakeLock') S.keepAwake(el.checked);
    persist();
    return;
  }
  if (el.id === 'appKey') {
    state.settings.appKey = el.value.trim();
    persist();
    ui.claude = null;
    claudeStatus().then((c) => {
      const hint = $('#claudeHint');
      if (hint) hint.textContent = claudeHint(c);
    });
    return;
  }
  if (el.id === 'svDate' || el.id === 'svTime') {
    const d = $('#svDate').value;
    const t = $('#svTime').value;
    if (/^\d{4}-\d{2}-\d{2}$/.test(d) && /^\d{1,2}:\d{2}/.test(t)) {
      state.menu.serveAt = `${d}T${t.slice(0, 5).padStart(5, '0')}`;
      commit();
      updServeDialog();
    }
    return;
  }
  const fn = CHANGE[el.dataset.act];
  if (!fn) return;
  state.menu.example = false;
  fn(el, e);
});

document.addEventListener('keydown', (e) => {
  if (e.key !== 'Enter') return;
  const el = e.target;
  if (el.id === 'impUrl') {
    e.preventDefault();
    importLink();
  } else if (el.matches('input[data-act]') || el.id === 'alLabel' || el.id === 'alMin') {
    e.preventDefault();
    el.blur();
  }
});

// The first tap unlocks sound and keeps the screen on (iPadOS needs a tap for both).
function onFirstTap() {
  if (!S.audioReady()) {
    S.unlock().then(() => {
      $('#soundBtn').hidden = S.audioReady();
    });
  }
  if (state.settings.wakeLock && !S.awake()) S.keepAwake(true);
}
document.addEventListener('touchend', onFirstTap, { capture: true, passive: true });
document.addEventListener('click', onFirstTap, { capture: true });

document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible') {
    tick();
    if (state.settings.wakeLock) S.keepAwake(true);
  } else {
    M.save(state);
  }
});
window.addEventListener('pagehide', () => M.save(state));

// Another tab or window changed the saved state.
window.addEventListener('storage', (e) => {
  if (e.key !== M.STORAGE_KEY || !e.newValue) return;
  try {
    state = M.normalizeState(JSON.parse(e.newValue));
    render();
  } catch {
    /* ignore */
  }
});

if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost')) {
  navigator.serviceWorker.register('sw.js').catch(() => {});
}

M.syncCompletion(state.menu);
M.save(state);
render();
scrollToCurrent();
loop();
