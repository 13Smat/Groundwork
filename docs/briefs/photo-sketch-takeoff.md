Ticket: #25

> **Revised 2026-11-29 per Andy's decisions.** The original Notion ticket planned for xAI to read the sketch. That is cancelled: (a) customer photos must not go to xAI or any cloud AI, so the MVP is photo attach + side-by-side manual entry, and local OCR is a separate spike issue; (b) areas, lengths and counts only, with no depth/thickness or cut-outs; (c) sample sketch photos from Andy's brother are pending. The full brief is also prepared for the repo at `docs/briefs/photo-sketch-takeoff.md`.
>
> Original Notion title: *Groundwork: Photo-to-Takeoff 1 — Read Measurements from a Sketch Photo (flagged)*

**Phase:** MVP add-on · **Effort:** ~3–5 person-days (estimate) · **Depends on:** the manual measurement entry PR (in flight; reuse its no-map measurement path, do not redesign it) · **Spec:** builds on `docs/specs/04-map-takeoff-manual.md`, `docs/specs/07-estimating.md`, ADR 0013/0016/0018/0019. Adds an ADR and `docs/specs/OPEN-QUESTIONS.md` entries.

Andy, 2026-11-29: "We should be able to let them upload an image of the measurement and make our plan off of that as well."

## Decisions (Andy, 2026-11-29). These replace the earlier xAI design.

1. **No cloud AI.** Customer sketch photos must not be sent to xAI or any other cloud AI or OCR service. The MVP is photo attach plus side-by-side manual entry. Automatic reading of the sketch is a separate spike (on-device or local OCR feasibility) and is not part of this ticket.
2. **Areas, lengths and counts only.** No depth or thickness (asphalt or stone tonnage) and no "minus" cut-outs in v1.
3. **Sample photos are pending.** Andy is asking his brother for 3–5 real sketch photos with client names covered. Until they arrive, use synthetic sketches we create ourselves for tests and screenshots.

## Problem

The contractor measures on site with a tape or wheel and writes the numbers on a sketch or notepad, like "Drive 40 x 12", an L-shape, "curb 85 ft" or "6 bollards". Aerial imagery doesn't matter to him. Today he has to retype every number with the paper next to him. This ticket lets him attach a photo of the sketch to the takeoff and type the numbers in while the photo sits right beside the entry form. The photo stays on the job as the record of where the numbers came from.

## Non-negotiables

- **No photo leaves Groundwork's own storage.** No calls to xAI, OpenAI, Google Vision, AWS Textract or any other external AI or OCR API. No new SDKs or env vars for them. CI keeps a no-network guard, so any outbound host other than local MinIO or Postgres fails the tests.
- **The human types every number.** Nothing is inferred from the image. Measurements are created only through the manual-entry path.
- **Kinds are `area` (ft²), `length` (ft) and `count` (ea) only.** There are no depth, thickness, volume or tonnage fields and no subtractive (cut-out) shapes.
- The original photo stays attached to the job (`file` + `job_file`) whether or not any rows get entered.
- Photos are never used for model training.

## User flow (MVP)

1. Job → Takeoff (the no-map manual entry screen from the manual-entry PR) → **"Attach sketch photo"**. Or Job → Files and photos → pick a photo → "Enter measurements from this photo".
2. Pick or take a photo (phone camera via `<input type="file" accept="image/*" capture="environment">`). JPEG, PNG or WebP up to 20 MB. HEIC is accepted only if the browser converts it; otherwise show a friendly message.
3. The browser uploads the **original** as a job file through the existing `POST /jobs/:id/files` presign. It also makes a **display copy**, re-encoded in the browser via canvas to JPEG with the long side ≤ 2048 px and EXIF orientation applied. Re-encoding drops EXIF, including GPS, and is the copy shown in the viewer. No new server image dependency is needed.
4. **Side-by-side screen.** On desktop (≥ 1024 px) the photo viewer sits on the left and the manual-entry rows on the right. On tablet or phone, the photo sits in a collapsible, sticky panel above the form, with a "Photo / Rows" toggle under 640 px. The viewer supports pinch or scroll zoom, pan, rotate 90° and full-screen. Zoom and rotation persist for the session.
5. He adds rows with the manual-entry form: label, kind (area, length or count), shape helper and dimensions typed in any feet/inches format. He also picks the takeoff item. The quantity recomputes live.
6. **Save** creates measurements through the manual-entry path. Each measurement records the photo it was entered from (see Data model). The takeoff summary updates, and estimate generate and quantity-diff (ADR 0019) pick the new rows up with no change.
7. The photo can be swapped or removed from the takeoff view. Removing it unlinks it from the takeoff but leaves it in the job's files.

## Shape helpers (pure functions in `packages/geo`, reusing the manual-entry parser)

- **Area:** rectangle L×W; L-shape as the **sum** of sub-rectangles (additive only, no outer − notch); triangle ½·b·h; circle π·r² (diameter accepted).
- **Length:** a single run, or a polyline as the sum of segments ("85 + 40 + 12").
- **Count:** a positive integer.
- Feet/inches parsing: reuse whatever the manual-entry PR ships. If it lacks any of these formats, extend it with tests: `12'6"`, `12' 6"`, `12ft 6in`, `12 ft`, `12.5'`, `150"`, `6 1/2"`, `12'-6"`, curly quotes, `40x12`, `40 X 12`, `40×12`, `40' x 12'6"`, `3.5 m`. Bare numbers mean feet and show a "feet assumed" hint. `12-6` with no marks is ambiguous and must be fixed before saving. Never throw on user input.
- Sanity rules: any dimension > 0 and ≤ 2,000 ft; area ≤ 500,000 ft²; aspect ratio > 100:1 shows a warning (non-blocking).

## Data model (one small migration at most; number = next free at build time)

Main `9b1540f` has migrations through `0018` and ADRs through `0024`. The manual-entry PR will probably take `0019` / ADR `0025`, so expect `0020` / ADR `0026`. Verify before writing and never edit a shipped migration.

- `takeoff_reference_file` (`id`, `workspace_id`, `takeoff_id → takeoff`, `file_id → file`, `display_file_id → file null`, `created_at`, `created_by`, `unique (takeoff_id, file_id)`). This links a takeoff to the photos it was entered from.
- `measurement.reference_file_id uuid null → file`. It's set when a row was entered while a photo was open, and it powers a "from photo" chip in the summary.
- No new `measurement.source` value is needed (rows stay `manual`). If the manual-entry PR's model makes a separate value clearer, flag it in the PR instead of guessing.
- The new table gets `ENABLE` + `FORCE ROW LEVEL SECURITY`, the policy `workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid` with using + with check, a grant to `groundwork_app` only, and indexes on `workspace_id` and the FKs. Add it to the `rls.test`, `schema-audit` and tenant-isolation sweeps.
- If the team decides a migration isn't worth it for the MVP (for example, if `job_file` metadata is enough), record that in the ADR and skip it.

## API (zod at the edges; regenerate `apps/api/openapi.json`)

- `POST /takeoffs/:id/reference-files` `{ file_id, display_file_id? }` → 201. Both files must belong to the takeoff's job and be jpeg/png/webp ≤ 20 MB. Idempotent on `(takeoff_id, file_id)`.
- `GET /takeoffs/:id/reference-files` → the list with 900 s presigned `download_url`s.
- `DELETE /takeoffs/:id/reference-files/:refId` → unlinks the photo and leaves the job file alone.
- The manual-entry create/update routes accept an optional `reference_file_id`, validated to be linked to the same takeoff.
- Cross-tenant → 404. Permission is the same as takeoff write.

## UI

- Radix primitives, ≥ 44 px targets, works one-handed on a phone, WCAG AA, keyboard reachable with visible focus. Run the existing `e2e/a11y.ts` checks.
- Viewer: zoom (buttons + wheel + pinch), pan, rotate, reset and full-screen, with alt text "Sketch photo for <job>".
- The rows form is the manual-entry form, not a copy of it.

## Test plan

- **Unit (geo):** shape helpers (40×12 = 480 ft²; L = 40×12 + 20×10 = 680 ft²; curb 85 ft; polyline 85 + 40 + 12 = 137 ft; circle d = 10 → 78.54 ft²; count 6), sanity rules and any parser additions.
- **Integration (real Postgres + MinIO):** link and unlink a reference photo; idempotent link; cross-workspace = 404; RLS direct-SQL test on the new table; measurement with `reference_file_id` flows into the takeoff summary and `GET /estimates/:id/quantity-diff`; unlink keeps `job_file`; schema-audit + openapi sweep updated.
- **No-network guard:** the test setup stubs global `fetch` to throw for any host other than local MinIO/Postgres. Grep CI for known AI SDK packages as a belt-and-braces check.
- **E2E (Playwright):** attach `driveway-40x12.jpg` (synthetic) → side-by-side view → type "Drive 40 x 12" (area), "Curb 85" (length), "Bollards 6" (count) → save → the summary shows 480 ft², 85 ft and 6 ea → the estimate lines appear. Repeat on a phone viewport. Run the a11y scan.
- **Fixtures:** 3–4 synthetic sketch images we create ourselves. Swap in real ones from Andy's brother when they arrive (with his OK, client info covered).

## Acceptance criteria

- A sketch photo can be attached to a takeoff from the takeoff screen or from Files and photos, and it shows next to the manual-entry form on desktop and phone.
- Rows typed beside the photo become measurements (area, length, count only) that flow into the takeoff summary and estimate quantity-diff unchanged.
- No depth, thickness or cut-out inputs exist anywhere in the flow.
- The original photo stays on the job after save, swap or unlink.
- No outbound call to any AI or OCR service exists in code, config or `.env.example`, and the CI no-network guard passes.
- Any new table has FORCE RLS. Cross-tenant access is 404 and direct SQL is blocked.
- `STATUS.md`, `CHANGELOG.md`, the ADR, the `db/migrations/README.md` line (if a migration was added) and the OPEN-QUESTIONS entries are updated.

## Build order (one branch `cursor/photo-sketch-takeoff-1`, draft PR early, never merge)

1. ADR (next free number) recording the no-cloud-AI decision + OPEN-QUESTIONS entries (HEIC, display-copy size, whether `reference_file_id` is needed).
2. `packages/geo` shape helpers + parser additions + tests.
3. *(after manual-entry merges)* Migration + down, RLS, grants, tests, README line (or the ADR note saying it was skipped).
4. API routes + openapi regen + integration tests.
5. Web: entry points + upload with client-side display copy.
6. Web: side-by-side viewer + responsive layout + manual-entry wiring.
7. E2E (desktop + phone) + a11y + `STATUS.md`/`CHANGELOG.md` + PR write-up.

## MVP vs later

- **MVP:** one or more photos per takeoff, side-by-side manual entry, area/length/count.
- **Separate spike:** on-device or local OCR feasibility (see the spike ticket). Automatic reading only ships if the spike shows it is accurate enough and still keeps photos off cloud services.
- **Later:** depth/thickness into recipe variables (tonnage) · subtractive cut-outs · a to-scale schematic from the dimensions for the proposal PDF · crew-app offline capture (spec 10) · server-side HEIC handling.

## Out of scope

Any cloud AI or OCR service, measuring from photo pixels or photogrammetry, auto-filling rows from the image, depth/thickness, cut-outs, training on customer photos, and any paid hosting or account sign-up.

## Grok Prompt

~~~text
BLOCKED until the manual measurement entry PR is merged to main. Rebase on it and reuse its no-map measurement path; do not redesign it.
Read AGENTS.md, docs/briefs/photo-sketch-takeoff.md (this issue's brief), docs/specs/04-map-takeoff-manual.md, docs/specs/07-estimating.md, ADR 0013/0016/0018/0019, db/migrations/0009_takeoff.sql, and apps/api/src/crm/routes.ts (POST /jobs/:id/files presign) first.
Build "attach a sketch photo -> view it side by side with manual entry -> typed rows become measurements" exactly as the brief says, in its build order, one branch cursor/photo-sketch-takeoff-1, draft PR early, never merge. PR body: Closes #<this issue>.
Hard rules (Andy, 2026-11-29): NO cloud AI or OCR. Never send a photo to xAI or any other external service; add no AI/OCR SDKs, env vars, or keys. Kinds are area, length, and count only: no depth/thickness, no cut-outs. The human types every number; nothing is read from the image. The original photo stays on the job. FORCE RLS on any new table; next free migration/ADR numbers at build time (main 9b1540f: 0019 / ADR 0025 free; the manual-entry PR likely takes them). CI keeps a no-network guard.
Use synthetic sketch fixtures we make ourselves; real samples from Andy's brother are pending.
Update STATUS.md, CHANGELOG.md, an ADR recording the no-cloud-AI decision, db/migrations/README.md (if a migration is added), and docs/specs/OPEN-QUESTIONS.md. Flag spec gaps in the PR instead of guessing.
~~~

## Notes

Phase: MVP add-on | Effort: ~3–5 person-days | Depends on: the manual measurement entry PR (in flight) | No cloud AI (Andy, 2026-11-29) | Areas, lengths and counts only | Sample photos pending from Andy's brother | Move to `stage:ready` after manual entry merges.

<sub>Notion fields at migration (2026-11-29): Status: Not started · Grok Stage: Backlog · Priority: Medium</sub>

Migrated from Notion: https://app.notion.com/p/427d7924246081bba85dcd83d6442a1b
