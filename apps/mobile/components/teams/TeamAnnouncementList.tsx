import React, { useState } from "react";
import { View, Text, Pressable, Platform, StyleSheet, ActivityIndicator, ScrollView } from "react-native";
import { FlashList } from "@shopify/flash-list";
import { useTranslation } from "react-i18next";
import { formatDateTime } from "@apps/shared/utils/date";
import { useDateLocale } from "@/hooks/useDateLocale";
import { useSafeInsets } from "@/hooks/useSafeInsets";
import { getAutoAdjustedFooterPadding } from "@/utils/safeFooterPadding";
import type { TeamAnnouncement } from "@swim-hub/shared/types";
import { LoadingSpinner } from "@/components/layout/LoadingSpinner";
import { ErrorView } from "@/components/layout/ErrorView";
import { cardSurface } from "@/constants/theme";
import { CenterModal } from "@/components/ui/CenterModal";

interface TeamAnnouncementListProps {
  announcements: TeamAnnouncement[];
  isLoading: boolean;
  isError: boolean;
  error: Error | null;
  isAdmin: boolean;
  onRetry?: () => void;
  onCreateNew?: () => void;
  onEdit?: (announcement: TeamAnnouncement) => void;
  onDelete?: (announcementId: string) => void;
  /** 削除中のお知らせ id。削除中は全ての削除ボタンを押せなくする */
  deletingId?: string | null;
}

/**
 * チームお知らせ一覧コンポーネント
 * 一覧では本文を3行までにし、項目を押すとポップアップで全文を見せる
 * (お知らせ画面 (NotificationsScreen) のチームのお知らせ詳細と同じ形)
 */
export const TeamAnnouncementList: React.FC<TeamAnnouncementListProps> = ({
  announcements,
  isLoading,
  isError,
  error,
  isAdmin,
  onRetry,
  onCreateNew,
  onEdit,
  onDelete,
  deletingId = null,
}) => {
  const { t } = useTranslation();
  const insets = useSafeInsets();
  const locale = useDateLocale();
  // 全文を表示するお知らせ。閉じるアニメーション中も中身を残すため、開閉フラグと分けて持つ
  const [detailAnnouncement, setDetailAnnouncement] = useState<TeamAnnouncement | null>(null);
  const [isDetailOpen, setIsDetailOpen] = useState(false);
  const openDetail = (announcement: TeamAnnouncement) => {
    setDetailAnnouncement(announcement);
    setIsDetailOpen(true);
  };

  // ローディング状態
  if (isLoading && announcements.length === 0) {
    return (
      <View style={styles.container}>
        <LoadingSpinner message={t("teams.mobile.announcementLoading")} />
      </View>
    );
  }

  // エラー状態 (表示できるお知らせが無いときだけ。再取得の失敗は親画面のバナーで伝える)
  if (isError && error && announcements.length === 0) {
    return (
      <View style={styles.container}>
        <ErrorView
          message={error.message || t("teams.mobile.announcementFetchFailed")}
          error={error}
          onRetry={onRetry}
        />
      </View>
    );
  }

  // 日付フォーマット
  const formatAnnouncementDate = (dateString: string): string => {
    return formatDateTime(dateString, "long", locale);
  };

  return (
    <View style={styles.container}>
      {/* 管理者向けの作成ボタン */}
      {isAdmin && onCreateNew && (
        <View style={styles.actionBar}>
          <Pressable style={styles.createButton} onPress={onCreateNew}>
            <Text style={styles.createButtonText}>{t("teams.mobile.announcementListCreateButton")}</Text>
          </Pressable>
        </View>
      )}

      {/* お知らせ一覧 */}
      {announcements.length > 0 ? (
        <FlashList
          // iOS は OS に下端の余白を足させる。Android は edge-to-edge でナビゲーションバーの背後まで
          // 描かれるので、末尾に inset 分の余白を自分で足す (contentContainerStyle)
          contentInsetAdjustmentBehavior="automatic"
          data={announcements}
          keyExtractor={(item) => item.id}
          extraData={deletingId}
          renderItem={({ item }) => {
            const isPublished = item.is_published;
            const startAt = item.start_at ? formatAnnouncementDate(item.start_at) : null;
            const endAt = item.end_at ? formatAnnouncementDate(item.end_at) : null;

            return (
              <View style={styles.announcementItem}>
                <View style={styles.announcementHeader}>
                  <Pressable
                    style={styles.announcementInfo}
                    onPress={() => openDetail(item)}
                    accessibilityRole="button"
                    accessibilityLabel={item.title}
                    testID={`team-announcement-${item.id}`}
                  >
                    <Text style={styles.announcementTitle} numberOfLines={2}>
                      {item.title}
                    </Text>
                    <View style={styles.announcementMeta}>
                      <Text style={styles.announcementDate}>
                        {item.created_at ? formatAnnouncementDate(item.created_at) : "-"}
                      </Text>
                      {!isPublished && (
                        <View style={styles.draftBadge}>
                          <Text style={styles.draftBadgeText}>{t("common.draft")}</Text>
                        </View>
                      )}
                    </View>
                    {startAt && endAt && (
                      <Text style={styles.announcementPeriod}>
                        {t("teams.mobile.announcementPublishPeriod", { start: startAt, end: endAt })}
                      </Text>
                    )}
                  </Pressable>
                  {isAdmin && (onEdit || onDelete) && (
                    <View style={styles.announcementActions}>
                      {onEdit && (
                        <Pressable style={styles.actionButton} onPress={() => onEdit(item)}>
                          <Text style={styles.actionButtonText}>{t("common.edit")}</Text>
                        </Pressable>
                      )}
                      {onDelete && (
                        <Pressable
                          style={[
                            styles.actionButton,
                            styles.deleteButton,
                            deletingId !== null && styles.deleteButtonDisabled,
                          ]}
                          onPress={() => onDelete(item.id)}
                          disabled={deletingId !== null}
                          accessibilityRole="button"
                          accessibilityLabel={t("common.delete")}
                          accessibilityState={{
                            disabled: deletingId !== null,
                            busy: deletingId === item.id,
                          }}
                        >
                          {deletingId === item.id ? (
                            <ActivityIndicator size="small" color="#DC2626" />
                          ) : (
                            <Text style={[styles.actionButtonText, styles.deleteButtonText]}>
                              {t("common.delete")}
                            </Text>
                          )}
                        </Pressable>
                      )}
                    </View>
                  )}
                </View>
                {item.content && (
                  // 読み上げではタイトルの項目から全文を開けるので、本文側は押せる領域としてだけ足す
                  <Pressable onPress={() => openDetail(item)} accessible={false}>
                    <Text style={styles.announcementContent} numberOfLines={3}>
                      {item.content}
                    </Text>
                  </Pressable>
                )}
              </View>
            );
          }}
          contentContainerStyle={{
            ...styles.listContent,
            paddingBottom: getAutoAdjustedFooterPadding(16, insets.bottom, Platform.OS),
          }}
        />
      ) : (
        <View style={styles.emptyContainer}>
          <Text style={styles.emptyText}>{t("teams.mobile.announcementListEmpty")}</Text>
          {isAdmin && onCreateNew && (
            <Pressable style={styles.emptyCreateButton} onPress={onCreateNew}>
              <Text style={styles.emptyCreateButtonText}>{t("teams.mobile.announcementListEmptyCreate")}</Text>
            </Pressable>
          )}
        </View>
      )}

      {/* お知らせの全文 */}
      <CenterModal
        visible={isDetailOpen}
        onClose={() => setIsDetailOpen(false)}
        closeAccessibilityLabel={t("common.close")}
      >
        {detailAnnouncement && (
          <View
            style={styles.detail}
            testID={`team-announcement-detail-${detailAnnouncement.id}`}
          >
            <Text style={styles.detailTitle}>{detailAnnouncement.title}</Text>
            <Text style={styles.detailDate}>
              {detailAnnouncement.created_at
                ? formatAnnouncementDate(detailAnnouncement.created_at)
                : "-"}
            </Text>
            <ScrollView style={styles.detailBody}>
              <Text style={styles.detailContent}>{detailAnnouncement.content}</Text>
            </ScrollView>
          </View>
        )}
      </CenterModal>
    </View>
  );
};

const styles = StyleSheet.create({
  detail: {
    gap: 4,
    paddingRight: 24,
  },
  detailTitle: {
    fontSize: 16,
    fontWeight: "700",
    color: "#111827",
  },
  detailDate: {
    fontSize: 12,
    color: "#6B7280",
  },
  detailBody: {
    marginTop: 8,
    maxHeight: 360,
  },
  detailContent: {
    fontSize: 14,
    lineHeight: 21,
    color: "#374151",
  },
  container: {
    flex: 1,
    backgroundColor: "#FFFFFF",
  },
  actionBar: {
    padding: 16,
    borderBottomWidth: 1,
    borderBottomColor: "#E5E7EB",
  },
  createButton: {
    backgroundColor: "#2563EB",
    paddingVertical: 12,
    paddingHorizontal: 16,
    borderRadius: 8,
    alignItems: "center",
  },
  createButtonText: {
    fontSize: 16,
    fontWeight: "600",
    color: "#FFFFFF",
  },
  listContent: {
    padding: 16,
    gap: 12,
  },
  announcementItem: {
    ...cardSurface,
    padding: 16,
  },
  announcementHeader: {
    marginBottom: 8,
  },
  announcementInfo: {
    gap: 4,
  },
  announcementTitle: {
    fontSize: 16,
    fontWeight: "600",
    color: "#111827",
    marginBottom: 4,
  },
  announcementMeta: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
  },
  announcementDate: {
    fontSize: 12,
    color: "#6B7280",
  },
  draftBadge: {
    backgroundColor: "#FEF3C7",
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 4,
  },
  draftBadgeText: {
    fontSize: 10,
    fontWeight: "500",
    color: "#92400E",
  },
  announcementPeriod: {
    fontSize: 12,
    color: "#6B7280",
    marginTop: 4,
  },
  announcementActions: {
    flexDirection: "row",
    gap: 8,
    marginTop: 8,
  },
  actionButton: {
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 6,
    backgroundColor: "#F3F4F6",
  },
  actionButtonText: {
    fontSize: 14,
    fontWeight: "500",
    color: "#374151",
  },
  deleteButton: {
    backgroundColor: "#FEF2F2",
  },
  deleteButtonText: {
    color: "#DC2626",
  },
  deleteButtonDisabled: {
    opacity: 0.4,
  },
  announcementContent: {
    fontSize: 14,
    color: "#374151",
    lineHeight: 20,
    marginTop: 8,
  },
  emptyContainer: {
    flex: 1,
    justifyContent: "center",
    alignItems: "center",
    padding: 40,
  },
  emptyText: {
    fontSize: 16,
    color: "#6B7280",
    marginBottom: 16,
  },
  emptyCreateButton: {
    backgroundColor: "#2563EB",
    paddingVertical: 12,
    paddingHorizontal: 24,
    borderRadius: 8,
  },
  emptyCreateButtonText: {
    fontSize: 16,
    fontWeight: "600",
    color: "#FFFFFF",
  },
});
