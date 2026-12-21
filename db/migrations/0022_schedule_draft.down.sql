drop trigger if exists schedule_draft_reject_final on schedule_draft;
drop trigger if exists schedule_extraction_reject_final on schedule_extraction;
drop function if exists schedule_reject_final_takeoff();

drop table if exists schedule_draft;
drop table if exists schedule_extraction;
