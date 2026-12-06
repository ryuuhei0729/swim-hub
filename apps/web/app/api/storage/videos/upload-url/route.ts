/**
 * 動画アップロード用署名付きPUT URL発行 API
 * クライアントがR2へ直接PUT する前に呼び出す
 */
import { authenticateApiRequest } from "@/lib/auth-api";
import { generateVideoPutUrl, isVideoR2Enabled } from "@/lib/r2-video";
import {
  authorizeRecordVideoMutation,
  authorizePracticeLogVideoMutation,
} from "@/lib/video-authz";
import { NextRequest, NextResponse } from "next/server";
import { getTranslations } from "next-intl/server";
import { localeFromReferer } from "@/i18n/routing";
import { checkIsPremium } from "@swim-hub/shared/utils/premium";
import { PREMIUM_ERROR_CODE } from "@swim-hub/shared/constants/premium";
import type { PremiumRequiredError } from "@swim-hub/shared/constants/premium";
import { rejectIfGuardian } from "@/lib/guardian-guard";

type UploadType = "record" | "practice-log" | "timer-handoff";

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function POST(request: NextRequest) {
  try {
    const auth = await authenticateApiRequest(request);
    if (!auth) {
      return NextResponse.json({ error: "認証が必要です" }, { status: 401 });
    }
    const { user, supabase } = auth;
    const guardianDenied = await rejectIfGuardian(user.id);
    if (guardianDenied) return guardianDenied;

    // Premium チェック
    const { data: subscriptionData } = await supabase
      .from("user_subscriptions")
      .select("plan, status, cancel_at_period_end, premium_expires_at, trial_end")
      .eq("id", user.id)
      .single();

    const subscription = subscriptionData
      ? {
          plan: subscriptionData.plan as "free" | "premium",
          status: subscriptionData.status as import("@swim-hub/shared/types/auth").SubscriptionStatus | null,
          cancelAtPeriodEnd: subscriptionData.cancel_at_period_end ?? false,
          premiumExpiresAt: subscriptionData.premium_expires_at ?? null,
          trialEnd: subscriptionData.trial_end ?? null,
        }
      : null;

    if (!checkIsPremium(subscription)) {
      const t = await getTranslations({
        locale: localeFromReferer(request.headers.get("referer")),
        namespace: "forms.premium",
      });
      const errorResponse: PremiumRequiredError = {
        error: PREMIUM_ERROR_CODE,
        message: t("videoUpload"),
        feature: "video_upload",
      };
      return NextResponse.json(errorResponse, { status: 403 });
    }

    let body: { type: UploadType; id: string; contentType: string };
    try {
      body = await request.json() as { type: UploadType; id: string; contentType: string };
    } catch {
      return NextResponse.json({ error: "リクエストボディが不正です" }, { status: 400 });
    }
    const { type, id, contentType } = body;

    if (!type || !id || !contentType) {
      return NextResponse.json({ error: "type, id, contentType が必要です" }, { status: 400 });
    }

    if (!["record", "practice-log", "timer-handoff"].includes(type)) {
      return NextResponse.json(
        { error: "type は record, practice-log, timer-handoff のいずれかである必要があります" },
        { status: 400 },
      );
    }

    // SwimHub Timer からの受け渡し動画: id はパスに入るので UUID に限る
    if (type === "timer-handoff" && !UUID_PATTERN.test(id)) {
      return NextResponse.json({ error: "id は UUID である必要があります" }, { status: 400 });
    }

    if (!["video/mp4", "video/quicktime"].includes(contentType)) {
      return NextResponse.json({ error: "対応していないコンテンツタイプです" }, { status: 400 });
    }

    if (!isVideoR2Enabled()) {
      return NextResponse.json({ error: "動画機能は現在利用できません" }, { status: 503 });
    }

    // 所有者確認（本人 OR 当該チームの active admin による代理）
    // timer-handoff は記録・練習ログに紐づく前の一時動画で、パスを user.id で固定するので確認しない
    if (type !== "timer-handoff") {
      const authz =
        type === "record"
          ? await authorizeRecordVideoMutation(supabase, id, user.id)
          : await authorizePracticeLogVideoMutation(supabase, id, user.id);

      if (!authz.ok) {
        return NextResponse.json({ error: authz.error }, { status: authz.status });
      }
    }

    // R2 パス生成
    const prefix = type === "record" ? "records" : type === "practice-log" ? "practice-logs" : "timer-handoff";
    const videoPath = `videos/${user.id}/${prefix}/${id}.mp4`;
    const thumbnailPath = `thumbnails/${user.id}/${prefix}/${id}.jpg`;

    const videoUploadUrl = await generateVideoPutUrl(videoPath, contentType);
    const thumbnailUploadUrl = await generateVideoPutUrl(thumbnailPath, "image/jpeg");

    return NextResponse.json({
      videoUploadUrl,
      thumbnailUploadUrl,
      videoPath,
      thumbnailPath,
    });
  } catch (error) {
    console.error("動画アップロードURL発行エラー:", error);
    return NextResponse.json({ error: "予期しないエラーが発生しました" }, { status: 500 });
  }
}
