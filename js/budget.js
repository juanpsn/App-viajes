// Presupuesto del viaje: estimados por destino, por tramo y generales; lo real
// (reservas + gastos) asignado a cada uno; lo previsto y la línea base para comparar.
//
// Dónde se guarda (sin colecciones nuevas, así sincroniza igual que hoy):
//   destino.est      = { currency, alojamiento, comida, transporte, actividades, otros }
//   viaje.legEst     = { [tramo]: { amount, currency, note } }   tramo = 'start' | id del destino de salida
//   viaje.estGeneral = { currency, seguro, tramites, telefono, otros }
//   viaje.baseline   = { at, total, cats: {...}, items: {...} }  (foto del previsto)
import { toTrip, isPlanned } from './money.js';
import { daysBetween } from './utils.js';

export const BUDGET_CATS = [
  ['traslados', '✈️', 'Pasajes'], ['alojamiento', '🛏️', 'Alojamiento'], ['comida', '🍽️', 'Comida'],
  ['transporte', '🚕', 'Transporte'], ['actividades', '🎯', 'Actividades'], ['otros', '🧾', 'Otros'],
];
// Campos del estimado de un destino: [clave, etiqueta, unidad]
export const DEST_EST = [
  ['alojamiento', 'Alojamiento', 'noche'], ['comida', 'Comida', 'día'], ['transporte', 'Transporte local', 'día'],
  ['actividades', 'Actividades', 'total'], ['otros', 'Otros (compras, propinas…)', 'día'],
];
export const GENERAL_EST = [
  ['seguro', 'Seguro de viaje'], ['tramites', 'Visas / trámites'], ['telefono', 'Chip / eSIM'], ['otros', 'Otros'],
];

const nightsOf = (d) => (d.startDate && d.endDate ? Math.max(0, daysBetween(d.startDate, d.endDate).length - 1) : 0);
const daysOf = (d) => Math.max(1, nightsOf(d));
const zero = () => Object.fromEntries(BUDGET_CATS.map(([k]) => [k, 0]));
const isTransfer = (b) => b.type === 'vuelo' || b.type === 'transporte';
const BOOKED = (o) => o.status !== 'opcion';

// Moneda local sugerida a partir del país ("Real (BRL)" → BRL)
export const countryCurrency = (c) => (String(c?.money || '').match(/\(([A-Z]{3})\)/) || [])[1];

// Estimado de un destino, por categoría, en su moneda
export function destEstimate(d) {
  const e = d.est || {}, out = {};
  for (const [k, , unit] of DEST_EST) {
    const v = Number(e[k]) || 0;
    out[k] = unit === 'noche' ? v * nightsOf(d) : unit === 'día' ? v * daysOf(d) : v;
  }
  return out;
}
export const hasEstimate = (d) => DEST_EST.some(([k]) => Number(d.est?.[k]) > 0);

// Orden del recorrido y tramo de cada traslado (misma regla que la vista Recorrido)
export function routeOf(dests) {
  return dests.filter((d) => d.startDate).map((d) => ({ ...d, endDate: d.endDate || d.startDate }))
    .sort((a, b) => a.startDate.localeCompare(b.startDate) || (a.createdAt || '').localeCompare(b.createdAt || ''));
}
export function legKeyOf(route, t) {
  if (t.gap === 'start' || route.some((d) => d.id === t.gap)) return t.gap;
  return (t.startDate && route.filter((d) => d.startDate < t.startDate).at(-1)?.id) || 'start';
}
// Destino de un día: el que empieza ese día gana (día de traslado = nuevo destino)
function destOnDay(route, day) {
  if (!day) return null;
  return route.filter((d) => day >= d.startDate && day <= d.endDate).at(-1) || null;
}

/**
 * Calcula todo el presupuesto.
 * items: lista en orden del recorrido → { key, kind: 'leg'|'dest'|'general', ref, est{cat}, real{cat}, prev{cat}, ... }
 * Totales en la moneda del viaje. missing = monedas sin cotización.
 */
export function computeBudget({ trip, dests, bookings, activities, expenses, inTripCurrency }) {
  const route = routeOf(dests);
  const missing = new Set();
  const conv = (amount, cur) => {
    const v = toTrip(amount, cur, trip);
    if (v === null) { missing.add(cur); return 0; }
    return v;
  };
  const items = [];
  const byKey = {};
  const add = (it) => { items.push(it); byKey[it.key] = it; return it; };
  const blank = (key, kind, ref, label) => ({ key, kind, ref, label, est: zero(), real: zero(), estSet: false, booked: {} });

  // Tramos y destinos en orden
  const legLabel = (from, to) => (!from ? `Ida a ${to?.name || '…'}` : !to ? `Vuelta desde ${from.name}` : `${from.name} → ${to.name}`);
  const pushLeg = (key, from, to) => {
    const it = add(blank(`leg:${key}`, 'leg', key, legLabel(from, to)));
    const le = trip.legEst?.[key];
    if (Number(le?.amount) > 0) { it.est.traslados = conv(le.amount, le.currency); it.estSet = true; }
  };
  if (route.length) pushLeg('start', null, route[0]);
  route.forEach((d, i) => {
    const it = add(blank(`dest:${d.id}`, 'dest', d.id, d.name));
    it.nights = nightsOf(d);
    if (hasEstimate(d)) {
      const e = destEstimate(d);
      for (const k of Object.keys(e)) it.est[k] = conv(e[k], d.est.currency || trip.currency);
      it.estSet = true;
    }
    pushLeg(d.id, d, route[i + 1]);
  });
  // Destinos sin fecha: también se pueden estimar
  for (const d of dests.filter((x) => !x.startDate)) {
    const it = add(blank(`dest:${d.id}`, 'dest', d.id, d.name));
    it.nights = 0;
    if (hasEstimate(d)) { const e = destEstimate(d); for (const k of Object.keys(e)) it.est[k] = conv(e[k], d.est.currency || trip.currency); it.estSet = true; }
  }
  const gen = add(blank('general', 'general', null, 'Generales'));
  const ge = trip.estGeneral || {};
  const genEst = GENERAL_EST.reduce((s, [k]) => s + (Number(ge[k]) || 0), 0);
  if (genEst) { gen.est.otros = conv(genEst, ge.currency || trip.currency); gen.estSet = true; }

  // Lo real: reservas (planificadas, no opciones) y gastos del viaje
  const costOf = (o) => conv(Number(o.cost) || 0, o.currency || trip.currency);
  for (const b of bookings.filter((x) => isPlanned(x))) {
    let it, cat;
    if (isTransfer(b)) { it = byKey[`leg:${legKeyOf(route, b)}`] || gen; cat = 'traslados'; }
    else if (b.type === 'alojamiento') { it = byKey[`dest:${b.destinationId}`] || byKey[`dest:${destOnDay(route, b.startDate)?.id}`] || gen; cat = 'alojamiento'; }
    else if (b.type === 'actividad') { it = byKey[`dest:${destOnDay(route, b.startDate)?.id}`] || gen; cat = 'actividades'; }
    else { it = gen; cat = 'otros'; }
    it.real[cat] += costOf(b);
    it.booked[cat] = true;
  }
  for (const a of activities.filter((x) => isPlanned(x))) {
    const it = byKey[`dest:${a.destinationId}`] || byKey[`dest:${destOnDay(route, a.date)?.id}`] || gen;
    it.real.actividades += costOf(a);
  }
  const EXP_CAT = { alojamiento: 'alojamiento', transporte: 'transporte', comida: 'comida', actividades: 'actividades' };
  for (const e of expenses) {
    const it = byKey[`dest:${destOnDay(route, e.date)?.id}`] || gen;
    it.real[EXP_CAT[e.category] || 'otros'] += inTripCurrency(e, trip);
  }

  // Previsto: lo estimado, salvo que lo real ya lo supere, o que esté reservado
  // (pasaje comprado, todas las noches con alojamiento): ahí manda lo real.
  const staysCover = (d) => {
    const st = bookings.filter((b) => b.type === 'alojamiento' && b.destinationId === d.id && BOOKED(b));
    const need = d.startDate && d.endDate ? daysBetween(d.startDate, d.endDate).slice(0, -1) : [];
    const have = new Set(st.flatMap((s) => (s.startDate && s.endDate ? daysBetween(s.startDate, s.endDate).slice(0, -1) : [])));
    return need.length > 0 && need.every((n) => have.has(n));
  };
  for (const it of items) {
    it.prev = {};
    for (const [k] of BUDGET_CATS) {
      const fixed = (k === 'traslados' && it.booked.traslados)
        || (k === 'alojamiento' && it.kind === 'dest' && it.real.alojamiento > 0 && staysCover(dests.find((d) => d.id === it.ref) || {}));
      it.prev[k] = fixed ? it.real[k] : Math.max(it.est[k], it.real[k]);
    }
    it.estTotal = sum(it.est); it.realTotal = sum(it.real); it.prevTotal = sum(it.prev);
  }
  const cats = (field) => Object.fromEntries(BUDGET_CATS.map(([k]) => [k, items.reduce((s, it) => s + it[field][k], 0)]));
  const est = cats('est'), real = cats('real'), prev = cats('prev');
  return {
    items, route, missing: [...missing],
    est, real, prev,
    total: { est: sum(est), real: sum(real), prev: sum(prev) },
    unestimated: items.filter((it) => !it.estSet && it.kind !== 'general' && !(it.kind === 'leg' && it.booked.traslados)).length,
  };
}
const sum = (o) => Object.values(o).reduce((s, v) => s + v, 0);

// Foto para la línea base
export function snapshot(b) {
  return {
    at: new Date().toISOString(),
    total: b.total.prev,
    cats: { ...b.prev },
    items: Object.fromEntries(b.items.map((it) => [it.key, it.prevTotal])),
  };
}
