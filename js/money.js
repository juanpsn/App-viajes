// Dinero del viaje: cotizaciones, pagos (pagado / falta pagar) y resumen de presupuesto.
import { form } from './ui.js';
import { repo } from './repo.js';
import { CURRENCIES, fmtMoney } from './utils.js';

export const tripCur = (trip) => trip.currency || 'USD';

// trip.rates = { UYU: 40.2, BRL: 4.91 } → unidades de esa moneda por 1 unidad de la moneda del viaje
// (igual que la tabla "USD/moneda" de las planillas).
export function toTrip(amount, currency, trip) {
  const n = Number(amount) || 0;
  const cur = currency || tripCur(trip);
  if (cur === tripCur(trip)) return n;
  const r = Number(trip.rates?.[cur]);
  return r > 0 ? n / r : null; // null = falta la cotización
}

export const ratesLine = (trip) => {
  const r = Object.entries(trip.rates || {}).filter(([, v]) => v > 0);
  return r.length ? `1 ${tripCur(trip)} = ${r.map(([k, v]) => `${Number(v).toLocaleString('es-UY', { maximumFractionDigits: 4 })} ${k}`).join(' · ')}` : '';
};

export async function editRates(trip, highlight = []) {
  const cur = tripCur(trip);
  const order = [...new Set([...highlight, ...Object.keys(trip.rates || {}), ...CURRENCIES])].filter((c) => c !== cur && CURRENCIES.includes(c));
  const res = await form({
    title: `Cotizaciones · por 1 ${cur}`,
    fields: order.map((c) => ({ name: c, label: `${c} por 1 ${cur}`, type: 'number', step: 'any', value: trip.rates?.[c] })),
  });
  if (!res) return null;
  const rates = {};
  for (const [k, v] of Object.entries(res)) if (v > 0) rates[k] = v;
  return repo.saveTrip({ ...trip, rates });
}

// Campos estándar de precio para cualquier reserva o actividad.
export const paymentFields = (o, trip, label = 'Precio total') => [
  { name: 'cost', label, type: 'number', step: '0.01', value: o.cost },
  { name: 'currency', label: 'Moneda', type: 'select', options: CURRENCIES, value: o.currency || tripCur(trip) },
  { name: 'payments', label: 'Pagos (fecha y monto, en la moneda de arriba)', type: 'payments', full: true,
    value: hasPayments(o) ? o.payments : Number(o.paid) > 0 ? [{ date: '', amount: Number(o.paid) }] : [] },
];

// Pagos con fecha: o.payments = [{ date, amount }] en la moneda de la reserva. "paid" es su suma.
// Las reservas viejas sólo tienen "paid" (un total sin fecha).
export const hasPayments = (o) => Array.isArray(o.payments) && o.payments.length > 0;

// Lo pagado: si está marcado "Pagado" y no se cargó monto, se asume el total.
export const paidOf = (o) => {
  const cost = Number(o.cost) || 0;
  const raw = hasPayments(o) ? o.payments.reduce((s, p) => s + (Number(p.amount) || 0), 0) : o.paid;
  const paid = raw === null || raw === undefined || raw === '' ? (o.status === 'pagada' ? cost : 0) : Number(raw);
  return Math.min(paid, cost);
};

// Lista de pagos para mostrar: los que tienen fecha, o un pago sin fecha por lo pagado.
export function paymentsOf(o) {
  if (hasPayments(o)) return o.payments.filter((p) => Number(p.amount) > 0).map((p) => ({ date: p.date || '', amount: Number(p.amount) }));
  const p = paidOf(o);
  return p > 0 ? [{ date: '', amount: p }] : [];
}
export const dueOf = (o) => Math.max(0, (Number(o.cost) || 0) - paidOf(o));

export function payLine(o) {
  if (!Number(o.cost)) return '';
  const due = dueOf(o), paid = paidOf(o);
  return `💵 ${fmtMoney(o.cost, o.currency)}${due < 0.005 ? ' · <span class="ok-text">pagado</span>' : paid > 0 ? ` · <span class="warn-text">falta ${fmtMoney(due, o.currency)}</span>` : ' · <span class="warn-text">sin pagar</span>'}`;
}

// Cuenta en el presupuesto todo lo que no sea una "opción" en comparación.
export const isPlanned = (o) => o.status !== 'opcion' && Number(o.cost) > 0;

export const PLAN_CATS = [['traslados', '🚌 Traslados'], ['alojamiento', '🛏️ Alojamiento'], ['actividades', '🎯 Actividades'], ['otros', '📄 Otros']];
const planCategory = (o, kind) => {
  if (kind === 'activity' || o.type === 'actividad') return 'actividades';
  if (o.type === 'alojamiento') return 'alojamiento';
  if (o.type === 'vuelo' || o.type === 'transporte') return 'traslados';
  return 'otros';
};

export function planSummary(trip, bookings, activities) {
  const cats = Object.fromEntries(PLAN_CATS.map(([k]) => [k, { cost: 0, paid: 0 }]));
  const missing = new Set();
  const add = (o, kind) => {
    if (!isPlanned(o)) return;
    const c = toTrip(o.cost, o.currency, trip);
    if (c === null) { missing.add(o.currency); return; }
    const k = planCategory(o, kind);
    cats[k].cost += c;
    cats[k].paid += toTrip(paidOf(o), o.currency, trip);
  };
  bookings.forEach((b) => add(b, 'booking'));
  activities.forEach((a) => add(a, 'activity'));
  const total = Object.values(cats).reduce((s, c) => ({ cost: s.cost + c.cost, paid: s.paid + c.paid }), { cost: 0, paid: 0 });
  return { cats, total, missing: [...missing] };
}
