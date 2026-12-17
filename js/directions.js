// Cómo llegar: enlaces de Google Maps y Uber (alojamientos e itinerario).
import { geocode } from './worldmap.js';
import { esc } from './utils.js';
import { toast } from './ui.js';

export const hasLL = (o) => Number.isFinite(o?.lat) && Number.isFinite(o?.lng);
export const norm = (s) => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();
// "Arraial do Cabo (Rodoviária)" → { city, spot }
export const splitPlace = (s) => { const m = String(s || '').match(/^(.*?)\s*\((.+)\)\s*$/); return m ? { city: m[1], spot: m[2] } : { city: String(s || ''), spot: '' }; };
// "Arraial do Cabo (Rodoviária)" → "Rodoviária, Arraial do Cabo"; "Río (GIG)" → "Aeropuerto GIG, Río"
export const mapsPlace = (s) => { const { city, spot } = splitPlace(s); return !spot ? city : /^[A-Z0-9]{3}$/.test(spot) ? `Aeropuerto ${spot}, ${city}` : `${spot}, ${city}`; };
export const shortPlace = (s) => { const { city, spot } = splitPlace(s); return spot || city; };

// Punto: { label, q (texto o "lat,lng" para Maps), addr?, lat?, lng?, stayId? }
export const stayPoint = (b) => (b && (b.location || hasLL(b))
  ? { label: b.title, q: hasLL(b) ? `${b.lat},${b.lng}` : b.location, addr: b.location || '', lat: b.lat, lng: b.lng, stayId: b.id } : null);
export const samePoint = (a, b) => a && b && (norm(a.q) === norm(b.q) || (a.stayId && a.stayId === b.stayId));

export const dirUrl = (to, from) => `https://www.google.com/maps/dir/?api=1${from ? `&origin=${encodeURIComponent(from.q)}` : ''}&destination=${encodeURIComponent(to.q)}`;
export function uberUrl(to) {
  const p = new URLSearchParams({ action: 'setPickup', pickup: 'my_location' });
  if (to.label) p.set('dropoff[nickname]', to.label);
  if (to.addr || !hasLL(to)) p.set('dropoff[formatted_address]', to.addr || to.q);
  if (hasLL(to)) { p.set('dropoff[latitude]', String(to.lat)); p.set('dropoff[longitude]', String(to.lng)); }
  return `https://m.uber.com/ul/?${p}`;
}
// Enlace de Uber: sin coordenadas, se buscan al tocarlo (ver bindUber)
export const uberLink = (to, text = '🚕 Uber') => `<a class="link" target="_blank" rel="noopener" href="${esc(uberUrl(to))}"${hasLL(to) ? '' : ` data-uber-q="${esc(to.addr || to.q)}"${to.stayId ? ` data-uber-stay="${esc(to.stayId)}"` : ''}`}>${text}</a>`;
export const mapsLink = (to, from, text = '🧭 Maps') => `<a class="link" target="_blank" rel="noopener" href="${esc(dirUrl(to, from))}">${text}</a>`;

async function geocodeLoose(q) {
  const parts = q.split(',').map((x) => x.trim()).filter(Boolean);
  return await geocode(q) || (parts.length > 2 ? await geocode(`${parts[0]} ${parts[1]}, ${parts.at(-1)}`) : null);
}
// onStay(id, {lat,lng}) guarda las coordenadas encontradas de un alojamiento
export function bindUber(el, onStay) {
  el.querySelectorAll('a[data-uber-q]').forEach((a) => {
    a.onclick = async (e) => {
      e.preventDefault(); e.stopPropagation();
      toast('Ubicando la dirección…');
      const hit = await geocodeLoose(a.dataset.uberQ);
      const url = new URL(a.href);
      if (hit) {
        const lat = +hit.lat.toFixed(6), lng = +hit.lng.toFixed(6);
        url.searchParams.set('dropoff[latitude]', String(lat)); url.searchParams.set('dropoff[longitude]', String(lng));
        if (a.dataset.uberStay && onStay) Promise.resolve(onStay(a.dataset.uberStay, { lat, lng })).catch(() => {});
      } else toast('No encontré las coordenadas: Uber abre sólo con la dirección');
      location.href = url.toString();
    };
  });
}
