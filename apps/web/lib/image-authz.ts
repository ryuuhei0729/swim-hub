/**
 * 画像表示 API (署名付きURL発行) の認可判定ヘルパー
 *
 * private 化した profile-images / practice-images / competition-images の
 * オブジェクトを、以下のいずれかを満たす場合のみ閲覧許可する:
 *   - 本人所有 (パス先頭セグメント === caller の uid)
 *   - チーム共有 (practice-images / competition-images):
 *     対象の practice / competition が team に紐づき、caller が当該 team の active member で、
 *     パスがその練習・大会の image_paths に含まれる (アップロードした人・作成者は問わない)
 *   - 同一チーム (profile-images):
 *     caller と画像所有者が、同一 team の active member 同士
 *     (チームメンバー一覧・練習/大会詳細でのアバター表示を壊さないため)
 *
 * パス規約 (bucket 内相対パス):
 *   - profile-images:      "{userId}/{fileName}"
 *   - practice-images:     "{userId}/{practiceId}/{fileName}"
 *   - competition-images:  "{userId}/{competitionId}/{fileName}"
 */
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@swim-hub/shared/types";

export const IMAGE_BUCKETS = ["profile-images", "practice-images", "competition-images"] as const;
export type ImageBucket = (typeof IMAGE_BUCKETS)[number];

export type ImageAuthzResult =
  | { ok: true }
  | { ok: false; status: 400 | 403; error: string };

/** 対象 user が指定 team の active member か (is_team_member と同型) */
async function isActiveTeamMember(
  supabase: SupabaseClient<Database>,
  teamId: string,
  userId: string,
): Promise<boolean> {
  const { data } = await supabase
    .from("team_memberships")
    .select("user_id")
    .eq("team_id", teamId)
    .eq("user_id", userId)
    .eq("is_active", true)
    .maybeSingle();
  return !!data;
}

/** caller と owner が、同一 team の active member 同士かどうか */
async function shareActiveTeam(
  supabase: SupabaseClient<Database>,
  callerId: string,
  ownerId: string,
): Promise<boolean> {
  const { data: callerTeams } = await supabase
    .from("team_memberships")
    .select("team_id")
    .eq("user_id", callerId)
    .eq("is_active", true);

  const teamIds = (callerTeams ?? []).map((t) => t.team_id);
  if (teamIds.length === 0) return false;

  const { data: shared } = await supabase
    .from("team_memberships")
    .select("team_id")
    .eq("user_id", ownerId)
    .eq("is_active", true)
    .in("team_id", teamIds)
    .limit(1);

  return !!shared && shared.length > 0;
}

/** caller が指定 team の active admin か (is_team_admin と同型) */
async function isActiveTeamAdmin(
  supabase: SupabaseClient<Database>,
  teamId: string,
  callerId: string,
): Promise<boolean> {
  const { data } = await supabase
    .from("team_memberships")
    .select("user_id")
    .eq("team_id", teamId)
    .eq("user_id", callerId)
    .eq("role", "admin")
    .eq("is_active", true)
    .maybeSingle();
  return !!data;
}

export type ResourceImageTable = "practices" | "competitions";

interface ResourceRow {
  team_id: string | null;
  user_id: string | null;
  /** image_paths (jsonb の配列) を文字列の配列にしたもの */
  image_paths: string[];
}

/** id だけで練習・大会を引く (作成者で絞らない。RLS で見えない行は null) */
async function fetchResource(
  supabase: SupabaseClient<Database>,
  table: ResourceImageTable,
  resourceId: string,
): Promise<ResourceRow | null> {
  const { data } = await supabase
    .from(table)
    .select("team_id, user_id, image_paths")
    .eq("id", resourceId)
    .maybeSingle();
  if (!data) return null;
  const row = data as { team_id: string | null; user_id: string | null; image_paths: unknown };
  return {
    team_id: row.team_id,
    user_id: row.user_id,
    image_paths: Array.isArray(row.image_paths)
      ? row.image_paths.filter((p): p is string => typeof p === "string")
      : [],
  };
}

/**
 * バケット内相対パスから、練習/大会画像の閲覧を判定する。
 * - アップロードした本人 (パス先頭 = caller) は許可
 * - チーム練習・大会 (team_id あり) は、caller がそのチームの active member で、
 *   かつパスがその練習・大会の image_paths に載っていれば許可する。
 *   アップロードした人 (パス先頭) と作成者 (user_id) は問わない。作成者でない管理者が
 *   足した画像や、作成者が退会した練習・大会の画像もメンバーに見える。
 *   image_paths を見るのは、チームの練習 ID を名乗って置いただけのファイルを見せないため。
 * - 個人の練習・大会は、作成者が画像を置いた本人のときだけ許可 (従来どおり)。
 * (practice_images / competition_images テーブルの SELECT RLS と同型)
 */
async function authorizeResourceImage(
  supabase: SupabaseClient<Database>,
  table: ResourceImageTable,
  segments: string[],
  callerId: string,
): Promise<ImageAuthzResult> {
  if (segments.length < 3) {
    return { ok: false, status: 400, error: "不正なパスです" };
  }
  const ownerId = segments[0]!; // segments.length >= 3 を直上の if で確認済み
  const resourceId = segments[1]!; // 同上

  if (ownerId === callerId) {
    return { ok: true };
  }

  const resource = await fetchResource(supabase, table, resourceId);
  if (!resource || !resource.team_id) {
    return { ok: false, status: 403, error: "権限がありません" };
  }
  if (!resource.image_paths.includes(segments.join("/"))) {
    return { ok: false, status: 403, error: "権限がありません" };
  }

  const isMember = await isActiveTeamMember(supabase, resource.team_id, callerId);
  return isMember ? { ok: true } : { ok: false, status: 403, error: "権限がありません" };
}

/**
 * 練習・大会に画像を足せるか (アップロード API 用)。
 * practices / competitions の UPDATE RLS と同じ条件:
 *   個人 (team_id NULL) は作成者本人、チームはそのチームの active admin。
 * 存在しない・見えない ID は 404 にする (任意の ID の下にファイルを置かせない)。
 */
export async function authorizeResourceImageUpload(
  supabase: SupabaseClient<Database>,
  table: ResourceImageTable,
  resourceId: string,
  callerId: string,
): Promise<{ ok: true } | { ok: false; status: 403 | 404; error: string }> {
  const resource = await fetchResource(supabase, table, resourceId);
  if (!resource) {
    return { ok: false, status: 404, error: "対象が見つかりません" };
  }
  if (resource.team_id) {
    return (await isActiveTeamAdmin(supabase, resource.team_id, callerId))
      ? { ok: true }
      : { ok: false, status: 403, error: "権限がありません" };
  }
  return resource.user_id === callerId
    ? { ok: true }
    : { ok: false, status: 403, error: "権限がありません" };
}

export type ResourceImageDeleteAuthz =
  | { ok: true; asOwner: boolean }
  | { ok: false; status: 400 | 403; error: string };

/**
 * 練習・大会の画像を消せるか (削除 API 用)。
 * - パス先頭 = caller (自分が置いたファイル) は従来どおり許可 (asOwner: true)
 * - それ以外は、パスの練習・大会がチームのもので caller がそのチームの active admin、
 *   かつそのパスがもう image_paths に無いときだけ許可 (asOwner: false)。
 *   画像の削除は「image_paths から外す → ファイルを消す」の順なので、まだ参照されている
 *   ファイルは消させない (DB が消えたファイルを指す事故を防ぐ)。
 *   Storage の RLS は自分のフォルダしか消せないため、asOwner: false のときは呼び出し側で
 *   service_role のクライアントを使う。
 */
export async function authorizeResourceImageDelete(
  supabase: SupabaseClient<Database>,
  table: ResourceImageTable,
  path: string,
  callerId: string,
): Promise<ResourceImageDeleteAuthz> {
  const segments = path.split("/").filter(Boolean);
  if (segments.length < 3) {
    return { ok: false, status: 400, error: "不正なパスです" };
  }
  if (segments[0] === callerId) {
    return { ok: true, asOwner: true };
  }

  const resource = await fetchResource(supabase, table, segments[1]!);
  if (!resource || !resource.team_id) {
    return { ok: false, status: 403, error: "権限がありません" };
  }
  if (resource.image_paths.includes(segments.join("/"))) {
    return { ok: false, status: 403, error: "権限がありません" };
  }
  return (await isActiveTeamAdmin(supabase, resource.team_id, callerId))
    ? { ok: true, asOwner: false }
    : { ok: false, status: 403, error: "権限がありません" };
}

/**
 * バケット内相対パスから、プロフィール画像の認可を判定する。
 * 本人所有、または caller が画像所有者と同一チームの active member なら許可。
 */
async function authorizeProfileImage(
  supabase: SupabaseClient<Database>,
  segments: string[],
  callerId: string,
): Promise<ImageAuthzResult> {
  if (segments.length < 2) {
    return { ok: false, status: 400, error: "不正なパスです" };
  }
  const ownerId = segments[0]!; // segments.length >= 2 を直上の if で確認済み

  if (ownerId === callerId) {
    return { ok: true };
  }

  const shared = await shareActiveTeam(supabase, callerId, ownerId);
  return shared ? { ok: true } : { ok: false, status: 403, error: "権限がありません" };
}

/**
 * 画像取得 (署名付きURL発行) の認可を判定する。
 *
 * @param supabase 呼び出し元 (caller) の認証済みクライアント
 * @param bucket 対象バケット
 * @param path バケット内相対パス (正規化・トラバーサル検証済みであること)
 * @param callerId 呼び出し元ユーザーID
 */
export async function authorizeImageAccess(
  supabase: SupabaseClient<Database>,
  bucket: ImageBucket,
  path: string,
  callerId: string,
): Promise<ImageAuthzResult> {
  const segments = path.split("/").filter(Boolean);

  switch (bucket) {
    case "profile-images":
      return authorizeProfileImage(supabase, segments, callerId);
    case "practice-images":
      return authorizeResourceImage(supabase, "practices", segments, callerId);
    case "competition-images":
      return authorizeResourceImage(supabase, "competitions", segments, callerId);
    default:
      return { ok: false, status: 400, error: "不正な bucket です" };
  }
}
