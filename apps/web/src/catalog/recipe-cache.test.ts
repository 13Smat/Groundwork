import { QueryClient } from "@tanstack/react-query";
import { afterEach, describe, expect, it, vi } from "vitest";

import { recipeFamilyQuery, rememberRecipe } from "./recipe-cache";
import type { Recipe, RecipeSummary } from "./types";

const summary: RecipeSummary = {
  id: "recipe-1",
  family_id: "family-1",
  name: "Surface course",
  takeoff_item_id: null,
  input_unit: "ft2",
  version: 1,
  status: "draft",
  created_at: "2026-11-29T00:00:00.000Z",
  updated_at: "2026-11-29T00:00:00.000Z",
};

const saved: Recipe = {
  ...summary,
  status: "active",
  variables: {},
  components: [],
  updated_at: "2026-11-29T00:01:00.000Z",
};

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("recipe version list after activation", () => {
  it("keeps version 1 active when a list request from before the save resolves late", async () => {
    let release: (value: unknown) => void = () => {};
    const late = new Promise((resolve) => {
      release = resolve;
    });
    vi.stubGlobal("fetch", (_url: string, init: RequestInit = {}) => {
      return new Promise((resolve, reject) => {
        const abort = () => reject(new DOMException("The request was aborted.", "AbortError"));
        if (init.signal?.aborted) {
          abort();
          return;
        }
        init.signal?.addEventListener("abort", abort, { once: true });
        void late.then((body) => {
          if (init.signal?.aborted) {
            abort();
            return;
          }
          resolve(new Response(JSON.stringify(body), { status: 200 }));
        });
      });
    });

    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const query = recipeFamilyQuery("ws-1", "family-1");
    client.setQueryData(query.queryKey, { recipes: [summary] });
    const pending = client.fetchQuery(query);
    await vi.waitFor(() => {
      expect(client.getQueryState(query.queryKey)?.fetchStatus).toBe("fetching");
    });

    await client.cancelQueries({ queryKey: ["cost-recipes", "ws-1"] });
    rememberRecipe(client, "ws-1", saved);
    release({ recipes: [{ ...summary, status: "draft" }] });
    await pending.catch(() => undefined);

    const listed = client.getQueryData<{ recipes: RecipeSummary[] }>(query.queryKey);
    expect(listed?.recipes[0]?.status).toBe("active");
  });
});
