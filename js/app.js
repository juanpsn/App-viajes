import { repo } from './repo.js';
import { persistent } from './db.js';
import { toast, actionSheet } from './ui.js';
import { editRates } from './money.js';
import { renderTrips, editTrip } from './views/trips.js';
import { renderItinerary } from './views/itinerary.js';
import { renderDestinations } from './views/destinations.js';
import { renderExpenses } from './views/expenses.js';
import { renderBookings } from './views/bookings.js';
import { renderChecklist } from './views/checklist.js';

const TABS = {
  destinos: renderDestinations,
  itinerario: renderItinerary,
  gastos: renderExpenses,
  reservas: renderBookings,
  equipaje: renderChecklist,
};

const $ = (s) => document.querySelector(s);
const state = { trip: null };

// Rutas: #/  |  #/viaje/<id>/<pestaña>
async function route(navigated = false) {
  const [, section, id, tab = 'itinerario', sub] = location.hash.replace(/^#/, '').split('/');
  const el = $('#view');
  if (navigated) window.scrollTo(0, 0);

  if (section === 'viaje' && id) {
    const trip = await repo.trip(id);
    if (!trip) { location.hash = '#/'; return; }
    state.trip = trip;
    $('#title').textContent = trip.name;
    $('#backBtn').hidden = false;
    $('#backBtn').href = sub ? `#/viaje/${id}/${tab}` : '#/';
    $('#tabs').hidden = false;
    document.querySelectorAll('#tabs a').forEach((a) => {
      a.href = `#/viaje/${id}/${a.dataset.tab}`;
      a.classList.toggle('active', a.dataset.tab === tab);
    });
    const render = TABS[tab] || renderItinerary;
    await render({ el, trip, refresh: route, sub });
  } else {
    state.trip = null;
    $('#title').textContent = 'Portal Viajes';
    $('#backBtn').hidden = true;
    $('#tabs').hidden = true;
    await renderTrips({ el, refresh: route });
  }
}

// Menú de opciones
$('#menuBtn').onclick = async () => {
  const actions = [];
  if (state.trip) actions.push({ id: 'edit', label: '✏️  Editar este viaje' }, { id: 'rates', label: '💱  Cotizaciones del viaje' });
  actions.push(
    { id: 'export', label: '⬇️  Descargar respaldo (JSON)' },
    { id: 'import', label: '⬆️  Restaurar respaldo' },
    { id: 'about', label: 'ℹ️  Acerca de la app' },
  );
  const op = await actionSheet('Opciones', actions);
  if (op === 'edit') { if (await editTrip(state.trip) === 'deleted') location.hash = '#/'; else route(); }
  if (op === 'rates') { await editRates(state.trip); route(); }
  if (op === 'export') exportBackup();
  if (op === 'import') importBackup();
  if (op === 'about') toast('Tus datos se guardan sólo en este dispositivo. Hacé respaldos seguido.');
};

async function exportBackup() {
  const data = await repo.exportAll();
  const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `portal-viajes-respaldo-${new Date().toISOString().slice(0, 10)}.json`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  toast('Respaldo descargado');
}

function importBackup() {
  const inp = document.createElement('input');
  inp.type = 'file';
  inp.accept = 'application/json,.json';
  inp.onchange = async () => {
    try {
      const data = JSON.parse(await inp.files[0].text());
      const n = await repo.importAll(data);
      toast(`Restaurados ${n} registros`);
      route();
    } catch (e) { toast(e.message || 'No se pudo leer el archivo'); }
  };
  inp.click();
}

// Indicador de conexión
function updateOnline() { $('#offlinePill').hidden = navigator.onLine; }
addEventListener('online', updateOnline);
addEventListener('offline', updateOnline);
updateOnline();

// Service worker + aviso de nueva versión
if ('serviceWorker' in navigator && location.protocol !== 'file:') {
  navigator.serviceWorker.register('sw.js').then((reg) => {
    const offerUpdate = (sw) => toast('Hay una versión nueva', { label: 'Actualizar', onClick: () => sw.postMessage('SKIP_WAITING') });
    if (reg.waiting && navigator.serviceWorker.controller) offerUpdate(reg.waiting);
    reg.addEventListener('updatefound', () => {
      const sw = reg.installing;
      sw?.addEventListener('statechange', () => {
        if (sw.state === 'installed' && navigator.serviceWorker.controller) offerUpdate(sw);
      });
    });
    setInterval(() => reg.update().catch(() => {}), 60 * 60 * 1000);
  }).catch(() => {});
  let reloaded = false;
  navigator.serviceWorker.addEventListener('controllerchange', () => { if (!reloaded) { reloaded = true; location.reload(); } });
}

// Pedir almacenamiento persistente para que el navegador no borre los datos
navigator.storage?.persist?.().catch(() => {});

addEventListener('hashchange', () => route(true));
route(true).then(() => { if (!persistent) toast('Modo vista previa: los datos se borran al cerrar la página.'); });
