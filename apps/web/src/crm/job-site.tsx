export function SiteLine({
  job,
}: {
  job: { location_id: string | null; location_line1: string | null };
}) {
  if (!job.location_id) {
    return <p>No site is linked yet.</p>;
  }
  return <p>{job.location_line1?.trim() || "Site"}</p>;
}
