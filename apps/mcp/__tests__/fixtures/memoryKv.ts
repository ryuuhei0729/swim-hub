// Workers KV (OAUTH_KV) のメモリ上の代役。@cloudflare/workers-oauth-provider が使う get / put / delete / list に応える。
// 期限 (expirationTtl / expiration) は get の時点の Date.now() で判定する。
// rawValues() で保存された生の文字列を取り出せる (Supabase のトークンが平文で KV に残っていないかを見るため)。

type Stored = { value: string; expiresAtMs: number | null; metadata: unknown };

export interface MemoryKv {
  get(key: string, options?: unknown): Promise<unknown>;
  getWithMetadata(key: string, options?: unknown): Promise<{ value: unknown; metadata: unknown }>;
  put(key: string, value: string | ArrayBuffer, options?: { expirationTtl?: number; expiration?: number; metadata?: unknown }): Promise<void>;
  delete(key: string): Promise<void>;
  list(options?: { prefix?: string; limit?: number; cursor?: string }): Promise<{
    keys: Array<{ name: string; expiration?: number; metadata?: unknown }>;
    list_complete: boolean;
    cursor?: string;
  }>;
  rawValues(): string[];
  size(): number;
  /** 指定した接頭辞のキーへの get / put を失敗させる (KV の障害の再現)。null で元に戻す */
  failOn: { get: string | null; put: string | null };
  /**
   * list の1ページの上限 (null なら limit のまま)。Workers KV の list は limit より少ない件数で
   * list_complete: false を返すことがあるので、ページ送りを最後まで読むかを確かめるときに小さくする (PR3b)
   */
  listPageCap: number | null;
  /**
   * list にまだ出さないキー (get では読める)。本番の KV の list は、書き込みが拠点に反映されるまで遅れることがあるので、
   * その遅れの再現に使う (PR3b 15.8.2)
   */
  listHidden: Set<string>;
}

function readType(options: unknown): string {
  if (typeof options === "string") return options;
  if (options && typeof options === "object" && "type" in options) {
    const t = (options as { type?: unknown }).type;
    if (typeof t === "string") return t;
  }
  return "text";
}

export function createMemoryKv(): MemoryKv {
  const store = new Map<string, Stored>();
  const failOn: { get: string | null; put: string | null } = { get: null, put: null };
  const check = (op: "get" | "put", key: string) => {
    const prefix = failOn[op];
    if (prefix !== null && key.startsWith(prefix)) throw new Error(`KV ${op} failed (test): ${prefix}`);
  };

  const live = (key: string): Stored | undefined => {
    const s = store.get(key);
    if (!s) return undefined;
    if (s.expiresAtMs !== null && s.expiresAtMs <= Date.now()) {
      store.delete(key);
      return undefined;
    }
    return s;
  };

  const decode = (s: Stored, type: string): unknown => {
    if (type === "json") return JSON.parse(s.value);
    if (type === "arrayBuffer") return new TextEncoder().encode(s.value).buffer;
    return s.value;
  };

  const kv: MemoryKv = {
    async get(key, options) {
      check("get", key);
      const s = live(key);
      return s ? decode(s, readType(options)) : null;
    },
    async getWithMetadata(key, options) {
      check("get", key);
      const s = live(key);
      return s ? { value: decode(s, readType(options)), metadata: s.metadata ?? null } : { value: null, metadata: null };
    },
    async put(key, value, options) {
      check("put", key);
      const text = typeof value === "string" ? value : new TextDecoder().decode(value);
      let expiresAtMs: number | null = null;
      if (options?.expirationTtl) expiresAtMs = Date.now() + options.expirationTtl * 1000;
      if (options?.expiration) expiresAtMs = options.expiration * 1000;
      store.set(key, { value: text, expiresAtMs, metadata: options?.metadata });
    },
    async delete(key) {
      store.delete(key);
    },
    async list(options) {
      const prefix = options?.prefix ?? "";
      const names = [...store.keys()].filter((k) => k.startsWith(prefix) && !kv.listHidden.has(k) && live(k)).sort();
      const start = options?.cursor ? Number(options.cursor) : 0;
      const limit = Math.min(options?.limit ?? 1000, kv.listPageCap ?? Infinity);
      const page = names.slice(start, start + limit);
      const done = start + limit >= names.length;
      return {
        keys: page.map((name) => {
          const s = store.get(name);
          return {
            name,
            ...(s?.expiresAtMs ? { expiration: Math.floor(s.expiresAtMs / 1000) } : {}),
            ...(s?.metadata !== undefined ? { metadata: s.metadata } : {}),
          };
        }),
        list_complete: done,
        ...(done ? {} : { cursor: String(start + limit) }),
      };
    },
    rawValues() {
      return [...store.values()].map((s) => s.value);
    },
    size() {
      return store.size;
    },
    failOn,
    listPageCap: null,
    listHidden: new Set<string>(),
  };
  return kv;
}
