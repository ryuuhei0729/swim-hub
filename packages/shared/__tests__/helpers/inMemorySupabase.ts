// =============================================================================
// 表の中身を持つ小さな Supabase クライアントの偽物 (web・mobile 共用。QA が所有するテスト基盤)
// web は apps/web/__tests__/utils/inMemorySupabase.ts、mobile は @apps/shared/__tests__/helpers/inMemorySupabase から使う
//
// 既存の route テスト (videos-confirm-route.test.ts など) は `.update().eq().select()` の形を
// そのまま組んだフェイクを使っており、実装が `.is()` を足すなど問い合わせの形を変えるだけで
// テストが壊れる。こちらは from(table) 以降のメソッドチェーンを実際に解釈して、行を返す・書き換える。
// 「どの問い合わせで目的を果たすか」は実装に任せ、表の最終状態と応答だけを観測するためのもの。
//
// 失敗の注入: failSelect (表と何回目かで SELECT を失敗させる) / failUpdate
// 対応: select / insert / update / delete、eq / neq / is / in / gt / gte / lt / lte / match、
//       order / limit (limit のみ反映)、single / maybeSingle、await (then)
// RLS は表ごとの関数で模す (policies)。DB 側の実際の RLS は pgTAP で検証する。
// =============================================================================

export type Row = Record<string, unknown>;

export interface FakeError {
  message: string;
  code?: string;
}

export interface TablePolicy {
  /** SELECT / UPDATE / DELETE で行が見えるか (RLS の USING) */
  visible?: (row: Row) => boolean;
  /** UPDATE の対象にできるか (UPDATE ポリシーの USING。visible に加えて評価する) */
  updatable?: (row: Row) => boolean;
  /** UPDATE 後の行が WITH CHECK を満たすか。false なら 42501 で失敗させる */
  checkUpdate?: (next: Row) => boolean;
  /** INSERT する行が WITH CHECK を満たすか。false なら 42501 で失敗させ、1行も入れない */
  checkInsert?: (row: Row) => boolean;
}

export interface WriteEvent {
  table: string;
  op: "insert" | "update" | "delete";
  rows: Row[];
  values?: Row;
}

export interface InMemorySupabaseOptions {
  tables: Record<string, Row[]>;
  policies?: Record<string, TablePolicy>;
  /** 指定した表の SELECT を失敗させる (null なら成功)。何回目の SELECT か (表ごとに 1 から) も渡す */
  failSelect?: (table: string, nth: number) => FakeError | null;
  /** 指定した表の UPDATE を失敗させる (null なら成功) */
  failUpdate?: (table: string, values: Row) => FakeError | null;
  /** SELECT を実行する直前に待つ (並行実行の再現用) */
  beforeSelect?: (table: string) => Promise<void>;
  /** 書き込みが起きるたびに呼ばれる (呼び出し順の記録用) */
  onWrite?: (event: WriteEvent) => void;
}

type Filter = (row: Row) => boolean;

function toComparable(value: unknown): number | string {
  if (typeof value === "number") return value;
  if (typeof value === "string" && /^\d{4}-\d{2}-\d{2}T/.test(value)) return Date.parse(value);
  return String(value);
}

function compare(a: unknown, b: unknown): number {
  const ca = toComparable(a);
  const cb = toComparable(b);
  if (typeof ca === "number" && typeof cb === "number") return ca - cb;
  return String(ca).localeCompare(String(cb));
}

interface Result {
  data: unknown;
  error: FakeError | null;
  count?: number | null;
}

/** failSelect の「何回目の SELECT か」を、偽物ごと (opts ごと)・表ごとに数える */
const selectCounts = new WeakMap<InMemorySupabaseOptions, Map<string, number>>();

class QueryBuilder implements PromiseLike<Result> {
  private filters: Filter[] = [];
  private op: "select" | "insert" | "update" | "delete" = "select";
  private values: Row | Row[] | null = null;
  private returning = false;
  private singleMode: "single" | "maybeSingle" | null = null;
  private limitCount: number | null = null;

  constructor(
    private readonly table: string,
    private readonly opts: InMemorySupabaseOptions,
  ) {}

  select(_columns?: string, _options?: unknown): this {
    if (this.op === "select") return this;
    this.returning = true;
    return this;
  }
  insert(values: Row | Row[]): this {
    this.op = "insert";
    this.values = values;
    return this;
  }
  update(values: Row): this {
    this.op = "update";
    this.values = values;
    return this;
  }
  delete(): this {
    this.op = "delete";
    return this;
  }
  eq(column: string, value: unknown): this {
    this.filters.push((r) => r[column] === value);
    return this;
  }
  neq(column: string, value: unknown): this {
    this.filters.push((r) => r[column] !== value);
    return this;
  }
  is(column: string, value: unknown): this {
    this.filters.push((r) => (value === null ? r[column] === null || r[column] === undefined : r[column] === value));
    return this;
  }
  in(column: string, values: unknown[]): this {
    this.filters.push((r) => values.includes(r[column]));
    return this;
  }
  gt(column: string, value: unknown): this {
    this.filters.push((r) => r[column] != null && compare(r[column], value) > 0);
    return this;
  }
  gte(column: string, value: unknown): this {
    this.filters.push((r) => r[column] != null && compare(r[column], value) >= 0);
    return this;
  }
  lt(column: string, value: unknown): this {
    this.filters.push((r) => r[column] != null && compare(r[column], value) < 0);
    return this;
  }
  lte(column: string, value: unknown): this {
    this.filters.push((r) => r[column] != null && compare(r[column], value) <= 0);
    return this;
  }
  match(query: Row): this {
    for (const [k, v] of Object.entries(query)) this.eq(k, v);
    return this;
  }
  order(_column: string, _options?: unknown): this {
    return this;
  }
  limit(count: number): this {
    this.limitCount = count;
    return this;
  }
  single(): PromiseLike<Result> {
    this.singleMode = "single";
    return this;
  }
  maybeSingle(): PromiseLike<Result> {
    this.singleMode = "maybeSingle";
    return this;
  }

  then<TResult1 = Result, TResult2 = never>(
    onfulfilled?: ((value: Result) => TResult1 | PromiseLike<TResult1>) | null,
    onrejected?: ((reason: unknown) => TResult2 | PromiseLike<TResult2>) | null,
  ): PromiseLike<TResult1 | TResult2> {
    return this.execute().then(onfulfilled, onrejected);
  }

  private rows(): Row[] {
    const rows = this.opts.tables[this.table];
    if (!rows) throw new Error(`inMemorySupabase: unknown table "${this.table}"`);
    return rows;
  }

  private visibleRows(): Row[] {
    const visible = this.opts.policies?.[this.table]?.visible ?? (() => true);
    return this.rows().filter((r) => visible(r) && this.filters.every((f) => f(r)));
  }

  private shape(rows: Row[]): Result {
    const limited = this.limitCount !== null ? rows.slice(0, this.limitCount) : rows;
    const copies = limited.map((r) => ({ ...r }));
    if (this.singleMode === null) return { data: copies, error: null, count: copies.length };
    if (copies.length === 1) return { data: copies[0], error: null };
    if (copies.length === 0 && this.singleMode === "maybeSingle") return { data: null, error: null };
    return {
      data: null,
      error: { code: "PGRST116", message: `JSON object requested, ${copies.length} rows returned` },
    };
  }

  private async execute(): Promise<Result> {
    // 他の非同期処理と順序が入れ替わる余地を本物と同じく残す
    await Promise.resolve();
    switch (this.op) {
      case "select": {
        await this.opts.beforeSelect?.(this.table);
        if (this.opts.failSelect) {
          const counts = (selectCounts.get(this.opts) ?? new Map<string, number>());
          selectCounts.set(this.opts, counts);
          const nth = (counts.get(this.table) ?? 0) + 1;
          counts.set(this.table, nth);
          const failure = this.opts.failSelect(this.table, nth);
          if (failure) return { data: null, error: failure };
        }
        return this.shape(this.visibleRows());
      }
      case "insert": {
        const list = Array.isArray(this.values) ? this.values : [this.values ?? {}];
        const inserted = list.map((v) => ({ ...v }));
        const checkInsert = this.opts.policies?.[this.table]?.checkInsert;
        if (checkInsert && !inserted.every((r) => checkInsert(r))) {
          return {
            data: null,
            error: { code: "42501", message: `new row violates row-level security policy for table "${this.table}"` },
          };
        }
        this.rows().push(...inserted);
        this.opts.onWrite?.({ table: this.table, op: "insert", rows: inserted });
        return this.returning ? this.shape(inserted) : { data: null, error: null };
      }
      case "update": {
        const values = (this.values ?? {}) as Row;
        const failure = this.opts.failUpdate?.(this.table, values) ?? null;
        if (failure) return { data: null, error: failure };
        const policy = this.opts.policies?.[this.table];
        const targets = this.visibleRows().filter((r) => policy?.updatable?.(r) ?? true);
        for (const target of targets) {
          const next = { ...target, ...values };
          if (policy?.checkUpdate && !policy.checkUpdate(next)) {
            return {
              data: null,
              error: { code: "42501", message: `new row violates row-level security policy for table "${this.table}"` },
            };
          }
        }
        for (const target of targets) Object.assign(target, values);
        this.opts.onWrite?.({ table: this.table, op: "update", rows: targets.map((r) => ({ ...r })), values });
        return this.returning ? this.shape(targets) : { data: null, error: null };
      }
      case "delete": {
        const targets = this.visibleRows();
        const all = this.rows();
        for (const target of targets) all.splice(all.indexOf(target), 1);
        this.opts.onWrite?.({ table: this.table, op: "delete", rows: targets });
        return this.returning ? this.shape(targets) : { data: null, error: null };
      }
    }
  }
}

/**
 * 表の中身を持つ Supabase クライアントの偽物を作る。
 * 返り値の client を `as unknown as SupabaseClient` にキャストして route に渡す。
 */
export function createInMemorySupabase(opts: InMemorySupabaseOptions) {
  return {
    from: (table: string) => new QueryBuilder(table, opts),
    rpc: (fn: string) => {
      throw new Error(`inMemorySupabase: rpc("${fn}") is not supported in this fake`);
    },
  };
}
