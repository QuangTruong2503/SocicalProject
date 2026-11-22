-- Danh sách các trang Haravan Files được quản trị viên cấu hình cho công cụ Upload Ảnh Haravan.
create table if not exists public.haravan_upload_sites (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(trim(name)) between 1 and 80),
  url text not null unique check (url ~ '^https?://'),
  is_default boolean not null default false,
  created_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create unique index if not exists haravan_upload_sites_single_default_idx
  on public.haravan_upload_sites (is_default)
  where is_default = true;

alter table public.haravan_upload_sites enable row level security;

drop policy if exists "Anyone can read haravan upload sites" on public.haravan_upload_sites;
create policy "Anyone can read haravan upload sites"
  on public.haravan_upload_sites
  for select
  using (true);

drop policy if exists "Admins can insert haravan upload sites" on public.haravan_upload_sites;
create policy "Admins can insert haravan upload sites"
  on public.haravan_upload_sites
  for insert
  with check (
    exists (
      select 1 from public.profiles
      where profiles.id = auth.uid() and profiles.role = 'admin'
    )
  );

drop policy if exists "Admins can update haravan upload sites" on public.haravan_upload_sites;
create policy "Admins can update haravan upload sites"
  on public.haravan_upload_sites
  for update
  using (
    exists (
      select 1 from public.profiles
      where profiles.id = auth.uid() and profiles.role = 'admin'
    )
  )
  with check (
    exists (
      select 1 from public.profiles
      where profiles.id = auth.uid() and profiles.role = 'admin'
    )
  );

drop policy if exists "Admins can delete haravan upload sites" on public.haravan_upload_sites;
create policy "Admins can delete haravan upload sites"
  on public.haravan_upload_sites
  for delete
  using (
    exists (
      select 1 from public.profiles
      where profiles.id = auth.uid() and profiles.role = 'admin'
    )
  );

insert into public.haravan_upload_sites (name, url, is_default)
values ('Minh Triết', 'https://minhtriet-com-vn.myharavan.com/admin/settings/files', true)
on conflict (url) do nothing;
