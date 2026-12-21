# ADR 0028: Cross-sheet totals and estimate source

## Status

Accepted (2026-12-21)

## Context

Issue #37 asks for totals across every sheet of a plan-set takeoff, estimate lines filled from those totals, and a way to open the markups behind an estimate line. `GET /takeoffs/:id/summary` already sums `value_m2`, `value_m`, and `count` for every measurement on the takeoff, including sheet rows. It does not say which sheet contributed. `POST /jobs/:id/estimates` with `from_takeoff_id` already prices every measurement through the active recipe and stores `line_item.measurement_ids`. A count does not depend on scale, and a scale change was rewriting `count` to 1.

## Decision

`GET /takeoffs/:id/summary` adds `sheets` on each item. Each entry is one plan sheet that has measurements for that item: sheet id, name, page index, the subtotal, display quantities, and the measurement ids. Aerial and field items send an empty array. Union stays the geography union and ignores sheet geometry. The OpenAPI field is optional so `info.version` stays `0.0.0`. The handler always sends the array.

Show source is a link from an estimate line that has measurement ids. The link opens `/jobs/:jobId/takeoffs/:takeoffId?markups=`. The plan-set page highlights those markups, lists the sheets that contain them, and zooms to the ones on the open sheet. There is no new lookup route. Row security on `measurement`, `planset_sheet`, and `line_item` is the source lookup.

`recomputeSheetMeasurements` skips `kind = 'count'`. Area and length are rewritten from the new scale. A stored count greater than 1 stays.

## Alternatives

- A separate sheet-summary route. Rejected. The aerial summary and the plan-set panel stay on one response.
- A route that returns geometries for an estimate line. Rejected. The takeoff measurement collection already returns `sheet_geom` under row security.
- Recompute a count from the point geometry. Rejected. A point has no scale, and the stored count can be greater than one.

## Consequences

Changing a confirmed scale still requires `confirm_recalc`. The office preset control sends that flag when the sheet is already confirmed, and the summary refetches. The map editor ignores `markups` and does not highlight an aerial line. Viewports, schedule extraction, and marked-up export stay in issue #38.

## References

- `docs/specs/12-plan-set-takeoff.md`
- `docs/specs/07-estimating.md`
- `docs/adr/0019-estimate-sync-and-versions.md`
- `docs/adr/0027-sheet-markup.md`
- Issue #37
