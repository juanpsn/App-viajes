import { repo } from '../repo.js';
import { emptyState, fab } from '../ui.js';
import { esc, fmtDay, daysBetween, today, flag } from '../utils.js';
import { bookingIcon } from './bookings.js';
import { lodgingIcon } from './stays.js';
import { destinationsOn } from './destinations.js';
import { editActivity, activityIcon, isProgram, programDays, childOrder } from './activities.js';
import { isTransfer, transferIcon, duration } from './transfers.js';
import { hasLL, norm, mapsPlace, shortPlace, stayPoint, samePoint, mapsLink, uberLink, bindUber } from '../directions.js';

let lastScrolled = null;

export async function renderItinerary({ el, trip, refresh }) {
  const [allItems, bookings, dests, countries] = await Promise.all(['itinerary', 'bookings', 'destinations', 'countries'].map((s) => repo.list(s, trip.id)));
  const items = allItems.filter((i) => i.status !== 'opcion'); // las opciones se ven en su destino
  const days = daysBetween(trip.startDate, trip.endDate);
  const extra = [...new Set(items.map((i) => i.date).filter((d) => d && !days.includes(d)))].sort();
  const allDays = [...days, ...extra].sort();
  // Sin fecha: sólo lo suelto (las actividades de un grupo se ven dentro del grupo, en su destino)
  const noDate = items.filter((i) => !i.date && !(i.parentId && allItems.some((p) => p.id === i.parentId)));

  if (!items.length && !bookings.length && !allDays.length) {
    el.innerHTML = emptyState('🗓️', 'Agregá fechas al viaje (menú ⋯) o cargá actividades para armar el itinerario.', 'Agregar actividad');
  } else {
    const t = today();
    const parentOf = (e) => allItems.find((x) => x.id === e.parentId);
    const kidsOf = (p) => allItems.filter((x) => x.parentId === p.id);
    const booked = bookings.filter((b) => b.status !== 'opcion');
    // Orden del día. Lo que no tiene hora se ubica en un momento razonable:
    // programa primero, check-out a la mañana, actividades del programa de día,
    // check-in después de llegar, vida nocturna a la noche, el resto al final.
    const sortKey = (x, dayEntries) => {
      const t = x.time || x.startTime;
      if (x._t === 'booking' && x.title.startsWith('Check-in')) {
        const arr = dayEntries.filter((e) => e._t === 'booking' && isTransfer(e) && e.endTime && (!e.endDate || e.endDate === e.startDate)).map((e) => e.endTime).sort().at(-1);
        if (arr && (!t || arr > t)) return `${arr}~`;
      }
      if (t) return t;
      if (isProgram(x)) return '';
      if (x._t === 'booking' && x.title.startsWith('Check-out')) return '10:00';
      if (x._t === 'booking' && x.title.startsWith('Check-in')) {
        const arr = dayEntries.filter((e) => e._t === 'booking' && isTransfer(e) && e.endTime).map((e) => e.endTime).sort().at(-1);
        return arr ? `${arr}~` : '15:00';
      }
      if (x.parentId) return `09:${String(x.seq ?? 50).padStart(2, '0')}`; // de día, en el orden del grupo
      if (x.kind === 'vida-nocturna') return '22:00';
      return '99:99';
    };
    const placeTag = (d) => {
      const here = destinationsOn(dests, d).sort((a, b) => (a.startDate || '').localeCompare(b.startDate || ''));
      if (!here.length) return '';
      const label = here.map((x) => {
        const c = countries.find((k) => k.id === x.countryId);
        return `${c ? flag(c.code) + ' ' : ''}${esc(x.name)}`;
      }).join(' → ');
      return `<a class="chip place" href="#/viaje/${trip.id}/destinos">${label}</a>`;
    };
    // ── Cómo ir de un lugar al siguiente ──
    const stays = booked.filter((b) => b.type === 'alojamiento');
    const sleptAt = (d) => stays.find((b) => b.startDate < d && (b.endDate || '') >= d); // donde se amanece
    const sleepsAt = (d) => stays.find((b) => b.startDate <= d && (b.endDate || '') > d); // donde se duerme
    const cityOn = (d) => destinationsOn(dests, d).map((x) => x.name).at(-1) || '';
    const pointOf = (e, which, d) => {
      // Traslados: sólo si dice el lugar exacto ("Ciudad (Terminal)"); con la ciudad sola no sirve
      if (e._t === 'booking' && isTransfer(e)) { const s = which === 'start' ? e.from : e.to; return s && /\(.+\)\s*$/.test(s) ? { label: shortPlace(s), q: mapsPlace(s) } : null; }
      if (e._t === 'booking' && e.type === 'alojamiento') {
        if (which === 'start' && e.title.startsWith('Check-out')) return null; // al check-out ya se está ahí
        const pt = stayPoint(e); return pt && { ...pt, label: e.title.replace(/^Check-(in|out) · /, '') };
      }
      if (e._t === 'item' && e.place) { const c = cityOn(d); return { label: e.title, q: !c || norm(e.place).includes(norm(c)) ? e.place : `${e.place}, ${c}` }; }
      return null;
    };
    const goRow = (from, to) => `<div class="go-conn small"><span class="go-line" aria-hidden="true">⋮</span>
      <span class="go-main muted">${esc(from.label)} → ${esc(to.label)}</span>
      ${mapsLink(to, from)}${uberLink(to)}</div>`;
    let carry = null; // dónde se terminó el día anterior (noche de viaje, sin alojamiento)
    const withMoves = (d, entries) => {
      let pos = stayPoint(sleptAt(d)) || carry;
      const out = [];
      for (const e of entries) {
        const a = pointOf(e, 'start', d);
        if (pos && a && !samePoint(pos, a)) out.push(goRow(pos, a));
        out.push(e);
        pos = pointOf(e, 'end', d);
      }
      const last = entries.at(-1), night = stayPoint(sleepsAt(d));
      if (last && last._t === 'item' && pos && night && !samePoint(pos, night)) out.push(goRow(pos, { ...night, label: `${night.label} (volver)` }));
      // Noche sin alojamiento después de llegar en un traslado (p. ej. en una terminal): se sigue desde ahí
      const lastIsArrival = last && last._t === 'booking' && isTransfer(last) && (!last.endDate || last.endDate === d);
      carry = !night && lastIsArrival ? pos : null;
      return out;
    };
    const dayBlock = (d, idx) => {
      const entries = [
        ...items.filter((i) => i.date === d).map((i) => ({ ...i, _t: 'item' })),
        ...booked.filter((b) => b.startDate === d).map((b) => ({ ...b, _t: 'booking', time: b.startTime, title: b.type === 'alojamiento' ? `Check-in · ${b.title}` : b.title })),
        ...booked.filter((b) => b.type === 'alojamiento' && b.endDate && b.endDate !== b.startDate && b.endDate === d)
          .map((b) => ({ ...b, _t: 'booking', time: b.endTime, title: `Check-out · ${b.title}` })),
      ];
      entries.sort((a, b) => sortKey(a, entries).localeCompare(sortKey(b, entries)) || String(a.title).localeCompare(String(b.title), 'es', { numeric: true }));
      // Programas de varios días que siguen en curso este día
      const bands = items.filter((p) => isProgram(p) && p.date && d > p.date && programDays(p, kidsOf(p)).includes(d)).map((p) => {
        const all = programDays(p, kidsOf(p));
        return `<button class="program-band" data-id="${p.id}">${activityIcon(p.kind)} ${esc(p.title)} <span class="muted">· día ${all.indexOf(d) + 1} de ${all.length}</span></button>`;
      }).join('');
      return `<section class="day ${d === t ? 'is-today' : ''}" id="d-${d}">
        <div class="day-head"><h3>${days.includes(d) ? `Día ${idx + 1} · ` : ''}${fmtDay(d)}</h3>
          ${d === t ? '<span class="chip">Hoy</span>' : ''}${placeTag(d)}<button class="icon-btn add-day" data-add-day="${d}" aria-label="Agregar">＋</button></div>
        ${bands}
        ${entries.length ? withMoves(d, entries).map((e) => typeof e === 'string' ? e : e._t === 'booking'
          ? `<a class="row booking-row" href="#/viaje/${trip.id}/${e.type === 'alojamiento' && e.destinationId ? `destinos/${e.destinationId}` : 'reservas'}"><span class="time">${esc(e.time || '')}</span>
              <span class="row-icon">${isTransfer(e) ? transferIcon(e) : e.type === 'alojamiento' && e.lodgingType ? lodgingIcon(e.lodgingType) : bookingIcon(e.type)}</span><span class="row-main"><span>${esc(e.title)}</span>
              <span class="small muted">${esc([e.provider, isTransfer(e) && e.endTime ? `llega ${e.endTime}` : '', isTransfer(e) ? duration(e) : '', e.code].filter(Boolean).join(' · '))}</span></span></a>`
          : `<div class="row ${e.done ? 'done' : ''}"><span class="time">${esc(e.time || '')}</span>
              <input type="checkbox" class="check" data-toggle="${e.id}" ${e.done ? 'checked' : ''} aria-label="Hecho">
              <button class="row-main as-btn" data-id="${e.id}"><span>${activityIcon(e.kind)} ${esc(e.title)}</span>
              ${e.parentId && parentOf(e) ? `<span class="small muted">↳ ${esc(parentOf(e).title)}</span>` : ''}
              ${isProgram(e) && programDays(e, kidsOf(e)).length > 1 ? `<span class="small muted">${programDays(e, kidsOf(e)).length} días · ${kidsOf(e).length} actividades</span>` : ''}
              ${e.provider || e.place ? `<span class="small muted">📍 ${esc([e.provider, e.place].filter(Boolean).join(' · '))}</span>` : ''}
              ${e.endDate ? `<span class="small muted">hasta ${fmtDay(e.endDate)}</span>` : ''}
              ${e.notes ? `<span class="small notes">${esc(e.notes)}</span>` : ''}</button>
              ${e.place ? `<a class="icon-btn" target="_blank" rel="noopener" aria-label="Mapa" href="https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(e.place)}">🗺️</a>` : ''}</div>`).join('')
        : bands ? '' : '<p class="small muted pad">Día libre</p>'}
      </section>`;
    };
    el.innerHTML = allDays.map(dayBlock).join('')
      + (noDate.length ? `<section class="day"><div class="day-head"><h3>Sin fecha</h3></div>${noDate.map((e) => `<div class="row"><span class="time"></span><span class="row-icon">${activityIcon(e.kind)}</span><button class="row-main as-btn" data-id="${e.id}"><span>${esc(e.title)}</span>${isProgram(e) ? `<span class="small muted">${allItems.filter((x) => x.parentId === e.id).length} actividades</span>` : ''}${e.place ? `<span class="small muted">📍 ${esc(e.place)}</span>` : ''}</button></div>`).join('')}</section>` : '')
      + fab('Agregar actividad');
    // Durante el viaje, al entrar se salta al día de hoy (una vez por viaje abierto).
    if (lastScrolled !== trip.id) { lastScrolled = trip.id; document.getElementById(`d-${t}`)?.scrollIntoView({ block: 'start' }); }
  }

  bindUber(el, async (id, ll) => { const b = bookings.find((x) => x.id === id); if (b) await repo.save('bookings', { ...b, ...ll }); });
  el.querySelectorAll('[data-add]').forEach((b) => {
    b.onclick = async () => { await editActivity(trip, {}, { date: allDays.includes(today()) ? today() : trip.startDate }); refresh(); };
  });
  el.querySelectorAll('[data-add-day]').forEach((b) => { b.onclick = async () => { await editActivity(trip, {}, { date: b.dataset.addDay }); refresh(); }; });
  el.querySelectorAll('[data-id]').forEach((b) => {
    b.onclick = async () => { await editActivity(trip, items.find((x) => x.id === b.dataset.id)); refresh(); };
  });
  el.querySelectorAll('[data-toggle]').forEach((c) => {
    c.onchange = async () => {
      const it = items.find((x) => x.id === c.dataset.toggle);
      Object.assign(it, await repo.save('itinerary', { ...it, done: c.checked }));
      c.closest('.row').classList.toggle('done', c.checked);
    };
  });
}
