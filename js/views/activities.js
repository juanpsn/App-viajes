import { docsHtml } from '../docs.js';
// Actividades: van en el itinerario (con fecha) y en la ficha de su destino.
// - Tienen tipo (buceo, trekking, museo…), agencia, precio, pagos y estado.
// - Las "opciones" sirven para comparar alternativas y no cuentan en el presupuesto ni en el itinerario.
// - Un "programa" es una actividad de varios días (fecha + hasta); puede tener actividades
//   por día adentro (parentId), que por defecto están incluidas en su precio.
import { repo } from '../repo.js';
import { form } from '../ui.js';
import { esc, fmtDay, daysBetween } from '../utils.js';
import { paymentFields, payLine } from '../money.js';
import { destinationsOn } from './destinations.js';

export const ACTIVITY_STATUS = [
  ['plan', 'Planeada'], ['confirmada', 'Reservada'], ['pagada', 'Pagada'], ['pendiente', 'Pendiente de confirmar'], ['opcion', 'Opción (para comparar)'],
];
export const activityStatusLabel = (s) => (ACTIVITY_STATUS.find((x) => x[0] === s) || ACTIVITY_STATUS[0])[1];

export const ACTIVITY_TYPES = [
  ['buceo', '🤿 Buceo'], ['paracaidismo', '🪂 Paracaidismo'], ['trekking', '🥾 Trekking / senderismo'],
  ['paseo', '🚶 Paseo / city tour'], ['excursion', '🚌 Excursión'], ['playa', '🏖️ Playa'],
  ['museo', '🏛️ Museo / cultura'], ['vida-nocturna', '🍸 Vida nocturna'], ['gastronomia', '🍽️ Gastronomía'],
  ['curso', '🎓 Curso'], ['aventura', '🧗 Aventura / deporte'], ['naturaleza', '🦜 Naturaleza / fauna'],
  ['evento', '🎭 Espectáculo / evento'], ['compras', '🛍️ Compras'], ['relax', '💆 Relax / spa'], ['otro', '📌 Otro'],
];
export const activityIcon = (k) => (ACTIVITY_TYPES.find((x) => x[0] === k) || ACTIVITY_TYPES.at(-1))[1].split(' ')[0];
export const activityTypeLabel = (k) => (ACTIVITY_TYPES.find((x) => x[0] === k) || ACTIVITY_TYPES.at(-1))[1].replace(/^\S+\s/, '');

// Grupo (programa, paquete o curso): marcado como grupo, o con fecha y "hasta".
export const isProgram = (a) => !a.parentId && !!(a.isGroup || (a.date && a.endDate && a.endDate > a.date));
// Días del grupo: desde su fecha hasta su "hasta"; si no tiene, hasta su última actividad con fecha.
export function programDays(a, children = []) {
  if (!a.date) return [];
  if (a.endDate && a.endDate > a.date) return daysBetween(a.date, a.endDate); // con "hasta" explícito, se respeta
  const last = [a.date, ...children.map((c) => c.date).filter(Boolean)].sort().at(-1);
  return daysBetween(a.date, last < a.date ? a.date : last);
}
// Orden dentro de un grupo: fecha, hora, orden manual (seq) y nombre
export const childOrder = (x, y) => `${x.date || '9999'}${x.time || ''}`.localeCompare(`${y.date || '9999'}${y.time || ''}`)
  || (x.seq ?? 999) - (y.seq ?? 999) || x.title.localeCompare(y.title, 'es', { numeric: true });

export async function editActivity(trip, a = {}, defaults = {}) {
  const [dests, acts] = await Promise.all([repo.list('destinations', trip.id), repo.list('itinerary', trip.id)]);
  dests.sort((x, y) => (x.startDate || '9999').localeCompare(y.startDate || '9999'));
  const programs = acts.filter((x) => isProgram(x) && x.id !== a.id && x.status !== 'opcion').sort((x, y) => (x.date || '9999').localeCompare(y.date || '9999'));
  // Fuera de un viaje (trip.id vacío, ver logs.js): se puede asignar a uno
  const loose = !trip.id;
  const trips = loose ? (await repo.trips()).sort((x, y) => (y.startDate || '').localeCompare(x.startDate || '')) : [];
  const parentId = a.parentId ?? defaults.parentId ?? '';
  const parent = programs.find((p) => p.id === parentId);
  const res = await form({
    title: a.id ? 'Editar actividad' : parent ? `Actividad de «${parent.title}»` : 'Nueva actividad',
    onDelete: a.id ? true : undefined,
    fields: [
      { name: 'title', label: 'Qué', value: a.title, required: true, full: true, placeholder: 'Ej: Fun dives, curso, excursión…' },
      ...(trips.length ? [{ name: 'tripId', label: 'Viaje', type: 'select', options: [['', '— Fuera de viaje —'], ...trips.map((t) => [t.id, t.name])], value: '', full: true }] : []),
      { name: 'kind', label: 'Tipo', type: 'select', options: ACTIVITY_TYPES, value: a.kind || defaults.kind || parent?.kind || 'otro' },
      { name: 'status', label: 'Estado', type: 'select', options: ACTIVITY_STATUS, value: a.status || defaults.status || parent?.status || 'plan' },
      { name: 'date', label: 'Día', type: 'date', value: a.date ?? defaults.date },
      { name: 'time', label: 'Hora', type: 'time', value: a.time },
      { name: 'endDate', label: 'Hasta (programa de varios días)', type: 'date', value: a.endDate, full: true },
      ...(!parent && !a.parentId ? [{ name: 'isGroup', label: 'Agrupa otras actividades', type: 'select', options: [['no', 'No'], ['si', 'Sí: es un programa, paquete o curso']], value: a.isGroup || isProgram(a) ? 'si' : 'no', full: true }] : []),
      ...(programs.length ? [{ name: 'parentId', label: 'Parte de un programa', type: 'select', options: [['', '— No —'], ...programs.map((p) => [p.id, `${activityIcon(p.kind)} ${p.title}${p.date ? ` (desde ${fmtDay(p.date)})` : ''}`])], value: parentId, full: true }] : []),
      ...(loose ? [] : [{ name: 'destinationId', label: 'Destino', type: 'select', options: [['', '— Según la fecha —'], ...dests.map((d) => [d.id, d.name])], value: a.destinationId || defaults.destinationId || parent?.destinationId || '' }]),
      { name: 'provider', label: 'Agencia / lugar', value: a.provider ?? (parent && !a.id ? parent.provider : ''), placeholder: 'Ej: College of Diving' },
      { name: 'place', label: loose ? 'Lugar' : 'Dirección', value: a.place, full: true, placeholder: loose ? 'Ej: Cerro Pan de Azúcar' : 'Para el mapa' },
      ...paymentFields(a, trip, parent ? 'Precio extra (vacío = incluido)' : 'Precio'),
      { name: 'link', label: 'Enlace', type: 'url', value: a.link, full: true, placeholder: 'https://…' },
      { name: 'notes', label: 'Notas', type: 'textarea', value: a.notes, full: true },
    ],
  });
  if (!res) return null;
  if (res.__delete) {
    // Al borrar un programa, sus actividades quedan sueltas (no se borran).
    for (const c of acts.filter((x) => x.parentId === a.id)) await repo.save('itinerary', { ...c, parentId: '' });
    await repo.remove('itinerary', a.id);
    return 'deleted';
  }
  if ('isGroup' in res) res.isGroup = res.isGroup === 'si';
  if (res.endDate && res.date && res.endDate <= res.date) res.endDate = '';
  if (res.parentId) { res.endDate = ''; res.isGroup = false; } // una actividad de un grupo es de un día
  if (!res.destinationId && res.parentId) res.destinationId = programs.find((p) => p.id === res.parentId)?.destinationId || '';
  if (res.tripId) dests.push(...await repo.list('destinations', res.tripId));
  if (!res.destinationId && res.date) res.destinationId = destinationsOn(dests, res.date)[0]?.id || '';
  return repo.save('itinerary', { done: false, ...a, parentId: '', ...res, tripId: res.tripId || trip.id });
}

// ¿La actividad pertenece al destino? (vínculo explícito, o por fecha si no tiene)
export const inDestination = (a, d) => a.destinationId === d.id
  || (!a.destinationId && a.date && d.startDate && a.date >= d.startDate && a.date <= (d.endDate || d.startDate));

const chipFor = (a) => (a.status && a.status !== 'plan'
  ? `<span class="chip ${a.status === 'opcion' ? 'muted' : a.status === 'pendiente' ? 'warn' : ''}">${activityStatusLabel(a.status)}</span>` : '');

// Tarjeta de actividad; si es un programa, muestra sus actividades día por día.
export function activityCard(a, children = []) {
  const when = [a.date && fmtDay(a.date), a.time, a.endDate && `→ ${fmtDay(a.endDate)}`].filter(Boolean).join(' ');
  const program = isProgram(a);
  const days = program ? programDays(a, children) : [];
  let nested = '';
  if (program) {
    const kids = [...children].sort(childOrder);
    const byDay = days.map((d, i) => ({ d, i, list: kids.filter((k) => k.date === d) }));
    const outside = kids.filter((k) => !days.includes(k.date));
    nested = `<div class="program">
      ${byDay.map(({ d, i, list }) => `<div class="p-day"><span class="p-label">Día ${i + 1}<br><span class="muted">${fmtDay(d)}</span></span>
        <div class="p-items">${list.length ? list.map((k) => `<div class="p-item" data-activity="${k.id}" role="button">${activityIcon(k.kind)} ${esc(k.title)}${k.time ? ` <span class="muted">${esc(k.time)}</span>` : ''}${k.cost ? ` <span class="small warn-text">+${esc(String(k.cost))} ${esc(k.currency || '')}</span>` : ''}</div>`).join('') : '<span class="muted small">—</span>'}</div></div>`).join('')}
      ${outside.length ? `<div class="p-day"><span class="p-label">${days.length ? 'Por hacer' : 'Actividades'}</span><div class="p-items">${outside.map((k) => `<div class="p-item" data-activity="${k.id}" role="button">${activityIcon(k.kind)} ${esc(k.title)}${k.date ? ` <span class="muted">${fmtDay(k.date)}</span>` : ''}${k.cost ? ` <span class="small warn-text">+${esc(String(k.cost))} ${esc(k.currency || '')}</span>` : ''}</div>`).join('')}</div></div>` : ''}
      <div class="p-add" data-add-child="${a.id}" role="button">＋ Agregar actividad al grupo</div>
    </div>`;
  }
  return `<div class="card stay ${a.status === 'opcion' ? 'option' : ''}">
    <div class="booking-head" data-activity="${a.id}" role="button"><span class="row-icon">${activityIcon(a.kind)}</span>
      <span class="row-main"><strong>${esc(a.title)}</strong>
      <span class="small muted">${[when || (program ? '' : 'Sin fecha'), program && days.length > 1 ? `${days.length} días` : '', program ? `${children.length} actividades` : '', esc(a.provider || '')].filter(Boolean).join(' · ')}</span></span>
      ${chipFor(a)}</div>
    ${a.cost ? `<span class="small muted">${payLine(a)}</span>` : ''}
    ${a.link ? `<a class="small link" target="_blank" rel="noopener" href="${esc(a.link)}">Abrir enlace ↗</a>` : ''}
    ${docsHtml(a, 'itinerary')}
    ${a.notes ? `<span class="small notes">${esc(a.notes)}</span>` : ''}
    ${nested}
  </div>`;
}
