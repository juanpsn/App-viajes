// Pestaña Gastos → Presupuesto: estimados, línea base, previsto y real.
import { repo } from '../repo.js';
import { form, toast, confirmBox } from '../ui.js';
import { esc, fmtMoney, fmtDate, toDay, CURRENCIES } from '../utils.js';
import { tripCur, editRates } from '../money.js';
import { BUDGET_CATS, DEST_EST, GENERAL_EST, computeBudget, snapshot, countryCurrency } from '../budget.js';

const per = { noche: 'por noche', día: 'por día', total: 'en total' };

// ---- Formularios de estimado ----
export async function editDestEstimate(trip, d, country) {
  const e = d.est || {};
  const n = d.startDate && d.endDate ? Math.max(0, Math.round((new Date(d.endDate) - new Date(d.startDate)) / 864e5)) : 0;
  const res = await form({
    title: `Estimado · ${d.name}${n ? ` (${n} ${n === 1 ? 'noche' : 'noches'})` : ''}`,
    fields: [
      { name: 'currency', label: 'Moneda', type: 'select', options: CURRENCIES, value: e.currency || countryCurrency(country) || tripCur(trip), full: true },
      ...DEST_EST.map(([k, label, unit]) => ({ name: k, label: `${label} · ${per[unit]}`, type: 'number', step: 'any', value: e[k], placeholder: '0' })),
    ],
  });
  if (!res) return null;
  return repo.save('destinations', { ...d, est: res });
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
export async function renderBudget({ el, trip, refresh, segHtml, bindSeg, inTripCurrency }) {
  const cur = tripCur(trip);
  const [dests, countries, bookings, activities, expenses] = await Promise.all(
    ['destinations', 'countries', 'bookings', 'itinerary', 'expenses'].map((s) => repo.list(s, trip.id)));
  const b = computeBudget({ trip, dests, bookings, activities, expenses, inTripCurrency });
  const base = trip.baseline;
  const m = (v) => fmtMoney(v, cur);
  const num = new Intl.NumberFormat('es-UY', { maximumFractionDigits: 0 });
  const short = (v) => num.format(Math.round(v));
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
      <div><span>Línea base</span><strong class="muted-strong">${base ? m(base.total) : '—'}</strong>${base ? `<em>${fmtDate(toDay(new Date(base.at)))}</em>` : ''}</div>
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
  const row = (it) => {
    const icon = it.kind === 'leg' ? '✈️' : it.kind === 'general' ? '🧾' : '📍';
    const sub = it.kind === 'dest'
      ? `${it.nights ? `${it.nights} ${it.nights === 1 ? 'noche' : 'noches'}` : 'Sin fechas'}${it.estSet && it.nights ? ` · ${cur} ${short(it.prevTotal / Math.max(1, it.nights))}/día` : ''}`
      : it.kind === 'leg' ? (it.booked.traslados ? 'Pasaje reservado' : esc(trip.legEst?.[it.ref]?.note || ''))
      : 'Seguro, visas, eSIM…';
    const empty = !it.estSet && !it.realTotal;
    return `<button class="bud-item ${it.kind} ${empty ? 'empty' : ''}" data-item="${it.key}">
      <span class="bi-ic">${icon}</span>
      <span class="bi-main"><b>${esc(it.label)}</b><span>${sub}</span></span>
      <span class="bi-num">${empty ? '<em>＋ Estimar</em>' : `<b>${cur} ${short(it.prevTotal)}</b>${base ? diff(it.prevTotal, base.items?.[it.key] ?? 0, (v) => `${cur} ${short(v)}`) : ''}${it.realTotal ? `<span>real ${short(it.realTotal)}</span>` : ''}`}</span>
    </button>`;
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
  el.querySelectorAll('[data-item]').forEach((btn) => {
    btn.onclick = async () => {
      const it = b.items.find((x) => x.key === btn.dataset.item);
      if (it.kind === 'dest') await editDestEstimate(trip, dests.find((d) => d.id === it.ref), countryOf(it.ref));
      else if (it.kind === 'leg') await editLegEstimate(trip, it.ref, it.label);
      else await editGeneralEstimate(trip);
      refresh();
    };
  });
}
