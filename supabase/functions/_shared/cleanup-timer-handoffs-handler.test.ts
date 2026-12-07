// SwimHub Timer の受け渡し (timer_handoffs) の定期削除 Edge Function のテスト。
//
// 仕様: docs/specs/timer-handoff.md の §2 W3 と §4 成功条件 9。
//   - 期限切れの行 (未使用・使用済みとも) と、その一時動画・サムネイルが消える
//   - R2 の削除に失敗した行は残る (次回また消しにいく)
//   - 規約外のパスは R2 に送らない。規約 = その行の user_id と id から組み立てたパスとの完全一致
//     (Contract v1.1 §7)。一致しないパスの行も、DB からは消す
//   - 1 回で消す行は最大 200 件
//   - cron secret が違えば 401
//
// weekly-report-handler.test.ts と同じく `globalThis.fetch` を差し替えて、Supabase (PostgREST) と
// R2 (aws4fetch の S3 互換 API) の両方を横取りし、ハンドラ全体を通した振る舞いとして検証する。
// PostgREST は「表の中身を持った小さな偽物」で、GET / DELETE のクエリ (lt / lte / eq / in / is と limit) を
// 実際に解釈して行を返す・消す。行の選び方 (どの条件で期限切れを選ぶか) を実装に任せたまま、
// 「期限内の行は消えない」「200 件を超えて消さない」を観測できるようにするため。
//
// ハンドラが env の読み取りと Supabase クライアントの作成をリクエストごとに行う前提
// (テストはモジュールの読み込み後に env を差し替えるため)。
//
// 実行方法:
//   cd swim-hub && DENO_NO_PACKAGE_JSON=1 deno test --allow-env --allow-net --cached-only --frozen \
//     supabase/functions/_shared/cleanup-timer-handoffs-handler.test.ts

import { assert, assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { createCleanupTimerHandoffsHandler } from "./cleanup-timer-handoffs-handler.ts";

const CRON_SECRET = "test-timer-handoff-cleanup-cron-secret";
const VIDEO_BUCKET = "test-video-bucket";
const R2_HOST = "test-account-id.r2.cloudflarestorage.com";
const TABLE_PATH = "/rest/v1/timer_handoffs";

const BASE_ENV: Record<string, string | undefined> = {
  TIMER_HANDOFF_CLEANUP_CRON_SECRET: CRON_SECRET,
  SUPABASE_URL: "https://example-project.supabase.co",
  SUPABASE_SERVICE_ROLE_KEY: "test-service-role-key",
  R2_ACCOUNT_ID: "test-account-id",
  R2_ACCESS_KEY_ID: "test-access-key-id",
  R2_SECRET_ACCESS_KEY: "test-secret-access-key",
  R2_VIDEO_BUCKET_NAME: VIDEO_BUCKET,
};

function withEnv(vars: Record<string, string | undefined>): () => void {
  const previous: Record<string, string | undefined> = {};
  for (const key of Object.keys(vars)) previous[key] = Deno.env.get(key);
  for (const [key, value] of Object.entries(vars)) {
    if (value === undefined) Deno.env.delete(key);
    else Deno.env.set(key, value);
  }
  return () => {
    for (const [key, value] of Object.entries(previous)) {
      if (value === undefined) Deno.env.delete(key);
      else Deno.env.set(key, value);
    }
  };
}

// ---------------------------------------------------------------------------
// フィクスチャ
// ---------------------------------------------------------------------------

interface HandoffRow {
  id: string;
  user_id: string;
  race_distance: number | null;
  finish_time: number;
  splits: unknown[];
  finish_memo: string | null;
  video_path: string | null;
  video_thumbnail_path: string | null;
  created_at: string;
  expires_at: string;
  consumed_at: string | null;
  consumed_record_id: string | null;
}

const USER_A = "11111111-1111-4111-8111-111111111111";
const USER_B = "22222222-2222-4222-8222-222222222222";
const HOUR = 60 * 60 * 1000;

function uuid(n: number): string {
  return `aaaaaaaa-0000-4000-8000-${n.toString(16).padStart(12, "0")}`;
}

function iso(offsetMs: number): string {
  return new Date(Date.now() + offsetMs).toISOString();
}

function row(
  id: string,
  opts: { userId?: string; expired: boolean; consumed?: boolean; video?: boolean; videoPath?: string | null; thumbPath?: string | null },
): HandoffRow {
  const userId = opts.userId ?? USER_A;
  const hasVideo = opts.video ?? false;
  return {
    id,
    user_id: userId,
    race_distance: 100,
    finish_time: 60.12,
    splits: [],
    finish_memo: null,
    video_path: opts.videoPath !== undefined ? opts.videoPath : hasVideo ? `videos/${userId}/timer-handoff/${id}.mp4` : null,
    video_thumbnail_path: opts.thumbPath !== undefined
      ? opts.thumbPath
      : hasVideo
      ? `thumbnails/${userId}/timer-handoff/${id}.jpg`
      : null,
    created_at: iso(opts.expired ? -25 * HOUR : -1 * HOUR),
    expires_at: iso(opts.expired ? -1 * HOUR : 23 * HOUR),
    consumed_at: opts.consumed ? iso(-2 * HOUR) : null,
    consumed_record_id: opts.consumed ? uuid(9999) : null,
  };
}

// ---------------------------------------------------------------------------
// PostgREST の小さな偽物
// ---------------------------------------------------------------------------

function parseInList(value: string): string[] {
  const inner = value.replace(/^\(/, "").replace(/\)$/, "");
  return inner === "" ? [] : inner.split(",").map((v) => v.trim().replace(/^"|"$/g, ""));
}

function compareValues(a: unknown, b: string): number {
  if (typeof a === "string" && !Number.isNaN(Date.parse(a)) && !Number.isNaN(Date.parse(b))) {
    return Date.parse(a) - Date.parse(b);
  }
  if (typeof a === "number") return a - Number(b);
  return String(a).localeCompare(b);
}

function matchesFilter(r: HandoffRow, column: string, expr: string): boolean {
  const dot = expr.indexOf(".");
  const op = expr.slice(0, dot);
  const value = expr.slice(dot + 1);
  const cell = (r as unknown as Record<string, unknown>)[column];
  switch (op) {
    case "eq":
      return String(cell) === value;
    case "neq":
      return String(cell) !== value;
    case "lt":
      return cell !== null && compareValues(cell, value) < 0;
    case "lte":
      return cell !== null && compareValues(cell, value) <= 0;
    case "gt":
      return cell !== null && compareValues(cell, value) > 0;
    case "gte":
      return cell !== null && compareValues(cell, value) >= 0;
    case "in":
      return parseInList(value).includes(String(cell));
    case "is":
      return value === "null" ? cell === null : String(cell) === value;
    default:
      throw new Error(`fake PostgREST: unsupported filter ${column}=${expr}`);
  }
}

const RESERVED_PARAMS = new Set(["select", "limit", "offset", "order", "columns", "on_conflict"]);

function applyFilters(rows: HandoffRow[], url: URL): HandoffRow[] {
  let out = rows;
  for (const [key, value] of url.searchParams.entries()) {
    if (RESERVED_PARAMS.has(key)) continue;
    if (key === "or" || key === "and") throw new Error(`fake PostgREST: unsupported ${key}=${value}`);
    out = out.filter((r) => matchesFilter(r, key, value));
  }
  return out;
}

interface FakeState {
  rows: HandoffRow[];
  deletedIds: string[];
  r2DeletedKeys: string[];
  r2Requests: string[];
}

function installFetchMock(initialRows: HandoffRow[], opts: { failR2Keys?: string[] } = {}) {
  const original = globalThis.fetch;
  const originalLog = console.log;
  const originalError = console.error;
  const originalWarn = console.warn;
  console.log = () => {};
  console.error = () => {};
  console.warn = () => {};
  const state: FakeState = { rows: [...initialRows], deletedIds: [], r2DeletedKeys: [], r2Requests: [] };
  const failKeys = new Set(opts.failR2Keys ?? []);

  globalThis.fetch = (async (input: Request | string | URL, init?: RequestInit) => {
    const req = input instanceof Request ? input : new Request(input, init);
    const url = new URL(req.url);

    if (url.host === R2_HOST) {
      const prefix = `/${VIDEO_BUCKET}/`;
      assert(url.pathname.startsWith(prefix), `R2 request to unexpected bucket: ${url.pathname}`);
      const key = decodeURIComponent(url.pathname.slice(prefix.length));
      state.r2Requests.push(`${req.method} ${key}`);
      if (req.method !== "DELETE") throw new Error(`Unexpected R2 method: ${req.method} ${key}`);
      // 403 で失敗させる (aws4fetch は 5xx / 429 を自動で再試行し、既定の回数だと 1 分近くかかるため)
      if (failKeys.has(key)) return new Response("<Error><Code>AccessDenied</Code></Error>", { status: 403 });
      state.r2DeletedKeys.push(key);
      return new Response(null, { status: 204 });
    }

    if (url.pathname === TABLE_PATH) {
      if (req.method === "GET" || req.method === "HEAD") {
        let selected = applyFilters(state.rows, url);
        const limit = url.searchParams.get("limit");
        if (limit !== null) selected = selected.slice(0, Number(limit));
        return new Response(JSON.stringify(selected), {
          status: 200,
          headers: {
            "Content-Type": "application/json",
            "Content-Range": selected.length > 0 ? `0-${selected.length - 1}/${selected.length}` : "*/0",
          },
        });
      }
      if (req.method === "DELETE") {
        const targets = applyFilters(state.rows, url);
        const ids = new Set(targets.map((r) => r.id));
        state.rows = state.rows.filter((r) => !ids.has(r.id));
        state.deletedIds.push(...targets.map((r) => r.id));
        const wantsRows = (req.headers.get("prefer") ?? "").includes("return=representation");
        return wantsRows
          ? new Response(JSON.stringify(targets), { status: 200, headers: { "Content-Type": "application/json" } })
          : new Response(null, { status: 204 });
      }
    }

    throw new Error(`Unexpected fetch: ${req.method} ${req.url}`);
  }) as typeof fetch;

  return {
    state,
    restore: () => {
      globalThis.fetch = original;
      console.log = originalLog;
      console.error = originalError;
      console.warn = originalWarn;
    },
  };
}

function makeRequest(auth: string | null = `Bearer ${CRON_SECRET}`): Request {
  const headers: Record<string, string> = { "content-type": "application/json" };
  if (auth !== null) headers.authorization = auth;
  return new Request("https://example-project.supabase.co/functions/v1/cleanup-timer-handoffs", {
    method: "POST",
    headers,
    body: "{}",
  });
}

const handler = createCleanupTimerHandoffsHandler();

// ---------------------------------------------------------------------------
// テスト
// ---------------------------------------------------------------------------

Deno.test("cleanup-timer-handoffs: secret が違えば 401 で、DB にも R2 にも触れない", async () => {
  const restoreEnv = withEnv(BASE_ENV);
  const mock = installFetchMock([row(uuid(1), { expired: true, video: true })]);
  try {
    for (const auth of [`Bearer wrong-secret`, `Bearer ${CRON_SECRET}x`, CRON_SECRET, null]) {
      const res = await handler(makeRequest(auth));
      assertEquals(res.status, 401, `auth=${auth}`);
    }
    assertEquals(mock.state.r2Requests, []);
    assertEquals(mock.state.deletedIds, []);
    assertEquals(mock.state.rows.length, 1);
  } finally {
    mock.restore();
    restoreEnv();
  }
});

Deno.test("cleanup-timer-handoffs: 期限切れの行 (未使用・使用済みとも) と一時動画が消え、期限内の行は残る", async () => {
  const restoreEnv = withEnv(BASE_ENV);
  const expiredUnused = row(uuid(1), { expired: true, video: true });
  const expiredConsumed = row(uuid(2), { expired: true, consumed: true, video: true, userId: USER_B });
  const expiredNoVideo = row(uuid(3), { expired: true });
  const freshWithVideo = row(uuid(4), { expired: false, video: true });
  const freshConsumed = row(uuid(5), { expired: false, consumed: true });
  const mock = installFetchMock([expiredUnused, expiredConsumed, expiredNoVideo, freshWithVideo, freshConsumed]);
  try {
    const res = await handler(makeRequest());
    assertEquals(res.status, 200);

    assertEquals(
      [...mock.state.r2DeletedKeys].sort(),
      [
        expiredUnused.video_path!,
        expiredUnused.video_thumbnail_path!,
        expiredConsumed.video_path!,
        expiredConsumed.video_thumbnail_path!,
      ].sort(),
      "期限切れの行の動画・サムネイルだけを R2 から消す (期限内の行の動画には触れない)",
    );
    assertEquals(
      [...mock.state.deletedIds].sort(),
      [expiredUnused.id, expiredConsumed.id, expiredNoVideo.id].sort(),
      "期限切れの行は使用済みかどうかに関わらず消える",
    );
    assertEquals(mock.state.rows.map((r) => r.id).sort(), [freshWithVideo.id, freshConsumed.id].sort());
  } finally {
    mock.restore();
    restoreEnv();
  }
});

Deno.test("cleanup-timer-handoffs: R2 の削除に失敗した行は残り、成功した行だけ消える", async () => {
  const restoreEnv = withEnv(BASE_ENV);
  const ok1 = row(uuid(1), { expired: true, video: true });
  const failVideo = row(uuid(2), { expired: true, video: true });
  const failThumb = row(uuid(3), { expired: true, video: true });
  const mock = installFetchMock([ok1, failVideo, failThumb], {
    failR2Keys: [failVideo.video_path!, failThumb.video_thumbnail_path!],
  });
  try {
    await handler(makeRequest());
    assertEquals(mock.state.deletedIds, [ok1.id], "R2 の削除に失敗した行 (動画・サムネイルのどちらでも) は DELETE しない");
    assertEquals(mock.state.rows.map((r) => r.id).sort(), [failVideo.id, failThumb.id].sort());
  } finally {
    mock.restore();
    restoreEnv();
  }
});

Deno.test("cleanup-timer-handoffs: 規約外のパスは R2 に送らない", async () => {
  const restoreEnv = withEnv(BASE_ENV);
  const good = row(uuid(1), { expired: true, video: true });
  const id2 = uuid(2);
  const id3 = uuid(3);
  const id4 = uuid(4);
  const badPaths = [
    // 記録に紐づいた本物の動画 (消すと記録の動画が壊れる)
    row(id2, {
      expired: true,
      videoPath: `videos/${USER_A}/records/${uuid(9999)}.mp4`,
      thumbPath: `thumbnails/${USER_A}/records/${uuid(9999)}.jpg`,
    }),
    // 上の階層へのトラバーサル
    row(id3, {
      expired: true,
      videoPath: `videos/${USER_A}/timer-handoff/../records/${id3}.mp4`,
      thumbPath: `thumbnails/${USER_A}/timer-handoff/../../${USER_B}/x.jpg`,
    }),
    // プレフィックスだけ (フォルダ丸ごと)
    row(id4, { expired: true, videoPath: `videos/${USER_A}/`, thumbPath: `thumbnails/` }),
    // 形は規約どおりだが、他人の user_id (この行の user_id と一致しない)
    row(uuid(5), {
      expired: true,
      videoPath: `videos/${USER_B}/timer-handoff/${uuid(5)}.mp4`,
      thumbPath: `thumbnails/${USER_B}/timer-handoff/${uuid(5)}.jpg`,
    }),
    // 形は規約どおりだが、別の受け渡しの id (この行の id と一致しない)
    row(uuid(6), {
      expired: true,
      videoPath: `videos/${USER_A}/timer-handoff/${uuid(7)}.mp4`,
      thumbPath: `thumbnails/${USER_A}/timer-handoff/${uuid(7)}.jpg`,
    }),
  ];
  const mock = installFetchMock([good, ...badPaths]);
  try {
    await handler(makeRequest());
    const sentKeys = mock.state.r2Requests.map((r) => r.replace(/^\w+ /, ""));
    assertEquals(
      sentKeys.sort(),
      [good.video_path!, good.video_thumbnail_path!].sort(),
      "規約どおりのパスだけを R2 に送る",
    );
    assert(mock.state.deletedIds.includes(good.id), "規約どおりの行は消える (アンカー)");
    // Contract v1.1 §7: 一致しないパスは R2 に送らず、DB の行は消す
    assertEquals(
      [...mock.state.deletedIds].sort(),
      [good.id, ...badPaths.map((r) => r.id)].sort(),
      "規約外のパスを持つ期限切れの行も DB からは消す",
    );
  } finally {
    mock.restore();
    restoreEnv();
  }
});

Deno.test("cleanup-timer-handoffs: 1 回で消す行は最大 200 件", async () => {
  const restoreEnv = withEnv(BASE_ENV);
  const rows = Array.from({ length: 250 }, (_, i) => row(uuid(i + 1), { expired: true }));
  const mock = installFetchMock(rows);
  try {
    await handler(makeRequest());
    assert(mock.state.deletedIds.length > 0, "期限切れの行を消している (アンカー)");
    assert(
      mock.state.deletedIds.length <= 200,
      `1 回で ${mock.state.deletedIds.length} 件消している (上限 200)`,
    );
    assertEquals(mock.state.rows.length, 250 - mock.state.deletedIds.length);
  } finally {
    mock.restore();
    restoreEnv();
  }
});
