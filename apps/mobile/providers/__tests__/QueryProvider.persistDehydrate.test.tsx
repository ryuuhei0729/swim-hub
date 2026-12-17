// =============================================================================
// QueryProvider.persistDehydrate.test.tsx
// =============================================================================
//
// HOME-41 (Android のオフライン起動): 端末に保存するクエリの選び方。
// TanStack の既定は status === "success" のクエリだけを保存する。オフラインでデータを持ったまま
// 取り直しに失敗したクエリ (status は error、data は残る) が保存から落ち、前回の保存も上書きされて、
// 再起動するとキャッシュが消えて全画面エラーになっていた。
// QueryProvider は PersistQueryClientProvider に dehydrateOptions.shouldDehydrateQuery を渡し、
// データを持つクエリは success でも error でも保存し、データの無い pending・error は保存しない。
//
// PersistQueryClientProvider は実物を使い、渡された persistOptions だけを記録する。保存先は
// 暗号化 MMKV の代わりにメモリの store (createQueryPersistence に渡す)。
// 前のユーザーのデータを見せない仕組み (bindQueryCacheOwner / clearQueryCache) が変わらないことも見る。

import React from "react";
import { act, render, waitFor } from "@testing-library/react";
import { dehydrate, type Query } from "@tanstack/react-query";
import type { PersistQueryClientOptions } from "@tanstack/react-query-persist-client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => {
  const data = new Map<string, string>();
  return {
    store: {
      data,
      getString: (key: string) => data.get(key),
      set: (key: string, value: string) => void data.set(key, value),
      remove: (key: string) => void data.delete(key),
    },
    persistOptions: null as null | Omit<PersistQueryClientOptions, "queryClient">,
  };
});

vi.mock("@/lib/queryPersistence", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/queryPersistence")>();
  return { ...actual, queryPersistence: actual.createQueryPersistence(h.store) };
});

vi.mock("@tanstack/react-query-persist-client", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@tanstack/react-query-persist-client")>();
  const Original = actual.PersistQueryClientProvider;
  return {
    ...actual,
    PersistQueryClientProvider: (props: React.ComponentProps<typeof Original>) => {
      h.persistOptions = props.persistOptions;
      return <Original {...props} />;
    },
  };
});

import QueryProvider, { bindQueryCacheOwner, clearQueryCache, getQueryClient } from "../QueryProvider";
import { QUERY_CACHE_MAX_AGE, queryCacheBuster } from "@/lib/queryPersistence";

const CACHE_KEY = "react-query-cache";
const OWNER_KEY = "react-query-cache-owner";

async function renderProvider() {
  render(
    <QueryProvider>
      <></>
    </QueryProvider>,
  );
  await waitFor(() => expect(h.persistOptions).not.toBeNull());
  return h.persistOptions!;
}

/** 4 種類の状態のクエリを作る (success / データありの error / データなしの error / pending) */
async function seedQueries() {
  const client = getQueryClient();
  const fail = () => Promise.reject(new Error("offline"));
  client.setQueryData(["ok"], { v: "success" });
  client.setQueryData(["stale"], { v: "前回のデータ" });
  await client.fetchQuery({ queryKey: ["stale"], queryFn: fail, retry: false, staleTime: 0 }).catch(() => {});
  await client.fetchQuery({ queryKey: ["failed"], queryFn: fail, retry: false }).catch(() => {});
  void client.prefetchQuery({ queryKey: ["pending"], queryFn: () => new Promise(() => {}) });
  const find = (key: string) => client.getQueryCache().find({ queryKey: [key] }) as Query;
  return { client, find };
}

beforeEach(() => {
  h.store.data.clear();
  h.persistOptions = null;
  getQueryClient().clear();
  vi.spyOn(console, "error").mockImplementation(() => {});
});

afterEach(() => {
  getQueryClient().clear();
});

describe("QueryProvider — 端末に保存するクエリ (HOME-41)", () => {
  it("前提: 4 種類の状態のクエリができている", async () => {
    await renderProvider();
    const { find } = await seedQueries();
    expect(find("ok").state.status).toBe("success");
    expect(find("stale").state.status).toBe("error");
    expect(find("stale").state.data).toEqual({ v: "前回のデータ" });
    expect(find("failed").state.status).toBe("error");
    expect(find("failed").state.data).toBeUndefined();
    expect(find("pending").state.status).toBe("pending");
  });

  it("shouldDehydrateQuery: データを持つクエリは success でも error でも保存し、データの無い pending・error は保存しない", async () => {
    const options = await renderProvider();
    const should = options.dehydrateOptions?.shouldDehydrateQuery;
    expect(typeof should).toBe("function");
    const { find } = await seedQueries();
    expect(should!(find("ok"))).toBe(true);
    expect(should!(find("stale"))).toBe(true);
    expect(should!(find("failed"))).toBe(false);
    expect(should!(find("pending"))).toBe(false);
  });

  it("渡した dehydrateOptions で書き出すと、オフラインで取り直しに失敗したクエリ (データあり) も保存に入る", async () => {
    const options = await renderProvider();
    const { client } = await seedQueries();
    const keys = dehydrate(client, options.dehydrateOptions)
      .queries.map((q) => JSON.stringify(q.queryKey))
      .sort();
    expect(keys).toEqual([JSON.stringify(["ok"]), JSON.stringify(["stale"])]);
  });

  it("対照: 既定の選び方 (success だけ) だと、データありの error は保存から落ちる", async () => {
    await renderProvider();
    const { client } = await seedQueries();
    const keys = dehydrate(client).queries.map((q) => JSON.stringify(q.queryKey));
    expect(keys).not.toContain(JSON.stringify(["stale"]));
  });

  it("保存先・保存期間・バスターは今までどおり", async () => {
    const options = await renderProvider();
    expect(options.persister).not.toBeNull();
    expect(options.maxAge).toBe(QUERY_CACHE_MAX_AGE);
    expect(options.buster).toBe(queryCacheBuster);
  });
});

describe("QueryProvider — 前のユーザーのデータを見せない仕組みは変わらない (HOME-41)", () => {
  it("ログアウト (clearQueryCache) で、メモリのキャッシュと端末の保存・持ち主の両方を消す", async () => {
    await renderProvider();
    const { client } = await seedQueries();
    h.store.set(CACHE_KEY, "{}");
    h.store.set(OWNER_KEY, "user-1");

    act(() => clearQueryCache());
    expect(client.getQueryData(["stale"])).toBeUndefined();
    expect(h.store.data.has(CACHE_KEY)).toBe(false);
    expect(h.store.data.has(OWNER_KEY)).toBe(false);
  });

  it("持ち主と違うユーザーが入ったら (bindQueryCacheOwner)、データありの error のクエリも含めてキャッシュを捨てる", async () => {
    await renderProvider();
    const { client } = await seedQueries();
    h.store.set(OWNER_KEY, "user-1");
    h.store.set(CACHE_KEY, "{}");

    bindQueryCacheOwner("user-2");
    await waitFor(() => expect(h.store.getString(OWNER_KEY)).toBe("user-2"));
    expect(client.getQueryData(["stale"])).toBeUndefined();
    expect(client.getQueryData(["ok"])).toBeUndefined();
  });

  it("同じユーザーなら捨てない", async () => {
    await renderProvider();
    const { client } = await seedQueries();
    h.store.set(OWNER_KEY, "user-1");

    bindQueryCacheOwner("user-1");
    await act(async () => {
      await new Promise((r) => setTimeout(r, 20));
    });
    expect(client.getQueryData(["stale"])).toEqual({ v: "前回のデータ" });
  });
});
