// Pestaña Gastos → Presupuesto: estimados, línea base, previsto y real.
import { repo } from '../repo.js';
import { form, toast, confirmBox } from '../ui.js';
import { esc, fmtMoney, fmtDate, toDay, CURRENCIES } from '../utils.js';
import { tripCur, editRates } from '../money.js';
import { BUDGET_CATS, DEST_EST, GENERAL_EST, computeBudget, snapshot, countryCurrency, lodgingLines, lodgingNights } from '../budget.js';

const per = { noche: 'por noche', día: 'por día', total: 'en total' };

// ---- Formularios de estimado ----
export async function editDestEstimate(trip, d, country) {
  const e = d.est || {};
  const n = d.startDate && d.endDate ? Math.max(0, Math.round((new Date(d.endDate) - new Date(d.startDate)) / 864e5)) : 0;
  const res = await form({
    title: `Estimado · ${d.name}${n ? ` (${n} ${n === 1 ? 'noche' : 'noches'})` : ''}`,
    fields: [
      { name: 'currency', label: 'Moneda', type: 'select', options: CURRENCIES, value: e.currency || countryCurrency(country) || tripCur(trip), full: true },
      ...DEST_EST.map(([k, label, unit]) => ({ name: k, type: 'number', step: 'any', value: e[k], placeholder: '0',
        label: k === 'alojamiento' && lodgingLines(d).length ? `Alojamiento · por noche (las ${Math.max(0, n - lodgingNights(d))} noches sin alojamiento estimado)` : `${label} · ${per[unit]}` })),
    ],
  });
  if (!res) return null;
  return repo.save('destinations', { ...d, est: { ...e, ...res } });
}

// Un alojamiento estimado dentro del destino (puede haber varios: uno por tramo de noches)
export async function editLodgingLine(trip, d, country, idx = -1) {
  const e = d.est || {};
  const lines = [...(e.lodging || [])];
  const l = lines[idx] || {};
  const n = d.startDate && d.endDate ? Math.max(0, Math.round((new Date(d.endDate) - new Date(d.startDate)) / 864e5)) : 0;
  const free = Math.max(0, n - lodgingNights(d) + (Number(l.nights) || 0));
  const res = await form({
    title: idx >= 0 ? 'Editar alojamiento estimado' : `Alojamiento estimado en ${d.name}`,
    onDelete: idx >= 0 ? true : undefined,
    fields: [
      { name: 'name', label: 'Nombre', value: l.name, full: true, placeholder: 'Ej: Cactus Stay, hostel en el centro…' },
      { name: 'nights', label: 'Noches', type: 'number', step: '1', value: l.nights ?? (free || ''), required: true },
      { name: 'price', label: `Precio por noche (${e.currency || countryCurrency(country) || tripCur(trip)})`, type: 'number', step: 'any', value: l.price },
    ],
  });
  if (!res) return null;
  if (res.__delete) lines.splice(idx, 1);
  else if (idx >= 0) lines[idx] = res; else lines.push(res);
  return repo.save('destinations', { ...d, est: { currency: e.currency || countryCurrency(country) || tripCur(trip), ...e, lodging: lines } });
}

export async function editLegEstimate(trip, key, label) {
  const cur = trip.legEst?.[key] || {};
  const res = await form({
    title: `Estimado · ${label}`,
    fields: [
      { name: 'amount', label: 'Costo estimado', type: 'number', step: 'any', value: cur.amount, placeholder: '0' },
      { name: 'currency', label: 'Moneda', type: 'select', options: CURRENCIES, value: cur.currency || tripCur(trip) },
      { name: 'note', label: 'Nota', value: cur.note, full: true, placeholder: 'Ej: bus nocturno, ~3 h · o vuelo low cost' },
    ],
  });
  if (!res) return null;
  const legEst = { ...(trip.legEst || {}), [key]: res };
  if (!(res.amount > 0) && !res.note) delete legEst[key];
  return repo.saveTrip({ ...trip, legEst });
}

export async function editGeneralEstimate(trip) {
  const g = trip.estGeneral || {};
  const res = await form({
    title: 'Estimado · Generales',
    fields: [
      { name: 'currency', label: 'Moneda', type: 'select', options: CURRENCIES, value: g.currency || tripCur(trip), full: true },
      ...GENERAL_EST.map(([k, label]) => ({ name: k, label, type: 'number', step: 'any', value: g[k], placeholder: '0' })),
    ],
  });
  if (!res) return null;
  return repo.saveTrip({ ...trip, estGeneral: res });
}

// ---- Vista ----
export async function renderBudget({ el, trip, refresh, segHtml, bindSeg, inTripCurrency, disp }) {
  // Todo se calcula en la moneda del viaje y se muestra en la elegida (disp)
  const k = disp?.k || 1;
  const cur = disp?.code || tripCur(trip);
  const [dests, countries, bookings, activities, expenses] = await Promise.all(
    ['destinations', 'countries', 'bookings', 'itinerary', 'expenses'].map((s) => repo.list(s, trip.id)));
  const b = computeBudget({ trip, dests, bookings, activities, expenses, inTripCurrency });
  const base = trip.baseline;
  const m = (v) => fmtMoney(v * k, cur);
  const num = new Intl.NumberFormat('es-UY', { maximumFractionDigits: 0 });
  const short = (v) => num.format(Math.round(v * k));
  const diff = (now, was, f = short) => {
    if (was === undefined || was === null) return '';
    const d = now - was;
    if (Math.abs(d) < 0.5) return '';
    return `<span class="d ${d > 0 ? 'up' : 'down'}">${d > 0 ? '+' : '−'}${f(Math.abs(d))}</span>`;
  };

  const realPct = b.total.prev ? Math.min(100, (b.total.real / b.total.prev) * 100) : 0;
  let html = segHtml + `<section class="card bud-sum">
    <div class="bud-top">
      <div><span>Previsto</span><strong>${m(b.total.prev)}</strong>${base ? diff(b.total.prev, base.total, m) : ''}</div>
      <div><span>Línea base</span><strong class="muted-strong">${base ? m(base.total) : '—'}</strong>${base ? `<em>${base.source ? `${esc(base.source)} · ` : ''}${fmtDate(toDay(new Date(base.at)))}</em>` : ''}</div>
    </div>
    <div class="bud-real"><div class="bar"><i style="width:${realPct}%" class="${b.total.real > b.total.prev + 0.5 ? 'over' : ''}"></i></div>
      <span class="small muted">Real hasta ahora: <b>${m(b.total.real)}</b> (${Math.round(realPct)}% de lo previsto)</span></div>
    ${trip.budget ? `<p class="small ${b.total.prev > trip.budget ? 'warn-text' : 'muted'}">Presupuesto ${m(trip.budget)} · ${b.total.prev > trip.budget ? `te pasás por ${m(b.total.prev - trip.budget)}` : `margen ${m(trip.budget - b.total.prev)}`}</p>` : ''}
    ${b.unestimated ? `<p class="small muted">Faltan estimar ${b.unestimated} ${b.unestimated === 1 ? 'tramo o destino' : 'tramos o destinos'} (abajo, marcados con ＋)</p>` : ''}
    ${b.missing.length ? `<div class="alert">Falta la cotización de ${b.missing.join(', ')}: esos montos no se suman. <button class="link" data-rates>Cargar</button></div>` : ''}
    <div class="bud-actions"><button class="btn small-btn ${base ? '' : 'primary'}" data-baseline>${base ? '📌 Actualizar línea base' : '📌 Fijar línea base'}</button></div>
  </section>`;

  // Por categoría
  html += `<div class="section-head"><h3>Por categoría</h3></div>
  <div class="card bud-table">
    <div class="bt-row bt-head"><span>En ${cur}</span><span>Base</span><span>Previsto</span><span>Real</span></div>
    ${BUDGET_CATS.map(([k, ic, label]) => (b.prev[k] || b.real[k] || base?.cats?.[k] ? `<div class="bt-row">
      <span class="bt-cat">${ic} ${label}</span>
      <span class="muted">${base ? short(base.cats?.[k] || 0) : '—'}</span>
      <span><b>${short(b.prev[k])}</b>${base ? diff(b.prev[k], base.cats?.[k] || 0) : ''}</span>
      <span class="${b.real[k] > b.prev[k] + 0.5 ? 'warn-text' : 'muted'}">${short(b.real[k])}</span></div>` : '')).join('')}
    <div class="bt-row bt-total"><span>Total</span><span class="muted">${base ? short(base.total) : '—'}</span><span><b>${short(b.total.prev)}</b></span><span>${short(b.total.real)}</span></div>
  </div>
  <p class="small muted pad">Previsto: lo que estimaste, salvo que ya esté reservado (pasajes, noches cubiertas) o que lo real lo supere; ahí cuenta lo real.</p>`;

  // Por tramo del recorrido
  const countryOf = (id) => countries.find((c) => c.id === dests.find((d) => d.id === id)?.countryId);
  const destOfItem = (it) => dests.find((d) => d.id === it.ref);
  const lodgingHtml = (it) => {
    const d = destOfItem(it); if (!d) return '';
    const lines = d.est?.lodging || [];
    const ecur = d.est?.currency || tripCur(trip);
    const rest = Math.max(0, (it.nights || 0) - lodgingNights(d));
    return `<div class="bd-lodging"><span class="bd-title">🛏️ Alojamientos estimados</span>
      ${lines.map((l, i) => `<button class="bd-line" data-lodging="${d.id}" data-idx="${i}"><span>${esc(l.name || 'Alojamiento')}</span>
        <span class="muted">${l.nights} × ${fmtMoney(Number(l.price) || 0, ecur)}</span><b>${fmtMoney((Number(l.nights) || 0) * (Number(l.price) || 0), ecur)}</b></button>`).join('')}
      ${lines.length && rest ? `<span class="small muted">${rest} ${rest === 1 ? 'noche' : 'noches'} sin alojamiento estimado${Number(d.est?.alojamiento) > 0 ? ` · ${fmtMoney(d.est.alojamiento, ecur)}/noche` : ''}</span>` : ''}
      ${lines.length && lodgingNights(d) > (it.nights || 0) ? `<span class="small warn-text">Suman ${lodgingNights(d)} noches y el destino tiene ${it.nights}</span>` : ''}
      <button class="link small" data-lodging="${d.id}" data-idx="-1">＋ ${lines.length ? 'Otro alojamiento' : 'Separar en varios alojamientos'}</button>
    </div>`;
  };
  const row = (it) => {
    const icon = it.kind === 'leg' ? '✈️' : it.kind === 'general' ? '🧾' : '📍';
    const sub = it.kind === 'dest'
      ? `${it.nights ? `${it.nights} ${it.nights === 1 ? 'noche' : 'noches'}` : 'Sin fechas'}${it.prevTotal && it.nights ? ` · ${cur} ${short(it.prevTotal / Math.max(1, it.nights))}/día` : ''}`
      : it.kind === 'leg' ? (it.booked.traslados ? 'Pasaje reservado' : esc(trip.legEst?.[it.ref]?.note || ''))
      : 'Seguro, visas, eSIM…';
    const bItem = base?.items?.[it.key];
    const empty = !it.estSet && !it.realTotal;
    const num = empty
      ? `<em>＋ Estimar</em>${bItem !== undefined ? `<span>base ${short(bItem)}</span>` : ''}`
      : `<b>${cur} ${short(it.prevTotal)}</b>${bItem !== undefined ? diff(it.prevTotal, bItem, (v) => `${cur} ${short(v)}`) : ''}${it.realTotal ? `<span>real ${short(it.realTotal)}</span>` : ''}`;
    const head = `<button class="bud-item ${it.kind} ${empty ? 'empty' : ''}" data-item="${it.key}" ${it.kind !== 'leg' ? 'aria-expanded="false"' : ''}>
      <span class="bi-ic">${icon}</span>
      <span class="bi-main"><b>${esc(it.label)}</b><span>${sub}</span></span>
      <span class="bi-num">${num}</span>${it.kind !== 'leg' ? '<span class="bi-chev">⌄</span>' : ''}
    </button>`;
    if (it.kind === 'leg') return head;
    // Detalle por categoría de ese lugar
    const bc = base?.itemCats?.[it.key] || {};
    const rows = BUDGET_CATS.filter(([k]) => k !== 'traslados' || it.prev[k] || it.real[k] || bc[k])
      .filter(([k]) => it.kind === 'dest' ? k !== 'traslados' : true)
      .map(([k, ic, label]) => `<div class="bt-row">
        <span class="bt-cat">${ic} ${label}</span>
        <span class="muted">${base?.itemCats ? short(bc[k] || 0) : '—'}</span>
        <span><b>${short(it.prev[k])}</b>${base?.itemCats ? diff(it.prev[k], bc[k] || 0) : ''}</span>
        <span class="${it.real[k] > it.prev[k] + 0.5 ? 'warn-text' : 'muted'}">${short(it.real[k])}</span></div>`).join('');
    return `<div class="bud-group" data-group="${it.key}">${head}
      <div class="bud-detail" hidden>
        <div class="bt-row bt-head"><span>En ${cur}</span><span>Base</span><span>Previsto</span><span>Real</span></div>
        ${rows}
        ${it.kind === 'dest' ? lodgingHtml(it) : ''}
        <div class="bd-actions"><button class="btn small-btn" data-edit="${it.key}">✎ ${it.estSet ? 'Editar estimado' : 'Estimar costos'}</button></div>
      </div></div>`;
  };
  html += `<div class="section-head mt"><h3>Por tramo</h3></div><div class="bud-list">${b.items.map(row).join('')}</div>`;
  el.innerHTML = html;
  bindSeg();

  el.querySelector('[data-rates]')?.addEventListener('click', async () => { await editRates(trip, b.missing); refresh(); });
  el.querySelector('[data-baseline]').onclick = async () => {
    if (base && !(await confirmBox(`Reemplazar la línea base del ${fmtDate(toDay(new Date(base.at)))} (${m(base.total)}) por el previsto actual (${m(b.total.prev)})?`))) return;
    await repo.saveTrip({ ...trip, baseline: snapshot(b) });
    toast(base ? 'Línea base actualizada' : 'Línea base fijada: desde ahora vas a ver las diferencias');
    refresh();
  };
  const openEdit = async (key) => {
    const it = b.items.find((x) => x.key === key);
    if (it.kind === 'dest') await editDestEstimate(trip, dests.find((d) => d.id === it.ref), countryOf(it.ref));
    else if (it.kind === 'leg') await editLegEstimate(trip, it.ref, it.label);
    else await editGeneralEstimate(trip);
    try { sessionStorage.setItem('pv.budOpen', key); } catch { /* */ }
    refresh();
  };
  el.querySelectorAll('[data-item]').forEach((btn) => {
    btn.onclick = () => {
      const key = btn.dataset.item;
      const det = btn.parentElement.querySelector('.bud-detail');
      if (!det) return openEdit(key);
      det.hidden = !det.hidden;
      btn.setAttribute('aria-expanded', String(!det.hidden));
      btn.classList.toggle('open', !det.hidden);
    };
  });
  el.querySelectorAll('[data-edit]').forEach((btn) => { btn.onclick = () => openEdit(btn.dataset.edit); });
  el.querySelectorAll('[data-lodging]').forEach((btn) => {
    btn.onclick = async () => {
      const d = dests.find((x) => x.id === btn.dataset.lodging);
      await editLodgingLine(trip, d, countryOf(d.id), +btn.dataset.idx);
      try { sessionStorage.setItem('pv.budOpen', `dest:${d.id}`); } catch { /* */ }
      refresh();
    };
  });
  // Volver a abrir el destino que se estaba editando
  try {
    const k = sessionStorage.getItem('pv.budOpen');
    if (k) { sessionStorage.removeItem('pv.budOpen'); el.querySelector(`[data-group="${CSS.escape(k)}"] [data-item]`)?.click(); }
  } catch { /* */ }
}
