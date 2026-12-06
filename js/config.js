// Conexión con Supabase para sincronizar entre dispositivos.
// La clave "anon / publishable" es pública por diseño: la seguridad la dan
// las reglas de acceso de la tabla (ver supabase.sql). Nunca pongas acá la
// clave "service_role" / "secret".
export const SYNC = {
  url: '',
  key: '',
};
