"use client";

import React, { useCallback, useMemo, useState } from "react";
import {
  View,
  Text,
  ScrollView,
  Pressable,
  RefreshControl,
  Platform,
  StyleSheet,
} from "react-native";
import { Feather } from "@expo/vector-icons";
import { useFocusEffect, useNavigation } from "@react-navigation/native";
import type { NativeStackNavigationProp } from "@react-navigation/native-stack";
import { useTranslation } from "react-i18next";
import { formatDateTime } from "@apps/shared/utils/date";
import { useReceivedRecordFeedbacksQuery } from "@apps/shared/hooks/queries/recordFeedbacks";
import type {
  ReceivedRecordFeedback,
  TeamAnnouncement,
} from "@swim-hub/shared/types";
import { useAuth } from "@/contexts/AuthProvider";
import { RetryView } from "@/components/layout/RetryView";
import { LoadingSpinner } from "@/components/layout/LoadingSpinner";
import { CenterModal } from "@/components/ui/CenterModal";
import { useDateLocale } from "@/hooks/useDateLocale";
import { useNotificationsBadge } from "@/hooks/useNotificationsBadge";
import { usePullToRefresh } from "@/hooks/usePullToRefresh";
import { useSafeInsets } from "@/hooks/useSafeInsets";
import {
  announcementTime,
  useTeamAnnouncementsFeed,
} from "@/hooks/useTeamAnnouncementsFeed";
import { getAutoAdjustedFooterPadding } from "@/utils/safeFooterPadding";
import { cardSurface, colors } from "@/constants/theme";
import type { MainStackParamList } from "@/navigation/types";

type NotificationItem =
  | {
      kind: "announcement";
      id: string;
      at: number;
      announcement: TeamAnnouncement;
      teamName: string;
    }
  | {
      kind: "feedback";
      id: string;
      at: number;
      feedback: ReceivedRecordFeedback;
    };

/** 新しさの比較用。読めない日時は一番古い扱いにする */
const toTime = (iso: string): number => {
  const time = Date.parse(iso);
  return Number.isNaN(time) ? 0 : time;
};

/**
 * ヘッダーのお知らせ (ベル) から開く画面。
 * 所属チームのお知らせと、自分宛ての記録 FB を1本のリストに新しい順で並べる。
 * 入ったら「最後に開いた時刻」を更新して、ヘッダーの赤い点を消す
 * (未読の FB は記録を開いて既読になるまで点が残る)。
 */
export const NotificationsScreen: React.FC = () => {
  const { t } = useTranslation();
  const locale = useDateLocale();
  const insets = useSafeInsets();
  const navigation =
    useNavigation<NativeStackNavigationProp<MainStackParamList>>();
  const { supabase, user } = useAuth();
  const { markOpened } = useNotificationsBadge();
  const feed = useTeamAnnouncementsFeed();
  const received = useReceivedRecordFeedbacksQuery(supabase, user?.id);
  const [openAnnouncement, setOpenAnnouncement] =
    useState<TeamAnnouncement | null>(null);
  const [isDetailOpen, setIsDetailOpen] = useState(false);

  useFocusEffect(
    useCallback(() => {
      void markOpened();
    }, [markOpened]),
  );

  const { refetch: refetchAnnouncements } = feed;
  const { refetch: refetchReceived } = received;
  const refreshAll = useCallback(
    () => Promise.allSettled([refetchAnnouncements(), refetchReceived()]),
    [refetchAnnouncements, refetchReceived],
  );
  const { refreshing, handleRefresh } = usePullToRefresh(refreshAll);

  const items = useMemo<NotificationItem[]>(() => {
    const merged: NotificationItem[] = [
      ...feed.items.map(({ announcement, teamName }) => ({
        kind: "announcement" as const,
        id: `announcement-${announcement.id}`,
        at: announcementTime(announcement),
        announcement,
        teamName,
      })),
      ...(received.data ?? []).map((feedback) => ({
        kind: "feedback" as const,
        id: `feedback-${feedback.id}`,
        at: toTime(feedback.updated_at),
        feedback,
      })),
    ];
    return merged.sort((a, b) => b.at - a.at);
  }, [feed.items, received.data]);

  const handleOpenFeedback = useCallback(
    (feedback: ReceivedRecordFeedback) => {
      // push で重ねたこの画面を閉じてから、底の MainTabs の大会タブで記録の詳細を開く
      // (v7 の navigate は戻らず MainTabs をもう1つ積むため、先に閉じる)
      navigation.goBack();
      navigation.navigate("MainTabs", {
        screen: "Competitions",
        params: {
          openRecord: {
            recordId: feedback.record_id,
            competitionId: feedback.competition_id,
            competitionTitle: feedback.competition_title,
            competitionDate: feedback.competition_date,
            requestKey: `${feedback.id}:${Date.now()}`,
          },
        },
      });
    },
    [navigation],
  );

  const isLoading = feed.teamsLoading || received.isLoading;
  const isError = feed.teamsError || received.isError;

  if (items.length === 0 && isLoading) {
    return (
      <View style={styles.center} testID="notifications-loading">
        <LoadingSpinner message={t("notifications.screen.loading")} />
      </View>
    );
  }

  if (items.length === 0 && isError) {
    return (
      <View style={styles.center} testID="notifications-error">
        <RetryView
          message={t("notifications.screen.loadFailed")}
          onRetry={() => {
            void refreshAll();
          }}
        />
      </View>
    );
  }

  return (
    <>
      <ScrollView
        style={styles.container}
        contentContainerStyle={[
          styles.content,
          {
            paddingBottom: getAutoAdjustedFooterPadding(
              24,
              insets.bottom,
              Platform.OS,
            ),
          },
        ]}
        contentInsetAdjustmentBehavior="automatic"
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={handleRefresh}
            colors={["#2563EB"]}
            tintColor="#2563EB"
          />
        }
      >
        {items.length === 0 ? (
          <View style={styles.empty} testID="notifications-empty">
            <Feather name="bell-off" size={40} color="#9CA3AF" />
            <Text style={styles.emptyText}>
              {t("notifications.screen.empty")}
            </Text>
          </View>
        ) : (
          items.map((item) =>
            item.kind === "announcement" ? (
              <Pressable
                key={item.id}
                style={styles.row}
                onPress={() => {
                  setOpenAnnouncement(item.announcement);
                  setIsDetailOpen(true);
                }}
                accessibilityRole="button"
                testID={`announcement-${item.announcement.id}`}
              >
                <Feather name="volume-2" size={18} color="#2563EB" />
                <View style={styles.rowBody}>
                  <Text style={styles.rowLabel} numberOfLines={1}>
                    {t("notifications.screen.teamAnnouncement", {
                      teamName: item.teamName,
                    })}
                  </Text>
                  <Text style={styles.rowTitle} numberOfLines={2}>
                    {item.announcement.title}
                  </Text>
                  <Text style={styles.rowDate}>
                    {formatDateTime(
                      item.announcement.updated_at ??
                        item.announcement.created_at,
                      "shortDate",
                      locale,
                    )}
                  </Text>
                </View>
              </Pressable>
            ) : (
              <Pressable
                key={item.id}
                style={styles.row}
                onPress={() => handleOpenFeedback(item.feedback)}
                accessibilityRole="button"
                testID={`feedback-${item.feedback.id}`}
              >
                <Feather name="message-circle" size={18} color="#2563EB" />
                <View style={styles.rowBody}>
                  <Text style={styles.rowTitle} numberOfLines={2}>
                    {feedbackTitle(item.feedback, t)}
                  </Text>
                  <Text style={styles.rowExcerpt} numberOfLines={2}>
                    {item.feedback.content}
                  </Text>
                  <Text style={styles.rowDate}>
                    {formatDateTime(
                      item.feedback.updated_at,
                      "shortDate",
                      locale,
                    )}
                  </Text>
                </View>
                {item.feedback.read_at === null && (
                  <View
                    style={styles.unreadDot}
                    accessibilityLabel={t("notifications.screen.unread")}
                  />
                )}
              </Pressable>
            ),
          )
        )}
      </ScrollView>
      <CenterModal
        visible={isDetailOpen}
        onClose={() => setIsDetailOpen(false)}
        closeAccessibilityLabel={t("common.close")}
      >
        {openAnnouncement && (
          <View
            style={styles.detail}
            testID={`announcement-detail-${openAnnouncement.id}`}
          >
            <Text style={styles.detailTitle}>{openAnnouncement.title}</Text>
            <Text style={styles.rowDate}>
              {formatDateTime(
                openAnnouncement.updated_at ?? openAnnouncement.created_at,
                "shortDate",
                locale,
              )}
            </Text>
            <ScrollView style={styles.detailBody}>
              <Text style={styles.detailContent}>
                {openAnnouncement.content}
              </Text>
            </ScrollView>
          </View>
        )}
      </CenterModal>
    </>
  );
};

function feedbackTitle(
  feedback: ReceivedRecordFeedback,
  t: (key: string, options?: Record<string, unknown>) => string,
): string {
  const author =
    feedback.author_name || t("notifications.screen.unknownAuthor");
  return feedback.competition_title
    ? t("notifications.screen.feedbackWithCompetition", {
        author,
        competition: feedback.competition_title,
      })
    : t("notifications.screen.feedbackWithoutCompetition", { author });
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: colors.background,
  },
  content: {
    paddingHorizontal: 16,
    paddingTop: 12,
    gap: 8,
  },
  center: {
    flex: 1,
    justifyContent: "center",
    backgroundColor: colors.background,
  },
  row: {
    ...cardSurface,
    flexDirection: "row",
    alignItems: "flex-start",
    gap: 10,
    paddingHorizontal: 12,
    paddingVertical: 12,
  },
  rowBody: {
    flex: 1,
    gap: 2,
  },
  rowLabel: {
    fontSize: 12,
    fontWeight: "700",
    color: "#374151",
  },
  rowTitle: {
    fontSize: 15,
    fontWeight: "600",
    color: "#111827",
  },
  rowExcerpt: {
    fontSize: 13,
    color: "#4B5563",
  },
  rowDate: {
    fontSize: 12,
    color: "#6B7280",
  },
  unreadDot: {
    width: 10,
    height: 10,
    borderRadius: 5,
    marginTop: 4,
    backgroundColor: "#2563EB",
  },
  empty: {
    alignItems: "center",
    gap: 12,
    paddingVertical: 64,
  },
  emptyText: {
    fontSize: 14,
    color: "#6B7280",
  },
  detail: {
    gap: 4,
    paddingRight: 24,
  },
  detailTitle: {
    fontSize: 16,
    fontWeight: "700",
    color: "#111827",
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
});
