// =============================================================================
// 目標管理API - Swim Hub共通パッケージ
// Web/Mobile共通で使用するSupabase API関数
// =============================================================================

import { SupabaseClient } from "@supabase/supabase-js";
import { authRequiredError } from "./auth-utils";
import { format, parseISO, isValid, startOfDay } from "date-fns";
import { CompetitionInsert } from "../types";
import { normalizeRelation, normalizeRelationArray } from "../utils/supabase-helpers";
import { toStyleCode } from "../utils/swimStyles";
import {
  CreateGoalInput,
  CreateMilestoneInput,
  Goal,
  GoalInsert,
  GoalUpdate,
  GoalWithMilestones,
  Milestone,
  MilestoneInsert,
  MilestoneRepsTimeParams,
  MilestoneSetParams,
  MilestoneStatus,
  MilestoneTimeParams,
  MilestoneUpdate,
  UpdateGoalInput,
  UpdateMilestoneInput,
  isMilestoneTimeParams,
  isSingleRepsTimeParams,
  normalizeMilestoneTypeParams,
} from "../types/goals";
import type { Competition, Style } from "../types";

// Supabaseクエリ結果の型（配列/単一オブジェクトの不整合に対応）
interface GoalQueryResult extends Goal {
  competition?: Competition | Competition[] | null;
  style?: Style | Style[];
  milestones?: Milestone | Milestone[];
}

// 日本時間 (UTC+9、夏時間なし)。web の subscription status の getTodayJST と同じ求め方
const JST_OFFSET_MS = 9 * 60 * 60 * 1000;

// =============================================================================
// 達成判定のモード (アプリ全体で1つ)
// =============================================================================
// true (既定 = web): 条件を満たす記録が見つかったら自動で achieved にする。
// false (mobile): 自動では達成にせず、achievement_candidate に根拠を置くだけにする。
//   ユーザーが「もしかしてマイルストーンを達成しましたか？」で「達成！」を押したら
//   confirmMilestoneAchievement で確定する。
// 判定は shared の各ミューテーション (練習・大会記録の保存) の中からも呼ばれるため、
// 呼び出し元ごとに引数で渡すのではなく、アプリ起動時に1回だけ設定する。
let milestoneAutoAchieve = true;

/** アプリ起動時に1回呼ぶ。mobile は { autoAchieve: false } */
export function configureMilestoneJudgment(options: { autoAchieve: boolean }): void {
  milestoneAutoAchieve = options.autoAchieve;
}

export function isMilestoneAutoAchieveEnabled(): boolean {
  return milestoneAutoAchieve;
}

/** 練習タイム目標 1本×1セットを、旧 time 型の判定 (練習タイム1本 + 大会記録) に渡す形にする */
function asSingleTimeMilestone(milestone: Milestone, params: MilestoneRepsTimeParams): Milestone {
  const timeParams: MilestoneTimeParams = {
    distance: params.distance,
    target_time: params.target_average_time,
    style: params.style,
    swim_category: params.swim_category,
  };
  return { ...milestone, type: "time", params: timeParams };
}

/** 判定前に旧 time 型を reps_time (1本×1セット) にそろえる */
function normalizeMilestone(milestone: Milestone): Milestone {
  const { type, params } = normalizeMilestoneTypeParams(milestone.type, milestone.params);
  return type === milestone.type ? milestone : { ...milestone, type, params };
}

/**
 * 達成・進行中の判定で数える練習・大会記録の範囲。作る前の記録を数えると、既に出している
 * タイムの目標が作った瞬間に達成になる。次の両方を満たす行だけを数える。
 * - createdAfter: マイルストーンを作った後に登録した行 (同じ日の、作る前に入れた記録も数えない)
 * - earliestDate: 練習日 (practices.date)・大会日 (competitions.date) が作成日 (日本時間) 以降。
 *   作る前の泳ぎを後から登録した行 (前日の大会結果を翌日に入れる等) を数えないための下限。
 *   判定は端末でもサーバー (Cloudflare Workers は UTC) でも走るので、実行環境のタイムゾーンに
 *   よらず日本時間の暦日で出す。日本より西の利用者は作った日の練習を数えないことがあり、
 *   東の利用者は作る前日の記録を作った後に登録すると数えることがある
 * 大会記録は大会の開始日で比べるので、作る前に始まった複数日の大会のレースは数えない。
 * 大会に紐づかない記録 (一括登録したベスト等) は日付が無いので数えない。
 * created_at が読めないときは今 (作る前の記録を数えない側に倒す)
 * 達成の確認ダイアログを「キャンセル」した (candidate_dismissed_at) 後は、それより後に
 * 登録した行だけを数える (同じ記録でもう一度ダイアログを出さない)。練習日・大会日の下限は
 * 作成日のまま。
 */
function milestoneCountingRange(
  milestone: Pick<Milestone, "created_at" | "candidate_dismissed_at">,
): {
  createdAfter: string;
  earliestDate: string;
} {
  const created = milestone.created_at ? parseISO(milestone.created_at) : new Date(NaN);
  const base = isValid(created) ? created : new Date();
  const dismissed = milestone.candidate_dismissed_at
    ? parseISO(milestone.candidate_dismissed_at)
    : new Date(NaN);
  const createdAfter = isValid(dismissed) && dismissed > base ? dismissed : base;
  return {
    createdAfter: createdAfter.toISOString(),
    earliestDate: new Date(base.getTime() + JST_OFFSET_MS).toISOString().slice(0, 10),
  };
}

export class GoalAPI {
  constructor(private supabase: SupabaseClient) {}

  // =========================================================================
  // 大会目標の操作
  // =========================================================================

  /**
   * 大会目標作成
   * 既存の大会IDまたは新規大会作成に対応
   */
  async createGoal(input: CreateGoalInput): Promise<Goal> {
    const {
      data: { user },
      error: authError,
    } = await this.supabase.auth.getUser();
    if (!user) throw authRequiredError(authError);

    let competitionId = input.competitionId;
    // この呼び出しで新規作成した大会 (目標の保存に失敗したときに消す)
    let createdCompetitionId: string | null = null;

    // 大会が未作成の場合は新規作成
    if (!competitionId && input.competitionData) {
      const competitionInsert: CompetitionInsert = {
        user_id: user.id,
        title: input.competitionData.title,
        date: input.competitionData.date,
        end_date: input.competitionData.endDate ?? null,
        place: input.competitionData.place,
        pool_type: input.competitionData.poolType,
        entry_status: "before",
        note: null,
      };

      const { data: competition, error: compError } = input.newCompetitionId
        ? await this.supabase
            .from("competitions")
            .upsert({ ...competitionInsert, id: input.newCompetitionId }, { onConflict: "id" })
            .select()
            .single()
        : await this.supabase.from("competitions").insert(competitionInsert).select().single();

      if (compError) throw compError;
      competitionId = competition.id;
      createdCompetitionId = competition.id;
    }

    if (!competitionId) {
      throw new Error("大会IDまたは大会情報が必要です");
    }

    const goalInsert: GoalInsert = {
      user_id: user.id,
      competition_id: competitionId,
      style_id: input.styleId,
      target_time: input.targetTime,
      status: "active",
    };

    const { data, error } = input.goalId
      ? await this.supabase
          .from("goals")
          .upsert({ ...goalInsert, id: input.goalId }, { onConflict: "id" })
          .select()
          .single()
      : await this.supabase.from("goals").insert(goalInsert).select().single();

    if (error) {
      // 目標の保存に失敗したら、この呼び出しで作った大会を消して孤児を残さない
      // (削除自体が通信で失敗しても、元のエラーを優先して投げる)
      if (createdCompetitionId) {
        try {
          await this.supabase.from("competitions").delete().eq("id", createdCompetitionId);
        } catch (rollbackError) {
          console.error("目標作成失敗時の大会ロールバックに失敗:", rollbackError);
        }
      }
      throw error;
    }
    return data;
  }

  /**
   * 大会目標一覧取得
   */
  async getGoals(filters?: {
    status?: "active" | "achieved" | "cancelled";
    competitionId?: string;
  }): Promise<Goal[]> {
    const {
      data: { user },
      error: authError,
    } = await this.supabase.auth.getUser();
    if (!user) throw authRequiredError(authError);

    let query = this.supabase
      .from("goals")
      .select(
        `
        *,
        competition:competitions(*),
        style:styles(*)
      `,
      )
      .eq("user_id", user.id)
      .order("created_at", { ascending: false });

    if (filters?.status) {
      query = query.eq("status", filters.status);
    }
    if (filters?.competitionId) {
      query = query.eq("competition_id", filters.competitionId);
    }

    const { data, error } = await query;

    if (error) throw error;

    // レスポンスの型変換（Supabaseの配列/単一オブジェクトの不整合に対応）
    if (!data) return [];

    return (data as GoalQueryResult[]).map((item) => {
      // Goal型の基本フィールドのみを返す（competitionとstyleは別途取得）
      const { competition: _comp, style: _style, ...goalData } = item;
      return goalData as Goal;
    });
  }

  /**
   * 目標の対象大会として選択可能な大会一覧を取得する。
   * 個人大会 + 所属チームの大会 (RLS の competitions SELECT ポリシー
   * (20260705000000: 本人 or チームメンバー or チーム管理者) にすべて委ねる)。
   * `RecordAPI.getCompetitions()` は個人大会限定 (既存テスト・利用箇所が前提にしているため
   * 変更しない) なのでチーム大会が必要な目標フォームは本メソッドを使う。
   */
  async getSelectableCompetitions(startDate?: string, endDate?: string): Promise<Competition[]> {
    const {
      data: { user },
      error: authError,
    } = await this.supabase.auth.getUser();
    if (!user) throw authRequiredError(authError);

    let query = this.supabase
      .from("competitions")
      .select("*")
      .order("date", { ascending: false });

    if (startDate) {
      query = query.gte("date", startDate);
    }
    if (endDate) {
      query = query.lte("date", endDate);
    }

    const { data, error } = await query;

    if (error) throw error;
    return data || [];
  }

  /**
   * 大会目標詳細取得（マイルストーン含む）
   */
  async getGoalWithMilestones(goalId: string): Promise<GoalWithMilestones | null> {
    const { data, error } = await this.supabase
      .from("goals")
      .select(
        `
        *,
        competition:competitions(*),
        style:styles(*),
        milestones(*)
      `,
      )
      .eq("id", goalId)
      .single();

    if (error) {
      if (error.code === "PGRST116") return null; // レコードが見つからない
      throw error;
    }

    // レスポンスの型変換（Supabaseの配列/単一オブジェクトの不整合に対応）
    const goal = data as GoalQueryResult;
    const competition = normalizeRelation(goal.competition);
    const style = normalizeRelation(goal.style);
    const milestones = normalizeRelationArray(goal.milestones);

    return {
      ...goal,
      competition,
      style,
      milestones,
    } as GoalWithMilestones;
  }

  /**
   * 大会目標更新
   */
  async updateGoal(goalId: string, updates: Omit<UpdateGoalInput, "id">): Promise<Goal> {
    const updateData: GoalUpdate = {};

    if (updates.competitionId !== undefined) {
      updateData.competition_id = updates.competitionId;
    }
    if (updates.styleId !== undefined) {
      updateData.style_id = updates.styleId;
    }
    if (updates.targetTime !== undefined) {
      updateData.target_time = updates.targetTime;
    }
    if (updates.status !== undefined) {
      updateData.status = updates.status;
      if (updates.status === "achieved") {
        updateData.achieved_at = new Date().toISOString();
      }
    }
    if (updates.reflectionNote !== undefined) {
      updateData.reflection_note = updates.reflectionNote;
    }

    const { data, error } = await this.supabase
      .from("goals")
      .update(updateData)
      .eq("id", goalId)
      .select()
      .single();

    if (error) throw error;
    return data;
  }

  /**
   * 大会目標削除
   */
  async deleteGoal(goalId: string): Promise<void> {
    // PostgRESTはRLSでDELETEが拒否された場合もerrorを返さず0行削除で正常終了する。
    // .select() で削除された行を返させ、件数で成否を判定する（practices.ts の deletePractice と同型）。
    const { data, error } = await this.supabase
      .from("goals")
      .delete()
      .eq("id", goalId)
      .select("id");

    if (error) throw error;
    if (!data || data.length === 0) {
      throw new Error("大会目標の削除に失敗しました");
    }
  }

  /**
   * 種目ごとのベストタイム取得
   * poolType (対象大会と同じ水路) で必ず絞り込む（長水路の目標に短水路の記録が
   * 混入するのを防ぐ）。水路が分からない場合はこの関数を呼び出さないこと
   * (呼び出し元で null (取得不能) を返す。絞り込み無しのフォールバックは禁止)。
   *
   * ⚠️ この条件は SQL 関数 `get_team_member_goals` (最新定義:
   * supabase/migrations/ の get_team_member_goals の最新版) の `current_best_time`
   * と同一定義 (水路一致・リレー引き継ぎ除外・time > 0 の MIN)。
   * チーム管理者の閲覧画面の Best 差はそちらを使う。片方だけ変えると同じ目標で
   * 本人画面と管理者画面のベストが静かに乖離する。必ず両方を同時に直すこと。
   * @private
   */
  private async getBestTimeForStyle(
    userId: string,
    styleId: number,
    poolType: number,
  ): Promise<number | null> {
    const { data, error } = await this.supabase
      .from("records")
      .select("time")
      .eq("user_id", userId)
      .eq("style_id", styleId)
      .eq("pool_type", poolType)
      // リレーの引き継ぎ (is_relaying=true) は個人の自己ベストの集計から除く
      // (RecordAPI の「ベストタイム取得」等アプリ全体の扱いに揃える)。
      .eq("is_relaying", false)
      // 0秒の行が有効な記録を隠して「記録なし」にならないよう time > 0 に絞る
      .gt("time", 0)
      .order("time", { ascending: true })
      .limit(1)
      .single();

    if (error) {
      if (error.code === "PGRST116") return null; // レコードが見つからない
      throw error;
    }

    return data?.time || null;
  }

  /**
   * 目標の「現在のタイム」= 対象大会と同じ水路・同じ種目の自己ベスト。
   * 一覧・詳細の「現在のベスト」に使う値 (getBestTimeForStyle)。
   * 記録が無い場合と、大会情報が取得できず水路が分からない場合は null
   * (水路で絞らない取得はしない。後者は呼び出し側が goal.competition === null で区別する)。
   */
  async getGoalCurrentBestTime(goalId: string): Promise<number | null> {
    const {
      data: { user },
      error: authError,
    } = await this.supabase.auth.getUser();
    if (!user) throw authRequiredError(authError);

    const { data: goal, error: goalError } = await this.supabase
      .from("goals")
      .select("style_id, competition:competitions(pool_type)")
      .eq("id", goalId)
      .single();

    if (goalError) throw goalError;

    const competition = normalizeRelation(
      goal.competition as { pool_type: number } | { pool_type: number }[] | null | undefined,
    );
    if (competition?.pool_type === undefined) return null;

    return this.getBestTimeForStyle(user.id, goal.style_id, competition.pool_type);
  }

  // =========================================================================
  // マイルストーンの操作
  // =========================================================================

  /**
   * マイルストーン作成
   */
  async createMilestone(input: CreateMilestoneInput): Promise<Milestone> {
    // 旧タイム目標 (time) は練習タイム目標の 1本×1セット (reps_time) として保存する
    const normalized = normalizeMilestoneTypeParams(input.type, input.params);
    const milestoneInsert: MilestoneInsert = {
      goal_id: input.goalId,
      title: input.title,
      type: normalized.type,
      params: normalized.params,
      deadline: input.deadline || null,
      status: "not_started",
    };

    const { data, error } = await this.supabase
      .from("milestones")
      .insert(milestoneInsert)
      .select()
      .single();

    if (error) throw error;
    return data;
  }

  /**
   * マイルストーン一覧取得
   */
  async getMilestones(
    goalId: string,
    filters?: {
      status?: MilestoneStatus | MilestoneStatus[];
      deadlineAfter?: string; // この日付以降のdeadlineのみ（期限切れ除外）。deadlineがnullの場合は常に含める
    },
  ): Promise<Milestone[]> {
    let query = this.supabase
      .from("milestones")
      .select("*")
      .eq("goal_id", goalId)
      .order("created_at", { ascending: false });

    if (filters?.status) {
      if (Array.isArray(filters.status)) {
        // 複数ステータス対応
        query = query.in("status", filters.status);
      } else {
        // 単一ステータス（後方互換性のため）
        query = query.eq("status", filters.status);
      }
    }

    if (filters?.deadlineAfter) {
      // deadline >= deadlineAfter または deadline IS NULL
      // Supabaseでは .or() を使用
      query = query.or(`deadline.gte.${filters.deadlineAfter},deadline.is.null`);
    }

    const { data, error } = await query;

    if (error) throw error;
    return data || [];
  }

  /**
   * マイルストーン更新
   */
  async updateMilestone(
    milestoneId: string,
    updates: Omit<UpdateMilestoneInput, "id">,
  ): Promise<Milestone> {
    const updateData: MilestoneUpdate = {};

    // 旧タイム目標 (time) は練習タイム目標の 1本×1セット (reps_time) として保存する
    if (updates.params !== undefined && isMilestoneTimeParams(updates.params)) {
      const normalized = normalizeMilestoneTypeParams("time", updates.params);
      updateData.type = normalized.type;
      updateData.params = normalized.params;
    } else {
      if (updates.type !== undefined) {
        updateData.type = updates.type === "time" ? "reps_time" : updates.type;
      }
      if (updates.params !== undefined) {
        updateData.params = updates.params;
      }
    }
    if (updates.title !== undefined) {
      updateData.title = updates.title;
    }
    if (updates.deadline !== undefined) {
      updateData.deadline = updates.deadline;
    }
    if (updates.reflectionNote !== undefined) {
      updateData.reflection_note = updates.reflectionNote;
      // 内省メモを保存する際は、reflection_doneもtrueにする
      if (updates.reflectionNote !== null) {
        updateData.reflection_done = true;
      }
    }

    const { data, error } = await this.supabase
      .from("milestones")
      .update(updateData)
      .eq("id", milestoneId)
      .select()
      .single();

    if (error) throw error;
    return data;
  }

  /**
   * マイルストーン削除
   */
  async deleteMilestone(milestoneId: string): Promise<void> {
    // PostgRESTはRLSでDELETEが拒否された場合もerrorを返さず0行削除で正常終了する。
    // .select() で削除された行を返させ、件数で成否を判定する（practices.ts の deletePractice と同型）。
    const { data, error } = await this.supabase
      .from("milestones")
      .delete()
      .eq("id", milestoneId)
      .select("id");

    if (error) throw error;
    if (!data || data.length === 0) {
      throw new Error("マイルストーンの削除に失敗しました");
    }
  }

  /**
   * 期限切れ目標取得（ログイン時）
   * 大会日付が過去で、statusがactiveのもの
   */
  async getExpiredGoals(): Promise<GoalWithMilestones[]> {
    const {
      data: { user },
      error: authError,
    } = await this.supabase.auth.getUser();
    if (!user) throw authRequiredError(authError);

    const todayDate = startOfDay(new Date());
    const todayStr = format(todayDate, "yyyy-MM-dd");

    // activeな目標を取得し、サーバー側で大会日付が今日より前のものをフィルタ
    const { data, error } = await this.supabase
      .from("goals")
      .select(
        `
        *,
        competition:competitions!inner(*),
        style:styles(*),
        milestones(*)
      `,
      )
      .eq("user_id", user.id)
      .eq("status", "active")
      .lt("competition.date", todayStr);

    if (error) throw error;

    // クライアント側でデータ整形と追加の日付バリデーション
    const expiredGoals = ((data || []) as GoalQueryResult[])
      .map((item) => {
        return {
          ...item,
          competition: normalizeRelation(item.competition),
          style: normalizeRelation(item.style),
          milestones: normalizeRelationArray(item.milestones),
        } as GoalWithMilestones;
      })
      .filter((goal: GoalWithMilestones) => {
        // 大会日付のバリデーション
        if (!goal.competition?.date) return false;
        const competitionDate = parseISO(goal.competition.date);
        if (!isValid(competitionDate)) return false;
        // 日付のみで比較（タイムゾーン問題を回避）
        return startOfDay(competitionDate) < todayDate;
      })
      .sort((a: GoalWithMilestones, b: GoalWithMilestones) => {
        // 大会日付の降順でソート
        const dateA = a.competition?.date ? parseISO(a.competition.date) : new Date(0);
        const dateB = b.competition?.date ? parseISO(b.competition.date) : new Date(0);
        return dateB.getTime() - dateA.getTime();
      });

    return expiredGoals;
  }

  /**
   * 期限切れマイルストーン取得（ログイン時）
   */
  async getExpiredMilestones(): Promise<Milestone[]> {
    const {
      data: { user },
      error: authError,
    } = await this.supabase.auth.getUser();
    if (!user) throw authRequiredError(authError);

    const today = format(new Date(), "yyyy-MM-dd"); // ローカル日付のYYYY-MM-DD形式

    const { data, error } = await this.supabase
      .from("milestones")
      .select(
        `
        *,
        goals!inner(user_id)
      `,
      )
      .eq("goals.user_id", user.id)
      .eq("reflection_done", false)
      .not("deadline", "is", null)
      .lt("deadline", today)
      .neq("status", "achieved")
      // 達成の確認待ち (候補あり) は「未達成の振り返り」を出さない。先に確認ダイアログで答えてもらう
      .is("achievement_candidate", null)
      .order("deadline", { ascending: false });

    if (error) throw error;
    return data || [];
  }

  /**
   * マイルストーンステータス更新（内部使用）
   */
  async updateMilestoneStatus(
    milestoneId: string,
    status: MilestoneStatus,
    achievedAt?: string,
  ): Promise<Milestone> {
    const updateData: MilestoneUpdate = {
      status,
    };

    if (achievedAt) {
      updateData.achieved_at = achievedAt;
    }

    const { data, error } = await this.supabase
      .from("milestones")
      .update(updateData)
      .eq("id", milestoneId)
      .select()
      .single();

    if (error) throw error;
    return data;
  }

  /**
   * マイルストーンを手動で完了にする / 未完了に戻す。
   * 自動判定 (練習記録・大会記録) によらず、ユーザーの申告で達成扱いにするためのもの。
   * 手動完了は記録に紐付かないので milestone_achievements には書かない
   * (milestone_achievements は根拠の練習ログ・記録を持つ行。両方 NULL になるのは根拠が削除されたときだけ)。
   *
   * 未完了に戻すときは、期限を過ぎていれば expired、そうでなければ not_started にする。
   * 戻した時点を candidate_dismissed_at に残し、それまでに登録済みの記録では再び
   * 達成 (web) / 達成候補 (mobile) にしない。どちらの場合も達成候補は消す。
   */
  async setMilestoneCompletion(
    milestone: Pick<Milestone, "id" | "deadline">,
    completed: boolean,
  ): Promise<Milestone> {
    const now = new Date();
    let updateData: MilestoneUpdate;
    if (completed) {
      updateData = {
        status: "achieved",
        achieved_at: now.toISOString(),
        achievement_candidate: null,
      };
    } else {
      const today = format(now, "yyyy-MM-dd");
      const deadline = milestone.deadline ? milestone.deadline.slice(0, 10) : null;
      updateData = {
        status: deadline !== null && deadline < today ? "expired" : "not_started",
        achieved_at: null,
        achievement_candidate: null,
        candidate_dismissed_at: now.toISOString(),
      };
    }

    const { data, error } = await this.supabase
      .from("milestones")
      .update(updateData)
      .eq("id", milestone.id)
      .select()
      .single();

    if (error) throw error;
    return data;
  }

  /**
   * 達成の確認待ち (achievement_candidate あり・未達成) のマイルストーンを古い順に取得 (mobile の確認ダイアログ用)
   */
  async getPendingAchievementMilestones(): Promise<Milestone[]> {
    const {
      data: { user },
      error: authError,
    } = await this.supabase.auth.getUser();
    if (!user) throw authRequiredError(authError);

    const { data, error } = await this.supabase
      .from("milestones")
      .select(
        `
        *,
        goals!inner(user_id)
      `,
      )
      .eq("goals.user_id", user.id)
      .not("achievement_candidate", "is", null)
      .neq("status", "achieved")
      .order("updated_at", { ascending: true });

    if (error) throw error;
    return (data || []).map(({ goals: _goals, ...milestone }) => milestone as Milestone);
  }

  /**
   * 確認ダイアログで「達成！」: 達成にし、候補の根拠を milestone_achievements に残す。
   * 根拠の保存に失敗しても達成は取り消さない (自動達成と同じ扱い)
   */
  async confirmMilestoneAchievement(
    milestone: Pick<Milestone, "id" | "achievement_candidate">,
  ): Promise<Milestone> {
    const candidate = milestone.achievement_candidate ?? null;
    const { data, error } = await this.supabase
      .from("milestones")
      .update({
        status: "achieved",
        achieved_at: new Date().toISOString(),
        achievement_candidate: null,
      } satisfies MilestoneUpdate)
      .eq("id", milestone.id)
      .select()
      .single();

    if (error) throw error;

    if (candidate && (candidate.practice_log_id || candidate.record_id)) {
      await this.saveAchievementRecord(milestone.id, {
        practiceLogId: candidate.practice_log_id ?? undefined,
        recordId: candidate.record_id ?? undefined,
        achievedValue: candidate.achieved_value,
      });
    }
    return data;
  }

  /**
   * 確認ダイアログで「キャンセル」: 候補を消し、今より前に登録した記録では再び候補にしない
   */
  async dismissMilestoneCandidate(milestone: Pick<Milestone, "id">): Promise<Milestone> {
    const { data, error } = await this.supabase
      .from("milestones")
      .update({
        achievement_candidate: null,
        candidate_dismissed_at: new Date().toISOString(),
      } satisfies MilestoneUpdate)
      .eq("id", milestone.id)
      .select()
      .single();

    if (error) throw error;
    return data;
  }

  // =========================================================================
  // 達成判定ロジック
  // =========================================================================

  /**
   * マイルストーン達成判定（自動実行）
   *
   * @param milestone 判定対象のマイルストーンの行。呼び出し元 (updateAllMilestoneStatuses)
   *   が既に取得済みの行をそのまま渡す (再取得しない)
   */
  async checkMilestoneAchievement(rawMilestone: Milestone): Promise<{
    achieved: boolean;
    achievementData?: {
      practiceLogId?: string;
      recordId?: string;
      achievedValue: { [key: string]: unknown };
    };
  }> {
    const {
      data: { user },
      error: authError,
    } = await this.supabase.auth.getUser();
    if (!user) throw authRequiredError(authError);

    let achieved = false;
    let achievementData:
      | {
          practiceLogId?: string;
          recordId?: string;
          achievedValue: { [key: string]: unknown };
        }
      | undefined;

    // 旧 time 型は reps_time (1本×1セット) にそろえ、1本×1セットは練習タイム1本 + 大会記録で判定する
    const normalized = normalizeMilestone(rawMilestone);
    const milestone = isSingleRepsTimeParams(normalized.params)
      ? asSingleTimeMilestone(normalized, normalized.params)
      : normalized;

    if (milestone.type === "time") {
      const result = await this.checkTimeAchievement(milestone, user.id);
      achieved = result.achieved;
      achievementData = result.achievementData;
    } else if (milestone.type === "reps_time") {
      const result = await this.checkRepsTimeAchievement(milestone, user.id);
      achieved = result.achieved;
      achievementData = result.achievementData;
    } else if (milestone.type === "set") {
      const result = await this.checkSetAchievement(milestone, user.id);
      achieved = result.achieved;
      achievementData = result.achievementData;
    }

    return { achieved, achievementData };
  }

  /**
   * time型の達成判定
   * @private
   */
  private async checkTimeAchievement(
    milestone: Milestone,
    userId: string,
  ): Promise<{
    achieved: boolean;
    achievementData?: {
      practiceLogId?: string;
      recordId?: string;
      achievedValue: { [key: string]: unknown };
    };
  }> {
    const params = milestone.params as MilestoneTimeParams;
    const range = milestoneCountingRange(milestone);

    // milestones.params は JSONB でサーバー側の enum バリデーションが無く、
    // 認証済みユーザーが自分の milestone に任意の params.style ("%" 等) を
    // 書き込める。ilike に渡す前に canonical 化してワイルドカードを含む値を弾く
    // (canonical 外なら practice_logs/styles マスターに一致する行は存在しえない
    // ので、クエリを送らず未達成として扱う)。practice_logs 側・records 側の
    // 両方でこの1回の判定を使い回す。
    const styleCode = toStyleCode(params.style);
    if (!styleCode) {
      return { achieved: false };
    }

    // 練習記録から検索。practice_logs.style は CHECK 制約の無い自由記述列で
    // canonical (タイトルケース) 書き込みを規約とするが、大文字小文字の揺れを
    // 吸収するため ilike で照合する (styles.style と同型のパターン)。
    // swim_category は practice_logs.swim_category が Postgres の ENUM 型
    // ("Swim"/"Pull"/"Kick" の3値のみ) なので style と違って表記揺れが
    // DB に入り得ず、.eq の完全一致で絞ってよい (reps_time/set 型の判定と同じ絞り方)。
    // これが無いとキックの練習タイムでもスイムの目標が達成扱いになってしまう。
    const { data: practiceLogs, error: practiceError } = await this.supabase
      .from("practice_logs")
      .select(
        `
        id,
        practice_times(time),
        practices!inner(date)
      `,
      )
      .eq("user_id", userId)
      .eq("distance", params.distance)
      .ilike("style", styleCode)
      .eq("swim_category", params.swim_category)
      .gte("practices.date", range.earliestDate)
      .gte("created_at", range.createdAfter)
      .order("created_at", { ascending: false });

    if (!practiceError && practiceLogs) {
      for (const log of practiceLogs) {
        const times = Array.isArray(log.practice_times)
          ? log.practice_times
          : log.practice_times
            ? [log.practice_times]
            : [];
        for (const time of times) {
          // 0秒の行 (未入力の本) で達成にしない
          if (time.time > 0 && time.time <= params.target_time) {
            return {
              achieved: true,
              achievementData: {
                practiceLogId: log.id,
                achievedValue: {
                  time: time.time,
                  target_time: params.target_time,
                },
              },
            };
          }
        }
      }
    }

    // 大会記録から検索。
    const { data: records, error: recordError } = await this.supabase
      .from("records")
      .select(
        `
        id,
        time,
        style_id,
        styles!inner(distance, style),
        competitions!inner(date)
      `,
      )
      .eq("user_id", userId)
      .gte("competitions.date", range.earliestDate)
      .gte("created_at", range.createdAfter)
      .eq("styles.distance", params.distance)
      // styles.style の照合はケース非依存にする (移行期の暫定措置。恒久固定ではない)。
      // コードと migration (styles.style をタイトルケースへ移行, Issue #13) を
      // 別々にデプロイする場合は「コードを100%ロールアウトしてから migration を
      // 適用する」順序を守ること。ilike が救えるのは「コード先行」方向のみ
      // (新コードの ilike が旧DBの小文字行にもマッチする) で、逆の
      // 「migration 先行」方向は救えない: DB が先にタイトルケースへ移行された状態で
      // 旧コード (このコミット以前の .eq(..., toLowerCase())) がまだ稼働していると、
      // 旧コードは小文字で問い合わせるため新データ (タイトルケース) と一致せず
      // 0件・エラーなしで静かに壊れる。ilike はワイルドカードを含まない値に対しては
      // 大文字小文字を無視した完全一致として働く (embedded resource
      // styles!inner(...) に対しても動作することを local Supabase で実証済み)。
      // 旧コード (この .toLowerCase() を使わない版) が本番から完全に消えたことを
      // 確認できたら、.eq に戻してインデックス効率を回復する選択肢がある。
      // styleCode は toStyleCode で検証済みの canonical 値のみ (ワイルドカード不可)。
      .ilike("styles.style", styleCode)
      // リレーの引き継ぎ (is_relaying=true) は達成に数えない (getBestTimeForStyle と
      // 同じ扱いに揃える)。
      .eq("is_relaying", false)
      .gt("time", 0)
      .lte("time", params.target_time)
      .order("created_at", { ascending: false })
      .limit(1);

    if (!recordError && records && records.length > 0) {
      const record = records[0];
      if (record) {
        return {
          achieved: true,
          achievementData: {
            recordId: record.id,
            achievedValue: {
              time: record.time,
              target_time: params.target_time,
            },
          },
        };
      }
    }

    return { achieved: false };
  }

  /**
   * reps_time型の達成判定
   * @private
   */
  private async checkRepsTimeAchievement(
    milestone: Milestone,
    userId: string,
  ): Promise<{
    achieved: boolean;
    achievementData?: {
      practiceLogId?: string;
      recordId?: string;
      achievedValue: { [key: string]: unknown };
    };
  }> {
    const params = milestone.params as MilestoneRepsTimeParams;
    const range = milestoneCountingRange(milestone);

    // canonical 外なら practice_logs マスターに一致する行は存在しえないので、
    // クエリを送らず未達成として扱う (checkTimeAchievement と同型)。
    const styleCode = toStyleCode(params.style);
    if (!styleCode) {
      return { achieved: false };
    }

    // 目標のセット数。1 以上の整数でない params (JSONB で検証が無い) は、比べられないので達成にしない
    // (checkSetAchievement のサークルと同じ扱い)
    if (!(Number.isInteger(params.sets) && params.sets >= 1)) {
      return { achieved: false };
    }
    const requiredSets = params.sets;
    // タイムは numeric(10,2)。浮動小数の和で「ちょうど目標」が目標超えにならないよう、1/100 秒の整数で比べる
    const toHundredths = (seconds: number) => Math.round(seconds * 100);
    const targetHundredths = toHundredths(params.target_average_time);

    // 条件に一致するpractice_logsを取得
    const { data: logs, error: logError } = await this.supabase
      .from("practice_logs")
      .select(
        `
        id,
        rep_count,
        set_count,
        practice_times(time, set_number, rep_number),
        practices!inner(date)
      `,
      )
      .eq("user_id", userId)
      .eq("distance", params.distance)
      .ilike("style", styleCode)
      .eq("swim_category", params.swim_category)
      .gte("rep_count", params.reps)
      .gte("set_count", requiredSets)
      .gte("practices.date", range.earliestDate)
      .gte("created_at", range.createdAfter)
      .order("created_at", { ascending: false });

    if (logError || !logs) {
      return { achieved: false };
    }

    // 達成の条件 (2026-12-14 にユーザーが決めた仕様):
    //  - 目標の本数以上のタイムが入ったセット (=泳ぎ切ったセット) が、目標のセット数以上ある
    //  - 泳ぎ切ったセットの平均 (本番号の小さい順に目標の本数分) が、すべて目標以下
    // タイムが本数に足りないセットは、泳ぎ切っていないものとして数えない。
    for (const log of logs) {
      // 0秒の行 (未入力の本) は平均に入れない (入れると平均が下がって達成になる)。
      // 本数・セット数を減らしたあとに残った範囲外のタイムも数えない
      const times = (
        Array.isArray(log.practice_times)
          ? log.practice_times
          : log.practice_times
            ? [log.practice_times]
            : []
      ).filter(
        (t) =>
          t.time > 0 &&
          t.set_number >= 1 &&
          t.set_number <= log.set_count &&
          t.rep_number >= 1 &&
          t.rep_number <= log.rep_count,
      );

      // set_numberごとにグループ化
      const setGroups = new Map<number, typeof times>();
      for (const time of times) {
        const group = setGroups.get(time.set_number);
        if (group) {
          group.push(time);
        } else {
          setGroups.set(time.set_number, [time]);
        }
      }

      const completedSets = [...setGroups.entries()]
        .filter(([, setTimes]) => setTimes.length >= params.reps)
        .sort(([a], [b]) => a - b)
        .map(([setNum, setTimes]) => {
          const firstNTimes = [...setTimes]
            .sort((a, b) => a.rep_number - b.rep_number)
            .slice(0, params.reps)
            .map((t) => t.time);
          const sumHundredths = firstNTimes.reduce((sum, t) => sum + toHundredths(t), 0);
          return { setNum, times: firstNTimes, sumHundredths, average: sumHundredths / 100 / params.reps };
        });

      if (completedSets.length < requiredSets) continue;
      // 平均 <= 目標 を、合計 <= 目標 × 本数 (どちらも 1/100 秒の整数) で比べる
      if (!completedSets.every((s) => s.sumHundredths <= targetHundredths * params.reps)) continue;

      const allTimes = completedSets.flatMap((s) => s.times);
      const allSumHundredths = completedSets.reduce((sum, s) => sum + s.sumHundredths, 0);
      return {
        achieved: true,
        achievementData: {
          practiceLogId: log.id,
          achievedValue: {
            // 確認ダイアログの「平均: x」に出す値。泳ぎ切ったセット全体の平均
            average_time: allSumHundredths / 100 / allTimes.length,
            target_average_time: params.target_average_time,
            set_averages: completedSets.map((s) => ({ set_number: s.setNum, average_time: s.average })),
            times: allTimes,
          },
        },
      };
    }

    return { achieved: false };
  }

  /**
   * set型の達成判定
   * @private
   */
  private async checkSetAchievement(
    milestone: Milestone,
    userId: string,
  ): Promise<{
    achieved: boolean;
    achievementData?: {
      practiceLogId?: string;
      recordId?: string;
      achievedValue: { [key: string]: unknown };
    };
  }> {
    const params = milestone.params as MilestoneSetParams;
    const range = milestoneCountingRange(milestone);

    // canonical 外なら practice_logs マスターに一致する行は存在しえないので、
    // クエリを送らず未達成として扱う (checkTimeAchievement と同型)。
    const styleCode = toStyleCode(params.style);
    if (!styleCode) {
      return { achieved: false };
    }

    // サークル (秒) が目標と同じか短いログだけを数える (2026-12-14 にユーザーが決めた仕様)。
    // サークル未入力 (NULL) のログは「回れた」と言えないので数えない (lte は NULL に一致しない)。
    // practice_logs.circle には CHECK 制約が無いので、0 以下の行も未入力として除く。
    // 目標側のサークルが正でない params (JSONB で検証が無い) は、比べられないので達成にしない
    if (!(typeof params.circle === "number" && params.circle > 0)) {
      return { achieved: false };
    }

    // 条件に一致するpractice_logsを取得
    const { data: logs, error: logError } = await this.supabase
      .from("practice_logs")
      .select("id, circle, practices!inner(date)")
      .eq("user_id", userId)
      .eq("distance", params.distance)
      .ilike("style", styleCode)
      .eq("swim_category", params.swim_category)
      .eq("rep_count", params.reps)
      .gte("set_count", params.sets)
      .gt("circle", 0)
      .lte("circle", params.circle)
      .gte("practices.date", range.earliestDate)
      .gte("created_at", range.createdAfter)
      .order("created_at", { ascending: false })
      .limit(1);

    const firstLog = logs?.[0];
    if (logError || !logs || logs.length === 0 || !firstLog) {
      return { achieved: false };
    }

    // 条件を満たすログが1件以上あればOK
    return {
      achieved: true,
      achievementData: {
        practiceLogId: firstLog.id,
        achievedValue: {
          distance: params.distance,
          reps: params.reps,
          sets: params.sets,
          circle: params.circle,
          log_circle: firstLog.circle,
        },
      },
    };
  }

  // =========================================================================
  // レコード存在確認ロジック（ステータス遷移用）
  // =========================================================================

  /**
   * マイルストーンに関連するレコードが存在するか確認
   * @private
   */
  private async hasRecordsForMilestone(
    userId: string,
    rawMilestone: Milestone,
  ): Promise<boolean> {
    const normalized = normalizeMilestone(rawMilestone);
    const milestone = isSingleRepsTimeParams(normalized.params)
      ? asSingleTimeMilestone(normalized, normalized.params)
      : normalized;
    if (milestone.type === "time") {
      return await this.hasTimeRecords(userId, milestone);
    } else if (milestone.type === "reps_time") {
      return await this.hasRepsTimeRecords(userId, milestone);
    } else if (milestone.type === "set") {
      return await this.hasSetRecords(userId, milestone);
    }
    return false;
  }

  /**
   * time型のレコード存在確認
   * @private
   */
  private async hasTimeRecords(userId: string, milestone: Milestone): Promise<boolean> {
    const params = milestone.params as MilestoneTimeParams;
    // 判定 (checkTimeAchievement) と同じく、マイルストーンを作った後に登録した記録だけを見る
    const range = milestoneCountingRange(milestone);

    // ilike に渡す前に canonical 化する理由は checkTimeAchievement 内の
    // 同型クエリのコメント参照 (ワイルドカード注入対策。canonical 外なら
    // practice_logs/styles マスターに一致する行は存在しえないのでクエリを
    // 送らず false とする)。practice_logs 側・records 側の両方で使い回す。
    const styleCode = toStyleCode(params.style);
    if (!styleCode) {
      return false;
    }

    // 練習記録を確認（practice_timesが存在するか）
    const { data: practiceLogs, error: practiceError } = await this.supabase
      .from("practice_logs")
      .select(
        `
        id,
        practice_times(id),
        practices!inner(date)
      `,
      )
      .eq("user_id", userId)
      .eq("distance", params.distance)
      .ilike("style", styleCode)
      .gte("practices.date", range.earliestDate)
      .gte("created_at", range.createdAfter)
      // swim_category は checkTimeAchievement と同じ理由 (ENUM 型で表記揺れ無し) で
      // .eq の完全一致で絞る。判定 (checkTimeAchievement) と条件がずれると
      // 「記録はあるのに達成判定はされない」等の不整合が起きるため揃える。
      .eq("swim_category", params.swim_category)
      .limit(1);

    if (!practiceError && practiceLogs && practiceLogs.length > 0) {
      // practice_timesが存在するか確認
      for (const log of practiceLogs) {
        const times = Array.isArray(log.practice_times)
          ? log.practice_times
          : log.practice_times
            ? [log.practice_times]
            : [];
        if (times.length > 0) {
          return true;
        }
      }
    }

    // 大会記録を確認。
    const { data: records, error: recordError } = await this.supabase
      .from("records")
      .select(
        `
        id,
        styles!inner(distance, style),
        competitions!inner(date)
      `,
      )
      .eq("user_id", userId)
      .gte("competitions.date", range.earliestDate)
      .gte("created_at", range.createdAfter)
      .eq("styles.distance", params.distance)
      // ケース非依存にする理由・デプロイ順序の注意点は checkTimeAchievement 内の
      // 同型クエリのコメント参照 (移行期の暫定措置。恒久固定ではない)。
      .ilike("styles.style", styleCode)
      // 判定 (checkTimeAchievement) と条件をそろえる。引き継ぎの記録は
      // 「記録あり」判定にも数えない。
      .eq("is_relaying", false)
      .limit(1);

    if (!recordError && records && records.length > 0) {
      return true;
    }

    return false;
  }

  /**
   * reps_time型のレコード存在確認
   * @private
   */
  private async hasRepsTimeRecords(userId: string, milestone: Milestone): Promise<boolean> {
    const params = milestone.params as MilestoneRepsTimeParams;
    const range = milestoneCountingRange(milestone);

    // canonical 外なら practice_logs マスターに一致する行は存在しえないので、
    // クエリを送らず false とする (hasTimeRecords と同型)。
    const styleCode = toStyleCode(params.style);
    if (!styleCode) {
      return false;
    }

    // 条件に一致するpractice_logsを確認（practice_timesが存在するか）
    const { data: logs, error: logError } = await this.supabase
      .from("practice_logs")
      .select(
        `
        id,
        practice_times(id),
        practices!inner(date)
      `,
      )
      .eq("user_id", userId)
      .eq("distance", params.distance)
      .ilike("style", styleCode)
      .eq("swim_category", params.swim_category)
      .gte("rep_count", params.reps)
      .gte("practices.date", range.earliestDate)
      .gte("created_at", range.createdAfter)
      .limit(1);

    if (logError || !logs || logs.length === 0) {
      return false;
    }

    // practice_timesが存在するか確認
    for (const log of logs) {
      const times = Array.isArray(log.practice_times)
        ? log.practice_times
        : log.practice_times
          ? [log.practice_times]
          : [];
      if (times.length > 0) {
        return true;
      }
    }

    return false;
  }

  /**
   * set型のレコード存在確認
   * @private
   */
  private async hasSetRecords(userId: string, milestone: Milestone): Promise<boolean> {
    const params = milestone.params as MilestoneSetParams;
    const range = milestoneCountingRange(milestone);

    // canonical 外なら practice_logs マスターに一致する行は存在しえないので、
    // クエリを送らず false とする (hasTimeRecords と同型)。
    const styleCode = toStyleCode(params.style);
    if (!styleCode) {
      return false;
    }

    // 条件に一致するpractice_logsを確認
    const { data: logs, error: logError } = await this.supabase
      .from("practice_logs")
      .select("id, practices!inner(date)")
      .eq("user_id", userId)
      .eq("distance", params.distance)
      .ilike("style", styleCode)
      .eq("swim_category", params.swim_category)
      .eq("rep_count", params.reps)
      .gte("set_count", params.sets)
      .gte("practices.date", range.earliestDate)
      .gte("created_at", range.createdAfter)
      .limit(1);

    if (logError || !logs || logs.length === 0) {
      return false;
    }

    return true;
  }

  /**
   * ユーザーの全アクティブなマイルストーンのステータスを更新
   * 練習記録・大会記録作成/更新時に自動実行
   */
  async updateAllMilestoneStatuses(userId: string): Promise<void> {
    // ユーザーの全アクティブなマイルストーンを取得
    const { data: milestones, error: milestonesError } = await this.supabase
      .from("milestones")
      .select(
        `
        *,
        goals!inner(user_id)
      `,
      )
      .eq("goals.user_id", userId)
      .in("status", ["not_started", "in_progress"]);

    if (milestonesError || !milestones) {
      return;
    }

    const today = format(new Date(), "yyyy-MM-dd"); // ローカル日付のYYYY-MM-DD形式

    // マイルストーンごとの判定・更新は互いに独立しているため並列実行する
    // (1件の失敗が残り全件の判定を止めないようにする)。主キーで取得した
    // 行の配列なので同一マイルストーンが重複することはない。
    const results = await Promise.allSettled(
      milestones.map((milestone) => this.processMilestoneStatusUpdate(userId, milestone, today)),
    );
    results.forEach((result, index) => {
      if (result.status === "rejected" && process.env.NODE_ENV !== "production") {
        console.error(
          `マイルストーン ${milestones[index]?.id} のステータス更新中にエラー:`,
          result.reason,
        );
      }
    });
  }

  /**
   * 単一マイルストーンの達成判定・ステータス更新・期限切れチェック。
   * updateAllMilestoneStatuses から並列に呼ばれる (1件分の処理を独立させたもの)。
   * 自動達成モード (web) は達成にし、確認モード (mobile) は達成候補を置くだけにする。
   * @private
   */
  private async processMilestoneStatusUpdate(
    userId: string,
    milestone: Milestone,
    today: string,
  ): Promise<void> {
    // 自由記述 (other) は記録から判定できない。期限切れだけ見る
    const { achieved, achievementData } =
      milestone.type === "other"
        ? { achieved: false, achievementData: undefined }
        : await this.checkMilestoneAchievement(milestone);
    const hasCandidate = !!milestone.achievement_candidate;

    if (achieved && milestone.status !== "achieved") {
      if (milestoneAutoAchieve) {
        // 達成状態に更新 (mobile が置いた確認待ちの候補があれば一緒に消す)
        if (hasCandidate) {
          const { error } = await this.supabase
            .from("milestones")
            .update({
              status: "achieved",
              achieved_at: new Date().toISOString(),
              achievement_candidate: null,
            } satisfies MilestoneUpdate)
            .eq("id", milestone.id);
          if (error) throw error;
        } else {
          await this.updateMilestoneStatus(milestone.id, "achieved", new Date().toISOString());
        }
        // ローカル変数も更新（期限切れチェックで正しく判定するため）
        milestone.status = "achieved";
        if (achievementData) {
          await this.saveAchievementRecord(milestone.id, achievementData);
        }
      } else if (!hasCandidate) {
        // 確認モード: 達成にはせず候補を置く (確認ダイアログで「達成！」を押すまで未達成のまま)。
        // 既に候補があれば根拠を差し替えない (表示中のダイアログと食い違わないように)
        const updateData: MilestoneUpdate = {
          achievement_candidate: {
            practice_log_id: achievementData?.practiceLogId ?? null,
            record_id: achievementData?.recordId ?? null,
            achieved_value: achievementData?.achievedValue ?? {},
            detected_at: new Date().toISOString(),
          },
        };
        if (milestone.status === "not_started") updateData.status = "in_progress";
        const { error } = await this.supabase
          .from("milestones")
          .update(updateData)
          .eq("id", milestone.id);
        if (error) throw error;
        if (updateData.status) milestone.status = "in_progress";
        milestone.achievement_candidate = updateData.achievement_candidate;
      }
    } else if (!achieved) {
      // 根拠の記録が消された・条件が変わった等で満たさなくなった候補は取り下げる
      if (hasCandidate) {
        const { error } = await this.supabase
          .from("milestones")
          .update({ achievement_candidate: null } satisfies MilestoneUpdate)
          .eq("id", milestone.id);
        if (error) throw error;
        milestone.achievement_candidate = null;
      }
      if (milestone.status === "not_started" && milestone.type !== "other") {
        // 関連レコードが存在する場合のみ「進行中」に変更
        const hasRecords = await this.hasRecordsForMilestone(userId, milestone);
        if (hasRecords) {
          await this.updateMilestoneStatus(milestone.id, "in_progress");
          // ローカル変数も更新（期限切れチェックで正しく判定するため）
          milestone.status = "in_progress";
        }
      }
    }

    // 期限切れチェック。達成の確認待ち (候補あり) は記録上は達成しているので期限切れにしない
    if (milestone.deadline && !milestone.achievement_candidate) {
      // deadlineは既にYYYY-MM-DD形式の文字列として格納されているため、そのまま使用
      // ただし、Dateオブジェクトの場合はformatで変換
      const deadline =
        typeof milestone.deadline === "string"
          ? milestone.deadline
          : format(new Date(milestone.deadline), "yyyy-MM-dd");
      if (deadline < today && milestone.status !== "achieved") {
        await this.updateMilestoneStatus(milestone.id, "expired");
      }
    }
  }

  /**
   * 達成記録 (milestone_achievements) を1件保存する。並行実行による重複はスキップし、
   * 失敗してもログに残すだけで呼び出し元 (他のマイルストーンの処理・達成の確定) を止めない。
   * @private
   */
  private async saveAchievementRecord(
    milestoneId: string,
    achievementData: {
      practiceLogId?: string;
      recordId?: string;
      achievedValue: { [key: string]: unknown };
    },
  ): Promise<void> {
    try {
      // 重複チェック: 既に同じマイルストーン・同じレコードのachievementが存在するか確認
      let shouldInsert = true;

      if (achievementData.practiceLogId || achievementData.recordId) {
        const column = achievementData.practiceLogId ? "practice_log_id" : "record_id";
        const value = achievementData.practiceLogId ?? achievementData.recordId;
        const existingCheck = await this.supabase
          .from("milestone_achievements")
          .select("id")
          .eq("milestone_id", milestoneId)
          .eq(column, value)
          .maybeSingle();

        if (existingCheck.error && existingCheck.error.code !== "PGRST116") {
          // PGRST116は「not found」エラー（正常なケース）
          console.warn(
            `マイルストーン ${milestoneId} の達成記録重複チェック中にエラー:`,
            existingCheck.error,
          );
        } else if (existingCheck.data) {
          // 既に存在する場合はスキップ（並行実行時の重複防止）
          shouldInsert = false;
        }
      }

      // 達成記録を挿入（重複がない場合のみ）
      if (shouldInsert) {
        const { error: achievementError } = await this.supabase
          .from("milestone_achievements")
          .insert({
            milestone_id: milestoneId,
            practice_log_id: achievementData.practiceLogId || null,
            record_id: achievementData.recordId || null,
            achieved_value: achievementData.achievedValue,
          });

        if (achievementError) {
          // ユニーク制約エラー（重複）の場合は警告のみで続行
          const isDuplicateError =
            achievementError.code === "23505" || // PostgreSQL unique violation
            achievementError.message?.includes("duplicate") ||
            achievementError.message?.includes("unique");

          if (isDuplicateError) {
            console.warn(
              `マイルストーン ${milestoneId} の達成記録は既に存在します（並行実行による重複）:`,
              achievementError.message,
            );
          } else {
            console.error(`マイルストーン ${milestoneId} の達成記録の保存に失敗:`, achievementError);
          }
        }
      }
    } catch (error) {
      // 予期しないエラーもキャッチしてログに記録し、処理を続行
      console.error(`マイルストーン ${milestoneId} の達成記録保存中に予期しないエラー:`, error);
    }
  }
}
