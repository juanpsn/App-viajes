// Recorrido al estilo Stippl: paradas numeradas sobre una línea de tiempo,
// noches que se cambian ahí mismo (− / +) y fechas que se pueden bloquear.
// Al sumar o quitar noches, las paradas siguientes se corren solas hasta la
// primera con fechas bloqueadas (o la vuelta, si está bloqueada).
import { repo } from '../repo.js';
import { form, emptyState, fab, actionSheet, toast } from '../ui.js';
import { esc, fmtDay, flag, parseDay, toDay } from '../utils.js';
import { editTransfer, isTransfer, transferIcon, duration } from './transfers.js';
import { isStay, isBookedStay, stayNights, uncoveredNights, lodgingIcon } from './stays.js';
import { nights, nightsTxt, editCountry, editDestination } from './destinations.js';
import { editLegEstimate } from './budget.js';
import { fmtMoney } from '../utils.js';

export const addDays = (d, n) => { const x = parseDay(d); x.setDate(x.getDate() + n); return toDay(x); };
const diffDays = (a, b) => Math.round((parseDay(b) - parseDay(a)) / 86400000);
const BOOKED = ['confirmada', 'pagada'];

/* ---------- Lógica (sin DOM, para poder probarla) ---------- */

// Corre `delta` días las paradas desde `from` hasta la primera bloqueada.
// `anchor` es la parada que cambió (o la nueva): si no se corre ninguna otra,
// es la que absorbe el choque con la barrera.
function cascade(r, from, delta, anchor, trip) {
  const notes = [];
  let k = anchor, j = from;
  while (j < r.length && !r[j].locked && !r[j].pinStart) {
    if (r[j].pinEnd) {
      // Su salida está fijada por un pasaje bloqueado: sólo se corre la llegada (se achica o se estira)
      const st = addDays(r[j].startDate, delta);
      if (st > r[j].endDate) return { error: `No entra: ${r[j].name} tiene que terminar el ${fmtDay(r[j].endDate)} por ${r[j].pinEnd} 🔒` };
      r[j].startDate = st;
      notes.push(`${r[j].name} queda con ${nightsTxt(nights(st, r[j].endDate))} para no mover ${r[j].pinEnd} 🔒`);
      return { notes, tripEnd: trip.endDate };
    }
    r[j].startDate = addDays(r[j].startDate, delta);
    r[j].endDate = addDays(r[j].endDate, delta);
    k = r[j]; j++;
  }
  const barrier = j < r.length ? { date: r[j].startDate, name: r[j].locked ? r[j].name : r[j].pinStart }
    : trip.endLocked && trip.endDate ? { date: trip.endDate, name: 'la vuelta' } : null;
  let tripEnd = trip.endDate;
  if (!barrier) {
    const last = [...r.map((x) => x.endDate), anchor.endDate].sort().at(-1);
    const moved = tripEnd ? addDays(tripEnd, delta) : last;
    return { notes, tripEnd: moved > last ? moved : last };
  }
  if (delta > 0 && k.endDate > barrier.date) {
    if (k === anchor) return { error: `No hay lugar: ${barrier.name} tiene las fechas bloqueadas 🔒` };
    if (barrier.date < k.startDate) return { error: `No entra antes de ${barrier.name} 🔒` };
    k.endDate = barrier.date;
    notes.push(`${k.name} queda con ${nightsTxt(nights(k.startDate, k.endDate))} para no mover ${barrier.name} 🔒`);
  } else if (delta < 0 && k !== anchor) {
    const was = addDays(k.endDate, -delta);
    if (was === barrier.date) { k.endDate = barrier.date; notes.push(`${k.name} pasa a ${nightsTxt(nights(k.startDate, k.endDate))} para llegar a ${barrier.name} 🔒`); }
  } else if (delta < 0) {
    notes.push(`Queda ${nightsTxt(-delta).replace('noche', 'noche libre').replace('noches', 'noches libres')} antes de ${barrier.name}`);
  }
  return { notes, tripEnd };
}

// Cambiar las noches de la parada i.
export function planNights(route, i, delta, trip) {
  const r = route.map((d) => ({ ...d }));
  const d = r[i];
  if (d.locked) return { error: `${d.name} tiene las fechas bloqueadas. Tocá 🔒 para desbloquear.` };
  if (d.pinEnd) return { error: `${d.name} termina el ${fmtDay(d.endDate)} por ${d.pinEnd} 🔒. Desbloqueá el pasaje para cambiarlo.` };
  if (nights(d.startDate, d.endDate) + delta < 0) return { error: 'No puede tener menos de 0 noches' };
  d.endDate = addDays(d.endDate, delta);
  const res = cascade(r, i + 1, delta, d, trip);
  return res.error ? res : { ...res, route: r };
}

// Insertar una parada nueva después de la posición `after` (−1 = al principio).
export function planInsert(route, after, stop, n, trip) {
  const r = route.map((d) => ({ ...d }));
  const start = after >= 0 ? r[after].endDate : (trip.startDate || r[0]?.startDate);
  const nd = { ...stop, startDate: start, endDate: addDays(start, n) };
  const res = cascade(r, after + 1, n, nd, trip);
  return res.error ? res : { ...res, route: r, created: nd };
}


/* ---------- Pasajes bloqueados ---------- */
// Un pasaje bloqueado fija la salida de la parada de la que sale y la llegada de la siguiente.
// Por defecto se bloquean los pasajes pagados.
export const isLegLocked = (t) => t.locked ?? (t.status === 'pagada');
const legName = (t) => `el pasaje ${t.from ? `${String(t.from).replace(/\s*\(.*?\)/, '')} → ` : ''}${String(t.to || '').replace(/\s*\(.*?\)/, '')}`;
export function pinRoute(route, bookings) {
  const gapOf = (t) => (t.gap === 'start' || route.some((d) => d.id === t.gap) ? t.gap
    : (t.startDate && route.filter((d) => d.startDate && d.startDate < t.startDate).at(-1)?.id) || 'start');
  const legs = bookings.filter((b) => isTransfer(b) && b.status !== 'opcion' && isLegLocked(b));
  route.forEach((d, i) => {
    const mine = legs.filter((t) => gapOf(t) === d.id);
    if (!mine.length) return;
    d.pinEnd = legName(mine[0]);
    if (route[i + 1]) route[i + 1].pinStart = legName(mine.at(-1));
  });
  return route;
}

/* ---------- Guardar cambios del recorrido (compartido) ---------- */
export async function savePlan(trip, dests, bookings, plan, extra = []) {
  const undo = [];
  const route = chainOrder(dests);
  const gapOf = (t) => (t.gap === 'start' || route.some((d) => d.id === t.gap) ? t.gap
    : (t.startDate && route.filter((d) => d.startDate && d.startDate < t.startDate).at(-1)?.id) || 'start');
  for (const [store, rec, old] of extra) { undo.push([store, old]); await repo.save(store, rec); }
  for (const d of plan.route || []) {
    const old = dests.find((x) => x.id === d.id);
    if (!old) continue;
    if (old.startDate === d.startDate && (old.endDate || old.startDate) === d.endDate) continue;
    undo.push(['destinations', old]);
    await repo.save('destinations', { ...old, startDate: d.startDate, endDate: d.endDate, ...(plan.estPatch?.id === old.id ? { est: plan.estPatch.est } : {}) });
    // Los traslados que salen de esta parada y no están reservados se corren con ella
    const shift = old.endDate || old.startDate ? diffDays(old.endDate || old.startDate, d.endDate) : 0;
    if (shift) for (const t of bookings.filter((x) => isTransfer(x) && gapOf(x) === d.id && !BOOKED.includes(x.status) && !isLegLocked(x) && x.startDate)) {
      undo.push(['bookings', t]);
      await repo.save('bookings', { ...t, startDate: addDays(t.startDate, shift), endDate: t.endDate ? addDays(t.endDate, shift) : t.endDate });
    }
  }
  const created = plan.created ? await repo.save('destinations', { ...plan.created, tripId: trip.id }) : null;
  if (plan.tripEnd && plan.tripEnd !== trip.endDate) {
    undo.push(['trips', trip]);
    await repo.saveTrip({ ...trip, endDate: plan.tripEnd });
  }
  if (created) undo.push(['created', created]);
  return undo;
}

// Orden del recorrido: por llegada; las paradas sin llegada se ubican por su salida, y las que no
// tienen ninguna fecha van al final.
export function chainOrder(dests) {
  const key = (d) => d.startDate || d.endDate || '9999';
  return [...dests].sort((a, b) => key(a).localeCompare(key(b))
    || (a.startDate ? 0 : 1) - (b.startDate ? 0 : 1) || (a.createdAt || '').localeCompare(b.createdAt || ''));
}

// Completa las fechas que faltan para que las paradas queden encadenadas (como en Stippl):
// llegada = salida de la anterior; salida = llegada de la siguiente (o la vuelta si es la última).
// Si entre dos paradas el límite no se puede deducir, usa las noches de sus alojamientos
// (reservados o estimados) o reparte las noches por la mitad. Nunca cambia fechas ya cargadas.
export function fillChain(dests, trip, bookings) {
  const list = chainOrder(dests).map((d) => ({ id: d.id, name: d.name, startDate: d.startDate || '', endDate: d.endDate || '', d }));
  if (!list.length) return [];
  const staysEnd = (x) => bookings.filter((b) => b.type === 'alojamiento' && b.destinationId === x.id && b.status !== 'opcion' && b.endDate)
    .map((b) => b.endDate).sort().at(-1);
  const estN = (x) => (x.d.est?.lodging || []).reduce((a, l) => a + (Number(l.nights) || 0), 0);
  for (let pass = 0; pass < list.length + 2; pass++) {
    let changed = false;
    list.forEach((a, i) => {
      const prev = list[i - 1], next = list[i + 1];
      if (!a.startDate) {
        const v = prev ? prev.endDate : trip.startDate;
        if (v) { a.startDate = v; changed = true; }
      }
      if (!a.endDate) {
        const v = next ? next.startDate : trip.endDate;
        if (v && (!a.startDate || v >= a.startDate)) { a.endDate = v; changed = true; }
      }
    });
    if (changed) continue;
    // Límite desconocido entre una parada con llegada y la siguiente con salida
    const i = list.findIndex((a, k) => a.startDate && !a.endDate && list[k + 1] && !list[k + 1].startDate && list[k + 1].endDate);
    if (i < 0) break;
    const a = list[i], b = list[i + 1];
    const span = diffDays(a.startDate, b.endDate);
    const se = staysEnd(a);
    let n = se && se > a.startDate && se <= b.endDate ? diffDays(a.startDate, se) : estN(a) || Math.ceil(span / 2);
    n = Math.max(0, Math.min(span, n));
    a.endDate = addDays(a.startDate, n); b.startDate = a.endDate;
  }
  return list.filter((x) => x.startDate && x.endDate && (x.startDate !== (x.d.startDate || '') || x.endDate !== (x.d.endDate || '')))
    .map((x) => ({ id: x.id, name: x.name, startDate: x.startDate, endDate: x.endDate < x.startDate ? x.startDate : x.endDate }));
}

// Después de editar las fechas de un destino desde su ficha: la salida corre las paradas siguientes
// y la llegada ajusta la salida de la anterior (respetando candados). Devuelve { notes, undo }.
const i0 = (route, d) => route.findIndex((x) => x.id === d.id);
export async function rechainAfterEdit(trip, before, after) {
  const [dests, bookings] = await Promise.all([repo.list('destinations', trip.id), repo.list('bookings', trip.id)]);
  const notes = [], undo = [];
  if (!before.startDate || !after.startDate) return { notes, undo };
  // 1) Salida cambiada → correr las siguientes
  const oldEnd = before.endDate || before.startDate, newEnd = after.endDate || after.startDate;
  const route = pinRoute(chainOrder(dests).filter((d) => d.startDate).map((d) => (d.id === after.id ? { ...d, endDate: oldEnd } : { ...d, endDate: d.endDate || d.startDate })), bookings);
  if (i0(route, after) >= 0 && route[i0(route, after)].pinEnd && oldEnd !== newEnd) notes.push(`Ojo: ${after.name} sale con ${route[i0(route, after)].pinEnd} 🔒, que es de otra fecha`);
  const i = route.findIndex((d) => d.id === after.id);
  const delta = diffDays(oldEnd, newEnd);
  if (i >= 0 && delta) {
    const r = route.map((d) => ({ ...d }));
    const res = cascade(r, i + 1, delta, { ...r[i], endDate: newEnd }, trip);
    if (!res.error) { notes.push(...res.notes); undo.push(...await savePlan(trip, dests, bookings, { route: r.filter((_, k) => k !== i), notes: [], tripEnd: res.tripEnd })); }
    else {
      // No entra corriendo todo: la parada siguiente se achica (empieza más tarde) si puede
      const next = route[i + 1] && dests.find((d) => d.id === route[i + 1].id);
      if (delta > 0 && next && !next.locked && newEnd <= (next.endDate || next.startDate)) {
        undo.push(...await savePlan(trip, dests, bookings, { route: [{ ...next, startDate: newEnd, endDate: next.endDate || next.startDate }], notes: [] }));
        notes.push(`${next.name} empieza el ${fmtDay(newEnd)} y queda con ${nightsTxt(nights(newEnd, next.endDate || next.startDate))} (${res.error.replace(/^No entra antes de /, 'no entraba antes de ')})`);
      } else {
        await repo.save('destinations', { ...after, startDate: before.startDate, endDate: before.endDate });
        notes.push(`${res.error}: dejé ${after.name} como estaba`);
        return { notes, undo: [] };
      }
    }
  }
  // 2) Llegada cambiada → la anterior termina ese día
  if (before.startDate !== after.startDate && i > 0) {
    const prev = dests.find((d) => d.id === route[i - 1].id);
    if (prev.locked) notes.push(`${prev.name} está bloqueado: no ajusté su salida`);
    else if (after.startDate < prev.startDate) notes.push(`${after.name} llega antes que ${prev.name}`);
    else if ((prev.endDate || prev.startDate) !== after.startDate) {
      undo.push(...await savePlan(trip, await repo.list('destinations', trip.id), bookings, { route: [{ ...prev, endDate: after.startDate }], notes: [] }));
      notes.push(`${prev.name} pasa a ${nightsTxt(nights(prev.startDate, after.startDate))}`);
    }
  }
  return { notes, undo };
}

/* ---------- Vista ---------- */

const ICON = {
  lock: '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="5" y="10.5" width="14" height="10" rx="2.5"/><path d="M8 10.5V7.5a4 4 0 0 1 8 0v3"/></svg>',
  unlock: '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="5" y="10.5" width="14" height="10" rx="2.5"/><path d="M8 10.5V7.5a4 4 0 0 1 7.6-1.8"/></svg>',
  moon: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M20 14.5A8 8 0 0 1 9.5 4a8 8 0 1 0 10.5 10.5z"/></svg>',
  bed: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 18v-8m0 4h18v4m0-4v-1.5A2.5 2.5 0 0 0 18.5 10H11v4"/><circle cx="7" cy="12" r="1.6"/></svg>',
  home: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 11 12 4l8 7M6.5 9.5V20h11V9.5"/></svg>',
  pen: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 20h4L19 9l-4-4L4 16zM13.5 6.5l4 4"/></svg>',
};

const shortDay = (d) => (d ? fmtDay(d).replace('.', '') : '');

export async function renderRoute({ el, trip, refresh, countries, dests, bookings, viewSeg, bindView }) {
  if (!countries.length) {
    el.innerHTML = emptyState('🌎', 'Agregá los países que vas a visitar y, dentro de cada uno, sus destinos con fechas.', 'Agregar país');
    bindAdd();
    return;
  }
  const byDate = (a, b) => a.startDate.localeCompare(b.startDate) || (a.createdAt || '').localeCompare(b.createdAt || '');
  // Fechas que faltan: se completan encadenando las paradas (y se puede deshacer)
  const fills = fillChain(dests, trip, bookings);
  if (fills.length) {
    const undo = [];
    for (const f of fills) {
      const old = dests.find((x) => x.id === f.id);
      undo.push(['destinations', old]);
      await repo.save('destinations', { ...old, startDate: f.startDate, endDate: f.endDate });
    }
    await refresh();
    toast(`Encadené las fechas: ${fills.map((f) => `${f.name} ${shortDay(f.startDate)} → ${shortDay(f.endDate)}`).join(' · ')}. Ajustá con − / +`,
      { label: 'Deshacer', onClick: async () => { await undoChanges(undo); refresh(); } });
    return;
  }
  const route = pinRoute(chainOrder(dests).filter((d) => d.startDate).map((d) => ({ ...d, endDate: d.endDate || d.startDate })), bookings);
  const undated = dests.filter((d) => !d.startDate);
  const countryOf = (d) => countries.find((c) => c.id === d.countryId);
  const staysOf = (d) => bookings.filter((b) => isStay(b) && b.destinationId === d.id);

  // Traslados por tramo ('start' = antes de la primera parada, o el id de la parada de la que salen)
  const legKey = (x) => `${x.startDate || '9999'}${x.startTime || '99:99'}${x.createdAt || ''}`;
  const transfers = bookings.filter(isTransfer).sort((x, y) => legKey(x).localeCompare(legKey(y)));
  const gapOf = (t) => {
    if (t.gap === 'start' || route.some((d) => d.id === t.gap)) return t.gap;
    return (t.startDate && route.filter((d) => d.startDate < t.startDate).at(-1)?.id) || 'start';
  };
  const inGap = (key) => transfers.filter((t) => gapOf(t) === key);

  // Totales
  const first = route[0]?.startDate || trip.startDate, last = trip.endDate || route.at(-1)?.endDate;
  const totalN = nights(first, last);
  let planned = 0, freeN = 0, overlapN = 0;
  route.forEach((d, i) => {
    planned += nights(d.startDate, d.endDate);
    const next = route[i + 1]?.startDate ?? (trip.endDate || d.endDate);
    const g = diffDays(d.endDate, next);
    if (g > 0) freeN += g; else if (g < 0) overlapN -= g;
  });
  const noStay = dests.reduce((n, d) => n + uncoveredNights(d, staysOf(d)).length, 0);

  // Alojamiento de la parada
  // Alojamientos del destino con su propio selector de noches:
  // las reservas (si hay) o, si no, los alojamientos estimados.
  const lodgingRows = (d, i) => {
    const booked = staysOf(d).filter(isBookedStay).sort((a, b) => (a.startDate || '').localeCompare(b.startDate || ''));
    const est = d.est?.lodging || [];
    const dn = nights(d.startDate, d.endDate);
    const own = new Set(dn ? stayNights(d) : []);
    const missing = uncoveredNights(d, staysOf(d)).length;
    const dis = d.locked ? 'disabled' : '';
    const mini = (kind, id, n) => `<span class="mini-step ${dis}">
      <button data-snights="${i}" data-kind="${kind}" data-id="${id}" data-delta="-1" aria-label="Una noche menos" ${n <= 1 ? 'disabled' : ''}>−</button>
      <b>${n}</b>
      <button data-snights="${i}" data-kind="${kind}" data-id="${id}" data-delta="1" aria-label="Una noche más">+</button></span>`;
    let rows = '';
    if (booked.length) {
      rows = booked.map((s) => {
        const off = stayNights(s).some((x) => !own.has(x));
        return `<div class="stay-row ${off ? 'warn' : 'ok'}">${ICON.bed}<span class="sr-name">${esc(s.title)}${off ? ' · fuera de fecha' : ''}</span>${mini('stay', s.id, nights(s.startDate, s.endDate))}</div>`;
      }).join('');
      if (missing) rows += `<div class="stay-row warn">${ICON.bed}<span class="sr-name">${missing === dn ? 'Sin alojamiento' : `Faltan ${nightsTxt(missing)}`}</span></div>`;
    } else if (est.length) {
      rows = est.map((l, k) => `<div class="stay-row est">${ICON.bed}<span class="sr-name">${esc(l.name || 'Alojamiento')} <i>· estimado</i></span>${mini('est', k, Number(l.nights) || 0)}</div>`).join('');
    } else {
      return { rows: '', tag: dn ? '<span class="stay-tag warn">' + ICON.bed + 'Sin alojamiento</span>' : '<span class="stay-tag muted">De paso</span>' };
    }
    return { rows: `<div class="stay-rows">${rows}</div>`, tag: '' };
  };

  const stopHtml = (d, i) => {
    const n = nights(d.startDate, d.endDate);
    const lr = lodgingRows(d, i);
    return `<div class="tl-row stop ${d.locked ? 'locked' : ''}">
      <div class="tl-rail"><span class="tl-num">${i + 1}</span></div>
      <div class="stop-card">
        <div class="stop-top">
          <a class="stop-main" href="#/viaje/${trip.id}/destinos/${d.id}">
            <span class="stop-name">${esc(d.name)}</span>
            <span class="stop-dates">${shortDay(d.startDate)} <i>→</i> ${shortDay(d.endDate)}</span>
          </a>
          <button class="lock-btn ${d.locked ? 'on' : ''}" data-lock="${d.id}" aria-label="${d.locked ? 'Desbloquear fechas' : 'Bloquear fechas'}" aria-pressed="${!!d.locked}">${d.locked ? ICON.lock : ICON.unlock}</button>
        </div>
        <div class="stop-foot">
          <div class="stepper ${d.locked ? 'disabled' : ''}">
            <button data-nights="${i}" data-delta="-1" aria-label="Una noche menos" ${n === 0 ? 'disabled' : ''}>−</button>
            <button class="n" data-setn="${i}" aria-label="Cambiar noches">${ICON.moon}<b>${n}</b></button>
            <button data-nights="${i}" data-delta="1" aria-label="Una noche más">+</button>
          </div>
          ${lr.tag}
        </div>
        ${lr.rows}
      </div>
    </div>`;
  };

  const legHtml = (key, from, to) => {
    const legs = inGap(key);
    const fromEnd = from ? from.endDate : (trip.startDate || to?.startDate);
    const toStart = to ? to.startDate : (trip.endDate || from?.endDate);
    const g = fromEnd && toStart ? diffDays(fromEnd, toStart) : 0;
    const legRow = (t) => {
      const off = from && t.startDate && t.startDate !== from.endDate && t.status !== 'opcion';
      const lk = t.status !== 'opcion' && isLegLocked(t);
      return `<div class="leg-pill ${t.status === 'opcion' ? 'option' : ''} ${off ? 'off' : ''} ${lk ? 'locked' : ''}">
        <button class="leg-main" data-transfer="${t.id}">
          <span class="leg-ic">${transferIcon(t)}</span>
          <span class="leg-txt"><b>${esc(t.from || '')} → ${esc(t.to || '')}</b>
          <span>${[t.startDate && shortDay(t.startDate), t.startTime, t.provider && esc(t.provider), duration(t)].filter(Boolean).join(' · ')}${off ? ' · ⚠️ otra fecha' : ''}</span></span>
        </button>
        ${t.status !== 'opcion' ? `<button class="leg-lock ${lk ? 'on' : ''}" data-leglock="${t.id}" aria-label="${lk ? 'Desbloquear pasaje' : 'Bloquear pasaje'}" aria-pressed="${lk}">${lk ? ICON.lock : ICON.unlock}</button>` : ''}
      </div>`;
    };
    return `<div class="tl-row leg ${legs.length ? 'has' : ''}">
      <div class="tl-rail"></div>
      <div class="leg-body">
        ${legs.map(legRow).join('')}
        ${!legs.length && trip.legEst?.[key]?.amount > 0 ? `<button class="gap-note est" data-legest="${key}">≈ ${fmtMoney(trip.legEst[key].amount, trip.legEst[key].currency)} estimado${trip.legEst[key].note ? ` · ${esc(trip.legEst[key].note)}` : ''}</button>` : ''}
        ${g > 0 ? `<span class="gap-note">${ICON.moon}${nightsTxt(g).replace('noche', 'noche libre').replace('noches', 'noches libres')}</span>` : ''}
        ${g < 0 ? `<span class="gap-note warn">⚠️ Se superponen ${nightsTxt(-g)}</span>` : ''}
        <div class="leg-actions">
          <button data-gap="${key}">＋ ${legs.length ? 'Otro tramo' : 'Traslado'}</button>
          ${to || from ? `<button data-insert="${key}">＋ Parada</button>` : ''}
          ${!legs.length && !(trip.legEst?.[key]?.amount > 0) ? `<button data-legest="${key}">≈ Estimar</button>` : ''}
        </div>
      </div>
    </div>`;
  };

  const countryRow = (c) => `<div class="tl-row country-row">
      <div class="tl-rail"><span class="tl-flag">${flag(c.code)}</span></div>
      <button class="country-line" data-country="${c.id}"><b>${esc(c.name)}</b>${c.money ? `<span>${esc(c.money)}</span>` : ''}${c.visa ? `<span>${esc(c.visa)}</span>` : ''}<span class="pen">${ICON.pen}</span></button>
    </div>`;

  const homeRow = (kind) => {
    const isEnd = kind === 'end';
    const date = isEnd ? (trip.endDate || route.at(-1)?.endDate) : (trip.startDate || route[0]?.startDate);
    return `<div class="tl-row home ${isEnd && trip.endLocked ? 'locked' : ''}">
      <div class="tl-rail"><span class="tl-home">${ICON.home}</span></div>
      <div class="home-line"><b>${isEnd ? 'Vuelta' : 'Salida'}</b><span>${shortDay(date)}</span>
      ${isEnd ? `<button class="lock-btn ${trip.endLocked ? 'on' : ''}" data-lock-end aria-label="${trip.endLocked ? 'Desbloquear vuelta' : 'Bloquear vuelta'}">${trip.endLocked ? ICON.lock : ICON.unlock}</button>` : ''}</div>
    </div>`;
  };

  let html = `<section class="card route-sum">
      <div class="rs-range">${shortDay(first)} <i>→</i> ${shortDay(last)}</div>
      <div class="rs-stats">
        <div><strong>${totalN}</strong><span>noches</span></div>
        <div><strong>${route.length}</strong><span>${route.length === 1 ? 'parada' : 'paradas'}</span></div>
        <div><strong>${countries.length}</strong><span>${countries.length === 1 ? 'país' : 'países'}</span></div>
      </div>
      ${noStay || freeN || overlapN ? `<div class="rs-flags">
        ${noStay ? `<span class="chip warn">${nightsTxt(noStay)} sin alojamiento</span>` : ''}
        ${freeN ? `<span class="chip muted">${nightsTxt(freeN).replace('noche', 'noche libre').replace('noches', 'noches libres')}</span>` : ''}
        ${overlapN ? `<span class="chip warn">${nightsTxt(overlapN)} superpuestas</span>` : ''}
      </div>` : ''}
    </section>${viewSeg}<div class="timeline">`;

  if (route.length) {
    html += homeRow('start') + legHtml('start', null, route[0]);
    let prevCountry = null;
    route.forEach((d, i) => {
      if (d.countryId !== prevCountry) { const c = countryOf(d); if (c) html += countryRow(c); prevCountry = d.countryId; }
      html += stopHtml(d, i) + legHtml(d.id, d, route[i + 1]);
    });
    html += homeRow('end');
  }
  html += '</div>';
  const loose = countries.filter((c) => !route.some((d) => d.countryId === c.id));
  if (undated.length || loose.length) {
    html += `<div class="section-head mt"><h3>Sin fechas</h3></div><div class="list">`;
    html += undated.map((d) => `<a class="card undated" href="#/viaje/${trip.id}/destinos/${d.id}"><b>${esc(d.name)}</b><span class="small muted">${countryOf(d) ? `${flag(countryOf(d).code)} ${esc(countryOf(d).name)} · ` : ''}Poné fechas para sumarlo al recorrido</span></a>`).join('');
    html += loose.map((c) => `<button class="card undated" data-add-dest="${c.id}"><b>${flag(c.code)} ${esc(c.name)}</b><span class="small muted">＋ Agregar el primer destino</span></button>`).join('');
    html += '</div>';
  }
  el.innerHTML = html + fab('Agregar');
  bindView();
  bindAdd();

  /* ---- Guardar un plan, con opción de deshacer ---- */
  async function apply(plan, extra = []) {
    if (plan.error) { toast(plan.error); return; }
    const undo = await savePlan(trip, dests, bookings, plan, extra);
    const msg = plan.notes.length ? plan.notes.join('. ') : 'Recorrido actualizado';
    await refresh();
    toast(msg, undo.length ? { label: 'Deshacer', onClick: async () => { await undoChanges(undo); refresh(); } } : undefined);
  }


  el.querySelectorAll('[data-snights]').forEach((b) => {
    b.onclick = () => {
      const i = +b.dataset.snights, delta = +b.dataset.delta, d = route[i];
      const plan = planNights(route, i, delta, trip);
      if (plan.error) return toast(plan.error);
      const extra = [];
      if (b.dataset.kind === 'stay') {
        const s = bookings.find((x) => x.id === b.dataset.id);
        if (nights(s.startDate, s.endDate) + delta < 1) return toast('Para sacarlo, borralo desde la ficha del destino');
        extra.push(['bookings', { ...s, endDate: addDays(s.endDate, delta) }, s]);
        // Los alojamientos que siguen en el mismo destino se corren
        for (const o of staysOf(d).filter((x) => x.id !== s.id && x.startDate && x.startDate >= s.endDate)) {
          extra.push(['bookings', { ...o, startDate: addDays(o.startDate, delta), endDate: o.endDate ? addDays(o.endDate, delta) : o.endDate }, o]);
        }
        plan.notes.unshift(`${s.title}: ${nightsTxt(nights(s.startDate, s.endDate) + delta)}`);
      } else {
        const k = +b.dataset.id, lines = [...(d.est?.lodging || [])];
        const l = lines[k];
        if ((Number(l.nights) || 0) + delta < 1) return toast('Para sacarlo, borralo desde la ficha del destino');
        lines[k] = { ...l, nights: (Number(l.nights) || 0) + delta };
        const orig = dests.find((x) => x.id === d.id);
        // la parada se guarda en apply(); acá sólo se cambia el estimado (se mezcla abajo)
        plan.estPatch = { id: d.id, est: { ...orig.est, lodging: lines } };
        plan.notes.unshift(`${l.name || 'Alojamiento'}: ${nightsTxt(lines[k].nights)} (estimado)`);
      }
      apply(plan, extra);
    };
  });
  el.querySelectorAll('[data-nights]').forEach((b) => {
    b.onclick = () => apply(planNights(route, +b.dataset.nights, +b.dataset.delta, trip));
  });
  el.querySelectorAll('[data-setn]').forEach((b) => {
    b.onclick = async () => {
      const i = +b.dataset.setn, d = route[i];
      if (d.locked) return toast(`${d.name} tiene las fechas bloqueadas. Tocá 🔒 para desbloquear.`);
      const cur = nights(d.startDate, d.endDate);
      const res = await form({ title: `Noches en ${d.name}`, fields: [{ name: 'n', label: 'Noches', type: 'number', step: '1', value: cur, full: true }] });
      if (!res || res.n === '' || +res.n === cur) return;
      apply(planNights(route, i, Math.max(0, Math.round(+res.n)) - cur, trip));
    };
  });
  el.querySelectorAll('[data-lock]').forEach((b) => {
    b.onclick = async () => {
      const d = dests.find((x) => x.id === b.dataset.lock);
      await repo.save('destinations', { ...d, locked: !d.locked });
      await refresh();
      toast(d.locked ? `${d.name}: fechas desbloqueadas` : `${d.name}: fechas bloqueadas. Los cambios de noches no la van a mover.`);
    };
  });
  el.querySelector('[data-lock-end]')?.addEventListener('click', async () => {
    await repo.saveTrip({ ...trip, endLocked: !trip.endLocked, endDate: trip.endDate || route.at(-1)?.endDate });
    await refresh();
    toast(trip.endLocked ? 'Vuelta desbloqueada: se corre con el recorrido' : 'Vuelta bloqueada: el viaje no se va a alargar');
  });
  el.querySelectorAll('[data-insert]').forEach((b) => {
    b.onclick = async () => {
      const key = b.dataset.insert;
      const after = key === 'start' ? -1 : route.findIndex((d) => d.id === key);
      const ref = route[after] || route[after + 1];
      const res = await form({
        title: after >= 0 ? `Nueva parada después de ${route[after].name}` : 'Nueva primera parada',
        fields: [
          { name: 'name', label: 'Destino', required: true, full: true, placeholder: 'Ciudad, isla, parque…' },
          { name: 'countryId', label: 'País', type: 'select', options: countries.map((c) => [c.id, `${flag(c.code)} ${c.name}`]), value: ref?.countryId, full: true },
          { name: 'n', label: 'Noches', type: 'number', step: '1', value: 2 },
        ],
        submitLabel: 'Agregar',
      });
      if (!res) return;
      const n = Math.max(0, Math.round(+res.n || 0));
      apply(planInsert(route, after, { name: res.name, countryId: res.countryId }, n, trip));
    };
  });
  el.querySelectorAll('[data-gap]').forEach((b) => {
    b.onclick = async () => {
      const key = b.dataset.gap;
      const idx = key === 'start' ? -1 : route.findIndex((d) => d.id === key);
      const from = idx >= 0 ? route[idx] : null, to = route[idx + 1] || null;
      const prevLeg = inGap(key).at(-1);
      await editTransfer(trip, {}, {
        gap: key, from: prevLeg?.to || from?.name, to: to?.name,
        date: prevLeg?.endDate || (from ? from.endDate : trip.startDate || to?.startDate) || trip.startDate,
        mode: from && to ? 'bus' : 'vuelo',
      });
      refresh();
    };
  });
  el.querySelectorAll('[data-legest]').forEach((b) => {
    b.onclick = async () => {
      const key = b.dataset.legest;
      const i = key === 'start' ? -1 : route.findIndex((d) => d.id === key);
      const from = route[i], to = route[i + 1];
      await editLegEstimate(trip, key, !from ? `Ida a ${to?.name}` : !to ? `Vuelta desde ${from.name}` : `${from.name} → ${to.name}`);
      refresh();
    };
  });
  el.querySelectorAll('[data-transfer]').forEach((b) => {
    b.onclick = async () => { await editTransfer(trip, transfers.find((x) => x.id === b.dataset.transfer)); refresh(); };
  });
  el.querySelectorAll('[data-leglock]').forEach((b) => {
    b.onclick = async () => {
      const t = transfers.find((x) => x.id === b.dataset.leglock);
      const now = !isLegLocked(t);
      await repo.save('bookings', { ...t, locked: now });
      await refresh();
      toast(now ? `Pasaje bloqueado: las paradas no van a mover el ${shortDay(t.startDate)}` : 'Pasaje desbloqueado: se corre con las paradas');
    };
  });
  el.querySelectorAll('[data-country]').forEach((b) => {
    b.onclick = async () => { await editCountry(trip, countries.find((x) => x.id === b.dataset.country)); refresh(); };
  });

  function bindAdd() {
    const lastEnd = route.at(-1)?.endDate;
    const openNew = (d) => { if (d?.id) location.hash = `#/viaje/${trip.id}/destinos/${d.id}`; else refresh(); };
    const newDestination = async (countryId) => openNew(await editDestination(trip, countries, {}, countryId || route.at(-1)?.countryId || countries[0].id, lastEnd || trip.startDate));
    el.querySelectorAll('[data-add]').forEach((b) => {
      b.onclick = async () => {
        if (!countries.length) {
          const c = await editCountry(trip);
          return c?.id ? openNew(await editDestination(trip, [c], {}, c.id, trip.startDate)) : refresh();
        }
        const op = await actionSheet('Agregar', [{ id: 'dest', label: '📍  Parada al final' }, { id: 'country', label: '🌎  País' }]);
        if (op === 'dest') return newDestination();
        if (op === 'country') {
          const c = await editCountry(trip);
          return c?.id ? openNew(await editDestination(trip, [...countries, c], {}, c.id, lastEnd || trip.startDate)) : refresh();
        }
      };
    });
    el.querySelectorAll('[data-add-dest]').forEach((b) => { b.onclick = () => newDestination(b.dataset.addDest); });
  }
}

// ---- Ajuste de duraciones desde archivo ----
// { app: 'portal-viajes', kind: 'durations', trip: { nameIncludes },
//   fromEnd: [{ name, nights }, ...] (en orden de recorrido, terminando el día de la vuelta),
//   fill: 'Boituva' (la parada anterior, que se estira o achica hasta la primera de fromEnd) }
// Mueve sólo fechas de paradas y traslados sin reservar; bloquea la vuelta.
const normName = (s) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/\(.*?\)/g, '').toLowerCase().trim();
const same = (a, b) => { const x = normName(a), y = normName(b); return !!x && !!y && (x === y || x.includes(y) || y.includes(x)); };

export async function applyDurationsFile(data, currentTrip) {
  const want = normName(data.trip?.nameIncludes);
  const trip = (currentTrip && normName(currentTrip.name).includes(want) ? currentTrip : null)
    || (await repo.trips()).find((t) => normName(t.name).includes(want));
  if (!trip) throw new Error(`No encontré el viaje «${data.trip?.nameIncludes}»`);
  if (!trip.endDate) throw new Error('El viaje no tiene fecha de vuelta');
  const dests = await repo.list('destinations', trip.id);
  const bookings = await repo.list('bookings', trip.id);
  // Recorrido en orden; los destinos sin fecha de llegada van al final (p. ej. "Río, vuelta el 23/12")
  const route = [
    ...dests.filter((d) => d.startDate).map((d) => ({ ...d, endDate: d.endDate || d.startDate }))
      .sort((a, b) => a.startDate.localeCompare(b.startDate) || (a.createdAt || '').localeCompare(b.createdAt || '')),
    ...dests.filter((d) => !d.startDate),
  ];
  // Paradas del final, de atrás hacia adelante
  const tail = [...data.fromEnd].reverse();
  let j = route.length - 1, end = trip.endDate;
  const plan = [];
  for (const st of tail) {
    while (j >= 0 && !same(route[j].name, st.name)) j--;
    if (j < 0) throw new Error(`No encontré «${st.name}» en el recorrido`);
    const start = addDays(end, -st.nights);
    plan.push({ d: route[j], startDate: start, endDate: end });
    end = start; j--;
  }
  while (j >= 0 && !same(route[j].name, data.fill)) j--;
  if (j < 0) throw new Error(`No encontré «${data.fill}» antes de esas paradas`);
  if (!route[j].startDate || end <= route[j].startDate) throw new Error(`No entra: ${route[j].name} quedaría sin noches`);
  plan.push({ d: route[j], startDate: route[j].startDate, endDate: end });
  // Paradas entre las ajustadas que no están en el archivo: no se tocan (se avisa)
  const touched = new Set(plan.map((p) => p.d.id));
  const skipped = route.slice(j + 1).filter((d) => !touched.has(d.id)).map((d) => d.name);

  const undo = [], notes = [];
  const gapOf = (t) => (t.gap === 'start' || route.some((d) => d.id === t.gap) ? t.gap
    : (t.startDate && route.filter((d) => d.startDate && d.startDate < t.startDate).at(-1)?.id) || 'start');
  for (const p of plan.reverse()) {
    const old = dests.find((x) => x.id === p.d.id);
    const oldEnd = old.endDate || old.startDate || p.endDate;
    if (old.startDate === p.startDate && oldEnd === p.endDate) continue;
    undo.push(['destinations', old]);
    await repo.save('destinations', { ...old, startDate: p.startDate, endDate: p.endDate });
    notes.push(`${old.name} ${fmtDay(p.startDate)} → ${fmtDay(p.endDate)} (${nightsTxt(nights(p.startDate, p.endDate))})`);
    const shift = diffDays(oldEnd, p.endDate);
    if (shift) for (const t of bookings.filter((x) => isTransfer(x) && gapOf(x) === old.id && !BOOKED.includes(x.status) && x.startDate)) {
      undo.push(['bookings', t]);
      await repo.save('bookings', { ...t, startDate: addDays(t.startDate, shift), endDate: t.endDate ? addDays(t.endDate, shift) : t.endDate });
    }
  }
  undo.push(['trips', trip]);
  await repo.saveTrip({ ...trip, endLocked: true });
  return { trip, notes, skipped, undo };
}
export async function undoChanges(undo) {
  for (const [store, rec] of [...undo].reverse()) {
    if (store === 'trips') await repo.saveTrip(rec); else await repo.save(store, rec);
  }
}
