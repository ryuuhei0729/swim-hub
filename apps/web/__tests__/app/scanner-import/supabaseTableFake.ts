// =============================================================================
// scanner-import のテスト用 Supabase フェイク (QA 所有のテスト支援コード)
// テーブル単位で「返す行」を決めるだけで、where 句は見ない (実装の select の書き方に依存しない)。
//   from(table) の連鎖はどれも自分を返し、await → rows、single() → rows[0]、maybeSingle() → rows[0] ?? null
//   rpc(name, args) は handlers[name] を呼ぶ。無ければ { data: null, error: null }
// =============================================================================

import { vi } from "vitest";

export type RpcResult = { data: unknown; error: unknown };

export function createTableFake(options: {
  tables?: Record<string, unknown[]>;
  rpc?: Record<string, RpcResult | ((args: Record<string, unknown>) => RpcResult)>;
  user?: { id: string; email?: string } | null;
} = {}) {
  const tables = { ...(options.tables ?? {}) } as Record<string, unknown[]>;
  const handlers = { ...(options.rpc ?? {}) };
  const readTables: string[] = [];

  const rpc = vi.fn(async (name: string, args: Record<string, unknown> = {}) => {
    const h = handlers[name];
    if (!h) return { data: null, error: null };
    return typeof h === "function" ? h(args) : h;
  });

  const from = vi.fn((table: string) => {
    readTables.push(table);
    const rows = () => tables[table] ?? [];
    const chain: Record<string, unknown> = {};
    for (const m of [
      "select", "eq", "neq", "in", "is", "order", "limit", "gte", "gt", "lte", "lt", "or", "match", "filter", "not",
      "insert", "update", "upsert", "delete",
    ]) {
      chain[m] = () => chain;
    }
    chain.single = () => {
      const first = rows()[0];
      return Promise.resolve(first === undefined ? { data: null, error: { code: "PGRST116" } } : { data: first, error: null });
    };
    chain.maybeSingle = () => Promise.resolve({ data: rows()[0] ?? null, error: null });
    chain.then = (resolve: (v: unknown) => unknown, reject?: (e: unknown) => unknown) =>
      Promise.resolve({ data: rows(), error: null }).then(resolve, reject);
    return chain;
  });

  const user = options.user === undefined ? { id: "user-1", email: "taro@example.com" } : options.user;
  const supabase = {
    from,
    rpc,
    auth: {
      getUser: vi.fn(async () => ({ data: { user }, error: null })),
    },
  };
  return {
    supabase,
    tables,
    handlers,
    readTables,
    rpcCalls: (name: string) => rpc.mock.calls.filter((c) => c[0] === name).map((c) => (c[1] ?? {}) as Record<string, unknown>),
  };
}
