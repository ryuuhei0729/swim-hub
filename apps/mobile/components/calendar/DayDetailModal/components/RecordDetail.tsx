import React, { useState, useMemo } from "react";
import { View, Text, Pressable, StyleSheet, ScrollView } from "react-native";
import { Image } from "expo-image";
import { Feather } from "@expo/vector-icons";
import { useTranslation } from "react-i18next";
import { useNavigation } from "@react-navigation/native";
import type { NativeStackNavigationProp } from "@react-navigation/native-stack";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useAuth } from "@/contexts/AuthProvider";
import {
  useInvalidateWhenChanged,
  useIsAwaitingFreshData,
} from "@/hooks/cachedQuery";
import { DAY_DETAIL_QUERY_OPTIONS, dayDetailKeys } from "@/hooks/dayDetailQueries";
import { useGalleryImages } from "@/hooks/useGalleryImages";
import { formatTime } from "@/utils/formatters";
import {
  calculateAllLapTimes,
  calculateRaceLapTimesTable,
  getLapIntervalsForRace,
} from "@/utils/lapTimeCalculator";
import BestTimeBadge from "@/components/records/BestTimeBadge";
import { localizedStyleName } from "@/utils/styleName";
import { VideoPlayer } from "@/components/shared/VideoPlayer";
import { ImageViewerModal } from "@/components/shared";
import { ShareCardModal } from "@/components/share";
import type { CompetitionShareData } from "@/components/share";
import { RecordAPI } from "@apps/shared/api/records";
import { formatDate } from "@apps/shared/utils/date";
import { useDateLocale } from "@/hooks/useDateLocale";
import type { CalendarItem } from "@apps/shared/types/ui";
import { hexToRgba, mixWithWhite, CALENDAR_COLOR_ALPHA } from "@apps/shared/utils/colorAlpha";
import { darkenHex } from "@/utils/colorTone";
import { AttendanceGroupModal } from "@/components/teams/AttendanceGroupModal";
import { RecordFeedbackRecordBadge } from "@/components/record-feedback/RecordFeedbackRecordBadge";
import { RecordFeedbackSection } from "@/components/record-feedback/RecordFeedbackSection";
import type { MainStackParamList } from "@/navigation/types";
import { styles } from "../styles";
import type { RecordDetailProps, RecordData } from "../types";
import { TeamRecordsButton } from "./TeamRecordsButton";
import { MoreActionsButton } from "@/components/ui/MoreActionsButton";

/** records テーブルから取得した行 (キャッシュにはこの形のまま持つ) */
interface RecordFromDB {
  id: string;
  time: number;
  reaction_time: number | null;
  is_relaying: boolean;
  note: string | null;
  style_id: number;
  video_path: string | null;
  video_thumbnail_path: string | null;
  team_id?: string | null;
  user_id?: string | null;
  style:
    | { id: number; name_jp: string; distance: number; style: string }
    | { id: number; name_jp: string; distance: number; style: string }[]
    | null;
  split_times?: Array<{ distance: number; split_time: number }> | null;
}

interface CompetitionRecordsData {
  imagePaths: string[];
  records: RecordFromDB[];
}

// DayDetailModal から渡ってくる未カスタマイズ時のフォールバック色 (旧デフォルト青)。
// この値と一致する場合は旧来のカード外枠色(#EFF6FF / #DBEAFE)をそのまま使い、
// 既存ユーザーの見た目をピクセル一致で維持する。
const LEGACY_COMPETITION_ACCENT = "#2563EB";
const LEGACY_WRAPPER_BACKGROUND = "#EFF6FF";
const LEGACY_WRAPPER_BORDER = "#DBEAFE";

/**
 * 個別記録カードコンポーネント（タブ付きスプリットタイム表示）
 * 大会未紐付けレコード（一括入力）単体の詳細表示（StandaloneRecordDetailModal）でも再利用する
 */
export const RecordCard: React.FC<{
  record: RecordData;
  splits: Array<{ distance: number; split_time: number }>;
  records: CalendarItem[];
  place?: string;
  poolType?: number;
  competitionId: string;
  /** 大会名（シェアカード用） */
  competitionName?: string;
  /** 識別色(記録色カスタマイズ)。未指定時は旧デフォルト青のまま(StandaloneRecordDetailModal 等の非対応呼び出し向け) */
  color?: string;
  onEditRecord?: (item: CalendarItem) => void;
  onDeleteRecord?: (recordId: string) => void;
  onClose?: () => void;
}> = ({
  record,
  splits,
  records,
  place,
  poolType,
  competitionId,
  competitionName,
  color = LEGACY_COMPETITION_ACCENT,
  onEditRecord,
  onDeleteRecord,
  onClose,
}) => {
  const { t } = useTranslation();
  const { supabase } = useAuth();
  const locale = useDateLocale();
  const [splitTab, setSplitTab] = useState<"race" | "all">("race");
  // チーム記録 (team_id あり) にだけフィードバックが付く
  const isTeamRecord = !!record.teamId;
  const [shareVisible, setShareVisible] = useState(false);
  const [shareData, setShareData] = useState<CompetitionShareData | null>(null);

  // 共有ボタン押下: previousBest を取得してシェアカードを開く（web CompetitionDetails.tsx の
  // share-record-button ハンドラと同一方針。取得失敗時は catch し、バッジ非表示のまま進める）
  const handleShare = async () => {
    const competitionDateRaw = records[0]?.date;
    // TODO(warning2) PM報告: poolType は RecordCard の optional prop。呼び出し元のうち
    // components/records/StandaloneRecordDetailModal.tsx は poolType を一切渡していない
    // (record.pool_type が実在するのに未配線)。大会未紐付けレコード(一括入力)を
    // このモーダルで共有すると、常に pool_type=0(短水路)として前回ベストタイムを検索する。
    // シェアバッジ表示のみで書き込みには関与しないため実害は表示の誤りに限られるが、
    // 挙動を変える判断はできないため現状維持で残す。
    const poolTypeNum = poolType ?? 0;
    let previousBest: number | undefined;
    let isFirstRecord = false;

    if (
      record.styleId != null &&
      !Number.isNaN(record.styleId) &&
      record.id &&
      competitionDateRaw
    ) {
      try {
        const prevBest = await new RecordAPI(supabase).getPreviousBestTime(
          record.styleId,
          poolTypeNum,
          record.id,
          record.isRelaying,
          competitionDateRaw,
        );
        if (prevBest === null) {
          isFirstRecord = true;
        } else {
          previousBest = prevBest;
        }
      } catch {
        // 取得失敗時はバッジ非表示のまま進める（初記録の誤表示防止。web と同一方針）
      }
    }

    setShareData({
      // 大会に紐づかない一括入力の記録 (大会名も日付も無い) は、「大会」ではなく「一括入力」と出す
      competitionName:
        competitionName ||
        (competitionDateRaw ? t("dashboard.competition.defaultName") : t("competition.client.bulkInputLabel")),
      date: competitionDateRaw ? formatDate(competitionDateRaw, "long", locale) : "",
      place: place || "",
      poolType: poolTypeNum === 1 ? "long" : "short",
      eventName: record.styleName,
      raceDistance: record.styleDistance,
      time: record.time,
      reactionTime: record.reactionTime ?? undefined,
      splitTimes: splits,
      isFirstRecord,
      previousBest,
    });
    setShareVisible(true);
  };
  // 未カスタマイズなら旧来のカード背景/枠線(styles.recordCard の静的 "#DBEAFE"/"#93C5FD")を
  // ピクセル一致で維持する。カスタム色時は「濃すぎる」フィードバックを受け、背景は入れ子
  // (competitionRecordContainer > recordCard)のため mixWithWhite(不透明)、枠線は
  // hexToRgba(半透明)にする(RecordDetail の外枠と同じ方針)。
  const isDefaultAccent = color === LEGACY_COMPETITION_ACCENT;
  const cardBackgroundColor = isDefaultAccent
    ? "#DBEAFE"
    : mixWithWhite(color, CALENDAR_COLOR_ALPHA.DAY_DETAIL_WRAPPER_BACKGROUND);
  const cardBorderColor = isDefaultAccent
    ? "#93C5FD"
    : hexToRgba(color, CALENDAR_COLOR_ALPHA.DAY_DETAIL_BORDER);

  // ゴールタイムを含む表示用スプリットデータ
  const displaySplitTimes = useMemo(() => {
    const sorted = [...splits].sort((a, b) => a.distance - b.distance);
    const base = sorted.map((st, i) => ({
      distance: st.distance,
      split_time: st.split_time,
      id: `split-${i}`,
    }));
    const raceDistance = record.styleDistance;
    if (raceDistance && record.time > 0) {
      const hasGoal = base.some((st) => st.distance === raceDistance);
      if (!hasGoal) {
        base.push({ distance: raceDistance, split_time: record.time, id: "goal" });
      }
    }
    return base;
  }, [splits, record.styleDistance, record.time]);

  // ラップの計算は記録フォームのラップ表示 (components/records/LapTimeDisplay) と同じ
  // utils/lapTimeCalculator を使う (web の LapTimeDisplay と同じ考え方。種目の距離に応じて
  // 25/50/100/200/400m の列を出す。1500m は 100m まで)
  const lapSplitPoints = useMemo(
    () => displaySplitTimes.map((st) => ({ distance: st.distance, splitTime: st.split_time })),
    [displaySplitTimes],
  );

  // 距離別Lapの各行 (25m刻みの距離ごとの Split と各間隔の Lap)
  const raceLapData = useMemo(() => {
    if (!record.styleDistance) return [];
    return calculateRaceLapTimesTable(lapSplitPoints, record.styleDistance);
  }, [lapSplitPoints, record.styleDistance]);

  // データが1つもない間隔は列ごと非表示
  const visibleLapIntervals = useMemo(() => {
    if (!record.styleDistance) return [];
    return getLapIntervalsForRace(record.styleDistance).filter((interval) =>
      raceLapData.some((row) => row.lapTimes[interval] != null),
    );
  }, [record.styleDistance, raceLapData]);

  // All Lap計算（各区間のラップ）
  const allLapTimes = useMemo(() => calculateAllLapTimes(lapSplitPoints), [lapSplitPoints]);

  // ベスト判定バッジ用の大会日 (複数日の大会でもその大会の開始日で判定する。web と同じ)
  const competitionDate = records[0]?.metadata?.competition?.date ?? records[0]?.date;

  // 編集 (「…」のメニューから)
  const handleEdit = () => {
    if (!onEditRecord) return;
    const firstCalendarRecord = records[0];
    const calendarItem: CalendarItem = {
      id: record.id,
      type: "record",
      date: firstCalendarRecord?.date || "",
      title: record.styleName,
      place,
      note: record.note || undefined,
      metadata: {
        record: {
          time: record.time,
          is_relaying: record.isRelaying,
          reaction_time: record.reactionTime,
          video_path: record.videoPath ?? undefined,
          video_thumbnail_path: record.videoThumbnailPath ?? undefined,
          style: {
            id: record.styleId.toString(),
            name_jp: record.styleName,
            distance: record.styleDistance,
          },
          competition_id: competitionId,
        },
        competition: firstCalendarRecord?.metadata?.competition,
        style: {
          id: record.styleId,
          name_jp: record.styleName,
          distance: record.styleDistance,
        },
        // PM報告(Warning2トリアージ): poolType は上の handleShare 同様
        // StandaloneRecordDetailModal.tsx 経由では undefined になり得る。ただし
        // その唯一の呼び出し元は onEditRecord={() => onEdit(record)} と自前の
        // record をそのまま使い、この calendarItem 引数を読まずに捨てているため
        // 現状は未消費(死んでいる)。onEditRecord の配線が将来変わると発火しうる
        // ため、挙動を変える判断はできず現状維持で残す。
        pool_type: poolType ?? 0,
      },
    };
    onEditRecord(calendarItem);
    onClose?.();
  };

  return (
    <View
      style={[styles.recordCard, { backgroundColor: cardBackgroundColor, borderColor: cardBorderColor }]}
    >
      {/* 記録内容カード */}
      <View style={[styles.recordContentCard, { borderColor: cardBorderColor }]}>
        {/* シェア・編集・削除ボタン（右上） */}
        <View style={styles.recordCardActions}>
          <View style={styles.recordCardActionsRow}>
            {/* 編集・共有・削除は「…」のメニューにまとめる (2026-12-04 ユーザー指定) */}
            <MoreActionsButton
              testID={`record-more-${record.id}`}
              actions={[
                ...(onEditRecord
                  ? [
                      {
                        key: "edit",
                        label: t("common.edit"),
                        icon: "edit-2" as const,
                        onPress: handleEdit,
                      },
                    ]
                  : []),
                {
                  key: "share",
                  label: t("common.share"),
                  icon: "share-2" as const,
                  accessibilityLabel: t("dashboard.competition.shareRecord"),
                  onPress: handleShare,
                },
                ...(onDeleteRecord
                  ? [
                      {
                        key: "delete",
                        label: t("common.delete"),
                        icon: "trash-2" as const,
                        destructive: true,
                        onPress: () => onDeleteRecord(record.id),
                      },
                    ]
                  : []),
              ]}
            />
          </View>
        </View>

        {/* 種目とタイム */}
        <View style={styles.recordInfoGrid}>
          <View style={styles.recordInfoRow}>
            <Text style={styles.recordInfoLabel}>{t("dashboard.dayDetail.recordStyleLabel")}</Text>
            <Text style={styles.recordStyleValue}>
              {record.styleName}
              {record.isRelaying && <Text style={styles.recordRelayBadge}> R</Text>}
            </Text>
          </View>
          <View style={styles.recordInfoRow}>
            <Text style={styles.recordInfoLabel}>{t("dashboard.dayDetail.recordTimeLabel")}</Text>
            <View style={styles.recordTimeContainer}>
              <Text style={styles.recordTimeValue}>{formatTime(record.time)}</Text>
              {/* ベスト判定バッジ (初・ベストとの差)。web の CompetitionDetails の RecordBestBadge と同じ判定 */}
              <BestTimeBadge
                recordId={record.id}
                styleId={record.styleId}
                currentTime={record.time}
                recordDate={competitionDate}
                poolType={poolType}
                isRelaying={record.isRelaying}
              />
              {record.reactionTime != null && typeof record.reactionTime === "number" && (
                <Text style={styles.recordReactionTimeInline}>
                  (RT {record.reactionTime.toFixed(2)})
                </Text>
              )}
            </View>
          </View>
          {/* FB 件数。右上のシェア・編集・削除ボタン (絶対配置) と重ならないよう、種目の行ではなく独立した行に置く */}
          {isTeamRecord && (
            <View style={styles.recordInfoRow}>
              <RecordFeedbackRecordBadge recordId={record.id} />
            </View>
          )}
        </View>
      </View>

      {/* スプリットタイム（タブ付き） — DBにsplitが存在する場合のみ表示 */}
      {splits.length > 0 && (
        <View style={splitStyles.splitSection}>
          {/* タブ */}
          <View style={splitStyles.tabRow}>
            <Pressable
              style={[splitStyles.tab, splitTab === "race" && splitStyles.tabActive]}
              onPress={() => setSplitTab("race")}
            >
              <Text style={[splitStyles.tabText, splitTab === "race" && splitStyles.tabTextActive]}>
                {t("recordMobile.lapTime.raceLapTab")}
              </Text>
            </Pressable>
            <Pressable
              style={[splitStyles.tab, splitTab === "all" && splitStyles.tabActive]}
              onPress={() => setSplitTab("all")}
            >
              <Text style={[splitStyles.tabText, splitTab === "all" && splitStyles.tabTextActive]}>
                {t("recordMobile.lapTime.allLapTab")}
              </Text>
            </Pressable>
          </View>

          {splitTab === "race" ? (
            <>
              <View style={splitStyles.splitHeaderRow}>
                <Text style={[splitStyles.splitHeaderCell, splitStyles.splitDistanceCol]}>
                  {t("recordMobile.lapTime.distanceHeader")}
                </Text>
                <Text style={[splitStyles.splitHeaderCell, splitStyles.splitTimeCol]}>Split</Text>
                {visibleLapIntervals.map((interval) => (
                  <Text
                    key={interval}
                    style={[splitStyles.splitHeaderCell, splitStyles.splitLapCol]}
                  >
                    {interval}m Lap
                  </Text>
                ))}
              </View>
              {raceLapData.map((st, index) => (
                <View
                  // split_times には (record_id, distance) の一意制約が無く、同じ距離が2行ありうる
                  key={`${st.distance}-${index}`}
                  style={[splitStyles.splitRow, index % 2 === 0 && splitStyles.splitRowEven]}
                >
                  <Text
                    style={[
                      splitStyles.splitCell,
                      splitStyles.splitDistanceCol,
                      splitStyles.splitDistanceText,
                    ]}
                  >
                    {st.distance}m
                  </Text>
                  <Text
                    style={[
                      splitStyles.splitCell,
                      splitStyles.splitTimeCol,
                      splitStyles.splitTimeText,
                    ]}
                  >
                    {st.splitTime != null ? formatTime(st.splitTime) : "-"}
                  </Text>
                  {visibleLapIntervals.map((interval) => (
                    <Text
                      key={interval}
                      style={[
                        splitStyles.splitCell,
                        splitStyles.splitLapCol,
                        splitStyles.splitLapText,
                      ]}
                    >
                      {st.lapTimes[interval] != null ? formatTime(st.lapTimes[interval]!) : "-"}
                    </Text>
                  ))}
                </View>
              ))}
            </>
          ) : (
            <>
              <View style={splitStyles.splitHeaderRow}>
                <Text style={[splitStyles.splitHeaderCell, splitStyles.splitDistanceCol]}>
                  {t("recordMobile.lapTime.segmentHeader")}
                </Text>
                <Text style={[splitStyles.splitHeaderCell, { flex: 2 }]}>Lap Time</Text>
              </View>
              {allLapTimes.map((lap, index) => (
                <View
                  key={index}
                  style={[splitStyles.splitRow, index % 2 === 0 && splitStyles.splitRowEven]}
                >
                  <Text
                    style={[
                      splitStyles.splitCell,
                      splitStyles.splitDistanceCol,
                      splitStyles.splitDistanceText,
                    ]}
                  >
                    {lap.fromDistance}m → {lap.toDistance}m
                  </Text>
                  <Text style={[splitStyles.splitCell, { flex: 2 }, splitStyles.splitTimeText]}>
                    {formatTime(lap.lapTime)}
                  </Text>
                </View>
              ))}
            </>
          )}
        </View>
      )}

      {/* 動画 */}
      {record.videoPath && (
        <View style={localStyles.videoContainer}>
          <VideoPlayer videoPath={record.videoPath} thumbnailPath={record.videoThumbnailPath} />
        </View>
      )}

      {/* メモ */}
      {record.note && (
        <View style={styles.recordNoteContainer}>
          <Text style={styles.recordNoteLabel}>{t("dashboard.dayDetail.recordMemoLabel")}</Text>
          <Text style={styles.recordNoteText}>{record.note}</Text>
        </View>
      )}

      {/* チーム内フィードバック (チーム記録のみ) */}
      {isTeamRecord && (
        <RecordFeedbackSection
          recordId={record.id}
          teamId={record.teamId}
          recordOwnerId={record.userId ?? null}
        />
      )}

      <ShareCardModal
        visible={shareVisible}
        onClose={() => setShareVisible(false)}
        type="competition"
        data={shareData}
      />
    </View>
  );
};

const localStyles = StyleSheet.create({
  videoContainer: {
    marginTop: 8,
    borderRadius: 8,
    overflow: "hidden",
  },
});

/**
 * 記録詳細表示コンポーネント（大会ごとにグループ化）
 */
export const RecordDetail: React.FC<RecordDetailProps> = ({
  competitionId: _competitionId,
  competitionName,
  place,
  poolType,
  note,
  records,
  isTeamCompetition,
  targetRecordId,
  teamId = null,
  color = LEGACY_COMPETITION_ACCENT,
  onEditCompetition,
  onDeleteCompetition,
  onAddRecord,
  onEditRecord,
  onDeleteRecord,
  onClose,
}) => {
  // 未カスタマイズ(渡された色が旧デフォルト青と一致)ならカード外枠・バッジを旧来の
  // 見た目に固定する。カスタム色時は「濃すぎる」ユーザーフィードバックを受け、
  // 枠線・バッジ背景はベタ塗りではなく淡いアルファ合成にする。
  // 外枠の背景ウォッシュは mixWithWhite(不透明の混色)を使う: 半透明(hexToRgba)だと
  // 入れ子の背景と重なった際にアルファ合成で濃く見える「2段階問題」が web で発覚したため、
  // 常に同じ濃淡になる不透明色に統一する(web と実装を揃える)。
  const isDefaultAccent = color === LEGACY_COMPETITION_ACCENT;
  const wrapperBackgroundColor = isDefaultAccent
    ? LEGACY_WRAPPER_BACKGROUND
    : mixWithWhite(color, CALENDAR_COLOR_ALPHA.DAY_DETAIL_WRAPPER_BACKGROUND);
  const wrapperBorderColor = isDefaultAccent
    ? LEGACY_WRAPPER_BORDER
    : hexToRgba(color, CALENDAR_COLOR_ALPHA.DAY_DETAIL_BORDER);
  const badgeBackgroundColor = isDefaultAccent
    ? color // 旧デフォルト青のベタ塗り(既存の entryTypeText 白文字と対になる想定のまま)
    : hexToRgba(color, CALENDAR_COLOR_ALPHA.DAY_DETAIL_BADGE_BACKGROUND);
  const badgeTextColor = isDefaultAccent ? "#FFFFFF" : darkenHex(color, 0.65);
  const { t } = useTranslation();
  const { supabase, user } = useAuth();
  const locale = useDateLocale();
  const navigation = useNavigation<NativeStackNavigationProp<MainStackParamList>>();
  const [attendanceModalVisible, setAttendanceModalVisible] = useState(false);
  const [viewerVisible, setViewerVisible] = useState(false);
  const [viewerIndex, setViewerIndex] = useState(0);

  // プール種別のテキストを取得
  const getPoolTypeText = (poolType: number): string => {
    return poolType === 1
      ? t("dashboard.competition.poolTypeLong")
      : t("dashboard.competition.poolTypeShort");
  };

  // 記録データを取得
  // 同じ日を開き直したときは前回の内容をすぐ表示し、裏で取り直す。
  // スプリットタイムは記録と同じ問い合わせに含める (以前は記録1件ごとに別の問い合わせを
  // 順番に投げていた)。キャッシュには DB の行をそのまま持たせ、表示言語で変わる種目名や
  // 失効する画像URLは描画時に組み立てる。
  const userId = user?.id;
  const queryClient = useQueryClient();
  const recordsKey = dayDetailKeys.records(_competitionId, {
    userId: userId ?? "",
    ownOnly: !!isTeamCompetition,
    recordId: targetRecordId ?? null,
  });
  const recordsQuery = useQuery({
    queryKey: recordsKey,
    queryFn: async (): Promise<CompetitionRecordsData> => {
      try {
        let query = supabase
          .from("records")
          .select(
            `
            id,
            time,
            reaction_time,
            is_relaying,
            note,
            style_id,
            video_path,
            video_thumbnail_path,
            team_id,
            user_id,
            style:styles(id, name_jp, distance, style),
            split_times(distance, split_time)
          `,
          )
          .eq("competition_id", _competitionId);

        // チーム大会の場合は自分の記録だけを表示
        if (isTeamCompetition && userId) {
          query = query.eq("user_id", userId);
        }

        // 大会タブでタップした記録1件のみに絞る(同じ大会の他種目記録は出さない)
        if (targetRecordId) {
          query = query.eq("id", targetRecordId);
        }

        const [{ data: competitionData, error: competitionError }, { data, error }] =
          await Promise.all([
            supabase.from("competitions").select("image_paths").eq("id", _competitionId).single(),
            query,
          ]);

        if (error) throw error;

        // 画像パスだけ取得に失敗した場合は、記録は表示しつつ前回の画像パスを保つ
        // (「画像なし」をキャッシュに上書きすると、次に成功するまで画像が消えたままになる)
        const imagePaths = competitionError
          ? (queryClient.getQueryData<CompetitionRecordsData>(recordsKey)?.imagePaths ?? [])
          : ((competitionData as { image_paths?: string[] | null } | null)?.image_paths ?? []);

        return {
          imagePaths,
          records: (data || []) as unknown as RecordFromDB[],
        };
      } catch (err) {
        console.error("記録の取得エラー:", err);
        throw err;
      }
    },
    enabled: !!userId,
    ...DAY_DETAIL_QUERY_OPTIONS,
  });
  // カレンダー側の記録が差し替わったら (追加・編集・削除のあと) 取り直す。
  // records は呼び出し側でメモ化されている前提 (非安定な配列参照を渡すと毎レンダーで
  // 再フェッチが多発するので注意)。
  useInvalidateWhenChanged(records, recordsKey);
  const awaitingFresh = useIsAwaitingFreshData(recordsKey, recordsQuery.isFetching);

  const recordsData = recordsQuery.data;
  // 取得できるまでは読み込み中。取得に失敗した場合は0件として扱う
  const loading =
    !!userId && ((recordsData === undefined && !recordsQuery.isError) || awaitingFresh);

  const actualRecords = useMemo<RecordData[]>(
    () =>
      (recordsData?.records ?? []).map((record) => {
        const style = Array.isArray(record.style) ? record.style[0] : record.style;
        return {
          id: record.id,
          styleName: localizedStyleName(style, t),
          time: record.time || 0,
          reactionTime: record.reaction_time ?? null,
          isRelaying: record.is_relaying || false,
          note: record.note,
          styleId: record.style_id,
          styleDistance: style?.distance || 0,
          videoPath: record.video_path ?? null,
          videoThumbnailPath: record.video_thumbnail_path ?? null,
          teamId: record.team_id ?? null,
          userId: record.user_id ?? null,
        };
      }),
    [recordsData, t],
  );

  const splitTimesMap = useMemo(() => {
    const map = new Map<string, Array<{ distance: number; split_time: number }>>();
    for (const record of recordsData?.records ?? []) {
      const splits = record.split_times ?? [];
      if (splits.length === 0) continue;
      map.set(
        record.id,
        splits
          .map((st) => ({ distance: st.distance, split_time: st.split_time }))
          .sort((a, b) => a.distance - b.distance),
      );
    }
    return map;
  }, [recordsData]);

  // competition-images は private バケットのため署名付きURLを解決する（Issue #36）
  const competitionImages = useGalleryImages("competition-images", recordsData?.imagePaths);

  return (
    <View
      style={[
        styles.competitionRecordContainer,
        { backgroundColor: wrapperBackgroundColor, borderColor: wrapperBorderColor },
      ]}
    >
      {/* 大会ヘッダー */}
      <View style={styles.competitionHeader}>
        <View style={styles.competitionHeaderContent}>
          <View style={styles.competitionHeaderLeft}>
            <View style={styles.competitionHeaderTitleRow}>
              <View style={[styles.entryTypeBadge, { backgroundColor: badgeBackgroundColor }]}>
                <Text style={[styles.entryTypeText, { color: badgeTextColor }]}>
                  {t("dashboard.dayDetail.entryTypeCompetition")}
                </Text>
              </View>
              <Text style={styles.competitionHeaderTitle}>{competitionName}</Text>
            </View>
          </View>
          <View style={styles.competitionHeaderActions}>
            {/* 編集・削除は「…」のメニューにまとめる (2026-12-04 ユーザー指定) */}
            {!isTeamCompetition && (
              <MoreActionsButton
                testID="competition-more"
                actions={[
                  ...(onEditCompetition
                    ? [
                        {
                          key: "edit",
                          label: t("common.edit"),
                          icon: "edit-2" as const,
                          onPress: onEditCompetition,
                        },
                      ]
                    : []),
                  ...(onDeleteCompetition
                    ? [
                        {
                          key: "delete",
                          label: t("common.delete"),
                          icon: "trash-2" as const,
                          destructive: true,
                          onPress: onDeleteCompetition,
                        },
                      ]
                    : []),
                ]}
              />
            )}
            {isTeamCompetition && teamId && (
              <Pressable
                style={styles.competitionHeaderButton}
                onPress={() => setAttendanceModalVisible(true)}
                accessibilityRole="button"
                accessibilityLabel={t("dashboard.attendance.checkTitle")}
              >
                <Feather name="clipboard" size={18} color="#2563EB" />
              </Pressable>
            )}
          </View>
        </View>
        {(place || poolType !== undefined) && (
          <View style={styles.competitionHeaderInfo}>
            {place && (
              <View style={styles.competitionHeaderInfoItem}>
                <Feather name="map-pin" size={14} color="#6B7280" />
                <Text style={styles.competitionHeaderInfoText}>{place}</Text>
              </View>
            )}
            {poolType !== undefined && (
              <View style={styles.competitionHeaderInfoItem}>
                <Feather name="droplet" size={14} color="#6B7280" />
                <Text style={styles.competitionHeaderInfoText}>{getPoolTypeText(poolType)}</Text>
              </View>
            )}
          </View>
        )}
        {note && <Text style={styles.competitionHeaderNote}>{note}</Text>}
      </View>

      {/* 記録カード一覧 */}
      <View style={styles.recordsList}>
        {loading ? (
          <View style={[styles.recordCard, styles.recordCardMessage]}>
            <Text style={styles.loadingText}>{t("dashboard.dayDetail.recordsLoading")}</Text>
          </View>
        ) : actualRecords.length === 0 ? (
          <View style={[styles.recordCard, styles.recordCardMessage]}>
            <Text style={styles.emptyText}>{t("dashboard.dayDetail.recordsEmpty")}</Text>
            {onAddRecord && (
              <Pressable
                style={styles.addCompetitionRecordButton}
                onPress={() => {
                  onAddRecord();
                  onClose?.();
                }}
              >
                <Feather name="plus" size={18} color="#2563EB" />
                <Text style={styles.addCompetitionRecordButtonText}>{t("dashboard.dayDetail.addRecord")}</Text>
              </Pressable>
            )}
          </View>
        ) : (
          actualRecords.map((record) => (
            <RecordCard
              key={record.id}
              record={record}
              splits={splitTimesMap.get(record.id) || []}
              records={records}
              place={place}
              poolType={poolType}
              competitionId={_competitionId}
              competitionName={competitionName}
              color={color}
              onEditRecord={onEditRecord}
              onDeleteRecord={onDeleteRecord}
              onClose={onClose}
            />
          ))
        )}

        {/* 大会記録を追加ボタン（記録が1件以上ある場合のみ表示） */}
        {onAddRecord && actualRecords.length > 0 && (
          <Pressable
            style={styles.addCompetitionRecordButton}
            onPress={() => {
              onAddRecord();
              onClose?.();
            }}
          >
            <Feather name="plus" size={18} color="#2563EB" />
            <Text style={styles.addCompetitionRecordButtonText}>{t("dashboard.dayDetail.addRecord")}</Text>
          </Pressable>
        )}

        {/* チーム大会: メンバー全員の記録はチーム画面の予定タブの詳細で見る */}
        {isTeamCompetition && teamId && (
          <TeamRecordsButton
            teamId={teamId}
            kind="competition"
            eventId={_competitionId}
            onClose={onClose}
          />
        )}
      </View>

      {/* 添付画像 */}
      {competitionImages.length > 0 && (
        <View style={imageGalleryStyles.gallery}>
          <ScrollView horizontal showsHorizontalScrollIndicator={false}>
            {competitionImages.map((img, index) => (
              <Pressable
                key={img.id}
                onPress={() => {
                  setViewerIndex(index);
                  setViewerVisible(true);
                }}
              >
                <Image
                  source={{ uri: img.url }}
                  style={imageGalleryStyles.image}
                  contentFit="cover"
                  transition={200}
                />
              </Pressable>
            ))}
          </ScrollView>
        </View>
      )}

      <ImageViewerModal
        images={competitionImages.map((img) => ({ uri: img.url }))}
        visible={viewerVisible}
        initialIndex={viewerIndex}
        onClose={() => setViewerVisible(false)}
      />

      {isTeamCompetition && teamId && (
        <AttendanceGroupModal
          visible={attendanceModalVisible}
          onClose={() => setAttendanceModalVisible(false)}
          supabase={supabase}
          teamId={teamId}
          eventId={_competitionId}
          eventType="competition"
          eventDate={records[0]?.date ?? null}
          locale={locale}
          showChangeLink
          onChangeLinkPress={() => {
            setAttendanceModalVisible(false);
            onClose?.();
            navigation.navigate("MainTabs", {
              screen: "Teams",
              params: { teamId, initialTab: "attendance", asMember: true },
            });
          }}
        />
      )}
    </View>
  );
};

const imageGalleryStyles = StyleSheet.create({
  gallery: {
    marginTop: 12,
    paddingTop: 12,
    borderTopWidth: 1,
    borderTopColor: "#DBEAFE",
  },
  image: {
    width: 120,
    height: 120,
    borderRadius: 8,
    marginRight: 8,
    backgroundColor: "#F3F4F6",
  },
});

const splitStyles = StyleSheet.create({
  splitSection: {
    backgroundColor: "#F9FAFB",
    borderRadius: 8,
    borderWidth: 1,
    borderColor: "#E5E7EB",
    overflow: "hidden",
    marginTop: 8,
  },
  tabRow: {
    flexDirection: "row",
    borderBottomWidth: 1,
    borderBottomColor: "#E5E7EB",
  },
  tab: {
    flex: 1,
    paddingVertical: 8,
    alignItems: "center",
  },
  tabActive: {
    borderBottomWidth: 2,
    borderBottomColor: "#2563EB",
  },
  tabText: {
    fontSize: 12,
    fontWeight: "500",
    color: "#6B7280",
  },
  tabTextActive: {
    color: "#2563EB",
    fontWeight: "600",
  },
  splitHeaderRow: {
    flexDirection: "row",
    backgroundColor: "#F3F4F6",
    paddingVertical: 6,
    paddingHorizontal: 10,
    borderBottomWidth: 1,
    borderBottomColor: "#E5E7EB",
  },
  splitHeaderCell: {
    fontSize: 11,
    fontWeight: "600",
    color: "#6B7280",
  },
  splitRow: {
    flexDirection: "row",
    paddingVertical: 8,
    paddingHorizontal: 10,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: "#E5E7EB",
  },
  splitRowEven: {
    backgroundColor: "#FFFFFF",
  },
  splitCell: {
    fontSize: 13,
  },
  splitDistanceCol: {
    flex: 1,
  },
  splitTimeCol: {
    flex: 1.5,
  },
  splitLapCol: {
    flex: 1.5,
  },
  splitDistanceText: {
    fontWeight: "600",
    color: "#111827",
  },
  splitTimeText: {
    color: "#1E40AF",
    fontWeight: "600",
  },
  splitLapText: {
    color: "#111827",
  },
});
