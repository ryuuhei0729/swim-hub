import { notFound } from "next/navigation";
import { redirect } from "@/i18n/navigation";
import { getLocale } from "next-intl/server";
import { createAuthenticatedServerClient } from "@/lib/supabase-server-auth";
import { getServerUser } from "@/lib/supabase-server";
import PracticeLogClient from "../_client/PracticeLogClient";
import { PracticeTag, Practice } from "@apps/shared/types";
import { compareMembersByBirthday } from "@apps/shared/utils/memberSort";
import { GUARDIAN_ROLE } from "@apps/shared/types";
import {
  isScannerHandoffId,
  parseScannerHandoffPayload,
  type ScannerHandoffPayload,
} from "@swim-hub/shared/utils/scannerHandoff";

interface PracticeLogDataLoaderProps {
  teamId: string;
  practiceId: string;
  /** SwimHub Scanner の解析結果の ID (?scannerHandoff=)。読めなければ通常の画面を出す */
  scannerHandoffId?: string;
}

interface TeamMember {
  id: string;
  user_id: string;
  role: string;
  // 呼び出し元 (この loader) が select に is_swimmer を含めるので必須で受け取る
  // (PracticeLogClient 側は select 漏れの古いキャッシュ等も考慮して optional にしている)
  is_swimmer: boolean;
  users: {
    id: string;
    name: string;
    birthday?: string | null;
    // 共有 MemberSelectModal (useMemberGroupSort の性別グルーピング) が参照する
    gender?: number;
  };
}

interface PracticeWithDetails extends Practice {
  team: {
    id: string;
    name: string;
  } | null;
}

interface PracticeLogWithDetails {
  id: string;
  user_id: string;
  style: string;
  swim_category: "Swim" | "Pull" | "Kick";
  distance: number;
  rep_count: number;
  set_count: number;
  circle: number | null;
  note: string | null;
  practice_log_tags: {
    practice_tags: PracticeTag;
  }[];
  practice_times: {
    id: string;
    user_id: string;
    set_number: number;
    rep_number: number;
    time: number;
  }[];
}

interface AttendanceRecord {
  id: string;
  user_id: string;
  status: string | null;
}

export default async function PracticeLogDataLoader({
  teamId,
  practiceId,
  scannerHandoffId,
}: PracticeLogDataLoaderProps) {
  const [user, supabase, locale] = await Promise.all([
    getServerUser(),
    createAuthenticatedServerClient(),
    getLocale(),
  ]);

  if (!user) {
    return redirect({ href: "/login", locale });
  }

  // 並行でデータ取得
  const [
    membershipResult,
    practiceResult,
    membersResult,
    practiceLogsResult,
    tagsResult,
    attendanceResult,
  ] = await Promise.all([
    // 現在ユーザーのメンバーシップを取得（admin権限チェック）
    supabase
      .from("team_memberships")
      .select("id, role")
      .eq("team_id", teamId)
      .eq("user_id", user.id)
      .eq("is_active", true)
      .single(),

    // 練習情報を取得
    supabase
      .from("practices")
      .select(
        `
        id,
        user_id,
        team_id,
        date,
        place,
        note,
        created_at,
        team:teams!practices_team_id_fkey (
          id,
          name
        )
      `,
      )
      .eq("id", practiceId)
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
          birthday,
          gender
        )
      `,
      )
      .eq("team_id", teamId)
      .eq("is_active", true)
      // 保護者アカウントは代理入力の対象ではない (非泳者の一覧にも出さない)
      .neq("role", GUARDIAN_ROLE),

    // 既存のPractice_Logを取得
    supabase
      .from("practice_logs")
      .select(
        `
        id,
        user_id,
        style,
        swim_category,
        distance,
        rep_count,
        set_count,
        circle,
        note,
        practice_log_tags (
          practice_tags (
            id,
            name,
            color,
            user_id
          )
        ),
        practice_times (
          id,
          user_id,
          set_number,
          rep_number,
          time
        )
      `,
      )
      .eq("practice_id", practiceId)
      .order("created_at", { ascending: true }),

    // 利用可能なタグを取得
    supabase
      .from("practice_tags")
      .select("id, name, color, user_id")
      .order("name"),

    // 出席情報を取得
    supabase
      .from("team_attendance")
      .select("id, user_id, status")
      .eq("practice_id", practiceId),
  ]);

  // エラーチェック
  const membershipData = membershipResult.data as {
    id: string;
    role: string;
  } | null;
  if (membershipResult.error || !membershipData) {
    return notFound();
  }

  // admin権限チェック
  if (membershipData.role !== "admin") {
    return redirect({ href: `/teams/${teamId}?tab=practices`, locale });
  }

  const practiceData = practiceResult.data;
  if (practiceResult.error || !practiceData) {
    return notFound();
  }

  if (membersResult.error) {
    throw new Error("チームメンバーの取得に失敗しました");
  }

  const practice = practiceData as unknown as PracticeWithDetails;
  // 年上順（生年月日昇順、未設定は末尾）。memberSort.ts が唯一の比較ロジック定義元
  const members = ((membersResult.data || []) as unknown as TeamMember[]).sort(
    compareMembersByBirthday,
  );
  const practiceLogs = (practiceLogsResult.data ||
    []) as unknown as PracticeLogWithDetails[];
  const tags = (tagsResult.data || []) as PracticeTag[];
  const attendance = (attendanceResult.data || []) as AttendanceRecord[];

  // 出席しているメンバーのuser_idリストを作成
  const presentUserIds = attendance
    .filter((a) => a.status === "present")
    .map((a) => a.user_id);

  // SwimHub Scanner の解析結果。RLS で「自分の未使用・未期限切れの行」だけが読める。
  // 読めない・形が不正なら渡さず、通常の代理入力画面として開く
  let scannerHandoff: { id: string; payload: ScannerHandoffPayload } | undefined;
  if (isScannerHandoffId(scannerHandoffId)) {
    const { data: handoffRow, error: handoffError } = await supabase
      .from("scanner_handoffs")
      .select("id, menu, swimmers")
      .eq("id", scannerHandoffId)
      .maybeSingle();
    if (handoffError) {
      console.error("解析結果の取得に失敗しました:", handoffError);
    }
    const payload = parseScannerHandoffPayload(handoffRow);
    if (payload) scannerHandoff = { id: scannerHandoffId, payload };
  }

  return (
    <PracticeLogClient
      scannerHandoff={scannerHandoff}
      teamId={teamId}
      practiceId={practiceId}
      practice={practice}
      members={members}
      existingLogs={practiceLogs}
      availableTags={tags}
      presentUserIds={presentUserIds}
    />
  );
}
