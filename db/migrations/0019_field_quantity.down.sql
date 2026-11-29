delete from measurement where geom is null;
delete from takeoff where kind = 'field';

alter table measurement drop constraint measurement_geometry_check;
alter table measurement alter column geom set not null;
alter table measurement
  add constraint measurement_check check (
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
  );

alter table takeoff drop constraint takeoff_imagery_check;
alter table takeoff drop constraint takeoff_kind_check;
alter table takeoff
  add constraint takeoff_kind_check check (kind in ('aerial', 'planset'));
alter table takeoff
  add constraint takeoff_check check (
    (kind = 'aerial' and imagery_capture_id is not null and location_id is not null)
    or kind = 'planset'
  );
