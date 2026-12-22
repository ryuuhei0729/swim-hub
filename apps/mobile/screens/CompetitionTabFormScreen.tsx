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
  Switch,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { useRoute, useNavigation, usePreventRemove, RouteProp } from "@react-navigation/native";
import type { NativeStackNavigationProp } from "@react-navigation/native-stack";
import { format, parseISO, isValid, isBefore } from "date-fns";
import { useQueryClient } from "@tanstack/react-query";
import { invalidateCalendarAfterSave } from "@/hooks/dayDetailQueries";
import { Feather, Ionicons } from "@expo/vector-icons";
import { useTranslation } from "react-i18next";
import { useToast } from "@/providers/ToastProvider";
import { hasPendingAchievementPrompt, requestStoreReviewOnce } from "@/lib/storeReview";
import { useAuth } from "@/contexts/AuthProvider";
import { FormKeyboardAvoidingView } from "@/components/forms/FormKeyboardAvoidingView";
import {
  useCreateCompetitionMutation,
  useUpdateCompetitionMutation,
  useCreateRecordMutation,
  useUpdateRecordMutation,
  useDeleteRecordMutation,
  useReplaceSplitTimesMutation,
  useBestTimesQuery,
} from "@apps/shared/hooks/queries/records";
import { useUserQuery } from "@apps/shared/hooks/queries/user";
import { teamKeys } from "@apps/shared/hooks/queries/keys";
import { useTeamMembersQuery } from "@apps/shared/hooks/queries/teams";
import { EntryAPI } from "@apps/shared/api/entries";
import { RecordAPI } from "@apps/shared/api/records";
import { StyleAPI } from "@apps/shared/api/styles";
import { CompetitionAPI } from "@apps/shared/api/competitions";
import { UserFacingError, toUserFacingMessage } from "@apps/shared/utils/userFacingError";
import { isNetworkError } from "@apps/shared/utils/networkError";
import { createOrUpdateById } from "@apps/shared/utils/idempotentWrite";
import { useIOSCalendarSync } from "@/hooks/useIOSCalendarSync";
import { LoadingSpinner } from "@/components/layout/LoadingSpinner";
import { ErrorView } from "@/components/layout/ErrorView";
import { ImageUploader, ImageFile, ExistingImage } from "@/components/shared/ImageUploader";
import { PremiumBadge } from "@/components/shared/PremiumBadge";
import { CompetitionBasicFields } from "@/components/competitions/CompetitionBasicFields";
import { WaPointsInfoTooltip } from "@/components/ui/WaPointsInfoTooltip";
import { VideoUploader } from "@/components/shared/VideoUploader";
import { FormTabBar, FormTab } from "@/components/forms/FormTabBar";
import { ItemTabs } from "@/components/forms/ItemTabs";
import { StyleChipSelector } from "@/components/forms/StyleChipSelector";
import { getStyleOption, canRelay } from "@/components/besttime/styleOptions";
import { isStyleValidForPool } from "@swim-hub/shared/utils/bestTimeInputGrid";
import { toStyleCode } from "@apps/shared/utils/swimStyles";
import { LapTimeDisplay, getBestTimeForEntry } from "@/components/records";
import { withGoalSplit } from "@/utils/lapTimeCalculator";
import { formatBestTimeBadgeText } from "@/components/records/bestTimeForEntry";
import {
  uploadImagesViaApi,
  deleteImages,
  resolveGalleryImages,
  mergeImagePaths,
} from "@/utils/imageUpload";
import { randomUUID } from "expo-crypto";
import { uploadVideo } from "@/utils/videoUpload";
import { checkIsPremium, canUploadImage } from "@swim-hub/shared/utils/premium";
import { FREE_PLAN_LIMITS } from "@swim-hub/shared/constants/premium";
import { parseTimeFlexible, formatTimeBest } from "@apps/shared/utils/time";
import { findGoalTargetTime } from "@apps/shared/utils/goalTarget";
import { useGoalTargetsQuery } from "@apps/shared/hooks/queries/goalTargets";
import { GoalTargetBadge } from "@/components/records/GoalTargetBadge";
import {
  parseReactionTimeInput,
  isReactionTimeInRange,
  toReactionTimeValue,
} from "@apps/shared/utils/reactionTime";
import {
  hasUnsavedChanges,
  isEntryTabVisible,
  diffRecordDraft,
  isDefaultUntouchedEntry,
  getTabNavAdjacency,
  mergeEntriesIntoRecords,
  resolveSaveReturnTarget,
  findLinkedRowDraftId,
  hasRecordInput,
  hasRecordInputBesidesTime,
} from "@/utils/tabFormUtils";
import { resolveEntryMutations } from "@/utils/entryMutations";
import type { ResolveExistingEntry, ResolveFormEntry } from "@/utils/entryMutations";
import { resolveInitialEntryTabIndex } from "@/utils/entryTabIndex";
import { countBillableSplitTimes, limitSplitTimesForFreePlan } from "@/utils/splitTimeLimit";
import {
  buildTimerHandoffRecordInput,
  mergeTimerHandoffNote,
  narrowStylesByRaceDistance,
  type TimerHandoff,
} from "@/lib/timerHandoff/applyTimerHandoff";
import { consumeTimerHandoff, fetchTimerHandoff } from "@/lib/timerHandoff/api";
import {
  clearCompetitionFormDraft,
  loadCompetitionFormDraft,
  type CompetitionFormDraft,
  saveCompetitionFormDraft,
} from "@/lib/timerHandoff/competitionFormDraft";
import {
  parseCompetitionFormDraftForm,
  type CompetitionFormDraftForm,
  type DraftEntryRow,
  type DraftRecordRow,
  type DraftSplitTime,
} from "@/lib/timerHandoff/competitionFormDraftForm";
import { openTimerMeasure } from "@/lib/timerHandoff/openTimerApp";
import type { MainStackParamList } from "@/navigation/types";
import type { Style, PoolType, RecordInsert } from "@apps/shared/types";

type CompetitionTabFormRouteProp = RouteProp<MainStackParamList, "CompetitionTabForm">;
type CompetitionTabFormNavigationProp = NativeStackNavigationProp<MainStackParamList>;

type CompetitionTab = "competition" | "entry" | "record";

// タブラベルの i18n キー。タブ一覧 (visibleTabs) から FormTabBar 用の配列を組み立てる
// ときだけ使う。
const COMPETITION_TAB_LABEL_KEYS: Record<CompetitionTab, string> = {
  competition: "competition.form.tabCompetition",
  entry: "competition.form.tabEntry",
  record: "competition.form.tabRecord",
};

// ---- エントリー行 / スプリットタイム / レースレコード行 ----
// 形は SwimHub Timer 計測中の下書き (competitionFormDraftForm) と共有する。
// RecordDraftRow.videoPath は既存動画パス (編集時に表示・削除・差し替え可能にする)。
// 受け渡しの動画 (#51/#52) のプレビューにも使う。
type EntryDraftRow = DraftEntryRow;
type SplitTimeData = DraftSplitTime;
type RecordDraftRow = DraftRecordRow;

/** 水路で選べる種目だけに絞る (長水路は 25m と 100m 個人メドレーを除く) */
function stylesForPool(styles: Style[], poolType: number): Style[] {
  return poolType === 1 ? styles.filter((s) => isStyleValidForPool(s.id, 1)) : styles;
}

/** 自動で入った既定の種目のまま、何も入力していない新しい記録行か (長水路への切り替えで黙って差し替えてよい行) */
function isUntouchedDefaultRecord(r: RecordDraftRow, defaultStyleId: string): boolean {
  return (
    r.styleId === defaultStyleId &&
    !r.existingRecordId &&
    r.time === 0 &&
    r.timeDisplayValue.trim() === "" &&
    r.note.trim() === "" &&
    r.reactionTime.trim() === "" &&
    r.splitTimes.length === 0 &&
    !r.isRelaying
  );
}

/**
 * 新しい行の既定の種目: 50m 自由形 (短水路・長水路のどちらでも行う)。無ければ、その水路で選べる最初の種目
 * (web の findDefaultStyleId と同じ)。25m 種目・100m 個人メドレーは長水路で既定にしない
 */
function findDefaultStyle(styles: Style[], poolType: number): Style | undefined {
  const fifty = styles.find((s) => s.distance === 50 && toStyleCode(s.style) === "Fr");
  return fifty ?? stylesForPool(styles, poolType)[0] ?? styles[0];
}

function createEmptyEntry(): EntryDraftRow {
  return {
    draftId: `entry-${Date.now()}-${Math.random()}`,
    styleId: "",
    entryTime: 0,
    entryTimeDisplayValue: "",
    note: "",
    isRelaying: false,
  };
}

function createEmptyRecord(): RecordDraftRow {
  return {
    draftId: `record-${Date.now()}-${Math.random()}`,
    styleId: "",
    time: 0,
    timeDisplayValue: "",
    isRelaying: false,
    splitTimes: [],
    note: "",
    reactionTime: "",
    videoPath: null,
    videoThumbnailPath: null,
  };
}

/**
 * 大会タブ統合フォーム画面（個人フロー）
 *
 * 3タブ構成: 「大会」「エントリー」「レースレコード」
 * - エントリータブは大会日付が未来のときのみ表示
 * - 新規作成: 全タブを自由入力 → 画面下部「保存」で一括コミット
 * - 編集: 親が既存 ID を持つ。子の差分計算を resolveEntryMutations で実施
 * - 保存の原子性: 親INSERT成功後に子INSERT失敗 → 編集モードへ遷移してエラー表示
 * - beforeRemove: 未保存変更があれば破棄確認アラート
 */
export const CompetitionTabFormScreen: React.FC = () => {
  const route = useRoute<CompetitionTabFormRouteProp>();
  const navigation = useNavigation<CompetitionTabFormNavigationProp>();
  const {
    competitionId: initialCompetitionId,
    date: initialDateParam,
    teamId,
    initialTab,
    targetEntryId,
    origin,
    timerHandoffId,
    timerDraftRequestId,
  } = route.params;
  const { supabase, user: authUser, subscription, getAccessToken, refreshSubscription } = useAuth();
  const isPremium = checkIsPremium(subscription);
  const queryClient = useQueryClient();
  const { t } = useTranslation();
  const toast = useToast();

  // ---- 大会ID (新規作成後に取得) ----
  const [resolvedCompetitionId, setResolvedCompetitionId] = useState<string | undefined>(
    initialCompetitionId,
  );
  const isEditMode = !!resolvedCompetitionId;

  // ---- 大会の所有者・所属チーム (編集権限判定用) ----
  // route.params.teamId は TeamCompetitionList からの遷移時のみ渡され、
  // useDayDetailHandlers.handleEditRecord からの遷移では渡らない。そのため
  // 既存データ取得時に competitions.team_id (source of truth) で上書きする。
  // handleSave 以降はこの competitionTeamId を唯一の参照先とし、route.params.teamId を
  // 直接参照しない (新規作成モードでは競技データ未取得のためこの初期値がそのまま使われる)。
  const [competitionTeamId, setCompetitionTeamId] = useState<string | null>(teamId ?? null);

  // ---- 大会タブ state ----
  const [date, setDate] = useState(initialDateParam || format(new Date(), "yyyy-MM-dd"));
  const [endDate, setEndDate] = useState("");
  const [title, setTitle] = useState("");
  const [place, setPlace] = useState("");
  const [poolType, setPoolType] = useState<number>(0);
  // Timer 連携の非同期処理 (依存配列に水路を入れたくない effect) から最新の水路を読むための ref
  const poolTypeRef = useRef(poolType);
  poolTypeRef.current = poolType;
  const [competitionNote, setCompetitionNote] = useState("");
  const [competitionErrors, setCompetitionErrors] = useState<Record<string, string>>({});

  // ---- 場所サジェスト (過去に使った大会の場所。web CompetitionTabModal と同じ取得元) ----
  const [placeSuggestions, setPlaceSuggestions] = useState<string[]>([]);
  useEffect(() => {
    const api = new CompetitionAPI(supabase);
    api.getUniqueCompetitionPlaces().then(setPlaceSuggestions).catch(() => {});
  }, [supabase]);

  // ---- 画像 state ----
  const [newImageFiles, setNewImageFiles] = useState<ImageFile[]>([]);
  const [deletedImageIds, setDeletedImageIds] = useState<string[]>([]);
  const [existingImages, setExistingImages] = useState<ExistingImage[]>([]);
  // 保存用の生パス一覧（表示専用の resolveGalleryImages 結果は署名URL取得に失敗した
  // パスを除外するため、保存に使う image_paths はこちらを source of truth とする）
  const [savedImagePaths, setSavedImagePaths] = useState<string[]>([]);
  const handleImagesChange = useCallback((newFiles: ImageFile[], deletedIds: string[]) => {
    setNewImageFiles(newFiles);
    setDeletedImageIds(deletedIds);
  }, []);

  // ---- 新規作成モードの初期エントリー/レコード (state と snapshot で同一参照を共有する) ----
  // 別々に createEmptyEntry()/createEmptyRecord() を呼ぶと draftId (Date.now()+Math.random())
  // が毎回異なり、無変更でも hasUnsavedChanges の JSON 比較が常に changed=true になってしまう。
  const initialEntriesRef = useRef<EntryDraftRow[]>([createEmptyEntry()]);
  const initialRecordsRef = useRef<RecordDraftRow[]>([createEmptyRecord()]);

  // ---- エントリータブ state ----
  const [entries, setEntries] = useState<EntryDraftRow[]>(initialEntriesRef.current);
  const [activeEntryIndex, setActiveEntryIndex] = useState(0);
  const [swimStyles, setSwimStyles] = useState<Style[]>([]);
  const [loadingStyles, setLoadingStyles] = useState(true);
  const [entryErrors, setEntryErrors] = useState<Record<string, string>>({});

  // ---- レースレコードタブ state ----
  const [records, setRecords] = useState<RecordDraftRow[]>(initialRecordsRef.current);
  const [activeRecordIndex, setActiveRecordIndex] = useState(0);
  // スプリットタイムの距離欄を編集中は表示順を固定する (編集完了 = blur 後に距離昇順へ再整列)。
  // 編集中に生の distance 値で毎キー入力ごと再ソートすると、入力中の行が別の位置へ
  // ジャンプしてキーボードの外へ出てしまう不具合を防ぐ。
  const [frozenSplitOrder, setFrozenSplitOrder] = useState<number[] | null>(null);
  const [recordErrors, setRecordErrors] = useState<Record<string, string>>({});
  // 動画保留 (record.draftId → asset)
  // 配列 index キーだとレコード削除で index がずれ、動画の消失/誤添付が起きるため
  // PracticeTabFormScreen (menu.id キー) と同じく安定 ID で管理する
  const pendingVideoAssetRef = useRef<Map<string, { uri: string; mimeType?: string }>>(
    new Map(),
  );
  // 保留動画の有無 (shouldPreventRemove 用のリアクティブなミラー)。
  // pendingVideoAssetRef 自体は Map の実データ置き場として維持しつつ、
  // 件数が変わるたびにこの state も同期させることで shouldPreventRemove に反映させる。
  const [pendingVideoCount, setPendingVideoCount] = useState(0);
  const syncPendingVideoCount = useCallback(() => {
    setPendingVideoCount(pendingVideoAssetRef.current.size);
  }, []);

  // ---- タブ state ----
  // visibleTabs はタブバー・フッターの前後タブ・バリデーションの遷移先・保存対象の
  // 唯一の定義元。タブバーの表示だけを絞ると validateAll がタブバーに無いタブへ
  // setActiveTab し (どのタブも選択状態にならないままコンテンツだけが描画される)、
  // handleSave が画面に出していないタブのデータを書き込む。
  //
  // origin === "teamAdmin" (チーム管理者ビューの追加/編集導線) では大会タブのみ。
  // エントリー/記録は一覧画面の一括エントリー・一括記録・エントリー受付モーダルへ
  // 一本化した。
  // 絞り込みは origin のみに依存させ、編集権限判定 (canEditCompetitionDetails:
  // origin と実 admin 判定の AND) とは混ぜない。混ぜると非 admin のときだけ
  // タブ構成が変わるという説明できない UI になる。
  const visibleTabs = useMemo((): CompetitionTab[] => {
    if (origin === "teamAdmin") return ["competition"];
    const result: CompetitionTab[] = ["competition"];
    if (isEntryTabVisible(date)) result.push("entry");
    result.push("record");
    return result;
  }, [origin, date]);
  // エントリータブ表示制御: タブバーにエントリータブがあるとき (= 大会日付が未来で
  // かつチーム管理者ビューでない) のみ true
  const showEntryTab = visibleTabs.includes("entry");
  // レコードタブ表示制御: タブバーにレコードタブがあり、かつ大会日付が未来でないときのみ true。
  // レコードタブは未来日でもタブバーには残り (中身はガードメッセージ)、
  // チーム管理者ビューではタブごと消える。この差があるため visibleTabs の
  // 包含だけでは決まらない。
  const showRecordTab = visibleTabs.includes("record") && !isEntryTabVisible(date);
  const [activeTab, setActiveTab] = useState<CompetitionTab>(() => {
    // チーム管理者ビューは大会タブしか存在しないので initialTab を無視して固定する。
    // useState の初期化関数は初回レンダーでのみ評価されるため、ここで分岐せず
    // useEffect で後から setActiveTab すると1フレームだけ存在しないタブが
    // 選択された状態が描画される。
    if (origin === "teamAdmin") return "competition";
    const requested = initialTab ?? "competition";
    // エントリータブが非表示なのにrequested="entry"の場合は"competition"に戻す
    if (requested === "entry" && !isEntryTabVisible(initialDateParam || "")) {
      return "competition";
    }
    return requested;
  });
  const [tabErrors, setTabErrors] = useState<Partial<Record<CompetitionTab, boolean>>>({});

  // ---- ローディング ----
  const [loadingExisting, setLoadingExisting] = useState(isEditMode);
  const [isSaving, setIsSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);

  // ---- 二重送信防止 ----
  const isSubmittingRef = useRef(false);

  // ---- SwimHub Timer の受け渡し (timer-handoff) ----
  // 反映する受け渡し (#51/#52: 大会選択から / #53: 計測から戻ったとき) と、計測に行く前の下書き (#53)。
  // どちらも種目一覧と既存データの読み込みが終わってから、記録タブの行へ一度だけ反映する
  const [loadingTimerSource, setLoadingTimerSource] = useState(
    !!timerHandoffId || !!timerDraftRequestId,
  );
  const timerSourceRef = useRef<{
    handoff: TimerHandoff | null;
    draftForm: CompetitionFormDraftForm | null;
    draft: CompetitionFormDraft | null;
    /** 下書きに入っていた反映済みの受け渡し (取得できたものだけ) */
    restoredHandoffs: Record<string, TimerHandoff>;
  } | null>(null);
  const timerAppliedRef = useRef(false);
  // 反映が終わるまで (VideoUploader などが反映前の値で初期化されないよう) 読み込み中の表示にする
  const [timerApplied, setTimerApplied] = useState(!timerHandoffId && !timerDraftRequestId);
  // 受け渡しを反映した記録行 (draftId → 反映した受け渡し)。
  // バナー・種目候補の絞り込み・動画プレビューの出し分けに使う
  const [timerTargets, setTimerTargets] = useState<
    Record<
      string,
      {
        handoff: TimerHandoff;
        /** 種目が未選択のとき、この距離の種目に絞る */
        narrowDistance: number | null;
        /** Premium でないため動画を添付しない */
        videoNotAttached: boolean;
      }
    >
  >({});
  // 保存後に consume する受け渡し (記録行 draftId → handoffId)。同じ行に反映し直したら最後の 1 件だけ
  const timerLinksRef = useRef<Map<string, string>>(new Map());
  // 計測に出た行 (戻りのリンクが来たら、この画面に残っている入力へそのまま反映する)
  const pendingMeasureRef = useRef<{ requestId: string; draftId: string } | null>(null);
  // 反映にはサブスクの取得が済んでいる必要がある (Premium でないとスプリットを 3 件に切るため)
  const [subscriptionSettled, setSubscriptionSettled] = useState(
    !timerHandoffId || subscription !== null,
  );
  // この画面が持っている下書き (#53) の requestId。保存成功・破棄で消す
  const draftRequestIdRef = useRef<string | null>(null);

  // ---- 再保存で二重登録しないための ID 管理 ----
  // 低速回線では保存の途中 (記録の作成後、スプリットや動画の保存中など) で失敗したり、
  // サーバーでは保存済みなのに応答だけ戻らなかったりする。利用者が再保存したときに
  // 大会や記録がもう1件登録されないよう、新規作成する行の ID をクライアントで先に決め、
  // この画面で作成済みの行は以降の保存で更新として扱う。
  // 新規大会の ID (最初の保存で決め、再保存でも同じ ID を使う)
  const draftCompetitionIdRef = useRef<string | null>(null);
  // ドラフト行 (draftId) ごとの新規記録の ID
  const draftRecordIdsRef = useRef<Map<string, string>>(new Map());
  // この画面で作成済みの記録 (draftId → 記録 ID)
  const createdRecordIdsRef = useRef<Map<string, string>>(new Map());

  // ---- エントリー1行目に自動セットされたデフォルト種目ID (未編集判定用) ----
  const defaultEntryStyleIdRef = useRef("");

  // ---- エントリー→記録の自動引き継ぎ済み styleId (画面マウント中のみ保持) ----
  // 一度自動生成した styleId をここに記録し、ユーザーが手動削除した後にタブを
  // 再度開いても復活させない (mergeEntriesIntoRecords 参照)。state化して再レンダーを
  // 起こす必要はないので ref で保持する。
  const mergedEntryStyleIdsRef = useRef<Set<string>>(new Set());

  // ---- 保存完了フラグ (usePreventRemove 制御) ----
  // usePreventRemove(preventRemove, ...) の preventRemove は render のたびに評価される
  // ただの boolean のため、ref (isSavedRef.current 等) で持つと値を変えても再レンダーが
  // 起きず preventRemove が更新されない。state で持つことで変化が確実に再レンダーへ反映される。
  const [isSaved, setIsSaved] = useState(false);

  // フォームを開いた時点で読み込んだ自分のエントリー id (保存で消してよい範囲)
  const loadedEntryIdsRef = useRef<string[]>([]);

  // ---- 未保存変更スナップショット ----
  const snapshotRef = useRef<{
    date: string; endDate: string; title: string; place: string;
    poolType: number; note: string; entries: EntryDraftRow[]; records: RecordDraftRow[];
  } | null>(null);

  // ---- ユーザープロフィール ----
  const { profile } = useUserQuery(supabase, { enableRealtime: false });
  const { syncCompetition } = useIOSCalendarSync();

  // ---- ミューテーション ----
  const createCompetitionMutation = useCreateCompetitionMutation(supabase);
  const updateCompetitionMutation = useUpdateCompetitionMutation(supabase);
  const createRecordMutation = useCreateRecordMutation(supabase);
  const updateRecordMutation = useUpdateRecordMutation(supabase);
  const deleteRecordMutation = useDeleteRecordMutation(supabase);
  const replaceSplitTimesMutation = useReplaceSplitTimesMutation(supabase);

  // ---- 大会の編集権限判定 ----
  // 以下、origin === "teamAdmin" の判定が3箇所に現れる (このフック引数 /
  // isResolvingCompetitionPermission / isCompetitionPermissionUnavailable)。
  // 冗長に見えるが、それぞれが守る対象は別で、どれか1つを消すと別の1つが肩代わりする
  // 一方、フック引数と後2者の両方を消すと個人フローで ErrorView が出るようになる
  // (origin 無しでも fetch が走り、その失敗が画面全体のエラー表示に化ける)。
  //   - フック引数: 不要な team_memberships フェッチを発生させない
  //   - isResolvingCompetitionPermission: 答えが変わらない待ちでスピナーを出さない
  //   - isCompetitionPermissionUnavailable: 個人フローの fetch 失敗を ErrorView にしない
  // 消してよいのは「フック引数を残したまま後2者のどちらかを消す」か
  // 「後2者を両方残したままフック引数を消す」場合だけ。
  //
  // teamId を渡すのは origin === "teamAdmin" のときだけ。それ以外の経路では
  // canEditCompetitionDetails が competitionTeamId の有無だけで確定し、メンバー一覧の
  // 取得結果は一切使われない。無条件に渡すと、ダッシュボード/カレンダーから他人の
  // チーム大会を開いただけで、そのチームの非メンバーでも team_memberships への
  // list クエリが飛ぶ。
  const {
    data: competitionTeamMembers,
    isLoading: isCompetitionTeamMembersLoading,
    isError: isCompetitionTeamMembersError,
    refetch: refetchCompetitionTeamMembers,
  } = useTeamMembersQuery(
    supabase,
    origin === "teamAdmin" ? (competitionTeamId ?? undefined) : undefined,
  );
  const isCurrentUserCompetitionTeamAdmin = useMemo(() => {
    if (!authUser || !competitionTeamId || !competitionTeamMembers) return false;
    // TeamMember.user_id は users.id (membership の id ではない)
    return competitionTeamMembers.some((m) => m.user_id === authUser.id && m.role === "admin");
  }, [authUser, competitionTeamId, competitionTeamMembers]);

  // 個人画面 (dashboard/大会タブ・カレンダー) では、チーム大会の基本情報は admin で
  // あっても編集不可。ただし「チーム管理者ビュー (管理者の追加/鉛筆ボタン)」経由の
  // 編集は route params の origin==="teamAdmin" で明示され、かつ実際に当該チームの
  // admin である場合のみ許可する。origin だけで許可すると UI が RLS より広くなり、
  // 非 admin に編集可能なフォームと保存ボタンを見せた末に、RLS 拒否で 0 行 UPDATE →
  // RecordAPI.updateCompetition の .select().single() が PGRST116 を throw して
  // 「保存に失敗しました」で終わる。入力を最後まで書かせてから失敗させる UI になる。
  // 作成者本人 (owner) 判定は使わない (チーム大会の基本情報はチームの持ち物)。
  const canEditCompetitionDetails = useMemo(() => {
    if (!isEditMode) return true; // 新規作成は常に自分の大会
    if (!competitionTeamId) return true; // 個人の大会は常に自分のもの
    return origin === "teamAdmin" && isCurrentUserCompetitionTeamAdmin;
  }, [isEditMode, competitionTeamId, origin, isCurrentUserCompetitionTeamAdmin]);
  // チーム大会の編集権限確定待ち (未確定のまま編集可能 UI / バナー / 保存ボタンを
  // 出さないためのローディングガード)。
  // origin === "teamAdmin" のときだけ待つ: origin 無しの経路では
  // canEditCompetitionDetails が competitionTeamId の有無だけで false に確定し、
  // チームメンバーの取得結果は答えを変えない。答えが変わり得ない待ちで全画面
  // スピナーを出すと、ダッシュボード/カレンダーからチーム大会を開いたときに
  // 制限バナー付きフォームの表示が無意味に遅れる。
  // PracticeTabFormScreen の isResolvingPracticePermission は origin を見ない。
  // こちらは既にリリース済みの挙動をテストが固定しているため今回は追従させず、
  // 別債務として残す。
  const isResolvingCompetitionPermission =
    origin === "teamAdmin" && isEditMode && !!competitionTeamId && isCompetitionTeamMembersLoading;
  // 権限判定に必要なメンバー一覧の取得が失敗した状態。
  // isError のときは isLoading=false / data=undefined になるため、放置すると
  // isCurrentUserCompetitionTeamAdmin が false に倒れ、正規の管理者に制限バナーと
  // 読み取り専用フォームが出たまま「保存して終了」が押せてしまう。その保存は
  // 基本情報の更新をスキップし (canEditCompetitionDetails=false)、エントリー/
  // レースレコードもタブごと非表示でスキップされるため、1件も書かずに画面が閉じて
  // ユーザーには成功と区別がつかない。権限が確定できないことを明示して再試行させる。
  const isCompetitionPermissionUnavailable =
    origin === "teamAdmin" && isEditMode && !!competitionTeamId && isCompetitionTeamMembersError;

  // ---- EntryAPI ----
  const entryApi = useMemo(() => new EntryAPI(supabase), [supabase]);

  // ---- ベストタイム (エントリー/レコードの参照バッジ用。web useBestTimes 相当) ----
  const { data: bestTimesData } = useBestTimesQuery(supabase, {});
  const bestTimes = useMemo(() => bestTimesData ?? [], [bestTimesData]);
  // 本人の目標 (失敗・ローディング中は空 = 目標を出さないだけ)。大会未保存 (resolvedCompetitionId 無し) では
  // findGoalTargetTime が null を返す
  const goalTargetsQuery = useGoalTargetsQuery(supabase);
  const goalTargets = useMemo(() => goalTargetsQuery.data ?? [], [goalTargetsQuery.data]);

  // ---- 種目一覧取得 ----
  useEffect(() => {
    const fetchStyles = async () => {
      try {
        const styleApi = new StyleAPI(supabase);
        const stylesData = await styleApi.getStyles();
        setSwimStyles(stylesData);

        // 最初のエントリー行にデフォルト種目をセット
        if (stylesData.length > 0) {
          // 直前の length > 0 チェックにより、同一スコープ・同一配列の
          // 先頭要素アクセスであることが保証される (Doctrine 2.6)
          // 長水路の大会では、長水路で行わない種目 (25m・100m 個人メドレー) を既定にしない
          const defaultStyleId = String((findDefaultStyle(stylesData, poolTypeRef.current) ?? stylesData[0]!).id);
          defaultEntryStyleIdRef.current = defaultStyleId;
          // 計測結果を入れる記録行の種目は自動選択しない (利用者が選ぶ)
          const recordDefaultStyleId = timerHandoffId ? "" : defaultStyleId;
          setEntries((prev) =>
            prev.map((e, i) => (i === 0 && !e.styleId ? { ...e, styleId: defaultStyleId } : e)),
          );
          setRecords((prev) =>
            prev.map((r, i) => (i === 0 && !r.styleId ? { ...r, styleId: recordDefaultStyleId } : r)),
          );
          // 新規作成モードのみ: snapshot 側の1行目にも同じデフォルト種目を反映し、
          // 「自動セットされただけ」の行が編集扱いにならないようにする
          // (編集モードは既存データが真実のため触らない)。
          if (!isEditMode && snapshotRef.current) {
            snapshotRef.current = {
              ...snapshotRef.current,
              entries: snapshotRef.current.entries.map((e, i) =>
                i === 0 && !e.styleId ? { ...e, styleId: defaultStyleId } : e,
              ),
              records: snapshotRef.current.records.map((r, i) =>
                i === 0 && !r.styleId ? { ...r, styleId: recordDefaultStyleId } : r,
              ),
            };
          }
        }
      } catch (error) {
        console.error("種目取得エラー:", error);
        Alert.alert(t("common.error"), t("competition.entry.stylesFetchFailed"));
      } finally {
        setLoadingStyles(false);
      }
    };
    fetchStyles();
    // isEditMode は保存完了で resolvedCompetitionId が変わると同じ effect 内で
    // 再評価されてほしくない (初回種目取得のみでよい) ため意図的に依存から除外する。
    // isEditMode はこの effect のクロージャに mount 時点の値で固定されるため、
    // 保存完了後に true に変わっても (この effect 自体は再実行されないので) 影響しない。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [supabase, t]);

  // ---- 既存データ初期化 (編集モード) ----
  useEffect(() => {
    if (!isEditMode || !resolvedCompetitionId) return;

    let isMounted = true;
    const init = async () => {
      try {
        setLoadingExisting(true);
        const {
          data: { user },
          error: getUserError,
        } = await supabase.auth.getUser();
        // 通信が切れて getUser が失敗したときは「セッションが無い」ではなく通信エラーとして扱う
        if (getUserError && isNetworkError(getUserError)) throw getUserError;
        if (!user) throw new Error(t("auth.errorMap.sessionNotFound"));

        // 大会データ取得
        const { data: competition, error } = await supabase
          .from("competitions")
          .select("*")
          .eq("id", resolvedCompetitionId)
          .single();

        if (!isMounted) return;
        if (error) throw error;
        if (!competition) {
          Alert.alert(t("common.error"), t("competition.mobile.notFound"));
          navigation.goBack();
          return;
        }

        setDate(competition.date);
        setEndDate(competition.end_date || "");
        setTitle(competition.title || "");
        setPlace(competition.place || "");
        setPoolType(competition.pool_type);
        setCompetitionNote(competition.note || "");
        setCompetitionTeamId(competition.team_id ?? null);
        // 保存用の生パスは表示用の解決結果と独立して常に保持する
        setSavedImagePaths(competition.image_paths ?? []);
        // competition-images は private バケットのため署名付きURLを解決する（Issue #36）
        const accessToken = await getAccessToken();
        if (accessToken) {
          const images = await resolveGalleryImages(
            "competition-images",
            competition.image_paths,
            accessToken,
          );
          setExistingImages(images);
        } else {
          setExistingImages([]);
        }

        // エントリーデータ取得
        const allEntries = await entryApi.getEntriesByCompetition(resolvedCompetitionId);
        const userEntries = allEntries.filter((e) => e.user_id === user.id);
        // initialEntries を一度だけ構築して setEntries とスナップショット両方に使う。
        // 別々に createEmptyEntry() を呼ぶと draftId が異なり、無変更でも
        // JSON 比較が常に changed=true になる誤発火を防ぐ。
        const initialEntries: EntryDraftRow[] =
          userEntries.length > 0
            ? userEntries.map((e) => ({
                draftId: e.id,
                existingEntryId: e.id,
                styleId: String(e.style_id),
                entryTime: e.entry_time || 0,
                entryTimeDisplayValue: e.entry_time ? formatTimeBest(e.entry_time) : "",
                note: e.note || "",
                isRelaying: e.is_relaying ?? false,
              }))
            : [createEmptyEntry()];
        setEntries(initialEntries);
        loadedEntryIdsRef.current = userEntries.map((e) => e.id);
        // Sprint Contract D9: targetEntryId (entries.id) に対応する行の項目タブを開く。
        // 未指定・該当行なしのときは resolveInitialEntryTabIndex が先頭 (0) を返す
        // (既存呼び出し元の非退行、および他端末での直前削除等のフォールバック)。
        setActiveEntryIndex(
          resolveInitialEntryTabIndex(initialEntries, targetEntryId),
        );

        // レースレコードデータ取得 (C-5: 編集モードで既存レコードを初期化)
        // RecordAPI に competition_id フィルタ付きメソッドが無いため getRecords() で全件取得後
        // クライアント側でフィルタ。user_id スコープ保証済みのため越境削除リスクは無し。
        // 将来的には shared API に getRecordsByCompetitionId() を追加して DB クエリ化推奨。
        const recordApi = new RecordAPI(supabase);
        const allRecords = await recordApi.getRecords();
        const userCompetitionRecords = allRecords.filter(
          (r) => r.competition_id === resolvedCompetitionId,
        );
        const initialRecords: RecordDraftRow[] =
          userCompetitionRecords.length > 0
            ? userCompetitionRecords.map((r) => ({
                draftId: r.id,
                existingRecordId: r.id,
                styleId: String(r.style_id),
                time: r.time,
                timeDisplayValue: formatTimeBest(r.time),
                isRelaying: r.is_relaying,
                splitTimes: (r.split_times ?? []).map((st) => ({
                  distance: st.distance,
                  splitTime: st.split_time,
                  splitTimeDisplayValue: formatTimeBest(st.split_time),
                })),
                note: r.note || "",
                reactionTime: r.reaction_time != null ? String(r.reaction_time) : "",
                videoPath: r.video_path ?? null,
                videoThumbnailPath: r.video_thumbnail_path ?? null,
              }))
            : [createEmptyRecord()];
        if (!isMounted) return;
        setRecords(initialRecords);

        // スナップショット記録 (編集開始時)
        // initialEntries / initialRecords と同一参照を使うことで
        // 無変更時の JSON 比較が常に一致することを保証する。
        snapshotRef.current = {
          date: competition.date,
          endDate: competition.end_date || "",
          title: competition.title || "",
          place: competition.place || "",
          poolType: competition.pool_type,
          note: competition.note || "",
          entries: initialEntries,
          records: initialRecords,
        };
      } catch (error) {
        if (!isMounted) return;
        console.error("大会取得エラー:", error);
        Alert.alert(
          t("common.error"),
          toUserFacingMessage(error, t("competition.mobile.fetchFailed")),
        );
        navigation.goBack();
      } finally {
        if (isMounted) setLoadingExisting(false);
      }
    };
    init();
    return () => {
      isMounted = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isEditMode, resolvedCompetitionId]);

  // ---- 新規作成モードのスナップショット ----
  useEffect(() => {
    if (isEditMode) return;
    const initDate = initialDateParam || format(new Date(), "yyyy-MM-dd");
    // entries/records は state 初期値 (initialEntriesRef/initialRecordsRef) と同一参照を使う。
    // 別々に createEmptyEntry()/createEmptyRecord() を呼ぶと draftId が食い違い、
    // 無変更でも hasUnsavedChanges が常に changed=true を返してしまう。
    snapshotRef.current = {
      date: initDate,
      endDate: "",
      title: "",
      place: "",
      poolType: 0,
      note: "",
      entries: initialEntriesRef.current,
      records: initialRecordsRef.current,
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // ---- SwimHub Timer の受け渡し: サブスクの取得待ち ----
  // 取得に失敗した (取得後も subscription が null の) ときは Free として扱い、そのまま反映する
  // (他の画面の上限判定と同じ。checkIsPremium(null) は false)
  useEffect(() => {
    if (subscriptionSettled) return;
    if (subscription !== null) {
      setSubscriptionSettled(true);
      return;
    }
    let isCurrent = true;
    Promise.resolve()
      .then(() => refreshSubscription())
      .catch(() => {})
      .finally(() => {
        if (isCurrent) setSubscriptionSettled(true);
      });
    return () => {
      isCurrent = false;
    };
  }, [subscription, subscriptionSettled, refreshSubscription]);

  // 反映した行を記録しておく (保存後の consume・バナー・種目の絞り込み・動画プレビュー用)。
  // 新しい行の記録 ID は受け渡しの ID にして、再保存でも同じ記録の更新になるようにする
  const registerTimerTarget = (
    row: RecordDraftRow,
    filled: RecordDraftRow,
    handoff: TimerHandoff,
    premium: boolean,
  ) => {
    if (!row.existingRecordId) draftRecordIdsRef.current.set(row.draftId, handoff.id);
    // 画面の動画 (受け渡しのプレビュー) と保存で付く動画を一致させる (作り直す uploader からは消える)
    pendingVideoAssetRef.current.delete(row.draftId);
    syncPendingVideoCount();
    timerLinksRef.current.set(row.draftId, handoff.id);
    setTimerTargets((prev) => ({
      ...prev,
      [row.draftId]: {
        handoff,
        narrowDistance: filled.styleId === "" ? handoff.race_distance : null,
        videoNotAttached: !premium && handoff.video_path !== null,
      },
    }));
  };

  // ---- SwimHub Timer の受け渡し: 反映するデータの取得 ----
  useEffect(() => {
    if (!timerHandoffId && !timerDraftRequestId) return;
    let isMounted = true;
    const load = async () => {
      let handoff: TimerHandoff | null = null;
      let draftForm: CompetitionFormDraftForm | null = null;
      let loadedDraft: CompetitionFormDraft | null = null;
      const restoredHandoffs: Record<string, TimerHandoff> = {};
      try {
        if (timerDraftRequestId && authUser) {
          const draft = await loadCompetitionFormDraft({
            userId: authUser.id,
            requestId: timerDraftRequestId,
          });
          draftForm = draft ? parseCompetitionFormDraftForm(draft.form) : null;
          loadedDraft = draftForm ? draft : null;
          // 計測に出る前に反映済みだった受け渡し。バナー・動画プレビューを作り直すため取得する
          // (取得できなくても、保存での consume には影響しない)
          for (const [draftId, linkedId] of Object.entries(draftForm?.timerLinks ?? {})) {
            if (linkedId === timerHandoffId) continue;
            const linked = await fetchTimerHandoff(supabase, linkedId).catch(() => null);
            if (linked) restoredHandoffs[draftId] = linked;
          }
        }
        if (timerHandoffId) {
          handoff = await fetchTimerHandoff(supabase, timerHandoffId);
          if (!handoff && isMounted) {
            Alert.alert(t("common.notice"), t("timerHandoff.status.not_found"));
          }
        }
      } catch (error) {
        console.error("計測結果の取得エラー:", error);
        if (isMounted) Alert.alert(t("common.error"), t("timerHandoff.select.loadFailed"));
      }
      if (!isMounted) return;
      timerSourceRef.current = { handoff, draftForm, draft: loadedDraft, restoredHandoffs };
      setLoadingTimerSource(false);
    };
    void load();
    return () => {
      isMounted = false;
    };
    // 画面を開いたときの route params で一度だけ取得する
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // ---- SwimHub Timer の受け渡し: 記録タブの行への反映 ----
  // 下書き (#53) があれば先にフォームを復元し、そのうえで対象行へ受け渡しを反映する。
  // 反映先: #53 は下書きの対象行 (タイム・スプリットは置き換え、メモは追記) /
  // #51/#52 は新しい行 (新しい大会なら最初の空の行、既存の大会なら追加した行)。
  // 新しい行の記録 ID は受け渡しの ID にして、再保存・再オープンでも同じ記録の更新になるようにする
  useEffect(() => {
    if (
      loadingTimerSource ||
      loadingExisting ||
      loadingStyles ||
      !subscriptionSettled ||
      timerAppliedRef.current
    ) {
      return;
    }
    timerAppliedRef.current = true;
    const source = timerSourceRef.current;
    if (!source) {
      setTimerApplied(true);
      return;
    }
    const { handoff, draftForm, draft, restoredHandoffs } = source;

    let nextRecords = records;
    let nextActiveRecordIndex = activeRecordIndex;
    let targetDraftId: string | null = null;
    if (draftForm) {
      setDate(draftForm.date);
      setEndDate(draftForm.endDate);
      setTitle(draftForm.title);
      setPlace(draftForm.place);
      setPoolType(draftForm.poolType);
      setCompetitionNote(draftForm.competitionNote);
      setEntries(draftForm.entries);
      setActiveEntryIndex(draftForm.activeEntryIndex);
      nextRecords = draftForm.records;
      nextActiveRecordIndex = draftForm.activeRecordIndex;
      targetDraftId = draftForm.targetRecordDraftId;
      draftRequestIdRef.current = timerDraftRequestId ?? null;
      // 計測に出る前に反映済みだった受け渡しを引き継ぐ (保存で、それぞれ consume する)
      for (const [draftId, linkedId] of Object.entries(draftForm.timerLinks ?? {})) {
        const row = nextRecords.find((r) => r.draftId === draftId);
        if (!row) continue;
        timerLinksRef.current.set(draftId, linkedId);
        if (!row.existingRecordId) draftRecordIdsRef.current.set(draftId, linkedId);
        const linked = restoredHandoffs[draftId];
        if (linked) {
          setTimerTargets((prev) => ({
            ...prev,
            [draftId]: {
              handoff: linked,
              narrowDistance: row.styleId === "" ? linked.race_distance : null,
              videoNotAttached: !isPremium && linked.video_path !== null,
            },
          }));
        }
      }
      // 復元したこのフォームが、計測から戻る先になる。下書きの戻り先をこのフォームの route.key に
      // 書き直し、計測中の行を引き継ぐ (戻りのリンクが来たら、新しく開かずにここへ戻って反映する)
      if (draft && route.key && draftForm.sourceRouteKey !== route.key) {
        void saveCompetitionFormDraft({
          ...draft,
          form: { ...draft.form, sourceRouteKey: route.key },
        }).catch(() => {});
      }
      if (!handoff && timerDraftRequestId && targetDraftId) {
        pendingMeasureRef.current = { requestId: timerDraftRequestId, draftId: targetDraftId };
      }
    }

    if (handoff) {
      const input = buildTimerHandoffRecordInput(handoff, { isPremium });
      let target = targetDraftId ? nextRecords.find((r) => r.draftId === targetDraftId) : undefined;
      if (!target) {
        if (!isEditMode && !draftForm) {
          target = nextRecords[0];
        } else {
          target = createEmptyRecord();
          nextRecords = [...nextRecords, target];
        }
      }
      if (target) {
        const targetRow = target;
        const filled = fillRecordFromHandoff(targetRow, input);
        nextRecords = nextRecords.map((r) => (r.draftId === targetRow.draftId ? filled : r));
        nextActiveRecordIndex = nextRecords.findIndex((r) => r.draftId === targetRow.draftId);
        registerTimerTarget(targetRow, filled, handoff, isPremium);

        const notices = buildHandoffNotices(
          t,
          handoff,
          input.droppedSplitCount,
          filled,
          stylesForPool(swimStyles, poolTypeRef.current),
        );
        if (notices.length > 0) Alert.alert(t("common.notice"), notices.join("\n\n"));
      }
    }

    setRecords(nextRecords);
    setActiveRecordIndex(nextActiveRecordIndex);
    setTimerApplied(true);
    // 種目・既存データの読み込みと取得が終わった一度だけ実行する
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loadingTimerSource, loadingExisting, loadingStyles, subscriptionSettled]);

  // ---- SwimHub Timer の受け渡し: 計測に出たフォームへ戻ってきたとき (#53) ----
  // 元のフォームがスタックに残っているときは、新しく開かずにこの画面へ戻り、params だけが変わる。
  // 下書きからは復元せず、今の入力のまま、計測に出た行にだけ反映する
  useEffect(() => {
    const pending = pendingMeasureRef.current;
    if (!timerHandoffId || !pending || timerDraftRequestId !== pending.requestId) return;
    if (!subscriptionSettled) return;
    pendingMeasureRef.current = null;
    let isMounted = true;
    const applyInPlace = async () => {
      try {
        const handoff = await fetchTimerHandoff(supabase, timerHandoffId);
        if (!isMounted) return;
        if (!handoff) {
          Alert.alert(t("common.notice"), t("timerHandoff.status.not_found"));
          return;
        }
        const targetRow = records.find((r) => r.draftId === pending.draftId);
        if (!targetRow) return;
        const input = buildTimerHandoffRecordInput(handoff, { isPremium });
        const filled = fillRecordFromHandoff(targetRow, input);
        setRecords((prev) => prev.map((r) => (r.draftId === filled.draftId ? filled : r)));
        setActiveRecordIndex(records.findIndex((r) => r.draftId === filled.draftId));
        registerTimerTarget(targetRow, filled, handoff, isPremium);
        const notices = buildHandoffNotices(
          t,
          handoff,
          input.droppedSplitCount,
          filled,
          stylesForPool(swimStyles, poolTypeRef.current),
        );
        if (notices.length > 0) Alert.alert(t("common.notice"), notices.join("\n\n"));
      } catch (error) {
        console.error("計測結果の取得エラー:", error);
        if (isMounted) Alert.alert(t("common.error"), t("timerHandoff.select.loadFailed"));
      }
    };
    void applyInPlace();
    return () => {
      isMounted = false;
    };
    // 戻りのリンクで params が変わったときだけ実行する
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [timerHandoffId, timerDraftRequestId, subscriptionSettled]);

  // ---- 長水路の大会: 自動で入った既定の種目が長水路で行わない種目なら、行える最初の種目に差し替える ----
  // 種目一覧の取得より後に水路 (既存の大会の pool_type・利用者の切り替え) が決まると、一覧の先頭 (25m 自由形) が
  // 既定のまま残るため。何も入力していない新しい行だけを差し替え、保存済みの行・入力済みの行は書き換えない。
  // スナップショットも同じ行を差し替える (未保存の変更と誤判定しない)
  useEffect(() => {
    if (poolType !== 1 || swimStyles.length === 0) return;
    const oldDefault = defaultEntryStyleIdRef.current;
    if (!oldDefault || isStyleValidForPool(Number(oldDefault), 1)) return;
    const first = findDefaultStyle(swimStyles, 1);
    if (!first || !isStyleValidForPool(first.id, 1)) return;
    const newId = String(first.id);
    defaultEntryStyleIdRef.current = newId;
    const swapEntries = (rows: EntryDraftRow[]) =>
      rows.map((r) =>
        !r.existingEntryId && r.styleId === oldDefault && isDefaultUntouchedEntry(r, oldDefault)
          ? { ...r, styleId: newId }
          : r,
      );
    const swapRecords = (rows: RecordDraftRow[]) =>
      rows.map((r) => (isUntouchedDefaultRecord(r, oldDefault) ? { ...r, styleId: newId } : r));
    setEntries(swapEntries);
    setRecords(swapRecords);
    if (snapshotRef.current) {
      snapshotRef.current = {
        ...snapshotRef.current,
        entries: swapEntries(snapshotRef.current.entries),
        records: swapRecords(snapshotRef.current.records),
      };
    }
  }, [poolType, swimStyles]);

  // ---- 日付変更時: エントリータブ表示制御 ----
  useEffect(() => {
    if (activeTab === "entry" && !isEntryTabVisible(date)) {
      setActiveTab("competition");
    }
  }, [date, activeTab]);

  // ---- 記録タブオープン時: エントリー入力を記録行へ引き継ぐ ----
  // 旧 EntryLogFormScreen の「続けて大会記録を作成」相当。DB 復元エントリー
  // (initialTab: "record" で直接開かれ、非同期取得が effect 実行後に完了するケース)
  // からも引き継ぐ必要があるため、依存に entries を含める。records は含めない
  // (records を依存に入れて setRecords すると自己再発火し無限ループになるため)。
  //
  // entries を依存に含めると、双方向リンク (handleRecordStyleChange 内の updateEntry
  // 呼び出し。本ファイル内 handleRecordStyleChange 参照) により「record タブ内で
  // 無関係な行の種目を変更しただけ」でも entries が変化しこの effect が再発火するが、
  // 収束は以下の理由で保証される:
  // 1. mergeEntriesIntoRecords は「追加すべき styleId が無ければ addedStyleIds: []」を
  //    返す。呼び出し側は addedStyleIds が空なら setRecords 自体を呼ばない (下記)ため、
  //    この場合は render も再実行されず、この effect も再発火しない。
  // 2. handleRecordStyleChange は findLinkedRowDraftId (styleId 突き合わせ) で
  //    見つかった対応エントリー行だけを新しい styleId に書き換える。その styleId は
  //    同じ操作で records 側 (updateRecord 呼び出し先の同一行) にも既に反映済みで
  //    あり、次に mergeEntriesIntoRecords が見る records の existingStyleIds に
  //    含まれるため missingStyleIds に入らない (= addedStyleIds は空になる。
  //    上記1に帰着)。対応するエントリー行が見つからない場合は updateEntry 自体が
  //    呼ばれず entries は変化しないため、この effect も再発火しない。
  // 3. mergedEntryStyleIdsRef による恒久ガードにより、仮に一度 addedStyleIds に
  //    載った styleId があっても、その styleId は以後二度と addedStyleIds に
  //    入らない (ユーザーが行を手動削除して entries だけが再度変化しても復活しない)。
  //    styleId の集合は有限 (swimStyles の件数が上限) なので、この effect が
  //    「setRecords を呼ぶ」回数は種目数を超えて増え続けることがなく、
  //    有限回で「addedStyleIds が常に空」の状態に落ち着く。
  useEffect(() => {
    if (activeTab !== "record") return;
    const result = mergeEntriesIntoRecords(
      records,
      entries,
      defaultEntryStyleIdRef.current,
      (styleId) => ({ ...createEmptyRecord(), styleId }),
      mergedEntryStyleIdsRef.current,
    );
    // addedStyleIds が空 = records と同一参照。setRecords 自体を呼ばないことで
    // 無駄な再レンダー (延いてはこの effect の再発火の起点) を作らない。
    if (result.addedStyleIds.length === 0) return;
    for (const styleId of result.addedStyleIds) {
      mergedEntryStyleIdsRef.current.add(styleId);
    }
    setRecords(result.records);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeTab, entries]);

  // ---- 開始日・終了日の変更 (日数の入力から届く。開始日を変えても日数は保たれる) ----
  const handleDateRangeChange = useCallback((newDate: string, newEndDate: string) => {
    setDate(newDate);
    setEndDate(newEndDate);
  }, []);

  // ---- 保存完了 → 前画面へ戻る ----
  // setIsSaved(true) の直後に navigation.goBack()/popTo() を同期で呼ぶと、
  // preventRemove=false を反映したレンダーが commit される前に REMOVE アクションが
  // 発行されてしまう。isSaved の変化で再レンダーが commit されるのを待ってからこの
  // effect 経由で呼ぶことで、preventRemove=false が確定した状態で REMOVE を発行する
  // (popTo も REMOVE 系アクションのため同じ制約を受ける)。
  //
  // チーム大会フロー (TeamCompetitionList の「追加」/「編集」から CompetitionForm
  // 経由で replace されて開かれる) は、チームタブ (MainTabs の Teams) の大会タブへ
  // popTo で一気に戻す。チームタブは最後に開いたチームを表示するので、teamId と
  // initialTab を渡して「そのチームの大会タブ」に揃える。
  // route.params.teamId (state 化した competitionTeamId ではなく生の route パラメータ)
  // があるときだけこうする。
  // competitionTeamId は既存データ取得後に competitions.team_id で
  // 上書きされるため (competitionTeamId の初期化コメント参照)、ダッシュボード発の個人フローで
  // 「たまたまチームの大会を編集した」場合にも非 null になりうる。その場合に
  // popTo してしまうと、ダッシュボードから来たのにチームタブへ飛ばされる。route.params.teamId は
  // TeamCompetitionList 発の経路でのみ渡され (useDayDetailHandlers 経由の個人フローでは
  // 渡らない)、チームタブから来たことの唯一の信頼できる手がかりのためこちらを使う。
  // 個人フローは従来通り goBack() のままとする
  // (resolveSaveReturnTarget の fallback: "goBack" で明示指定)。
  // teamId が空文字のときもこの fallback により goBack となる。
  useEffect(() => {
    if (!isSaved) return;
    toast.success(t("common.savedToast"));
    const target = resolveSaveReturnTarget(teamId, { fallback: "goBack" });
    if (target.kind === "team") {
      navigation.popTo("MainTabs", {
        screen: "Teams",
        params: { teamId: target.teamId, initialTab: "schedule" },
      });
    } else if (target.kind === "goBack") {
      navigation.goBack();
    } else {
      navigation.popToTop();
    }
  }, [isSaved, navigation, teamId, t, toast]);

  // ---- 破棄確認 ----
  // snapshotRef の更新は必ず対応する state 変更を伴わせること (伴わないと memo が再計算されず stale になる)
  const changedFromSnapshot = useMemo(() => {
    // スナップショット未確定 (ロード前) は「未変更」に倒す。比較対象が無い状態で
    // 変更ありにすると、まだ何も入力していない画面を閉じるだけで破棄ダイアログが出る。
    // handleSave の competitionBasicChanged は同じ null を逆向き (変更あり) に倒して
    // いる。あちらは取りこぼすと入力が無言で消えるため。判定の目的が違うので向きも違う。
    if (!snapshotRef.current) return false;
    return hasUnsavedChanges(
      { date, endDate, title, place, poolType, note: competitionNote, entries, records },
      {
        date: snapshotRef.current.date,
        endDate: snapshotRef.current.endDate,
        title: snapshotRef.current.title,
        place: snapshotRef.current.place,
        poolType: snapshotRef.current.poolType,
        note: snapshotRef.current.note,
        entries: snapshotRef.current.entries,
        records: snapshotRef.current.records,
      },
    );
  }, [date, endDate, title, place, poolType, competitionNote, entries, records]);
  const shouldPreventRemove = !isSaved && (changedFromSnapshot || pendingVideoCount > 0);

  // 下書き (#53) があるフォームを、保存せずに閉じたら下書きを消す (再起動時に聞かれないように)。
  // 変更があるときの破棄は、破棄の確認の中で消す。計測に出ている間 (画面を開いたまま timer へ
  // 移っている間) は画面が閉じないので、ここには来ない。
  // 既存の画面テストの navigation モックに addListener が無いため、任意呼び出しにしている。
  const shouldPreventRemoveRef = useRef(shouldPreventRemove);
  shouldPreventRemoveRef.current = shouldPreventRemove;
  useEffect(
    () =>
      navigation.addListener?.("beforeRemove", () => {
        if (shouldPreventRemoveRef.current || !draftRequestIdRef.current) return;
        draftRequestIdRef.current = null;
        void clearCompetitionFormDraft().catch(() => {});
      }),
    [navigation],
  );

  usePreventRemove(shouldPreventRemove, ({ data }) => {
    Alert.alert(
      t("common.discardTitle"),
      t("common.discardMessage"),
      [
        { text: t("common.cancel"), style: "cancel" },
        {
          text: t("common.discard"),
          style: "destructive",
          onPress: () => {
            // 破棄した下書き (#53) が残ると、再起動時に「続きから入力しますか？」と聞かれてしまう
            if (draftRequestIdRef.current) void clearCompetitionFormDraft().catch(() => {});
            navigation.dispatch(data.action);
          },
        },
      ],
    );
  });

  // ---- 大会タブ バリデーション ----
  const validateCompetitionTab = useCallback((): boolean => {
    const newErrors: Record<string, string> = {};
    if (!date || date.trim() === "") {
      newErrors.date = t("competition.form.dateRequired");
    } else {
      const dateRegex = /^\d{4}-\d{2}-\d{2}$/;
      if (!dateRegex.test(date)) {
        newErrors.date = t("competition.form.dateFormatInvalid");
      }
    }
    if (endDate && endDate.trim() !== "") {
      const dateRegex = /^\d{4}-\d{2}-\d{2}$/;
      if (!dateRegex.test(endDate)) {
        newErrors.endDate = t("competition.form.dateFormatInvalid");
      } else {
        const parsedEndDate = parseISO(endDate);
        if (!isValid(parsedEndDate)) {
          newErrors.endDate = t("competition.form.dateInvalid");
        } else if (date && date.trim() !== "" && dateRegex.test(date)) {
          const parsedStartDate = parseISO(date);
          if (isValid(parsedStartDate) && isBefore(parsedEndDate, parsedStartDate)) {
            newErrors.endDate = t("competition.form.endBeforeStart");
          }
        }
      }
    }
    setCompetitionErrors(newErrors);
    return Object.keys(newErrors).length === 0;
  }, [date, endDate, t]);

  // ---- エントリータブ バリデーション (空→valid) ----
  // 未編集のデフォルト行は検証対象から外す (validateRecordTab の「全フィールド空なら
  // スキップ」と同じ形)。判定は handleSave の effectiveEntries フィルタ
  // と同一の述語 isDefaultUntouchedEntry・同一の引数 defaultEntryStyleIdRef.current を
  // 使う。validate 側と save 側が別の述語で「未編集」を判定すると、一方は通すのに
  // 他方は捨てる (またはその逆) という不整合が起きるため、判定基準を1箇所に揃える。
  // これが無いと、ユーザーが一切触っていない行のために「種目を選択してください」で
  // save 全体がブロックされ、「デフォルト行に触らなければ登録しない」という
  // isDefaultUntouchedEntry 本来の意図 (過去のエントリー誤登録バグの修正) が
  // 検証の手前で無効化されてしまう。
  // isDefaultUntouchedEntry は全フィールドが未入力のときだけ true を返すため、
  // 種目だけ選んだ・タイムだけ入れた等「部分的に触られた行」はここでは false になり
  // 従来通り下のチェック対象になる (スキップされるのは完全な未編集行のみ)。
  // 「エントリーする」から既存の大会を開いたか (competitionId + initialTab="entry")。
  // このときはエントリーの登録そのものが目的。
  const opensExistingCompetitionForEntry = !!initialCompetitionId && initialTab === "entry";
  // 検証と保存で「未編集の行」として捨てる行かどうか。validate 側と save 側が別の述語を
  // 使うと一方だけ通る不整合が起きるため、両方とも必ずこれを使う。
  // エントリー目的で開いたときは、種目が入っている行は自動セットのデフォルト種目のまま
  // でも画面上は選択済みに見えるため、捨てずに保存する (種目一覧の取得と既存データの
  // 読み込みの順序次第でデフォルト種目が残ることがある)。
  const isSkippableEntryRow = useCallback(
    (entry: EntryDraftRow): boolean =>
      isDefaultUntouchedEntry(entry, defaultEntryStyleIdRef.current) &&
      !(opensExistingCompetitionForEntry && entry.styleId !== ""),
    [opensExistingCompetitionForEntry],
  );

  const validateEntryTab = useCallback((): boolean => {
    if (!showEntryTab) return true;
    const newErrors: Record<string, string> = {};
    entries.forEach((entry, index) => {
      if (isSkippableEntryRow(entry)) return;
      if (!entry.styleId) {
        newErrors[`style-${index}`] = t("competition.entry.selectStyleRequired");
      } else if (poolType === 1 && !entry.existingEntryId && !isStyleValidForPool(Number(entry.styleId), 1)) {
        // 長水路で行わない種目 (25m・100m 個人メドレー) は新しく保存させない
        newErrors[`style-${index}`] = t("forms.competition.longCourseStyleInvalid");
      }
      // blur を経ずに保存された場合の解釈不能な形式を確定拒否する
      const rawTime = entry.entryTimeDisplayValue.trim();
      if (rawTime !== "" && parseTimeFlexible(rawTime) === null) {
        newErrors[`entryTime-${index}`] = t("competition.entry.timeFormatInvalid");
      }
    });
    // 種目重複チェック (web CompetitionTabModal validateAll と同一)。
    // 未編集行は effectiveEntries でも保存対象から外れる (= 重複の実害が無い) ため、
    // ここでも同じ述語で除外し、未編集行同士 (または未編集行と実際の入力行) の
    // styleId 一致を「重複」として誤検知しないようにする。
    const styleIds = entries
      .filter((e) => e.styleId && !isSkippableEntryRow(e))
      .map((e) => e.styleId);
    if (styleIds.length !== new Set(styleIds).size) {
      newErrors.duplicate = t("forms.tabModal.duplicateEntryStyle");
    }
    // エントリー目的で開いたのに、既存エントリーが無く保存する行も無い (種目未選択の
    // 空行だけ) まま保存すると、何も保存されずエラーも出ずに戻ってしまう (AI テスターの指摘)。
    // この場合だけ種目未選択として止める。大会の新規作成 (エントリー 0 件で大会だけ登録して
    // よい) と、通常の編集 (initialTab 指定なし) は従来どおり空行をスキップする。
    const hasExistingEntries =
      entries.some((e) => e.existingEntryId) ||
      (snapshotRef.current?.entries ?? []).some((e) => e.existingEntryId);
    const hasEntryToSave = entries.some((e) => !isSkippableEntryRow(e));
    if (opensExistingCompetitionForEntry && !hasExistingEntries && !hasEntryToSave) {
      newErrors["style-0"] = t("competition.entry.selectStyleRequired");
      // エラーは表示中の項目タブにしか出ないため、エラーを出した 1 つ目の項目を開く
      setActiveEntryIndex(0);
    }
    setEntryErrors(newErrors);
    return Object.keys(newErrors).length === 0;
  }, [entries, showEntryTab, t, opensExistingCompetitionForEntry, isSkippableEntryRow, poolType]);

  // ---- レコードタブ バリデーション (空→valid) ----
  const validateRecordTab = useCallback((): boolean => {
    if (!showRecordTab) return true;
    const newErrors: Record<string, string> = {};
    let firstErrorIndex: number | undefined;
    records.forEach((record, index) => {
      const raceDistance = swimStyles.find((s) => String(s.id) === record.styleId)?.distance;
      const hasInputBesidesTime = hasRecordInputBesidesTime(
        record,
        raceDistance,
        pendingVideoAssetRef.current.has(record.draftId),
      );
      // 全フィールド空ならスキップ
      if (!record.styleId && record.time === 0 && !hasInputBesidesTime) return;
      const errorCountBefore = Object.keys(newErrors).length;
      if (!record.styleId) {
        newErrors[`style-${index}`] = t("recordMobile.form.styleRequired");
      } else if (poolType === 1 && !record.existingRecordId && !isStyleValidForPool(Number(record.styleId), 1)) {
        // 長水路で行わない種目 (25m・100m 個人メドレー) は新しく保存させない
        newErrors[`style-${index}`] = t("forms.competition.longCourseStyleInvalid");
      }
      // blur を経ずに保存された場合の解釈不能な形式を確定拒否する
      const rawTime = record.timeDisplayValue.trim();
      if (rawTime !== "" && parseTimeFlexible(rawTime) === null) {
        newErrors[`time-${index}`] = t("recordMobile.form.timeFormatInvalid");
      } else if (!(record.time > 0) && hasInputBesidesTime) {
        // タイムが無い行は handleSave の validRecords で除外される。タイム以外の入力
        // (スプリット・メモ・動画など) を黙って捨てたり、編集中の既存記録を確認なしで
        // DB から削除したりしないよう、ここで止める。記録を消すときは × (記録が1件だけの
        // ときは記録の詳細画面の削除) を使う
        newErrors[`time-${index}`] = t("recordMobile.form.timeRequired");
      }
      const rawReactionTime = record.reactionTime.trim();
      if (rawReactionTime !== "") {
        const parsedReactionTime = parseReactionTimeInput(rawReactionTime);
        if (parsedReactionTime === null) {
          newErrors[`reactionTime-${index}`] = t("recordMobile.form.reactionTimeFormatInvalid");
        } else if (!isReactionTimeInRange(parsedReactionTime)) {
          newErrors[`reactionTime-${index}`] = t("recordMobile.form.reactionTimeRange");
        }
      }
      if (firstErrorIndex === undefined && Object.keys(newErrors).length > errorCountBefore) {
        firstErrorIndex = index;
      }
    });
    setRecordErrors(newErrors);
    // エラーは表示中の記録の欄にしか出ないため、エラーのある記録を開く
    // (開かないと保存を押しても何も起きないように見える)
    if (firstErrorIndex !== undefined) setActiveRecordIndex(firstErrorIndex);
    return Object.keys(newErrors).length === 0;
  }, [records, showRecordTab, swimStyles, t, poolType]);

  // ---- 全タブ横断バリデーション ----
  const validateAll = useCallback((): boolean => {
    const competitionValid = validateCompetitionTab();
    const entryValid = validateEntryTab();
    const recordValid = validateRecordTab();

    const errors: Partial<Record<CompetitionTab, boolean>> = {};
    if (!competitionValid) errors.competition = true;
    if (!entryValid) errors.entry = true;
    if (!recordValid) errors.record = true;
    setTabErrors(errors);

    if (!competitionValid) {
      setActiveTab("competition");
      return false;
    }
    // タブバーに存在しないタブへ setActiveTab しないこと。飛ばすとどのタブも選択状態に
    // ならないまま、そのタブのコンテンツだけが描画される。遷移可否は visibleTabs
    // (タブ一覧の唯一の定義元) で判定する。
    if (!entryValid && visibleTabs.includes("entry")) {
      setActiveTab("entry");
      return false;
    }
    if (!recordValid && visibleTabs.includes("record")) {
      setActiveTab("record");
      return false;
    }
    return true;
  }, [validateCompetitionTab, validateEntryTab, validateRecordTab, visibleTabs]);

  // ---- 保存ハンドラ ----
  const handleSave = useCallback(async () => {
    if (isSubmittingRef.current) return;
    if (!validateAll()) return;

    isSubmittingRef.current = true;
    setIsSaving(true);
    setSaveError(null);

    try {
      const accessToken = await getAccessToken();
      if (!accessToken) {
        Alert.alert(t("common.error"), t("practice.mobile.sessionInvalid"), [{ text: "OK" }]);
        return;
      }

      let savedCompetitionId = resolvedCompetitionId;
      // 大会か記録を新しく登録した保存のときだけ、ストアの評価を依頼する
      let registeredNew = false;

      // --- 編集不可なのに基本情報が変わっている場合は「何も書かずに成功」を防ぐ ---
      // チーム管理者ビューではエントリー/レースレコードのタブが無く、書き込み対象は
      // 基本情報だけになる。その基本情報が canEditCompetitionDetails=false でスキップ
      // されると handleSave は1件も書かずに setIsSaved(true) まで到達し、画面が閉じて
      // ユーザーには保存成功と区別がつかない。フィールドは disabled なので通常は
      // ここに到達しないが、編集中に権限判定が true→false へ変わった場合 (キャッシュ
      // ヒットで編集を始めた後に refetch が失敗する等) に入力が無言で捨てられる。
      // スナップショット未確定 (ロード前) は「変更あり」に倒す。比較対象が無いまま
      // 未変更と見なすと、編集不可の状態で保存を素通しして無言の no-op 保存になる。
      // 破棄確認の changedFromSnapshot は同じ null を逆向き (未変更) に倒している。
      // あちらは誤検知するとユーザーを不要なダイアログで煩わせるため。
      const savedSnapshot = snapshotRef.current;
      const competitionBasicChanged =
        !savedSnapshot ||
        // hasUnsavedChanges は JSON.stringify 同士の文字列比較なので、下2つのリテラルは
        // キーの並び順まで揃えること (順序が食い違うと値が同じでも常に差分ありになり、
        // 個人フローの非 admin がチーム大会のエントリー/記録を保存できなくなる)。
        hasUnsavedChanges(
          { date, endDate, title, place, poolType, note: competitionNote },
          {
            date: savedSnapshot.date,
            endDate: savedSnapshot.endDate,
            title: savedSnapshot.title,
            place: savedSnapshot.place,
            poolType: savedSnapshot.poolType,
            note: savedSnapshot.note,
          },
        ) ||
        newImageFiles.length > 0 ||
        deletedImageIds.length > 0;
      if (
        isEditMode &&
        savedCompetitionId &&
        !canEditCompetitionDetails &&
        competitionBasicChanged
      ) {
        setSaveError(t("forms.tabModal.competitionSaveBlockedNoPermission"));
        return;
      }

      // --- 大会 INSERT or UPDATE ---
      if (isEditMode && savedCompetitionId) {
        // 更新: チーム大会かつ自分がオーナーでも管理者でもない場合は competitions
        // UPDATE RLS (user_id = auth.uid() OR is_team_admin) を満たさず 0 行ヒットで
        // 例外になる。その場合は大会本体の更新をスキップし、エントリー/レコード
        // (records の RLS は本人所有で許可される) の保存へ進む。
        // isResolvingCompetitionPermission は「このチームの members をまだ一度も取得
        // できていない」間だけ true になる防御で、画面全体のローディング表示が Save
        // ボタンの描画自体をブロックする経路を保存ハンドラ側でも二重に塞ぐ
        // (PracticeTabFormScreen の同名ガードと同型)。
        // 【カバーしない経路】useTeamMembersQuery は staleTime: 5分 (packages/shared/hooks/
        // queries/teams.ts) を持つため、直近5分以内に同じチームの members を取得済みだと
        // isLoading=false・stale なキャッシュ値 (例: 剥奪前の admin=true) が返る。
        // その場合このガードは効かないが、competitions UPDATE は実際の RLS で評価され、
        // RecordAPI.updateCompetition の .select().single() が 0 行時に PGRST116 を
        // throw するため、権限昇格や無言のデータ損失には至らない。
        if (canEditCompetitionDetails && !isResolvingCompetitionPermission) {
          let newImagePaths: string[] = [];
          if (newImageFiles.length > 0) {
            const uploadResults = await uploadImagesViaApi(
              newImageFiles.map((f) => ({ base64: f.base64, fileExtension: f.fileExtension })),
              savedCompetitionId,
              "competition-images",
              accessToken,
            );
            newImagePaths = uploadResults.map((r) => r.path);
          }
          // 生パス (source of truth) から削除分を除外し新規分を追加（mergeImagePaths 参照）
          const updatedImagePaths = mergeImagePaths(savedImagePaths, deletedImageIds, newImagePaths);

          const formData = {
            date,
            end_date: endDate.trim() || null,
            title: title.trim() || null,
            place: place.trim() || null,
            pool_type: poolType,
            note: competitionNote.trim() || null,
            image_paths: updatedImagePaths.length > 0 ? updatedImagePaths : [],
          };
          const updatedCompetition = await updateCompetitionMutation.mutateAsync({
            id: savedCompetitionId,
            updates: formData,
          });

          if (deletedImageIds.length > 0) {
            await deleteImages(supabase, deletedImageIds, "competition-images");
          }

          if (
            Platform.OS === "ios" &&
            profile?.ios_calendar_enabled &&
            profile?.ios_calendar_sync_competitions
          ) {
            try {
              await syncCompetition(updatedCompetition, "update");
            } catch (syncError) {
              console.warn("カレンダー同期エラー:", syncError);
              Alert.alert(
                t("competition.mobile.calendarSyncFailedTitle"),
                t("competition.mobile.calendarSyncFailedMessage"),
                [{ text: "OK" }],
              );
            }
          }
        }
      } else {
        // 新規作成
        const formData = {
          date,
          end_date: endDate.trim() || null,
          title: title.trim() || null,
          place: place.trim() || null,
          pool_type: poolType,
          note: competitionNote.trim() || null,
          ...(competitionTeamId ? { team_id: competitionTeamId } : {}),
        };
        if (!draftCompetitionIdRef.current) draftCompetitionIdRef.current = randomUUID();
        const newCompetitionId = draftCompetitionIdRef.current;
        // 前回の保存がサーバーには届いていた (応答だけ失われた) 場合は更新に切り替わる
        const newCompetition = await createOrUpdateById({
          table: "competitions",
          create: () => createCompetitionMutation.mutateAsync({ ...formData, id: newCompetitionId }),
          update: () =>
            updateCompetitionMutation.mutateAsync({ id: newCompetitionId, updates: formData }),
        });
        savedCompetitionId = newCompetition.id;
        registeredNew = true;
        // 親INSERT成功 → 編集モードへ遷移
        setResolvedCompetitionId(newCompetition.id);

        if (newImageFiles.length > 0) {
          const uploadResults = await uploadImagesViaApi(
            newImageFiles.map((f) => ({ base64: f.base64, fileExtension: f.fileExtension })),
            newCompetition.id,
            "competition-images",
            accessToken,
          );
          const imagePaths = uploadResults.map((r) => r.path);
          try {
            await updateCompetitionMutation.mutateAsync({
              id: newCompetition.id,
              updates: { image_paths: imagePaths },
            });
          } catch (updateError) {
            await deleteImages(supabase, imagePaths, "competition-images");
            throw updateError;
          }
        }

        if (
          Platform.OS === "ios" &&
          profile?.ios_calendar_enabled &&
          profile?.ios_calendar_sync_competitions
        ) {
          try {
            await syncCompetition(newCompetition, "create");
          } catch (syncError) {
            console.warn("カレンダー同期エラー:", syncError);
            Alert.alert(
              t("competition.mobile.calendarSyncFailedTitle"),
              t("competition.mobile.calendarSyncFailedMessage"),
              [{ text: "OK" }],
            );
          }
        }
      }

      // --- エントリー保存 (エントリータブを表示しているときのみ) ---
      // 【画面に出していないタブのデータをどう扱うかの決定】
      // 画面に出していないタブのデータは保存対象から「外す」。書き込みも削除もしない。
      // 理由: チーム管理者ビュー (origin==="teamAdmin") ではエントリー/レースレコードの
      // タブごと画面から消える。判定はすべて visibleTabs 由来だが、参照する式は箇所ごとに
      // 違うので実態を書き残す:
      //   - validate の中身とこの保存ブロック: showEntryTab / showRecordTab
      //   - validate の遷移先 (setActiveTab): visibleTabs.includes("entry") /
      //     visibleTabs.includes("record")
      //   - entry コンテンツの描画: activeTab === "entry" && showEntryTab
      //   - record コンテンツの描画: activeTab === "record" && visibleTabs.includes("record")
      // コンテンツ描画で entry と record の形が違うのは意図的:
      // showEntryTab は visibleTabs.includes("entry") の別名 (定義が完全に同値) なので
      // どちらを書いても同じだが、showRecordTab は visibleTabs.includes("record") に
      // && !isEntryTabVisible(date) が付いていて同値ではない。record コンテンツで
      // showRecordTab を使うと、タブは存在する未来日でガードメッセージごと消えてしまう。
      // ユーザーが見ても触ってもいない state を
      // 書き込むと、フォームの初期値 (デフォルト1行) が意図しない登録になり、逆に
      // 差分計算を通すと既存のエントリー/記録が「画面上で削除された」と解釈されて
      // 消える。ブロックごとスキップすれば既存データは DB にそのまま残る。
      // 未編集のデフォルト行 (種目取得後に自動セットされた1行目が未操作のまま) は
      // 保存対象から除外する。編集モードの既存行 (existingEntryId あり) は対象外。
      const effectiveEntries = entries.filter((e) => !isSkippableEntryRow(e));

      // effectiveEntries が空 (全行が未編集デフォルト or 全削除) でも、既存エントリーの
      // 全件削除を resolveEntryMutations に委ねる必要があるためブロック自体はスキップしない。
      if (savedCompetitionId && showEntryTab) {
        const {
          data: { user },
          error: getUserError,
        } = await supabase.auth.getUser();
        // 保存の途中で通信が切れたときは「セッションが無い」ではなく通信エラーとして扱う
        if (getUserError && isNetworkError(getUserError)) throw getUserError;
        if (!user) throw new UserFacingError(t("auth.errorMap.sessionNotFound"));

        // 既存エントリー取得 (衝突解決用)
        const allExistingEntries = await entryApi.getEntriesByCompetition(savedCompetitionId);
        const existingEntryList: ResolveExistingEntry[] = allExistingEntries
          .filter((e) => e.user_id === user.id)
          .map((e) => ({ id: e.id, styleId: e.style_id }));

        const formEntries: ResolveFormEntry[] = effectiveEntries.map((e) => ({
          formId: e.draftId,
          styleId: parseInt(e.styleId, 10),
          entryTime: e.entryTime > 0 ? e.entryTime : null,
          note: e.note.trim() || null,
        }));

        // resolveEntryMutations は isRelaying を扱わないため、styleId → isRelaying の
        // 対応表を別途構築する (同一 style は後勝ち。resolveEntryMutations の集約規則と同じ)
        const relayByStyleId = new Map<number, boolean>();
        for (const e of effectiveEntries) {
          const sid = parseInt(e.styleId, 10);
          if (Number.isInteger(sid) && sid > 0) relayByStyleId.set(sid, e.isRelaying);
        }

        // 削除してよいのは、フォームを開いた時点で読み込んだエントリーのうち画面で外したものだけ。
        // 開いた後に管理者が代理で足したエントリーは、外していないので消さない (OPS-27)
        const loadedEntryIds = loadedEntryIdsRef.current;
        const { creates, updates, deletes } = resolveEntryMutations(
          formEntries,
          existingEntryList,
          isEditMode,
          loadedEntryIds,
        );

        for (const update of updates) {
          await entryApi.updateEntry(update.id, {
            style_id: update.styleId,
            entry_time: update.entryTime,
            note: update.note,
            is_relaying: relayByStyleId.get(update.styleId) ?? false,
          });
        }
        for (const create of creates) {
          if (competitionTeamId) {
            await entryApi.createTeamEntry(competitionTeamId, user.id, {
              competition_id: savedCompetitionId,
              style_id: create.styleId,
              entry_time: create.entryTime,
              note: create.note,
              is_relaying: relayByStyleId.get(create.styleId) ?? false,
            });
          } else {
            await entryApi.createPersonalEntry({
              competition_id: savedCompetitionId,
              style_id: create.styleId,
              entry_time: create.entryTime,
              note: create.note,
              is_relaying: relayByStyleId.get(create.styleId) ?? false,
            });
          }
        }
        if (isEditMode) {
          for (const deleteId of deletes) {
            await entryApi.deleteEntry(deleteId);
          }
        }
      }

      // --- レースレコード保存 (レースレコードタブを表示しているときのみ) ---
      // diffRecordDraft が単一の権威となり creates/updates/deletes を決定する。
      // タブを表示していないとき (未来日 / チーム管理者ビュー) はブロックごとスキップし、
      // 既存レコードに触れない (上のエントリー保存と同じ決定)。
      if (savedCompetitionId && showRecordTab) {
        // プールタイプを取得
        const { data: competitionForPool } = await supabase
          .from("competitions")
          .select("pool_type")
          .eq("id", savedCompetitionId)
          .single();
        const poolTypeValue: PoolType = ((competitionForPool?.pool_type ?? poolType) as PoolType);

        // 有効なレコードのみを保存対象とする（style/time 未入力はスキップ）
        const validRecords = records.filter((r) => r.styleId !== "" && r.time > 0);

        // スナップショット時点の既存レコード ID と現在ドラフトを比較
        // 新規作成モードでは existingIds は空なので全て creates になる
        const snapshotRecords = snapshotRef.current?.records ?? [];
        const snapshotExistingRecordIds = snapshotRecords
          .map((r) => r.existingRecordId)
          .filter((id): id is string => !!id);
        const recordDiff = diffRecordDraft(
          validRecords.map((r) => ({ draftId: r.draftId, existingRecordId: r.existingRecordId })),
          snapshotExistingRecordIds,
        );

        // DELETE: スナップショット後に除去されたレコードを削除
        for (const recordId of recordDiff.deletes) {
          await deleteRecordMutation.mutateAsync(recordId);
        }
        // 前回の (途中で失敗した) 保存で作成済みだが、その後フォームから外された記録も削除する
        // (スナップショットに無いので recordDiff.deletes には含まれない)
        const validDraftIds = new Set(validRecords.map((r) => r.draftId));
        for (const [draftId, createdId] of Array.from(createdRecordIdsRef.current.entries())) {
          if (validDraftIds.has(draftId)) continue;
          await deleteRecordMutation.mutateAsync(createdId);
          createdRecordIdsRef.current.delete(draftId);
          draftRecordIdsRef.current.delete(draftId);
        }

        // UPDATE: recordDiff.updates に含まれる既存レコード ID を持つドラフトを更新
        const updateRecordSet = new Set(recordDiff.updates);
        for (const record of validRecords) {
          if (!record.existingRecordId || !updateRecordSet.has(record.existingRecordId)) continue;
          const updates = {
            style_id: parseInt(record.styleId),
            time: record.time,
            reaction_time: toReactionTimeValue(record.reactionTime),
            note: record.note.trim() || null,
            is_relaying: record.isRelaying,
          };
          await updateRecordMutation.mutateAsync({ id: record.existingRecordId, updates });
          const validSplitTimes = buildValidSplitTimes(record.splitTimes, record.styleId, swimStyles);
          const snapshotRecord = snapshotRecords.find(
            (r) => r.existingRecordId === record.existingRecordId,
          );
          const hadSplitsOnLoad =
            snapshotRecord != null &&
            buildValidSplitTimes(snapshotRecord.splitTimes, snapshotRecord.styleId, swimStyles)
              .length > 0;
          // 途中スプリットを全部消したときも空配列で置き換えて DB から消す
          // (0 件で呼ばないと、消したはずのスプリットが DB に残る)。
          // 読み込み時に無かった記録では呼ばない (不要な DELETE を出さない)
          if (validSplitTimes.length > 0 || hadSplitsOnLoad) {
            await replaceSplitTimesMutation.mutateAsync({
              recordId: record.existingRecordId,
              splitTimes: validSplitTimes,
            });
          }
        }

        // INSERT の直前に、同じ人・同じ大会・同じ種目の記録を取り直す。フォームを開いた後に
        // 別の経路 (チーム管理者の代理入力など) で作られた記録があれば、2件目を作らずその記録を更新する。
        // フォームを開いた時点で読み込んだ記録・保存済みの記録は使わない
        const createRecordSet = new Set(recordDiff.creates);
        // 取り直しで既存の記録に割り当てた行 (フォームにスプリットが無ければ、既存のスプリットは残す)
        const refetchedDraftIds = new Set<string>();
        const pendingCreates = validRecords.filter(
          (r) => createRecordSet.has(r.draftId) && !createdRecordIdsRef.current.has(r.draftId),
        );
        if (pendingCreates.length > 0) {
          const knownIds = new Set<string>([
            ...snapshotExistingRecordIds,
            ...Array.from(createdRecordIdsRef.current.values()),
            // 前回の保存で応答だけ失われた作りかけの記録 (行ごとに採番した id) も、別の行に割り当てない
            ...Array.from(draftRecordIdsRef.current.values()),
          ]);
          // 読み込み時と同じく getRecords() (自分の記録) を取り直して、この大会のものだけ使う
          const freshRecords = (await new RecordAPI(supabase).getRecords()).filter(
            (r) => r.competition_id === savedCompetitionId && !knownIds.has(r.id),
          );
          // リレーの脚の記録 (relay_record_legs が指す records) は個人の記録ではないので使わない
          const legRecordIds = new Set<string>();
          // 割り当て候補 (新規行と同じ種目の記録) だけを調べる
          const pendingStyleIds = new Set(pendingCreates.map((r) => parseInt(r.styleId)));
          const candidateIds = freshRecords.filter((r) => pendingStyleIds.has(r.style_id)).map((r) => r.id);
          if (candidateIds.length > 0) {
            const { data: legRows, error: legError } = await supabase
              .from("relay_record_legs")
              .select("record_id")
              .in("record_id", candidateIds);
            if (legError) throw legError;
            for (const leg of (legRows ?? []) as Array<{ record_id: string | null }>) {
              if (leg.record_id) legRecordIds.add(leg.record_id);
            }
          }
          const claimed = new Set<string>();
          for (const record of pendingCreates) {
            const match = freshRecords.find(
              (r) =>
                r.style_id === parseInt(record.styleId) && !legRecordIds.has(r.id) && !claimed.has(r.id),
            );
            if (!match) continue;
            claimed.add(match.id);
            createdRecordIdsRef.current.set(record.draftId, match.id);
            refetchedDraftIds.add(record.draftId);
          }
        }

        // INSERT: recordDiff.creates に含まれるドラフト ID を持つレコードを新規作成
        for (let idx = 0; idx < validRecords.length; idx++) {
          const record = validRecords[idx];
          if (!record) continue; // idx < validRecords.length なので理論上ここに来ないが防御的に扱う
          if (!createRecordSet.has(record.draftId)) continue;
          const recordData: Omit<RecordInsert, "user_id"> = {
            competition_id: savedCompetitionId,
            team_id: competitionTeamId,
            style_id: parseInt(record.styleId),
            time: record.time,
            reaction_time: toReactionTimeValue(record.reactionTime),
            note: record.note.trim() || null,
            is_relaying: record.isRelaying,
            pool_type: poolTypeValue,
          };
          // 前回の保存で作成済みなら更新、未作成なら ID を決めて作成する。どちらでも
          // この draft に対応する記録は1件だけになる (再保存での二重登録を防ぐ)
          const alreadyCreatedId = createdRecordIdsRef.current.get(record.draftId);
          let newRecordId = alreadyCreatedId ?? draftRecordIdsRef.current.get(record.draftId);
          if (!newRecordId) {
            newRecordId = randomUUID();
            draftRecordIdsRef.current.set(record.draftId, newRecordId);
          }
          const recordIdForSave = newRecordId;
          const savedRecord = alreadyCreatedId
            ? await updateRecordMutation.mutateAsync({ id: alreadyCreatedId, updates: recordData })
            : await createOrUpdateById({
                table: "records",
                create: () => createRecordMutation.mutateAsync({ ...recordData, id: recordIdForSave }),
                update: () =>
                  updateRecordMutation.mutateAsync({ id: recordIdForSave, updates: recordData }),
              });
          createdRecordIdsRef.current.set(record.draftId, savedRecord.id);
          registeredNew = true;
          const validSplitTimes = buildValidSplitTimes(record.splitTimes, record.styleId, swimStyles);
          // 作成済みの記録を再保存するときは、スプリットを全部消した場合も空配列で置き換える
          if (
            savedRecord &&
            (validSplitTimes.length > 0 || (alreadyCreatedId && !refetchedDraftIds.has(record.draftId)))
          ) {
            await replaceSplitTimesMutation.mutateAsync({
              recordId: savedRecord.id,
              splitTimes: validSplitTimes,
            });
          }
          // 動画アップロード (pending asset は record.draftId で管理)
          const pendingAsset = pendingVideoAssetRef.current.get(record.draftId);
          if (pendingAsset && savedRecord) {
            const videoToken = await getAccessToken();
            if (!videoToken) {
              Alert.alert(
                t("recordMobile.videoUploadFailedTitle"),
                t("recordMobile.videoUploadFailedSession"),
              );
            } else {
              try {
                await uploadVideo({
                  type: "record",
                  id: savedRecord.id,
                  videoUri: pendingAsset.uri,
                  mimeType: pendingAsset.mimeType,
                  accessToken: videoToken,
                });
              } catch (err) {
                console.error("動画アップロードエラー:", err);
                const errorDetail = toUserFacingMessage(err, t("common.error"));
                Alert.alert(
                  t("recordMobile.videoUploadFailedTitle"),
                  `${t("recordMobile.videoUploadFailedSaved")}\n\n${errorDetail}`,
                );
              }
            }
            pendingVideoAssetRef.current.delete(record.draftId);
            syncPendingVideoCount();
          }
        }
      }

      // --- SwimHub Timer の受け渡しを、保存した記録に紐づける ---
      // 記録の保存が済んでから呼ぶ。失敗しても記録は保存済みなので、お知らせだけ出す
      // (保存し直せば、記録 ID が同じなので同じ記録の更新になる)
      // このフォームで反映した受け渡しを、それぞれ反映した行の記録に紐づける
      if (savedCompetitionId && showRecordTab) {
        const noticeKeys = new Set<string>();
        for (const [targetDraftId, handoffId] of Array.from(timerLinksRef.current.entries())) {
          const targetRow = records.find((r) => r.draftId === targetDraftId);
          const targetRecordId =
            createdRecordIdsRef.current.get(targetDraftId) ?? targetRow?.existingRecordId;
          if (!targetRow || targetRow.styleId === "" || !(targetRow.time > 0) || !targetRecordId) {
            continue;
          }
          const consumed = await consumeTimerHandoff({
            handoffId,
            recordId: targetRecordId,
            accessToken,
          });
          if (!consumed) noticeKeys.add("timerHandoff.save.consumeFailed");
          else if (consumed.videoDropped === "premium_required") {
            noticeKeys.add("timerHandoff.save.videoDroppedPremium");
          } else if (consumed.videoDropped === "attach_failed") {
            noticeKeys.add("timerHandoff.save.videoAttachFailed");
          }
        }
        if (noticeKeys.size > 0) {
          Alert.alert(
            t("common.notice"),
            Array.from(noticeKeys)
              .map((key) => t(key))
              .join("\n\n"),
          );
        }
      }

      // 計測に行く前の下書き (#53) は、保存できたので消す
      if (draftRequestIdRef.current) {
        draftRequestIdRef.current = null;
        await clearCompetitionFormDraft().catch(() => {});
      }

      // クエリ無効化
      void invalidateCalendarAfterSave(queryClient, { competitionId: savedCompetitionId });
      if (competitionTeamId) {
        queryClient.invalidateQueries({ queryKey: teamKeys.competitions(competitionTeamId) });
      }

      if (registeredNew) {
        void requestStoreReviewOnce(() => hasPendingAchievementPrompt(queryClient, supabase));
      }

      // navigation.goBack() はここで直接呼ばず、isSaved を state 化してレンダーを
      // 経由させる (usePreventRemove が preventRemove=false を読んだ後に goBack() する)
      setIsSaved(true);
    } catch (error) {
      console.error("保存エラー:", error);
      const msg = toUserFacingMessage(error, t("competition.mobile.saveFailed"));
      setSaveError(msg);
      Alert.alert(t("common.error"), msg, [{ text: "OK" }]);
    } finally {
      isSubmittingRef.current = false;
      setIsSaving(false);
    }
  }, [
    validateAll,
    getAccessToken,
    resolvedCompetitionId,
    isEditMode,
    canEditCompetitionDetails,
    isResolvingCompetitionPermission,
    date,
    endDate,
    title,
    place,
    poolType,
    competitionNote,
    newImageFiles,
    savedImagePaths,
    deletedImageIds,
    showEntryTab,
    showRecordTab,
    entries,
    isSkippableEntryRow,
    records,
    swimStyles,
    competitionTeamId,
    supabase,
    queryClient,
    createCompetitionMutation,
    updateCompetitionMutation,
    createRecordMutation,
    updateRecordMutation,
    deleteRecordMutation,
    replaceSplitTimesMutation,
    entryApi,
    profile,
    syncCompetition,
    syncPendingVideoCount,
    t,
  ]);

  // ---- SwimHub Timer で計測 (#53) ----
  // フォーム全体の下書きを保存してから timer を開く。戻りのリンクで下書きから復元し、
  // 計測した行に結果を反映する。端末のローカル画像・保留中の動画は下書きに含めない
  const handleMeasureWithTimer = useCallback(
    async (record: RecordDraftRow) => {
      if (!authUser) return;
      const requestId = randomUUID();
      const form: CompetitionFormDraftForm = {
        competitionId: resolvedCompetitionId ?? null,
        sourceRouteKey: route.key ?? null,
        teamId: competitionTeamId,
        date,
        endDate,
        title,
        place,
        poolType,
        competitionNote,
        entries,
        records,
        activeEntryIndex,
        activeRecordIndex,
        targetRecordDraftId: record.draftId,
        timerLinks: Object.fromEntries(timerLinksRef.current),
      };
      try {
        await saveCompetitionFormDraft({
          requestId,
          userId: authUser.id,
          savedAt: new Date().toISOString(),
          form,
        });
      } catch (error) {
        console.error("下書きの保存エラー:", error);
        Alert.alert(t("common.error"), t("timerHandoff.form.measureFailed"));
        return;
      }
      draftRequestIdRef.current = requestId;
      pendingMeasureRef.current = { requestId, draftId: record.draftId };
      const distance = swimStyles.find((s) => String(s.id) === record.styleId)?.distance ?? null;
      const result = await openTimerMeasure({ requestId, distance });
      if (result !== "opened") {
        // timer を開けなかった。戻りのリンクは来ないので、保存した下書きは要らない
        draftRequestIdRef.current = null;
        pendingMeasureRef.current = null;
        await clearCompetitionFormDraft().catch(() => {});
        if (result === "unavailable") {
          Alert.alert(t("common.notice"), t("timerHandoff.form.timerNotInstalled"));
        }
      }
    },
    [
      authUser,
      route.key,
      resolvedCompetitionId,
      competitionTeamId,
      date,
      endDate,
      title,
      place,
      poolType,
      competitionNote,
      entries,
      records,
      activeEntryIndex,
      activeRecordIndex,
      swimStyles,
      t,
    ],
  );

  // ---- エントリー操作 ----
  const addEntry = useCallback(() => {
    const firstStyle = findDefaultStyle(swimStyles, poolTypeRef.current) ?? null;
    setEntries((prev) => {
      const next = [
        ...prev,
        {
          draftId: `entry-${Date.now()}-${Math.random()}`,
          styleId: firstStyle?.id ? String(firstStyle.id) : "",
          entryTime: 0,
          entryTimeDisplayValue: "",
          note: "",
          isRelaying: false,
        },
      ];
      setActiveEntryIndex(next.length - 1);
      return next;
    });
  }, [swimStyles]);

  const removeEntry = useCallback((draftId: string) => {
    setEntries((prev) => {
      if (prev.length <= 1) return prev;
      const removedIndex = prev.findIndex((e) => e.draftId === draftId);
      const next = prev.filter((e) => e.draftId !== draftId);
      setActiveEntryIndex((cur) => {
        const newLen = next.length;
        if (cur >= newLen) return newLen - 1;
        if (cur > removedIndex) return cur - 1;
        return cur;
      });
      return next;
    });
  }, []);

  const updateEntry = useCallback((draftId: string, updates: Partial<EntryDraftRow>) => {
    setEntries((prev) =>
      prev.map((entry, index) => {
        if (entry.draftId !== draftId) return entry;
        const updated = { ...entry, ...updates };
        if ("entryTimeDisplayValue" in updates) {
          const tv = updates.entryTimeDisplayValue || "";
          const parsed = tv.trim() !== "" ? (parseTimeFlexible(tv) ?? 0) : 0;
          // 呼び出し元が entryTime を明示的に渡した場合はそちらを権威とする
          // (例: applyEntryBestTimePrefill はバッジと同じ生値を渡す。formatTimeBest ⇄
          // parseTimeFlexible の往復は 1 ULP 非可逆なため、ここで再パース結果に
          // 上書きすると保存値がバッジの値からずれる)。エラー表示の判定・更新は
          // 手入力時と同じくこの再パース結果を使い続ける (ガードするのは代入のみ)。
          if (!("entryTime" in updates)) {
            updated.entryTime = parsed;
          }
          if (tv.trim() !== "" && parsed <= 0) {
            setEntryErrors((prev) => ({
              ...prev,
              [`entryTime-${index}`]: t("competition.entry.timeFormatInvalid"),
            }));
          } else {
            setEntryErrors((prev) => {
              const next = { ...prev };
              delete next[`entryTime-${index}`];
              return next;
            });
          }
        }
        return updated;
      }),
    );
  }, [t]);

  // ---- エントリータイム blur 時の確定・再フォーマット ----
  // parseTimeFlexible で構造ガードし、"1.23.45" のような入力もクイック解釈
  // (1:23.45) で確定する。解釈不能な入力のみ確定拒否 + エラー表示
  const handleEntryTimeBlur = useCallback(
    (draftId: string) => {
      setEntries((prev) =>
        prev.map((entry, index) => {
          if (entry.draftId !== draftId) return entry;
          const raw = entry.entryTimeDisplayValue.trim();
          if (raw === "") {
            setEntryErrors((prevErrors) => {
              const next = { ...prevErrors };
              delete next[`entryTime-${index}`];
              return next;
            });
            return { ...entry, entryTime: 0 };
          }
          const parsed = parseTimeFlexible(raw);
          if (parsed === null) {
            setEntryErrors((prevErrors) => ({
              ...prevErrors,
              [`entryTime-${index}`]: t("competition.entry.timeFormatInvalid"),
            }));
            return { ...entry, entryTime: 0 };
          }
          setEntryErrors((prevErrors) => {
            const next = { ...prevErrors };
            delete next[`entryTime-${index}`];
            return next;
          });
          return {
            ...entry,
            entryTime: parsed,
            entryTimeDisplayValue: formatTimeBest(parsed),
          };
        }),
      );
    },
    [t],
  );

  // ---- レコード操作 ----
  const addRecord = useCallback(() => {
    const firstStyle = findDefaultStyle(swimStyles, poolTypeRef.current) ?? null;
    setRecords((prev) => {
      const next = [
        ...prev,
        {
          draftId: `record-${Date.now()}-${Math.random()}`,
          styleId: firstStyle?.id ? String(firstStyle.id) : "",
          time: 0,
          timeDisplayValue: "",
          isRelaying: false,
          splitTimes: [],
          note: "",
          reactionTime: "",
          videoPath: null,
          videoThumbnailPath: null,
        },
      ];
      setActiveRecordIndex(next.length - 1);
      return next;
    });
  }, [swimStyles]);

  const removeRecord = useCallback(
    (draftId: string) => {
      // setRecords の updater は純粋に保つ。ref の mutation と非 React state の同期は
      // updater の外で行うが、実行するかどうかの判定は updater 内の
      // `prev.length <= 1` チェックのみを唯一の権威とする。render スコープの
      // records.length (クロージャ固定値) で判定すると、同一 tick 内で連続削除された
      // 場合に古いクロージャの判定が権威と乖離し、行は残るのに保留動画だけ消える
      // データロスが起きうる。
      let didRemove = false;
      setRecords((prev) => {
        if (prev.length <= 1) return prev;
        didRemove = true;
        const removedIndex = prev.findIndex((r) => r.draftId === draftId);
        const next = prev.filter((r) => r.draftId !== draftId);
        setActiveRecordIndex((cur) => {
          const newLen = next.length;
          if (cur >= newLen) return newLen - 1;
          if (cur > removedIndex) return cur - 1;
          return cur;
        });
        return next;
      });
      if (didRemove) {
        pendingVideoAssetRef.current.delete(draftId);
        syncPendingVideoCount();
      }
    },
    [syncPendingVideoCount],
  );

  const updateRecord = useCallback(
    (draftId: string, updates: Partial<RecordDraftRow>) => {
      setRecords((prev) =>
        prev.map((r) => (r.draftId === draftId ? { ...r, ...updates } : r)),
      );
    },
    [],
  );

  // ---- 双方向リンク: entry ⇔ record (styleId 突き合わせ。web CompetitionTabModal の
  // handleEntryStyleChange / handleLinkedRecordStyleChange 等の元実装は index 突き合わせ
  // だったが、entries/records の行数・並び順が一致しなくなりうる理由は
  // mergeEntriesIntoRecords の JSDoc を参照。mobile はここで styleId 突き合わせに変更した
  // (linkedEntryTime のバッジ表示を styleId 突き合わせにしたのと同じ理由)。----
  //
  // findLinkedRowDraftId には必ず変更前の entries/records をそのまま渡すこと。
  // updateEntry/updateRecord で state を更新する前に (＝この関数呼び出しの時点で
  // まだ styleId が書き換わっていない entries/records を使って) 相手の draftId を
  // 計算してから、その後で更新系の呼び出しを行う。
  // 種目を変えた先がリレー (引き継ぎ) 不可の種目 (100m 背泳ぎなど) なら is_relaying を false に戻す。
  // 戻さないと、トグルが見えないまま true が保存され「R」が付く (CMP-18。web の大会フォームも同じ規則)
  const relayResetFor = (styleId: string): { isRelaying?: false } => {
    const option = styleId ? getStyleOption(Number(styleId)) : undefined;
    return option != null && canRelay(option) ? {} : { isRelaying: false };
  };

  const handleEntryStyleChange = useCallback(
    (draftId: string, styleId: string) => {
      const current = entries.find((e) => e.draftId === draftId);
      // StyleChipSelector は距離・泳法のチップを押すたびに onChange を呼ぶため、
      // 同じ種目に解決されたときは何もしない (入力中のタイムを消さない)
      if (current && current.styleId === styleId) return;
      const linkedRecordDraftId = findLinkedRowDraftId(entries, draftId, records);
      // 種目を変えたら入力中のエントリータイムは捨てる (別種目のタイムが
      // そのまま残ると誤ったエントリーになるため。ユーザー裁定: 消してよい)
      updateEntry(draftId, { styleId, entryTime: 0, entryTimeDisplayValue: "", ...relayResetFor(styleId) });
      if (linkedRecordDraftId) {
        updateRecord(linkedRecordDraftId, { styleId, ...relayResetFor(styleId) });
      }
      // 種目を選んだら、その行の「種目を選択してください」を消す (次の保存まで残っていた)
      if (styleId) {
        const index = entries.findIndex((e) => e.draftId === draftId);
        setEntryErrors((prev) => {
          if (!prev[`style-${index}`]) return prev;
          const next = { ...prev };
          delete next[`style-${index}`];
          return next;
        });
      }
    },
    [updateEntry, updateRecord, entries, records],
  );

  // ---- ベストタイム流用 (Sprint Contract 裁定1: バッジに表示されている値と常に同一) ----
  // 呼び出し元は entryBestTime.time (バッジ算出と同じ getBestTimeForEntry の戻り値) を渡すこと。
  // ここで別の取得経路を新設しない。
  // entryTime は bestTimeValue をそのまま渡す (updateEntry 側で entryTime in updates を
  // ガードにして再パース上書きを止めているため、保存値がバッジの生値と一致する。
  // formatTimeBest ⇄ parseTimeFlexible の往復は 1 ULP 非可逆で、表示専用の
  // entryTimeDisplayValue に頼ると保存値が劣化する)。
  const applyEntryBestTimePrefill = useCallback(
    (draftId: string, bestTimeValue: number) => {
      updateEntry(draftId, {
        entryTime: bestTimeValue,
        entryTimeDisplayValue: formatTimeBest(bestTimeValue),
      });
    },
    [updateEntry],
  );

  // ---- 水路 (pool_type) 変更 ----
  // poolType は大会1件に対して1値 (全エントリー行が共有)。
  // 長水路に変えたとき、長水路では行わない種目 (25m・100m 個人メドレー) を選んでいる行があれば
  // 確認する。了承したらその行の種目を未選択に戻す (タイムは残す)。やめたら水路は変えない
  const handlePoolTypeChange = useCallback(
    (value: number) => {
      if (value !== 1) {
        setPoolType(value);
        return;
      }
      const isInvalid = (styleId: string) =>
        styleId !== "" && !isStyleValidForPool(Number(styleId), 1);
      // エントリー行とひも付いたレース記録行は 1 件として数える (同じ種目を 2 回数えない)
      const invalidEntries = entries.filter((e) => isInvalid(e.styleId));
      const unlinkedInvalidRecords = records.filter(
        (r) =>
          isInvalid(r.styleId) &&
          !invalidEntries.some((e) => findLinkedRowDraftId(entries, e.draftId, records) === r.draftId),
      );
      const count = invalidEntries.length + unlinkedInvalidRecords.length;
      if (count === 0) {
        setPoolType(value);
        return;
      }
      Alert.alert(t("common.notice"), t("forms.competition.poolChangeClearStylesConfirm", { count }), [
        { text: t("common.cancel"), style: "cancel" },
        {
          text: t("common.ok"),
          onPress: () => {
            setPoolType(value);
            setEntries((prev) =>
              prev.map((e) => (isInvalid(e.styleId) ? { ...e, styleId: "", isRelaying: false } : e)),
            );
            setRecords((prev) =>
              prev.map((r) => (isInvalid(r.styleId) ? { ...r, styleId: "", isRelaying: false } : r)),
            );
          },
        },
      ]);
    },
    [entries, records, t],
  );

  const handleEntryToggleRelaying = useCallback(
    (draftId: string, next: boolean) => {
      const linkedRecordDraftId = findLinkedRowDraftId(entries, draftId, records);
      updateEntry(draftId, { isRelaying: next });
      if (linkedRecordDraftId) {
        updateRecord(linkedRecordDraftId, { isRelaying: next });
      }
    },
    [updateEntry, updateRecord, entries, records],
  );

  const handleRecordStyleChange = useCallback(
    (draftId: string, styleId: string) => {
      const linkedEntryDraftId = findLinkedRowDraftId(records, draftId, entries);
      updateRecord(draftId, { styleId, ...relayResetFor(styleId) });
      if (linkedEntryDraftId) {
        updateEntry(linkedEntryDraftId, { styleId, ...relayResetFor(styleId) });
      }
    },
    [updateRecord, updateEntry, records, entries],
  );

  const handleRecordToggleRelaying = useCallback(
    (draftId: string, next: boolean) => {
      const linkedEntryDraftId = findLinkedRowDraftId(records, draftId, entries);
      updateRecord(draftId, { isRelaying: next });
      if (linkedEntryDraftId) {
        updateEntry(linkedEntryDraftId, { isRelaying: next });
      }
    },
    [updateRecord, updateEntry, records, entries],
  );

  // ---- タイム入力 ----
  // 入力中は生文字列を保持し、blur / 保存時の確定値と同じ parseTimeFlexible で
  // パースする (quick-carry コンテキストなし)。
  const handleRecordTimeChange = useCallback(
    (draftId: string, value: string) => {
      const newTime = parseTimeFlexible(value) ?? 0;
      setRecords((prev) =>
        prev.map((r) => {
          if (r.draftId !== draftId) return r;
          const style = swimStyles.find((s) => s.id.toString() === r.styleId);
          const raceDistance = style?.distance;
          let updatedSplitTimes = [...r.splitTimes];
          if (raceDistance && newTime > 0) {
            const existingSplitIndex = updatedSplitTimes.findIndex(
              (st) => typeof st.distance === "number" && st.distance === raceDistance,
            );
            if (existingSplitIndex >= 0) {
              updatedSplitTimes = updatedSplitTimes.map((st, idx) =>
                idx === existingSplitIndex
                  ? {
                      ...st,
                      splitTime: newTime,
                      splitTimeDisplayValue: formatSecondsToDisplay(newTime),
                    }
                  : st,
              );
            } else {
              updatedSplitTimes.push({
                distance: raceDistance,
                splitTime: newTime,
                splitTimeDisplayValue: formatSecondsToDisplay(newTime),
              });
            }
          } else if (raceDistance && value.trim() === "") {
            // タイムを消したら、タイムから作った最終地点のスプリット行も消す (残すと古い値が
            // 表示され続ける。この行は画面から削除できない)。入力途中の解釈できない値では
            // 消さない (打鍵ごとに行が消えて出る)
            updatedSplitTimes = updatedSplitTimes.filter(
              (st) => !(typeof st.distance === "number" && st.distance === raceDistance),
            );
          }
          return {
            ...r,
            timeDisplayValue: value,
            time: newTime,
            splitTimes: updatedSplitTimes,
          };
        }),
      );
    },
    [swimStyles],
  );

  // blur 時に確定値へ再フォーマット (web formatTimeBest と同一表示)。
  // parseTimeFlexible で構造ガードし、解釈不能な入力のみ確定せずエラー表示する
  const handleRecordTimeBlur = useCallback(
    (draftId: string) => {
      setRecords((prev) =>
        prev.map((r, index) => {
          if (r.draftId !== draftId) return r;
          const raw = r.timeDisplayValue.trim();
          if (raw === "") {
            setRecordErrors((prevErrors) => {
              const next = { ...prevErrors };
              delete next[`time-${index}`];
              return next;
            });
            return { ...r, time: 0 };
          }
          const parsed = parseTimeFlexible(raw);
          if (parsed === null) {
            setRecordErrors((prevErrors) => ({
              ...prevErrors,
              [`time-${index}`]: t("recordMobile.form.timeFormatInvalid"),
            }));
            return { ...r, time: 0 };
          }
          setRecordErrors((prevErrors) => {
            const next = { ...prevErrors };
            delete next[`time-${index}`];
            return next;
          });
          return {
            ...r,
            time: parsed,
            timeDisplayValue: formatTimeBest(parsed),
          };
        }),
      );
    },
    [t],
  );

  // ---- 反応時間: blur 時に parseReactionTimeInput で構造ガードし、
  // 解釈不能な入力・範囲外の入力は確定せずエラー表示する (タイム入力と同一方式) ----
  const handleReactionTimeBlur = useCallback(
    (draftId: string) => {
      setRecords((prev) =>
        prev.map((r, index) => {
          if (r.draftId !== draftId) return r;
          const raw = r.reactionTime.trim();
          if (raw === "") {
            setRecordErrors((prevErrors) => {
              const next = { ...prevErrors };
              delete next[`reactionTime-${index}`];
              return next;
            });
            return { ...r, reactionTime: "" };
          }
          const parsed = parseReactionTimeInput(raw);
          if (parsed === null) {
            setRecordErrors((prevErrors) => ({
              ...prevErrors,
              [`reactionTime-${index}`]: t("recordMobile.form.reactionTimeFormatInvalid"),
            }));
            return r;
          }
          if (!isReactionTimeInRange(parsed)) {
            setRecordErrors((prevErrors) => ({
              ...prevErrors,
              [`reactionTime-${index}`]: t("recordMobile.form.reactionTimeRange"),
            }));
            return r;
          }
          setRecordErrors((prevErrors) => {
            const next = { ...prevErrors };
            delete next[`reactionTime-${index}`];
            return next;
          });
          return { ...r, reactionTime: String(Math.round(parsed * 100) / 100) };
        }),
      );
    },
    [t],
  );

  // ---- スプリットタイム操作 ----
  // Free プランの課金対象カウントはゴール地点スプリット (distance === raceDistance) を除外する
  // (web useRecordLogForm.countBillableSplitTimes と同一)
  const countBillableSplitTimesOf = useCallback(
    (record: RecordDraftRow): number => {
      const style = swimStyles.find((s) => s.id.toString() === record.styleId);
      return countBillableSplitTimes(record.splitTimes, style?.distance);
    },
    [swimStyles],
  );

  const isSplitTimeLimitReached = useCallback(
    (draftId: string): boolean => {
      if (isPremium) return false;
      const record = records.find((r) => r.draftId === draftId);
      if (!record) return false;
      return countBillableSplitTimesOf(record) >= FREE_PLAN_LIMITS.SPLIT_TIMES_PER_RECORD;
    },
    [isPremium, records, countBillableSplitTimesOf],
  );

  const handleAddSplitTime = useCallback((draftId: string) => {
    setRecords((prev) =>
      prev.map((r) => {
        if (r.draftId !== draftId) return r;
        if (
          !isPremium &&
          countBillableSplitTimesOf(r) >= FREE_PLAN_LIMITS.SPLIT_TIMES_PER_RECORD
        )
          return r;
        return {
          ...r,
          splitTimes: [
            ...r.splitTimes,
            { distance: 0, splitTime: 0, splitTimeDisplayValue: "" },
          ],
        };
      }),
    );
  }, [isPremium, countBillableSplitTimesOf]);

  // 25m/50m ごとの一括追加 (web useRecordLogForm handleAddSplitTimesEvery25m/50m と同一)
  const addSplitTimesEvery = useCallback(
    (draftId: string, interval: 25 | 50) => {
      setRecords((prev) =>
        prev.map((r) => {
          if (r.draftId !== draftId) return r;
          const style = swimStyles.find((s) => s.id.toString() === r.styleId);
          if (!style || !style.distance) return r;
          const raceDistance = style.distance;

          const existingDistances = new Set(
            r.splitTimes
              .map((st) =>
                typeof st.distance === "number"
                  ? st.distance
                  : st.distance === ""
                    ? null
                    : parseFloat(String(st.distance)) || null,
              )
              .filter((d): d is number => d !== null),
          );

          let newSplits: SplitTimeData[] = [];
          for (let distance = interval; distance <= raceDistance; distance += interval) {
            if (!existingDistances.has(distance)) {
              newSplits.push({ distance, splitTime: 0, splitTimeDisplayValue: "" });
            }
          }
          if (newSplits.length === 0) return r;

          // Free ユーザーは制限内に切り詰める (ゴール地点スプリットは常に許可)
          if (!isPremium) {
            newSplits = limitSplitTimesForFreePlan(newSplits, {
              isPremium,
              raceDistance,
              existingBillableCount: countBillableSplitTimesOf(r),
            }).splitTimes;
            if (newSplits.length === 0) return r;
          }

          return { ...r, splitTimes: [...r.splitTimes, ...newSplits] };
        }),
      );
    },
    [swimStyles, isPremium, countBillableSplitTimesOf],
  );

  const handleSplitTimeChange = useCallback(
    (
      draftId: string,
      splitIndex: number,
      field: "distance" | "splitTime",
      value: string,
    ) => {
      setRecords((prev) =>
        prev.map((r) => {
          if (r.draftId !== draftId) return r;
          const style = swimStyles.find((s) => s.id.toString() === r.styleId);
          const raceDistance = style?.distance;
          // ゴール地点スプリット (distance === raceDistance) のタイムを編集した場合は
          // 逆方向にも同期する (タイム → スプリットは handleRecordTimeChange 側で対応済み)
          let syncedTime: number | undefined;
          let syncedTimeDisplayValue: string | undefined;
          const updatedSplitTimes = r.splitTimes.map((st, i) => {
            if (i !== splitIndex) return st;
            if (field === "distance") {
              if (value.endsWith(".")) return { ...st, distance: value };
              const numValue = parseFloat(value);
              return { ...st, distance: isNaN(numValue) ? value : numValue };
            }
            // blur / 保存時の確定値と同じ parseTimeFlexible 解釈。入力中は生文字列を保持する
            const parsedTime = value.trim() === "" ? 0 : (parseTimeFlexible(value) ?? 0);
            if (
              raceDistance != null &&
              typeof st.distance === "number" &&
              st.distance === raceDistance
            ) {
              syncedTime = parsedTime;
              syncedTimeDisplayValue = value;
            }
            return {
              ...st,
              splitTimeDisplayValue: value,
              splitTime: parsedTime,
            };
          });
          return {
            ...r,
            splitTimes: updatedSplitTimes,
            ...(syncedTimeDisplayValue !== undefined
              ? { time: syncedTime, timeDisplayValue: syncedTimeDisplayValue }
              : {}),
          };
        }),
      );
    },
    [swimStyles],
  );

  const handleRemoveSplitTime = useCallback((draftId: string, splitIndex: number) => {
    setRecords((prev) =>
      prev.map((r) => {
        if (r.draftId !== draftId) return r;
        return { ...r, splitTimes: r.splitTimes.filter((_, i) => i !== splitIndex) };
      }),
    );
  }, []);

  // スプリットタイムの blur 時に確定値へ再フォーマット (タイム欄と同じ UX)。
  // ゴール地点スプリットの場合はタイムへも同期する (逆方向の同期)
  const handleSplitTimeBlur = useCallback(
    (draftId: string, splitIndex: number) => {
      setRecords((prev) =>
        prev.map((r) => {
          if (r.draftId !== draftId) return r;
          const style = swimStyles.find((s) => s.id.toString() === r.styleId);
          const raceDistance = style?.distance;
          let syncedTime: number | undefined;
          let syncedTimeDisplayValue: string | undefined;
          const updatedSplitTimes = r.splitTimes.map((st, i) => {
            if (i !== splitIndex) return st;
            const parsed = parseTimeFlexible(st.splitTimeDisplayValue);
            if (parsed === null) return st;
            if (
              raceDistance != null &&
              typeof st.distance === "number" &&
              st.distance === raceDistance
            ) {
              syncedTime = parsed;
              syncedTimeDisplayValue = formatTimeBest(parsed);
            }
            return {
              ...st,
              splitTimeDisplayValue: formatTimeBest(parsed),
              splitTime: parsed,
            };
          });
          return {
            ...r,
            splitTimes: updatedSplitTimes,
            ...(syncedTimeDisplayValue !== undefined
              ? { time: syncedTime, timeDisplayValue: syncedTimeDisplayValue }
              : {}),
          };
        }),
      );
    },
    [swimStyles],
  );

  // スプリットタイムを距離昇順でソートして元インデックスを保持 (web RecordLogEntry :190-209)
  const getSortedSplitIndices = useCallback((splitTimes: SplitTimeData[]) => {
    return splitTimes
      .map((st, idx) => ({ st, idx }))
      .sort((a, b) => {
        const distA =
          typeof a.st.distance === "number"
            ? a.st.distance
            : parseFloat(String(a.st.distance)) || 0;
        const distB =
          typeof b.st.distance === "number"
            ? b.st.distance
            : parseFloat(String(b.st.distance)) || 0;
        if (distA === 0 && distB === 0) return a.idx - b.idx;
        if (distA === 0) return 1;
        if (distB === 0) return -1;
        return distA - distB;
      });
  }, []);

  // 距離欄フォーカス時に現在の並び順を固定し、blur で解除して再整列させる
  const handleSplitDistanceFocus = useCallback(
    (splitTimes: SplitTimeData[]) => {
      setFrozenSplitOrder(getSortedSplitIndices(splitTimes).map(({ idx }) => idx));
    },
    [getSortedSplitIndices],
  );

  const handleSplitDistanceBlur = useCallback(() => {
    setFrozenSplitOrder(null);
  }, []);

  // ---- タブ定義 ----
  // 表示するタブ・順序は visibleTabs が唯一の定義元。ここでラベルとエラーバッジだけを
  // 付ける (タブ一覧を別途組み立てるとタブバーとフッターの前後タブが食い違う)。
  const tabs = useMemo(
    (): FormTab<CompetitionTab>[] =>
      visibleTabs.map((id) => ({
        id,
        label: t(COMPETITION_TAB_LABEL_KEYS[id]),
        hasError: tabErrors[id],
      })),
    [visibleTabs, t, tabErrors],
  );

  // ---- フッターボタン用の前後タブ ----
  // record タブは showRecordTab=false (=未来日でエントリー表示中) のときガードする
  // (「次に進む」で無意味な非表示タブへ誘導しないため)
  const { prevTab, nextTab } = useMemo(
    () =>
      getTabNavAdjacency<CompetitionTab>(visibleTabs, activeTab, {
        guardedNextTab: "record",
        isGuarded: !showRecordTab,
      }),
    [visibleTabs, activeTab, showRecordTab],
  );

  // ---- ローディング ----
  if (loadingExisting || loadingStyles || !timerApplied || isResolvingCompetitionPermission) {
    return (
      <View style={styles.container}>
        <LoadingSpinner fullScreen message={t("competition.mobile.loadingInfo")} />
      </View>
    );
  }

  // ---- 権限の確定に失敗 ----
  // フォームを出さずに再試行させる。編集可能かどうかが決まらないまま保存ボタンを
  // 見せると、1件も書き込まないまま画面が閉じる経路に入る
  // (isCompetitionPermissionUnavailable の定義コメント参照)。
  if (isCompetitionPermissionUnavailable) {
    return (
      <View style={styles.container}>
        <ErrorView
          message={t("forms.tabModal.permissionCheckFailed")}
          fullScreen
          onRetry={() => {
            void refetchCompetitionTeamMembers();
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
        <FormTabBar tabs={tabs} activeTab={activeTab} onTabChange={setActiveTab} variant="competition" />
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
        {/* ---- 大会タブ ---- */}
        {activeTab === "competition" && (
          <View style={[styles.form, styles.formCompact]}>
            {/* 編集権限なし (チーム大会の非管理者かつ非オーナー) の場合は読み取り専用にする */}
            {!canEditCompetitionDetails && (
              <View style={styles.guardMessage}>
                <Text style={styles.guardMessageText}>
                  {t("forms.tabModal.competitionEditRestricted")}
                </Text>
              </View>
            )}

            <CompetitionBasicFields
              date={date}
              endDate={endDate}
              title={title}
              place={place}
              poolType={poolType}
              onDateRangeChange={handleDateRangeChange}
              onTitleChange={setTitle}
              onPlaceChange={setPlace}
              onPoolTypeChange={handlePoolTypeChange}
              errors={competitionErrors}
              disabled={isSaving || !canEditCompetitionDetails}
              locked={!canEditCompetitionDetails}
              placeSuggestions={placeSuggestions}
            />

            {/* メモ */}
            <View style={[styles.section, styles.sectionCompact, styles.horizontalField]}>
              <Text style={[styles.label, styles.horizontalLabel]}>
                {t("competition.form.memoLabel")}
              </Text>
              <TextInput
                style={[
                  styles.input,
                  styles.inputCompact,
                  styles.textArea,
                  styles.horizontalInput,
                  !canEditCompetitionDetails && styles.inputDisabled,
                ]}
                value={competitionNote}
                onChangeText={setCompetitionNote}
                placeholder={t("competition.form.memoPlaceholder")}
                multiline
                numberOfLines={3}
                editable={!isSaving && canEditCompetitionDetails}
              />
            </View>

            {/* 画像 */}
            <View style={[styles.section, styles.sectionCompact]}>
              {canUploadImage(isPremium) ? (
                <ImageUploader
                  existingImages={existingImages}
                  onImagesChange={handleImagesChange}
                  maxImages={3}
                  disabled={isSaving || !canEditCompetitionDetails}
                  label={t("competition.form.imagesLabel")}
                />
              ) : (
                <PremiumBadge feature="image_upload" />
              )}
            </View>
          </View>
        )}

        {/* ---- エントリータブ ---- */}
        {activeTab === "entry" && showEntryTab && (
          <View style={styles.form}>
            <View style={styles.sectionHeader}>
              <Text style={styles.sectionTitle}>{t("competition.entry.title")}</Text>
            </View>

            {/* 種目重複エラーバナー (web CompetitionTabModal entryValidationError と同一) */}
            {entryErrors.duplicate && (
              <View style={styles.errorBanner}>
                <Text style={styles.errorBannerText}>{entryErrors.duplicate}</Text>
              </View>
            )}

            {(() => {
              const entry = entries[activeEntryIndex];
              const index = activeEntryIndex;
              const entryStyle = entry
                ? swimStyles.find((s) => s.id.toString() === entry.styleId)
                : undefined;
              // リレー可否 (StyleChipSelector 内部の canRelay 判定と同一)
              const entryStyleOption = entryStyle ? getStyleOption(entryStyle.id) : undefined;
              const canRelayCurrentEntryStyle =
                entryStyleOption != null && canRelay(entryStyleOption);
              const entryBestTime = entry
                ? getBestTimeForEntry(
                    entryStyle?.name_jp ?? "",
                    poolType,
                    entry.isRelaying,
                    bestTimes,
                  )
                : null;
              const entryGoalTarget =
                entry && authUser
                  ? findGoalTargetTime(goalTargets, {
                      userId: authUser.id,
                      competitionId: resolvedCompetitionId,
                      styleId: Number(entry.styleId),
                      isRelaying: entry.isRelaying,
                    })
                  : null;
              return (
                <ItemTabs
                  count={entries.length}
                  activeIndex={activeEntryIndex}
                  onSelect={setActiveEntryIndex}
                  onAdd={addEntry}
                  addLabel={t("forms.entry.addEvent")}
                  onRemove={(i) => {
                    const target = entries[i];
                    if (target) removeEntry(target.draftId);
                  }}
                  shouldConfirmRemove={(i) => {
                    const target = entries[i];
                    return (
                      !!target &&
                      !isDefaultUntouchedEntry(target, defaultEntryStyleIdRef.current)
                    );
                  }}
                  label={(i) => t("competition.entry.styleNumber", { index: i + 1 })}
                  accent="blue"
                  disabled={isSaving}
                  testID="entry-item-tabs"
                >
                  {entry != null && (
                    <View key={entry.draftId}>
                  {/* ベストタイム参照バッジ (web CompetitionTabModal :1034-1040) */}
                  {(entryBestTime || entryGoalTarget != null) && (
                    <View style={styles.bestTimeBadgeRow}>
                      {/* 目標はベストバッジの真下 (同じ横位置)。ベストが無ければベストの位置に出る */}
                      <View style={styles.badgeColumn}>
                        {entryBestTime && (
                          <View style={styles.bestTimeBadge}>
                            <Text style={styles.bestTimeBadgeText}>
                              {formatBestTimeBadgeText(entryBestTime, t)}
                            </Text>
                          </View>
                        )}
                        {entryGoalTarget != null && <GoalTargetBadge time={entryGoalTarget} />}
                      </View>
                    </View>
                  )}

                  {/* 種目選択 (距離チップ × 泳法チップ)。リレートグルはエントリータイム行にまとめて表示 */}
                  <View style={styles.section}>
                    <Text style={styles.label}>
                      {t("competition.entry.styleLabel")}{" "}
                      <Text style={styles.required}>*</Text>
                    </Text>
                    <StyleChipSelector
                      styles={swimStyles}
                      poolType={poolType === 1 ? 1 : 0}
                      value={entry.styleId}
                      onChange={(styleId) =>
                        handleEntryStyleChange(entry.draftId, styleId)
                      }
                      disabled={isSaving}
                      testID={`entry-style-${index + 1}`}
                    />
                    {entryErrors[`style-${index}`] && (
                      <Text style={styles.errorText}>{entryErrors[`style-${index}`]}</Text>
                    )}
                  </View>

                  {/* エントリータイム + リレー */}
                  <View style={styles.timeReactionRow}>
                    <View style={styles.timeField}>
                      <View style={styles.entryTimeHeaderRow}>
                        <View style={styles.labelRow}>
                          <Text style={[styles.label, styles.labelRowText]}>
                            {t("competition.entry.entryTimeLabel")}
                          </Text>
                          <WaPointsInfoTooltip
                            testID="entry-time-help-icon"
                            ariaLabel={t("forms.timeInput.helpTitle")}
                            tooltipText={t("forms.timeInput.helpBodyBasic")}
                          />
                        </View>
                        <Pressable
                          style={[
                            styles.prefillButton,
                            // records.time は numeric(10,2) NOT NULL だが CHECK(time > 0) が無い
                            // (relay_records.total_time と異なり 0 を DB 制約で排除していない。
                            // supabase/migrations/20251201014342_initial_schema.sql:764)。
                            // entryBestTime.time === 0 を弾かずに流用すると formatTimeBest(0) →
                            // parseTimeFlexible → 0 となり、updateEntry の parsed <= 0 分岐で
                            // timeFormatInvalid エラーが出てしまう (裁定8)。
                            (!entryBestTime || entryBestTime.time <= 0) &&
                              styles.prefillButtonDisabled,
                          ]}
                          onPress={() =>
                            entryBestTime &&
                            entryBestTime.time > 0 &&
                            applyEntryBestTimePrefill(entry.draftId, entryBestTime.time)
                          }
                          disabled={!entryBestTime || entryBestTime.time <= 0 || isSaving}
                        >
                          <Text style={styles.prefillButtonText}>
                            {t("competition.entries.bestTimePrefillButton")}
                          </Text>
                        </Pressable>
                      </View>
                      <TextInput
                        style={[
                          styles.input,
                          entryErrors[`entryTime-${index}`] && styles.inputError,
                        ]}
                        value={entry.entryTimeDisplayValue}
                        onChangeText={(text) =>
                          updateEntry(entry.draftId, { entryTimeDisplayValue: text })
                        }
                        onBlur={() => handleEntryTimeBlur(entry.draftId)}
                        placeholder={t("competition.entry.entryTimePlaceholder")}
                        placeholderTextColor="#9CA3AF"
                        keyboardType="decimal-pad"
                        editable={!isSaving}
                      />
                      {entryErrors[`entryTime-${index}`] && (
                        <Text style={styles.errorText}>{entryErrors[`entryTime-${index}`]}</Text>
                      )}
                      {entry.entryTime > 0 && !entryErrors[`entryTime-${index}`] && (
                        <Text style={styles.timeHint}>
                          {t("competition.entry.inputValueHint", {
                            time: formatTimeBest(entry.entryTime),
                          })}
                        </Text>
                      )}
                    </View>

                    {/* リレー (種目がリレー対応の場合のみラベル・トグルとも表示。非表示時も横幅は詰めない) */}
                    <View style={styles.relayField}>
                      {canRelayCurrentEntryStyle ? (
                        <>
                          <Text style={styles.label}>{t("forms.entry.relayLabel")}</Text>
                          <View style={styles.relaySwitchRow}>
                            <Switch
                              value={entry.isRelaying}
                              onValueChange={(next) =>
                                handleEntryToggleRelaying(entry.draftId, next)
                              }
                              disabled={isSaving}
                              testID={`entry-style-${index + 1}-relay`}
                            />
                          </View>
                        </>
                      ) : (
                        <View style={styles.relaySwitchSpacer} />
                      )}
                    </View>
                  </View>

                  {/* メモ */}
                  <View style={styles.section}>
                    <Text style={styles.label}>{t("competition.entry.memoLabel")}</Text>
                    <TextInput
                      style={[styles.input, styles.textAreaSmall]}
                      value={entry.note}
                      onChangeText={(text) => updateEntry(entry.draftId, { note: text })}
                      placeholder={t("competition.entry.memoPlaceholder")}
                      placeholderTextColor="#9CA3AF"
                      multiline
                      numberOfLines={3}
                      editable={!isSaving}
                    />
                  </View>
                    </View>
                  )}
                </ItemTabs>
              );
            })()}
          </View>
        )}

        {/* ---- レースレコードタブ ---- */}
        {/* visibleTabs を見るのは、タブバーに無いタブのコンテンツを描画しないため。
            showRecordTab だとタブが存在する未来日でガードメッセージごと消えて退行する */}
        {activeTab === "record" && visibleTabs.includes("record") && (
          <View style={styles.form}>
            {!showRecordTab && (
              <View style={styles.guardMessage}>
                <Text style={styles.guardMessageText}>
                  {t("forms.tabModal.recordFutureGuard")}
                </Text>
              </View>
            )}

            {showRecordTab && (() => {
              const record = records[activeRecordIndex];
              const index = activeRecordIndex;
              const recordStyle = record
                ? swimStyles.find((s) => s.id.toString() === record.styleId)
                : undefined;
              const raceDistance = recordStyle?.distance;
              // SwimHub Timer の計測結果を入れた行で種目が未選択のときは、計測した距離の種目に絞る
              // (自動選択はしない)。同じ距離の種目が無ければ絞らない
              const timerTarget = record ? timerTargets[record.draftId] : undefined;
              const isTimerTargetRow = !!timerTarget;
              const recordStyleOptions =
                timerTarget && timerTarget.narrowDistance != null
                  ? narrowStylesByRaceDistance(
                      stylesForPool(swimStyles, poolType),
                      timerTarget.narrowDistance,
                    ).styles
                  : swimStyles;
              // 受け渡しの動画のプレビュー (削除・差し替えはできない。保存すると記録に紐づく)
              const isTimerPreviewVideo =
                isTimerTargetRow &&
                !!record?.videoPath &&
                record.videoPath === timerTarget?.handoff.video_path;
              // リレー可否 (StyleChipSelector 内部の canRelay 判定と同一)
              const recordStyleOption = recordStyle ? getStyleOption(recordStyle.id) : undefined;
              const canRelayCurrentStyle =
                recordStyleOption != null && canRelay(recordStyleOption);
              // 同一種目のエントリータイム (web RecordLogEntry entryInfo バッジ相当)。
              // records と entries の行数が一致しなくなりうる理由は mergeEntriesIntoRecords
              // の JSDoc を参照。配列インデックスではなく styleId で突き合わせる。
              const linkedEntry = record
                ? entries.find((e) => e.styleId === record.styleId && e.entryTime > 0)
                : undefined;
              const linkedEntryTime = linkedEntry ? linkedEntry.entryTime : null;
              // ベストタイム (水路フォールバック付き。web RecordLogEntry currentBestTime 相当)
              const recordBestTime = record
                ? getBestTimeForEntry(
                    recordStyle?.name_jp ?? "",
                    poolType,
                    record.isRelaying,
                    bestTimes,
                  )
                : null;
              const recordGoalTarget =
                record && authUser
                  ? findGoalTargetTime(goalTargets, {
                      userId: authUser.id,
                      competitionId: resolvedCompetitionId,
                      styleId: Number(record.styleId),
                      isRelaying: record.isRelaying,
                    })
                  : null;
              // ラップタイムプレビュー用の有効スプリット (web RecordLogEntry :211-225)
              const validSplitTimes = record
                ? record.splitTimes
                    .map((st) => {
                      const distance =
                        typeof st.distance === "number"
                          ? st.distance
                          : st.distance === ""
                            ? NaN
                            : parseFloat(String(st.distance));
                      if (!isNaN(distance) && distance > 0 && st.splitTime > 0) {
                        return { distance, splitTime: st.splitTime };
                      }
                      return null;
                    })
                    .filter((st): st is { distance: number; splitTime: number } => st !== null)
                : [];
              // 距離欄編集中 (frozenSplitOrder あり) は並び順を固定し、それ以外は距離昇順
              const sortedSplitEntries = record
                ? frozenSplitOrder
                  ? frozenSplitOrder
                      .map((idx) => ({ st: record.splitTimes[idx], idx }))
                      .filter(
                        (entry): entry is { st: SplitTimeData; idx: number } =>
                          entry.st !== undefined,
                      )
                  : getSortedSplitIndices(record.splitTimes)
                : [];
              return (
                <ItemTabs
                  count={records.length}
                  activeIndex={activeRecordIndex}
                  onSelect={setActiveRecordIndex}
                  onAdd={addRecord}
                  addLabel={t("forms.recordLog.addRecord")}
                  onRemove={(i) => {
                    const target = records[i];
                    if (target) removeRecord(target.draftId);
                  }}
                  shouldConfirmRemove={(i) => {
                    const target = records[i];
                    if (!target) return false;
                    const raceDistance = swimStyles.find(
                      (s) => String(s.id) === target.styleId,
                    )?.distance;
                    return hasRecordInput(
                      target,
                      raceDistance,
                      pendingVideoAssetRef.current.has(target.draftId),
                    );
                  }}
                  label={(i) => t("recordMobile.form.recordNumber", { n: i + 1 })}
                  accent="blue"
                  disabled={isSaving}
                  testID="record-item-tabs"
                >
                  {record != null && (
                    <View key={record.draftId}>
                  {isTimerTargetRow && (
                    <View style={styles.timerBanner}>
                      <Ionicons name="stopwatch-outline" size={16} color="#1D4ED8" />
                      <Text style={styles.timerBannerText}>{t("timerHandoff.form.loadedBanner")}</Text>
                    </View>
                  )}
                  {/* 参照バッジ: エントリータイム (blue) + ベストタイム (green) */}
                  {(linkedEntryTime != null || recordBestTime || recordGoalTarget != null) && (
                    <View style={styles.bestTimeBadgeRow}>
                      {linkedEntryTime != null && (
                        <View style={styles.entryTimeBadge}>
                          <Text style={styles.entryTimeBadgeText}>
                            {t("forms.recordLog.entryTimeLabel")} {formatTimeBest(linkedEntryTime)}
                          </Text>
                        </View>
                      )}
                      {/* 目標はベストバッジの真下 (同じ横位置)。ベストが無ければベストの位置に出る */}
                      {(recordBestTime || recordGoalTarget != null) && (
                        <View style={styles.badgeColumn}>
                          {recordBestTime && (
                            <View style={styles.bestTimeBadge}>
                              <Text style={styles.bestTimeBadgeText}>
                                {formatBestTimeBadgeText(recordBestTime, t)}
                              </Text>
                            </View>
                          )}
                          {recordGoalTarget != null && <GoalTargetBadge time={recordGoalTarget} />}
                        </View>
                      )}
                    </View>
                  )}

                  {/* 種目選択 (距離チップ × 泳法チップ)。リレートグルはタイム行にまとめて表示 */}
                  <View style={styles.field}>
                    <Text style={styles.label}>
                      {t("recordMobile.form.styleLabel")}{" "}
                      <Text style={styles.required}>*</Text>
                    </Text>
                    <StyleChipSelector
                      styles={recordStyleOptions}
                      poolType={poolType === 1 ? 1 : 0}
                      value={record.styleId}
                      onChange={(styleId) =>
                        handleRecordStyleChange(record.draftId, styleId)
                      }
                      disabled={isSaving}
                      testID={`record-style-${index + 1}`}
                    />
                    {recordErrors[`style-${index}`] && (
                      <Text style={styles.errorText}>{recordErrors[`style-${index}`]}</Text>
                    )}
                  </View>

                  {/* SwimHub Timer で計測 (#53): 下書きを保存して timer を開き、戻ったらこの行に反映する。
                      Android は timer が未公開で開けないので、公開するまでボタンを出さない */}
                  {Platform.OS !== "android" && (
                    <Pressable
                      style={[styles.timerMeasureButton, isSaving && styles.buttonDisabled]}
                      onPress={() => void handleMeasureWithTimer(record)}
                      disabled={isSaving}
                      accessibilityRole="button"
                      testID={`record-timer-measure-${index + 1}`}
                    >
                      <Ionicons name="stopwatch-outline" size={16} color="#2563EB" />
                      <Text style={styles.timerMeasureButtonText}>
                        {t("timerHandoff.form.measureButton")}
                      </Text>
                    </Pressable>
                  )}

                  {/* タイム + 反応時間 */}
                  <View style={styles.timeReactionRow}>
                    <View style={styles.timeField}>
                      <View style={styles.labelRow}>
                        <Text style={[styles.label, styles.labelRowText]}>
                          {t("recordMobile.form.timeLabel")}{" "}
                          <Text style={styles.required}>*</Text>
                        </Text>
                        <WaPointsInfoTooltip
                          testID="record-time-help-icon"
                          ariaLabel={t("forms.timeInput.helpTitle")}
                          tooltipText={t("forms.timeInput.helpBodyBasic")}
                        />
                      </View>
                      <TextInput
                        style={[styles.input, recordErrors[`time-${index}`] && styles.inputError]}
                        value={record.timeDisplayValue}
                        onChangeText={(text) => handleRecordTimeChange(record.draftId, text)}
                        onBlur={() => handleRecordTimeBlur(record.draftId)}
                        placeholder={t("recordMobile.form.timePlaceholder2")}
                        keyboardType="decimal-pad"
                        editable={!isSaving}
                        testID={`record-time-${index + 1}`}
                      />
                      {recordErrors[`time-${index}`] && (
                        <Text style={styles.errorText}>{recordErrors[`time-${index}`]}</Text>
                      )}
                    </View>

                    {/* 反応時間 (web: step=0.01 / min=-1 / max=2) */}
                    <View style={styles.reactionTimeField}>
                      <Text style={styles.label}>{t("recordMobile.form.reactionTimeLabel")}</Text>
                      <TextInput
                        style={[
                          styles.input,
                          recordErrors[`reactionTime-${index}`] && styles.inputError,
                        ]}
                        value={record.reactionTime}
                        onChangeText={(text) =>
                          updateRecord(record.draftId, { reactionTime: text })
                        }
                        onBlur={() => handleReactionTimeBlur(record.draftId)}
                        placeholder={t("recordMobile.form.reactionTimePlaceholder")}
                        keyboardType="numbers-and-punctuation"
                        editable={!isSaving}
                      />
                      {recordErrors[`reactionTime-${index}`] && (
                        <Text style={styles.errorText}>
                          {recordErrors[`reactionTime-${index}`]}
                        </Text>
                      )}
                    </View>

                    {/* リレー (種目がリレー対応の場合のみラベル・トグルとも表示。非表示時も横幅は詰めない) */}
                    <View style={styles.relayField}>
                      {canRelayCurrentStyle ? (
                        <>
                          <Text style={styles.label}>{t("forms.recordLog.relayLabel")}</Text>
                          <View style={styles.relaySwitchRow}>
                            <Switch
                              value={record.isRelaying}
                              onValueChange={(next) =>
                                handleRecordToggleRelaying(record.draftId, next)
                              }
                              disabled={isSaving}
                              testID={`record-style-${index + 1}-relay`}
                            />
                          </View>
                        </>
                      ) : (
                        <View style={styles.relaySwitchSpacer} />
                      )}
                    </View>
                  </View>

                  {/* スプリットタイム */}
                  <View style={styles.field}>
                    <View style={styles.splitTimeHeader}>
                      <Text style={styles.label}>{t("recordMobile.form.splitTimeLabel")}</Text>
                      <View style={styles.splitTimeButtons}>
                        <Pressable
                          style={[
                            styles.addSplitButton,
                            (!raceDistance || isSplitTimeLimitReached(record.draftId)) &&
                              styles.addButtonDisabled,
                          ]}
                          onPress={() => addSplitTimesEvery(record.draftId, 25)}
                          disabled={
                            isSaving || !raceDistance || isSplitTimeLimitReached(record.draftId)
                          }
                        >
                          <Text style={styles.addSplitButtonText}>
                            {t("recordMobile.form.addEvery25m")}
                          </Text>
                        </Pressable>
                        <Pressable
                          style={[
                            styles.addSplitButton,
                            (!raceDistance || isSplitTimeLimitReached(record.draftId)) &&
                              styles.addButtonDisabled,
                          ]}
                          onPress={() => addSplitTimesEvery(record.draftId, 50)}
                          disabled={
                            isSaving || !raceDistance || isSplitTimeLimitReached(record.draftId)
                          }
                        >
                          <Text style={styles.addSplitButtonText}>
                            {t("recordMobile.form.addEvery50m")}
                          </Text>
                        </Pressable>
                        <Pressable
                          style={[
                            styles.addSplitButton,
                            isSplitTimeLimitReached(record.draftId) && styles.addButtonDisabled,
                          ]}
                          onPress={() => handleAddSplitTime(record.draftId)}
                          disabled={isSaving || isSplitTimeLimitReached(record.draftId)}
                        >
                          <Text style={styles.addSplitButtonText}>
                            {t("recordMobile.form.addButton")}
                          </Text>
                        </Pressable>
                      </View>
                    </View>
                    {sortedSplitEntries.length > 0 && (
                      <View style={styles.splitTimeTable}>
                        {sortedSplitEntries.map(
                          ({ st: splitTime, idx: splitIndex }, rowIndex, rows) => (
                          <View
                            key={splitIndex}
                            style={[
                              styles.splitTimeRow,
                              rowIndex === rows.length - 1 && styles.splitTimeRowLast,
                            ]}
                          >
                            <View style={styles.splitTimeDistance}>
                              <TextInput
                                style={[styles.input, styles.splitTimeDistanceValue]}
                                value={
                                  typeof splitTime.distance === "number" && splitTime.distance > 0
                                    ? String(splitTime.distance)
                                    : typeof splitTime.distance === "string"
                                      ? splitTime.distance
                                      : ""
                                }
                                onChangeText={(text) => {
                                  if (text === "" || /^\d+(\.\d*)?$/.test(text)) {
                                    handleSplitTimeChange(
                                      record.draftId,
                                      splitIndex,
                                      "distance",
                                      text,
                                    );
                                  }
                                }}
                                onFocus={() => handleSplitDistanceFocus(record.splitTimes)}
                                onBlur={handleSplitDistanceBlur}
                                keyboardType="decimal-pad"
                                editable={!isSaving}
                              />
                              <Text style={styles.splitTimeUnitText}>m</Text>
                            </View>
                            <TextInput
                              style={[styles.input, styles.splitTimeTime]}
                              value={splitTime.splitTimeDisplayValue}
                              onChangeText={(text) =>
                                handleSplitTimeChange(record.draftId, splitIndex, "splitTime", text)
                              }
                              onBlur={() => handleSplitTimeBlur(record.draftId, splitIndex)}
                              placeholder={t("recordMobile.form.splitPlaceholder")}
                              keyboardType="decimal-pad"
                              editable={!isSaving}
                            />
                            {/* ゴール地点スプリット (distance === raceDistance) は削除不可 (web :449-461) */}
                            {!(
                              typeof splitTime.distance === "number" &&
                              splitTime.distance === raceDistance
                            ) ? (
                              <Pressable
                                style={styles.removeButton}
                                onPress={() => handleRemoveSplitTime(record.draftId, splitIndex)}
                                disabled={isSaving}
                              >
                                <Feather name="trash-2" size={16} color="#EF4444" />
                              </Pressable>
                            ) : (
                              <View style={styles.removeButtonSpacer} />
                            )}
                          </View>
                          ),
                        )}
                      </View>
                    )}

                    {/* ラップタイムプレビュー (web RecordLogEntry :468) */}
                    {validSplitTimes.length > 0 && (
                      <LapTimeDisplay
                        splitTimes={withGoalSplit(validSplitTimes, raceDistance, record.time)}
                        raceDistance={raceDistance}
                      />
                    )}

                    {isSplitTimeLimitReached(record.draftId) && (
                      <View style={{ marginTop: 8 }}>
                        <PremiumBadge feature="split_time_limit" compact />
                      </View>
                    )}
                  </View>

                  {/* メモ */}
                  <View style={styles.field}>
                    <Text style={styles.label}>{t("recordMobile.form.memoLabel")}</Text>
                    <TextInput
                      style={[styles.input, styles.textAreaSmall]}
                      value={record.note}
                      onChangeText={(text) => updateRecord(record.draftId, { note: text })}
                      placeholder={t("recordMobile.form.memoPlaceholder")}
                      multiline
                      numberOfLines={3}
                      editable={!isSaving}
                    />
                  </View>

                  {/* 動画 (編集時は既存動画を表示し、削除・差し替え可能。web :1195-1197) */}
                  <View style={styles.field}>
                    <Text style={styles.label}>{t("recordMobile.form.videoLabel")}</Text>
                    <VideoUploader
                      key={`${record.draftId}:${timerTarget?.handoff.id ?? ""}`}
                      type="record"
                      id={record.existingRecordId}
                      existingVideoPath={record.videoPath}
                      existingThumbnailPath={record.videoThumbnailPath}
                      isPremium={isPremium}
                      disabled={isTimerPreviewVideo}
                      onUploadComplete={(vPath, tPath) =>
                        updateRecord(record.draftId, {
                          videoPath: vPath,
                          videoThumbnailPath: tPath,
                        })
                      }
                      onDelete={() =>
                        updateRecord(record.draftId, {
                          videoPath: null,
                          videoThumbnailPath: null,
                        })
                      }
                      onPendingVideoAsset={(asset) => {
                        if (asset) {
                          pendingVideoAssetRef.current.set(record.draftId, asset);
                        } else {
                          pendingVideoAssetRef.current.delete(record.draftId);
                        }
                        syncPendingVideoCount();
                      }}
                    />
                    {isTimerTargetRow && timerTarget?.videoNotAttached && (
                      <Text style={styles.timerVideoNotAttachedText}>
                        {t("timerHandoff.form.videoNotAttached")}
                      </Text>
                    )}
                  </View>
                    </View>
                  )}
                </ItemTabs>
              );
            })()}
          </View>
        )}
      </ScrollView>

      {/* 保存ボタン (画面下部固定) */}
      <SafeAreaView edges={["bottom"]} style={styles.footer}>
        <View style={styles.footerButtonRow}>
          {prevTab && (
            <Pressable
              style={[styles.outlineButton, isSaving && styles.buttonDisabled]}
              onPress={() => setActiveTab(prevTab)}
              disabled={isSaving}
              testID="competition-tab-form-back"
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
              isSaving && styles.buttonDisabled,
            ]}
            onPress={handleSave}
            disabled={isSaving}
            testID="competition-tab-form-save"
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
              testID="competition-tab-form-next"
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

// ---- ヘルパー関数 ----

/** 計測結果を記録行に反映する。タイム・スプリットは置き換え、メモは追記、動画は受け渡しにあれば置き換える */
function fillRecordFromHandoff(
  row: RecordDraftRow,
  input: ReturnType<typeof buildTimerHandoffRecordInput>,
): RecordDraftRow {
  return {
    ...row,
    time: input.time,
    timeDisplayValue: input.timeDisplayValue,
    splitTimes: input.splitTimes,
    note: mergeTimerHandoffNote(row.note, input.note),
    videoPath: input.videoPath ?? row.videoPath,
    videoThumbnailPath: input.videoThumbnailPath ?? row.videoThumbnailPath,
  };
}

/** 反映したときに知らせること (Free のスプリット上限・候補の種目が無い) */
function buildHandoffNotices(
  t: (key: string, options?: Record<string, unknown>) => string,
  handoff: TimerHandoff,
  droppedSplitCount: number,
  filled: RecordDraftRow,
  swimStyles: Style[],
): string[] {
  const notices: string[] = [];
  if (droppedSplitCount > 0) {
    notices.push(t("forms.premium.splitTimeLimit", { limit: FREE_PLAN_LIMITS.SPLIT_TIMES_PER_RECORD }));
  }
  if (
    filled.styleId === "" &&
    handoff.race_distance != null &&
    !narrowStylesByRaceDistance(swimStyles, handoff.race_distance).matched
  ) {
    notices.push(t("timerHandoff.form.noMatchingStyle"));
  }
  return notices;
}

function formatSecondsToDisplay(seconds: number): string {
  if (!seconds || seconds <= 0) return "";
  const minutes = Math.floor(seconds / 60);
  const remainder = (seconds % 60).toFixed(2).padStart(5, "0");
  return minutes > 0 ? `${minutes}:${remainder}` : remainder;
}

function buildValidSplitTimes(
  splitTimes: SplitTimeData[],
  styleId: string,
  swimStyles: Style[],
): { distance: number; split_time: number }[] {
  const selectedStyle = swimStyles.find((s) => String(s.id) === styleId);
  const raceDistance = selectedStyle?.distance;

  return splitTimes
    .map((st) => {
      const distance =
        typeof st.distance === "number"
          ? st.distance
          : st.distance === ""
            ? NaN
            : parseFloat(String(st.distance));
      if (!isNaN(distance) && distance > 0 && st.splitTime > 0) {
        return { distance, split_time: st.splitTime };
      }
      return null;
    })
    .filter((st): st is { distance: number; split_time: number } => st !== null)
    .filter((st) => !(raceDistance && st.distance === raceDistance));
}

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
    gap: 16,
  },
  section: {
    marginBottom: 16,
  },
  field: {
    marginBottom: 16,
  },
  sectionHeader: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    marginBottom: 8,
  },
  sectionTitle: {
    fontSize: 16,
    fontWeight: "600",
    color: "#111827",
  },
  label: {
    fontSize: 14,
    fontWeight: "600",
    color: "#374151",
    marginBottom: 8,
  },
  required: {
    color: "#EF4444",
  },
  input: {
    borderWidth: 1,
    borderColor: "#D1D5DB",
    borderRadius: 8,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 16,
    color: "#111827",
    backgroundColor: "#FFFFFF",
  },
  inputError: {
    borderColor: "#EF4444",
  },
  inputDisabled: {
    backgroundColor: "#F3F4F6",
    color: "#9CA3AF",
  },
  textArea: {
    minHeight: 80,
    textAlignVertical: "top",
  },
  textAreaSmall: {
    minHeight: 60,
    textAlignVertical: "top",
  },
  formCompact: {
    gap: 14,
  },
  sectionCompact: {
    marginBottom: 0,
  },
  labelCompact: {
    marginBottom: 4,
  },
  inputCompact: {
    paddingVertical: 8,
  },
  horizontalField: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
  },
  horizontalLabel: {
    width: 56,
    marginBottom: 0,
  },
  horizontalInput: {
    flex: 1,
  },
  labelRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    marginBottom: 8,
  },
  labelRowText: {
    marginBottom: 0,
  },
  // エントリータイムのラベル行 (ラベル+ヘルプアイコン) と流用ボタンを両端揃えにする行。
  // labelRow 自体はレコードタブの同等箇所とも共有しているため、ここでは触らず外側に足す。
  entryTimeHeaderRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 8,
  },
  // TeamEntryBulkFormScreen.tsx の prefillButton/prefillButtonText (L1291-1299) を踏襲
  prefillButton: {
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 6,
    borderWidth: 1,
    borderColor: "#2563EB",
    backgroundColor: "#FFFFFF",
  },
  prefillButtonDisabled: {
    opacity: 0.5,
  },
  prefillButtonText: {
    fontSize: 11,
    fontWeight: "600",
    color: "#2563EB",
  },
  timeReactionRow: {
    flexDirection: "row",
    gap: 12,
    marginBottom: 16,
  },
  timeField: {
    flex: 1,
  },
  reactionTimeField: {
    flex: 1,
    maxWidth: "25%",
  },
  relayField: {
    alignItems: "flex-start",
  },
  relaySwitchRow: {
    flex: 1,
    justifyContent: "center",
  },
  relaySwitchSpacer: {
    width: 51,
  },
  entryItemHeader: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    marginBottom: 12,
  },
  entryNumber: {
    fontSize: 14,
    fontWeight: "600",
    color: "#374151",
  },
  recordItemHeader: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    marginBottom: 12,
  },
  recordNumber: {
    fontSize: 14,
    fontWeight: "600",
    color: "#374151",
  },
  removeButton: {
    padding: 4,
  },
  addEntryButton: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 6,
    borderWidth: 1,
    borderColor: "#2563EB",
    backgroundColor: "#FFFFFF",
  },
  addEntryButtonText: {
    fontSize: 14,
    fontWeight: "600",
    color: "#2563EB",
  },
  errorText: {
    fontSize: 12,
    color: "#EF4444",
    marginTop: 4,
  },
  timeHint: {
    fontSize: 12,
    color: "#6B7280",
    marginTop: 4,
  },
  splitTimeHeader: {
    flexDirection: "column",
    alignItems: "stretch",
    gap: 4,
    marginBottom: 8,
  },
  splitTimeButtons: {
    flexDirection: "row",
    gap: 8,
  },
  bestTimeBadgeRow: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 8,
    marginBottom: 12,
  },
  // ベストバッジと目標バッジを縦に積む (同じ左端)
  badgeColumn: { gap: 4, alignItems: "flex-start" },
  bestTimeBadge: {
    backgroundColor: "#DCFCE7", // green-100
    borderRadius: 9999,
    paddingHorizontal: 12,
    paddingVertical: 4,
    alignSelf: "flex-start",
  },
  bestTimeBadgeText: {
    fontSize: 12,
    color: "#15803D", // green-700
  },
  entryTimeBadge: {
    backgroundColor: "#DBEAFE", // blue-100
    borderRadius: 9999,
    paddingHorizontal: 12,
    paddingVertical: 4,
    alignSelf: "flex-start",
  },
  entryTimeBadgeText: {
    fontSize: 12,
    color: "#1D4ED8", // blue-700
  },
  removeButtonSpacer: {
    padding: 4,
    width: 24,
  },
  addSplitButton: {
    flex: 1,
    alignItems: "center",
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 6,
    borderWidth: 1,
    borderColor: "#2563EB",
    backgroundColor: "#FFFFFF",
  },
  addSplitButtonText: {
    fontSize: 12,
    fontWeight: "600",
    color: "#2563EB",
  },
  addButtonDisabled: {
    opacity: 0.4,
  },
  splitTimeTable: {
    borderWidth: 1,
    borderColor: "#D1D5DB",
    borderRadius: 8,
    overflow: "hidden",
    backgroundColor: "#FFFFFF",
  },
  splitTimeRow: {
    flexDirection: "row",
    alignItems: "stretch",
    borderBottomWidth: 1,
    borderBottomColor: "#D1D5DB",
  },
  splitTimeRowLast: {
    borderBottomWidth: 0,
  },
  splitTimeDistance: {
    flexDirection: "row",
    alignItems: "center",
    width: 88,
    borderRightWidth: 1,
    borderRightColor: "#D1D5DB",
    paddingLeft: 12,
  },
  splitTimeDistanceValue: {
    flex: 1,
    paddingHorizontal: 0,
    paddingVertical: 6,
    borderWidth: 0,
    borderRadius: 0,
    backgroundColor: "transparent",
  },
  splitTimeUnitText: {
    fontSize: 14,
    color: "#6B7280",
    paddingRight: 8,
  },
  splitTimeTime: {
    flex: 1,
    paddingVertical: 6,
    borderWidth: 0,
    borderRadius: 0,
    backgroundColor: "transparent",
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
  timerBanner: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    backgroundColor: "#DBEAFE", // blue-100
    borderRadius: 8,
    paddingHorizontal: 12,
    paddingVertical: 8,
    marginBottom: 12,
  },
  timerBannerText: {
    flex: 1,
    fontSize: 13,
    color: "#1D4ED8", // blue-700
  },
  timerMeasureButton: {
    flexDirection: "row",
    alignItems: "center",
    alignSelf: "flex-start",
    gap: 6,
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 6,
    borderWidth: 1,
    borderColor: "#2563EB",
    backgroundColor: "#FFFFFF",
    marginBottom: 12,
  },
  timerMeasureButtonText: {
    fontSize: 12,
    fontWeight: "600",
    color: "#2563EB",
  },
  timerVideoNotAttachedText: {
    fontSize: 12,
    color: "#6B7280",
    marginTop: 6,
  },
  guardMessage: {
    backgroundColor: "#FFFBEB",
    borderRadius: 8,
    borderWidth: 1,
    borderColor: "#FDE68A",
    padding: 16,
    marginVertical: 8,
  },
  guardMessageText: {
    fontSize: 14,
    color: "#92400E",
    textAlign: "center",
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
});
