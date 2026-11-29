import type { QueryClient } from "@tanstack/react-query";

import { listRecipes } from "./client";
import type { Recipe, RecipeSummary } from "./types";

type RecipeList = { recipes: RecipeSummary[] };

export function recipeFamilyKey(workspaceId: string, familyId: string) {
  return ["cost-recipes", workspaceId, "family", familyId] as const;
}

export function recipeFamilyQuery(workspaceId: string, familyId: string) {
  return {
    queryKey: recipeFamilyKey(workspaceId, familyId),
    queryFn: ({ signal }: { signal: AbortSignal }) =>
      listRecipes(workspaceId, { familyId, includeArchived: true, signal }),
  };
}

/** Write the saved recipe into the open list caches before a refetch can land. */
export function rememberRecipe(client: QueryClient, workspaceId: string, saved: Recipe): void {
  client.setQueryData(["cost-recipe", workspaceId, saved.id], saved);
  client.setQueriesData<RecipeList>({ queryKey: ["cost-recipes", workspaceId] }, (current) => {
    if (!current) {
      return current;
    }
    return {
      recipes: current.recipes.map((row) =>
        row.id === saved.id
          ? {
              ...row,
              status: saved.status,
              name: saved.name,
              version: saved.version,
              input_unit: saved.input_unit,
              updated_at: saved.updated_at,
            }
          : row,
      ),
    };
  });
}
