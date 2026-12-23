import React, { useState, useEffect, useRef, useMemo } from "react";
import {
  View,
  Text,
  TextInput,
  type TextInputInstance,
  Pressable,
  ScrollView,
  StyleSheet,
  InputAccessoryView,
  Keyboard,
  Platform,
  Alert,
} from "react-native";
import { useRoute, useNavigation, usePreventRemove, RouteProp } from "@react-navigation/native";
import type { NativeStackNavigationProp } from "@react-navigation/native-stack";
import { useTranslation } from "react-i18next";
import { useSafeInsets } from "@/hooks/useSafeInsets";
import { FormKeyboardAvoidingView } from "@/components/forms/FormKeyboardAvoidingView";
import { getSafeFooterPadding } from "@/utils/safeFooterPadding";
import { usePracticeTimeStore } from "@/stores/practiceTimeStore";
import { useAuth } from "@/contexts/AuthProvider";
import { PremiumBadge } from "@/components/shared/PremiumBadge";
import { WaPointsInfoTooltip } from "@/components/ui/WaPointsInfoTooltip";
import {
  checkIsPremium,
  countEnteredPracticeTimes,
  getPracticeTimeAllowance,
} from "@swim-hub/shared/utils/premium";
import type { MainStackParamList } from "@/navigation/types";
import type { TimeEntry } from "@apps/shared/types/ui";
import { formatTime } from "@/utils/formatters";
import { useQuickTimeInput } from "@/hooks/useQuickTimeInput";
import {
  changeQuickTimeCell,
  confirmQuickTimeCell,
  focusQuickTimeCell,
  pressQuickTimeCell,
  quickTimeInputSource,
  savedTimeCell,
  type QuickTimeCell,
  type QuickTimeInputSource,
} from "@apps/shared/utils/quickTimeCell";

type PracticeTimeFormScreenRouteProp = RouteProp<MainStackParamList, "PracticeTimeForm">;
type PracticeTimeFormScreenNavigationProp = NativeStackNavigationProp<MainStackParamList>;

// タイムエントリー (time・displayValue と、2本目以降のマスク入力の途中経過は QuickTimeCell が持つ)
interface TimeEntryWithDisplay extends TimeEntry, QuickTimeCell {
  time: number;
  id: string;
}

const QUICK_INPUT_ACCESSORY_ID = "practice-time-quick-input-next";

/**
 * タイム入力画面
 * セット数×本数のタイムを入力
 */
export const PracticeTimeFormScreen: React.FC = () => {
  const route = useRoute<PracticeTimeFormScreenRouteProp>();
  const navigation = useNavigation<PracticeTimeFormScreenNavigationProp>();
  const { setCount, repCount, initialTimes = [] } = route.params;
  const saveTimes = usePracticeTimeStore((state) => state.setTimes);
  const currentMenuId = usePracticeTimeStore((state) => state.currentMenuId);

  // Premium 判定
  const { subscription } = useAuth();
  const isPremium = checkIsPremium(subscription);
  const totalTimes = setCount * repCount;
  // 上限は「1メニューあたりの入力済みの件数」で数える (web の PracticeTabModal と同じ shared の判定)。
  // マスの位置では数えないので、途中を空けて後ろのマスに入れてもよい。
  // 開いた時点で上限を超えている (Premium の期間に保存した) メニューは、その件数までは入力できる。
  const practiceTimeAllowance = useMemo(
    () => getPracticeTimeAllowance(countEnteredPracticeTimes(initialTimes), isPremium),
    [initialTimes, isPremium],
  );
  const practiceTimeLimitExceeded = totalTimes > practiceTimeAllowance;
  const { t } = useTranslation();
  // Android の Edge-to-Edge 強制下ではシステムナビゲーションバー(3ボタン)の領域まで
  // 描画されるため、ScrollView 最下部の保存ボタンがナビゲーションバーの背後に隠れる。
  // contentContainerStyle に下部インセットを加算して回避する (パターンB:
  // KeyboardAvoidingView の外側を SafeAreaView で包むとキーボード表示時に
  // インセットぶんの隙間が空くため、スクロール余白として足す方式を採る)。
  const insets = useSafeInsets();

  // クイック入力フック
  const { getContext, setContext, resetContext } = useQuickTimeInput();

  // タイムエントリー
  const [times, setTimes] = useState<TimeEntryWithDisplay[]>([]);

  // 開いた時点のタイム (未保存の確認用)。id → 確定タイム・表示値
  const initialSnapshotRef = useRef<Map<string, { time: number; displayValue: string }>>(new Map());
  // 保存ボタンで戻るときは未保存の確認を出さない
  const [isSaved, setIsSaved] = useState(false);

  // 現在フォーカス中のセルID（保存時に blur を待たずに確定値へ反映するため）
  const focusedIdRef = useRef<string | null>(null);
  // フォーカス中のセルの入力の受け取り方 (キー / 文字列)。離れるまで変えない
  const inputSourceRef = useRef<QuickTimeInputSource>("text");
  // フォーカス中のセルで、先頭から選択しているか (全選択して打ち直したら、先に入れた十の位は使わない)
  const selectedFromStartRef = useRef(false);

  // 入力フィールドの参照（フォーカス遷移用）
  const inputRefs = useRef<(TextInputInstance | null)[]>([]);

  // 初期化
  useEffect(() => {
    // クイック入力コンテキストをリセット
    resetContext();

    // refs配列を初期化
    inputRefs.current = new Array(setCount * repCount).fill(null);

    // 全てのセット・レップの組み合わせを生成
    const allCombinations: TimeEntryWithDisplay[] = [];
    for (let set = 1; set <= setCount; set++) {
      for (let rep = 1; rep <= repCount; rep++) {
        const existingTime = initialTimes.find((t) => t.setNumber === set && t.repNumber === rep);

        allCombinations.push({
          id: existingTime?.id || `${set}-${rep}-${Date.now()}-${Math.random()}`,
          setNumber: set,
          repNumber: rep,
          ...savedTimeCell(existingTime?.time ?? 0, formatTime(existingTime?.time ?? 0)),
        });
      }
    }
    initialSnapshotRef.current = new Map(
      allCombinations.map((entry) => [
        entry.id,
        { time: entry.time, displayValue: entry.displayValue ?? "" },
      ]),
    );
    setTimes(allCombinations);
  }, [setCount, repCount, initialTimes, resetContext]);

  // 開いた時点から変わったか。確定タイムの差に加え、フォーカス中の自由入力のセルで
  // 打ちかけてまだ確定していない文字列も変更として扱う (キーボードを出したままキャンセルを
  // 押すと blur が来ないため)。2本目以降のシード (前の本の十の位) だけが入った状態は
  // time=0 のままなので変更に数えない
  const hasUnsavedChanges = useMemo(
    () =>
      times.some((entry) => {
        const initial = initialSnapshotRef.current.get(entry.id);
        if (!initial) return false;
        if (entry.time !== initial.time) return true;
        return (
          entry.id === focusedIdRef.current &&
          entry.quickSeed === undefined &&
          (entry.displayValue ?? "") !== initial.displayValue
        );
      }),
    [times],
  );

  // キャンセル・戻る操作で入力が消えるときは確認する (web の TimeInputModal と同じ)
  usePreventRemove(!isSaved && hasUnsavedChanges, ({ data }) => {
    Alert.alert(t("common.discardTitle"), t("common.discardMessage"), [
      { text: t("common.cancel"), style: "cancel" },
      {
        text: t("common.discard"),
        style: "destructive",
        onPress: () => navigation.dispatch(data.action),
      },
    ]);
  });

  // isSaved の再レンダー commit 後に戻ることで、preventRemove=false が確定した状態で画面を外す
  useEffect(() => {
    if (isSaved) navigation.goBack();
  }, [isSaved, navigation]);

  const updateEntry = (
    id: string,
    update: (entry: TimeEntryWithDisplay) => TimeEntryWithDisplay,
  ) => setTimes((prev) => prev.map((entry) => (entry.id === id ? update(entry) : entry)));

  // 自由入力のセル (1本目・既に値があるセル) の文字列が変わった
  const handleChangeText = (id: string, value: string) => {
    if (focusedIdRef.current === id && inputSourceRef.current === "keys") return;
    // "." が連続すると (例: "31." の後にもう一度 "." ) 無意味な "31.." になるため無視する
    if (value.includes("..")) return;
    updateEntry(id, (entry) => changeQuickTimeCell(entry, value));
  };

  // 2本目以降のセルでキーを打った。入力の解釈は shared の quickTimeCell が持つ
  // (代理入力・web の TimeInputModal と同じ)
  const handleKeyPress = (id: string, key: string) => {
    if (focusedIdRef.current !== id || inputSourceRef.current !== "keys") return;
    const options = { replacedFromStart: selectedFromStartRef.current };
    selectedFromStartRef.current = false;
    updateEntry(id, (entry) => pressQuickTimeCell(entry, key, options));
  };

  // 確定（フォーカスアウト時 or Enter時）。確定したタイム (空なら 0) を返す
  const handleConfirm = (entry: TimeEntryWithDisplay): number => {
    const before = getContext();
    const { cell, context } = confirmQuickTimeCell(entry, before);
    if (context) setContext(context);
    // 直前のキーがまだ画面に反映されていないことがあるので、確定は最新の値に対して行う
    updateEntry(entry.id, (current) => confirmQuickTimeCell(current, before).cell);
    return cell.time;
  };

  // 入力済みの件数が上限に達したら、空のマスには入力させない (入力済みのマスは直す・消すことができる)
  const isPracticeTimeLimitReached = countEnteredPracticeTimes(times) >= practiceTimeAllowance;

  // 次に入力できるマスの位置。上限に達した後の空のマスは入力できない (editable=false) ので飛ばす。
  // 無ければ null (最後のマス、または上限に達して後ろに入力できるマスが無い)。
  // confirmedTime は、今のマスで確定したばかりでまだ times に反映されていないタイム (1本目の自由入力の Enter)
  const findNextEditableIndex = (currentIndex: number, confirmedTime?: number): number | null => {
    const limitReached =
      confirmedTime === undefined
        ? isPracticeTimeLimitReached
        : countEnteredPracticeTimes(
            times.map((t, i) => (i === currentIndex ? { ...t, time: confirmedTime } : t)),
          ) >= practiceTimeAllowance;
    for (let i = currentIndex + 1; i < times.length; i++) {
      if (limitReached && (times[i]?.time ?? 0) <= 0) continue;
      return i;
    }
    return null;
  };

  // 次の入力フィールドへフォーカス。移れるマスが無ければキーボードを閉じる
  // (入力できないマスに focus しても何も起きず、キーボードが閉じられなくなるため)
  const focusNextInput = (currentIndex: number, confirmedTime?: number) => {
    const nextIndex = findNextEditableIndex(currentIndex, confirmedTime);
    if (nextIndex !== null) {
      inputRefs.current[nextIndex]?.focus();
    } else {
      Keyboard.dismiss();
    }
  };

  // フォーカスした。2本目以降は、直前の本の十の位 (1分以上なら「分.十の位」) を先に入れておく
  const handleFocus = (entry: TimeEntryWithDisplay, globalIndex: number) => {
    focusedIdRef.current = entry.id;
    inputSourceRef.current = quickTimeInputSource(entry, globalIndex === 0);
    selectedFromStartRef.current = false;
    if (globalIndex === 0) return;
    setTimes((prev) =>
      prev.map((t, i) =>
        i === globalIndex ? focusQuickTimeCell(t, prev[globalIndex - 1]?.time ?? 0) : t,
      ),
    );
  };

  // キーボード上部の「次へ」アクセサリバー (iOS)。該当セルを確定し、次のセルへ移動する
  const handleAccessoryNext = (index: number) => {
    const entry = times[index];
    focusNextInput(index, entry ? handleConfirm(entry) : undefined);
  };

  // セットごとのタイムを取得
  const getTimesBySet = (setNumber: number) => {
    return times.filter((t) => t.setNumber === setNumber);
  };

  // セットごとの平均タイムを計算
  const getSetAverage = (setNumber: number) => {
    const setTimes = getTimesBySet(setNumber);
    const validTimes = setTimes.filter((t) => t.time > 0);
    if (validTimes.length === 0) return 0;
    return validTimes.reduce((sum, t) => sum + t.time, 0) / validTimes.length;
  };

  // 全体の平均タイムを計算
  const getOverallAverage = () => {
    const validTimes = times.filter((t) => t.time > 0);
    if (validTimes.length === 0) return 0;
    return validTimes.reduce((sum, t) => sum + t.time, 0) / validTimes.length;
  };

  // 最速タイムを取得
  const getFastestTime = () => {
    const validTimes = times.filter((t) => t.time > 0);
    if (validTimes.length === 0) return 0;
    return Math.min(...validTimes.map((t) => t.time));
  };

  // 保存処理
  const handleSave = () => {
    // フォーカス中のセルは blur イベントと保存ボタンの押下が競合し、
    // まだ time へ反映されていない (displayValue のみ確定済み) 場合があるため、
    // times の state 更新を待たずにここで直接確定してから保存する
    let finalTimes = times;
    const focusedId = focusedIdRef.current;
    if (focusedId) {
      const focusedEntry = times.find((t) => t.id === focusedId);
      if (focusedEntry) {
        const { cell } = confirmQuickTimeCell(focusedEntry, getContext());
        finalTimes = times.map((t) => (t.id === focusedId ? cell : t));
      }
    }
    // タイムデータをストアに保存（TimeEntry形式に変換）
    if (currentMenuId) {
      const timeEntries: TimeEntry[] = finalTimes.map((t) => ({
        setNumber: t.setNumber,
        repNumber: t.repNumber,
        time: t.time,
      }));
      saveTimes(currentMenuId, timeEntries);
    }
    setIsSaved(true);
  };

  return (
    <FormKeyboardAvoidingView style={styles.container}>
      <ScrollView
        style={styles.container}
        contentContainerStyle={[
          styles.content,
          { paddingBottom: getSafeFooterPadding(16, insets.bottom) },
        ]}
        keyboardShouldPersistTaps="handled"
      >
      <View style={styles.header}>
        <View style={styles.titleRow}>
          <Text style={styles.title}>{t("practice.form.timeInputTitle")}</Text>
          <WaPointsInfoTooltip
            testID="practice-time-input-help-icon"
            ariaLabel={t("forms.timeInput.helpTitle")}
            tooltipText={t("practice.form.timeInputHelpBody")}
          />
        </View>
        <Text style={styles.subtitle}>
          {t("practice.form.timeInputSubtitle", { setCount, repCount })}
        </Text>
        {practiceTimeLimitExceeded && (
          <View style={{ marginTop: 12 }}>
            <PremiumBadge feature="practice_time_limit" />
          </View>
        )}
      </View>

      <View style={styles.timesContainer}>
        {Array.from({ length: setCount }, (_, setIndex) => {
          const setNumber = setIndex + 1;
          const setTimes = getTimesBySet(setNumber);
          const setAverage = getSetAverage(setNumber);
          const validTimesCount = setTimes.filter((t) => t.time > 0).length;

          return (
            <View key={setNumber} style={styles.setContainer}>
              <View style={styles.setHeader}>
                <Text style={styles.setTitle}>{t("practice.form.setNumberLabel", { setNumber })}</Text>
                <Text style={styles.setAverage}>
                  {setAverage > 0
                    ? t("practice.form.setAverageDetail", { avg: formatTime(setAverage), count: validTimesCount })
                    : t("practice.form.noInput")}
                </Text>
              </View>

              <View style={styles.timesGrid}>
                {setTimes.map((timeEntry, repIndex) => {
                  // 全体のインデックスを計算（セット数×本数）
                  const globalIndex = (setNumber - 1) * repCount + repIndex;
                  const isLastInput = findNextEditableIndex(globalIndex) === null;

                  // Free ユーザーは入力済みが上限 (18件) に達したら、空のマスには入力できない
                  const isDisabledByLimit = isPracticeTimeLimitReached && timeEntry.time <= 0;

                  return (
                    <View key={timeEntry.id} style={[styles.timeInputContainer, isDisabledByLimit && { opacity: 0.4 }]}>
                      <Text style={styles.timeLabel}>{t("practice.modal.repLabel", { n: timeEntry.repNumber })}</Text>
                      <TextInput
                        ref={(ref) => {
                          inputRefs.current[globalIndex] = ref;
                        }}
                        style={styles.timeInput}
                        value={timeEntry.displayValue || ""}
                        onChangeText={(value) => handleChangeText(timeEntry.id, value)}
                        onKeyPress={(e) => handleKeyPress(timeEntry.id, e.nativeEvent.key)}
                        onSelectionChange={(e) => {
                          const { start, end } = e.nativeEvent.selection;
                          selectedFromStartRef.current = start === 0 && end > 0;
                        }}
                        onFocus={() => handleFocus(timeEntry, globalIndex)}
                        onBlur={() => {
                          if (focusedIdRef.current === timeEntry.id) {
                            focusedIdRef.current = null;
                          }
                          handleConfirm(timeEntry);
                        }}
                        onSubmitEditing={() => focusNextInput(globalIndex, handleConfirm(timeEntry))}
                        placeholder={isDisabledByLimit ? t("practice.form.premiumLimited") : t("practice.form.timeInputPlaceholder")}
                        keyboardType="decimal-pad"
                        autoCapitalize="none"
                        returnKeyType={isLastInput ? "done" : "next"}
                        blurOnSubmit={false}
                        editable={!isDisabledByLimit}
                        inputAccessoryViewID={
                          Platform.OS === "ios"
                            ? `${QUICK_INPUT_ACCESSORY_ID}-${globalIndex}`
                            : undefined
                        }
                      />
                    </View>
                  );
                })}
              </View>
            </View>
          );
        })}
      </View>

      {/* 統計情報 */}
      <View style={styles.statsContainer}>
        <View style={styles.statRow}>
          <Text style={styles.statLabel}>{t("practice.form.overallAverage")}</Text>
          <Text style={styles.statValue}>
            {getOverallAverage() > 0 ? formatTime(getOverallAverage()) : t("practice.form.noInput")}
          </Text>
        </View>
        <View style={styles.statRow}>
          <Text style={styles.statLabel}>{t("practice.form.fastest")}</Text>
          <Text style={[styles.statValue, styles.statValueFastest]}>
            {getFastestTime() > 0 ? formatTime(getFastestTime()) : t("practice.form.noInput")}
          </Text>
        </View>
      </View>

      {/* ボタン */}
      <View style={styles.buttonContainer}>
        <Pressable style={[styles.button, styles.cancelButton]} onPress={() => navigation.goBack()}>
          <Text style={styles.cancelButtonText}>{t("common.cancel")}</Text>
        </Pressable>
        <Pressable style={[styles.button, styles.saveButton]} onPress={handleSave}>
          <Text style={styles.saveButtonText}>{t("common.save")}</Text>
        </Pressable>
      </View>
      </ScrollView>

      {/*
        キーボード上の「次へ」/「完了」バー (iOS のみ。decimal-pad は改行キーが無いため専用ボタンで代替する)。
        RN の InputAccessoryView は同一 nativeID を複数の TextInput で共有すると
        最初にフォーカスした入力欄以外で表示されなくなる既知のバグがあるため、
        セルごとに一意な nativeID を持つ InputAccessoryView を個別に用意する
      */}
      {Platform.OS === "ios" &&
        times.map((entry, index) => {
          const isLast = findNextEditableIndex(index) === null;
          return (
            <InputAccessoryView key={entry.id} nativeID={`${QUICK_INPUT_ACCESSORY_ID}-${index}`}>
              <View style={styles.accessoryBar}>
                <Pressable
                  onPress={() => (isLast ? Keyboard.dismiss() : handleAccessoryNext(index))}
                  style={styles.accessoryNextButton}
                >
                  <Text style={styles.accessoryNextButtonText}>
                    {isLast ? t("practice.form.timeInputDone") : t("practice.form.timeInputNext")}
                  </Text>
                </Pressable>
              </View>
            </InputAccessoryView>
          );
        })}
    </FormKeyboardAvoidingView>
  );
};

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: "#F1F5F9",
  },
  content: {
    padding: 16,
  },
  header: {
    marginBottom: 24,
  },
  titleRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
  },
  title: {
    fontSize: 24,
    fontWeight: "bold",
    color: "#111827",
  },
  subtitle: {
    fontSize: 14,
    color: "#6B7280",
  },
  timesContainer: {
    gap: 16,
    marginBottom: 24,
  },
  setContainer: {
    backgroundColor: "#FFFFFF",
    borderRadius: 8,
    padding: 16,
    borderWidth: 1,
    borderColor: "#E5E7EB",
  },
  setHeader: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    marginBottom: 12,
  },
  setTitle: {
    fontSize: 16,
    fontWeight: "600",
    color: "#111827",
  },
  setAverage: {
    fontSize: 12,
    color: "#6B7280",
  },
  timesGrid: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 12,
  },
  timeInputContainer: {
    flex: 1,
    minWidth: "30%",
    gap: 4,
  },
  timeLabel: {
    fontSize: 12,
    fontWeight: "500",
    color: "#374151",
  },
  timeInput: {
    backgroundColor: "#F9FAFB",
    borderWidth: 1,
    borderColor: "#D1D5DB",
    borderRadius: 8,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 14,
    color: "#111827",
  },
  statsContainer: {
    backgroundColor: "#F9FAFB",
    borderRadius: 8,
    padding: 16,
    marginBottom: 24,
    gap: 12,
  },
  statRow: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
  },
  statLabel: {
    fontSize: 14,
    fontWeight: "500",
    color: "#374151",
  },
  statValue: {
    fontSize: 18,
    fontWeight: "bold",
    color: "#2563EB",
  },
  statValueFastest: {
    color: "#DC2626",
  },
  buttonContainer: {
    flexDirection: "row",
    gap: 12,
  },
  button: {
    flex: 1,
    paddingVertical: 14,
    borderRadius: 8,
    alignItems: "center",
    justifyContent: "center",
  },
  cancelButton: {
    backgroundColor: "#F3F4F6",
  },
  cancelButtonText: {
    fontSize: 16,
    fontWeight: "600",
    color: "#374151",
  },
  saveButton: {
    backgroundColor: "#2563EB",
  },
  saveButtonText: {
    fontSize: 16,
    fontWeight: "600",
    color: "#FFFFFF",
  },
  accessoryBar: {
    flexDirection: "row",
    justifyContent: "flex-end",
    paddingHorizontal: 12,
    paddingVertical: 6,
    backgroundColor: "#F3F4F6",
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: "#D1D5DB",
  },
  accessoryNextButton: {
    paddingHorizontal: 14,
    paddingVertical: 6,
  },
  accessoryNextButtonText: {
    fontSize: 16,
    fontWeight: "600",
    color: "#2563EB",
  },
});
