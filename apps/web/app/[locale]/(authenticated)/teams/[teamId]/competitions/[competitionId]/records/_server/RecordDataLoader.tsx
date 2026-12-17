import { notFound } from "next/navigation";
import type { SupabaseClient } from "@supabase/supabase-js";
import { redirect } from "@/i18n/navigation";
import { getLocale, getTranslations } from "next-intl/server";
import { createAuthenticatedServerClient } from "@/lib/supabase-server-auth";
import { getServerUser } from "@/lib/supabase-server";
import RecordClient from "../_client/RecordClient";
import { Competition, Style } from "@apps/shared/types";
import { RecordAPI } from "@apps/shared/api/records";
import { TeamGoalTargetsAPI } from "@apps/shared/api/teams/goalTargets";
import type { TeamGoalTarget } from "@apps/shared/types/goalTargets";
import type { BestTime } from "@apps/shared/types/ui";
import { compareMembersByBirthday } from "@apps/shared/utils/memberSort";
import { GUARDIAN_ROLE } from "@apps/shared/types";
import type { RecordEventSelection } from "../_client/recordEventSelection";
import { toRelayLegRecordIds } from "../_client/buildStyleEntries";

interface RecordDataLoaderProps {
  teamId: string;
  competitionId: string;
  /** 開いている種目 (null なら種目一覧) */
  selection?: RecordEventSelection | null;
}

interface TeamMember {
  id: string;
  user_id: string;
  role: string;
  is_swimmer: boolean;
  users: {
    id: string;
    name: string;
    /**
     * `users.gender` (0=男性 / 1=女性)。DB は integer NOT NULL DEFAULT 0 + CHECK(0,1)。
     * リレーのチーム記録 (`relay_records.gender_category`) の prefill にのみ使う。
     */
    gender: number;
    birthday?: string | null;
  };
}

interface CompetitionWithDetails extends Competition {
  team: {
    id: string;
    name: string;
  } | null;
}

interface EntryWithUser {
  id: string;
  user_id: string;
  style_id: number;
  entry_time: number | null;
  note: string | null;
  users: {
    id: string;
    name: string;
  } | null;
}

interface RecordWithDetails {
  id: string;
  user_id: string;
  style_id: number;
  time: number;
  video_path: string | null;
  note: string | null;
  is_relaying: boolean;
  reaction_time: number | null;
  pool_type: number | null;
  team_id: string | null;
  split_times: {
    id: string;
    distance: number;
    split_time: number;
  }[];
  users: {
    id: string;
    name: string;
  } | null;
  styles: {
    id: number;
    name_jp: string;
    distance: number;
  } | null;
}

export default async function RecordDataLoader({
  teamId,
  competitionId,
  selection = null,
}: RecordDataLoaderProps) {
  const [user, supabase, locale] = await Promise.all([
    getServerUser(),
    createAuthenticatedServerClient(),
    getLocale(),
  ]);
  const t = await getTranslations({ locale, namespace: "competition.records" });

  if (!user) {
    return redirect({ href: "/login", locale });
  }

  // 並行でデータ取得
  const [
    membershipResult,
    competitionResult,
    membersResult,
    recordsResult,
    stylesResult,
    entriesResult,
    relayRecordsResult,
  ] = await Promise.all([
      // 現在ユーザーのメンバーシップを取得（admin権限チェック）
      supabase
        .from("team_memberships")
        .select("id, role")
        .eq("team_id", teamId)
        .eq("user_id", user.id)
        .eq("is_active", true)
        .single(),

      // 大会情報を取得
      supabase
        .from("competitions")
        .select(
          `
        id,
        user_id,
        team_id,
        title,
        date,
        end_date,
        place,
        pool_type,
        note,
        created_at,
        team:teams!competitions_team_id_fkey (
          id,
          name
        )
      `,
        )
        .eq("id", competitionId)
        .eq("team_id", teamId)
        .single(),

      // チームメンバー一覧を取得
      supabase
        .from("team_memberships")
        .select(
          `
        id,
        user_id,
        role,
        is_swimmer,
        users!team_memberships_user_id_fkey (
          id,
          name,
          gender,
          birthday
        )
      `,
        )
        .eq("team_id", teamId)
        .eq("is_active", true)
        // 保護者アカウントは代理入力の対象ではない (非泳者の一覧にも出さない)
        .neq("role", GUARDIAN_ROLE),

      // 既存のRecordを取得
      supabase
        .from("records")
        .select(
          `
        id,
        user_id,
        style_id,
        time,
        video_path,
        note,
        is_relaying,
        reaction_time,
        pool_type,
        team_id,
        split_times (
          id,
          distance,
          split_time
        ),
        users!records_user_id_fkey (
          id,
          name
        ),
        styles!records_style_id_fkey (
          id,
          name_jp,
          distance
        )
      `,
        )
        .eq("competition_id", competitionId)
        .eq("team_id", teamId)
        .order("created_at", { ascending: true }),

      // 種目マスタを取得
      supabase.from("styles").select("id, name_jp, distance").order("id"),

      // 既存のエントリーを取得（記録入力の初期反映用。entry_time は参考表示にのみ使う）
      supabase
        .from("entries")
        .select(
          `
        id,
        user_id,
        style_id,
        entry_time,
        note,
        users!entries_user_id_fkey (
          id,
          name
        )
      `,
        )
        .eq("competition_id", competitionId)
        .eq("team_id", teamId)
        .order("created_at", { ascending: true }),

      // リレーの組 (relay_records) と、各レグが指す records.id。入力画面でリレーの組を
      // 見分けるのに使う (records の created_at の並びだけに頼らない)。
      // relay_records は生成済みの DB 型に無いので、shared の TeamRelayRecordsAPI と同じく
      // 型の無いクライアントとして呼ぶ
      (supabase as unknown as SupabaseClient)
        .from("relay_records")
        .select(
          `
        id,
        relay_record_legs (
          record_id,
          leg_index
        )
      `,
        )
        .eq("competition_id", competitionId)
        .eq("team_id", teamId),
    ]);

  // エラーチェック
  const membershipData = membershipResult.data as { id: string; role: string } | null;
  if (membershipResult.error || !membershipData) {
    return notFound();
  }

  // admin権限チェック
  if (membershipData.role !== "admin") {
    return redirect({ href: `/teams/${teamId}?tab=competitions`, locale });
  }

  const competitionData = competitionResult.data;
  if (competitionResult.error || !competitionData) {
    return notFound();
  }

  if (membersResult.error) {
    throw new Error(t("fetchMembersFailed"));
  }

  const competition = competitionData as unknown as CompetitionWithDetails;
  // 年上順（生年月日昇順、未設定は末尾）。memberSort.ts が唯一の比較ロジック定義元
  const members = ((membersResult.data || []) as unknown as TeamMember[]).sort(
    compareMembersByBirthday,
  );
  const allRecords = (recordsResult.data || []) as unknown as RecordWithDetails[];
  const styles = (stylesResult.data || []) as Style[];
  // entries は admin に全メンバー分の閲覧が RLS で許可済み（取得失敗時は
  // 初期反映を諦めて空配列にフォールバックし、記録入力自体はブロックしない）
  const entries = (entriesResult.data || []) as unknown as EntryWithUser[];
  // 取得に失敗したら、従来どおり created_at の並びだけでリレーを見分ける (入力はブロックしない)
  if (relayRecordsResult.error) {
    console.error("リレー記録の紐付けの取得に失敗しました:", relayRecordsResult.error);
  }
  const relayLegRecordIds = toRelayLegRecordIds(relayRecordsResult.data);

  // 除名した人 (現役のメンバーに居ない人) の個人種目の記録は、入力フォームの行にも保存の対象にも入れない。
  // 入れると、保存のときに RLS で更新できず、ほかの人の保存まで失敗する (OPS-44)。
  // リレーの組のレグ (relay_record_legs が指す記録) は、組の形を崩さないよう今のまま残す
  const activeMemberUserIds = new Set(members.map((m) => m.user_id));
  const relayLegIdSet = new Set(relayLegRecordIds.flat());
  const records = allRecords.filter(
    (record) => activeMemberUserIds.has(record.user_id) || relayLegIdSet.has(record.id),
  );

  // ベストタイム参照バッジ用に、メンバー全員分を1クエリで取得する
  // (メンバーごとに getBestTimes を呼ぶと N+1 になる)。
  // 取得失敗時はバッジを諦めて空で続行する — 記録入力そのものをブロックしない。
  const memberUserIds = members.map((m) => m.user_id);
  let bestTimesByUser: Record<string, BestTime[]> = {};
  if (memberUserIds.length > 0) {
    try {
      bestTimesByUser = Object.fromEntries(
        await new RecordAPI(supabase).getBestTimesDetailedForUsers(memberUserIds),
      );
    } catch (error) {
      console.error("ベストタイム参照の取得に失敗しました:", error);
    }
  }

  // 目標バッジ用に、大会内の全メンバーの目標を RPC 1回で取得する (メンバーごとに呼ばない)。
  // 取得失敗 (RPC 未適用を含む) は目標を出さないだけで続行する — 入力そのものをブロックしない。
  let goalTargets: TeamGoalTarget[] = [];
  try {
    goalTargets = await new TeamGoalTargetsAPI(supabase).listForCompetition(teamId, competitionId);
  } catch (error) {
    console.error("目標タイム参照の取得に失敗しました:", error);
  }

  return (
    <RecordClient
      teamId={teamId}
      competitionId={competitionId}
      competition={competition}
      members={members}
      existingRecords={records}
      relayLegRecordIds={relayLegRecordIds}
      styles={styles}
      entries={entries}
      bestTimesByUser={bestTimesByUser}
      goalTargets={goalTargets}
      selection={selection}
    />
  );
}
