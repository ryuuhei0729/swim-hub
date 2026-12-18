import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Feather } from "@expo/vector-icons";
import { useFocusEffect, useNavigation, useRoute, type RouteProp } from "@react-navigation/native";
import type { NativeStackNavigationProp } from "@react-navigation/native-stack";
import { useTranslation } from "react-i18next";
import { useAuth } from "@/contexts/AuthProvider";
import { useIsGuardian } from "@/hooks/useIsGuardian";
import { useSafeInsets } from "@/hooks/useSafeInsets";
import { getSafeFooterPadding } from "@/utils/safeFooterPadding";
import { useUserQuery } from "@apps/shared/hooks/queries/user";
import {
  pickOwnSwimmer,
  scannerHandoffDefaultDate,
  SCANNER_HANDOFF_STATUS_MESSAGE_KEYS,
  toScannerHandoffStatus,
  type ScannerHandoffPayload,
} from "@apps/shared/utils/scannerHandoff";
import { ErrorView } from "@/components/layout/ErrorView";
import { LoadingSpinner } from "@/components/layout/LoadingSpinner";
import { cardSurface, colors } from "@/constants/theme";
import {
  consumeScannerHandoff,
  fetchScannerHandoff,
  readScannerHandoffMarker,
  removeScannerHandoffMarker,
} from "@/lib/scannerHandoff";
import type { MainStackParamList } from "@/navigation/types";

type RouteProps = RouteProp<MainStackParamList, "ScannerHandoff">;
type NavProps = NativeStackNavigationProp<MainStackParamList>;

/** 取り込みが済んだと分かってから MainTabs へ移るまでの間 (「取り込みました」を見せる) */
const IMPORTED_REDIRECT_DELAY_MS = 600;

type View_ =
  | { kind: "loading" }
  /** 状態が ok 以外。行は読まない */
  | { kind: "status"; status: keyof typeof SCANNER_HANDOFF_STATUS_MESSAGE_KEYS }
  | { kind: "error" }
  | { kind: "invalid" }
  /** 保存済みで consume だけ残っていたリンクを開き直した */
  | { kind: "alreadySaved"; consumeFailed: boolean }
  /** フォームから戻ったら使用済みになっていた */
  | { kind: "imported" }
  | { kind: "choose"; payload: ScannerHandoffPayload; createdAt: string };

interface PracticeRow {
  id: string;
  title: string | null;
  place: string | null;
}

/**
 * SwimHub Scanner の解析結果の取り込み先を選ぶ画面 (swimhub://scanner-result/{id} の行き先)。
 * 要約 + 日付 + 取り込み先 (チーム / 自分の練習) を 1 画面で選び、その日の練習か「新しく作る」へ進む。
 * 保存と consume は進んだ先のフォームが行う (docs/specs/scanner-handoff.md §1.6 / §2 A2)
 */
export const ScannerHandoffScreen: React.FC = () => {
  const sideInsets = useSafeAreaInsets();
  // 下端は Android の3ボタンナビで live の inset が 0 になる端末があるので、下限を補った値を使う
  const { bottom: bottomInset } = useSafeInsets();
  const route = useRoute<RouteProps>();
  const navigation = useNavigation<NavProps>();
  const { handoffId } = route.params;
  const { t } = useTranslation();
  const { supabase, user } = useAuth();
  const isGuardian = useIsGuardian();
  const userId = user?.id;

  const { profile, teams, isLoading: userLoading } = useUserQuery(supabase, { enableRealtime: false });

  const [view, setView] = useState<View_>({ kind: "loading" });
  const viewRef = useRef(view);
  viewRef.current = view;
  const updateView = (next: View_) => {
    viewRef.current = next;
    setView(next);
  };

  const [date, setDate] = useState("");
  const [destination, setDestination] = useState<"team" | "self" | null>(null);
  const [teamId, setTeamId] = useState<string | null>(null);
  /** 利用者が選んだ自分の行 (no)。undefined = 選んでいない (初期選択を使う) */
  const [pickedSwimmerNo, setPickedSwimmerNo] = useState<number | null | undefined>(undefined);
  const [practices, setPractices] = useState<PracticeRow[] | null>(null);

  // 管理者のチーム (承認済み・現役)
  const adminTeams = useMemo(
    () =>
      teams
        .filter((m) => m.role === "admin" && m.status === "approved" && m.is_active === true)
        .map((m) => ({ id: m.team_id, name: m.teams?.name ?? "" })),
    [teams],
  );

  // ---- 状態の確認 ----
  const check = useCallback(
    async (isCancelled: () => boolean) => {
      if (!userId) return;
      try {
        const { data, error } = await supabase.rpc("get_scanner_handoff_status", { p_id: handoffId });
        if (isCancelled()) return;
        const status = error ? null : toScannerHandoffStatus(data);
        const showing = viewRef.current.kind;
        if (!status) {
          // 取り込み先を選んでいる最中に戻ってきただけなら、選択を残す
          if (showing !== "choose") updateView({ kind: "error" });
          return;
        }

        if (status !== "ok") {
          // もう使えない受け渡しの端末マーカーは残さない (§7.2-9)
          if (status === "consumed" || status === "expired" || status === "not_found") {
            await removeScannerHandoffMarker(userId, handoffId);
            if (isCancelled()) return;
          }
          // 取り込み先を選んでフォームへ進み、保存して戻ってきたら使用済みになっている
          if (status === "consumed" && showing === "choose") {
            updateView({ kind: "imported" });
            return;
          }
          updateView({ kind: "status", status });
          return;
        }

        // ok。フォームから戻ってきたとき (取り込み先を選んでいる最中) も、保存済みなのに consume だけ
        // 失敗した場合があるので、下の保存済みの確認は行う。何も無ければ取り込み先の選択をそのまま残す
        // 保存済みで consume だけ失敗していたら、フォームを開かず consume だけ行う (§1.6)
        const { data: savedLog, error: logError } = await supabase
          .from("practice_logs")
          .select("id, practice_id")
          .eq("id", handoffId)
          .eq("user_id", userId)
          .maybeSingle();
        if (isCancelled()) return;
        if (logError) throw logError;
        const savedPracticeId = (savedLog as { practice_id?: string } | null)?.practice_id;
        if (savedPracticeId) {
          const consumed = await consumeScannerHandoff(supabase, {
            handoffId,
            practiceId: savedPracticeId,
            practiceLogId: handoffId,
          });
          if (isCancelled()) return;
          updateView({ kind: "alreadySaved", consumeFailed: !consumed });
          return;
        }
        const markerPracticeId = await readScannerHandoffMarker(userId, handoffId);
        if (isCancelled()) return;
        if (markerPracticeId) {
          const consumed = await consumeScannerHandoff(supabase, { handoffId, practiceId: markerPracticeId });
          if (isCancelled()) return;
          if (consumed) await removeScannerHandoffMarker(userId, handoffId);
          updateView({ kind: "alreadySaved", consumeFailed: !consumed });
          return;
        }

        if (showing === "choose") return;

        const row = await fetchScannerHandoff(supabase, handoffId);
        if (isCancelled()) return;
        if (!row) {
          updateView({ kind: "invalid" });
          return;
        }
        setDate((current) => current || scannerHandoffDefaultDate(row.createdAt));
        updateView({ kind: "choose", payload: row.payload, createdAt: row.createdAt });
      } catch (error) {
        console.error("scannerHandoff: 取り込み状態の確認に失敗:", error);
        if (!isCancelled() && viewRef.current.kind !== "choose") updateView({ kind: "error" });
      }
    },
    [supabase, handoffId, userId],
  );

  // 開いたとき・フォームから戻ったときに状態を取り直す (保護者は何も読まない)
  useFocusEffect(
    useCallback(() => {
      if (isGuardian) return;
      let cancelled = false;
      void check(() => cancelled);
      return () => {
        cancelled = true;
      };
    }, [check, isGuardian]),
  );

  // 取り込みが済んでいたら、「取り込みました」を見せてから MainTabs へ
  useEffect(() => {
    if (view.kind !== "imported") return;
    const timer = setTimeout(() => navigation.popTo("MainTabs", { screen: "Practices" }), IMPORTED_REDIRECT_DELAY_MS);
    return () => clearTimeout(timer);
  }, [view.kind, navigation]);

  // ---- その日の練習 ----
  const practiceScope = destination === "team" ? teamId : destination === "self" ? "self" : null;
  useEffect(() => {
    if (view.kind !== "choose" || !practiceScope || !date || !userId) {
      setPractices(null);
      return;
    }
    let cancelled = false;
    setPractices(null);
    const base = supabase.from("practices").select("id, title, place").eq("date", date);
    const query =
      practiceScope === "self"
        ? base.is("team_id", null).eq("user_id", userId)
        : base.eq("team_id", practiceScope);
    query.order("created_at", { ascending: true }).then(
      ({ data, error }: { data: unknown; error: unknown }) => {
        if (cancelled) return;
        if (error) console.error("scannerHandoff: 練習の取得に失敗:", error);
        setPractices(error ? [] : ((data ?? []) as PracticeRow[]));
      },
    );
    return () => {
      cancelled = true;
    };
  }, [view.kind, practiceScope, date, userId, supabase]);

  const choosePayload = view.kind === "choose" ? view.payload : null;
  const ownSwimmerNo = useMemo(() => {
    if (!choosePayload) return null;
    if (pickedSwimmerNo !== undefined) return pickedSwimmerNo;
    return pickOwnSwimmer(choosePayload, profile?.name ?? "");
  }, [choosePayload, pickedSwimmerNo, profile?.name]);

  // ---- 遷移 ----
  const openTeamPractice = (practiceId: string) => {
    if (!teamId) return;
    navigation.navigate("TeamPracticeLogBulkForm", { practiceId, teamId, scannerHandoffId: handoffId });
  };
  const createTeamPractice = () => {
    if (!teamId) return;
    navigation.navigate("PracticeTabForm", {
      teamId,
      date,
      origin: "teamAdmin",
      scannerHandoffId: handoffId,
    });
  };
  const openOwnPractice = (practiceId: string) => {
    if (ownSwimmerNo === null) return;
    navigation.navigate("PracticeTabForm", {
      practiceId,
      date,
      initialTab: "log",
      scannerHandoffId: handoffId,
      scannerSwimmerNo: ownSwimmerNo,
    });
  };
  const createOwnPractice = () => {
    if (ownSwimmerNo === null) return;
    navigation.navigate("PracticeTabForm", {
      date,
      initialTab: "practice",
      scannerHandoffId: handoffId,
      scannerSwimmerNo: ownSwimmerNo,
    });
  };

  const resetDestination = () => {
    setDestination(null);
    setTeamId(null);
  };

  const chooseTeamDestination = () => {
    setDestination("team");
    // 管理者のチームが 1 つだけなら、チームを選ぶ段を飛ばす
    setTeamId(adminTeams.length === 1 ? adminTeams[0]!.id : null);
  };

  // ---- 描画 ----
  const message = (text: string, detail?: string) => (
    <View style={styles.messageBox}>
      <Feather name="info" size={32} color={colors.textSecondary} />
      <Text style={styles.messageText}>{text}</Text>
      {detail ? <Text style={styles.messageDetail}>{detail}</Text> : null}
    </View>
  );

  if (isGuardian) {
    return <View style={styles.container}>{message(t("scannerHandoff.guardianNotice"))}</View>;
  }

  if (view.kind === "loading" || (view.kind === "choose" && userLoading)) {
    return (
      <View style={styles.container}>
        <LoadingSpinner fullScreen />
      </View>
    );
  }

  if (view.kind === "error") {
    return (
      <View style={styles.container}>
        <ErrorView
          message={t("scannerHandoff.loadFailed")}
          fullScreen
          onRetry={() => {
            updateView({ kind: "loading" });
            void check(() => false);
          }}
        />
      </View>
    );
  }

  if (view.kind === "status") {
    return (
      <View style={styles.container}>
        {message(
          t(`scannerHandoff.${SCANNER_HANDOFF_STATUS_MESSAGE_KEYS[view.status]}`),
          view.status === "other_account" && user?.email
            ? t("scannerHandoff.currentAccount", { email: user.email })
            : undefined,
        )}
      </View>
    );
  }

  if (view.kind === "invalid") {
    return <View style={styles.container}>{message(t("scannerHandoff.invalidFormat"))}</View>;
  }

  if (view.kind === "alreadySaved") {
    return (
      <View style={styles.container}>
        {message(view.consumeFailed ? t("scannerHandoff.consumeFailed") : t("scannerHandoff.alreadySaved"))}
      </View>
    );
  }

  if (view.kind === "imported") {
    return (
      <View style={styles.container}>
        {message(t("scannerHandoff.imported"))}
        <ActivityIndicator color={colors.primary} />
      </View>
    );
  }

  const { menu, swimmers } = view.payload;
  const selectedTeam = adminTeams.find((team) => team.id === teamId);
  const showPractices = destination === "self" || (destination === "team" && !!selectedTeam);

  return (
    <ScrollView
      style={styles.container}
      contentContainerStyle={[
        styles.content,
        // Duo (閉じた状態) の右端の縦のステータスバー・戻るボタンの下まで伸びないよう、左右の safe area の内側に置く
        {
          paddingLeft: 16 + sideInsets.left,
          paddingRight: 16 + sideInsets.right,
          // 末尾の「新規作成」「変更」が下端のナビゲーションバー (Android edge-to-edge) の背後に入らないようにする
          paddingBottom: getSafeFooterPadding(16, bottomInset),
        },
      ]}
    >
      {/* 要約 */}
      <Text style={styles.sectionTitle}>{t("scannerHandoff.summaryTitle")}</Text>
      <View style={styles.card}>
        <Text style={styles.summaryMenu}>
          {t("scannerHandoff.summaryMenu", {
            distance: menu.distance,
            repCount: menu.repCount,
            setCount: menu.setCount,
          })}
          {menu.circle ? `  ${t("scannerHandoff.summaryCircle", { circle: formatCircle(menu.circle) })}` : ""}
        </Text>
        <Text style={styles.summarySub}>{t("scannerHandoff.summarySwimmers", { count: swimmers.length })}</Text>
        {menu.description ? <Text style={styles.summarySub}>{menu.description}</Text> : null}
      </View>

      {/* 日付 (created_at の JST 日付が初期値) */}
      <View style={styles.dateRow}>
        <Text style={styles.dateLabel}>{t("scannerHandoff.dateLabel")}</Text>
        <Pressable onPress={() => setDate(shiftDate(date, -1))} hitSlop={10} accessibilityRole="button">
          <Feather name="chevron-left" size={22} color={colors.primary} />
        </Pressable>
        <Text style={styles.dateValue}>{date}</Text>
        <Pressable onPress={() => setDate(shiftDate(date, 1))} hitSlop={10} accessibilityRole="button">
          <Feather name="chevron-right" size={22} color={colors.primary} />
        </Pressable>
      </View>

      {/* 取り込み先 */}
      {destination === null && (
        <View style={styles.destinations}>
          {adminTeams.length > 0 ? (
            <DestinationCard
              title={t("scannerHandoff.importToTeam")}
              hint={t("scannerHandoff.importToTeamHint")}
              icon="users"
              onPress={chooseTeamDestination}
            />
          ) : (
            <Text style={styles.notice}>{t("scannerHandoff.noAdminTeam")}</Text>
          )}
          <DestinationCard
            title={t("scannerHandoff.importToSelf")}
            hint={t("scannerHandoff.importToSelfHint")}
            icon="user"
            onPress={() => setDestination("self")}
          />
          <Text style={styles.hint}>{t("scannerHandoff.nextStepHint")}</Text>
        </View>
      )}

      {destination === "team" && !selectedTeam && (
        <View style={styles.destinations}>
          <Text style={styles.sectionTitle}>{t("scannerHandoff.chooseTeam")}</Text>
          {adminTeams.map((team) => (
            <DestinationCard key={team.id} title={team.name} icon="users" onPress={() => setTeamId(team.id)} />
          ))}
          <ChangeDestination label={t("scannerHandoff.changeDestination")} onPress={resetDestination} />
        </View>
      )}

      {showPractices && (
        <View style={styles.destinations}>
          <Text style={styles.sectionTitle}>
            {destination === "team" ? (selectedTeam?.name ?? "") : t("scannerHandoff.importToSelf")}
          </Text>

          {destination === "self" && (
            <View>
              <Text style={styles.hint}>{t("scannerHandoff.chooseSwimmer")}</Text>
              {swimmers.map((swimmer) => {
                const selected = swimmer.no === ownSwimmerNo;
                return (
                  <Pressable
                    key={swimmer.no}
                    style={[styles.swimmerRow, selected && styles.swimmerRowSelected]}
                    onPress={() => setPickedSwimmerNo(swimmer.no)}
                    accessibilityRole="radio"
                    accessibilityState={{ selected }}
                  >
                    <Feather
                      name={selected ? "check-circle" : "circle"}
                      size={18}
                      color={selected ? colors.primary : colors.textSecondary}
                    />
                    <Text style={styles.swimmerText}>
                      {t("scannerHandoff.swimmerLabel", {
                        no: swimmer.no,
                        name: swimmer.name || t("scannerHandoff.unnamedSwimmer"),
                      })}
                    </Text>
                  </Pressable>
                );
              })}
            </View>
          )}

          <Text style={styles.hint}>{t("scannerHandoff.choosePractice")}</Text>
          {practices === null ? (
            <ActivityIndicator color={colors.primary} />
          ) : (
            <>
              {practices.length === 0 && <Text style={styles.hint}>{t("scannerHandoff.noPracticeOnDate")}</Text>}
              {practices.map((practice) => (
                <DestinationCard
                  key={practice.id}
                  title={practice.title || practice.place || t("scannerHandoff.untitledPractice")}
                  hint={practice.title && practice.place ? practice.place : undefined}
                  icon="calendar"
                  disabled={destination === "self" && ownSwimmerNo === null}
                  onPress={() => (destination === "team" ? openTeamPractice(practice.id) : openOwnPractice(practice.id))}
                />
              ))}
            </>
          )}
          <DestinationCard
            title={t("scannerHandoff.createNew")}
            hint={t("scannerHandoff.createNewHint")}
            icon="plus-circle"
            disabled={destination === "self" && ownSwimmerNo === null}
            onPress={destination === "team" ? createTeamPractice : createOwnPractice}
          />
          <ChangeDestination label={t("scannerHandoff.changeDestination")} onPress={resetDestination} />
        </View>
      )}
    </ScrollView>
  );
};

/** yyyy-MM-dd を days 日ずらす (タイムゾーンに左右されない暦の計算) */
function shiftDate(date: string, days: number): string {
  const [y, m, d] = date.split("-").map(Number);
  if (!y || !m || !d) return date;
  const shifted = new Date(Date.UTC(y, m - 1, d + days));
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${shifted.getUTCFullYear()}-${pad(shifted.getUTCMonth() + 1)}-${pad(shifted.getUTCDate())}`;
}

/** サークル (秒) を m:ss にする */
function formatCircle(seconds: number): string {
  const whole = Math.round(seconds);
  return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, "0")}`;
}

interface DestinationCardProps {
  title: string;
  hint?: string;
  icon: React.ComponentProps<typeof Feather>["name"];
  disabled?: boolean;
  onPress: () => void;
}

const DestinationCard: React.FC<DestinationCardProps> = ({ title, hint, icon, disabled, onPress }) => (
  <Pressable
    style={[styles.card, styles.destinationCard, disabled && styles.disabled]}
    onPress={onPress}
    disabled={disabled}
    accessibilityRole="button"
    accessibilityState={{ disabled: !!disabled }}
  >
    <Feather name={icon} size={20} color={colors.primary} />
    <View style={styles.destinationBody}>
      <Text style={styles.destinationTitle}>{title}</Text>
      {hint ? <Text style={styles.destinationHint}>{hint}</Text> : null}
    </View>
    <Feather name="chevron-right" size={20} color={colors.textSecondary} />
  </Pressable>
);

const ChangeDestination: React.FC<{ label: string; onPress: () => void }> = ({ label, onPress }) => (
  <Pressable onPress={onPress} accessibilityRole="button" hitSlop={8} style={styles.changeDestination}>
    <Text style={styles.changeDestinationText}>{label}</Text>
  </Pressable>
);

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: colors.background },
  content: { padding: 16, gap: 12 },
  sectionTitle: { fontSize: 15, fontWeight: "700", color: colors.textPrimary },
  card: { ...cardSurface, padding: 14, gap: 4 },
  summaryMenu: { fontSize: 16, fontWeight: "700", color: colors.textPrimary },
  summarySub: { fontSize: 13, color: colors.textSecondary },
  dateRow: { flexDirection: "row", alignItems: "center", gap: 12 },
  dateLabel: { fontSize: 14, color: colors.textSecondary },
  dateValue: { fontSize: 16, fontWeight: "600", color: colors.textPrimary },
  destinations: { gap: 10 },
  destinationCard: { flexDirection: "row", alignItems: "center", gap: 12 },
  destinationBody: { flex: 1, gap: 2 },
  destinationTitle: { fontSize: 15, fontWeight: "600", color: colors.textPrimary },
  destinationHint: { fontSize: 12, color: colors.textSecondary },
  disabled: { opacity: 0.5 },
  hint: { fontSize: 13, color: colors.textSecondary },
  notice: { fontSize: 13, color: colors.textSecondary, ...cardSurface, padding: 12 },
  swimmerRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    paddingVertical: 10,
    paddingHorizontal: 12,
    marginTop: 6,
    ...cardSurface,
  },
  swimmerRowSelected: { borderColor: colors.primary },
  swimmerText: { fontSize: 14, color: colors.textPrimary },
  changeDestination: { alignSelf: "flex-start", paddingVertical: 4 },
  changeDestinationText: { fontSize: 13, color: colors.primary },
  messageBox: { flex: 1, alignItems: "center", justifyContent: "center", gap: 12, padding: 24 },
  messageText: { fontSize: 15, color: colors.textPrimary, textAlign: "center" },
  messageDetail: { fontSize: 13, color: colors.textSecondary, textAlign: "center" },
});
