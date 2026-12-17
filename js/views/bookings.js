import { docsHtml } from '../docs.js';
import { repo } from '../repo.js';
import { form, emptyState, fab, toast, actionSheet } from '../ui.js';
import { esc, fmtDay, fmtMoney, today, flag } from '../utils.js';
import { paymentFields, payLine, toTrip, paidOf, isPlanned, tripCur } from '../money.js';
import { editStay, lodgingIcon, stayStatusLabel, isStay, uncoveredNights } from './stays.js';
import { editTransfer, isTransfer, transferIcon, duration } from './transfers.js';
import { editActivity, activityIcon, activityStatusLabel, isProgram, programDays } from './activities.js';
import { nights, nightsTxt } from './destinations.js';
import { isLegLocked } from './route.js';
import { geocode } from '../worldmap.js';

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

// Categorías de la pestaña Reservas
const CATS = [
  ['pasajes', '✈️', 'Pasajes'], ['alojamientos', '🛏️', 'Alojamiento'],
  ['actividades', '🎯', 'Actividades'], ['otros', '🛡️', 'Otros'],
];
const BOOKED_ACT = ['confirmada', 'pagada', 'pendiente', 'opcion'];

const statusChip = (s, label) => (s === 'pendiente' ? `<span class="chip warn">${label}</span>`
  : s === 'opcion' ? '<span class="chip muted">Opción</span>'
  : s === 'pagada' ? `<span class="chip ok">${label}</span>` : `<span class="chip">${label}</span>`);
const codeBtn = (c) => (c ? `<button class="code sm" data-copy="${esc(c)}" title="Copiar">${esc(c)} <span class="small">⧉</span></button>` : '');
// Contacto del alojamiento: llamar, WhatsApp e Instagram/web
const contactLinks = (b) => {
  const digits = String(b.phone || '').replace(/\D/g, '');
  const site = b.contactLink ? (/instagram\.com/i.test(b.contactLink) ? 'Instagram' : (() => { try { return new URL(b.contactLink).hostname.replace(/^www\./, ''); } catch { return 'Web'; } })()) : '';
  if (!b.contactName && !digits && !site) return '';
  return `<div class="contact-row small">${b.contactName ? `<span>👤 ${esc(b.contactName)}</span>` : ''}
    ${digits ? `<a class="link" href="tel:+${digits}">📞 ${esc(b.phone)}</a><a class="link" target="_blank" rel="noopener" href="https://wa.me/${digits}">WhatsApp ↗</a>` : ''}
    ${site ? `<a class="link" target="_blank" rel="noopener" href="${esc(b.contactLink)}">${esc(site)} ↗</a>` : ''}</div>`;
};
const mapLink = (q) => (q ? `<a class="small link" target="_blank" rel="noopener" href="https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(q)}">📍 ${esc(q)}</a>` : '');
// ── Cómo llegar (Google Maps) y Uber ──
const hasLL = (o) => Number.isFinite(o?.lat) && Number.isFinite(o?.lng);
// "Arraial do Cabo (Rodoviária)" → "Rodoviária, Arraial do Cabo"; "Río (GIG)" → "Aeropuerto GIG, Río"
const splitPlace = (s) => { const m = String(s || '').match(/^(.*?)\s*\((.+)\)\s*$/); return m ? { city: m[1], spot: m[2] } : { city: String(s || ''), spot: '' }; };
const mapsPlace = (s) => { const { city, spot } = splitPlace(s); return !spot ? city : /^[A-Z0-9]{3}$/.test(spot) ? `Aeropuerto ${spot}, ${city}` : `${spot}, ${city}`; };
const dirUrl = (dest, origin) => `https://www.google.com/maps/dir/?api=1${origin ? `&origin=${encodeURIComponent(origin)}` : ''}&destination=${encodeURIComponent(dest)}`;
const uberUrl = (b) => {
  const p = new URLSearchParams({ action: 'setPickup', pickup: 'my_location' });
  if (b.title) p.set('dropoff[nickname]', b.title);
  if (b.location) p.set('dropoff[formatted_address]', b.location);
  if (hasLL(b)) { p.set('dropoff[latitude]', String(b.lat)); p.set('dropoff[longitude]', String(b.lng)); }
  return `https://m.uber.com/ul/?${p}`;
};
// Traslado con el que se llega al alojamiento: termina el día del check-in en la ciudad del destino
const norm = (s) => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();
const arrivalOf = (stay, dest, all) => (dest && stay.startDate ? all.find((t) => isTransfer(t) && t.status !== 'opcion'
  && (t.endDate || t.startDate) === stay.startDate && norm(splitPlace(t.to).city).startsWith(norm(dest.name))) : null);
function goLinks(b, arrival) {
  if (!b.location && !hasLL(b)) return '';
  const target = hasLL(b) ? `${b.lat},${b.lng}` : b.location;
  const from = arrival ? splitPlace(arrival.to) : null;
  return `<div class="contact-row small go-row">
    ${from ? `<a class="link" target="_blank" rel="noopener" href="${esc(dirUrl(target, mapsPlace(arrival.to)))}">🧭 Desde ${esc(from.spot || from.city)}</a>` : ''}
    <a class="link" target="_blank" rel="noopener" href="${esc(dirUrl(target))}">🧭 ${from ? 'Desde acá' : 'Cómo llegar'}</a>
    <a class="link" target="_blank" rel="noopener" data-uber="${b.id}" href="${esc(uberUrl(b))}">🚕 Uber</a></div>`;
}
// "Montevideo (MVD)" → ciudad + código
const place = (s) => { const m = String(s || '').match(/^(.*?)\s*\(([A-Z0-9]{3})\)\s*$/); return m ? { city: m[1], code: m[2] } : { city: s || '', code: '' }; };

// Resumen de una categoría: cantidad, total y lo que falta pagar (en la moneda del viaje)
function sumOf(trip, items) {
  let cost = 0, paid = 0; const missing = new Set();
  for (const o of items.filter(isPlanned)) {
    const c = toTrip(o.cost, o.currency, trip);
    if (c === null) { missing.add(o.currency); continue; }
    cost += c; paid += toTrip(paidOf(o), o.currency, trip);
  }
  return { cost, due: Math.max(0, cost - paid), missing: [...missing] };
}
const sumCard = (trip, items, extra = '') => {
  const s = sumOf(trip, items), cur = tripCur(trip);
  const n = items.filter((o) => o.status !== 'opcion').length;
  return `<section class="card res-sum">
    <div><strong>${n}</strong><span>reservad${n === 1 ? 'a' : 'as'}</span></div>
    <div><strong>${s.cost ? fmtMoney(s.cost, cur) : '—'}</strong><span>total</span></div>
    <div><strong class="${s.due > 0.005 ? 'warn-text' : 'ok-text'}">${s.cost ? (s.due > 0.005 ? fmtMoney(s.due, cur) : 'Todo') : '—'}</strong><span>${s.due > 0.005 ? 'falta pagar' : s.cost ? 'pagado' : 'falta pagar'}</span></div>
    ${s.missing.length ? `<p class="small warn-text full">Falta la cotización de ${s.missing.join(', ')} (⋯ → Cotizaciones)</p>` : ''}
    ${extra}
  </section>`;
};

// ---- Tarjetas ----
function ticketCard(b) {
  const f = place(b.from), t = place(b.to), dur = duration(b);
  const sameDay = !b.endDate || b.endDate === b.startDate;
  return `<article class="card ticket ${b.status === 'opcion' ? 'option' : ''} ${b.status === 'pendiente' ? 'pending' : ''}" data-id="${b.id}">
    <div class="tk-top"><span class="tk-ic">${transferIcon(b)}</span>
      <span class="tk-prov">${esc(b.provider || (b.type === 'vuelo' ? 'Vuelo' : 'Traslado'))}</span>
      ${b.status !== 'opcion' && isLegLocked(b) ? '<span class="chip now" title="Fecha fija en el recorrido">🔒</span>' : ''}
      ${b.status !== 'confirmada' ? statusChip(b.status, stayStatusLabel(b.status)) : ''}</div>
    <div class="tk-route">
      <div class="tk-end ${f.code ? '' : 'city'}"><b>${esc(f.code || f.city)}</b>${f.code ? `<span>${esc(f.city)}</span>` : ''}<em>${esc(b.startTime || '')}</em></div>
      <div class="tk-mid"><span>${dur || ''}</span><i></i><span>${b.tzDiff ? `${b.tzDiff > 0 ? '+' : ''}${b.tzDiff} h` : ''}</span></div>
      <div class="tk-end r ${t.code ? '' : 'city'}"><b>${esc(t.code || t.city)}</b>${t.code ? `<span>${esc(t.city)}</span>` : ''}<em>${esc(b.endTime || '')}</em></div>
    </div>
    <div class="tk-date">${b.startDate ? fmtDay(b.startDate) : 'Sin fecha'}${sameDay ? '' : ` → llega ${fmtDay(b.endDate)}`}</div>
    ${b.legs ? `<p class="small notes tk-legs">${esc(b.legs)}</p>` : ''}
    <div class="tk-foot">${codeBtn(b.code)}${b.baggage ? `<span class="small muted">🧳 ${esc(b.baggage)}</span>` : ''}</div>
    ${b.cost ? `<p class="small muted">${payLine(b)}</p>` : ''}
    ${b.link ? `<a class="small link" target="_blank" rel="noopener" href="${esc(b.link)}">Abrir enlace ↗</a>` : ''}
    ${docsHtml(b, 'bookings')}
    ${b.notes ? `<p class="small notes">${esc(b.notes)}</p>` : ''}
  </article>`;
}

function stayCard(b, dest, country, arrival) {
  const n = nights(b.startDate, b.endDate);
  return `<article class="card lodge ${b.status === 'opcion' ? 'option' : ''} ${b.status === 'pendiente' ? 'pending' : ''}" data-id="${b.id}">
    <div class="booking-head"><span class="row-icon">${lodgingIcon(b.lodgingType)}</span>
      <div class="row-main"><strong>${esc(b.title)}</strong>
      <span class="small muted">${dest ? `${country ? flag(country.code) + ' ' : ''}${esc(dest.name)}` : 'Sin destino'}${b.provider ? ` · ${esc(b.provider)}` : ''}</span></div>
      ${statusChip(b.status, stayStatusLabel(b.status))}</div>
    <div class="lg-dates">
      <div><span>Check-in</span><b>${b.startDate ? fmtDay(b.startDate) : '—'}</b>${b.startTime ? `<em>desde ${esc(b.startTime)}</em>` : ''}</div>
      <div class="lg-n"><b>${n}</b><span>${n === 1 ? 'noche' : 'noches'}</span></div>
      <div class="r"><span>Check-out</span><b>${b.endDate ? fmtDay(b.endDate) : '—'}</b>${b.endTime ? `<em>hasta ${esc(b.endTime)}</em>` : ''}</div>
    </div>
    ${b.cost ? `<p class="small muted">${payLine(b)}${n > 1 ? ` · ${fmtMoney(b.cost / n, b.currency)}/noche` : ''}</p>` : ''}
    <div class="tk-foot">${codeBtn(b.code)}</div>
    ${mapLink(b.location)}
    ${goLinks(b, arrival)}
    ${contactLinks(b)}
    ${b.link ? `<a class="small link" target="_blank" rel="noopener" href="${esc(b.link)}">Abrir enlace ↗</a>` : ''}
    ${docsHtml(b, 'bookings')}
    ${b.notes ? `<p class="small notes">${esc(b.notes)}</p>` : ''}
  </article>`;
}

function actCard(a, dest, kids) {
  const prog = isProgram(a), days = prog ? programDays(a, kids) : [];
  const whenTxt = a.date ? `${fmtDay(a.date)}${a.time ? ' ' + esc(a.time) : ''}${days.length > 1 ? ` → ${fmtDay(days.at(-1))} · ${days.length} días` : ''}` : 'Sin fecha';
  return `<article class="card act ${a.status === 'opcion' ? 'option' : ''} ${a.status === 'pendiente' ? 'pending' : ''}" data-act="${a.id}">
    <div class="booking-head"><span class="row-icon">${activityIcon(a.kind)}</span>
      <div class="row-main"><strong>${esc(a.title)}</strong>
      <span class="small muted">${[esc(a.provider || ''), dest ? esc(dest.name) : ''].filter(Boolean).join(' · ')}</span></div>
      ${a.status && a.status !== 'plan' ? statusChip(a.status, activityStatusLabel(a.status)) : ''}</div>
    <span class="small">${whenTxt}${prog && kids.length ? ` · ${kids.length} actividades` : ''}</span>
    ${a.cost ? `<span class="small muted">${payLine(a)}</span>` : ''}
    ${mapLink(a.place)}
    ${docsHtml(a, 'itinerary')}
    ${a.notes ? `<span class="small notes">${esc(a.notes)}</span>` : ''}
  </article>`;
}

function otherCard(b) {
  return `<article class="card booking ${b.status === 'pendiente' ? 'pending' : ''} ${b.status === 'opcion' ? 'option' : ''}" data-id="${b.id}">
    <div class="booking-head"><span class="row-icon">${bookingIcon(b.type)}</span>
      <div class="row-main"><strong>${esc(b.title)}</strong><span class="small muted">${[esc(b.provider || ''), when(b)].filter(Boolean).join(' · ')}</span></div>
      ${b.status !== 'confirmada' ? statusChip(b.status, { pendiente: 'Pendiente', pagada: 'Pagada' }[b.status] || 'Opción') : ''}</div>
    ${codeBtn(b.code)}
    ${mapLink(b.location)}
    ${b.cost ? `<p class="small muted">${payLine(b)}</p>` : ''}
    ${b.link ? `<a class="small link" target="_blank" rel="noopener" href="${esc(b.link)}">Abrir enlace ↗</a>` : ''}
    ${docsHtml(b, 'bookings')}
    ${b.notes ? `<p class="small notes">${esc(b.notes)}</p>` : ''}
  </article>`;
}

export async function renderBookings({ el, trip, refresh }) {
  const [bookings, acts, dests, countries] = await Promise.all(['bookings', 'itinerary', 'destinations', 'countries'].map((s) => repo.list(s, trip.id)));
  const key = (o) => `${o.startDate || o.date || '9999'}${o.startTime || o.time || ''}`;
  const sorted = (xs) => [...xs].sort((a, b) => key(a).localeCompare(key(b)));
  const destOf = (id) => dests.find((d) => d.id === id);
  const countryOf = (d) => d && countries.find((c) => c.id === d.countryId);
  const t = today();
  const isPast = (o) => (o.endDate || o.startDate || o.date || '9999') < t;

  const tickets = sorted(bookings.filter(isTransfer));
  const stays = sorted(bookings.filter(isStay));
  const actBookings = bookings.filter((b) => b.type === 'actividad');
  const activities = sorted(acts.filter((a) => !a.parentId && (BOOKED_ACT.includes(a.status) || Number(a.cost) > 0 || a.provider)));
  const others = sorted(bookings.filter((b) => !isTransfer(b) && !isStay(b) && b.type !== 'actividad'));
  const count = { pasajes: tickets.length, alojamientos: stays.length, actividades: activities.length + actBookings.length, otros: others.length };

  let cat = 'pasajes';
  try { cat = localStorage.getItem('pv.resCat') || cat; } catch { /* */ }
  if (!CATS.some(([k]) => k === cat)) cat = 'pasajes';

  const tabs = `<div class="res-tabs" role="tablist">${CATS.map(([k, ic, label]) => `<button role="tab" data-cat="${k}" class="${k === cat ? 'on' : ''}" aria-selected="${k === cat}">
    <span>${ic}</span>${label}${count[k] ? `<em>${count[k]}</em>` : ''}</button>`).join('')}</div>`;

  // Lista con próximas / opciones / pasadas
  const sections = (items, card, empty) => {
    if (!items.length) return `<p class="small muted pad">${empty}</p>`;
    const opts = items.filter((o) => o.status === 'opcion');
    const real = items.filter((o) => o.status !== 'opcion');
    const up = real.filter((o) => !isPast(o)), past = real.filter(isPast);
    return `<div class="list">${up.map(card).join('')}</div>
      ${opts.length ? `<h4 class="group">Opciones para comparar</h4><div class="list">${opts.map(card).join('')}</div>` : ''}
      ${past.length ? `<h4 class="group">Ya pasaron</h4><div class="list faded">${past.map(card).join('')}</div>` : ''}`;
  };

  let body = '';
  if (cat === 'pasajes') {
    body = sumCard(trip, tickets) + sections(tickets, ticketCard, 'Vuelos, buses y ferris con horario, escalas, equipaje y código. También los podés cargar entre destinos desde el Recorrido.');
  } else if (cat === 'alojamientos') {
    const missing = dests.filter((d) => d.startDate).sort((a, b) => a.startDate.localeCompare(b.startDate))
      .map((d) => ({ d, n: uncoveredNights(d, stays.filter((s) => s.destinationId === d.id)).length })).filter((x) => x.n);
    const booked = stays.filter((s) => s.status !== 'opcion').reduce((n, s) => n + nights(s.startDate, s.endDate), 0);
    const extra = `<p class="small muted full">${nightsTxt(booked)} reservadas${missing.length ? '' : ' · todas las noches cubiertas ✓'}</p>`;
    body = sumCard(trip, stays, extra)
      + (missing.length ? `<div class="alert"><b>Noches sin alojamiento</b>${missing.map(({ d, n }) => `<a href="#/viaje/${trip.id}/destinos/${d.id}">${esc(d.name)} · ${nightsTxt(n)} ›</a>`).join('')}</div>` : '')
      + sections(stays, (b) => stayCard(b, destOf(b.destinationId), countryOf(destOf(b.destinationId)), arrivalOf(b, destOf(b.destinationId), bookings)), 'Hoteles, hostels y Airbnbs con check-in, check-out, dirección y código.');
  } else if (cat === 'actividades') {
    const kidsOf = (a) => acts.filter((x) => x.parentId === a.id);
    const dateOf = (a) => ({ ...a, startDate: a.date, endDate: a.endDate || (isProgram(a) ? programDays(a, kidsOf(a)).at(-1) : a.date) });
    const items = sorted([...activities.map(dateOf), ...actBookings]);
    body = sumCard(trip, items) + sections(items, (o) => (o.type === 'actividad' ? otherCard(o)
      : actCard(o, destOf(o.destinationId), kidsOf(o))), 'Cursos, excursiones y entradas con agencia, precio y estado. Las cargás desde cada destino o el itinerario.');
  } else {
    body = sumCard(trip, others) + sections(others, otherCard, 'Seguro de viaje, alquiler de auto, eSIM, visas…');
  }
  el.innerHTML = tabs + body + fab('Agregar');

  el.querySelectorAll('[data-cat]').forEach((b) => {
    b.onclick = () => { try { localStorage.setItem('pv.resCat', b.dataset.cat); } catch { /* */ } refresh(); };
  });
  el.querySelectorAll('[data-add]').forEach((b) => {
    b.onclick = async () => {
      if (cat === 'pasajes') await editTransfer(trip, {}, { date: trip.startDate });
      else if (cat === 'alojamientos') await editStay(trip, null, {});
      else if (cat === 'actividades') await editActivity(trip, {}, { status: 'confirmada' });
      else await editBooking(trip);
      refresh();
    };
  });
  el.querySelectorAll('[data-copy]').forEach((b) => {
    b.onclick = async (e) => {
      e.stopPropagation();
      try { await navigator.clipboard.writeText(b.dataset.copy); toast('Código copiado'); } catch { toast(b.dataset.copy); }
    };
  });
  el.querySelectorAll('[data-uber]').forEach((a) => {
    a.onclick = async (e) => {
      e.stopPropagation();
      const b = bookings.find((x) => x.id === a.dataset.uber);
      if (!b || hasLL(b) || !b.location) return; // con coordenadas, el enlace ya sirve
      e.preventDefault();
      toast('Ubicando la dirección…');
      const parts = b.location.split(',').map((x) => x.trim()).filter(Boolean);
      const hit = await geocode(b.location) || (parts.length > 2 ? await geocode(`${parts[0]} ${parts[1]}, ${parts.at(-1)}`) : null);
      let url = uberUrl(b);
      if (hit) { const saved = { ...b, lat: +hit.lat.toFixed(6), lng: +hit.lng.toFixed(6) }; url = uberUrl(saved); repo.save('bookings', saved).catch(() => {}); }
      else toast('No encontré las coordenadas: Uber abre sólo con la dirección');
      location.href = url;
    };
  });
  el.querySelectorAll('article[data-id]').forEach((c) => {
    c.onclick = async (e) => {
      if (e.target.closest('a,button')) return;
      const b = bookings.find((x) => x.id === c.dataset.id);
      if (isStay(b)) await editStay(trip, null, b);
      else if (isTransfer(b)) await editTransfer(trip, b);
      else await editBooking(trip, b);
      refresh();
    };
  });
  el.querySelectorAll('article[data-act]').forEach((c) => {
    c.onclick = async (e) => {
      if (e.target.closest('a,button')) return;
      await editActivity(trip, acts.find((x) => x.id === c.dataset.act)); refresh();
    };
  });
}

export { editBooking as editAnyBooking };
