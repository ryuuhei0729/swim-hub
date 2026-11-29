// =============================================================================
// queryPersistence.test.ts
// =============================================================================
//
// React Query のキャッシュを端末に保存すると、ログアウトやユーザーの切り替えをまたいで
// データが残る。別のユーザーへ前のユーザーのデータを見せないことを確かめる。
// また、アプリのバージョンか OTA の update が変わったら、古い形のキャッシュを捨てることを確かめる。

import { describe, expect, it, vi } from "vitest";
import { QueryClient } from "@tanstack/react-query";
import {
  persistQueryClientRestore,
  persistQueryClientSave,
} from "@tanstack/react-query-persist-client";
import {
  buildQueryCacheBuster,
  createQueryPersistence,
  queryCacheBuster,
  type CacheStore,
} from "../queryPersistence";

function createFakeStore(): CacheStore & { data: Map<string, string> } {
  const data = new Map<string, string>();
  return {
    data,
    getString: (key) => data.get(key),
    set: (key, value) => void data.set(key, value),
    remove: (key) => void data.delete(key),
  };
}

const CACHE_KEY = "react-query-cache";
const OWNER_KEY = "react-query-cache-owner";

describe("createQueryPersistence", () => {
  it("保存したキャッシュを、別の QueryClient (= 次回起動) に復元できる", async () => {
    const store = createFakeStore();
    const { persister } = createQueryPersistence(store);
    expect(persister).not.toBeNull();

    const first = new QueryClient();
    first.setQueryData(["calendar", "2026-11-01", "2026-11-30"], [{ id: "practice-1" }]);
    await persistQueryClientSave({ queryClient: first, persister: persister!, buster: "v1" });
    expect(store.data.has(CACHE_KEY)).toBe(true);

    const second = new QueryClient();
    await persistQueryClientRestore({ queryClient: second, persister: persister!, buster: "v1" });
    expect(second.getQueryData(["calendar", "2026-11-01", "2026-11-30"])).toEqual([
      { id: "practice-1" },
    ]);
  });

  it("buster (アプリのバージョン) が変わったら、保存済みキャッシュは復元せず捨てる", async () => {
    const store = createFakeStore();
    const { persister } = createQueryPersistence(store);

    const first = new QueryClient();
    first.setQueryData(["calendar"], [{ id: "old-shape" }]);
    await persistQueryClientSave({ queryClient: first, persister: persister!, buster: "1.0.0:1" });

    const second = new QueryClient();
    await persistQueryClientRestore({
      queryClient: second,
      persister: persister!,
      buster: "1.1.0:1",
    });
    expect(second.getQueryData(["calendar"])).toBeUndefined();
    expect(store.data.has(CACHE_KEY)).toBe(false);
  });

  it("OTA で JS が差し替わったら (version は同じでも updateId が変われば)、保存済みキャッシュは復元せず捨てる", async () => {
    const store = createFakeStore();
    const { persister } = createQueryPersistence(store);

    const first = new QueryClient();
    first.setQueryData(["calendar"], [{ id: "old-shape" }]);
    await persistQueryClientSave({
      queryClient: first,
      persister: persister!,
      // ストアのバイナリに埋め込まれた JS で動いていたとき (埋め込みの update の id)
      buster: buildQueryCacheBuster("1.11.0", "0193f2a4-embedded"),
    });

    const second = new QueryClient();
    await persistQueryClientRestore({
      queryClient: second,
      persister: persister!,
      buster: buildQueryCacheBuster("1.11.0", "0193f2a4-ota-1"),
    });
    expect(second.getQueryData(["calendar"])).toBeUndefined();
  });

  it("同じバージョン・同じ update で起動し直したときは、キャッシュを復元する", async () => {
    const store = createFakeStore();
    const { persister } = createQueryPersistence(store);
    const buster = buildQueryCacheBuster("1.11.0", "0193f2a4-ota-1");

    const first = new QueryClient();
    first.setQueryData(["calendar"], [{ id: "kept" }]);
    await persistQueryClientSave({ queryClient: first, persister: persister!, buster });

    const second = new QueryClient();
    await persistQueryClientRestore({ queryClient: second, persister: persister!, buster });
    expect(second.getQueryData(["calendar"])).toEqual([{ id: "kept" }]);
  });

  it("ログアウト時の clearPersisted で、保存済みキャッシュと持ち主の記録が消える", () => {
    const store = createFakeStore();
    store.set(CACHE_KEY, "{}");
    store.set(OWNER_KEY, "user-a");

    createQueryPersistence(store).clearPersisted();

    expect(store.data.size).toBe(0);
  });

  describe("bindToUser", () => {
    it("初めてのログインでは持ち主を記録するだけで、キャッシュは消さない", async () => {
      const store = createFakeStore();
      store.set(CACHE_KEY, "{}");
      const persistence = createQueryPersistence(store);
      persistence.markRestored();
      const clearMemoryCache = vi.fn();

      await persistence.bindToUser("user-a", clearMemoryCache);

      expect(clearMemoryCache).not.toHaveBeenCalled();
      expect(store.data.get(OWNER_KEY)).toBe("user-a");
      expect(store.data.has(CACHE_KEY)).toBe(true);
    });

    it("同じユーザーなら何も消さない (起動のたびに呼ばれても復元したキャッシュを保つ)", async () => {
      const store = createFakeStore();
      store.set(CACHE_KEY, "{}");
      store.set(OWNER_KEY, "user-a");
      const persistence = createQueryPersistence(store);
      persistence.markRestored();
      const clearMemoryCache = vi.fn();

      await persistence.bindToUser("user-a", clearMemoryCache);

      expect(clearMemoryCache).not.toHaveBeenCalled();
      expect(store.data.has(CACHE_KEY)).toBe(true);
    });

    it("別のユーザーがログインしたら、メモリ上と保存済みの両方のキャッシュを捨てる", async () => {
      const store = createFakeStore();
      store.set(CACHE_KEY, "{}");
      store.set(OWNER_KEY, "user-a");
      const persistence = createQueryPersistence(store);
      persistence.markRestored();
      const clearMemoryCache = vi.fn();

      await persistence.bindToUser("user-b", clearMemoryCache);

      expect(clearMemoryCache).toHaveBeenCalledTimes(1);
      expect(store.data.has(CACHE_KEY)).toBe(false);
      expect(store.data.get(OWNER_KEY)).toBe("user-b");
    });

    it("復元が終わるまでは判定を待つ (消した直後に復元されて前のユーザーのデータが戻るのを防ぐ)", async () => {
      const store = createFakeStore();
      store.set(OWNER_KEY, "user-a");
      const persistence = createQueryPersistence(store);
      const clearMemoryCache = vi.fn();

      const binding = persistence.bindToUser("user-b", clearMemoryCache);
      await Promise.resolve();
      expect(clearMemoryCache).not.toHaveBeenCalled();

      persistence.markRestored();
      await binding;
      expect(clearMemoryCache).toHaveBeenCalledTimes(1);
    });
  });

  it("保存先が無い環境 (Expo Go など) では永続化せず、各操作は何もしない", async () => {
    const persistence = createQueryPersistence(null);
    const clearMemoryCache = vi.fn();

    expect(persistence.persister).toBeNull();
    persistence.clearPersisted();
    await persistence.bindToUser("user-a", clearMemoryCache);
    expect(clearMemoryCache).not.toHaveBeenCalled();
  });
});

describe("buildQueryCacheBuster", () => {
  it("バージョン・update・手動の番号のどれが変わっても別の値になる", () => {
    const base = buildQueryCacheBuster("1.11.0", "update-a");
    expect(buildQueryCacheBuster("1.12.0", "update-a")).not.toBe(base);
    expect(buildQueryCacheBuster("1.11.0", "update-b")).not.toBe(base);
    expect(buildQueryCacheBuster("1.11.0", null)).not.toBe(base);
    expect(base).toMatch(/:\d+$/);
  });

  it("updates が無効なとき (開発中・Expo Go などで updateId が null) は embedded という固定の値で分ける", () => {
    expect(buildQueryCacheBuster("1.11.0", null)).toBe(buildQueryCacheBuster("1.11.0", undefined));
    expect(buildQueryCacheBuster("1.11.0", null)).toContain(":embedded:");
  });

  it("アプリで使う buster は、いま動いている version と updateId から作る", () => {
    // vitest.setup.ts のモック: expoConfig に version なし、updateId は null
    expect(queryCacheBuster).toBe(buildQueryCacheBuster(undefined, null));
  });
});
