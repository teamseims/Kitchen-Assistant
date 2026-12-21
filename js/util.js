// Small shared helpers: escaping, ids and Danish date/time formatting.

export const esc = (s) =>
  String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

let counter = 0;
export const uid = (p = 'x') =>
  p + Date.now().toString(36) + (counter++).toString(36) + Math.random().toString(36).slice(2, 6);

export const pad2 = (n) => String(n).padStart(2, '0');

export const DAYS = ['søn', 'man', 'tir', 'ons', 'tor', 'fre', 'lør'];
export const DAYS_LONG = ['søndag', 'mandag', 'tirsdag', 'onsdag', 'torsdag', 'fredag', 'lørdag'];
export const MONTHS = ['jan', 'feb', 'mar', 'apr', 'maj', 'jun', 'jul', 'aug', 'sep', 'okt', 'nov', 'dec'];
export const MONTHS_LONG = ['januar', 'februar', 'marts', 'april', 'maj', 'juni', 'juli', 'august', 'september', 'oktober', 'november', 'december'];

// "YYYY-MM-DDTHH:MM" (local time, no zone) -> Date
export function parseLocal(str) {
  const m = /^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{1,2})[:.](\d{2}))?/.exec(String(str || '').trim());
  if (!m) return null;
  const d = new Date(+m[1], +m[2] - 1, +m[3], m[4] != null ? +m[4] : 0, m[5] != null ? +m[5] : 0);
  return isNaN(d) ? null : d;
}

export const toLocalStr = (d) =>
  `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}T${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
export const toDateStr = (d) => `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
export const hhmm = (d) => `${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
export const dateLabel = (d) => `${DAYS[d.getDay()]} ${d.getDate()}. ${MONTHS[d.getMonth()]}`;
export const longDateLabel = (d) => `${DAYS_LONG[d.getDay()]} ${d.getDate()}. ${MONTHS_LONG[d.getMonth()]}`;

export const addMin = (d, m) => new Date(d.getTime() + m * 60000);

const startOfDay = (d) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
// Calendar days from b to a (a later -> positive)
export const dayDiff = (a, b) => Math.round((startOfDay(a) - startOfDay(b)) / 86400000);

export function fmtDur(min) {
  if (min == null || isNaN(min)) return '';
  min = Math.round(min);
  if (min < 60) return `${min} min`;
  const h = Math.floor(min / 60);
  const m = min % 60;
  return m ? `${h} t ${m} min` : `${h} t`;
}

export function fmtCountdown(ms) {
  const s = Math.max(0, Math.ceil(ms / 1000));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  return h ? `${h}:${pad2(m)}:${pad2(sec)}` : `${m}:${pad2(sec)}`;
}

// "om 3 t 12 min" / "for 5 min siden"
export function fmtRel(ms) {
  const min = Math.round(Math.abs(ms) / 60000);
  const txt = min < 1 ? 'under 1 min' : fmtDur(min);
  return ms >= 0 ? `om ${txt}` : `for ${txt} siden`;
}

export function dayWord(diff) {
  if (diff === 0) return '';
  if (diff === -1) return 'dagen før';
  if (diff === 1) return 'dagen efter';
  return diff < 0 ? `${-diff} dage før` : `${diff} dage efter`;
}
