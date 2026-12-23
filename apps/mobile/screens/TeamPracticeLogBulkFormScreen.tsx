import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  View,
  Text,
  TextInput,
  type TextInputInstance,
  Pressable,
  ScrollView,
  StyleSheet,
  Alert,
  ActivityIndicator,
  InputAccessoryView,
  Keyboard,
  Platform,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { useRoute, useNavigation, usePreventRemove, RouteProp } from "@react-navigation/native";
import type { NativeStackNavigationProp } from "@react-navigation/native-stack";
import { useQueryClient } from "@tanstack/react-query";
import { invalidateCalendarAfterSave } from "@/hooks/dayDetailQueries";
import { Feather } from "@expo/vector-icons";
import { useTranslation } from "react-i18next";
import { useToast } from "@/providers/ToastProvider";
import { useAuth } from "@/contexts/AuthProvider";
import { FormKeyboardAvoidingView } from "@/components/forms/FormKeyboardAvoidingView";
import { useTeamsQuery } from "@apps/shared/hooks/queries/teams";
import {
  usePracticeTagsQuery,
  useCreatePracticeTagMutation,
  useUpdatePracticeTagMutation,
  useDeletePracticeTagMutation,
} from "@apps/shared/hooks/queries/practices";
import { teamKeys, practiceKeys } from "@apps/shared/hooks/queries/keys";
import { UserFacingError, toUserFacingMessage } from "@apps/shared/utils/userFacingError";
import { excludeNonSwimmers } from "@apps/shared/utils/swimmerFilter";
import { toStyleCode } from "@apps/shared/utils/swimStyles";
import {
  computeTeamPracticeLogDiff,
  type TeamPracticeLogPayload,
} from "@apps/shared/utils/teamPracticeLogDiff";
import type { Json } from "@apps/shared/types/supabase-schema";
import { randomUUID } from "expo-crypto";
import { checkIsPremium } from "@swim-hub/shared/utils/premium";
import { FREE_PLAN_LIMITS } from "@swim-hub/shared/constants/premium";
import { formatTime } from "@/utils/formatters";
import {
  changeQuickTimeCell,
  confirmQuickTimeCell,
  focusQuickTimeCell,
  isQuickTimeCellFilled,
  isQuickTimeCellSettled,
  pressQuickTimeCell,
  quickTimeInputSource,
  savedTimeCell,
  type QuickTimeCell,
  type QuickTimeInputSource,
} from "@apps/shared/utils/quickTimeCell";
import type { QuickTimeContext } from "@apps/shared/utils/quickTimeParser";
import { LoadingSpinner } from "@/components/layout/LoadingSpinner";
import { ErrorView } from "@/components/layout/ErrorView";
import { TagChips, TagSelectModal, TagManageModal } from "@/components/shared";
import { TimeInputHelp } from "@/components/shared/TimeInputHelp";
import { MemberSelectModal } from "@/components/teams/MemberSelectModal";
import { StyleCategoryChips, type SwimCategory } from "@/components/practices/StyleCategoryChips";
import { DistanceChips } from "@/components/practices/DistanceChips";
import { NumberStepper } from "@/components/ui/NumberStepper";
import { ItemTabs } from "@/components/forms/ItemTabs";
import { PracticeLogTemplateSelectModal } from "@/components/practices/PracticeLogTemplateSelectModal";
import { TimesheetScanModal } from "@/components/teams/TimesheetScanModal";
import type { ScanMenuDraft } from "@apps/shared/utils/timesheetScan";
import { useScannerHandoffQuery } from "@/hooks/useScannerHandoffQuery";
import {
  consumeScannerHandoffWithRetry,
  removeScannerHandoffMarker,
  writeScannerHandoffMarker,
} from "@/lib/scannerHandoff";

/**
 * 「AIで画像から読み取る」(タイム表のスキャン) の入口を出すか。
 * 読み取り後の UI を作り直すまで、mobile では入口を閉じておく (2026-11-30 ユーザー指定)。
 * 読み取りの処理・モーダル (TimesheetScanModal / handleScanApply) は残してあり、
 * true に戻せば入口が復活する。web の練習ログ代理入力 (OcrScanModal) は対象外
 */
const SHOW_TIMESHEET_SCAN_ENTRY = false;
import { useTagModalTransition } from "@/hooks/useTagModalTransition";
import type { MainStackParamList } from "@/navigation/types";
import type { PracticeTag } from "@apps/shared/types";
import type { PracticeLogTemplate } from "@apps/shared/types/practiceLogTemplate";

type RouteProps = RouteProp<MainStackParamList, "TeamPracticeLogBulkForm">;
const TIME_INPUT_ACCESSORY_ID = "team-practice-bulk-time-next";

/** タイムセルの識別子 (表示中メニュー内で一意) */
function timeCellKey(userId: string, setNumber: number, repNumber: number): string {
  return `${userId}:${setNumber}:${repNumber}`;
}

type NavProps = NativeStackNavigationProp<MainStackParamList>;

/** RN には crypto.randomUUID がないため簡易 ID 生成（メニューのキー用。クライアント内のみで使用） */
let idCounter = 0;
function genId(): string {
  idCounter += 1;
  return `m-${Date.now().toString(36)}-${idCounter}-${Math.floor(Math.random() * 1e6).toString(36)}`;
}

/** メンバー1名分のタイムエントリ（メニュー内）。マスク入力の途中経過は QuickTimeCell が持つ */
interface MemberTimeEntry extends QuickTimeCell {
  setNumber: number;
  repNumber: number;
  time: number;
  displayValue: string;
}

/** メニュー（セット）定義。Web PracticeMenu 相当 */
interface PracticeMenu {
  id: string;
  style: string;
  swimCategory: SwimCategory;
  distance: number | "";
  reps: number | "";
  sets: number | "";
  circleMin: number | "";
  circleSec: number | "";
  note: string;
  tags: PracticeTag[];
  /**
   * 既存ログから復元したメニューだけが持つ、読み込み時のサークル欄 (分:秒)。
   * 欄を触っていなければ、保存時のサークルは読み込んだ値 (0 / null) のまま送る (OPS-12)
   */
  loadedCircleKey?: string;
  /** 対象ユーザー（user_id）リスト */
  targetUserIds: string[];
  /** user_id → タイムエントリ配列 */
  times: Record<string, MemberTimeEntry[]>;
}

/** タイムのマスの位置 */
interface TimeCellPosition {
  menuId: string;
  userId: string;
  setNumber: number;
  repNumber: number;
}

const isSameCell = (a: TimeCellPosition | null, b: TimeCellPosition): boolean =>
  a?.menuId === b.menuId &&
  a.userId === b.userId &&
  a.setNumber === b.setNumber &&
  a.repNumber === b.repNumber;

const timeContextKey = ({ menuId, userId }: TimeCellPosition): string => `${menuId}:${userId}`;

const findTimeEntry = (
  menu: PracticeMenu | undefined,
  { userId, setNumber, repNumber }: Omit<TimeCellPosition, "menuId">,
): MemberTimeEntry | undefined =>
  menu?.times[userId]?.find((e) => e.setNumber === setNumber && e.repNumber === repNumber);

/** menu の、同じメンバーの直前の本のタイム (秒)。1本目・未入力なら 0 */
const previousTimeOf = (menu: PracticeMenu, cell: TimeCellPosition): number => {
  const isFirstRep = cell.repNumber === 1;
  if (isFirstRep && cell.setNumber === 1) return 0;
  return (
    findTimeEntry(menu, {
      userId: cell.userId,
      setNumber: isFirstRep ? cell.setNumber - 1 : cell.setNumber,
      repNumber: isFirstRep ? Number(menu.reps) || 0 : cell.repNumber - 1,
    })?.time ?? 0
  );
};

/**
 * 未保存の変更があるかを比べるための文字列。マスにフォーカスしただけ (引き継いだ十の位が先に
 * 入っただけ・空のマスができただけ) では変わらない
 */
const menusSnapshot = (menus: PracticeMenu[]): string =>
  JSON.stringify(
    menus.map((menu) => ({
      ...menu,
      times: Object.fromEntries(
        Object.entries(menu.times)
          .map(([userId, entries]) => [
            userId,
            entries.filter(isQuickTimeCellFilled).map((entry) => ({
              setNumber: entry.setNumber,
              repNumber: entry.repNumber,
              time: entry.time,
              // 打ちかけの間だけ文字列も比べる。確定した値は「45.61」と「45.6」のように表示だけが変わりうる
              typing: isQuickTimeCellSettled(entry) ? undefined : entry.displayValue,
            })),
          ] as const)
          .filter(([, entries]) => entries.length > 0),
      ),
    })),
  );

interface PracticeInfo {
  id: string;
  date: string;
  place: string | null;
}

/** 既存ログ（編集モード用ロード結果） */
interface ExistingPracticeLog {
  id: string;
  user_id: string;
  style: string;
  swim_category: SwimCategory | null;
  distance: number;
  rep_count: number;
  set_count: number;
  circle: number | null;
  note: string | null;
  practice_log_tags: { practice_tags: PracticeTag | null }[] | null;
  practice_times: {
    id: string;
    set_number: number;
    rep_number: number;
    time: number;
  }[] | null;
}

/** 読み込んだ既存ログを、差分計算の比較元 (RPC に送る形) にする */
function toLoadedPayload(log: ExistingPracticeLog): TeamPracticeLogPayload {
  return {
    id: log.id,
    user_id: log.user_id,
    style: toStyleCode(log.style) ?? log.style,
    swim_category: log.swim_category || "Swim",
    distance: log.distance,
    rep_count: log.rep_count,
    set_count: log.set_count,
    circle: log.circle,
    note: log.note,
    tag_ids: (log.practice_log_tags ?? [])
      .map((plt) => plt.practice_tags?.id)
      .filter((id): id is string => !!id),
    practice_times: (log.practice_times ?? []).map((pt) => ({
      set_number: pt.set_number,
      rep_number: pt.rep_number,
      time: pt.time,
    })),
  };
}

/**
 * チーム練習記録の一括代理入力画面（管理者専用 / Web 完全パリティ）
 * - メニュー（セット）ごとに対象メンバーを複数選択し、メンバー×メニューでタイム入力
 * - save_team_practice_logs RPC で差分保存（変えたログだけを id 指定で送り、外した人のログだけを削除する）
 * - 編集モード（既存ログをメモ・タグ・サークルまで含めてグループ化してロード）
 * - 除名者・非泳者・保護者のログは編集の範囲外 (触らず、件数だけ注記する)
 *
 * RPC 本体は DB 側で admin/メンバー認可ガードを持つ（20261217000000_save_team_practice_logs）。
 * 画面側の admin 再判定は UX（早期エラー表示）+ 多層防御として保持する。
 */
export const TeamPracticeLogBulkFormScreen: React.FC = () => {
  const route = useRoute<RouteProps>();
  const navigation = useNavigation<NavProps>();
  const { practiceId, teamId, scannerHandoffId } = route.params;
  const { supabase, subscription, user } = useAuth();
  const { t } = useTranslation();
  const toast = useToast();
  const queryClient = useQueryClient();
  const isPremium = checkIsPremium(subscription);
  // メンバー1人・1メニューあたりのタイムの上限。上限は入力者 (管理者) のプランで決まり、
  // 代理入力でも Free なら PRACTICE_TIMES_PER_LOG まで (DB の enforce_free_practice_times_limit と同じ)
  const maxTimesPerMember = isPremium ? Infinity : FREE_PLAN_LIMITS.PRACTICE_TIMES_PER_LOG;
  // 「3-2」形式の引き継ぎ元。メニューとメンバーごとに持つ (前のメンバーの分や十の位を次の人に付けない)
  const timeContextsRef = useRef<Map<string, QuickTimeContext>>(new Map());

  // メンバー一覧（権限判定にも使用）
  const { members, isLoading: membersLoading } = useTeamsQuery(supabase, {
    teamId,
    enableRealtime: false,
  });
  const { data: availableTags = [] } = usePracticeTagsQuery(supabase);

  const isCurrentUserAdmin = useMemo(() => {
    if (!user || !members) return false;
    return members.some((m) => m.user_id === user.id && m.role === "admin");
  }, [user, members]);

  // メンバー選択候補（非泳者を除外）。isCurrentUserAdmin 判定・氏名解決には
  // 生の members を使い続け、候補提示の直前だけこの配列を使う (PM 裁定 R4)。
  // 代理入力で編集できる範囲 = いまチームに居る泳者 (非泳者・保護者は除く)。
  // 除名した人 (members に居ない人)・非泳者・保護者のログはメニューに入れず、保存でも触らない (OPS-43・OPS-47)
  const memberSelectCandidates = useMemo(
    () => excludeNonSwimmers(members).filter((m) => m.role !== "guardian"),
    [members],
  );

  const [practice, setPractice] = useState<PracticeInfo | null>(null);
  const [menus, setMenus] = useState<PracticeMenu[]>([]);
  const [presentUserIds, setPresentUserIds] = useState<string[]>([]);
  const [isEditMode, setIsEditMode] = useState(false);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  // 保存成功後の戻り。isSaved を state にし、commit 後の effect で goBack することで
  // usePreventRemove の preventRemove=false が確定してから画面を外す (TeamEntryBulkFormScreen と同じ)
  const [isSaved, setIsSaved] = useState(false);
  // 読み込み完了時点のメニュー (JSON)。未保存の変更があるかの比較元。読み込み前は null
  const [loadedMenusJson, setLoadedMenusJson] = useState<string | null>(null);
  // 既存ログから復元したメニューの ID。編集中に × で消すと保存時に DB のログも消えるため、
  // 中身に関わらず削除確認を出す
  const loadedLogMenuIdsRef = useRef<Set<string>>(new Set());
  // 開いた時点の、編集できる範囲のログ。差分計算の比較元
  const loadedPayloadsRef = useRef<TeamPracticeLogPayload[]>([]);
  // メニュー × 人 ("menuId:userId") → ログ id。既存ログはその id、新しいログは最初の保存で一度だけ採番する。
  // 保存に失敗しても同じ id で送り直すので、再送で二重に作らない
  const logIdByMenuUserRef = useRef<Map<string, string>>(new Map());
  // 既存ログ id → 読み込んだサークル (0 / null を区別して保つ)
  const originalCircleRef = useRef<Map<string, number | null>>(new Map());
  // 読み込み時点の編集できる利用者。編集中に別の管理者が非泳者にしても (realtime で members が変わる)、
  // 読み込んだログを current から落として削除に回さないよう、保存でもこれを使う
  const editableUserIdsRef = useRef<Set<string>>(new Set());
  // 編集の範囲外のため、保存で触らないログの件数
  const [unchangedLogCount, setUnchangedLogCount] = useState(0);
  const hiddenLogCountAtLoadRef = useRef(0);

  // ItemTabs サブタブ化 (個人側 PracticeTabFormScreen と同型)。表示中のメニュー1件のみを
  // レンダリングする。
  const [activeMenuIndex, setActiveMenuIndex] = useState(0);

  // モーダル状態
  const [memberModalMenuId, setMemberModalMenuId] = useState<string | null>(null);
  // タグ選択/作成/編集の対象メニューID。「モーダルの表示状態」とは別の state に分離している
  // (以前は tagModalMenuId 自身が TagSelectModal の表示状態も兼ねていたため、
  // openTagCreateModal が閉じるために null 化すると対象メニューの情報ごと失われ、
  // 新規作成したタグがどのメニューにも反映されないバグの原因になっていた)。
  const [tagModalMenuId, setTagModalMenuId] = useState<string | null>(null);
  const [showTagSelectModal, setShowTagSelectModal] = useState(false);
  // テンプレート選択の対象メニューID。タグと同じ理由で「モーダルの表示状態」とは別に持つ
  // (テンプレートは対象メニュー1件のみへ非破壊マージする。他メニューの
  // targetUserIds/times は一切変更しない)。
  const [templateModalMenuId, setTemplateModalMenuId] = useState<string | null>(null);
  const [showTemplateSelectModal, setShowTemplateSelectModal] = useState(false);
  const [showScanModal, setShowScanModal] = useState(false);
  // SwimHub Scanner から取り込むとき (scannerHandoffId あり) だけ解析結果を読む。通常の開き方では何も読まない
  const scannerHandoff = useScannerHandoffQuery(scannerHandoffId);
  const scannerResult = scannerHandoff.data?.payload;
  const scannerOpenedRef = useRef(false);
  const scannerFailureShownRef = useRef(false);
  const scannerFinishedRef = useRef(false);
  // 解析結果を handleScanApply で反映したか。反映せずに保存したときは、マーカーも consume も使わない (§7.2 B1)
  const scannerAppliedRef = useRef(false);
  // TagSelectModal ⇄ TagManageModal の遷移 (二重マウント競合の修正) は共通フックに集約。
  const {
    showTagManageModal,
    editingTag,
    openTagCreateModal,
    openTagEditModal,
    handleTagSelectModalClosed,
    handleTagManageModalClosed,
    closeTagManageModal,
  } = useTagModalTransition(setShowTagSelectModal);

  // タグミューテーション（単体フォーム PracticeLogFormScreen と同パターン）
  const createTagMutation = useCreatePracticeTagMutation(supabase);
  const updateTagMutation = useUpdatePracticeTagMutation(supabase);
  const deleteTagMutation = useDeletePracticeTagMutation(supabase);

  const initializedRef = useRef(false);

  const getMemberName = (userId: string): string => {
    const member = members.find((m) => m.user_id === userId);
    return member?.users?.name || t("teams.mobile.unnamedMember");
  };

  /** 既存ログを Web buildMenusFromLogs と同ロジックでグループ化 */
  const buildMenusFromLogs = (
    logs: ExistingPracticeLog[],
    present: string[],
  ): PracticeMenu[] => {
    if (logs.length === 0) {
      return [
        {
          id: genId(),
          style: "Fr",
          swimCategory: "Swim",
          distance: 100,
          reps: 4,
          sets: 1,
          circleMin: 1,
          circleSec: 30,
          note: "",
          tags: [],
          // デフォルトの対象は出席した泳者のみ (非泳者・保護者は入れない)。0 人なら空 (ユーザー選択から追加する)
          targetUserIds: present,
          times: {},
        },
      ];
    }

    const menuGroups = new Map<string, PracticeMenu>();
    for (const log of logs) {
      const category: SwimCategory = log.swim_category || "Swim";
      // 古い小文字の値 ("fr") も泳法コードに揃える (PracticeTabFormScreen と同じ。#120)。
      // 揃えないと泳法チップのどれにも一致せず、同じメニューが別のグループに分かれる
      const style = toStyleCode(log.style) ?? log.style;
      // メモ・タグ・サークルが違うログは別のメニューにする (TEAM-50)。サークルの 0 と null は同じ「空欄」
      const tagIds = (log.practice_log_tags ?? [])
        .map((plt) => plt.practice_tags?.id)
        .filter((id): id is string => !!id)
        .sort();
      const baseKey = JSON.stringify([
        style,
        category,
        log.distance,
        log.rep_count,
        log.set_count,
        log.circle ? log.circle : null,
        log.note ?? "",
        tagIds,
      ]);
      // 同じメンバーに同じメニューのログが2件ある (同じ練習で同じメニューを2回やった) ときは、
      // 2件目を別のメニューにする (web の PracticeLogClient と同じ)。1つにまとめるとタイムが連結されて
      // 1件のログとして保存し直され、Free の件数上限 (1ログ18件) を超えて保存できなくなる
      let key = baseKey;
      for (
        let occurrence = 1;
        menuGroups.get(key)?.targetUserIds.includes(log.user_id);
        occurrence++
      ) {
        key = `${baseKey}#${occurrence}`;
      }
      if (!menuGroups.has(key)) {
        const tags =
          log.practice_log_tags
            ?.map((plt) => plt.practice_tags)
            .filter((tag): tag is PracticeTag => tag != null) || [];
        // サークルが 0 / null のログは分・秒の欄を空にする (1分30秒と偽らない)
        const circleMin = log.circle ? Math.floor(log.circle / 60) : "";
        const circleSec = log.circle ? log.circle % 60 : "";
        menuGroups.set(key, {
          id: genId(),
          style,
          swimCategory: category,
          distance: log.distance,
          reps: log.rep_count,
          sets: log.set_count,
          circleMin,
          circleSec,
          loadedCircleKey: `${circleMin}:${circleSec}`,
          note: log.note || "",
          tags,
          targetUserIds: [],
          times: {},
        });
      }
      const group = menuGroups.get(key)!;
      logIdByMenuUserRef.current.set(`${group.id}:${log.user_id}`, log.id);
      originalCircleRef.current.set(log.id, log.circle);
      if (!group.targetUserIds.includes(log.user_id)) {
        group.targetUserIds.push(log.user_id);
      }
      if (log.practice_times && log.practice_times.length > 0) {
        const memberTimes: MemberTimeEntry[] = log.practice_times.map((pt) => ({
          setNumber: pt.set_number,
          repNumber: pt.rep_number,
          ...savedTimeCell(pt.time, formatTime(pt.time)),
        }));
        group.times[log.user_id] = [...(group.times[log.user_id] ?? []), ...memberTimes];
      }
    }
    return Array.from(menuGroups.values());
  };

  // 練習情報・既存ログ・出席をロード
  useEffect(() => {
    if (initializedRef.current) return;
    // 編集の範囲 (いまチームに居る泳者) が決まってから読む。先に読むと全員が範囲外になる
    if (membersLoading) return;
    let isMounted = true;

    const load = async () => {
      try {
        setLoading(true);
        setLoadError(null);

        const [practiceRes, logsRes, attendanceRes] = await Promise.all([
          supabase
            .from("practices")
            .select("id, date, place")
            .eq("id", practiceId)
            .eq("team_id", teamId)
            .single(),
          supabase
            .from("practice_logs")
            .select(
              `id, user_id, style, swim_category, distance, rep_count, set_count, circle, note,
               practice_log_tags ( practice_tags ( id, name, color, user_id, created_at, updated_at ) ),
               practice_times ( id, set_number, rep_number, time )`,
            )
            .eq("practice_id", practiceId)
            .order("created_at", { ascending: true }),
          supabase
            .from("team_attendance")
            .select("user_id, status")
            .eq("practice_id", practiceId),
        ]);

        if (!isMounted) return;

        if (practiceRes.error || !practiceRes.data) {
          throw practiceRes.error || new UserFacingError(t("practice.mobile.fetchLogFailed"));
        }

        const practiceData = practiceRes.data as unknown as PracticeInfo;
        const allLogs = (logsRes.data || []) as unknown as ExistingPracticeLog[];
        const attendance = (attendanceRes.data || []) as { user_id: string; status: string | null }[];
        const editableUserIds = new Set(memberSelectCandidates.map((m) => m.user_id));
        editableUserIdsRef.current = editableUserIds;
        // 除名者・非泳者・保護者のログは編集の範囲外。メニューに入れず、保存でも触らない
        const logs = allLogs.filter((log) => editableUserIds.has(log.user_id));
        const present = attendance
          .filter((a) => a.status === "present" && editableUserIds.has(a.user_id))
          .map((a) => a.user_id);

        setPractice(practiceData);
        setPresentUserIds(present);
        setIsEditMode(allLogs.length > 0);
        setUnchangedLogCount(allLogs.length - logs.length);
        hiddenLogCountAtLoadRef.current = allLogs.length - logs.length;
        const builtMenus = buildMenusFromLogs(logs, present);
        loadedPayloadsRef.current = logs.map(toLoadedPayload);
        setMenus(builtMenus);
        setLoadedMenusJson(menusSnapshot(builtMenus));
        loadedLogMenuIdsRef.current = new Set(logs.length > 0 ? builtMenus.map((m) => m.id) : []);
        initializedRef.current = true;
      } catch (err) {
        if (!isMounted) return;
        console.error("チーム練習ログロードエラー:", err);
        setLoadError(toUserFacingMessage(err, t("practice.mobile.fetchLogFailed")));
      } finally {
        if (isMounted) setLoading(false);
      }
    };

    load();
    return () => {
      isMounted = false;
    };
    // members の取得完了後に再実行させるため membersLoading・members.length も依存に含める (initializedRef で1回のみ)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [supabase, practiceId, teamId, members.length, membersLoading]);

  // ---- 未保存の変更の破棄確認 ----
  // キャンセル・スワイプ・ヘッダーの戻るで、全員分の代理入力タイムが確認なしに消えないようにする
  const hasUnsavedMenus = loadedMenusJson !== null && menusSnapshot(menus) !== loadedMenusJson;

  usePreventRemove(!isSaved && hasUnsavedMenus, ({ data }) => {
    Alert.alert(t("common.discardTitle"), t("common.discardMessage"), [
      { text: t("common.cancel"), style: "cancel" },
      {
        text: t("common.discard"),
        style: "destructive",
        onPress: () => navigation.dispatch(data.action),
      },
    ]);
  });

  useEffect(() => {
    if (!isSaved) return;
    if (!scannerHandoffId || !scannerAppliedRef.current) {
      toast.success(t("common.savedToast"));
      navigation.goBack();
      return;
    }
    // SwimHub Scanner の取り込み: 保存済みの申告 (consume) を終えてから戻る。
    // 戻り先の取り込み画面が状態を取り直したときに、使用済みになっているようにするため
    if (scannerFinishedRef.current) return;
    scannerFinishedRef.current = true;
    void (async () => {
      const consumed = await consumeScannerHandoffWithRetry(supabase, {
        handoffId: scannerHandoffId,
        practiceId,
      });
      if (consumed) {
        if (user) await removeScannerHandoffMarker(user.id, scannerHandoffId);
        toast.success(t("common.savedToast"));
      } else {
        // 練習ログは保存済み。マーカーを残すので、同じリンクを開き直すと consume だけをやり直す
        Alert.alert(t("common.notice"), t("scannerHandoff.consumeFailed"));
      }
      navigation.goBack();
    })();
  }, [isSaved, navigation, t, toast, scannerHandoffId, supabase, practiceId, user]);

  // 解析結果が読めたら、練習・メンバーの読み込みが終わるのを待って解析結果のモーダルを開く
  const canOpenScannerResult = !loading && !membersLoading && isCurrentUserAdmin;
  useEffect(() => {
    if (!scannerResult || !canOpenScannerResult || scannerOpenedRef.current) return;
    scannerOpenedRef.current = true;
    setShowScanModal(true);
  }, [scannerResult, canOpenScannerResult]);

  // 解析結果が読めない (形式が不正・読み込み失敗) ときは、モーダルを開かず知らせる
  useEffect(() => {
    if (!scannerHandoffId || scannerHandoff.isLoading || scannerResult || scannerFailureShownRef.current) return;
    scannerFailureShownRef.current = true;
    Alert.alert(
      t("common.error"),
      scannerHandoff.isError ? t("scannerHandoff.loadFailed") : t("scannerHandoff.invalidFormat"),
    );
  }, [scannerHandoffId, scannerHandoff.isLoading, scannerHandoff.isError, scannerResult, t]);

  /**
   * × で消す前に確認するか: 入力途中 (既存ログの無い) メニューで、タイム・メモ・タグがあるとき。
   * 既存ログのあるメニューは、その場では確認せず、保存時の削除確認 (名前つき) にまとめる
   */
  const shouldConfirmMenuRemove = (menu: PracticeMenu): boolean =>
    !loadedLogMenuIdsRef.current.has(menu.id) &&
    (Object.values(menu.times).some((entries) =>
      entries.some(isQuickTimeCellFilled),
    ) ||
      menu.note.trim() !== "" ||
      menu.tags.length > 0);

  // ---- メニュー操作（Web PracticeLogClient と同ロジック）----

  const addMenu = () => {
    setMenus((prev) => {
      const next: PracticeMenu[] = [
        ...prev,
        {
          id: genId(),
          style: "Fr",
          swimCategory: "Swim",
          distance: 100,
          reps: 4,
          sets: 1,
          circleMin: 1,
          circleSec: 30,
          note: "",
          tags: [],
          targetUserIds: presentUserIds,
          times: {},
        },
      ];
      setActiveMenuIndex(next.length - 1);
      return next;
    });
  };

  // removedIndex は削除対象メニューの表示上のインデックス (ItemTabs のタブ位置) を指し、
  // activeMenuIndex を「削除された位置より後ろなら1つ前へ詰める」ために使う
  // (個人側 PracticeTabFormScreen.removeMenu と同型のクランプロジック)。
  const removeMenu = (menuId: string) => {
    setMenus((prev) => {
      if (prev.length <= 1) return prev;
      const removedIndex = prev.findIndex((m) => m.id === menuId);
      const next = prev.filter((m) => m.id !== menuId);
      setActiveMenuIndex((cur) => {
        const newLen = next.length;
        if (cur >= newLen) return newLen - 1;
        if (cur > removedIndex) return cur - 1;
        return cur;
      });
      return next;
    });
  };

  const updateMenu = <K extends keyof PracticeMenu>(
    menuId: string,
    field: K,
    value: PracticeMenu[K],
  ) => {
    setMenus((prev) => prev.map((m) => (m.id === menuId ? { ...m, [field]: value } : m)));
  };

  const confirmMemberSelection = (menuId: string, selectedUserIds: string[]) => {
    setMenus((prev) =>
      prev.map((menu) => {
        if (menu.id !== menuId) return menu;
        // 選択解除されたユーザーのタイムも破棄する
        const nextTimes: Record<string, MemberTimeEntry[]> = {};
        for (const uid of selectedUserIds) {
          if (menu.times[uid]) nextTimes[uid] = menu.times[uid];
        }
        return { ...menu, targetUserIds: selectedUserIds, times: nextTimes };
      }),
    );
    setMemberModalMenuId(null);
  };

  // ---- テンプレートから作成 ----
  // 個人側 handleTemplateSelect (setMenus([templateMenu]) で丸ごと置換) とは異なり、
  // bulk 画面は各メニューが targetUserIds/times を持つため、
  // 対象メニュー (templateModalMenuId) 1件のフィールドのみを上書きし、
  // targetUserIds/times (対象メニュー自身を含む) と他メニューは一切変更しない。
  const handleTemplateSelect = (template: PracticeLogTemplate) => {
    if (!templateModalMenuId) return;
    const circleTime = template.circle || 0;
    const templateTags = template.tag_ids
      ? availableTags.filter((tag) => template.tag_ids.includes(tag.id))
      : [];
    setMenus((prev) =>
      prev.map((menu) =>
        menu.id === templateModalMenuId
          ? {
              ...menu,
              style: template.style,
              swimCategory: template.swim_category,
              distance: template.distance,
              reps: template.rep_count,
              sets: template.set_count,
              circleMin: Math.floor(circleTime / 60),
              circleSec: circleTime % 60,
              note: template.note || "",
              tags: templateTags,
            }
          : menu,
      ),
    );
  };

  // ---- 写真からタイム表を読み取る (web PracticeLogClient の handleOcrApply と同じ) ----
  // 読み取った種目ごとのメニューを、開いたままの初期メニューなら置き換え、
  // 入力済みのメニューがあれば「上書き」か「後ろに追加」かを選んでもらう
  // alertTitle: 上限で落としたときの Alert の見出し。通常は common.error、Scanner の取り込みは common.notice
  const handleScanApply = (drafts: ScanMenuDraft[], alertTitle: string = t("common.error")) => {
    if (drafts.length === 0) return;
    // Free の入力者は、メンバー1人・1メニューあたり上限までにする (超えた分は入れず、その場で知らせる)
    let truncated = false;
    const limitTimes = <T extends { time: number }>(times: T[]): T[] => {
      if (!Number.isFinite(maxTimesPerMember)) return times;
      const filled = times.filter((time) => time.time > 0);
      if (filled.length <= maxTimesPerMember) return times;
      truncated = true;
      const keep = new Set(filled.slice(0, maxTimesPerMember));
      return times.filter((time) => time.time <= 0 || keep.has(time));
    };
    const scannedMenus: PracticeMenu[] = drafts.map((d) => ({
      id: genId(),
      style: d.style,
      swimCategory: "Swim",
      distance: d.distance,
      reps: d.reps,
      sets: d.sets,
      circleMin: d.circle ? Math.floor(d.circle / 60) : "",
      circleSec: d.circle ? d.circle % 60 : "",
      note: d.note,
      tags: [],
      targetUserIds: d.members.map((m) => m.userId),
      times: Object.fromEntries(
        d.members.map((m) => [
          m.userId,
          limitTimes(m.times).map((time) => ({ ...time, ...savedTimeCell(time.time, formatTime(time.time)) })),
        ]),
      ),
    }));
    if (truncated) {
      Alert.alert(alertTitle, t("forms.premium.practiceTimeLimit", { limit: maxTimesPerMember }));
    }
    // 実際にフォームへ反映した時点 (確認なしの置き換え・上書き・追加) で、取り込み済みの印を立てる。
    // 上書き / 追加の確認でキャンセルしたときは立てない (§7.2 B1)
    const markScannerApplied = () => {
      if (scannerHandoffId) scannerAppliedRef.current = true;
    };
    const overwrite = () => {
      markScannerApplied();
      setMenus(scannedMenus);
      setActiveMenuIndex(0);
    };
    const append = () => {
      markScannerApplied();
      setMenus((prev) => {
        setActiveMenuIndex(prev.length);
        return [...prev, ...scannedMenus];
      });
    };
    // 新規作成で開いたまま何も変えていなければ、確認なしで置き換える
    if (!isEditMode && !hasUnsavedMenus) {
      overwrite();
      return;
    }
    Alert.alert(
      t("teamsAdmin.practiceLog.overwriteConfirm.title"),
      t("teamsAdmin.practiceLog.overwriteConfirm.message"),
      [
        { text: t("teamsAdmin.practiceLog.overwriteConfirm.cancelLabel"), style: "cancel" },
        { text: t("teamsAdmin.practiceLog.overwriteConfirm.tertiaryLabel"), onPress: append },
        {
          text: t("teamsAdmin.practiceLog.overwriteConfirm.confirmLabel"),
          style: "destructive",
          onPress: overwrite,
        },
      ],
    );
  };

  /** menu の指定セルのタイムを置き換えた新しい menu を返す */
  const withCellEntry = (menu: PracticeMenu, userId: string, entry: MemberTimeEntry): PracticeMenu => {
    const existing = menu.times[userId] ?? [];
    const idx = existing.findIndex(
      (e) => e.setNumber === entry.setNumber && e.repNumber === entry.repNumber,
    );
    const nextEntries =
      idx >= 0 ? existing.map((e, i) => (i === idx ? entry : e)) : [...existing, entry];
    return { ...menu, times: { ...menu.times, [userId]: nextEntries } };
  };

  // フォーカス中のセル。保存ボタンを押した時点で未確定 (blur 前) の入力を確定するために使う
  const focusedCellRef = useRef<TimeCellPosition | null>(null);
  // フォーカス中のセルの入力の受け取り方 (キー / 文字列)。離れるまで変えない
  const inputSourceRef = useRef<QuickTimeInputSource>("text");
  // フォーカス中のセルで、先頭から選択しているか (全選択して打ち直したら、先に入れた十の位は使わない)
  const selectedFromStartRef = useRef(false);

  const updateTimeCell = (
    cell: TimeCellPosition,
    update: (entry: MemberTimeEntry, menu: PracticeMenu) => MemberTimeEntry,
  ) => {
    const { menuId, userId, setNumber, repNumber } = cell;
    setMenus((prev) =>
      prev.map((menu) => {
        if (menu.id !== menuId) return menu;
        const entry = findTimeEntry(menu, cell) ?? { setNumber, repNumber, time: 0, displayValue: "" };
        return withCellEntry(menu, userId, update(entry, menu));
      }),
    );
  };

  // Free の入力者で、そのメンバーのこのメニューのタイムが上限に達しているときの、空のマスか。
  // 既に入っているマスの書き換えは止めない
  const isBlockedByLimit = (cell: TimeCellPosition): boolean => {
    if (!Number.isFinite(maxTimesPerMember)) return false;
    const menu = menus.find((m) => m.id === cell.menuId);
    const current = findTimeEntry(menu, cell);
    if (current && isQuickTimeCellFilled(current)) return false;
    const filled = (menu?.times[cell.userId] ?? []).filter(isQuickTimeCellFilled);
    return filled.length >= maxTimesPerMember;
  };

  // フォーカスした。2本目以降は、同じメンバーの直前の本の十の位 (1分以上なら「分.十の位」) を
  // 先に入れておく。上限で入れられないマスには入れない (打ち始めた時点で知らせる)
  const handleTimeFocus = (cell: TimeCellPosition) => {
    focusedCellRef.current = cell;
    selectedFromStartRef.current = false;
    const isFirst = cell.setNumber === 1 && cell.repNumber === 1;
    if (isFirst || isBlockedByLimit(cell)) {
      inputSourceRef.current = "text";
      return;
    }
    const entry = findTimeEntry(menus.find((m) => m.id === cell.menuId), cell);
    inputSourceRef.current = quickTimeInputSource(entry ?? { time: 0 }, false);
    updateTimeCell(cell, (current, menu) => focusQuickTimeCell(current, previousTimeOf(menu, cell)));
  };

  // 自由入力のセル (メンバーごとの1本目・既に値があるセル) の文字列が変わった。
  // 打った文字列をそのまま表示し、解釈と整形は確定時に行う (入力中に整形すると「32.0」→「32.00」の
  // ように文字数が戻り、Backspace で消せない)
  const handleTimeChangeText = (cell: TimeCellPosition, text: string) => {
    if (inputSourceRef.current === "keys" && isSameCell(focusedCellRef.current, cell)) return;
    // 保存してから DB に止められるより前に、空のマスに新しく入れようとした時点で止めて知らせる
    if (text.trim() && isBlockedByLimit(cell)) {
      Alert.alert(
        t("common.error"),
        `${getMemberName(cell.userId)}: ${t("forms.premium.practiceTimeLimit", { limit: maxTimesPerMember })}`,
      );
      return;
    }
    updateTimeCell(cell, (entry) => changeQuickTimeCell(entry, text));
  };

  // 2本目以降のセルでキーを打った。入力の解釈は shared の quickTimeCell が持つ
  // (個人の PracticeTimeFormScreen・web と同じ)
  const handleTimeKeyPress = (cell: TimeCellPosition, key: string) => {
    if (inputSourceRef.current !== "keys" || !isSameCell(focusedCellRef.current, cell)) return;
    const options = { replacedFromStart: selectedFromStartRef.current };
    selectedFromStartRef.current = false;
    updateTimeCell(cell, (entry) => pressQuickTimeCell(entry, key, options));
  };

  // フォーカスアウト: 自由入力はここで解釈して確定する。マスク入力で一の位まで打たずに離れたら空に戻す
  const handleTimeBlur = (cell: TimeCellPosition) => {
    if (isSameCell(focusedCellRef.current, cell)) focusedCellRef.current = null;
    const entry = findTimeEntry(menus.find((m) => m.id === cell.menuId), cell);
    if (!entry) return;
    const contextKey = timeContextKey(cell);
    const before = timeContextsRef.current.get(contextKey);
    const { context } = confirmQuickTimeCell(entry, before);
    if (context) timeContextsRef.current.set(contextKey, context);
    // 直前のキーがまだ画面に反映されていないことがあるので、確定は最新の値に対して行う
    updateTimeCell(cell, (current) => confirmQuickTimeCell(current, before).cell);
  };

  // ---- タイム入力の「次へ」移動 ----
  // 表示中メニューのセルを「メンバー → セット → 本」の順に並べ、次のセルへフォーカスを移す。
  // decimal-pad (iOS) には改行キーが無いため、キーボード上部に「次へ」/「完了」バーを出す。
  const timeInputRefs = useRef<Map<string, TextInputInstance>>(new Map());
  const activeMenu = menus[activeMenuIndex];
  const activeCellKeys: string[] = [];
  if (activeMenu) {
    const sets = Number(activeMenu.sets) || 0;
    const reps = Number(activeMenu.reps) || 0;
    for (const userId of activeMenu.targetUserIds) {
      for (let si = 1; si <= sets; si++) {
        for (let ri = 1; ri <= reps; ri++) {
          activeCellKeys.push(timeCellKey(userId, si, ri));
        }
      }
    }
  }
  const focusNextTimeCell = (cellKey: string) => {
    const nextKey = activeCellKeys[activeCellKeys.indexOf(cellKey) + 1];
    const nextInput = nextKey ? timeInputRefs.current.get(nextKey) : undefined;
    if (nextInput) {
      // 移動元のセルは blur 時の onBlur で確定される
      nextInput.focus();
    } else {
      Keyboard.dismiss();
    }
  };

  // ---- タグ管理（PracticeLogFormScreen と同パターン。TagSelectModal ⇄ TagManageModal の
  // 遷移そのものは useTagModalTransition に集約済み。ここでは対象メニューID
  // (tagModalMenuId) を openTagCreateModal/openTagEditModal 実行時点で変更しないことだけが
  // このフックの外側の責務: handleSaveTag が「どのメニューに新規タグを付けるか」の判定にも
  // 使うため、モーダルの開閉に連動してリセットしてはならない）----
  const handleSaveTag = async (name: string, color: string) => {
    try {
      if (editingTag) {
        await updateTagMutation.mutateAsync({ id: editingTag.id, name, color });
      } else {
        const newTag = await createTagMutation.mutateAsync({ name, color });
        if (tagModalMenuId) {
          const menu = menus.find((m) => m.id === tagModalMenuId);
          if (menu) updateMenu(tagModalMenuId, "tags", [...menu.tags, newTag]);
        }
      }
    } catch (error) {
      console.error("タグ保存エラー:", error);
      Alert.alert(t("common.error"), t("practice.mobile.tagSaveFailed"));
    }
  };

  const handleDeleteTag = async (id: string) => {
    try {
      await deleteTagMutation.mutateAsync(id);
      // 削除したタグをすべてのメニューから除去
      setMenus((prev) =>
        prev.map((menu) => ({
          ...menu,
          tags: menu.tags.filter((tg) => tg.id !== id),
        })),
      );
    } catch (error) {
      console.error("タグ削除エラー:", error);
      Alert.alert(t("common.error"), t("practice.mobile.tagDeleteFailed"));
    }
  };

  // ---- 保存（差分保存: save_team_practice_logs RPC）----

  /** メニュー × 人のログ id。既存ログはその id、新しいログは最初に一度だけ採番して以後同じ id を返す */
  const logIdFor = (menuId: string, userId: string): string => {
    const key = `${menuId}:${userId}`;
    const known = logIdByMenuUserRef.current.get(key);
    if (known) return known;
    const created = randomUUID();
    logIdByMenuUserRef.current.set(key, created);
    return created;
  };

  /** 画面の内容を、RPC に送る形のログにする (編集できる範囲だけ。空欄/time<=0 のタイムは入れない) */
  const buildCurrentPayloads = (menusToSave: PracticeMenu[]): TeamPracticeLogPayload[] => {
    const payloads: TeamPracticeLogPayload[] = [];
    for (const menu of menusToSave) {
      // 編集できる範囲 = 読み込み時の利用者 + いま候補に出ている利用者 (メニューに足した人)
      const isEditable = (userId: string) =>
        editableUserIdsRef.current.has(userId) || memberSelectCandidates.some((m) => m.user_id === userId);
      const targetMembers = members.filter(
        (m) => menu.targetUserIds.includes(m.user_id) && isEditable(m.user_id),
      );
      // サークル欄を触っていない既存ログは、読み込んだ値 (0 / null) のまま送る
      const circleUntouched = menu.loadedCircleKey === `${menu.circleMin}:${menu.circleSec}`;
      // サークルは分・秒を総秒数に換算（本人入力と統一）。0 秒は未設定として null。
      const typedCircleSeconds = (Number(menu.circleMin) || 0) * 60 + (Number(menu.circleSec) || 0);
      for (const member of targetMembers) {
        const id = logIdFor(menu.id, member.user_id);
        const originalCircles = originalCircleRef.current;
        const circle =
          circleUntouched && originalCircles.has(id)
            ? (originalCircles.get(id) ?? null)
            : typedCircleSeconds > 0
              ? typedCircleSeconds
              : null;
        const memberTimes = (menu.times[member.user_id] ?? []).filter((e) => e.time > 0);
        payloads.push({
          id,
          user_id: member.user_id,
          style: menu.style,
          swim_category: menu.swimCategory,
          rep_count: Number(menu.reps) || 1,
          set_count: Number(menu.sets) || 1,
          distance: Number(menu.distance) || 100,
          circle,
          note: menu.note || null,
          practice_times: memberTimes.map((e) => ({
            set_number: e.setNumber,
            rep_number: e.repNumber,
            time: e.time,
          })),
          tag_ids: menu.tags.map((tag) => tag.id),
        });
      }
    }
    return payloads;
  };

  /** 差分を RPC に送って保存する (変更が無ければ RPC は呼ばず、保存済みとして終える) */
  const persistDiff = async (diff: ReturnType<typeof computeTeamPracticeLogDiff>) => {
    setSaving(true);
    try {
      if (diff.upserts.length > 0 || diff.deletes.length > 0) {
        const { data: result, error: rpcError } = await supabase.rpc("save_team_practice_logs", {
          p_practice_id: practiceId,
          p_logs: diff.upserts as unknown as Json,
          p_delete_log_ids: diff.deletes.map((log) => log.id),
        });

        // DB の Free の件数上限 (enforce_free_practice_times_limit) に止められた場合は、上限の案内を出す。
        // RPC は失敗を例外で返す (全体がロールバックされる)。success: false の戻り値にも備える
        const failure =
          rpcError?.message ??
          (result && typeof result === "object" && !Array.isArray(result) && result.success === false
            ? String(result.error ?? "")
            : null);
        if (failure !== null) {
          // 生の Postgres エラーはユーザーには表示しない（情報露出対策）
          console.error("練習ログ保存エラー:", failure);
          Alert.alert(
            t("common.error"),
            failure.includes("PREMIUM_REQUIRED")
              ? t("forms.premium.practiceTimeLimit", { limit: FREE_PLAN_LIMITS.PRACTICE_TIMES_PER_LOG })
              : failure.includes("not an active member")
                ? // 開いている間にメンバーが変わった (保存時点で現役でない人が混ざっていた)
                  t("teamsAdmin.practiceLog.errorMembersChanged")
                : t("teamsAdmin.practiceLog.errorSave"),
          );
          return;
        }
      }

      // SwimHub Scanner の取り込み: 保存が成功したら、consume より先に端末へ印を残す。
      // consume が失敗しても、同じリンクを開き直したときに二重に取り込まないため (§1.6)
      if (scannerHandoffId && scannerAppliedRef.current && user) {
        await writeScannerHandoffMarker(user.id, scannerHandoffId, practiceId);
      }

      void invalidateCalendarAfterSave(queryClient, { practiceId });
      queryClient.invalidateQueries({ queryKey: practiceKeys.lists() });
      queryClient.invalidateQueries({ queryKey: teamKeys.practices(teamId) });

      setIsSaved(true);
    } catch (err) {
      console.error("チーム練習ログ作成エラー:", err);
      Alert.alert(
        t("common.error"),
        toUserFacingMessage(err, t("teamsAdmin.practiceLog.errorSave")),
      );
    } finally {
      setSaving(false);
    }
  };

  const handleSubmit = async () => {
    if (saving || isSaved) return;

    // フォーカス中のセルは blur より先に保存ボタンが押されることがあり、その場合は自由入力が
    // まだ解釈されていないので、ここで確定してから保存する
    let menusToSave = menus;
    const focused = focusedCellRef.current;
    const focusedEntry = focused && findTimeEntry(menus.find((m) => m.id === focused.menuId), focused);
    if (focused && focusedEntry) {
      const { cell } = confirmQuickTimeCell(
        focusedEntry,
        timeContextsRef.current.get(timeContextKey(focused)),
      );
      menusToSave = menus.map((m) =>
        m.id === focused.menuId ? withCellEntry(m, focused.userId, cell) : m,
      );
    }

    const current = buildCurrentPayloads(menusToSave);
    // 開いている間に除名された (members から消えた) 人のログは、削除にも書き換えにも回さず、範囲外として触らない
    // (送ると RPC が拒否して保存全体が失敗する)。「変更されないログ」の件数に数える
    const currentMemberIds = new Set(members.map((m) => m.user_id));
    const loadedInScope = loadedPayloadsRef.current.filter((log) => currentMemberIds.has(log.user_id));
    const droppedCount = loadedPayloadsRef.current.length - loadedInScope.length;
    setUnchangedLogCount(hiddenLogCountAtLoadRef.current + droppedCount);
    if (current.length === 0 && loadedInScope.length === 0) {
      Alert.alert(t("common.error"), t("teamsAdmin.practiceLog.errorAtLeastOne"));
      return;
    }

    const diff = computeTeamPracticeLogDiff(loadedInScope, current);

    // 対象から外した人のログは、名前を挙げて確認してから削除する (保存時の1回にまとめる)
    if (diff.deletes.length > 0) {
      const names = Array.from(new Set(diff.deletes.map((log) => getMemberName(log.user_id))));
      Alert.alert(
        t("teamsAdmin.practiceLog.deleteConfirm.title"),
        t("teamsAdmin.practiceLog.deleteConfirm.message", {
          names: names.map((name) => `・${name}`).join("\n"),
        }),
        [
          { text: t("common.cancel"), style: "cancel" },
          {
            text: t("teamsAdmin.practiceLog.deleteConfirm.confirmLabel"),
            style: "destructive",
            onPress: () => {
              void persistDiff(diff);
            },
          },
        ],
      );
      return;
    }

    await persistDiff(diff);
  };

  // ---- 描画 ----
  if (loading || membersLoading) {
    return (
      <View style={styles.container}>
        <LoadingSpinner fullScreen message={t("practice.mobile.loadingLogs")} />
      </View>
    );
  }

  if (loadError) {
    return (
      <View style={styles.container}>
        <ErrorView message={loadError} fullScreen onRetry={() => navigation.goBack()} />
      </View>
    );
  }

  // 権限ゲート。RPC は DB 側で admin/所有権認可ガードを持つ（20260618000000）が、UX（早期エラー表示）+ 多層防御として非 admin はここでエラー表示して戻す。
  if (!isCurrentUserAdmin) {
    return (
      <View style={styles.container}>
        <View style={styles.permissionContainer}>
          <Feather name="lock" size={40} color="#DC2626" />
          <Text style={styles.permissionText}>{t("teams.mobile.bulkRegisterAdminRequired")}</Text>
          <Pressable style={styles.permissionButton} onPress={() => navigation.goBack()}>
            <Text style={styles.permissionButtonText}>{t("teamsAdmin.practiceLog.backButton")}</Text>
          </Pressable>
        </View>
      </View>
    );
  }

  const memberModalMenu = menus.find((m) => m.id === memberModalMenuId) ?? null;
  const tagModalMenu = menus.find((m) => m.id === tagModalMenuId) ?? null;

  return (
    <FormKeyboardAvoidingView style={styles.container}>
      {/* SwimHub Scanner の取り込み中だけ。モーダルを閉じても解析結果を開き直せる (読み取りの入口は閉じたまま) */}
      {scannerResult && (
        <View style={styles.scannerBanner} testID="scanner-handoff-banner">
          <Text style={styles.scannerBannerText}>{t("scannerHandoff.importedBanner")}</Text>
          <Pressable
            onPress={() => setShowScanModal(true)}
            disabled={saving}
            accessibilityRole="button"
            hitSlop={8}
          >
            <Text style={styles.scannerBannerAction}>{t("scannerHandoff.openResult")}</Text>
          </Pressable>
        </View>
      )}
      <ScrollView
        style={styles.scrollView}
        contentContainerStyle={styles.scrollContent}
        keyboardShouldPersistTaps="handled"
      >
        {/* 練習情報 */}
        <View style={styles.practiceHeader}>
          <Text style={styles.practiceTitle}>
            {isEditMode
              ? t("teamsAdmin.practiceLog.titleEdit")
              : t("teamsAdmin.practiceLog.titleAdd")}
          </Text>
          <Text style={styles.practiceSubtitle}>{t("teamsAdmin.practiceLog.subtitle")}</Text>
          {practice?.place ? (
            <View style={styles.placeRow}>
              <Feather name="map-pin" size={14} color="#6B7280" />
              <Text style={styles.placeText}>{practice.place}</Text>
            </View>
          ) : null}
          {unchangedLogCount > 0 ? (
            <Text style={styles.unchangedLogsNote} testID="team-practice-log-unchanged-note">
              {t("teamsAdmin.practiceLog.unchangedLogsNote", { count: unchangedLogCount })}
            </Text>
          ) : null}
          <TimeInputHelp body={t("practice.form.timeInputHelpBody")} style={{ marginTop: 8 }} />
          {SHOW_TIMESHEET_SCAN_ENTRY && (
            <Pressable
              style={[styles.scanButton, saving && styles.scanButtonDisabled]}
              onPress={() => setShowScanModal(true)}
              disabled={saving}
              accessibilityRole="button"
              testID="team-practice-log-ocr-scan-button"
            >
              <Feather name="camera" size={16} color="#FFFFFF" />
              <Text style={styles.scanButtonText}>{t("teamsAdmin.practiceLog.ocrButton")}</Text>
            </Pressable>
          )}
        </View>

        {(() => {
          const menu = menus[activeMenuIndex];
          if (!menu) return null;
          const setCount = Number(menu.sets) || 0;
          const repCount = Number(menu.reps) || 0;
          return (
            <ItemTabs
              count={menus.length}
              activeIndex={activeMenuIndex}
              onSelect={setActiveMenuIndex}
              onAdd={addMenu}
              addLabel={t("forms.practiceLog.addMenu")}
              onRemove={(i) => {
                const target = menus[i];
                if (target) removeMenu(target.id);
              }}
              shouldConfirmRemove={(i) => {
                const target = menus[i];
                return !!target && shouldConfirmMenuRemove(target);
              }}
              label={(i) => t("practice.details.menuNumber", { n: i + 1 })}
              accent="green"
              disabled={saving}
              testID="practicelog-item-tabs"
            >
              <View key={menu.id}>
                {/* タグ + テンプレートから作成 (個人側 PracticeTabFormScreen と同じ配置) */}
                <View style={styles.field}>
                  <View style={styles.tagRowHeader}>
                    <Text style={styles.label}>{t("teamsAdmin.practiceLog.tagLabel")}</Text>
                    <Pressable
                      style={styles.templateButton}
                      onPress={() => {
                        setTemplateModalMenuId(menu.id);
                        setShowTemplateSelectModal(true);
                      }}
                      disabled={saving}
                      accessibilityRole="button"
                    >
                      <Feather name="clipboard" size={14} color="#374151" />
                      <Text style={styles.templateButtonText}>
                        {t("forms.practiceLog.templateFromLong")}
                      </Text>
                    </Pressable>
                  </View>
                  <TagChips
                    tags={menu.tags}
                    onPress={() => {
                      setTagModalMenuId(menu.id);
                      setShowTagSelectModal(true);
                    }}
                    onRemove={(tagId) =>
                      updateMenu(
                        menu.id,
                        "tags",
                        menu.tags.filter((tg) => tg.id !== tagId),
                      )
                    }
                    disabled={saving}
                  />
                </View>

                {/* 種目 (泳法チップ + カテゴリチップ。個人側と共通の StyleCategoryChips) */}
                <View style={styles.field}>
                  <StyleCategoryChips
                    style={menu.style}
                    swimCategory={menu.swimCategory}
                    onChangeStyle={(v) => updateMenu(menu.id, "style", v)}
                    onChangeCategory={(v) => updateMenu(menu.id, "swimCategory", v)}
                    disabled={saving}
                  />
                </View>

                {/* 距離 (プリセットチップ + その他で直接入力。個人側と同一部品) */}
                <View style={styles.field}>
                  <Text style={styles.label}>
                    {t("practice.form.distanceLabel")} <Text style={styles.required}>*</Text>
                  </Text>
                  <DistanceChips
                    value={menu.distance}
                    onChange={(v) => updateMenu(menu.id, "distance", v)}
                    disabled={saving}
                    testID="practice-distance"
                  />
                </View>

                {/* 本数・セット数 (ステッパー。個人側と同一 min/step/placeholder) */}
                <View style={styles.row}>
                  <View style={styles.fieldHalf}>
                    <Text style={styles.label}>
                      {t("practice.form.repsLabel")} <Text style={styles.required}>*</Text>
                    </Text>
                    <NumberStepper
                      value={menu.reps}
                      onChange={(v) => updateMenu(menu.id, "reps", v)}
                      min={1}
                      step={1}
                      placeholder="4"
                      disabled={saving}
                      accessibilityLabel={t("practice.form.repsLabel")}
                      testID="practice-rep-count"
                    />
                  </View>
                  <View style={styles.fieldHalf}>
                    <Text style={styles.label}>
                      {t("practice.form.setsLabel")} <Text style={styles.required}>*</Text>
                    </Text>
                    <NumberStepper
                      value={menu.sets}
                      onChange={(v) => updateMenu(menu.id, "sets", v)}
                      min={1}
                      step={1}
                      placeholder="1"
                      disabled={saving}
                      accessibilityLabel={t("practice.form.setsLabel")}
                      testID="practice-set-count"
                    />
                  </View>
                </View>

                {/* サークル (分: step1 / 秒: step10, max59。個人側と同一) */}
                <View style={styles.row}>
                  <View style={styles.fieldHalf}>
                    <Text style={styles.label}>{t("practice.form.circleMinLabel")}</Text>
                    <NumberStepper
                      value={menu.circleMin}
                      onChange={(v) => updateMenu(menu.id, "circleMin", v)}
                      min={0}
                      step={1}
                      placeholder="--"
                      disabled={saving}
                      accessibilityLabel={t("practice.form.circleMinLabel")}
                      testID="practice-circle-min"
                    />
                  </View>
                  <View style={styles.fieldHalf}>
                    <Text style={styles.label}>{t("practice.form.circleSecLabel")}</Text>
                    <NumberStepper
                      value={menu.circleSec}
                      onChange={(v) => updateMenu(menu.id, "circleSec", v)}
                      min={0}
                      max={59}
                      step={10}
                      placeholder="--"
                      disabled={saving}
                      accessibilityLabel={t("practice.form.circleSecLabel")}
                      testID="practice-circle-sec"
                    />
                  </View>
                </View>

                {/* 対象メンバー (現状維持: タイム入力・対象ユーザー選択UIは Out of Scope) */}
                <View style={styles.field}>
                  <Text style={styles.label}>
                    {t("teamsAdmin.practiceLog.participantsSection")}
                  </Text>
                  <Pressable
                    style={styles.selectMemberButton}
                    onPress={() => setMemberModalMenuId(menu.id)}
                  >
                    <Feather name="users" size={16} color="#2563EB" />
                    <Text style={styles.selectMemberText}>
                      {t("teamsAdmin.practiceLog.selectUsersButton")}
                    </Text>
                  </Pressable>
                  <Text style={styles.countLabel}>
                    {t("teamsAdmin.practiceLog.selectedCount", {
                      count: menu.targetUserIds.length,
                    })}
                  </Text>
                </View>

                {/* メモ */}
                <View style={styles.field}>
                  <Text style={styles.label}>{t("teamsAdmin.practiceLog.memoLabel")}</Text>
                  <TextInput
                    style={[styles.input, styles.textArea]}
                    value={menu.note}
                    onChangeText={(text) => updateMenu(menu.id, "note", text)}
                    placeholder={t("teamsAdmin.practiceLog.memoPlaceholder")}
                    placeholderTextColor="#9CA3AF"
                    multiline
                    numberOfLines={3}
                    textAlignVertical="top"
                    editable={!saving}
                  />
                </View>

                {/* メンバー × タイム入力 (Out of Scope: グリッド自体は無改修) */}
                {menu.targetUserIds.length === 0 ? (
                  <View style={styles.emptyMembersBox}>
                    <Text style={styles.emptyMembersText}>
                      {t("teams.mobile.bulkPracticeEmpty", {
                        defaultValue: t("teamsAdmin.practiceLog.selectUsersButton"),
                      })}
                    </Text>
                  </View>
                ) : (
                  <View style={styles.membersSection}>
                    <Text style={styles.subHeader}>
                      {t("teamsAdmin.practiceLog.timeInputSummary", {
                        sets: setCount,
                        reps: repCount,
                        total: setCount * repCount,
                      })}
                    </Text>
                    {menu.targetUserIds.map((userId) => (
                      <View key={userId} style={styles.memberCard}>
                        <Text style={styles.memberName}>{getMemberName(userId)}</Text>

                        {/* タイムグリッド（セット×本数）。1:23.45 形式 */}
                        {setCount > 0 && repCount > 0 ? (
                          <View style={styles.timeGrid}>
                            {Array.from({ length: setCount }, (_, si) => {
                              const setNumber = si + 1;
                              return (
                                <View key={setNumber} style={styles.setBlock}>
                                  <Text style={styles.setLabel}>
                                    {t("practice.modal.setLabel", { n: setNumber })}
                                  </Text>
                                  <View style={styles.repRow}>
                                    {Array.from({ length: repCount }, (_, ri) => {
                                      const repNumber = ri + 1;
                                      const cellKey = timeCellKey(userId, setNumber, repNumber);
                                      const cell = { menuId: menu.id, userId, setNumber, repNumber };
                                      const isLastCell =
                                        cellKey === activeCellKeys[activeCellKeys.length - 1];
                                      return (
                                        <View key={repNumber} style={styles.repCell}>
                                          <Text style={styles.repCellLabel}>
                                            {t("practice.modal.repLabel", { n: repNumber })}
                                          </Text>
                                          <TextInput
                                            ref={(ref) => {
                                              if (ref) timeInputRefs.current.set(cellKey, ref);
                                              else timeInputRefs.current.delete(cellKey);
                                            }}
                                            style={styles.repInput}
                                            value={findTimeEntry(menu, cell)?.displayValue ?? ""}
                                            onChangeText={(text) => handleTimeChangeText(cell, text)}
                                            onKeyPress={(e) => handleTimeKeyPress(cell, e.nativeEvent.key)}
                                            onSelectionChange={(e) => {
                                              const { start, end } = e.nativeEvent.selection;
                                              selectedFromStartRef.current = start === 0 && end > 0;
                                            }}
                                            onFocus={() => handleTimeFocus(cell)}
                                            onBlur={() => handleTimeBlur(cell)}
                                            onSubmitEditing={() => focusNextTimeCell(cellKey)}
                                            returnKeyType={isLastCell ? "done" : "next"}
                                            blurOnSubmit={false}
                                            inputAccessoryViewID={
                                              Platform.OS === "ios"
                                                ? `${TIME_INPUT_ACCESSORY_ID}-${cellKey}`
                                                : undefined
                                            }
                                            placeholder={t(
                                              "teams.record.timePlaceholder",
                                            )}
                                            placeholderTextColor="#9CA3AF"
                                            keyboardType="decimal-pad"
                                          />
                                        </View>
                                      );
                                    })}
                                  </View>
                                </View>
                              );
                            })}
                          </View>
                        ) : (
                          <Text style={styles.hintText}>
                            {t("teamsAdmin.practiceLog.timeInputOptional")}
                          </Text>
                        )}
                      </View>
                    ))}
                  </View>
                )}
              </View>
            </ItemTabs>
          );
        })()}
      </ScrollView>

      {/* フッター */}
      <SafeAreaView edges={["bottom"]} style={styles.footer}>
        <Pressable
          style={styles.cancelFooterBtn}
          onPress={() => navigation.goBack()}
          disabled={saving}
        >
          <Text style={styles.cancelFooterText}>
            {t("teamsAdmin.practiceLog.cancelButton")}
          </Text>
        </Pressable>
        <Pressable
          style={[styles.saveButton, saving && styles.disabledBtn]}
          onPress={handleSubmit}
          disabled={saving}
        >
          {saving ? (
            <ActivityIndicator size="small" color="#FFFFFF" />
          ) : (
            <Text style={styles.saveButtonText}>{t("teamsAdmin.practiceLog.saveButton")}</Text>
          )}
        </Pressable>
      </SafeAreaView>

      {/* メンバー選択モーダル（共通基盤を再利用） */}
      <MemberSelectModal
        visible={!!memberModalMenuId}
        teamId={teamId}
        supabase={supabase}
        members={memberSelectCandidates}
        selectedUserIds={memberModalMenu?.targetUserIds ?? []}
        onConfirm={(ids) => memberModalMenuId && confirmMemberSelection(memberModalMenuId, ids)}
        onCancel={() => setMemberModalMenuId(null)}
        title={t("teamsAdmin.practiceLog.userSelectModalTitle")}
      />

      {/* タグ選択モーダル（共通基盤を再利用） */}
      <TagSelectModal
        visible={showTagSelectModal}
        onClose={() => setShowTagSelectModal(false)}
        onClosed={handleTagSelectModalClosed}
        selectedTags={tagModalMenu?.tags ?? []}
        availableTags={availableTags}
        onTagsChange={(tags) => tagModalMenuId && updateMenu(tagModalMenuId, "tags", tags)}
        onCreateTag={openTagCreateModal}
        onEditTag={openTagEditModal}
        onDeleteTag={(tag) => handleDeleteTag(tag.id)}
      />

      {/* タグ管理モーダル（作成・編集） */}
      <TagManageModal
        visible={showTagManageModal}
        onClose={closeTagManageModal}
        onClosed={handleTagManageModalClosed}
        tag={editingTag}
        onSave={handleSaveTag}
        onDelete={handleDeleteTag}
      />

      {/* 写真からタイム表を読み取る (web OcrScanModal と同じ scan-timesheet を使う) */}
      <TimesheetScanModal
        visible={showScanModal}
        onClose={() => setShowScanModal(false)}
        members={memberSelectCandidates}
        onApply={(drafts) => handleScanApply(drafts, scannerResult ? t("common.notice") : undefined)}
        initialResult={scannerResult}
      />

      {/* テンプレート選択モーダル (個人側 PracticeTabFormScreen と共通コンポーネント) */}
      <PracticeLogTemplateSelectModal
        visible={showTemplateSelectModal}
        onClose={() => setShowTemplateSelectModal(false)}
        onSelect={handleTemplateSelect}
        onManage={() => {
          setShowTemplateSelectModal(false);
          navigation.navigate("PracticeLogTemplates");
        }}
      />

      {/*
        キーボード上の「次へ」/「完了」バー (iOS のみ。decimal-pad は改行キーが無いため専用ボタンで代替する)。
        InputAccessoryView は同一 nativeID を複数の TextInput で共有すると最初にフォーカスした
        入力欄以外で表示されなくなる既知のバグがあるため、セルごとに一意な nativeID で用意する
        (PracticeTimeFormScreen と同じ方式)。
      */}
      {Platform.OS === "ios" &&
        activeCellKeys.map((cellKey, index) => {
          const isLast = index === activeCellKeys.length - 1;
          return (
            <InputAccessoryView key={cellKey} nativeID={`${TIME_INPUT_ACCESSORY_ID}-${cellKey}`}>
              <View style={styles.accessoryBar}>
                <Pressable
                  onPress={() => (isLast ? Keyboard.dismiss() : focusNextTimeCell(cellKey))}
                  style={styles.accessoryNextButton}
                  accessibilityRole="button"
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
  container: { flex: 1, backgroundColor: "#F9FAFB" },
  scrollView: { flex: 1 },
  scrollContent: { padding: 16, paddingBottom: 32 },
  practiceHeader: {
    backgroundColor: "#FFFFFF",
    borderRadius: 8,
    padding: 16,
    marginBottom: 16,
  },
  practiceTitle: { fontSize: 18, fontWeight: "700", color: "#111827" },
  practiceSubtitle: { fontSize: 13, color: "#6B7280", marginTop: 4 },
  scannerBanner: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 12,
    paddingHorizontal: 16,
    paddingVertical: 8,
    backgroundColor: "#EEF2FF",
    borderBottomWidth: 1,
    borderBottomColor: "#C7D2FE",
  },
  scannerBannerText: { flex: 1, fontSize: 13, color: "#3730A3" },
  scannerBannerAction: { fontSize: 13, fontWeight: "700", color: "#4F46E5" },
  placeRow: { flexDirection: "row", alignItems: "center", gap: 4, marginTop: 8 },
  placeText: { fontSize: 13, color: "#6B7280" },
  scanButton: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 6,
    marginTop: 10,
    paddingVertical: 10,
    borderRadius: 10,
    backgroundColor: "#4F46E5",
  },
  scanButtonDisabled: { opacity: 0.5 },
  scanButtonText: { fontSize: 14, fontWeight: "700", color: "#FFFFFF" },
  field: { marginBottom: 14 },
  fieldHalf: { flex: 1 },
  row: { flexDirection: "row", gap: 12, marginBottom: 14 },
  label: { fontSize: 14, fontWeight: "600", color: "#374151", marginBottom: 6 },
  required: { color: "#EF4444" },
  hintText: { fontSize: 13, color: "#9CA3AF" },
  unchangedLogsNote: { fontSize: 12, color: "#6B7280", marginTop: 8, lineHeight: 18 },
  input: {
    borderWidth: 1,
    borderColor: "#D1D5DB",
    borderRadius: 8,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 15,
    color: "#111827",
    backgroundColor: "#FFFFFF",
  },
  textArea: { minHeight: 80, paddingTop: 10 },
  // タグ行 (テンプレートボタン付き。個人側 PracticeTabFormScreen と同一デザイン)
  tagRowHeader: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
  },
  templateButton: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: "#D1D5DB",
    backgroundColor: "#FFFFFF",
  },
  templateButtonText: {
    fontSize: 12,
    color: "#374151",
    fontWeight: "500",
  },
  selectMemberButton: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    borderWidth: 1,
    borderColor: "#2563EB",
    borderRadius: 8,
    paddingHorizontal: 12,
    paddingVertical: 10,
    alignSelf: "flex-start",
  },
  selectMemberText: { fontSize: 14, fontWeight: "600", color: "#2563EB" },
  countLabel: { fontSize: 13, color: "#6B7280", marginTop: 6 },
  emptyMembersBox: {
    borderWidth: 1,
    borderColor: "#E5E7EB",
    borderStyle: "dashed",
    borderRadius: 8,
    padding: 16,
    alignItems: "center",
  },
  emptyMembersText: { fontSize: 13, color: "#9CA3AF", textAlign: "center" },
  membersSection: { borderTopWidth: 1, borderTopColor: "#E5E7EB", paddingTop: 12 },
  subHeader: { fontSize: 13, fontWeight: "600", color: "#374151", marginBottom: 10 },
  memberCard: {
    backgroundColor: "#F9FAFB",
    borderRadius: 8,
    padding: 12,
    marginBottom: 10,
  },
  memberName: { fontSize: 15, fontWeight: "600", color: "#111827", marginBottom: 10 },
  timeGrid: { gap: 10 },
  setBlock: { gap: 6 },
  setLabel: { fontSize: 13, fontWeight: "600", color: "#1D4ED8" },
  repRow: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  repCell: { width: 90 },
  repCellLabel: { fontSize: 10, color: "#6B7280", marginBottom: 2 },
  repInput: {
    borderWidth: 1,
    borderColor: "#D1D5DB",
    borderRadius: 6,
    paddingHorizontal: 8,
    paddingVertical: 8,
    fontSize: 14,
    color: "#111827",
    backgroundColor: "#FFFFFF",
    textAlign: "center",
  },
  footer: {
    flexDirection: "row",
    gap: 12,
    padding: 16,
    borderTopWidth: 1,
    borderTopColor: "#E5E7EB",
    backgroundColor: "#FFFFFF",
  },
  cancelFooterBtn: {
    flex: 1,
    paddingVertical: 14,
    borderRadius: 8,
    backgroundColor: "#F3F4F6",
    alignItems: "center",
    justifyContent: "center",
  },
  cancelFooterText: { fontSize: 15, fontWeight: "600", color: "#374151" },
  saveButton: {
    flex: 2,
    paddingVertical: 14,
    borderRadius: 8,
    backgroundColor: "#2563EB",
    alignItems: "center",
    justifyContent: "center",
  },
  saveButtonText: { fontSize: 15, fontWeight: "600", color: "#FFFFFF" },
  disabledBtn: { opacity: 0.5 },
  permissionContainer: {
    flex: 1,
    justifyContent: "center",
    alignItems: "center",
    padding: 40,
    gap: 16,
  },
  permissionText: { fontSize: 15, color: "#6B7280", textAlign: "center" },
  permissionButton: {
    backgroundColor: "#2563EB",
    paddingHorizontal: 20,
    paddingVertical: 12,
    borderRadius: 8,
  },
  permissionButtonText: { fontSize: 14, fontWeight: "600", color: "#FFFFFF" },
});
