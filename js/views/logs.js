// Registros: todas las actividades juntas, de todos los viajes y también las hechas fuera
// de un viaje, separadas en treckings, buceos, saltos y otras.
// - Se leen del mismo lugar que el itinerario; no se copian ni se cuentan dos veces.
// - Las de fuera de un viaje son registros de "itinerary" con tripId: '' (no entran en
//   el presupuesto ni en el itinerario de ningún viaje).
import { repo } from '../repo.js';
import { emptyState, fab } from '../ui.js';
import { esc, fmtDate, today } from '../utils.js';
import { editActivity, activityIcon, activityTypeLabel } from './activities.js';
import { docsHtml } from '../docs.js';

export const LOGS = [
  { id: 'treckings', icon: '🥾', label: 'Treckings', kind: 'trekking' },
  { id: 'buceos', icon: '🤿', label: 'Buceos', kind: 'buceo' },
  { id: 'saltos', icon: '🪂', label: 'Saltos', kind: 'paracaidismo' },
  { id: 'otras', icon: '🎯', label: 'Otras', kind: null },
];
const logOf = (a) => (LOGS.find((l) => l.kind && l.kind === a.kind) || LOGS.at(-1)).id;

// Actividad suelta: "viaje" vacío para reutilizar el formulario de actividades
export const NO_TRIP = { id: '', currency: 'UYU' };

async function loadLogs() {
  const [all, trips, dests] = await Promise.all([repo.all('itinerary'), repo.trips(), repo.all('destinations')]);
  const t = today();
  const live = all.filter((a) => a.status !== 'opcion'); // las opciones son sólo para comparar
  const parents = new Set(live.map((a) => a.parentId).filter(Boolean));
  return live
    .filter((a) => !parents.has(a.id)) // de un curso o paquete se listan sus actividades, no el grupo
    .map((a) => {
      const trip = trips.find((x) => x.id === a.tripId);
      return {
        a, trip, log: logOf(a),
        dest: dests.find((d) => d.id === a.destinationId),
        parent: a.parentId ? all.find((x) => x.id === a.parentId) : null,
        done: !!a.done || (!!a.date && a.date <= t), // hecha: marcada, o su fecha ya pasó
      };
    });
}

// Accesos en la pantalla de inicio
export async function logsBox() {
  const rows = await loadLogs();
  return `<h2 class="group first">Registros</h2><nav class="log-tiles" aria-label="Registros de actividades">${LOGS.map((l) => `<a class="log-tile" href="#/registros/${l.id}">
    <span class="log-ic" aria-hidden="true">${l.icon}</span><strong>${rows.filter((r) => r.log === l.id && r.done).length}</strong><span>${l.label}</span></a>`).join('')}</nav>`;
}

let kindFilter = '';

function rowHtml({ a, trip, dest, parent }) {
  const where = [dest?.name || a.place, a.provider].filter(Boolean).join(' · ');
  return `<div class="log-item"><button class="row" data-id="${a.id}"><span class="row-icon">${activityIcon(a.kind)}</span>
    <span class="row-main"><span>${esc(a.title)}</span>
      ${parent ? `<span class="small muted">↳ ${esc(parent.title)}</span>` : ''}
      <span class="small muted">${[a.date ? fmtDate(a.date) + (a.endDate ? ` → ${fmtDate(a.endDate)}` : '') : 'Sin fecha', esc(where)].filter(Boolean).join(' · ')}</span>
      ${a.notes ? `<span class="small notes">${esc(a.notes)}</span>` : ''}
      <span><span class="chip ${trip ? '' : 'muted'}">${trip ? `✈️ ${esc(trip.name)}` : 'Fuera de viaje'}</span></span></span></button>${docsHtml(a, 'itinerary')}</div>`;
}

export async function renderLogs({ el, refresh, sub }) {
  const log = LOGS.find((l) => l.id === sub) || LOGS[0];
  const rows = (await loadLogs()).filter((r) => r.log === log.id);
  const kinds = log.kind ? [] : [...new Set(rows.map((r) => r.a.kind || 'otro'))].sort((x, y) => activityTypeLabel(x).localeCompare(activityTypeLabel(y), 'es'));
  if (!kinds.includes(kindFilter)) kindFilter = '';
  const shown = rows.filter((r) => !kindFilter || (r.a.kind || 'otro') === kindFilter);
  const byDate = (x, y) => (y.a.date || '').localeCompare(x.a.date || '') || (y.a.time || '').localeCompare(x.a.time || '')
    || (y.a.seq ?? -1) - (x.a.seq ?? -1) || x.a.title.localeCompare(y.a.title, 'es', { numeric: true });
  const done = shown.filter((r) => r.done).sort(byDate);
  const todo = shown.filter((r) => !r.done).sort((x, y) => (x.a.date || '9999').localeCompare(y.a.date || '9999'));
  const years = [...new Set(done.map((r) => (r.a.date || '').slice(0, 4)))];
  const extra = done.filter((r) => !r.trip).length;

  el.innerHTML = `<nav class="seg log-seg" aria-label="Tipo de registro">${LOGS.map((l) => `<a href="#/registros/${l.id}" class="${l.id === log.id ? 'on' : ''}" ${l.id === log.id ? 'aria-current="page"' : ''}>${l.icon} ${l.label}</a>`).join('')}</nav>
    ${kinds.length > 1 ? `<div class="type-chips log-kinds">${['', ...kinds].map((k) => `<button class="chip ${k === kindFilter ? 'now' : 'muted'}" data-kind="${esc(k)}" aria-pressed="${k === kindFilter}">${k ? `${activityIcon(k)} ${esc(activityTypeLabel(k))}` : 'Todas'}</button>`).join('')}</div>` : ''}
    ${shown.length ? `<div class="card summary"><div class="stats">
        <div><span class="small muted">Realizadas</span><strong>${done.length}</strong></div>
        <div><span class="small muted">En viajes</span><strong>${done.length - extra}</strong></div>
        <div><span class="small muted">Fuera de viaje</span><strong>${extra}</strong></div></div></div>
      ${years.map((y) => { const list = done.filter((r) => (r.a.date || '').slice(0, 4) === y); return `<h2 class="group">${y || 'Sin fecha'} · ${list.length}</h2><div class="log-list">${list.map(rowHtml).join('')}</div>`; }).join('')}
      ${todo.length ? `<details class="log-todo" ${done.length ? '' : 'open'}><summary class="group">Por hacer o sin fecha · ${todo.length}</summary><div class="log-list">${todo.map(rowHtml).join('')}</div></details>` : ''}`
    : emptyState(log.icon, 'Todavía no hay nada acá. Lo que cargues en tus viajes aparece solo; con ＋ agregás lo que hiciste fuera de un viaje.')}
    ${fab('Agregar registro')}`;

  el.querySelectorAll('[data-kind]').forEach((b) => { b.onclick = () => { kindFilter = b.dataset.kind; refresh(); }; });
  el.querySelectorAll('[data-id]').forEach((b) => {
    b.onclick = async () => {
      const { a, trip } = rows.find((r) => r.a.id === b.dataset.id);
      await editActivity(trip || NO_TRIP, a);
      refresh();
    };
  });
  el.querySelector('.fab').onclick = async () => {
    await editActivity(NO_TRIP, {}, { kind: log.kind || kindFilter || 'otro', date: today() });
    refresh();
  };
}
