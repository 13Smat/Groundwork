export function takeoffSourceHref(
  jobId: string,
  takeoffId: string,
  measurementIds: readonly string[],
): string {
  return `/jobs/${jobId}/takeoffs/${takeoffId}?markups=${encodeURIComponent(measurementIds.join(","))}`;
}
