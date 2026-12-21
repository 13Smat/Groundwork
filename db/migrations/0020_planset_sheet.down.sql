drop trigger if exists planset_sheet_before_update on planset_sheet;
drop function if exists planset_sheet_before_update();
drop table if exists planset_sheet;

alter table takeoff
  drop column if exists planset_error,
  drop column if exists planset_status,
  drop column if exists planset_file_id;
