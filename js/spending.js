// Gráfica de gastos acumulados del viaje (en la moneda del viaje; se muestra en la elegida).
//
// Series, día por día desde el inicio hasta el fin del viaje (lo anterior al inicio
// se acumula en el primer día):
//   base   línea base completa (trip.baseline): pasajes el día que se viaja, actividades
//          el primer día del destino, alojamiento y gastos diarios repartidos por noche.
//   real   lo pagado hasta hoy: gastos + pagos de reservas y actividades (con su fecha).
//   res    proyección desde hoy sumando sólo lo que falta pagar de reservas y actividades.
//   diaria proyección "res" + los unitarios diarios del presupuesto de cada destino
//          (comida, transporte, otros por día y alojamiento por noche no reservada).
import { toTrip, paymentsOf, dueOf, isPlanned } from './money.js';
import { daysBetween, today as todayFn, fmtMoney, parseDay, esc } from './utils.js';
import { routeOf, lodgingLines, lodgingNights } from './budget.js';

const nightsList = (d) => (d.startDate && d.endDate ? daysBetween(d.startDate, d.endDate).slice(0, -1) : []);

export function spendingSeries({ trip, dests, bookings, activities, expenses, inTripCurrency, day = todayFn() }) {
  const start = trip.startDate, end = trip.endDate;
  if (!start || !end || end < start) return null;
  const days = daysBetween(start, end);
  const last = days.length - 1;
  const idx = (d) => (!d || d <= start ? 0 : d >= end ? last : days.indexOf(d));
  const conv = (a, c) => toTrip(a, c || trip.currency, trip) ?? 0;
  const t = day < start ? 0 : day > end ? last : days.indexOf(day);
  const planned = [...bookings, ...activities].filter(isPlanned);
  const route = routeOf(dests);

  // Lo real: gastos y pagos (un pago con fecha futura cuenta hoy)
  const realDay = new Array(days.length).fill(0);
  const realAt = (d) => idx(d && d > day ? day : d);
  for (const e of expenses) realDay[realAt(e.date)] += inTripCurrency(e, trip);
  for (const o of planned) for (const p of paymentsOf(o)) realDay[realAt(p.date)] += conv(p.amount, o.currency);

  // Línea base
  const base = trip.baseline;
  let baseDay = null;
  if (base?.total) {
    baseDay = new Array(days.length).fill(0);
    if (base.itemCats) {
      for (const [key, cats] of Object.entries(base.itemCats)) {
        const [kind, id] = key.split(':');
        const amount = Object.values(cats).reduce((s, v) => s + (Number(v) || 0), 0);
        if (kind === 'leg') {
          const d = route.find((x) => x.id === id);
          baseDay[id === 'start' || !d ? 0 : idx(d.endDate)] += amount;
        } else if (kind === 'dest') {
          const d = route.find((x) => x.id === id);
          if (!d) { baseDay[0] += amount; continue; }
          const act = Number(cats.actividades) || 0;
          baseDay[idx(d.startDate)] += act;
          const n = nightsList(d);
          const spread = n.length ? n : [d.startDate];
          for (const nd of spread) baseDay[idx(nd)] += (amount - act) / spread.length;
        } else baseDay[0] += amount;
      }
    } else for (let i = 0; i < days.length; i++) baseDay[i] = base.total / days.length;
  }

  // Lo que falta pagar de reservas y actividades, en su fecha (o hoy si ya pasó o no tiene)
  const dueDay = new Array(days.length).fill(0);
  for (const o of planned) {
    const due = dueOf(o);
    if (!(due > 0)) continue;
    const d = o.startDate || o.date;
    // lo vencido o sin fecha arranca mañana, así la proyección sale del punto de hoy
    dueDay[Math.min(last, Math.max(t + 1, d && d > day ? idx(d) : t + 1))] += conv(due, o.currency);
  }

  // Unitarios diarios del presupuesto, desde mañana
  const lodgingBooked = (nd) => bookings.some((b) => b.type === 'alojamiento' && b.status !== 'opcion'
    && b.startDate && b.endDate && nd >= b.startDate && nd < b.endDate);
  const dailyDay = new Array(days.length).fill(0);
  for (let i = t + 1; i <= last; i++) {
    const nd = days[i];
    const here = route.filter((d) => nd >= d.startDate && nd <= d.endDate).at(-1);
    const sleep = route.filter((d) => nd >= d.startDate && nd < d.endDate).at(-1);
    let v = 0;
    if (here?.est) {
      const e = here.est;
      v += conv((Number(e.comida) || 0) + (Number(e.transporte) || 0) + (Number(e.otros) || 0), e.currency);
    }
    if (sleep?.est && !lodgingBooked(nd)) {
      const e = sleep.est;
      const lines = lodgingLines(sleep);
      const perNight = lines.length
        ? lines.reduce((s, l) => s + Number(l.nights) * (Number(l.price) || 0), 0) / Math.max(1, lodgingNights(sleep))
        : Number(e.alojamiento) || 0;
      v += conv(perNight, e.currency);
    }
    dailyDay[i] = v;
  }

  const cum = (arr, from = 0, init = 0) => { let s = init; return arr.map((v, i) => (i < from ? null : (s += v))); };
  const real = cum(realDay).map((v, i) => (i <= t ? v : null));
  const now = real[t];
  const res = days.map((_, i) => (i < t ? null : now + dueDay.slice(t, i + 1).reduce((a, x) => a + x, 0)));
  const diaria = res.map((v, i) => (v === null ? null : v + dailyDay.slice(t + 1, i + 1).reduce((a, x) => a + x, 0)));
  const hasDaily = dailyDay.some((v) => v > 0);
  return {
    days, t, today: day,
    base: baseDay ? cum(baseDay) : null,
    real, res: t < last || dueDay[t] ? res : null, diaria: hasDaily ? diaria : null,
  };
}

// ---- Dibujo (SVG a mano, con cruz y globo al tocar) ----
const SERIES = [
  ['base', 'Línea base', 'var(--sv-base)', '6 4'],
  ['real', 'Real hasta hoy', 'var(--sv-1)', ''],
  ['res', 'Proyección: sólo reservas', 'var(--sv-2)', '2 3'],
  ['diaria', 'Proyección: reservas + gastos diarios', 'var(--sv-3)', '7 3'],
];
const short = new Intl.DateTimeFormat('es-UY', { day: 'numeric', month: 'short' });
const dShort = (d) => short.format(parseDay(d)).replace('.', '');

export function spendingChartHtml(s, { cur, k = 1 }) {
  if (!s) return '';
  const W = 340, H = 196, L = 46, R = 12, T = 12, B = 24;
  const series = SERIES.filter(([key]) => s[key]);
  const all = series.flatMap(([key]) => s[key].filter((v) => v !== null).map((v) => v * k));
  const max = Math.max(1, ...all);
  const step = niceStep(max / 4);
  const top = Math.ceil(max / step) * step;
  const n = s.days.length;
  const x = (i) => L + (n > 1 ? (i / (n - 1)) * (W - L - R) : 0);
  const y = (v) => T + (1 - v / top) * (H - T - B);
  const compact = new Intl.NumberFormat('es-UY', { notation: 'compact', maximumFractionDigits: 1 });
  const path = (arr) => arr.map((v, i) => (v === null ? null : `${x(i).toFixed(1)},${y(v * k).toFixed(1)}`))
    .reduce((acc, p) => { if (p === null) { acc.pen = false; return acc; } acc.d += `${acc.pen ? 'L' : 'M'}${p}`; acc.pen = true; return acc; }, { d: '', pen: false }).d;
  const grid = [];
  for (let v = 0; v <= top + 1e-9; v += step) {
    grid.push(`<line x1="${L}" x2="${W - R}" y1="${y(v)}" y2="${y(v)}" class="sv-grid"/><text x="${L - 6}" y="${y(v) + 3.5}" text-anchor="end" class="sv-ax">${compact.format(v)}</text>`);
  }
  const ticks = [...new Set([0, s.t, n - 1])].map((i) => `<text x="${x(i)}" y="${H - 6}" text-anchor="${i === 0 ? 'start' : i === n - 1 ? 'end' : 'middle'}" class="sv-ax ${i === s.t && i !== 0 && i !== n - 1 ? 'sv-today' : ''}">${i === s.t && s.today >= s.days[0] && s.today <= s.days.at(-1) ? 'Hoy' : dShort(s.days[i])}</text>`);
  const lastOf = (arr) => [...arr].reverse().find((v) => v !== null);
  const legend = series.map(([key, label, color, dash]) => `<div class="sv-leg"><svg width="26" height="10" aria-hidden="true"><line x1="1" x2="25" y1="5" y2="5" stroke="${color}" stroke-width="2.5" stroke-dasharray="${dash}" stroke-linecap="round"/></svg>
    <span>${esc(label)}</span><b>${fmtMoney(lastOf(s[key]) * k, cur)}</b></div>`).join('');
  return `<div class="spend-chart" data-chart>
    <div class="sv-wrap"><svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Gastos acumulados del viaje en ${esc(cur)}">
      ${grid.join('')}
      <line x1="${x(s.t)}" x2="${x(s.t)}" y1="${T}" y2="${H - B}" class="sv-now"/>
      ${series.map(([key, , color, dash]) => `<path d="${path(s[key])}" fill="none" stroke="${color}" stroke-width="2" stroke-dasharray="${dash}" stroke-linejoin="round" stroke-linecap="round"/>`).join('')}
      ${s.real ? `<circle cx="${x(s.t)}" cy="${y(s.real[s.t] * k)}" r="4" fill="var(--sv-1)" stroke="var(--surface)" stroke-width="2"/>` : ''}
      ${ticks.join('')}
      <line class="sv-cross" x1="0" x2="0" y1="${T}" y2="${H - B}" visibility="hidden"/>
      <rect x="${L}" y="${T}" width="${W - L - R}" height="${H - T - B}" fill="transparent" class="sv-hit"/>
    </svg><div class="sv-tip" hidden></div></div>
    <div class="sv-legend">${legend}</div>
    <p class="small muted">Montos acumulados al final del viaje. Lo pagado antes de salir se suma en el primer día.</p>
  </div>`;
}

export function bindSpendingChart(root, s, { cur, k = 1 }) {
  const box = root.querySelector('[data-chart]');
  if (!box || !s) return;
  const svg = box.querySelector('svg'), hit = box.querySelector('.sv-hit'), cross = box.querySelector('.sv-cross'), tip = box.querySelector('.sv-tip');
  const series = SERIES.filter(([key]) => s[key]);
  const n = s.days.length;
  const show = (ev) => {
    const r = hit.getBoundingClientRect();
    const i = Math.max(0, Math.min(n - 1, Math.round(((ev.clientX - r.left) / r.width) * (n - 1))));
    const vb = svg.viewBox.baseVal;
    const sx = Number(hit.getAttribute('x')) + (n > 1 ? (i / (n - 1)) * Number(hit.getAttribute('width')) : 0);
    cross.setAttribute('x1', sx); cross.setAttribute('x2', sx); cross.setAttribute('visibility', 'visible');
    const rows = series.filter(([key]) => s[key][i] !== null)
      .map(([key, label, color, dash]) => `<div><svg width="16" height="8"><line x1="1" x2="15" y1="4" y2="4" stroke="${color}" stroke-width="2.5" stroke-dasharray="${dash}"/></svg>${esc(label)}<b>${fmtMoney(s[key][i] * k, cur)}</b></div>`).join('');
    tip.innerHTML = `<strong>${dShort(s.days[i])}${s.days[i] === s.today ? ' · hoy' : ''}</strong>${rows}`;
    tip.hidden = false;
    const px = (sx / vb.width) * svg.getBoundingClientRect().width;
    const w = box.querySelector('.sv-wrap').getBoundingClientRect().width;
    tip.style.left = `${Math.min(Math.max(0, px - tip.offsetWidth / 2), w - tip.offsetWidth)}px`;
  };
  const hide = () => { cross.setAttribute('visibility', 'hidden'); tip.hidden = true; };
  hit.addEventListener('pointermove', show);
  hit.addEventListener('pointerdown', show);
  hit.addEventListener('pointerleave', hide);
}

function niceStep(raw) {
  const p = 10 ** Math.floor(Math.log10(raw || 1));
  const m = raw / p;
  return (m <= 1 ? 1 : m <= 2 ? 2 : m <= 2.5 ? 2.5 : m <= 5 ? 5 : 10) * p;
}
