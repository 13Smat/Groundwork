# ADR 0025: Field quantities without a traced geometry

## Status

Accepted (2026-11-29)

## Context

The office user measures on site and types area, length, and counts. Takeoff rows are `aerial` or `planset`. An aerial takeoff requires an imagery capture and a location. Every measurement requires a geometry, and `value_m2` / `value_m` are computed from that geometry. A typed quantity cannot be stored without inventing a polygon. Plan-set takeoff is a later spec and is not a place to hide a typed number.

Estimates already sum `measurement.value_m2`, `value_m`, and `count`. They do not read the geometry.

## Decision

Add takeoff kind `field`. A field takeoff has no imagery capture. `measurement.geom` may be null. The API stores the typed quantity in the canonical metric column (`m2`, `m`, or a count) and replaces the previous typed row for that takeoff item. Drawn measurements are unchanged: they still require a geometry, and the map query ignores rows whose geometry is null.

`POST /takeoffs/:id/quantities` accepts `{ takeoff_item_id, quantity, unit }` only on a field takeoff. The office screen offers "Enter quantities" beside the aerial takeoff, including when no capture has tiles.

## Alternatives

- Store the typed number on a planset takeoff. Rejected. Spec 12 owns plan sets, and a planset row would still need a fake geometry under the old check.
- Invent a polygon whose area matches the typed number. Rejected. The map would show a shape the contractor did not draw, and the area would drift when the geometry is remeasured.
- Add a quantity column on the estimate only. Rejected. The takeoff is the quantity record the estimate is generated from. Skipping it would make later sync and export miss the measurement.

## Consequences

Migration `0019` relaxes the takeoff kind check, the aerial imagery check, and the measurement geometry check. `numeric(14,4)` still rounds the stored metric, so a typed square-foot value can come back a fraction of a foot off before display rounding. The quantity screen uses the same display steps as the map. Estimates keep the converted quantity the pricing package already uses.

A field takeoff does not produce map features. Export of a field takeoff has no geometries.

## References

- `db/migrations/0009_takeoff.sql`
- `docs/adr/0013-takeoff-measurements.md`
- `docs/specs/04-takeoff.md`
