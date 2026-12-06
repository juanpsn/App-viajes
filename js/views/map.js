// Mapa del recorrido: globo (ortográfica) o planisferio (Natural Earth), con o sin salida y vuelta.
import { repo } from '../repo.js';
import { form, toast } from '../ui.js';
import { esc, fmtDay, flag } from '../utils.js';
import { loadD3, loadWorld, parseCoords, fmtCoords, geocode } from '../worldmap.js';

const pref = {
  get(k, d) { try { return localStorage.getItem(`pv.${k}`) ?? d; } catch { return d; } },
  set(k, v) { try { localStorage.setItem(`pv.${k}`, v); } catch { /* sin almacenamiento */ } },
};
const hasLoc = (o) => o && Number.isFinite(o.lat) && Number.isFinite(o.lng);
const HOME_DEFAULT = { name: 'Montevideo', lat: -34.9058, lng: -56.1913 };

export async function editHome(trip) {
  const h = trip.home || HOME_DEFAULT;
  const res = await form({
    title: 'Punto de salida y vuelta',
    fields: [
      { name: 'name', label: 'Lugar', value: h.name, required: true, full: true, placeholder: 'Ej: Montevideo' },
      { name: 'coords', label: 'Coordenadas (lat, long)', value: fmtCoords(h), full: true, placeholder: '-34.9058, -56.1913' },
    ],
  });
  if (!res) return null;
  let c = parseCoords(res.coords);
  if (!c) c = await geocode(res.name);
  if (!c) { toast('No encontré el lugar: escribí las coordenadas (lat, long)'); return null; }
  return repo.saveTrip({ ...trip, home: { name: res.name, lat: c.lat, lng: c.lng } });
}

export async function renderRouteMap({ el, trip, dests, countries, refresh }) {
  let mode = pref.get('mapMode', 'globo');
  let withHome = pref.get('mapHome', '1') === '1';
  let placing = null; // destino que se está ubicando tocando el mapa

  const route = dests.filter((d) => d.startDate).sort((a, b) => a.startDate.localeCompare(b.startDate)).concat(dests.filter((d) => !d.startDate));
  const located = route.filter(hasLoc);
  const missing = route.filter((d) => !hasLoc(d));

  el.innerHTML = `
    <div class="map-controls">
      <div class="seg" role="tablist">
        <button data-mode="globo" class="${mode === 'globo' ? 'on' : ''}">🌍 Globo</button>
        <button data-mode="plano" class="${mode === 'plano' ? 'on' : ''}">🗺️ Planisferio</button>
      </div>
      <label class="switch"><input type="checkbox" id="mapHome" ${withHome ? 'checked' : ''}><span>Salida y vuelta</span></label>
    </div>
    <div class="map-box"><svg id="mapSvg" aria-label="Mapa del recorrido"></svg>
      <div class="map-msg" id="mapMsg">Cargando mapa…</div>
      <div class="map-banner" id="mapBanner" hidden></div>
      <button class="map-fit icon-btn" id="mapFit" aria-label="Centrar en el recorrido">⌖</button>
    </div>
    <div class="map-legend">
      ${withHome ? `<button class="legend-row" data-home>🏠 <span class="row-main"><span>${esc(trip.home?.name || 'Definir salida y vuelta')}</span>
        <span class="small muted">${trip.home ? 'Salida y vuelta' : 'Tocá para elegir desde dónde salís'}</span></span><span class="muted">✎</span></button>` : ''}
      ${route.map((d) => {
        const c = countries.find((k) => k.id === d.countryId);
        const n = located.indexOf(d) + 1;
        return `<div class="legend-row">${n ? `<span class="pin-num">${n}</span>` : '<span class="pin-num off">?</span>'}
          <a class="row-main" href="#/viaje/${trip.id}/destinos/${d.id}"><span>${c ? flag(c.code) + ' ' : ''}${esc(d.name)}</span>
          <span class="small muted">${d.startDate ? fmtDay(d.startDate) : 'Sin fecha'}${hasLoc(d) ? '' : ' · <span class="warn-text">sin ubicación</span>'}</span></a>
          <button class="btn small-btn" data-place="${d.id}">${hasLoc(d) ? 'Mover' : '📍 Ubicar'}</button></div>`;
      }).join('')}
    </div>`;

  // Controles
  el.querySelectorAll('[data-mode]').forEach((b) => { b.onclick = () => { pref.set('mapMode', b.dataset.mode); refresh(); }; });
  el.querySelector('#mapHome').onchange = async (e) => {
    pref.set('mapHome', e.target.checked ? '1' : '0');
    if (e.target.checked && !trip.home) { const t = await editHome(trip); if (t) Object.assign(trip, t); }
    refresh();
  };
  el.querySelector('[data-home]')?.addEventListener('click', async () => { const t = await editHome(trip); if (t) Object.assign(trip, t); refresh(); });
  el.querySelectorAll('[data-place]').forEach((b) => {
    b.onclick = async () => {
      const d = route.find((x) => x.id === b.dataset.place);
      // Primero intenta encontrarlo por nombre; si no se puede, se marca tocando el mapa.
      if (!hasLoc(d)) {
        const c = countries.find((k) => k.id === d.countryId);
        const hit = await geocode(`${d.name}${c ? ', ' + c.name : ''}`);
        if (hit) { await repo.save('destinations', { ...d, lat: hit.lat, lng: hit.lng }); toast(`Ubicado: ${hit.label.split(',').slice(0, 2).join(',')}`); return refresh(); }
      }
      placing = d;
      const banner = el.querySelector('#mapBanner');
      banner.hidden = false;
      banner.innerHTML = `Tocá el mapa donde está <b>${esc(d.name)}</b> <button class="btn small-btn" id="cancelPlace">Cancelar</button>`;
      banner.querySelector('#cancelPlace').onclick = () => { placing = null; banner.hidden = true; };
      el.querySelector('.map-box').scrollIntoView({ behavior: 'smooth', block: 'center' });
    };
  });

  // Dibujo
  let d3;
  try { d3 = await loadD3(); } catch { el.querySelector('#mapMsg').textContent = 'No se pudo cargar el mapa.'; return; }
  const svgEl = el.querySelector('#mapSvg');
  const svg = d3.select(svgEl);
  const msg = el.querySelector('#mapMsg');
  const W = () => svgEl.clientWidth || 360, H = () => svgEl.clientHeight || 360;

  const home = withHome && hasLoc(trip.home) ? trip.home : null;
  const stops = [...(home ? [{ ...home, home: true }] : []), ...located, ...(home ? [{ ...home, home: true }] : [])];
  const pts = stops.map((s) => [s.lng, s.lat]);
  const legs = [];
  for (let i = 1; i < stops.length; i++) {
    if (stops[i].lat === stops[i - 1].lat && stops[i].lng === stops[i - 1].lng) continue;
    legs.push({ type: 'LineString', coordinates: [pts[i - 1], pts[i]], home: !!(stops[i].home || stops[i - 1].home) });
  }
  // Marcadores: un pin por lugar (si se repite, junta los números: "1·4")
  const pins = [];
  located.forEach((d, i) => {
    const same = pins.find((p) => Math.abs(p.lat - d.lat) < 1e-4 && Math.abs(p.lng - d.lng) < 1e-4);
    if (same) same.nums.push(i + 1); else pins.push({ lat: d.lat, lng: d.lng, name: d.name, nums: [i + 1] });
  });

  const world = await loadWorld();
  msg.hidden = !!world;
  if (!world) msg.textContent = 'No se pudo cargar el mapa del mundo.';

  const projection = mode === 'globo' ? d3.geoOrthographic().clipAngle(90) : d3.geoNaturalEarth1();
  const path = d3.geoPath(projection);
  const graticule = d3.geoGraticule10();
  // Con un solo lugar, se encuadra una zona de ±8° alrededor
  const focus = pts.length > 1 ? { type: 'MultiPoint', coordinates: pts }
    : pts.length === 1 ? { type: 'MultiPoint', coordinates: [[pts[0][0] - 8, pts[0][1] - 6], [pts[0][0] + 8, pts[0][1] + 6]] } : null;

  let base = {};
  function fit() {
    const w = W(), h = H(), pad = 28;
    if (mode === 'globo') {
      const c = focus ? d3.geoCentroid(focus) : [-60, -15];
      projection.rotate([-c[0], -c[1]]).fitExtent([[pad, pad], [w - pad, h - pad]], { type: 'Sphere' });
      // Acercar si el recorrido es chico
      let span = 0;
      for (const p of pts) span = Math.max(span, d3.geoDistance(p, c));
      const k = span ? Math.min(6, Math.max(1, 0.55 / span)) : 1;
      base = { scale: projection.scale(), k0: k };
      projection.scale(base.scale * k);
    } else {
      projection.rotate([0, 0]);
      if (focus) {
        projection.fitExtent([[pad * 2, pad * 2], [w - pad * 2, h - pad * 2]], focus);
        const world0 = d3.geoNaturalEarth1().fitExtent([[pad, pad], [w - pad, h - pad]], { type: 'Sphere' });
        if (projection.scale() > world0.scale() * 250) projection.scale(world0.scale() * 250); // no acercar demasiado
        if (projection.scale() < world0.scale()) projection.fitExtent([[pad, pad], [w - pad, h - pad]], { type: 'Sphere' });
        // Centrar el recuadro del recorrido en pantalla (después de limitar el zoom)
        const [[bx0, by0], [bx1, by1]] = path.bounds(focus);
        const cx = (bx0 + bx1) / 2, cy = (by0 + by1) / 2;
        const [tx, ty] = projection.translate();
        projection.translate([tx + w / 2 - cx, ty + h / 2 - cy]);
      } else {
        projection.fitExtent([[pad, pad], [w - pad, h - pad]], { type: 'Sphere' });
      }
      base = { scale: projection.scale(), translate: projection.translate() };
    }
  }

  function draw() {
    svg.attr('viewBox', `0 0 ${W()} ${H()}`);
    const center = mode === 'globo' ? [-projection.rotate()[0], -projection.rotate()[1]] : null;
    const visible = (lng, lat) => !center || d3.geoDistance([lng, lat], center) < Math.PI / 2 - 0.02;
    svg.html(`
      <path class="m-sphere" d="${path({ type: 'Sphere' })}"/>
      <path class="m-grat" d="${path(graticule) || ''}"/>
      ${world ? `<path class="m-land" d="${path(world.land) || ''}"/>` : ''}
      ${world?.countries ? `<path class="m-borders" d="${path(world.countries) || ''}"/>` : ''}
      ${legs.map((l) => `<path class="m-leg ${l.home ? 'home' : ''}" d="${path(l) || ''}"/>`).join('')}
      ${home && visible(home.lng, home.lat) ? (() => { const [x, y] = projection([home.lng, home.lat]); return `<g class="m-pin home" transform="translate(${x},${y})"><circle r="11"/><text dy="4">🏠</text></g>`; })() : ''}
      ${(() => {
        const placed = placeLabels(clusters(pins.filter((p) => visible(p.lng, p.lat))));
        // primero todos los pines, después los nombres (así ningún pin tapa un nombre)
        return placed.map((c) => `<g class="m-pin" transform="translate(${c.x},${c.y})"><circle r="${c.r}"/><text dy="4">${c.label}</text></g>`).join('')
          + placed.map((c) => `<text class="m-label" x="${c.x + c.lx}" y="${c.y + c.ly}" dy="4" style="text-anchor:${c.anchor}">${esc(c.text)}</text>`).join('');
      })()}`);
  }

  // Ubica cada nombre a la derecha, izquierda, abajo o arriba del pin, el primero que no se pise con otro.
  function placeLabels(list) {
    const boxes = list.map((c) => ({ x0: c.x - 14, y0: c.y - 14, x1: c.x + 14, y1: c.y + 14 }));
    const hit = (b) => boxes.some((o) => b.x0 < o.x1 && b.x1 > o.x0 && b.y0 < o.y1 && b.y1 > o.y0);
    return list.map((c) => {
      const nums = [...new Set(c.nums)].sort((a, b) => a - b);
      const label = nums.length > 2 ? `${nums[0]}–${nums.at(-1)}` : nums.join('·');
      const names = [...new Set(c.names)];
      const text = names.length > 3 ? `${names.slice(0, 3).join(' · ')} +${names.length - 3}` : names.join(' · ');
      const r = label.length > 1 ? 14 : 10, w = text.length * 6.6;
      const opts = [
        { lx: r + 5, ly: 0, anchor: 'start', b: { x0: c.x + r + 5, x1: c.x + r + 5 + w, y0: c.y - 8, y1: c.y + 8 } },
        { lx: -r - 5, ly: 0, anchor: 'end', b: { x0: c.x - r - 5 - w, x1: c.x - r - 5, y0: c.y - 8, y1: c.y + 8 } },
        { lx: 0, ly: r + 12, anchor: 'middle', b: { x0: c.x - w / 2, x1: c.x + w / 2, y0: c.y + r + 3, y1: c.y + r + 19 } },
        { lx: 0, ly: -r - 10, anchor: 'middle', b: { x0: c.x - w / 2, x1: c.x + w / 2, y0: c.y - r - 19, y1: c.y - r - 3 } },
      ];
      const o = opts.find((x) => !hit(x.b)) || opts[0];
      boxes.push(o.b);
      return { ...c, label, text, r, lx: o.lx, ly: o.ly, anchor: o.anchor };
    });
  }

  // Agrupa los pines que en pantalla quedan a menos de 22 px (p. ej. islas cercanas vistas de lejos)
  function clusters(list) {
    const out = [];
    for (const p of list) {
      const [x, y] = projection([p.lng, p.lat]);
      const near = out.find((c) => Math.hypot(c.x - x, c.y - y) < 22);
      if (near) { near.nums.push(...p.nums); near.names.push(p.name); }
      else out.push({ x, y, nums: [...p.nums], names: [p.name] });
    }
    return out;
  }

  fit(); draw();

  // Interacción: arrastrar para girar (globo) o mover (planisferio); rueda/pellizco para acercar.
  let last = d3.zoomIdentity;
  const zoom = d3.zoom().scaleExtent([0.6, 40]).on('zoom', (ev) => {
    const t = ev.transform;
    if (mode === 'globo') {
      const r = projection.rotate();
      const sens = 75 / projection.scale();
      projection.rotate([r[0] + (t.x - last.x) * sens, Math.max(-90, Math.min(90, r[1] - (t.y - last.y) * sens))]);
      projection.scale(base.scale * base.k0 * t.k);
    } else {
      projection.scale(base.scale * t.k).translate([t.applyX(base.translate[0]), t.applyY(base.translate[1])]);
    }
    last = t;
    draw();
  });
  svg.call(zoom).on('dblclick.zoom', null);
  const reset = () => { last = d3.zoomIdentity; svg.property('__zoom', d3.zoomIdentity); fit(); draw(); };
  el.querySelector('#mapFit').onclick = reset;

  // Ubicar un destino tocando el mapa
  svg.on('click', async (ev) => {
    if (!placing) return;
    const [x, y] = d3.pointer(ev, svgEl);
    const ll = projection.invert([x, y]);
    if (!ll || Number.isNaN(ll[0])) return;
    if (mode === 'globo' && d3.geoDistance(ll, [-projection.rotate()[0], -projection.rotate()[1]]) > Math.PI / 2) return;
    await repo.save('destinations', { ...placing, lat: +ll[1].toFixed(4), lng: +ll[0].toFixed(4) });
    toast(`${placing.name} ubicado`);
    placing = null;
    refresh();
  });

  // Redibujar si cambia el tamaño
  let lastW = W();
  const ro = new ResizeObserver(() => {
    if (!svgEl.isConnected) return ro.disconnect();
    if (Math.abs(W() - lastW) > 2) { lastW = W(); reset(); }
  });
  ro.observe(svgEl);
}
