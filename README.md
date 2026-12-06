# Portal Viajes

App web (PWA) para planificar viajes: destinos, alojamientos, traslados, itinerario, gastos, reservas y equipaje. Funciona sin conexión.

Publicada con GitHub Pages: https://juanpsn.github.io/App-viajes/

- Sin paso de compilación: los archivos se publican tal cual.
- Los datos se guardan en el navegador de cada dispositivo (IndexedDB), no en este repo.
- Sincronización opcional con Firebase (Auth + Firestore por REST, sin librerías): `js/sync.js`, configuración en `js/config.js`, reglas en `firestore.rules`.
- Respaldo: menú ⋯ → exportar / importar JSON.
- Al publicar cambios, subí `VERSION` en `sw.js` para que los dispositivos se actualicen.
