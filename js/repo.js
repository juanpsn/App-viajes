// Repositorio: operaciones de negocio sobre los datos.
// Cada registro lleva id, createdAt y updatedAt para poder sincronizar a futuro.
import { db, STORES } from './db.js';
import { uid, nowIso } from './utils.js';
import { markDirty, markDeleted } from './sync.js';

export const SCHEMA_VERSION = 1;

async function save(store, obj) {
  const t = nowIso();
  const rec = { ...obj, id: obj.id || uid(), createdAt: obj.createdAt || t, updatedAt: t };
  await db.put(store, rec);
  markDirty(store, rec.id);
  return rec;
}

async function remove(store, id) {
  await db.delete(store, id);
  markDeleted(store, id);
}

export const repo = {
  // Viajes
  trips: () => db.all('trips'),
  trip: (id) => db.get('trips', id),
  saveTrip: (t) => save('trips', t),
  async deleteTrip(id) {
    for (const s of STORES.filter((s) => s !== 'trips')) {
      const rows = await db.byTrip(s, id);
      for (const r of rows) await remove(s, r.id);
    }
    await remove('trips', id);
  },

  // Entidades de un viaje: itinerary | expenses | bookings | checklist
  all: (store) => db.all(store), // de todos los viajes
  list: (store, tripId) => db.byTrip(store, tripId),
  get: (store, id) => db.get(store, id),
  save: (store, obj) => save(store, obj),
  remove: (store, id) => remove(store, id),

  // Respaldo completo en JSON
  async exportAll() {
    const data = { app: 'portal-viajes', schema: SCHEMA_VERSION, exportedAt: nowIso() };
    for (const s of STORES) data[s] = await db.all(s);
    return data;
  },
  async importAll(data, { replace = false } = {}) {
    if (data?.app !== 'portal-viajes') throw new Error('El archivo no es un respaldo de Portal Viajes');
    if (replace) for (const s of STORES) for (const r of await db.all(s)) await remove(s, r.id);
    let n = 0;
    // Registros que la nueva versión del respaldo elimina (p. ej. actividades que se separaron)
    for (const [s, ids] of Object.entries(data.deleted || {})) {
      if (!STORES.includes(s)) continue;
      for (const id of ids) if (await db.get(s, id)) { await remove(s, id); n++; }
    }
    for (const s of STORES) {
      for (const r of data[s] || []) {
        const cur = await db.get(s, r.id);
        if (!cur || (r.updatedAt || '') >= (cur.updatedAt || '')) { await db.put(s, r); markDirty(s, r.id); n++; }
      }
    }
    return n;
  },
};
