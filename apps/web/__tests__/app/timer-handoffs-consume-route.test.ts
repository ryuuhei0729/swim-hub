// POST /api/timer-handoffs/consume (SwimHub Timer の受け渡しデータを記録に紐づける)。
//
// 仕様: docs/specs/timer-handoff.md §1.4 / §4 成功条件 8
//   - 404: 行が見えない / 409: 別の記録で使用済み・claim 競合 / 410: 期限切れ / 403: recordId が自分の記録でない
//   - 同じ recordId で使用済みなら 200 alreadyConsumed: true (冪等)
//   - 先に consumed_at IS NULL 条件で claim してから動画を処理する
//   - 動画のパスはサーバーで再計算する (DB の値を信用しない)
//   - Premium: records/{recordId} へコピー → records.video_path 等を更新 → 一時動画を削除 (この順)
//   - 非 Premium: 紐づけずに一時動画を削除して videoDropped: "premium_required"
//   - コピー・更新の失敗は記録を壊さず videoDropped: "attach_failed"
//   - 出力 { consumed: true, alreadyConsumed, videoAttached, videoDropped }
//
// 実ハンドラを import し、認証・保護者判定・R2 (copyVideoInR2 / deleteVideosFromR2) だけを差し替える。
// DB は表の中身を持つ偽物 (inMemorySupabase) で、W1 の RLS を関数で模す:
//   timer_handoffs: 本人の行だけ見える。UPDATE は未使用・期限内の行だけ。consumed_record_id は自分の記録だけ
//   records: 同じチームの他人の記録も見える (本物の records の SELECT ポリシーと同じく、見える = 自分の記録 ではない)
// 実装は authenticateApiRequest が返す RLS 付きのクライアントで DB を読み書きする前提 (報告のインターフェース参照)。
import { describe, it, expect, vi, beforeEach } from "vitest";
import type { NextRequest } from "next/server";
import { createInMemorySupabase, type Row, type WriteEvent } from "../utils/inMemorySupabase";

const authenticateApiRequest = vi.fn();
vi.mock("@/lib/auth-api", () => ({
  authenticateApiRequest: (...args: unknown[]) => authenticateApiRequest(...args),
}));

const rejectIfGuardian = vi.fn();
vi.mock("@/lib/guardian-guard", () => ({
  rejectIfGuardian: (...args: unknown[]) => rejectIfGuardian(...args),
}));

const copyVideoInR2 = vi.fn();
const deleteVideosFromR2 = vi.fn();
vi.mock("@/lib/r2-video", () => ({
  copyVideoInR2: (...args: unknown[]) => copyVideoInR2(...args),
  deleteVideosFromR2: (...args: unknown[]) => deleteVideosFromR2(...args),
  isVideoR2Enabled: () => true,
}));

import { POST } from "@/app/api/timer-handoffs/consume/route";

// ---------------------------------------------------------------------------
// フィクスチャ
// ---------------------------------------------------------------------------
const ME = "11111111-1111-4111-8111-111111111111";
const TEAMMATE = "22222222-2222-4222-8222-222222222222";
const HANDOFF_ID = "aaaaaaaa-0000-4000-8000-000000000001";
const OTHERS_HANDOFF_ID = "aaaaaaaa-0000-4000-8000-000000000002";
const MY_RECORD = "cccccccc-0000-4000-8000-000000000001";
const MY_OTHER_RECORD = "cccccccc-0000-4000-8000-000000000002";
const TEAMMATE_RECORD = "cccccccc-0000-4000-8000-000000000003";
const MISSING_RECORD = "cccccccc-0000-4000-8000-0000000000ff";

const TEMP_VIDEO = `videos/${ME}/timer-handoff/${HANDOFF_ID}.mp4`;
const TEMP_THUMB = `thumbnails/${ME}/timer-handoff/${HANDOFF_ID}.jpg`;
const FINAL_VIDEO = `videos/${ME}/records/${MY_RECORD}.mp4`;
const FINAL_THUMB = `thumbnails/${ME}/records/${MY_RECORD}.jpg`;

const HOUR = 60 * 60 * 1000;
const iso = (offsetMs: number) => new Date(Date.now() + offsetMs).toISOString();

function handoffRow(over: Row = {}): Row {
  return {
    id: HANDOFF_ID,
    user_id: ME,
    race_distance: 100,
    finish_time: 61.23,
    splits: [{ distance: 50, split_time: 29.87, memo: "" }],
    finish_memo: null,
    video_path: TEMP_VIDEO,
    video_thumbnail_path: TEMP_THUMB,
    created_at: iso(-1 * HOUR),
    expires_at: iso(23 * HOUR),
    consumed_at: null,
    consumed_record_id: null,
    ...over,
  };
}

function recordRow(id: string, userId: string): Row {
  return { id, user_id: userId, time: 61.23, note: "メモ", video_path: null, video_thumbnail_path: null };
}

const PREMIUM: Row = {
  id: ME,
  plan: "premium",
  status: "active",
  cancel_at_period_end: false,
  premium_expires_at: null,
  trial_end: null,
};
const FREE: Row = { ...PREMIUM, plan: "free", status: null };

interface Setup {
  handoffs?: Row[];
  premium?: boolean;
  failRecordUpdate?: boolean;
  beforeSelect?: (table: string) => Promise<void>;
}

function setup(opts: Setup = {}) {
  const tables: Record<string, Row[]> = {
    timer_handoffs: opts.handoffs ?? [handoffRow()],
    records: [recordRow(MY_RECORD, ME), recordRow(MY_OTHER_RECORD, ME), recordRow(TEAMMATE_RECORD, TEAMMATE)],
    user_subscriptions: [opts.premium === false ? FREE : PREMIUM],
  };
  // 呼び出し順: DB の書き込み ("db:<table>.<op>") と R2 の操作 ("r2:copy" / "r2:delete")
  const sequence: string[] = [];
  const supabase = createInMemorySupabase({
    tables,
    policies: {
      timer_handoffs: {
        visible: (r) => r.user_id === ME,
        updatable: (r) => r.consumed_at === null && Date.parse(String(r.expires_at)) > Date.now(),
        checkUpdate: (next) =>
          next.consumed_record_id === null ||
          tables.records!.some((rec) => rec.id === next.consumed_record_id && rec.user_id === ME),
      },
      records: {
        visible: (r) => r.user_id === ME || r.user_id === TEAMMATE,
        updatable: (r) => r.user_id === ME,
      },
      user_subscriptions: { visible: (r) => r.id === ME },
    },
    failUpdate: (table) =>
      opts.failRecordUpdate && table === "records" ? { message: "db error", code: "XX000" } : null,
    beforeSelect: opts.beforeSelect,
    onWrite: (e: WriteEvent) => sequence.push(`db:${e.table}.${e.op}`),
  });
  authenticateApiRequest.mockResolvedValue({ user: { id: ME }, supabase });
  copyVideoInR2.mockImplementation(async (src: string, dst: string) => {
    sequence.push(`r2:copy ${src} -> ${dst}`);
  });
  deleteVideosFromR2.mockImplementation(async (keys: string[]) => {
    sequence.push(`r2:delete ${[...keys].sort().join(",")}`);
  });
  return { tables, sequence };
}

function makeRequest(body: unknown): NextRequest {
  return new Request("http://localhost/api/timer-handoffs/consume", {
    method: "POST",
    headers: { "content-type": "application/json", authorization: "Bearer token" },
    body: JSON.stringify(body),
  }) as unknown as NextRequest;
}

async function consume(body: unknown = { handoffId: HANDOFF_ID, recordId: MY_RECORD }) {
  const res = await POST(makeRequest(body));
  const json = (await res.json().catch(() => null)) as Record<string, unknown> | null;
  return { status: res.status, json };
}

const handoffOf = (tables: Record<string, Row[]>) => tables.timer_handoffs!.find((r) => r.id === HANDOFF_ID)!;
const recordOf = (tables: Record<string, Row[]>, id = MY_RECORD) => tables.records!.find((r) => r.id === id)!;
/** deleteVideosFromR2 に渡されたキーの和集合 (1 回でまとめても分けても同じに扱う) */
const deletedKeys = () =>
  [...new Set(deleteVideosFromR2.mock.calls.flatMap(([keys]) => keys as string[]))].sort();

beforeEach(() => {
  rejectIfGuardian.mockResolvedValue(null);
  vi.spyOn(console, "error").mockImplementation(() => {});
});

// ---------------------------------------------------------------------------
// 状態コード
// ---------------------------------------------------------------------------
describe("POST /api/timer-handoffs/consume — 状態コード", () => {
  it("未使用・期限内・自分の記録: 200 で claim し、consumed_record_id に記録 ID が入る", async () => {
    const { tables } = setup();
    const { status, json } = await consume();
    expect(status).toBe(200);
    expect(json).toMatchObject({ consumed: true, alreadyConsumed: false });
    expect(handoffOf(tables).consumed_at).not.toBeNull();
    expect(handoffOf(tables).consumed_record_id).toBe(MY_RECORD);
  });

  it("冪等: 同じ recordId の 2 回目は 200 alreadyConsumed: true で、動画は二度処理しない", async () => {
    const { tables } = setup();
    expect((await consume()).status).toBe(200);
    const copiesAfterFirst = copyVideoInR2.mock.calls.length;
    const deletesAfterFirst = deleteVideosFromR2.mock.calls.length;
    const recordAfterFirst = { ...recordOf(tables) };

    const second = await consume();
    expect(second.status).toBe(200);
    expect(second.json).toMatchObject({ consumed: true, alreadyConsumed: true });
    expect(copyVideoInR2.mock.calls.length).toBe(copiesAfterFirst);
    expect(deleteVideosFromR2.mock.calls.length).toBe(deletesAfterFirst);
    expect(recordOf(tables)).toEqual(recordAfterFirst);
  });

  it("別の recordId で使用済みなら 409 で、紐づけ先は変わらない", async () => {
    const { tables } = setup();
    expect((await consume()).status).toBe(200);
    const res = await consume({ handoffId: HANDOFF_ID, recordId: MY_OTHER_RECORD });
    expect(res.status).toBe(409);
    expect(handoffOf(tables).consumed_record_id).toBe(MY_RECORD);
    expect(recordOf(tables, MY_OTHER_RECORD).video_path).toBeNull();
  });

  it("並行に 2 回呼ぶと片方だけが claim し、もう片方は 409。動画のコピーは 1 回だけ", async () => {
    // 2 つのリクエストの最初の timer_handoffs の SELECT を揃えてから進める
    // (先に読んでから claim する実装で、読み → 読み → claim → claim の順を作る。
    //  claim を先にする実装では SELECT が来ないので、短い待ちの後にそのまま進む)
    let arrived = 0;
    let release: () => void = () => {};
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    setTimeout(() => release(), 50);
    const { tables } = setup({
      beforeSelect: async (table) => {
        if (table !== "timer_handoffs") return;
        arrived += 1;
        if (arrived >= 2) release();
        await gate;
      },
    });
    const [a, b] = await Promise.all([
      consume({ handoffId: HANDOFF_ID, recordId: MY_RECORD }),
      consume({ handoffId: HANDOFF_ID, recordId: MY_OTHER_RECORD }),
    ]);
    expect([a.status, b.status].sort()).toEqual([200, 409]);
    const winner = a.status === 200 ? MY_RECORD : MY_OTHER_RECORD;
    expect(handoffOf(tables).consumed_record_id).toBe(winner);
    expect(copyVideoInR2.mock.calls.filter(([src]) => src === TEMP_VIDEO)).toHaveLength(1);
  });

  it("期限切れなら 410 で、claim も動画の処理もしない", async () => {
    const { tables } = setup({ handoffs: [handoffRow({ expires_at: iso(-1 * HOUR) })] });
    const res = await consume();
    expect(res.status).toBe(410);
    expect(handoffOf(tables).consumed_at).toBeNull();
    expect(copyVideoInR2).not.toHaveBeenCalled();
  });

  it.each([
    ["存在しない", "aaaaaaaa-0000-4000-8000-0000000000ff"],
    ["他人の (RLS で見えない)", OTHERS_HANDOFF_ID],
  ])("%s handoffId は 404", async (_label, handoffId) => {
    const { tables } = setup({
      handoffs: [handoffRow(), handoffRow({ id: OTHERS_HANDOFF_ID, user_id: TEAMMATE })],
    });
    const res = await consume({ handoffId, recordId: MY_RECORD });
    expect(res.status).toBe(404);
    expect(tables.timer_handoffs!.every((r) => r.consumed_at === null)).toBe(true);
  });

  it.each([
    ["同じチームの他人の記録 (見えるが自分のものではない)", TEAMMATE_RECORD],
    ["存在しない記録", MISSING_RECORD],
  ])("recordId が %s なら 403 で、claim も動画の処理もしない", async (_label, recordId) => {
    const { tables } = setup();
    const res = await consume({ handoffId: HANDOFF_ID, recordId });
    expect(res.status).toBe(403);
    expect(handoffOf(tables).consumed_at).toBeNull();
    expect(copyVideoInR2).not.toHaveBeenCalled();
    expect(deleteVideosFromR2).not.toHaveBeenCalled();
    expect(recordOf(tables, TEAMMATE_RECORD).video_path).toBeNull();
  });

  it.each([
    ["handoffId が UUID でない", { handoffId: "not-a-uuid", recordId: MY_RECORD }],
    ["recordId が UUID でない", { handoffId: HANDOFF_ID, recordId: "../records/x" }],
    ["handoffId が無い", { recordId: MY_RECORD }],
    ["recordId が数値", { handoffId: HANDOFF_ID, recordId: 1 }],
  ])("%s なら 400 で、claim も動画の処理もしない (Contract v1.1 §7)", async (_label, body) => {
    const { tables } = setup();
    const res = await consume(body);
    expect(res.status).toBe(400);
    expect(handoffOf(tables).consumed_at).toBeNull();
    expect(copyVideoInR2).not.toHaveBeenCalled();
    expect(deleteVideosFromR2).not.toHaveBeenCalled();
  });

  it("未認証は 401", async () => {
    setup();
    authenticateApiRequest.mockResolvedValue(null);
    expect((await consume()).status).toBe(401);
  });

  it("保護者アカウントは rejectIfGuardian の応答を返し、claim しない", async () => {
    const { tables } = setup();
    rejectIfGuardian.mockResolvedValue(new Response(JSON.stringify({ code: "GUARDIAN_READ_ONLY" }), { status: 403 }));
    const res = await consume();
    expect(res.status).toBe(403);
    expect(handoffOf(tables).consumed_at).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// 動画
// ---------------------------------------------------------------------------
describe("POST /api/timer-handoffs/consume — 動画", () => {
  it("Premium: claim → コピー → 記録の更新 → 一時動画の削除 の順で、記録に動画が付く", async () => {
    const { tables, sequence } = setup({ premium: true });
    const { status, json } = await consume();
    expect(status).toBe(200);
    expect(json).toEqual({ consumed: true, alreadyConsumed: false, videoAttached: true, videoDropped: null });

    expect(recordOf(tables).video_path).toBe(FINAL_VIDEO);
    expect(recordOf(tables).video_thumbnail_path).toBe(FINAL_THUMB);
    expect(copyVideoInR2).toHaveBeenCalledWith(TEMP_VIDEO, FINAL_VIDEO);
    expect(copyVideoInR2).toHaveBeenCalledWith(TEMP_THUMB, FINAL_THUMB);

    const claimAt = sequence.indexOf("db:timer_handoffs.update");
    const copyVideoAt = sequence.indexOf(`r2:copy ${TEMP_VIDEO} -> ${FINAL_VIDEO}`);
    const copyThumbAt = sequence.indexOf(`r2:copy ${TEMP_THUMB} -> ${FINAL_THUMB}`);
    const recordUpdateAt = sequence.indexOf("db:records.update");
    const deleteAt = sequence.findIndex((s) => s.startsWith("r2:delete"));
    expect(deletedKeys()).toEqual([TEMP_THUMB, TEMP_VIDEO].sort());
    expect(claimAt, sequence.join("\n")).toBeGreaterThanOrEqual(0);
    expect(deleteAt, sequence.join("\n")).toBeGreaterThanOrEqual(0);
    expect(claimAt).toBeLessThan(copyVideoAt);
    expect(Math.max(copyVideoAt, copyThumbAt)).toBeLessThan(recordUpdateAt);
    expect(recordUpdateAt).toBeLessThan(deleteAt);
  });

  it("動画のパスは DB の値を使わず、user.id と handoffId から作り直す", async () => {
    // CHECK をすり抜けた想定の値。ここに書かれたパスを R2 に渡してはいけない
    setup({
      premium: true,
      handoffs: [
        handoffRow({
          video_path: `videos/${TEAMMATE}/records/${TEAMMATE_RECORD}.mp4`,
          video_thumbnail_path: `thumbnails/${TEAMMATE}/records/${TEAMMATE_RECORD}.jpg`,
        }),
      ],
    });
    await consume();
    const touched = [
      ...copyVideoInR2.mock.calls.flat(),
      ...deleteVideosFromR2.mock.calls.flatMap(([keys]) => keys as string[]),
    ];
    expect(touched.some((k) => String(k).includes(TEAMMATE))).toBe(false);
    expect(copyVideoInR2).toHaveBeenCalledWith(TEMP_VIDEO, FINAL_VIDEO);
  });

  it("非 Premium: 紐づけずに一時動画を削除し、videoDropped: premium_required", async () => {
    const { tables } = setup({ premium: false });
    const { status, json } = await consume();
    expect(status).toBe(200);
    expect(json).toEqual({
      consumed: true,
      alreadyConsumed: false,
      videoAttached: false,
      videoDropped: "premium_required",
    });
    expect(copyVideoInR2).not.toHaveBeenCalled();
    expect(deletedKeys()).toEqual([TEMP_THUMB, TEMP_VIDEO].sort());
    expect(recordOf(tables).video_path).toBeNull();
    expect(handoffOf(tables).consumed_record_id).toBe(MY_RECORD);
  });

  it("コピーに失敗: 200 attach_failed で、記録は無傷 (動画のパスも他の列も変わらない)", async () => {
    const { tables } = setup({ premium: true });
    const before = { ...recordOf(tables) };
    copyVideoInR2.mockRejectedValue(new Error("R2 copy failed"));
    const { status, json } = await consume();
    expect(status).toBe(200);
    expect(json).toEqual({ consumed: true, alreadyConsumed: false, videoAttached: false, videoDropped: "attach_failed" });
    expect(recordOf(tables)).toEqual(before);
    expect(handoffOf(tables).consumed_record_id).toBe(MY_RECORD);
  });

  it("記録の更新に失敗: 200 attach_failed で、記録は無傷", async () => {
    const { tables } = setup({ premium: true, failRecordUpdate: true });
    const before = { ...recordOf(tables) };
    const { status, json } = await consume();
    expect(status).toBe(200);
    expect(json).toMatchObject({ consumed: true, videoAttached: false, videoDropped: "attach_failed" });
    expect(recordOf(tables)).toEqual(before);
  });

  it("動画の無い受け渡し: R2 に触れず videoAttached: false / videoDropped: null", async () => {
    setup({ premium: true, handoffs: [handoffRow({ video_path: null, video_thumbnail_path: null })] });
    const { status, json } = await consume();
    expect(status).toBe(200);
    expect(json).toEqual({ consumed: true, alreadyConsumed: false, videoAttached: false, videoDropped: null });
    expect(copyVideoInR2).not.toHaveBeenCalled();
    expect(deleteVideosFromR2).not.toHaveBeenCalled();
  });
});
