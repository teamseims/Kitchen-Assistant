import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as P from '../js/parse.js';

const ing = (line) => {
  const r = P.parseIngredientLine(line);
  return [r.qty, r.unit, r.name, r.note];
};

test('ingredient lines', () => {
  assert.deepEqual(ing('250 g smør, blødt'), ['250', 'g', 'smør', 'blødt']);
  assert.deepEqual(ing('1 and (ca. 3,5 kg)'), ['1', '', 'and', 'ca. 3,5 kg']);
  assert.deepEqual(ing('2 spsk. sukker'), ['2', 'spsk', 'sukker', '']);
  assert.deepEqual(ing('½ tsk salt'), ['½', 'tsk', 'salt', '']);
  assert.deepEqual(ing('1 1/2 dl fløde'), ['1½', 'dl', 'fløde', '']);
  assert.deepEqual(ing('1,5 kg kartofler'), ['1,5', 'kg', 'kartofler', '']);
  assert.deepEqual(ing('1.5 l mælk'), ['1,5', 'l', 'mælk', '']);
  assert.deepEqual(ing('2-3 æbler'), ['2-3', '', 'æbler', '']);
  assert.deepEqual(ing('3 fed hvidløg, hakket'), ['3', 'fed', 'hvidløg', 'hakket']);
  assert.deepEqual(ing('salt og peber'), ['', '', 'salt og peber', '']);
  assert.deepEqual(ing('en knivspids salt'), ['1', 'knivspids', 'salt', '']);
  assert.deepEqual(ing('250g mel'), ['250', 'g', 'mel', '']);
  assert.deepEqual(ing('ca. 1 kg rødkål'), ['ca. 1', 'kg', 'rødkål', '']);
  assert.deepEqual(ing('- [ ] 2 æg'), ['2', '', 'æg', '']);
  assert.deepEqual(ing('1 dåse hakkede tomater (400 g)'), ['1', 'dåse', 'hakkede tomater', '400 g']);
  assert.deepEqual(ing('Timian, frisk'), ['', '', 'Timian, frisk', '']);
});

test('durations in step text', () => {
  assert.equal(P.estimateDuration('Steg i 1 time og 15 min.'), 75);
  assert.equal(P.estimateDuration('Bag i 25-30 minutter'), 30);
  assert.equal(P.estimateDuration('Lad hvile i et kvarter'), 15);
  assert.equal(P.estimateDuration('Kog i 1½ time'), 90);
  assert.equal(P.estimateDuration('Steg i halvanden time'), 90);
  assert.equal(P.estimateDuration('Simrer i tre kvarter'), 45);
  assert.equal(P.estimateDuration('Steg ved 200 grader i 45 minutter'), 45);
  assert.equal(P.estimateDuration('Stil på køl natten over'), 480);
  assert.equal(P.estimateDuration('Kog 2 timer ved 120 grader og derefter 30 min ved 200'), 150);
  assert.equal(P.estimateDuration('Skær i 2 cm tern'), null);
  assert.equal(P.estimateDuration('Tilsæt 1 tsk salt'), null);
  assert.equal(P.estimateDuration('Pisk i 30 sekunder'), 1);
});

test('ISO durations and duration specs', () => {
  assert.equal(P.parseIsoDuration('PT1H30M'), 90);
  assert.equal(P.parseIsoDuration('PT45M'), 45);
  assert.equal(P.parseIsoDuration('P0DT2H'), 120);
  assert.equal(P.parseIsoDuration('P0Y0M0DT1H0M0S'), 60);
  assert.equal(P.parseIsoDuration('PT0S'), null);
  assert.equal(P.parseIsoDuration(''), null);
  assert.equal(P.parseDurationSpec(15), 15);
  assert.equal(P.parseDurationSpec('1:30'), 90);
  assert.equal(P.parseDurationSpec('20 min'), 20);
  assert.equal(P.parseDurationSpec('PT2H'), 120);
  assert.equal(P.parseDurationSpec(0), 0);
});

test('schema.org recipe inside @graph', () => {
  const ld = {
    '@context': 'https://schema.org',
    '@graph': [
      { '@type': 'WebPage', name: 'Side' },
      {
        '@type': 'Recipe',
        name: 'Brunede kartofler',
        recipeYield: ['4', '4 personer'],
        totalTime: 'PT40M',
        recipeIngredient: ['1 kg små kartofler', '100 g sukker', '50 g smør'],
        recipeInstructions: [
          { '@type': 'HowToStep', text: 'Kog kartoflerne i 20 minutter.' },
          { '@type': 'HowToStep', text: 'Smelt sukkeret på en pande.' },
          { '@type': 'HowToStep', text: 'Tilsæt smør og kartofler, og vend dem i 10 min.' },
        ],
      },
    ],
  };
  const r = P.parseImportObject(ld, { serveAt: '2026-12-24T18:30' });
  assert.equal(r.dishes.length, 1);
  const d = r.dishes[0];
  assert.equal(d.name, 'Brunede kartofler');
  assert.equal(d.note, 'Portioner: 4');
  assert.equal(d.ingredients.length, 3);
  assert.deepEqual(d.steps.map((s) => s.duration), [20, 10, 10]);
  assert.deepEqual(d.steps.map((s) => s.offset), [-40, -20, -10]);
  assert.deepEqual(d.steps.map((s) => !!s.est), [false, true, false]);
});

test('schema.org sections, string instructions, entities and group labels', () => {
  const r = P.recipeFromSchema({
    '@type': ['Recipe'],
    name: 'And &amp; sovs',
    recipeIngredient: ['Til anden:', '1 and', 'Til sovsen:', '2 dl fløde'],
    recipeInstructions: [
      { '@type': 'HowToSection', name: 'Anden', itemListElement: [{ '@type': 'HowToStep', text: 'Steg anden i 3 timer.' }] },
      { '@type': 'HowToSection', name: 'Sovs', itemListElement: [{ '@type': 'HowToStep', text: 'Kog sovsen i 10 min.' }] },
    ],
  });
  assert.equal(r.name, 'And & sovs');
  assert.deepEqual(r.ingredients.map((i) => [i.name, i.note]), [['and', 'til anden'], ['fløde', 'til sovsen']]);
  assert.deepEqual(r.steps.map((s) => s.text), ['Anden: Steg anden i 3 timer.', 'Sovs: Kog sovsen i 10 min.']);

  const s = P.recipeFromSchema({ '@type': 'Recipe', name: 'X', recipeInstructions: '<p>1. Tænd ovnen på 200 grader. 2. Bland mel og sukker. 3. Bag i 20 min.</p>' });
  assert.deepEqual(s.steps.map((x) => x.text), ['Tænd ovnen på 200 grader.', 'Bland mel og sukker.', 'Bag i 20 min.']);
});

test('Claude JSON format with clock times and the day before', () => {
  const text = `Her er din menu:

\`\`\`json
{
  "format": "koekkenassistent/1",
  "menu": "Juleaften",
  "servering": "2026-12-24T18:30",
  "retter": [
    {
      "navn": "And",
      "ingredienser": [ { "mængde": "1", "enhed": "stk", "navn": "and", "note": "ca. 3,5 kg" }, "250 g smør" ],
      "trin": [
        { "start": "15:00", "dag": -1, "varighed": 20, "tekst": "Gør anden klar." },
        { "start": "14:45", "dag": 0, "varighed": 180, "tekst": "Steg anden." },
        { "tekst": "Skær anden ud.", "varighed": 10 }
      ]
    }
  ]
}
\`\`\`
God fornøjelse!`;
  const r = P.parseImport(text, { serveAt: '2026-12-24T18:00' });
  assert.equal(r.source, 'json');
  assert.equal(r.title, 'Juleaften');
  assert.equal(r.serveAt, '2026-12-24T18:30');
  const d = r.dishes[0];
  assert.deepEqual(d.ingredients[1], { qty: '250', unit: 'g', name: 'smør', note: '' });
  assert.deepEqual(d.steps.map((s) => s.offset), [-1650, -225, -45]);
  assert.deepEqual(d.steps.map((s) => s.duration), [20, 180, 10]);
});

test('JSON with English keys and relative times', () => {
  const r = P.parseImport('{"dishes":[{"name":"Sauce","ingredients":[{"amount":2,"unit":"dl","name":"cream"}],"steps":[{"text":"Simmer","offset":"-0:30","duration":"20 min"}]}]}', { serveAt: '2026-12-24T18:30' });
  const d = r.dishes[0];
  assert.equal(d.name, 'Sauce');
  assert.equal(d.ingredients[0].qty, '2');
  assert.equal(d.steps[0].offset, -30);
  assert.equal(d.steps[0].duration, 20);
});

test('backup of the whole menu is recognised', () => {
  const r = P.parseImport(JSON.stringify({ v: 1, menu: { title: 'Min menu', serveAt: '2026-12-24T18:30', dishes: [{ name: 'A', steps: [], ingredients: [] }] } }));
  assert.equal(r.kind, 'backup');
  assert.equal(r.dishes.length, 1);
});

test('markdown recipe text from a chat', () => {
  const text = `# Brunede kartofler

**Ingredienser:**
- 1 kg små kartofler
- 100 g sukker
- 50 g smør

**Fremgangsmåde:**
1. Kog kartoflerne i 20 minutter, og pil dem.
2. Smelt sukkeret på en pande, til det er gyldent.
3. Tilsæt smørret, og vend kartoflerne i karamellen i 10 minutter.

**Tips:** Brug kolde kartofler.`;
  const r = P.parseImport(text, { serveAt: '2026-12-24T18:30' });
  assert.equal(r.source, 'text');
  assert.equal(r.dishes.length, 1);
  const d = r.dishes[0];
  assert.equal(d.name, 'Brunede kartofler');
  assert.equal(d.ingredients.length, 3);
  assert.equal(d.steps.length, 3);
  assert.deepEqual(d.steps.map((s) => s.duration), [20, 5, 10]);
  assert.equal(d.steps.at(-1).offset, -10);
});

test('several plain-text recipes without markdown', () => {
  const text = `Rødkål
Ingredienser
1 rødkål
1 dl eddike
Fremgangsmåde
1. Snit rødkålen.
2. Kog den i 1 time.

Risalamande
Ingredienser til 4 personer
1 dl grødris
1 l mælk
Fremgangsmåde
1. Kog grøden i 40 minutter.`;
  const r = P.parseRecipeText(text, { serveAt: '2026-12-24T18:30' });
  assert.deepEqual(r.dishes.map((d) => d.name), ['Rødkål', 'Risalamande']);
  assert.deepEqual(r.dishes.map((d) => d.ingredients.length), [2, 2]);
  assert.deepEqual(r.dishes.map((d) => d.steps.length), [2, 1]);
});

test('timeline with clock times and a day-before heading', () => {
  const text = `## Dagen før
- 15:00 Lav risalamande-grøden (40 min)
## Juleaften
- 14:45 Sæt anden i ovnen
- kl. 17.45 Skru op for ovnen`;
  const r = P.parseRecipeText(text, { serveAt: '2026-12-24T18:30' });
  const offsets = r.dishes.flatMap((d) => d.steps.map((s) => s.offset));
  assert.deepEqual(offsets, [-1650, -225, -45]);
});

test('extractJson ignores text that is not JSON', () => {
  assert.equal(P.extractJson('- [ ] 2 æg\n- [x] mel'), undefined);
  assert.deepEqual(P.extractJson('svar: {"a": 1} slut'), { a: 1 });
});

test('import service reply: Claude menu with ASCII keys, and microdata recipe', () => {
  const ctx = { serveAt: '2026-12-24T18:30' };
  const menu = {
    format: 'koekkenassistent/1',
    menu: 'Flæskesteg',
    servering: '2026-12-24T19:00',
    retter: [
      {
        navn: 'Flæskesteg',
        note: '4 personer',
        ingredienser: [{ maengde: '2', enhed: 'kg', navn: 'svinekam', note: 'med svær' }, { maengde: '', enhed: '', navn: 'salt', note: '' }],
        trin: [
          { start: '16:00', dag: 0, varighed: 120, tekst: 'Steg stegen ved 200 °C.' },
          { start: '18:00', dag: 0, varighed: 20, tekst: 'Lad stegen hvile.' },
        ],
      },
    ],
  };
  const p = P.parseImportObject(menu, ctx);
  assert.equal(p.title, 'Flæskesteg');
  assert.equal(p.serveAt, '2026-12-24T19:00');
  const d = p.dishes[0];
  assert.equal(d.note, '4 personer');
  assert.deepEqual(d.ingredients.map((i) => [i.qty, i.unit, i.name, i.note]), [['2', 'kg', 'svinekam', 'med svær'], ['', '', 'salt', '']]);
  assert.deepEqual(d.steps.map((s) => [s.offset, s.duration, s.text]), [[-180, 120, 'Steg stegen ved 200 °C.'], [-60, 20, 'Lad stegen hvile.']]);

  const micro = { '@type': 'Recipe', name: 'Æblekage', recipeIngredient: ['500 g æbler'], recipeInstructions: ['Skræl æblerne.', 'Kog dem til mos.'], totalTime: 'PT45M' };
  const m = P.parseImportObject({ '@graph': [micro] }, ctx);
  assert.equal(m.dishes[0].name, 'Æblekage');
  assert.deepEqual(m.dishes[0].steps.map((s) => s.text), ['Skræl æblerne.', 'Kog dem til mos.']);
});

test('recipe page text without recipe data (DR style)', () => {
  const text = `Tidsforbrug: 1 time og 15 min. Mængde: 4 pers. Sværhedsgrad: Nem
Ingredienser
•
90 g grødris
•
6 dl sødmælk
•
1 knivspids salt
•
2 dl piskefløde
•
50 g smuttede mandler
•
2 spsk. flormelis
•
1 stk. vaniljestang
Fremgangsmåde
Bring mælken i kog i en tykbundet gryde og tilsæt grødrisene. Skru ned for varmen og lad risen koge i cirka 45 minutter under låg.
Smag til med en knivspids salt, når risengrøden er færdig, og lad grøden køle helt ned.
Hak de smuttede mandler.
Pisk fløden til en meget let flødeskum.
Vend forsigtigt det letpiskede flødeskum i din risengrød.`;
  const p = P.parseRecipeText(text, { serveAt: '2026-12-24T18:30' });
  assert.equal(p.dishes.length, 1);
  const d = p.dishes[0];
  assert.equal(d.ingredients.length, 7);
  assert.deepEqual(d.ingredients.map((i) => [i.qty, i.unit, i.name]).slice(0, 2), [['90', 'g', 'grødris'], ['6', 'dl', 'sødmælk']]);
  assert.equal(d.steps.length, 5);
  assert.equal(d.steps[0].duration, 45);
  // "lad grøden køle helt ned" has no time: guessed as a wait, not the 5-minute default
  assert.equal(d.steps[1].duration, 60);
  assert.equal(d.steps[1].est, true);
  assert.equal(d.steps[2].duration, 5);
});

test('search-engine taglines are dropped from recipe names', () => {
  assert.equal(P.shortName('Risalamande - Opskrift på den bedste ris a la mande til jul'), 'Risalamande');
  assert.equal(P.shortName('Brunede kartofler | Nem opskrift'), 'Brunede kartofler');
  assert.equal(P.shortName('Opskrift på risalamande'), 'Opskrift på risalamande');
  assert.equal(P.shortName('Andesteg - langtidsstegt'), 'Andesteg - langtidsstegt');
  const r = P.recipeFromSchema({ name: 'Risalamande - Opskrift på den bedste ris a la mande til jul', recipeIngredient: ['1 l mælk'] });
  assert.equal(r.name, 'Risalamande');
});

test('waiting steps without a time get a rough guess', () => {
  const steps = [
    { text: 'Lad dejen hæve et lunt sted.', duration: null },
    { text: 'Lad kødet hvile under folie.', duration: null },
    { text: 'Afkøl kagen på en rist.', duration: null },
    { text: 'Træk skindet af.', duration: null },
    { text: 'Lad saucen trække.', duration: null },
  ];
  P.fillDurations(steps, null);
  assert.deepEqual(steps.map((s) => s.duration), [45, 15, 60, 5, 15]);
  assert.ok(steps.every((s) => s.est));
});
