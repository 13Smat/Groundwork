-- Field quantities. A contractor can type area, length, or count without a
-- traced geometry. ADR 0025.
--
-- takeoff.kind gains 'field'. A field row has no imagery capture. location_id
-- may be set when the job already has a site.
-- measurement.geom may be null. The stated metric is value_m2, value_m, or
-- count. Drawn measurements stay as they were: geom is set and the metric
-- still comes from geography.

do $$
declare
  constraint_name text;
begin
  select con.conname into constraint_name
  from pg_constraint con
  where con.conrelid = 'takeoff'::regclass
    and con.contype = 'c'
    and pg_get_constraintdef(con.oid) like '%imagery_capture_id%';
  if constraint_name is null then
    raise exception 'takeoff imagery check was not found';
  end if;
  execute format('alter table takeoff drop constraint %I', constraint_name);

  -- pg_get_constraintdef prints the catalog name st_geometrytype, not ST_GeometryType.
  select con.conname into constraint_name
  from pg_constraint con
  where con.conrelid = 'measurement'::regclass
    and con.contype = 'c'
    and pg_get_constraintdef(con.oid) ilike '%st_geometrytype%';
  if constraint_name is null then
    raise exception 'measurement geometry check was not found. definitions: %',
      (
        select string_agg(pg_get_constraintdef(con.oid), ' | ')
        from pg_constraint con
        where con.conrelid = 'measurement'::regclass
          and con.contype = 'c'
      );
  end if;
  execute format('alter table measurement drop constraint %I', constraint_name);
end $$;

alter table takeoff drop constraint takeoff_kind_check;

alter table takeoff
  add constraint takeoff_kind_check check (kind in ('aerial', 'planset', 'field'));

alter table takeoff
  add constraint takeoff_imagery_check check (
    (kind = 'aerial' and imagery_capture_id is not null and location_id is not null)
    or kind = 'planset'
    or (kind = 'field' and imagery_capture_id is null)
  );

alter table measurement alter column geom drop not null;

alter table measurement
  add constraint measurement_geometry_check check (
    (
      kind = 'area'
      and value_m2 is not null
      and count is null
      and (geom is null or ST_GeometryType(geom) in ('ST_Polygon', 'ST_MultiPolygon'))
    )
    or (
      kind = 'length'
      and value_m is not null
      and value_m2 is null
      and count is null
      and (geom is null or ST_GeometryType(geom) in ('ST_LineString', 'ST_MultiLineString'))
    )
    or (
      kind = 'count'
      and count is not null
      and value_m2 is null
      and value_m is null
      and (geom is null or ST_GeometryType(geom) in ('ST_Point', 'ST_MultiPoint'))
    )
  );
