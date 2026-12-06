// Traslados (pasajes): tramos de un lugar a otro. Se guardan en "bookings" con
// type 'vuelo' o 'transporte', así también aparecen en Reservas y en el Itinerario.
import { repo } from '../repo.js';
import { form } from '../ui.js';
import { esc, fmtDay } from '../utils.js';
import { paymentFields, payLine } from '../money.js';
import { STAY_STATUS, stayStatusLabel } from './stays.js';

export const TRANSFER_MODES = [
  ['vuelo', '✈️ Vuelo'], ['bus', '🚌 Bus'], ['ferry', '⛴️ Ferry / barco'], ['tren', '🚆 Tren'],
  ['auto', '🚗 Auto / transfer'], ['metro', '🚇 Metro / urbano'], ['otro', '🧭 Otro'],
];
export const modeIcon = (m) => (TRANSFER_MODES.find((x) => x[0] === m) || TRANSFER_MODES.at(-1))[1].split(' ')[0];
export const isTransfer = (b) => b.type === 'vuelo' || b.type === 'transporte';
export const transferIcon = (b) => modeIcon(b.mode || (b.type === 'vuelo' ? 'vuelo' : 'bus'));

// Duración real del tramo: llegada − salida (en hora local) − diferencia horaria.
// tzDiff = hora del destino − hora del origen (ej. Montevideo → San Pedro Sula = −3).
export function duration(b) {
  if (!b.startDate || !b.startTime || !b.endTime) return '';
  const s = new Date(`${b.startDate}T${b.startTime}`);
  const e = new Date(`${b.endDate || b.startDate}T${b.endTime}`);
  const m = Math.round((e - s) / 60000 - (Number(b.tzDiff) || 0) * 60);
  if (!(m > 0) || m > 7 * 1440) return '';
  const h = Math.floor(m / 60), mm = m % 60;
  return h ? `${h} h${mm ? ` ${String(mm).padStart(2, '0')} min` : ''}` : `${mm} min`;
}

// Separa "Origen → Destino" de reservas cargadas antes de existir los campos.
const splitTitle = (t) => { const p = String(t || '').split(/\s*(?:→|->)\s*/); return p.length === 2 ? p : [null, null]; };

export async function editTransfer(trip, t = {}, defaults = {}) {
  const [oldFrom, oldTo] = splitTitle(t.title);
  const res = await form({
    title: t.id ? 'Editar traslado' : 'Nuevo traslado',
    onDelete: t.id ? true : undefined,
    fields: [
      { name: 'from', label: 'Desde', value: t.from ?? oldFrom ?? defaults.from, required: true, placeholder: 'Ej: Montevideo (MVD)' },
      { name: 'to', label: 'Hasta', value: t.to ?? oldTo ?? defaults.to, required: true, placeholder: 'Ej: San Pedro Sula (SAP)' },
      { name: 'mode', label: 'Medio', type: 'select', options: TRANSFER_MODES, value: t.mode || (t.type === 'vuelo' ? 'vuelo' : defaults.mode || 'vuelo') },
      { name: 'provider', label: 'Empresa', value: t.provider, placeholder: 'COPA, Dream Ferry…' },
      { name: 'startDate', label: 'Salida', type: 'date', value: t.startDate || defaults.date },
      { name: 'startTime', label: 'Hora salida', type: 'time', value: t.startTime },
      { name: 'endDate', label: 'Llegada', type: 'date', value: t.endDate || t.startDate || defaults.date },
      { name: 'endTime', label: 'Hora llegada', type: 'time', value: t.endTime },
      { name: 'tzDiff', label: 'Dif. horaria (h)', type: 'number', step: '0.5', value: t.tzDiff, placeholder: 'Ej: -3' },
      { name: 'code', label: 'Código de reserva', value: t.code },
      { name: 'status', label: 'Estado', type: 'select', options: STAY_STATUS, value: t.status || 'confirmada', full: true },
      { name: 'legs', label: 'Escalas / tramos (uno por línea)', type: 'textarea', value: t.legs, full: true, placeholder: 'MVD 02:27 → PTY 07:47\nPTY 11:34 → SAP 12:45' },
      { name: 'baggage', label: 'Equipaje', value: t.baggage, full: true, placeholder: 'Ej: Carry + 23 kg' },
      ...paymentFields(t, trip),
      { name: 'link', label: 'Enlace', type: 'url', value: t.link, full: true, placeholder: 'https://…' },
      { name: 'notes', label: 'Notas', type: 'textarea', value: t.notes, full: true, placeholder: 'Frecuencias, punto de encuentro…' },
    ],
  });
  if (!res) return null;
  if (res.__delete) { await repo.remove('bookings', t.id); return 'deleted'; }
  if (res.endDate && res.startDate && res.endDate < res.startDate) res.endDate = res.startDate;
  if (!res.endDate) res.endDate = res.startDate;
  return repo.save('bookings', {
    ...t, ...res, tripId: trip.id, gap: t.gap ?? defaults.gap ?? null,
    type: res.mode === 'vuelo' ? 'vuelo' : 'transporte',
    title: `${res.from} → ${res.to}`,
  });
}

// Fila compacta de un traslado (para Destinos).
export function transferRow(t) {
  const dur = duration(t);
  const when = [t.startDate && fmtDay(t.startDate), t.startTime].filter(Boolean).join(' ');
  return `<button class="transfer ${t.status === 'opcion' ? 'option' : ''}" data-transfer="${t.id}">
    <span class="t-icon">${transferIcon(t)}</span>
    <span class="row-main"><span>${esc(t.from || t.title)}${t.to ? ` → ${esc(t.to)}` : ''}</span>
      <span class="small muted">${[when, esc(t.provider || ''), dur].filter(Boolean).join(' · ')}${t.status === 'opcion' || t.status === 'pendiente' ? ` · ${stayStatusLabel(t.status)}` : ''}</span>
      ${t.cost ? `<span class="small muted">${payLine(t)}</span>` : ''}</span>
  </button>`;
}
