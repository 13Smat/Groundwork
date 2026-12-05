export type VersionRow = {
  id: string;
  status: string;
  updated_at: string;
};

/** The family list the recipe screen reads, after Activate succeeds. */
export function activatedFamily<T extends VersionRow>(
  recipes: readonly T[],
  saved: VersionRow,
): T[] {
  return recipes.map((row) => {
    if (row.id === saved.id) {
      return { ...row, status: saved.status, updated_at: saved.updated_at };
    }
    if (saved.status === "active" && row.status === "active") {
      return { ...row, status: "archived" };
    }
    return row;
  });
}
