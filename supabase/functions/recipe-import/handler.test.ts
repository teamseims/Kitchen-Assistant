// Tests for the import function. Run from the repo root:
//   deno test --allow-net --allow-env supabase/functions/recipe-import/
// Claude is replaced by a local mock server, so no API key or network is needed.
import { assert, assertEquals, assertMatch, assertRejects, assertThrows } from 'jsr:@std/assert@1';

Deno.env.set('ANTHROPIC_API_KEY', 'test-key');
Deno.env.set('APP_KEY', 'app-secret');
Deno.env.set('IMPORT_MODEL', 'test-model');
for (const k of ['IMPORT_EFFORT', 'ALLOWED_ORIGINS']) Deno.env.delete(k);
const H = await import('./handler.ts');

const page = (head: string, body = '') => `<!doctype html><html><head><title>Test</title>${head}</head><body>${body}</body></html>`;
const ld = (data: unknown) => `<script type="application/ld+json">${JSON.stringify(data)}</script>`;

Deno.test('JSON-LD recipe inside @graph is found and trimmed', () => {
  const html = page(
    ld({
      '@context': 'https://schema.org',
      '@graph': [
        { '@type': 'WebPage', name: 'Side' },
        {
          '@type': ['Recipe'],
          name: 'Risalamande',
          recipeYield: ['8', '8 personer'],
          recipeIngredient: ['1 l mælk', '180 g grødris'],
          recipeInstructions: [
            { '@type': 'HowToSection', name: 'Dagen før', itemListElement: [{ '@type': 'HowToStep', text: 'Kog grøden.' }] },
          ],
          totalTime: 'PT1H',
          review: [{ '@type': 'Review', reviewBody: 'Lækker' }],
          image: 'x.jpg',
        },
      ],
    }),
  );
  const recipes = H.jsonLdRecipes(html);
  assertEquals(recipes.length, 1);
  assertEquals(recipes[0].name, 'Risalamande');
  assertEquals(recipes[0].recipeIngredient, ['1 l mælk', '180 g grødris']);
  assertEquals(recipes[0].review, undefined);
  assertEquals(recipes[0].image, undefined);
});

Deno.test('broken JSON-LD (raw line breaks, trailing comma) is repaired', () => {
  const raw = '{"@type":"Recipe","name":"Rødkål","recipeIngredient":["1 rødkålshoved",],"recipeInstructions":"Snit kålen.\nKog den."}';
  const html = page(`<script type='application/ld+json'>\n${raw}\n</script>`);
  const recipes = H.jsonLdRecipes(html);
  assertEquals(recipes.length, 1);
  assertEquals(recipes[0].name, 'Rødkål');
});

Deno.test('recipe stubs without ingredients or steps are skipped, duplicates removed', () => {
  const r = { '@type': 'Recipe', name: 'Sovs', recipeIngredient: ['3 dl fond'] };
  const html = page(ld({ '@type': 'ItemList', itemListElement: [{ '@type': 'Recipe', name: 'Kun et link', url: '/x' }] }) + ld(r) + ld([r]));
  const recipes = H.jsonLdRecipes(html);
  assertEquals(recipes.map((x) => x.name), ['Sovs']);
});

Deno.test('JSON-LD with an HTML-encoded plus in the script type (Arla) is found', () => {
  const data = [{ '@context': 'http://schema.org', '@type': 'Recipe', name: 'Risalamande med kirsebærsauce', recipeIngredient: ['1 l mælk'] }, { '@type': 'FAQPage' }];
  const html = page(`<script type="application/ld&#x2B;json">${JSON.stringify(data)}</script>`);
  assertEquals(H.jsonLdRecipes(html).map((r) => r.name), ['Risalamande med kirsebærsauce']);
});

Deno.test('a site name given as the recipe name is replaced by the page title (Valdemarsro)', () => {
  const html = page('<meta property="og:site_name" content="Valdemarsro"><meta property="og:title" content="Risalamande - den bedste opskrift | Valdemarsro">');
  const recipes: Record<string, unknown>[] = [
    { '@type': 'Recipe', name: 'Valdemarsro' },
    { '@type': 'Recipe', name: '', headline: 'Kirsebærsauce' },
    { '@type': 'Recipe', name: 'Andesovs' },
  ];
  H.fixNames(recipes, html, 'www.valdemarsro.dk');
  assertEquals(recipes.map((r) => r.name), ['Risalamande - den bedste opskrift', 'Kirsebærsauce', 'Andesovs']);
  const arla = '<html><head><title>Risalamande med kirseb&#xE6;rsauce | Arla</title></head><body></body></html>';
  assertEquals(H.recipeTitle(arla, H.siteNames(arla, 'www.arla.dk')), 'Risalamande med kirsebærsauce');
});

Deno.test('page text of a DR-style article: recipe part only, no bullets, share links or footer', () => {
  const html = page(
    '<meta property="og:title" content="Risalamande | Opskrifter | DR"><meta property="og:site_name" content="DR">',
    `<header><a>DR forside</a></header><main><h1 itemProp="headline">Risalamande</h1>
     <div itemProp="articleBody" class="body"><div><p>Tidsforbrug: 1 time og 15 min.</p></div>
     <h2>Ingredienser</h2><ul><li><span>•</span><div>90 g grødris</div></li><li><span>•</span><div>6 dl sødmælk</div></li></ul>
     <h2>Fremgangsmåde</h2><p>Bring mælken i kog.</p><p>${'Rør jævnligt. '.repeat(30)}</p><p>Server risalamanden.</p></div>
     <div><button>Facebook</button><div>Kopier Link</div><div>Mere fra dr.dk</div><p>Nyheder</p></div></main><footer>Kontakt DR</footer>`,
  );
  const text = H.pageText(html);
  assertMatch(text, /^Tidsforbrug/);
  assertMatch(text, /Ingredienser\n+90 g grødris\n+6 dl sødmælk\n+Fremgangsmåde/);
  assert(text.endsWith('Server risalamanden.'), text.slice(-80));
  assert(!text.includes('•'));
  assertEquals(H.recipeTitle(html, H.siteNames(html, 'www.dr.dk')), 'Risalamande');
});

Deno.test('page titles: only site names and generic words are cut from the end', () => {
  const t = (title: string, host: string) => {
    const html = `<html><head><title>${title}</title></head><body></body></html>`;
    return H.recipeTitle(html, H.siteNames(html, host));
  };
  assertEquals(t('Risalamande - Drømmen om jul | DR', 'www.dr.dk'), 'Risalamande - Drømmen om jul');
  assertEquals(t('Brunede kartofler - Valdemarsro.dk', 'www.valdemarsro.dk'), 'Brunede kartofler');
  assertEquals(t('Rødkål · Opskrifter · TV 2', 'mad.tv2.dk'), 'Rødkål');
  assertEquals(t('Valdemarsro', 'www.valdemarsro.dk'), 'Valdemarsro');
});

Deno.test('page text: a page wrapped in a form keeps its text, and the article ends at its own closing tag', () => {
  const steps = `<p>${'Kog risene i mælken. '.repeat(20)}</p>`;
  const html = page('', `<form id="aspnetForm"><div class="layout"><article><h2>Ingredienser</h2><ul><li>1 l mælk</li></ul>
    <h2>Fremgangsmåde</h2><div><div>${steps}</div></div></article><article><p>${'Andre læste også om ænder. '.repeat(20)}</p></article></div></form>`);
  const text = H.pageText(html);
  assertMatch(text, /^Ingredienser\n+1 l mælk\n+Fremgangsmåde\n+Kog risene/);
  assert(!text.includes('Andre læste'), text.slice(-100));
});

Deno.test('microdata recipe is read when there is no JSON-LD', () => {
  const html = page(
    '',
    `<nav>Menu</nav><div itemscope itemtype="https://schema.org/Recipe"><h1 itemprop="name">Æblekage &amp; flødeskum</h1>
     <meta itemprop="totalTime" content="PT45M"><ul><li itemprop="recipeIngredient">500 g æbler</li><li itemprop="recipeIngredient">100 g sukker</li></ul>
     <div itemprop="recipeInstructions"><ol><li>Skræl æblerne.</li><li>Kog dem til mos.</li></ol></div></div>`,
  );
  assertEquals(H.jsonLdRecipes(html), []);
  const r = H.microdataRecipe(html);
  assert(r);
  assertEquals(r.name, 'Æblekage & flødeskum');
  assertEquals(r.recipeIngredient, ['500 g æbler', '100 g sukker']);
  assertEquals(r.recipeInstructions, ['Skræl æblerne.', 'Kog dem til mos.']);
  assertEquals(r.totalTime, 'PT45M');
});

Deno.test('page text keeps the article and drops menus and scripts', () => {
  const html = page(
    '<meta property="og:title" content="Brunede kartofler">',
    `<nav>Forside Opskrifter</nav><script>var x = 1;</script><main><h1>Brunede kartofler</h1><p>Smelt sukkeret.</p><p>${'Vend kartoflerne. '.repeat(40)}</p></main><footer>Kontakt</footer>`,
  );
  const text = H.pageText(html);
  assertMatch(text, /^Brunede kartofler\n/);
  assertMatch(text, /Smelt sukkeret\./);
  assert(!text.includes('Forside'));
  assert(!text.includes('var x'));
  assert(!text.includes('Kontakt'));
});

Deno.test('entities are decoded', () => {
  assertEquals(H.decodeEntities('R&oslash;dk&aring;l &frac12; tsk &#8211; &#xe6;'), 'Rødkål ½ tsk – æ');
});

Deno.test('private and local addresses are refused', async () => {
  for (const ip of ['127.0.0.1', '10.1.2.3', '172.20.0.1', '192.168.1.10', '169.254.169.254', '100.64.0.1', '0.0.0.0', '::1', 'fd00::1', 'fe80::1', '::ffff:7f00:1']) {
    assert(H.isPrivateIp(ip), ip);
  }
  for (const ip of ['8.8.8.8', '93.184.216.34', '2a00:1450:4001:80e::200e']) assert(!H.isPrivateIp(ip), ip);
  for (const url of ['http://127.0.0.1/', 'http://localhost/', 'http://[::1]/', 'http://2130706433/', 'http://intranet/', 'http://printer.local/']) {
    await assertRejects(() => H.assertPublic(H.parseTarget(url)), Error, 'offentlige', url);
  }
  assertThrows(() => H.parseTarget('ftp://example.com/'), Error, 'https://');
  assertThrows(() => H.parseTarget('https://example.com:8443/'), Error);
  assertThrows(() => H.parseTarget('https://user:pw@example.com/'), Error);
});

// ---------- the HTTP handler, with a mock of the Claude API ----------

type Seen = { path: string; beta: string | null; body: Record<string, unknown> };
let mockReply: (body: Record<string, unknown>) => Record<string, unknown> = () => ({});
const seen: Seen[] = [];
const mock = Deno.serve({ hostname: '127.0.0.1', port: 0, onListen() {} }, async (req) => {
  const body = await req.json();
  seen.push({ path: new URL(req.url).pathname, beta: req.headers.get('anthropic-beta'), body });
  const extra = mockReply(body);
  if (typeof extra.status === 'number') return Response.json({ type: 'error', error: extra.error }, { status: extra.status });
  return Response.json({
    id: 'msg_test',
    type: 'message',
    role: 'assistant',
    model: body.model,
    stop_reason: 'end_turn',
    stop_sequence: null,
    usage: { input_tokens: 10, output_tokens: 20 },
    ...extra,
  });
});
Deno.env.set('ANTHROPIC_BASE_URL', `http://127.0.0.1:${mock.addr.port}`);

const MENU = {
  fundet: true,
  menu: 'Flæskesteg',
  servering: '2026-12-24T18:30',
  retter: [{ navn: 'Flæskesteg', note: '4 personer', ingredienser: [{ maengde: '2', enhed: 'kg', navn: 'svinekam', note: 'med svær' }], trin: [{ start: '16:00', dag: 0, varighed: 120, tekst: 'Steg stegen.' }] }],
};
const textReply = (obj: unknown, extra: Record<string, unknown> = {}) => () => ({ content: [{ type: 'text', text: JSON.stringify(obj) }], ...extra });

const call = (method: string, path: string, opts: { body?: unknown; headers?: Record<string, string> } = {}) =>
  H.handle(
    new Request(`http://localhost/recipe-import${path}`, {
      method,
      headers: { origin: 'https://teamseims.github.io', 'content-type': 'application/json', ...opts.headers },
      body: opts.body === undefined ? undefined : JSON.stringify(opts.body),
    }),
  );

Deno.test('CORS: the app origin is allowed, other origins are not', async () => {
  const ok = await call('OPTIONS', '');
  assertEquals(ok.status, 204);
  assertEquals(ok.headers.get('access-control-allow-origin'), 'https://teamseims.github.io');
  assertMatch(ok.headers.get('access-control-allow-headers') ?? '', /x-app-key/);
  const other = await call('OPTIONS', '', { headers: { origin: 'https://example.com' } });
  assertEquals(other.headers.get('access-control-allow-origin'), null);
  const local = await call('OPTIONS', '', { headers: { origin: 'http://127.0.0.1:8765' } });
  assertEquals(local.headers.get('access-control-allow-origin'), 'http://127.0.0.1:8765');
});

Deno.test('status says whether Claude can be used with the given app key', async () => {
  assertEquals(await (await call('GET', '?status=1')).json(), { ok: true, claude: false, claudeConfigured: true });
  const withKey = await (await call('GET', '?status=1', { headers: { 'x-app-key': 'app-secret' } })).json();
  assertEquals(withKey.claude, true);
});

Deno.test('text import needs the app key', async () => {
  const res = await call('POST', '', { body: { text: 'Opskrift' }, headers: { 'x-app-key': 'forkert' } });
  assertEquals(res.status, 401);
  assertMatch((await res.json()).error, /app-nøglen/i);
});

Deno.test('text import asks Claude for JSON in the app format', async () => {
  seen.length = 0;
  mockReply = textReply(MENU);
  const res = await call('POST', '', { body: { text: 'Flæskesteg til 4\n2 kg svinekam', serveAt: '2026-12-24T18:30' }, headers: { 'x-app-key': 'app-secret' } });
  assertEquals(res.status, 200);
  const data = await res.json();
  assertEquals(data.source, 'claude');
  assertEquals(data.menu.format, 'koekkenassistent/1');
  assertEquals(data.menu.retter[0].ingredienser[0].maengde, '2');
  assertEquals(seen.length, 1);
  const req = seen[0];
  assertEquals(req.path, '/v1/messages');
  assertMatch(req.beta ?? '', /server-side-fallback-2026-07-01/);
  assertEquals(req.body.model, 'test-model');
  assertEquals(req.body.fallbacks, 'default');
  const oc = req.body.output_config as { effort: string; format: { type: string } };
  assertEquals(oc.effort, 'low');
  assertEquals(oc.format.type, 'json_schema');
  const msg = (req.body.messages as { content: string }[])[0].content;
  assertMatch(msg, /2026-12-24T18:30 \(torsdag\)/);
  assertMatch(msg, /<tekst>\nFlæskesteg til 4/);
});

Deno.test('Claude finding no recipe, or running out of room, gives a clear error', async () => {
  mockReply = textReply({ fundet: false, menu: '', servering: '', retter: [] });
  let res = await call('POST', '', { body: { text: 'Hej' }, headers: { 'x-app-key': 'app-secret' } });
  assertEquals(res.status, 422);
  assertMatch((await res.json()).error, /ingen opskrift/);
  mockReply = textReply(MENU, { stop_reason: 'max_tokens' });
  res = await call('POST', '', { body: { text: 'Lang menu' }, headers: { 'x-app-key': 'app-secret' } });
  assertEquals(res.status, 422);
  assertMatch((await res.json()).error, /for lang/);
});

Deno.test('a model name in IMPORT_MODEL that the API does not know gives a clear error', async () => {
  mockReply = () => ({ status: 404, error: { type: 'not_found_error', message: 'model: test-model' } });
  const res = await call('POST', '', { body: { text: 'Flæskesteg' }, headers: { 'x-app-key': 'app-secret' } });
  assertEquals(res.status, 500);
  assertMatch((await res.json()).error, /IMPORT_MODEL/);
});

Deno.test('links to private addresses and bad requests are refused', async () => {
  let res = await call('POST', '', { body: { url: 'http://127.0.0.1/admin' } });
  assertEquals(res.status, 400);
  assertMatch((await res.json()).error, /offentlige/);
  res = await call('POST', '', { body: { url: 'not a link' } });
  assertEquals(res.status, 400);
  await res.body?.cancel();
  res = await call('POST', '', { body: { foo: 1 } });
  assertEquals(res.status, 400);
  await res.body?.cancel();
  res = await H.handle(new Request('http://localhost/recipe-import', { method: 'POST', body: '{not json' }));
  assertEquals(res.status, 400);
  await res.body?.cancel();
});

Deno.test({
  name: 'stop the mock server',
  fn: async () => {
    await mock.shutdown();
  },
});
