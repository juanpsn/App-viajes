// Sincronización con Firebase (sin librerías: Auth y Firestore por REST con fetch).
//
// Cómo funciona:
// - Cada cambio local (guardar o borrar) queda anotado en una "bandeja de salida".
// - Al sincronizar se suben esos cambios y se bajan los que llegaron al servidor
//   desde la última vez (según serverAt, la hora del servidor).
// - Si dos dispositivos editan lo mismo, gana la edición más reciente (updatedAt).
// - Todo sigue funcionando sin conexión: los cambios se suben cuando vuelve.
import { db, STORES } from './db.js';
import { SYNC } from './config.js';

const LS = { session: 'pv-sync-session', outbox: 'pv-sync-outbox', cursor: 'pv-sync-cursor', last: 'pv-sync-last' };
const read = (k, d = null) => { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch { return d; } };
const write = (k, v) => { try { if (v == null) localStorage.removeItem(k); else localStorage.setItem(k, JSON.stringify(v)); } catch { /* sin almacenamiento */ } };
const ts = (s) => Date.parse(s || 0) || 0;

export const configured = () => !!(SYNC.apiKey && SYNC.projectId);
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

// ---------- Autenticación (Firebase Auth por REST) ----------
const H = () => ({
  auth: SYNC.hosts?.auth || 'https://identitytoolkit.googleapis.com',
  token: SYNC.hosts?.token || 'https://securetoken.googleapis.com',
  store: SYNC.hosts?.firestore || 'https://firestore.googleapis.com',
});

const AUTH_MSGS = {
  INVALID_LOGIN_CREDENTIALS: 'Mail o contraseña incorrectos.',
  INVALID_PASSWORD: 'Mail o contraseña incorrectos.',
  EMAIL_NOT_FOUND: 'No hay una cuenta con ese mail: usá «Crear cuenta».',
  EMAIL_EXISTS: 'Ya hay una cuenta con ese mail: usá «Entrar».',
  WEAK_PASSWORD: 'La contraseña tiene que tener al menos 6 caracteres.',
  INVALID_EMAIL: 'El mail no es válido.',
  MISSING_PASSWORD: 'Falta la contraseña.',
  TOO_MANY_ATTEMPTS_TRY_LATER: 'Demasiados intentos. Esperá un rato y probá de nuevo.',
  OPERATION_NOT_ALLOWED: 'El acceso con mail y contraseña no está activado en Firebase.',
  ADMIN_ONLY_OPERATION: 'No se permiten cuentas nuevas en esta app.',
  USER_DISABLED: 'Esta cuenta está deshabilitada.',
  API_KEY_INVALID: 'La configuración de Firebase no es válida (apiKey).',
};

async function call(url, body, headers = {}) {
  let r;
  try {
    r = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body) });
  } catch { throw Object.assign(new Error('Sin conexión con el servidor.'), { network: true }); }
  const j = await r.json().catch(() => ({}));
  if (!r.ok) {
    const raw = (Array.isArray(j) ? j[0]?.error : j.error)?.message || `Error ${r.status}`;
    const code = String(raw).split(/[ :]/)[0];
    throw Object.assign(new Error(AUTH_MSGS[code] || raw), { status: r.status, code });
  }
  return j;
}

const authCall = (op, body) => call(`${H().auth}/v1/accounts:${op}?key=${SYNC.apiKey}`, { ...body, returnSecureToken: true });

function keep({ idToken, refreshToken, expiresIn, localId, email }) {
  const s = { access: idToken, refresh: refreshToken, exp: Date.now() + (Number(expiresIn) || 3600) * 1000, user: localId, email };
  write(LS.session, s);
  return s;
}

async function startFresh() {
  write(LS.cursor, null);
  await markAllDirty();
  return syncNow({ manual: true });
}

export async function signIn(email, password) {
  keep(await authCall('signInWithPassword', { email, password }));
  return startFresh();
}

/** Crea la cuenta y queda logueado. Devuelve 'ok'. */
export async function signUp(email, password) {
  keep(await authCall('signUp', { email, password }));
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
      const j = await call(`${H().token}/v1/token?key=${SYNC.apiKey}`, { grant_type: 'refresh_token', refresh_token: s.refresh });
      s = keep({ idToken: j.id_token, refreshToken: j.refresh_token, expiresIn: j.expires_in, localId: j.user_id || s.user, email: s.email });
    } catch (e) {
      if (e.status >= 400 && e.status < 500) { signOut(); notify?.('expired'); throw new Error('La sesión venció: volvé a entrar.'); }
      throw e;
    }
  }
  return s;
}

// ---------- Datos (Firestore por REST) ----------
// Cada registro es un documento en users/{uid}/records/{store}__{id}
// con: store, id, data (JSON como texto), deleted, updatedAt y serverAt (hora del servidor).
const dbPath = () => `projects/${SYNC.projectId}/databases/(default)/documents`;
const docId = (store, id) => `${store}__${String(id).replace(/\//g, '_')}`;

async function fs(path, body, retry = true) {
  const s = await token();
  try {
    return await call(`${H().store}/v1/${path}`, body, { Authorization: `Bearer ${s.access}` });
  } catch (e) {
    if (e.status === 401 && retry) { await token(true); return fs(path, body, false); }
    if (e.status === 403) {
      if (/has not been used|is disabled|SERVICE_DISABLED/i.test(e.message)) throw new Error('Firestore no está activado en el proyecto (o se está activando: probá en unos minutos).');
      throw Object.assign(new Error(`Firestore rechazó el acceso: revisá las reglas de seguridad. (${e.message.slice(0, 120)})`), { denied: true });
    }
    if (e.status === 404 && /database/i.test(e.message)) throw new Error('Falta crear la base de datos Firestore en el proyecto.');
    throw e;
  }
}

async function push() {
  const snap = read(LS.outbox, {});
  const keys = Object.keys(snap);
  if (!keys.length) return 0;
  const { user } = session();
  const writes = [], wkeys = [];
  for (const k of keys) {
    const [store, id] = splitKey(k);
    if (!STORES.includes(store)) continue;
    const rec = snap[k].d ? null : await db.get(store, id);
    const fields = {
      store: { stringValue: store },
      id: { stringValue: id },
      deleted: { booleanValue: !rec },
      data: rec ? { stringValue: JSON.stringify(rec) } : { nullValue: null },
      updatedAt: { timestampValue: rec?.updatedAt || snap[k].d || new Date().toISOString() },
    };
    writes.push({
      update: { name: `${dbPath()}/users/${user}/records/${docId(store, id)}`, fields },
      updateTransforms: [{ fieldPath: 'serverAt', setToServerValue: 'REQUEST_TIME' }],
    });
    wkeys.push(k);
  }
  // commit aplica las reglas de seguridad y es atómico: si una escritura se rechaza
  // (porque el servidor ya tiene una versión más nueva), falla el lote entero.
  // En ese caso se reintenta de a una; las rechazadas quedan pendientes y la
  // bajada (pull) las resuelve trayendo la versión del servidor.
  const done = new Set();
  const commit = (ws) => fs(`${dbPath()}:commit`, { writes: ws });
  for (let i = 0; i < writes.length; i += 400) {
    const chunk = writes.slice(i, i + 400);
    try {
      await commit(chunk);
      chunk.forEach((_, j) => done.add(wkeys[i + j]));
    } catch (e) {
      if (!e.denied) throw e;
      for (let j = 0; j < chunk.length; j++) {
        try { await commit([chunk[j]]); done.add(wkeys[i + j]); } catch (e2) { if (!e2.denied) throw e2; }
      }
    }
  }
  // Sacar de la bandeja sólo lo subido que no se volvió a tocar mientras tanto.
  const now = read(LS.outbox, {});
  for (const k of done) if (now[k]?.t === snap[k].t) delete now[k];
  write(LS.outbox, now);
  return done.size;
}

const val = (f) => f && (f.stringValue ?? f.timestampValue ?? f.booleanValue ?? null);

async function pull() {
  const { user } = session();
  const cursor = read(LS.cursor);
  // Un minuto de margen evita perder cambios que llegaron casi al mismo tiempo.
  const since = cursor ? new Date(ts(cursor) - 60_000).toISOString() : null;
  let maxAt = cursor, changed = 0, after = null;
  const outbox = read(LS.outbox, {});
  const resolved = []; // pendientes que el servidor ya tiene en una versión más nueva
  for (;;) {
    const q = {
      from: [{ collectionId: 'records' }],
      orderBy: [{ field: { fieldPath: 'serverAt' }, direction: 'ASCENDING' }, { field: { fieldPath: '__name__' }, direction: 'ASCENDING' }],
      limit: 500,
    };
    if (since) q.where = { fieldFilter: { field: { fieldPath: 'serverAt' }, op: 'GREATER_THAN', value: { timestampValue: since } } };
    if (after) q.startAt = { values: [{ timestampValue: after.at }, { referenceValue: after.name }], before: false };
    const res = await fs(`${dbPath()}/users/${user}:runQuery`, { structuredQuery: q });
    const docs = (res || []).map((x) => x.document).filter(Boolean);
    for (const d of docs) {
      const f = d.fields || {};
      const r = { store: val(f.store), id: val(f.id), deleted: !!val(f.deleted), updatedAt: val(f.updatedAt), serverAt: val(f.serverAt) };
      if (ts(r.serverAt) > ts(maxAt)) maxAt = r.serverAt;
      if (!STORES.includes(r.store)) continue;
      let data = null;
      if (!r.deleted) { try { data = JSON.parse(val(f.data)); } catch { continue; } }
      const key = `${r.store}/${r.id}`;
      const cur = await db.get(r.store, r.id);
      const remoteAt = ts(data?.updatedAt || r.updatedAt);
      const pend = outbox[key];
      if (pend) {
        const localAt = pend.d ? ts(pend.d) : ts(cur?.updatedAt);
        if (localAt >= remoteAt) continue; // lo local es más nuevo: se sube en la próxima vuelta
        resolved.push([key, pend.t]);
      }
      if (r.deleted) {
        if (cur && ts(cur.updatedAt) <= remoteAt) { await db.delete(r.store, r.id); changed++; }
      } else if (!cur || remoteAt > ts(cur.updatedAt)) {
        await db.put(r.store, data);
        changed++;
      }
    }
    if (docs.length < 500) break;
    const last = docs.at(-1);
    after = { at: val(last.fields.serverAt), name: last.name };
  }
  if (resolved.length) {
    const now = read(LS.outbox, {});
    for (const [k, t] of resolved) if (now[k]?.t === t) delete now[k];
    write(LS.outbox, now);
  }
  write(LS.cursor, maxAt);
  return changed;
}

// ---------- Diagnóstico ----------
/** Prueba cada paso por separado y devuelve un texto con los resultados. */
export async function diagnose() {
  const out = [];
  const line = (k, v) => out.push(`${k}: ${v}`);
  line('Versión sync', 'firebase-rest');
  line('Proyecto', SYNC.projectId || '(vacío)');
  let s = session();
  if (!s) { line('Sesión', 'no iniciada'); return out.join('\n'); }
  line('Cuenta', `${s.email} · uid ${s.user}`);
  try { s = await token(true); line('Token', 'renovado OK'); } catch (e) { line('Token', `ERROR ${e.message}`); return out.join('\n'); }
  try {
    const b64 = s.access.split('.')[1].replace(/-/g, '+').replace(/_/g, '/');
    const p = JSON.parse(atob(b64 + '='.repeat((4 - (b64.length % 4)) % 4)));
    line('Token aud', p.aud);
    line('Token uid', `${p.user_id || p.sub}${(p.user_id || p.sub) === s.user ? ' (coincide)' : ' (NO COINCIDE)'}`);
    line('Proveedor', p.firebase?.sign_in_provider);
  } catch (e) { line('Token', `no se pudo leer (${e.message})`); }
  const probe = async (name, url, method, body) => {
    try {
      const r = await fetch(url, { method, headers: { Authorization: `Bearer ${s.access}`, 'Content-Type': 'application/json' }, body: body && JSON.stringify(body) });
      const j = await r.json().catch(() => ({}));
      const e = (Array.isArray(j) ? j[0]?.error : j.error);
      line(name, `${r.status}${e ? ` ${e.status || ''} ${e.message || ''}` : ' OK'}`.slice(0, 200));
    } catch (e) { line(name, `sin conexión (${e.message})`); }
  };
  const docs = `${H().store}/v1/${dbPath()}`;
  const me = `${docs}/users/${s.user}`;
  await probe('Leer 1 doc', `${me}/records/diag__x`, 'GET');
  await probe('Consulta', `${me}:runQuery`, 'POST', { structuredQuery: { from: [{ collectionId: 'records' }], limit: 1 } });
  await probe('Consulta ordenada', `${me}:runQuery`, 'POST', { structuredQuery: { from: [{ collectionId: 'records' }], orderBy: [{ field: { fieldPath: 'serverAt' }, direction: 'ASCENDING' }], limit: 1 } });
  await probe('Escribir 1 doc', `${me}/records/diag__x`, 'PATCH', { fields: { store: { stringValue: 'diag' }, id: { stringValue: 'x' }, deleted: { booleanValue: true }, updatedAt: { timestampValue: new Date().toISOString() } } });
  await probe('Escribir en lote', `${docs}:commit`, 'POST', { writes: [{ update: { name: `${dbPath()}/users/${s.user}/records/diag__x`, fields: { store: { stringValue: 'diag' }, id: { stringValue: 'x' }, deleted: { booleanValue: true }, updatedAt: { timestampValue: new Date().toISOString() } } }, updateTransforms: [{ fieldPath: 'serverAt', setToServerValue: 'REQUEST_TIME' }] }] });
  await probe('Borrar prueba', `${me}/records/diag__x`, 'DELETE');
  line('Pendientes', pending());
  line('Último error', lastError || '—');
  return out.join('\n');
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
