import { repo } from '../repo.js';
import { form, emptyState, fab, toast } from '../ui.js';
import { esc, fmtMoney, fmtDay, today, CURRENCIES, daysBetween } from '../utils.js';
import { tripCur, toTrip, editRates, ratesLine, planSummary, PLAN_CATS, paymentsOf, isPlanned } from '../money.js';
import { renderBudget } from './budget.js';
import { spendingSeries, spendingChartHtml, bindSpendingChart } from '../spending.js';
import { editActivity, activityIcon } from './activities.js';
import { editStay } from './stays.js';
import { editTransfer, transferIcon } from './transfers.js';
import { editAnyBooking } from './bookings.js';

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

// Moneda en la que se muestran los montos (se recuerda por viaje en este dispositivo)
export function displayCurrency(trip) {
  const cur = tripCur(trip);
  const options = [cur, ...Object.entries(trip.rates || {}).filter(([c, v]) => c !== cur && v > 0).map(([c]) => c)];
  let want = cur;
  try { want = localStorage.getItem(`pv.dispCur.${trip.id}`) || cur; } catch { /* */ }
  const code = options.includes(want) ? want : cur;
  return { code, options, k: code === cur ? 1 : Number(trip.rates[code]) };
}
const curSelect = (disp) => (disp.options.length > 1 ? `<label class="cur-pick small muted">Ver en
  <select data-dispcur>${disp.options.map((c) => `<option ${c === disp.code ? 'selected' : ''}>${c}</option>`).join('')}</select></label>` : '');
const bindCur = (el, trip, refresh) => {
  const s = el.querySelector('[data-dispcur]');
  if (s) s.onchange = () => { try { localStorage.setItem(`pv.dispCur.${trip.id}`, s.value); } catch { /* */ } refresh(); };
};

export async function renderExpenses({ el, trip, refresh }) {
  // Dos vistas: Presupuesto (estimado vs real) y Gastos del día a día
  let mode = 'presupuesto';
  try { mode = localStorage.getItem('pv.expView') || mode; } catch { /* */ }
  const disp = displayCurrency(trip);
  const segHtml = `<div class="exp-top"><div class="seg view-seg wide"><button data-ev="presupuesto" class="${mode === 'presupuesto' ? 'on' : ''}">📊 Presupuesto</button><button data-ev="gastos" class="${mode === 'gastos' ? 'on' : ''}">💸 Gastos</button></div>${curSelect(disp)}</div>`;
  const bindSeg = () => {
    el.querySelectorAll('[data-ev]').forEach((b) => {
      b.onclick = () => { try { localStorage.setItem('pv.expView', b.dataset.ev); } catch { /* */ } refresh(); };
    });
    bindCur(el, trip, refresh);
  };
  if (mode === 'presupuesto') return renderBudget({ el, trip, refresh, segHtml, bindSeg, inTripCurrency, disp });
  const cur = tripCur(trip);
  const show = disp.code;
  const m = (v) => fmtMoney(v * disp.k, show); // v en la moneda del viaje
  const [list, bookings, activities, dests] = await Promise.all(['expenses', 'bookings', 'itinerary', 'destinations'].map((s) => repo.list(s, trip.id)));
  const spent = expenseTotal(list, trip);
  const plan = planSummary(trip, bookings, activities);
  const total = plan.total.cost + spent;
  const due = plan.total.cost - plan.total.paid;
  const nDays = daysBetween(trip.startDate, trip.endDate).length;
  const missingRates = [...new Set([...plan.missing, ...list.filter((e) => e.currency !== cur && !(Number(e.rate) > 0 && Number(e.rate) !== 1) && toTrip(1, e.currency, trip) === null).map((e) => e.currency)])];

  // Pagos de reservas y actividades: se muestran junto a los gastos (ya están en el costo de arriba)
  const pays = [];
  for (const [store, arr] of [['bookings', bookings], ['itinerary', activities]]) {
    for (const o of arr.filter((x) => isPlanned(x))) {
      paymentsOf(o).forEach((p, i) => {
        const v = toTrip(p.amount, o.currency || cur, trip);
        if (v === null) return;
        pays.push({ pay: true, store, ref: o.id, id: `${o.id}#${i}`, date: p.date, value: v, amount: p.amount, currency: o.currency || cur,
          description: o.title || 'Reserva', icon: store === 'itinerary' ? activityIcon(o.kind) : o.type === 'alojamiento' ? '🛏️' : transferIcon(o) });
      });
    }
  }
  const paid = pays.reduce((s, p) => s + p.value, 0);
  const rows = [...list.map((e) => ({ ...e, value: inTripCurrency(e, trip) })), ...pays];
  rows.sort((a, b) => (b.date || '').localeCompare(a.date || '') || (a.pay ? 1 : 0) - (b.pay ? 1 : 0) || (b.createdAt || '').localeCompare(a.createdAt || ''));

  // 1) Costo total del viaje: reservas planificadas + gastos del día a día
  const series = spendingSeries({ trip, dests, bookings, activities, expenses: list, inTripCurrency });
  let html = segHtml + `<section class="card summary">
    <div class="stats">
      <div><span class="muted small">Costo estimado</span><strong>${m(total)}</strong></div>
      <div><span class="muted small">Falta pagar</span><strong class="${due > 0.005 ? 'warn-text' : ''}">${m(due)}</strong></div>
      ${nDays ? `<div><span class="muted small">Por día</span><strong>${m(total / nDays)}</strong></div>` : ''}
    </div>
    ${trip.budget ? `<div class="bar"><i style="width:${Math.min(100, (total / trip.budget) * 100)}%" class="${total > trip.budget ? 'over' : ''}"></i></div>
      <p class="small muted">${total <= trip.budget ? `Quedan ${m(trip.budget - total)}` : `Excede en ${m(total - trip.budget)}`} del presupuesto de ${m(trip.budget)}</p>` : ''}
    <div class="cats">
      ${PLAN_CATS.filter(([k]) => plan.cats[k].cost > 0).map(([k, label]) => {
        const c = plan.cats[k], d = c.cost - c.paid;
        return `<div class="cat-row"><span>${label}</span><div class="bar thin"><i style="width:${total ? (c.cost / total) * 100 : 0}%"></i></div>
          <span class="num">${m(c.cost)}${d > 0.005 ? `<span class="sub warn-text">falta ${m(d)}</span>` : ''}</span></div>`;
      }).join('')}
      ${spent ? `<div class="cat-row"><span>💸 Gastos en el viaje</span><div class="bar thin"><i style="width:${(spent / total) * 100}%"></i></div><span class="num">${m(spent)}</span></div>` : ''}
    </div>
    <div class="rates-row"><span class="small muted">💱 ${ratesLine(trip) || 'Sin cotizaciones cargadas'}</span><button class="btn small-btn" data-rates>Editar</button></div>
    ${missingRates.length ? `<div class="alert">Falta la cotización de ${missingRates.join(', ')}: esos montos no se suman.</div>` : ''}
  </section>
  ${series ? `<div class="section-head mt"><h3>📈 Evolución del gasto</h3></div><section class="card">${spendingChartHtml(series, { cur: show, k: disp.k })}</section>` : ''}`;

  // 2) Lo pagado: gastos del día a día + pagos de reservas y actividades
  if (!rows.length) {
    html += emptyState('💸', 'Registrá lo que vas gastando durante el viaje.', 'Agregar gasto');
  } else {
    const byCat = {};
    for (const e of list) byCat[e.category] = (byCat[e.category] || 0) + inTripCurrency(e, trip);
    const catRows = Object.entries(byCat).map(([c, v]) => [catLabel(c), v]);
    if (paid) catRows.push(['🧾 Pagos de reservas y actividades', paid]);
    const all = spent + paid;
    html += `<div class="section-head mt"><h3>💸 Pagado · ${m(all)}</h3></div>
      <div class="cats card">${catRows.sort((a, b) => b[1] - a[1]).map(([label, v]) => `<div class="cat-row"><span>${label}</span>
        <div class="bar thin"><i style="width:${all ? (v / all) * 100 : 0}%"></i></div><span class="num">${m(v)}</span></div>`).join('')}</div>
      <p class="small muted pad">Los pagos de reservas y actividades (🧾) se editan en la reserva o actividad: ya están contados en el costo de arriba.</p>`;
    let lastDate = null;
    html += '<div class="list">';
    for (const e of rows) {
      if (e.date !== lastDate) { html += `<h4 class="group">${e.date ? fmtDay(e.date) : 'Pagos sin fecha'}</h4>`; lastDate = e.date; }
      const foreign = e.currency && e.currency !== show;
      const sub = e.pay ? `🧾 Pago de ${e.store === 'itinerary' ? 'actividad' : 'reserva'}` : esc(e.paidWith || '');
      html += `<button class="row ${e.pay ? 'pay' : ''}" ${e.pay ? `data-pay="${e.store}:${e.ref}"` : `data-id="${e.id}"`}>
        <span class="row-icon">${e.pay ? e.icon : catLabel(e.category).split(' ')[0]}</span>
        <span class="row-main"><span>${esc(e.description)}</span><span class="small muted">${sub}${foreign ? ` · ${fmtMoney(e.amount, e.currency)}` : ''}</span></span>
        <span class="num">${m(e.value)}</span>
      </button>`;
    }
    html += `</div>${fab('Agregar gasto')}`;
  }
  el.innerHTML = html;
  bindSeg();
  bindSpendingChart(el, series, { cur: show, k: disp.k });

  el.querySelector('[data-rates]').onclick = async () => { const t = await editRates(trip, missingRates); if (t) Object.assign(trip, t); refresh(); };
  el.querySelectorAll('[data-add]').forEach((b) => { b.onclick = async () => { await editExpense(trip); refresh(); }; });
  el.querySelectorAll('[data-id]').forEach((b) => {
    b.onclick = async () => { await editExpense(trip, list.find((x) => x.id === b.dataset.id)); refresh(); };
  });
  el.querySelectorAll('[data-pay]').forEach((b) => {
    b.onclick = async () => {
      const [store, id] = b.dataset.pay.split(':');
      if (store === 'itinerary') await editActivity(trip, activities.find((x) => x.id === id));
      else {
        const o = bookings.find((x) => x.id === id);
        if (o.type === 'alojamiento') await editStay(trip, null, o);
        else if (o.type === 'vuelo' || o.type === 'transporte') await editTransfer(trip, o);
        else await editAnyBooking(trip, o);
      }
      refresh();
    };
  });
}
