import { repo } from '../repo.js';
import { form, emptyState, fab, toast } from '../ui.js';
import { esc, fmtMoney, fmtDay, today, CURRENCIES, daysBetween } from '../utils.js';
import { tripCur, toTrip, editRates, ratesLine, planSummary, PLAN_CATS } from '../money.js';
import { renderBudget } from './budget.js';

export const EXPENSE_CATEGORIES = [
  ['alojamiento', '🏨 Alojamiento'], ['transporte', '🚌 Transporte'], ['comida', '🍽️ Comida'],
  ['actividades', '🤿 Actividades'], ['compras', '🛍️ Compras'], ['salud', '💊 Salud / seguro'], ['otros', '📦 Otros'],
];
const catLabel = (id) => (EXPENSE_CATEGORIES.find((c) => c[0] === id) || EXPENSE_CATEGORIES.at(-1))[1];

// Monto en la moneda del viaje: cambio manual si se cargó, si no la cotización del viaje.
export function inTripCurrency(e, trip) {
  const amount = Number(e.amount) || 0;
  if (!e.currency || e.currency === tripCur(trip)) return amount;
  if (Number(e.rate) > 0 && Number(e.rate) !== 1) return amount * Number(e.rate);
  const v = toTrip(amount, e.currency, trip);
  return v === null ? amount * (Number(e.rate) || 1) : v;
}
export const expenseTotal = (list, trip) => list.reduce((s, e) => s + inTripCurrency(e, trip), 0);

async function editExpense(trip, exp = {}) {
  const cur = tripCur(trip);
  const res = await form({
    title: exp.id ? 'Editar gasto' : 'Nuevo gasto',
    onDelete: exp.id ? true : undefined,
    fields: [
      { name: 'description', label: 'Concepto', value: exp.description, required: true, full: true, placeholder: 'Ej: Cena en el puerto' },
      { name: 'amount', label: 'Monto', type: 'number', step: '0.01', value: exp.amount, required: true },
      { name: 'currency', label: 'Moneda', type: 'select', options: CURRENCIES, value: exp.currency || cur },
      { name: 'category', label: 'Categoría', type: 'select', options: EXPENSE_CATEGORIES, value: exp.category || 'comida' },
      { name: 'date', label: 'Fecha', type: 'date', value: exp.date || today() },
      { name: 'paidWith', label: 'Medio de pago', type: 'select', options: ['Efectivo', 'Tarjeta', 'Transferencia', 'Otro'], value: exp.paidWith || 'Tarjeta' },
      { name: 'rate', label: `Cambio manual a ${cur} (opcional)`, type: 'number', step: 'any', value: Number(exp.rate) === 1 ? '' : exp.rate, placeholder: 'Vacío = cotización del viaje' },
    ],
  });
  if (!res) return;
  if (res.__delete) return repo.remove('expenses', exp.id);
  if (res.currency === cur || !(res.rate > 0)) res.rate = null;
  await repo.save('expenses', { ...exp, ...res, tripId: trip.id });
  if (res.currency !== cur && !res.rate && toTrip(1, res.currency, trip) === null) toast(`Falta la cotización de ${res.currency}: cargala en 💱 Editar`);
}

export async function renderExpenses({ el, trip, refresh }) {
  // Dos vistas: Presupuesto (estimado vs real) y Gastos del día a día
  let mode = 'presupuesto';
  try { mode = localStorage.getItem('pv.expView') || mode; } catch { /* */ }
  const segHtml = `<div class="seg view-seg wide"><button data-ev="presupuesto" class="${mode === 'presupuesto' ? 'on' : ''}">📊 Presupuesto</button><button data-ev="gastos" class="${mode === 'gastos' ? 'on' : ''}">💸 Gastos</button></div>`;
  const bindSeg = () => el.querySelectorAll('[data-ev]').forEach((b) => {
    b.onclick = () => { try { localStorage.setItem('pv.expView', b.dataset.ev); } catch { /* */ } refresh(); };
  });
  if (mode === 'presupuesto') return renderBudget({ el, trip, refresh, segHtml, bindSeg, inTripCurrency });
  const cur = tripCur(trip);
  const [list, bookings, activities] = await Promise.all(['expenses', 'bookings', 'itinerary'].map((s) => repo.list(s, trip.id)));
  list.sort((a, b) => (b.date || '').localeCompare(a.date || '') || (b.createdAt || '').localeCompare(a.createdAt || ''));
  const spent = expenseTotal(list, trip);
  const plan = planSummary(trip, bookings, activities);
  const total = plan.total.cost + spent;
  const due = plan.total.cost - plan.total.paid;
  const nDays = daysBetween(trip.startDate, trip.endDate).length;
  const missingRates = [...new Set([...plan.missing, ...list.filter((e) => e.currency !== cur && !(Number(e.rate) > 0 && Number(e.rate) !== 1) && toTrip(1, e.currency, trip) === null).map((e) => e.currency)])];

  // 1) Costo total del viaje: reservas planificadas + gastos del día a día
  let html = segHtml + `<section class="card summary">
    <div class="stats">
      <div><span class="muted small">Costo estimado</span><strong>${fmtMoney(total, cur)}</strong></div>
      <div><span class="muted small">Falta pagar</span><strong class="${due > 0.005 ? 'warn-text' : ''}">${fmtMoney(due, cur)}</strong></div>
      ${nDays ? `<div><span class="muted small">Por día</span><strong>${fmtMoney(total / nDays, cur)}</strong></div>` : ''}
    </div>
    ${trip.budget ? `<div class="bar"><i style="width:${Math.min(100, (total / trip.budget) * 100)}%" class="${total > trip.budget ? 'over' : ''}"></i></div>
      <p class="small muted">${total <= trip.budget ? `Quedan ${fmtMoney(trip.budget - total, cur)}` : `Excede en ${fmtMoney(total - trip.budget, cur)}`} del presupuesto de ${fmtMoney(trip.budget, cur)}</p>` : ''}
    <div class="cats">
      ${PLAN_CATS.filter(([k]) => plan.cats[k].cost > 0).map(([k, label]) => {
        const c = plan.cats[k], d = c.cost - c.paid;
        return `<div class="cat-row"><span>${label}</span><div class="bar thin"><i style="width:${total ? (c.cost / total) * 100 : 0}%"></i></div>
          <span class="num">${fmtMoney(c.cost, cur)}${d > 0.005 ? `<span class="sub warn-text">falta ${fmtMoney(d, cur)}</span>` : ''}</span></div>`;
      }).join('')}
      ${spent ? `<div class="cat-row"><span>💸 Gastos en el viaje</span><div class="bar thin"><i style="width:${(spent / total) * 100}%"></i></div><span class="num">${fmtMoney(spent, cur)}</span></div>` : ''}
    </div>
    <div class="rates-row"><span class="small muted">💱 ${ratesLine(trip) || 'Sin cotizaciones cargadas'}</span><button class="btn small-btn" data-rates>Editar</button></div>
    ${missingRates.length ? `<div class="alert">Falta la cotización de ${missingRates.join(', ')}: esos montos no se suman.</div>` : ''}
  </section>
  <p class="small muted pad">Pasajes, alojamientos y actividades se cargan en Destinos y Reservas; acá abajo van los gastos del día a día.</p>`;

  // 2) Gastos del día a día
  if (!list.length) {
    html += emptyState('💸', 'Registrá lo que vas gastando durante el viaje.', 'Agregar gasto');
  } else {
    const byCat = {};
    for (const e of list) byCat[e.category] = (byCat[e.category] || 0) + inTripCurrency(e, trip);
    html += `<div class="section-head"><h3>💸 Gastos en el viaje · ${fmtMoney(spent, cur)}</h3></div>
      <div class="cats card">${Object.entries(byCat).sort((a, b) => b[1] - a[1]).map(([c, v]) => `<div class="cat-row"><span>${catLabel(c)}</span>
        <div class="bar thin"><i style="width:${(v / spent) * 100}%"></i></div><span class="num">${fmtMoney(v, cur)}</span></div>`).join('')}</div>`;
    let lastDate = null;
    html += '<div class="list">';
    for (const e of list) {
      if (e.date !== lastDate) { html += `<h4 class="group">${e.date ? fmtDay(e.date) : 'Sin fecha'}</h4>`; lastDate = e.date; }
      const foreign = e.currency && e.currency !== cur;
      html += `<button class="row" data-id="${e.id}">
        <span class="row-icon">${catLabel(e.category).split(' ')[0]}</span>
        <span class="row-main"><span>${esc(e.description)}</span><span class="small muted">${esc(e.paidWith || '')}${foreign ? ` · ${fmtMoney(e.amount, e.currency)}` : ''}</span></span>
        <span class="num">${fmtMoney(inTripCurrency(e, trip), cur)}</span>
      </button>`;
    }
    html += `</div>${fab('Agregar gasto')}`;
  }
  el.innerHTML = html;
  bindSeg();

  el.querySelector('[data-rates]').onclick = async () => { const t = await editRates(trip, missingRates); if (t) Object.assign(trip, t); refresh(); };
  el.querySelectorAll('[data-add]').forEach((b) => { b.onclick = async () => { await editExpense(trip); refresh(); }; });
  el.querySelectorAll('[data-id]').forEach((b) => {
    b.onclick = async () => { await editExpense(trip, list.find((x) => x.id === b.dataset.id)); refresh(); };
  });
}
