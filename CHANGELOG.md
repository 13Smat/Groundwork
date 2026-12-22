# Changelog

## Unreleased

### Scale regions, depth, and sheet export

- A plan sheet can store rectangular scale regions. Migration `0023_sheet_viewport.sql`. ADR 0030. A measurement whose anchor sits in a confirmed region uses that region's scale. The smallest region wins. Equal area uses the lower priority, then id. A not-to-scale region blocks the measurement. Updating or deleting a region recomputes the sheet. The office list shows every region, including one still named Untitled region. The dev server proxies `/viewports`.
- A measurement can set `depth_override_in` in inches. Recipe components that read `depth_in` use that depth for that measurement. Other components on the same item keep the raw quantity. Summary, estimate prefill, quantity diff, apply, and clone carry the override. A final takeoff returns 409.
- The office exports a marked-up sheet from the browser canvas, so a scanned page keeps its image, scale regions, outlines, cutout rings, curves, and labels. `GET /sheets/:id/export` still paints a vector page on this machine. A raster or mixed sheet returns 422 instead of a blank page. `GET /takeoffs/:id/export?format=csv` lists measurements and a total row per takeoff item. Those totals match `GET /takeoffs/:id/summary`, including accepted schedule counts. Text cells that start with `=`, `+`, `-`, or `@` are prefixed so a spreadsheet does not treat them as formulas.
- `info.version` stays `0.0.0`.

### Plan-set schedule text extraction

- A plan sheet with a selectable text layer can produce draft schedule rows. Migration `0022_schedule_draft.sql`. ADR 0029. pdf.js text positions stay on this machine. A page with no text layer reports `no text layer`. An ambiguous header is flagged and stores no guessed rows.
- `GET /takeoffs/:id/schedules` lists the drafts with the source sheet and a bounding box. `POST /takeoffs/:id/schedules/extract` replaces drafts and keeps accepted and dismissed rows, matched by the source box so an edited name or quantity is not extracted again. `POST /schedule-drafts/:id/accept` locks the row and inserts one count measurement with no geometry, creating a count takeoff item when the name does not match one. A second accept returns 409. `POST /schedule-drafts/:id/dismiss` drops the suggestion. Reopening a final takeoff copies the schedule rows onto the new draft, and reprocessing a plan set keeps accepted and dismissed rows. A final takeoff returns 409. The review screen does not offer Dismiss on an accepted row.
- The office page lists the rows, highlights the source row on the sheet, and leaves cross-sheet totals empty until the estimator accepts a row. Accepted counts flow into the takeoff summary and estimate prefill. They do not appear in the sheet breakdown.
- `info.version` stays `0.0.0`.

### Plan-set cross-sheet totals and estimate source

- `GET /takeoffs/:id/summary` includes a per-sheet breakdown for each takeoff item: subtotal, unit, sheet name, and the measurement ids. Aerial and field items send an empty `sheets` array. The field is optional in OpenAPI so `info.version` stays `0.0.0`. ADR 0028.
- The plan-set page shows those totals. Choosing a row or a sheet subtotal opens that sheet and zooms to the markups. A checkbox hides the item on the sheet. Totals refetch after a save or a scale change.
- `POST /jobs/:id/estimates` with `from_takeoff_id` prices a plan-set takeoff from the sheet measurements. A takeoff item with no recipe stays flagged. Quantity diff and apply follow a markup edit or a scale change. Overrides and manual lines stay.
- Show source on an estimate line opens the plan set with that line's markups highlighted. A line that spans sheets lists those sheets.
- Changing a confirmed scale recomputes area and length and leaves `count` alone, including a count greater than 1. Polygon overlays use an even-odd fill so a cutout punches out. Space does not start a pan when the key event target is an input, select, textarea, or button.

### Plan-set sheet markup

- A confirmed plan sheet stores areas, lengths, and counts as `sheet_geom` with `sheet_id`. Migration `0021_sheet_measurement.sql`. ADR 0027. Curve control points stay in `sheet_curves`. The server flattens those curves, subtracts cutouts, and writes metric quantities from `scale_units_per_pt`.
- The office viewer draws polygons, cutouts, curves, polylines, and count markers on the pdf.js canvas. Shift locks 45 degrees. Backspace, Enter, Escape, Space, and Delete match the sheet shortcut list. Snap hits drawing lines on vector sheets and existing measurements on every sheet. Alt inverts snap while held.
- Sheet writes return 409 when the takeoff is final, the sheet scale is not confirmed, or the sheet is NTS. Reopening a final plan-set takeoff copies its sheets onto the new version.
- Pan and zoom on a synthetic 80-page ARCH E set (36 in × 48 in) measured a median of 238 ms and a p95 of 309 ms across 12 samples. The budget is 1,500 ms.

### Plan-set sheets and scale calibration

- A plan-set takeoff stores each PDF page as a `planset_sheet`. Migration `0020_planset_sheet.sql`. ADR 0026. Processing runs in our worker with pdf.js. Password-protected PDFs are rejected. The office viewer loads the PDF from our API, shows thumbnails and a scale badge, and keeps measuring blocked until the sheet scale is confirmed and the sheet is not NTS.
- Scale can be set by two-point calibration, a title-block preset, or a text-layer suggestion. Calibration confirms the sheet. A second-dimension check stores the variance and warns above 2%. Apply-to-sheets copies scale and leaves each target unverified unless that sheet is confirmed in the same dialog. Changing a confirmed scale asks first and returns before and after totals. Drawing landed in the sheet markup slice. Cross-sheet totals and estimate prefill landed in the following slice.
- Calibration, the second-dimension check, and apply-to-sheets return 409 on a final takeoff, the same read-only rule as `PATCH /sheets/:id`.

### GitHub Issues tracking

- Tickets live in GitHub Issues. Notion is retired. `AGENTS.md` records the stage and priority labels, and that a pull request uses `Closes #N` or `Refs #N`.
- `docs/briefs/photo-sketch-takeoff.md` is the photo-sketch takeoff brief for issue #25. Customer sketch photos stay off cloud AI and xAI. The MVP is photo attach plus side-by-side manual entry. Measurements are areas, lengths, and counts only.

### Phone layout, field quantities, and the office fixes from the UI pass

- Signed-in pages keep one nav. Below 48rem it stays behind a Menu button with `aria-expanded`. Escape closes the dialog and returns focus to the button. The wide layout still shows the links in the sidebar.
- A field takeoff stores a typed area, length, or count with no geometry and no imagery capture. `POST /takeoffs/:id/quantities` writes the canonical metric. The office button is Enter quantities, and Create estimate uses the existing `from_takeoff_id` path. Migration `0019_field_quantity.sql`. ADR 0025.
- The catalog item table scrolls inside its own container, and the catalog page stays within the phone viewport. Name and SKU fields grow with the text, up to 48 characters, including the field's padding.
- Migration `0019_field_quantity.sql` finds the existing measurement geometry check by the stored function name `st_geometrytype`. Postgres prints that name in lowercase, so a case-sensitive match on `ST_GeometryType` never found the check.
- Activating a recipe version updates the family list in the client cache before the refetch, so the row leaves draft without a reload.
- An estimate group heading rounds `input_qty` with `roundQty`, the same function as the line quantity.
- Client and site screens can edit the record and delete it after a confirm dialog. `DELETE /locations/:id` returns 409 when a job or takeoff still uses the site. Spec 03 lists no location delete. See `docs/specs/OPEN-QUESTIONS.md`.
- A job overview treats `location_id` on the job as the linked site and shows the address even when the location request is still loading or has failed.
- A failed or cancelled proposal render job is logged and returned at once. The detail is `The proposal PDF failed: ` plus the job's one-line message. A job that is still running keeps the 45 second wait.
- `GET /imagery/captures` omits a ready capture whose `cog_key` is null. Seeded Helene, NC ortho, and NAIP rows stay in the registry and are not offered for a new takeoff until a COG is stored.
- `pnpm exec playwright install chromium` and `pnpm imagery:fixture` are in the README run steps. A Windows terminal with no TTY can hang `pnpm dev`; `pnpm exec turbo run dev --ui=stream` is the workaround.

### Public token 404 parity and the WITH CHECK audit

- `GET` and `POST /public/proposals/:token`, and `POST /public/proposals/:token/sign`, return one 404 problem+json for an unknown token, a voided proposal, an expired proposal, a superseded estimate, and a token that no longer matches the proposal hash. `type` is `about:blank`, `title` is `Not Found`, `detail` is `This link isn't available.`, and `instance` is `/public/proposals/{token}`. The body and the headers do not say which case it was. ADR 0024 supersedes the 410 in ADR 0021. The handler hashes the token and looks it up before it decides. A value longer than 200 characters is hashed from a prefix. The server log records `unknown`, `void`, `expired`, `superseded`, or `used` and does not include the token or its hash. A replaced link deletes the old row, so that token is `unknown`.
- The public page shows one heading, `This link isn't available.`, for every failed load. It does not repeat the response detail.
- The public token parameter no longer has `minLength` or `maxLength`. A short token takes the same 404. The OpenAPI differ does not treat that as breaking. `info.version` stays `0.0.0`.
- `pnpm test:rls` requires every INSERT, UPDATE, and ALL policy on a table with `workspace_id NOT NULL` to have a WITH CHECK that names `app.workspace_id`. A WITH CHECK that is only `current_user = 'groundwork_auth'` is allowed on `member` and `invitation`. ADR 0007 and ADR 0023. The live policies already pass. That audit added no migration. Field quantities later added migration `0019`.
- The same audit fails a token column on `proposal` or `proposal_token` other than `public_token_hash` and `token_hash`. Both checks stay `^[0-9a-f]{64}$`.

### MVP hardening 2 — OpenAPI drift, tenant 404 sweep, and the error contract

- `apps/api/openapi.json` is committed. `pnpm openapi:write` regenerates it and `pnpm openapi:check` fails when the file is stale. On a pull request, a removed path or operation, a removed or newly required field, or a narrowed type fails unless `info.version` is bumped. The differ is in-repo and has fixtures for a breaking change and a compatible change. ADR 0023. The file is ignored by Prettier so the generator's bytes stay the check.
- `pnpm test:contracts` builds the cross-tenant calls from that document. Tags `public` and `webhook` are skipped. `session` and `meta` are not tenant routes. A tenant operation with no fixture fails the run. Workspace A, with a real workspace B id, gets 404 problem+json on every foreign call. The same command checks that a JSON array is 400 or 422 problem+json and that each `state-machine` route returns 409 problem+json.
- The schema audit runs with `pnpm test:rls`. Every public table with `workspace_id NOT NULL` has row security enabled and forced, a policy that names `app.workspace_id`, no `PUBLIC` grant, and zero rows for `groundwork_app` when the setting is unset. `member` and `invitation` stay granted to `groundwork_auth` as well. Tables without that column are listed with a reason. `proposal_token`'s hash policy is SELECT-only. No app function is `SECURITY DEFINER`, and `groundwork_app` and `groundwork_auth` do not bypass row security.
- Migration `0018_member_role_invoker.sql` makes `member_fill_role_id` `SECURITY INVOKER`. Imagery admin SELECT still includes a global row. INSERT and UPDATE require `workspace_id = app.workspace_id`, so an owner cannot create or patch a source or capture that every workspace reads. `POST /admin/imagery-sources` stores the caller's workspace id. Ingest stores the new capture on that workspace even when the source is global. System-role writes no longer use a predicate that matches `workspace_id is null`. There is no `app.platform_operator` setting. The schema audit fails a write policy that allows a null workspace id unless that predicate names the operator setting. An ingest job is no longer readable in another workspace just because `app.imagery_admin` is on.
- The first cross-tenant run failed on two imagery routes: `PATCH /admin/imagery-sources/:sourceId` updated another workspace's source and returned 200, and `POST /imagery/ingest` returned 403 for that source because the admin policy made it visible. Ingest also returned 503 when the queue was down, before it looked the source up. `POST /takeoffs/:id/assist` and the detection read, accept, and reject routes returned 403 for a missing row when assist was off, before the lookup. Those lookups now happen first, and the contract test requires 404. In production, a problem detail that contains SQL or a stack is replaced. A safe 500 such as the non-integer cents message stays. The validation and 409 sweeps did not find a route that skipped problem+json.
- MVP follow-ups that remain: confirm a Dropbox Sign webhook by fetching the signature request before enabling the live provider; a fault after the signed PDF write can leave an object with no `file` row; rate limits are per process; parcel search, snap, and the schematic PNG are the map-takeoff follow-ups. SaaS self-billing stays deferred. There is no spec for it.

### MVP hardening 1 — Onboarding, demo seed, and the full-slice check

- The office opens `/onboarding` after a workspace is created. The steps are the company profile, imperial or metric units with a timezone, and one click that loads the existing starter pack. Finish and skip set `features.onboarding_complete`. A second load skips rows that are already there. ADR 0022. No migration.
- `PATCH /workspaces/:id` merges feature flags. Saving `ai_assist` leaves `onboarding_complete` in place. An empty `features` object clears the map, so assist can still be turned off. The auth test covers both.
- `pnpm db:seed` connects as `groundwork_app` and seeds `db/seed/demo.json`: Cedar Ridge Paving, two clients, two locations inside the fixture COG, the starter catalog and recipes, and one job. A second run does not add rows. `pnpm test:seed` covers that. The seed does not upload the COG and does not create a password.
- Playwright walks sign-up, setup, an address-first job, a manual polygon, an estimate, a proposal PDF, the public optional item, the fake signature, and a won job with a ready work order. `@axe-core/playwright` asserts no serious or critical violations on those screens and on the core office screens. The keyboard-help dialog and a catalog drawer keep focus inside the dialog.
- Go-live gate: do not enable `DropboxSignProvider` until each signed or declined webhook is confirmed by fetching the signature request from the Dropbox Sign API. `event_hash` does not cover the body. ADR 0021.

### Spec 08 part 2 — Dropbox Sign adapter, webhooks, and the won flow

- Added `0017_esign_work_order.sql` for `work_order` and `proposal_token`. Tenant row security is forced. `groundwork_app` is the only grantee. `work_order_before_update` is `SECURITY INVOKER`. `proposal_token` can also be selected by `app.proposal_token_hash`. `event_log` from `0001` is unchanged and still has no `workspace_id`. ADR 0021. The provider interface is `EsignProvider`. ADR 0003's `SignatureProvider` name is that same seam.
- `WorkOrder.status` lives in `packages/shared`. `ready -> scheduled -> dispatched -> in_progress -> done`, and any status before `done` may become `cancelled`. This slice only inserts `ready`.
- `FakeEsignProvider` is the local and CI provider. `DropboxSignProvider` is constructed only when `DROPBOX_SIGN_API_KEY` is set. Its tests inject `fetch` and a recorded event hash. No Dropbox Sign account, call, or key. `.env.example` adds empty `DROPBOX_SIGN_LIVE` and `ESIGN_WEBHOOK_SECRET` placeholders.
- `POST /proposals/:id/link` returns the raw token once while the proposal is `rendered`. `GET/POST /public/proposals/:token` reads that hash and re-renders the PDF when the client changes optional items. `POST /proposals/:id/send` creates the envelope from the stored PDF. `POST /proposals/:id/void` voids it. `POST /webhooks/esign/:provider` checks the signature in constant time, returns 401 when it does not match, and stores the event in `event_log`. A duplicate event does not apply twice. An event that arrives before the envelope id stays unprocessed until send. A voided, expired, or superseded link is 410. Public and webhook routes allow 30 calls per 10 seconds per address per process. `POST /public/proposals/:token/sign` exists only for the fake provider.
- When every recipient has signed, one transaction sets the proposal `signed`, the estimate `accepted`, and the job `won`, inserts a `ready` work order, stores the signed PDF, and writes `audit_log` and one `esign_send` usage row. Send writes another `esign_send` row. A thrown fault rolls the signed transaction back. `usage_event` from that transaction is included.
- The builder shows Send, a client link, and a timeline with Void and Revise. Revise voids the proposal and clones the estimate. It does not add a proposal-number suffix. The public page is `/p/$token`. The spec files were not edited.

### Spec 08 part 1 — Proposal PDF templates, worker, and preview

- Added `0016_proposals.sql` for `proposal_template`, `proposal`, and `signature`. Tenant row security is forced. `groundwork_app` is the only grantee. The trigger functions are `SECURITY INVOKER`. ADR 0020. pg-boss already owns the `pgboss` schema. This slice does not add a queue. Migrations `0007`, `0008`, `0010`, and `0013` through `0015` stay unused.
- `Proposal.status` lives in `packages/shared`. `draft -> rendered -> sent -> viewed -> signed`. `sent` or `viewed` may become `declined` or `expired`. Any status other than `signed` may become `void`. Any other change is 409. This slice only moves `draft -> rendered`.
- A proposal is created from a `ready` or `sent` estimate. It copies that version and snapshot. One non-void proposal can pin an estimate. `ready -> draft` is 409 while a proposal references it. Cloning a version still works. The first proposal number is `P-1001`.
- `public_token_hash` is the SHA-256 hex of 32 random bytes. The raw token is not stored, not returned, and not written to `audit_log`.
- `packages/pdf-templates` renders the client document: cover, grouped scope, the `renderSiteMap` PNG, a price table, optional items, terms, a signature block, and the imagery footer. The footer includes `Quantities measured from aerial imagery; field verify.` Cost and margin are not in the HTML. The HTML carries a content security policy that allows inline styles and `data:` images only. Playwright Chromium prints the HTML from the `proposal.render` job with JavaScript disabled, in a fresh context, and aborts any URL other than `data:` and `about:blank`. Chromium keeps its sandbox. The PDF is stored with the existing S3 helper. `GET /proposals/:id/pdf` streams it. The builder previews it with pdf.js.
- Routes: `POST /estimates/:id/proposals`, `GET /estimates/:id/proposals`, `GET /jobs/:id/proposals`, `GET/PATCH /proposals/:id`, `POST /proposals/:id/render`, `GET /proposals/:id/pdf`, `GET/POST /proposal-templates`, `PATCH /proposal-templates/:id`. Mutations write `audit_log`. Office can read and cannot write. The proposal JSON hides cost and margin.
- The estimate editor links to the builder when the estimate is ready or sent. Playwright covers create, save, render, and a visible preview. `pnpm test` covers a 40-line render under 10 seconds, the attribution text, and the missing cost. `pnpm test:proposals` covers the pin, the token hash, office cost hiding, and cross-tenant row security. No Dropbox Sign account, call, or key. The spec files were not edited.

### Spec 04 part 3 — Holes, snap, undo, parcels, and export

- Hole, split, and merge edit the polygon the measurement routes already store. A hole is an interior ring, so the live area drops before save and the server still writes `deductions`. Snap is a Terra Draw toggle. Undo and redo are an editor snapshot stack for create, vertex edit, delete, and re-tag, plus hole, split, and merge. A saved delete is local until save. Save calls `DELETE /measurements/:id` for each persisted id that left the map, then PUTs the rest. Undo before that save leaves the row in place. ADR 0017. No migration.
- The quantity summary toggles sum and union per item. A save shows the server's self-intersection corrections and same-item overlap warnings.
- `GET /locations/:id/parcels?bbox=` lists cached parcels that intersect the bbox and sit within 2 km of the location, capped at 50. The editor can select more than one as a reference overlay. Measurements are not clipped. The fixture parcel adapter also returns the east and west lots. The subject parcel id is unchanged.
- `GET /takeoffs/:id/export?format=geojson` is a FeatureCollection plus imagery provider, name, capture date, GSD, and attribution. `format=png` is a schematic site map rendered in the API with Node `zlib`. The stamp is drawn and stored in PNG text. It does not read a COG and does not call Google, Mapbox, or TiTiler. `renderSiteMap` is the function proposals can reuse.
- Above 2,000 features the editor paints a simplified overlay and pauses drawing. `GET /takeoffs/:id/measurements/tiles/:z/:x/:y` returns GeoJSON for one Web Mercator tile, at most 500 features, and returns 429 after 30 calls in 10 seconds for that workspace in that process.
- Playwright covers a hole that reduces area and undoes, undo and redo of a create, a vertex edit, a delete, and a re-tag, and selecting two parcels. A hole and its undo keep `source = ai_assist` on an accepted assist polygon. The spec files were not edited.

### Spec 05 part 2 — Assist acceptance in the editor

- `GET /detections/:id`, `POST /detections/:id/accept`, and `POST /detections/:id/reject` review a succeeded run. Accept inserts area measurements with `source = ai_assist` and leaves every other measurement as it was. A review that keeps every draft is `accepted_all`. A review that leaves any draft, including discarding all of them, is `accepted_partial`. A second review is 409. Each mutation writes one `audit_log` row. ADR 0018. No new migration: `0012` already has the statuses and `accepted_measurement_id`. Migration `0014` stays unused.
- The editor shows Assist, positive and negative points, a box drag, a working state, a dashed draft layer, and Accept / Refine / Discard when `workspace.features.ai_assist` is true. The controls are absent when it is false. The API still requires `GROUNDWORK_AI_ASSIST=1`. Refine starts a new assist request and rejects the previous run. Accept loads the new measurement on the existing map.
- `pnpm test:takeoff` covers accept, reject, the state machine, and a cross-tenant 404. Playwright covers the hidden controls and prompt, refine, accept, then a vertex edit, using the mock CV service. The e2e job installs the CV and imagery venvs and starts the mock. No model is downloaded.

### Spec 07 part 2 — Quantity sync, versions, and the estimate editor

- `GET /estimates/:id/quantity-diff` lists added, removed, and changed takeoff items with the old and new quantity in the item's default unit. The new quantity is the newest takeoff in the lineage, including after `final -> draft` clones a row. A non-draft returns 409. ADR 0019. No new migration.
- `POST /estimates/:id/apply-quantities` updates only the accepted lines, appends items that were added, deletes lines for items that were removed, and sums totals again. Other lines keep their `updated_at`. The estimate then points at the lineage head. A non-draft returns 409.
- `POST /estimates/:id/versions` copies the estimate as the next version in draft. `ready` and `sent` become `superseded`. A draft stays a draft. The previous snapshot is not rewritten. `GET /jobs/:id/estimates` lists the versions without cost or margin.
- The job page links to the estimate editor. Lines are grouped by takeoff item. Variable overrides, a manual line, and the optional toggle save through the existing line routes. Flagged lines warn that ready is blocked. The totals panel hides cost and margin without `catalog.manage`. Sync and versions are a dialog and a drawer. Mark ready uses the existing transition.
- Mutations write `audit_log` without cost or margin. Playwright covers create, override, a manual line, the optional toggle, the sync dialog, a new version, and mark ready. The spec files were not edited.

### Spec 04 part 2 — Takeoff editor

- The job page has a Takeoffs tab. New takeoff creates an aerial takeoff on the first license-cleared capture and opens `/jobs/$jobId/takeoffs/$takeoffId`. The editor is loaded lazily so MapLibre and Terra Draw stay out of the office bundle. `/catalog/takeoff` is still the takeoff-item screen. ADR 0014.
- The map draws polygon, line, and point measurements and an unsaved ruler. Live area and length use Turf. Save calls `PUT /takeoffs/:id/measurements`, then the quantity summary shows the server sum and union. The parcel outline is a reference and is not a measurement.
- The imagery picker lists captures from `GET /imagery/captures?locationId=` (Helene, then NC Ortho, then NAIP) with source, date, GSD, leaf, attribution, and the API warnings. Switching after a measurement asks first and sends `confirm: true`. No allowed capture disables New takeoff. Google, Mapbox, and Orthoimagery Latest are not options and are not tile URLs.
- `GET /jobs/:id/takeoffs` lists the latest version of each lineage, newest first. The Takeoffs tab reads that list. Playwright covers drawing and save, the age warning and attribution, the block when the site has no capture, and the NAIP banner. The spec files were not edited.
- The map becomes ready from a local style with no glyphs, sprite, or tile request. Imagery is added after `load`. A tile error stays on the page log and does not block drawing. If the map does not start, the page says so.

### Spec 07 part 1 — Takeoff-to-estimate engine

- Added `0011_estimating.sql` for `estimate` and `line_item`. Tenant row security is forced. `groundwork_app` is the only grantee. ADR 0015. The estimate points at `takeoff.id`.
- `Estimate.status` lives in `packages/shared`. `draft -> ready -> sent -> accepted`, `ready -> draft`, and `ready|sent -> superseded`. Leaving draft writes `snapshot`. A flagged or unresolved line blocks `ready` with 409.
- `packages/pricing` prices a recipe component through `previewRecipe`, rounds each line half-even to cents, and sums those cents. Optional lines stay out of the headline totals. A blank material tax code is `materials`. `tax_rate` is a fraction. Markup and overhead are percents.
- Added estimate and line routes. Generation reads the active recipe and pins `recipe_id` plus `recipe_version`. A variable patch reprices that line. Recalculate reprices a draft from the pinned component and the current catalog cost, and skips a line whose money did not change. `GET` of a non-draft estimate returns the snapshot. `template_id` is 400.
- The first estimate number in a workspace is `E-1001`. A negative line needs `catalog.manage`. Roles without that token do not receive cost or margin fields. Mutations write `audit_log` without those fields.
- CI runs `pnpm test:estimating` in the `db` job. The tests cover the measurement's cents against `linesFromGroups`, a variable override that leaves the other line's `updated_at` alone, a ready snapshot after a recipe edit and a catalog cost change, office cost hiding, the flagged 409, and cross-tenant row security.
- Recorded the spec gaps in `docs/specs/OPEN-QUESTIONS.md`. The spec files were not edited.

### Spec 05 part 1 — CV contract, chip crop, and mock SAM adapter

- Added `0012_detection.sql` for `detection_run` and `detection_feature`. Tenant row security is forced. `groundwork_app` is the only grantee. `usage_event` from `0001` is the usage log (`kind = cv_infer`). ADR 0016.
- `DetectionRun` lives in `packages/shared`. `queued -> running -> succeeded | failed | cancelled`, then `succeeded -> accepted_partial | accepted_all`. A failed run is not restarted on the same row.
- `services/cv` serves `POST /segment/prompt` and a classes stub. `CV_BACKEND=mock` is deterministic and spends nothing. `CV_BACKEND=sam2` raises before importing torch. Dependencies are hashed pins from `pip-compile`.
- `POST /takeoffs/:id/assist` is off unless `GROUNDWORK_AI_ASSIST=1` and `workspace.features.ai_assist` is true. It reuses `requireMeasurableCapture` (403 for Google, Mapbox, viewing, and unverified captures), refuses a site the chosen capture does not cover, crops the COG from MinIO, simplifies, georeferences to EPSG:4326, clips to the site, and drops polygons under 2 m². The same idempotency key and body replay the run.
- CI runs the CV contract tests, the chip-crop unittest, and `pnpm test:assist` on the imagery job. `pnpm check` does not start Postgres.
- Recorded the spec gaps in `docs/specs/OPEN-QUESTIONS.md`. The spec files were not edited.

### Spec 06 part 2 — Catalog grid, recipe builder, and starter pack

- The office catalog screen has a tab per kind, an inline grid, and a detail drawer. Arrow keys move between cells. Roles without `catalog.manage` do not see the unit cost column, and the grid is read only for them.
- CSV import previews SKU adds and updates before apply. Export downloads the same columns the API already writes.
- Takeoff items can be added and edited (name, measure kind, default unit, color, category).
- The recipe builder edits the input unit, variables, and component formulas. `POST /formula/validate` reports the error and its position next to the formula. A test quantity calls `POST /cost-recipes/:id/preview`. Saving an active recipe opens version n+1 as a draft and leaves the previous version as it was. Activating a draft uses the existing transition.
- `db/seed/starter-pack.json` is a clean-room paving and landscaping pack. `POST /catalog-items/starter-pack` inserts it for the current workspace and skips rows that are already there. Recipes start as drafts. ADR 0011.
- Playwright covers formula validation, live preview, versioning, the CSV diff, and an office member versus an estimator on unit cost.

### Spec 04 part 1 — Takeoff and measurement model

- Added `0009_takeoff.sql` for `takeoff` and `measurement`. Tenant row security is forced. `groundwork_app` is the only grantee. `takeoff_item` from `0006` is referenced and is not recreated. ADR 0013.
- `Takeoff.status` lives in `packages/shared`. `draft -> in_review -> final`. `final -> draft` inserts version n+1, copies measurements, and leaves the old row read-only. Any other change is 409.
- Extended `packages/geo` with Turf geodesic area, length, and rectangle helpers. Display rounding uses the existing integer ratios and `decimal.js`: ft² to 1, yd² to 0.1, ft to 1, acres to 0.001. Stored `value_m2` and `value_m` stay `numeric(14,4)`.
- Added takeoff and measurement routes. Creating an aerial takeoff is 403 when the source has `allows_tracing = false` or `verified_at` is null, and 409 when the capture is not `ready`. Changing the capture after measurements exist requires `confirm: true`. Bulk PUT upserts by client id, recomputes geography area and length, reports a self-intersection correction, and flags same-item overlaps. The summary returns the sum and the union per takeoff item.
- CI runs `pnpm test:takeoff` in the `db` job. The PostGIS tests cover the latitude sweep, the 20 ft hole, geodesic length, a 500-feature save, the summary, the imagery 403, and cross-tenant row security.
- Recorded the spec gaps in `docs/specs/OPEN-QUESTIONS.md`. The spec files were not edited.

### Ticket 03 — CRM and jobs UI

- Office pipeline board for Lead, Estimating, Proposed, Won, and Lost. Column counts and bid totals come from `GET /pipeline/summary`. A card can be dragged, and Move changes the stage from the keyboard. Lost asks for a reason. A 409 stays on the screen as an alert and the card does not move.
- Jobs list filters by stage, owner, updated date, and tag. The search box calls `GET /search`.
- Address-first job create looks up `/locations/resolve`, fills the job name from the street, and creates or picks a client. An ungeocodable address can take a pin or typed coordinates. Duplicate warnings from the create response show on the job.
- Job detail shows number, stage, client, site, bid value, and owner. Tabs cover overview, files and photos, notes and tasks, and activity. Takeoffs, estimates, and proposals are links. Photos upload through the presigned PUT and render from a presigned GET.
- Clients list and detail (contacts, locations, jobs). Location detail draws the point and parcel on a MapLibre map. The only raster source is the seeded `fixture_rgbir` capture. The map is context, not a measurement.
- `GET /jobs/:id/activity` reads `audit_log`. File responses include `download_url`. The e2e job starts MinIO, then runs the bucket init on its own, so the presigned PUT can store the file. `docker compose up --wait` fails that one-shot after it exits 0. MinIO's default API CORS already allows the office origin; `mc cors set` returns 501 against this server. A document request for `/jobs/:id` stays in the office app. Playwright covers create, lost reason, the illegal transition, upload, and search.
- Recorded the activity and download-URL gap in `docs/specs/OPEN-QUESTIONS.md`. The spec files were not edited.

### Ticket 03 — CRM and jobs API

- Added `0005_crm_jobs.sql` for `client`, `contact`, `location`, `job`, `job_note`, `job_task`, `job_file`, and the global `parcel_cache`. Tenant tables force row security. Grants are to `groundwork_app` only. ADR 0009. Imagery has no `location_id` column. `GET /imagery/captures?locationId=` reads the location point and returns 404 when that point is missing.
- Job stage changes go through `packages/shared`. Illegal transitions, a missing lost reason, and won without `jobs.force_won` return 409 problem+json. Owner and admin hold that token. Every change writes `audit_log` with the actor and the reason. The first job number in a workspace is `J-1001`.
- Fixture geocoder and parcel adapters answer without the network or an API key. Parcel hits are cached. Creating a client warns on a duplicate email or phone and still creates the row.
- Added the CRM and jobs routes, including search and the pipeline summary. Presigned file uploads use the existing MinIO adapter. CI runs `pnpm test:crm` in the `db` job.
- Recorded the spec gaps in `docs/specs/OPEN-QUESTIONS.md`. The spec files were not edited.

### Spec 06 part 1 — Catalog, cost recipes, and the formula engine

- Added `packages/pricing`, a recursive-descent formula parser and evaluator. Operators are `+ - * / ^` and comparisons. Functions are `ceil`, `floor`, `round`, `min`, `max`, and `if`. Built-in takeoff variables come from the input unit. `decimal.js` keeps the math exact. Half-even rounding is only at integer cents and inside `round`. The parser does not call `eval` or `Function`. A complexity cap stops a hostile formula inside 50 ms.
- Added the measure-unit table to `packages/geo`. Factors are exact integer ratios. One international foot is 0.3048 m. A square yard is nine square feet. An acre is 43,560 square feet.
- Added migration `0006_catalog_recipes.sql` for `takeoff_item`, `catalog_item`, `cost_recipe`, and `recipe_component`. Tenant row security is forced. `groundwork_app` is the only grantee. There is no foreign key to `job` or `location`. ADR 0010.
- Added the cost-recipe state machine. `draft -> active -> archived`. An edit of an active recipe creates the next version as a draft, and activating that draft archives the previous one. Anything else is 409.
- Added the catalog, takeoff item, recipe, preview, and formula routes. CSV import upserts by SKU and can return a diff without writing. Linking a recipe to a takeoff item of a different measure kind is 409. Deleting a catalog item that a component uses archives it. Roles without `catalog.manage` do not receive costs. `catalog.manage` was already seeded in `0002`.
- `GET /catalog-items` is no longer the visibility fixture. The visibility rule is unchanged.
- Scripts that load the API build `@groundwork/api`'s workspace dependencies first, the same way they already built `@groundwork/shared`.

### Imagery ingest

- Added `0004_imagery_ingest.sql` for `imagery_ingest_job` and the capture status trigger. `groundwork_app` can write a global imagery row only while `app.imagery_admin` is `on` for that transaction. ADR 0008.
- Added `services/imagery-ingest`. It converts the committed 4-band fixture GeoTIFF to a COG. NC ortho, Helene 2025, and NAIP download one configured HTTPS GeoTIFF only when the live-fetch env vars are set. CI does not set them.
- Added `POST /imagery/ingest`, `GET /imagery/ingest/:jobId`, and `GET/POST/PATCH /admin/imagery-sources`. The caller needs a session, an active membership, and the `owner` or `admin` role. Other roles get 403. All five routes are tagged `tenant-header`, so a session that is not a member gets 404. Illegal capture transitions return 409.
- The office app has an Imagery screen for owner and admin. The Python unit tests run in `check`. The imagery CI job runs the fixture ingest through MinIO and TiTiler. Recorded the spec gaps in `docs/specs/OPEN-QUESTIONS.md`. The spec files were not edited.

### Ticket 02 — Auth and workspaces

- Added `0002_auth_workspaces.sql` for `app_user`, `workspace`, the six system roles, sessions, and invites. Better Auth's organization is the workspace. ADR 0007. Primary keys the library compares are text UUIDv7s. `groundwork_auth` is the sign-up connection and cannot be assumed by `groundwork_app`.
- Wired email and password, magic links, and invites. Google is off unless both client env vars are set. Unset SMTP logs the message outside production. Mailpit remains the local catcher.
- Member transitions, the 7-day invite, and last-owner protection live in `packages/shared`. Illegal changes return 409. Disabling a member deletes that user's sessions immediately.
- Tenant routes return 404 for a session that is not an active member. `GET /catalog-items` is a fixture that hides `unit_cost_cents` without `catalog.manage`.
- Replaced `stubImageryAuth`. `/imagery/*` requires the same session and membership check. `x-workspace-id` still names the workspace.
- The office app can sign up, create a workspace, switch workspaces, edit settings, invite members, and read the role list. Playwright covers the keyboard sign-up path. CI runs the auth tests in the `db` job and Playwright in `e2e`. Playwright is 1.65 so Chromium's system dependencies install on the Ubuntu 26.04 runner.
- `groundwork_auth` is `NOSUPERUSER NOBYPASSRLS`. `groundwork_app` cannot assume that role and has no privilege on `session`, `account`, or `verification`. The sign-in pool is the one handed to Better Auth.
- Recorded the spec gaps in `docs/specs/OPEN-QUESTIONS.md`. The spec files were not edited.

### Imagery registry and TiTiler

- Added `0003_imagery.sql` for `imagery_source` and `imagery_capture`. Global rows are readable under the null-workspace policy. The app role cannot write them. ADR 0006.
- Seeded the NC Helene 2025, NC ortho, and NAIP rows, plus blocked Google, Mapbox, and Orthoimagery_Latest rows. Committed a synthetic 4-band fixture COG. Tests load it into MinIO. No state service is called.
- Added the TiTiler app in `services/tiles` and wired it into `docker-compose.yml` in place of the unguarded placeholder. XYZ tiles come from the bucket. `allows_tracing = false` or a null `verified_at` returns 403 from the API and from TiTiler.
- Added `GET /imagery/captures` and `GET /imagery/tiles/:captureId/{z}/{x}/{y}`. The tile route proxies a 60-second signed URL and writes an `imagery_tile` usage event. The first cut used `stubImageryAuth`. Ticket 02 replaced that with the session check.
- CI runs the Python guard tests in `check` and an imagery job that renders the fixture tile. Recorded the spec gaps in `docs/specs/OPEN-QUESTIONS.md`. The spec files were not edited.
- Corrected the amd64 `mc` checksum used by the bucket-init image. It was one hex digit off the published `RELEASE.2025-08-13T08-35-41Z` binary, so the imagery job could not build `minio-init`.

### Ticket 2 — Local infra, database, and office shell

- Added `docker-compose.yml` for PostGIS `16-3.4`, MinIO (built from the GitHub release because Docker Hub no longer serves the image), bucket init, Mailpit `v1.34.0`, and upstream TiTiler `2.0.5` as a placeholder with no fixture COG and no `allows_tracing` gate. ADR 0005.
- Added a SQL migration runner (`pnpm db:migrate`, idempotent, with `pnpm db:migrate:down`). The first migration enables `postgis`, `pgcrypto`, and `citext`, and creates `counters`, `file`, `event_log`, `audit_log`, and `usage_event`.
- Tenant tables force row level security. The app role `groundwork_app` is not a superuser and does not bypass row security. `withWorkspaceContext` sets `app.workspace_id` for one transaction. RLS tests cover an unset workspace, a blank setting, and workspace A versus workspace B.
- Added a `pg-boss` worker entrypoint, an S3/MinIO presigned upload adapter, pino redaction, and an OpenTelemetry hook that stays off until an OTLP endpoint is set.
- Extended the existing problem+json handler with `ProblemError`. Built the office navigation shell (Radix navigation menu and dialog, arrow keys, skip link) on `@groundwork/ui`.
- CI keeps `check` and adds a PostGIS job that migrates twice and runs the RLS tests.
- Recorded the spec gaps this slice hit in `docs/specs/OPEN-QUESTIONS.md` and pointed them at ADR 0005. The spec files were not edited.

### Ticket 1 — Monorepo layout and CI

- Pinned Node 24 LTS in ADR 0004. `.nvmrc` is `24`. `engines.node` is `>=24 <25`. `packageManager` is pnpm 10.34.9.
- Added pnpm workspaces, Turborepo, shared ESLint (flat config), Prettier, TypeScript, and Vitest. `pnpm check` runs lint, typecheck, test, and build.
- Added GitHub Actions CI. It checks out the repo, installs pnpm, sets up Node from `.nvmrc` with the pnpm cache, then runs `pnpm install --frozen-lockfile` and `pnpm check` on pull requests and on pushes to `main`. The workflow permission is `contents: read`.
- Added `@groundwork/shared` (RFC 9457 problem+json, base enums, UUIDv7 and human-number helpers), placeholder geo, pricing, and pdf-templates packages, and `@groundwork/ui` (Tailwind tokens, a Radix Slot button, and the app shell).
- Added `apps/api` (Fastify, zod type provider, `/healthz`, `/openapi.json`, problem+json on 404 and on validation errors) and `apps/web` (React 18, Vite, TanStack Router, TanStack Query, Tailwind).
- Added README placeholders for `db/migrations`, `db/seed`, `services/cv`, `services/tiles`, `services/imagery-ingest`, and `apps/crew`.
- Marked the Node 22 versus 24 line in `docs/specs/OPEN-QUESTIONS.md` resolved by ADR 0004. The spec files still say Node 22.

### Ticket 0 — Agent rules and preferences

- Added `AGENTS.md` with the standing rules for every coding agent: one ticket per branch and draft PR, no merge by the agent, tests as the gate, a public repo with no secrets, WCAG AA, the clean-room rule, and the builder rules from the specs.
- Recorded the stack (ADR 0001), Better Auth with the organizations plugin (ADR 0002), and Dropbox Sign behind a `SignatureProvider` interface (ADR 0003). Hosting stays planned only.
- Added the build specs under `docs/specs/` and listed known spec gaps in `docs/specs/OPEN-QUESTIONS.md` without resolving them.
- Added `STATUS.md`, this changelog, the ADR and handoff templates, `.gitignore`, `.editorconfig`, empty `.env.example` placeholders, and `LICENSE-TBD.md`.
