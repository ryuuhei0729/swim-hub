// POST /api/google-calendar/revoke — 連携解除のときに Google 側でトークンを失効させる (#97)
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest, NextResponse } from "next/server";

const getGoogleCalendarAuth = vi.fn();
vi.mock("@/lib/google-calendar-auth", () => ({
  getGoogleCalendarAuth: (...args: unknown[]) => getGoogleCalendarAuth(...args),
}));

import { POST } from "@/app/api/google-calendar/revoke/route";

function makeRequest(headers: Record<string, string> = {}): NextRequest {
  return new NextRequest("http://localhost/api/google-calendar/revoke", {
    method: "POST",
    headers,
  });
}

const fetchMock = vi.fn();

beforeEach(() => {
  fetchMock.mockReset();
  vi.stubGlobal("fetch", fetchMock);
  getGoogleCalendarAuth.mockResolvedValue({
    result: { refreshToken: "refresh-token-1", user: { id: "user-1" } },
  });
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("POST /api/google-calendar/revoke", () => {
  it("復号した refresh token を Google の revoke エンドポイントに送る", async () => {
    fetchMock.mockResolvedValue({ ok: true, status: 200 });

    const res = await POST(makeRequest({ Authorization: "Bearer access-1" }));

    expect(getGoogleCalendarAuth).toHaveBeenCalledWith("Bearer access-1");
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe("https://oauth2.googleapis.com/revoke");
    expect(init.method).toBe("POST");
    expect(String(init.body)).toBe("token=refresh-token-1");
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ revoked: true });
  });

  it("Google が失敗を返しても (失効済みなど) 200 で revoked:false を返し、解除を止めない", async () => {
    fetchMock.mockResolvedValue({ ok: false, status: 400 });

    const res = await POST(makeRequest());

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ revoked: false });
  });

  it("Google に届かないときも 200 で revoked:false", async () => {
    fetchMock.mockRejectedValue(new Error("network"));

    const res = await POST(makeRequest());

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ revoked: false });
  });

  it("未ログイン・保護者・連携していない場合は認証のエラーを返し、Google には送らない", async () => {
    getGoogleCalendarAuth.mockResolvedValue({
      error: NextResponse.json({ error: "認証が必要です" }, { status: 401 }),
    });

    const res = await POST(makeRequest());

    expect(res.status).toBe(401);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
