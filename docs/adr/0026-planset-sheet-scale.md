# ADR 0026: Plan-set sheets, local PDF viewing, and scale calibration

## Status

Accepted (2026-12-21)

## Context

Spec 12 part 1 stores each PDF page as a sheet, shows it in a local viewer, and requires a confirmed scale before measuring. Spec 01 sketches `planset_sheet` with `scale_source` values `calibrated`, `title_block`, and `user`, and it does not name the unit of `scale_units_per_pt`. Issue #35 names `calibration`, `preset`, `text_suggestion`, and `copied`. Plan PDFs must stay on this origin and in our storage. No cloud AI, OCR, or CDN may receive a customer PDF, its pages, text, or thumbnails.

Issue #35 also asks whether sheets that receive a copied scale stay unconfirmed, or whether the apply dialog may confirm them in the same step.

## Decision

Migration `0020_planset_sheet.sql` adds `planset_sheet` and the takeoff columns `planset_file_id`, `planset_status`, and `planset_error`. `0007`, `0008`, `0010`, and `0013` through `0015` stay reserved. `scale_source` uses the issue #35 names. `scale_units_per_pt` is meters per PDF point. Display converts at the edge.

Processing runs in our pg-boss worker with pdf.js in Node. The browser viewer loads the same PDF from our API. pdf.js worker, fonts, and cmaps are served from the app bundle and `/pdfjs`. Password-protected PDFs are rejected. Rotated pages and non-square user units are normalized through the pdf.js viewport. Vector versus raster uses `getOperatorList`. Mixed pages are stored as `mixed` and treated as raster for later snapping.

A text-layer scale is a suggestion and stays unverified. Two-point calibration confirms the sheet. A preset stays suggested until the user confirms it. Apply-to-sheets copies the scale as `copied` and leaves each target `suggested`, unless the dialog sends that sheet id in `confirm_sheet_ids`. Changing a confirmed scale requires `confirm_recalc: true`. Sheet measurements are not stored until part 2; the recompute hook returns before and after totals for any quantities the caller passes.

## Alternatives

- Keep the spec 01 `scale_source` names. Rejected for this slice because issue #35 is the ticket contract, and the four names record how the number was obtained.
- Store feet per PDF point. Rejected. Domain storage is metric.
- Confirm every copied sheet automatically. Rejected. A copied scale can be wrong on a half-size print. The dialog may still confirm selected sheets in the same step.
- Load pdf.js worker, fonts, or cmaps from a CDN. Rejected. The hard rule is that PDF content and the viewer assets stay local.

## Consequences

`GET /sheets/:id/render` and `GET /sheets/:id/vectors` wait for later parts. Drawing, totals, and estimate prefill are issues #36 and #37. Viewports and OCR are #38. Node thumbnail rendering of raster image paints crashed `@napi-rs/canvas` on this runtime, so raster and mixed pages get a labeled preview thumbnail. The browser still draws the real page with pdf.js.

Spec 01 `scale_source` names and the missing unit remain listed in `docs/specs/OPEN-QUESTIONS.md`.

## References

- `docs/specs/12-plan-set-takeoff.md`
- `docs/specs/01-data-model.md`
- `db/migrations/0020_planset_sheet.sql`
- Issue #35
