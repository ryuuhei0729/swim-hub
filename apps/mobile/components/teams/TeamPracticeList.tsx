import React, { useCallback, useRef, useState } from "react";
import {
  View,
  Text,
  StyleSheet,
  Pressable,
  FlatList,
  Alert,
  ActivityIndicator,
  Platform,
  type StyleProp,
  type ViewStyle,
} from "react-native";
import { format } from "date-fns";
import { Feather } from "@expo/vector-icons";
import { useNavigation } from "@react-navigation/native";
import type { NativeStackNavigationProp } from "@react-navigation/native-stack";
import { useTranslation } from "react-i18next";
import { useAuth } from "@/contexts/AuthProvider";
import {
  useTeamPracticesQuery,
  useDeleteTeamPracticeMutation,
} from "@apps/shared/hooks/queries/teams";
import type { Practice } from "@swim-hub/shared/types";
import type { MainStackParamList } from "@/navigation/types";
import { useDateLocale } from "@/hooks/useDateLocale";
import { useIsGuardian } from "@/hooks/useIsGuardian";
import { formatDate } from "@apps/shared/utils/date";
import { cardSurface, colors } from "@/constants/theme";
import { usePendingAction } from "@/hooks/usePendingAction";
import { toUserFacingMessage } from "@apps/shared/utils/userFacingError";
import { TeamPracticeTimesModal } from "./TeamPracticeTimesModal";
import { EventDateBlock } from "./EventDateBlock";
import { SheetActionButton, SheetActionRow, SheetAdminIcons } from "./TeamEventSheetActions";

type NavigationProp = NativeStackNavigationProp<MainStackParamList>;

interface TeamPracticeListProps {
  teamId: string;
  isAdmin: boolean;
}

/** 練習カード 1 枚。チーム練習一覧と予定タブ (TeamScheduleList) で共用する */
export const PracticeItem = React.memo(function PracticeItem({
  practice,
  isAdmin,
  onEdit,
  onDelete,
  onAddLog,
  onOpenTimes,
  isDeleting,
  deleteDisabled,
  showDateBlock = false,
  style,
}: {
  practice: Practice;
  isAdmin: boolean;
  onEdit: (practice: Practice) => void;
  onDelete: (practice: Practice) => void;
  onAddLog: (practice: Practice) => void;
  /** カードを押したとき: メンバー全員のタイム一覧シートを開く (admin/非admin 共通) */
  onOpenTimes: (practice: Practice) => void;
  /** この練習を削除中か (スピナーを出す) */
  isDeleting: boolean;
  /** 削除ボタンを押せないか (いずれかの削除を実行中) */
  deleteDisabled: boolean;
  /**
   * 予定タブの形: 日付を出欠タブと同じく左端の「日・曜日」で出し、上の行には日付の代わりに
   * 練習名を出す (月は一覧の月見出しで示す)。記録追加・編集・削除などの操作はカードに置かず、
   * カードを押して開くタイム一覧シートから行う
   */
  showDateBlock?: boolean;
  /** カードの面の上書き (予定タブで同じ月のカードをつなげるときの枠線・角丸) */
  style?: StyleProp<ViewStyle>;
}) {
  const { t } = useTranslation();
  const dateLocale = useDateLocale();
  const practiceTitle = practice.title || t("teams.mobile.fallbackPractice");
  // 保護者版 (閲覧専用) では記録の追加ボタンを出さない (カードを押してタイムを見るのは残す)
  const isGuardian = useIsGuardian();

  // 保護者版 (閲覧専用) では出さない
  const logButton = isGuardian ? null : (
    <Pressable
      style={styles.logButton}
      onPress={() => onAddLog(practice)}
      accessibilityRole="button"
      accessibilityLabel={
        isAdmin
          ? t("teams.mobile.teamPracticeList.recordBulkButton")
          : t("teams.mobile.teamPracticeList.addLog")
      }
    >
      {/* admin の「記録代理入力」は代理入力(編集的操作)のままなので edit-2 を維持する。
          非admin は「記録追加」という追加操作に変わったため plus に切り替える。 */}
      <Feather name={isAdmin ? "edit-2" : "plus"} size={13} color="#059669" />
      <Text style={styles.logButtonText}>
        {isAdmin
          ? t("teams.mobile.teamPracticeList.recordBulkButton")
          : t("teams.mobile.teamPracticeList.addLog")}
      </Text>
    </Pressable>
  );

  return (
    <View style={[styles.item, showDateBlock && styles.itemCompact, style]}>
      {/* 大会カード (TeamCompetitionList) と同じく、カードを押すとタイム一覧シートを開く。
          編集は鉛筆ボタンだけにする。カード全体は accessible={false} にして、
          中のボタン (編集/削除/記録) をスクリーンリーダーで個別に選べるようにし、
          日付の行 (予定タブでは練習名の行) をシートを開く入口にする */}
      <Pressable
        onPress={() => onOpenTimes(practice)}
        accessible={false}
        style={showDateBlock ? styles.itemWithDateBlock : undefined}
      >
        {showDateBlock && <EventDateBlock date={practice.date} readable />}
        <View style={showDateBlock ? styles.itemMainColumn : undefined}>
          <View style={[styles.itemHeader, showDateBlock && styles.itemHeaderCompact]}>
            <Pressable
              style={styles.itemDateRow}
              onPress={() => onOpenTimes(practice)}
              accessibilityRole="button"
              accessibilityLabel={t("teams.practiceTimes.openAria", { title: practiceTitle })}
            >
              {showDateBlock ? (
                <Text style={styles.itemHeaderTitle} numberOfLines={1}>
                  {practiceTitle}
                </Text>
              ) : (
                <>
                  <Feather name="calendar" size={14} color="#6B7280" />
                  <Text style={styles.itemDate}>
                    {formatDate(practice.date, "shortWithWeekday", dateLocale)}
                  </Text>
                </>
              )}
            </Pressable>
            {isAdmin && !showDateBlock && (
              <View style={styles.itemActions}>
                <Pressable
                  style={styles.editButton}
                  onPress={() => onEdit(practice)}
                  accessibilityRole="button"
                  accessibilityLabel={t("common.edit")}
                >
                  <Feather name="edit-2" size={14} color="#2563EB" />
                </Pressable>
                <Pressable
                  style={[styles.deleteButton, deleteDisabled && styles.deleteButtonDisabled]}
                  onPress={() => onDelete(practice)}
                  disabled={deleteDisabled}
                  accessibilityRole="button"
                  accessibilityLabel={t("common.delete")}
                  accessibilityState={{ disabled: deleteDisabled, busy: isDeleting }}
                >
                  {isDeleting ? (
                    <ActivityIndicator size="small" color="#EF4444" />
                  ) : (
                    <Feather name="trash-2" size={14} color="#EF4444" />
                  )}
                </Pressable>
              </View>
            )}
          </View>
          {/* 大会カード (TeamCompetitionList) と揃え、情報を左・ボタンを右に並べる */}
          <View style={styles.itemBodyRow}>
            <View style={styles.itemInfoColumn}>
              {!showDateBlock && practice.title && (
                <Text style={styles.itemTitle}>{practice.title}</Text>
              )}
              {practice.place && (
                <View style={[styles.itemRow, showDateBlock && styles.itemRowCompact]}>
                  <Feather name="map-pin" size={12} color="#9CA3AF" />
                  <Text style={styles.itemPlace}>{practice.place}</Text>
                </View>
              )}
              {practice.note && (
                <Text
                  style={[styles.itemNote, showDateBlock && styles.itemNoteCompact]}
                  numberOfLines={2}
                >
                  {practice.note}
                </Text>
              )}
            </View>
            {!showDateBlock && logButton}
          </View>
        </View>
      </Pressable>
    </View>
  );
});

/**
 * チーム練習カードの操作 (追加・一括登録・編集・記録入力・削除)。
 * チーム練習一覧と予定タブ (TeamScheduleList) で同じ導線を使うためにまとめている。
 */
export function useTeamPracticeActions(teamId: string, isAdmin: boolean) {
  const { supabase } = useAuth();
  const navigation = useNavigation<NavigationProp>();
  const { t } = useTranslation();
  const dateLocale = useDateLocale();
  // 保護者版 (閲覧専用) ではシートに記録の追加・代理入力を出さない
  const isGuardian = useIsGuardian();
  // タイム一覧シート。閉じるときは visible だけ先に落とし、閉じ終わって (onClosed) から
  // 練習を外す。シートの操作で別の画面へ移るときは、閉じ終わってから移る
  // (モーダルを出したまま画面を積むと、モーダルが新しい画面の上に残るため)
  const [timesModalPractice, setTimesModalPractice] = useState<Practice | null>(null);
  const [timesModalVisible, setTimesModalVisible] = useState(false);
  const afterTimesClosedRef = useRef<(() => void) | null>(null);
  // いまシートに出している練習 (削除の完了を待つ間に別の練習へ開き直された場合に、
  // 後から開いたシートを閉じないための判定に使う)
  const openTimesIdRef = useRef<string | null>(null);

  const deleteMutation = useDeleteTeamPracticeMutation(supabase);

  const handleAdd = useCallback(() => {
    // isEditMode は着地先 (PracticeTabFormScreen) の route params ではなく state
    // (resolvedPracticeId) から導出され、新規作成の親 INSERT 成功直後に false→true へ
    // flip する。そのため「新規作成だから origin は不要」は誤りで、保存後に
    // canEditPracticeDetails が false に転落し basicData が無言でグレーアウト/破棄される
    // (PM 裁定 Critical-1, Sprint Contract #PM-1)。管理者ビューの練習フォーム導線は
    // 追加・編集のどちらも origin: "teamAdmin" を付与する。
    navigation.navigate("PracticeForm", {
      teamId,
      date: format(new Date(), "yyyy-MM-dd"),
      origin: "teamAdmin",
    });
  }, [navigation, teamId]);

  // 一括登録画面への導線（管理者ビュー専用。web admin タブの bulk-register 相当）。
  // 以前は TeamDetailScreen 側で「追加」ボタンと別行に描画していたが、実機フィードバックを
  // 受けてヘッダー行内で「追加」の左に並べる (isAdmin の表示条件は addButton と同一)
  const handleBulkRegister = useCallback(() => {
    navigation.navigate("TeamBulkRegister", { teamId });
  }, [navigation, teamId]);

  const handleEdit = useCallback((practice: Practice) => {
    // 管理者ビューの鉛筆ボタンからの編集導線であることを明示する (Sprint Contract #PM-1)。
    // handleAdd (新規作成) も同じ理由で origin を付与している (handleAdd 側コメント参照)。
    navigation.navigate("PracticeForm", {
      practiceId: practice.id,
      teamId,
      origin: "teamAdmin",
    });
  }, [navigation, teamId]);

  const handleAddLog = useCallback((practice: Practice) => {
    // admin はチーム全体の一括代理入力画面へ、非 admin は従来の本人入力フローへ分岐
    if (isAdmin) {
      navigation.navigate("TeamPracticeLogBulkForm", {
        practiceId: practice.id,
        teamId,
      });
      return;
    }
    navigation.navigate("PracticeTabForm", {
      practiceId: practice.id,
      teamId,
      initialTab: "log",
    });
  }, [navigation, teamId, isAdmin]);

  const handleOpenTimes = useCallback((practice: Practice) => {
    afterTimesClosedRef.current = null;
    openTimesIdRef.current = practice.id;
    setTimesModalPractice(practice);
    setTimesModalVisible(true);
  }, []);

  /**
   * シートを閉じ、閉じ終わってから next を実行する。
   * next なし (暗幕・戻る・×) では、閉じる途中の操作 (記録追加などを押した直後) を消さない
   */
  const closeTimesThen = useCallback((next?: () => void) => {
    if (next) afterTimesClosedRef.current = next;
    setTimesModalVisible(false);
  }, []);

  const handleTimesClosed = useCallback(() => {
    openTimesIdRef.current = null;
    setTimesModalPractice(null);
    const next = afterTimesClosedRef.current;
    afterTimesClosedRef.current = null;
    next?.();
  }, []);

  // 低速回線で削除中に再度押されないよう、削除は同時に1件だけにする
  const {
    pendingKey: deletingId,
    isPending: isDeletePending,
    run: runDelete,
    isBusy: isDeleteBusy,
  } = usePendingAction();

  const handleDelete = useCallback((practice: Practice, options?: { onDeleted?: () => void }) => {
    if (isDeleteBusy()) return;
    Alert.alert(
      t("teams.mobile.deleteConfirmTitle"),
      // チームの練習を消すと、メンバー全員の記録も一緒に消える (FK の CASCADE)
      `${t("teams.mobile.teamPracticeList.deleteConfirm")}\n${t("practice.teamPracticeDeleteIncludesMembersLogs")}`,
      [
        { text: t("common.cancel"), style: "cancel" },
        {
          text: t("common.delete"),
          style: "destructive",
          onPress: () => {
            void runDelete(practice.id, async () => {
              try {
                await deleteMutation.mutateAsync({ id: practice.id, teamId });
                // iOS カレンダーの予定も消す (日付詳細からの削除と同じ)。行はもう無いので、
                // 予定の ID の列を空にする DB 更新は要らず、カレンダー側の削除だけ行う。
                // 予定の ID が無い (連携していない・他の端末で作った) ときは何もしない。
                // 同期の失敗は削除の結果に影響させない。iOS 以外ではカレンダーの module を読み込まない
                if (Platform.OS === "ios" && practice.ios_calendar_event_id) {
                  try {
                    const { deleteCalendarEvent } = await import("@/services/iosCalendarSync");
                    await deleteCalendarEvent(practice.ios_calendar_event_id);
                  } catch (syncError) {
                    console.warn("カレンダー同期エラー:", syncError);
                  }
                }
                options?.onDeleted?.();
              } catch (error) {
                Alert.alert(
                  t("common.error"),
                  toUserFacingMessage(error, t("teams.mobile.teamPracticeList.deleteFailed")),
                  [{ text: "OK" }],
                );
              }
            });
          },
        },
      ],
    );
  }, [deleteMutation, teamId, t, runDelete, isDeleteBusy]);

  // シートの操作。利用者: 自分の記録追加。管理者: 記録代理入力だけ (自分の記録の入力は出さない)
  // と、見出しの編集・削除 (練習そのものの編集・削除は管理者だけ)。保護者には記録の操作を出さない
  const sheetPractice = timesModalPractice;
  let sheetActions: React.ReactNode = null;
  if (sheetPractice && !isGuardian) {
    sheetActions = (
      <SheetActionRow>
        {isAdmin ? (
          <SheetActionButton
            icon="edit-2"
            label={t("teams.mobile.teamPracticeList.recordBulkButton")}
            tone="green"
            testID="practice-sheet-proxy-log"
            onPress={() =>
              closeTimesThen(() =>
                navigation.navigate("TeamPracticeLogBulkForm", {
                  practiceId: sheetPractice.id,
                  teamId,
                }),
              )
            }
          />
        ) : (
          <SheetActionButton
            icon="plus"
            label={t("teams.mobile.teamPracticeList.addLog")}
            tone="green"
            testID="practice-sheet-add-log"
            onPress={() =>
              closeTimesThen(() =>
                navigation.navigate("PracticeTabForm", {
                  practiceId: sheetPractice.id,
                  teamId,
                  initialTab: "log",
                }),
              )
            }
          />
        )}
      </SheetActionRow>
    );
  }
  const sheetAdminIcons =
    sheetPractice && isAdmin ? (
      <SheetAdminIcons
        onEdit={() => closeTimesThen(() => handleEdit(sheetPractice))}
        onDelete={() =>
          handleDelete(sheetPractice, {
            onDeleted: () => {
              if (openTimesIdRef.current === sheetPractice.id) closeTimesThen();
            },
          })
        }
        isDeleting={deletingId === sheetPractice.id}
        deleteDisabled={isDeletePending}
      />
    ) : null;

  const modals = timesModalPractice && (
    <TeamPracticeTimesModal
      visible={timesModalVisible}
      onClose={() => closeTimesThen()}
      onClosed={handleTimesClosed}
      practiceId={timesModalPractice.id}
      isAdmin={isAdmin}
      heading={`${formatDate(timesModalPractice.date, "shortWithWeekday", dateLocale)} ${
        timesModalPractice.title || t("teams.mobile.fallbackPractice")
      }`}
      headerAccessory={sheetAdminIcons}
      actions={sheetActions}
    />
  );

  return {
    handleAdd,
    handleBulkRegister,
    handleEdit,
    handleAddLog,
    handleOpenTimes,
    handleDelete,
    deletingId,
    isDeletePending,
    modals,
  };
}

export function TeamPracticeList({ teamId, isAdmin }: TeamPracticeListProps) {
  const { supabase } = useAuth();
  const { t } = useTranslation();

  const { data: practices, isLoading, isError, error, refetch } = useTeamPracticesQuery(supabase, teamId);
  const {
    handleAdd,
    handleBulkRegister,
    handleEdit,
    handleAddLog,
    handleOpenTimes,
    handleDelete,
    deletingId,
    isDeletePending,
    modals,
  } = useTeamPracticeActions(teamId, isAdmin);

  const renderItem = useCallback(({ item }: { item: Practice }) => (
    <PracticeItem
      practice={item}
      isAdmin={isAdmin}
      onEdit={handleEdit}
      onDelete={handleDelete}
      onAddLog={handleAddLog}
      onOpenTimes={handleOpenTimes}
      isDeleting={deletingId === item.id}
      deleteDisabled={isDeletePending}
    />
  ), [isAdmin, handleEdit, handleDelete, handleAddLog, handleOpenTimes, deletingId, isDeletePending]);

  const keyExtractor = useCallback((item: Practice) => item.id, []);

  if (isLoading) {
    return (
      <View style={styles.centerContainer}>
        <ActivityIndicator size="large" color="#2563EB" />
        <Text style={styles.loadingText}>{t("teams.mobile.loadingShort")}</Text>
      </View>
    );
  }

  if (isError) {
    return (
      <View style={styles.centerContainer}>
        <Feather name="alert-circle" size={40} color="#DC2626" />
        <Text style={styles.errorText}>
          {error?.message || t("teams.mobile.teamPracticeList.fetchFailed")}
        </Text>
        <Pressable style={styles.retryButton} onPress={() => refetch()}>
          <Text style={styles.retryButtonText}>{t("common.retry")}</Text>
        </Pressable>
      </View>
    );
  }

  const items = practices ?? [];

  return (
    <View style={styles.container}>
      <View style={styles.header}>
        <Text style={styles.title} numberOfLines={1}>
          {t("teams.mobile.teamPracticeList.title", { count: items.length })}
        </Text>
        {isAdmin && (
          <View style={styles.headerActions}>
            <Pressable
              style={styles.bulkRegisterButton}
              onPress={handleBulkRegister}
              accessibilityRole="button"
              accessibilityLabel={t("teamsAdmin.tabs.bulkRegister")}
            >
              <Feather name="upload" size={14} color="#2563EB" />
              <Text style={styles.bulkRegisterButtonText}>
                {t("teamsAdmin.tabs.bulkRegister")}
              </Text>
            </Pressable>
            <Pressable style={styles.addButton} onPress={handleAdd} accessibilityRole="button">
              <Feather name="plus" size={16} color="#FFFFFF" />
              <Text style={styles.addButtonText}>
                {t("teams.mobile.teamPracticeList.addButton")}
              </Text>
            </Pressable>
          </View>
        )}
      </View>

      {items.length === 0 ? (
        <View style={styles.emptyContainer}>
          <Feather name="clock" size={40} color="#D1D5DB" />
          <Text style={styles.emptyText}>{t("teams.mobile.teamPracticeList.empty")}</Text>
          {isAdmin && (
            <Pressable style={styles.emptyAddButton} onPress={handleAdd}>
              <Text style={styles.emptyAddButtonText}>
                {t("teams.mobile.teamPracticeList.addButton")}
              </Text>
            </Pressable>
          )}
        </View>
      ) : (
        <FlatList
          // チームタブは OS のタブバーの上に出るので、末尾がタブバーに隠れないよう OS に下端の余白を足させる
          contentInsetAdjustmentBehavior="automatic"
          data={items}
          renderItem={renderItem}
          keyExtractor={keyExtractor}
          extraData={deletingId}
          contentContainerStyle={styles.listContent}
          showsVerticalScrollIndicator={false}
        />
      )}
      {modals}
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: colors.background,
  },
  header: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: 16,
    paddingVertical: 12,
    backgroundColor: "#FFFFFF",
    borderBottomWidth: 1,
    borderBottomColor: "#E5E7EB",
  },
  title: {
    fontSize: 15,
    fontWeight: "600",
    color: "#111827",
    flexShrink: 1,
    marginRight: 8,
  },
  headerActions: {
    flexDirection: "row",
    alignItems: "center",
    flexShrink: 0,
    flexWrap: "wrap",
    justifyContent: "flex-end",
    gap: 8,
  },
  bulkRegisterButton: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderWidth: 1,
    borderColor: "#2563EB",
    borderRadius: 6,
    backgroundColor: "#FFFFFF",
  },
  bulkRegisterButtonText: {
    fontSize: 13,
    fontWeight: "600",
    color: "#2563EB",
  },
  addButton: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    backgroundColor: "#2563EB",
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 6,
  },
  addButtonText: {
    fontSize: 13,
    fontWeight: "600",
    color: "#FFFFFF",
  },
  listContent: {
    padding: 12,
    gap: 8,
  },
  item: {
    ...cardSurface,
    padding: 12,
  },
  itemHeader: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    marginBottom: 4,
  },
  itemDateRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    flexShrink: 1,
  },
  /** 予定タブ: 左に日付 (EventDateBlock)、中央にカードの中身、右にボタン。出欠タブの行と同じく上下中央に揃える */
  itemWithDateBlock: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
  },
  /** 予定タブ: 出欠タブの行と同じく上下の余白を 10 にし、行の間を詰める */
  itemCompact: {
    paddingVertical: 10,
  },
  itemHeaderCompact: {
    marginBottom: 1,
  },
  itemRowCompact: {
    marginBottom: 0,
  },
  itemNoteCompact: {
    marginTop: 1,
  },
  itemMainColumn: {
    flex: 1,
    minWidth: 0,
  },
  /** 予定タブで、日付の代わりに上の行に出す練習名 */
  itemHeaderTitle: {
    fontSize: 14,
    fontWeight: "600",
    color: "#111827",
  },
  itemDate: {
    fontSize: 14,
    fontWeight: "600",
    color: "#374151",
  },
  itemActions: {
    flexDirection: "row",
    gap: 8,
  },
  editButton: {
    padding: 4,
  },
  deleteButton: {
    padding: 4,
  },
  deleteButtonDisabled: {
    opacity: 0.4,
  },
  itemTitle: {
    fontSize: 14,
    fontWeight: "500",
    color: "#111827",
    marginBottom: 2,
  },
  itemRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    marginBottom: 2,
  },
  itemPlace: {
    fontSize: 12,
    color: "#6B7280",
  },
  itemNote: {
    fontSize: 12,
    color: "#9CA3AF",
    marginTop: 4,
  },
  itemBodyRow: {
    flexDirection: "row",
    alignItems: "flex-start",
    justifyContent: "space-between",
    gap: 12,
  },
  itemInfoColumn: {
    flex: 1,
  },
  logButton: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    flexShrink: 0,
    paddingVertical: 6,
    paddingHorizontal: 10,
    borderRadius: 6,
    borderWidth: 1,
    // 練習系は緑、大会系は青で統一する (大会カードの記録ボタンは青)
    borderColor: "#059669",
  },
  logButtonText: {
    fontSize: 12,
    fontWeight: "600",
    color: "#059669",
  },
  centerContainer: {
    flex: 1,
    justifyContent: "center",
    alignItems: "center",
    padding: 40,
    gap: 12,
  },
  loadingText: {
    fontSize: 14,
    color: "#6B7280",
  },
  errorText: {
    fontSize: 14,
    color: "#DC2626",
    textAlign: "center",
  },
  retryButton: {
    backgroundColor: "#2563EB",
    paddingHorizontal: 20,
    paddingVertical: 10,
    borderRadius: 8,
  },
  retryButtonText: {
    fontSize: 14,
    fontWeight: "600",
    color: "#FFFFFF",
  },
  emptyContainer: {
    flex: 1,
    justifyContent: "center",
    alignItems: "center",
    padding: 40,
    gap: 12,
  },
  emptyText: {
    fontSize: 14,
    color: "#9CA3AF",
    textAlign: "center",
  },
  emptyAddButton: {
    backgroundColor: "#2563EB",
    paddingHorizontal: 20,
    paddingVertical: 10,
    borderRadius: 8,
    marginTop: 4,
  },
  emptyAddButtonText: {
    fontSize: 14,
    fontWeight: "600",
    color: "#FFFFFF",
  },
});
