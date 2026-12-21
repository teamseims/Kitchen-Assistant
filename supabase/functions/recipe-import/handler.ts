// Supabase Edge Function "recipe-import" for Køkkenassistent.
//
// The app cannot read other websites from the browser (CORS), so this function fetches the
// recipe page and returns the recipe data that the page carries for search engines
// (schema.org/Recipe as JSON-LD or microdata). The app turns that into dishes and steps.
// If Claude is set up, pages without that data, and pasted text, are read by Claude.
//
//   GET  ?status=1           -> { ok, claude, claudeConfigured }
//   GET  ?url=<link>         -> same as POST { url } but never uses Claude (for testing)
//   POST { url, serveAt? }   -> { recipes: [schema.org Recipe], source: "jsonld" | "microdata", url }
//                               or { menu, source: "claude", url } when Claude read the page
//                               or { text, title, source: "text", url } with the page's main text,
//                               for the app's own text reader, when there is no recipe data and no Claude
//   POST { text, serveAt? }  -> { menu, source: "claude" }
//   Errors                   -> { error: "<Danish message for the user>" } with a 4xx/5xx status
//
// Secrets (Supabase dashboard > Edge Functions > Secrets). All are optional. Claude is used only
// when the first three are set:
//   ANTHROPIC_API_KEY  the Anthropic API key
//   APP_KEY            a password the app sends in x-app-key, so strangers cannot spend the API credit
//   IMPORT_MODEL       the Claude model ID, from the model overview in Anthropic's documentation
//   IMPORT_EFFORT      default low (low | medium | high); higher is slower
//   ALLOWED_ORIGINS    comma-separated browser origins, default https://teamseims.github.io
//                      (http://localhost and http://127.0.0.1 are always allowed for testing)
//
// Deploy with JWT verification off (the app sends no Supabase token):
//   supabase functions deploy recipe-import --no-verify-jwt
// Tests: deno test --allow-net --allow-env supabase/functions/recipe-import/

import Anthropic from 'npm:@anthropic-ai/sdk@1.23.0';

const ANTHROPIC_API_KEY = Deno.env.get('ANTHROPIC_API_KEY') ?? '';
const APP_KEY = Deno.env.get('APP_KEY') ?? '';
const CLAUDE_MODEL = (Deno.env.get('IMPORT_MODEL') ?? '').trim();
const EFFORTS = ['low', 'medium', 'high', 'xhigh', 'max'] as const;
type Effort = (typeof EFFORTS)[number];
const CLAUDE_EFFORT: Effort = (EFFORTS as readonly string[]).includes(Deno.env.get('IMPORT_EFFORT') ?? '')
  ? (Deno.env.get('IMPORT_EFFORT') as Effort)
  : 'low';
const ORIGINS = (Deno.env.get('ALLOWED_ORIGINS') || 'https://teamseims.github.io')
  .split(',')
  .map((s) => s.trim().replace(/\/$/, ''))
  .filter(Boolean);

const MAX_BODY_BYTES = 1_000_000;
const MAX_PAGE_BYTES = 3_000_000;
const PAGE_TIMEOUT_MS = 15_000;
const MAX_TEXT_CHARS = 150_000;
// Supabase ends a request after 150 s on the free plan, so Claude gets 130 s at most.
const CLAUDE_DEADLINE_MS = 130_000;
const USER_AGENT = 'Mozilla/5.0 (compatible; Koekkenassistent/1.0; +https://teamseims.github.io/Kitchen-Assistant/)';
const USE_TEXT_TAB = 'Kopiér opskriften, og brug fanen "Fra Claude eller tekst".';

class HttpError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

// ---------- HTTP plumbing ----------

function originAllowed(origin: string): boolean {
  if (!origin) return false;
  if (ORIGINS.includes(origin)) return true;
  return /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin);
}

function corsHeaders(origin: string): Record<string, string> {
  const h: Record<string, string> = { Vary: 'Origin' };
  if (originAllowed(origin)) {
    h['Access-Control-Allow-Origin'] = origin;
    h['Access-Control-Allow-Methods'] = 'GET, POST, OPTIONS';
    h['Access-Control-Allow-Headers'] = 'content-type, x-app-key, authorization, apikey, x-client-info';
    h['Access-Control-Max-Age'] = '86400';
  }
  return h;
}

function reply(data: unknown, status: number, cors: Record<string, string>): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { ...cors, 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' },
  });
}

function sameSecret(a: string, b: string): boolean {
  const x = new TextEncoder().encode(a);
  const y = new TextEncoder().encode(b);
  let diff = x.length ^ y.length;
  for (let i = 0; i < Math.max(x.length, y.length); i++) diff |= (x[i] ?? 0) ^ (y[i] ?? 0);
  return diff === 0;
}

const claudeConfigured = () => Boolean(ANTHROPIC_API_KEY && APP_KEY && CLAUDE_MODEL);
const claudeAllowed = (req: Request) => claudeConfigured() && sameSecret(req.headers.get('x-app-key') ?? '', APP_KEY);

function validServeAt(v: unknown): string {
  return typeof v === 'string' && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(v) ? v : '';
}

// ---------- fetching a page safely ----------

function parseTarget(raw: string): URL {
  let url: URL;
  try {
    url = new URL(raw.trim());
  } catch {
    throw new HttpError(400, 'Linket kunne ikke læses. Det skal starte med https://');
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') throw new HttpError(400, 'Linket skal starte med https:// eller http://');
  if (url.username || url.password) throw new HttpError(400, 'Linket må ikke indeholde brugernavn eller adgangskode.');
  if (url.port && url.port !== '80' && url.port !== '443') throw new HttpError(400, 'Appen henter kun almindelige websider.');
  url.hash = '';
  return url;
}

const notPublic = () => new HttpError(400, 'Appen henter kun almindelige, offentlige websider.');

function isPrivateIp(ip: string): boolean {
  const s = ip.toLowerCase();
  const v4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(s);
  if (v4) {
    const a = +v4[1];
    const b = +v4[2];
    return (
      a === 0 || a === 10 || a === 127 || a >= 224 ||
      (a === 100 && b >= 64 && b <= 127) ||
      (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) ||
      (a === 192 && b === 0) ||
      (a === 198 && (b === 18 || b === 19))
    );
  }
  if (s.includes(':')) {
    return s === '::' || s === '::1' || /^f[cd]/.test(s) || /^fe[89ab]/.test(s) || s.startsWith('::ffff:') || s.startsWith('64:ff9b:');
  }
  return true;
}

async function lookup(host: string): Promise<string[]> {
  const resolve = (Deno as unknown as { resolveDns?: (h: string, t: string) => Promise<string[]> }).resolveDns?.bind(Deno);
  if (typeof resolve !== 'function') return [];
  let timer: ReturnType<typeof setTimeout> | undefined;
  const giveUp = new Promise<string[][]>((ok) => {
    timer = setTimeout(() => ok([]), 3000);
  });
  const both = Promise.all(['A', 'AAAA'].map((t) => resolve(host, t).catch(() => [] as string[])));
  try {
    return (await Promise.race([both, giveUp])).flat();
  } finally {
    clearTimeout(timer);
  }
}

async function assertPublic(url: URL): Promise<void> {
  const host = url.hostname.replace(/^\[|\]$/g, '').toLowerCase();
  const isIp = /^\d{1,3}(\.\d{1,3}){3}$/.test(host) || host.includes(':');
  if (isIp) {
    if (isPrivateIp(host)) throw notPublic();
    return;
  }
  if (!host.includes('.') || /(^|\.)(localhost|local|internal|intranet|lan|home|corp|localdomain)$/.test(host)) throw notPublic();
  // DNS check against names that point into a private network. If the runtime has no DNS
  // lookup, the checks above still stop the obvious cases.
  const ips = await lookup(host);
  if (ips.some(isPrivateIp)) throw notPublic();
}

async function readCapped(res: Response, max: number): Promise<Uint8Array> {
  const reader = res.body?.getReader();
  if (!reader) return new Uint8Array();
  const chunks: Uint8Array[] = [];
  let size = 0;
  while (size < max) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
    size += value.length;
  }
  if (size >= max) await reader.cancel().catch(() => {});
  const out = new Uint8Array(Math.min(size, max));
  let at = 0;
  for (const c of chunks) {
    const n = Math.min(c.length, out.length - at);
    out.set(c.subarray(0, n), at);
    at += n;
    if (at >= out.length) break;
  }
  return out;
}

function decodePage(bytes: Uint8Array, contentType: string): string {
  let charset = /charset=["']?([\w-]+)/i.exec(contentType)?.[1];
  if (!charset) {
    const head = new TextDecoder('windows-1252').decode(bytes.subarray(0, 4096));
    charset = /<meta[^>]+charset=["']?([\w-]+)/i.exec(head)?.[1];
  }
  try {
    return new TextDecoder(charset || 'utf-8').decode(bytes);
  } catch {
    return new TextDecoder('utf-8').decode(bytes);
  }
}

async function fetchPage(start: URL): Promise<{ html: string; url: URL }> {
  const signal = AbortSignal.timeout(PAGE_TIMEOUT_MS);
  let url = start;
  for (let hop = 0; hop < 6; hop++) {
    await assertPublic(url);
    let res: Response;
    try {
      res = await fetch(url, {
        redirect: 'manual',
        signal,
        headers: {
          'User-Agent': USER_AGENT,
          Accept: 'text/html,application/xhtml+xml;q=0.9,*/*;q=0.5',
          'Accept-Language': 'da-DK,da;q=0.9,en;q=0.6',
        },
      });
    } catch {
      if (signal.aborted) throw new HttpError(504, 'Siden svarede ikke i tide. Prøv igen.');
      throw new HttpError(502, 'Kunne ikke hente siden. Tjek linket.');
    }
    if (res.status >= 300 && res.status < 400) {
      const location = res.headers.get('location');
      await res.body?.cancel().catch(() => {});
      if (!location) throw new HttpError(502, 'Siden sendte videre uden at sige hvorhen.');
      url = parseTarget(new URL(location, url).href);
      continue;
    }
    if (!res.ok) {
      await res.body?.cancel().catch(() => {});
      if (res.status === 404 || res.status === 410) throw new HttpError(404, 'Siden findes ikke. Tjek linket.');
      if ([401, 403, 429, 451, 503].includes(res.status)) {
        throw new HttpError(502, `Siden ville ikke lade appen hente opskriften (fejl ${res.status}). ${USE_TEXT_TAB}`);
      }
      throw new HttpError(502, `Siden svarede med fejl ${res.status}.`);
    }
    const type = (res.headers.get('content-type') || '').toLowerCase();
    if (type && !/(html|xml|text\/plain|json)/.test(type)) {
      await res.body?.cancel().catch(() => {});
      throw new HttpError(415, `Linket peger ikke på en webside. ${USE_TEXT_TAB}`);
    }
    let bytes: Uint8Array;
    try {
      bytes = await readCapped(res, MAX_PAGE_BYTES);
    } catch {
      throw new HttpError(signal.aborted ? 504 : 502, signal.aborted ? 'Siden svarede ikke i tide. Prøv igen.' : 'Siden blev afbrudt under hentningen. Prøv igen.');
    }
    return { html: decodePage(bytes, type), url };
  }
  throw new HttpError(502, 'Siden sendte videre for mange gange.');
}

// ---------- HTML helpers ----------

const ENTITIES: Record<string, string> = {
  amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', shy: '',
  aelig: 'æ', oslash: 'ø', aring: 'å', AElig: 'Æ', Oslash: 'Ø', Aring: 'Å',
  auml: 'ä', ouml: 'ö', uuml: 'ü', Auml: 'Ä', Ouml: 'Ö', Uuml: 'Ü', eacute: 'é', egrave: 'è', szlig: 'ß',
  frac12: '½', frac14: '¼', frac34: '¾', deg: '°', ndash: '–', mdash: '—', hellip: '…', times: '×', middot: '·',
  rsquo: '’', lsquo: '‘', rdquo: '”', ldquo: '“', laquo: '«', raquo: '»', bull: '•', copy: '©', reg: '®', trade: '™',
};

function decodeEntities(s: string): string {
  return s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+\d*);/gi, (m, e: string) => {
    if (e[0] === '#') {
      const code = e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      try {
        return Number.isFinite(code) && code > 0 ? String.fromCodePoint(code) : m;
      } catch {
        return m;
      }
    }
    return ENTITIES[e] ?? ENTITIES[e.toLowerCase()] ?? m;
  });
}

const BLOCK_TAGS = 'p|div|li|ul|ol|h[1-6]|tr|table|section|article|header|footer|blockquote|dd|dt|dl|figure|figcaption|main';

function htmlToText(html: string): string {
  const text = html
    .replace(/<(script|style|noscript|svg|template|iframe)\b[\s\S]*?<\/\1\s*>/gi, ' ')
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(new RegExp(`<\\/?(?:${BLOCK_TAGS})\\b[^>]*>`, 'gi'), '\n')
    .replace(/<[^>]+>/g, ' ');
  return decodeEntities(text)
    .replace(/[ \t\u00a0\r\f\v]+/g, ' ')
    .replace(/ *\n */g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

const squash = (s: string) => s.toLowerCase().replace(/[^a-z0-9æøåäöü]/g, '');

// Names a page uses for its site: the domain ("valdemarsro", "tv2") and og:site_name.
function siteNames(html: string, host: string): string[] {
  const labels = host.replace(/^www\./, '').split('.');
  const names = [labels[0], labels[labels.length - 2] ?? ''];
  const site =
    /<meta[^>]+property=["']og:site_name["'][^>]*content=["']([^"']+)["']/i.exec(html)?.[1] ??
    /<meta[^>]+content=["']([^"']+)["'][^>]*property=["']og:site_name["']/i.exec(html)?.[1];
  if (site) names.push(decodeEntities(site));
  return names.map(squash).filter(Boolean);
}

// The page title without trailing parts like " | Opskrifter | DR" or " - Valdemarsro.dk".
function recipeTitle(html: string, sites: string[]): string {
  const parts = pageTitle(html).split(/\s+[|–—·•-]\s+/);
  const isSuffix = (p: string) => {
    const q = squash(p.trim().replace(/\.(dk|com|net|org|nu|no|se|de|eu|co\.uk)$/i, ''));
    return /^(opskrift|opskrifter|recipe|recipes|mad|madopskrifter)$/.test(q) || sites.includes(q);
  };
  while (parts.length > 1 && isSuffix(parts[parts.length - 1])) parts.pop();
  return parts.join(' - ').trim();
}

// Some pages give the site name as the recipe name; use the headline or page title instead.
function fixNames(recipes: Record<string, unknown>[], html: string, host: string): void {
  const sites = siteNames(html, host);
  const usable = (v: unknown) => typeof v === 'string' && v.trim() !== '' && !sites.includes(squash(v));
  for (const r of recipes) {
    if (usable(r.name)) continue;
    const better = usable(r.headline) ? String(r.headline) : recipeTitle(html, sites);
    if (better) r.name = better;
  }
}

function pageTitle(html: string): string {
  const og =
    /<meta[^>]+property=["']og:title["'][^>]*content=["']([^"']+)["']/i.exec(html)?.[1] ??
    /<meta[^>]+content=["']([^"']+)["'][^>]*property=["']og:title["']/i.exec(html)?.[1];
  const title = og ?? /<title[^>]*>([\s\S]*?)<\/title>/i.exec(html)?.[1] ?? '';
  return decodeEntities(title).replace(/\s+/g, ' ').trim();
}

// ---------- schema.org recipe data ----------

const KEEP = [
  '@type', 'name', 'headline', 'description', 'recipeYield', 'yield', 'recipeIngredient', 'ingredients',
  'recipeInstructions', 'totalTime', 'prepTime', 'cookTime', 'performTime',
];

function parseJsonLoose(raw: string): unknown {
  const s = raw.trim().replace(/^<!\[CDATA\[/, '').replace(/\]\]>$/, '').replace(/^<!--/, '').replace(/-->$/, '').trim();
  const attempts = [
    s,
    s.replace(/[\u0000-\u001f]+/g, ' '), // raw line breaks inside strings
    s.replace(/[\u0000-\u001f]+/g, ' ').replace(/,\s*([}\]])/g, '$1'), // trailing commas
  ];
  for (const a of attempts) {
    try {
      return JSON.parse(a);
    } catch {
      // try the next repair
    }
  }
  return undefined;
}

function isRecipeType(t: unknown): boolean {
  const types = Array.isArray(t) ? t : [t];
  return types.some((x) => typeof x === 'string' && /(^|[/#:])Recipe$/i.test(x.trim()));
}

function collectRecipes(node: unknown, out: Record<string, unknown>[], depth = 0): void {
  if (depth > 10 || !node || typeof node !== 'object') return;
  if (Array.isArray(node)) {
    for (const n of node) collectRecipes(n, out, depth + 1);
    return;
  }
  const o = node as Record<string, unknown>;
  if (isRecipeType(o['@type'])) {
    out.push(o);
    return;
  }
  for (const k of ['@graph', 'mainEntity', 'mainEntityOfPage', 'itemListElement', 'item', 'hasPart', 'about', 'subjectOf']) {
    collectRecipes(o[k], out, depth + 1);
  }
}

function hasContent(r: Record<string, unknown>): boolean {
  const filled = (v: unknown) => (Array.isArray(v) ? v.length > 0 : typeof v === 'string' ? v.trim().length > 0 : v != null);
  return filled(r.recipeIngredient) || filled(r.ingredients) || filled(r.recipeInstructions);
}

function slim(r: Record<string, unknown>): Record<string, unknown> {
  const o: Record<string, unknown> = {};
  for (const k of KEEP) if (r[k] != null) o[k] = r[k];
  return o;
}

function jsonLdRecipes(html: string): Record<string, unknown>[] {
  const found: Record<string, unknown>[] = [];
  // Some sites write the type as application/ld&#x2B;json.
  const re = /<script\b[^>]*type\s*=\s*["']?application\/ld(?:\+|&#x2b;|&#43;|&plus;)json["']?[^>]*>([\s\S]*?)<\/script\s*>/gi;
  for (const m of html.matchAll(re)) {
    const data = parseJsonLoose(m[1]);
    if (data !== undefined) collectRecipes(data, found);
  }
  const seen = new Set<string>();
  const out: Record<string, unknown>[] = [];
  for (const r of found) {
    if (!hasContent(r)) continue;
    const key = `${String(r.name ?? '')}|${JSON.stringify(r.recipeIngredient ?? r.ingredients ?? '').length}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(slim(r));
  }
  return out;
}

// Microdata (itemprop attributes) for older pages without JSON-LD. Regex-based, so nested
// elements of the same tag can cut a value short; good enough as a fallback.
function propValues(html: string, prop: string): string[] {
  const out: string[] = [];
  const re = new RegExp(`<([a-z][a-z0-9]*)\\b([^>]*\\bitemprop=["'][^"']*\\b${prop}\\b[^"']*["'][^>]*)>`, 'gi');
  for (const m of html.matchAll(re)) {
    const attrs = m[2];
    const attr = /\b(?:content|datetime)=["']([^"']*)["']/i.exec(attrs)?.[1];
    if (attr != null) {
      out.push(decodeEntities(attr).trim());
      continue;
    }
    const tag = m[1].toLowerCase();
    if (['meta', 'link', 'img', 'input'].includes(tag)) continue;
    const from = (m.index ?? 0) + m[0].length;
    const end = html.slice(from).search(new RegExp(`</${tag}\\s*>`, 'i'));
    if (end < 0) continue;
    out.push(html.slice(from, from + end));
  }
  return out;
}

function microdataRecipe(html: string): Record<string, unknown> | null {
  const at = html.search(/itemtype=["']https?:\/\/schema\.org\/Recipe["']/i);
  if (at < 0) return null;
  const part = html.slice(at);
  const lines = (vals: string[]) =>
    vals.flatMap((v) => htmlToText(v).split('\n')).map((s) => s.replace(/\s+/g, ' ').trim()).filter((s) => s.length > 1);
  const ingredients = lines([...propValues(part, 'recipeIngredient'), ...propValues(part, 'ingredients')]);
  const steps = lines(propValues(part, 'recipeInstructions'));
  if (!ingredients.length && !steps.length) return null;
  const first = (prop: string) => lines(propValues(part, prop))[0];
  const recipe: Record<string, unknown> = {
    '@type': 'Recipe',
    name: first('name') || pageTitle(html),
    recipeIngredient: ingredients,
    recipeInstructions: steps,
  };
  for (const k of ['recipeYield', 'totalTime', 'prepTime', 'cookTime']) {
    const v = first(k);
    if (v) recipe[k] = v;
  }
  return recipe;
}

// Lines that end the recipe part of a page once the steps have started.
const END_LINE = /^(del|del (opskriften|på \w+)|facebook|pinterest|kopi[eé]r link|mere fra .{1,30}|relaterede( opskrifter)?|se også|læs også|andre (læste|så) også|kommentarer|anmeldelser|print( opskrift(en)?)?|udskriv( opskrift(en)?)?|gem( opskrift(en)?)?)$/i;
const STEP_HEAD = /^(fremgangsmåde|sådan gør du|sådan gør du det|tilberedning|fremgang|instruktioner|metode|sådan laver du .{1,40})\s*:?$/i;

function trimText(text: string): string {
  const lines = text.split('\n').filter((l) => !/^[•·*\-–]+$/.test(l.trim()));
  const stepAt = lines.findIndex((l) => STEP_HEAD.test(l.trim()));
  let end = lines.length;
  if (stepAt >= 0) {
    const e = lines.findIndex((l, i) => i > stepAt && END_LINE.test(l.trim()));
    if (e > 0) end = e;
  }
  return lines.slice(0, end).join('\n').replace(/\n{3,}/g, '\n\n').trim();
}

// The element whose opening tag starts at `start`, up to its matching closing tag.
function elementAt(html: string, start: number): string {
  const name = /^<([a-z][a-z0-9-]*)/i.exec(html.slice(start, start + 40))?.[1];
  if (start < 0 || !name) return '';
  const re = new RegExp(`<(/?)${name}\\b[^>]*>`, 'gi');
  re.lastIndex = start;
  let depth = 0;
  for (let m = re.exec(html); m; m = re.exec(html)) {
    if (m[1]) depth--;
    else if (!m[0].endsWith('/>')) depth++;
    if (depth <= 0) return html.slice(start, m.index + m[0].length);
  }
  return html.slice(start);
}

// The readable text of the page's main content, for Claude or the app's own text reader.
// Forms are kept: some sites wrap the whole page in one.
function pageText(html: string): string {
  let body = /<body\b[\s\S]*$/i.exec(html)?.[0] ?? html;
  body = body.replace(/<(nav|header|footer|iframe|button|select|script|style|noscript|svg|template)\b[\s\S]*?<\/\1\s*>/gi, ' ');
  const long = (h: string) => (htmlToText(h).length > 300 ? h : '');
  const at = body.search(/\bitemprop=["'](?:articleBody|recipeInstructions)["']/i);
  const region =
    (at >= 0 && long(elementAt(body, body.lastIndexOf('<', at)))) ||
    long(elementAt(body, body.search(/<main\b/i))) ||
    long(elementAt(body, body.search(/<article\b/i))) ||
    body.replace(/<aside\b[\s\S]*?<\/aside\s*>/gi, ' ');
  return trimText(htmlToText(region));
}

// ---------- Claude ----------

const MENU_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['fundet', 'menu', 'servering', 'retter'],
  properties: {
    fundet: { type: 'boolean', description: 'false hvis teksten ikke indeholder en opskrift' },
    menu: { type: 'string', description: 'Kort navn på menuen eller opskriften' },
    servering: { type: 'string', description: 'Serveringstidspunkt, ÅÅÅÅ-MM-DDTTT:MM' },
    retter: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['navn', 'note', 'ingredienser', 'trin'],
        properties: {
          navn: { type: 'string' },
          note: { type: 'string', description: 'Fx antal portioner, ellers tom' },
          ingredienser: {
            type: 'array',
            items: {
              type: 'object',
              additionalProperties: false,
              required: ['maengde', 'enhed', 'navn', 'note'],
              properties: {
                maengde: { type: 'string', description: 'Tal med decimalkomma, fx "1,5" eller "2-3", eller tom' },
                enhed: { type: 'string', description: 'g, kg, dl, l, spsk, tsk, stk, fed, knivspids eller tom' },
                navn: { type: 'string' },
                note: { type: 'string' },
              },
            },
          },
          trin: {
            type: 'array',
            items: {
              type: 'object',
              additionalProperties: false,
              required: ['start', 'dag', 'varighed', 'tekst'],
              properties: {
                start: { type: 'string', description: 'Klokkeslæt TT:MM, hvor trinnet begynder' },
                dag: { type: 'integer', description: '0 = serveringsdagen, -1 = dagen før' },
                varighed: { type: 'integer', description: 'Minutter inklusive ventetid' },
                tekst: { type: 'string' },
              },
            },
          },
        },
      },
    },
  },
};

const SYSTEM_PROMPT = `Du læser opskrifter og laver dem om til JSON for køkken-appen "Køkkenassistent", som bruges i køkkenet under madlavningen. Svar kun med JSON efter skemaet.

Regler:
1. Hver ret eller selvstændig del (fx And, Andesovs, Rødkål, Brunede kartofler) er sin egen ret i "retter" med sine egne ingredienser og trin.
2. Skriv alt på dansk. Oversæt opskrifter på andre sprog, og omregn til metriske mål (g, kg, dl, l, spsk, tsk, stk, fed, knivspids) og °C.
3. "maengde" er tekst med decimalkomma, fx "1,5" eller "2-3", og tom, hvis der ikke er en mængde. Detaljer som "hakket" eller "ca. 3,5 kg" skrives i "note".
4. Ét trin er én handling, skrevet kort og konkret, med ovntemperatur og tid i teksten. Hold dig til opskriftens ingredienser og fremgangsmåde.
5. "start" er klokkeslættet (TT:MM), hvor trinnet skal begynde. "dag" er 0 på serveringsdagen, -1 dagen før og 1 dagen efter. Regn baglæns fra serveringstidspunktet, så alt er klar til tiden. Desserten må ligge efter hovedretten.
6. "varighed" er trinnets minutter inklusive ventetid som stegning, simren, hævning, hvile og afkøling. Skøn varigheden, hvis opskriften ikke nævner den.
7. Planlæg retterne sammen med én ovn. Læg det, der skal laves i forvejen, dagen før.
8. "servering" er serveringstidspunktet (ÅÅÅÅ-MM-DDTTT:MM). Brug tidspunktet fra teksten, hvis den nævner et, ellers det tidspunkt, du får oplyst.
9. "menu" er et kort navn på menuen eller opskriften. "note" på en ret kan være antal portioner, fx "4 personer", ellers tom.
10. Hvis teksten ikke indeholder en opskrift, så sæt "fundet" til false og lad "retter" være tom.`;

const DAYS = ['søndag', 'mandag', 'tirsdag', 'onsdag', 'torsdag', 'fredag', 'lørdag'];

function serveLine(serveAt: string): string {
  if (!serveAt) return 'Serveringstidspunktet er ikke oplyst. Brug kl. 18:00, hvis teksten ikke nævner et tidspunkt.';
  const d = new Date(`${serveAt.slice(0, 10)}T12:00:00Z`);
  return `Serveringstidspunkt, hvis teksten ikke nævner et andet: ${serveAt} (${DAYS[d.getUTCDay()]}).`;
}

async function askClaude(kind: 'page' | 'text', input: string, serveAt: string, url = ''): Promise<Record<string, unknown>> {
  const content =
    kind === 'page'
      ? `${serveLine(serveAt)}\n\nHer er teksten fra websiden ${url}. Find opskriften, og se bort fra menuer, reklamer og kommentarer.\n\n<side>\n${input}\n</side>`
      : `${serveLine(serveAt)}\n\nHer er teksten, som kan være en opskrift, en menu eller et svar fra en chat:\n\n<tekst>\n${input}\n</tekst>`;
  const client = new Anthropic({ apiKey: ANTHROPIC_API_KEY, maxRetries: 2, timeout: CLAUDE_DEADLINE_MS });
  let res;
  try {
    res = await client.beta.messages.create(
      {
        model: CLAUDE_MODEL,
        max_tokens: 16000,
        // If Claude declines, the API retries on the fallback model it recommends.
        betas: ['server-side-fallback-2026-07-01'],
        fallbacks: 'default',
        output_config: { effort: CLAUDE_EFFORT, format: { type: 'json_schema', schema: MENU_SCHEMA } },
        system: SYSTEM_PROMPT,
        messages: [{ role: 'user', content }],
      },
      { signal: AbortSignal.timeout(CLAUDE_DEADLINE_MS) },
    );
  } catch (e) {
    if (e instanceof Anthropic.APIUserAbortError || e instanceof Anthropic.APIConnectionTimeoutError) {
      throw new HttpError(504, 'Claude brugte for lang tid. Prøv igen, eller del teksten op i mindre dele.');
    }
    if (e instanceof Anthropic.AuthenticationError || e instanceof Anthropic.PermissionDeniedError) {
      console.error('Claude auth error', e.status);
      throw new HttpError(500, 'Claude-nøglen på serveren virker ikke. Tjek ANTHROPIC_API_KEY i Supabase.');
    }
    if (e instanceof Anthropic.NotFoundError) {
      console.error('Claude model not found', e.message);
      throw new HttpError(500, 'Claude-modellen i IMPORT_MODEL findes ikke. Tjek navnet under Secrets i Supabase.');
    }
    if (e instanceof Anthropic.RateLimitError) throw new HttpError(429, 'Claude har travlt lige nu. Prøv igen om et øjeblik.');
    if (e instanceof Anthropic.BadRequestError) {
      console.error('Claude bad request', e.message);
      throw new HttpError(502, 'Claude kunne ikke tage imod teksten. Prøv med en kortere tekst.');
    }
    if (e instanceof Anthropic.APIError) {
      console.error('Claude API error', e.status, e.message);
      throw new HttpError(502, 'Claude svarer ikke lige nu. Prøv igen om lidt.');
    }
    throw e;
  }
  if (res.stop_reason === 'refusal') throw new HttpError(422, 'Claude ville ikke læse denne tekst.');
  if (res.stop_reason === 'max_tokens') throw new HttpError(422, 'Opskriften blev for lang til ét svar. Prøv med færre retter ad gangen.');
  const text = res.content.map((b) => (b.type === 'text' ? b.text : '')).join('');
  let out: { fundet?: boolean; menu?: string; servering?: string; retter?: unknown[] };
  try {
    out = JSON.parse(text);
  } catch {
    throw new HttpError(502, 'Claude svarede ikke i det rigtige format. Prøv igen.');
  }
  if (!out.fundet || !Array.isArray(out.retter) || !out.retter.length) {
    throw new HttpError(422, kind === 'page' ? `Claude fandt ingen opskrift på siden. ${USE_TEXT_TAB}` : 'Claude fandt ingen opskrift i teksten.');
  }
  console.log(JSON.stringify({ event: 'claude', kind, model: res.model, input_tokens: res.usage.input_tokens, output_tokens: res.usage.output_tokens }));
  return { format: 'koekkenassistent/1', menu: out.menu ?? '', servering: out.servering || serveAt, retter: out.retter };
}

// ---------- the two kinds of import ----------

async function fromUrl(raw: string, req: Request, serveAt: string, mayUseClaude: boolean) {
  const t0 = Date.now();
  const { html, url } = await fetchPage(parseTarget(raw));
  let recipes = jsonLdRecipes(html);
  let source = 'jsonld';
  if (!recipes.length) {
    const m = microdataRecipe(html);
    if (m) {
      recipes = [m];
      source = 'microdata';
    }
  }
  if (recipes.length) {
    fixNames(recipes, html, url.hostname);
    console.log(JSON.stringify({ event: 'page', host: url.hostname, source, recipes: recipes.length, ms: Date.now() - t0 }));
    return { recipes, source, url: url.href };
  }
  const text = pageText(html);
  if (mayUseClaude && claudeAllowed(req)) {
    if (text.length < 200) throw new HttpError(422, `Siden har næsten ingen tekst, før den åbnes i en browser. ${USE_TEXT_TAB}`);
    const page = `Sidens titel: ${pageTitle(html)}\n\n${text.slice(0, MAX_TEXT_CHARS)}`;
    const menu = await askClaude('page', page, serveAt, url.href);
    console.log(JSON.stringify({ event: 'page', host: url.hostname, source: 'claude', ms: Date.now() - t0 }));
    return { menu, source: 'claude', url: url.href };
  }
  if (text.length >= 200) {
    console.log(JSON.stringify({ event: 'page', host: url.hostname, source: 'text', ms: Date.now() - t0 }));
    return { text: text.slice(0, MAX_TEXT_CHARS), title: recipeTitle(html, siteNames(html, url.hostname)), source: 'text', url: url.href };
  }
  console.log(JSON.stringify({ event: 'page', host: url.hostname, source: 'none', ms: Date.now() - t0 }));
  throw new HttpError(422, `Fandt ingen opskrift på siden. ${USE_TEXT_TAB}`);
}

async function fromText(raw: string, req: Request, serveAt: string) {
  if (!claudeConfigured()) throw new HttpError(503, 'Claude er ikke sat op på import-tjenesten.');
  if (!claudeAllowed(req)) throw new HttpError(401, 'App-nøglen mangler eller er forkert. Tjek den under Indstillinger.');
  const text = raw.trim();
  if (!text) throw new HttpError(400, 'Teksten er tom.');
  if (text.length > MAX_TEXT_CHARS) throw new HttpError(413, 'Teksten er for lang. Del den op i flere importer.');
  return { menu: await askClaude('text', text, serveAt), source: 'claude' };
}

// ---------- entry point (index.ts serves it) ----------

export async function handle(req: Request): Promise<Response> {
  const cors = corsHeaders(req.headers.get('origin') ?? '');
  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors });
  try {
    const params = new URL(req.url).searchParams;
    if (req.method === 'GET') {
      if (params.has('status')) {
        return reply({ ok: true, claude: claudeAllowed(req), claudeConfigured: claudeConfigured() }, 200, cors);
      }
      const url = params.get('url');
      if (url) return reply(await fromUrl(url, req, '', false), 200, cors);
      return reply({ ok: true, service: 'recipe-import' }, 200, cors);
    }
    if (req.method !== 'POST') return reply({ error: 'Metoden understøttes ikke.' }, 405, cors);
    if (Number(req.headers.get('content-length') ?? 0) > MAX_BODY_BYTES) throw new HttpError(413, 'Teksten er for lang.');
    const raw = await req.text();
    if (raw.length > MAX_BODY_BYTES) throw new HttpError(413, 'Teksten er for lang.');
    let body: Record<string, unknown>;
    try {
      body = JSON.parse(raw);
    } catch {
      throw new HttpError(400, 'Forespørgslen kunne ikke læses.');
    }
    if (!body || typeof body !== 'object') throw new HttpError(400, 'Forespørgslen kunne ikke læses.');
    const serveAt = validServeAt(body.serveAt);
    if (typeof body.url === 'string' && body.url.trim()) return reply(await fromUrl(body.url, req, serveAt, true), 200, cors);
    if (typeof body.text === 'string') return reply(await fromText(body.text, req, serveAt), 200, cors);
    throw new HttpError(400, 'Send et link eller en tekst.');
  } catch (e) {
    if (e instanceof HttpError) return reply({ error: e.message }, e.status, cors);
    console.error('Unexpected error', e);
    return reply({ error: 'Der skete en fejl i import-tjenesten. Prøv igen.' }, 500, cors);
  }
}

// For the tests.
export { assertPublic, decodeEntities, fixNames, htmlToText, isPrivateIp, jsonLdRecipes, microdataRecipe, pageText, parseTarget, recipeTitle, siteNames };
