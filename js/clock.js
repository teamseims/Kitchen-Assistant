// Seven-segment LCD clock drawn as SVG: HH:MM with small seconds, faint "ghost" segments.

const W = 56;
const H = 100;
const T = 11; // segment thickness
const G = 2.2; // gap between segments
const L = T / 2;
const R = W - T / 2;
const TOP = T / 2;
const MID = H / 2;
const BOT = H - T / 2;

const hseg = (x1, x2, y) => {
  const h = T / 2;
  return `${x1},${y} ${x1 + h},${y - h} ${x2 - h},${y - h} ${x2},${y} ${x2 - h},${y + h} ${x1 + h},${y + h}`;
};
const vseg = (x, y1, y2) => {
  const h = T / 2;
  return `${x},${y1} ${x + h},${y1 + h} ${x + h},${y2 - h} ${x},${y2} ${x - h},${y2 - h} ${x - h},${y1 + h}`;
};

const SEG = {
  a: hseg(L + G, R - G, TOP),
  b: vseg(R, TOP + G, MID - G),
  c: vseg(R, MID + G, BOT - G),
  d: hseg(L + G, R - G, BOT),
  e: vseg(L, MID + G, BOT - G),
  f: vseg(L, TOP + G, MID - G),
  g: hseg(L + G, R - G, MID),
};

const DIGITS = {
  0: 'abcdef', 1: 'bc', 2: 'abdeg', 3: 'abcdg', 4: 'bcfg', 5: 'acdfg', 6: 'acdefg', 7: 'abc', 8: 'abcdefg', 9: 'abcdfg', '-': 'g', ' ': '',
};

const SKEW = 'skewX(-7)';

function digit(ch, x, y, scale) {
  const on = DIGITS[ch] ?? '';
  const segs = Object.entries(SEG)
    .map(([k, p]) => `<polygon points="${p}" class="${on.includes(k) ? 'on' : 'off'}"/>`)
    .join('');
  return `<g transform="translate(${x} ${y}) scale(${scale}) ${SKEW}">${segs}</g>`;
}

const pad = (n) => String(n).padStart(2, '0');

export function lcdSvg(date, colon = true) {
  const hh = pad(date.getHours());
  const mm = pad(date.getMinutes());
  const ss = pad(date.getSeconds());
  const dots =
    `<g transform="translate(151 0) ${SKEW}" class="${colon ? 'on' : 'off'}">` +
    `<rect x="-6" y="24" width="12" height="12" rx="1"/><rect x="-6" y="64" width="12" height="12" rx="1"/></g>`;
  const body =
    digit(hh[0], 14, 0, 1) +
    digit(hh[1], 80, 0, 1) +
    dots +
    digit(mm[0], 166, 0, 1) +
    digit(mm[1], 232, 0, 1) +
    digit(ss[0], 306, 46, 0.54) +
    digit(ss[1], 342, 46, 0.54);
  return `<svg viewBox="0 -4 380 108" class="lcd-svg" role="img" aria-label="Klokken er ${hh}:${mm}">${body}</svg>`;
}
