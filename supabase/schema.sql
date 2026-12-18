-- The Calorie Log: Supabase schema.
-- Run this once in Supabase: Dashboard -> SQL Editor -> New query -> paste -> Run.

-- ---------- tables ----------
create table if not exists public.profiles (
  user_id    uuid primary key references auth.users(id) on delete cascade default auth.uid(),
  data       jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now()
);

create table if not exists public.meals (
  id         uuid primary key,
  user_id    uuid not null references auth.users(id) on delete cascade default auth.uid(),
  day        date not null,
  ts         bigint not null,
  name       text not null,
  meal_type  text not null default 'snack',
  kcal       numeric not null default 0,
  protein    numeric not null default 0,
  carbs      numeric not null default 0,
  fat        numeric not null default 0,
  qty        numeric not null default 1,
  note       text not null default '',
  source     text not null default 'manual',
  thumb      text not null default '',
  deleted    boolean not null default false,
  updated_at timestamptz not null default now()
);

create table if not exists public.weights (
  user_id    uuid not null references auth.users(id) on delete cascade default auth.uid(),
  day        date not null,
  weight_kg  numeric not null,
  deleted    boolean not null default false,
  updated_at timestamptz not null default now(),
  primary key (user_id, day)
);

create table if not exists public.water (
  user_id    uuid not null references auth.users(id) on delete cascade default auth.uid(),
  day        date not null,
  glasses    integer not null default 0,
  deleted    boolean not null default false,
  updated_at timestamptz not null default now(),
  primary key (user_id, day)
);

create index if not exists meals_user_updated   on public.meals   (user_id, updated_at);
create index if not exists weights_user_updated on public.weights (user_id, updated_at);
create index if not exists water_user_updated   on public.water   (user_id, updated_at);

-- ---------- server-side updated_at (used as the sync cursor) ----------
create or replace function public.touch_updated_at() returns trigger
language plpgsql as $$
begin
  new.updated_at = now();
  return new;
end $$;

drop trigger if exists touch_profiles on public.profiles;
create trigger touch_profiles before insert or update on public.profiles
  for each row execute function public.touch_updated_at();

drop trigger if exists touch_meals on public.meals;
create trigger touch_meals before insert or update on public.meals
  for each row execute function public.touch_updated_at();

drop trigger if exists touch_weights on public.weights;
create trigger touch_weights before insert or update on public.weights
  for each row execute function public.touch_updated_at();

drop trigger if exists touch_water on public.water;
create trigger touch_water before insert or update on public.water
  for each row execute function public.touch_updated_at();

-- ---------- Row Level Security: each user only ever sees their own rows ----------
alter table public.profiles enable row level security;
alter table public.meals    enable row level security;
alter table public.weights  enable row level security;
alter table public.water    enable row level security;

drop policy if exists "own rows" on public.profiles;
create policy "own rows" on public.profiles for all
  using (auth.uid() = user_id) with check (auth.uid() = user_id);

drop policy if exists "own rows" on public.meals;
create policy "own rows" on public.meals for all
  using (auth.uid() = user_id) with check (auth.uid() = user_id);

drop policy if exists "own rows" on public.weights;
create policy "own rows" on public.weights for all
  using (auth.uid() = user_id) with check (auth.uid() = user_id);

drop policy if exists "own rows" on public.water;
create policy "own rows" on public.water for all
  using (auth.uid() = user_id) with check (auth.uid() = user_id);

-- ---------- realtime (instant updates between phone and laptop) ----------
do $$
begin
  begin alter publication supabase_realtime add table public.meals;   exception when duplicate_object then null; end;
  begin alter publication supabase_realtime add table public.weights; exception when duplicate_object then null; end;
  begin alter publication supabase_realtime add table public.water;   exception when duplicate_object then null; end;
  begin alter publication supabase_realtime add table public.profiles; exception when duplicate_object then null; end;
end $$;
