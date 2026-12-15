// =============================================================================
// チームAPI - members（メンバーシップCRUD/ロール/アクティブ管理）
// =============================================================================

import { SupabaseClient } from "@supabase/supabase-js";
import { format } from "date-fns";
import { GUARDIAN_ROLE, TeamMembership, TeamMembershipWithUser } from "../../types";
import { requireAuth, requireTeamAdmin } from "../auth-utils";
import { UserFacingError, isUserFacingErrorCode } from "../../utils/userFacingError";
import { compareMembersByBirthday } from "../../utils/memberSort";

export class TeamMembersAPI {
  constructor(private supabase: SupabaseClient) {}

  /**
   * 承認済みメンバー一覧を年上順（生年月日昇順、未設定は末尾）で取得する。
   * このメソッドを起点に useTeamsQuery / useTeamMembersQuery が全画面（メンバータブ・
   * グループ分け・大会/練習の代理入力候補等）へ配信するため、比較関数は
   * memberSort.ts の唯一の定義元を使う（画面側で個別に並べ替えない）。
   *
   * 保護者アカウント (role = guardian) は含めない。生徒側のメンバー一覧・グループ分け・
   * 代理入力の候補のどこにも出さないため、配信元のここで外す。
   */
  async list(teamId: string): Promise<TeamMembershipWithUser[]> {
    await requireAuth(this.supabase);
    const { data, error } = await this.supabase
      .from("team_memberships")
      .select("*, users:users(*), teams:teams(*)")
      .eq("team_id", teamId)
      .eq("status", "approved")
      .eq("is_active", true)
      .neq("role", GUARDIAN_ROLE);
    if (error) throw error;
    return (data as unknown as TeamMembershipWithUser[]).sort(compareMembersByBirthday);
  }

  async join(inviteCode: string): Promise<TeamMembership> {
    await requireAuth(this.supabase);

    // 招待コードの検証・既存メンバーシップの状態判定・INSERT/UPDATE を
    // すべて SECURITY DEFINER RPC 内で完結させる（招待コード無しでの
    // pending 行乱造 (#42) を RLS 層で防止するため、自己 INSERT は不可）。
    const { data, error } = await this.supabase.rpc("request_join_team", {
      p_invite_code: inviteCode,
    });

    if (error) throw error;

    const result = data as {
      success: boolean;
      error?: string;
      /** 各言語の文言に引き当てるコード (古いサーバーは返さない) */
      code?: string;
      membership?: TeamMembership;
    };

    if (!result.success) {
      // result.error はRPC内の業務ロジックが返すユーザー提示前提のメッセージ
      // (招待コード無効など)。生のPostgrestErrorではないためUserFacingErrorとして扱う。
      const code = isUserFacingErrorCode(result.code) ? result.code : "joinFailed";
      throw new UserFacingError(result.error || "参加申請に失敗しました", code);
    }

    return result.membership as TeamMembership;
  }

  /**
   * 指定ユーザーの当該チームのカレンダー記録色カスタマイズ設定を削除する(孤児データ防止)。
   *
   * leave()（自己脱退）/ remove()（管理者除名）の両方から呼ぶ共通処理。
   * RLS の DELETE ポリシーは `(SELECT auth.uid()) = user_id OR is_team_admin(team_id, auth.uid())`
   * を許可する (20260806000001_calendar_colors_team_membership.sql)。
   * leave() (userId = 呼び出し本人) は本人分岐で削除され、remove() (userId = 除名対象の
   * 別ユーザー、呼び出し元は管理者) は管理者分岐で削除される。いずれも実際にクリーンアップが効く。
   * 失敗しても脱退/除名自体は成立させたいノンブロッキングなクリーンアップだが、
   * 空catchで握りつぶさずログには残す。
   */
  private async deleteTeamCalendarColors(teamId: string, userId: string): Promise<void> {
    const { error: colorError } = await this.supabase
      .from("user_team_calendar_colors")
      .delete()
      .eq("team_id", teamId)
      .eq("user_id", userId);
    if (colorError) {
      console.error("チーム脱退時のカレンダー記録色設定削除に失敗しました:", colorError);
    }
  }

  /**
   * 自分でチームを脱退する。
   *
   * `.select("*").single()` は remove()（管理者による除名）と同じ意図で必須。
   * これが無いと RLS 拒否やメンバーシップ不在による 0 行更新が「エラー無し」で
   * 返り、脱退できていないのに画面だけ脱退済みになる。
   */
  async leave(teamId: string): Promise<void> {
    const userId = await requireAuth(this.supabase);
    const { error } = await this.supabase
      .from("team_memberships")
      // left_at は date 型。端末の日付で入れる (toISOString は UTC のため日本時間 0〜9 時に前日になる)
      .update({ is_active: false, left_at: format(new Date(), "yyyy-MM-dd") })
      .eq("team_id", teamId)
      .eq("user_id", userId)
      .select("*")
      .single();
    if (error) throw error;

    // 脱退したチームのカレンダー記録色カスタマイズ設定を削除する(自分の行のみ、RLSで安全)。
    await this.deleteTeamCalendarColors(teamId, userId);
  }

  async updateRole(
    teamId: string,
    userId: string,
    role: "admin" | "user",
  ): Promise<TeamMembership> {
    await requireTeamAdmin(this.supabase, teamId);

    const { data, error } = await this.supabase
      .from("team_memberships")
      .update({ role })
      .eq("team_id", teamId)
      .eq("user_id", userId)
      .select("*")
      .single();
    if (error) throw error;
    return data as TeamMembership;
  }

  /**
   * 非泳者フラグを更新する（管理者のみ）
   *
   * updateRole() と同一パターン: requireTeamAdmin 先行 → update().eq().eq().select().single()。
   */
  async updateSwimmerStatus(
    teamId: string,
    userId: string,
    isSwimmer: boolean,
  ): Promise<TeamMembership> {
    await requireTeamAdmin(this.supabase, teamId);

    const { data, error } = await this.supabase
      .from("team_memberships")
      .update({ is_swimmer: isSwimmer })
      .eq("team_id", teamId)
      .eq("user_id", userId)
      .select("*")
      .single();
    if (error) throw error;
    return data as TeamMembership;
  }

  /**
   * メンバーを退会させる（管理者による除名）
   *
   * 自己退会は leave() が別経路で担うため、remove() は管理者権限を要求する。
   * .select().single() を付けることで、RLS 拒否や対象メンバー不在による
   * 0行更新をサイレント成功にせず、エラー (PGRST116) として throw させる。
   *
   * 除名の印 (removed_at) は DB のトリガ (team_memberships_integrity_guard) が付ける
   * (他人が現役メンバーを非アクティブにしたとき)。除名された人は reactivateMembership で
   * 復帰できず、招待コードからの再申請 (一般メンバーの承認待ち) になる。
   */
  async remove(teamId: string, userId: string): Promise<void> {
    await requireTeamAdmin(this.supabase, teamId);

    const { error } = await this.supabase
      .from("team_memberships")
      // left_at は date 型。端末の日付で入れる (toISOString は UTC のため日本時間 0〜9 時に前日になる)
      .update({ is_active: false, left_at: format(new Date(), "yyyy-MM-dd") })
      .eq("team_id", teamId)
      .eq("user_id", userId)
      .select("*")
      .single();
    if (error) throw error;

    // 除名されたユーザーのカレンダー記録色カスタマイズ設定を削除する。
    // RLS の DELETE ポリシーに管理者分岐 (is_team_admin) があるため、呼び出し元が
    // 管理者 (requireTeamAdmin で確認済み) であれば除名対象者本人の行も削除できる。
    await this.deleteTeamCalendarColors(teamId, userId);
  }

  /**
   * 退会済みメンバーシップの再アクティブ化 (現在は常に失敗する)
   *
   * SECURITY DEFINER RPC (reactivate_own_membership) 経由。承認を飛ばす抜け道になるため、
   * RPC は常に success=false を返し、ここでは UserFacingError を投げる。アプリからの呼び出しは無い。
   * 自分で脱退した人も、除名された人と同じく招待コード (join()) から申請し、管理者の承認を受ける。
   */
  async reactivateMembership(teamId: string): Promise<TeamMembership> {
    await requireAuth(this.supabase);

    const { data, error } = await this.supabase.rpc("reactivate_own_membership", {
      p_team_id: teamId,
    });

    if (error) throw error;

    const result = data as {
      success: boolean;
      error?: string;
      membership?: TeamMembership;
    };

    if (!result.success) {
      // result.error はRPC内の業務ロジックが返すユーザー提示前提のメッセージ。
      // 生のPostgrestErrorではないためUserFacingErrorとして扱う。
      throw new UserFacingError(result.error || "再アクティブ化に失敗しました");
    }

    return result.membership as TeamMembership;
  }

  /**
   * 承認待ちのメンバーシップ一覧を取得（管理者のみ）
   */
  async listPending(teamId: string): Promise<TeamMembershipWithUser[]> {
    await requireTeamAdmin(this.supabase, teamId);

    const { data, error } = await this.supabase
      .from("team_memberships")
      .select("*, users:users(*), teams:teams(*)")
      .eq("team_id", teamId)
      .eq("status", "pending")
      .order("joined_at", { ascending: false })
      .order("created_at", { ascending: false });

    if (error) throw error;
    return data as unknown as TeamMembershipWithUser[];
  }

  /**
   * 承認待ちのメンバーシップ数を取得（管理者のみ）
   */
  async countPending(teamId: string): Promise<number> {
    await requireTeamAdmin(this.supabase, teamId);

    const { count, error } = await this.supabase
      .from("team_memberships")
      .select("*", { count: "exact", head: true })
      .eq("team_id", teamId)
      .eq("status", "pending");

    if (error) throw error;
    return count || 0;
  }

  /**
   * メンバーシップを承認
   */
  async approve(membershipId: string): Promise<TeamMembership> {
    // メンバーシップを取得してチームIDを確認
    const { data: membership, error: fetchError } = await this.supabase
      .from("team_memberships")
      .select("id, team_id, status")
      .eq("id", membershipId)
      .single();

    if (fetchError) throw fetchError;
    if (!membership) throw new UserFacingError("メンバーシップが見つかりません", "membershipNotFound");
    if (membership.status !== "pending") {
      throw new UserFacingError("承認待ちのメンバーシップのみ承認できます", "onlyPendingCanBeApproved");
    }

    // 管理者権限チェック
    await requireTeamAdmin(this.supabase, membership.team_id);

    // 承認
    const { data: updated, error } = await this.supabase
      .from("team_memberships")
      .update({
        status: "approved",
        is_active: true,
        // joined_at は date 型。端末の日付で入れる (toISOString は UTC のため日本時間 0〜9 時に前日になる)
        joined_at: format(new Date(), "yyyy-MM-dd"),
        left_at: null,
      })
      .eq("id", membershipId)
      .select("*")
      .single();

    if (error) throw error;
    return updated as TeamMembership;
  }

  /**
   * メンバーシップを拒否
   */
  async reject(membershipId: string): Promise<TeamMembership> {
    // メンバーシップを取得してチームIDを確認
    const { data: membership, error: fetchError } = await this.supabase
      .from("team_memberships")
      .select("id, team_id, status")
      .eq("id", membershipId)
      .single();

    if (fetchError) throw fetchError;
    if (!membership) throw new UserFacingError("メンバーシップが見つかりません", "membershipNotFound");
    if (membership.status !== "pending") {
      throw new UserFacingError("承認待ちのメンバーシップのみ拒否できます", "onlyPendingCanBeRejected");
    }

    // 管理者権限チェック
    await requireTeamAdmin(this.supabase, membership.team_id);

    // 拒否
    const { data: updated, error } = await this.supabase
      .from("team_memberships")
      .update({
        status: "rejected",
        is_active: false,
      })
      .eq("id", membershipId)
      .select("*")
      .single();

    if (error) throw error;
    return updated as TeamMembership;
  }
}

export type { TeamMembership };
