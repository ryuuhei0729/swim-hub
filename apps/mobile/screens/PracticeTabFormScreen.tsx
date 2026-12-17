import React, { useState, useEffect, useRef, useCallback, useMemo } from "react";
import {
  View,
  Text,
  TextInput,
  Pressable,
  ScrollView,
  StyleSheet,
  Alert,
  Platform,
  ActivityIndicator,
  Modal,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { FormKeyboardAvoidingView } from "@/components/forms/FormKeyboardAvoidingView";
import { useRoute, useNavigation, usePreventRemove, RouteProp } from "@react-navigation/native";
import type { NativeStackNavigationProp } from "@react-navigation/native-stack";
import { useQueryClient } from "@tanstack/react-query";
import { invalidateCalendarAfterSave } from "@/hooks/dayDetailQueries";
import { Feather } from "@expo/vector-icons";
import { useTranslation } from "react-i18next";
import { useToast } from "@/providers/ToastProvider";
import { format } from "date-fns";
import { useAuth } from "@/contexts/AuthProvider";
import {
  useCreatePracticeMutation,
  useUpdatePracticeMutation,
  useCreatePracticeLogMutation,
  useUpdatePracticeLogMutation,
  usePracticeTagsQuery,
  useCreatePracticeTagMutation,
  useUpdatePracticeTagMutation,
  useDeletePracticeTagMutation,
} from "@apps/shared/hooks/queries/practices";
import { useUserQuery } from "@apps/shared/hooks/queries/user";
import { useTeamMembersQuery } from "@apps/shared/hooks/queries/teams";
import { practiceKeys, teamKeys } from "@apps/shared/hooks/queries/keys";
import { PracticeAPI } from "@apps/shared/api/practices";
import { GoalAPI } from "@apps/shared/api/goals";
import { goalKeys } from "@apps/shared/hooks/queries/goals";
import { runMilestoneJudgment } from "@apps/shared/utils/milestoneJudgment";
import { toUserFacingMessage } from "@apps/shared/utils/userFacingError";
import { createOrUpdateById } from "@apps/shared/utils/idempotentWrite";
import { toStyleCode } from "@apps/shared/utils/swimStyles";
import { useIOSCalendarSync } from "@/hooks/useIOSCalendarSync";
import { useTagModalTransition } from "@/hooks/useTagModalTransition";
import { LoadingSpinner } from "@/components/layout/LoadingSpinner";
import { ErrorView } from "@/components/layout/ErrorView";
import { ImageUploader, ImageFile, ExistingImage } from "@/components/shared/ImageUploader";
import { PremiumBadge } from "@/components/shared/PremiumBadge";
import { DatePickerField } from "@/components/ui/DatePickerField";
import { NumberStepper } from "@/components/ui/NumberStepper";
import { TagChips, TagSelectModal, TagManageModal, VideoUploader } from "@/components/shared";
import { FormTabBar, FormTab } from "@/components/forms/FormTabBar";
import { ItemTabs } from "@/components/forms/ItemTabs";
import { DistanceChips } from "@/components/practices/DistanceChips";
import { StyleCategoryChips } from "@/components/practices/StyleCategoryChips";
import { PracticeLogTemplateSelectModal } from "@/components/practices/PracticeLogTemplateSelectModal";
import {
  useCreatePracticeLogTemplateMutation,
  usePracticeLogTemplatesQuery,
} from "@apps/shared/hooks/queries/practiceLogTemplates";
import {
  uploadImagesViaApi,
  deleteImagesViaApi,
  resolveGalleryImages,
  mergeImagePaths,
} from "@/utils/imageUpload";
import { randomUUID } from "expo-crypto";
import { uploadVideo } from "@/utils/videoUpload";
import {
  checkIsPremium,
  canUploadImage,
  countEnteredPracticeTimes,
  findLogsOverPracticeTimeLimit,
} from "@swim-hub/shared/utils/premium";
import { formatTime, formatTimeAverage } from "@/utils/formatters";
import {
  hasUnsavedChanges,
  diffPracticeLogDraft,
  getTabNavAdjacency,
  hasPracticeMenuData,
} from "@/utils/tabFormUtils";
import { usePracticeTimeStore } from "@/stores/practiceTimeStore";
import { useScannerHandoffQuery } from "@/hooks/useScannerHandoffQuery";
import { consumeScannerHandoffWithRetry } from "@/lib/scannerHandoff";
import { limitHandoffTimes } from "@/utils/scannerHandoffImport";
import { FREE_PLAN_LIMITS, PRACTICE_LOG_TEMPLATE_LIMIT } from "@swim-hub/shared/constants/premium";
import type { MainStackParamList } from "@/navigation/types";
import type { PracticeTag, PracticeWithLogs } from "@apps/shared/types";
import type { PracticeLogTemplate, CreatePracticeLogTemplateInput } from "@apps/shared/types/practiceLogTemplate";
import type { TimeEntry } from "@apps/shared/types/ui";

type PracticeTabFormRouteProp = RouteProp<MainStackParamList, "PracticeTabForm">;
type PracticeTabFormNavigationProp = NativeStackNavigationProp<MainStackParamList>;

type PracticeTab = "practice" | "log";

// タブの表示順序 (個人フロー)。ガード対象なし。
const PRACTICE_TAB_ORDER: PracticeTab[] = ["practice", "log"];
// チーム管理者ビュー (origin==="teamAdmin") で表示するタブ。ログは一覧画面の
// 代理入力導線に一本化しているため練習タブのみ。
const PRACTICE_TEAM_ADMIN_TAB_ORDER: PracticeTab[] = ["practice"];
// タブラベルの i18n キー。タブ一覧から FormTabBar 用の配列を組み立てるときだけ使う。
const PRACTICE_TAB_LABEL_KEYS: Record<PracticeTab, string> = {
  practice: "practice.form.tabPractice",
  log: "practice.form.tabLog",
};

// ---- 練習ログメニュー型 ----
interface PracticeMenu {
  id: string;
  style: string;
  swimCategory: "Swim" | "Pull" | "Kick";
  distance: number | "";
  reps: number | "";
  sets: number | "";
  circleMin: number | "";
  circleSec: number | "";
  note: string;
  tags: PracticeTag[];
  times: Array<TimeEntry & { id?: string }>;
  /** 既存ログのDBのid (編集時) */
  existingLogId?: string;
  /** 既存ログの動画パス (メニュー単位。web PracticeMenu と同じ構造) */
  videoPath?: string | null;
  videoThumbnailPath?: string | null;
}

/**
 * 新規メニューのデフォルト値 (web usePracticeLogForm.createDefaultMenu と同一: 100m×4本×1セット サークル1:30)。
 * 未編集のままなら保存時にスキップされる (opt-in)。
 */
function createDefaultMenu(): PracticeMenu {
  return {
    id: `menu-${Date.now()}-${Math.random()}`,
    style: "Fr",
    swimCategory: "Swim",
    distance: 100,
    reps: 4,
    sets: 1,
    circleMin: 1,
    circleSec: 30,
    note: "",
    tags: [],
    times: [],
    videoPath: null,
    videoThumbnailPath: null,
  };
}

// ---- 練習タブのフォーム state 型 ----
interface PracticeTabState {
  date: string;
  title: string;
  place: string;
  note: string;
}

/**
 * 練習タブ統合フォーム画面（個人フロー）
 *
 * 2タブ構成: 「練習」「練習ログ」
 * - 新規作成: 両タブを自由入力 → 画面下部「保存」で一括コミット
 * - 編集: 親が既存 ID を持つ。子ログのリスト差分計算は diffPracticeLogDraft 関数を利用
 * - 保存の原子性: 親INSERT成功後に子INSERT失敗 → 編集モードへ遷移しエラー表示（画面は閉じない）
 * - beforeRemove: 未保存変更があれば破棄確認アラート
 */
/**
 * 本数・セットを減らしたときに範囲外になるタイムを除いた、表示中 (セット数 × 本数の範囲内) のタイム。
 * 保存・件数・平均はこれで数える。範囲外のタイムは保存時に DB からも消える (replacePracticeTimes が置き換えるため)
 */
function timesInGrid<T extends { setNumber: number; repNumber: number }>(menu: {
  sets: number | "";
  reps: number | "";
  times: T[];
}): T[] {
  const sets = Number(menu.sets) || 1;
  const reps = Number(menu.reps) || 1;
  return (menu.times ?? []).filter((ti) => ti.setNumber <= sets && ti.repNumber <= reps);
}

export const PracticeTabFormScreen: React.FC = () => {
  const route = useRoute<PracticeTabFormRouteProp>();
  const navigation = useNavigation<PracticeTabFormNavigationProp>();
  const {
    practiceId: initialPracticeId,
    date: initialDateParam,
    teamId,
    initialTab,
    origin,
    scannerHandoffId,
    scannerSwimmerNo,
  } = route.params || {};
  const { supabase, user, subscription, getAccessToken } = useAuth();
  const isPremium = checkIsPremium(subscription);
  const queryClient = useQueryClient();
  const { t } = useTranslation();
  const toast = useToast();

  // ---- タブ状態 ----
  // visibleTabs はタブバー・フッターの前後タブが参照する唯一の定義元。
  // origin === "teamAdmin" (チーム管理者ビューの追加/編集導線) では練習タブのみ。
  // 絞り込みは origin のみに依存させ、編集権限判定 (canEditPracticeDetails:
  // origin と実 admin 判定の AND) とは混ぜない。
  const visibleTabs = useMemo(
    (): PracticeTab[] =>
      origin === "teamAdmin" ? PRACTICE_TEAM_ADMIN_TAB_ORDER : PRACTICE_TAB_ORDER,
    [origin],
  );
  const [activeTab, setActiveTab] = useState<PracticeTab>(() => {
    // チーム管理者ビューは練習タブしか存在しないので initialTab を無視して固定する。
    // useState の初期化関数は初回レンダーでのみ評価されるため、ここで分岐せず
    // useEffect で後から setActiveTab すると1フレームだけ存在しないタブが
    // 選択された状態が描画される。
    if (origin === "teamAdmin") return "practice";
    return initialTab ?? "practice";
  });
  const [tabErrors, setTabErrors] = useState<Partial<Record<PracticeTab, boolean>>>({});

  // ---- 練習ID (新規作成後に取得) ----
  // 新規作成後に親INSERTで取得したIDを保持する (編集モード遷移用)
  const [resolvedPracticeId, setResolvedPracticeId] = useState<string | undefined>(
    initialPracticeId,
  );
  const isEditMode = !!resolvedPracticeId;

  // ---- 練習の所属チーム (編集権限判定用) ----
  // route.params にチームIDは無いため、初期値は null (個人練習として扱う) とし、
  // 編集時の既存データ取得で practices.team_id (source of truth) を反映する。
  const [practiceTeamId, setPracticeTeamId] = useState<string | null>(teamId ?? null);

  // ---- 練習タブ state ----
  const [practiceTab, setPracticeTab] = useState<PracticeTabState>({
    date: initialDateParam || format(new Date(), "yyyy-MM-dd"),
    title: "",
    place: "",
    note: "",
  });
  const [practiceErrors, setPracticeErrors] = useState<Partial<Record<keyof PracticeTabState, string>>>({});

  // ---- 画像 state ----
  const [newImageFiles, setNewImageFiles] = useState<ImageFile[]>([]);
  const [deletedImageIds, setDeletedImageIds] = useState<string[]>([]);
  const [existingImages, setExistingImages] = useState<ExistingImage[]>([]);
  // 画像の source of truth は executeSave 内で保存直前に ID 直指定で再取得する。
  // 表示時点の値をここに保持して使い回すと、表示から保存までの間の変更を
  // 取りこぼすため state としては持たない。
  const handleImagesChange = useCallback((newFiles: ImageFile[], deletedIds: string[]) => {
    setNewImageFiles(newFiles);
    setDeletedImageIds(deletedIds);
  }, []);

  // ---- 練習ログタブ state ----
  const [menus, setMenus] = useState<PracticeMenu[]>([createDefaultMenu()]);
  const [showTagSelectModal, setShowTagSelectModal] = useState(false);
  const [activeMenuIndex, setActiveMenuIndex] = useState(0);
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

  // ---- ローディング state ----
  const [loadingExisting, setLoadingExisting] = useState(isEditMode);
  const [isSaving, setIsSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);

  // ---- 二重送信防止 ----
  const isSubmittingRef = useRef(false);

  // ---- 再保存で二重登録しないための ID 管理 ----
  // 低速回線では保存の途中 (練習の作成後、ログやタイムの保存中など) で失敗したり、
  // サーバーでは保存済みなのに応答だけ戻らなかったりする。利用者が再保存したときに
  // 練習やログがもう1件登録されないよう、新規作成する行の ID をクライアントで先に決め、
  // この画面で作成済みの行は以降の保存で更新として扱う。
  // 新規練習の ID (最初の保存で決め、再保存でも同じ ID を使う)
  const draftPracticeIdRef = useRef<string | null>(null);
  // メニュー (menu.id) ごとの新規ログの ID
  const draftLogIdsRef = useRef<Map<string, string>>(new Map());
  // この画面で作成済みのログ (menu.id → ログ ID)
  const createdLogIdsRef = useRef<Map<string, string>>(new Map());
  const initializedRef = useRef(false);

  // ---- iOSカレンダー同期用の読み込み済み練習行 ----
  // getTeamScopedPracticeById (ID 直指定) で取得した行を保持し、保存時の同期で使う。
  // ref なので保存処理からは常に最新値を読み、stale closure を起こさない。
  const loadedPracticeForSyncRef = useRef<PracticeWithLogs | null>(null);

  // ---- 保存完了フラグ (usePreventRemove 制御) ----
  // usePreventRemove(preventRemove, ...) の preventRemove は render のたびに評価される
  // ただの boolean のため、ref (isSavedRef.current 等) で持つと値を変えても再レンダーが
  // 起きず preventRemove が更新されない。state で持つことで変化が確実に再レンダーへ反映される。
  const [isSaved, setIsSaved] = useState(false);

  // ---- 保留動画の有無 (shouldPrevent 用のリアクティブなミラー) ----
  // pendingVideoAssetRef 自体は Map の実データ置き場として維持しつつ、
  // 件数が変わるたびにこの state も同期させることで shouldPrevent に反映させる。
  const [pendingVideoCount, setPendingVideoCount] = useState(0);

  // ---- 未保存変更検知用スナップショット ----
  const snapshotRef = useRef<{ practice: PracticeTabState; menus: PracticeMenu[] } | null>(null);
  /** 読み込み時点の、メニュー ID ごとの保存済みタイム件数 (time > 0)。新しいメニューは無し = 0 */
  const savedTimeCountsRef = useRef<Record<string, number>>({});

  // ---- ユーザープロフィール ----
  const { profile } = useUserQuery(supabase, { enableRealtime: false });
  const { syncPractice } = useIOSCalendarSync();

  // ---- タグ ----
  const { data: availableTags = [] } = usePracticeTagsQuery(supabase);
  const createTagMutation = useCreatePracticeTagMutation(supabase);
  const updateTagMutation = useUpdatePracticeTagMutation(supabase);
  const deleteTagMutation = useDeletePracticeTagMutation(supabase);

  // ---- ミューテーション ----
  const createPracticeMutation = useCreatePracticeMutation(supabase);
  const updatePracticeMutation = useUpdatePracticeMutation(supabase);
  const createLogMutation = useCreatePracticeLogMutation(supabase);
  const updateLogMutation = useUpdatePracticeLogMutation(supabase);

  // ---- 練習の編集権限判定 ----
  // 練習タブ (basicData: 名称/日付/場所/メモ/画像) と log タブ (practice_logs) で
  // 守るべき対象が異なるため、判定変数を明確に分離する (PM裁定・修正ラウンド2)。
  //
  // isCurrentUserPracticeTeamAdmin は canEditPracticeDetails / canEditPracticeLogs の
  // 両方から参照するため、両方より前に定義する (Sprint Contract #PM-1: 定義順の入れ替え。
  // ロジック自体は変更しない)。
  // teamId は origin の有無に関わらず渡す。canEditPracticeDetails だけでなく
  // canEditPracticeLogs もこのメンバー一覧を消費するため、個人画面 (origin 無し) でも
  // 取得結果が判定を左右する。ここを origin で絞ると log タブの権限判定が壊れる。
  const {
    data: practiceTeamMembers,
    isLoading: isPracticeTeamMembersLoading,
    isError: isPracticeTeamMembersError,
    refetch: refetchPracticeTeamMembers,
  } = useTeamMembersQuery(supabase, practiceTeamId ?? undefined);
  const isCurrentUserPracticeTeamAdmin = useMemo(() => {
    if (!user || !practiceTeamId || !practiceTeamMembers) return false;
    return practiceTeamMembers.some((m) => m.user_id === user.id && m.role === "admin");
  }, [user, practiceTeamId, practiceTeamMembers]);

  // canEditPracticeDetails: 練習タブ (basicData) 用。
  // 個人画面 (dashboard/練習タブ) では、チーム練習の basicData は admin であっても
  // 編集不可 (Sprint Contract 2)。ただし「チーム管理者ビュー (管理者の鉛筆ボタン)」経由の
  // 編集は route params の origin==="teamAdmin" で明示され、かつ実際に当該チームの
  // admin である場合のみ許可する (Sprint Contract #PM-1)。origin だけで許可すると
  // UI が RLS より広くなり、非admin が保存ボタンを押した際に RLS 拒否の UPDATE が
  // 0行成功で無言破棄される (Sprint Contract 2 で実際に発生した failure mode)。
  // CompetitionTabFormScreen の canEditCompetitionDetails も同じ4分岐に揃えてある。
  const canEditPracticeDetails = useMemo(() => {
    if (!isEditMode) return true; // 新規作成は常に自分の練習
    if (!practiceTeamId) return true; // 個人の練習は常に自分のもの
    return origin === "teamAdmin" && isCurrentUserPracticeTeamAdmin;
  }, [isEditMode, practiceTeamId, origin, isCurrentUserPracticeTeamAdmin]);

  // canEditPracticeLogs: log タブ (practice_logs の追加・編集・「+」ボタン・Save ボタン) 用。
  // チーム練習のログは「本人の分だけ書ける」(20261130000000_team_practice_logs_self_write.sql /
  // swimhub-tasks#139)。チーム練習では自分のログだけを読み込むので (下の初期化)、
  // そのチームの現役メンバーなら log タブを編集できる。他のメンバーのログはここには出さない
  // (他人の分はチーム画面の詳細で読む)。メンバーでない (退会済みなど) ときは読むだけにする。
  const isCurrentUserPracticeTeamMember = useMemo(() => {
    if (!user || !practiceTeamId || !practiceTeamMembers) return false;
    return practiceTeamMembers.some((m) => m.user_id === user.id);
  }, [user, practiceTeamId, practiceTeamMembers]);
  const canEditPracticeLogs = useMemo(() => {
    if (!isEditMode) return true; // 新規作成は常に自分の練習
    if (!practiceTeamId) return true; // 個人の練習は常に自分のもの
    return isCurrentUserPracticeTeamMember;
  }, [isEditMode, practiceTeamId, isCurrentUserPracticeTeamMember]);
  // チーム練習の log タブ編集権限確定待ち (未確定のまま編集可能 UI を出さないための
  // ローディングガード。旧実装と同型)。
  // ここに origin === "teamAdmin" を足してはならない: canEditPracticeLogs は origin を
  // 見ず、メンバー一覧が答えを決めるため、個人画面でも確定を待つ必要がある。
  const isResolvingPracticePermission =
    isEditMode && !!practiceTeamId && isPracticeTeamMembersLoading;
  // メンバー一覧の取得が失敗し、練習タブの編集可否が確定できない状態。
  // isError のときは isLoading=false / data=undefined になるため、放置すると
  // isCurrentUserPracticeTeamAdmin が false に倒れ、正規の管理者に制限バナーと
  // 読み取り専用フォームが出たまま「保存して終了」が押せてしまう。チーム管理者ビューでは
  // log タブも画面に無いので、その保存は練習本体の更新をスキップしたうえログの差分も
  // 空になり、1件も書かずに画面が閉じてユーザーには成功と区別がつかない。
  //
  // ここだけ origin === "teamAdmin" を見るのは、画面ごと ErrorView に差し替える強い
  // 扱いだから。個人画面 (origin 無し) では練習タブの編集可否は practiceTeamId の有無
  // だけで false に確定し、取得に失敗しても log タブの入力は従来どおり続けられる。
  // そこで ErrorView を出すと、今まで使えていた画面が取得失敗のたびに丸ごと使えなくなる。
  const isPracticePermissionUnavailable =
    origin === "teamAdmin" && isEditMode && !!practiceTeamId && isPracticeTeamMembersError;

  // ---- 動画 (練習ログタブ) ----
  // メニューIDをキーに保留動画アセットを管理
  // 既存動画のパスはメニュー単位で menu.videoPath / menu.videoThumbnailPath に保持する (web と同じ構造)
  const pendingVideoAssetRef = useRef<Map<string, { uri: string; mimeType?: string }>>(new Map());
  // Map の件数を pendingVideoCount state に反映する (shouldPrevent 用)
  const syncPendingVideoCount = useCallback(() => {
    setPendingVideoCount(pendingVideoAssetRef.current.size);
  }, []);

  // ---- テンプレート ----
  const [showTemplateSelectModal, setShowTemplateSelectModal] = useState(false);
  const [saveAsTemplate, setSaveAsTemplate] = useState(false);
  const [showTemplateSaveModal, setShowTemplateSaveModal] = useState(false);
  const [templateName, setTemplateName] = useState("");
  const [isSavingTemplate, setIsSavingTemplate] = useState(false);
  const createTemplateMutation = useCreatePracticeLogTemplateMutation(supabase);
  const templatesQuery = usePracticeLogTemplatesQuery(supabase);
  const templateLimitReached = (templatesQuery.data?.length ?? 0) >= PRACTICE_LOG_TEMPLATE_LIMIT;

  // ---- 場所サジェスト ----
  const [placeSuggestions, setPlaceSuggestions] = useState<string[]>([]);
  const [placeFocused, setPlaceFocused] = useState(false);
  useEffect(() => {
    const api = new PracticeAPI(supabase);
    api.getUniquePlaces().then(setPlaceSuggestions).catch(() => {});
  }, [supabase]);

  // ---- 既存データ初期化 ----
  useEffect(() => {
    if (initializedRef.current) return;

    // アンマウント後に setState しないためのガード。goBack() が実際に画面をスタックから
    // 取り除くまでの間に非同期処理が解決した場合の "setState on unmounted component"
    // 警告を防ぐ (CompetitionTabFormScreen の既存データ初期化 effect と同型)。
    let isMounted = true;

    if (isEditMode && resolvedPracticeId) {
      // 編集モード: getTeamScopedPracticeById (ID 直指定・practices SELECT RLS スコープ:
      // 所有者本人 OR チームメンバー) を唯一の取得元とする。
      // usePracticesQuery は「直近365日かつ自分の行」にスコープされた一覧専用のフックで、
      // 365日超の自分の練習ではヒットせず、その状態で保存すると title/place/note/
      // image_paths が空値のまま上書きされるデータ損失バグがあった。
      // getTeamScopedPracticeById は日付でも user_id でもスコープしないため、
      // 所有者本人に加え同じチームのメンバーであれば常に取得できる
      // (チーム管理者による代理編集を可能にするための変更。編集権限自体は
      // canEditPracticeDetails で別途判定する)。
      setLoadingExisting(true);
      const api = new PracticeAPI(supabase);
      api
        .getTeamScopedPracticeById(resolvedPracticeId)
        .then((practiceWithLogs) => {
          if (!isMounted) return;

          if (!practiceWithLogs) {
            // RLS スコープ外 (他ユーザー・他チームメンバーの練習ではない) または削除済み。
            // 既定値のまま編集可能にすると保存時に上書きが発生するため、
            // フォームを表示せず画面を離脱させる (CompetitionTabFormScreen と同型)。
            Alert.alert(t("common.error"), t("practice.mobile.notFound"), [{ text: "OK" }]);
            navigation.goBack();
            // 初期化に失敗しているため loadingExisting はここで解除しない。
            // navigation.goBack() が実際に画面を取り除くまでの間、ローディング表示を
            // 保ち続けることで保存ボタン自体を描画させず、保存を構造的に実行できなくする。
            return;
          }

          // 編集権限判定 (practices UPDATE RLS と同条件をクライアントでも反映する)。
          setPracticeTeamId(practiceWithLogs.team_id ?? null);
          // iOSカレンダー同期用に読み込んだ行を保持しておく (同一スコープの取得元を
          // 1本化する。usePracticesQuery の個人スコープ一覧に対する .find() だと
          // 365日超の練習や他メンバーのチーム練習で見つからず同期が黙ってスキップされる)
          loadedPracticeForSyncRef.current = practiceWithLogs;

          const practiceState: PracticeTabState = {
            date: practiceWithLogs.date,
            title: practiceWithLogs.title || "",
            place: practiceWithLogs.place || "",
            note: practiceWithLogs.note || "",
          };
          setPracticeTab(practiceState);
          // practice-images は private バケットのため署名付きURLを解決する（Issue #36）
          getAccessToken().then((accessToken) => {
            if (!isMounted) return;
            if (!accessToken) {
              setExistingImages([]);
              return;
            }
            resolveGalleryImages(
              "practice-images",
              practiceWithLogs.image_paths,
              accessToken,
            ).then((images) => {
              if (isMounted) setExistingImages(images);
            });
          });

          // 自分のログだけを読み込み、保存の差分も自分のログだけを対象にする (他人のログを更新・削除しない)。
          // チーム練習には他のメンバーのログが付く (swimhub-tasks#140)。個人練習でも、チーム削除で
          // 個人練習になった元チーム練習には他のメンバーのログが残っていて、DB はそれを書き換えさせない
          // (20261202000001_security_fixes_membership_practice_logs)。web の PracticeTabModal と同じ。
          const allLogs = practiceWithLogs.practice_logs ?? [];
          const logs = allLogs.filter((log) => log.user_id === user?.id);
          if (logs.length === 0) {
            // ログなし: 空ドラフト1件
            const emptyMenus = [createDefaultMenu()];
            setMenus(emptyMenus);
            snapshotRef.current = { practice: practiceState, menus: emptyMenus };
            // 初期化成功。ここで初めて保存可能な状態にする。
            setLoadingExisting(false);
            return;
          }

          // PracticeLogWithTags → PracticeMenu へマッピング
          const detailedMenus: PracticeMenu[] = logs.map((log) => {
            const times: Array<TimeEntry & { id?: string }> = (log.practice_times || []).map(
              (t) => ({
                id: t.id,
                setNumber: t.set_number,
                repNumber: t.rep_number,
                time: t.time,
              }),
            );

            const tags: PracticeTag[] = (log.practice_log_tags || [])
              .map((plt) => plt.practice_tags)
              .filter(Boolean);

            return {
              id: log.id,
              existingLogId: log.id,
              // practice_logs.style は legacy な小文字行（"fr" など）が混在し得るため
              // toStyleCode() で正規化する（web の PracticeTabModal と同じ）。正規化できない
              // 値は "Fr" に潰さず元の値を保持する（触らず保存しただけで自由形に化けないように）。
              style: toStyleCode(log.style) ?? (log.style || "Fr"),
              swimCategory: (log.swim_category as "Swim" | "Pull" | "Kick") || "Swim",
              distance: log.distance || "",
              reps: log.rep_count || "",
              sets: log.set_count || "",
              circleMin: log.circle ? Math.floor(log.circle / 60) : "",
              circleSec: log.circle ? log.circle % 60 : "",
              note: log.note || "",
              tags,
              times,
              // 動画パスはメニュー単位で保持 (編集時に既存動画を表示するため)
              videoPath: log.video_path ?? null,
              videoThumbnailPath: log.video_thumbnail_path ?? null,
            } satisfies PracticeMenu;
          });

          setMenus(detailedMenus);
          // 読み込んだ時点の保存済みタイム件数 (入力したタイム = time > 0 だけ数える)。
          // Premium の期間に上限を超えて保存したログを Free で保存し直すときの許容件数に使う
          savedTimeCountsRef.current = Object.fromEntries(
            detailedMenus.map((m) => [m.id, countEnteredPracticeTimes(m.times)]),
          );
          // スナップショットは実際の既存ログで初期化(破棄警告の誤検知を防ぐ)
          snapshotRef.current = { practice: practiceState, menus: detailedMenus };
          // 初期化成功。ここで初めて保存可能な状態にする。
          setLoadingExisting(false);
        })
        .catch((err) => {
          if (!isMounted) return;
          console.error("練習取得エラー:", err);
          // 唯一の取得元が失敗した場合、既定値のまま編集させると上書きにつながるため、
          // 上の getPracticeById が null を返す場合と同じ理由で画面を離脱させる。
          Alert.alert(t("common.error"), t("practice.mobile.fetchFailed"), [{ text: "OK" }]);
          navigation.goBack();
          // 上の notFound 分岐と同様、初期化失敗時は loadingExisting を解除しない
        })
        .finally(() => {
          initializedRef.current = true;
        });
    } else {
      // 作成モード
      const initPractice: PracticeTabState = {
        date: initialDateParam || format(new Date(), "yyyy-MM-dd"),
        title: "",
        place: "",
        note: "",
      };
      const emptyMenus = [createDefaultMenu()];
      setPracticeTab(initPractice);
      setMenus(emptyMenus);
      initializedRef.current = true;
      setLoadingExisting(false);

      // スナップショット記録
      snapshotRef.current = { practice: initPractice, menus: emptyMenus };
    }

    return () => {
      isMounted = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isEditMode, resolvedPracticeId, supabase, getAccessToken, navigation, t]);

  // ---- SwimHub Scanner の解析結果の取り込み (個人) ----
  // 初期化が終わったあと 1 回だけ、選んだ選手 1 人分を練習ログのメニューとして入れる。
  // チームの新規練習 (origin === "teamAdmin") は練習を作るだけで、解析結果は進んだ先の
  // 一括入力画面で取り込むので、ここでは読まない
  const scannerImportId = origin === "teamAdmin" ? undefined : scannerHandoffId;
  const scannerHandoff = useScannerHandoffQuery(scannerImportId);
  const scannerPayload = scannerHandoff.data?.payload;
  const scannerAppliedRef = useRef(false);
  const scannerFailureShownRef = useRef(false);
  // 取り込みの反映 (または失敗の通知) が終わるまで保存できないようにする。
  // 解析結果を読み終える前に保存すると、取り込みなしで練習だけが作られてしまう
  const [scannerImportSettled, setScannerImportSettled] = useState(!scannerImportId);
  /** 取り込んだメニューの menu.id (保存後の consume の判定に使う) */
  const scannerMenuIdRef = useRef<string | null>(null);

  useEffect(() => {
    if (!scannerImportId || loadingExisting || scannerHandoff.isLoading) return;
    if (scannerAppliedRef.current) return;
    const swimmer = scannerPayload?.swimmers.find((s) => s.no === scannerSwimmerNo);
    if (!scannerPayload || !swimmer) {
      // 読めない (形式が不正・読み込み失敗) か、選んだ選手が無い: 取り込まず既定のまま開く
      if (!scannerFailureShownRef.current) {
        scannerFailureShownRef.current = true;
        Alert.alert(
          t("common.error"),
          scannerHandoff.isError ? t("scannerHandoff.loadFailed") : t("scannerHandoff.invalidFormat"),
        );
      }
      setScannerImportSettled(true);
      return;
    }
    scannerAppliedRef.current = true;
    setScannerImportSettled(true);

    const { menu: scanned } = scannerPayload;
    // times の添字 i → セット = floor(i / 本数) + 1、本 = i % 本数 + 1。タイムの無い (null) 所は入れない
    const entries = swimmer.times.flatMap((time, i) =>
      time === null
        ? []
        : [{ setNumber: Math.floor(i / scanned.repCount) + 1, repNumber: (i % scanned.repCount) + 1, time }],
    );
    const limited = limitHandoffTimes(entries, isPremium);
    if (limited.truncated) {
      Alert.alert(
        t("common.notice"),
        t("forms.premium.practiceTimeLimit", { limit: FREE_PLAN_LIMITS.PRACTICE_TIMES_PER_LOG }),
      );
    }
    const circle = scanned.circle === null ? 0 : Math.round(scanned.circle);
    const importedMenu: PracticeMenu = {
      id: `scanner-${scannerImportId}`,
      style: swimmer.style,
      swimCategory: "Swim",
      distance: scanned.distance,
      reps: scanned.repCount,
      sets: scanned.setCount,
      circleMin: circle > 0 ? Math.floor(circle / 60) : "",
      circleSec: circle > 0 ? circle % 60 : "",
      note: scanned.description,
      tags: [],
      times: limited.times.map((entry) => ({ ...entry, id: `${entry.setNumber}-${entry.repNumber}` })),
      videoPath: null,
      videoThumbnailPath: null,
    };
    // 再保存でも同じログを更新するよう、ログ ID は handoffId にする (1 つの解析結果に対してログは最大 1 件)
    draftLogIdsRef.current.set(importedMenu.id, scannerImportId);
    scannerMenuIdRef.current = importedMenu.id;

    // 何も触っていない既定メニューなら置き換え、既存ログがあれば末尾に追加する。
    // snapshotRef は更新しない (取り込んだ内容は未保存の変更として、戻るときに破棄確認が出る)
    const hasExistingLogs = (snapshotRef.current?.menus ?? []).some((m) => m.existingLogId);
    if (hasExistingLogs) {
      setMenus((prev) => {
        setActiveMenuIndex(prev.length);
        return [...prev, importedMenu];
      });
    } else {
      setMenus([importedMenu]);
      setActiveMenuIndex(0);
    }
  }, [
    scannerImportId,
    scannerSwimmerNo,
    scannerPayload,
    scannerHandoff.isLoading,
    scannerHandoff.isError,
    loadingExisting,
    isPremium,
    t,
  ]);

  // ---- タイムストア (PracticeTimeForm から戻ったとき) ----
  const getTimes = usePracticeTimeStore((state) => state.getTimes);
  const setCurrentMenuId = usePracticeTimeStore((state) => state.setCurrentMenuId);

  useEffect(() => {
    const unsubscribe = navigation.addListener("focus", () => {
      const currentMenuId = usePracticeTimeStore.getState().currentMenuId;
      if (currentMenuId) {
        const savedTimes = getTimes(currentMenuId);
        if (savedTimes.length > 0) {
          const timesWithId = savedTimes.map((ti) => ({
            ...ti,
            id: `${ti.setNumber}-${ti.repNumber}-${Date.now()}`,
          }));
          setMenus((prev) =>
            prev.map((m) => (m.id === currentMenuId ? { ...m, times: timesWithId } : m)),
          );
        }
        // 反映したら空にする (次に別のフォームを開いたとき、古い値が戻らないように)
        usePracticeTimeStore.getState().clearTimes(currentMenuId);
        setCurrentMenuId(null);
      }
    });
    return unsubscribe;
  }, [navigation, getTimes, setCurrentMenuId]);

  // ---- 保存完了 → 前画面へ戻る ----
  // setIsSaved(true) の直後に navigation.goBack() を同期で呼ぶと、preventRemove=false を
  // 反映したレンダーが commit される前に REMOVE アクションが発行されてしまう。isSaved の
  // 変化で再レンダーが commit されるのを待ってからこの effect 経由で goBack() することで、
  // preventRemove=false が確定した状態で REMOVE を発行する。
  useEffect(() => {
    if (isSaved) {
      toast.success(t("common.savedToast"));
      if (scannerHandoffId && origin === "teamAdmin" && teamId && resolvedPracticeId) {
        // SwimHub Scanner の取り込み (チームの新規練習): 練習ができたので、解析結果を取り込む一括入力へ進む。
        // replace なので、保存後の戻り先は取り込み画面になる
        navigation.replace("TeamPracticeLogBulkForm", {
          practiceId: resolvedPracticeId,
          teamId,
          scannerHandoffId,
        });
      } else {
        navigation.goBack();
      }
    }
  }, [isSaved, navigation, t, toast, scannerHandoffId, origin, teamId, resolvedPracticeId]);

  // ---- 破棄確認 ----
  // snapshotRef の更新は必ず対応する state 変更を伴わせること (伴わないと memo が再計算されず stale になる)
  const changedFromSnapshot = useMemo(() => {
    // スナップショット未確定 (ロード前) は「未変更」に倒す。比較対象が無い状態で
    // 変更ありにすると、まだ何も入力していない画面を閉じるだけで破棄ダイアログが出る。
    // handleSave の practiceBasicChanged は同じ null を逆向き (変更あり) に倒している。
    // あちらは取りこぼすと入力が無言で消えるため。判定の目的が違うので向きも違う。
    if (!snapshotRef.current) return false;
    return hasUnsavedChanges(
      { practice: practiceTab, menus },
      { practice: snapshotRef.current.practice, menus: snapshotRef.current.menus },
    );
  }, [practiceTab, menus]);
  // 画像の追加・削除 (保存前) も未保存の変更として扱う。戻る・キャンセルで確認なしに画像が消えないように
  const hasImageChanges = newImageFiles.length > 0 || deletedImageIds.length > 0;
  const shouldPreventRemove =
    !isSaved && (changedFromSnapshot || pendingVideoCount > 0 || hasImageChanges);

  usePreventRemove(shouldPreventRemove, ({ data }) => {
    Alert.alert(
      t("common.discardTitle"),
      t("common.discardMessage"),
      [
        { text: t("common.cancel"), style: "cancel" },
        {
          text: t("common.discard"),
          style: "destructive",
          onPress: () => navigation.dispatch(data.action),
        },
      ],
    );
  });

  // ---- 練習タブ バリデーション ----
  const validatePracticeTab = useCallback((): boolean => {
    const errors: Partial<Record<keyof PracticeTabState, string>> = {};
    if (!practiceTab.date || practiceTab.date.trim() === "") {
      errors.date = t("practice.form.dateRequired");
    } else {
      const dateRegex = /^\d{4}-\d{2}-\d{2}$/;
      if (!dateRegex.test(practiceTab.date)) {
        errors.date = t("practice.form.dateInvalidFormat");
      } else {
        const dateObj = new Date(practiceTab.date);
        const [year, month, day] = practiceTab.date.split("-").map(Number);
        if (
          isNaN(dateObj.getTime()) ||
          dateObj.getFullYear() !== year ||
          dateObj.getMonth() + 1 !== month ||
          dateObj.getDate() !== day
        ) {
          errors.date = t("practice.form.dateInvalid");
        }
      }
    }
    setPracticeErrors(errors);
    return Object.keys(errors).length === 0;
  }, [practiceTab.date, t]);

  // ---- 全タブ横断バリデーション ----
  // 練習ログタブは web と同じく部分入力でもブロックしない
  // (保存時に距離→100 / 本数→1 / セット→1 へフォールバックする)
  const validateAll = useCallback((): boolean => {
    const practiceValid = validatePracticeTab();

    const errors: Partial<Record<PracticeTab, boolean>> = {};
    if (!practiceValid) errors.practice = true;
    setTabErrors(errors);

    if (!practiceValid) {
      setActiveTab("practice");
      return false;
    }
    return true;
  }, [validatePracticeTab]);

  // ---- 保存ハンドラ ----
  /** 保存に成功したら true (失敗・中断は false) */
  const executeSave = useCallback(async (): Promise<boolean> => {
    if (isSubmittingRef.current) return false;

    isSubmittingRef.current = true;
    setIsSaving(true);
    setSaveError(null);

    // アップロードした画像パス（保存失敗時のロールバック用。catch ブロックからも
    // 参照するため try の外で宣言する。RecordFormScreen.tsx と同型）
    let uploadedImagePaths: string[] = [];
    // catch ブロックからロールバックの API 呼び出しに使うため try の外で宣言する
    let accessToken: string | null = null;

    try {
      accessToken = await getAccessToken();
      if (!accessToken) {
        Alert.alert(t("common.error"), t("practice.mobile.sessionInvalid"), [{ text: "OK" }]);
        return false;
      }

      let savedPracticeId = resolvedPracticeId;

      // --- 編集不可なのに練習タブの内容が変わっている場合は「何も書かずに成功」を防ぐ ---
      // 練習タブが canEditPracticeDetails=false でスキップされたとき、チーム管理者ビューでは
      // log タブも画面に無いのでログの差分も空になり、handleSave は1件も書かずに
      // setIsSaved(true) まで到達して画面が閉じる。ユーザーには保存成功と区別がつかない。
      // フィールドと画像ピッカーは disabled なので通常はここに到達しないが、編集中に
      // 権限判定が true→false へ変わった場合 (キャッシュヒットで編集を始めた後に refetch が
      // 失敗する等) に入力が無言で捨てられる。
      //
      // 判定対象は練習タブの内容 (date/title/place/note と画像) だけに限る。個人画面の
      // 一般メンバーがチーム練習に「自分のログだけ」を足す導線は生きており、そこでは
      // canEditPracticeDetails=false のまま保存が成立しなければならない。log の変更は
      // ここでは見ない。
      //
      // スナップショット未確定 (ロード前) は「変更あり」に倒す。比較対象が無いまま
      // 未変更と見なすと、編集不可の状態で保存を素通しして無言の no-op 保存になる。
      // 破棄確認の changedFromSnapshot は同じ null を逆向き (未変更) に倒している。
      // あちらは誤検知するとユーザーを不要なダイアログで煩わせるため。
      const savedSnapshot = snapshotRef.current;
      // hasUnsavedChanges は JSON.stringify 同士の文字列比較なので、キーの並び順が
      // 食い違うと値が同じでも常に差分ありになり、上記の「ログだけ保存する」導線が
      // 権限エラーでブロックされる。
      // ここでその事故が起きないのは、state と snapshot が同じオブジェクトを共有して
      // いるから: 初期化時に setPracticeTab(x) と snapshotRef.current = { practice: x }
      // へ同一の PracticeTabState を渡し、更新は setPracticeTab((prev) => ({ ...prev, … }))
      // で prev の並びを引き継ぐ。だから PracticeTabState リテラルの並びを変えても
      // 両側が同時に変わり、比較は一致したままになる。
      // 【壊れるのは snapshot を別リテラルで組み直したとき】「スナップショットは防御的に
      // コピーしよう」と snapshotRef に { date, place, title, note } のような新しい
      // リテラルを組むと、参照の共有が切れて並び順が state とずれ、上記の導線が常に
      // ブロックされる。同一オブジェクトを渡す形を崩さないこと。
      // (CompetitionTabFormScreen の competitionBasicChanged は state を個別の値で
      // 持つため比較地点で2つのリテラルを並べており、あちらは「リテラルのキー順を
      // 揃えること」が防御機構になる。同じ関数を使っていても守り方が違う。)
      const practiceBasicChanged =
        !savedSnapshot ||
        hasUnsavedChanges(practiceTab, savedSnapshot.practice) ||
        newImageFiles.length > 0 ||
        deletedImageIds.length > 0;
      if (
        isEditMode &&
        savedPracticeId &&
        !canEditPracticeDetails &&
        practiceBasicChanged
      ) {
        setSaveError(t("forms.tabModal.practiceSaveBlockedNoPermission"));
        return false;
      }

      // --- 練習 INSERT or UPDATE ---
      if (isEditMode && savedPracticeId) {
        // 更新: チーム練習かつ個人画面からの編集は canEditPracticeDetails が false になり
        // practices UPDATE RLS (team_id IS NULL AND user_id=auth.uid()) OR
        // (team_id IS NOT NULL AND is_team_admin) を満たさない。その場合は練習本体の更新
        // (画像アップロードを含む) を丸ごとスキップし、練習ログの保存へ進む
        // (CompetitionTabFormScreen の canEditCompetitionDetails と同型のガード。
        // スキップ判定はストレージへのアップロードより前に行う)。
        // isResolvingPracticePermission は「isPending (このチームの members を一度も
        // 取得していない)」の間だけ true になる防御であり、画面全体のローディング表示
        // (line ~1161) が Save ボタンの描画自体をブロックする経路を、保存ハンドラ側でも
        // 二重に塞ぐためのもの (Sprint Contract #PM-1)。
        // 【カバーしない経路】useTeamMembersQuery は staleTime: 5分 (packages/shared/hooks/
        // queries/teams.ts) を持つため、直近5分以内に同じチームの members を取得済みだと
        // queryKey 切替の瞬間から isLoading=false・stale なキャッシュ値(例: 剥奪前の
        // admin=true) が返る。この経路では isResolvingPracticePermission は false のまま
        // なのでこのガードは効かない (PM 実測・Reviewer 指摘、修正ラウンド2)。
        // 【この穴が実害にならない理由】上記の stale 経路をすり抜けて canEditPracticeDetails
        // が誤って true になっても、practices UPDATE は実際の RLS (is_team_admin) で
        // 評価されるため権限昇格やデータ損失には至らない。PracticeAPI.updatePractice
        // (packages/shared/api/practices.ts) は .select().single() を使っており、RLS 拒否で
        // 0行 UPDATE になった場合は PGRST116 として throw される (無言破棄にはならず、
        // ユーザーにはエラーアラートが出る)。稀な経路 (5分以内に admin 剥奪 かつ管理者
        // ビューに残存) のために staleTime 短縮や isFetching ベースへの変更は今スプリント
        // では見送り、残存リスクとして受容する (PM 裁定)。
        if (canEditPracticeDetails && !isResolvingPracticePermission) {
          // 画像を一切変更していない (追加も削除もない) 場合は、この後の再取得と
          // updates.image_paths への設定自体をスキップする。無条件に再取得すると、
          // 画像と無関係な title/place/note/date のみの編集までこの余分な
          // ラウンドトリップに巻き込まれ、失敗すると保存全体が中止されてしまう
          // (RecordFormScreen.tsx:533 の deletedImageIds/newImageFiles ゲート、
          // web PracticeTabModal.tsx:486-489 の hasImageChanges と同型)。
          const hasImageChanges = newImageFiles.length > 0 || deletedImageIds.length > 0;

          let newImagePaths: string[] = [];
          if (newImageFiles.length > 0) {
            const uploadResults = await uploadImagesViaApi(
              newImageFiles.map((f) => ({ base64: f.base64, fileExtension: f.fileExtension })),
              savedPracticeId,
              "practice-images",
              accessToken,
            );
            newImagePaths = uploadResults.map((r) => r.path);
            // アップロード直後にロールバック対象として記録する。この後の再取得や
            // update が失敗しても、ここまでにアップロード済みの画像は catch で削除する
            uploadedImagePaths = newImagePaths;
          }

          let updatedImagePaths: string[] = [];
          if (hasImageChanges) {
            // 保存直前に権威ある image_paths を ID 直指定で再取得する
            // (RecordFormScreen.tsx の #48 修正と同型)。画面表示時に読み込んだ値は
            // 表示から保存までの間に他の経路で画像が変わっている可能性があるため、
            // 保存の source of truth には使わない。取得に失敗した場合は「不明」を [] と
            // みなして全置換してはならないため、ここで throw して image_paths を含む
            // update を送らずに中断する。
            const { data: currentPractice, error: imagePathsError } = await supabase
              .from("practices")
              .select("image_paths")
              .eq("id", savedPracticeId)
              .single();

            if (imagePathsError || !currentPractice) {
              throw imagePathsError || new Error(t("practice.mobile.notFound"));
            }

            const authoritativeImagePaths =
              (currentPractice as { image_paths: string[] | null }).image_paths ?? [];

            // 権威ある生パスから削除分を除外し新規分を追加（mergeImagePaths 参照）
            updatedImagePaths = mergeImagePaths(
              authoritativeImagePaths,
              deletedImageIds,
              newImagePaths,
            );
          }

          const formData = {
            date: practiceTab.date,
            title: practiceTab.title.trim() || null,
            place: practiceTab.place.trim() || null,
            note: practiceTab.note.trim() || null,
            // 画像未変更時はキー自体を作らない (部分更新なので既存値がそのまま残る)。
            ...(hasImageChanges ? { image_paths: updatedImagePaths } : {}),
          };
          await updatePracticeMutation.mutateAsync({ id: savedPracticeId, updates: formData });

          if (deletedImageIds.length > 0) {
            await deleteImagesViaApi(deletedImageIds, "practice-images", accessToken);
          }

          // iOSカレンダー同期
          if (
            Platform.OS === "ios" &&
            profile?.ios_calendar_enabled &&
            profile?.ios_calendar_sync_practices
          ) {
            const practiceForSync = loadedPracticeForSyncRef.current;
            if (practiceForSync) {
              try {
                await syncPractice({ ...practiceForSync, ...formData }, "update");
              } catch (syncError) {
                console.warn("カレンダー同期エラー:", syncError);
                Alert.alert(
                  t("practice.mobile.calendarSyncFailedTitle"),
                  t("practice.mobile.calendarSyncFailedMessage"),
                  [{ text: "OK" }],
                );
              }
            }
          }
        }
      } else {
        // 新規作成
        const formData = {
          date: practiceTab.date,
          title: practiceTab.title.trim() || null,
          place: practiceTab.place.trim() || null,
          note: practiceTab.note.trim() || null,
          ...(teamId ? { team_id: teamId } : {}),
        };
        if (!draftPracticeIdRef.current) draftPracticeIdRef.current = randomUUID();
        const newPracticeId = draftPracticeIdRef.current;
        // 前回の保存がサーバーには届いていた (応答だけ失われた) 場合は更新に切り替わる
        const createdPractice = await createOrUpdateById({
          table: "practices",
          create: () => createPracticeMutation.mutateAsync({ ...formData, id: newPracticeId }),
          update: () => updatePracticeMutation.mutateAsync({ id: newPracticeId, updates: formData }),
        });
        savedPracticeId = createdPractice.id;
        // 親INSERT成功 → 編集モードへ遷移（子INSERT失敗でもIDを保持）
        setResolvedPracticeId(createdPractice.id);

        // 画像アップロード
        if (newImageFiles.length > 0) {
          const uploadResults = await uploadImagesViaApi(
            newImageFiles.map((f) => ({ base64: f.base64, fileExtension: f.fileExtension })),
            createdPractice.id,
            "practice-images",
            accessToken,
          );
          const imagePaths = uploadResults.map((r) => r.path);
          // アップロード直後にロールバック対象として記録する
          uploadedImagePaths = imagePaths;
          await updatePracticeMutation.mutateAsync({
            id: createdPractice.id,
            updates: { image_paths: imagePaths },
          });
        }

        // iOSカレンダー同期
        if (
          Platform.OS === "ios" &&
          profile?.ios_calendar_enabled &&
          profile?.ios_calendar_sync_practices
        ) {
          try {
            await syncPractice(createdPractice, "create");
          } catch (syncError) {
            console.warn("カレンダー同期エラー:", syncError);
            Alert.alert(
              t("practice.mobile.calendarSyncFailedTitle"),
              t("practice.mobile.calendarSyncFailedMessage"),
              [{ text: "OK" }],
            );
          }
        }
      }

      // --- 練習ログ INSERT / UPDATE / DELETE ---
      // 【画面に出していないタブのデータをどう扱うかの決定】
      // log タブをタブバーから隠すチーム管理者ビューでも、menus は個人フローと
      // まったく同じようにロードして state に保持し、この差分計算もそのまま通す。
      // 保存対象から「外す」とは menus を空にすることではない: menus を空にすると
      // snapshotExistingIds だけが残り、diff.deletes が既存 practice_logs を
      // 全件 DELETE する。ロードしたまま通せば creates/deletes は空になり、
      // 既存ログは触られない (= 意図せず消えない・意図せず増えない)。
      // diffPracticeLogDraft が単一の権威となり creates/updates/deletes を決定する。
      // 練習ログは opt-in (web と同じ): 既存ログが無く、メニューがスナップショット (デフォルト値)
      // から一切変更されていない場合は、デフォルトメニュー (100m×4本) を保存しない。
      const snapshotMenus = snapshotRef.current?.menus ?? [];
      const menusChanged = JSON.stringify(menus) !== JSON.stringify(snapshotMenus);
      const snapshotHasExistingLogs = snapshotMenus.some((m) => m.existingLogId);
      // 保留動画のみが追加されたデフォルトログも「変更あり」として保存対象に含める
      const hasPendingVideo = menus.some((m) => pendingVideoAssetRef.current.has(m.id));
      const skipUntouchedDefaultLogs = !menusChanged && !snapshotHasExistingLogs && !hasPendingVideo;
      const validMenus = skipUntouchedDefaultLogs ? [] : menus;

      if (savedPracticeId) {
        const api = new PracticeAPI(supabase);
        // 練習ログ・タイムの持ち主は常に呼び出し元本人 (チーム練習のログは本人の分だけ書ける)
        const logOwnerId = user?.id;
        // ログの追加/更新があったか。ログ変更が無い保存ではマイルストーン判定を走らせない
        let hasLogChanges = false;

        // スナップショット時点の既存ログ ID を収集して差分を計算
        // 新規作成モードでは existingIds は空なので全て creates になる
        const snapshotExistingIds = (snapshotRef.current?.menus ?? [])
          .map((m) => m.existingLogId)
          .filter((id): id is string => !!id);
        const diff = diffPracticeLogDraft(
          validMenus.map((m) => ({ draftId: m.id, existingLogId: m.existingLogId })),
          snapshotExistingIds,
        );

        // DELETE: スナップショット後に除去されたログを削除
        for (const logId of diff.deletes) {
          await api.deletePracticeLog(logId);
        }
        // 前回の (途中で失敗した) 保存で作成済みだが、その後フォームから外されたログも削除する
        // (スナップショットに無いので diff.deletes には含まれない)
        const validMenuIds = new Set(validMenus.map((m) => m.id));
        for (const [menuId, createdId] of Array.from(createdLogIdsRef.current.entries())) {
          if (validMenuIds.has(menuId)) continue;
          await api.deletePracticeLog(createdId);
          createdLogIdsRef.current.delete(menuId);
          draftLogIdsRef.current.delete(menuId);
        }

        // UPDATE: diff.updates に含まれる既存ログ ID を持つメニューを更新
        const updateSet = new Set(diff.updates);
        for (const menu of validMenus) {
          if (!menu.existingLogId || !updateSet.has(menu.existingLogId)) continue;
          const circleMin = Number(menu.circleMin) || 0;
          const circleSec = Number(menu.circleSec) || 0;
          const circleTime = circleMin * 60 + circleSec;
          // 空・不正値は web と同じフォールバック (距離100 / 本数1 / セット1)
          const logData = {
            practice_id: savedPracticeId,
            style: menu.style,
            swim_category: menu.swimCategory,
            distance: Number(menu.distance) || 100,
            rep_count: Number(menu.reps) || 1,
            set_count: Number(menu.sets) || 1,
            circle: circleTime > 0 ? circleTime : null,
            note: menu.note.trim() || null,
          };
          // マイルストーン判定はタイムの保存が全部終わった後に1回だけ行うため、
          // ここ (ログ保存の onSuccess) では判定させない
          await updateLogMutation.mutateAsync({
            id: menu.existingLogId,
            updates: logData,
            skipMilestoneUpdate: true,
          });
          hasLogChanges = true;
          await api.replacePracticeTimes(
            menu.existingLogId,
            // 空欄 (time <= 0) のマスは保存しない。入力したタイムだけを保存する
            timesInGrid(menu)
              .filter((ti) => ti.time > 0)
              .map((ti) => ({
                set_number: ti.setNumber,
                rep_number: ti.repNumber,
                time: ti.time,
              })),
            // ログの持ち主 = 呼び出し元本人。チーム練習でも読み込むのは自分のログだけなので、
            // 既存ログのタイムの持ち主も本人になる (代理入力は一括入力画面で行う)。
            logOwnerId,
          );
          const { error: tagError } = await supabase.rpc("replace_practice_log_tags", {
            p_practice_log_id: menu.existingLogId,
            p_tag_ids: menu.tags.map((tg) => tg.id),
          });
          if (tagError) throw tagError;
        }

        // INSERT: diff.creates に含まれるドラフト ID を持つメニューを新規作成
        const createSet = new Set(diff.creates);
        for (const menu of validMenus) {
          if (!createSet.has(menu.id)) continue;
          const circleMin = Number(menu.circleMin) || 0;
          const circleSec = Number(menu.circleSec) || 0;
          const circleTime = circleMin * 60 + circleSec;
          // 空・不正値は web と同じフォールバック (距離100 / 本数1 / セット1)
          // user_id: 呼び出し元本人。以前は練習の所有者 (practiceOwnerId) にしていたため、
          // 管理者が作ったチーム練習にメンバーが足したログが管理者のものになっていた。
          // 他のメンバーの分の代理入力は一括入力画面 (TeamPracticeLogBulkForm) で行う。
          const logData = {
            practice_id: savedPracticeId,
            style: menu.style,
            swim_category: menu.swimCategory,
            distance: Number(menu.distance) || 100,
            rep_count: Number(menu.reps) || 1,
            set_count: Number(menu.sets) || 1,
            circle: circleTime > 0 ? circleTime : null,
            note: menu.note.trim() || null,
            user_id: logOwnerId,
          };
          // 前回の保存で作成済みなら更新、未作成なら ID を決めて作成する。どちらでも
          // このメニューに対応するログは1件だけになる (再保存での二重登録を防ぐ)
          const alreadyCreatedLogId = createdLogIdsRef.current.get(menu.id);
          let newLogId = alreadyCreatedLogId ?? draftLogIdsRef.current.get(menu.id);
          if (!newLogId) {
            newLogId = randomUUID();
            draftLogIdsRef.current.set(menu.id, newLogId);
          }
          const logIdForSave = newLogId;
          const { user_id: _logOwnerId, ...logUpdates } = logData;
          const updateCreatedLog = (id: string) =>
            updateLogMutation.mutateAsync({ id, updates: logUpdates, skipMilestoneUpdate: true });
          const createdLog = alreadyCreatedLogId
            ? await updateCreatedLog(alreadyCreatedLogId)
            : await createOrUpdateById({
                table: "practice_logs",
                create: () =>
                  createLogMutation.mutateAsync({
                    ...logData,
                    id: logIdForSave,
                    skipMilestoneUpdate: true,
                  }),
                update: () => updateCreatedLog(logIdForSave),
              });
          createdLogIdsRef.current.set(menu.id, createdLog.id);
          hasLogChanges = true;
          await api.replacePracticeTimes(
            createdLog.id,
            timesInGrid(menu)
              .filter((ti) => ti.time > 0)
              .map((ti) => ({
                set_number: ti.setNumber,
                rep_number: ti.repNumber,
                time: ti.time,
              })),
            logOwnerId,
          );
          // 作成済みのログを再保存するときは、タグを全部外した場合も空で置き換える
          if (menu.tags.length > 0 || alreadyCreatedLogId) {
            const { error: tagError } = await supabase.rpc("replace_practice_log_tags", {
              p_practice_log_id: createdLog.id,
              p_tag_ids: menu.tags.map((tg) => tg.id),
            });
            if (tagError) throw tagError;
          }
          // 保留動画アップロード
          const pendingAsset = pendingVideoAssetRef.current.get(menu.id);
          if (pendingAsset) {
            try {
              await uploadVideo({
                type: "practice-log",
                id: createdLog.id,
                videoUri: pendingAsset.uri,
                mimeType: pendingAsset.mimeType,
                accessToken,
              });
            } catch (err) {
              console.error("動画アップロードエラー:", err);
              const errorDetail = toUserFacingMessage(err, t("common.error"));
              Alert.alert(
                t("practice.mobile.videoUploadFailedTitle"),
                `${t("practice.mobile.videoUploadFailedSaved")}\n\n${errorDetail}`,
              );
            }
            pendingVideoAssetRef.current.delete(menu.id);
            syncPendingVideoCount();
          }
        }

        // 全ログ・全タイムの保存が終わった後に1回だけ判定する。タイム保存より前に判定すると
        // 保存したタイムが判定に反映されない。replacePracticeTimes が失敗した場合はここに
        // 到達しない (次に目標タブを開いたときの判定で拾われる)
        if (hasLogChanges && user?.id) {
          await runMilestoneJudgment(new GoalAPI(supabase), user.id);
          queryClient.invalidateQueries({ queryKey: goalKeys.all });
        }
      }

      // SwimHub Scanner の取り込み: 取り込んだログが保存できたら、受け渡しを使用済みにする。
      // ログの保存後・閉じる前に行う。失敗は 1 回だけ再試行し、それでも失敗なら練習ログは保存済みと知らせる
      // (同じリンクを開き直すと、practice_logs の id = handoffId の行を見て consume だけをやり直す)
      const scannerMenuId = scannerMenuIdRef.current;
      if (
        scannerImportId &&
        savedPracticeId &&
        scannerMenuId &&
        createdLogIdsRef.current.get(scannerMenuId) === scannerImportId
      ) {
        const consumed = await consumeScannerHandoffWithRetry(supabase, {
          handoffId: scannerImportId,
          practiceId: savedPracticeId,
          practiceLogId: scannerImportId,
        });
        if (!consumed) {
          Alert.alert(t("common.notice"), t("scannerHandoff.consumeFailed"));
        }
      }

      // クエリ無効化
      void invalidateCalendarAfterSave(queryClient, { practiceId: savedPracticeId });
      queryClient.invalidateQueries({ queryKey: practiceKeys.lists() });
      if (teamId) {
        queryClient.invalidateQueries({ queryKey: teamKeys.practices(teamId) });
      }

      // navigation.goBack() はここで直接呼ばず、isSaved を state 化してレンダーを
      // 経由させる (usePreventRemove が preventRemove=false を読んだ後に goBack() する)
      setIsSaved(true);
      return true;
    } catch (error) {
      console.error("保存エラー:", error);
      // 保存失敗時はアップロードした画像をロールバック（Web API 経由。R2 に孤児オブジェクトを残さない）
      if (uploadedImagePaths.length > 0 && accessToken) {
        try {
          await deleteImagesViaApi(uploadedImagePaths, "practice-images", accessToken);
        } catch (rollbackError) {
          console.error("画像ロールバックエラー:", rollbackError);
        }
      }
      const msg = toUserFacingMessage(error, t("practice.mobile.saveFailed"));
      setSaveError(msg);
      Alert.alert(t("common.error"), msg, [{ text: "OK" }]);
      return false;
    } finally {
      isSubmittingRef.current = false;
      setIsSaving(false);
    }
  }, [
    getAccessToken,
    resolvedPracticeId,
    isEditMode,
    canEditPracticeDetails,
    isResolvingPracticePermission,
    user,
    practiceTab,
    newImageFiles,
    deletedImageIds,
    menus,
    teamId,
    supabase,
    queryClient,
    createPracticeMutation,
    updatePracticeMutation,
    createLogMutation,
    updateLogMutation,
    profile,
    syncPractice,
    syncPendingVideoCount,
    scannerImportId,
    t,
  ]);

  // ---- 保存ハンドラ ----
  const handleSave = useCallback(async () => {
    if (isSubmittingRef.current) return;
    if (!validateAll()) return;

    // Free の練習タイム上限 (1 メニュー 18 件) は、空欄を除いた入力済みのタイムで数える。
    // 超えたメニューがあれば、何も書き込まずに知らせる (web の PracticeTabModal と同じ判定)
    const overLimitMenuIndices = findLogsOverPracticeTimeLimit(
      menus.map((menu) => countEnteredPracticeTimes(timesInGrid(menu))),
      isPremium,
      menus.map((menu) => savedTimeCountsRef.current[menu.id] ?? 0),
    );
    if (overLimitMenuIndices.length > 0) {
      Alert.alert(
        t("common.notice"),
        t("forms.premium.practiceTimeLimitPerMenu", {
          menus: overLimitMenuIndices
            .map((index) => t("forms.practiceLog.menuHeader", { n: index + 1 }))
            .join(", "),
          limit: FREE_PLAN_LIMITS.PRACTICE_TIMES_PER_LOG,
        }),
      );
      return;
    }

    // 「テンプレートとして保存する」チェック時は名前入力モーダルを先に表示 (web と同じ)
    if (saveAsTemplate) {
      setShowTemplateSaveModal(true);
      return;
    }

    await executeSave();
  }, [validateAll, menus, isPremium, t, saveAsTemplate, executeSave]);

  // 「テンプレートとして保存する」: 上限 (全員 10 件) に達しているときは選ぶ時点で知らせる
  const handleToggleSaveAsTemplate = useCallback(() => {
    if (!saveAsTemplate && templateLimitReached) {
      Alert.alert(
        t("common.notice"),
        t("practiceLogTemplates.limitReached", { limit: PRACTICE_LOG_TEMPLATE_LIMIT }),
      );
      return;
    }
    setSaveAsTemplate((prev) => !prev);
  }, [saveAsTemplate, templateLimitReached, t]);

  // ---- テンプレート保存 (名前入力モーダルの保存ボタン) ----
  const handleTemplateSave = useCallback(async () => {
    if (!templateName.trim()) return;
    setIsSavingTemplate(true);
    try {
      const firstMenu = menus[0];
      if (!firstMenu) return;
      const circleTime =
        (Number(firstMenu.circleMin) || 0) * 60 + (Number(firstMenu.circleSec) || 0);
      const input: CreatePracticeLogTemplateInput = {
        name: templateName.trim(),
        style: firstMenu.style,
        swim_category: firstMenu.swimCategory,
        distance: Number(firstMenu.distance) || 0,
        rep_count: Number(firstMenu.reps) || 1,
        set_count: Number(firstMenu.sets) || 1,
        circle: circleTime > 0 ? circleTime : null,
        note: firstMenu.note || null,
        tag_ids: firstMenu.tags.map((tag) => tag.id),
      };
      let templateError: unknown = null;
      try {
        await createTemplateMutation.mutateAsync(input);
      } catch (error) {
        templateError = error;
      }
      setShowTemplateSaveModal(false);
      setTemplateName("");
      setSaveAsTemplate(false);

      // テンプレートが作れなくても練習ログは保存する。練習の保存が成功したあとで、
      // テンプレートだけ作れなかった理由 (上限など) を知らせる (練習の保存も失敗したら出さない)
      const saved = await executeSave();
      if (templateError) {
        console.error("テンプレート保存エラー:", templateError);
        if (saved) {
          const reason = toUserFacingMessage(templateError, "");
          const savedNote = t("forms.practiceLog.templateSaveFailedButSaved");
          Alert.alert(t("common.notice"), reason ? `${savedNote}\n${reason}` : savedNote);
        }
      }
    } catch (error) {
      console.error("練習保存エラー:", error);
      Alert.alert(
        t("common.error"),
        toUserFacingMessage(error, t("practice.mobile.saveFailed")),
      );
    } finally {
      setIsSavingTemplate(false);
    }
  }, [templateName, menus, createTemplateMutation, executeSave, t]);

  // ---- テンプレートから作成 ----
  // ボタンは各メニューカードの中にあるので、表示中のメニュー1件の設定欄だけを上書きする。
  // タイム・動画・既存ログ ID と他のメニューは変えない (チーム代理入力
  // TeamPracticeLogBulkFormScreen.handleTemplateSelect と同じ)。全メニューを置き換えると、
  // 入力済みのタイムや他のメニューが確認なしで消え、編集中なら保存時に既存ログが
  // DB から削除される。
  const handleTemplateSelect = useCallback(
    (template: PracticeLogTemplate) => {
      const targetIndex = activeMenuIndex;
      const circleTime = template.circle || 0;
      const templateTags = template.tag_ids
        ? availableTags.filter((tag) => template.tag_ids.includes(tag.id))
        : [];
      setMenus((prev) =>
        prev.map((menu, i) =>
          i === targetIndex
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
    },
    [availableTags, activeMenuIndex],
  );

  // ---- メニュー操作 ----
  const addMenu = useCallback(() => {
    setMenus((prev) => {
      const next = [...prev, createDefaultMenu()];
      setActiveMenuIndex(next.length - 1);
      return next;
    });
  }, []);

  const removeMenu = useCallback(
    (id: string) => {
      // setMenus の updater は純粋に保つ。ref の mutation と非 React state の同期は
      // updater の外で行うが、実行するかどうかの判定は updater 内の
      // `prev.length <= 1` チェックのみを唯一の権威とする。render スコープの
      // menus.length (クロージャ固定値) で判定すると、同一 tick 内で連続削除された
      // 場合に古いクロージャの判定が権威と乖離し、行は残るのに保留動画だけ消える
      // データロスが起きうる。
      let didRemove = false;
      setMenus((prev) => {
        if (prev.length <= 1) return prev;
        didRemove = true;
        const removedIndex = prev.findIndex((m) => m.id === id);
        const next = prev.filter((m) => m.id !== id);
        setActiveMenuIndex((cur) => {
          const newLen = next.length;
          if (cur >= newLen) return newLen - 1;
          if (cur > removedIndex) return cur - 1;
          return cur;
        });
        return next;
      });
      if (didRemove) {
        pendingVideoAssetRef.current.delete(id);
        syncPendingVideoCount();
      }
    },
    [syncPendingVideoCount],
  );

  const updateMenu = useCallback(
    (
      id: string,
      field: keyof PracticeMenu,
      value: string | number | "" | PracticeTag[] | Array<TimeEntry & { id?: string }>,
    ) => {
      setMenus((prev) =>
        prev.map((m) => (m.id === id ? { ...m, [field]: value } : m)),
      );
    },
    [],
  );

  // ---- タグ操作 ----
  const openTagSelectModal = useCallback((menuIndex: number) => {
    setActiveMenuIndex(menuIndex);
    setShowTagSelectModal(true);
  }, []);

  const handleTagsChange = useCallback(
    (tags: PracticeTag[]) => {
      const menu = menus[activeMenuIndex];
      if (menu) updateMenu(menu.id, "tags", tags);
    },
    [menus, activeMenuIndex, updateMenu],
  );

  const handleSaveTag = useCallback(
    async (name: string, color: string) => {
      try {
        if (editingTag) {
          await updateTagMutation.mutateAsync({ id: editingTag.id, name, color });
        } else {
          const newTag = await createTagMutation.mutateAsync({ name, color });
          const menu = menus[activeMenuIndex];
          if (menu) updateMenu(menu.id, "tags", [...menu.tags, newTag]);
        }
      } catch (error) {
        console.error("タグ保存エラー:", error);
        Alert.alert(t("common.error"), t("practice.mobile.tagSaveFailed"));
      }
    },
    [editingTag, updateTagMutation, createTagMutation, menus, activeMenuIndex, updateMenu, t],
  );

  const handleDeleteTag = useCallback(
    async (id: string) => {
      try {
        await deleteTagMutation.mutateAsync(id);
        setMenus((prev) =>
          prev.map((m) => ({ ...m, tags: m.tags.filter((tg) => tg.id !== id) })),
        );
      } catch (error) {
        console.error("タグ削除エラー:", error);
        Alert.alert(t("common.error"), t("practice.mobile.tagDeleteFailed"));
      }
    },
    [deleteTagMutation, t],
  );

  // ---- タイム入力へ遷移 ----
  const handleTimeInput = useCallback(
    (menuId: string) => {
      const menu = menus.find((m) => m.id === menuId);
      if (!menu) return;
      // 前に開いたタイム入力で保存して、フォームごと破棄した値がストアに残っていることがある。
      // キャンセルで戻ったときにそれがフォームに復活しないよう、開く前に空にする
      usePracticeTimeStore.getState().clearTimes(menuId);
      setCurrentMenuId(menuId);
      navigation.navigate("PracticeTimeForm", {
        practiceLogId: menu.existingLogId,
        setCount: Number(menu.sets) || 1,
        repCount: Number(menu.reps) || 1,
        initialTimes: timesInGrid(menu).map((ti) => ({
          id: ti.id || `${ti.setNumber}-${ti.repNumber}`,
          setNumber: ti.setNumber,
          repNumber: ti.repNumber,
          time: ti.time,
        })),
      });
    },
    [menus, setCurrentMenuId, navigation],
  );

  // ---- タブ定義 ----
  // 表示するタブ・順序は visibleTabs が唯一の定義元。ここでラベルとエラーバッジだけを
  // 付ける (タブ一覧を別途組み立てるとタブバーとフッターの前後タブが食い違う)。
  const tabs = useMemo(
    (): FormTab<PracticeTab>[] =>
      visibleTabs.map((id) => ({
        id,
        label: t(PRACTICE_TAB_LABEL_KEYS[id]),
        hasError: tabErrors[id],
      })),
    [visibleTabs, t, tabErrors],
  );

  // ---- フッターボタン用の前後タブ (ガードなし) ----
  const { prevTab, nextTab } = useMemo(
    () => getTabNavAdjacency<PracticeTab>(visibleTabs, activeTab),
    [visibleTabs, activeTab],
  );

  // ---- ローディング ----
  if (loadingExisting || isResolvingPracticePermission || !scannerImportSettled) {
    return (
      <View style={styles.container}>
        <LoadingSpinner fullScreen message={t("practice.mobile.loading")} />
      </View>
    );
  }

  // ---- 権限の確定に失敗 ----
  // フォームを出さずに再試行させる。編集可能かどうかが決まらないまま保存ボタンを
  // 見せると、1件も書き込まないまま画面が閉じる経路に入る
  // (isPracticePermissionUnavailable の定義コメント参照)。
  if (isPracticePermissionUnavailable) {
    return (
      <View style={styles.container}>
        <ErrorView
          message={t("forms.tabModal.permissionCheckFailed")}
          fullScreen
          onRetry={() => {
            void refetchPracticeTeamMembers();
          }}
        />
      </View>
    );
  }

  return (
    <FormKeyboardAvoidingView style={styles.container}>
      {/* タブバー: タブが1本しかないときは描画しない (画面の判別はヘッダータイトルで足りる)。
          述語はタブ一覧 visibleTabs から導出する (origin を直接見ると絞り込みの定義元が
          2箇所になり、片方だけ更新されて静かに食い違う) */}
      {visibleTabs.length > 1 && (
        <FormTabBar tabs={tabs} activeTab={activeTab} onTabChange={setActiveTab} variant="practice" />
      )}

      {/* エラーバナー */}
      {saveError && (
        <View style={styles.errorBanner}>
          <Text style={styles.errorBannerText}>{saveError}</Text>
        </View>
      )}

      {/* タブコンテンツ */}
      <ScrollView
        style={styles.scrollView}
        contentContainerStyle={styles.scrollContent}
        keyboardShouldPersistTaps="handled"
      >
        {activeTab === "practice" && (
          <View style={[styles.form, styles.formCompact]}>
            {/* 編集権限なし (チーム練習の非管理者かつ非作成者) の場合は読み取り専用にする */}
            {!canEditPracticeDetails && (
              <View style={styles.guardMessage}>
                <Text style={styles.guardMessageText}>
                  {t("forms.tabModal.practiceEditRestricted")}
                </Text>
              </View>
            )}

            {/* 日付 */}
            <View style={[styles.field, styles.fieldCompact]}>
              <View style={styles.horizontalField}>
                <Text style={[styles.label, styles.horizontalLabel]}>
                  {t("practice.form.dateLabel")} <Text style={styles.required}>*</Text>
                </Text>
                <View style={styles.horizontalInput}>
                  <DatePickerField
                    value={practiceTab.date}
                    onChange={(next) => {
                      setPracticeTab((prev) => ({ ...prev, date: next }));
                      if (practiceErrors.date) {
                        setPracticeErrors((prev) => ({ ...prev, date: undefined }));
                      }
                    }}
                    required
                    disabled={isSaving || !canEditPracticeDetails}
                    error={practiceErrors.date}
                    placeholder={t("practice.form.datePlaceholder")}
                    compact
                  />
                </View>
              </View>
            </View>

            {/* タイトル */}
            <View style={[styles.field, styles.fieldCompact]}>
              <View style={styles.horizontalField}>
                <Text style={[styles.label, styles.horizontalLabel]} numberOfLines={1}>
                  {t("practice.form.titleLabel")}
                </Text>
                <TextInput
                  style={[
                    styles.input,
                    styles.inputCompact,
                    styles.horizontalInput,
                    !canEditPracticeDetails && styles.inputDisabled,
                  ]}
                  value={practiceTab.title}
                  onChangeText={(v) => setPracticeTab((prev) => ({ ...prev, title: v }))}
                  placeholder={t("practice.form.titlePlaceholder")}
                  editable={!isSaving && canEditPracticeDetails}
                />
              </View>
            </View>

            {/* 場所 */}
            <View style={[styles.field, styles.fieldCompact]}>
              <View style={styles.horizontalField}>
                <Text style={[styles.label, styles.horizontalLabel]}>
                  {t("practice.form.placeLabel")}
                </Text>
                <TextInput
                  style={[
                    styles.input,
                    styles.inputCompact,
                    styles.horizontalInput,
                    !canEditPracticeDetails && styles.inputDisabled,
                  ]}
                  value={practiceTab.place}
                  onChangeText={(v) => setPracticeTab((prev) => ({ ...prev, place: v }))}
                  onFocus={() => setPlaceFocused(true)}
                  onBlur={() => setPlaceFocused(false)}
                  placeholder={t("practice.form.placePlaceholder")}
                  editable={!isSaving && canEditPracticeDetails}
                />
              </View>
              {/* 過去に使った場所のサジェスト (web PlaceCombobox 相当)。
                  リスト項目は canEditPracticeDetails で塞ぐこと: 日付/タイトル/場所/メモ/画像は
                  すべて編集不可のとき入力できないが、ここは practiceTab.place を書き換えられる
                  唯一の未ガード経路になる。現状は場所 TextInput が editable={false} で focus を
                  受けないため placeFocused が true にならず到達しないが、その1点だけに依存して
                  いる。編集不可のまま place が変わると handleSave の practiceBasicChanged が
                  true になり、「ログだけ保存する」導線が権限エラーでブロックされる。
                  しかも原因が場所サジェストだとユーザーには分からない。 */}
              {placeFocused &&
                (() => {
                  const query = practiceTab.place.trim().toLowerCase();
                  const filtered = placeSuggestions
                    .filter(
                      (p) =>
                        p.toLowerCase() !== query &&
                        (query === "" || p.toLowerCase().includes(query)),
                    )
                    .slice(0, 5);
                  if (filtered.length === 0) return null;
                  return (
                    <View style={styles.placeSuggestions}>
                      {filtered.map((p) => (
                        <Pressable
                          key={p}
                          style={styles.placeSuggestionItem}
                          onPress={() => {
                            setPracticeTab((prev) => ({ ...prev, place: p }));
                            setPlaceFocused(false);
                          }}
                          disabled={!canEditPracticeDetails}
                          accessibilityRole="button"
                          accessibilityLabel={p}
                        >
                          <Feather name="map-pin" size={13} color="#6B7280" />
                          <Text style={styles.placeSuggestionText} numberOfLines={1}>
                            {p}
                          </Text>
                        </Pressable>
                      ))}
                    </View>
                  );
                })()}
            </View>

            {/* メモ */}
            <View style={[styles.field, styles.fieldCompact, styles.horizontalField]}>
              <Text style={[styles.label, styles.horizontalLabel]}>
                {t("practice.modal.memo")}
              </Text>
              <TextInput
                style={[
                  styles.input,
                  styles.inputCompact,
                  styles.textArea,
                  styles.basicMemoTextArea,
                  styles.horizontalInput,
                  !canEditPracticeDetails && styles.inputDisabled,
                ]}
                value={practiceTab.note}
                onChangeText={(v) => setPracticeTab((prev) => ({ ...prev, note: v }))}
                placeholder={t("practice.form.memoPlaceholder")}
                multiline
                numberOfLines={3}
                textAlignVertical="top"
                editable={!isSaving && canEditPracticeDetails}
              />
            </View>

            {/* 画像 */}
            <View style={[styles.field, styles.fieldCompact]}>
              {canUploadImage(isPremium) ? (
                <ImageUploader
                  existingImages={existingImages}
                  onImagesChange={handleImagesChange}
                  maxImages={3}
                  disabled={isSaving || !canEditPracticeDetails}
                  label={t("practice.form.imagesLabel")}
                />
              ) : (
                <PremiumBadge feature="image_upload" />
              )}
            </View>
          </View>
        )}

        {activeTab === "log" && (
          <View style={styles.form}>
            {/* 編集権限なし (チーム練習の非管理者かつ非作成者) の場合は読み取り専用にする。
                練習タブと同じバナーをタブ切替後も表示し続ける (タブ切替でメッセージが
                消えると、なぜ入力できないか分からなくなるため)。
                canEditPracticeLogs は旧ロジック (admin/owner 判定) を維持しており、
                この画面固有の閲覧専用バナー表示条件は Sprint Contract 2 以前と同一。 */}
            {!canEditPracticeLogs && (
              <View style={styles.guardMessage}>
                <Text style={styles.guardMessageText}>
                  {t("forms.tabModal.practiceEditRestricted")}
                </Text>
              </View>
            )}

            {/* メニューセクション */}
            <View style={styles.menuSection}>
              {(() => {
                const menu = menus[activeMenuIndex];
                const index = activeMenuIndex;
                return (
                  <ItemTabs
                    count={menus.length}
                    activeIndex={activeMenuIndex}
                    onSelect={setActiveMenuIndex}
                    onAdd={canEditPracticeLogs ? addMenu : undefined}
                    addLabel={t("forms.practiceLog.addMenu")}
                    onRemove={
                      canEditPracticeLogs
                        ? (i) => {
                            const target = menus[i];
                            if (target) removeMenu(target.id);
                          }
                        : undefined
                    }
                    shouldConfirmRemove={(i) => {
                      const target = menus[i];
                      return (
                        !!target &&
                        hasPracticeMenuData(target, pendingVideoAssetRef.current.has(target.id))
                      );
                    }}
                    label={(i) => t("practice.details.menuNumber", { n: i + 1 })}
                    accent="green"
                    disabled={isSaving}
                    testID="practicelog-item-tabs"
                  >
                    {menu != null && (
                      <View key={menu.id}>
                  {/* タグ + テンプレートから作成 */}
                  <View style={styles.menuField}>
                    <View style={styles.tagRowHeader}>
                      <Text style={styles.label}>{t("practice.form.tagsLabel")}</Text>
                      <Pressable
                        style={styles.templateButton}
                        onPress={() => setShowTemplateSelectModal(true)}
                        disabled={isSaving || !canEditPracticeLogs}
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
                      onPress={() => openTagSelectModal(index)}
                      onRemove={(tagId) =>
                        updateMenu(menu.id, "tags", menu.tags.filter((tg) => tg.id !== tagId))
                      }
                      disabled={isSaving || !canEditPracticeLogs}
                    />
                  </View>

                  {/* 種目 (泳法チップ + カテゴリチップを1ラベルの下に連続表示。レースレコードタブと同じUI) */}
                  <View style={styles.menuField}>
                    <StyleCategoryChips
                      style={menu.style}
                      swimCategory={menu.swimCategory}
                      onChangeStyle={(v) => updateMenu(menu.id, "style", v)}
                      onChangeCategory={(v) => updateMenu(menu.id, "swimCategory", v)}
                      disabled={isSaving || !canEditPracticeLogs}
                    />
                  </View>

                  {/* 距離 (プリセットチップ + その他で直接入力) */}
                  <View style={styles.menuField}>
                    <Text style={styles.label}>
                      {t("practice.form.distanceLabel")} <Text style={styles.required}>*</Text>
                    </Text>
                    <DistanceChips
                      value={menu.distance}
                      onChange={(v) => updateMenu(menu.id, "distance", v)}
                      disabled={isSaving || !canEditPracticeLogs}
                      testID="practice-distance"
                    />
                  </View>

                  {/* 本数・セット数 (ステッパー) */}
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
                        disabled={isSaving || !canEditPracticeLogs}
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
                        disabled={isSaving || !canEditPracticeLogs}
                        accessibilityLabel={t("practice.form.setsLabel")}
                        testID="practice-set-count"
                      />
                    </View>
                  </View>

                  {/* サークル (分: step1 / 秒: step10, max59) */}
                  <View style={styles.row}>
                    <View style={styles.fieldHalf}>
                      <Text style={styles.label}>{t("practice.form.circleMinLabel")}</Text>
                      <NumberStepper
                        value={menu.circleMin}
                        onChange={(v) => updateMenu(menu.id, "circleMin", v)}
                        min={0}
                        step={1}
                        placeholder="1"
                        disabled={isSaving || !canEditPracticeLogs}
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
                        disabled={isSaving || !canEditPracticeLogs}
                        accessibilityLabel={t("practice.form.circleSecLabel")}
                        testID="practice-circle-sec"
                      />
                    </View>
                  </View>

                  {/* タイム入力ボタン */}
                  <View style={styles.menuField}>
                    <Text style={styles.label}>{t("practice.details.timeLabel")}</Text>
                    <Pressable
                      style={styles.timeButton}
                      onPress={() => handleTimeInput(menu.id)}
                      disabled={isSaving || !canEditPracticeLogs}
                    >
                      <Feather name="clock" size={16} color="#374151" />
                      <Text style={styles.timeButtonText}>
                        {timesInGrid(menu) && timesInGrid(menu).length > 0
                          ? t("practice.form.editTimes", { count: countEnteredPracticeTimes(timesInGrid(menu)) })
                          : t("practice.form.inputTimes")}
                      </Text>
                    </Pressable>
                  </View>

                  {/* 既存タイム表示 */}
                  {timesInGrid(menu) && timesInGrid(menu).length > 0 && (
                    <View style={styles.timesContainer}>
                      <Text style={styles.timesLabel}>{t("practice.form.registeredTimes")}</Text>
                      <View style={styles.timesTable}>
                        {Array.from({ length: Number(menu.sets) || 1 }, (_, setIndex) => {
                          const setNumber = setIndex + 1;
                          const setTimes = timesInGrid(menu).filter(
                            (ti) => ti.setNumber === setNumber && ti.time > 0,
                          );
                          const setFastest =
                            setTimes.length > 0 ? Math.min(...setTimes.map((ti) => ti.time)) : 0;
                          const setAverage =
                            setTimes.length > 0
                              ? setTimes.reduce((sum, ti) => sum + ti.time, 0) / setTimes.length
                              : 0;
                          return (
                            <View key={setNumber} style={styles.setRow}>
                              <Text style={styles.setLabel}>
                                {t("practice.modal.setLabel", { n: setNumber })}
                              </Text>
                              <View style={styles.setTimes}>
                                {Array.from(
                                  { length: Number(menu.reps) || 1 },
                                  (__, repIndex) => {
                                    const repNumber = repIndex + 1;
                                    const time = timesInGrid(menu).find(
                                      (ti) =>
                                        ti.setNumber === setNumber && ti.repNumber === repNumber,
                                    );
                                    const isFastest =
                                      time && time.time > 0 && time.time === setFastest;
                                    return (
                                      <View key={repNumber} style={styles.timeCell}>
                                        <Text style={styles.timeCellLabel}>
                                          {t("practice.modal.repLabel", { n: repNumber })}
                                        </Text>
                                        <Text
                                          style={[
                                            styles.timeCellValue,
                                            isFastest && styles.timeCellValueFastest,
                                          ]}
                                        >
                                          {time && time.time > 0 ? formatTime(time.time) : "-"}
                                        </Text>
                                      </View>
                                    );
                                  },
                                )}
                              </View>
                              {/* セット平均 (web の平均行に相当) */}
                              <View style={styles.setAvgRow}>
                                <Text style={styles.setAvgLabel}>
                                  {t("forms.practiceMenu.avgRow")}
                                </Text>
                                <Text style={styles.setAvgValue}>
                                  {setAverage > 0 ? formatTimeAverage(setAverage) : "-"}
                                </Text>
                              </View>
                            </View>
                          );
                        })}
                        {/* 全体平均・全体最速 (web と同じサマリー行) */}
                        {(() => {
                          const allValidTimes = timesInGrid(menu).filter((ti) => ti.time > 0);
                          const overallAverage =
                            allValidTimes.length > 0
                              ? allValidTimes.reduce((sum, ti) => sum + ti.time, 0) /
                                allValidTimes.length
                              : 0;
                          const overallFastest =
                            allValidTimes.length > 0
                              ? Math.min(...allValidTimes.map((ti) => ti.time))
                              : 0;
                          return (
                            <View style={styles.overallSummary}>
                              <View style={styles.overallRow}>
                                <Text style={styles.overallLabel}>
                                  {t("forms.practiceMenu.overallAvg")}
                                </Text>
                                <Text style={styles.overallValue}>
                                  {overallAverage > 0 ? formatTimeAverage(overallAverage) : "-"}
                                </Text>
                              </View>
                              <View style={styles.overallRow}>
                                <Text style={styles.overallLabel}>
                                  {t("forms.practiceMenu.overallFastest")}
                                </Text>
                                <Text style={styles.overallValue}>
                                  {overallFastest > 0 ? formatTime(overallFastest) : "-"}
                                </Text>
                              </View>
                            </View>
                          );
                        })()}
                      </View>
                    </View>
                  )}

                  {/* メモ */}
                  <View style={styles.menuField}>
                    <Text style={styles.label}>{t("practice.modal.memo")}</Text>
                    <TextInput
                      style={[
                        styles.input,
                        styles.textArea,
                        !canEditPracticeLogs && styles.inputDisabled,
                      ]}
                      value={menu.note}
                      onChangeText={(text) => updateMenu(menu.id, "note", text)}
                      placeholder={t("practice.form.memoPlaceholder")}
                      placeholderTextColor="#9CA3AF"
                      multiline
                      numberOfLines={4}
                      textAlignVertical="top"
                      editable={!isSaving && canEditPracticeLogs}
                    />
                  </View>

                  {/* 動画 (メニュー単位で既存動画パスを保持。web と同じ構造) */}
                  <View style={styles.menuField}>
                    <Text style={styles.label}>{t("practice.form.videoLabel")}</Text>
                    <VideoUploader
                      type="practice-log"
                      id={menu.existingLogId}
                      existingVideoPath={menu.videoPath ?? null}
                      existingThumbnailPath={menu.videoThumbnailPath ?? null}
                      isPremium={isPremium}
                      disabled={isSaving || !canEditPracticeLogs}
                      onUploadComplete={(vPath, tPath) => {
                        // VideoUploader 側の disabled でボタン自体は非表示だが、id 付与後の
                        // 保留動画自動アップロード effect は disabled を見ないため、
                        // 二重防御として menus state への反映もここで止める。
                        if (!canEditPracticeLogs) return;
                        setMenus((prev) =>
                          prev.map((m) =>
                            m.id === menu.id
                              ? { ...m, videoPath: vPath, videoThumbnailPath: tPath }
                              : m,
                          ),
                        );
                      }}
                      onDelete={() => {
                        if (!canEditPracticeLogs) return;
                        setMenus((prev) =>
                          prev.map((m) =>
                            m.id === menu.id
                              ? { ...m, videoPath: null, videoThumbnailPath: null }
                              : m,
                          ),
                        );
                      }}
                      onPendingVideoAsset={(asset) => {
                        if (!canEditPracticeLogs) return;
                        if (asset) {
                          pendingVideoAssetRef.current.set(menu.id, asset);
                        } else {
                          pendingVideoAssetRef.current.delete(menu.id);
                        }
                        syncPendingVideoCount();
                      }}
                    />
                  </View>
                    </View>
                  )}
                  </ItemTabs>
                );
              })()}
            </View>

            {/* タグ選択モーダル */}
            <TagSelectModal
              visible={showTagSelectModal}
              onClose={() => setShowTagSelectModal(false)}
              onClosed={handleTagSelectModalClosed}
              selectedTags={menus[activeMenuIndex]?.tags || []}
              availableTags={availableTags}
              onTagsChange={handleTagsChange}
              onCreateTag={openTagCreateModal}
              onEditTag={openTagEditModal}
              onDeleteTag={(tag) => handleDeleteTag(tag.id)}
            />

            {/* タグ管理モーダル */}
            <TagManageModal
              visible={showTagManageModal}
              onClose={closeTagManageModal}
              onClosed={handleTagManageModalClosed}
              tag={editingTag}
              onSave={handleSaveTag}
              onDelete={handleDeleteTag}
            />
          </View>
        )}
      </ScrollView>

      {/* テンプレート選択モーダル */}
      <PracticeLogTemplateSelectModal
        visible={showTemplateSelectModal}
        onClose={() => setShowTemplateSelectModal(false)}
        onSelect={handleTemplateSelect}
        onManage={() => {
          setShowTemplateSelectModal(false);
          navigation.navigate("PracticeLogTemplates");
        }}
      />

      {/* テンプレート名入力モーダル (テンプレートとして保存) */}
      <Modal
        visible={showTemplateSaveModal}
        transparent
        animationType="fade"
        onRequestClose={() => setShowTemplateSaveModal(false)}
      >
        <View style={styles.templateModalOverlay}>
          <Pressable
            style={StyleSheet.absoluteFill}
            onPress={() => setShowTemplateSaveModal(false)}
          />
          <View style={styles.templateModal}>
            <Text style={styles.templateModalTitle}>
              {t("forms.practiceLog.templateSaveTitle")}
            </Text>
            <Text style={styles.label}>{t("forms.practiceLog.templateNameLabel")}</Text>
            <TextInput
              style={styles.input}
              value={templateName}
              onChangeText={setTemplateName}
              placeholder={t("forms.practiceLog.templateNamePlaceholder")}
              placeholderTextColor="#9CA3AF"
              autoFocus
              editable={!isSavingTemplate}
            />
            <View style={styles.templateModalActions}>
              <Pressable
                style={styles.templateModalCancel}
                onPress={() => setShowTemplateSaveModal(false)}
                disabled={isSavingTemplate}
              >
                <Text style={styles.templateModalCancelText}>
                  {t("forms.practiceLog.cancel")}
                </Text>
              </Pressable>
              <Pressable
                style={[
                  styles.templateModalSave,
                  (!templateName.trim() || isSavingTemplate) && styles.buttonDisabled,
                ]}
                onPress={() => void handleTemplateSave()}
                disabled={!templateName.trim() || isSavingTemplate}
              >
                {isSavingTemplate ? (
                  <ActivityIndicator size="small" color="#FFFFFF" />
                ) : (
                  <Text style={styles.templateModalSaveText}>
                    {t("forms.practiceLog.save")}
                  </Text>
                )}
              </Pressable>
            </View>
          </View>
        </View>
      </Modal>

      {/* 保存ボタン (画面下部固定) */}
      <SafeAreaView edges={["bottom"]} style={styles.footer}>
        {/* テンプレートとして保存 (新規作成時のみ。web と同じ) */}
        {!isEditMode && activeTab === "log" && (
          <Pressable
            style={styles.templateCheckboxRow}
            onPress={handleToggleSaveAsTemplate}
            disabled={isSaving}
            accessibilityRole="checkbox"
            accessibilityState={{ checked: saveAsTemplate }}
          >
            <View style={[styles.checkbox, saveAsTemplate && styles.checkboxChecked]}>
              {saveAsTemplate && <Feather name="check" size={13} color="#FFFFFF" />}
            </View>
            <Text style={styles.templateCheckboxLabel}>
              {t("forms.practiceLog.saveAsTemplate")}
            </Text>
          </Pressable>
        )}
        <View style={styles.footerButtonRow}>
          {prevTab && (
            <Pressable
              style={[styles.outlineButton, isSaving && styles.buttonDisabled]}
              onPress={() => setActiveTab(prevTab)}
              disabled={isSaving}
              testID="practice-tab-form-back"
            >
              <Text
                style={styles.outlineButtonText}
                numberOfLines={1}
                adjustsFontSizeToFit
                minimumFontScale={0.8}
              >
                {t("forms.tabModal.back")}
              </Text>
            </Pressable>
          )}
          <Pressable
            style={[
              nextTab ? styles.outlineButton : styles.saveButton,
              (isSaving || !canEditPracticeLogs) && styles.buttonDisabled,
            ]}
            onPress={handleSave}
            disabled={isSaving || !canEditPracticeLogs}
            testID="practice-tab-form-save"
          >
            {isSaving ? (
              <ActivityIndicator size="small" color={nextTab ? "#2563EB" : "#FFFFFF"} />
            ) : (
              <Text
                style={nextTab ? styles.outlineButtonText : styles.saveButtonText}
                numberOfLines={1}
                adjustsFontSizeToFit
                minimumFontScale={0.8}
              >
                {t("forms.tabModal.saveAndClose")}
              </Text>
            )}
          </Pressable>
          {nextTab && (
            <Pressable
              style={[styles.saveButton, isSaving && styles.buttonDisabled]}
              onPress={() => setActiveTab(nextTab)}
              disabled={isSaving}
              testID="practice-tab-form-next"
            >
              <Text
                style={styles.saveButtonText}
                numberOfLines={1}
                adjustsFontSizeToFit
                minimumFontScale={0.8}
              >
                {t("forms.tabModal.next")}
              </Text>
            </Pressable>
          )}
        </View>
      </SafeAreaView>
    </FormKeyboardAvoidingView>
  );
};

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: "#FFFFFF",
  },
  scrollView: {
    flex: 1,
  },
  scrollContent: {
    padding: 16,
    paddingBottom: 32,
  },
  form: {
    gap: 20,
  },
  formCompact: {
    gap: 14,
  },
  field: {
    gap: 8,
  },
  fieldCompact: {
    gap: 4,
  },
  horizontalField: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
  },
  horizontalLabel: {
    width: 56,
  },
  horizontalInput: {
    flex: 1,
  },
  menuField: {
    gap: 8,
    marginBottom: 16,
  },
  label: {
    fontSize: 14,
    fontWeight: "600",
    color: "#374151",
  },
  required: {
    color: "#EF4444",
  },
  input: {
    backgroundColor: "#FFFFFF",
    borderWidth: 1,
    borderColor: "#D1D5DB",
    borderRadius: 8,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 16,
    color: "#111827",
  },
  inputCompact: {
    paddingVertical: 8,
  },
  textArea: {
    minHeight: 100,
    paddingTop: 12,
  },
  basicMemoTextArea: {
    minHeight: 80,
  },
  inputDisabled: {
    backgroundColor: "#F3F4F6",
    color: "#9CA3AF",
  },
  guardMessage: {
    backgroundColor: "#FFFBEB",
    borderRadius: 8,
    borderWidth: 1,
    borderColor: "#FDE68A",
    padding: 16,
    marginBottom: 8,
  },
  guardMessageText: {
    fontSize: 14,
    color: "#92400E",
    textAlign: "center",
  },
  row: {
    flexDirection: "row",
    gap: 12,
  },
  fieldThird: {
    flex: 1,
    gap: 8,
    marginBottom: 16,
  },
  fieldHalf: {
    flex: 1,
    gap: 8,
    marginBottom: 16,
  },
  menuSection: {
    gap: 16,
  },
  addButton: {
    backgroundColor: "#2563EB",
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 8,
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
  },
  addButtonText: {
    color: "#FFFFFF",
    fontSize: 14,
    fontWeight: "600",
  },
  menuItemHeader: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    marginBottom: 16,
  },
  menuNumber: {
    fontSize: 16,
    fontWeight: "600",
    color: "#374151",
  },
  removeButton: {
    padding: 4,
  },
  timeButton: {
    backgroundColor: "#F3F4F6",
    borderWidth: 1,
    borderColor: "#D1D5DB",
    borderRadius: 8,
    paddingVertical: 12,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 6,
  },
  timeButtonText: {
    fontSize: 14,
    color: "#374151",
    fontWeight: "500",
  },
  timesContainer: {
    marginTop: 8,
    marginBottom: 16,
  },
  timesLabel: {
    fontSize: 12,
    fontWeight: "600",
    color: "#6B7280",
    marginBottom: 8,
  },
  timesTable: {
    gap: 12,
  },
  setRow: {
    backgroundColor: "#F9FAFB",
    borderRadius: 8,
    padding: 12,
    gap: 8,
  },
  setLabel: {
    fontSize: 14,
    fontWeight: "600",
    color: "#111827",
  },
  setTimes: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 8,
  },
  timeCell: {
    backgroundColor: "#FFFFFF",
    borderRadius: 4,
    padding: 8,
    minWidth: 80,
    alignItems: "center",
  },
  timeCellLabel: {
    fontSize: 10,
    color: "#6B7280",
    marginBottom: 4,
  },
  timeCellValue: {
    fontSize: 14,
    fontWeight: "600",
    color: "#111827",
  },
  timeCellValueFastest: {
    color: "#2563EB",
  },
  errorBanner: {
    backgroundColor: "#FEE2E2",
    borderLeftWidth: 3,
    borderLeftColor: "#EF4444",
    padding: 12,
    marginHorizontal: 16,
    marginTop: 8,
    borderRadius: 4,
  },
  errorBannerText: {
    fontSize: 13,
    color: "#B91C1C",
  },
  footer: {
    padding: 16,
    backgroundColor: "#FFFFFF",
    borderTopWidth: 1,
    borderTopColor: "#E5E7EB",
  },
  footerButtonRow: {
    flexDirection: "row",
    gap: 12,
  },
  saveButton: {
    flex: 1,
    backgroundColor: "#2563EB",
    paddingVertical: 14,
    borderRadius: 8,
    alignItems: "center",
    justifyContent: "center",
  },
  saveButtonText: {
    fontSize: 16,
    fontWeight: "600",
    color: "#FFFFFF",
  },
  outlineButton: {
    flex: 1,
    backgroundColor: "#FFFFFF",
    borderWidth: 1,
    borderColor: "#2563EB",
    paddingVertical: 14,
    borderRadius: 8,
    alignItems: "center",
    justifyContent: "center",
  },
  outlineButtonText: {
    fontSize: 16,
    fontWeight: "600",
    color: "#2563EB",
  },
  buttonDisabled: {
    opacity: 0.6,
  },

  // 場所サジェスト
  placeSuggestions: {
    backgroundColor: "#FFFFFF",
    borderWidth: 1,
    borderColor: "#E5E7EB",
    borderRadius: 8,
    overflow: "hidden",
  },
  placeSuggestionItem: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    paddingHorizontal: 12,
    paddingVertical: 10,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: "#F3F4F6",
  },
  placeSuggestionText: {
    fontSize: 14,
    color: "#374151",
    flex: 1,
  },

  // タグ行 (テンプレートボタン付き)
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

  // セット平均・全体サマリー
  setAvgRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    marginTop: 8,
    paddingTop: 8,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: "#E5E7EB",
  },
  setAvgLabel: {
    fontSize: 12,
    fontWeight: "600",
    color: "#6B7280",
  },
  setAvgValue: {
    fontSize: 14,
    fontWeight: "600",
    color: "#111827",
  },
  overallSummary: {
    backgroundColor: "#EFF6FF",
    borderRadius: 8,
    padding: 12,
    gap: 8,
  },
  overallRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
  },
  overallLabel: {
    fontSize: 13,
    fontWeight: "600",
    color: "#1E40AF",
  },
  overallValue: {
    fontSize: 15,
    fontWeight: "700",
    color: "#1E40AF",
  },

  // テンプレート保存チェックボックス
  templateCheckboxRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    marginBottom: 12,
  },
  checkbox: {
    width: 20,
    height: 20,
    borderRadius: 4,
    borderWidth: 1,
    borderColor: "#D1D5DB",
    backgroundColor: "#FFFFFF",
    alignItems: "center",
    justifyContent: "center",
  },
  checkboxChecked: {
    backgroundColor: "#16A34A",
    borderColor: "#16A34A",
  },
  templateCheckboxLabel: {
    fontSize: 14,
    color: "#374151",
  },

  // テンプレート名入力モーダル
  templateModalOverlay: {
    flex: 1,
    backgroundColor: "rgba(0, 0, 0, 0.4)",
    justifyContent: "center",
    alignItems: "center",
    padding: 16,
  },
  templateModal: {
    backgroundColor: "#FFFFFF",
    borderRadius: 12,
    padding: 16,
    width: "100%",
    maxWidth: 400,
    gap: 8,
  },
  templateModalTitle: {
    fontSize: 17,
    fontWeight: "600",
    color: "#111827",
    marginBottom: 8,
  },
  templateModalActions: {
    flexDirection: "row",
    justifyContent: "flex-end",
    gap: 12,
    marginTop: 12,
  },
  templateModalCancel: {
    paddingHorizontal: 16,
    paddingVertical: 10,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: "#D1D5DB",
    backgroundColor: "#FFFFFF",
  },
  templateModalCancelText: {
    fontSize: 14,
    fontWeight: "600",
    color: "#374151",
  },
  templateModalSave: {
    paddingHorizontal: 20,
    paddingVertical: 10,
    borderRadius: 8,
    backgroundColor: "#16A34A",
    alignItems: "center",
    justifyContent: "center",
  },
  templateModalSaveText: {
    fontSize: 14,
    fontWeight: "600",
    color: "#FFFFFF",
  },
});
