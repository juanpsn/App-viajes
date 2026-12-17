import { parseCoords, fmtCoords } from '../worldmap.js';
// Alojamientos: se guardan como reservas de tipo "alojamiento" vinculadas a un destino
// (destinationId). Así aparecen en el destino, en Reservas y en el Itinerario sin duplicar datos.
import { repo } from '../repo.js';
import { form } from '../ui.js';
import { daysBetween } from '../utils.js';
import { paymentFields } from '../money.js';
import { destinationsOn } from './destinations.js';

export const LODGING_TYPES = [
  ['hotel', '🏨 Hotel'], ['hostel', '🛏️ Hostel'], ['apartamento', '🏠 Apartamento / Airbnb'],
  ['casa', '🏡 Casa de familia / amigos'], ['camping', '⛺ Camping'], ['transporte', '🚌 Noche en viaje'], ['otro', '📄 Otro'],
];
export const lodgingIcon = (t) => (LODGING_TYPES.find((x) => x[0] === t) || LODGING_TYPES[0])[1].split(' ')[0];

export const STAY_STATUS = [
  ['confirmada', 'Reservado'], ['pagada', 'Pagado'], ['pendiente', 'Pendiente de confirmar'], ['opcion', 'Opción (sin reservar)'],
];
export const stayStatusLabel = (s) => (STAY_STATUS.find((x) => x[0] === s) || STAY_STATUS[0])[1];

export const isStay = (b) => b.type === 'alojamiento';
// Las "opciones" son alternativas que estás comparando: no cuentan como noches cubiertas.
export const isBookedStay = (b) => isStay(b) && b.status !== 'opcion';

// Noches que cubre un alojamiento (check-in incluido, check-out excluido).
export const stayNights = (s) => (s.startDate && s.endDate ? daysBetween(s.startDate, s.endDate).slice(0, -1) : (s.startDate ? [s.startDate] : []));

// Noches del destino que no tienen alojamiento reservado.
export function uncoveredNights(dest, stays) {
  if (!dest.startDate || !dest.endDate) return [];
  const needed = daysBetween(dest.startDate, dest.endDate).slice(0, -1);
  const covered = new Set(stays.filter(isBookedStay).flatMap(stayNights));
  return needed.filter((n) => !covered.has(n));
}

export async function editStay(trip, dest, s = {}) {
  const dests = (await repo.list('destinations', trip.id)).sort((a, b) => (a.startDate || '9999').localeCompare(b.startDate || '9999'));
  const res = await form({
    title: s.id ? 'Editar alojamiento' : 'Agregar alojamiento',
    onDelete: s.id ? true : undefined,
    fields: [
      { name: 'title', label: 'Nombre', value: s.title, required: true, full: true, placeholder: 'Ej: Hostel en el muelle' },
      { name: 'destinationId', label: 'Destino', type: 'select', options: [['', '— Sin destino —'], ...dests.map((d) => [d.id, d.name])], value: s.destinationId || dest?.id || '', full: true },
      { name: 'lodgingType', label: 'Tipo', type: 'select', options: LODGING_TYPES, value: s.lodgingType || 'hotel' },
      { name: 'status', label: 'Estado', type: 'select', options: STAY_STATUS, value: s.status || 'confirmada' },
      { name: 'startDate', label: 'Check-in', type: 'date', value: s.startDate || dest?.startDate },
      { name: 'startTime', label: 'Hora check-in', type: 'time', value: s.startTime },
      { name: 'endDate', label: 'Check-out', type: 'date', value: s.endDate || dest?.endDate },
      { name: 'endTime', label: 'Hora check-out', type: 'time', value: s.endTime },
      { name: 'location', label: 'Dirección', value: s.location, full: true },
      { name: 'coords', label: 'Ubicación (lat, long) · opcional, para Uber', value: fmtCoords(s), full: true, placeholder: 'Ej: -22.9700, -42.0250' },
      { name: 'provider', label: 'Reservado en', value: s.provider, placeholder: 'Booking, Airbnb, directo…' },
      { name: 'code', label: 'Código de reserva', value: s.code },
      { name: 'contactName', label: 'Contacto', value: s.contactName, placeholder: 'Anfitrión o recepción' },
      { name: 'phone', label: 'Teléfono / WhatsApp', type: 'tel', value: s.phone, placeholder: '+55 11 …' },
      { name: 'contactLink', label: 'Instagram o web del alojamiento', type: 'url', value: s.contactLink, full: true, placeholder: 'https://…' },
      ...paymentFields(s, trip),
      { name: 'link', label: 'Enlace', type: 'url', value: s.link, full: true, placeholder: 'https://…' },
      { name: 'notes', label: 'Notas', type: 'textarea', value: s.notes, full: true, placeholder: 'Wifi, cómo entrar, contacto del anfitrión…' },
    ],
  });
  if (!res) return null;
  if (res.__delete) { await repo.remove('bookings', s.id); return 'deleted'; }
  const ll = parseCoords(res.coords || '');
  delete res.coords;
  if (ll) Object.assign(res, ll);
  else if ((res.location || '') !== (s.location || '') || s.lat != null) Object.assign(res, { lat: null, lng: null });
  if (res.startDate && res.endDate && res.endDate < res.startDate) [res.startDate, res.endDate] = [res.endDate, res.startDate];
  // Sin destino elegido: se vincula al destino donde cae el check-in.
  if (!res.destinationId && res.startDate) res.destinationId = destinationsOn(dests, res.startDate)[0]?.id || '';
  return repo.save('bookings', { ...s, ...res, type: 'alojamiento', destinationId: res.destinationId || null, tripId: trip.id });
}
