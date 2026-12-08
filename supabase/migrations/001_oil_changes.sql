-- Oil change tracking: per-car history plus a due interval on each car.

alter table public.cars
  add column if not exists oil_interval_km integer default 15000 check (oil_interval_km > 0),
  add column if not exists oil_interval_months integer default 12 check (oil_interval_months > 0);

create table if not exists public.oil_changes (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  car_id uuid not null references public.cars (id) on delete cascade,
  odometer_km numeric(10, 1) not null check (odometer_km >= 0),
  changed_at timestamptz not null default timezone('utc', now()),
  oil_spec text,
  oil_amount_liters numeric(6, 2) check (oil_amount_liters > 0),
  filter_changed boolean not null default true,
  cost numeric(10, 2) check (cost >= 0),
  notes text,
  created_at timestamptz not null default timezone('utc', now())
);

create index if not exists oil_changes_user_id_idx on public.oil_changes (user_id);
create index if not exists oil_changes_car_id_changed_at_idx on public.oil_changes (car_id, changed_at desc);

alter table public.oil_changes enable row level security;

drop policy if exists "Users can view own oil changes" on public.oil_changes;
create policy "Users can view own oil changes"
on public.oil_changes for select
using (auth.uid() = user_id);

drop policy if exists "Users can insert own oil changes" on public.oil_changes;
create policy "Users can insert own oil changes"
on public.oil_changes for insert
with check (auth.uid() = user_id);

drop policy if exists "Users can update own oil changes" on public.oil_changes;
create policy "Users can update own oil changes"
on public.oil_changes for update
using (auth.uid() = user_id)
with check (auth.uid() = user_id);

drop policy if exists "Users can delete own oil changes" on public.oil_changes;
create policy "Users can delete own oil changes"
on public.oil_changes for delete
using (auth.uid() = user_id);
