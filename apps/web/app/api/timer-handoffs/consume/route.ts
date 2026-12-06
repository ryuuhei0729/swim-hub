/**
 * SwimHub Timer の受け渡しデータ (timer_handoffs) を記録に紐づける API
 *
 * 本体で記録を保存したあとに呼ぶ。先に consumed_at IS NULL 条件で claim してから動画を処理するので、
 * 同じ受け渡しを 2 回使えない。動画 (Premium のみ) は videos/{uid}/records/{recordId}.mp4 へコピーする。
 * 仕様: docs/specs/timer-handoff.md §1.4
 *
 * DB は RLS 付きクライアントで読み書きする (admin クライアントは使わない)。
 * 同じチームの他人の記録は records の SELECT で見えるので、記録の所有者は user_id で確かめる。
 */
import { authenticateApiRequest } from "@/lib/auth-api";
import { rejectIfGuardian } from "@/lib/guardian-guard";
import { copyVideoInR2, deleteVideosFromR2 } from "@/lib/r2-video";
import { NextRequest, NextResponse } from "next/server";
import { checkIsPremium } from "@swim-hub/shared/utils/premium";
import type { SubscriptionStatus } from "@swim-hub/shared/types/auth";

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

type VideoDropped = null | "premium_required" | "attach_failed";

interface ConsumeResponse {
  consumed: true;
  alreadyConsumed: boolean;
  videoAttached: boolean;
  videoDropped: VideoDropped;
}

function errorResponse(error: string, status: number) {
  return NextResponse.json({ error }, { status });
}

export async function POST(request: NextRequest) {
  try {
    const auth = await authenticateApiRequest(request);
    if (!auth) {
      return errorResponse("認証が必要です", 401);
    }
    const { user, supabase } = auth;
    const guardianDenied = await rejectIfGuardian(user.id);
    if (guardianDenied) return guardianDenied;

    let body: { handoffId?: unknown; recordId?: unknown };
    try {
      body = (await request.json()) as { handoffId?: unknown; recordId?: unknown };
    } catch {
      return errorResponse("リクエストボディが不正です", 400);
    }
    const { handoffId, recordId } = body;
    if (
      typeof handoffId !== "string" ||
      typeof recordId !== "string" ||
      !UUID_PATTERN.test(handoffId) ||
      !UUID_PATTERN.test(recordId)
    ) {
      return errorResponse("handoffId と recordId は UUID である必要があります", 400);
    }

    // RLS で本人の行だけ見える。他人の行と存在しない行は区別できず、どちらも 404
    const { data: handoff, error: handoffError } = await supabase
      .from("timer_handoffs")
      .select("id, video_path, video_thumbnail_path, expires_at, consumed_at, consumed_record_id")
      .eq("id", handoffId)
      .maybeSingle();
    if (handoffError) {
      console.error("受け渡しデータ取得エラー:", handoffError);
      return errorResponse("予期しないエラーが発生しました", 500);
    }
    if (!handoff) {
      return errorResponse("計測結果が見つかりません", 404);
    }

    // records の SELECT は同じチームの他人の記録も見えるので、user_id でも絞る
    const { data: record, error: recordError } = await supabase
      .from("records")
      .select("id, video_path")
      .eq("id", recordId)
      .eq("user_id", user.id)
      .maybeSingle();
    if (recordError) {
      console.error("記録取得エラー:", recordError);
      return errorResponse("予期しないエラーが発生しました", 500);
    }
    if (!record) {
      return errorResponse("指定された記録が見つかりません", 403);
    }

    // パスは DB の値を信用せず、user.id と handoffId から作り直す
    const tempVideoPath = `videos/${user.id}/timer-handoff/${handoffId}.mp4`;
    const tempThumbnailPath = `thumbnails/${user.id}/timer-handoff/${handoffId}.jpg`;
    const finalVideoPath = `videos/${user.id}/records/${recordId}.mp4`;
    const finalThumbnailPath = `thumbnails/${user.id}/records/${recordId}.jpg`;
    const hasVideo = handoff.video_path !== null;
    const hasThumbnail = handoff.video_thumbnail_path !== null;

    const alreadyConsumed = (): ConsumeResponse => ({
      consumed: true,
      alreadyConsumed: true,
      videoAttached: hasVideo && record.video_path === finalVideoPath,
      videoDropped: null,
    });

    if (handoff.consumed_at !== null) {
      if (handoff.consumed_record_id === recordId) return NextResponse.json(alreadyConsumed());
      return errorResponse("この計測結果はすでに別の記録に保存されています", 409);
    }
    if (Date.parse(handoff.expires_at) <= Date.now()) {
      return errorResponse("計測結果の期限が切れています", 410);
    }

    // claim: 未使用の行だけを更新する。並行して呼ばれても勝つのは 1 件だけ
    const { data: claimed, error: claimError } = await supabase
      .from("timer_handoffs")
      .update({ consumed_at: new Date().toISOString(), consumed_record_id: recordId })
      .eq("id", handoffId)
      .is("consumed_at", null)
      .select("id");
    if (claimError) {
      console.error("受け渡しデータの claim エラー:", claimError);
      return errorResponse("予期しないエラーが発生しました", 500);
    }
    if (!claimed || claimed.length === 0) {
      // 取られた (または期限が切れた)。同じ記録で取られたなら冪等として扱う
      const { data: latest } = await supabase
        .from("timer_handoffs")
        .select("consumed_at, consumed_record_id")
        .eq("id", handoffId)
        .maybeSingle();
      if (latest?.consumed_at && latest.consumed_record_id === recordId) {
        return NextResponse.json(alreadyConsumed());
      }
      if (latest && latest.consumed_at === null) {
        return errorResponse("計測結果の期限が切れています", 410);
      }
      return errorResponse("この計測結果はすでに別の記録に保存されています", 409);
    }

    const result: ConsumeResponse = {
      consumed: true,
      alreadyConsumed: false,
      videoAttached: false,
      videoDropped: null,
    };
    if (!hasVideo) return NextResponse.json(result);

    const tempKeys = hasThumbnail ? [tempVideoPath, tempThumbnailPath] : [tempVideoPath];

    const { data: subscriptionData } = await supabase
      .from("user_subscriptions")
      .select("plan, status, cancel_at_period_end, premium_expires_at, trial_end")
      .eq("id", user.id)
      .maybeSingle();
    const isPremium = checkIsPremium(
      subscriptionData
        ? {
            plan: subscriptionData.plan as "free" | "premium",
            status: subscriptionData.status as SubscriptionStatus | null,
            cancelAtPeriodEnd: subscriptionData.cancel_at_period_end ?? false,
            premiumExpiresAt: subscriptionData.premium_expires_at ?? null,
            trialEnd: subscriptionData.trial_end ?? null,
          }
        : null,
    );

    if (isPremium) {
      // 記録は保存済みなので、動画の失敗で記録を壊さない (attach_failed を返すだけ)。
      // 失敗時の一時動画は残し、期限切れのあと定期削除 (cleanup-timer-handoffs) が消す
      try {
        await copyVideoInR2(tempVideoPath, finalVideoPath);
        if (hasThumbnail) await copyVideoInR2(tempThumbnailPath, finalThumbnailPath);

        const { data: updated, error: updateError } = await supabase
          .from("records")
          .update({
            video_path: finalVideoPath,
            video_thumbnail_path: hasThumbnail ? finalThumbnailPath : null,
          })
          .eq("id", recordId)
          .eq("user_id", user.id)
          .select("id");
        if (updateError) throw updateError;
        if (!updated || updated.length === 0) {
          throw new Error("records の更新が 0 行 (RLS 不一致または対象不在)");
        }
        result.videoAttached = true;
      } catch (error) {
        console.error("受け渡し動画の紐づけエラー:", error);
        result.videoDropped = "attach_failed";
        return NextResponse.json(result);
      }
    } else {
      result.videoDropped = "premium_required";
    }

    try {
      await deleteVideosFromR2(tempKeys);
    } catch (error) {
      // 紐づけ (または破棄の判断) は済んでいる。残った一時動画は定期削除が消す
      console.error("受け渡し一時動画の削除エラー:", error);
    }

    return NextResponse.json(result);
  } catch (error) {
    console.error("受け渡しデータ consume エラー:", error);
    return errorResponse("予期しないエラーが発生しました", 500);
  }
}
