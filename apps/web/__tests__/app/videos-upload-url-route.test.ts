// POST /api/storage/videos/upload-url の `type: "timer-handoff"` (SwimHub Timer からの受け渡し動画)。
//
// 仕様: docs/specs/timer-handoff.md §1.5 / §4 成功条件 7
//   - 既存の Premium チェックを通る (非 Premium は 403 PREMIUM_REQUIRED)
//   - id が UUID でなければ 400
//   - 所有者確認は無し。パスは user.id で固定: videos/{uid}/timer-handoff/{id}.mp4 / thumbnails/{uid}/timer-handoff/{id}.jpg
// 既存の type ("record") の挙動が変わっていないこと (成功条件 37) もあわせて見る。
//
// 実ハンドラを import し、認証・保護者判定・R2 の署名・所有者確認だけを差し替える。
// Premium 判定は本物の checkIsPremium を通す (user_subscriptions の行を変えて分岐させる)。
import { describe, it, expect, vi, beforeEach } from "vitest";
import type { NextRequest } from "next/server";
import { createInMemorySupabase, type Row } from "../utils/inMemorySupabase";

const authenticateApiRequest = vi.fn();
vi.mock("@/lib/auth-api", () => ({
  authenticateApiRequest: (...args: unknown[]) => authenticateApiRequest(...args),
}));

const rejectIfGuardian = vi.fn();
vi.mock("@/lib/guardian-guard", () => ({
  rejectIfGuardian: (...args: unknown[]) => rejectIfGuardian(...args),
}));

const generateVideoPutUrl = vi.fn();
vi.mock("@/lib/r2-video", () => ({
  generateVideoPutUrl: (...args: unknown[]) => generateVideoPutUrl(...args),
  isVideoR2Enabled: () => true,
}));

const authorizeRecordVideoMutation = vi.fn();
const authorizePracticeLogVideoMutation = vi.fn();
vi.mock("@/lib/video-authz", () => ({
  authorizeRecordVideoMutation: (...args: unknown[]) => authorizeRecordVideoMutation(...args),
  authorizePracticeLogVideoMutation: (...args: unknown[]) => authorizePracticeLogVideoMutation(...args),
}));

vi.mock("next-intl/server", () => ({
  getTranslations: vi.fn().mockResolvedValue((k: string) => k),
}));

import { POST } from "@/app/api/storage/videos/upload-url/route";

const USER_ID = "11111111-1111-4111-8111-111111111111";
const HANDOFF_ID = "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee";

const PREMIUM: Row = {
  id: USER_ID,
  plan: "premium",
  status: "active",
  cancel_at_period_end: false,
  premium_expires_at: null,
  trial_end: null,
};
const FREE: Row = {
  id: USER_ID,
  plan: "free",
  status: null,
  cancel_at_period_end: false,
  premium_expires_at: null,
  trial_end: null,
};

function signIn(subscription: Row | null) {
  const supabase = createInMemorySupabase({
    tables: { user_subscriptions: subscription ? [subscription] : [] },
  });
  authenticateApiRequest.mockResolvedValue({ user: { id: USER_ID }, supabase });
}

function makeRequest(body: unknown): NextRequest {
  return new Request("http://localhost/api/storage/videos/upload-url", {
    method: "POST",
    headers: { "content-type": "application/json", authorization: "Bearer token" },
    body: JSON.stringify(body),
  }) as unknown as NextRequest;
}

beforeEach(() => {
  rejectIfGuardian.mockResolvedValue(null);
  generateVideoPutUrl.mockImplementation(async (key: string) => `https://r2.example/${key}?signed`);
  authorizeRecordVideoMutation.mockResolvedValue({ ok: true });
  authorizePracticeLogVideoMutation.mockResolvedValue({ ok: true });
});

describe("POST /api/storage/videos/upload-url — type: timer-handoff", () => {
  it("Premium: user.id で固定したパスを返し、そのパスに PUT URL を発行する (所有者確認はしない)", async () => {
    signIn(PREMIUM);
    const res = await POST(makeRequest({ type: "timer-handoff", id: HANDOFF_ID, contentType: "video/mp4" }));
    expect(res.status).toBe(200);
    const body = (await res.json()) as Record<string, string>;
    expect(body.videoPath).toBe(`videos/${USER_ID}/timer-handoff/${HANDOFF_ID}.mp4`);
    expect(body.thumbnailPath).toBe(`thumbnails/${USER_ID}/timer-handoff/${HANDOFF_ID}.jpg`);
    expect(generateVideoPutUrl).toHaveBeenCalledWith(`videos/${USER_ID}/timer-handoff/${HANDOFF_ID}.mp4`, "video/mp4");
    expect(generateVideoPutUrl).toHaveBeenCalledWith(`thumbnails/${USER_ID}/timer-handoff/${HANDOFF_ID}.jpg`, "image/jpeg");
    expect(body.videoUploadUrl).toBe(`https://r2.example/videos/${USER_ID}/timer-handoff/${HANDOFF_ID}.mp4?signed`);
    expect(authorizeRecordVideoMutation).not.toHaveBeenCalled();
    expect(authorizePracticeLogVideoMutation).not.toHaveBeenCalled();
  });

  it.each([
    ["Free", FREE],
    ["サブスクリプションの行が無い", null],
    ["Premium だが期限切れ", { ...PREMIUM, premium_expires_at: "2020-01-01T00:00:00Z" }],
  ])("%s: 403 PREMIUM_REQUIRED で、URL を発行しない", async (_label, subscription) => {
    signIn(subscription);
    const res = await POST(makeRequest({ type: "timer-handoff", id: HANDOFF_ID, contentType: "video/mp4" }));
    expect(res.status).toBe(403);
    expect(((await res.json()) as { error: string }).error).toBe("PREMIUM_REQUIRED");
    expect(generateVideoPutUrl).not.toHaveBeenCalled();
  });

  it.each([
    ["UUID でない文字列", "not-a-uuid"],
    ["パスを含む", `${HANDOFF_ID}/../../x`],
    ["前後に余計な文字", `${HANDOFF_ID}x`],
    ["区切りの無い 32 桁", HANDOFF_ID.replaceAll("-", "")],
  ])("id が %s なら 400 で、URL を発行しない", async (_label, id) => {
    signIn(PREMIUM);
    const res = await POST(makeRequest({ type: "timer-handoff", id, contentType: "video/mp4" }));
    expect(res.status).toBe(400);
    expect(generateVideoPutUrl).not.toHaveBeenCalled();
  });

  it("保護者アカウントは rejectIfGuardian の応答をそのまま返す", async () => {
    signIn(PREMIUM);
    rejectIfGuardian.mockResolvedValue(new Response(JSON.stringify({ code: "GUARDIAN_READ_ONLY" }), { status: 403 }));
    const res = await POST(makeRequest({ type: "timer-handoff", id: HANDOFF_ID, contentType: "video/mp4" }));
    expect(res.status).toBe(403);
    expect(generateVideoPutUrl).not.toHaveBeenCalled();
  });
});

describe("POST /api/storage/videos/upload-url — 既存の type に回帰が無い (成功条件 37)", () => {
  it("record: 所有者確認を通し、records のパスを返す", async () => {
    signIn(PREMIUM);
    const recordId = "cccccccc-0000-4000-8000-000000000001";
    const res = await POST(makeRequest({ type: "record", id: recordId, contentType: "video/mp4" }));
    expect(res.status).toBe(200);
    expect(authorizeRecordVideoMutation).toHaveBeenCalledTimes(1);
    const body = (await res.json()) as Record<string, string>;
    expect(body.videoPath).toBe(`videos/${USER_ID}/records/${recordId}.mp4`);
  });

  it("未知の type は 400", async () => {
    signIn(PREMIUM);
    const res = await POST(makeRequest({ type: "timer-handoffs", id: HANDOFF_ID, contentType: "video/mp4" }));
    expect(res.status).toBe(400);
    expect(generateVideoPutUrl).not.toHaveBeenCalled();
  });
});
