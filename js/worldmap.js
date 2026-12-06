// Datos del mundo para el mapa: d3 (incluido en vendor/) + contornos de países (Natural Earth, 1:110m).
// Los contornos se buscan primero en vendor/ y si no, en jsDelivr; el service worker los guarda
// para que el mapa funcione sin conexión después de la primera vez.

const WORLD_SOURCES = [
  { kind: 'fetch', url: 'vendor/countries-110m.json' },
  { kind: 'fetch', url: 'https://cdn.jsdelivr.net/npm/world-atlas@2/countries-110m.json' },
  { kind: 'embedded' }, // siempre disponible: continentes simplificados incluidos en la app
];

// Decodifica js/land-data.js → GeoJSON (MultiPolygon de continentes).
async function embeddedLand() {
  const { LAND } = await import('./land-data.js');
  const FIN = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdef', CON = 'ghijklmnopqrstuvwxyz0123456789_-';
  const decodeRing = (str) => {
    const vals = []; let z = 0, mul = 1;
    for (const ch of str) {
      const f = FIN.indexOf(ch);
      if (f >= 0) { z += f * mul; vals.push(z % 2 ? -(z + 1) / 2 : z / 2); z = 0; mul = 1; }
      else { z += CON.indexOf(ch) * mul; mul *= 32; }
    }
    const pts = []; let x = 0, y = 0;
    for (let i = 0; i + 1 < vals.length; i += 2) { x += vals[i]; y += vals[i + 1]; pts.push([x / 10, y / 10]); }
    const [a, b] = [pts[0], pts.at(-1)];
    if (a && (a[0] !== b[0] || a[1] !== b[1])) pts.push([...a]);
    return pts;
  };
  const polys = LAND.split(' ').map((p) => p.split(',').map(decodeRing).filter((r) => r.length >= 4));
  return { type: 'FeatureCollection', features: [{ type: 'Feature', properties: {}, geometry: { type: 'MultiPolygon', coordinates: polys } }] };
}

let d3Promise, worldPromise;

export function loadD3() {
  if (window.d3) return Promise.resolve(window.d3);
  if (!d3Promise) {
    d3Promise = new Promise((resolve, reject) => {
      const s = document.createElement('script');
      s.src = 'vendor/d3.min.js';
      s.onload = () => resolve(window.d3);
      s.onerror = () => { d3Promise = null; reject(new Error('No se pudo cargar d3')); };
      document.head.append(s);
    });
  }
  return d3Promise;
}

export function loadWorld() {
  if (!worldPromise) {
    worldPromise = (async () => {
      for (const src of WORLD_SOURCES) {
        try {
          let topo;
          if (src.kind === 'fetch') {
            const r = await fetch(src.url);
            if (!r.ok) continue;
            topo = await r.json();
          } else if (src.kind === 'esm') {
            const m = await import(src.url);
            topo = m.default || m;
          }
          if (src.kind === 'embedded') return fixWinding({ land: await embeddedLand(), countries: null, simplified: true });
          if (topo?.objects?.land) {
            return fixWinding({ land: feature(topo, topo.objects.land), countries: topo.objects.countries ? feature(topo, topo.objects.countries) : null });
          }
        } catch { /* probar la siguiente fuente */ }
      }
      worldPromise = null;
      return null;
    })();
  }
  return worldPromise;
}

// d3 dibuja según el sentido de los anillos: si un polígono quedó "al revés" (cubre casi todo el globo), se invierte.
function fixWinding(world) {
  const d3 = window.d3;
  if (!d3) return world;
  const fix = (fc) => {
    for (const f of fc?.features || []) {
      const g = f.geometry;
      if (!g) continue;
      const polys = g.type === 'Polygon' ? [g.coordinates] : g.type === 'MultiPolygon' ? g.coordinates : [];
      for (const poly of polys) {
        if (d3.geoArea({ type: 'Polygon', coordinates: poly }) > 2 * Math.PI) poly.forEach((r) => r.reverse());
      }
    }
  };
  fix(world.land);
  if (world.countries !== world.land) fix(world.countries);
  return world;
}

// Decodificador mínimo de TopoJSON → GeoJSON (equivalente a topojson-client feature()).
export function feature(topo, obj) {
  const tf = topo.transform;
  const arcs = topo.arcs.map((arc) => {
    let x = 0, y = 0;
    return arc.map((p) => {
      if (!tf) return [p[0], p[1]];
      x += p[0]; y += p[1];
      return [x * tf.scale[0] + tf.translate[0], y * tf.scale[1] + tf.translate[1]];
    });
  });
  const ring = (ids) => {
    const pts = [];
    for (const i of ids) {
      const a = i < 0 ? arcs[~i].slice().reverse() : arcs[i];
      if (pts.length) pts.pop(); // el primer punto de cada arco repite el último del anterior
      for (const p of a) pts.push(p);
    }
    return pts;
  };
  const geometry = (g) => {
    switch (g.type) {
      case 'Polygon': return { type: 'Polygon', coordinates: g.arcs.map(ring) };
      case 'MultiPolygon': return { type: 'MultiPolygon', coordinates: g.arcs.map((poly) => poly.map(ring)) };
      case 'LineString': return { type: 'LineString', coordinates: ring(g.arcs) };
      case 'MultiLineString': return { type: 'MultiLineString', coordinates: g.arcs.map(ring) };
      case 'Point': return { type: 'Point', coordinates: g.coordinates };
      default: return null;
    }
  };
  const toFeature = (g) => ({ type: 'Feature', id: g.id, properties: g.properties || {}, geometry: geometry(g) });
  return obj.type === 'GeometryCollection'
    ? { type: 'FeatureCollection', features: obj.geometries.map(toFeature) }
    : toFeature(obj);
}

// "16.10, -86.93" → { lat, lng }
export function parseCoords(s) {
  const m = String(s || '').trim().match(/^(-?\d+(?:[.,]\d+)?)\s*[,;\s]\s*(-?\d+(?:[.,]\d+)?)$/);
  if (!m) return null;
  const lat = Number(m[1].replace(',', '.')), lng = Number(m[2].replace(',', '.'));
  return Math.abs(lat) <= 90 && Math.abs(lng) <= 180 ? { lat, lng } : null;
}
export const fmtCoords = (o) => (o && Number.isFinite(o.lat) && Number.isFinite(o.lng) ? `${o.lat.toFixed(4)}, ${o.lng.toFixed(4)}` : '');

// Búsqueda de lugares (OpenStreetMap). Funciona en la app publicada con conexión;
// en entornos que bloquean pedidos externos devuelve null.
export async function geocode(q) {
  try {
    const r = await fetch(`https://nominatim.openstreetmap.org/search?format=json&limit=1&accept-language=es&q=${encodeURIComponent(q)}`);
    if (!r.ok) return null;
    const [hit] = await r.json();
    return hit ? { lat: Number(hit.lat), lng: Number(hit.lon), label: hit.display_name } : null;
  } catch { return null; }
}
