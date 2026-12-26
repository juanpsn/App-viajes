// Documentos de reservas y actividades (pasajes, vouchers, comprobantes).
//
// Los archivos viven en el repo privado del buzón (docs/<tripId>/…) y se leen con el
// mismo token. Cada registro guarda docs: [{ name, path, type, pages? }]:
//   path   archivo original (PDF o imagen)
//   pages  imágenes de cada página de un PDF (las genera Claude al subirlo), para verlo
//          igual en cualquier teléfono, también sin conexión.
// Lo que se abre una vez queda guardado en este dispositivo (Cache Storage) y se
// descargan de antemano los documentos de los viajes, así están disponibles sin señal.
import * as bridge from './bridge.js';
import { repo } from './repo.js';
import { esc } from './utils.js';
import { toast } from './ui.js';

const CACHE = 'pv-docs-v1';
const key = (path) => new Request(`/__pv-docs/${encodeURIComponent(path)}`);
const isImg = (d) => /^image\//.test(d.type || '') || /\.(png|jpe?g|webp|gif)$/i.test(d.path);
const isPdf = (d) => d.type === 'application/pdf' || /\.pdf$/i.test(d.path);

async function cached(path) {
  try { const c = await caches.open(CACHE); const r = await c.match(key(path)); return r ? r.blob() : null; } catch { return null; }
}
async function saveCache(path, blob) {
  try { const c = await caches.open(CACHE); await c.put(key(path), new Response(blob, { headers: { 'Content-Type': blob.type || 'application/octet-stream' } })); } catch { /* sin Cache Storage */ }
}
async function getBlob(path, type) {
  const hit = await cached(path);
  if (hit) return hit;
  if (!bridge.connected()) throw new Error('Para ver documentos, conectá la app con Claude (menú → Conectar con Claude).');
  if (!navigator.onLine) throw new Error('Este documento todavía no se descargó en este dispositivo y no hay conexión.');
  let blob = await bridge.getBlob(path);
  if (!blob) throw new Error('No encuentro el archivo en el repo.');
  if (type && blob.type !== type) blob = new Blob([blob], { type });
  await saveCache(path, blob);
  return blob;
}

// ---------- Tarjetas ----------
export function docsHtml(o, store) {
  const list = Array.isArray(o.docs) ? o.docs : [];
  const chips = list.map((d, i) => `<button type="button" class="doc-chip" data-doc="${store}:${o.id}:${i}">${isPdf(d) ? '📄' : '🖼️'} ${esc(d.name || d.path.split('/').pop())}</button>`).join('');
  // Adjuntar desde el teléfono: en reservas (en actividades sólo se muestran los que haya)
  const add = bridge.connected() && store === 'bookings' ? `<button type="button" class="doc-chip add" data-doc-add="${store}:${o.id}" aria-label="Adjuntar documento">＋ Adjuntar</button>` : '';
  return chips || add ? `<div class="doc-row">${chips}${add}</div>` : '';
}

// Un solo listener para toda la app (fase de captura: que el toque no abra el editor de la tarjeta)
export function bindDocs(onChange) {
  document.addEventListener('click', async (e) => {
    const open = e.target.closest('[data-doc]');
    const add = e.target.closest('[data-doc-add]');
    if (!open && !add) return;
    e.preventDefault(); e.stopPropagation();
    const [store, id, i] = (open || add).dataset[open ? 'doc' : 'docAdd'].split(':');
    const rec = await repo.get(store, id);
    if (!rec) return;
    if (open) viewer(rec.docs[+i]);
    else if (await attach(store, rec)) onChange?.();
  }, true);
}

// ---------- Visor ----------
let urls = [];
function closeViewer() {
  document.querySelector('.doc-viewer')?.remove();
  urls.forEach((u) => URL.revokeObjectURL(u)); urls = [];
}

async function viewer(doc) {
  closeViewer();
  const name = doc.name || doc.path.split('/').pop();
  const box = document.createElement('div');
  box.className = 'doc-viewer';
  box.innerHTML = `<header><button class="icon-btn" data-x aria-label="Cerrar">✕</button><strong>${esc(name)}</strong>
    <button class="btn small-btn" data-share hidden>Compartir</button></header><div class="dv-body"><p class="muted pad">Cargando…</p></div>`;
  document.body.append(box);
  box.querySelector('[data-x]').onclick = closeViewer;
  history.pushState({ doc: 1 }, '');
  const body = box.querySelector('.dv-body');
  try {
    const type = isPdf(doc) ? 'application/pdf' : doc.type;
    const pages = doc.pages?.length ? await Promise.all(doc.pages.map((p) => getBlob(p, 'image/png'))) : null;
    const orig = pages ? null : await getBlob(doc.path, type);
    const url = (b) => { const u = URL.createObjectURL(b); urls.push(u); return u; };
    if (pages) body.innerHTML = pages.map((b, n) => `<img src="${url(b)}" alt="${esc(name)} · página ${n + 1}">`).join('');
    else if (isImg(doc)) body.innerHTML = `<img src="${url(orig)}" alt="${esc(name)}">`;
    else body.innerHTML = `<iframe src="${url(orig)}" title="${esc(name)}"></iframe>
      <p class="small muted pad">Si no se ve, usá <a href="${url(orig)}" download="${esc(name)}" target="_blank" rel="noopener">abrir el archivo</a>.</p>`;
    // Compartir / guardar el archivo original (en el teléfono abre la hoja de compartir)
    const share = box.querySelector('[data-share]');
    share.hidden = false;
    share.onclick = async () => {
      try {
        const blob = orig || await getBlob(doc.path, isPdf(doc) ? 'application/pdf' : doc.type);
        const file = new File([blob], doc.path.split('/').pop(), { type: blob.type });
        if (navigator.canShare?.({ files: [file] })) await navigator.share({ files: [file], title: name });
        else { const a = document.createElement('a'); a.href = url(blob); a.download = file.name; a.click(); }
      } catch (err) { if (err.name !== 'AbortError') toast(err.message); }
    };
  } catch (err) {
    body.innerHTML = `<p class="pad">${esc(err.message)}</p>`;
  }
}
addEventListener('popstate', () => { if (document.querySelector('.doc-viewer')) closeViewer(); });

// ---------- Adjuntar desde el teléfono ----------
function pickFile() {
  return new Promise((resolve) => {
    const inp = document.createElement('input');
    inp.type = 'file'; inp.accept = 'application/pdf,image/*';
    inp.onchange = () => resolve(inp.files[0] || null);
    inp.click();
  });
}
async function attach(store, rec) {
  const file = await pickFile();
  if (!file) return false;
  if (file.size > 20 * 1024 * 1024) { toast('El archivo es muy grande (máximo 20 MB).'); return false; }
  toast('Subiendo documento…');
  try {
    const clean = file.name.normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^\w.\- ]+/g, '_');
    const path = `docs/${rec.tripId}/${Date.now().toString(36)}_${clean}`;
    await bridge.putBlob(path, file, `Documento: ${clean}`);
    await saveCache(path, file);
    const docs = [...(rec.docs || []), { name: file.name.replace(/\.[^.]+$/, ''), path, type: file.type }];
    await repo.save(store, { ...rec, docs });
    toast('Documento adjuntado ✓');
    return true;
  } catch (err) { toast(err.message); return false; }
}

// ---------- Descarga previa (para tenerlos sin conexión) ----------
export async function prefetchDocs() {
  if (!bridge.connected() || !navigator.onLine) return;
  const trips = await repo.trips();
  for (const t of [...trips, { id: '' }]) { // '' = actividades fuera de un viaje
    for (const s of ['bookings', 'itinerary']) {
      for (const r of await repo.list(s, t.id)) {
        for (const d of r.docs || []) {
          for (const p of d.pages?.length ? d.pages : [d.path]) {
            if (!(await cached(p))) { try { await getBlob(p, d.pages?.length ? 'image/png' : undefined); } catch { /* reintenta la próxima vez */ } }
          }
        }
      }
    }
  }
}
