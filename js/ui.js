// Utilidades de interfaz: hoja inferior con formularios, confirmaciones, avisos.
import { esc, today } from './utils.js';

const sheet = () => document.getElementById('sheet');

export function toast(msg, action) {
  const el = document.getElementById('toast');
  el.innerHTML = `<span>${esc(msg)}</span>` + (action ? `<button>${esc(action.label)}</button>` : '');
  el.hidden = false;
  if (action) el.querySelector('button').onclick = () => { el.hidden = true; action.onClick(); };
  clearTimeout(el._t);
  if (!action) el._t = setTimeout(() => { el.hidden = true; }, 2600);
}

/**
 * Abre un formulario en una hoja inferior.
 * fields: [{ name, label, type, options, value, required, step, placeholder, full }]
 * Devuelve una promesa con los valores, o null si se cancela.
 * Si se pasa onDelete, muestra botón Eliminar y resuelve con { __delete: true }.
 */
export function form({ title, fields, submitLabel = 'Guardar', onDelete }) {
  const dlg = sheet();
  const body = document.getElementById('sheetBody');
  const input = (f) => {
    const v = f.value ?? '';
    const req = f.required ? 'required' : '';
    const id = `f_${f.name}`;
    if (f.type === 'note') return `<p class="field full small muted">${esc(f.label)}</p>`;
    if (f.type === 'payments') {
      const rows = (Array.isArray(v) ? v : []).map(payRow).join('');
      return `<div class="field full pay-list" data-pay="${f.name}"><span>${esc(f.label)}</span>
        <div class="pay-rows">${rows}</div>
        <button type="button" class="link small pay-add">＋ Agregar pago</button></div>`;
    }
    let ctrl;
    if (f.type === 'select') {
      ctrl = `<select id="${id}" name="${f.name}" ${req}>${f.options.map((o) => {
        const [val, lab] = Array.isArray(o) ? o : [o, o];
        return `<option value="${esc(val)}" ${String(val) === String(v) ? 'selected' : ''}>${esc(lab)}</option>`;
      }).join('')}</select>`;
    } else if (f.type === 'textarea') {
      ctrl = `<textarea id="${id}" name="${f.name}" rows="${f.rows || 3}" ${f.readonly ? "readonly" : ""} placeholder="${esc(f.placeholder || '')}">${esc(v)}</textarea>`;
    } else {
      ctrl = `<input id="${id}" name="${f.name}" type="${f.type || 'text'}" value="${esc(v)}" ${req}
        ${f.step ? `step="${f.step}"` : ''} ${f.type === 'number' ? 'inputmode="decimal"' : ''} placeholder="${esc(f.placeholder || '')}">`;
    }
    return `<label class="field ${f.full ? 'full' : ''}" for="${id}"><span>${esc(f.label)}</span>${ctrl}</label>`;
  };

  const payRow = (p = {}) => `<div class="pay-row"><input type="date" value="${esc(p.date || '')}" aria-label="Fecha del pago">
    <input type="number" step="0.01" inputmode="decimal" value="${esc(p.amount ?? '')}" placeholder="Monto" aria-label="Monto del pago">
    <button type="button" class="icon-btn pay-del" aria-label="Quitar pago">✕</button></div>`;
  body.innerHTML = `
    <form method="dialog" class="sheet-form">
      <div class="sheet-head"><h2>${esc(title)}</h2><button type="button" class="icon-btn" data-close aria-label="Cerrar">✕</button></div>
      <div class="grid">${fields.map(input).join('')}</div>
      <div class="sheet-actions">
        ${onDelete ? '<button type="button" class="btn danger" data-del>Eliminar</button>' : ''}
        <button type="submit" class="btn primary">${esc(submitLabel)}</button>
      </div>
    </form>`;

  return new Promise((resolve) => {
    const f = body.querySelector('form');
    let done = false;
    const finish = (val) => { if (done) return; done = true; dlg.close(); resolve(val); };
    body.querySelector('[data-close]').onclick = () => finish(null);
    // Lista de pagos: agregar / quitar filas
    body.querySelectorAll('.pay-list').forEach((pl) => {
      const rows = pl.querySelector('.pay-rows');
      const bindDel = () => rows.querySelectorAll('.pay-del').forEach((b) => { b.onclick = () => b.parentElement.remove(); });
      pl.querySelector('.pay-add').onclick = () => {
        rows.insertAdjacentHTML('beforeend', payRow({ date: today() }));
        bindDel(); rows.lastElementChild.querySelector('input[type=number]').focus();
      };
      bindDel();
    });
    const del = body.querySelector('[data-del]');
    if (del) del.onclick = async () => { if (await confirmBox('¿Eliminar este elemento?')) finish({ __delete: true }); };
    f.onsubmit = (e) => {
      e.preventDefault();
      const out = {};
      for (const fld of fields) {
        if (fld.type === 'note') continue;
        if (fld.type === 'payments') {
          // Pagos con fecha; "paid" queda como la suma (lo que usa el resto de la app)
          const list = [...body.querySelectorAll(`[data-pay="${fld.name}"] .pay-row`)].map((r) => {
            const [d, a] = r.querySelectorAll('input');
            return { date: d.value, amount: a.value.trim() === '' ? null : Number(a.value.replace(',', '.')) };
          }).filter((p) => p.amount > 0);
          out[fld.name] = list;
          out.paid = list.length ? Math.round(list.reduce((x, p) => x + p.amount, 0) * 100) / 100 : null;
          continue;
        }
        let val = f.elements[fld.name].value.trim();
        if (fld.type === 'number') val = val === '' ? null : Number(val.replace(',', '.'));
        out[fld.name] = val;
      }
      finish(out);
    };
    dlg.onclose = () => { if (!dlg.open) finish(null); };
    dlg.showModal();
    setTimeout(() => f.querySelector('input,select,textarea')?.focus(), 50);
  });
}

/** Lista de acciones en hoja inferior. actions: [{ id, label }]. Devuelve id o null. */
export function actionSheet(title, actions) {
  const dlg = sheet();
  const body = document.getElementById('sheetBody');
  body.innerHTML = `<div class="sheet-head"><h2>${esc(title)}</h2><button type="button" class="icon-btn" data-close aria-label="Cerrar">✕</button></div>
    <div class="action-list">${actions.map((a) => `<button class="action" data-id="${esc(a.id)}">${esc(a.label)}</button>`).join('')}</div>`;
  return new Promise((resolve) => {
    let done = false;
    const finish = (v) => { if (done) return; done = true; dlg.close(); resolve(v); };
    body.querySelector('[data-close]').onclick = () => finish(null);
    body.querySelectorAll('[data-id]').forEach((b) => { b.onclick = () => finish(b.dataset.id); });
    dlg.onclose = () => { if (!dlg.open) finish(null); };
    dlg.showModal();
  });
}

export function confirmBox(msg) {
  // Diálogo propio (no window.confirm) para que se vea bien en modo app instalada.
  return new Promise((resolve) => {
    const d = document.createElement('dialog');
    d.className = 'confirm';
    d.innerHTML = `<p>${esc(msg)}</p><div class="sheet-actions">
      <button class="btn" data-no>Cancelar</button><button class="btn danger" data-yes>Sí</button></div>`;
    document.body.append(d);
    const end = (v) => { d.close(); d.remove(); resolve(v); };
    d.querySelector('[data-no]').onclick = () => end(false);
    d.querySelector('[data-yes]').onclick = () => end(true);
    d.addEventListener('cancel', () => end(false));
    d.showModal();
  });
}

export function emptyState(icon, text, btnLabel) {
  return `<div class="empty"><div class="empty-icon">${icon}</div><p>${esc(text)}</p>
    ${btnLabel ? `<button class="btn primary" data-add>${esc(btnLabel)}</button>` : ''}</div>`;
}

export const fab = (label = 'Agregar') => `<button class="fab" data-add aria-label="${esc(label)}">＋</button>`;
