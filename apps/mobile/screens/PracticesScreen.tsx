import React, { useMemo, useCallback, useState } from "react";
import { View, Text, StyleSheet, RefreshControl } from "react-native";
import { FlashList } from "@shopify/flash-list";
import { SafeAreaView, type Edge } from "react-native-safe-area-context";
import { useQuery } from "@tanstack/react-query";
import { addYears, format, parseISO, isValid, subYears } from "date-fns";
import { useAuth } from "@/contexts/AuthProvider";
import { practiceKeys } from "@apps/shared/hooks/queries/keys";
import { toStyleCode } from "@apps/shared/utils/swimStyles";
import { PracticeAPI } from "@apps/shared/api/practices";
import {
  PracticeDayRow,
  PracticeMonthHeader,
  PracticeTagLogRow,
  PracticeTagMoreRow,
  type PracticeLogPressHandler,
} from "@/components/practices/PracticeListRows";
import { PracticeTagChips } from "@/components/practices/PracticeTagChips";
import { ListSectionHeader } from "@/components/ui/DateGroupedList";
import {
  buildPracticeListItems,
  buildTaggedLogGroups,
  groupPracticesByDay,
  rankTagsByUsage,
  type PracticeListItem,
  type TaggedLogRow,
} from "@/utils/practiceList";
import { ErrorView } from "@/components/layout/ErrorView";
import { StaleDataBanner } from "@/components/layout/StaleDataBanner";
import { PracticeListSkeleton } from "@/components/ui/ScreenSkeletons";
import { ListItemEnter, useListEnterOnce } from "@/components/ui/ListItemEnter";
import { useTranslation } from "react-i18next";
import { DayDetailModal } from "@/components/calendar";
import { useDayEntriesQuery } from "@/hooks/useDayEntriesQuery";
import { useDayDetailHandlers } from "@/hooks/useDayDetailHandlers";
import { useRefreshOnFocus } from "@/hooks/useRefreshOnFocus";
import { usePullToRefresh } from "@/hooks/usePullToRefresh";

// タグを選んでいないときの一覧の初期表示件数 (日数)、および続きの読み込み (onEndReached) 1回あたりの増分
const PAGE_INCREMENT = 20;
// タグを選んだとき、種目と Swim / Pull / Kick の組のカードごとに最初に出すメニューの件数
const TAG_GROUP_PREVIEW = 5;

/** FlashList に渡す行。タグを選んでいないときは月の見出しと 1 日 1 行、選んだときは見出しとメニュー 1 件 1 行 */
type PracticeScreenItem =
  | PracticeListItem
  | { type: "tagHeader"; key: string; title: string }
  | { type: "tagMore"; key: string; groupKey: string; remaining: number }
  | {
      type: "tagRow";
      key: string;
      row: TaggedLogRow;
      isFirst: boolean;
      isLast: boolean;
    };

/**
 * 練習記録一覧画面 (2026-12-03 ユーザーと決めた形。utils/practiceList.ts の冒頭も参照)
 * - 上のタグのボタン: 使われた回数が多い順のタグ。選んでいるタグをもう一度押すと解除する
 *   (「すべて」のボタンは置かない)
 * - タグを選んでいないとき: 最近の練習を、月の見出しの下に 1 日 1 行 (メニューごとに平均とタグ)
 * - タグを選んだとき: そのタグが付いたメニューを種目ごとの見出しとカードに分け、カードの中は新しい順
 * サーバーからは過去1年〜1年先を一括取得し、まとめ方と表示件数はクライアント側で処理する。
 */
interface PracticesScreenProps {
  /**
   * 記録タブ (RecordsHubScreen) の中に置かれるとき true。親が上端の安全領域を
   * 取っているので、この画面では上端のインセットを付けない
   */
  embedded?: boolean;
}

const safeAreaEdges = (embedded?: boolean): Edge[] =>
  embedded ? ["left", "right"] : ["top", "left", "right"];

export const PracticesScreen: React.FC<PracticesScreenProps> = ({ embedded }) => {
  const { supabase } = useAuth();
  const { t } = useTranslation();

  // 行タップで開く日付詳細モーダル（ダッシュボードと同一のDayDetailModal）
  const [modalDate, setModalDate] = useState<Date | null>(null);
  const [showDayDetail, setShowDayDetail] = useState(false);
  // タップした練習ログ1件のみに絞り込むための対象id/見出し(練習タブ経由の1件モード)
  const [targetId, setTargetId] = useState<string | undefined>(undefined);
  const [titleOverride, setTitleOverride] = useState<string | undefined>(undefined);

  const [displayCount, setDisplayCount] = useState(PAGE_INCREMENT);
  // 選んでいるタグ。null は選んでいない (最近の練習の一覧)
  const [selectedTagId, setSelectedTagId] = useState<string | null>(null);

  // デフォルトの日付範囲 (過去1年〜1年先) - 初期化時に一度だけ計算。
  // - 終わりを「今日」にすると、予定として先の日付で登録した練習が一覧に出ない
  //   (カレンダーには出るのに一覧に無い、と AI テスターが指摘)。大会一覧も先の日付を含む。
  // - 日付は端末のローカル日付で作る。toISOString() は UTC のため、日本時間 0〜9 時は
  //   前日になり、その日の朝に記録した練習が一覧から外れていた。
  const [defaultStartDate] = useState(() => format(subYears(new Date(), 1), "yyyy-MM-dd"));

  const [defaultEndDate] = useState(() => format(addYears(new Date(), 1), "yyyy-MM-dd"));

  const practiceApi = useMemo(() => new PracticeAPI(supabase), [supabase]);

  // タグ一覧を取得
  const {
    data: tags = [],
    refetch: refetchTags,
  } = useQuery({
    queryKey: ["practice-tags"],
    queryFn: async () => {
      return await practiceApi.getPracticeTags();
    },
    staleTime: 5 * 60 * 1000,
  });

  // 練習記録データ取得: 絞り込み/並べ替え/表示件数は全てクライアント側で処理するため
  // 十分大きい件数(pageSize=1000)を一括取得する(日付範囲=過去1年は既存ロジックを維持)
  const {
    data: practicesData,
    error,
    isError,
    isLoading,
    refetch,
  } = useQuery({
    queryKey: practiceKeys.list({ startDate: defaultStartDate, endDate: defaultEndDate, pageSize: 1000 }),
    queryFn: async () => practiceApi.getPractices(defaultStartDate, defaultEndDate, 1000, 0),
    staleTime: 5 * 60 * 1000,
  });
  const allPractices = useMemo(() => practicesData ?? [], [practicesData]);
  // 再取得に失敗しても、前回取得した練習があれば全画面エラーにせず表示を続ける
  const hasCachedPractices = allPractices.length > 0;

  // 上のタグのボタン (1回以上使われたタグを、使われた回数が多い順)
  const rankedTags = useMemo(() => rankTagsByUsage(allPractices, tags), [allPractices, tags]);
  // 選んでいたタグが消えた (削除・付け外しで0件になった) ら、選んでいない状態に戻す
  const activeTag = useMemo(
    () => rankedTags.find((tag) => tag.id === selectedTagId) ?? null,
    [rankedTags, selectedTagId],
  );

  const dayGroups = useMemo(() => groupPracticesByDay(allPractices), [allPractices]);
  const taggedGroups = useMemo(
    () => (activeTag ? buildTaggedLogGroups(allPractices, activeTag.id) : []),
    [allPractices, activeTag],
  );
  // タグを選んだときに「もっと見る」で開いたカード (TaggedLogGroup.key)。タグを選び直すと閉じる
  const [expandedGroupKeys, setExpandedGroupKeys] = useState<ReadonlySet<string>>(new Set());

  // タグを選んでいないとき: displayCount 日分だけ出し、続きは onEndReached で読み込む。
  // タグを選んだとき: 種目と Swim / Pull / Kick の組ごとに見出し + カード。各カードは最初 5 件で、
  // 「もっと見る」でそのカードの残りを全部出す
  const listItems = useMemo((): PracticeScreenItem[] => {
    if (!activeTag) return buildPracticeListItems(dayGroups.slice(0, displayCount));
    const items: PracticeScreenItem[] = [];
    for (const group of taggedGroups) {
      const expanded = expandedGroupKeys.has(group.key);
      const rows = expanded ? group.rows : group.rows.slice(0, TAG_GROUP_PREVIEW);
      const hidden = group.rows.length - rows.length;
      const code = toStyleCode(group.style);
      items.push({
        type: "tagHeader",
        key: `tag-group-${group.key}`,
        title: `${code ? t(`practice.styleAbbrev.${code}`) : group.style} ${group.category}`,
      });
      rows.forEach((row, index) => {
        items.push({
          type: "tagRow",
          key: `tag-row-${row.key}`,
          row,
          isFirst: index === 0,
          // 「もっと見る」があるときは、それがカードの最後の行になる
          isLast: hidden === 0 && index === rows.length - 1,
        });
      });
      if (hidden > 0) {
        items.push({
          type: "tagMore",
          key: `tag-more-${group.key}`,
          groupKey: group.key,
          remaining: hidden,
        });
      }
    }
    return items;
  }, [activeTag, dayGroups, taggedGroups, displayCount, expandedGroupKeys, t]);

  const handleSelectTag = useCallback((tagId: string | null) => {
    setSelectedTagId(tagId);
    setExpandedGroupKeys(new Set());
    setDisplayCount(PAGE_INCREMENT);
  }, []);

  const handleExpandGroup = useCallback((groupKey: string) => {
    setExpandedGroupKeys((prev) => new Set(prev).add(groupKey));
  }, []);

  // 選択した日付のカレンダーエントリー（DayDetailModal表示用）
  const { data: dayEntries = [], refetch: refetchDayEntries } = useDayEntriesQuery(
    supabase,
    modalDate,
  );

  // 削除/変更後は一覧とモーダルの両方を再取得する
  const refetchAfterMutation = useCallback(() => {
    refetch();
    refetchDayEntries();
  }, [refetch, refetchDayEntries]);

  // DayDetailModal の編集/削除/追加ハンドラ（ダッシュボードと共通）
  const {
    isDeleting,
    handleEntryPress,
    handleAddPractice,
    handleAddRecord,
    handleEditPractice,
    handleDeletePractice,
    handleAddPracticeLog,
    handleEditPracticeLog,
    handleDeletePracticeLog,
    handleEditRecord,
    handleDeleteRecord,
    handleEditEntry,
    handleDeleteEntry,
    handleAddEntry,
    handleEditCompetition,
    handleDeleteCompetition,
  } = useDayDetailHandlers(supabase, refetchAfterMutation);

  // メニューを押すと該当日のDayDetailModalを開く。練習タブ経由は押したメニュー1件のみに絞る
  // (メニュー0件の練習は practice.id が対象になる)
  const handlePracticePress = useCallback<PracticeLogPressHandler>(
    (practice, log) => {
      const parsedDate = parseISO(practice.date);
      if (!isValid(parsedDate)) return;
      setModalDate(parsedDate);
      setTargetId(log?.id ?? practice.id);
      setTitleOverride(practice.title || t("practice.client.practiceTitle"));
      setShowDayDetail(true);
    },
    [t],
  );

  // この画面が依存する全クエリ(練習一覧 + タグ一覧 + 開いている日付詳細)を尽くす
  const refreshAll = useCallback(async () => {
    await Promise.allSettled([refetch(), refetchTags(), refetchDayEntries()]);
  }, [refetch, refetchTags, refetchDayEntries]);

  // タブ遷移時にデータ再取得
  useRefreshOnFocus(refreshAll);

  // プルリフレッシュ処理
  const { refreshing: isUserRefreshing, handleRefresh } = usePullToRefresh(refreshAll);

  // 無限スクロール(displayCount を増やすのみ。ネットワーク再フェッチは行わない)。
  // 既に全件表示済みの場合は onEndReached の連続発火で無駄な再レンダーを起こさないよう
  // ガードする
  const handleLoadMore = useCallback(() => {
    // タグを選んだときはカードごとの「もっと見る」で開くので、続きの読み込みはしない
    if (activeTag || displayCount >= dayGroups.length) return;
    setDisplayCount((count) => count + PAGE_INCREMENT);
  }, [activeTag, displayCount, dayGroups.length]);

  // 一覧が初めてデータ付きで出るときだけ、行を時間差でふわっと出す
  const listEnterEnabled = useListEnterOnce(!isLoading && allPractices.length > 0);

  // 一覧の行のレンダリング（メモ化）
  const renderItem = useCallback(
    ({ item, index }: { item: PracticeScreenItem; index: number }) => {
      switch (item.type) {
        case "month":
          return <PracticeMonthHeader month={item.month} />;
        case "tagHeader":
          return <ListSectionHeader title={item.title} />;
        case "day":
          return (
            <ListItemEnter index={index} enabled={listEnterEnabled}>
              <PracticeDayRow
                group={item.group}
                isFirstInMonth={item.isFirstInMonth}
                isLastInMonth={item.isLastInMonth}
                onLogPress={handlePracticePress}
              />
            </ListItemEnter>
          );
        case "tagRow":
          return (
            <PracticeTagLogRow
              row={item.row}
              isFirst={item.isFirst}
              isLast={item.isLast}
              onLogPress={handlePracticePress}
            />
          );
        case "tagMore":
          return (
            <PracticeTagMoreRow
              groupKey={item.groupKey}
              remaining={item.remaining}
              onPress={handleExpandGroup}
            />
          );
      }
    },
    [handlePracticePress, handleExpandGroup, listEnterEnabled],
  );

  // エラー状態 (表示できるデータが無いときだけ全画面エラーにする)
  if (error && !hasCachedPractices) {
    return (
      <SafeAreaView style={styles.container} edges={safeAreaEdges(embedded)}>
        <ErrorView
          message={error.message || t("practice.mobile.fetchFailed")}
          error={error}
          onRetry={() => refetch()}
          fullScreen
        />
      </SafeAreaView>
    );
  }

  // ローディング状態（初回読み込み時）
  if (isLoading && allPractices.length === 0) {
    return (
      <SafeAreaView style={styles.container} edges={safeAreaEdges(embedded)}>
        <PracticeListSkeleton />
      </SafeAreaView>
    );
  }

  // データが空の場合（絞り込み前の全件が0件）
  if (allPractices.length === 0 && !isLoading) {
    return (
      <SafeAreaView style={styles.container} edges={safeAreaEdges(embedded)}>
        <View style={styles.emptyContainer}>
          <Text style={styles.emptyText}>{t("practice.page.emptyTitle")}</Text>
        </View>
      </SafeAreaView>
    );
  }

  return (
    <SafeAreaView style={styles.container} edges={safeAreaEdges(embedded)}>
      {rankedTags.length > 0 && (
        <PracticeTagChips
          tags={rankedTags}
          selectedTagId={activeTag?.id ?? null}
          onSelect={handleSelectTag}
        />
      )}
      <StaleDataBanner
        visible={isError && hasCachedPractices}
        showWhenOffline={hasCachedPractices}
        onRetry={() => refetch()}
      />

      <FlashList
        data={listItems}
        // iOS 26 の浮いたタブバーの下に末尾が隠れないよう、OS に下端の余白を足させる
        contentInsetAdjustmentBehavior="automatic"
        renderItem={renderItem}
        keyExtractor={(item) => item.key}
        getItemType={(item) => item.type}
        contentContainerStyle={styles.listContent}
        refreshControl={
          <RefreshControl
            refreshing={isUserRefreshing}
            onRefresh={handleRefresh}
            colors={["#2563EB"]}
            tintColor="#2563EB"
          />
        }
        onEndReached={handleLoadMore}
        onEndReachedThreshold={0.5}
        ListEmptyComponent={
          <View style={styles.emptyContainer}>
            <Text style={styles.emptyText}>{t("practice.page.noMatchTitle")}</Text>
          </View>
        }
      />

      {/* 日付詳細モーダル（ダッシュボードと同一のDayDetailModal） */}
      {modalDate && (
        <DayDetailModal
          visible={showDayDetail}
          date={modalDate}
          entries={dayEntries}
          scope="practice"
          targetId={targetId}
          titleOverride={titleOverride}
          onClose={() => {
            setShowDayDetail(false);
            setModalDate(null);
            setTargetId(undefined);
            setTitleOverride(undefined);
          }}
          onEntryPress={handleEntryPress}
          onAddPractice={handleAddPractice}
          onAddRecord={handleAddRecord}
          onEditPractice={handleEditPractice}
          onDeletePractice={handleDeletePractice}
          onAddPracticeLog={handleAddPracticeLog}
          onEditPracticeLog={handleEditPracticeLog}
          onDeletePracticeLog={handleDeletePracticeLog}
          onEditRecord={handleEditRecord}
          onDeleteRecord={handleDeleteRecord}
          onEditEntry={handleEditEntry}
          onDeleteEntry={handleDeleteEntry}
          onAddEntry={handleAddEntry}
          onEditCompetition={handleEditCompetition}
          onDeleteCompetition={handleDeleteCompetition}
          isDeleting={isDeleting}
        />
      )}
    </SafeAreaView>
  );
};

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: "#F1F5F9",
  },
  listContent: {
    paddingTop: 2,
    paddingBottom: 16,
  },
  emptyContainer: {
    flex: 1,
    justifyContent: "center",
    alignItems: "center",
    padding: 40,
  },
  emptyText: {
    fontSize: 18,
    fontWeight: "600",
    color: "#6B7280",
    marginBottom: 8,
  },
});
