// Capa de almacenamiento local (IndexedDB).
// Todo pasa por acá: si más adelante agregamos un backend y sincronización,
// sólo cambia este archivo (y repo.js), no las pantallas.

const DB_NAME = 'portal-viajes';
const DB_VERSION = 2; // v2: países y destinos

// Una "tabla" por entidad. Todas menos trips tienen índice por viaje.
export const STORES = ['trips', 'countries', 'destinations', 'itinerary', 'expenses', 'bookings', 'checklist'];

let dbPromise;

function open() {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    setTimeout(() => reject(new Error('IndexedDB sin respuesta')), 3000);
    req.onupgradeneeded = () => {
      const db = req.result;
      for (const name of STORES) {
        if (!db.objectStoreNames.contains(name)) {
          const store = db.createObjectStore(name, { keyPath: 'id' });
          if (name !== 'trips') store.createIndex('tripId', 'tripId');
          store.createIndex('updatedAt', 'updatedAt');
        }
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  return dbPromise;
}

function tx(store, mode, fn) {
  return open().then((db) => new Promise((resolve, reject) => {
    const t = db.transaction(store, mode);
    const result = fn(t.objectStore(store));
    t.oncomplete = () => resolve(result instanceof IDBRequest ? result.result : result);
    t.onerror = () => reject(t.error);
  }));
}

const idb = {
  get: (store, id) => tx(store, 'readonly', (s) => s.get(id)),
  all: (store) => tx(store, 'readonly', (s) => s.getAll()),
  byTrip: (store, tripId) => tx(store, 'readonly', (s) => s.index('tripId').getAll(tripId)),
  put: (store, obj) => tx(store, 'readwrite', (s) => { s.put(obj); return obj; }),
  delete: (store, id) => tx(store, 'readwrite', (s) => s.delete(id)),
  clear: (store) => tx(store, 'readwrite', (s) => s.clear()),
};

// Respaldo en memoria si el navegador bloquea IndexedDB (p. ej. vistas previas
// en marcos aislados). Los datos se pierden al cerrar la página.
const mem = Object.fromEntries(STORES.map((s) => [s, new Map()]));
const clone = (o) => (o ? structuredClone(o) : o);
const memDb = {
  get: async (s, id) => clone(mem[s].get(id)),
  all: async (s) => [...mem[s].values()].map(clone),
  byTrip: async (s, tripId) => [...mem[s].values()].filter((r) => r.tripId === tripId).map(clone),
  put: async (s, obj) => { mem[s].set(obj.id, clone(obj)); return obj; },
  delete: async (s, id) => { mem[s].delete(id); },
  clear: async (s) => { mem[s].clear(); },
};

export let persistent = true;
let backend;
async function pick() {
  if (!backend) {
    backend = (async () => {
      try { if (!globalThis.indexedDB) throw new Error(); await open(); return idb; }
      catch { persistent = false; return memDb; }
    })();
  }
  return backend;
}

export const db = Object.fromEntries(Object.keys(idb).map((k) => [k, async (...a) => (await pick())[k](...a)]));
