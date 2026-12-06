-- Portal Viajes: tabla de sincronización en Supabase.
-- Se corre una sola vez en Supabase → SQL Editor → New query → Run.
--
-- Cada registro de la app (viaje, destino, gasto, etc.) se guarda como una fila
-- con su contenido en "data". Cada usuario sólo ve y modifica sus propias filas.

create table if not exists public.records (
  user_id    uuid        not null default auth.uid() references auth.users (id) on delete cascade,
  store      text        not null,            -- trips, destinations, expenses, ...
  id         text        not null,            -- id del registro en la app
  data       jsonb,                           -- contenido (null si se borró)
  deleted    boolean     not null default false,
  updated_at timestamptz not null default now(),          -- cuándo se editó en el dispositivo
  server_at  timestamptz not null default clock_timestamp(), -- cuándo llegó al servidor
  primary key (user_id, store, id)
);

create index if not exists records_user_server_at on public.records (user_id, server_at);

-- Seguridad: cada usuario accede sólo a sus filas.
alter table public.records enable row level security;

drop policy if exists "records_select_own" on public.records;
drop policy if exists "records_insert_own" on public.records;
drop policy if exists "records_update_own" on public.records;
drop policy if exists "records_delete_own" on public.records;

create policy "records_select_own" on public.records for select to authenticated using ((select auth.uid()) = user_id);
create policy "records_insert_own" on public.records for insert to authenticated with check ((select auth.uid()) = user_id);
create policy "records_update_own" on public.records for update to authenticated using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);
create policy "records_delete_own" on public.records for delete to authenticated using ((select auth.uid()) = user_id);

grant select, insert, update, delete on public.records to authenticated;

-- Si llega una versión más vieja que la guardada (otro dispositivo editó después), se ignora.
-- Cada cambio aceptado recibe una marca de tiempo del servidor, que usan los dispositivos para bajar novedades.
create or replace function public.records_keep_newest()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if tg_op = 'UPDATE' and new.updated_at < old.updated_at then
    return null;
  end if;
  new.server_at := clock_timestamp();
  return new;
end;
$$;

drop trigger if exists records_keep_newest on public.records;
create trigger records_keep_newest
  before insert or update on public.records
  for each row execute function public.records_keep_newest();
