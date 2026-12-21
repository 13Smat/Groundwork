# ADR 0029: Local schedule text extraction

## Status

Accepted (2026-12-21)

## Context

Issue #38 asks for schedule rows from a plan sheet's selectable text layer. Spec 12 lists plant-schedule extraction as later work and pairs it with OCR. This slice implements the text-layer half only. OCR stays out.

The PDF is already parsed locally with pdf.js. A text item's transform and width give a position in PDF user space. A scanned page has no text operators.

A schedule quantity is a count. Sheet measurements require a confirmed scale and a sheet that is not marked not to scale. A plant count does not use that scale. Counts already survive a scale change (ADR 0028). Field quantities already store a measurement with both geometries empty (ADR 0025).

Nothing from a schedule should enter `measurement` or an estimate until an estimator accepts the row.

## Decision

- Read text positions with pdf.js `getTextContent` in the API worker. Cluster them into lines and columns in `packages/shared`. The browser highlights a stored box. It does not parse the table again.
- Store one `schedule_extraction` per sheet and one `schedule_draft` per suggested row. Both force row security on `workspace_id`. A final takeoff rejects writes with the same read-only detail as other takeoff writes.
- A page with no text items is `no_text_layer` and the message is `no text layer`. No OCR and no outbound call.
- A header with two quantity columns, overlapping header boxes, or a rotated header glyph is `needs_review` and stores no rows. A row that is missing a name, missing a quantity, or not a whole count stays visible and is flagged.
- Name matching is exact after lowercasing and stripping non-alphanumeric characters. One count takeoff item matches. Any other collision is flagged and does not attach. A catalog hit is recorded and does not create a recipe.
- Accepting a draft locks the row and inserts one `count` measurement with `geom`, `sheet_id`, and `sheet_geom` all null and `source` `manual`. A second accept of the same row returns 409 and does not insert another count. The draft keeps the sheet id and the source box. Re-extract, reopen, and reprocess match that box, so an edited name or quantity and a dismissed row are not extracted again. Reopening a final takeoff copies the schedule extraction and draft rows onto the new version.
- Creating a takeoff item on accept requires `catalog.manage`. The new item is a count with unit `ea`.

## Alternatives

- Store the accepted count as a sheet point. Rejected because the sheet scale trigger would block a count that does not use scale, including on a sheet marked not to scale.
- Add `schedule` to `measurement.source`. Rejected. The measurement source set stays `manual`, `ai_assist`, and `ai_auto`. The draft table is the schedule record.
- Fuzzy name matching. Rejected. A wrong item is worse than a row the estimator confirms.
- Guess a quantity when two quantity columns are present. Rejected. The page is flagged and the rows are not stored.

## Consequences

- Accepted counts show in the takeoff summary and in estimate prefill. They do not appear in the sheet breakdown, and Show source does not zoom to the row, because the measurement has no `sheet_geom`. The draft box is the highlight while the row is still on screen.
- Spec 12 still lists this extraction as later work. Issue #38 is the contract for the text-layer half. The spec files were not edited. The gap is recorded in `docs/specs/OPEN-QUESTIONS.md`.
- Viewports, a per-measurement depth override, marked-up sheet export, and CSV export stay in issue #38. OCR stays out of this slice.

## References

- Issue #38
- [ADR 0025](0025-field-quantities.md)
- [ADR 0026](0026-planset-sheet-scale.md)
- [ADR 0027](0027-sheet-markup.md)
- [ADR 0028](0028-cross-sheet-totals.md)
- `docs/specs/12-plan-set-takeoff.md`
