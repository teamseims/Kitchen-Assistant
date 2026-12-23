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

// Kitchen-clock dial drawn as SVG, used by the cookbook style. The red band on the rim runs from
// the hour hand to the serving time when that is less than 12 hours away.

const pt = (deg, r) => {
  const a = (deg * Math.PI) / 180;
  return `${(Math.sin(a) * r).toFixed(2)} ${(-Math.cos(a) * r).toFixed(2)}`;
};

function arc(a0, a1, r) {
  const large = a1 - a0 > 180 ? 1 : 0;
  return `M${pt(a0, r)} A${r} ${r} 0 ${large} 1 ${pt(a1, r)}`;
}

export function dialSvg(now, serve) {
  const h = now.getHours() % 12;
  const m = now.getMinutes();
  const s = now.getSeconds();
  const aH = (h + m / 60 + s / 3600) * 30;
  const aM = (m + s / 60) * 6;
  const aS = s * 6;
  let ticks = '';
  for (let i = 0; i < 60; i++) {
    const hour = i % 5 === 0;
    ticks += `<line class="${hour ? 'tk-h' : 'tk-m'}" y1="${hour ? -77 : -81}" y2="-86" transform="rotate(${i * 6})"/>`;
  }
  let nums = '';
  for (let i = 1; i <= 12; i++) {
    const [x, y] = pt(i * 30, 64).split(' ');
    nums += `<text x="${x}" y="${y}" dy="0.36em">${i}</text>`;
  }
  let band = '';
  const left = serve ? serve.getTime() - now.getTime() : -1;
  if (left > 60000 && left < 12 * 3600e3) {
    const aEnd = aH + left / 120000; // 12 hours round the dial: half a degree per minute
    const [x, y] = pt(aEnd, 90).split(' ');
    band = `<path class="serve-band" d="${arc(aH, aEnd, 90)}"/><circle class="serve-dot" cx="${x}" cy="${y}" r="5"/>`;
  }
  return (
    `<svg viewBox="-100 -100 200 200" class="dial-svg" aria-hidden="true">` +
    `<defs><radialGradient id="kcFace" cx="0.45" cy="0.4" r="0.65"><stop offset="0" stop-color="#fffdf8"/><stop offset="1" stop-color="#f1e6cc"/></radialGradient>` +
    `<filter id="kcHands" x="-50%" y="-50%" width="200%" height="200%"><feDropShadow dx="1" dy="2" stdDeviation="1.3" flood-color="#3a2a14" flood-opacity="0.35"/></filter></defs>` +
    `<circle class="face" r="96"/>${band}${ticks}<g class="nums">${nums}</g>` +
    `<g filter="url(#kcHands)">` +
    `<path class="hh" transform="rotate(${aH.toFixed(2)})" d="M-3.6 13 L-2.2 -44 L0 -49 L2.2 -44 L3.6 13 Z"/>` +
    `<path class="mh" transform="rotate(${aM.toFixed(2)})" d="M-2.6 15 L-1.5 -71 L0 -76 L1.5 -71 L2.6 15 Z"/>` +
    `<g class="sh" transform="rotate(${aS})"><line y1="24" y2="-80"/><circle cy="17" r="4.2"/></g>` +
    `<circle class="cap" r="5.2"/><circle class="pin" r="2"/></g></svg>`
  );
}
