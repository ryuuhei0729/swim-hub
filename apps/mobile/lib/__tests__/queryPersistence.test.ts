// =============================================================================
// queryPersistence.test.ts
// =============================================================================
//
// React Query のキャッシュを端末に保存すると、ログアウトやユーザーの切り替えをまたいで
// データが残る。別のユーザーへ前のユーザーのデータを見せないことを確かめる。
// また、アプリのバージョンか OTA の update が変わったら、古い形のキャッシュを捨てることを確かめる。

import { afterEach, describe, expect, it, vi } from "vitest";
import { QueryClient, dehydrate } from "@tanstack/react-query";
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

// =============================================================================
// オフラインでログアウトしたあと、別のユーザーに前のユーザーのデータが見える (Android、2026-12-17)
//
// キャッシュの書き込みは非同期でスロットル (2 秒) され、clearPersisted の store.remove は同期。
// ログアウトの前に始まった保存が remove のあとに遅れて書き込み、前のユーザーのキャッシュが復活していた。
//   (a) clearPersisted のあとは、次の bindToUser が終わるまで書き込み (setItem) を止める
//   (b) 復元が終わっていれば、bindToUser は await せず同期で持ち主を照合する
//       (ログイン直後の最初の描画までに、持ち主が違えばメモリと保存の両方を捨てる)
// =============================================================================
describe("ログアウトのあとに遅れて書き込む保存 (2026-12-17)", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  /** 前のユーザーのキャッシュを持つ QueryClient の、保存する形 */
  function clientState(id: string) {
    const client = new QueryClient();
    client.setQueryData(["focusPoints"], [{ id }]);
    return { buster: "v1", timestamp: Date.now(), clientState: dehydrate(client) };
  }

  it("前提: 保存はスロットルされ、呼んだ直後には書き込まれない (2 秒後に書き込まれる)", async () => {
    vi.useFakeTimers();
    const store = createFakeStore();
    const { persister } = createQueryPersistence(store);
    void persister!.persistClient(clientState("user-a-point"));
    expect(store.data.has(CACHE_KEY)).toBe(false);
    await vi.advanceTimersByTimeAsync(2500);
    expect(store.data.has(CACHE_KEY)).toBe(true);
  });

  it("ログアウトの前に始まった保存が、ログアウトのあとに遅れて書き込もうとしても書き込まれない (保存先は空のまま)", async () => {
    vi.useFakeTimers();
    const store = createFakeStore();
    store.set(OWNER_KEY, "user-a");
    const persistence = createQueryPersistence(store);
    persistence.markRestored();

    // ログアウトの直前に始まった保存
    void persistence.persister!.persistClient(clientState("user-a-point"));
    persistence.clearPersisted();
    await vi.advanceTimersByTimeAsync(5000);

    expect(store.data.has(CACHE_KEY)).toBe(false);
    expect(store.data.size).toBe(0);
  });

  it("次の bindToUser が終わるまでは、ログアウトのあとに始まった保存も書き込まない", async () => {
    vi.useFakeTimers();
    const store = createFakeStore();
    const persistence = createQueryPersistence(store);
    persistence.markRestored();
    persistence.clearPersisted();

    void persistence.persister!.persistClient(clientState("user-a-point"));
    await vi.advanceTimersByTimeAsync(5000);
    expect(store.data.has(CACHE_KEY)).toBe(false);
  });

  it("次のユーザーの bindToUser が終わったあとは、通常どおり書き込む", async () => {
    vi.useFakeTimers();
    const store = createFakeStore();
    const persistence = createQueryPersistence(store);
    persistence.markRestored();
    persistence.clearPersisted();

    await persistence.bindToUser("user-b", vi.fn());
    void persistence.persister!.persistClient(clientState("user-b-point"));
    await vi.advanceTimersByTimeAsync(5000);

    expect(store.data.get(OWNER_KEY)).toBe("user-b");
    expect(store.data.get(CACHE_KEY)).toContain("user-b-point");
  });
});

describe("復元が終わったあとの bindToUser は同期で照合する (2026-12-17)", () => {
  it("持ち主が違えば、await を待たずに (呼んだ直後に) メモリと保存の両方を捨てる", () => {
    const store = createFakeStore();
    store.set(CACHE_KEY, "{}");
    store.set(OWNER_KEY, "user-a");
    const persistence = createQueryPersistence(store);
    persistence.markRestored();
    const clearMemoryCache = vi.fn();

    void persistence.bindToUser("user-b", clearMemoryCache);

    expect(clearMemoryCache).toHaveBeenCalledTimes(1);
    expect(store.data.has(CACHE_KEY)).toBe(false);
    expect(store.data.get(OWNER_KEY)).toBe("user-b");
  });

  it("同じユーザーなら、呼んだ直後も何も捨てない", () => {
    const store = createFakeStore();
    store.set(CACHE_KEY, "{}");
    store.set(OWNER_KEY, "user-a");
    const persistence = createQueryPersistence(store);
    persistence.markRestored();
    const clearMemoryCache = vi.fn();

    void persistence.bindToUser("user-a", clearMemoryCache);

    expect(clearMemoryCache).not.toHaveBeenCalled();
    expect(store.data.has(CACHE_KEY)).toBe(true);
  });

  it("持ち主が未記録 (初めてのログイン) なら、呼んだ直後に持ち主を記録し、キャッシュは消さない", () => {
    const store = createFakeStore();
    store.set(CACHE_KEY, "{}");
    const persistence = createQueryPersistence(store);
    persistence.markRestored();
    const clearMemoryCache = vi.fn();

    void persistence.bindToUser("user-a", clearMemoryCache);

    expect(clearMemoryCache).not.toHaveBeenCalled();
    expect(store.data.has(CACHE_KEY)).toBe(true);
    expect(store.data.get(OWNER_KEY)).toBe("user-a");
  });

  it("ユーザーが替わった直後の最初の読み取りで、前のユーザーのデータ (キーにユーザー ID の無いクエリ) は取れない", () => {
    const store = createFakeStore();
    store.set(OWNER_KEY, "user-a");
    const persistence = createQueryPersistence(store);
    persistence.markRestored();
    const client = new QueryClient();
    client.setQueryData(["focusPoints"], [{ id: "user-a-point" }]);
    client.setQueryData(["calendar", "2026-12"], [{ id: "user-a-practice" }]);

    // ログインの通知の中で呼ばれ、その直後に画面が描画される
    void persistence.bindToUser("user-b", () => client.clear());
    expect(client.getQueryData(["focusPoints"])).toBeUndefined();
    expect(client.getQueryData(["calendar", "2026-12"])).toBeUndefined();
  });
});
