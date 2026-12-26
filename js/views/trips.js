import { repo } from '../repo.js';
import { form, emptyState, fab, toast } from '../ui.js';
import { esc, fmtDate, fmtDay, daysUntil, daysBetween, CURRENCIES, fmtMoney, flag } from '../utils.js';
import { expenseTotal } from './expenses.js';
import { logsBox } from './logs.js';
import { planSummary } from '../money.js';

export async function editTrip(trip = {}) {
  const res = await form({
    title: trip.id ? 'Editar viaje' : 'Nuevo viaje',
    onDelete: trip.id ? true : undefined,
    fields: [
      { name: 'name', label: 'Nombre del viaje', value: trip.name, required: true, full: true, placeholder: 'Ej: Utila 2027' },
      { name: 'destination', label: 'Descripción corta', value: trip.destination, full: true, placeholder: 'Ej: Caribe hondureño (los países van en Destinos)' },
      { name: 'startDate', label: 'Desde', type: 'date', value: trip.startDate },
      { name: 'endDate', label: 'Hasta', type: 'date', value: trip.endDate },
      { name: 'currency', label: 'Moneda del viaje', type: 'select', options: CURRENCIES, value: trip.currency || 'USD' },
      { name: 'budget', label: 'Presupuesto', type: 'number', step: '0.01', value: trip.budget },
      { name: 'notes', label: 'Notas', type: 'textarea', value: trip.notes, full: true },
    ],
  });
  if (!res) return null;
  if (res.__delete) { await repo.deleteTrip(trip.id); return 'deleted'; }
  if (res.startDate && res.endDate && res.endDate < res.startDate) [res.startDate, res.endDate] = [res.endDate, res.startDate];
  return repo.saveTrip({ ...trip, ...res });
}

function countdown(t) {
  const n = daysUntil(t.startDate);
  const end = daysUntil(t.endDate);
  if (n === null) return '';
  if (n > 1) return `Faltan ${n} días`;
  if (n === 1) return 'Sale mañana';
  if (n === 0) return 'Sale hoy';
  if (end !== null && end >= 0) return 'En curso';
  return 'Terminado';
}

export async function renderTrips({ el, refresh }) {
  const trips = (await repo.trips()).sort((a, b) => (a.startDate || '9999').localeCompare(b.startDate || '9999'));
  // Viajes importados de planillas que vienen publicados junto a la app (seed.json), si existen.
  const seed = await fetch('seed.json', { cache: 'no-cache' }).then((r) => (r.ok ? r.json() : null)).catch(() => null);
  // Se ofrece si el viaje no está cargado o si el archivo incluido es más nuevo.
  const missing = (seed?.trips || []).map((s) => ({ s, cur: trips.find((t) => t.id === s.id) }))
    .filter(({ s, cur }) => !cur || (s.updatedAt || '') > (cur.updatedAt || ''));
  const seedBox = missing.length ? `<div class="card seed-box"><p class="small muted">Viajes importados de tus planillas</p>
      ${missing.map(({ s, cur }) => `<button class="btn" data-seed>${cur ? '🔄 Actualizar' : '⬇️ Cargar'} «${esc(s.name)}»</button>`).join('')}</div>` : '';
  if (!trips.length) {
    el.innerHTML = emptyState('✈️', 'Todavía no tenés viajes. Creá el primero para empezar a planificar.', 'Crear viaje') + seedBox;
  } else {
    const cards = await Promise.all(trips.map(async (t) => {
      // Costo estimado = reservas y actividades planificadas + gastos del día a día
      const [exps, bks, acts] = await Promise.all(['expenses', 'bookings', 'itinerary'].map((s) => repo.list(s, t.id)));
      const plan = planSummary(t, bks, acts);
      const spent = plan.total.cost + expenseTotal(exps, t);
      const due = plan.total.cost - plan.total.paid;
      const countries = await repo.list('countries', t.id);
      const dests = await repo.list('destinations', t.id);
      const firstDate = (c) => dests.filter((d) => d.countryId === c.id).map((d) => d.startDate).filter(Boolean).sort()[0] || '9999';
      countries.sort((a, b) => firstDate(a).localeCompare(firstDate(b)));
      const names = countries.length ? countries.map((c) => esc(c.name)).join(', ') : esc(t.destination || 'Sin destinos todavía');
      const flags = countries.map((c) => flag(c.code)).join(' ');
      const pct = t.budget ? Math.min(100, Math.round((spent / t.budget) * 100)) : null;
      const status = countdown(t);
      const done = status === 'Terminado';
      const live = status === 'En curso' || status === 'Sale hoy';
      const nDays = daysBetween(t.startDate, t.endDate).length;
      const yr = (d) => (d ? d.slice(0, 4) : '');
      const money = pct !== null
        ? `<div class="bar"><i style="width:${pct}%" class="${spent > t.budget ? 'over' : ''}"></i></div>
           <p class="small">${fmtMoney(spent, t.currency)} <span class="muted">de ${fmtMoney(t.budget, t.currency)}</span>${due > 0.005 ? ` · <span class="warn-text">falta pagar ${fmtMoney(due, t.currency)}</span>` : ''}</p>`
        : spent ? `<p class="small"><span class="muted">Costo estimado</span> ${fmtMoney(spent, t.currency)}${due > 0.005 ? `<br><span class="warn-text">Falta pagar ${fmtMoney(due, t.currency)}</span>` : ''}</p>` : '';
      const html = `<a class="ticket ${done ? 'past' : ''} ${live ? 'live' : ''}" href="#/viaje/${t.id}/itinerario">
        <div class="t-main">
          <div class="t-top">${flags ? `<span class="t-flags">${flags}</span>` : '<span></span>'}${status ? `<span class="chip ${done ? 'muted' : live ? 'now' : ''}">${status}</span>` : ''}</div>
          <h3>${esc(t.name)}</h3>
          <p class="muted">${names}${dests.length ? ` · ${dests.length} destinos` : ''}</p>
        </div>
        ${t.startDate ? `<div class="t-stub">
          <div><span>Sale</span><strong>${fmtDay(t.startDate)}</strong><em>${yr(t.startDate)}</em></div>
          ${t.endDate ? `<div><span>Vuelve</span><strong>${fmtDay(t.endDate)}</strong><em>${yr(t.endDate)}</em></div>` : ''}
          ${nDays ? `<div class="t-days"><span>Días</span><strong>${nDays}</strong></div>` : ''}
        </div>` : ''}
        ${money ? `<div class="t-money">${money}</div>` : ''}
      </a>`;
      return { html, done };
    }));
    const next = cards.filter((c) => !c.done).map((c) => c.html).join('');
    const past = cards.filter((c) => c.done).map((c) => c.html).reverse().join('');
    const both = next && past;
    el.innerHTML = `${both ? '<h2 class="group">Próximos y en curso</h2>' : ''}<div class="list">${next}</div>
      ${past ? `${both ? '<h2 class="group">Viajes anteriores</h2>' : ''}<div class="list">${past}</div>` : ''}
      ${seedBox}${fab('Nuevo viaje')}`;

  }
  el.insertAdjacentHTML('afterbegin', await logsBox());
  el.querySelectorAll('[data-seed]').forEach((b) => {
    b.onclick = async () => { const n = await repo.importAll(seed); toast(`Cargados ${n} registros`); refresh(); };
  });
  el.querySelectorAll('[data-add]').forEach((b) => {
    b.onclick = async () => {
      const t = await editTrip();
      if (t && t !== 'deleted') location.hash = `#/viaje/${t.id}/destinos`;
      else refresh();
    };
  });
}
