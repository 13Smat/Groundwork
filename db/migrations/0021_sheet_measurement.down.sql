drop trigger if exists measurement_reject_unmeasurable_sheet on measurement;
drop function if exists measurement_reject_unmeasurable_sheet();

delete from measurement where sheet_geom is not null;

alter table measurement drop constraint if exists measurement_geometry_check;
alter table measurement drop column if exists sheet_curves;
alter table measurement drop column if exists sheet_geom;
alter table measurement drop column if exists sheet_id;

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
