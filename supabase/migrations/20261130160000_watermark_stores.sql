-- Team watermark store profiles for /tools/watermark/auto.
-- Requires public.profiles, public.is_admin() and public.is_active_user()
-- (supabase_admin_profiles_policies.sql). Safe to re-run.
begin;

create table if not exists public.watermark_stores (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  folder_code text not null,
  color text not null default '#2563EB',
  logo_path text,
  logo_name text,
  watermark_options jsonb not null default '{}'::jsonb,
  output_size text not null default '800x600',
  naming_mode text not null default 'reuse',
  name_prefix text not null default '',
  name_suffix text not null default '',
  custom_prompt text not null default '',
  sort_order integer not null default 0,
  is_active boolean not null default true,
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint watermark_stores_name_check check (
    name = btrim(name) and char_length(name) between 1 and 60
  ),
  constraint watermark_stores_folder_code_check check (
    folder_code = btrim(folder_code)
    and char_length(folder_code) between 1 and 40
    and folder_code ~ '^[A-Za-z0-9][A-Za-z0-9._ -]*[A-Za-z0-9]$|^[A-Za-z0-9]$'
    and lower(folder_code) not in ('named', 'result', 'con', 'prn', 'aux', 'nul', 'com1', 'com2', 'com3', 'com4', 'com5', 'com6', 'com7', 'com8', 'com9', 'lpt1', 'lpt2', 'lpt3', 'lpt4', 'lpt5', 'lpt6', 'lpt7', 'lpt8', 'lpt9')
  ),
  constraint watermark_stores_color_check check (color ~ '^#[0-9A-Fa-f]{6}$'),
  constraint watermark_stores_logo_path_check check (
    logo_path is null or logo_path ~ '^logos/[0-9a-f-]{36}\.(png|webp|jpg|jpeg|svg)$'
  ),
  constraint watermark_stores_output_size_check check (output_size in ('800x600', 'original')),
  constraint watermark_stores_naming_mode_check check (naming_mode in ('reuse', 'ai_fresh')),
  constraint watermark_stores_name_prefix_check check (
    char_length(name_prefix) <= 30 and name_prefix ~ '^[a-z0-9-]*$'
  ),
  constraint watermark_stores_name_suffix_check check (
    char_length(name_suffix) <= 30 and name_suffix ~ '^[a-z0-9-]*$'
  ),
  constraint watermark_stores_custom_prompt_check check (char_length(custom_prompt) <= 10000),
  constraint watermark_stores_options_check check (jsonb_typeof(watermark_options) = 'object'),
  constraint watermark_stores_sort_order_check check (sort_order between 0 and 100000)
);

create unique index if not exists watermark_stores_name_key
  on public.watermark_stores (lower(regexp_replace(name, '\s+', ' ', 'g')));

create unique index if not exists watermark_stores_folder_code_key
  on public.watermark_stores (lower(folder_code));

create unique index if not exists watermark_stores_logo_path_key
  on public.watermark_stores (logo_path)
  where logo_path is not null;

create index if not exists watermark_stores_order_idx
  on public.watermark_stores (sort_order, created_at, id);

create or replace function public.watermark_stores_before_write()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  new.name := btrim(coalesce(new.name, ''));
  new.folder_code := btrim(coalesce(new.folder_code, ''));
  new.name_prefix := lower(btrim(coalesce(new.name_prefix, '')));
  new.name_suffix := lower(btrim(coalesce(new.name_suffix, '')));
  new.custom_prompt := coalesce(new.custom_prompt, '');
  new.watermark_options := coalesce(new.watermark_options, '{}'::jsonb);

  if tg_op = 'INSERT' then
    new.created_by := auth.uid();
    new.created_at := now();
  else
    new.created_by := case when new.created_by is null then null else old.created_by end;
    new.created_at := old.created_at;
  end if;

  new.updated_at := now();
  return new;
end;
$$;

revoke all on function public.watermark_stores_before_write() from public, anon, authenticated;

drop trigger if exists watermark_stores_before_write_trg on public.watermark_stores;
create trigger watermark_stores_before_write_trg
before insert or update on public.watermark_stores
for each row execute function public.watermark_stores_before_write();

alter table public.watermark_stores enable row level security;

drop policy if exists watermark_stores_select on public.watermark_stores;
create policy watermark_stores_select on public.watermark_stores
for select to authenticated
using (
  (is_active and (select public.is_active_user()))
  or (select public.is_admin())
);

drop policy if exists watermark_stores_insert on public.watermark_stores;
create policy watermark_stores_insert on public.watermark_stores
for insert to authenticated
with check ((select public.is_admin()));

drop policy if exists watermark_stores_update on public.watermark_stores;
create policy watermark_stores_update on public.watermark_stores
for update to authenticated
using ((select public.is_admin()))
with check ((select public.is_admin()));

drop policy if exists watermark_stores_delete on public.watermark_stores;
create policy watermark_stores_delete on public.watermark_stores
for delete to authenticated
using ((select public.is_admin()));

revoke all on table public.watermark_stores from anon, authenticated;
grant select, insert, update, delete on table public.watermark_stores to authenticated;

-- ─── Storage bucket for team store logos ─────────────────────────────────────

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'watermark-store-logos',
  'watermark-store-logos',
  true,
  5242880,
  array['image/png', 'image/webp', 'image/jpeg', 'image/svg+xml']
)
on conflict (id) do update set
  public = true,
  file_size_limit = excluded.file_size_limit,
  allowed_mime_types = excluded.allowed_mime_types;

create or replace function public.watermark_stores_can_remove_logo(p_path text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(public.is_admin(), false)
    and not exists (
      select 1 from public.watermark_stores s
      where s.logo_path = p_path
    );
$$;

revoke all on function public.watermark_stores_can_remove_logo(text) from public, anon;
grant execute on function public.watermark_stores_can_remove_logo(text) to authenticated;

drop policy if exists watermark_store_logos_select on storage.objects;
create policy watermark_store_logos_select on storage.objects
for select to authenticated
using (bucket_id = 'watermark-store-logos' and (select public.is_active_user()));

drop policy if exists watermark_store_logos_admin_insert on storage.objects;
create policy watermark_store_logos_admin_insert on storage.objects
for insert to authenticated
with check (
  bucket_id = 'watermark-store-logos'
  and (select public.is_admin())
  and name ~ '^logos/[0-9a-f-]{36}\.(png|webp|jpg|jpeg|svg)$'
);

drop policy if exists watermark_store_logos_admin_delete on storage.objects;
create policy watermark_store_logos_admin_delete on storage.objects
for delete to authenticated
using (
  bucket_id = 'watermark-store-logos'
  and public.watermark_stores_can_remove_logo(name)
);

notify pgrst, 'reload schema';
commit;
