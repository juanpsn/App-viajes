import { repo } from '../repo.js';
import { form, emptyState, fab, toast } from '../ui.js';
import { esc } from '../utils.js';

export const CHECK_CATEGORIES = [
  ['pendientes', '📝 Pendientes antes de salir'], ['documentos', '🛂 Documentos'], ['ropa', '👕 Ropa'],
  ['higiene', '🧴 Higiene y salud'], ['electronica', '🔌 Electrónica'], ['equipo', '🤿 Equipo'], ['otros', '📦 Otros'],
];

// Lista base que se puede cargar con un toque y después ajustar.
const TEMPLATE = {
  pendientes: ['Check-in online del vuelo', 'Avisar al banco del viaje', 'Contratar seguro de viaje', 'Descargar mapas offline', 'Hacer respaldo de la app'],
  documentos: ['Pasaporte / cédula', 'Seguro de viaje (copia)', 'Tarjetas', 'Algo de efectivo', 'Licencia de conducir', 'Certificaciones (buceo, etc.)'],
  ropa: ['Remeras', 'Pantalones / shorts', 'Ropa interior', 'Medias', 'Abrigo liviano', 'Traje de baño', 'Calzado cómodo', 'Ojotas'],
  higiene: ['Cepillo y pasta de dientes', 'Protector solar', 'Repelente', 'Botiquín básico', 'Medicación personal'],
  electronica: ['Celular y cargador', 'Adaptador de enchufe', 'Batería externa', 'Auriculares'],
  equipo: ['Mochila de día', 'Botella reutilizable', 'Lentes de sol'],
};

const catLabel = (id) => (CHECK_CATEGORIES.find((c) => c[0] === id) || CHECK_CATEGORIES.at(-1))[1];

async function editCheck(trip, item = {}, defaultCat) {
  const res = await form({
    title: item.id ? 'Editar ítem' : 'Nuevo ítem',
    onDelete: item.id ? true : undefined,
    fields: [
      { name: 'text', label: 'Ítem', value: item.text, required: true, full: true },
      { name: 'category', label: 'Categoría', type: 'select', options: CHECK_CATEGORIES, value: item.category || defaultCat || 'ropa' },
      { name: 'qty', label: 'Cantidad', type: 'number', step: '1', value: item.qty },
    ],
  });
  if (!res) return;
  if (res.__delete) return repo.remove('checklist', item.id);
  await repo.save('checklist', { done: false, ...item, ...res, tripId: trip.id });
}

async function loadTemplate(trip, existing) {
  const have = new Set(existing.map((i) => i.text.toLowerCase()));
  let n = 0;
  for (const [category, texts] of Object.entries(TEMPLATE)) {
    for (const text of texts) {
      if (!have.has(text.toLowerCase())) { await repo.save('checklist', { tripId: trip.id, text, category, done: false }); n++; }
    }
  }
  toast(n ? `Se agregaron ${n} ítems` : 'La lista ya tiene todo lo de la plantilla');
}

export async function renderChecklist({ el, trip, refresh }) {
  const list = await repo.list('checklist', trip.id);
  if (!list.length) {
    el.innerHTML = emptyState('🧳', 'Armá tu lista de equipaje y pendientes. Podés empezar con una plantilla.', 'Agregar ítem')
      + '<div class="center"><button class="btn" data-template>Usar plantilla sugerida</button></div>';
  } else {
    const done = list.filter((i) => i.done).length;
    const pct = Math.round((done / list.length) * 100);
    const groups = CHECK_CATEGORIES.map(([id]) => [id, list.filter((i) => (i.category || 'otros') === id)
      .sort((a, b) => (a.done - b.done) || a.text.localeCompare(b.text))]).filter(([, items]) => items.length);
    el.innerHTML = `<section class="card summary">
        <div class="stats"><div><span class="muted small">Listo</span><strong>${done} / ${list.length}</strong></div>
        <div class="right"><button class="btn small-btn" data-template>+ Plantilla</button>
        ${done ? '<button class="btn small-btn" data-reset>Desmarcar todo</button>' : ''}</div></div>
        <div class="bar"><i style="width:${pct}%" class="${pct === 100 ? 'ok' : ''}"></i></div>
      </section>
      ${groups.map(([id, items]) => `<section class="day"><div class="day-head"><h3>${catLabel(id)}</h3>
        <span class="small muted">${items.filter((i) => i.done).length}/${items.length}</span>
        <button class="icon-btn add-day" data-add-cat="${id}" aria-label="Agregar">＋</button></div>
        ${items.map((i) => `<div class="row ${i.done ? 'done' : ''}">
          <input type="checkbox" class="check" data-toggle="${i.id}" ${i.done ? 'checked' : ''} aria-label="Listo">
          <button class="row-main as-btn" data-id="${i.id}"><span>${esc(i.text)}${i.qty > 1 ? ` <span class="muted">×${i.qty}</span>` : ''}</span></button>
        </div>`).join('')}</section>`).join('')}
      ${fab('Agregar ítem')}`;
  }

  el.querySelectorAll('[data-add]').forEach((b) => { b.onclick = async () => { await editCheck(trip); refresh(); }; });
  el.querySelectorAll('[data-add-cat]').forEach((b) => { b.onclick = async () => { await editCheck(trip, {}, b.dataset.addCat); refresh(); }; });
  el.querySelectorAll('[data-template]').forEach((b) => { b.onclick = async () => { await loadTemplate(trip, list); refresh(); }; });
  el.querySelector('[data-reset]')?.addEventListener('click', async () => {
    for (const i of list.filter((x) => x.done)) await repo.save('checklist', { ...i, done: false });
    refresh();
  });
  el.querySelectorAll('[data-id]').forEach((b) => {
    b.onclick = async () => { await editCheck(trip, list.find((x) => x.id === b.dataset.id)); refresh(); };
  });
  el.querySelectorAll('[data-toggle]').forEach((c) => {
    c.onchange = async () => {
      const it = list.find((x) => x.id === c.dataset.toggle);
      await repo.save('checklist', { ...it, done: c.checked });
      refresh();
    };
  });
}
