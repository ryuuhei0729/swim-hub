"use client";

import React, { useState, useMemo, useEffect, useLayoutEffect, useRef, useTransition } from "react";
import { useSearchParams } from "next/navigation";
import { useTranslations } from "next-intl";
import { TrophyIcon } from "@heroicons/react/24/outline";
import Button from "@/components/ui/Button";
import { ListCard, ListMonthHeader, ListSectionHeader, groupByMonth } from "@/components/history/DateGroupedList";
import { CompetitionRow, EventRecordRow } from "../_components/RecordListRows";
import { RecordEventChips, RecordEventSheet } from "../_components/RecordEventPicker";
import { RecordEventFilters, RecordEventSummary } from "../_components/RecordEventSummary";
import CompetitionTabModal from "@/components/forms/CompetitionTabModal";
import CompetitionDetailModal from "../_components/CompetitionDetailModal";
import RecordDetailModal from "../_components/RecordDetailModal";
import RecordLogForm from "@/components/forms/RecordLogForm";
import type { RecordLogFormData } from "@/components/forms/record-log/types";
import { parseISO, startOfDay } from "date-fns";
import { useQuery } from "@tanstack/react-query";
import { useAuth } from "@/contexts";
import {
  useRecordsQuery,
  useCreateRecordMutation,
  useUpdateRecordMutation,
  useDeleteRecordMutation,
  useCreateCompetitionMutation,
  useUpdateCompetitionMutation,
  useDeleteCompetitionMutation,
  useCreateSplitTimesMutation,
  useReplaceSplitTimesMutation,
} from "@apps/shared/hooks/queries/records";
import type { Record, Competition, RecordWithDetails, Style } from "@apps/shared/types";
import { EntryAPI } from "@apps/shared/api/entries";
import { RecordAPI } from "@apps/shared/api/records";
import { useRecordFeedbackSummaries } from "@/components/record-feedback/useRecordFeedbackSummaries";
import { toUserFacingMessage } from "@apps/shared/utils/userFacingError";
import { useCompetitionStore } from "@/stores/competition/competitionStore";
import type { EditingData } from "@/stores/types";
import type { GalleryImage } from "@/components/ui/ImageGallery";
import { useCompetitionTabSave } from "@/hooks/useCompetitionTabSave";
import { getEntryDataListForRecord } from "@/utils/getEntryDataListForRecord";
import {
  buildEntryOnlyItems,
  type EntryOnlyEntryRow,
  type EntryOnlyItem,
} from "@apps/shared/utils/entryOnlyFilter";
import {
  buildEventHistory,
  getRecordDate,
  groupRecordsByCompetition,
  rankEventsByCount,
  type PoolFilter,
} from "@apps/shared/utils/recordList";

interface CompetitionClientProps {
  styles: Style[];
}

type DetailSelection =
  | { mode: "record"; record: Record }
  | { mode: "entry"; item: EntryOnlyItem }
  | null;

// 一覧の初期表示件数 (種目を選んでいないときは大会の数、選んだときは記録の件数)、
// および「もっと見る」1回あたりの増分
const PAGE_INCREMENT = 20;

/**
 * 大会記録ページのインタラクティブ部分を担当するClient Component
 * 記録データはHydrationBoundaryでReact Queryキャッシュに注入済み
 *
 * 行クリック時の詳細/編集/削除 UI/UX はダッシュボード (DayDetailModal 系) と統一している。
 * - 詳細表示: CompetitionDetailModal (dashboard の CompetitionDetails / CompetitionWithEntry を再利用)
 * - 編集: dashboard と同じ CompetitionTabModal
 * - 削除確認: 大会・エントリーは dashboard と同じ DeleteConfirmModal (CompetitionDetailModal 内)、
 *   記録単位は CompetitionDetails 内の ConfirmDialog
 * - 記録カードから開いた詳細には押した記録1件だけを表示する(mobile の大会タブと同じ仕様)
 *
 * 一覧 (2026-12-06 mobile の大会タブ (RecordsScreen) に揃えた。shared の utils/recordList.ts も参照)
 * - 上の種目のボタン: 全期間で泳いだ回数が多い種目、右端に「その他」(シートで全種目)。
 *   選んでいるボタンをもう一度押すと解除する (「すべて」のボタンは置かない。並べ替え・絞り込みのシートは廃止した)
 * - 種目を選んでいないとき: 月の見出しの下に 1 大会 1 行。エントリー済みで記録がまだ無い大会も同じ並び
 * - 種目を選んだとき: 水路の切り替え (全て / 短水路 / 長水路) と「引き継ぎ」のチェック、
 *   自己ベスト (水路を絞ったときは 1 年前からの差も) と、その種目の記録 (リレーは R) を新しい順に
 */
export default function CompetitionClient({ styles }: CompetitionClientProps) {
  const { user, supabase } = useAuth();
  const t = useTranslations("competition");
  const tCommon = useTranslations("common");
  const tRecord = useTranslations("recordMobile");
  const [displayCount, setDisplayCount] = useState(PAGE_INCREMENT);
  const [_isPending, startTransition] = useTransition();

  // 選んでいる種目 (null は選んでいない) と、種目を選んだときの水路の絞り込み (最初は全て)
  const [selectedStyleId, setSelectedStyleId] = useState<number | null>(null);
  const [poolFilter, setPoolFilter] = useState<PoolFilter>("all");
  // 「引き継ぎ」のチェック。付けるとリレーの引き継ぎの記録だけ、外すと個人の記録だけ (既定は外す)
  const [relayOnly, setRelayOnly] = useState(false);
  const [isEventSheetOpen, setIsEventSheetOpen] = useState(false);
  // 「1 年前の自己ベスト」の基準日。画面を開いた日で固定する
  const [today] = useState(() => new Date());

  // Zustandストア（ダッシュボードと共通の useCompetitionStore。タブモーダル状態もここに集約されている）
  const {
    isOpen: isCompetitionTabModalOpen,
    activeTab: competitionActiveTab,
    editingData: tabEditingData,
    editingCompetitionId,
    selectedDate: tabSelectedDate,
    createdEntries,
    isLoading: isTabLoading,
    entryLocked,
    styles: storeStyles,
    openTabModal: openCompetitionTabModal,
    closeTabModal: closeCompetitionTabModal,
    closeAll: closeCompetitionStoreAll,
    setStyles: setStoreStyles,
    setLoading: setTabLoading,
    setEditingCompetitionId,
    setCreatedEntries,
  } = useCompetitionStore();

  // useCompetitionStore は Dashboard/practice/competition の3画面で共有される module-level singleton。
  // マウント時・アンマウント時にタブモーダル状態を必ず閉じておかないと、他画面で開いたまま
  // 遷移してきた場合に isOpen=true が残り、このページで意図せず TabModal が開いてしまう
  // (逆方向: このページで編集中に他画面へ遷移した場合の状態リークも防ぐ)。
  // 描画前(useLayoutEffect)でリセットすることで、古い TabModal が一瞬でも表示されるのを防ぐ。
  useLayoutEffect(() => {
    closeCompetitionStoreAll();
    return () => {
      closeCompetitionStoreAll();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // 詳細モーダルで表示中のアイテム（record 行 or entry-only 行）
  const [selection, setSelection] = useState<DetailSelection>(null);
  // 詳細モーダル内で記録を削除した際、CompetitionDetails (dashboard 由来) の内部フェッチを
  // 強制的にやり直させるための remount キー
  const [modalNonce, setModalNonce] = useState(0);

  // 大会に紐付いていない記録（一括ベストタイム入力等。competition が null）用の単体詳細/編集状態。
  // CompetitionDetailModal は competitionId でフェッチするため、competition_id が無い記録には使えない
  // (空フェッチで壊れたモーダルになる)。この場合はレコード単体の詳細/編集/削除パスに分岐する。
  const [standaloneRecord, setStandaloneRecord] = useState<Record | null>(null);
  const [standaloneEditRecord, setStandaloneEditRecord] = useState<Record | null>(null);

  // サーバー側から取得したデータをストアに設定（初回のみ）
  const initializedRef = React.useRef(false);
  if (!initializedRef.current) {
    setStoreStyles(styles);
    initializedRef.current = true;
  }

  // 大会記録を取得（HydrationBoundaryで注入済みキャッシュから取得 + リアルタイム更新）
  // 絞り込み/並べ替え/「もっと見る」は全て一覧側(クライアント)で行うため全件を取得する。
  // 既定の pageSize=20 は created_at 降順の先頭20件で切るため、登録が古い記録
  // (一括ベストタイム入力等)が一覧から欠落する。mobile RecordFormScreen と同じ十分大きい件数指定
  const {
    records = [],
    isLoading: loading,
    error,
    refetch,
  } = useRecordsQuery(supabase, { pageSize: 1000 });

  // ミューテーションフック
  const createRecordMutation = useCreateRecordMutation(supabase);
  const updateRecordMutation = useUpdateRecordMutation(supabase);
  const deleteRecordMutation = useDeleteRecordMutation(supabase);
  const createCompetitionMutation = useCreateCompetitionMutation(supabase);
  const updateCompetitionMutation = useUpdateCompetitionMutation(supabase);
  const deleteCompetitionMutation = useDeleteCompetitionMutation(supabase);
  const createSplitTimesMutation = useCreateSplitTimesMutation(supabase);
  const replaceSplitTimesMutation = useReplaceSplitTimesMutation(supabase);

  // サーバー側で取得した初期データとリアルタイム更新されたデータを統合
  // React Queryのキャッシュを使用
  const displayRecords = records;

  // ---------------------------------------------------------------------------
  // エントリー済み（記録未登録）の大会一覧（V-W-C05）
  // records に載らない「エントリー済みだが記録がまだ無い」大会をダッシュボードと同じ粒度
  // (大会単位で1件でも記録があれば除外) で別途取得する。
  // ---------------------------------------------------------------------------
  const { data: entryOnlyItems = [], refetch: refetchEntryOnly } = useQuery({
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

      return buildEntryOnlyItems(rows, recordedCompetitionIds, new Date(), t("client.competitionFallback"));
    },
    enabled: !!user,
  });

  // ---------------------------------------------------------------------------
  // 一覧の組み立て (mobile の RecordsScreen と同じ)
  // ---------------------------------------------------------------------------
  // useRecordsQuery の結果は大会・種目付き (RecordWithDetails) で取れている
  const detailedRecords = displayRecords as RecordWithDetails[];
  // 上の種目のボタン・「その他」のシート (全期間で個人で泳いだ回数が多い順。リレーの引き継ぎは数えず、
  // 引き継ぎでしか泳いでいない種目はその後ろ)
  const events = useMemo(() => rankEventsByCount(detailedRecords), [detailedRecords]);
  // 選んでいた種目の記録が無くなった (削除など) ら、種目を選んでいない一覧に戻す
  const selectedEvent = useMemo(
    () => events.find((event) => event.styleId === selectedStyleId) ?? null,
    [events, selectedStyleId],
  );

  const competitionGroups = useMemo(
    () => groupRecordsByCompetition(detailedRecords, entryOnlyItems),
    [detailedRecords, entryOnlyItems],
  );
  const eventHistory = useMemo(
    () =>
      selectedEvent
        ? buildEventHistory(detailedRecords, selectedEvent.styleId, poolFilter, relayOnly, today)
        : null,
    [detailedRecords, selectedEvent, poolFilter, relayOnly, today],
  );
  // 「全て」のときに並べる、長水路と短水路それぞれの自己ベスト
  const poolHistories = useMemo(
    () =>
      selectedEvent
        ? {
            long: buildEventHistory(detailedRecords, selectedEvent.styleId, 1, relayOnly, today),
            short: buildEventHistory(detailedRecords, selectedEvent.styleId, 0, relayOnly, today),
          }
        : null,
    [detailedRecords, selectedEvent, relayOnly, today],
  );
  const totalCount = eventHistory ? eventHistory.records.length : competitionGroups.length;

  // 「もっと見る」: displayCount 件 (大会の数 / 記録の件数) だけ表示する
  const visibleCompetitionMonths = useMemo(
    () => groupByMonth(competitionGroups.slice(0, displayCount), (group) => group.date),
    [competitionGroups, displayCount],
  );
  const visibleEventYears = useMemo(() => {
    if (!eventHistory) return [];
    const years: { year: string; records: RecordWithDetails[] }[] = [];
    for (const record of eventHistory.records.slice(0, displayCount)) {
      const year = getRecordDate(record).slice(0, 4);
      const last = years[years.length - 1];
      if (last && last.year === year) last.records.push(record);
      else years.push({ year, records: [record] });
    }
    return years;
  }, [eventHistory, displayCount]);

  const handleSelectEvent = (styleId: number | null) => {
    startTransition(() => {
      setSelectedStyleId(styleId);
      setPoolFilter("all");
      // 「引き継ぎ」は外した状態で始める。引き継ぎでしか泳いでいない種目だけは付けた状態で始める
      const event = events.find((e) => e.styleId === styleId);
      setRelayOnly(!!event && event.count === 0);
      setDisplayCount(PAGE_INCREMENT);
    });
    setIsEventSheetOpen(false);
  };

  const handlePoolFilterChange = (value: PoolFilter) => {
    setPoolFilter(value);
    setDisplayCount(PAGE_INCREMENT);
  };

  const handleRelayOnlyChange = (value: boolean) => {
    setRelayOnly(value);
    setDisplayCount(PAGE_INCREMENT);
  };

  // 表示中の記録のフィードバック件数 (チーム記録だけが FB を持てる)
  const visibleTeamRecordIds = useMemo(() => {
    const visible = eventHistory
      ? visibleEventYears.flatMap((year) => year.records)
      : visibleCompetitionMonths.flatMap((month) => month.items.flatMap((group) => group.records));
    return visible.filter((r) => r.team_id).map((r) => r.id);
  }, [eventHistory, visibleEventYears, visibleCompetitionMonths]);
  const feedbackSummaries = useRecordFeedbackSummaries(visibleTeamRecordIds);

  const handleLoadMore = () => {
    setDisplayCount((count) => count + PAGE_INCREMENT);
  };

  // 行クリック: ダッシュボードと同じ CompetitionDetails を表示する詳細モーダルを開く
  const handleViewRecord = (record: Record) => {
    setSelection({ mode: "record", record });
  };

  const handleViewEntryOnly = (item: EntryOnlyItem) => {
    setSelection({ mode: "entry", item });
  };

  const handleCloseDetailModal = () => {
    setSelection(null);
  };

  // 行クリック: 大会に紐付いている記録は CompetitionDetailModal、
  // 大会未紐付け(一括入力等)の記録はレコード単体の詳細モーダルへ分岐する。
  const handleRowClick = (record: Record) => {
    if (!record.competition) {
      setStandaloneRecord(record);
      return;
    }
    handleViewRecord(record);
  };

  // ---------------------------------------------------------------------------
  // ディープリンク: ダッシュボードのフィードバック通知「記録画面へ」から
  // /competition?recordId=...(&competitionId=...) で来たら、その記録のカードを
  // 押したときと同じ詳細モーダルを開く。開いたらクエリを消す (再読み込みで開き直さない)
  // ---------------------------------------------------------------------------
  const searchParams = useSearchParams();
  const deepLinkRecordId = searchParams?.get("recordId") ?? null;
  const handledDeepLinkRef = useRef<string | null>(null);
  useEffect(() => {
    if (!deepLinkRecordId || loading) return;
    if (handledDeepLinkRef.current === deepLinkRecordId) return;
    handledDeepLinkRef.current = deepLinkRecordId;

    const clearDeepLinkParams = () => {
      try {
        const url = new URL(window.location.href);
        url.searchParams.delete("recordId");
        url.searchParams.delete("competitionId");
        window.history.replaceState(window.history.state, "", url.toString());
      } catch {
        // URL を書き換えられなくてもモーダルは開けているので無視する
      }
    };

    const loaded = records.find((r: Record) => r.id === deepLinkRecordId);
    if (loaded) {
      handleRowClick(loaded);
      clearDeepLinkParams();
      return;
    }
    // 一覧に無い (読み込み範囲外など) ときは1件だけ取りに行く。
    // 処理済みの印は付けてあるので、records の更新で effect が再実行されても二重に開かない
    void new RecordAPI(supabase)
      .getRecordById(deepLinkRecordId)
      .then((fetched) => {
        if (fetched) handleRowClick(fetched as unknown as Record);
      })
      .catch((err) => {
        console.error("フィードバック通知からの記録の取得に失敗しました:", err);
      })
      .finally(clearDeepLinkParams);
    // handleRowClick は毎レンダー作り直されるが中身は state 更新だけなので依存に入れない
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [deepLinkRecordId, loading, records, supabase]);

  // 単体レコードの編集（CompetitionTabModal は大会本体が無いため使えない。
  // 旧 web と同じ単体レコード編集フォーム RecordLogForm を再利用する）
  const handleEditStandaloneRecord = () => {
    if (!standaloneRecord) return;
    setStandaloneEditRecord(standaloneRecord);
  };

  const handleCloseStandaloneEditForm = () => {
    setStandaloneEditRecord(null);
  };

  const handleStandaloneRecordSubmit = async (dataList: RecordLogFormData[]) => {
    if (!standaloneEditRecord) return;
    const formData = dataList[0];
    if (!formData) return;

    try {
      await updateRecordMutation.mutateAsync({
        id: standaloneEditRecord.id,
        updates: {
          style_id: parseInt(formData.styleId),
          time: formData.time,
          video_path: formData.videoPath || null,
          note: formData.note || null,
          is_relaying: formData.isRelaying || false,
          reaction_time:
            formData.reactionTime && formData.reactionTime.trim() !== ""
              ? parseFloat(formData.reactionTime)
              : null,
        },
      });

      // スプリットタイム更新（空配列でも常に呼び出して既存のスプリットタイムを削除可能にする）
      const splitTimesData = (formData.splitTimes || []).map((st) => ({
        distance: st.distance,
        split_time: st.splitTime,
      }));
      await replaceSplitTimesMutation.mutateAsync({
        recordId: standaloneEditRecord.id,
        splitTimes: splitTimesData,
      });

      setModalNonce((n) => n + 1);
      setStandaloneEditRecord(null);
      setStandaloneRecord(null);
      await refetch();
    } catch (err) {
      console.error("大会記録の保存に失敗しました:", err);
      throw err;
    }
  };

  // 単体レコードの削除（DeleteConfirmModal 経由。RecordDetailModal 内で呼ばれる）
  const handleDeleteStandaloneRecord = async () => {
    if (!standaloneRecord) return;
    try {
      await deleteRecordMutation.mutateAsync(standaloneRecord.id);
      setStandaloneRecord(null);
      await refetch();
    } catch (err) {
      console.error("大会記録の削除に失敗しました:", err);
    }
  };

  // React Query mutation状態から派生（手動のsetLoadingは不要）
  const isAnyMutating =
    createRecordMutation.isPending ||
    updateRecordMutation.isPending ||
    deleteRecordMutation.isPending ||
    createCompetitionMutation.isPending ||
    deleteCompetitionMutation.isPending ||
    createSplitTimesMutation.isPending ||
    replaceSplitTimesMutation.isPending;

  // 個人画面 (/competition) は team_id の有無から明示的に導出する (Sprint Contract 2)。
  // selection は現在編集/記録追加対象の大会 (新規作成時は未選択 = 個人扱いで true)。
  // 保存フック (親 basicData UPDATE のスキップ) と CompetitionTabModal (フィールド disable)
  // の両方に同じ値を渡し、判定基準を一本化する (Reviewer 指摘 F1-3)。
  const allowParentUpdate = !selection
    ? true
    : selection.mode === "record"
      ? (selection.record.competition as Competition)?.team_id == null
      : !selection.item.isTeamCompetition;

  // 大会タブモーダル一括保存（ダッシュボードと共通ロジック）
  const handleCompetitionTabSave = useCompetitionTabSave({
    supabase,
    user,
    styles: storeStyles.length > 0 ? storeStyles : styles,
    createCompetition: async (competition) => createCompetitionMutation.mutateAsync(competition),
    updateCompetition: async (id, updates) => updateCompetitionMutation.mutateAsync({ id, updates }),
    createRecord: async (record) => createRecordMutation.mutateAsync(record),
    updateRecord: async (id, updates) => updateRecordMutation.mutateAsync({ id, updates }),
    deleteRecord: async (id) => deleteRecordMutation.mutateAsync(id),
    deleteEntry: async (id) => {
      const entryAPI = new EntryAPI(supabase);
      await entryAPI.deleteEntry(id);
    },
    createSplitTimes: async (params) => createSplitTimesMutation.mutateAsync(params),
    replaceSplitTimes: async (params) => replaceSplitTimesMutation.mutateAsync(params),
    setCompetitionLoading: setTabLoading,
    setEditingCompetitionId,
    setCreatedEntries,
    closeCompetitionTabModal,
    onSaved: () => {
      setModalNonce((n) => n + 1);
      void refetchEntryOnly();
      refetch();
    },
    allowParentUpdate,
  });

  const buildCompetitionEditingData = (
    competitionId: string,
    competition:
      | {
          date: string;
          title?: string | null;
          place?: string | null;
          pool_type?: number | null;
        }
      | undefined,
    images?: GalleryImage[],
  ): EditingData =>
    ({
      id: competitionId,
      type: "competition",
      date: competition?.date || "",
      title: competition?.title || "",
      place: competition?.place || "",
      pool_type: competition?.pool_type ?? undefined,
      editData: images ? { images } : undefined,
    }) as EditingData;

  // 大会情報を編集（CompetitionTabModal の competition タブを開く）
  const handleEditCompetition = (images?: GalleryImage[]) => {
    if (!selection) return;
    const competition =
      selection.mode === "record" ? (selection.record.competition as Competition) : undefined;
    const competitionId =
      selection.mode === "record" ? selection.record.competition_id : selection.item.competitionId;
    const date =
      selection.mode === "record" ? competition?.date : selection.item.date;
    if (!competitionId || !date) return;
    const dateObj = startOfDay(parseISO(date));
    openCompetitionTabModal(
      dateObj,
      buildCompetitionEditingData(
        competitionId,
        selection.mode === "record"
          ? competition
          : {
              date: selection.item.date,
              title: selection.item.competitionName,
              place: selection.item.place,
              pool_type: selection.item.poolType,
            },
        images,
      ),
      "competition",
    );
  };

  // 記録タブを開く（追加・編集共通。CompetitionTabModal 側が competitionId から既存記録を再取得する）
  const handleOpenRecordTab = () => {
    if (!selection) return;
    const competitionId =
      selection.mode === "record" ? selection.record.competition_id : selection.item.competitionId;
    const date = selection.mode === "record" ? selection.record.competition?.date : selection.item.date;
    if (!competitionId || !date) return;
    const dateObj = startOfDay(parseISO(date));
    openCompetitionTabModal(
      dateObj,
      buildCompetitionEditingData(
        competitionId,
        selection.mode === "record"
          ? (selection.record.competition as Competition)
          : {
              date: selection.item.date,
              title: selection.item.competitionName,
              place: selection.item.place,
              pool_type: selection.item.poolType,
            },
      ),
      "record",
    );
  };

  // エントリータブを開く（entry モードのみ）
  const handleOpenEntryTab = () => {
    if (!selection || selection.mode !== "entry") return;
    const { item } = selection;
    const dateObj = startOfDay(parseISO(item.date));
    openCompetitionTabModal(
      dateObj,
      buildCompetitionEditingData(item.competitionId, {
        date: item.date,
        title: item.competitionName,
        place: item.place,
        pool_type: item.poolType,
      }),
      "entry",
    );
  };

  // 大会全体の削除（DeleteConfirmModal 経由で呼ばれる）
  const handleDeleteCompetition = async () => {
    if (!selection) return;
    const competitionId =
      selection.mode === "record" ? selection.record.competition_id : selection.item.competitionId;
    if (!competitionId) return;
    try {
      await deleteCompetitionMutation.mutateAsync(competitionId);
      setSelection(null);
      void refetchEntryOnly();
      await refetch();
    } catch (err) {
      console.error("大会の削除に失敗しました:", err);
    }
  };

  // 個別の大会記録削除（CompetitionDetails 内の確認ダイアログ経由で呼ばれる）。
  // 詳細は押した記録1件だけを表示しているため、その記録を消したら表示するものが無くなるので閉じる
  const handleDeleteRecord = async (recordId: string) => {
    try {
      await deleteRecordMutation.mutateAsync(recordId);
      if (selection?.mode === "record" && selection.record.id === recordId) {
        setSelection(null);
      } else {
        setModalNonce((n) => n + 1);
      }
      void refetchEntryOnly();
      await refetch();
    } catch (err) {
      console.error("大会記録の削除に失敗しました:", err);
    }
  };

  // エントリー削除（DeleteConfirmModal 経由で呼ばれる。entry モードのみ）
  const handleDeleteEntry = async (entryId: string) => {
    try {
      const entryAPI = new EntryAPI(supabase);
      await entryAPI.deleteEntry(entryId);
      setSelection(null);
      void refetchEntryOnly();
    } catch (err) {
      console.error("エントリーの削除に失敗しました:", err);
    }
  };

  if (loading || isAnyMutating) {
    return (
      <div className="space-y-6">
        <div className="bg-white rounded-lg shadow p-6">
          <h1 className="text-2xl font-bold text-gray-900 mb-4">{t("header.title")}</h1>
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

  // 生の Error (RPC の内部識別子文字列等) をそのまま表示すると情報露出になるため、
  // PracticeClient.tsx の delete ハンドラと同じ toUserFacingMessage() パターンに揃える。
  // UserFacingError でない限り fallback (汎用文言) に畳まれる。
  const rawError =
    error ||
    createRecordMutation.error ||
    updateRecordMutation.error ||
    deleteRecordMutation.error ||
    createCompetitionMutation.error ||
    deleteCompetitionMutation.error ||
    replaceSplitTimesMutation.error;
  const errorMessage = rawError
    ? toUserFacingMessage(rawError, t("errorPage.unknownError"))
    : null;

  if (errorMessage && !loading) {
    return (
      <div className="space-y-6">
        <div className="bg-white rounded-lg shadow p-6">
          <h1 className="text-2xl font-bold text-gray-900 mb-4">{t("header.title")}</h1>
          <div className="text-red-600">{t("error")}: {errorMessage}</div>
        </div>
      </div>
    );
  }

  const hasAnything = competitionGroups.length > 0;

  return (
    <div className="mx-auto max-w-3xl space-y-4 sm:space-y-6">
      {/* ヘッダー（デスクトップのみ） */}
      <div className="hidden lg:block bg-white rounded-lg shadow p-6">
        <h1 className="text-2xl font-bold text-gray-900 mb-2">{t("header.title")}</h1>
        <p className="text-gray-600">{t("header.description")}</p>
      </div>

      {!hasAnything ? (
        <div className="bg-white rounded-none sm:rounded-lg shadow p-12 text-center">
          <TrophyIcon className="mx-auto h-12 w-12 text-gray-400" />
          <h3 className="mt-2 text-sm font-medium text-gray-900">{t("empty.noRecordsTitle")}</h3>
          <p className="mt-1 text-sm text-gray-500">{t("empty.noRecordsDesc")}</p>
        </div>
      ) : (
        // スマホ幅はページの外枠 (DashboardLayout) が px-0 なので、ここで左右 16px 空ける
        <div className="px-4 sm:px-0" data-testid="competition-list">
          {events.length > 0 && (
            <RecordEventChips
              events={events}
              selectedStyleId={selectedEvent?.styleId ?? null}
              onSelect={handleSelectEvent}
              onOpenMore={() => setIsEventSheetOpen(true)}
            />
          )}

          {selectedEvent && eventHistory && poolHistories ? (
            // 種目を選んだとき: 水路と引き継ぎの絞り込み → 自己ベスト → 年ごとの記録
            <>
              <div className="mt-2.5">
                <RecordEventFilters
                  pool={poolFilter}
                  onPoolChange={handlePoolFilterChange}
                  relayOnly={relayOnly}
                  onRelayOnlyChange={handleRelayOnlyChange}
                />
              </div>
              <div className="mt-2.5">
                <RecordEventSummary
                  pool={poolFilter}
                  relayOnly={relayOnly}
                  history={eventHistory}
                  longHistory={poolHistories.long}
                  shortHistory={poolHistories.short}
                  today={today}
                />
              </div>
              {visibleEventYears.map(({ year, records: yearRecords }) => (
                <section key={year}>
                  <ListSectionHeader title={tRecord("list.year", { year })} />
                  <ListCard>
                    {yearRecords.map((record) => (
                      <EventRecordRow key={record.id} record={record} onRecordPress={handleRowClick} />
                    ))}
                  </ListCard>
                </section>
              ))}
            </>
          ) : (
            // 種目を選んでいないとき: 月の見出しの下に 1 大会 1 行
            visibleCompetitionMonths.map(({ month, items }) => (
              <section key={month}>
                <ListMonthHeader month={month} />
                <ListCard>
                  {items.map((group) => (
                    <CompetitionRow
                      key={group.key}
                      group={group}
                      feedbackSummaries={feedbackSummaries}
                      onRecordPress={handleRowClick}
                      onEntryPress={handleViewEntryOnly}
                    />
                  ))}
                </ListCard>
              </section>
            ))
          )}

          {totalCount > displayCount && (
            <div className="pt-4 pb-2 flex flex-col items-center gap-1">
              <Button variant="outline" onClick={handleLoadMore}>
                {tCommon("loadMore.button")}
              </Button>
              <span className="text-xs text-gray-500">
                {tCommon("loadMore.remaining", { n: totalCount - displayCount })}
              </span>
            </div>
          )}
        </div>
      )}

      {/* 「その他」の種目のシート */}
      <RecordEventSheet
        isOpen={isEventSheetOpen}
        onClose={() => setIsEventSheetOpen(false)}
        events={events}
        selectedStyleId={selectedEvent?.styleId ?? null}
        onSelect={handleSelectEvent}
      />

      {/* 詳細モーダル（dashboard の CompetitionDetails / CompetitionWithEntry / AttendanceModal / DeleteConfirmModal を再利用） */}
      {selection && (
        <CompetitionDetailModal
          key={
            selection.mode === "record"
              ? `record-${selection.record.competition_id}-${modalNonce}`
              : `entry-${selection.item.entryId}-${modalNonce}`
          }
          isOpen={!!selection}
          onClose={handleCloseDetailModal}
          mode={selection.mode}
          competitionId={
            selection.mode === "record"
              ? selection.record.competition_id || ""
              : selection.item.competitionId
          }
          competitionName={
            selection.mode === "record"
              ? (selection.record.competition as Competition)?.title || undefined
              : selection.item.competitionName
          }
          date={
            selection.mode === "record"
              ? (selection.record.competition as Competition)?.date || ""
              : selection.item.date
          }
          place={
            selection.mode === "record"
              ? (selection.record.competition as Competition)?.place || undefined
              : selection.item.place
          }
          poolType={
            selection.mode === "record"
              ? (selection.record.competition as Competition)?.pool_type
              : selection.item.poolType
          }
          isTeamCompetition={
            selection.mode === "record"
              ? (selection.record.competition as Competition)?.team_id != null
              : selection.item.isTeamCompetition
          }
          teamId={
            selection.mode === "record"
              ? (selection.record.competition as Competition)?.team_id
              : selection.item.teamId
          }
          teamName={selection.mode === "entry" ? selection.item.teamName : undefined}
          entryId={selection.mode === "entry" ? selection.item.entryId : undefined}
          styleId={selection.mode === "entry" ? selection.item.styleId : undefined}
          styleName={selection.mode === "entry" ? selection.item.styleName : undefined}
          entryTime={selection.mode === "entry" ? selection.item.entryTime : undefined}
          onEditCompetition={handleEditCompetition}
          onDeleteCompetition={handleDeleteCompetition}
          onOpenRecordTab={handleOpenRecordTab}
          onOpenEntryTab={handleOpenEntryTab}
          targetRecordId={selection.mode === "record" ? selection.record.id : undefined}
          onDeleteRecord={handleDeleteRecord}
          onDeleteEntry={handleDeleteEntry}
        />
      )}

      {/* タブモーダル: 大会 (dashboard と同じ CompetitionTabModal) */}
      <CompetitionTabModal
        isOpen={isCompetitionTabModalOpen}
        onClose={closeCompetitionTabModal}
        onSave={handleCompetitionTabSave}
        selectedDate={tabSelectedDate || new Date()}
        editingData={tabEditingData}
        editingCompetitionId={editingCompetitionId}
        styles={(storeStyles.length > 0 ? storeStyles : styles).map((s) => ({
          id: s.id.toString(),
          nameJp: s.name_jp,
          distance: s.distance,
        }))}
        existingEntries={getEntryDataListForRecord(tabEditingData, createdEntries)}
        isLoading={isTabLoading}
        initialTab={competitionActiveTab}
        entryLocked={entryLocked}
        allowParentUpdate={allowParentUpdate}
      />

      {/* 大会未紐付けレコード(一括ベストタイム入力等)の単体詳細モーダル */}
      {standaloneRecord && (
        <RecordDetailModal
          key={`standalone-${standaloneRecord.id}-${modalNonce}`}
          isOpen={!!standaloneRecord}
          onClose={() => setStandaloneRecord(null)}
          record={standaloneRecord}
          onEdit={handleEditStandaloneRecord}
          onDelete={handleDeleteStandaloneRecord}
        />
      )}

      {/* 大会未紐付けレコードの単体編集フォーム（CompetitionTabModal は大会本体が無いため使えない） */}
      <RecordLogForm
        isOpen={!!standaloneEditRecord}
        onClose={handleCloseStandaloneEditForm}
        onSubmit={handleStandaloneRecordSubmit}
        competitionId=""
        editData={
          standaloneEditRecord
            ? {
                id: standaloneEditRecord.id,
                styleId: standaloneEditRecord.style_id,
                time: standaloneEditRecord.time,
                isRelaying: standaloneEditRecord.is_relaying,
                splitTimes: standaloneEditRecord.split_times?.map((st) => ({
                  distance: st.distance,
                  splitTime: st.split_time,
                })),
                note: standaloneEditRecord.note ?? undefined,
                videoPath: standaloneEditRecord.video_path ?? undefined,
                reactionTime: standaloneEditRecord.reaction_time ?? undefined,
              }
            : null
        }
        isLoading={updateRecordMutation.isPending || replaceSplitTimesMutation.isPending}
        styles={(storeStyles.length > 0 ? storeStyles : styles).map((style) => ({
          id: style.id.toString(),
          nameJp: style.name_jp,
          distance: style.distance,
        }))}
      />
    </div>
  );
}
