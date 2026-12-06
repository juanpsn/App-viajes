// Sincronización con Supabase (sin librerías: Auth y REST con fetch).
//
// Cómo funciona:
// - Cada cambio local (guardar o borrar) queda anotado en una "bandeja de salida".
// - Al sincronizar se suben esos cambios y se bajan los que llegaron al servidor
//   desde la última vez (según server_at).
// - Si dos dispositivos editan lo mismo, gana la edición más reciente (updatedAt).
// - Todo sigue funcionando sin conexión: los cambios se suben cuando vuelve.
import { db, STORES } from './db.js';
import { SYNC } from './config.js';

const LS = { session: 'pv-sync-session', outbox: 'pv-sync-outbox', cursor: 'pv-sync-cursor', last: 'pv-sync-last' };
const read = (k, d = null) => { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch { return d; } };
const write = (k, v) => { try { if (v == null) localStorage.removeItem(k); else localStorage.setItem(k, JSON.stringify(v)); } catch { /* sin almacenamiento */ } };
const ts = (s) => Date.parse(s || 0) || 0;
const base = () => SYNC.url.replace(/\/+$/, '');

export const configured = () => !!(SYNC.url && SYNC.key);
export const session = () => read(LS.session);
export const lastSync = () => read(LS.last);
export const pending = () => Object.keys(read(LS.outbox, {})).length;
export let lastError = null;

// ---------- Bandeja de salida ----------
let stamp = 0;
const tick = () => (stamp = Math.max(Date.now(), stamp + 1));

export function markDirty(store, id) {
  if (!configured() || !id) return;
  const o = read(LS.outbox, {});
  o[`${store}/${id}`] = { t: tick() };
  write(LS.outbox, o);
  schedule();
}

export function markDeleted(store, id) {
  if (!configured() || !id) return;
  const o = read(LS.outbox, {});
  o[`${store}/${id}`] = { t: tick(), d: new Date().toISOString() };
  write(LS.outbox, o);
  schedule();
}

async function markAllDirty() {
  const o = read(LS.outbox, {});
  for (const s of STORES) for (const r of await db.all(s)) if (!o[`${s}/${r.id}`]) o[`${s}/${r.id}`] = { t: tick() };
  write(LS.outbox, o);
}

const splitKey = (k) => { const i = k.indexOf('/'); return [k.slice(0, i), k.slice(i + 1)]; };

// ---------- Autenticación ----------
const AUTH_MSGS = [
  [/invalid login credentials/i, 'Mail o contraseña incorrectos.'],
  [/email not confirmed/i, 'Falta confirmar el mail: revisá tu correo y tocá el enlace.'],
  [/already registered|already exists/i, 'Ya hay una cuenta con ese mail: usá «Entrar».'],
  [/password.*(at least|short|6)/i, 'La contraseña tiene que tener al menos 6 caracteres.'],
  [/signups? not allowed|signup.*disabled/i, 'No se permiten cuentas nuevas en esta app.'],
  [/rate limit|too many/i, 'Demasiados intentos. Esperá un rato y probá de nuevo.'],
  [/invalid.*email|email.*invalid/i, 'El mail no es válido.'],
];

async function auth(path, body) {
  let r;
  try {
    r = await fetch(`${base()}/auth/v1/${path}`, {
      method: 'POST',
      headers: { apikey: SYNC.key, 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
  } catch { throw Object.assign(new Error('Sin conexión con el servidor.'), { network: true }); }
  const j = await r.json().catch(() => ({}));
  if (!r.ok) {
    const raw = j.msg || j.error_description || j.message || j.error || `Error ${r.status}`;
    const msg = AUTH_MSGS.find(([re]) => re.test(raw))?.[1] || raw;
    throw Object.assign(new Error(msg), { status: r.status });
  }
  return j;
}

function keep(j) {
  const s = {
    access: j.access_token,
    refresh: j.refresh_token,
    exp: Date.now() + (j.expires_in || 3600) * 1000,
    user: j.user?.id,
    email: j.user?.email,
  };
  write(LS.session, s);
  return s;
}

async function startFresh() {
  write(LS.cursor, null);
  await markAllDirty();
  return syncNow({ manual: true });
}

export async function signIn(email, password) {
  keep(await auth('token?grant_type=password', { email, password }));
  return startFresh();
}

/** Devuelve 'ok' si quedó logueado, o 'confirm' si hay que confirmar el mail primero. */
export async function signUp(email, password) {
  const j = await auth('signup', { email, password });
  if (!j.access_token) return 'confirm';
  keep(j);
  await startFresh();
  return 'ok';
}

export function signOut() {
  write(LS.session, null);
  write(LS.cursor, null);
  write(LS.last, null);
}

async function token(force = false) {
  let s = session();
  if (!s) throw new Error('No iniciaste sesión.');
  if (force || Date.now() > s.exp - 60_000) {
    try {
      const j = await auth('token?grant_type=refresh_token', { refresh_token: s.refresh });
      s = keep({ ...j, user: j.user || { id: s.user, email: s.email } });
    } catch (e) {
      if (e.status >= 400 && e.status < 500) { signOut(); notify?.('expired'); throw new Error('La sesión venció: volvé a entrar.'); }
      throw e;
    }
  }
  return s;
}

// ---------- Datos ----------
async function rest(path, opts = {}, retry = true) {
  const s = await token();
  let r;
  try {
    r = await fetch(`${base()}/rest/v1/${path}`, {
      ...opts,
      headers: { apikey: SYNC.key, Authorization: `Bearer ${s.access}`, 'Content-Type': 'application/json', ...opts.headers },
    });
  } catch { throw Object.assign(new Error('Sin conexión con el servidor.'), { network: true }); }
  if (r.status === 401 && retry) { await token(true); return rest(path, opts, false); }
  if (!r.ok) {
    const j = await r.json().catch(() => ({}));
    throw new Error(j.message || `Error del servidor (${r.status})`);
  }
  return r.status === 204 || r.headers.get('content-length') === '0' ? null : r.json().catch(() => null);
}

async function push() {
  const snap = read(LS.outbox, {});
  const keys = Object.keys(snap);
  if (!keys.length) return 0;
  const { user } = session();
  const rows = [];
  for (const k of keys) {
    const [store, id] = splitKey(k);
    if (!STORES.includes(store)) continue;
    const rec = snap[k].d ? null : await db.get(store, id);
    if (rec) rows.push({ user_id: user, store, id, data: rec, deleted: false, updated_at: rec.updatedAt || new Date().toISOString() });
    else rows.push({ user_id: user, store, id, data: null, deleted: true, updated_at: snap[k].d || new Date().toISOString() });
  }
  for (let i = 0; i < rows.length; i += 200) {
    await rest('records?on_conflict=user_id,store,id', {
      method: 'POST',
      headers: { Prefer: 'resolution=merge-duplicates,return=minimal' },
      body: JSON.stringify(rows.slice(i, i + 200)),
    });
  }
  // Sacar de la bandeja sólo lo que no se volvió a tocar mientras subíamos.
  const now = read(LS.outbox, {});
  for (const k of keys) if (now[k]?.t === snap[k].t) delete now[k];
  write(LS.outbox, now);
  return rows.length;
}

async function pull() {
  const cursor = read(LS.cursor);
  // Un margen de un minuto evita perder cambios que llegaron casi al mismo tiempo.
  let since = cursor ? new Date(ts(cursor) - 60_000).toISOString() : null;
  let maxAt = cursor, changed = 0;
  const outbox = read(LS.outbox, {});
  const resolved = []; // pendientes que el servidor ya tiene en una versión más nueva
  for (;;) {
    const q = 'records?select=store,id,data,deleted,updated_at,server_at&order=server_at.asc,id.asc&limit=1000'
      + (since ? `&server_at=gt.${encodeURIComponent(since)}` : '');
    const rows = (await rest(q)) || [];
    for (const r of rows) {
      if (ts(r.server_at) > ts(maxAt)) maxAt = r.server_at;
      if (!STORES.includes(r.store)) continue;
      const key = `${r.store}/${r.id}`;
      const cur = await db.get(r.store, r.id);
      const remoteAt = r.deleted ? ts(r.updated_at) : ts(r.data?.updatedAt || r.updated_at);
      const pend = outbox[key];
      if (pend) {
        const localAt = pend.d ? ts(pend.d) : ts(cur?.updatedAt);
        if (localAt >= remoteAt) continue; // lo local es más nuevo: se sube en la próxima vuelta
        resolved.push([key, pend.t]);
      }
      if (r.deleted) {
        if (cur && ts(cur.updatedAt) <= remoteAt) { await db.delete(r.store, r.id); changed++; }
      } else if (r.data && (!cur || remoteAt > ts(cur.updatedAt))) {
        await db.put(r.store, r.data);
        changed++;
      }
    }
    if (rows.length < 1000) break;
    since = rows.at(-1).server_at;
  }
  if (resolved.length) {
    const now = read(LS.outbox, {});
    for (const [k, t] of resolved) if (now[k]?.t === t) delete now[k];
    write(LS.outbox, now);
  }
  write(LS.cursor, maxAt);
  return changed;
}

// ---------- Orquestación ----------
let running = null, again = false, timer, notify;

export function syncNow({ manual = false } = {}) {
  if (!configured() || !session()) return Promise.resolve(0);
  if (!navigator.onLine) {
    if (manual) return Promise.reject(new Error('Sin conexión: se sincroniza cuando vuelva.'));
    return Promise.resolve(0);
  }
  if (running) { again = true; return running; }
  running = (async () => {
    try {
      await push();
      const changed = await pull();
      if (pending()) await push();
      write(LS.last, new Date().toISOString());
      lastError = null;
      if (changed) notify?.('changed');
      return changed;
    } catch (e) {
      lastError = e.message;
      throw e;
    } finally {
      running = null;
      if (again) { again = false; schedule(500); }
    }
  })();
  return running;
}

function schedule(ms = 2500) {
  if (!session()) return;
  clearTimeout(timer);
  timer = setTimeout(() => syncNow().catch(() => {}), ms);
}

/** Arranca la sincronización automática. onEvent('changed' | 'expired'). */
export function startSync(onEvent) {
  notify = onEvent;
  if (!configured()) return;
  schedule(300);
  addEventListener('online', () => schedule(300));
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') schedule(300); });
  setInterval(() => { if (document.visibilityState === 'visible') schedule(0); }, 5 * 60 * 1000);
}
