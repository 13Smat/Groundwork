# ADR 0030: Scale regions and per-measurement depth

## Status

Accepted (2026-12-21)

## Context

Issue #38 part 4b asks for rectangular scale regions on a plan sheet, a depth that can differ per measurement, and a local marked-up sheet plus a measurements CSV. Spec 12 still lists multiple scales on one sheet as later work. The spec files were not edited. ADR 0026 stores one scale on `planset_sheet`. ADR 0027 stores sheet measurements in PDF points and scales them with that sheet scale. ADR 0028 prices a recipe from one canonical quantity per takeoff item. Recipe depth is the variable `depth_in` in inches. `takeoff_item` has no depth column.

A sheet can contain a detail at a different scale from the title block. One takeoff item can cover areas that are paved at different thicknesses. The estimator still needs one recipe line per component, and quantity diff still compares one stored input quantity.

## Decision

A scale region is a row in `sheet_viewport`: a name, an axis-aligned box in PDF points, a priority, and the same scale columns as a sheet. The table forces row security. A final takeoff rejects region writes. Deleting a region sets `measurement.viewport_id` to null and the API recomputes that sheet.

The anchor of a measurement is the centroid of its exterior ring, line vertices, or point. Containing regions are ordered by area ascending, then priority ascending (lower wins, default 0), then id. The walk skips a region that is not confirmed or has no positive scale. The first confirmed positive scale wins. A not-to-scale region stops the walk and the API returns 409 instead of falling through to a larger region. Anything else uses the sheet scale. Counts record `viewport_id` and are not rescaled. An unconfirmed sheet, or a sheet marked not to scale, still blocks every sheet measurement, including one whose anchor sits in a confirmed region.

`measurement.depth_override_in` is inches, null or greater than 0 and at most 1000. Area and length totals do not change because of it. A recipe component whose formula contains `depth_in` is priced from each measurement scaled by `(override or recipe depth) / recipe depth`. `depthWeightedCanonical` assumes that formula is linear in `depth_in`. A formula that squares depth, or otherwise is not linear, is outside this model. A component whose formula does not contain `depth_in` keeps the raw sum, so tack does not grow when asphalt gets thicker. Every line of the item stores the same sync input: the canonical quantity weighted by the first active depth recipe, ordered by name then id, converted to that line's input unit. Quantity diff reads that stored input. Recalculate prices from the measurement rows when any override is set, so a later edit of the line's `depth_in` is not applied twice.

`GET /takeoffs/:id/summary` adds optional `depth_overrides`. `GET /takeoffs/:id/export?format=csv` adds a CSV whose total rows copy the summary quantities, including geometry-less accepted counts. Text cells that start with `=`, `+`, `-`, or `@` are prefixed so a spreadsheet stores them as text. The office exports a marked-up sheet in the browser, where pdf.js already paints vector, raster, and mixed pages, and draws regions, outlines, cutout rings, curves, and labels on that image. `GET /sheets/:id/export` paints a vector page with pdf.js and `@napi-rs/canvas` on this machine. A raster or mixed sheet returns 422, because image paints crash that canvas (ADR 0026). No external API or CDN is used. Counts inside a not-to-scale region keep their `viewport_id` when the sheet is recomputed. They do not depend on scale, so that recompute does not return 409.

Reopening a final takeoff copies regions onto new ids and points the copied measurements at those ids, including `depth_override_in`.

## Alternatives

- Store the region scale only on the measurement. Rejected because renaming, recalibrating, or deleting the region would have nothing left to recompute from.
- Pick the topmost region by creation time. Rejected because a detail drawn inside a site region must win even if the site region was created later. Area, then priority, then id is stable.
- Fall through a not-to-scale region to the next larger scale. Rejected because the estimator marked that box as not measurable.
- Put depth on `takeoff_item`. Rejected because one item is the thing that needs two thicknesses.
- Weight the stored input and run every formula on it. Rejected because a tack formula would change when only asphalt depth changed.
- Render the export through a hosted PDF service. Rejected because plan files stay on this machine.

## Consequences

Creating an unconfirmed region does not change quantities. Confirming it, changing a confirmed scale or box, or deleting a confirmed region recomputes the sheet. Changing an already-confirmed region scale requires `confirm_recalc: true`, the same gate as a sheet. The first confirm recomputes without that flag.

The office calls a region a scale region. The table name stays `sheet_viewport`.

Spec 12 still says multiple scales are later. Sheet NTS still blocks measuring inside a region. When two active depth recipes disagree on `depth_in`, quantity diff follows the first by name then id, and each line is priced with its own recipe depth. Those notes are in `docs/specs/OPEN-QUESTIONS.md`.

Separate X and Y scale, cutouts as their own measurements, area perimeter, drawing presets bound to takeoff items, and OCR stay out.

## References

- Issue #38
- ADR 0026, ADR 0027, ADR 0028, ADR 0029
- `docs/specs/12-plan-set-takeoff.md`
- `docs/specs/OPEN-QUESTIONS.md`
