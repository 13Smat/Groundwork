-- Plan-set sheets and per-sheet scale. Spec 12 part 1. ADR 0026.
--
-- Tenant policy:
--   workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid
-- FORCE ROW LEVEL SECURITY. Grants go to groundwork_app only.
--
-- 0007, 0008, 0010, and 0013 through 0015 stay reserved. This file is 0020.
-- sheet_geom on measurement is part 2. This slice stores the sheet and its scale.
-- scale_units_per_pt is meters per PDF point.

alter table takeoff
  add column planset_file_id uuid references file (id),
  add column planset_status text
    check (
      planset_status is null
      or planset_status in ('uploaded', 'processing', 'ready', 'failed')
    ),
  add column planset_error text;

create table planset_sheet (
  id uuid primary key,
  workspace_id uuid not null,
  takeoff_id uuid not null references takeoff (id) on delete cascade,
  file_id uuid not null references file (id),
  page_index integer not null check (page_index >= 0),
  name text not null,
  width_pt numeric(12, 4) not null check (width_pt > 0),
  height_pt numeric(12, 4) not null check (height_pt > 0),
  rotation integer not null default 0 check (rotation in (0, 90, 180, 270)),
  user_unit numeric(12, 6) not null default 1 check (user_unit > 0),
  page_kind text not null check (page_kind in ('vector', 'raster', 'mixed')),
  status text not null check (status in ('uploaded', 'processing', 'ready', 'failed')),
  scale_state text not null default 'unset'
    check (scale_state in ('unset', 'suggested', 'confirmed')),
  scale_units_per_pt numeric(18, 8),
  scale_source text
    check (
      scale_source is null
      or scale_source in ('calibration', 'preset', 'text_suggestion', 'copied')
    ),
  title_block_scale text,
  title_block_scales text[] not null default '{}',
  mixed_scale boolean not null default false,
  nts boolean not null default false,
  scale_check_delta_pct numeric(8, 4),
  scale_checked_at timestamptz,
  thumbnail_key text,
  error text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  created_by text,
  unique (takeoff_id, page_index),
  check (char_length(name) <= 200),
  check (scale_units_per_pt is null or scale_units_per_pt > 0),
  check (scale_check_delta_pct is null or scale_check_delta_pct >= 0)
);

create index planset_sheet_workspace_id_idx on planset_sheet (workspace_id);
create index planset_sheet_takeoff_id_idx on planset_sheet (takeoff_id);
create index planset_sheet_file_id_idx on planset_sheet (file_id);

create trigger planset_sheet_set_updated_at
  before update on planset_sheet
  for each row
  execute function set_updated_at();

create function planset_sheet_before_update()
returns trigger
language plpgsql
as $$
begin
  if new.status is distinct from old.status
     and not (
       (old.status = 'uploaded' and new.status = 'processing')
       or (old.status = 'processing' and new.status in ('ready', 'failed'))
     ) then
    raise exception 'illegal plan sheet transition from % to %', old.status, new.status
      using errcode = 'P0001';
  end if;
  if new.scale_state is distinct from old.scale_state
     and not (
       (old.scale_state = 'unset' and new.scale_state in ('suggested', 'confirmed'))
       or (old.scale_state = 'suggested' and new.scale_state in ('confirmed', 'unset'))
       or (old.scale_state = 'confirmed' and new.scale_state in ('suggested', 'unset'))
     ) then
    raise exception 'illegal plan sheet scale transition from % to %', old.scale_state, new.scale_state
      using errcode = 'P0001';
  end if;
  if new.takeoff_id is distinct from old.takeoff_id then
    raise exception 'a plan sheet cannot move to another takeoff' using errcode = 'P0001';
  end if;
  return new;
end;
$$;

create trigger planset_sheet_before_update
  before update on planset_sheet
  for each row
  execute function planset_sheet_before_update();

alter table planset_sheet enable row level security;
alter table planset_sheet force row level security;

create policy tenant_isolation on planset_sheet
  using (workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid)
  with check (workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid);

grant select, insert, update, delete on planset_sheet to groundwork_app;
grant execute on function planset_sheet_before_update() to groundwork_app;
