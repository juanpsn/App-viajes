import { repo } from '../repo.js';
import { form, emptyState, fab, toast, actionSheet } from '../ui.js';
import { esc, fmtDay, today } from '../utils.js';
import { paymentFields, payLine } from '../money.js';
import { editStay, lodgingIcon } from './stays.js';
import { editTransfer, isTransfer, transferIcon, duration } from './transfers.js';

export const BOOKING_TYPES = [
  ['vuelo', '✈️ Vuelo'], ['alojamiento', '🏨 Alojamiento'], ['transporte', '🚌 Transporte / ferry'],
  ['auto', '🚗 Auto'], ['actividad', '🤿 Actividad / curso'], ['seguro', '🛡️ Seguro'], ['otro', '📄 Otro'],
];
// Tipos que se cargan con el formulario genérico (traslados y alojamientos tienen el suyo).
const OTHER_TYPES = [['auto', '🚗 Alquiler de auto'], ['actividad', '🎟️ Entrada / tour'], ['seguro', '🛡️ Seguro'], ['otro', '📄 Otro']];
export const bookingIcon = (t) => (BOOKING_TYPES.find((x) => x[0] === t) || BOOKING_TYPES.at(-1))[1].split(' ')[0];

async function editBooking(trip, b = {}) {
  const res = await form({
    title: b.id ? 'Editar reserva' : 'Nueva reserva',
    onDelete: b.id ? true : undefined,
    fields: [
      { name: 'type', label: 'Tipo', type: 'select', options: OTHER_TYPES.some(([k]) => k === b.type) || !b.type ? OTHER_TYPES : BOOKING_TYPES, value: b.type || 'seguro' },
      { name: 'code', label: 'Código / localizador', value: b.code, placeholder: 'ABC123' },
      { name: 'title', label: 'Descripción', value: b.title, required: true, full: true, placeholder: 'Ej: Seguro de viaje' },
      { name: 'provider', label: 'Empresa', value: b.provider, placeholder: 'Empresa / agencia' },
      { name: 'status', label: 'Estado', type: 'select', options: [['confirmada', 'Confirmada'], ['pendiente', 'Pendiente'], ['pagada', 'Pagada'], ['opcion', 'Opción (sin reservar)']], value: b.status || 'confirmada' },
      { name: 'startDate', label: 'Fecha inicio', type: 'date', value: b.startDate || trip.startDate },
      { name: 'startTime', label: 'Hora', type: 'time', value: b.startTime },
      { name: 'endDate', label: 'Fecha fin', type: 'date', value: b.endDate },
      { name: 'endTime', label: 'Hora fin', type: 'time', value: b.endTime },
      { name: 'location', label: 'Dirección / lugar', value: b.location, full: true },
      ...paymentFields(b, trip),
      { name: 'link', label: 'Enlace', type: 'url', value: b.link, full: true, placeholder: 'https://…' },
      { name: 'notes', label: 'Notas', type: 'textarea', value: b.notes, full: true },
    ],
  });
  if (!res) return;
  if (res.__delete) return repo.remove('bookings', b.id);
  await repo.save('bookings', { ...b, ...res, tripId: trip.id });
}

const when = (b) => [b.startDate && fmtDay(b.startDate), b.startTime].filter(Boolean).join(' ')
  + (b.endDate && b.endDate !== b.startDate ? ` → ${fmtDay(b.endDate)}${b.endTime ? ' ' + b.endTime : ''}` : (b.endTime ? ` → ${b.endTime}` : ''));

export async function renderBookings({ el, trip, refresh }) {
  const list = (await repo.list('bookings', trip.id))
    .sort((a, b) => `${a.startDate || '9999'}${a.startTime || ''}`.localeCompare(`${b.startDate || '9999'}${b.startTime || ''}`));
  if (!list.length) {
    el.innerHTML = emptyState('🎫', 'Guardá pasajes, alojamientos, seguros y entradas con su código de reserva y lo que falta pagar.', 'Agregar reserva');
  } else {
    const t = today();
    const upcoming = list.filter((b) => !b.startDate || (b.endDate || b.startDate) >= t);
    const past = list.filter((b) => !upcoming.includes(b));
    const card = (b) => `<article class="card booking ${b.status === 'pendiente' ? 'pending' : ''}" data-id="${b.id}">
      <div class="booking-head"><span class="row-icon">${isTransfer(b) ? transferIcon(b) : b.type === 'alojamiento' && b.lodgingType ? lodgingIcon(b.lodgingType) : bookingIcon(b.type)}</span>
        <div class="row-main"><strong>${esc(b.title)}</strong><span class="small muted">${[esc(b.provider || ''), when(b), isTransfer(b) ? duration(b) : ''].filter(Boolean).join(' · ')}</span></div>
        ${b.status === 'pendiente' ? '<span class="chip warn">Pendiente</span>' : b.status === 'opcion' ? '<span class="chip muted">Opción</span>' : ''}</div>
      ${b.code ? `<button class="code" data-copy="${esc(b.code)}" title="Copiar">${esc(b.code)} <span class="small">⧉</span></button>` : ''}
      ${b.location ? `<a class="small link" target="_blank" rel="noopener" href="https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(b.location)}">📍 ${esc(b.location)}</a>` : ''}
      ${b.legs ? `<p class="small notes">${esc(b.legs)}</p>` : ''}
      ${b.baggage ? `<p class="small muted">🧳 ${esc(b.baggage)}</p>` : ''}
      ${b.cost ? `<p class="small muted">${payLine(b)}</p>` : ''}
      ${b.link ? `<a class="small link" target="_blank" rel="noopener" href="${esc(b.link)}">Abrir enlace ↗</a>` : ''}
      ${b.notes ? `<p class="small notes">${esc(b.notes)}</p>` : ''}
    </article>`;
    el.innerHTML = `<div class="list">${upcoming.map(card).join('')}</div>
      ${past.length ? `<h4 class="group">Pasadas</h4><div class="list faded">${past.map(card).join('')}</div>` : ''}
      ${fab('Agregar reserva')}`;
  }

  el.querySelectorAll('[data-add]').forEach((b) => {
    b.onclick = async () => {
      const kind = await actionSheet('Nueva reserva', [
        { id: 'transfer', label: '✈️  Pasaje / traslado' },
        { id: 'stay', label: '🛏️  Alojamiento' },
        { id: 'other', label: '🎟️  Otra (seguro, auto, entrada…)' },
      ]);
      if (kind === 'transfer') await editTransfer(trip, {}, { date: trip.startDate });
      if (kind === 'stay') await editStay(trip, null, {});
      if (kind === 'other') await editBooking(trip);
      refresh();
    };
  });
  el.querySelectorAll('[data-copy]').forEach((b) => {
    b.onclick = async (e) => {
      e.stopPropagation();
      try { await navigator.clipboard.writeText(b.dataset.copy); toast('Código copiado'); } catch { toast(b.dataset.copy); }
    };
  });
  el.querySelectorAll('article[data-id]').forEach((c) => {
    c.onclick = async (e) => {
      if (e.target.closest('a')) return;
      const b = list.find((x) => x.id === c.dataset.id);
      if (b.type === 'alojamiento') await editStay(trip, null, b);
      else if (isTransfer(b)) await editTransfer(trip, b);
      else await editBooking(trip, b);
      refresh();
    };
  });
}
