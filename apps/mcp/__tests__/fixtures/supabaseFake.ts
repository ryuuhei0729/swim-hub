// 読み取りツールの単体テスト用の Supabase フェイク。
//
// 2つの役目がある:
//   1. 記録: from(table) から始まる呼び出しの連鎖を、引数ごと全部 `calls` に残す (引数を捨てない)。
//      A7 の「eq("user_id", 本人) が実際に呼ばれた」をここから assert する。
//   2. 評価: フィクスチャの行に、select の埋め込み・フィルタ・並び順・件数をその場で当てて結果を返す。
//      RLS は再現しない。チームの管理者が他人の行を見られる状態 (仕様 2章) を最悪の形で再現するためで、
//      ツールが本人で絞り忘れると、他人の行がそのまま結果に出る。
//
// ツールの実装がこのフェイクの知らない書き方 (未対応の演算子・リレーション) を使うと、
// `FakeUnsupportedError` で落ちる。そのときはフェイク (QA の所有) を足す。実装を合わせる必要はない。
// 書き込み (insert / update / upsert / delete) は常に落とす。作成ツール (PR2) も表へは直接書かず、
// 1つのトランザクションの RPC (mcp_create_*) だけで書く (Contract 13章)。
// rpc は、options.rpc に名前ごとの代役を渡したものだけを受け、呼び出し (名前と引数) を `rpcCalls` に残す。
// 代役の無い rpc は落とす (読み取りツールは rpc を使わない)。

export type Row = Record<string, unknown>;
export type Tables = Record<string, Row[]>;

export class FakeUnsupportedError extends Error {
  constructor(message: string) {
    super(`[supabaseFake] ${message} (フィクスチャのフェイクが未対応。QA が足す)`);
    this.name = "FakeUnsupportedError";
  }
}

export type RecordedOp = { method: string; args: unknown[] };
export type RecordedQuery = { table: string; select: string | null; ops: RecordedOp[] };

type Relation = { table: string; kind: "one" | "many"; localKey: string; foreignKey: string };

// PostgREST が外部キーから推論する埋め込み (swim-hub の実スキーマの外部キーと同じ向き)
const RELATIONS: Record<string, Record<string, Relation>> = {
  records: {
    styles: { table: "styles", kind: "one", localKey: "style_id", foreignKey: "id" },
    competitions: { table: "competitions", kind: "one", localKey: "competition_id", foreignKey: "id" },
    split_times: { table: "split_times", kind: "many", localKey: "id", foreignKey: "record_id" },
  },
  competitions: {
    records: { table: "records", kind: "many", localKey: "id", foreignKey: "competition_id" },
    goals: { table: "goals", kind: "many", localKey: "id", foreignKey: "competition_id" },
  },
  practices: {
    practice_logs: { table: "practice_logs", kind: "many", localKey: "id", foreignKey: "practice_id" },
  },
  practice_logs: {
    practices: { table: "practices", kind: "one", localKey: "practice_id", foreignKey: "id" },
    practice_times: { table: "practice_times", kind: "many", localKey: "id", foreignKey: "practice_log_id" },
  },
  practice_times: {
    practice_logs: { table: "practice_logs", kind: "one", localKey: "practice_log_id", foreignKey: "id" },
  },
  split_times: {
    records: { table: "records", kind: "one", localKey: "record_id", foreignKey: "id" },
  },
  goals: {
    styles: { table: "styles", kind: "one", localKey: "style_id", foreignKey: "id" },
    competitions: { table: "competitions", kind: "one", localKey: "competition_id", foreignKey: "id" },
    milestones: { table: "milestones", kind: "many", localKey: "id", foreignKey: "goal_id" },
  },
  milestones: {
    goals: { table: "goals", kind: "one", localKey: "goal_id", foreignKey: "id" },
  },
};

// ---------------------------------------------------------------------------
// select の構文解析
// ---------------------------------------------------------------------------
type Column = { alias: string; name: string };
type Embed = { alias: string; relation: string; inner: boolean; node: SelectNode };
type SelectNode = { star: boolean; columns: Column[]; embeds: Embed[] };

function splitTopLevel(input: string, sep = ","): string[] {
  const parts: string[] = [];
  let depth = 0;
  let cur = "";
  for (const ch of input) {
    if (ch === "(") depth++;
    if (ch === ")") depth--;
    if (ch === sep && depth === 0) {
      parts.push(cur);
      cur = "";
    } else {
      cur += ch;
    }
  }
  if (cur.length > 0) parts.push(cur);
  return parts.map((p) => p.trim()).filter((p) => p.length > 0);
}

export function parseSelect(select: string): SelectNode {
  const node: SelectNode = { star: false, columns: [], embeds: [] };
  for (const raw of splitTopLevel(select.replace(/\s+/g, " "))) {
    const item = raw.trim();
    if (item === "*") {
      node.star = true;
      continue;
    }
    const paren = item.indexOf("(");
    if (paren >= 0) {
      if (!item.endsWith(")")) throw new FakeUnsupportedError(`select の埋め込みを解析できない: ${item}`);
      const head = item.slice(0, paren);
      const inner = item.slice(paren + 1, -1);
      let alias: string | null = null;
      let rest = head;
      const colon = head.indexOf(":");
      if (colon >= 0) {
        alias = head.slice(0, colon);
        rest = head.slice(colon + 1);
      }
      const [relation, ...mods] = rest.split("!");
      if (!relation) throw new FakeUnsupportedError(`select の埋め込みを解析できない: ${item}`);
      node.embeds.push({
        alias: alias ?? relation,
        relation,
        inner: mods.includes("inner"),
        node: parseSelect(inner),
      });
      continue;
    }
    if (item.includes("->")) throw new FakeUnsupportedError(`JSON 演算子は未対応: ${item}`);
    let alias: string | null = null;
    let name = item;
    const colon = item.indexOf(":");
    if (colon >= 0 && item[colon + 1] !== ":") {
      alias = item.slice(0, colon);
      name = item.slice(colon + 1);
    }
    name = name.split("::")[0] ?? name;
    node.columns.push({ alias: alias ?? name, name });
  }
  return node;
}

// ---------------------------------------------------------------------------
// フィルタ
// ---------------------------------------------------------------------------
type Cond =
  | { kind: "cmp"; path: string[]; op: string; value: unknown; negate: boolean }
  | { kind: "or"; conds: Cond[]; path: string[] }
  | { kind: "and"; conds: Cond[]; path: string[] };

function compare(a: unknown, b: unknown): number {
  if (typeof a === "number" || typeof b === "number") {
    const x = Number(a);
    const y = Number(b);
    return x === y ? 0 : x < y ? -1 : 1;
  }
  const x = String(a);
  const y = String(b);
  return x === y ? 0 : x < y ? -1 : 1;
}

function parseLiteral(v: string): unknown {
  if (v === "null") return null;
  if (v === "true") return true;
  if (v === "false") return false;
  return v;
}

function likeToRegex(pattern: string, flags: string): RegExp {
  const escaped = pattern.replace(/[.+?^${}()|[\]\\]/g, "\\$&").replace(/[%*]/g, ".*").replace(/_/g, ".");
  return new RegExp(`^${escaped}$`, flags);
}

function evalCmp(value: unknown, op: string, target: unknown): boolean {
  switch (op) {
    case "eq":
      if (value === null || value === undefined) return false;
      return compare(value, target) === 0;
    case "neq":
      if (value === null || value === undefined) return false;
      return compare(value, target) !== 0;
    case "gt":
      return value !== null && value !== undefined && compare(value, target) > 0;
    case "gte":
      return value !== null && value !== undefined && compare(value, target) >= 0;
    case "lt":
      return value !== null && value !== undefined && compare(value, target) < 0;
    case "lte":
      return value !== null && value !== undefined && compare(value, target) <= 0;
    case "in": {
      const list = Array.isArray(target) ? target : [];
      return value !== null && value !== undefined && list.some((t) => compare(value, t) === 0);
    }
    case "is":
      if (target === null) return value === null || value === undefined;
      return value === target;
    case "like":
      return typeof value === "string" && likeToRegex(String(target), "").test(value);
    case "ilike":
      return typeof value === "string" && likeToRegex(String(target), "i").test(value);
    default:
      throw new FakeUnsupportedError(`フィルタの演算子 ${op} は未対応`);
  }
}

// PostgREST の or 文字列 ("a.eq.1,and(b.gt.2,c.lt.3)") を解析する
function parseLogic(expr: string, path: string[]): Cond[] {
  return splitTopLevel(expr).map((part) => {
    const m = /^(and|or)\((.*)\)$/.exec(part);
    if (m) {
      const conds = parseLogic(m[2] ?? "", path);
      return m[1] === "and" ? { kind: "and" as const, conds, path } : { kind: "or" as const, conds, path };
    }
    const segs = part.split(".");
    let negate = false;
    // col.not.op.value / col.op.value
    const col = segs.shift() ?? "";
    let op = segs.shift() ?? "";
    if (op === "not") {
      negate = true;
      op = segs.shift() ?? "";
    }
    const rawValue = segs.join(".");
    let value: unknown = parseLiteral(rawValue);
    if (op === "in") {
      value = rawValue.replace(/^\(|\)$/g, "").split(",").map((s) => parseLiteral(s.replace(/^"|"$/g, "")));
    }
    return { kind: "cmp" as const, path: [...path, ...col.split("->")], op, value, negate };
  });
}

function rowMatches(row: Row, cond: Cond): boolean {
  if (cond.kind === "or") return cond.conds.some((c) => rowMatches(row, c));
  if (cond.kind === "and") return cond.conds.every((c) => rowMatches(row, c));
  const column = cond.path[cond.path.length - 1] ?? "";
  const result = evalCmp(row[column], cond.op, cond.value);
  return cond.negate ? !result : result;
}

// ---------------------------------------------------------------------------
// クエリの評価
// ---------------------------------------------------------------------------
type Order = { path: string[]; column: string; ascending: boolean; nullsFirst: boolean | undefined };
type Window = { path: string[]; offset: number; limit: number | null };

type State = {
  table: string;
  select: SelectNode;
  conds: Cond[]; // path は埋め込みの alias の列 (トップレベルは [])
  orders: Order[];
  windows: Window[];
  single: "none" | "single" | "maybe";
  count: boolean;
  head: boolean;
};

function sameEmbedPath(condPath: string[], embedPath: string[], embedNames: string[][]): boolean {
  if (condPath.length !== embedPath.length) return false;
  return condPath.every((seg, i) => (embedNames[i] ?? []).includes(seg));
}

function sortRows(rows: Row[], orders: Order[]): Row[] {
  if (orders.length === 0) return rows;
  return [...rows].sort((a, b) => {
    for (const o of orders) {
      const va = o.column.includes("(") ? embeddedValue(a, o.column) : a[o.column];
      const vb = o.column.includes("(") ? embeddedValue(b, o.column) : b[o.column];
      const aNull = va === null || va === undefined;
      const bNull = vb === null || vb === undefined;
      if (aNull || bNull) {
        if (aNull && bNull) continue;
        const nullsFirst = o.nullsFirst ?? !o.ascending; // Postgres の既定: ASC は NULLS LAST、DESC は NULLS FIRST
        return aNull === nullsFirst ? -1 : 1;
      }
      const c = compare(va, vb);
      if (c !== 0) return o.ascending ? c : -c;
    }
    return 0;
  });
}

// order("competitions(date)") のような、to-one の埋め込みの列での並び替え
function embeddedValue(row: Row, spec: string): unknown {
  const m = /^([^(]+)\(([^)]+)\)$/.exec(spec);
  if (!m) throw new FakeUnsupportedError(`order の指定を解析できない: ${spec}`);
  const embed = row[m[1] ?? ""];
  if (Array.isArray(embed)) throw new FakeUnsupportedError(`to-many の埋め込みでの並び替えは未対応: ${spec}`);
  return embed && typeof embed === "object" ? (embed as Row)[m[2] ?? ""] : null;
}

function materialize(
  tables: Tables,
  table: string,
  rows: Row[],
  node: SelectNode,
  state: State,
  path: string[],
  names: string[][],
): Row[] {
  const out: Row[] = [];
  for (const row of rows) {
    const o: Row = {};
    if (node.star) Object.assign(o, row);
    for (const c of node.columns) {
      if (!(c.name in row)) throw new FakeUnsupportedError(`${table} に列 ${c.name} が無い (フィクスチャに足す)`);
      o[c.alias] = row[c.name];
    }
    let drop = false;
    for (const e of node.embeds) {
      const rel = RELATIONS[table]?.[e.relation];
      if (!rel) throw new FakeUnsupportedError(`${table} から ${e.relation} への埋め込みは未対応`);
      const childPath = [...path, e.alias];
      const childNames = [...names, [e.alias, e.relation]];
      let children = (tables[rel.table] ?? []).filter(
        (r) => r[rel.foreignKey] !== null && r[rel.foreignKey] !== undefined && compare(r[rel.foreignKey], row[rel.localKey]) === 0,
      );
      const conds = state.conds.filter((c) => sameEmbedPath(c.path.slice(0, -1), childPath, childNames));
      children = children.filter((r) => conds.every((c) => rowMatches(r, c)));
      const orders = state.orders.filter((ord) => sameEmbedPath(ord.path, childPath, childNames));
      children = sortRows(children, orders);
      const win = state.windows.find((w) => sameEmbedPath(w.path, childPath, childNames));
      if (win) children = children.slice(win.offset, win.limit === null ? undefined : win.offset + win.limit);
      const mat = materialize(tables, rel.table, children, e.node, state, childPath, childNames);
      if (rel.kind === "one") {
        o[e.alias] = mat[0] ?? null;
        if (e.inner && !mat[0]) drop = true;
      } else {
        o[e.alias] = mat;
        if (e.inner && mat.length === 0) drop = true;
      }
    }
    if (!drop) out.push(o);
  }
  return out;
}

/** PostgREST の max_rows (Supabase の既定 1000)。range・limit で多く頼んでも、1回の応答はこの件数で黙って切られる */
export const DEFAULT_MAX_ROWS = 1000;

function run(tables: Tables, state: State, maxRows: number): { data: unknown; error: unknown; count: number | null } {
  const base = tables[state.table];
  if (!base) throw new FakeUnsupportedError(`テーブル ${state.table} はフィクスチャに無い`);
  const topConds = state.conds.filter((c) => c.path.length <= 1);
  let rows = base.filter((r) => topConds.every((c) => rowMatches(r, c)));
  // 埋め込みの列への条件は、トップレベルの or の中に入っていても未対応 (誤って素通りさせない)
  for (const c of state.conds) {
    if (c.kind !== "cmp" && c.path.length === 0) {
      const walk = (x: Cond): void => {
        if (x.kind === "cmp" && x.path.length > 1) throw new FakeUnsupportedError("or の中の埋め込みの列は未対応");
        if (x.kind !== "cmp") x.conds.forEach(walk);
      };
      walk(c);
    }
  }
  let out = materialize(tables, state.table, rows, state.select, state, [], []);
  out = sortRows(out, state.orders.filter((o) => o.path.length === 0));
  const total = out.length;
  const win = state.windows.find((w) => w.path.length === 0);
  if (win) out = out.slice(win.offset, win.limit === null ? undefined : win.offset + win.limit);
  if (state.single === "none") out = out.slice(0, maxRows);
  rows = out;
  const count = state.count ? total : null;
  if (state.head) return { data: null, error: null, count };
  if (state.single === "single") {
    if (rows.length !== 1) {
      return { data: null, error: { code: "PGRST116", message: "JSON object requested, multiple (or no) rows returned" }, count };
    }
    return { data: rows[0], error: null, count };
  }
  if (state.single === "maybe") {
    if (rows.length > 1) return { data: null, error: { code: "PGRST116", message: "multiple rows returned" }, count };
    return { data: rows[0] ?? null, error: null, count };
  }
  return { data: rows, error: null, count };
}

// ---------------------------------------------------------------------------
// supabase-js 風の連鎖
// ---------------------------------------------------------------------------
function pathOf(column: string): { path: string[]; column: string } {
  const segs = column.split(".");
  const col = segs.pop() ?? column;
  return { path: segs, column: col };
}

export type RpcError = { code: string; message: string; details?: string | null; hint?: string | null };
export type RpcResponse = { data: unknown; error: RpcError | null };
/** rpc の代役。tables は同じフェイクの表 (代役が行を足せば、その後の from() の問い合わせに出る) */
export type RpcImpl = (args: Record<string, unknown>, tables: Tables) => RpcResponse;
export type RecordedRpc = { name: string; args: Record<string, unknown> };

export type SupabaseFake = {
  client: Record<string, unknown>;
  calls: RecordedQuery[];
  /** rpc の呼び出し (名前と引数。引数は捨てない) */
  rpcCalls: RecordedRpc[];
  /** 引数を含めて ops を検索する */
  findOps(table: string, method: string): RecordedOp[];
};

export function createSupabaseFake(
  tables: Tables,
  options: { maxRows?: number; rpc?: Record<string, RpcImpl> } = {},
): SupabaseFake {
  const maxRows = options.maxRows ?? DEFAULT_MAX_ROWS;
  const calls: RecordedQuery[] = [];
  const rpcCalls: RecordedRpc[] = [];

  const from = (table: string) => {
    const rec: RecordedQuery = { table, select: null, ops: [] };
    calls.push(rec);
    const state: State = {
      table,
      select: { star: true, columns: [], embeds: [] },
      conds: [],
      orders: [],
      windows: [],
      single: "none",
      count: false,
      head: false,
    };

    const addCmp = (column: string, op: string, value: unknown, negate = false) => {
      const { path, column: col } = pathOf(column);
      state.conds.push({ kind: "cmp", path: [...path, col], op, value, negate });
    };

    const builder: Record<string, unknown> = {};
    const chain = (method: string, fn: (...args: unknown[]) => void) => {
      builder[method] = (...args: unknown[]) => {
        rec.ops.push({ method, args });
        fn(...args);
        return builder;
      };
    };

    chain("select", (columns, opts) => {
      rec.select = typeof columns === "string" ? columns : "*";
      state.select = parseSelect(rec.select);
      const o = (opts ?? {}) as { count?: string; head?: boolean };
      state.count = Boolean(o.count);
      state.head = Boolean(o.head);
    });
    for (const op of ["eq", "neq", "gt", "gte", "lt", "lte", "like", "ilike", "is"]) {
      chain(op, (column, value) => addCmp(String(column), op, value));
    }
    chain("in", (column, values) => addCmp(String(column), "in", values));
    chain("not", (column, op, value) => addCmp(String(column), String(op), parseLiteral(String(value)), true));
    chain("filter", (column, op, value) => addCmp(String(column), String(op), parseLiteral(String(value))));
    chain("match", (obj) => {
      for (const [k, v] of Object.entries((obj ?? {}) as Row)) addCmp(k, "eq", v);
    });
    chain("or", (expr, opts) => {
      const o = (opts ?? {}) as { referencedTable?: string; foreignTable?: string };
      const ref = o.referencedTable ?? o.foreignTable;
      const path = ref ? ref.split(".") : [];
      if (path.length > 0) throw new FakeUnsupportedError("埋め込みへの or は未対応");
      state.conds.push({ kind: "or", conds: parseLogic(String(expr), []), path: [] });
    });
    chain("order", (column, opts) => {
      const o = (opts ?? {}) as { ascending?: boolean; nullsFirst?: boolean; referencedTable?: string; foreignTable?: string };
      const ref = o.referencedTable ?? o.foreignTable;
      state.orders.push({
        path: ref ? ref.split(".") : [],
        column: String(column),
        ascending: o.ascending ?? true,
        nullsFirst: o.nullsFirst,
      });
    });
    chain("limit", (n, opts) => {
      const o = (opts ?? {}) as { referencedTable?: string; foreignTable?: string };
      const ref = o.referencedTable ?? o.foreignTable;
      state.windows.push({ path: ref ? ref.split(".") : [], offset: 0, limit: Number(n) });
    });
    chain("range", (a, b, opts) => {
      const o = (opts ?? {}) as { referencedTable?: string; foreignTable?: string };
      const ref = o.referencedTable ?? o.foreignTable;
      state.windows.push({ path: ref ? ref.split(".") : [], offset: Number(a), limit: Number(b) - Number(a) + 1 });
    });
    chain("single", () => {
      state.single = "single";
    });
    chain("maybeSingle", () => {
      state.single = "maybe";
    });
    chain("returns", () => {});
    chain("abortSignal", () => {});
    chain("throwOnError", () => {
      throw new FakeUnsupportedError("throwOnError は未対応");
    });
    for (const m of ["insert", "update", "upsert", "delete"]) {
      builder[m] = (...args: unknown[]) => {
        rec.ops.push({ method: m, args });
        throw new Error(`[supabaseFake] ツールが ${table} に直接 ${m} した (書き込みは RPC だけで行う)`);
      };
    }
    builder.then = (resolve: (v: unknown) => unknown, reject: (e: unknown) => unknown) => {
      try {
        return Promise.resolve(run(tables, state, maxRows)).then(resolve, reject);
      } catch (e) {
        return Promise.reject(e).then(resolve, reject);
      }
    };
    return builder;
  };

  const client: Record<string, unknown> = {
    from,
    schema: () => client,
    rpc: (name: string, args?: Record<string, unknown>) => {
      const impl = options.rpc?.[name];
      if (!impl) {
        throw new Error(`[supabaseFake] rpc(${name}) の代役が無い (読み取りツールは rpc を使わない。作成ツールは createRpcFake を渡す)`);
      }
      rpcCalls.push({ name, args: structuredClone(args ?? {}) });
      let settled: RpcResponse | null = null;
      const result = (): RpcResponse => (settled ??= impl(args ?? {}, tables));
      // supabase-js の rpc() は PostgrestFilterBuilder を返す。jsonb を返す関数なので連鎖は素通しにする
      const builder: Record<string, unknown> = {};
      for (const m of ["single", "maybeSingle", "abortSignal", "returns", "select"]) builder[m] = () => builder;
      builder.throwOnError = () => {
        throw new FakeUnsupportedError("rpc の throwOnError は未対応");
      };
      builder.then = (resolve: (v: unknown) => unknown, reject: (e: unknown) => unknown) => {
        try {
          return Promise.resolve(result()).then(resolve, reject);
        } catch (e) {
          return Promise.reject(e).then(resolve, reject);
        }
      };
      return builder;
    },
    auth: {
      getUser: () => {
        throw new Error("[supabaseFake] 読み取りツールが auth.getUser を呼んだ (本人は ctx.userId で渡す)");
      },
    },
  };

  return {
    client,
    calls,
    rpcCalls,
    findOps(table, method) {
      return calls.filter((c) => c.table === table).flatMap((c) => c.ops.filter((o) => o.method === method));
    },
  };
}
