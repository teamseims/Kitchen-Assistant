// Browser test: drives the app in Chromium at iPad size with a fake clock.
// Usage: serve the repo (npm run serve) and run: node tests/e2e/run.cjs [baseUrl] [screenshotDir]
const { chromium } = require('playwright');
const assert = require('node:assert/strict');

const BASE = process.argv[2] || 'http://127.0.0.1:8080/';
const SHOTS = process.argv[3] || '';
const T0 = new Date('2026-12-24T15:10:00+01:00');

async function main() {
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 1180, height: 820 }, locale: 'da-DK', timezoneId: 'Europe/Copenhagen', hasTouch: true });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  // The 422 is the mocked error reply in the link-import check.
  page.on('console', (m) => m.type() === 'error' && !/status of 422/.test(m.text()) && errors.push(m.text()));
  // The import service is mocked: this test checks the app, not the network.
  const recipe = {
    '@context': 'https://schema.org', '@type': 'Recipe', name: 'Brunede kartofler', recipeYield: '4',
    totalTime: 'PT40M',
    recipeIngredient: ['1 kg små kartofler, kogte', '100 g sukker', '50 g smør'],
    recipeInstructions: [{ '@type': 'HowToStep', text: 'Smelt sukkeret på en pande.' }, { '@type': 'HowToStep', text: 'Tilsæt smør og kartofler, og vend dem til de er brune.' }],
  };
  await page.route('**/functions/v1/recipe-import**', (route) => {
    const req = route.request();
    if (req.method() === 'GET') return route.fulfill({ json: { ok: true, claude: false } });
    const body = req.postDataJSON();
    if (body.url && body.url.includes('fejl')) return route.fulfill({ status: 422, json: { error: 'Fandt ingen opskrift på siden.' } });
    // A site's front page: text, but no recipe in it.
    if (body.url && body.url.includes('forside')) {
      const text = 'Opskrifter\n\nMadplan\n\nIndkøbsliste\n\nNY OPSKRIFT\n\nGløgg\n\nRisalamande\n\nPærecrumble\nLad den køle en smule af. Læs opskriften her\n\n© Forside 2026';
      return route.fulfill({ json: { text, title: 'Forside', source: 'text', url: body.url } });
    }
    // A page without recipe data: the service sends the page text instead.
    if (body.url && body.url.includes('dr.dk')) {
      const text = 'Tidsforbrug: 1 time og 15 min.\n\nIngredienser\n\n90 g grødris\n\n6 dl sødmælk\n\n2 dl piskefløde\n\nFremgangsmåde\n\n' +
        'Bring mælken i kog og tilsæt grødrisene. Lad risen koge i cirka 45 minutter under låg.\n\nLad grøden køle helt ned.\n\nVend flødeskummet i grøden.';
      return route.fulfill({ json: { text, title: 'Risalamande', source: 'text', url: body.url } });
    }
    return route.fulfill({ json: { recipes: [recipe], source: 'jsonld' } });
  });
  await page.clock.install({ time: T0 });
  await page.goto(BASE + 'index.html');
  await page.clock.runFor(1200);
  const shot = (name) => SHOTS && page.screenshot({ path: `${SHOTS}/${name}.png` });
  const texts = (sel) => page.$$eval(sel, (els) => els.map((e) => e.textContent.trim()));
  const ok = (msg) => console.log('ok -', msg);

  // Example menu is loaded, with the clock and serving info
  assert.equal(await page.textContent('#menuTitle'), 'Juleaften');
  assert.match(await page.textContent('#serveInfo'), /kl\. 18:30.*om 3 t 20 min/);
  ok('example menu and clock');

  // Ticking "brugt" moves the ingredient to the bottom of its dish
  const andRows = () => page.$$eval('.igrp:first-child .ing .itxt', (els) => els.map((e) => e.textContent.trim()));
  const first = (await andRows())[0];
  await page.click('.igrp:first-child .ing:first-of-type .cb-used');
  const after = await andRows();
  assert.equal(after.at(-1), first);
  assert.ok(await page.isVisible('.igrp:first-child .ing.used'));
  ok('used ingredient sinks within its dish');

  // Købt does not move it
  const before2 = await andRows();
  await page.click('.igrp:first-child .ing:first-of-type .cb-bought');
  assert.deepEqual(await andRows(), before2);
  ok('bought ticks stay in place');

  // Finish the dish "And": all ingredients used, all steps done
  await page.click('#tabs [data-tab]:nth-child(2)');
  assert.equal(await page.textContent('#tabs .tab.on'), 'And');
  for (let i = 0; i < 20; i++) {
    const unused = page.locator('.igrp:first-child .ing:not(.used) .cb-used').first();
    if (!(await unused.count())) break;
    await unused.click();
  }
  for (let i = 0; i < 20; i++) {
    const open = page.locator('#stepList .step:not(.is-done) .st-body').first();
    if (!(await open.count())) break;
    await open.click();
  }
  assert.equal(await page.$$eval('#stepList .step.is-done', (e) => e.length), 7);
  assert.ok(await page.isHidden('#nextStepBtn'), 'no Næste trin button when every step is crossed out');
  const dishNames = await page.$$eval('#dishList .dish .dname', (els) => els.map((e) => e.firstChild.textContent.trim()));
  assert.equal(dishNames.at(-1), 'And');
  assert.ok(await page.isVisible('#dishList .dish.done .dcheck.on'));
  const groups = await page.$$eval('#ingList .grp .gname', (els) => els.map((e) => e.textContent));
  assert.equal(groups.at(-1), 'And');
  assert.match(await page.textContent('#ingList .igrp:last-child .gcount'), /færdig/);
  assert.equal(await page.$$eval('#ingList .igrp:last-child .ing', (e) => e.length), 0, 'finished group collapsed');
  ok('finished dish gets a check and moves to the bottom');
  await shot('finished-dish');

  // Tapping a crossed-out step brings it back
  await page.click('#stepList .step.is-done .st-body');
  assert.equal(await page.$$eval('#dishList .dish.done', (e) => e.length), 0);
  ok('un-striking a step reopens the dish');

  // Timer from a step: rings when the time is up, stops on Stop
  await page.click('#tabs [data-tab="alle"]');
  const stepId = await page.getAttribute('#stepList .step:not(.is-done) >> nth=0', 'data-id');
  await page.click(`#stepList .step[data-id="${stepId}"] .st-timer`);
  assert.equal(await page.$$eval('#alarmList .alarm', (e) => e.length), 1);
  const label = await page.textContent('#alarmList .al-label');
  assert.match(label, /: /);
  assert.ok(await page.isVisible(`#stepList .step[data-id="${stepId}"].has-timer`));
  await page.clock.runFor(61 * 60 * 1000);
  assert.ok(await page.isVisible('#ringBanner'));
  assert.ok(await page.isVisible('#alarmList .alarm.ring'));
  await shot('ringing');
  await page.click('#ringBanner .rb-stop');
  assert.equal(await page.$$eval('#alarmList .alarm', (e) => e.length), 0);
  assert.ok(await page.isHidden('#ringBanner'));
  ok('step timer rings and stops');

  // Manual alarm with quick minutes, then snooze
  await page.click('[data-act="addAlarm"]');
  await page.fill('#alLabel', 'Kartofler');
  await page.click('[data-act="alQuick"][data-min="5"]');
  assert.equal(await page.textContent('#alarmList .al-label'), 'Kartofler');
  await page.clock.runFor(5 * 60 * 1000 + 1500);
  assert.ok(await page.isVisible('#ringBanner'));
  await page.click('#ringBanner [data-min="1"]');
  assert.ok(await page.isHidden('#ringBanner'));
  await page.clock.runFor(61 * 1000);
  assert.ok(await page.isVisible('#ringBanner'));
  await page.click('#ringBanner .rb-stop');
  ok('manual alarm with snooze');

  // Moving the serving time moves the step times
  const t1 = await page.textContent('#stepList .step .st-time b');
  await page.click('#serveBtn');
  await page.click('[data-act="shiftServe"][data-min="15"]');
  await page.click('.sheet [data-act="close"]');
  const t2 = await page.textContent('#stepList .step .st-time b');
  const toMin = (t) => +t.slice(0, 2) * 60 + +t.slice(3);
  assert.equal(toMin(t2) - toMin(t1), 15);
  assert.match(await page.textContent('#serveBtn'), /18:45/);
  ok('serving time shift moves the plan');

  // Import Claude JSON from the text tab (replaces the example menu)
  const json = JSON.stringify({
    format: 'koekkenassistent/1',
    menu: 'Testmenu',
    servering: '2026-12-24T19:00',
    retter: [
      { navn: 'Flæskesteg', ingredienser: [{ mængde: '2', enhed: 'kg', navn: 'svinekam' }, '1 spsk groft salt'], trin: [{ start: '16:00', dag: 0, varighed: 120, tekst: 'Steg flæskestegen ved 200 °C.' }, { start: '18:00', varighed: 20, tekst: 'Lad stegen hvile.' }] },
      { navn: 'Sovs', ingredienser: ['3 dl fond'], trin: [{ start: '18:30', varighed: 15, tekst: 'Lav sovsen.' }] },
    ],
  });
  await page.click('[data-act="import"]');
  await page.click('[data-act="impTab"][data-tab="text"]');
  await page.fill('#impText', 'Her er menuen:\n```json\n' + json + '\n```');
  await page.click('[data-act="impParse"]');
  assert.match(await page.textContent('dialog .sheet header h2'), /2 retter/);
  await shot('import-preview');
  await page.click('[data-act="impApply"][data-mode="replace"]');
  assert.equal(await page.textContent('#menuTitle'), 'Testmenu');
  assert.deepEqual(await texts('#tabs .tab'), ['Alle', 'Flæskesteg', 'Sovs']);
  assert.match(await page.textContent('#serveBtn'), /19:00/);
  ok('Claude JSON import replaces the example menu');

  // Link import (mocked service) adds a dish with a source note
  await page.click('[data-act="import"]');
  await page.fill('#impUrl', 'https://www.example.dk/fejl');
  await page.click('[data-act="impFetch"]');
  await page.waitForSelector('dialog .msg.err');
  assert.match(await page.textContent('dialog .msg.err'), /Fandt ingen opskrift/);
  await page.fill('#impUrl', 'https://www.example.dk/opskrift/brunede-kartofler');
  await page.click('[data-act="impFetch"]');
  await page.waitForSelector('[data-act="impApply"][data-mode="add"]');
  await page.click('[data-act="impApply"][data-mode="add"]');
  assert.deepEqual(await texts('#tabs .tab'), ['Alle', 'Flæskesteg', 'Sovs', 'Brunede kartofler']);
  await page.click('#tabs [data-tab]:nth-child(4)');
  assert.match(await page.textContent('#stepList'), /Kilde: example\.dk/);
  assert.equal(await page.$$eval('#stepList .step', (e) => e.length), 2);
  await page.click('#tabs [data-tab="alle"]');
  ok('link import adds a dish');

  // Link to a page without recipe data: the app reads the page text and says so
  await page.click('[data-act="import"]');
  await page.fill('#impUrl', 'https://www.example.dk/forside');
  await page.click('[data-act="impFetch"]');
  await page.waitForSelector('dialog .msg.err');
  assert.match(await page.textContent('dialog .msg.err'), /Fandt ingen opskrift på siden\. Kopiér opskriften/);
  await page.fill('#impUrl', 'https://www.dr.dk/mad/opskrift/risalamande');
  await page.click('[data-act="impFetch"]');
  await page.waitForSelector('[data-act="impApply"][data-mode="add"]');
  assert.match(await page.textContent('dialog .warn-list'), /ingen opskriftsdata/);
  assert.match(await page.textContent('dialog .warn-list'), /Risalamande: varigheden/);
  await shot('import-text-fallback');
  await page.click('[data-act="impApply"][data-mode="add"]');
  assert.deepEqual(await texts('#tabs .tab'), ['Alle', 'Flæskesteg', 'Sovs', 'Brunede kartofler', 'Risalamande']);
  await page.click('#tabs [data-tab]:nth-child(5)');
  assert.equal(await page.$$eval('#stepList .step', (e) => e.length), 3);
  assert.match(await page.textContent('#stepList'), /Kilde: dr\.dk/);
  await page.click('#tabs [data-tab="alle"]');
  ok('link to a page without recipe data imports the page text');

  // Edit mode: change an ingredient and add a step
  await page.click('#editBtn');
  const input = page.locator('#ingList .ing.edit input').first();
  await input.fill('2,5 kg svinekam, med svær');
  await input.press('Enter');
  await page.click('#tabs [data-tab]:nth-child(2)');
  await page.click('[data-act="addStep"]');
  const ta = page.locator('#stepList .step.edit textarea').last();
  await ta.fill('Server flæskestegen.');
  await ta.blur();
  await shot('edit-mode');
  await page.click('#editBtn');
  assert.match(await page.textContent('#ingList'), /2,5 kg.*svinekam.*med svær/);
  assert.ok((await texts('#stepList .st-text')).includes('Server flæskestegen.'));
  ok('edit mode changes ingredients and steps');

  // Shopping list filter
  await page.click('[data-act="filter"][data-filter="mangler"]');
  assert.ok(await page.isVisible('[data-act="copyList"]'));
  await page.click('[data-act="filter"][data-filter="alle"]');
  ok('not-bought filter');

  // State survives a reload
  await page.reload();
  await page.clock.runFor(1200);
  assert.equal(await page.textContent('#menuTitle'), 'Testmenu');
  ok('state is kept after reload');

  // Step chime: a step that starts now shows a toast
  await page.clock.setSystemTime(new Date('2026-12-24T16:00:30+01:00'));
  await page.clock.runFor(2000);
  assert.match(await page.textContent('#toasts'), /Nu: Flæskesteg/);
  ok('step start shows a "Nu" message');

  // Portrait layout
  await page.setViewportSize({ width: 820, height: 1180 });
  await page.clock.runFor(500);
  await shot('portrait');
  const box = await page.locator('#clock').boundingBox();
  assert.ok(box.y < 200, 'clock row on top in portrait');
  ok('portrait layout');

  // "Næste trin" scrolls to the first step that is not crossed out (fresh example menu)
  const ctx2 = await browser.newContext({ viewport: { width: 1180, height: 820 }, locale: 'da-DK', timezoneId: 'Europe/Copenhagen', hasTouch: true });
  const p2 = await ctx2.newPage();
  p2.on('pageerror', (e) => errors.push(e.message));
  await p2.clock.install({ time: T0 });
  await p2.goto(BASE + 'index.html');
  await p2.clock.runFor(1200);
  for (let i = 0; i < 9; i++) await p2.locator('#stepList .step:not(.is-done) .st-body').first().click();
  await p2.$eval('#stepList', (el) => { el.scrollTop = 0; });
  await p2.click('#nextStepBtn');
  await p2.waitForTimeout(1000);
  const pos = await p2.evaluate(() => {
    const list = document.querySelector('#stepList');
    const step = list.querySelector('.step:not(.is-done)');
    const head = step.closest('.dayblock').querySelector('.dayhead');
    return { top: step.getBoundingClientRect().top - list.getBoundingClientRect().top, head: head.offsetHeight, scrolled: list.scrollTop, flash: step.classList.contains('flash') };
  });
  assert.ok(pos.scrolled > 0, 'the list scrolled');
  assert.ok(Math.abs(pos.top - pos.head) <= 2, `step just below its day heading (${pos.top} px, heading ${pos.head} px)`);
  assert.ok(pos.flash, 'the step is highlighted');
  await p2.click('[data-act="edit"]');
  assert.ok(await p2.isHidden('#nextStepBtn'), 'no Næste trin button in edit mode');
  await ctx2.close();
  ok('"Næste trin" scrolls to the first step not crossed out');

  assert.deepEqual(errors, []);
  ok('no console errors');
  await browser.close();
}

main().catch((e) => {
  console.error('FAILED:', e.message);
  process.exit(1);
});
