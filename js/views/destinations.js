import { repo } from '../repo.js';
import { form, emptyState, fab, confirmBox, actionSheet, toast } from '../ui.js';
import { esc, fmtDay, fmtMoney, daysBetween, countryList, flag } from '../utils.js';
import { payLine } from '../money.js';
import { editTransfer, isTransfer, transferRow } from './transfers.js';
import { editActivity, activityCard, inDestination, isProgram, activityIcon, ACTIVITY_TYPES } from './activities.js';
import { renderRouteMap } from './map.js';
import { renderRoute, rechainAfterEdit, undoChanges } from './route.js';
import { computeBudget } from '../budget.js';
import { editDestEstimate, editLodgingLine } from './budget.js';
import { inTripCurrency } from './expenses.js';
import { tripCur } from '../money.js';
import { parseCoords, fmtCoords } from '../worldmap.js';
import { editStay, lodgingIcon, stayStatusLabel, isStay, uncoveredNights } from './stays.js';

// Noches entre dos fechas (0 si falta alguna).
export const nights = (a, b) => (a && b ? Math.max(0, daysBetween(a, b).length - 1) : 0);

// Destinos cuyo rango incluye el día dado (lo usa el itinerario).
export function destinationsOn(destinations, day) {
  return destinations.filter((d) => d.startDate && day >= d.startDate && day <= (d.endDate || d.startDate));
}

// Campos de información práctica: [campo, etiqueta, ejemplo]
export const COUNTRY_INFO = [
  ['visa', '🛂 Visa / entrada', 'Ej: No requiere hasta 90 días'],
  ['money', '💱 Moneda', 'Ej: Lempira (HNL)'],
  ['language', '🗣️ Idioma', 'Ej: Español, inglés en las islas'],
  ['plugs', '🔌 Enchufes', 'Ej: Tipo A/B, 120 V'],
];
export const DEST_INFO = [
  ['howToGet', '🚌 Cómo llegar', 'Ej: Ferry desde La Ceiba, 1 h'],
  ['toSee', '👀 Qué hacer', 'Ej: Arrecife, Pumpkin Hill'],
];

// Bloque de datos completados (sólo muestra los que tienen valor).
const infoBlock = (obj, fields) => {
  const rows = fields.filter(([k]) => obj[k]).map(([k, label]) => `<div class="info"><span class="muted">${label}</span><span>${esc(obj[k])}</span></div>`);
  return rows.length ? `<div class="info-grid">${rows.join('')}</div>` : '';
};

const byDate = (a, b) => (a.startDate || '9999').localeCompare(b.startDate || '9999') || (a.createdAt || '').localeCompare(b.createdAt || '');

export async function editCountry(trip, c = {}) {
  const res = await form({
    title: c.id ? 'Editar país' : 'Agregar país',
    onDelete: c.id ? true : undefined,
    fields: [
      { name: 'code', label: 'País', type: 'select', options: [['', 'Elegí un país…'], ...countryList()], value: c.code, required: true, full: true },
      ...COUNTRY_INFO.map(([name, label, placeholder]) => ({ name, label, value: c[name], placeholder, full: name === 'visa' })),
      { name: 'notes', label: 'Notas', type: 'textarea', value: c.notes, full: true },
    ],
  });
  if (!res) return;
  if (res.__delete) {
    const dests = (await repo.list('destinations', trip.id)).filter((d) => d.countryId === c.id);
    if (dests.length && !(await confirmBox(`También se van a borrar sus ${dests.length} destinos y sus alojamientos. ¿Seguir?`))) return;
    for (const d of dests) await removeDestination(trip, d);
    return repo.remove('countries', c.id);
  }
  const name = countryList().find(([k]) => k === res.code)?.[1] || res.code;
  const saved = await repo.save('countries', { ...c, ...res, name, tripId: trip.id, order: c.order ?? Date.now() });
  return saved;
}

// Borra un destino y sus alojamientos vinculados.
async function removeDestination(trip, d) {
  const stays = (await repo.list('bookings', trip.id)).filter((b) => b.destinationId === d.id);
  for (const st of stays) await repo.remove('bookings', st.id);
  await repo.remove('destinations', d.id);
}

export async function editDestination(trip, countries, d = {}, countryId, suggestedStart) {
  const res = await form({
    title: d.id ? 'Editar destino' : 'Agregar destino',
    onDelete: d.id ? true : undefined,
    fields: [
      { name: 'name', label: 'Destino', value: d.name, required: true, full: true, placeholder: 'Ciudad, isla, parque…' },
      { name: 'countryId', label: 'País', type: 'select', options: countries.map((c) => [c.id, `${flag(c.code)} ${c.name}`]), value: d.countryId || countryId, full: true },
      { name: 'startDate', label: 'Llegada', type: 'date', value: d.startDate || suggestedStart },
      { name: 'endDate', label: 'Salida', type: 'date', value: d.endDate },
      { name: 'coords', label: 'Ubicación (lat, long) · opcional', value: fmtCoords(d), full: true, placeholder: 'Ej: 16.0950, -86.9300 · o ubicalo desde el mapa' },
      ...DEST_INFO.map(([name, label, placeholder]) => ({ name, label, type: 'textarea', value: d[name], placeholder, full: true })),
      { name: 'notes', label: 'Notas', type: 'textarea', value: d.notes, full: true },
    ],
  });
  if (!res) return null;
  if (res.__delete) {
    const n = (await repo.list('bookings', trip.id)).filter((b) => b.destinationId === d.id).length;
    if (n && !(await confirmBox(`También se van a borrar sus ${n} alojamientos. ¿Seguir?`))) return null;
    await removeDestination(trip, d);
    return 'deleted';
  }
  if (res.startDate && res.endDate && res.endDate < res.startDate) [res.startDate, res.endDate] = [res.endDate, res.startDate];
  const { coords, ...rest } = res;
  const c = parseCoords(coords);
  const loc = c ? { lat: c.lat, lng: c.lng } : coords ? {} : { lat: null, lng: null };
  return repo.save('destinations', { ...d, ...rest, ...loc, tripId: trip.id });
}

// Versiones anteriores guardaban el alojamiento como texto dentro del destino: lo pasamos a alojamiento real.
async function migrateLegacyStays(trip, dests) {
  for (const d of dests.filter((x) => x.stay)) {
    await repo.save('bookings', { tripId: trip.id, type: 'alojamiento', destinationId: d.id, title: d.stay, lodgingType: 'hotel',
      status: 'confirmada', startDate: d.startDate, endDate: d.endDate, currency: trip.currency });
    const { stay, ...rest } = d;
    Object.assign(d, await repo.save('destinations', rest));
    delete d.stay;
  }
}

function range(list) {
  const starts = list.map((d) => d.startDate).filter(Boolean).sort();
  const ends = list.map((d) => d.endDate || d.startDate).filter(Boolean).sort();
  if (!starts.length) return '';
  const n = nights(starts[0], ends.at(-1));
  return `${fmtDay(starts[0])} – ${fmtDay(ends.at(-1))}${n ? ` · ${n} ${n === 1 ? 'noche' : 'noches'}` : ''}`;
}
export const nightsTxt = (n) => `${n} ${n === 1 ? 'noche' : 'noches'}`;
export const datesTxt = (a, b) => `${a ? fmtDay(a) : 'Sin fecha'}${b && b !== a ? ` → ${fmtDay(b)}` : ''}`;

// Línea de estado del alojamiento de un destino (para la lista).
function stayLine(d, stays) {
  const booked = stays.filter((s) => s.status !== 'opcion');
  const missing = uncoveredNights(d, stays).length;
  const names = booked.map((s) => `${lodgingIcon(s.lodgingType)} ${esc(s.title)}`).join(' · ');
  if (missing) return `<span class="small warn-text">⚠️ ${missing === nights(d.startDate, d.endDate) ? 'Sin alojamiento' : `Faltan ${nightsTxt(missing)} de alojamiento`}</span>${names ? `<span class="small muted">${names}</span>` : ''}`;
  return names ? `<span class="small muted">${names}</span>` : '';
}

export async function renderDestinations({ el, trip, refresh, sub }) {
  if (sub) return renderDestinationDetail({ el, trip, refresh, destId: sub });
  const [countries, dests] = await Promise.all(['countries', 'destinations'].map((s) => repo.list(s, trip.id)));
  await migrateLegacyStays(trip, dests);
  const bookings = await repo.list('bookings', trip.id);
  const staysOf = (d) => bookings.filter((b) => isStay(b) && b.destinationId === d.id);
  const countryOf = (d) => countries.find((c) => c.id === d.countryId);

  // Vista: lista del recorrido o mapa
  let view = 'lista';
  try { view = localStorage.getItem('pv.destView') || 'lista'; } catch { /* */ }
  const viewSeg = countries.length ? `<div class="seg view-seg"><button data-view="lista" class="${view === 'lista' ? 'on' : ''}">📋 Recorrido</button><button data-view="mapa" class="${view === 'mapa' ? 'on' : ''}">🗺️ Mapa</button></div>` : '';
  const bindView = () => el.querySelectorAll('[data-view]').forEach((b) => {
    b.onclick = () => { try { localStorage.setItem('pv.destView', b.dataset.view); } catch { /* */ } refresh(); };
  });
  if (view === 'mapa' && countries.length) {
    el.innerHTML = `${viewSeg}<div id="mapHost"></div>`;
    bindView();
    return renderRouteMap({ el: el.querySelector('#mapHost'), trip, dests, countries, refresh });
  }

  return renderRoute({ el, trip, refresh, countries, dests, bookings, viewSeg, bindView });
}

// Ficha de un destino: datos, alojamientos y notas.
async function renderDestinationDetail({ el, trip, refresh, destId }) {
  const [d, countries, bookings, allActs, allDests, expenses] = await Promise.all([repo.get('destinations', destId), repo.list('countries', trip.id), repo.list('bookings', trip.id), repo.list('itinerary', trip.id), repo.list('destinations', trip.id), repo.list('expenses', trip.id)]);
  if (!d) { location.hash = `#/viaje/${trip.id}/destinos`; return; }
  const c = countries.find((x) => x.id === d.countryId);
  document.getElementById('title').textContent = d.name;
  const stays = bookings.filter((b) => isStay(b) && b.destinationId === d.id)
    .sort((a, b) => (a.status === 'opcion') - (b.status === 'opcion') || (a.startDate || '').localeCompare(b.startDate || ''));
  const n = nights(d.startDate, d.endDate);
  const missing = uncoveredNights(d, stays);
  const acts = d ? allActs.filter((a) => inDestination(a, d))
    .sort((a, b) => (a.status === 'opcion') - (b.status === 'opcion') || `${a.date || '9999'}${a.time || ''}`.localeCompare(`${b.date || '9999'}${b.time || ''}`)
      || a.title.localeCompare(b.title, 'es', { numeric: true })) : [];
  // Las actividades de un programa se muestran dentro de su programa
  const ids = new Set(acts.map((a) => a.id));
  const childrenOf = (p) => allActs.filter((a) => a.parentId === p.id);
  const top = acts.filter((a) => !(a.parentId && ids.has(a.parentId)) && !(a.parentId && allActs.some((p) => p.id === a.parentId)));
  const typeCount = {};
  for (const a of acts.filter((x) => x.status !== 'opcion')) typeCount[a.kind || 'otro'] = (typeCount[a.kind || 'otro'] || 0) + 1;
  const typeChips = Object.keys(typeCount).length > 1 ? `<div class="type-chips">${ACTIVITY_TYPES.filter(([k]) => typeCount[k]).map(([k, l]) => `<span class="chip muted">${l.split(' ')[0]} ${typeCount[k]}</span>`).join('')}</div>` : '';
  const arrivals = bookings.filter((b) => isTransfer(b) && d.startDate && b.startDate === d.startDate);
  const departures = bookings.filter((b) => isTransfer(b) && d.endDate && b.startDate === d.endDate && d.endDate !== d.startDate);
  // Presupuesto del destino
  const bud = computeBudget({ trip, dests: allDests, bookings, activities: allActs, expenses, inTripCurrency }).items.find((x) => x.key === `dest:${d.id}`);
  const cur = tripCur(trip);
  const ecur = d.est?.currency || cur;
  const lines = d.est?.lodging || [];
  const lnights = lines.reduce((x, l) => x + (Number(l.nights) || 0), 0);
  const restN = Math.max(0, n - lnights);
  const lodgingList = `<div class="bd-lodging"><span class="bd-title">🛏️ Alojamiento estimado</span>
      ${lines.map((l, i) => `<button class="bd-line" data-lodging="${i}"><span>${esc(l.name || 'Alojamiento')}</span>
        <span class="muted">${l.nights} × ${fmtMoney(Number(l.price) || 0, ecur)}</span><b>${fmtMoney((Number(l.nights) || 0) * (Number(l.price) || 0), ecur)}</b></button>`).join('')}
      ${(!lines.length || restN) && Number(d.est?.alojamiento) > 0 ? `<div class="bd-line static"><span>${lines.length ? 'Resto de las noches' : 'Por noche'}</span><span class="muted">${lines.length ? restN : n} × ${fmtMoney(d.est.alojamiento, ecur)}</span><b>${fmtMoney((lines.length ? restN : n) * d.est.alojamiento, ecur)}</b></div>` : ''}
      ${lines.length && restN && !(Number(d.est?.alojamiento) > 0) ? `<span class="small warn-text">${nightsTxt(restN)} sin alojamiento estimado</span>` : ''}
      ${lnights > n && n ? `<span class="small warn-text">Suman ${lnights} noches y el destino tiene ${n}</span>` : ''}
      <button class="link small" data-lodging="-1">＋ ${lines.length ? 'Otro alojamiento' : 'Separar en varios alojamientos'}</button>
    </div>`;
  const budHtml = !bud ? '' : `<section class="card dest-budget">
      <div class="section-head in"><h3>💰 Presupuesto</h3><button class="btn small-btn" data-est>${bud.estSet ? '✎ Estimado' : '＋ Estimar'}</button></div>
      ${bud.estSet || bud.realTotal ? `<div class="dest-bud">
        <div><span>Previsto</span><b>${fmtMoney(bud.prevTotal, cur)}</b></div>
        <div><span>Real</span><b>${fmtMoney(bud.realTotal, cur)}</b></div>
        ${n ? `<div><span>Por día</span><b>${fmtMoney(bud.prevTotal / n, cur)}</b></div>` : ''}
      </div>` : '<p class="small muted">Alojamiento por noche, comida y transporte por día, actividades…</p>'}
      ${lodgingList}
    </section>`;
  const stayCard = (s) => {
    const sn = nights(s.startDate, s.endDate);
    return `<button class="card stay ${s.status === 'opcion' ? 'option' : ''}" data-stay="${s.id}">
      <div class="booking-head"><span class="row-icon">${lodgingIcon(s.lodgingType)}</span>
        <span class="row-main"><strong>${esc(s.title)}</strong>
        <span class="small muted">${datesTxt(s.startDate, s.endDate)}${sn ? ` · ${nightsTxt(sn)}` : ''}</span></span>
        <span class="chip ${s.status === 'pendiente' ? 'warn' : s.status === 'opcion' ? 'muted' : ''}">${stayStatusLabel(s.status)}</span></div>
      <div class="stay-meta small muted">
        ${s.startTime || s.endTime ? `<span>🕒 ${s.startTime ? `in ${esc(s.startTime)}` : ''}${s.startTime && s.endTime ? ' · ' : ''}${s.endTime ? `out ${esc(s.endTime)}` : ''}</span>` : ''}
        ${s.cost ? `<span>${payLine(s)}${sn > 1 ? ` · ${fmtMoney(s.cost / sn, s.currency)}/noche` : ''}</span>` : ''}
        ${s.code ? `<span>🔖 ${esc(s.code)}</span>` : ''}
        ${s.provider ? `<span>${esc(s.provider)}</span>` : ''}
      </div>
      ${s.location ? `<span class="small">📍 ${esc(s.location)}</span>` : ''}
      ${s.contactName || s.phone ? `<span class="small">👤 ${esc([s.contactName, s.phone].filter(Boolean).join(' · '))}</span>` : ''}
      ${s.notes ? `<span class="small notes">${esc(s.notes)}</span>` : ''}
    </button>`;
  };

  el.innerHTML = `
    <section class="card dest-hero">
      <div class="booking-head"><span class="flag">${c ? flag(c.code) : '📍'}</span>
        <div class="row-main"><h2>${esc(d.name)}</h2><span class="small muted">${c ? esc(c.name) + ' · ' : ''}${datesTxt(d.startDate, d.endDate)}${n ? ` · ${nightsTxt(n)}` : ''}</span></div>
        <button class="icon-btn" data-edit aria-label="Editar destino">✎</button></div>
      ${infoBlock(d, DEST_INFO)}
      ${d.notes ? `<p class="small notes">${esc(d.notes)}</p>` : ''}
    </section>

    ${budHtml}
    <div class="section-head"><h3>🛏️ Alojamiento</h3><button class="btn small-btn" data-add-stay>＋ Agregar</button></div>
    ${missing.length ? `<div class="alert">⚠️ ${missing.length === n ? `Todavía no tenés alojamiento para ${n === 1 ? 'esta noche' : `estas ${n} noches`}` : `Sin alojamiento: ${missing.map(fmtDay).join(', ')}`}</div>` : ''}
    ${!d.startDate || !d.endDate ? '<p class="small muted pad">Poné fechas de llegada y salida al destino para controlar las noches.</p>' : ''}
    <div class="list">${stays.length ? stays.map(stayCard).join('') : '<p class="small muted pad">Podés cargar varios: uno por tramo, o varias opciones para comparar antes de reservar.</p>'}</div>

    <div class="section-head mt"><h3>🎯 Actividades</h3><button class="btn small-btn" data-add-act>＋ Agregar</button></div>
    ${typeChips}
    <div class="list">${top.length ? top.map((a) => activityCard(a, childrenOf(a))).join('') : '<p class="small muted pad">Cursos, excursiones, buceos… Cargá varias como "Opción" para comparar precios. Un programa de varios días puede tener actividades por día.</p>'}</div>

    ${arrivals.length || departures.length ? `<div class="section-head mt"><h3>🚌 Llegada y salida</h3></div>
      <div class="card dest-list transfers-only">${[...arrivals, ...departures].map(transferRow).join('')}</div>` : ''}`;

  el.querySelector('[data-edit]').onclick = async () => {
    const r = await editDestination(trip, countries, d);
    if (r === 'deleted') { location.hash = `#/viaje/${trip.id}/destinos`; return; }
    if (r?.id) {
      const { notes, undo } = await rechainAfterEdit(trip, d, r);
      await refresh();
      if (notes.length) toast(notes.join('. '), undo.length ? { label: 'Deshacer', onClick: async () => { await undoChanges(undo); refresh(); } } : undefined);
      return;
    }
    refresh();
  };
  el.querySelector('[data-est]').onclick = async () => { await editDestEstimate(trip, d, c); refresh(); };
  el.querySelectorAll('[data-lodging]').forEach((b) => { b.onclick = async () => { await editLodgingLine(trip, d, c, +b.dataset.lodging); refresh(); }; });
  el.querySelector('[data-add-stay]').onclick = async () => {
    // Si ya hay alojamiento, el nuevo arranca en la primera noche sin cubrir.
    const start = missing[0] || d.startDate;
    await editStay(trip, { ...d, startDate: start }, {}); refresh();
  };
  el.querySelector('[data-add-act]').onclick = async () => {
    await editActivity(trip, {}, { destinationId: d.id, date: '' }); refresh();
  };
  el.querySelectorAll('[data-add-child]').forEach((b) => {
    b.onclick = async () => {
      const p = allActs.find((x) => x.id === b.dataset.addChild);
      // Propone el primer día del programa que todavía no tiene actividad
      const used = new Set(childrenOf(p).map((k) => k.date));
      const day = p.date && p.endDate ? daysBetween(p.date, p.endDate).find((x) => !used.has(x)) || '' : '';
      await editActivity(trip, {}, { parentId: p.id, date: day, destinationId: d.id });
      refresh();
    };
  });
  el.querySelectorAll('[data-activity]').forEach((b) => {
    b.onclick = async () => { await editActivity(trip, allActs.find((x) => x.id === b.dataset.activity)); refresh(); };
  });
  el.querySelectorAll('[data-transfer]').forEach((b) => {
    b.onclick = async () => { await editTransfer(trip, bookings.find((x) => x.id === b.dataset.transfer)); refresh(); };
  });
  el.querySelectorAll('[data-stay]').forEach((b) => {
    b.onclick = async () => { await editStay(trip, d, stays.find((x) => x.id === b.dataset.stay)); refresh(); };
  });
}
