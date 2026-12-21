drop trigger if exists measurement_reject_foreign_viewport on measurement;
drop function if exists measurement_reject_foreign_viewport();

alter table measurement drop constraint if exists measurement_depth_override_check;
drop index if exists measurement_viewport_id_idx;
alter table measurement drop column if exists depth_override_in;
alter table measurement drop column if exists viewport_id;

drop trigger if exists sheet_viewport_reject_final on sheet_viewport;
drop trigger if exists sheet_viewport_before_update on sheet_viewport;
drop trigger if exists sheet_viewport_set_updated_at on sheet_viewport;
drop function if exists sheet_viewport_reject_final_takeoff();
drop function if exists sheet_viewport_before_update();
drop table if exists sheet_viewport;
