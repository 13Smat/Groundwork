export type TakeoffSearch = {
  sheet?: string;
  markups?: string;
};

export function takeoffSearch(search: Record<string, unknown>): TakeoffSearch {
  const sheet = typeof search.sheet === "string" ? search.sheet : "";
  const markups = typeof search.markups === "string" ? search.markups : "";
  return {
    ...(sheet.length > 0 ? { sheet } : {}),
    ...(markups.length > 0 ? { markups } : {}),
  };
}

export function markupIdList(markups: string | undefined): string[] {
  if (!markups) {
    return [];
  }
  return markups
    .split(",")
    .map((id) => {
      try {
        return decodeURIComponent(id);
      } catch {
        return id;
      }
    })
    .filter((id) => id.length > 0);
}
