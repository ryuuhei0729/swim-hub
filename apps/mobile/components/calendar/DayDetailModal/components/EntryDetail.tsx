import React, { useMemo, useState } from "react";
import { View, Text, Pressable, ScrollView, StyleSheet } from "react-native";
import { Image } from "expo-image";
import { Feather } from "@expo/vector-icons";
import { useTranslation } from "react-i18next";
import { useQuery } from "@tanstack/react-query";
import { useAuth } from "@/contexts/AuthProvider";
import {
  useInvalidateWhenChanged,
  useIsAwaitingFreshData,
} from "@/hooks/cachedQuery";
import { DAY_DETAIL_QUERY_OPTIONS, dayDetailKeys } from "@/hooks/dayDetailQueries";
import { resolveEntryStatus, type EntryStatus } from "@apps/shared/utils/entryStatus";
import { useGalleryImages } from "@/hooks/useGalleryImages";
import { ImageViewerModal } from "@/components/shared/ImageViewerModal";
import { formatTime } from "@/utils/formatters";
import { localizedStyleName } from "@/utils/styleName";
import type { CalendarItem } from "@apps/shared/types/ui";
import { hexToRgba, mixWithWhite, CALENDAR_COLOR_ALPHA } from "@apps/shared/utils/colorAlpha";
import { darkenHex } from "@/utils/colorTone";
import { styles } from "../styles";
import type { EntryDetailProps, EntryData } from "../types";
import { TeamRecordsButton } from "./TeamRecordsButton";
import { MoreActionsButton } from "@/components/ui/MoreActionsButton";

// DayDetailModal から渡ってくる未カスタマイズ時のフォールバック色 (旧デフォルト青)。
// RecordDetail と同一の判定・フォールバック値を使う(見た目のパリティのため)。
const LEGACY_COMPETITION_ACCENT = "#2563EB";
const LEGACY_WRAPPER_BACKGROUND = "#EFF6FF";
const LEGACY_WRAPPER_BORDER = "#DBEAFE";
// 「エントリー済み」ボックスの旧デフォルト値(オレンジ系)。
const LEGACY_ENTRY_BOX_BACKGROUND = "#FFF7ED";
const LEGACY_ENTRY_BOX_BORDER = "#FED7AA";
const LEGACY_ENTRY_BOX_TEXT = "#9A3412";

interface EntryRow {
  id: string;
  style_id: number;
  entry_time: number | null;
  note: string | null;
  style:
    | { id: number; name_jp: string; style: string }
    | { id: number; name_jp: string; style: string }[];
}

/**
 * エントリー詳細表示コンポーネント（大会ごとにグループ化、記録未登録）
 */
export const EntryDetail: React.FC<EntryDetailProps> = ({
  competitionId,
  competitionName,
  place,
  poolType,
  note,
  entries,
  isTeamCompetition,
  teamId = null,
  color = LEGACY_COMPETITION_ACCENT,
  onEditCompetition,
  onDeleteCompetition,
  onEditEntry,
  onDeleteEntry,
  onAddRecord,
  onClose,
}) => {
  // 未カスタマイズなら旧来のカード外枠を維持。カスタム色時は「濃すぎる」フィードバックを
  // 受け、枠線はベタ塗りではなく淡いアルファ合成にする。
  // 外枠の背景ウォッシュは mixWithWhite(不透明の混色)を使い、入れ子背景との
  // アルファ合成による濃淡変化(2段階問題)を避ける(web と実装を揃える)。
  const isDefaultAccent = color === LEGACY_COMPETITION_ACCENT;
  const wrapperBackgroundColor = isDefaultAccent
    ? LEGACY_WRAPPER_BACKGROUND
    : mixWithWhite(color, CALENDAR_COLOR_ALPHA.DAY_DETAIL_WRAPPER_BACKGROUND);
  const wrapperBorderColor = isDefaultAccent
    ? LEGACY_WRAPPER_BORDER
    : hexToRgba(color, CALENDAR_COLOR_ALPHA.DAY_DETAIL_BORDER);
  // 「エントリー済み(記録未登録)」ボックスは元々オレンジ固定だったが、識別色に揃える
  // ユーザー要望により追従させる。デフォルト時はピクセル一致で従来のオレンジを維持。
  const entryBoxBackgroundColor = isDefaultAccent
    ? LEGACY_ENTRY_BOX_BACKGROUND
    : mixWithWhite(color, CALENDAR_COLOR_ALPHA.DAY_DETAIL_WRAPPER_BACKGROUND);
  const entryBoxBorderColor = isDefaultAccent
    ? LEGACY_ENTRY_BOX_BORDER
    : hexToRgba(color, CALENDAR_COLOR_ALPHA.DAY_DETAIL_BORDER);
  const entryBoxTextColor = isDefaultAccent ? LEGACY_ENTRY_BOX_TEXT : darkenHex(color, 0.65);
  const { t, i18n } = useTranslation();
  const { supabase, user } = useAuth();
  const userId = user?.id;

  // 自分のエントリーを取得する。同じ日を開き直したときは前回の内容をすぐ表示し、裏で取り直す。
  // 種目名は表示言語で変わるので、キャッシュには行をそのまま持たせて描画時に組み立てる。
  const entriesKey = dayDetailKeys.entries(competitionId, userId ?? "");
  const entriesQuery = useQuery({
    queryKey: entriesKey,
    queryFn: async (): Promise<EntryRow[]> => {
      try {
        const { data: entryData, error } = await supabase
          .from("entries")
          .select(
            `
          id,
          style_id,
          entry_time,
          note,
          style:styles!inner(id, name_jp, style)
        `,
          )
          .eq("competition_id", competitionId)
          .eq("user_id", userId!);

        if (error) throw error;
        return (entryData ?? []) as EntryRow[];
      } catch (err) {
        console.error("エントリーデータの取得エラー:", err);
        throw err;
      }
    },
    enabled: !!userId,
    ...DAY_DETAIL_QUERY_OPTIONS,
  });
  // カレンダー側のエントリーが差し替わったら (編集・削除のあと) 取り直す
  useInvalidateWhenChanged(entries, entriesKey);
  const awaitingFresh = useIsAwaitingFreshData(entriesKey, entriesQuery.isFetching);

  // 大会の添付画像 (web の CompetitionWithEntry と同じく、エントリー済みの大会にも出す)。
  // 失効する署名付きURLはキャッシュに入れず、パスだけ持って useGalleryImages で解決する
  const imagesKey = dayDetailKeys.competitionImages(competitionId);
  const imagesQuery = useQuery({
    queryKey: imagesKey,
    queryFn: async (): Promise<string[]> => {
      const { data, error } = await supabase
        .from("competitions")
        .select("image_paths")
        .eq("id", competitionId);
      if (error) throw error;
      const row = (data as Array<{ image_paths?: string[] | null }> | null)?.[0];
      return row?.image_paths ?? [];
    },
    ...DAY_DETAIL_QUERY_OPTIONS,
  });
  const competitionImages = useGalleryImages("competition-images", imagesQuery.data);

  // チーム大会のエントリーは、受付中 (大会日が過去でなく entry_status が open) のときだけ
  // 削除を出す。チームの大会エントリー一覧 (TeamCompetitionEntryModal) と同じ判定
  // (canEditOrDeleteEntryRow)。受付状況が分かるまでは出さない (安全側)。
  // DB では締切を強制していない (entries の DELETE ポリシーは受付状況を見ない)。UI だけの制御
  const entryStatusKey = dayDetailKeys.competitionEntryStatus(competitionId);
  const entryStatusQuery = useQuery({
    queryKey: entryStatusKey,
    queryFn: async (): Promise<{ date: string | null; entryStatus: EntryStatus | null }> => {
      const { data, error } = await supabase
        .from("competitions")
        .select("date, entry_status")
        .eq("id", competitionId);
      if (error) throw error;
      const row = (data as Array<{ date?: string | null; entry_status?: EntryStatus | null }> | null)?.[0];
      return { date: row?.date ?? null, entryStatus: row?.entry_status ?? null };
    },
    enabled: isTeamCompetition,
    ...DAY_DETAIL_QUERY_OPTIONS,
  });
  const canDeleteEntries =
    !!onDeleteEntry &&
    (!isTeamCompetition ||
      (entryStatusQuery.data !== undefined &&
        resolveEntryStatus(entryStatusQuery.data.date, entryStatusQuery.data.entryStatus) ===
          "open"));
  const [viewerVisible, setViewerVisible] = useState(false);
  const [viewerIndex, setViewerIndex] = useState(0);

  const entryRows = entriesQuery.data;
  // 取得できるまでは読み込み中。取得に失敗した場合は0件として扱う
  const loading =
    !!userId && ((entryRows === undefined && !entriesQuery.isError) || awaitingFresh);

  const actualEntries = useMemo<EntryData[]>(() => {
    if (entryRows === undefined) return [];
    if (entryRows.length > 0) {
      return entryRows.map((row) => {
        const style = Array.isArray(row.style) ? row.style[0] : row.style;
        return {
          id: row.id,
          styleId: row.style_id,
          styleName: localizedStyleName(style, t),
          entryTime: row.entry_time,
          note: row.note,
        };
      });
    }
    // カレンダーアイテムから初期データを構築
    return entries.map((entry) => {
      const style = entry.metadata?.style;
      return {
        id: entry.id,
        styleId:
          typeof style === "object" && style !== null && "id" in style ? Number(style.id) : 0,
        styleName:
          typeof style === "object" && style !== null
            ? localizedStyleName(style as { style?: string; name_jp?: string }, t)
            : "",
        entryTime: entry.metadata?.entry_time || null,
        note: entry.note || null,
      };
    });
  }, [entryRows, entries, t]);

  // 「新宿コズミックセンター（短水路）」のように会場と水路を1行で出す。
  // 括弧は ja のみ全角 (styleOptions.ts の formatStyleDisplay と同じ言語判定)。
  const poolTypeText =
    poolType === undefined
      ? null
      : poolType === 1
        ? t("common.poolTypeLong")
        : t("common.poolTypeShort");
  const isJa = (i18n.language ?? "").toLowerCase().startsWith("ja");
  const placeLine = !poolTypeText
    ? (place ?? "")
    : isJa
      ? `${place ?? ""}（${poolTypeText}）`
      : [place, `(${poolTypeText})`].filter(Boolean).join(" ");

  // エントリーが0件で読み込み完了した場合は、コンポーネント全体を非表示にする
  if (!loading && actualEntries.length === 0) {
    return null;
  }

  // 大会の編集 (「…」のメニューから)
  const handleEditCompetition = () => {
    // CalendarItemを構築して渡す
    const firstEntry = entries[0];
    if (firstEntry && onEditCompetition) {
      const competitionItem: CalendarItem = {
        id: competitionId,
        type: firstEntry.metadata?.competition?.team_id
          ? "team_competition"
          : "competition",
        title: competitionName,
        date: firstEntry.date || "",
        place: place || undefined,
        note: note || undefined,
        metadata: {
          competition: {
            id: competitionId,
            title: competitionName,
            date: firstEntry.date || "",
            end_date: null,
            place: place || null,
            // poolType は EntryDetailProps 上 optional。唯一の呼び出し元
            // DayDetailModal.tsx は firstEntry.metadata?.competition?.pool_type ?? 0
            // で既に解決済みの値を渡すため、実際に undefined になる経路は無い。
            pool_type: poolType ?? 0,
            team_id: firstEntry.metadata?.competition?.team_id || null,
          },
        },
      };
      onEditCompetition(competitionItem);
      onClose?.();
    }
  };

  // エントリーの編集 (「…」のメニューから)
  const handleEditEntries = () => {
    // actualEntriesから最初のエントリーを取得して編集対象とする
    if (actualEntries.length > 0 && !loading) {
      const firstActualEntry = actualEntries[0];
      const firstCalendarEntry = entries[0];
      if (firstActualEntry && firstCalendarEntry && onEditEntry) {
        // 実際のエントリーIDを使用してCalendarItemを構築
        const entryItem: CalendarItem = {
          ...firstCalendarEntry,
          id: firstActualEntry.id, // 実際のエントリーIDを使用
        };
        onEditEntry(entryItem);
        onClose?.();
      }
    } else if (entries.length > 0 && onEditEntry) {
      // actualEntriesがまだ読み込まれていない場合は、CalendarItemをそのまま使用
      const firstEntry = entries[0];
      if (firstEntry) {
        onEditEntry(firstEntry);
        onClose?.();
      }
    }
  };

  return (
    <View
      style={[
        styles.competitionRecordContainer,
        { backgroundColor: wrapperBackgroundColor, borderColor: wrapperBorderColor },
      ]}
    >
      {/* 大会ヘッダー */}
      <View style={styles.competitionHeader}>
        <View style={styles.competitionHeaderTopRow}>
          <View style={styles.competitionHeaderLeft}>
            <Text style={styles.competitionHeaderTitle}>{competitionName}</Text>
          </View>
          <View style={styles.competitionHeaderActions}>
            {/* 編集・削除は「…」のメニューにまとめる (2026-12-04 ユーザー指定) */}
            {!isTeamCompetition && (
              <MoreActionsButton
                testID="entry-competition-more"
                actions={[
                  ...(onEditCompetition
                    ? [
                        {
                          key: "edit",
                          label: t("common.edit"),
                          icon: "edit-2" as const,
                          onPress: handleEditCompetition,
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
          </View>
        </View>
        {placeLine !== "" && (
          <View style={styles.competitionHeaderPlaceRow}>
            <Feather name="map-pin" size={12} color="#6B7280" />
            <Text style={styles.competitionHeaderPlace}>{placeLine}</Text>
          </View>
        )}
      </View>

      {note && (
        <View style={[styles.competitionNoteContainer, localStyles.widen]}>
          <Text style={styles.competitionNoteText}>{note}</Text>
        </View>
      )}

      {/* エントリー済み（記録未登録）セクション */}
      <View
        style={[
          styles.entrySection,
          { backgroundColor: entryBoxBackgroundColor, borderColor: entryBoxBorderColor },
        ]}
      >
        <View style={styles.entrySectionHeader}>
          <Feather name="edit-2" size={16} color="#9A3412" />
          <Text style={[styles.entrySectionHeaderTitle, { color: entryBoxTextColor }]}>
            {t("dashboard.dayDetail.entryAlreadyTitle")}
          </Text>
          {onEditEntry && (
            <MoreActionsButton
              testID="entry-section-more"
              size={18}
              actions={[
                {
                  key: "edit",
                  label: t("common.edit"),
                  icon: "edit-2" as const,
                  onPress: handleEditEntries,
                },
              ]}
            />
          )}
        </View>

        {loading ? (
          <Text style={styles.entryLoadingText}>{t("dashboard.dayDetail.entryLoadingText")}</Text>
        ) : actualEntries.length === 0 ? (
          <Text style={styles.entryEmptyText}>{t("dashboard.dayDetail.entryEmptyText")}</Text>
        ) : (
          <View style={styles.entryList}>
            {actualEntries.map((entry) => (
              <View
                key={entry.id}
                style={[
                  styles.entryCard,
                  { borderColor: entryBoxBorderColor },
                  canDeleteEntries && localStyles.entryCardWithDelete,
                ]}
              >
                {/* 「100m自由形（エントリー 54.97）」。括弧は ja のみ全角 */}
                <Text style={styles.entryCardStyleName}>
                  {entry.styleName}
                  {entry.entryTime != null && entry.entryTime > 0 && (
                    <Text style={[styles.entryCardEntryTime, { color: entryBoxTextColor }]}>
                      {isJa ? "（" : " ("}
                      {t("dashboard.dayDetail.entryTypeLabel.entry")}{" "}
                      <Text style={styles.entryCardInfoValueTime}>
                        {formatTime(entry.entryTime)}
                      </Text>
                      {isJa ? "）" : ")"}
                    </Text>
                  )}
                </Text>
                {entry.note && entry.note.trim().length > 0 && (
                  <Text style={styles.entryCardNote}>{entry.note}</Text>
                )}
                {/* エントリー1件の削除 (確認は onDeleteEntry 側で出す。web と同じ)。「…」のメニューから */}
                {canDeleteEntries && onDeleteEntry && (
                  <View style={localStyles.entryDeleteButton}>
                    <MoreActionsButton
                      testID={`entry-more-${entry.id}`}
                      size={18}
                      actions={[
                        {
                          key: "delete",
                          label: t("common.delete"),
                          icon: "trash-2" as const,
                          accessibilityLabel: t("dashboard.entry.deleteEntry"),
                          destructive: true,
                          testID: `delete-entry-button-${entry.id}`,
                          onPress: () => onDeleteEntry(entry.id),
                        },
                      ]}
                    />
                  </View>
                )}
              </View>
            ))}
          </View>
        )}
      </View>

      {/* 大会記録を追加ボタン */}
      {onAddRecord && (
        <Pressable
          style={[styles.addCompetitionRecordButton, localStyles.widen]}
          onPress={() => {
            const firstEntry = entries[0];
            const dateParam = firstEntry?.date || "";
            if (competitionId && dateParam) {
              onAddRecord(competitionId, dateParam);
              onClose?.();
            }
          }}
        >
          <Feather name="plus" size={20} color="#111827" />
          <Text style={styles.addCompetitionRecordButtonText}>{t("dashboard.dayDetail.addCompetitionRecord")}</Text>
        </Pressable>
      )}

      {/* チーム大会: メンバー全員の記録はチーム画面の予定タブの詳細で見る */}
      {isTeamCompetition && teamId && (
        <View style={localStyles.widen}>
          <TeamRecordsButton
            teamId={teamId}
            kind="competition"
            eventId={competitionId}
            onClose={onClose}
          />
        </View>
      )}

      {/* 添付画像 */}
      {competitionImages.length > 0 && (
        <View style={localStyles.gallery}>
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
                  style={localStyles.image}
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
    </View>
  );
};

// 画像ギャラリーは RecordDetail と同じ見た目にする
const localStyles = StyleSheet.create({
  // 大会の枠の中の箱とボタンは、オレンジのカードと同じく枠から 4px まで広げて左右の端を揃える
  // (枠の padding 12 から -8。記録の画面の recordsList と同じ。2026-12-04 ユーザー指定)
  widen: {
    marginHorizontal: -8,
  },
  entryCardWithDelete: {
    paddingRight: 36,
  },
  // エントリー1件の「…」(右上)
  entryDeleteButton: {
    position: "absolute",
    top: 4,
    right: 4,
  },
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
