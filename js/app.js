import { repo } from './repo.js';
import { persistent } from './db.js';
import { toast, actionSheet, form, confirmBox } from './ui.js';
import * as sync from './sync.js';
import * as bridge from './bridge.js';
import { bindDocs, prefetchDocs } from './docs.js';
import { editRates } from './money.js';
import { renderTrips, editTrip } from './views/trips.js';
import { renderItinerary } from './views/itinerary.js';
import { renderDestinations } from './views/destinations.js';
import { renderExpenses } from './views/expenses.js';
import { renderBookings } from './views/bookings.js';
import { renderLogs } from './views/logs.js';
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
const APP_VERSION = '1.19.0';
$('#ver').textContent = `Portal Viajes · versión ${APP_VERSION}`;

// Rutas: #/  |  #/viaje/<id>/<pestaña>  |  #/registros/<tipo>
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
    $('#ver').hidden = true;
    document.querySelectorAll('#tabs a').forEach((a) => {
      a.href = `#/viaje/${id}/${a.dataset.tab}`;
      a.classList.toggle('active', a.dataset.tab === tab);
    });
    const render = TABS[tab] || renderItinerary;
    await render({ el, trip, refresh: route, sub });
  } else if (section === 'registros') {
    state.trip = null;
    $('#title').textContent = 'Registros';
    $('#backBtn').hidden = false;
    $('#backBtn').href = '#/';
    $('#tabs').hidden = true;
    $('#ver').hidden = true;
    await renderLogs({ el, refresh: route, sub: id });
  } else {
    state.trip = null;
    $('#title').textContent = 'Portal Viajes';
    $('#backBtn').hidden = true;
    $('#tabs').hidden = true;
    $('#ver').hidden = false;
    await renderTrips({ el, refresh: route });
  }
}

// Tema: automático (según el sistema), claro u oscuro
const THEMES = [['auto', 'Automático (como el sistema)'], ['light', 'Claro'], ['dark', 'Oscuro']];
const getTheme = () => { try { return localStorage.getItem('pv.theme') || 'auto'; } catch { return 'auto'; } };
function setTheme(t) {
  try { if (t === 'auto') localStorage.removeItem('pv.theme'); else localStorage.setItem('pv.theme', t); } catch { /* */ }
  if (t === 'auto') delete document.documentElement.dataset.theme; else document.documentElement.dataset.theme = t;
}

// Menú de opciones
$('#menuBtn').onclick = async () => {
  const actions = [];
  if (state.trip) actions.push({ id: 'edit', label: '✏️  Editar este viaje' }, { id: 'rates', label: '💱  Cotizaciones del viaje' });
  if (sync.configured()) actions.push({ id: 'sync', label: sync.session() ? '☁️  Sincronización' : '☁️  Activar sincronización' });
  actions.push({ id: 'claude', label: bridge.connected() ? '🤖  Conexión con Claude' : '🤖  Conectar con Claude' });
  actions.push(
    { id: 'export', label: '⬇️  Descargar respaldo (JSON)' },
    { id: 'import', label: '⬆️  Restaurar respaldo' },
    { id: 'theme', label: `🌓  Tema: ${THEMES.find(([k]) => k === getTheme())[1]}` },
    { id: 'about', label: 'ℹ️  Acerca de la app' },
  );
  const op = await actionSheet(`Opciones · v${APP_VERSION}`, actions);
  if (op === 'edit') { if (await editTrip(state.trip) === 'deleted') location.hash = '#/'; else route(); }
  if (op === 'rates') { await editRates(state.trip); route(); }
  if (op === 'export') exportBackup();
  if (op === 'import') importBackup();
  if (op === 'sync') syncMenu();
  if (op === 'claude') claudeMenu();
  if (op === 'theme') {
    const t = await actionSheet('Tema', THEMES.map(([id, label]) => ({ id, label: `${id === getTheme() ? '✓ ' : '    '}${label}` })));
    if (t) setTheme(t);
  }
  if (op === 'about') toast(sync.session()
    ? `Versión ${APP_VERSION}. Sincronizada con ${sync.session().email}.`
    : `Versión ${APP_VERSION}. Tus datos están sólo en este dispositivo: activá la sincronización o hacé respaldos.`);
};


// Sincronización
const hhmm = (iso) => iso ? new Intl.DateTimeFormat('es-UY', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }).format(new Date(iso)) : 'nunca';

async function runSync() {
  try {
    await sync.syncNow({ manual: true });
    toast('Sincronizado ✓');
  } catch (e) { toast(e.message); }
  route();
}

async function syncMenu() {
  const s = sync.session();
  if (s) {
    const n = sync.pending();
    const title = `${s.email} · última: ${hhmm(sync.lastSync())}${n ? ` · ${n} sin subir` : ''}`;
    const op = await actionSheet(title, [
      { id: 'now', label: '🔄  Sincronizar ahora' },
      { id: 'diag', label: '🩺  Diagnóstico de conexión' },
      { id: 'out', label: '🚪  Cerrar sesión en este dispositivo' },
    ]);
    if (op === 'now') return runSync();
    if (op === 'diag') {
      toast('Probando…');
      const text = await sync.diagnose();
      return form({ title: 'Diagnóstico', submitLabel: 'Cerrar', fields: [{ name: 'r', label: 'Resultado (mandale captura a Claude)', type: 'textarea', rows: 14, readonly: true, value: text, full: true }] });
    }
    if (op === 'out') {
      const msg = n
        ? `Hay ${n} cambios sin subir que se van a quedar sólo en este dispositivo. ¿Cerrar sesión igual?`
        : 'Los viajes quedan en este dispositivo, pero dejan de sincronizarse. ¿Cerrar sesión?';
      if (await confirmBox(msg)) { sync.signOut(); toast('Sesión cerrada'); }
    }
    return;
  }
  const mode = await actionSheet('Sincronización', [
    { id: 'in', label: '🔑  Entrar con mi cuenta' },
    { id: 'up', label: '✨  Crear cuenta (primera vez)' },
  ]);
  if (!mode) return;
  const res = await form({
    title: mode === 'up' ? 'Crear cuenta' : 'Entrar',
    submitLabel: mode === 'up' ? 'Crear cuenta' : 'Entrar',
    fields: [
      { name: 'email', label: 'Mail', type: 'email', required: true, full: true },
      { name: 'password', label: mode === 'up' ? 'Contraseña nueva (mínimo 6 caracteres)' : 'Contraseña', type: 'password', required: true, full: true },
    ],
  });
  if (!res) return;
  toast('Conectando…');
  try {
    if (mode === 'up') {
      await sync.signUp(res.email, res.password);
    } else {
      await sync.signIn(res.email, res.password);
    }
    toast('Sincronización activada ✓');
  } catch (e) { toast(e.message); }
  route();
}

// Conexión con Claude (buzón en un repo privado de GitHub; ver bridge.js)
const appliedText = (xs) => xs.map((a) => `${hhmm(a.at)} · ${a.note || a.file} (${a.changes} cambio${a.changes === 1 ? '' : 's'})`).join('\n');

async function claudeMenu() {
  if (!bridge.connected()) {
    const res = await form({
      title: 'Conectar con Claude',
      submitLabel: 'Conectar',
      fields: [
        { name: 'info', label: 'Claude deja cambios en un repo privado de GitHub y la app los aplica sola. La app también sube ahí una copia de tus datos para que Claude los vea. El token queda sólo en este dispositivo.', type: 'note' },
        { name: 'repo', label: 'Repo privado', value: 'juanpsn/App-viajes-datos', required: true, full: true },
        { name: 'token', label: 'Token de GitHub (fine-grained, Contents: lectura y escritura)', type: 'password', required: true, full: true },
      ],
    });
    if (!res) return;
    try {
      bridge.connect(res.repo, res.token);
      toast('Conectando…');
      const r = await bridge.check();
      toast(r.applied.length ? `Conectado ✓ · se aplicaron ${r.applied.length} cambios de Claude` : 'Conectado con Claude ✓');
    } catch (e) { toast(e.message); }
    return route();
  }
  const st = bridge.status();
  const title = `${bridge.config().repo} · última revisión: ${hhmm(st.last)}${st.error ? ' · ⚠️ ' + st.error : ''}`;
  const op = await actionSheet(title, [
    { id: 'now', label: '🔄  Revisar cambios ahora' },
    { id: 'log', label: '📋  Últimos cambios aplicados' },
    { id: 'off', label: '🔌  Desconectar este dispositivo' },
  ]);
  if (op === 'now') {
    toast('Revisando…');
    try {
      const r = await bridge.check();
      toast(r.applied.length ? `Se aplicaron ${r.applied.length} cambios de Claude ✓` : 'No hay cambios nuevos ✓');
    } catch (e) { toast(e.message); }
    return route();
  }
  if (op === 'log') {
    return form({ title: 'Cambios de Claude', submitLabel: 'Cerrar', fields: [{ name: 'r', label: 'Aplicados en este dispositivo', type: 'textarea', rows: 12, readonly: true, value: appliedText(st.applied || []) || 'Todavía ninguno.', full: true }] });
  }
  if (op === 'off' && await confirmBox('Este dispositivo deja de recibir cambios de Claude y de subirle la copia de tus datos. ¿Desconectar?')) {
    bridge.disconnect(); toast('Desconectado');
  }
}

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
      if (data?.app === 'portal-viajes' && data.kind === 'baseline') {
        const { applyBaselineFile } = await import('./budget.js');
        const { trip, lost, adjusted } = await applyBaselineFile(data, repo, state.trip);
        toast(`Línea base cargada en «${trip.name}»${adjusted.length ? ` (${adjusted.join('; ')})` : ''}${lost.length ? `. Sin ubicar (van a Generales): ${lost.join(', ')}` : ''}`, { label: 'Ver', onClick: () => { try { localStorage.setItem('pv.expView', 'presupuesto'); } catch { /* */ } location.hash = `#/viaje/${trip.id}/gastos`; } });
        route();
        return;
      }
      if (data?.app === 'portal-viajes' && data.kind === 'durations') {
        const { applyDurationsFile, undoChanges } = await import('./views/route.js');
        const { trip, notes, skipped, undo } = await applyDurationsFile(data, state.trip);
        toast(`${notes.length ? notes.join(' · ') : 'Las fechas ya coincidían'}. Vuelta bloqueada el ${trip.endDate.split('-').reverse().slice(0, 2).join('/')}.${skipped.length ? ` Sin tocar: ${skipped.join(', ')}.` : ''}`,
          { label: 'Deshacer', onClick: async () => { await undoChanges(undo); route(); } });
        location.hash = `#/viaje/${trip.id}/destinos`;
        route();
        return;
      }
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
sync.startSync((ev) => {
  if (ev === 'changed' && !document.getElementById('sheet').open) route();
  if (ev === 'expired') toast('La sesión de sincronización venció: volvé a entrar desde ⋯');
});
bindDocs(() => { if (!document.getElementById('sheet').open) route(); });
bridge.startBridge((ev, x) => {
  if (ev === 'checked') { prefetchDocs(); return; }
  if (ev === 'applied') {
    toast(x.length === 1 ? `Claude: ${x[0].note || 'cambio aplicado'} ✓` : `Se aplicaron ${x.length} cambios de Claude ✓`);
    if (!document.getElementById('sheet').open) route();
  }
});
route(true).then(() => { if (!persistent) toast('Modo vista previa: los datos se borran al cerrar la página.'); });
