-- Schedule drafts from a plan-sheet text layer. Spec 12 text-layer half. ADR 0029.
--
-- A row is a suggestion. Accepting it inserts a count measurement.
-- Nothing in this table is a takeoff quantity until that accept.
--
-- Tenant policy:
--   workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid
-- ENABLE and FORCE ROW LEVEL SECURITY. Grants go to groundwork_app only.
--
-- 0007, 0008, 0010, and 0013 through 0015 stay reserved. This file is 0022.

create table schedule_extraction (
  id uuid primary key,
  workspace_id uuid not null,
  takeoff_id uuid not null references takeoff (id) on delete cascade,
  sheet_id uuid not null references planset_sheet (id) on delete cascade,
  outcome text not null
    check (outcome in ('extracted', 'no_text_layer', 'no_table', 'needs_review')),
  message text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  created_by text,
  unique (takeoff_id, sheet_id),
  check (message is null or char_length(message) <= 200)
);

create index schedule_extraction_workspace_id_idx on schedule_extraction (workspace_id);
create index schedule_extraction_sheet_id_idx on schedule_extraction (sheet_id);

create table schedule_draft (
  id uuid primary key,
  workspace_id uuid not null,
  takeoff_id uuid not null references takeoff (id) on delete cascade,
  sheet_id uuid not null references planset_sheet (id) on delete cascade,
  row_index integer not null check (row_index >= 0),
  status text not null default 'draft'
    check (status in ('draft', 'accepted', 'dismissed')),
  ambiguous boolean not null default false,
  review_reason text,
  quantity numeric(14, 4),
  symbol text,
  botanical_name text,
  common_name text,
  size_label text,
  proposed_name text,
  matched_takeoff_item_id uuid references takeoff_item (id) on delete set null,
  matched_catalog_item_id uuid references catalog_item (id) on delete set null,
  match_confidence numeric(4, 3),
  bbox_x numeric(14, 4) not null,
  bbox_y numeric(14, 4) not null,
  bbox_width numeric(14, 4) not null check (bbox_width >= 0),
  bbox_height numeric(14, 4) not null check (bbox_height >= 0),
  accepted_measurement_id uuid references measurement (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  created_by text,
  check (quantity is null or quantity > 0),
  check (match_confidence is null or (match_confidence >= 0 and match_confidence <= 1)),
  check (review_reason is null or char_length(review_reason) <= 500),
  check (symbol is null or char_length(symbol) <= 80),
  check (botanical_name is null or char_length(botanical_name) <= 200),
  check (common_name is null or char_length(common_name) <= 200),
  check (size_label is null or char_length(size_label) <= 80),
  check (proposed_name is null or char_length(proposed_name) <= 200)
);

create index schedule_draft_workspace_id_idx on schedule_draft (workspace_id);
create index schedule_draft_takeoff_id_idx on schedule_draft (takeoff_id);
create index schedule_draft_sheet_id_idx on schedule_draft (sheet_id);

create trigger schedule_extraction_set_updated_at
  before update on schedule_extraction
  for each row
  execute function set_updated_at();

create trigger schedule_draft_set_updated_at
  before update on schedule_draft
  for each row
  execute function set_updated_at();

create function schedule_reject_final_takeoff()
returns trigger
language plpgsql
as $$
declare
  parent_status text;
  parent_id uuid;
  super boolean;
begin
  -- The database owner bypasses row security and cleans up fixtures.
  -- groundwork_app is not a superuser, so the API still hits the check below.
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
    if tg_op = 'UPDATE' and new.takeoff_id is distinct from old.takeoff_id then
      raise exception 'a schedule draft cannot move to another takeoff' using errcode = 'P0001';
    end if;
  end if;
  select status into parent_status from takeoff where id = parent_id;
  if parent_status is null then
    raise exception 'plan takeoff not visible for this schedule' using errcode = 'P0001';
  end if;
  if parent_status = 'final' then
    raise exception 'schedule drafts on a final takeoff are read-only' using errcode = 'P0001';
  end if;
  if tg_op = 'DELETE' then
    return old;
  end if;
  return new;
end;
$$;

create trigger schedule_extraction_reject_final
  before insert or update or delete on schedule_extraction
  for each row
  execute function schedule_reject_final_takeoff();

create trigger schedule_draft_reject_final
  before insert or update or delete on schedule_draft
  for each row
  execute function schedule_reject_final_takeoff();

alter table schedule_extraction enable row level security;
alter table schedule_extraction force row level security;
alter table schedule_draft enable row level security;
alter table schedule_draft force row level security;

create policy tenant_isolation on schedule_extraction
  using (workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid)
  with check (workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid);

create policy tenant_isolation on schedule_draft
  using (workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid)
  with check (workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid);

grant select, insert, update, delete on schedule_extraction to groundwork_app;
grant select, insert, update, delete on schedule_draft to groundwork_app;
grant execute on function schedule_reject_final_takeoff() to groundwork_app;
