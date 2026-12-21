-- Sheet measurements. Spec 12 part 2. ADR 0027.
--
-- measurement.sheet_geom is PDF user space with no SRID. sheet_id names the
-- planset_sheet. A drawn aerial row still has geom. A typed field row still
-- has neither geometry. sheet_curves keeps editable control points; quantities
-- use the flattened sheet_geom.
--
-- Tenant policy on measurement is unchanged. FORCE ROW LEVEL SECURITY stays.
-- 0007, 0008, 0010, and 0013 through 0015 stay reserved. This file is 0021.

alter table measurement
  add column sheet_id uuid references planset_sheet (id),
  add column sheet_geom geometry(Geometry),
  add column sheet_curves jsonb not null default '[]'::jsonb;

create index measurement_sheet_id_idx on measurement (sheet_id);

do $$
declare
  constraint_name text;
begin
  select con.conname into constraint_name
  from pg_constraint con
  where con.conrelid = 'measurement'::regclass
    and con.contype = 'c'
    and pg_get_constraintdef(con.oid) ilike '%st_geometrytype%';
  if constraint_name is null then
    raise exception 'measurement geometry check was not found';
  end if;
  execute format('alter table measurement drop constraint %I', constraint_name);
end $$;

alter table measurement
  add constraint measurement_geometry_check check (
    jsonb_typeof(sheet_curves) = 'array'
    and (
      (
        geom is not null
        and sheet_geom is null
        and sheet_id is null
        and (
          (
            kind = 'area'
            and value_m2 is not null
            and count is null
            and ST_GeometryType(geom) in ('ST_Polygon', 'ST_MultiPolygon')
          )
          or (
            kind = 'length'
            and value_m is not null
            and value_m2 is null
            and count is null
            and ST_GeometryType(geom) in ('ST_LineString', 'ST_MultiLineString')
          )
          or (
            kind = 'count'
            and count is not null
            and value_m2 is null
            and value_m is null
            and ST_GeometryType(geom) in ('ST_Point', 'ST_MultiPoint')
          )
        )
      )
      or (
        geom is null
        and sheet_geom is not null
        and sheet_id is not null
        and ST_SRID(sheet_geom) = 0
        and (
          (
            kind = 'area'
            and value_m2 is not null
            and count is null
            and ST_GeometryType(sheet_geom) in ('ST_Polygon', 'ST_MultiPolygon')
          )
          or (
            kind = 'length'
            and value_m is not null
            and value_m2 is null
            and count is null
            and ST_GeometryType(sheet_geom) in ('ST_LineString', 'ST_MultiLineString')
          )
          or (
            kind = 'count'
            and count is not null
            and value_m2 is null
            and value_m is null
            and ST_GeometryType(sheet_geom) in ('ST_Point', 'ST_MultiPoint')
          )
        )
      )
      or (
        geom is null
        and sheet_geom is null
        and sheet_id is null
        and (
          (
            kind = 'area'
            and value_m2 is not null
            and count is null
          )
          or (
            kind = 'length'
            and value_m is not null
            and value_m2 is null
            and count is null
          )
          or (
            kind = 'count'
            and count is not null
            and value_m2 is null
            and value_m is null
          )
        )
      )
    )
  );

create function measurement_reject_unmeasurable_sheet()
returns trigger
language plpgsql
as $$
declare
  sheet_scale text;
  sheet_nts boolean;
  sheet_takeoff uuid;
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
  if new.sheet_id is null then
    return new;
  end if;
  if tg_op = 'UPDATE'
     and new.sheet_id is not distinct from old.sheet_id
     and new.sheet_geom is not distinct from old.sheet_geom then
    return new;
  end if;
  select scale_state, nts, takeoff_id
    into sheet_scale, sheet_nts, sheet_takeoff
  from planset_sheet
  where id = new.sheet_id;
  if sheet_scale is null then
    raise exception 'plan sheet not visible for this measurement' using errcode = 'P0001';
  end if;
  if sheet_takeoff is distinct from new.takeoff_id then
    raise exception 'a sheet measurement must stay on its takeoff' using errcode = 'P0001';
  end if;
  if sheet_nts then
    raise exception 'measurements on an NTS sheet are blocked' using errcode = 'P0001';
  end if;
  if sheet_scale <> 'confirmed' then
    raise exception 'measurements need a confirmed sheet scale' using errcode = 'P0001';
  end if;
  return new;
end;
$$;

create trigger measurement_reject_unmeasurable_sheet
  before insert or update on measurement
  for each row
  execute function measurement_reject_unmeasurable_sheet();

grant execute on function measurement_reject_unmeasurable_sheet() to groundwork_app;
