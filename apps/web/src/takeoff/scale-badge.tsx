export type ScaleBadgeState = {
  nts: boolean;
  scale_state: "unset" | "suggested" | "confirmed";
  check_failed: boolean;
  title_block_scale: string | null;
};

export function scaleBadgeLabel(sheet: ScaleBadgeState): string {
  if (sheet.nts) {
    return "NTS";
  }
  if (sheet.scale_state === "confirmed") {
    return sheet.title_block_scale ? `Confirmed ${sheet.title_block_scale}` : "Confirmed";
  }
  if (sheet.scale_state === "suggested") {
    return sheet.title_block_scale ? `Unverified ${sheet.title_block_scale}` : "Unverified scale";
  }
  return "Scale unset";
}

export function ScaleBadge({ sheet }: { sheet: ScaleBadgeState }) {
  const label = scaleBadgeLabel(sheet);
  return (
    <span className="inline-flex items-center gap-1 rounded-md border border-line px-2 py-1 text-sm font-semibold">
      <span>{label}</span>
      {sheet.check_failed ? (
        <span role="img" aria-label="Scale check failed" title="Scale check failed">
          !
        </span>
      ) : null}
    </span>
  );
}
