# ADR 0027: Sheet measurements, flattened curves, and local sheet markup

## Status

Accepted (2026-12-21)

## Context

Issue #36 stores measurements on a confirmed plan sheet and computes real-unit quantities from PDF points and `scale_units_per_pt`. Spec 01 says a measurement has exactly one of `geom` or `sheet_geom`, and `sheet_geom` has no SRID. ADR 0025 already stores typed field quantities with neither geometry. Spec 01 does not name a column for curve control points. Spec 12 lists `GET /sheets/:id/vectors` and `GET /sheets/:id/render`. Issue #36 requires vector snapping and a measured pan/zoom budget.

## Decision

Migration `0021_sheet_measurement.sql` adds `measurement.sheet_id`, `sheet_geom`, and `sheet_curves`. A drawn sheet row has `geom` null. A field row still has all three empty. `sheet_geom` is stored with SRID 0. The server flattens curves (16 samples per segment), subtracts cutout rings, and writes `value_m2` or `value_m` from page units times the sheet scale. `PUT /takeoffs/:id/measurements` on a plan-set takeoff accepts `sheet_id` and `sheet_geom`. Writes return 409 when the takeoff is final, the sheet scale is not confirmed, or the sheet is NTS.

The office viewer draws an SVG overlay on the pdf.js canvas. Vector snap reads the local operator list. Raster and mixed pages snap only to existing measurements. Pan and zoom use a CSS transform of the current page. Off-screen sheets stay unrendered. On a synthetic 80-page ARCH E set the measured pan/zoom sample was a median of 238 ms and a p95 of 309 ms, under the 1,500 ms budget.

`GET /sheets/:id/vectors` and `GET /sheets/:id/render` stay unimplemented. Snapping and viewing stay in the browser with the PDF already loaded from our API.

## Alternatives

- Store only flattened geometry. Rejected. Issue #36 requires curves to stay editable.
- Compute sheet area with PostGIS geography. Rejected. Page coordinates are not lon/lat.
- Add the spec 12 vector and render routes in this slice. Rejected. The browser already has the page, and those routes were left for later in ADR 0026.

## Consequences

Cross-sheet totals and estimate prefill stay in issue #37. Viewports and export stay in #38. Reopening a final plan-set takeoff copies sheets onto the new version so sheet measurements keep a sheet on that takeoff.

The XOR in spec 01 still does not describe field quantities. That gap stays in `docs/specs/OPEN-QUESTIONS.md`.

## References

- `docs/specs/12-plan-set-takeoff.md`
- `docs/specs/01-data-model.md`
- `db/migrations/0021_sheet_measurement.sql`
- Issue #36
