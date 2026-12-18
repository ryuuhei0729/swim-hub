import React, { useState, useMemo, useCallback, useEffect, useRef } from "react";
import { View, Text, StyleSheet, RefreshControl, Alert } from "react-native";
import { FlashList } from "@shopify/flash-list";
import { SafeAreaView, type Edge } from "react-native-safe-area-context";
import { useNavigation } from "@react-navigation/native";
import type { NativeStackNavigationProp } from "@react-navigation/native-stack";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { parseISO, isValid } from "date-fns";
import { useTranslation } from "react-i18next";
import { useAuth } from "@/contexts/AuthProvider";
import { useRecordsQuery, useDeleteRecordMutation } from "@apps/shared/hooks/queries/records";
import { recordKeys } from "@apps/shared/hooks/queries/keys";
import { useRecordFeedbackSummariesQuery } from "@apps/shared/hooks/queries/recordFeedbacks";
import { toUserFacingMessage } from "@apps/shared/utils/userFacingError";
import { StandaloneRecordDetailModal } from "@/components/records";
import { CompetitionRow, EventRecordRow } from "@/components/records/RecordListRows";
import { RECORD_LIST_SIDE_MARGIN } from "@/components/records/recordListLayout";
import { RecordEventChips, RecordEventSheet } from "@/components/records/RecordEventPicker";
import { RecordEventFilters, RecordEventSummary } from "@/components/records/RecordEventSummary";
import { ListMonthHeader, ListSectionHeader } from "@/components/ui/DateGroupedList";
import {
  buildEventHistory,
  buildRecordListItems,
  getRecordDate,
  groupRecordsByCompetition,
  rankEventsByCount,
  type PoolFilter,
  type RecordListItem,
} from "@/utils/recordList";
import {
  buildEntryOnlyItems,
  type EntryOnlyEntryRow,
  type EntryOnlyItem,
} from "@/utils/entryOnlyFilter";
import { ErrorView } from "@/components/layout/ErrorView";
import { StaleDataBanner } from "@/components/layout/StaleDataBanner";
import { RecordListSkeleton } from "@/components/ui/ScreenSkeletons";
import { ListItemEnter, useListEnterOnce } from "@/components/ui/ListItemEnter";
import { DayDetailModal } from "@/components/calendar";
import { useDayEntriesQuery } from "@/hooks/useDayEntriesQuery";
import { useDayDetailHandlers } from "@/hooks/useDayDetailHandlers";
import type { MainStackParamList, RecordsOpenRecordRequest } from "@/navigation/types";
import type { RecordWithDetails } from "@swim-hub/shared/types";
import { useRefreshOnFocus } from "@/hooks/useRefreshOnFocus";
import { usePullToRefresh } from "@/hooks/usePullToRefresh";

type RecordsScreenNavigationProp = NativeStackNavigationProp<MainStackParamList>;

// 一覧の初期表示件数 (種目を選んでいないときは大会の数、選んだときは記録の件数)、
// および「もっと見る」(onEndReached)1回あたりの増分
const PAGE_INCREMENT = 20;

/** FlashList に渡す行 */
type RecordsScreenItem =
  | RecordListItem
  | { type: "eventSummary"; key: string }
  | { type: "year"; key: string; year: string }
  | {
      type: "eventRow";
      key: string;
      record: RecordWithDetails;
      isFirst: boolean;
      isLast: boolean;
    };

/**
 * 大会記録一覧画面 (2026-12-03 ユーザーと決めた形。utils/recordList.ts の冒頭も参照)
 * - 上の種目のボタン: 全期間で泳いだ回数が多い種目、右端に「その他」(シートで全種目)。
 *   選んでいるボタンをもう一度押すと解除する (「すべて」のボタンは置かない)
 * - 種目を選んでいないとき: 月の見出しの下に 1 大会 1 行。エントリー済みで記録がまだ無い大会も同じ並び
 * - 種目を選んだとき: 種目のボタンの下に水路の切り替え (全て / 短水路 / 長水路) を固定し、
 *   自己ベスト (水路を絞ったときは 1 年前からの差も) と、その種目の記録 (リレーは R) を新しい順に
 * サーバーからは十分大きい件数(pageSize=1000)を一括取得し、まとめ方と表示件数はクライアント側で処理する。
 */
export interface RecordsScreenProps {
  /**
   * 指定された記録の詳細 (カードをタップしたときと同じ画面) を開く要求。
   * ダッシュボードの FB 受信ポップアップ「記録画面へ」とお知らせ画面の FB の行から大会タブ経由で渡される
   */
  openRecordRequest?: RecordsOpenRecordRequest;
  /** openRecordRequest を処理したら呼ぶ (呼び出し側がパラメータを消す) */
  onOpenRecordRequestHandled?: () => void;
}

/** 上・左右の安全領域は TabNavigator の共通ヘッダー (TabScreenFrame) が取る */
const safeAreaEdges: Edge[] = [];

export const RecordsScreen: React.FC<RecordsScreenProps> = ({
  openRecordRequest,
  onOpenRecordRequestHandled,
}) => {
  const navigation = useNavigation<RecordsScreenNavigationProp>();
  const { supabase, user } = useAuth();
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const [displayCount, setDisplayCount] = useState(PAGE_INCREMENT);
  // 選んでいる種目 (null は選んでいない) と、種目を選んだときの水路の絞り込み (最初は全て)
  const [selectedStyleId, setSelectedStyleId] = useState<number | null>(null);
  const [poolFilter, setPoolFilter] = useState<PoolFilter>("all");
  // 「引き継ぎ」のチェック。付けるとリレーの引き継ぎの記録だけ、外すと個人の記録だけ (既定は外す)
  const [relayOnly, setRelayOnly] = useState(false);
  const [isEventSheetOpen, setIsEventSheetOpen] = useState(false);
  // 「1 年前の自己ベスト」の基準日。画面を開いた日で固定する
  const [today] = useState(() => new Date());

  // 行タップで開く日付詳細モーダル（ダッシュボードと同一のDayDetailModal）
  const [modalDate, setModalDate] = useState<Date | null>(null);
  const [showDayDetail, setShowDayDetail] = useState(false);
  // タップした記録1件(またはエントリー済みの大会1件)のみに絞り込むための対象id/見出し
  // (大会タブ経由の1件モード)
  const [targetId, setTargetId] = useState<string | undefined>(undefined);
  const [targetRecordId, setTargetRecordId] = useState<string | undefined>(undefined);
  const [titleOverride, setTitleOverride] = useState<string | undefined>(undefined);

  // 大会未紐付けレコード（一括入力）単体の詳細モーダル
  const [standaloneRecord, setStandaloneRecord] = useState<RecordWithDetails | null>(null);
  const [isDeletingStandalone, setIsDeletingStandalone] = useState(false);

  // 大会記録データ取得: 絞り込み/並べ替え/表示件数は全てクライアント側で処理するため
  // 十分大きい件数(pageSize=1000)を一括取得する。
  // startDate/endDate は渡さない (web CompetitionClient と同型)。RecordAPI.getRecords の
  // 期間フィルタは大会日ではなく records.created_at に効くため、endDate="今日" を渡すと
  // 'YYYY-MM-DD' が当日 00:00 UTC (= JST 09:00) に解釈され、今日登録した記録が
  // サーバー側で除外されて一覧に永久に出てこない (翌日まで) 不具合になる。
  const {
    records = [],
    isLoading,
    isError,
    error,
    refetch,
  } = useRecordsQuery(supabase, {
    pageSize: 1000,
    enableRealtime: true,
  });

  // ---------------------------------------------------------------------------
  // エントリー済み（記録未登録）の大会一覧（T-1）
  // records に載らない「エントリー済みだが記録がまだ無い」大会を web と同じ粒度
  // (大会単位で1件でも記録があれば除外) で別途取得する。
  // ---------------------------------------------------------------------------
  const {
    data: entryOnlyItems = [],
    isError: isEntryOnlyError,
    refetch: refetchEntryOnly,
  } = useQuery({
    queryKey: ["entryOnlyItems", user?.id],
    queryFn: async (): Promise<EntryOnlyItem[]> => {
      if (!user) return [];

      type EntryRowRaw = {
        id: string;
        style_id: number | null;
        entry_time: number | null;
        competition_id: string;
        style: { id: number; name_jp: string } | null;
        competition: {
          id: string;
          title: string | null;
          date: string;
          place: string | null;
          pool_type: number;
          team_id: string | null;
          team: { name: string } | null;
        } | null;
      };

      const [{ data: entryRows, error: entryError }, { data: recordRows, error: recordError }] =
        await Promise.all([
          supabase
            .from("entries")
            .select(
              `
              id, style_id, entry_time, competition_id,
              style:styles(id, name_jp),
              competition:competitions(id, title, date, place, pool_type, team_id, team:teams(name))
            `,
            )
            .eq("user_id", user.id),
          supabase.from("records").select("competition_id").eq("user_id", user.id),
        ]);

      if (entryError) throw entryError;
      if (recordError) throw recordError;

      const rows: EntryOnlyEntryRow[] = ((entryRows ?? []) as unknown as EntryRowRaw[]).map(
        (row) => ({
          id: row.id,
          competitionId: row.competition_id,
          styleId: row.style_id,
          styleName: row.style?.name_jp ?? null,
          entryTime: row.entry_time,
          competition: row.competition
            ? {
                id: row.competition.id,
                title: row.competition.title,
                date: row.competition.date,
                place: row.competition.place,
                poolType: row.competition.pool_type,
                teamId: row.competition.team_id,
                teamName: row.competition.team?.name ?? null,
              }
            : null,
        }),
      );

      const recordedCompetitionIds = new Set(
        ((recordRows ?? []) as Array<{ competition_id: string | null }>)
          .map((r) => r.competition_id)
          .filter((id): id is string => !!id),
      );

      return buildEntryOnlyItems(
        rows,
        recordedCompetitionIds,
        new Date(),
        t("competition.client.competitionFallback"),
      );
    },
    enabled: !!user,
  });

  // エントリー済み(記録未登録)セクションのカードタップ:
  // 記録カードと同じく該当日の DayDetailModal(ダッシュボードと同一)を開く。
  // 編集/削除/「大会記録を追加」導線もダッシュボードと同じものが使える。
  const handleEntryOnlyPress = useCallback((item: EntryOnlyItem) => {
    const parsedDate = parseISO(item.date);
    if (!isValid(parsedDate)) return;
    setModalDate(parsedDate);
    setTargetId(item.competitionId);
    setTargetRecordId(undefined);
    setTitleOverride(item.competitionName);
    setShowDayDetail(true);
  }, []);

  // ---------------------------------------------------------------------------
  // 一覧の組み立て
  // ---------------------------------------------------------------------------
  // 上の種目のボタン・「その他」のシート (全期間で個人で泳いだ回数が多い順。リレーの引き継ぎは数えず、
  // 引き継ぎでしか泳いでいない種目はその後ろ)
  const events = useMemo(() => rankEventsByCount(records), [records]);
  // 選んでいた種目の記録が無くなった (削除など) ら、種目を選んでいない一覧に戻す
  const selectedEvent = useMemo(
    () => events.find((event) => event.styleId === selectedStyleId) ?? null,
    [events, selectedStyleId],
  );

  const competitionGroups = useMemo(
    () => groupRecordsByCompetition(records, entryOnlyItems),
    [records, entryOnlyItems],
  );
  const eventHistory = useMemo(
    () =>
      selectedEvent
        ? buildEventHistory(records, selectedEvent.styleId, poolFilter, relayOnly, today)
        : null,
    [records, selectedEvent, poolFilter, relayOnly, today],
  );
  // 「全て」のときに並べる、長水路と短水路それぞれの自己ベスト
  const poolHistories = useMemo(
    () =>
      selectedEvent
        ? {
            long: buildEventHistory(records, selectedEvent.styleId, 1, relayOnly, today),
            short: buildEventHistory(records, selectedEvent.styleId, 0, relayOnly, today),
          }
        : null,
    [records, selectedEvent, relayOnly, today],
  );
  const totalCount = eventHistory ? eventHistory.records.length : competitionGroups.length;

  // 「もっと見る」(FlashList onEndReached): displayCount 件 (大会の数 / 記録の件数) だけ表示する
  const listItems = useMemo((): RecordsScreenItem[] => {
    if (!eventHistory) return buildRecordListItems(competitionGroups.slice(0, displayCount));
    const rows = eventHistory.records.slice(0, displayCount);
    const items: RecordsScreenItem[] = [{ type: "eventSummary", key: "event-summary" }];
    rows.forEach((record, index) => {
      const year = getRecordDate(record).slice(0, 4);
      const prevYear = index > 0 ? getRecordDate(rows[index - 1]!).slice(0, 4) : null;
      const nextYear = index < rows.length - 1 ? getRecordDate(rows[index + 1]!).slice(0, 4) : null;
      if (year !== prevYear) items.push({ type: "year", key: `year-${year}`, year });
      items.push({
        type: "eventRow",
        key: `event-row-${record.id}`,
        record,
        isFirst: year !== prevYear,
        isLast: year !== nextYear,
      });
    });
    return items;
  }, [eventHistory, competitionGroups, displayCount]);

  const handleSelectEvent = useCallback(
    (styleId: number | null) => {
      setSelectedStyleId(styleId);
      setPoolFilter("all");
      // 「引き継ぎ」は外した状態で始める。引き継ぎでしか泳いでいない種目だけは付けた状態で始める
      const event = events.find((e) => e.styleId === styleId);
      setRelayOnly(!!event && event.count === 0);
      setDisplayCount(PAGE_INCREMENT);
      setIsEventSheetOpen(false);
    },
    [events],
  );

  const handlePoolFilterChange = useCallback((value: PoolFilter) => {
    setPoolFilter(value);
    setDisplayCount(PAGE_INCREMENT);
  }, []);

  const handleRelayOnlyChange = useCallback((value: boolean) => {
    setRelayOnly(value);
    setDisplayCount(PAGE_INCREMENT);
  }, []);

  // 選択した日付のカレンダーエントリー（DayDetailModal表示用）
  const {
    data: dayEntries = [],
    isLoading: isDayEntriesLoading,
    isError: isDayEntriesError,
    refetch: refetchDayEntries,
  } = useDayEntriesQuery(supabase, modalDate);

  // この画面と子孫(CompetitionRow配下のBestTimeBadgeが保持するuseListBestCandidatesQuery)が
  // 依存する全クエリを尽くす。ベスト候補クエリは (userId, styleId, isRelaying, poolType) の
  // 組み合わせごとに queryKey が分かれ画面側からは個々の filters を再現できないため、
  // recordKeys.bestCandidates() の前方一致で invalidate する
  const refreshAll = useCallback(async () => {
    await Promise.allSettled([
      refetch(),
      refetchEntryOnly(),
      refetchDayEntries(),
      queryClient.invalidateQueries({ queryKey: recordKeys.bestCandidates() }),
    ]);
  }, [refetch, refetchEntryOnly, refetchDayEntries, queryClient]);

  // タブ遷移時にデータ再取得
  useRefreshOnFocus(refreshAll);

  // プルリフレッシュ処理
  const { refreshing, handleRefresh } = usePullToRefresh(refreshAll);

  // 無限スクロール(displayCount を増やすのみ。ネットワーク再フェッチは行わない)。
  // 既に全件表示済みの場合は onEndReached の連続発火で無駄な再レンダーを起こさないよう
  // ガードする
  const handleLoadMore = useCallback(() => {
    if (displayCount >= totalCount) return;
    setDisplayCount((count) => count + PAGE_INCREMENT);
  }, [displayCount, totalCount]);

  // 削除/変更後は一覧とモーダルの両方を再取得する(エントリー済み(記録未登録)セクションも対象)
  const refetchAfterMutation = useCallback(() => {
    refetch();
    refetchEntryOnly();
    refetchDayEntries();
  }, [refetch, refetchEntryOnly, refetchDayEntries]);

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

  // 記録アイテムのタップ処理
  // - 大会に紐づく記録: 該当日の DayDetailModal(calendar_view 単位)を開く
  // - 大会未紐付けレコード（一括入力。competition が存在しない）: 単体の詳細モーダルを開く。
  //   calendar_view には現れないため created_at 等へフォールバックしない
  const handleRecordPress = useCallback(
    (record: RecordWithDetails) => {
      if (!record.competition) {
        setStandaloneRecord(record);
        return;
      }
      const dateStr = record.competition.date;
      if (!dateStr) return;
      const parsedDate = parseISO(dateStr);
      if (!isValid(parsedDate)) return;
      setModalDate(parsedDate);
      setTargetId(record.competition.id);
      setTargetRecordId(record.id);
      setTitleOverride(record.competition.title || t("competition.client.competitionFallback"));
      setShowDayDetail(true);
    },
    [t],
  );

  // FB 受信ポップアップの「記録画面へ」: カードをタップしたときと同じ詳細を開く。
  // 一覧に載っている記録ならその記録で handleRecordPress を呼ぶ (読み込み待ちの間は保留)。
  // 一覧に無い (読み込み後も見つからない) ときは、要求に含まれる大会情報で DayDetailModal を開く
  const handledOpenRequestKeyRef = useRef<string | null>(null);
  useEffect(() => {
    if (!openRecordRequest) return;
    if (handledOpenRequestKeyRef.current === openRecordRequest.requestKey) return;
    const record = records.find((r) => r.id === openRecordRequest.recordId);
    if (!record && isLoading) return;

    handledOpenRequestKeyRef.current = openRecordRequest.requestKey;
    if (record) {
      handleRecordPress(record);
    } else if (openRecordRequest.competitionId && openRecordRequest.competitionDate) {
      const parsedDate = parseISO(openRecordRequest.competitionDate);
      if (isValid(parsedDate)) {
        setModalDate(parsedDate);
        setTargetId(openRecordRequest.competitionId);
        setTargetRecordId(openRecordRequest.recordId);
        setTitleOverride(
          openRecordRequest.competitionTitle || t("competition.client.competitionFallback"),
        );
        setShowDayDetail(true);
      }
    }
    onOpenRecordRequestHandled?.();
  }, [openRecordRequest, records, isLoading, handleRecordPress, onOpenRecordRequestHandled, t]);

  // 大会未紐付けレコードの削除（ダッシュボードと同一の Alert.alert 確認、Platform分岐なし）
  const deleteStandaloneRecordMutation = useDeleteRecordMutation(supabase);
  const handleDeleteStandaloneRecord = useCallback(
    (recordId: string) => {
      Alert.alert(
        t("dashboard.mobile.deletePracticeConfirmTitle"),
        t("dashboard.mobile.deleteRecordConfirmMessage"),
        [
          { text: t("common.cancel"), style: "cancel" },
          {
            text: t("dashboard.mobile.deleteButton"),
            style: "destructive",
            onPress: async () => {
              setIsDeletingStandalone(true);
              try {
                await deleteStandaloneRecordMutation.mutateAsync(recordId);
                setStandaloneRecord(null);
                refetch();
              } catch (error) {
                console.error("削除エラー:", error);
                Alert.alert(
                  t("common.error"),
                  toUserFacingMessage(error, t("dashboard.mobile.deleteFailed")),
                  [{ text: "OK" }],
                );
              } finally {
                setIsDeletingStandalone(false);
              }
            },
          },
        ],
      );
    },
    [deleteStandaloneRecordMutation, refetch, t],
  );

  // 大会未紐付けレコードの編集: 大会が無いので CompetitionTabForm は使わず、
  // 単体レコード編集の既存パス(RecordForm、competitionId を渡さない編集モード)へ遷移する
  const handleEditStandaloneRecord = useCallback(
    (record: RecordWithDetails) => {
      setStandaloneRecord(null);
      navigation.navigate("RecordForm", { recordId: record.id });
    },
    [navigation],
  );

  // アイテムをレンダリング（メモ化）
  // ベストバッジは CompetitionRow 内 BestTimeBadge が「記録日時点で自己ベストだったか」を
  // 判定する（判定完了まで非表示）。候補取得は種目グループ単位の共有キャッシュクエリ
  // (useListBestCandidatesQuery) に集約されるため、行ごとのクエリは発行されない
  // 一覧が初めてデータ付きで出るときだけ、行を時間差でふわっと出す
  const listEnterEnabled = useListEnterOnce(!isLoading && records.length > 0);

  // 記録カードの「FB n件」表示。FB が付くのはチーム記録 (team_id あり) だけ
  const teamRecordIds = useMemo(
    () => records.filter((r) => !!r.team_id).map((r) => r.id),
    [records],
  );
  const { data: feedbackSummaries } = useRecordFeedbackSummariesQuery(
    supabase,
    teamRecordIds,
    user?.id,
  );

  const renderItem = useCallback(
    ({ item, index }: { item: RecordsScreenItem; index: number }) => {
      switch (item.type) {
        case "month":
          return <ListMonthHeader month={item.month} style={styles.listHeader} />;
        case "competition":
          return (
            <ListItemEnter index={index} enabled={listEnterEnabled}>
              <CompetitionRow
                group={item.group}
                isFirstInMonth={item.isFirstInMonth}
                isLastInMonth={item.isLastInMonth}
                feedbackSummaries={feedbackSummaries}
                onRecordPress={handleRecordPress}
                onEntryPress={handleEntryOnlyPress}
              />
            </ListItemEnter>
          );
        case "eventSummary":
          return eventHistory && poolHistories ? (
            <RecordEventSummary
              pool={poolFilter}
              relayOnly={relayOnly}
              history={eventHistory}
              longHistory={poolHistories.long}
              shortHistory={poolHistories.short}
              today={today}
            />
          ) : null;
        case "year":
          return (
            <ListSectionHeader
              title={t("recordMobile.list.year", { year: item.year })}
              style={styles.listHeader}
            />
          );
        case "eventRow":
          return (
            <EventRecordRow
              record={item.record}
              isFirst={item.isFirst}
              isLast={item.isLast}
              onRecordPress={handleRecordPress}
            />
          );
      }
    },
    [
      listEnterEnabled,
      feedbackSummaries,
      handleRecordPress,
      handleEntryOnlyPress,
      eventHistory,
      poolHistories,
      poolFilter,
      relayOnly,
      today,
      t,
    ],
  );

  // 再取得に失敗しても、前回取得した記録があれば全画面エラーにせず表示を続ける
  const hasCachedRecords = records.length > 0;

  // エラー状態 (表示できるデータが無いときだけ全画面エラーにする)
  if (isError && error && !hasCachedRecords) {
    return (
      <SafeAreaView style={styles.container} edges={safeAreaEdges}>
        <ErrorView
          message={error.message || t("recordMobile.fetchFailed")}
          error={error}
          onRetry={() => refetch()}
          fullScreen
        />
      </SafeAreaView>
    );
  }

  // ローディング状態（初回のみ）
  if (isLoading && records.length === 0) {
    return (
      <SafeAreaView style={styles.container} edges={safeAreaEdges}>
        <RecordListSkeleton />
      </SafeAreaView>
    );
  }

  return (
    <SafeAreaView style={styles.container} edges={safeAreaEdges}>
      {events.length > 0 && (
        <RecordEventChips
          events={events}
          selectedStyleId={selectedEvent?.styleId ?? null}
          onSelect={handleSelectEvent}
          onOpenMore={() => setIsEventSheetOpen(true)}
        />
      )}
      {/* 種目を選んだときの水路の切り替えと「引き継ぎ」のチェック。種目のボタンと一緒に一覧の上に固定する */}
      {selectedEvent && (
        <RecordEventFilters
          pool={poolFilter}
          onPoolChange={handlePoolFilterChange}
          relayOnly={relayOnly}
          onRelayOnlyChange={handleRelayOnlyChange}
        />
      )}
      {/* エントリー済み(記録未登録)の大会が取れなかったときも、一覧から黙って消えないようここで知らせる */}
      <StaleDataBanner
        visible={(isError && hasCachedRecords) || isEntryOnlyError}
        showWhenOffline={hasCachedRecords}
        onRetry={() => {
          void refetch();
          void refetchEntryOnly();
        }}
      />

      <FlashList
        data={listItems}
        // iOS 26 の浮いたタブバーの下に末尾が隠れないよう、OS に下端の余白を足させる
        contentInsetAdjustmentBehavior="automatic"
        keyExtractor={(item) => item.key}
        getItemType={(item) => item.type}
        renderItem={renderItem}
        // FB 件数の取得が終わったら行を描き直す
        extraData={feedbackSummaries}
        contentContainerStyle={styles.listContent}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={handleRefresh}
            colors={["#2563EB"]}
            tintColor="#2563EB"
          />
        }
        onEndReached={handleLoadMore}
        onEndReachedThreshold={0.5}
        ListEmptyComponent={
          <View style={styles.emptyContainer}>
            <Text style={styles.emptyText}>{t("recordMobile.noRecords")}</Text>
          </View>
        }
      />

      {/* 「その他」の種目のシート */}
      <RecordEventSheet
        isOpen={isEventSheetOpen}
        onClose={() => setIsEventSheetOpen(false)}
        events={events}
        selectedStyleId={selectedEvent?.styleId ?? null}
        onSelect={handleSelectEvent}
      />

      {/* 日付詳細モーダル（ダッシュボードと同一のDayDetailModal） */}
      {modalDate && (
        <DayDetailModal
          visible={showDayDetail}
          date={modalDate}
          entries={dayEntries}
          scope="competition"
          targetId={targetId}
          targetRecordId={targetRecordId}
          titleOverride={titleOverride}
          isLoading={isDayEntriesLoading}
          isError={isDayEntriesError}
          onRetry={refetchDayEntries}
          onClose={() => {
            setShowDayDetail(false);
            setModalDate(null);
            setTargetId(undefined);
            setTargetRecordId(undefined);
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

      {/* 大会未紐付けレコード（一括入力）単体の詳細モーダル */}
      <StandaloneRecordDetailModal
        visible={!!standaloneRecord}
        record={standaloneRecord}
        onClose={() => setStandaloneRecord(null)}
        onEdit={handleEditStandaloneRecord}
        onDelete={handleDeleteStandaloneRecord}
        isDeleting={isDeletingStandalone}
      />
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
  // 月・年の見出しを、左右を詰めた記録のカードの端に合わせる (共通の見出しはカードの端 + 2)
  listHeader: {
    marginHorizontal: RECORD_LIST_SIDE_MARGIN + 2,
  },
  emptyContainer: {
    padding: 40,
    alignItems: "center",
  },
  emptyText: {
    fontSize: 16,
    color: "#6B7280",
  },
});
