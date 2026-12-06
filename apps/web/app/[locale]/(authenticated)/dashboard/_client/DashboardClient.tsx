"use client";

import React, { useState, useEffect, useLayoutEffect, useRef } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { useAuth } from "@/contexts";
import CalendarContainer, { type OpenDayRequest } from "../_components/CalendarContainer";
import NextCompetitionCard from "../_components/NextCompetitionCard";
import LastPracticeCard from "../_components/LastPracticeCard";
import DashboardCardCarousel from "../_components/DashboardCardCarousel";
import {
  useDashboardInitialCard,
  useLastPracticeQuery,
} from "@apps/shared/hooks/queries/dashboard";
import DashboardBestTimesCard from "../_components/DashboardBestTimesCard";
import RecordFeedbackArrivalPopup from "@/components/record-feedback/RecordFeedbackArrivalPopup";
import FocusPointsCard from "@/components/focus-points/FocusPointsCard";
import GoalCreateModal from "@/app/[locale]/(authenticated)/goals/_components/GoalCreateModal";
import ReflectionModal from "@/app/[locale]/(authenticated)/goals/_components/ReflectionModal";
import GoalReflectionModal from "@/app/[locale]/(authenticated)/goals/_components/GoalReflectionModal";
import { GoalAPI } from "@apps/shared/api/goals";
import { goalKeys } from "@apps/shared/hooks/queries/goals";
import { runMilestoneJudgment } from "@/utils/milestoneJudgment";
import type { Milestone, GoalWithMilestones } from "@apps/shared/types";
import {
  useCreatePracticeMutation,
  useUpdatePracticeMutation,
  useDeletePracticeMutation,
  useCreatePracticeLogMutation,
  useUpdatePracticeLogMutation,
  useDeletePracticeLogMutation,
} from "@apps/shared/hooks/queries/practices";
import {
  useCreateRecordMutation,
  useUpdateRecordMutation,
  useDeleteRecordMutation,
  useCreateCompetitionMutation,
  useUpdateCompetitionMutation,
  useDeleteCompetitionMutation,
  useCreateSplitTimesMutation,
  useReplaceSplitTimesMutation,
} from "@apps/shared/hooks/queries/records";
import { EntryAPI } from "@apps/shared/api";
import type { TeamMembership, Team, Style, PracticeTag } from "@apps/shared/types";
import { dashboardKeys, notificationKeys } from "@apps/shared/hooks/queries/keys";
import { usePracticeStore } from "@/stores/practice/practiceStore";
import { useCompetitionStore } from "@/stores/competition/competitionStore";
import { useUIStore } from "@/stores/ui/uiStore";
import { FormModals } from "./FormModals";
import { useDashboardHandlers } from "../_hooks/useDashboardHandlers";
import { useCalendarHandlers } from "../_hooks/useCalendarHandlers";
import { useDashboardRefreshOnSave } from "../_hooks/useDashboardRefreshOnSave";
import {
  expiredGoalCheckSessionKey,
  hasCheckedExpiredGoals,
  markExpiredGoalsChecked,
  unmarkExpiredGoalsChecked,
} from "../_hooks/expiredGoalCheckSession";

interface DashboardClientProps {
  /**
   * カレンダーの最初の表示月 ("yyyy-MM")。この月のカレンダーデータはサーバーが
   * React Query のキャッシュに prefetch し、HydrationBoundary で渡している
   */
  initialCalendarMonth?: string;
  /** サーバーの描画ごとの ID (カレンダーの取り直し判定に使う。CalendarProvider を参照) */
  serverRenderId?: string;
  // サーバー側で取得したデータ
  teams: Array<TeamMembership & { team?: Team }>;
  styles: Style[];
  tags: PracticeTag[];
}

/**
 * ダッシュボードのインタラクティブ部分を担当するClient Component
 */
export default function DashboardClient({
  initialCalendarMonth,
  serverRenderId,
  teams,
  styles,
  tags,
}: DashboardClientProps) {
  const { user, supabase } = useAuth();
  const queryClient = useQueryClient();
  const [expiredGoal, setExpiredGoal] = useState<GoalWithMilestones | null>(null);
  const [expiredMilestone, setExpiredMilestone] = useState<Milestone | null>(null);
  // 次の大会の「目標を設定」から開く目標作成。null は閉じている
  const [goalCreateTarget, setGoalCreateTarget] = useState<{
    competitionId?: string;
    styleId: number;
  } | null>(null);
  // 次の大会のカードから、その日の詳細をカレンダーに開かせる (seq を進めると同じ日でも開き直す)
  const [openDayRequest, setOpenDayRequest] = useState<OpenDayRequest | null>(null);
  /** 次の大会・前回の練習のカードから、その日の詳細を開く */
  const openDay = (date: string) =>
    setOpenDayRequest((prev) => ({ date, seq: (prev?.seq ?? 0) + 1 }));
  // 前回の練習 (次の大会と並べるカード)。無ければカードを出さない。
  // 並びは「次の大会 → 前回の練習」で固定し、今日・明日に練習があれば前回の練習を見せた状態で開く
  // (大会が今日・明日なら次の大会)。どちらを見せるか決まるまでは前回の練習を並べない
  const lastPracticeQuery = useLastPracticeQuery(supabase, user?.id);
  // 「チームの大会を見る」は承認済み・有効なチームがあるときだけ出す (参加申請中だけなら出さない。mobile と同じ)
  const hasApprovedTeam = teams.some((m) => m.status === "approved" && m.is_active);
  const lastPractice = lastPracticeQuery.data;
  const initialCard = useDashboardInitialCard(supabase, user?.id);
  const cardsReady =
    initialCard.ready && (lastPracticeQuery.data !== undefined || lastPracticeQuery.isError);

  // Zustandストア
  const { calendarRefreshKey, refreshCalendar, pendingNoticeAction, clearNoticeAction } =
    useUIStore();

  // 保存でカレンダーが取り直されたら、ダッシュボードの各ブロックとベストタイムも取り直す
  useDashboardRefreshOnSave(calendarRefreshKey, user?.id);

  const {
    editingData,
    openTabModal: openPracticeTabModal,
    closeTabModal: closePracticeTabModal,
    closeAll: closePracticeStoreAll,
    setSelectedDate,
    setEditingData,
    setAvailableTags,
    setLoading: setPracticeLoading,
    setEditingPracticeId,
  } = usePracticeStore();

  const {
    createdCompetitionId,
    editingData: competitionEditingData,
    openTabModal: openCompetitionTabModal,
    openEntryForm: openEntryLogForm,
    openRecordForm: openRecordLogForm,
    closeBasicForm: closeCompetitionBasicForm,
    closeEntryForm: closeEntryLogForm,
    closeRecordForm: closeRecordLogForm,
    closeTabModal: closeCompetitionTabModal,
    closeAll: closeCompetitionStoreAll,
    setCreatedEntries,
    setStyles: setCompetitionStyles,
    setLoading: setCompetitionLoading,
    setEditingData: setCompetitionEditingData,
    setEditingCompetitionId,
  } = useCompetitionStore();

  // サーバー側から取得したデータをストアに設定（初回のみ）
  const initializedRef = React.useRef(false);
  if (!initializedRef.current) {
    setAvailableTags(tags);
    setCompetitionStyles(styles);
    initializedRef.current = true;
  }

  // usePracticeStore/useCompetitionStore は Dashboard/practice/competition の3画面で共有される
  // module-level singleton。マウント時・アンマウント時にタブモーダル状態を必ず閉じておかないと、
  // 他画面(/practice, /competition)で開いたまま遷移してきた場合に isOpen=true が残り、
  // Dashboard に来た瞬間に意図せず TabModal が開いてしまう
  // (逆方向: Dashboard で編集中に他画面へ遷移した場合の状態リークも防ぐ)。
  // 描画前(useLayoutEffect)でリセットすることで、古い TabModal が一瞬でも表示されるのを防ぐ。
  useLayoutEffect(() => {
    closePracticeStoreAll();
    closeCompetitionStoreAll();
    return () => {
      closePracticeStoreAll();
      closeCompetitionStoreAll();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // 期限切れ目標・マイルストーンチェック（ログインしてから1回のみ）
  // 目標を優先してチェックし、目標がなければマイルストーンをチェック。
  // 判定済みフラグはページの外 (expiredGoalCheckSession) に持つので、ページを移って戻ってきても
  // 再確認せず、スキップした振り返りもまた出さない (mobile の useExpiredGoalCheck と同じ)。
  const userId = user?.id;
  const lastSignInAt = user?.last_sign_in_at;
  // 判定はログインごとに1回きりなので、supabase / queryClient は最新を ref で持つ
  // (参照が変わるたびに effect をやり直して確認し直さないため)
  const expiredCheckDepsRef = useRef({ supabase, queryClient });
  expiredCheckDepsRef.current = { supabase, queryClient };
  useEffect(() => {
    if (!userId) return;
    const sessionKey = expiredGoalCheckSessionKey(userId, lastSignInAt);
    if (hasCheckedExpiredGoals(sessionKey)) return;
    markExpiredGoalsChecked(sessionKey);
    let active = true;
    let completed = false;

    const checkExpired = async () => {
      try {
        const { supabase, queryClient } = expiredCheckDepsRef.current;
        const goalAPI = new GoalAPI(supabase);

        // 代理入力 (チーム管理者による練習・大会記録の代理保存) は保存時点では
        // 判定しない (遅延評価)。本人がこの画面を開いたこのセッションで判定を
        // 1回走らせてから期限切れをチェックすることで、代理保存分も反映され、
        // 既に達成済みのマイルストーンに「未達成」の振り返りが出ないようにする。
        await runMilestoneJudgment(goalAPI, userId);
        // 判定で置かれた達成候補を、確認ダイアログ (MilestoneAchievementPrompter) が取り直す
        void queryClient.invalidateQueries({ queryKey: goalKeys.all });

        // まず期限切れ目標をチェック（優先）
        const expiredGoals = await goalAPI.getExpiredGoals();
        if (expiredGoals && expiredGoals.length > 0) {
          completed = true;
          if (active) setExpiredGoal(expiredGoals[0]!); // expiredGoals.length > 0 を直上の if で確認済み
          return;
        }

        // 期限切れ目標がなければマイルストーンをチェック
        const expiredMilestones = await goalAPI.getExpiredMilestones();
        completed = true;
        if (active && expiredMilestones && expiredMilestones.length > 0) {
          setExpiredMilestone(expiredMilestones[0]!); // expiredMilestones.length > 0 を直上の if で確認済み
        }
      } catch (error) {
        completed = true;
        console.error("期限切れチェックエラー:", error);
      }
    };

    checkExpired();
    return () => {
      active = false;
      // 確認が終わる前にページを離れたときは、結果を出せないので次に開いたときにもう一度確認する
      if (!completed) unmarkExpiredGoalsChecked(sessionKey);
    };
  }, [userId, lastSignInAt]);

  // カレンダーイベントハンドラーは useCalendarHandlers カスタムフックから取得

  // 練習記録用のミューテーションフック
  const createPracticeMutation = useCreatePracticeMutation(supabase);
  const updatePracticeMutation = useUpdatePracticeMutation(supabase);
  const deletePracticeMutation = useDeletePracticeMutation(supabase);
  const createPracticeLogMutation = useCreatePracticeLogMutation(supabase);
  const updatePracticeLogMutation = useUpdatePracticeLogMutation(supabase);
  const deletePracticeLogMutation = useDeletePracticeLogMutation(supabase);

  // 大会記録用のミューテーションフック
  const createRecordMutation = useCreateRecordMutation(supabase);
  const updateRecordMutation = useUpdateRecordMutation(supabase);
  const deleteRecordMutation = useDeleteRecordMutation(supabase);
  const createCompetitionMutation = useCreateCompetitionMutation(supabase);
  const updateCompetitionMutation = useUpdateCompetitionMutation(supabase);
  const deleteCompetitionMutation = useDeleteCompetitionMutation(supabase);
  const createSplitTimesMutation = useCreateSplitTimesMutation(supabase);
  const replaceSplitTimesMutation = useReplaceSplitTimesMutation(supabase);

  // ラッパー関数（既存のハンドラーとの互換性のため）
  const createPractice = async (
    practice: Parameters<typeof createPracticeMutation.mutateAsync>[0],
  ) => {
    return await createPracticeMutation.mutateAsync(practice);
  };
  const updatePractice = async (
    id: string,
    updates: Parameters<typeof updatePracticeMutation.mutateAsync>[0]["updates"],
  ) => {
    return await updatePracticeMutation.mutateAsync({ id, updates });
  };
  // usePracticeTabSave (タブモーダル一括保存) が skipMilestoneUpdate を呼び出し元から渡せるよう、
  // mutation の variables にそのまま転送する。
  const createPracticeLog = async (
    log: Parameters<typeof createPracticeLogMutation.mutateAsync>[0],
    skipMilestoneUpdate?: boolean,
  ) => {
    return await createPracticeLogMutation.mutateAsync({ ...log, skipMilestoneUpdate });
  };
  const updatePracticeLog = async (
    id: string,
    updates: Parameters<typeof updatePracticeLogMutation.mutateAsync>[0]["updates"],
    skipMilestoneUpdate?: boolean,
  ) => {
    return await updatePracticeLogMutation.mutateAsync({ id, updates, skipMilestoneUpdate });
  };
  // useDashboardHandlers 側の props 名に合わせた別名 (タブモーダル一括保存用)
  const createPracticeLogForTabSave = createPracticeLog;
  const updatePracticeLogForTabSave = updatePracticeLog;
  const deletePractice = async (id: string) => {
    return await deletePracticeMutation.mutateAsync(id);
  };
  const deletePracticeLog = async (id: string) => {
    return await deletePracticeLogMutation.mutateAsync(id);
  };

  const deleteRecord = async (id: string) => {
    return await deleteRecordMutation.mutateAsync(id);
  };
  const deleteEntry = async (id: string) => {
    const entryAPI = new EntryAPI(supabase);
    await entryAPI.deleteEntry(id);
  };

  const createRecord = async (record: Parameters<typeof createRecordMutation.mutateAsync>[0]) => {
    return await createRecordMutation.mutateAsync(record);
  };
  const updateRecord = async (
    id: string,
    updates: Parameters<typeof updateRecordMutation.mutateAsync>[0]["updates"],
  ) => {
    return await updateRecordMutation.mutateAsync({ id, updates });
  };
  const createCompetition = async (
    competition: Parameters<typeof createCompetitionMutation.mutateAsync>[0],
  ) => {
    return await createCompetitionMutation.mutateAsync(competition);
  };
  const updateCompetition = async (
    id: string,
    updates: Parameters<typeof updateCompetitionMutation.mutateAsync>[0]["updates"],
  ) => {
    return await updateCompetitionMutation.mutateAsync({ id, updates });
  };
  const deleteCompetition = async (id: string) => {
    return await deleteCompetitionMutation.mutateAsync(id);
  };
  const createSplitTimes = async (
    params: Parameters<typeof createSplitTimesMutation.mutateAsync>[0],
  ) => {
    return await createSplitTimesMutation.mutateAsync(params);
  };
  const replaceSplitTimes = async (
    params: Parameters<typeof replaceSplitTimesMutation.mutateAsync>[0],
  ) => {
    return await replaceSplitTimesMutation.mutateAsync(params);
  };

  // ハンドラー関数は useDashboardHandlers カスタムフックから取得
  const {
    handleDeleteItem: originalHandleDeleteItem,
    handleEntrySubmit: originalHandleEntrySubmit,
    handleEntrySkip,
    handleRecordLogSubmit,
    handlePracticeTabSave,
    handleCompetitionTabSave,
  } = useDashboardHandlers({
    supabase,
    user,
    styles,
    createPractice,
    updatePractice,
    deletePracticeLog,
    createPracticeLogForTabSave,
    updatePracticeLogForTabSave,
    deletePractice,
    createRecord,
    updateRecord,
    deleteRecord,
    deleteEntry,
    createCompetition,
    updateCompetition,
    deleteCompetition,
    createSplitTimes,
    replaceSplitTimes,
    editingData,
    competitionEditingData,
    createdCompetitionId,
    setPracticeLoading,
    setCompetitionLoading,
    closeCompetitionBasicForm,
    closeEntryLogForm,
    closeRecordLogForm,
    setCreatedEntries,
    openEntryLogForm,
    openRecordLogForm,
    refreshCalendar,
    closePracticeTabModal,
    closeCompetitionTabModal,
    setEditingPracticeId,
    setEditingCompetitionId,
  });

  // エントリー完了時に通知を再読み込み
  const handleEntrySubmit = async (
    entriesData: Parameters<typeof originalHandleEntrySubmit>[0],
  ) => {
    await originalHandleEntrySubmit(entriesData);
    queryClient.invalidateQueries({ queryKey: notificationKeys.all });
    queryClient.invalidateQueries({ queryKey: dashboardKeys.all });
  };

  // エントリー削除時に通知を再読み込み
  const handleDeleteItem = async (
    itemId: string,
    itemType?:
      | "practice"
      | "team_practice"
      | "practice_log"
      | "competition"
      | "team_competition"
      | "entry"
      | "record",
  ) => {
    await originalHandleDeleteItem(itemId, itemType);
    if (itemType === "entry") {
      queryClient.invalidateQueries({ queryKey: notificationKeys.all });
    }
    queryClient.invalidateQueries({ queryKey: dashboardKeys.all });
  };

  // カレンダーイベントハンドラー
  const {
    onDateClick,
    onAddItem,
    onEditItem,
    onDeleteItem: onDeleteCalendarItem,
    onAddPracticeLog,
    onAddPracticeLogFromTemplate,
    onEditPracticeLog,
    onDeletePracticeLog,
    onAddRecord,
    onEditRecord,
    onDeleteRecord,
  } = useCalendarHandlers({
    supabase,
    openPracticeTabModal,
    openCompetitionTabModal,
    openEntryLogForm,
    openRecordLogForm,
    setSelectedDate,
    setEditingData,
    setCompetitionEditingData,
    handleDeleteItem,
    refreshCalendar,
  });

  // ヘッダーのお知らせで押されたエントリー・記録入力を、この画面のフォームで開く。
  // 別のページから移ってきたときは、上の useLayoutEffect でフォームの状態を片付けた後にここで開く
  useEffect(() => {
    if (!pendingNoticeAction) return;
    clearNoticeAction();
    if (pendingNoticeAction.type === "entry") {
      openEntryLogForm(pendingNoticeAction.competitionId);
    } else {
      void onAddRecord({ competitionId: pendingNoticeAction.competitionId });
    }
  }, [pendingNoticeAction, clearNoticeAction, openEntryLogForm, onAddRecord]);

  return (
    <div className="min-h-screen bg-gray-50">
      {/* スマホ・タブレット幅 (lg 未満) はカード同士を 6px に詰める (2026-11-09 ユーザー指定)。
          スマホ幅 (sm 未満) はヘッダーとの間も詰める: ヘッダーの下端 57px に対し、共通レイアウトの
          pt-16 + py-4 で 80px から始まるので、-mt-5 で 60px (すき間 3px) にする。
          sm 以上はヘッダーが 81px あり、元のすき間も 7px しかないので変えない (詰めると重なる)。
          共通レイアウトは他のページも使うので、ここだけで詰める。PC (lg 以上) は変えない */}
      <div className="w-full -mt-5 space-y-1.5 sm:mt-0 lg:space-y-4">
        {/* お知らせ (チームごとのやること・お知らせと、記録の未入力) は 2026-12-06 にヘッダーのベルへ移した。
            そこで押したエントリー・記録入力は、下の effect で拾ってこの画面のフォームで開く */}

        {/* 次の大会とベストタイム表は xl 以上で横並び (2026-11-09 ユーザー指定)。
            ベストタイム表の方が横幅が要るので 2:3 で分ける。表の文字サイズはカードの幅で切り替わる
            (BestTimesTable の @container)。xl 未満は縦に積む。
            フォーカスポイントは次の大会の下 (ベストタイム表の方が縦に長く空いていた所) に置く。
            xl 以上ではベストタイム表の高さを左の列 (次の大会 + フォーカスポイント) に合わせて伸び縮みさせる
            (2026-12-06 ユーザー指定。DashboardBestTimesCard の fill を参照) */}
        <div className="grid grid-cols-1 gap-1.5 lg:gap-4 xl:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]">
          <div className="flex min-w-0 flex-col gap-1.5 lg:gap-4">
            {/* 次の大会と前回の練習を横に並べて切り替える。前回の練習が無ければ次の大会だけ */}
            <DashboardCardCarousel initialIndex={initialCard.initialIndex} ready={cardsReady}>
              <NextCompetitionCard
                key="next-competition"
                hasTeams={hasApprovedTeam}
                openEntryLogForm={openEntryLogForm}
                onAddCompetition={() => onAddItem(new Date(), "record")}
                onSetGoal={setGoalCreateTarget}
                onOpenDay={openDay}
              />
              {lastPractice && (
                <LastPracticeCard key="last-practice" practice={lastPractice} onOpenDay={openDay} />
              )}
            </DashboardCardCarousel>
            {/* 左の列が右より低いとき (一括入力中・表の下限に当たったとき) は、フォーカスポイントを伸ばして下端をそろえる */}
            <div className="flex min-w-0 flex-col xl:flex-1 xl:[&>*]:flex-1">
              <FocusPointsCard compactEmpty />
            </div>
          </div>
          {/* xl 以上ではグリッドの行の高さいっぱいに伸び、表の行の高さを左の列に合わせる。
              表は中身から高さを決めない (globals.css の .best-times-fill) ので、行の高さは左の列で決まる。
              表が潰れすぎない下限 (1行 30px) だけはカード側が持つ */}
          <DashboardBestTimesCard />
        </div>

        {/* カレンダー (チームのお知らせは上の「お知らせ」にまとめたので全幅) */}
        <CalendarContainer
          refreshKey={calendarRefreshKey}
          initialMonth={initialCalendarMonth}
          serverRenderId={serverRenderId}
          onDateClick={onDateClick}
          onAddItem={onAddItem}
          onEditItem={onEditItem}
          onDeleteItem={onDeleteCalendarItem}
          onAddPracticeLog={onAddPracticeLog}
          onAddPracticeLogFromTemplate={onAddPracticeLogFromTemplate}
          onEditPracticeLog={onEditPracticeLog}
          onDeletePracticeLog={onDeletePracticeLog}
          onAddRecord={onAddRecord}
          onEditRecord={onEditRecord}
          onDeleteRecord={onDeleteRecord}
          openDayRequest={openDayRequest}
        />

        {/* 次の大会の「目標を設定」から開く */}
        <GoalCreateModal
          isOpen={goalCreateTarget !== null}
          onClose={() => setGoalCreateTarget(null)}
          initialCompetitionId={goalCreateTarget?.competitionId}
          initialStyleId={goalCreateTarget?.styleId}
          onSuccess={async () => {
            setGoalCreateTarget(null);
            await Promise.all([
              queryClient.invalidateQueries({ queryKey: dashboardKeys.all }),
              queryClient.invalidateQueries({ queryKey: goalKeys.all }),
            ]);
          }}
          styles={styles}
        />

        {/* フォームモーダル */}
        <FormModals
          onEntrySubmit={handleEntrySubmit}
          onEntrySkip={handleEntrySkip}
          onRecordLogSubmit={handleRecordLogSubmit}
          onPracticeTabSave={handlePracticeTabSave}
          onCompetitionTabSave={handleCompetitionTabSave}
          styles={styles}
        />

        {/* 期限切れ目標モーダル（優先） */}
        {expiredGoal && (
          <GoalReflectionModal
            isOpen={!!expiredGoal}
            onClose={() => setExpiredGoal(null)}
            goal={expiredGoal}
            onSave={async () => {
              // 保存後、次の期限切れ目標をチェック
              const goalAPI = new GoalAPI(supabase);
              const expiredGoals = await goalAPI.getExpiredGoals();
              if (expiredGoals && expiredGoals.length > 0) {
                setExpiredGoal(expiredGoals[0]!); // expiredGoals.length > 0 を直上の if で確認済み
              } else {
                setExpiredGoal(null);
                // 目標がなくなったらマイルストーンをチェック
                const expiredMilestones = await goalAPI.getExpiredMilestones();
                if (expiredMilestones && expiredMilestones.length > 0) {
                  setExpiredMilestone(expiredMilestones[0]!); // expiredMilestones.length > 0 を直上の if で確認済み
                }
              }
            }}
          />
        )}

        {/* 未読フィードバックのお知らせ (期限切れ目標・マイルストーンのモーダルが出ている間は出さない) */}
        <RecordFeedbackArrivalPopup enabled={!expiredGoal && !expiredMilestone} />

        {/* 期限切れマイルストーン内省モーダル */}
        {!expiredGoal && expiredMilestone && (
          <ReflectionModal
            isOpen={!!expiredMilestone}
            onClose={() => setExpiredMilestone(null)}
            milestone={expiredMilestone}
            onSave={async () => {
              // 保存後、次の期限切れマイルストーンをチェック
              const goalAPI = new GoalAPI(supabase);
              const expired = await goalAPI.getExpiredMilestones();
              if (expired && expired.length > 0) {
                setExpiredMilestone(expired[0]!); // expired.length > 0 を直上の if で確認済み
              } else {
                setExpiredMilestone(null);
              }
            }}
          />
        )}
      </div>
    </div>
  );
}
