// Worker の統合テスト用: Supabase (GoTrue と PostgREST) の HTTP 応答の代役。globalThis.fetch に差し込む。
// supabase-js は実物を使い、HTTP だけを差し替える (Worker がどう client を作っても同じ経路を通る)。
//
// 発行するトークンは、ログ・応答・KV に漏れていないかを探せるよう、目印の文字列 (SBSECRET...) を含める。
// 応答の振る舞いは behavior で切り替える。

import { STYLES } from "./swimData";

export const SUPABASE_URL = "https://sb.test";
export const TEST_USER_ID = "11111111-1111-4111-8111-111111111111";
export const TEST_USER_EMAIL = "me-swimmer@example.test";
/** 別の利用者 (grants の API で「他人の grant」を作るため。PR3b) */
export const OTHER_USER_ID = "22222222-2222-4222-8222-222222222222";

export type GetUserBehavior = "ok" | "session_missing" | "bad_jwt" | "network" | "502" | "503";
export type VerifyBehavior = "ok" | "otp_expired" | "network";
export type RefreshBehavior = "ok" | "invalid" | "already_used" | "503" | "network";
/** 予約の RPC の応答。{ status, error } は PostgREST のエラー (保護者のトリガの 42501 など。13.2) */
export type RateLimitBehavior =
  | { allowed: boolean; limited_by: "minute" | "day" | null }
  | "network"
  | { status: number; error: { code: string; message: string; details?: string | null; hint?: string | null } };
export type GuardianBehavior = boolean | "network";
/** 作成の RPC (mcp_create_*) の応答。echo は payload から返り値の形 (fixtures/createRpcFake.ts の冒頭) を組んで返す */
export type CreateRpcBehavior = "echo" | "network" | { status: number; error: { code: string; message: string; details?: string | null; hint?: string | null } };
export type SubscriptionBehavior = { plan: string; status: string | null; premium_expires_at: string | null } | null;
/** users の読み取り (PR3b の 13歳未満の判定) の応答 */
export type UsersReadBehavior = "ok" | "network" | "500";

export const CREATE_RPC_PATHS = ["/rest/v1/rpc/mcp_create_practice_log", "/rest/v1/rpc/mcp_create_competition_result"];

/** 修正・削除の RPC (PR2b) と、見つからないときの hint (入力の項目名。fixtures/updateRpcFake.ts の冒頭) */
export const UPDATE_DELETE_RPC_HINTS: Record<string, string> = {
  "/rest/v1/rpc/mcp_update_record": "record_id",
  "/rest/v1/rpc/mcp_update_competition": "competition_id",
  "/rest/v1/rpc/mcp_update_practice_log": "practice_log_id",
  "/rest/v1/rpc/mcp_update_practice": "practice_id",
  "/rest/v1/rpc/mcp_delete_record": "record_id",
  "/rest/v1/rpc/mcp_delete_practice": "practice_id",
};
/** 修正・削除の RPC の応答。not_found は P0002 (PostgREST は 404) で、hint は経路ごとの入力の項目名 */
export type UpdateRpcBehavior = "not_found" | "network" | { status: number; error: { code: string; message: string; details?: string | null; hint?: string | null } };

type Obj = Record<string, unknown>;

function echoPractice(payload: Obj): Obj {
  const p = (payload.practice ?? {}) as Obj;
  return {
    already_saved: false,
    practice: { id: p.id, date: p.date, title: p.title ?? null, place: p.place ?? null, note: p.note ?? null },
    logs: ((payload.logs ?? []) as Obj[]).map((l) => ({
      id: l.id, style: l.style, swim_category: l.swim_category, distance: l.distance, rep_count: l.rep_count,
      set_count: l.set_count, circle: l.circle ?? null, note: l.note ?? null,
      times: ((l.times ?? []) as Obj[]).map((t) => ({ set_number: t.set_number, rep_number: t.rep_number, time: t.time })),
    })),
  };
}

function echoCompetition(payload: Obj): Obj {
  const c = (payload.competition ?? {}) as Obj;
  const competition =
    c.mode === "new"
      ? { id: c.id, title: c.title, date: c.date, end_date: c.end_date ?? null, place: c.place ?? null, pool_type: c.pool_type }
      : { id: c.id, title: "既存の大会", date: "2026-11-15", end_date: null, place: null, pool_type: 0 };
  return {
    already_saved: false,
    competition,
    records: ((payload.records ?? []) as Obj[]).map((r) => ({
      id: r.id, style_id: r.style_id, time: r.time, reaction_time: r.reaction_time ?? null, note: r.note ?? null,
      splits: ((r.splits ?? []) as Obj[]).map((s) => ({ distance: s.distance, split_time: s.split_time })),
    })),
  };
}

export type SupabaseCall = { method: string; path: string; search: string; headers: Record<string, string>; body: unknown };

const b64url = (s: string) => Buffer.from(s).toString("base64url");

export function createSupabaseHttp(options: { sessionTtlSeconds?: number } = {}) {
  let counter = 0;
  const behavior = {
    getUser: "ok" as GetUserBehavior,
    verify: "ok" as VerifyBehavior,
    refresh: "ok" as RefreshBehavior,
    rateLimit: { allowed: true, limited_by: null } as RateLimitBehavior,
    /** is_guardian_account() の答え (Contract 11章 裁定1: 保護者アカウントは MCP を使えない) */
    isGuardian: false as GuardianBehavior,
    /** true なら、データの表 (styles・user_subscriptions・ログを除く) の GET を 500 にする (internal_error の文言の確認。13.2) */
    failDataReads: false,
    /** 作成の RPC の応答 (PR2) */
    createRpc: "echo" as CreateRpcBehavior,
    /** 修正・削除の RPC の応答 (PR2b) */
    updateRpc: "not_found" as UpdateRpcBehavior,
    /** 本人の user_subscriptions の行 (null なら行が無い)。既定は無料 */
    subscription: { plan: "free", status: null, premium_expires_at: null } as SubscriptionBehavior,
    sessionTtlSeconds: options.sessionTtlSeconds ?? 3600,
    /** verifyOtp (MCP の /callback) で作るセッションの利用者。既定は TEST_USER_ID */
    userId: TEST_USER_ID,
    /** users.birthday (yyyy-MM-dd)。無い利用者は null (未入力) */
    birthdays: {} as Record<string, string | null>,
    /** users の GET の応答 */
    usersRead: "ok" as UsersReadBehavior,
  };
  const calls: SupabaseCall[] = [];
  /** 発行した Supabase のトークン (漏れの検出用) */
  const issued: string[] = [];
  /** DB の CHECK を通って保存されたログの行 */
  const storedLogRows: Array<Record<string, unknown>> = [];
  /** 今有効なアクセストークン → その利用者 */
  const liveAccessTokens = new Map<string, string>();
  /** Supabase の refresh token → その利用者 */
  const refreshOwner = new Map<string, string>();

  function newSession(userId: string = behavior.userId) {
    counter += 1;
    const exp = Math.floor(Date.now() / 1000) + behavior.sessionTtlSeconds;
    const header = b64url(JSON.stringify({ alg: "HS256", typ: "JWT" }));
    const payload = b64url(
      JSON.stringify({ sub: userId, role: "authenticated", aud: "authenticated", exp, session_id: `sess-${counter}`, email: emailOf(userId) }),
    );
    const access = `${header}.${payload}.SBSECRETACCESS${counter}xyz`;
    const refresh = `SBSECRETREFRESH${counter}xyz`;
    issued.push(access, `SBSECRETACCESS${counter}`, refresh);
    liveAccessTokens.set(access, userId);
    refreshOwner.set(refresh, userId);
    return {
      access_token: access,
      refresh_token: refresh,
      token_type: "bearer",
      expires_in: behavior.sessionTtlSeconds,
      expires_at: exp,
      user: userJson(userId),
    };
  }

  function emailOf(userId: string): string {
    return userId === TEST_USER_ID ? TEST_USER_EMAIL : `user-${userId.slice(0, 8)}@example.test`;
  }

  function userJson(userId: string = TEST_USER_ID) {
    return {
      id: userId,
      aud: "authenticated",
      role: "authenticated",
      email: emailOf(userId),
      app_metadata: { provider: "email" },
      user_metadata: {},
      created_at: "2026-01-01T00:00:00Z",
    };
  }

  const json = (status: number, body: unknown, extra: Record<string, string> = {}) =>
    new Response(body === undefined ? null : JSON.stringify(body), {
      status,
      headers: { "content-type": "application/json", ...extra },
    });

  function stylesQuery(url: URL, headers: Record<string, string>): Response {
    let rows = STYLES;
    for (const [k, v] of url.searchParams) {
      if (["select", "limit", "order", "offset"].includes(k)) continue;
      const m = /^(eq|ilike)\.(.*)$/.exec(v);
      if (!m) continue;
      const [, op, value] = m;
      rows = rows.filter((r) =>
        op === "eq" ? String(r[k]) === value : String(r[k]).toLowerCase() === String(value).toLowerCase(),
      );
    }
    if ((headers.accept ?? "").includes("vnd.pgrst.object")) {
      if (rows.length !== 1) return json(406, { code: "PGRST116", message: "JSON object requested, multiple (or no) rows returned" });
      return json(200, rows[0]);
    }
    return json(200, rows);
  }

  const fetchImpl = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const req = input instanceof Request ? input : new Request(String(input), init);
    const url = new URL(req.url);
    if (url.origin !== SUPABASE_URL) {
      throw new Error(`テストの fetch スタブ: Supabase 以外への通信 ${req.method} ${url.href}`);
    }
    const headers: Record<string, string> = {};
    req.headers.forEach((v, k) => {
      headers[k] = v;
    });
    const text = req.method === "GET" || req.method === "HEAD" ? "" : await req.text();
    let body: unknown = text;
    try {
      body = text ? JSON.parse(text) : null;
    } catch {
      // そのまま文字列
    }
    calls.push({ method: req.method, path: url.pathname, search: url.search, headers, body });

    // ---- GoTrue
    if (url.pathname === "/auth/v1/user" && req.method === "GET") {
      const token = (headers.authorization ?? "").replace(/^Bearer /, "");
      switch (behavior.getUser) {
        case "network":
          throw new TypeError("fetch failed");
        case "502":
          return json(502, { message: "Bad Gateway" });
        case "503":
          return json(503, { message: "Service Unavailable" });
        case "session_missing":
          return json(403, { code: 403, error_code: "session_not_found", msg: "Session from session_id claim in JWT does not exist" });
        case "bad_jwt":
          return json(403, { code: 403, error_code: "bad_jwt", msg: "invalid JWT: unable to parse or verify signature" });
        default:
          if (!liveAccessTokens.has(token)) {
            return json(403, { code: 403, error_code: "bad_jwt", msg: "invalid JWT" });
          }
          return json(200, userJson(liveAccessTokens.get(token)));
      }
    }
    if (url.pathname === "/auth/v1/verify" && req.method === "POST") {
      switch (behavior.verify) {
        case "network":
          throw new TypeError("fetch failed");
        case "otp_expired":
          return json(403, { code: 403, error_code: "otp_expired", msg: "Email link is invalid or has expired" });
        default:
          return json(200, newSession());
      }
    }
    if (url.pathname === "/auth/v1/logout" && req.method === "POST") {
      // signOut: 渡されたアクセストークンのセッションを失効させる (scope=local ならそのセッションだけ)
      liveAccessTokens.delete((headers.authorization ?? "").replace(/^Bearer /, ""));
      return new Response(null, { status: 204 });
    }
    if (url.pathname === "/auth/v1/token" && url.searchParams.get("grant_type") === "refresh_token") {
      switch (behavior.refresh) {
        case "network":
          throw new TypeError("fetch failed");
        case "503":
          return json(503, { message: "Service Unavailable" });
        case "invalid":
          return json(400, { code: 400, error_code: "refresh_token_not_found", msg: "Invalid Refresh Token: Refresh Token Not Found" });
        case "already_used":
          return json(400, { code: 400, error_code: "refresh_token_already_used", msg: "Invalid Refresh Token: Already Used" });
        default:
          return json(200, newSession(refreshOwner.get(String(((body ?? {}) as Obj).refresh_token ?? "")) ?? behavior.userId));
      }
    }

    // ---- PostgREST
    if (url.pathname === "/rest/v1/rpc/reserve_mcp_tool_call" && req.method === "POST") {
      const rl = behavior.rateLimit;
      if (rl === "network") throw new TypeError("fetch failed");
      if ("status" in rl) return json(rl.status, { details: null, hint: null, ...rl.error });
      return json(200, [rl]);
    }
    if (url.pathname === "/rest/v1/rpc/is_guardian_account" && req.method === "POST") {
      if (behavior.isGuardian === "network") throw new TypeError("fetch failed");
      return json(200, behavior.isGuardian);
    }
    if (CREATE_RPC_PATHS.includes(url.pathname) && req.method === "POST") {
      const b = behavior.createRpc;
      if (b === "network") throw new TypeError("fetch failed");
      if (b !== "echo") return json(b.status, { details: null, hint: null, ...b.error });
      const payload = ((body ?? {}) as Obj).p_payload as Obj;
      return json(200, url.pathname.endsWith("practice_log") ? echoPractice(payload) : echoCompetition(payload));
    }
    if (url.pathname in UPDATE_DELETE_RPC_HINTS && req.method === "POST") {
      const b = behavior.updateRpc;
      if (b === "network") throw new TypeError("fetch failed");
      if (b === "not_found") {
        return json(404, { code: "P0002", message: "not_found", details: null, hint: UPDATE_DELETE_RPC_HINTS[url.pathname] ?? null });
      }
      return json(b.status, { details: null, hint: null, ...b.error });
    }
    if (url.pathname === "/rest/v1/user_subscriptions" && req.method === "GET") {
      const idFilter = url.searchParams.get("id");
      const row = behavior.subscription && idFilter === `eq.${TEST_USER_ID}` ? [{ id: TEST_USER_ID, ...behavior.subscription }] : [];
      if ((headers.accept ?? "").includes("vnd.pgrst.object")) {
        if (row.length !== 1) return json(406, { code: "PGRST116", message: "JSON object requested, multiple (or no) rows returned" });
        return json(200, row[0]);
      }
      return json(200, row);
    }
    if (url.pathname === "/rest/v1/mcp_tool_calls" && req.method === "POST") {
      // migration 20261209000001 の CHECK を再現する: char_length(tool) <= 64・char_length(client_name) <= 100。
      // Postgres の char_length はコードポイントで数えるので、[...s].length で数える (UTF-16 の長さではない)
      const rows = (Array.isArray(body) ? body : [body]) as Array<Record<string, unknown>>;
      const chars = (v: unknown) => (typeof v === "string" ? [...v].length : 0);
      const hasLoneSurrogate = (v: unknown) => typeof v === "string" && /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/.test(v);
      for (const row of rows) {
        if (hasLoneSurrogate(row.tool) || hasLoneSurrogate(row.client_name)) {
          return json(400, { code: "22P05", message: "unsupported Unicode escape sequence" });
        }
        if (chars(row.tool) > 64 || chars(row.client_name) > 100) {
          return json(400, { code: "23514", message: 'new row for relation "mcp_tool_calls" violates check constraint' });
        }
      }
      storedLogRows.push(...rows);
      return new Response(null, { status: 201 });
    }
    if (url.pathname === "/rest/v1/users" && req.method === "GET") {
      // PR3b: /callback が本人のセッションで users.birthday を読む。RLS はチームの仲間の行も見せうるので、
      // id で絞らないと複数の行が返る (本人の行だけを読んでいるかを確かめるため、既知の利用者すべてを返す)
      if (behavior.usersRead === "network") throw new TypeError("fetch failed");
      if (behavior.usersRead === "500") return json(500, { code: "57014", message: "canceling statement due to statement timeout", details: null, hint: null });
      const caller = liveAccessTokens.get((headers.authorization ?? "").replace(/^Bearer /, ""));
      if (!caller) return json(401, { code: "PGRST301", message: "JWT expired", details: null, hint: null });
      // birthdays に書いた利用者を先に並べる (id で絞らずに先頭の行を使う実装を、他人の生年月日で捕まえるため)
      const known = [...new Set([...Object.keys(behavior.birthdays), TEST_USER_ID, OTHER_USER_ID])];
      let rows = known.map((id) => ({ id, birthday: behavior.birthdays[id] ?? null }));
      const idFilter = url.searchParams.get("id");
      if (idFilter) rows = rows.filter((r) => `eq.${r.id}` === idFilter);
      if ((headers.accept ?? "").includes("vnd.pgrst.object")) {
        if (rows.length !== 1) return json(406, { code: "PGRST116", message: "JSON object requested, multiple (or no) rows returned" });
        return json(200, rows[0]);
      }
      return json(200, rows);
    }
    if (url.pathname === "/rest/v1/styles" && req.method === "GET") {
      return stylesQuery(url, headers);
    }
    if (url.pathname.startsWith("/rest/v1/") && req.method === "GET") {
      if (behavior.failDataReads) {
        return json(500, { code: "57014", message: "canceling statement due to statement timeout", details: null, hint: null });
      }
      if ((headers.accept ?? "").includes("vnd.pgrst.object")) {
        return json(406, { code: "PGRST116", message: "JSON object requested, multiple (or no) rows returned" });
      }
      return json(200, [], { "content-range": "*/0" });
    }
    return json(404, { message: `テストの fetch スタブに無い経路: ${req.method} ${url.pathname}` });
  };

  return {
    behavior,
    calls,
    issued,
    fetch: fetchImpl,
    /**
     * ツールのデータを読みに行った問い合わせ (styles・ログ・レート制限を除く)。
     * /callback の生年月日の読み取り (PR3b) だけは除く。それと分かるのは、直前の呼び出し (保護者の判定の RPC を飛ばして) が
     * /callback の verifyOtp (POST /auth/v1/verify) の users の読み取り。ツールの中の users の読み取りは除かない
     * (ツールは verifyOtp を呼ばない。将来ツールが users を読んだら、拒否の経路のテストで捕まる)
     */
    dataQueries(): SupabaseCall[] {
      const isCallbackBirthdayRead = (index: number): boolean => {
        const c = calls[index];
        if (c?.path !== "/rest/v1/users" || c.method !== "GET") return false;
        for (let i = index - 1; i >= 0; i--) {
          const prev = calls[i];
          if (prev?.path === "/rest/v1/rpc/is_guardian_account") continue;
          return prev?.path === "/auth/v1/verify" && prev.method === "POST";
        }
        return false;
      };
      return calls.filter(
        (c, index) =>
          c.path.startsWith("/rest/v1/") &&
          !c.path.startsWith("/rest/v1/rpc/") &&
          c.path !== "/rest/v1/mcp_tool_calls" &&
          c.path !== "/rest/v1/styles" &&
          !isCallbackBirthdayRead(index),
      );
    },
    /** users の読み取り (PR3b の生年月日) */
    usersReads(): SupabaseCall[] {
      return calls.filter((c) => c.path === "/rest/v1/users" && c.method === "GET");
    },
    /** web のログインのセッション (grants の API に渡す Supabase の access_token) を作る */
    issueWebSession(userId: string = TEST_USER_ID): string {
      return newSession(userId).access_token;
    },
    /** そのアクセストークンのセッションを失効させる (ログアウト・期限切れの代わり) */
    expireAccessToken(token: string): void {
      liveAccessTokens.delete(token);
    },
    logRows(): Array<Record<string, unknown>> {
      return calls
        .filter((c) => c.path === "/rest/v1/mcp_tool_calls" && c.method === "POST")
        .flatMap((c) => (Array.isArray(c.body) ? c.body : [c.body]) as Array<Record<string, unknown>>);
    },
    /** DB の CHECK を通って実際に保存されたログの行 */
    storedLogRows(): Array<Record<string, unknown>> {
      return storedLogRows;
    },
    /** 作成の RPC の呼び出し (body は { p_payload }) */
    createRpcCalls(): SupabaseCall[] {
      return calls.filter((c) => CREATE_RPC_PATHS.includes(c.path));
    },
    /** 修正・削除の RPC の呼び出し (body は { p_payload }) */
    updateRpcCalls(): SupabaseCall[] {
      return calls.filter((c) => c.path in UPDATE_DELETE_RPC_HINTS);
    },
    /** 表への書き込み (ログ以外の POST・PATCH・DELETE。rpc を除く) */
    tableWrites(): SupabaseCall[] {
      return calls.filter(
        (c) =>
          c.path.startsWith("/rest/v1/") &&
          !c.path.startsWith("/rest/v1/rpc/") &&
          c.path !== "/rest/v1/mcp_tool_calls" &&
          c.method !== "GET" &&
          c.method !== "HEAD",
      );
    },
    count(path: string): number {
      return calls.filter((c) => c.path === path).length;
    },
  };
}

export type SupabaseHttp = ReturnType<typeof createSupabaseHttp>;
