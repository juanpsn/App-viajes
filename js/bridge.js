// Conexión con Claude: un repo PRIVADO de GitHub hace de buzón entre la app y Claude.
//
// - inbox/*.json   → cambios que deja Claude (mismo formato que un respaldo, con
//                    "deleted" para borrar y "note" para describirlos). La app los
//                    aplica al abrirse y los mueve a aplicados/.
// - respaldo.json  → copia de los datos que sube la app cuando algo cambió, para que
//                    Claude vea el estado real (ids incluidos) antes de proponer cambios.
//
// El token de GitHub se guarda sólo en este dispositivo. Conviene que sea un token
// "fine-grained" con permiso Contents (lectura y escritura) únicamente sobre ese repo.
import { repo } from './repo.js';

const LS = { cfg: 'pv-claude-cfg', status: 'pv-claude-status', hash: 'pv-claude-snaphash' };
const read = (k, d = null) => { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch { return d; } };
const write = (k, v) => { try { if (v == null) localStorage.removeItem(k); else localStorage.setItem(k, JSON.stringify(v)); } catch { /* */ } };

export const config = () => read(LS.cfg);
export const status = () => read(LS.status, { applied: [] });
export const connected = () => !!config()?.token;

export function connect(repoName, token) {
  const r = String(repoName || '').trim().replace(/^https?:\/\/github\.com\//, '').replace(/\.git$/, '').replace(/\/$/, '');
  if (!/^[\w.-]+\/[\w.-]+$/.test(r)) throw new Error('El repo tiene que ser usuario/nombre, p. ej. juanpsn/App-viajes-datos');
  write(LS.cfg, { repo: r, token: String(token || '').trim() });
  write(LS.hash, null);
}
export function disconnect() { write(LS.cfg, null); write(LS.status, null); write(LS.hash, null); }

// ---------- GitHub (API de contenidos) ----------
const API = () => { try { return localStorage.getItem('pv.claude.api') || 'https://api.github.com'; } catch { return 'https://api.github.com'; } };

async function gh(path, { method = 'GET', body, raw = false } = {}) {
  const c = config();
  const res = await fetch(`${API()}/repos/${c.repo}/${path}`, {
    method,
    cache: 'no-store',
    headers: {
      Authorization: `Bearer ${c.token}`,
      Accept: raw ? 'application/vnd.github.raw+json' : 'application/vnd.github+json',
      'X-GitHub-Api-Version': '2022-11-28',
      ...(body ? { 'Content-Type': 'application/json' } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  if (res.status === 404 && method === 'GET') return null;
  if (!res.ok) {
    const msg = { 401: 'GitHub no aceptó el token (¿venció o está mal copiado?).', 403: 'El token no tiene permiso sobre ese repo (Contents: lectura y escritura).', 404: 'No encuentro el repo: revisá el nombre y que el token tenga acceso.' }[res.status];
    throw new Error(msg || `GitHub respondió ${res.status}`);
  }
  if (res.status === 204) return null;
  return raw ? res.text() : res.json();
}

const enc = (path) => path.split('/').map(encodeURIComponent).join('/');

// Archivos binarios (documentos): bajar como Blob y subir desde un File/Blob
export async function getBlob(path) {
  const c = config();
  const res = await fetch(`${API()}/repos/${c.repo}/contents/${enc(path)}`, {
    cache: 'no-store',
    headers: { Authorization: `Bearer ${c.token}`, Accept: 'application/vnd.github.raw', 'X-GitHub-Api-Version': '2022-11-28' },
  });
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`GitHub respondió ${res.status} al bajar el documento`);
  return res.blob();
}
export async function putBlob(path, blob, message) {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return retry(() => gh(`contents/${enc(path)}`, { method: 'PUT', body: { message, content: btoa(s) } }));
}

function b64(text) {
  const bytes = new TextEncoder().encode(text);
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}

async function putFile(path, text, message, sha) {
  return gh(`contents/${enc(path)}`, { method: 'PUT', body: { message, content: b64(text), ...(sha ? { sha } : {}) } });
}

async function sha1(text) {
  const d = await crypto.subtle.digest('SHA-1', new TextEncoder().encode(text));
  return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

// ---------- Bandeja de cambios ----------
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

// GitHub rechaza (409) una escritura que llega pegada a otra en el mismo repo, o si el sha
// quedó viejo: se reintenta con el sha actual del archivo.
async function retry(fn, tries = 4) {
  for (let i = 0; ; i++) {
    try { return await fn(); } catch (e) {
      if (i >= tries - 1 || !/40[39]|422/.test(e.message)) throw e;
      await wait(800 * (i + 1));
    }
  }
}
const shaOf = async (path) => (await gh(`contents/${enc(path)}`))?.sha;

async function applyInbox() {
  const list = (await gh('contents/inbox')) || [];
  const files = (Array.isArray(list) ? list : []).filter((f) => f.type === 'file' && f.name.endsWith('.json')).sort((a, b) => a.name.localeCompare(b.name));
  const applied = [], errors = [];
  for (const f of files) {
    try {
      const text = await gh(`contents/${enc(f.path)}`, { raw: true });
      if (text === null) continue; // ya lo movió otro dispositivo
      let data;
      try { data = JSON.parse(text); } catch { throw new Error(`${f.name} no es un JSON válido`); }
      const n = await repo.importAll(data); // aplicar dos veces el mismo archivo no cambia nada
      const at = new Date().toISOString();
      // Primero se saca de la bandeja (así no se vuelve a aplicar) y después se guarda en aplicados/
      await retry(async () => {
        const sha = await shaOf(f.path);
        if (sha) await gh(`contents/${enc(f.path)}`, { method: 'DELETE', body: { message: `Aplicado ${f.name}`, sha } });
      });
      await retry(async () => putFile(`aplicados/${f.name}`, JSON.stringify({ ...data, appliedAt: at }, null, 1), `Aplicado ${f.name}`, await shaOf(`aplicados/${f.name}`)))
        .catch(() => { /* la copia en aplicados/ es sólo un registro */ });
      applied.push({ file: f.name, note: data.note || '', changes: n, at });
    } catch (e) {
      errors.push(`${f.name}: ${e.message}`);
    }
  }
  if (errors.length && !applied.length) throw new Error(errors.join(' · '));
  return applied;
}

// ---------- Copia de los datos para Claude ----------
async function uploadSnapshot() {
  const data = await repo.exportAll();
  const { exportedAt, ...rest } = data;
  const hash = await sha1(JSON.stringify(rest));
  if (read(LS.hash) === hash) return false;
  const cur = await gh('contents/respaldo.json');
  await putFile('respaldo.json', JSON.stringify(data, null, 1), `Respaldo ${exportedAt}`, cur?.sha);
  write(LS.hash, hash);
  return true;
}

// ---------- Ciclo ----------
let running = null;
export function check() {
  if (!connected()) return Promise.resolve({ applied: [] });
  if (running) return running;
  running = (async () => {
    const st = status();
    try {
      const applied = await applyInbox();
      await uploadSnapshot();
      st.applied = [...applied.reverse(), ...(st.applied || [])].slice(0, 15);
      st.last = new Date().toISOString();
      st.error = null;
      write(LS.status, st);
      return { applied };
    } catch (e) {
      st.error = e.message; st.lastError = new Date().toISOString();
      write(LS.status, st);
      throw e;
    }
  })().finally(() => { running = null; });
  return running;
}

let notify = () => {};
let timer = null;
function schedule(ms = 1500) {
  clearTimeout(timer);
  timer = setTimeout(() => {
    if (!navigator.onLine || !connected()) return;
    check().then((r) => { if (r.applied.length) notify('applied', r.applied); notify('checked'); }).catch((e) => notify('error', e));
  }, ms);
}

export function startBridge(onEvent) {
  notify = onEvent || notify;
  schedule(2000);
  addEventListener('online', () => schedule(1000));
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') schedule(1000); });
  setInterval(() => { if (document.visibilityState === 'visible') schedule(0); }, 5 * 60 * 1000);
}
