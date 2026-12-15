import { NextRequest, NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase-server";
import { rejectIfGuardian } from "@/lib/guardian-guard";
import { authenticateBearerUser } from "@/lib/account-delete-auth";
import { inspectAccountSubscriptions, toAccountDeletePreview } from "@/lib/account-subscriptions";

/**
 * GET /api/account/delete/preview
 * アカウント削除の前に、有料契約の状況を返す。何も変更しない。
 * 削除画面が、App Store・Google Play の自動更新が有効なら解約の案内を、Stripe なら「契約も解約される」旨を出す。
 */
export async function GET(request: NextRequest) {
  try {
    const user = await authenticateBearerUser(request);
    if (!user) {
      return NextResponse.json({ error: "認証が必要です" }, { status: 401 });
    }
    const guardianDenied = await rejectIfGuardian(user.id);
    if (guardianDenied) return guardianDenied;

    try {
      const plan = await inspectAccountSubscriptions(createAdminClient(), user.id);
      return NextResponse.json(toAccountDeletePreview(plan));
    } catch (error) {
      console.error("契約状況の確認エラー:", error);
      return NextResponse.json(
        {
          error: "契約の状況を確認できませんでした。時間をおいて再度お試しください",
          code: "SUBSCRIPTION_CANCEL_FAILED",
        },
        { status: 502 },
      );
    }
  } catch (error) {
    console.error("アカウント削除プレビューエラー:", error);
    return NextResponse.json({ error: "予期しないエラーが発生しました" }, { status: 500 });
  }
}
