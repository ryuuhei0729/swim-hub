/**
 * 練習・大会画像のアップロード/削除 API の本体
 * (apps/web/app/api/storage/images/{practice,competition}/route.ts から使う)
 * R2優先、Supabase Storageフォールバック
 *
 * 注意: 圧縮版画像のみ保存（オリジナルは保存しない）
 * DB登録なし - パスは practices.image_paths / competitions.image_paths で管理
 *
 * 認可 (lib/image-authz.ts):
 * - POST: 対象の練習・大会を書ける人 (個人は作成者、チームはそのチームの管理者) だけ。
 *   ファイル種別は申告 (file.type) ではなく先頭のバイト列で判定する。
 * - DELETE: 自分が置いたファイル、またはチームの練習・大会で image_paths から外れたファイルを
 *   そのチームの管理者が消す場合。後者は Storage の RLS (自分のフォルダだけ) を通らないので
 *   service_role で消す。
 */
import { authenticateApiRequest } from "@/lib/auth-api";
import { isR2Enabled, uploadToR2, deleteFromR2 } from "@/lib/r2";
import { NextRequest, NextResponse } from "next/server";
import nodePath from "path";
import { rejectIfGuardian } from "@/lib/guardian-guard";
import { createAdminClient } from "@/lib/supabase-server";
import {
  authorizeResourceImageDelete,
  authorizeResourceImageUpload,
  type ResourceImageTable,
} from "@/lib/image-authz";
import { detectImageType } from "@/lib/image-file-type";

const MAX_FILE_SIZE = 10 * 1024 * 1024; // 10MB

export type ResourceImageKind = "practice" | "competition";

const CONFIG: Record<
  ResourceImageKind,
  {
    bucket: "practice-images" | "competition-images";
    table: ResourceImageTable;
    idField: string;
    label: string;
  }
> = {
  practice: {
    bucket: "practice-images",
    table: "practices",
    idField: "practiceId",
    label: "練習画像",
  },
  competition: {
    bucket: "competition-images",
    table: "competitions",
    idField: "competitionId",
    label: "大会画像",
  },
};

export function createResourceImageHandlers(kind: ResourceImageKind) {
  const { bucket, table, idField, label } = CONFIG[kind];

  /**
   * POST: 画像をアップロード（圧縮版のみ）
   * Body: FormData with file, practiceId | competitionId
   * Returns: { path: string } - 保存されたパス
   */
  async function POST(request: NextRequest) {
    let r2Key: string | null = null;

    try {
      const auth = await authenticateApiRequest(request);
      if (!auth) {
        return NextResponse.json({ error: "認証が必要です" }, { status: 401 });
      }
      const { user, supabase } = auth;
      const guardianDenied = await rejectIfGuardian(user.id);
      if (guardianDenied) return guardianDenied;

      // 画像アップロードは Free / Premium 双方で許可（動画のみ Premium 限定）
      const formData = await request.formData();
      const file = formData.get("file") as File | null;
      const resourceId = formData.get(idField) as string | null;

      if (!file || !resourceId) {
        return NextResponse.json({ error: `file, ${idField} が必要です` }, { status: 400 });
      }

      // パスの区切りになる文字を含む ID は受け付けない (他の練習・大会のフォルダに置かせない)
      if (/[/\\]|\.\./.test(resourceId)) {
        return NextResponse.json({ error: "不正な ID です" }, { status: 400 });
      }

      // バリデーション
      if (file.size > MAX_FILE_SIZE) {
        return NextResponse.json(
          { error: "ファイルサイズは10MB以下にしてください" },
          { status: 400 },
        );
      }

      const bytes = new Uint8Array(await file.arrayBuffer());
      if (!detectImageType(bytes)) {
        return NextResponse.json({ error: "JPEG、PNG、WebPのみ対応しています" }, { status: 400 });
      }

      const authz = await authorizeResourceImageUpload(supabase, table, resourceId, user.id);
      if (!authz.ok) {
        return NextResponse.json({ error: authz.error }, { status: authz.status });
      }

      // ファイル名を生成
      const fileName = `${crypto.randomUUID()}.webp`;
      const filePath = `${user.id}/${resourceId}/${fileName}`;

      if (isR2Enabled()) {
        // R2にアップロード
        r2Key = `${bucket}/${filePath}`;
        await uploadToR2(Buffer.from(bytes), r2Key, "image/webp");
      } else {
        // Supabase Storageにアップロード
        const { error: uploadError } = await supabase.storage
          .from(bucket)
          .upload(filePath, bytes, {
            contentType: "image/webp",
            upsert: false,
          });

        if (uploadError) {
          console.error("Supabase Storageアップロードエラー:", uploadError);
          return NextResponse.json({ error: "画像のアップロードに失敗しました" }, { status: 500 });
        }
      }

      // パスのみ返す（DB登録なし）
      return NextResponse.json({ path: filePath });
    } catch (error) {
      // エラー時のロールバック
      if (r2Key && isR2Enabled()) {
        await deleteFromR2(r2Key).catch(console.error);
      }
      console.error(`${label}アップロードエラー:`, error);
      return NextResponse.json({ error: "予期しないエラーが発生しました" }, { status: 500 });
    }
  }

  /**
   * DELETE: 画像を削除
   * Query: path - 削除する画像のパス
   */
  async function DELETE(request: NextRequest) {
    try {
      const auth = await authenticateApiRequest(request);
      if (!auth) {
        return NextResponse.json({ error: "認証が必要です" }, { status: 401 });
      }
      const { user, supabase } = auth;
      const guardianDenied = await rejectIfGuardian(user.id);
      if (guardianDenied) return guardianDenied;

      const { searchParams } = new URL(request.url);
      const path = searchParams.get("path");

      if (!path) {
        return NextResponse.json({ error: "path が必要です" }, { status: 400 });
      }

      // パストラバーサル攻撃を防ぐための検証
      // 絶対パスやバックスラッシュを拒否
      if (path.startsWith("/") || path.includes("\\")) {
        return NextResponse.json({ error: "権限がありません" }, { status: 403 });
      }
      // POSIX正規化して'..'セグメントを検出
      const normalizedPath = nodePath.posix.normalize(path);
      if (normalizedPath.includes("..")) {
        return NextResponse.json({ error: "権限がありません" }, { status: 403 });
      }

      const authz = await authorizeResourceImageDelete(supabase, table, normalizedPath, user.id);
      if (!authz.ok) {
        return NextResponse.json({ error: authz.error }, { status: authz.status });
      }

      if (isR2Enabled()) {
        await deleteFromR2(`${bucket}/${normalizedPath}`);
      } else {
        // 他の管理者が置いたファイルは Storage の RLS で消せないので service_role で消す
        // (消してよいかは直上の authorizeResourceImageDelete で判定済み)
        const storageClient = authz.asOwner ? supabase : createAdminClient();
        const { error: deleteError } = await storageClient.storage
          .from(bucket)
          .remove([normalizedPath]);

        if (deleteError) {
          console.error("Supabase Storage削除エラー:", deleteError);
          return NextResponse.json({ error: "画像の削除に失敗しました" }, { status: 500 });
        }
      }

      return NextResponse.json({ success: true });
    } catch (error) {
      console.error(`${label}削除エラー:`, error);
      return NextResponse.json({ error: "予期しないエラーが発生しました" }, { status: 500 });
    }
  }

  return { POST, DELETE };
}
