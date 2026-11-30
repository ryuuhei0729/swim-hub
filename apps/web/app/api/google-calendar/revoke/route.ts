import { getGoogleCalendarAuth } from "@/lib/google-calendar-auth";
import { NextRequest, NextResponse } from "next/server";

const GOOGLE_REVOKE_URL = "https://oauth2.googleapis.com/revoke";

/**
 * Google カレンダー連携の refresh token を Google 側で失効させる
 * POST /api/google-calendar/revoke
 *
 * 連携解除 (web / mobile の GoogleCalendarSyncSettings) で、DB からトークンを消す前に呼ぶ。
 * DB から消すだけだと、トークンは Google 側で有効なまま残り、Google アカウントの
 * 「アクセス権のあるアプリ」にも残り続ける (#97)。
 *
 * 失効は後片付けなので、Google が失敗を返しても 200 { revoked: false } を返す
 * (すでに失効しているトークンは 400 invalid_token になる)。呼び出し側は結果に関わらず
 * DB の連携解除を続ける。認証エラー・連携していない場合は getGoogleCalendarAuth のエラーを返す。
 */
export async function POST(request: NextRequest) {
  const authResult = await getGoogleCalendarAuth(request.headers.get("Authorization"));
  if ("error" in authResult) {
    return authResult.error;
  }

  try {
    const response = await fetch(GOOGLE_REVOKE_URL, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ token: authResult.result.refreshToken }).toString(),
    });
    if (!response.ok) {
      console.warn("Google トークンの失効に失敗:", response.status);
    }
    return NextResponse.json({ revoked: response.ok });
  } catch (error) {
    console.warn("Google トークンの失効に失敗:", error);
    return NextResponse.json({ revoked: false });
  }
}
