// Example menu shown on first start, so the app can be tried before importing a real one.
// Times are relative to serving at 18:30; dag -1 = the day before.

const SERVE = 18 * 60 + 30;
const at = (day, hm) => {
  const [h, m] = hm.split(':').map(Number);
  return day * 1440 + h * 60 + m - SERVE;
};
const ing = (qty, unit, name, note = '') => ({ qty, unit, name, note });
const step = (day, hm, duration, text) => ({ offset: at(day, hm), duration, text });

export function sampleMenu(now = new Date()) {
  let year = now.getFullYear();
  if (now > new Date(year, 11, 24, 21, 0)) year += 1;
  return {
    title: 'Juleaften',
    serveAt: `${year}-12-24T18:30`,
    example: true,
    dishes: [
      {
        name: 'And',
        ingredients: [
          ing('1', 'stk', 'and', 'ca. 3,5 kg'),
          ing('2', 'stk', 'æbler', 'syrlige'),
          ing('150', 'g', 'svesker', 'uden sten'),
          ing('2', 'kviste', 'timian'),
          ing('', '', 'salt og peber'),
        ],
        steps: [
          step(0, '13:00', 10, 'Tag anden ud af køleskabet. Fjern indmaden, og gem halsen og kråsen til sovsen.'),
          step(0, '14:15', 15, 'Skær æblerne i både. Fyld anden med æbler, svesker og timian, og gnid den med salt og peber.'),
          step(0, '14:30', 5, 'Tænd ovnen på 160 °C.'),
          step(0, '14:45', 180, 'Sæt anden i ovnen på en rist over en bradepande med 1 l vand. Steg den i ca. 3 timer.'),
          step(0, '17:45', 15, 'Skru op på 225 °C, og steg anden sprød i 10-15 minutter.'),
          step(0, '18:00', 20, 'Lad anden hvile under folie. Hæld skyen fra bradepanden i en kande til sovsen.'),
          step(0, '18:20', 10, 'Skær anden ud, og anret den på et varmt fad.'),
        ],
      },
      {
        name: 'Andesovs',
        ingredients: [
          ing('', '', 'halsen og kråsen fra anden'),
          ing('1', 'stk', 'løg'),
          ing('1', 'stk', 'gulerod'),
          ing('3', 'spsk', 'hvedemel'),
          ing('1', 'dl', 'piskefløde'),
          ing('1', 'spsk', 'ribsgelé'),
          ing('', '', 'salt og peber'),
        ],
        steps: [
          step(0, '14:45', 10, 'Brun halsen og kråsen i en gryde. Tilsæt groftskåret løg og gulerod, og brun dem med.'),
          step(0, '14:55', 120, 'Hæld 1 l vand ved, og lad fonden simre under låg i ca. 2 timer.'),
          step(0, '16:55', 5, 'Si fonden, og stil den til side.'),
          step(0, '18:00', 5, 'Skum fedtet af skyen fra anden, og hæld skyen i fonden.'),
          step(0, '18:05', 10, 'Bring sovsen i kog. Jævn med melet rørt ud i lidt koldt vand, og lad den koge igennem i 5 minutter.'),
          step(0, '18:15', 5, 'Smag til med fløde, ribsgelé, salt og peber. Hold sovsen varm.'),
        ],
      },
      {
        name: 'Rødkål',
        ingredients: [
          ing('1', 'stk', 'rødkålshoved', 'ca. 1 kg'),
          ing('50', 'g', 'smør'),
          ing('1', 'dl', 'eddike'),
          ing('150', 'g', 'sukker'),
          ing('2', 'dl', 'ribssaft'),
          ing('1', 'tsk', 'salt'),
        ],
        steps: [
          step(-1, '15:00', 15, 'Fjern de yderste blade, og snit rødkålen fint.'),
          step(-1, '15:15', 10, 'Smelt smørret i en stor gryde, og vend rødkålen i. Tilsæt eddike, sukker, saft og salt.'),
          step(-1, '15:25', 90, 'Lad rødkålen simre under låg i ca. 1½ time. Rør i den en gang imellem.'),
          step(-1, '16:55', 10, 'Smag til med sukker og eddike. Afkøl rødkålen, og stil den på køl.'),
          step(0, '17:45', 30, 'Varm rødkålen op under låg ved svag varme.'),
        ],
      },
      {
        name: 'Brunede kartofler',
        ingredients: [ing('1', 'kg', 'små kartofler'), ing('100', 'g', 'sukker'), ing('50', 'g', 'smør')],
        steps: [
          step(-1, '16:00', 25, 'Kog kartoflerne møre i ca. 20 minutter. Pil dem, og stil dem på køl natten over.'),
          step(0, '18:00', 5, 'Skyl kartoflerne i koldt vand, og lad dem dryppe godt af.'),
          step(0, '18:05', 5, 'Smelt sukkeret på en stor pande ved middel varme, til det er lysebrunt.'),
          step(0, '18:10', 15, 'Tilsæt smørret, og vend kartoflerne i karamellen, til de er blanke og gennemvarme.'),
        ],
      },
      {
        name: 'Risalamande',
        ingredients: [
          ing('1', 'dl', 'grødris'),
          ing('1', 'l', 'sødmælk'),
          ing('1', 'stk', 'vaniljestang'),
          ing('2', 'spsk', 'sukker'),
          ing('100', 'g', 'mandler'),
          ing('3', 'dl', 'piskefløde'),
          ing('1', 'glas', 'kirsebærsauce'),
          ing('1', 'stk', 'hel mandel', 'til mandelgaven'),
        ],
        steps: [
          step(-1, '14:00', 5, 'Kog risene i 1 dl vand i 2 minutter.'),
          step(-1, '14:05', 40, 'Tilsæt mælk og den flækkede vaniljestang, og lad grøden simre under låg i ca. 35 minutter. Rør jævnligt.'),
          step(-1, '14:45', 10, 'Rør sukkeret i, afkøl grøden, og stil den på køl til næste dag.'),
          step(0, '16:00', 15, 'Skold og pil mandlerne, og hak dem groft. Gem én hel mandel.'),
          step(0, '19:30', 10, 'Pisk fløden til let skum, og vend den i grøden med de hakkede mandler og den hele mandel.'),
          step(0, '19:40', 10, 'Varm kirsebærsaucen, og server risalamanden.'),
        ],
      },
    ],
  };
}
