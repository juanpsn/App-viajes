export const uid = () =>
  (crypto.randomUUID ? crypto.randomUUID() : Date.now().toString(36) + Math.random().toString(36).slice(2));

export const nowIso = () => new Date().toISOString();

// Escapa texto del usuario antes de meterlo en HTML.
export const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

// Fechas "YYYY-MM-DD" tratadas como fecha local (sin corrimiento de zona horaria).
export const parseDay = (d) => { const [y, m, dd] = d.split('-').map(Number); return new Date(y, m - 1, dd); };
export const toDay = (date) => `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
export const today = () => toDay(new Date());

export function daysBetween(start, end) {
  if (!start || !end) return [];
  const out = [];
  const d = parseDay(start), last = parseDay(end);
  while (d <= last && out.length < 366) { out.push(toDay(d)); d.setDate(d.getDate() + 1); }
  return out;
}

const dayFmt = new Intl.DateTimeFormat('es-UY', { weekday: 'short', day: 'numeric', month: 'short' });
const shortFmt = new Intl.DateTimeFormat('es-UY', { day: 'numeric', month: 'short', year: 'numeric' });
export const fmtDay = (d) => d ? dayFmt.format(parseDay(d)) : '';
export const fmtDate = (d) => d ? shortFmt.format(parseDay(d)) : '';

export function fmtMoney(n, currency = 'USD') {
  try {
    return new Intl.NumberFormat('es-UY', { style: 'currency', currency, maximumFractionDigits: 2 }).format(n || 0);
  } catch {
    return `${currency} ${(n || 0).toFixed(2)}`;
  }
}

export const CURRENCIES = ['USD', 'UYU', 'EUR', 'ARS', 'BRL', 'CLP', 'MXN', 'HNL', 'GBP', 'JPY'];

export function daysUntil(start) {
  if (!start) return null;
  const ms = parseDay(start) - parseDay(today());
  return Math.round(ms / 86400000);
}

// Países: nombres en español generados por el navegador a partir de los códigos ISO.
// Excluye agrupaciones, códigos obsoletos y territorios técnicos.
const NOT_COUNTRIES = new Set(['EU', 'EZ', 'UN', 'ZZ', 'AC', 'CP', 'DG', 'EA', 'IC', 'TA', 'DD', 'FX', 'YU', 'CS', 'SU', 'TP', 'ZR', 'BU', 'NT', 'YD', 'AN', 'CQ']);
let countryCache;
export function countryList() {
  if (countryCache) return countryCache;
  const dn = new Intl.DisplayNames(['es'], { type: 'region', fallback: 'none' });
  const out = [];
  for (let a = 65; a <= 90; a++) for (let b = 65; b <= 90; b++) {
    const code = String.fromCharCode(a, b);
    if (NOT_COUNTRIES.has(code) || ((code[0] === 'Q' || code[0] === 'X') && code !== 'XK') || code === 'AA' || code === 'ZZ') continue;
    let name; try { name = dn.of(code); } catch { continue; }
    if (name && name !== code && !/desconocid/i.test(name) && !out.some((o) => o[1] === name)) out.push([code, name]);
  }
  countryCache = out.sort((x, y) => x[1].localeCompare(y[1], 'es'));
  return countryCache;
}
export const flag = (code) => (code && /^[A-Z]{2}$/.test(code)
  ? String.fromCodePoint(...[...code].map((c) => 0x1f1a5 + c.charCodeAt(0))) : '🏳️');
