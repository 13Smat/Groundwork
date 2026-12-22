-- Scale regions on a plan sheet, and a per-measurement depth. ADR 0030.
--
-- A region is a rectangle in PDF points with the same scale columns as
-- planset_sheet. A measurement inside a confirmed region uses that scale.
-- depth_override_in is inches and is null when the measurement uses the
-- recipe depth_in variable.
--
-- Tenant policy:
--   workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid
-- ENABLE and FORCE ROW LEVEL SECURITY. Grants go to groundwork_app only.
--
-- 0007, 0008, 0010, and 0013 through 0015 stay reserved. This file is 0023.

create table sheet_viewport (
  id uuid primary key,
  workspace_id uuid not null,
  takeoff_id uuid not null references takeoff (id) on delete cascade,
  sheet_id uuid not null references planset_sheet (id) on delete cascade,
  name text not null,
  min_x numeric(14, 4) not null,
  min_y numeric(14, 4) not null,
  max_x numeric(14, 4) not null,
  max_y numeric(14, 4) not null,
  priority integer not null default 0,
  scale_state text not null default 'unset'
    check (scale_state in ('unset', 'suggested', 'confirmed')),
  scale_units_per_pt numeric(18, 8),
  scale_source text
    check (
      scale_source is null
      or scale_source in ('calibration', 'preset', 'text_suggestion', 'copied')
    ),
  nts boolean not null default false,
  scale_check_delta_pct numeric(8, 4),
  scale_checked_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  created_by text,
  check (char_length(name) between 1 and 200),
  check (max_x > min_x and max_y > min_y),
  check (scale_units_per_pt is null or scale_units_per_pt > 0),
  check (scale_check_delta_pct is null or scale_check_delta_pct >= 0),
  check (priority between -1000 and 1000)
);

create index sheet_viewport_workspace_id_idx on sheet_viewport (workspace_id);
create index sheet_viewport_takeoff_id_idx on sheet_viewport (takeoff_id);
create index sheet_viewport_sheet_id_idx on sheet_viewport (sheet_id);

create trigger sheet_viewport_set_updated_at
  before update on sheet_viewport
  for each row
  execute function set_updated_at();

create function sheet_viewport_before_update()
returns trigger
language plpgsql
as $$
begin
  if new.scale_state is distinct from old.scale_state
     and not (
       (old.scale_state = 'unset' and new.scale_state in ('suggested', 'confirmed'))
       or (old.scale_state = 'suggested' and new.scale_state in ('confirmed', 'unset'))
       or (old.scale_state = 'confirmed' and new.scale_state in ('suggested', 'unset'))
     ) then
    raise exception 'illegal scale region transition from % to %', old.scale_state, new.scale_state
      using errcode = 'P0001';
  end if;
  if new.takeoff_id is distinct from old.takeoff_id
     or new.sheet_id is distinct from old.sheet_id
     or new.workspace_id is distinct from old.workspace_id then
    raise exception 'a scale region cannot move to another sheet' using errcode = 'P0001';
  end if;
  return new;
end;
$$;

create trigger sheet_viewport_before_update
  before update on sheet_viewport
  for each row
  execute function sheet_viewport_before_update();

create function sheet_viewport_reject_final_takeoff()
returns trigger
language plpgsql
as $$
declare
  parent_status text;
  parent_id uuid;
  sheet_takeoff uuid;
  sheet_workspace uuid;
  super boolean;
begin
  select rolsuper into super from pg_roles where rolname = current_user;
  if super then
    if tg_op = 'DELETE' then
      return old;
    end if;
    return new;
  end if;
  if tg_op = 'DELETE' then
    parent_id := old.takeoff_id;
  else
    parent_id := new.takeoff_id;
    select takeoff_id, workspace_id
      into sheet_takeoff, sheet_workspace
    from planset_sheet
    where id = new.sheet_id;
    if sheet_takeoff is null then
      raise exception 'plan sheet not visible for this scale region' using errcode = 'P0001';
    end if;
    if sheet_takeoff is distinct from new.takeoff_id
       or sheet_workspace is distinct from new.workspace_id then
      raise exception 'a scale region must stay on its sheet' using errcode = 'P0001';
    end if;
  end if;
  select status into parent_status from takeoff where id = parent_id;
  if parent_status is null then
    raise exception 'plan takeoff not visible for this scale region' using errcode = 'P0001';
  end if;
  if parent_status = 'final' then
    raise exception 'scale regions on a final takeoff are read-only' using errcode = 'P0001';
  end if;
  if tg_op = 'DELETE' then
    return old;
  end if;
  return new;
end;
$$;

create trigger sheet_viewport_reject_final
  before insert or update or delete on sheet_viewport
  for each row
  execute function sheet_viewport_reject_final_takeoff();

alter table sheet_viewport enable row level security;
alter table sheet_viewport force row level security;

create policy tenant_isolation on sheet_viewport
  using (workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid)
  with check (workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid);

grant select, insert, update, delete on sheet_viewport to groundwork_app;
grant execute on function sheet_viewport_before_update() to groundwork_app;
grant execute on function sheet_viewport_reject_final_takeoff() to groundwork_app;

alter table measurement
  add column viewport_id uuid references sheet_viewport (id) on delete set null,
  add column depth_override_in numeric(14, 4);

alter table measurement
  add constraint measurement_depth_override_check
  check (depth_override_in is null or (depth_override_in > 0 and depth_override_in <= 1000));

create index measurement_viewport_id_idx on measurement (viewport_id);

create function measurement_reject_foreign_viewport()
returns trigger
language plpgsql
as $$
declare
  region_sheet uuid;
  region_takeoff uuid;
  region_workspace uuid;
  super boolean;
begin
  select rolsuper into super from pg_roles where rolname = current_user;
  if super then
    if tg_op = 'DELETE' then
      return old;
    end if;
    return new;
  end if;
  if tg_op = 'DELETE' then
    return old;
  end if;
  if new.viewport_id is null then
    return new;
  end if;
  select sheet_id, takeoff_id, workspace_id
    into region_sheet, region_takeoff, region_workspace
  from sheet_viewport
  where id = new.viewport_id;
  if region_sheet is null
     or region_sheet is distinct from new.sheet_id
     or region_takeoff is distinct from new.takeoff_id
     or region_workspace is distinct from new.workspace_id then
    raise exception 'a measurement cannot use a scale region from another sheet'
      using errcode = 'P0001';
  end if;
  return new;
end;
$$;

create trigger measurement_reject_foreign_viewport
  before insert or update on measurement
  for each row
  execute function measurement_reject_foreign_viewport();

grant execute on function measurement_reject_foreign_viewport() to groundwork_app;
