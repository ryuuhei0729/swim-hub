import React, { useMemo, useState } from "react";
import {
  View,
  Text,
  Pressable,
  StyleSheet,
  ActivityIndicator,
  type StyleProp,
  type ViewStyle,
} from "react-native";
import { Feather } from "@expo/vector-icons";
import { useTranslation } from "react-i18next";
import { FOCUS_POINT_MAX_ACTIVE } from "@apps/shared/constants/focusPoints";
import { splitFocusPoints, useFocusPointsQuery } from "@apps/shared/hooks/queries/focusPoints";
import { formatDate } from "@apps/shared/utils/date";
import { useAuth } from "@/contexts/AuthProvider";
import { useDateLocale } from "@/hooks/useDateLocale";
import { cardSurface, colors } from "@/constants/theme";
import { FocusPointFormSheet } from "./FocusPointFormSheet";

interface FocusPointCardProps {
  /** 身についたものの一覧も出す (目標タブ用。ホームでは出さない) */
  showMastered?: boolean;
  /**
   * 0件のときに案内と大きなボタンを出さず、見出しと「＋ 追加」の1行だけにする (ホーム用)。
   * ホームでは常に出すので、使っていない人の画面を広く取らないため
   */
  compactEmpty?: boolean;
  style?: StyleProp<ViewStyle>;
}

/**
 * フォーカスポイント (数字で測らない、泳ぎで意識すること) のカード。
 * ホーム (お知らせの下に常に出す) と目標タブの両方に置き、どちらからでも追加・編集できる
 * (追加・編集は画面を移らず、下から出るシート FocusPointFormSheet で行う)。
 * 取り組み中は FOCUS_POINT_MAX_ACTIVE 個までで、埋まっている間は「＋ 追加」を出さない
 * (別の端末で増えていた場合は、保存時に DB の上限エラーをフォームに出す)。
 * 縦に場所を取らないよう、件数は出さず、取り組み中は詰めた箇条書きで並べる (メモは出さない)
 */
export const FocusPointCard: React.FC<FocusPointCardProps> = ({
  showMastered = false,
  compactEmpty = false,
  style,
}) => {
  const { supabase, user } = useAuth();
  const { t } = useTranslation();
  const locale = useDateLocale();
  // isPending: まだデータが無い間 (クエリが無効のあいだも含む)。isLoading だと無効のとき false になり、
  // 読み込み前に「まだありません」の案内が一瞬出てしまう
  const { data, isPending, isError: queryFailed } = useFocusPointsQuery(supabase, user?.id);
  // 再取得に失敗しても、手元に前回の一覧 (空の一覧も含む) があればそれを見せる (オフライン時)。
  // 一度も取れていないときだけエラー表示にする
  const isError = queryFailed && data === undefined;
  const { active, mastered } = useMemo(() => splitFocusPoints(data ?? []), [data]);
  const [isMasteredOpen, setIsMasteredOpen] = useState(false);
  // 追加・編集のシート。閉じている間も対象は残す (閉じるアニメーションの間に中身が変わらないように)
  const [isFormOpen, setIsFormOpen] = useState(false);
  const [formFocusPointId, setFormFocusPointId] = useState<string | undefined>(undefined);

  const isFull = active.length >= FOCUS_POINT_MAX_ACTIVE;
  const isCompactEmpty = compactEmpty && active.length === 0;

  const handleAdd = () => {
    if (isFull) return;
    setFormFocusPointId(undefined);
    setIsFormOpen(true);
  };

  const openEdit = (focusPointId: string) => {
    setFormFocusPointId(focusPointId);
    setIsFormOpen(true);
  };

  const formSheet = (
    <FocusPointFormSheet
      visible={isFormOpen}
      focusPointId={formFocusPointId}
      onClose={() => setIsFormOpen(false)}
    />
  );

  if (isPending && !isError) {
    return (
      <View style={[styles.card, styles.loading, style]} testID="focus-points-loading">
        <ActivityIndicator color={colors.primary} />
      </View>
    );
  }

  return (
    <View style={[styles.card, style]} testID="focus-points-card">
      <View style={styles.header}>
        <Text style={styles.kicker}>{t("focusPoints.title")}</Text>
        {!isError && !isFull && (active.length > 0 || isCompactEmpty) && (
          <Pressable
            onPress={handleAdd}
            style={styles.addButton}
            accessibilityRole="button"
            accessibilityLabel={t("focusPoints.addAria")}
            testID="focus-points-add"
          >
            <Text style={styles.addText}>{t("focusPoints.add")}</Text>
          </Pressable>
        )}
      </View>

      {isError ? (
        <Text style={styles.errorText}>{t("focusPoints.loadError")}</Text>
      ) : isCompactEmpty ? null : active.length === 0 ? (
        <View style={styles.empty}>
          <Text style={styles.emptyTitle}>{t("focusPoints.emptyTitle")}</Text>
          <Text style={styles.emptyDescription}>{t("focusPoints.emptyDescription")}</Text>
          <Pressable
            style={styles.primaryButton}
            onPress={handleAdd}
            accessibilityRole="button"
            testID="focus-points-add-first"
          >
            <Text style={styles.primaryButtonText}>{t("focusPoints.addAria")}</Text>
          </Pressable>
        </View>
      ) : (
        <View style={styles.list}>
          {active.map((point) => (
            <Pressable
              key={point.id}
              style={({ pressed }) => [styles.row, pressed && styles.rowPressed]}
              onPress={() => openEdit(point.id)}
              accessibilityRole="button"
              accessibilityLabel={t("focusPoints.editAria", { title: point.title })}
            >
              <View style={styles.bullet} />
              <Text style={styles.rowTitle} numberOfLines={2}>
                {point.title}
              </Text>
            </Pressable>
          ))}
        </View>
      )}

      {showMastered && !isError && mastered.length > 0 && (
        <View style={styles.mastered}>
          <Pressable
            style={styles.masteredToggle}
            onPress={() => setIsMasteredOpen((open) => !open)}
            accessibilityRole="button"
            accessibilityLabel={t("focusPoints.masteredTitle", { count: mastered.length })}
            accessibilityState={{ expanded: isMasteredOpen }}
          >
            <Text style={styles.masteredToggleText}>
              {t("focusPoints.masteredTitle", { count: mastered.length })}
            </Text>
            <Feather
              name={isMasteredOpen ? "chevron-up" : "chevron-down"}
              size={16}
              color={colors.textSecondary}
            />
          </Pressable>
          {isMasteredOpen &&
            mastered.map((point) => (
              <Pressable
                key={point.id}
                style={({ pressed }) => [styles.masteredRow, pressed && styles.rowPressed]}
                onPress={() => openEdit(point.id)}
                accessibilityRole="button"
                accessibilityLabel={t("focusPoints.editAria", { title: point.title })}
              >
                <Text style={styles.masteredTitle}>{point.title}</Text>
                <Text style={styles.masteredDate}>
                  {t("focusPoints.masteredOn", {
                    date: formatDate(point.mastered_at, "numeric", locale),
                  })}
                </Text>
              </Pressable>
            ))}
        </View>
      )}

      {formSheet}
    </View>
  );
};

const styles = StyleSheet.create({
  card: {
    ...cardSurface,
    padding: 14,
  },
  loading: {
    minHeight: 120,
    alignItems: "center",
    justifyContent: "center",
  },
  header: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 8,
  },
  // 押せる範囲を 44pt 確保しつつ、見た目の位置はカードの右上に合わせる
  addButton: {
    minHeight: 44,
    minWidth: 44,
    paddingHorizontal: 8,
    marginVertical: -12,
    marginRight: -8,
    alignItems: "center",
    justifyContent: "center",
  },
  kicker: {
    flexShrink: 1,
    fontSize: 12,
    fontWeight: "600",
    color: colors.primary,
  },
  addText: {
    fontSize: 13,
    fontWeight: "600",
    color: colors.primary,
  },
  errorText: {
    marginTop: 8,
    fontSize: 13,
    color: "#DC2626",
  },
  empty: {
    marginTop: 8,
    alignItems: "center",
    paddingVertical: 8,
    gap: 4,
  },
  emptyTitle: {
    fontSize: 14,
    fontWeight: "600",
    color: colors.textPrimary,
    textAlign: "center",
  },
  emptyDescription: {
    fontSize: 12,
    color: colors.textSecondary,
    textAlign: "center",
    lineHeight: 18,
  },
  primaryButton: {
    marginTop: 8,
    paddingHorizontal: 16,
    paddingVertical: 10,
    borderRadius: 8,
    backgroundColor: colors.primary,
  },
  primaryButtonText: {
    fontSize: 14,
    fontWeight: "600",
    color: "#FFFFFF",
  },
  list: {
    marginTop: 4,
  },
  // 箇条書きの1行。行の間は詰めて、カードの縦幅を小さくする (区切り線も引かない)
  row: {
    flexDirection: "row",
    alignItems: "flex-start",
    gap: 8,
    paddingVertical: 3,
  },
  rowPressed: {
    opacity: 0.6,
  },
  // 1行目の文字の高さの真ん中に置く ((lineHeight 21 - 6) / 2)
  bullet: {
    width: 6,
    height: 6,
    marginTop: 7.5,
    borderRadius: 3,
    backgroundColor: colors.primary,
  },
  rowTitle: {
    flex: 1,
    fontSize: 15,
    lineHeight: 21,
    fontWeight: "600",
    color: colors.textPrimary,
  },
  mastered: {
    marginTop: 8,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: colors.border,
  },
  masteredToggle: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingVertical: 10,
    minHeight: 48,
  },
  masteredToggleText: {
    fontSize: 13,
    fontWeight: "500",
    color: "#374151",
  },
  masteredRow: {
    paddingVertical: 8,
    minHeight: 48,
    justifyContent: "center",
  },
  masteredTitle: {
    fontSize: 14,
    color: colors.textPrimary,
  },
  masteredDate: {
    marginTop: 1,
    fontSize: 11,
    color: colors.textSecondary,
  },
});
