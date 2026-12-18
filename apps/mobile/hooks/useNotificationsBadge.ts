"use client";

import { useCallback, useMemo } from "react";
import AsyncStorage from "@react-native-async-storage/async-storage";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useAuth } from "@/contexts/AuthProvider";
import { useUnreadRecordFeedbacksQuery } from "@apps/shared/hooks/queries/recordFeedbacks";
import { notificationsLastOpenedStorageKey } from "@apps/shared/utils/notificationsBadge";
import {
  announcementTime,
  useTeamAnnouncementsFeed,
} from "@/hooks/useTeamAnnouncementsFeed";

const lastOpenedQueryKey = (userId: string | undefined) =>
  ["notifications", "lastOpenedAt", userId ?? ""] as const;

/**
 * ヘッダーのお知らせボタンの赤い点。
 * 未読の記録 FB があるか、お知らせ画面を最後に開いた時刻 (lastOpenedAt) より新しいチームのお知らせがあれば true。
 * lastOpenedAt は AsyncStorage にユーザーごとに ISO 8601 で保存し、react-query のキャッシュに載せて
 * 全てのヘッダーで共有する (markOpened で更新すると、どのタブのヘッダーの点もすぐ消える)。
 * 保存値が無い初回は、今の時刻を保存して点を出さない (インストール前のお知らせで点を出さないため)。
 */
export function useNotificationsBadge() {
  const { supabase, user } = useAuth();
  const userId = user?.id;
  const queryClient = useQueryClient();

  const { data: lastOpenedAt } = useQuery<string>({
    queryKey: lastOpenedQueryKey(userId),
    queryFn: async () => {
      if (!userId) throw new Error("userId is required");
      const key = notificationsLastOpenedStorageKey(userId);
      const saved = await AsyncStorage.getItem(key);
      if (saved && !Number.isNaN(Date.parse(saved))) return saved;
      const now = new Date().toISOString();
      await AsyncStorage.setItem(key, now);
      return now;
    },
    enabled: !!userId,
    staleTime: Infinity,
    gcTime: Infinity,
  });

  const { data: unreadFeedbacks = [] } = useUnreadRecordFeedbacksQuery(
    supabase,
    userId,
  );
  const { items } = useTeamAnnouncementsFeed();

  const hasUnread = useMemo(() => {
    if (unreadFeedbacks.length > 0) return true;
    if (!lastOpenedAt) return false;
    const openedAt = Date.parse(lastOpenedAt);
    return items.some(
      ({ announcement }) => announcementTime(announcement) > openedAt,
    );
  }, [unreadFeedbacks.length, lastOpenedAt, items]);

  /** お知らせ画面に入ったときに呼ぶ。最後に開いた時刻を今にする */
  const markOpened = useCallback(async () => {
    if (!userId) return;
    const now = new Date().toISOString();
    // 初回の読み込みが終わる前に呼ばれても、その結果で上書きされないようにする
    await queryClient.cancelQueries({ queryKey: lastOpenedQueryKey(userId) });
    queryClient.setQueryData(lastOpenedQueryKey(userId), now);
    await AsyncStorage.setItem(notificationsLastOpenedStorageKey(userId), now);
  }, [userId, queryClient]);

  return { hasUnread, markOpened };
}
