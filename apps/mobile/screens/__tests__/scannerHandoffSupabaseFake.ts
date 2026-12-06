// =============================================================================
// scannerHandoffSupabaseFake.ts
// SwimHub Scanner の取り込み (docs/specs/scanner-handoff.md) の画面テストで使う Supabase のフェイク。
// QA (Evaluator) が所有するテスト支援コード。
//
// 実装がどのフック・API クラス (useTeamsQuery / TeamCoreAPI / useUserQuery / 自前の select) を使っても
// 同じ結果になるよう、テーブル単位で「返す行」を決めるだけにしている (where 句は見ない)。
//   - from(table) の連鎖 (select / eq / in / is / order / limit / gte / lte / neq / or / match / filter)
//     はどれも自分を返す。await すると rows、single() は rows[0]、maybeSingle() は rows[0] ?? null
//   - rpc(name, args) は handlers[name] を呼ぶ。無ければ { data: null, error: null }
//   - 呼び出しは calls に記録する (from: テーブル名と連鎖、rpc: 名前と引数)
//   - auth.getUser / getSession は userId / email を返す。channel は何もしない
// =============================================================================

import { vi } from "vitest";

export interface FakeCall {
  table: string;
  chain: Array<{ method: string; args: unknown[] }>;
}

export type RpcResult = { data: unknown; error: unknown };

export interface ScannerHandoffFakeOptions {
  userId?: string;
  email?: string;
  /** テーブル名 → 返す行 */
  tables?: Record<string, unknown[]>;
  /** RPC 名 → 返り値 (関数なら呼び出しごとに評価) */
  rpc?: Record<string, RpcResult | ((args: Record<string, unknown>) => RpcResult | Promise<RpcResult>)>;
}

export function createScannerHandoffSupabaseFake(options: ScannerHandoffFakeOptions = {}) {
  const state = {
    userId: options.userId ?? "user-1",
    email: options.email ?? "taro@example.com",
    tables: { ...(options.tables ?? {}) } as Record<string, unknown[]>,
    rpcHandlers: { ...(options.rpc ?? {}) },
    fromCalls: [] as FakeCall[],
  };

  const rpc = vi.fn(async (name: string, args: Record<string, unknown> = {}) => {
    const handler = state.rpcHandlers[name];
    if (!handler) return { data: null, error: null };
    return typeof handler === "function" ? await handler(args) : handler;
  });

  function from(table: string) {
    const call: FakeCall = { table, chain: [] };
    state.fromCalls.push(call);
    const rows = () => state.tables[table] ?? [];
    const chain: Record<string, unknown> = {};
    const passthrough = [
      "select", "eq", "neq", "in", "is", "order", "limit", "range", "gte", "gt", "lte", "lt",
      "or", "match", "filter", "not", "contains", "ilike", "like",
      "insert", "update", "upsert", "delete",
    ];
    for (const method of passthrough) {
      chain[method] = (...args: unknown[]) => {
        call.chain.push({ method, args });
        return chain;
      };
    }
    chain.single = () => {
      call.chain.push({ method: "single", args: [] });
      const first = rows()[0];
      return Promise.resolve(
        first === undefined
          ? { data: null, error: { code: "PGRST116", message: "no rows" } }
          : { data: first, error: null },
      );
    };
    chain.maybeSingle = () => {
      call.chain.push({ method: "maybeSingle", args: [] });
      return Promise.resolve({ data: rows()[0] ?? null, error: null });
    };
    chain.then = (resolve: (v: unknown) => unknown, reject?: (e: unknown) => unknown) =>
      Promise.resolve({ data: rows(), error: null, count: rows().length }).then(resolve, reject);
    return chain;
  }

  const channel = () => {
    const ch: Record<string, unknown> = {};
    ch.on = () => ch;
    ch.subscribe = () => ch;
    ch.unsubscribe = () => Promise.resolve("ok");
    return ch;
  };

  const supabase = {
    from: vi.fn(from),
    rpc,
    channel: vi.fn(channel),
    removeChannel: vi.fn(async () => "ok"),
    functions: { invoke: vi.fn(async () => ({ data: null, error: null })) },
    auth: {
      getUser: vi.fn(async () => ({ data: { user: { id: state.userId, email: state.email } }, error: null })),
      getSession: vi.fn(async () => ({
        data: { session: { user: { id: state.userId, email: state.email }, access_token: "token" } },
        error: null,
      })),
    },
  };

  return {
    supabase,
    state,
    /** テーブルが読まれたか (from(table) が呼ばれたか) */
    readTables: () => state.fromCalls.map((c) => c.table),
    /** rpc の呼び出しのうち name のものの引数 */
    rpcCalls: (name: string) =>
      rpc.mock.calls.filter((c) => c[0] === name).map((c) => (c[1] ?? {}) as Record<string, unknown>),
  };
}

/** scanner_handoffs の 1 行 (実物の形。2 人目の名前が「山田」) */
export function scannerHandoffRow(overrides: Record<string, unknown> = {}) {
  const times = Array.from({ length: 18 }, (_, i) => (i % 3 === 2 ? null : 60 + i + 0.12));
  return {
    id: "8f5b8c2e-1a2b-4c3d-9e8f-0123456789ab",
    user_id: "user-1",
    // JST では 2026-12-06 00:30 (UTC の日付は 12-05)
    created_at: "2026-12-05T15:30:00+00:00",
    expires_at: "2026-12-06T15:30:00+00:00",
    consumed_at: null,
    consumed_practice_id: null,
    menu: { distance: 100, repCount: 6, setCount: 3, circle: 90, description: "6x3x100 Hard" },
    swimmers: [
      { no: 1, name: "佐藤", style: "Fr", times },
      { no: 2, name: "山田", style: "fr", times },
      { no: 3, name: "", style: "IM", times },
    ],
    ...overrides,
  };
}
