"use client";

import { PracticeAPI } from "@apps/shared/api/practices";
import React, { useState, useMemo, useLayoutEffect, useTransition } from "react";
import { useTranslations } from "next-intl";
import { CalendarDaysIcon } from "@heroicons/react/24/outline";
import Button from "@/components/ui/Button";
import {
  ListCard,
  ListMonthHeader,
  ListSectionHeader,
  groupByMonth,
} from "@/components/history/DateGroupedList";
import PracticeTagChips from "../_components/PracticeTagChips";
import {
  PracticeDayRow,
  PracticeTagLogRow,
  PracticeTagMoreRow,
  styleLabel,
} from "../_components/PracticeListRows";
import PracticeTabModal from "@/components/forms/PracticeTabModal";
import PracticeDetailModal from "../_components/PracticeDetailModal";
import { parseISO, startOfDay } from "date-fns";
import { useAuth } from "@/contexts";
import {
  usePracticesQuery,
  useCreatePracticeMutation,
  useUpdatePracticeMutation,
  useDeletePracticeMutation,
  useCreatePracticeLogMutation,
  useUpdatePracticeLogMutation,
  useDeletePracticeLogMutation,
} from "@apps/shared/hooks/queries/practices";
import type {
  PracticeLogWithTags,
  PracticeTag,
  PracticeWithLogs,
  Style,
} from "@apps/shared/types";
import {
  buildTaggedLogGroups,
  groupPracticesByDay,
  rankTagsByUsage,
} from "@apps/shared/utils/practiceList";
import { usePracticeStore } from "@/stores/practice/practiceStore";
import type { EditingData } from "@/stores/types";
import type { GalleryImage } from "@/components/ui/ImageGallery";
import { usePracticeTabSave } from "@/hooks/usePracticeTabSave";
import { toUserFacingMessage } from "@swim-hub/shared/utils/userFacingError";

interface PracticeClientProps {
  styles: Style[];
  tags: PracticeTag[];
  /**
   * PracticeDataLoader の getDefaultDateRange() が計算した日付範囲(詳細はそちらの JSDoc 参照)。
   * usePracticesQuery にそのまま渡す。未指定時は usePracticesQuery 側の既定値にフォールバックする
   * (既存テストとの後方互換のためオプショナルとする)。
   */
  startDate?: string;
  endDate?: string;
}

// タグを選んでいないときの一覧の初期表示件数 (日数)、および「もっと見る」1回あたりの増分
const PAGE_INCREMENT = 20;
// タグを選んだとき、種目と Swim / Pull / Kick の組のカードごとに最初に出すメニューの件数
const TAG_GROUP_PREVIEW = 5;

/**
 * 練習記録ページのインタラクティブ部分を担当するClient Component
 *
 * 行クリック時の詳細/編集/削除 UI/UX はダッシュボード (DayDetailModal 系) と統一している。
 * - 詳細表示: PracticeDetailModal (dashboard の PracticeDetails を再利用)
 * - 編集: dashboard と同じ PracticeTabModal
 * - 削除確認: 練習全体は dashboard と同じ DeleteConfirmModal (PracticeDetailModal 内)、
 *   メニュー単位は PracticeDetails 内の ConfirmDialog
 *
 * 一覧 (2026-12-06 mobile の練習タブ (PracticesScreen) に揃えた。shared の utils/practiceList.ts も参照)
 * - 上のタグのボタン: 使われた回数が多い順のタグ。選んでいるタグをもう一度押すと解除する
 *   (「すべて」のボタンは置かない。並べ替え・絞り込みのシートは廃止した)
 * - タグを選んでいないとき: 最近の練習を、月の見出しの下に 1 日 1 行 (メニューごとに平均とタグ)
 * - タグを選んだとき: そのタグが付いたメニューを種目ごとの見出しとカードに分け、カードの中は新しい順。
 *   各カードは最初 5 件で、「もっと見る」でそのカードの残りを全部出す
 * メニューを押すと PracticeDetailModal に押したメニュー1件だけを表示する (mobile と同じ。
 * ダッシュボードの日別詳細はその日の全件のまま)。
 */
export default function PracticeClient({
  styles: _styles,
  tags,
  startDate,
  endDate,
}: PracticeClientProps) {
  const t = useTranslations("practice");
  const tCommon = useTranslations("common");
  const { user, supabase } = useAuth();
  const [displayCount, setDisplayCount] = useState(PAGE_INCREMENT);
  const [, startTransition] = useTransition();
  // 選んでいるタグ。null は選んでいない (最近の練習の一覧)
  const [selectedTagId, setSelectedTagId] = useState<string | null>(null);
  // タグを選んだときに「もっと見る」で開いたカード (TaggedLogGroup.key)。タグを選び直すと閉じる
  const [expandedGroupKeys, setExpandedGroupKeys] = useState<ReadonlySet<string>>(new Set());

  // Zustandストア（ダッシュボードと共通の usePracticeStore。タブモーダル状態もここに集約されている）
  const {
    isOpen: isPracticeTabModalOpen,
    activeTab: practiceActiveTab,
    editingData: tabEditingData,
    editingPracticeId,
    selectedDate: tabSelectedDate,
    availableTags,
    isLoading: isTabLoading,
    openTabModal: openPracticeTabModal,
    closeTabModal: closePracticeTabModal,
    closeAll: closePracticeStoreAll,
    setAvailableTags,
    setLoading: setTabLoading,
    setEditingPracticeId,
  } = usePracticeStore();

  // usePracticeStore は Dashboard/practice/competition の3画面で共有される module-level singleton。
  // マウント時・アンマウント時にタブモーダル状態を必ず閉じておかないと、他画面で開いたまま
  // 遷移してきた場合に isOpen=true が残り、このページで意図せず TabModal が開いてしまう
  // (逆方向: このページで編集中に他画面へ遷移した場合の状態リークも防ぐ)。
  // 描画前(useLayoutEffect)でリセットすることで、古い TabModal が一瞬でも表示されるのを防ぐ。
  useLayoutEffect(() => {
    closePracticeStoreAll();
    return () => {
      closePracticeStoreAll();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // 詳細モーダルで表示中の練習(行クリックで選択される練習。編集・削除は練習単位で行う)
  const [selectedPractice, setSelectedPractice] = useState<PracticeWithLogs | null>(null);
  // 詳細モーダルに出す練習ログ(押したカードのログ1件だけを表示する。ログ未登録の練習は null)
  const [selectedLogId, setSelectedLogId] = useState<string | null>(null);
  // 詳細モーダル内で個別ログを削除した際、PracticeDetails (dashboard 由来) の内部フェッチを
  // 強制的にやり直させるための remount キー
  const [modalNonce, setModalNonce] = useState(0);

  // サーバー側から取得したデータをストアに設定（初回のみ）
  const initializedRef = React.useRef(false);
  if (!initializedRef.current) {
    setAvailableTags(tags);
    initializedRef.current = true;
  }

  // 練習記録を取得（HydrationBoundaryで注入済みキャッシュから取得 + リアルタイム更新）
  // 絞り込み/並べ替え/「もっと見る」は全て一覧側(クライアント)で行うため全件を取得する。
  // 既定の pageSize=20 は mutation 後の再取得で一覧が20件に縮んでしまうため、
  // PracticeDataLoader の prefetchQuery と同じ十分大きい件数を指定する
  // (CompetitionClient の useRecordsQuery({ pageSize: 1000 }) と同型)
  //
  // startDate/endDate は props 経由で PracticeDataLoader の計算値をそのまま渡す(内部で再計算しない)。
  // 詳細は PracticeDataLoader.tsx の getDefaultDateRange() JSDoc 参照。
  const {
    data: practices = [],
    isLoading: loading,
    error,
    refetch,
  } = usePracticesQuery(supabase, {
    startDate,
    endDate,
    pageSize: 1000,
  });

  // ミューテーションフック
  const createPracticeMutation = useCreatePracticeMutation(supabase);
  const updatePracticeMutation = useUpdatePracticeMutation(supabase);
  const deletePracticeMutation = useDeletePracticeMutation(supabase);
  const createPracticeLogMutation = useCreatePracticeLogMutation(supabase);
  const updatePracticeLogMutation = useUpdatePracticeLogMutation(supabase);
  const deletePracticeLogMutation = useDeletePracticeLogMutation(supabase);

  // React Query mutation状態から派生
  const isAnyMutating =
    createPracticeMutation.isPending ||
    updatePracticeMutation.isPending ||
    deletePracticeMutation.isPending ||
    createPracticeLogMutation.isPending ||
    updatePracticeLogMutation.isPending ||
    deletePracticeLogMutation.isPending;

  // サーバー側で取得した初期データとリアルタイム更新されたデータを統合
  // React Queryのキャッシュを使用
  const displayPractices = practices;

  // 上のタグのボタン (1回以上使われたタグを、使われた回数が多い順)
  // タグの一覧はストアの availableTags (練習の編集でタグを作ると増える) を使い、空ならサーバーで取った tags
  const rankedTags = useMemo(
    () => rankTagsByUsage(displayPractices, availableTags.length > 0 ? availableTags : tags),
    [displayPractices, availableTags, tags],
  );
  // 選んでいたタグが消えた (削除・付け外しで0件になった) ら、選んでいない状態に戻す
  const activeTag = useMemo(
    () => rankedTags.find((tag) => tag.id === selectedTagId) ?? null,
    [rankedTags, selectedTagId],
  );

  const dayGroups = useMemo(() => groupPracticesByDay(displayPractices), [displayPractices]);
  const visibleMonths = useMemo(
    () => groupByMonth(dayGroups.slice(0, displayCount), (group) => group.date),
    [dayGroups, displayCount],
  );
  const taggedGroups = useMemo(
    () => (activeTag ? buildTaggedLogGroups(displayPractices, activeTag.id) : []),
    [displayPractices, activeTag],
  );

  const handleSelectTag = (tagId: string | null) => {
    startTransition(() => {
      setSelectedTagId(tagId);
      setExpandedGroupKeys(new Set());
      setDisplayCount(PAGE_INCREMENT);
    });
  };

  const handleExpandGroup = (groupKey: string) => {
    setExpandedGroupKeys((prev) => new Set(prev).add(groupKey));
  };

  const handleLoadMore = () => {
    setDisplayCount((count) => count + PAGE_INCREMENT);
  };

  // 行クリック: ダッシュボードと同じ PracticeDetails を、押したログ1件に絞って表示する詳細モーダルを開く
  const handleRowClick = (practice: PracticeWithLogs, log: PracticeLogWithTags | null) => {
    setSelectedPractice(practice);
    setSelectedLogId(log?.id ?? null);
  };

  const handleCloseDetailModal = () => {
    setSelectedPractice(null);
    setSelectedLogId(null);
  };

  // 個人画面 (/practice) は team_id の有無から明示的に導出する (Sprint Contract 2)。
  // selectedPractice は現在編集/ログ追加対象の練習 (新規作成時は未選択 = 個人扱いで true)。
  // 保存フック (親 basicData UPDATE のスキップ) と PracticeTabModal (フィールド disable)
  // の両方に同じ値を渡し、判定基準を一本化する (Reviewer 指摘 F1-3)。
  const allowParentUpdate = selectedPractice ? selectedPractice.team_id == null : true;

  // 練習タブモーダル一括保存（ダッシュボードと共通ロジック）
  const handlePracticeTabSave = usePracticeTabSave({
    supabase,
    user,
    createPractice: async (practice) => createPracticeMutation.mutateAsync(practice),
    updatePractice: async (id, updates) => updatePracticeMutation.mutateAsync({ id, updates }),
    createPracticeLog: async (log, skipMilestoneUpdate) =>
      createPracticeLogMutation.mutateAsync({ ...log, skipMilestoneUpdate }),
    updatePracticeLog: async (id, updates, skipMilestoneUpdate) =>
      updatePracticeLogMutation.mutateAsync({ id, updates, skipMilestoneUpdate }),
    deletePracticeLog: async (id) => deletePracticeLogMutation.mutateAsync(id),
    setPracticeLoading: setTabLoading,
    setEditingPracticeId,
    closePracticeTabModal,
    allowParentUpdate,
    onSaved: () => {
      setModalNonce((n) => n + 1);
      refetch();
    },
  });

  // 練習全体を編集（PracticeTabModal の practice タブを開く）
  const handleEditPractice = (images?: GalleryImage[]) => {
    if (!selectedPractice) return;
    const dateObj = startOfDay(parseISO(selectedPractice.date));
    openPracticeTabModal(
      dateObj,
      {
        id: selectedPractice.id,
        type: "practice",
        date: selectedPractice.date,
        title: selectedPractice.title || "",
        place: selectedPractice.place || "",
        note: selectedPractice.note || "",
        editData: images ? { images } : undefined,
      } as EditingData,
      "practice",
    );
  };

  // 練習ログタブを開く（追加・編集共通。PracticeTabModal 側が practiceId から全ログを再取得する）
  const handleOpenPracticeLogTab = () => {
    if (!selectedPractice) return;
    const dateObj = startOfDay(parseISO(selectedPractice.date));
    openPracticeTabModal(
      dateObj,
      {
        id: selectedPractice.id,
        type: "practice",
        date: selectedPractice.date,
        title: selectedPractice.title || "",
        place: selectedPractice.place || "",
        note: selectedPractice.note || "",
      } as EditingData,
      "practiceLog",
    );
  };

  // 練習全体の削除（DeleteConfirmModal 経由で呼ばれる）
  const handleDeletePractice = async () => {
    if (!selectedPractice) return;
    try {
      // チーム削除で個人練習になった元チーム練習には、他のメンバーの記録が残っていることがある。
      // 練習を消すとそれらも一緒に消えるので、そのときだけもう一度確かめる
      // (件数を取れなかったときは、確認済みの通常の削除として進める。mobile と同じ)
      const otherLogsCount = await new PracticeAPI(supabase)
        .countOtherUsersPracticeLogs(selectedPractice.id)
        .catch((countError: unknown) => {
          console.warn("他のメンバーの記録の件数の取得エラー:", countError);
          return 0;
        });
      if (otherLogsCount > 0 && !window.confirm(t("deleteWithOtherMembersLogsConfirm", { count: otherLogsCount }))) {
        return;
      }
      await deletePracticeMutation.mutateAsync(selectedPractice.id);
      handleCloseDetailModal();
      await refetch();
    } catch (error) {
      console.error("練習記録の削除に失敗しました:", error);
      const errorMessage = toUserFacingMessage(error, t("client.deleteFailed"));
      alert(t("client.saveError", { message: errorMessage }));
    }
  };

  // 個別の練習ログ削除(PracticeDetails 内の確認ダイアログ経由で呼ばれる)。
  // 残りのメニューが0件になっても練習本体は削除しない(mobile と同じ)。
  // 詳細モーダルは押したログ1件だけを表示しているため、削除後は表示するものが無くなるので閉じる
  const handleDeletePracticeLog = async (logId: string) => {
    if (!selectedPractice) return;
    try {
      await deletePracticeLogMutation.mutateAsync(logId);
      if (selectedLogId === logId) {
        handleCloseDetailModal();
      } else {
        setModalNonce((n) => n + 1);
      }
      await refetch();
    } catch (error) {
      console.error("削除エラー:", error);
      const errorMessage = toUserFacingMessage(error, t("client.deleteFailed"));
      alert(t("client.saveError", { message: errorMessage }));
    }
  };

  if (loading || isAnyMutating) {
    return (
      <div className="space-y-6">
        <div className="bg-white rounded-lg shadow p-6">
          <h1 className="text-2xl font-bold text-gray-900 mb-4">{t("details.badge")}</h1>
          <div className="animate-pulse">
            <div className="h-4 bg-gray-200 rounded w-1/4 mb-4"></div>
            <div className="h-4 bg-gray-200 rounded w-1/2"></div>
          </div>
        </div>
        <div className="bg-white rounded-lg shadow p-6">
          <div className="animate-pulse">
            <div className="h-8 bg-gray-200 rounded mb-4"></div>
            <div className="space-y-3">
              {Array.from({ length: 5 }).map((_, i) => (
                <div key={i} className="h-16 bg-gray-200 rounded"></div>
              ))}
            </div>
          </div>
        </div>
      </div>
    );
  }

  // クエリエラーのみをページレベルのエラーとして扱う
  const queryErrorMessage = error?.message;

  if (queryErrorMessage && !loading) {
    return (
      <div className="space-y-6">
        <div className="bg-white rounded-lg shadow p-6">
          <h1 className="text-2xl font-bold text-gray-900 mb-4">{t("details.badge")}</h1>
          <div className="text-red-600">{t("details.error")}: {queryErrorMessage}</div>
        </div>
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-3xl space-y-4 sm:space-y-6">
      {/* ヘッダー（デスクトップのみ） */}
      <div className="hidden lg:block bg-white rounded-lg shadow p-5 sm:p-6">
        <h1 className="text-xl sm:text-2xl font-bold text-gray-900 mb-2">{t("details.badge")}</h1>
        <p className="text-sm sm:text-base text-gray-600">{t("page.description")}</p>
      </div>

      {displayPractices.length === 0 ? (
        <div className="bg-white rounded-none sm:rounded-lg shadow p-12 text-center">
          <CalendarDaysIcon className="mx-auto h-12 w-12 text-gray-400" />
          <h3 className="mt-2 text-sm font-medium text-gray-900">{t("page.emptyTitle")}</h3>
          <p className="mt-1 text-sm text-gray-500">{t("page.emptyDesc")}</p>
          <div className="mt-4">
            <Button
              onClick={() => (window.location.href = "/dashboard")}
              className="bg-blue-600 hover:bg-blue-700"
            >
              {t("page.goToDashboard")}
            </Button>
          </div>
        </div>
      ) : (
        // スマホ幅はページの外枠 (DashboardLayout) が px-0 なので、ここで左右 16px 空ける
        <div className="px-4 sm:px-0" data-testid="practice-list">
          {rankedTags.length > 0 && (
            <PracticeTagChips
              tags={rankedTags}
              selectedTagId={activeTag?.id ?? null}
              onSelect={handleSelectTag}
            />
          )}

          {activeTag ? (
            // タグを選んだとき: 種目と Swim / Pull / Kick の組ごとに見出し + カード
            taggedGroups.map((group) => {
              const expanded = expandedGroupKeys.has(group.key);
              const rows = expanded ? group.rows : group.rows.slice(0, TAG_GROUP_PREVIEW);
              const hidden = group.rows.length - rows.length;
              return (
                <section key={group.key} data-testid={`practice-tag-group-${group.key}`}>
                  <ListSectionHeader title={`${styleLabel(group.style, t)} ${group.category}`} />
                  <ListCard>
                    {rows.map((row) => (
                      <PracticeTagLogRow key={row.key} row={row} onLogPress={handleRowClick} />
                    ))}
                    {hidden > 0 && (
                      <PracticeTagMoreRow
                        groupKey={group.key}
                        remaining={hidden}
                        onPress={handleExpandGroup}
                      />
                    )}
                  </ListCard>
                </section>
              );
            })
          ) : (
            // タグを選んでいないとき: 月の見出しの下に 1 日 1 行
            <>
              {visibleMonths.map(({ month, items }) => (
                <section key={month}>
                  <ListMonthHeader month={month} />
                  <ListCard>
                    {items.map((group) => (
                      <PracticeDayRow key={group.date} group={group} onLogPress={handleRowClick} />
                    ))}
                  </ListCard>
                </section>
              ))}
              {dayGroups.length > displayCount && (
                <div className="pt-4 pb-2 flex flex-col items-center gap-1">
                  <Button variant="outline" onClick={handleLoadMore}>
                    {tCommon("loadMore.button")}
                  </Button>
                  <span className="text-xs text-gray-500">
                    {tCommon("loadMore.remaining", { n: dayGroups.length - displayCount })}
                  </span>
                </div>
              )}
            </>
          )}
        </div>
      )}

      {/* 詳細モーダル（dashboard の PracticeDetails / AttendanceModal / DeleteConfirmModal を再利用） */}
      {selectedPractice && (
        <PracticeDetailModal
          key={`${selectedPractice.id}-${modalNonce}`}
          isOpen={!!selectedPractice}
          onClose={handleCloseDetailModal}
          practiceId={selectedPractice.id}
          date={selectedPractice.date || ""}
          place={selectedPractice.place || undefined}
          isTeamPractice={!!selectedPractice.team_id}
          teamId={selectedPractice.team_id}
          targetLogId={selectedLogId ?? undefined}
          onEditPractice={handleEditPractice}
          onDeletePractice={handleDeletePractice}
          onOpenPracticeLogTab={handleOpenPracticeLogTab}
          onDeletePracticeLog={handleDeletePracticeLog}
        />
      )}

      {/* タブモーダル: 練習 (dashboard と同じ PracticeTabModal) */}
      <PracticeTabModal
        isOpen={isPracticeTabModalOpen}
        onClose={closePracticeTabModal}
        onSave={handlePracticeTabSave}
        selectedDate={tabSelectedDate || new Date()}
        editingData={tabEditingData}
        editingPracticeId={editingPracticeId}
        isLoading={isTabLoading}
        availableTags={availableTags}
        setAvailableTags={setAvailableTags}
        allowParentUpdate={allowParentUpdate}
        initialTab={practiceActiveTab}
        // チーム練習には他のメンバーのログも付く。自分のログだけを読み込み・保存する (swimhub-tasks#140)
        logOwnerUserId={user?.id}
      />
    </div>
  );
}
