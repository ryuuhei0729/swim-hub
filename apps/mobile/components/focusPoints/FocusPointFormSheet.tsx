import React, { useEffect, useRef, useState } from "react";
import {
  View,
  Text,
  Pressable,
  TextInput,
  Alert,
  Keyboard,
  ActivityIndicator,
  StyleSheet,
} from "react-native";
import { Feather } from "@expo/vector-icons";
import { useTranslation } from "react-i18next";
import { useAuth } from "@/contexts/AuthProvider";
import { SlideUpModal } from "@/components/ui/SlideUpModal";
import { LoadingSpinner } from "@/components/layout/LoadingSpinner";
import { useSafeInsets } from "@/hooks/useSafeInsets";
import { getSafeFooterPadding } from "@/utils/safeFooterPadding";
import { colors } from "@/constants/theme";
import { isFocusPointLimitError } from "@apps/shared/api/focusPoints";
import {
  FOCUS_POINT_MAX_ACTIVE,
  FOCUS_POINT_TITLE_MAX_LENGTH,
} from "@apps/shared/constants/focusPoints";
import {
  useCreateFocusPointMutation,
  useDeleteFocusPointMutation,
  useFocusPointsQuery,
  useSetFocusPointStatusMutation,
  useUpdateFocusPointMutation,
} from "@apps/shared/hooks/queries/focusPoints";

interface FocusPointFormSheetProps {
  visible: boolean;
  /** 編集するフォーカスポイント。省略時は追加 */
  focusPointId?: string;
  onClose: () => void;
}

/**
 * フォーカスポイントの追加・編集のボトムシート。
 * 入力は「泳ぎで意識すること」(30 字まで) だけ (メモは無し)。
 * 編集のときは「身についた / もう一度取り組む」と削除もここから行う。
 * ホームのカードと目標タブのカードの両方から開く。
 * 閉じるとシートの中身はアンマウントされるので、開くたびに入力は作り直される
 */
export const FocusPointFormSheet: React.FC<FocusPointFormSheetProps> = ({
  visible,
  focusPointId,
  onClose,
}) => {
  const { t } = useTranslation();
  const insets = useSafeInsets();
  // 保存中などは背面のタップで閉じさせない (閉じると、上限で弾かれたときのエラーが見えないまま消える)
  const [isBusy, setIsBusy] = useState(false);

  return (
    <SlideUpModal
      visible={visible}
      onClose={onClose}
      onBackdropPress={() => {
        if (!isBusy) onClose();
      }}
      backdropAccessibilityLabel={t("common.close")}
      overlayColor="rgba(0,0,0,0.4)"
      sheetStyle={[styles.sheet, { paddingBottom: getSafeFooterPadding(16, insets.bottom) }]}
    >
      <FocusPointForm focusPointId={focusPointId} onClose={onClose} onBusyChange={setIsBusy} />
    </SlideUpModal>
  );
};

interface FocusPointFormProps {
  focusPointId?: string;
  onClose: () => void;
  onBusyChange: (busy: boolean) => void;
}

const FocusPointForm: React.FC<FocusPointFormProps> = ({ focusPointId, onClose, onBusyChange }) => {
  const { t } = useTranslation();
  const { supabase, user } = useAuth();
  const isEdit = !!focusPointId;

  const focusPointsQuery = useFocusPointsQuery(supabase, user?.id);
  const focusPoint = isEdit
    ? focusPointsQuery.data?.find((point) => point.id === focusPointId)
    : undefined;

  const [title, setTitle] = useState("");
  const [error, setError] = useState<string | null>(null);
  // 入力のエラーはタイトル欄のすぐ下に出す (下のボタンの上だと入力欄から離れて見える)
  const [titleError, setTitleError] = useState<string | null>(null);
  // 削除・状態変更のあとは一覧の再取得で対象が消える (または移る) ので、
  // シートが閉じ切るまでの間に「見つかりませんでした」を出さないための印
  const [isClosing, setIsClosing] = useState(false);

  // 編集のときは、一覧から対象が見つかった時点で1回だけ入力に流し込む
  // (保存後の再取得で入力中の値が上書きされないように)
  const initializedRef = useRef(false);
  useEffect(() => {
    if (initializedRef.current || !focusPoint) return;
    initializedRef.current = true;
    setTitle(focusPoint.title);
  }, [focusPoint]);

  const createMutation = useCreateFocusPointMutation(supabase);
  const updateMutation = useUpdateFocusPointMutation(supabase);
  const statusMutation = useSetFocusPointStatusMutation(supabase);
  const deleteMutation = useDeleteFocusPointMutation(supabase);
  const isSaving = createMutation.isPending || updateMutation.isPending;
  const isBusy = isSaving || statusMutation.isPending || deleteMutation.isPending;
  useEffect(() => {
    onBusyChange(isBusy);
  }, [isBusy, onBusyChange]);

  const limitMessage = t("focusPoints.limitError", { max: FOCUS_POINT_MAX_ACTIVE });
  const isTitleTooLong = title.trim().length > FOCUS_POINT_TITLE_MAX_LENGTH;

  // 閉じるときはキーボードも閉じる (Android は閉じないまま残ることがある)
  const close = () => {
    Keyboard.dismiss();
    onClose();
  };

  // 入力し直して直ったら、エラーは消す
  const handleTitleChange = (text: string) => {
    setTitle(text);
    if (
      titleError &&
      text.trim() !== "" &&
      text.trim().length <= FOCUS_POINT_TITLE_MAX_LENGTH
    ) {
      setTitleError(null);
    }
  };

  const handleSave = async () => {
    if (isBusy) return;
    if (title.trim() === "") {
      setTitleError(t("focusPoints.form.titleRequired"));
      return;
    }
    // 上限を下げる前に作った、30 字を超えるものを編集したとき
    if (isTitleTooLong) {
      setTitleError(t("focusPoints.form.titleTooLong", { max: FOCUS_POINT_TITLE_MAX_LENGTH }));
      return;
    }
    setError(null);
    try {
      if (focusPointId) {
        await updateMutation.mutateAsync({ id: focusPointId, input: { title } });
      } else {
        await createMutation.mutateAsync({ title });
      }
      close();
    } catch (err) {
      console.error("Failed to save focus point:", err);
      setError(isFocusPointLimitError(err) ? limitMessage : t("focusPoints.form.saveFailed"));
    }
  };

  // 取り組み中が埋まっているときは「もう一度取り組む」を押せなくする
  const activeCount = (focusPointsQuery.data ?? []).filter((p) => p.status === "active").length;
  const canReactivate =
    focusPoint?.status === "mastered" ? activeCount < FOCUS_POINT_MAX_ACTIVE : true;

  // 「身についた」は確認してから (誤タップで一覧から外れないように)。戻すほうは確認なし
  const handleStatusPress = () => {
    if (!focusPoint || isBusy) return;
    if (focusPoint.status !== "active") {
      void handleToggleStatus();
      return;
    }
    Alert.alert(
      t("focusPoints.form.masteredConfirmTitle"),
      t("focusPoints.form.masteredConfirmMessage", { title: focusPoint.title }),
      [
        { text: t("focusPoints.form.cancel"), style: "cancel" },
        { text: t("focusPoints.form.markMastered"), onPress: () => void handleToggleStatus() },
      ],
    );
  };

  const handleToggleStatus = async () => {
    if (!focusPoint || isBusy) return;
    setError(null);
    setIsClosing(true);
    try {
      await statusMutation.mutateAsync({
        id: focusPoint.id,
        status: focusPoint.status === "active" ? "mastered" : "active",
      });
      close();
    } catch (err) {
      setIsClosing(false);
      console.error("Failed to change focus point status:", err);
      setError(isFocusPointLimitError(err) ? limitMessage : t("focusPoints.form.statusFailed"));
    }
  };

  const handleDelete = () => {
    if (!focusPoint || isBusy) return;
    Alert.alert(
      t("focusPoints.form.deleteConfirmTitle"),
      t("focusPoints.form.deleteConfirmMessage", { title: focusPoint.title }),
      [
        { text: t("focusPoints.form.cancel"), style: "cancel" },
        {
          text: t("focusPoints.form.delete"),
          style: "destructive",
          onPress: async () => {
            setError(null);
            setIsClosing(true);
            try {
              await deleteMutation.mutateAsync(focusPoint.id);
              close();
            } catch (err) {
              setIsClosing(false);
              console.error("Failed to delete focus point:", err);
              setError(t("focusPoints.form.deleteFailed"));
            }
          },
        },
      ],
    );
  };

  const header = (
    <View style={styles.header}>
      <Text style={styles.headerTitle} accessibilityRole="header">
        {isEdit ? t("focusPoints.form.editTitle") : t("focusPoints.form.createTitle")}
      </Text>
      <Pressable
        onPress={close}
        hitSlop={8}
        accessibilityRole="button"
        accessibilityLabel={t("common.close")}
      >
        <Feather name="x" size={22} color="#6B7280" />
      </Pressable>
    </View>
  );

  if (isEdit && !focusPoint && !isClosing) {
    return (
      <>
        {header}
        {focusPointsQuery.isPending && !focusPointsQuery.isError ? (
          <View style={styles.centerBox}>
            <LoadingSpinner />
          </View>
        ) : (
          <Text style={styles.centerMessage}>{t("focusPoints.form.notFound")}</Text>
        )}
      </>
    );
  }

  return (
    <>
      {header}
      <View style={styles.body}>
        <View style={styles.section}>
          <Text style={styles.label}>{t("focusPoints.form.titleLabel")}</Text>
          {/* 長めのタイトルも全文が見えるよう折り返す。改行は入れさせず、リターンで閉じる */}
          <TextInput
            style={styles.input}
            value={title}
            onChangeText={handleTitleChange}
            placeholder={t("focusPoints.form.titlePlaceholder")}
            placeholderTextColor="#9CA3AF"
            maxLength={FOCUS_POINT_TITLE_MAX_LENGTH}
            autoFocus={!isEdit}
            multiline
            submitBehavior="blurAndSubmit"
            returnKeyType="done"
            accessibilityLabel={t("focusPoints.form.titleLabel")}
            testID="focus-point-title-input"
          />
          {titleError && (
            <Text style={styles.errorText} accessibilityRole="alert">
              {titleError}
            </Text>
          )}
          <Text style={[styles.counter, isTitleTooLong && styles.counterOver]}>
            {title.length} / {FOCUS_POINT_TITLE_MAX_LENGTH}
          </Text>
        </View>

        {focusPoint && (
          <View style={styles.actions}>
            <Pressable
              style={[styles.outlineButton, (isBusy || !canReactivate) && styles.disabled]}
              onPress={handleStatusPress}
              disabled={isBusy || !canReactivate}
              accessibilityRole="button"
              accessibilityState={{ disabled: isBusy || !canReactivate }}
              testID="focus-point-toggle-status"
            >
              <Text style={styles.outlineButtonText}>
                {focusPoint.status === "active"
                  ? t("focusPoints.form.markMastered")
                  : t("focusPoints.form.reactivate")}
              </Text>
            </Pressable>
            <Pressable
              style={[styles.deleteButton, isBusy && styles.disabled]}
              onPress={handleDelete}
              disabled={isBusy}
              accessibilityRole="button"
              testID="focus-point-delete"
            >
              <Text style={styles.deleteButtonText}>{t("focusPoints.form.delete")}</Text>
            </Pressable>
          </View>
        )}
        {focusPoint && !canReactivate && (
          <Text style={styles.hint}>
            {t("focusPoints.form.reactivateUnavailable", { max: FOCUS_POINT_MAX_ACTIVE })}
          </Text>
        )}

        {/* 「もう一度取り組む」が上限で止められたときは、上の説明と同じ内容になるので重ねて出さない */}
        {error && !(error === limitMessage && !canReactivate) && (
          <Text style={styles.errorText} accessibilityRole="alert">
            {error}
          </Text>
        )}
        <Pressable
          style={[styles.primaryButton, isBusy && styles.disabled]}
          onPress={() => void handleSave()}
          disabled={isBusy}
          accessibilityRole="button"
          testID="focus-point-save"
        >
          {isSaving ? (
            <ActivityIndicator size="small" color="#FFFFFF" />
          ) : (
            <Text style={styles.primaryButtonText}>
              {isEdit ? t("focusPoints.form.save") : t("focusPoints.form.create")}
            </Text>
          )}
        </Pressable>
      </View>
    </>
  );
};

const styles = StyleSheet.create({
  sheet: {
    backgroundColor: "#FFFFFF",
    borderTopLeftRadius: 16,
    borderTopRightRadius: 16,
  },
  header: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    padding: 16,
    borderBottomWidth: 1,
    borderBottomColor: "#E5E7EB",
  },
  headerTitle: {
    flex: 1,
    marginRight: 12,
    fontSize: 16,
    fontWeight: "600",
    color: "#111827",
  },
  body: {
    paddingHorizontal: 16,
    paddingTop: 16,
    gap: 14,
  },
  section: {
    gap: 8,
  },
  label: {
    fontSize: 14,
    fontWeight: "600",
    color: "#374151",
  },
  input: {
    minHeight: 44,
    paddingHorizontal: 12,
    paddingTop: 10,
    paddingBottom: 10,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: "#D1D5DB",
    backgroundColor: "#FFFFFF",
    fontSize: 16,
    color: colors.textPrimary,
    textAlignVertical: "top",
  },
  hint: {
    marginTop: -6,
    fontSize: 12,
    lineHeight: 18,
    color: colors.textSecondary,
  },
  counter: {
    alignSelf: "flex-end",
    fontSize: 12,
    color: colors.textSecondary,
  },
  counterOver: {
    color: "#EF4444",
  },
  actions: {
    flexDirection: "row",
    gap: 10,
  },
  outlineButton: {
    flex: 2,
    alignItems: "center",
    justifyContent: "center",
    minHeight: 44,
    paddingVertical: 10,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: colors.primary,
    backgroundColor: "#FFFFFF",
  },
  outlineButtonText: {
    fontSize: 14,
    fontWeight: "600",
    color: colors.primary,
  },
  deleteButton: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    minHeight: 44,
    paddingVertical: 10,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: "#FCA5A5",
    backgroundColor: "#FFFFFF",
  },
  deleteButtonText: {
    fontSize: 14,
    fontWeight: "600",
    color: "#DC2626",
  },
  disabled: {
    opacity: 0.6,
  },
  errorText: {
    fontSize: 12,
    color: "#EF4444",
  },
  centerBox: {
    paddingVertical: 32,
    alignItems: "center",
  },
  centerMessage: {
    padding: 24,
    fontSize: 15,
    color: "#374151",
    textAlign: "center",
  },
  primaryButton: {
    height: 48,
    borderRadius: 10,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: colors.primary,
  },
  primaryButtonText: {
    fontSize: 16,
    fontWeight: "600",
    color: "#FFFFFF",
  },
});
