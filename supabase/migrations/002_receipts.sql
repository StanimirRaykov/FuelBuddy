-- Receipt scanning: store the fuel grade printed on the receipt, and the
-- per-station line labels the app learns from the user's corrections.

alter table public.refills
  add column if not exists fuel_grade text;

create table if not exists public.receipt_patterns (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  station_key text not null,
  field text not null check (field in ('litres', 'price', 'total', 'fuel', 'date')),
  label text not null,
  hits integer not null default 1,
  updated_at timestamptz not null default timezone('utc', now()),
  unique (user_id, station_key, field, label)
);

create index if not exists receipt_patterns_user_station_idx
  on public.receipt_patterns (user_id, station_key);

alter table public.receipt_patterns enable row level security;

drop policy if exists "Users can view own receipt patterns" on public.receipt_patterns;
create policy "Users can view own receipt patterns"
on public.receipt_patterns for select
using (auth.uid() = user_id);

drop policy if exists "Users can insert own receipt patterns" on public.receipt_patterns;
create policy "Users can insert own receipt patterns"
on public.receipt_patterns for insert
with check (auth.uid() = user_id);

drop policy if exists "Users can update own receipt patterns" on public.receipt_patterns;
create policy "Users can update own receipt patterns"
on public.receipt_patterns for update
using (auth.uid() = user_id)
with check (auth.uid() = user_id);

drop policy if exists "Users can delete own receipt patterns" on public.receipt_patterns;
create policy "Users can delete own receipt patterns"
on public.receipt_patterns for delete
using (auth.uid() = user_id);
