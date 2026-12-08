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
import { checkIsPremium } from "@swim-hub/shared/utils/premium";
import { FREE_PLAN_LIMITS } from "@swim-hub/shared/constants/premium";
import { formatTime } from "@/utils/formatters";
import { parseTime } from "@apps/shared/utils/time";
import { LoadingSpinner } from "@/components/layout/LoadingSpinner";
import { ErrorView } from "@/components/layout/ErrorView";
import { PremiumBadge } from "@/components/shared/PremiumBadge";
import { VideoUploader, TagChips, TagSelectModal, TagManageModal } from "@/components/shared";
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
import { uploadVideoForTeamMember, MissingThumbnailError } from "@/utils/videoUpload";
import { useQuickTimeInput } from "@/hooks/useQuickTimeInput";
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

/** RN には crypto.randomUUID がないため簡易 ID 生成（クライアント内のみで使用） */
let idCounter = 0;
function genId(): string {
  idCounter += 1;
  return `m-${Date.now().toString(36)}-${idCounter}-${Math.floor(Math.random() * 1e6).toString(36)}`;
}

/** メンバー1名分のタイムエントリ（メニュー内） */
interface MemberTimeEntry {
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
  /** 対象ユーザー（user_id）リスト */
  targetUserIds: string[];
  /** user_id → タイムエントリ配列 */
  times: Record<string, MemberTimeEntry[]>;
  /** user_id → 保留動画アセット */
  videoAssets: Record<string, { uri: string; mimeType?: string } | null>;
}

/** RPC へ渡す各ログ（user_id 代理指定） */
interface ReplaceLogData {
  user_id: string;
  style: string;
  swim_category: SwimCategory;
  rep_count: number;
  set_count: number;
  distance: number;
  circle: number | null;
  note: string;
  practice_times: Array<{ set_number: number; rep_number: number; time: number }>;
  tag_ids: string[];
}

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

/**
 * チーム練習記録の一括代理入力画面（管理者専用 / Web 完全パリティ）
 * - メニュー（セット）ごとに対象メンバーを複数選択し、メンバー×メニューでタイム入力
 * - replace_practice_logs RPC で全削除→再挿入（各ログに user_id を代理指定）
 * - 編集モード（既存ログをグループ化してロード → replace セマンティクス）
 * - 代理動画添付（team-assign 経由、Premium ゲート）
 *
 * RPC 本体は DB 側で admin/所有権/メンバー認可ガードを持つ（20260618000000_secure_replace_practice_logs）。
 * 画面側の admin 再判定は UX（早期エラー表示）+ 多層防御として保持する。
 */
export const TeamPracticeLogBulkFormScreen: React.FC = () => {
  const route = useRoute<RouteProps>();
  const navigation = useNavigation<NavProps>();
  const { practiceId, teamId, scannerHandoffId } = route.params;
  const { supabase, subscription, user, getAccessToken } = useAuth();
  const { t } = useTranslation();
  const toast = useToast();
  const queryClient = useQueryClient();
  const isPremium = checkIsPremium(subscription);
  // メンバー1人・1メニューあたりのタイムの上限。上限は入力者 (管理者) のプランで決まり、
  // 代理入力でも Free なら PRACTICE_TIMES_PER_LOG まで (DB の enforce_free_practice_times_limit と同じ)
  const maxTimesPerMember = isPremium ? Infinity : FREE_PLAN_LIMITS.PRACTICE_TIMES_PER_LOG;
  const { parseInput, resetContext } = useQuickTimeInput();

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
  const memberSelectCandidates = useMemo(() => excludeNonSwimmers(members), [members]);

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
  // targetUserIds/times/videoAssets は一切変更しない)。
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
          // デフォルトの対象は出席者のみ。出席者が 0 人なら空 (ユーザー選択から追加する)
          targetUserIds: present,
          times: {},
          videoAssets: {},
        },
      ];
    }

    const menuGroups = new Map<string, PracticeMenu>();
    for (const log of logs) {
      const category: SwimCategory = log.swim_category || "Swim";
      // 古い小文字の値 ("fr") も泳法コードに揃える (PracticeTabFormScreen と同じ。#120)。
      // 揃えないと泳法チップのどれにも一致せず、同じメニューが別のグループに分かれる
      const style = toStyleCode(log.style) ?? log.style;
      const baseKey = `${style}-${category}-${log.distance}-${log.rep_count}-${log.set_count}`;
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
        menuGroups.set(key, {
          id: genId(),
          style,
          swimCategory: category,
          distance: log.distance,
          reps: log.rep_count,
          sets: log.set_count,
          circleMin: log.circle ? Math.floor(log.circle / 60) : 1,
          circleSec: log.circle ? log.circle % 60 : 30,
          note: log.note || "",
          tags,
          targetUserIds: [],
          times: {},
          videoAssets: {},
        });
      }
      const group = menuGroups.get(key)!;
      if (!group.targetUserIds.includes(log.user_id)) {
        group.targetUserIds.push(log.user_id);
      }
      if (log.practice_times && log.practice_times.length > 0) {
        const memberTimes: MemberTimeEntry[] = log.practice_times.map((pt) => ({
          setNumber: pt.set_number,
          repNumber: pt.rep_number,
          time: pt.time,
          displayValue: pt.time > 0 ? formatTime(pt.time) : "",
        }));
        group.times[log.user_id] = [...(group.times[log.user_id] ?? []), ...memberTimes];
      }
    }
    return Array.from(menuGroups.values());
  };

  // 練習情報・既存ログ・出席をロード
  useEffect(() => {
    if (initializedRef.current) return;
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
        const logs = (logsRes.data || []) as unknown as ExistingPracticeLog[];
        const attendance = (attendanceRes.data || []) as { user_id: string; status: string | null }[];
        const present = attendance
          .filter((a) => a.status === "present")
          .map((a) => a.user_id);

        setPractice(practiceData);
        setPresentUserIds(present);
        setIsEditMode(logs.length > 0);
        const builtMenus = buildMenusFromLogs(logs, present);
        setMenus(builtMenus);
        setLoadedMenusJson(JSON.stringify(builtMenus));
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
    // members の取得完了後に再実行させるため members.length も依存に含める (initializedRef で1回のみ)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [supabase, practiceId, teamId, members.length]);

  // ---- 未保存の変更の破棄確認 ----
  // キャンセル・スワイプ・ヘッダーの戻るで、全員分の代理入力タイムが確認なしに消えないようにする
  const hasUnsavedMenus = loadedMenusJson !== null && JSON.stringify(menus) !== loadedMenusJson;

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

  /** × で消す前に確認するか: 既存ログのメニュー、またはタイム・動画・メモ・タグがあるメニュー */
  const shouldConfirmMenuRemove = (menu: PracticeMenu): boolean =>
    loadedLogMenuIdsRef.current.has(menu.id) ||
    Object.values(menu.times).some((entries) =>
      entries.some((e) => e.time > 0 || e.displayValue.trim() !== ""),
    ) ||
    Object.values(menu.videoAssets).some((asset) => asset != null) ||
    menu.note.trim() !== "" ||
    menu.tags.length > 0;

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
          videoAssets: {},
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
        // 選択解除されたユーザーのタイム・動画も破棄する
        const nextTimes: Record<string, MemberTimeEntry[]> = {};
        const nextVideos: Record<string, { uri: string; mimeType?: string } | null> = {};
        for (const uid of selectedUserIds) {
          if (menu.times[uid]) nextTimes[uid] = menu.times[uid];
          if (menu.videoAssets[uid]) nextVideos[uid] = menu.videoAssets[uid];
        }
        return { ...menu, targetUserIds: selectedUserIds, times: nextTimes, videoAssets: nextVideos };
      }),
    );
    setMemberModalMenuId(null);
  };

  // ---- テンプレートから作成 ----
  // 個人側 handleTemplateSelect (setMenus([templateMenu]) で丸ごと置換) とは異なり、
  // bulk 画面は各メニューが targetUserIds/times/videoAssets を持つため、
  // 対象メニュー (templateModalMenuId) 1件のフィールドのみを上書きし、
  // targetUserIds/times/videoAssets (対象メニュー自身を含む) と他メニューは一切変更しない。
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
          limitTimes(m.times).map((time) => ({ ...time, displayValue: formatTime(time.time) })),
        ]),
      ),
      videoAssets: {},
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

  const setMemberTimeCell = (
    menuId: string,
    userId: string,
    setNumber: number,
    repNumber: number,
    rawValue: string,
    commit = false,
  ) => {
    // 入力中 (commit=false) は打った文字列をそのまま表示し、整形はフォーカスアウト時のみ行う。
    // 以前はキー入力ごとに整形結果で上書きしていたため、「32.0」→「32.00」のように
    // 文字数が戻り、Backspace で削除できなかった。
    // 入力中の time はコンテキスト非依存の parseTime で仮に同期しておき、
    // クイック入力 (「2.4」→ 直前の十の位を引き継いで 32.40) の解釈は確定時の parseInput で行う。
    // 確定せずに保存した場合は handleSubmit 側でフォーカス中のセルを確定し直す。
    // Free の入力者で、そのメンバーのこのメニューのタイムが上限に達しているときは、
    // 空のマスに新しく入れようとした時点で止めて知らせる (保存してから DB に止められるより前に)。
    // 既に入っているマスの書き換えは止めない
    if (rawValue.trim() && Number.isFinite(maxTimesPerMember)) {
      const menu = menus.find((m) => m.id === menuId);
      const entries = menu?.times[userId] ?? [];
      const isFilled = (e: MemberTimeEntry) => e.time > 0 || e.displayValue.trim() !== "";
      const current = entries.find((e) => e.setNumber === setNumber && e.repNumber === repNumber);
      const otherFilled = entries.filter(
        (e) => !(e.setNumber === setNumber && e.repNumber === repNumber) && isFilled(e),
      ).length;
      if (!(current && isFilled(current)) && otherFilled >= maxTimesPerMember) {
        Alert.alert(
          t("common.error"),
          `${getMemberName(userId)}: ${t("forms.premium.practiceTimeLimit", { limit: maxTimesPerMember })}`,
        );
        return;
      }
    }
    if (!rawValue.trim()) resetContext();
    const { time, displayValue } = commit
      ? parseInput(rawValue)
      : { time: parseTime(rawValue), displayValue: rawValue };
    const entry: MemberTimeEntry = {
      setNumber,
      repNumber,
      time,
      displayValue: displayValue || rawValue,
    };
    setMenus((prev) =>
      prev.map((menu) => (menu.id === menuId ? withCellEntry(menu, userId, entry) : menu)),
    );
  };

  // ---- タイム入力の「次へ」移動 ----
  // 表示中メニューのセルを「メンバー → セット → 本」の順に並べ、次のセルへフォーカスを移す。
  // decimal-pad (iOS) には改行キーが無いため、キーボード上部に「次へ」/「完了」バーを出す。
  const timeInputRefs = useRef<Map<string, TextInputInstance>>(new Map());
  // フォーカス中のセル。保存ボタンを押した時点で未確定 (blur 前) の入力を確定するために使う
  const focusedCellRef = useRef<{
    menuId: string;
    userId: string;
    setNumber: number;
    repNumber: number;
  } | null>(null);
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
      // 移動元のセルは blur 時の onEndEditing で確定される
      nextInput.focus();
    } else {
      Keyboard.dismiss();
    }
  };

  const getCellValue = (
    menu: PracticeMenu,
    userId: string,
    setNumber: number,
    repNumber: number,
  ): string => {
    const entry = (menu.times[userId] ?? []).find(
      (e) => e.setNumber === setNumber && e.repNumber === repNumber,
    );
    return entry?.displayValue ?? "";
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

  // ---- 保存（Web handleSubmit と同フロー：replace_practice_logs RPC）----
  const handleSubmit = async () => {
    if (saving || isSaved) return;
    setSaving(true);

    try {
      // フォーカス中のセルは blur (onEndEditing) より先に保存ボタンが押されることがあり、
      // その場合は入力中の仮の time のままなので、ここで確定し直してから保存する
      let menusToSave = menus;
      const focused = focusedCellRef.current;
      if (focused) {
        const focusedEntry = menus
          .find((m) => m.id === focused.menuId)
          ?.times[focused.userId]?.find(
            (e) => e.setNumber === focused.setNumber && e.repNumber === focused.repNumber,
          );
        if (focusedEntry && focusedEntry.displayValue.trim()) {
          const { time, displayValue } = parseInput(focusedEntry.displayValue);
          menusToSave = menus.map((m) =>
            m.id === focused.menuId
              ? withCellEntry(m, focused.userId, { ...focusedEntry, time, displayValue })
              : m,
          );
        }
      }

      // RPC へ渡すログデータを準備（空欄/time<=0 はスキップ）
      const logsData: ReplaceLogData[] = [];
      for (const menu of menusToSave) {
        const targetMembers = members.filter((m) => menu.targetUserIds.includes(m.user_id));
        for (const member of targetMembers) {
          const memberTimes = (menu.times[member.user_id] ?? []).filter((e) => e.time > 0);
          logsData.push({
            user_id: member.user_id,
            style: menu.style,
            swim_category: menu.swimCategory,
            rep_count: Number(menu.reps) || 1,
            set_count: Number(menu.sets) || 1,
            distance: Number(menu.distance) || 100,
            // サークルは分・秒を総秒数に換算（本人入力と統一）。0 秒は未設定として null。
            circle:
              (Number(menu.circleMin) || 0) * 60 + (Number(menu.circleSec) || 0) > 0
                ? (Number(menu.circleMin) || 0) * 60 + (Number(menu.circleSec) || 0)
                : null,
            note: menu.note || "",
            practice_times: memberTimes.map((e) => ({
              set_number: e.setNumber,
              rep_number: e.repNumber,
              time: e.time,
            })),
            tag_ids: menu.tags.map((tag) => tag.id),
          });
        }
      }

      if (logsData.length === 0) {
        Alert.alert(t("common.error"), t("teamsAdmin.practiceLog.errorAtLeastOne"));
        setSaving(false);
        return;
      }

      // replace_practice_logs: practice_id 配下の全ログを削除してから再挿入（各ログに user_id）
      const { data: result, error: rpcError } = await supabase.rpc("replace_practice_logs", {
        p_practice_id: practiceId,
        p_logs_data: logsData,
      });

      if (rpcError) {
        console.error("練習ログ保存エラー:", rpcError);
        Alert.alert(t("common.error"), t("teamsAdmin.practiceLog.errorSave"));
        setSaving(false);
        return;
      }

      // RPC 結果の正規化。success フラグ確認 + 成功時は挿入順の log_ids を取り出す。
      let logIds: string[] = [];
      if (result && typeof result === "object") {
        const r = result as { success?: boolean; error?: string; log_ids?: unknown };
        if ("success" in r && !r.success) {
          // r.error は RPC (replace_practice_logs) の戻り値で、想定外の例外時は
          // SQLERRM (生の Postgres エラー) がそのまま入りうるためユーザーには表示しない（情報露出対策）
          console.error("練習ログ保存エラー:", r.error);
          // DB の Free の件数上限 (enforce_free_practice_times_limit) に止められた場合は、上限の案内を出す
          const isLimitError = typeof r.error === "string" && r.error.includes("PREMIUM_REQUIRED");
          Alert.alert(
            t("common.error"),
            isLimitError
              ? t("forms.premium.practiceTimeLimit", { limit: FREE_PLAN_LIMITS.PRACTICE_TIMES_PER_LOG })
              : t("teamsAdmin.practiceLog.errorSave"),
          );
          setSaving(false);
          return;
        }
        if (Array.isArray(r.log_ids)) {
          logIds = r.log_ids.filter((v): v is string => typeof v === "string");
        }
      }

      // SwimHub Scanner の取り込み: 保存が成功したら、consume より先に端末へ印を残す。
      // consume が失敗しても、同じリンクを開き直したときに二重に取り込まないため (§1.6)
      if (scannerHandoffId && scannerAppliedRef.current && user) {
        await writeScannerHandoffMarker(user.id, scannerHandoffId, practiceId);
      }

      // 代理動画アップロード（Premium のみ）。失敗はログ保存を妨げない（部分失敗は集約）。
      const videoErrors: string[] = [];
      const hasPendingVideos = menus.some((menu) =>
        Object.values(menu.videoAssets).some((a) => a),
      );
      if (isPremium && hasPendingVideos) {
        const accessToken = await getAccessToken();
        if (!accessToken) {
          videoErrors.push(t("practice.mobile.videoUploadFailedSession"));
        } else {
          // RPC が返す log_ids は logsData と同じ挿入順。logsData 構築と完全同一の反復順
          // （for menu → for member of members.filter(targetUserIds)）で flatIndex を進め、
          // 各「メニュー×メンバー」に log_ids[flatIndex] を対応づける。動画添付要求の平坦化も
          // 同一順で行うことで、index ズレによる別人への誤添付を構造的に排除する（W-1）。
          let flatIndex = 0;
          for (const menu of menus) {
            const targetMembers = members.filter((m) =>
              menu.targetUserIds.includes(m.user_id),
            );
            for (const member of targetMembers) {
              const logId = logIds[flatIndex];
              flatIndex += 1;

              const asset = menu.videoAssets[member.user_id];
              // この「メニュー×メンバー」に保留動画が無ければ添付対象外（flatIndex は進める）。
              if (!asset) continue;

              // 理論上は起きない（フォーム順=insert順=log_ids順）が、log_ids 長不足で
              // この行の logId が無い場合はスキップして集約（握りつぶさない）。
              if (!logId) {
                videoErrors.push(
                  t("teamsAdmin.practiceLog.errorVideoLogResolveFailed", {
                    name: getMemberName(member.user_id),
                  }),
                );
                continue;
              }

              try {
                await uploadVideoForTeamMember({
                  type: "practice-log",
                  id: logId,
                  targetUserId: member.user_id,
                  teamId,
                  videoUri: asset.uri,
                  mimeType: asset.mimeType,
                  accessToken,
                });
              } catch (videoErr) {
                console.error("代理動画アップロードエラー:", videoErr);
                // サムネ未生成は team-assign が必須のため添付不可。専用メッセージで通知。
                const key =
                  videoErr instanceof MissingThumbnailError
                    ? "teamsAdmin.practiceLog.errorVideoNoThumbnail"
                    : "teamsAdmin.practiceLog.errorVideoGenericFailed";
                videoErrors.push(t(key, { name: getMemberName(member.user_id) }));
              }
            }
          }
        }
      }

      void invalidateCalendarAfterSave(queryClient, { practiceId });
      queryClient.invalidateQueries({ queryKey: practiceKeys.lists() });
      queryClient.invalidateQueries({ queryKey: teamKeys.practices(teamId) });

      // ログ保存は成功済み。動画の部分失敗のみの場合は「保存成功 + 一部動画失敗」を通知して戻る。
      // （保存自体は完了しているため留まらない。留まると編集モードで二重挿入リスクがある。）
      if (videoErrors.length > 0) {
        Alert.alert(
          t("common.notice"),
          t("teamsAdmin.practiceLog.videoPartialFailureSaved", {
            errors: videoErrors.join("\n"),
          }),
          [{ text: "OK", onPress: () => setIsSaved(true) }],
        );
        setSaving(false);
        return;
      }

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
          <TimeInputHelp showCarryOver style={{ marginTop: 8 }} />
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
                      placeholder="1"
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
                      placeholder="30"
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
                                            value={getCellValue(menu, userId, setNumber, repNumber)}
                                            onChangeText={(text) =>
                                              setMemberTimeCell(
                                                menu.id,
                                                userId,
                                                setNumber,
                                                repNumber,
                                                text,
                                              )
                                            }
                                            onFocus={() => {
                                              focusedCellRef.current = {
                                                menuId: menu.id,
                                                userId,
                                                setNumber,
                                                repNumber,
                                              };
                                            }}
                                            onEndEditing={(e) => {
                                              if (
                                                focusedCellRef.current?.menuId === menu.id &&
                                                focusedCellRef.current.userId === userId &&
                                                focusedCellRef.current.setNumber === setNumber &&
                                                focusedCellRef.current.repNumber === repNumber
                                              ) {
                                                focusedCellRef.current = null;
                                              }
                                              setMemberTimeCell(
                                                menu.id,
                                                userId,
                                                setNumber,
                                                repNumber,
                                                e.nativeEvent.text,
                                                true,
                                              );
                                            }}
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

                        {/* 代理動画（Premium ゲート） */}
                        <View style={styles.videoField}>
                          <Text style={styles.smallLabel}>
                            {t("teamsAdmin.practiceLog.videoLabel")}
                          </Text>
                          {isPremium ? (
                            <VideoUploader
                              type="practice-log"
                              isPremium={isPremium}
                              existingVideoPath={null}
                              existingThumbnailPath={null}
                              onPendingVideoAsset={(asset) =>
                                setMenus((prev) =>
                                  prev.map((mm) =>
                                    mm.id === menu.id
                                      ? {
                                          ...mm,
                                          videoAssets: { ...mm.videoAssets, [userId]: asset },
                                        }
                                      : mm,
                                  ),
                                )
                              }
                            />
                          ) : (
                            <PremiumBadge feature="video_upload" compact />
                          )}
                        </View>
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
  smallLabel: { fontSize: 12, fontWeight: "600", color: "#6B7280", marginBottom: 4 },
  hintText: { fontSize: 13, color: "#9CA3AF" },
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
  videoField: { marginTop: 12 },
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
