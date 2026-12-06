import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { AwsClient } from "https://esm.sh/aws4fetch@1.0.20";

// 仕様: docs/specs/timer-handoff.md の §2 W3。
// pg_cron (invoke_timer_handoff_cleanup) から POST される。期限切れの timer_handoffs の行
// (使用済みも含む) の一時動画・サムネイルを R2 から消し、消せた行だけ DB から消す。
// env の読み取りと Supabase クライアントの作成はリクエストごとに行う。

const MAX_ROWS_PER_RUN = 200;
const R2_CONCURRENCY = 10;
const R2_FETCH_TIMEOUT_MS = 30_000;

interface HandoffRow {
  id: string;
  user_id: string;
  video_path: string | null;
  video_thumbnail_path: string | null;
}

function jsonResponse(body: Record<string, unknown>, status: number): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

// 長さの違いや先頭一致で処理時間が変わらないよう、SHA-256 のダイジェスト同士を全バイト比較する
async function timingSafeEqual(a: string, b: string): Promise<boolean> {
  const encoder = new TextEncoder();
  const [da, db] = await Promise.all([
    crypto.subtle.digest("SHA-256", encoder.encode(a)),
    crypto.subtle.digest("SHA-256", encoder.encode(b)),
  ]);
  const va = new Uint8Array(da);
  const vb = new Uint8Array(db);
  let diff = 0;
  for (let i = 0; i < va.length; i++) diff |= va[i]! ^ vb[i]!;
  return diff === 0;
}

function encodeR2Key(key: string): string {
  return key.split("/").map((segment) => encodeURIComponent(segment)).join("/");
}

/**
 * R2 から消してよいパスを返す。その行の user_id と id から組み立てた正しいパスとの完全一致だけを通す
 * (DB の値は信用しない。記録に紐づいた動画など、規約外のパスは R2 に送らない)。
 */
function deletableKeys(row: HandoffRow): string[] {
  const keys: string[] = [];
  if (row.video_path === `videos/${row.user_id}/timer-handoff/${row.id}.mp4`) {
    keys.push(row.video_path);
  }
  if (row.video_thumbnail_path === `thumbnails/${row.user_id}/timer-handoff/${row.id}.jpg`) {
    keys.push(row.video_thumbnail_path);
  }
  return keys;
}

/** 行の R2 オブジェクトを全部消せたら true */
async function deleteRowObjects(
  aws: AwsClient,
  endpoint: string,
  bucket: string,
  row: HandoffRow,
): Promise<boolean> {
  for (const key of deletableKeys(row)) {
    try {
      const res = await aws.fetch(`${endpoint}/${bucket}/${encodeR2Key(key)}`, {
        method: "DELETE",
        signal: AbortSignal.timeout(R2_FETCH_TIMEOUT_MS),
      });
      if (!res.ok) {
        console.error(`cleanup-timer-handoffs: R2 delete failed (${res.status}) handoff=${row.id}`);
        return false;
      }
    } catch (error) {
      console.error(`cleanup-timer-handoffs: R2 delete error handoff=${row.id}:`, error);
      return false;
    }
  }
  return true;
}

export function createCleanupTimerHandoffsHandler(): (req: Request) => Promise<Response> {
  return async (req: Request): Promise<Response> => {
    if (req.method !== "POST") {
      return jsonResponse({ error: "Method not allowed" }, 405);
    }

    const cronSecret = Deno.env.get("TIMER_HANDOFF_CLEANUP_CRON_SECRET");
    if (!cronSecret) {
      console.error("cleanup-timer-handoffs: TIMER_HANDOFF_CLEANUP_CRON_SECRET is not set");
      return jsonResponse({ error: "Server misconfigured" }, 500);
    }
    const authorized = await timingSafeEqual(req.headers.get("authorization") ?? "", `Bearer ${cronSecret}`);
    if (!authorized) {
      return jsonResponse({ error: "Unauthorized" }, 401);
    }

    const supabaseUrl = Deno.env.get("SUPABASE_URL");
    const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
    const accountId = Deno.env.get("R2_ACCOUNT_ID");
    const accessKeyId = Deno.env.get("R2_ACCESS_KEY_ID");
    const secretAccessKey = Deno.env.get("R2_SECRET_ACCESS_KEY");
    const videoBucket = Deno.env.get("R2_VIDEO_BUCKET_NAME");
    if (!supabaseUrl || !serviceRoleKey || !accountId || !accessKeyId || !secretAccessKey || !videoBucket) {
      console.error("cleanup-timer-handoffs: SUPABASE_* or R2_* env is not set");
      return jsonResponse({ error: "Server misconfigured" }, 500);
    }

    const supabase = createClient(supabaseUrl, serviceRoleKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const aws = new AwsClient({ accessKeyId, secretAccessKey, service: "s3", region: "auto" });
    const endpoint = `https://${accountId}.r2.cloudflarestorage.com`;

    const { data, error } = await supabase
      .from("timer_handoffs")
      .select("id, user_id, video_path, video_thumbnail_path")
      .lte("expires_at", new Date().toISOString())
      .limit(MAX_ROWS_PER_RUN);
    if (error) {
      console.error("cleanup-timer-handoffs: select failed:", error);
      return jsonResponse({ error: "Failed to select expired handoffs" }, 500);
    }
    const rows = (data ?? []) as HandoffRow[];

    // R2 を消せた行だけ DB から消す (消せなかった行は次回また消しにいく)
    const deletableIds: string[] = [];
    for (let i = 0; i < rows.length; i += R2_CONCURRENCY) {
      const chunk = rows.slice(i, i + R2_CONCURRENCY);
      const results = await Promise.all(chunk.map((row) => deleteRowObjects(aws, endpoint, videoBucket, row)));
      chunk.forEach((row, index) => {
        if (results[index]) deletableIds.push(row.id);
      });
    }

    let deleted = 0;
    if (deletableIds.length > 0) {
      const { error: deleteError } = await supabase.from("timer_handoffs").delete().in("id", deletableIds);
      if (deleteError) {
        console.error("cleanup-timer-handoffs: delete failed:", deleteError);
        return jsonResponse({ error: "Failed to delete handoffs" }, 500);
      }
      deleted = deletableIds.length;
    }

    return jsonResponse({ deleted, skipped: rows.length - deleted }, 200);
  };
}
