// =============================================================================
// ダッシュボードハンドラー関数用カスタムフック
// =============================================================================

"use client";

import type { CompetitionImageData } from "@/components/forms/CompetitionBasicForm";
import { useCompetitionStore } from "@/stores/competition/competitionStore";
import type {
  EditingData,
  EntryFormData,
  EntryWithStyle,
  RecordFormDataInternal,
} from "@/stores/types";
import { processCompetitionImage } from "@/utils/imageUtils";
import { commitParentImagePaths, ParentImageLimitError } from "@/utils/parentImageSave";
import { uploadVideoClient } from "@/lib/video-upload-client";
import { claimOwnRecord, fetchOwnRecordsForSave } from "@/utils/findOwnRecordsForSave";
import { EntryAPI, CompetitionAPI } from "@apps/shared/api";
import { PracticeAPI } from "@apps/shared/api/practices";
import type { Style } from "@apps/shared/types";
import { UserFacingError, toUserFacingMessage } from "@apps/shared/utils/userFacingError";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@swim-hub/shared/types";
import { useCallback, useEffect, useRef } from "react";
import { useTranslations } from "next-intl";
import {
  getCompetitionId,
  getRecordCompetitionId,
  getEditingDataTeamId,
} from "../_utils/dashboardHelpers";
import { usePracticeTabSave } from "@/hooks/usePracticeTabSave";
import { useCompetitionTabSave } from "@/hooks/useCompetitionTabSave";

interface UseDashboardHandlersProps {
  supabase: SupabaseClient<Database>;
  user: { id: string } | null;
  styles: Style[];
  // Practice hooks（実際の型に合わせる）
  createPractice: (
    practice: Omit<import("@swim-hub/shared/types").PracticeInsert, "user_id">,
  ) => Promise<import("@swim-hub/shared/types").Practice>;
  updatePractice: (
    id: string,
    updates: import("@swim-hub/shared/types").PracticeUpdate,
  ) => Promise<import("@swim-hub/shared/types").Practice>;
  /**
   * タブモーダル一括保存 (usePracticeTabSave) 用。skipMilestoneUpdate: true のときはこのログ保存
   * 単体ではマイルストーン判定を行わず、タイム保存後に1回だけ判定する。タイムの一括保存自体は
   * usePracticeTabSave 内部で行う (呼び出し元からは createPracticeTimes 等を渡す必要はない)。
   */
  createPracticeLogForTabSave: (
    log: Omit<import("@swim-hub/shared/types").PracticeLogInsert, "user_id">,
    skipMilestoneUpdate?: boolean,
  ) => Promise<import("@swim-hub/shared/types").PracticeLog>;
  updatePracticeLogForTabSave: (
    id: string,
    updates: import("@swim-hub/shared/types").PracticeLogUpdate,
    skipMilestoneUpdate?: boolean,
  ) => Promise<import("@swim-hub/shared/types").PracticeLog>;
  deletePractice: (id: string) => Promise<void>;
  deletePracticeLog?: (id: string) => Promise<void>;
  deleteRecord: (id: string) => Promise<void>;
  deleteEntry: (id: string) => Promise<void>;
  // Record hooks（実際の型に合わせる）
  createRecord: (
    record: Omit<import("@swim-hub/shared/types").RecordInsert, "user_id">,
  ) => Promise<import("@swim-hub/shared/types").Record>;
  updateRecord: (
    id: string,
    updates: import("@swim-hub/shared/types").RecordUpdate,
  ) => Promise<import("@swim-hub/shared/types").Record>;
  createCompetition: (
    competition: Omit<import("@swim-hub/shared/types").CompetitionInsert, "user_id">,
  ) => Promise<import("@swim-hub/shared/types").Competition>;
  updateCompetition: (
    id: string,
    updates: import("@swim-hub/shared/types").CompetitionUpdate,
  ) => Promise<import("@swim-hub/shared/types").Competition>;
  deleteCompetition: (id: string) => Promise<void>;
  createSplitTimes: (params: {
    recordId: string;
    splitTimes: Array<{ distance: number; split_time?: number; splitTime?: number }>;
  }) => Promise<import("@swim-hub/shared/types").SplitTime[]>;
  replaceSplitTimes: (params: {
    recordId: string;
    splitTimes: Omit<import("@swim-hub/shared/types").SplitTimeInsert, "record_id">[];
  }) => Promise<import("@swim-hub/shared/types").SplitTime[]>;
  // Form store actions
  editingData: EditingData | null;
  competitionEditingData: EditingData | null;
  createdCompetitionId: string | null;
  setPracticeLoading: (loading: boolean) => void;
  setCompetitionLoading: (loading: boolean) => void;
  closeCompetitionBasicForm: () => void;
  closeEntryLogForm: () => void;
  closeRecordLogForm: () => void;
  setCreatedEntries: (entries: EntryWithStyle[]) => void;
  openEntryLogForm: (competitionId: string) => void;
  openRecordLogForm: (
    competitionId: string | undefined,
    entries?: EntryWithStyle[],
    editData?: EditingData,
  ) => void;
  refreshCalendar: () => void;
  // タブモーダル用
  closePracticeTabModal: () => void;
  closeCompetitionTabModal: () => void;
  setEditingPracticeId: (id: string | null) => void;
  setEditingCompetitionId: (id: string | null) => void;
}


/**
 * ダッシュボードのハンドラー関数を提供するカスタムフック
 */
export function useDashboardHandlers({
  supabase,
  user,
  styles,
  createPractice,
  updatePractice,
  deletePracticeLog,
  createPracticeLogForTabSave,
  updatePracticeLogForTabSave,
  deletePractice,
  createRecord,
  updateRecord,
  deleteRecord,
  deleteEntry,
  createCompetition,
  updateCompetition,
  deleteCompetition,
  createSplitTimes,
  replaceSplitTimes,
  editingData,
  competitionEditingData,
  createdCompetitionId,
  setPracticeLoading,
  setCompetitionLoading,
  closeCompetitionBasicForm,
  closeEntryLogForm,
  closeRecordLogForm,
  setCreatedEntries,
  openEntryLogForm,
  openRecordLogForm,
  refreshCalendar,
  closePracticeTabModal,
  closeCompetitionTabModal,
  setEditingPracticeId,
  setEditingCompetitionId,
}: UseDashboardHandlersProps) {
  const t = useTranslations("dashboard.handlers");
  // handleDeleteItem のエラー通知専用。dashboard.dayDetail.entryDeleteFailed の兄弟キー
  // (dashboard.dayDetail.deleteFailed) を使うため、"dashboard.handlers" スコープの t とは
  // 別に "dashboard.dayDetail" スコープの翻訳関数を用意する。
  const tDayDetail = useTranslations("dashboard.dayDetail");
  const tPractice = useTranslations("practice");
  // アイテム削除ハンドラー
  const handleDeleteItem = useCallback(
    async (
      itemId: string,
      itemType?:
        | "practice"
        | "team_practice"
        | "practice_log"
        | "competition"
        | "team_competition"
        | "entry"
        | "record",
    ) => {
      if (!itemType) {
        console.error("アイテムタイプが不明です");
        return;
      }

      try {
        if (itemType === "practice" || itemType === "team_practice") {
          // チーム削除で個人練習になった元チーム練習には、他のメンバーの記録が残っていることがある。
          // 練習を消すとそれらも一緒に消えるので、そのときだけもう一度確かめる
          // (件数を取れなかったときは、確認済みの通常の削除として進める。mobile と同じ)
          const otherLogsCount = await new PracticeAPI(supabase)
            .countOtherUsersPracticeLogs(itemId)
            .catch((countError: unknown) => {
              console.warn("他のメンバーの記録の件数の取得エラー:", countError);
              return 0;
            });
          if (
            otherLogsCount > 0 &&
            !window.confirm(tPractice("deleteWithOtherMembersLogsConfirm", { count: otherLogsCount }))
          ) {
            return;
          }
          // Google Calendar同期を含むミューテーションを使用
          await deletePractice(itemId);
        } else if (itemType === "practice_log") {
          // 共有API (packages/shared/api/practices.ts の deletePracticeLog) 経由に統一。
          // PostgREST は RLS が DELETE を拒否しても error を返さず0行削除で正常終了するため、
          // 共有API側で .select("id") + 0行 throw のガードが入っている。インラインで
          // supabase.from("practice_logs").delete() を再実装すると同じテーブルの削除ロジックが
          // 二重管理になり、ガードだけ抜け落ちる (usePracticeTabSave と同じ受け取り方に揃える)。
          if (deletePracticeLog) {
            await deletePracticeLog(itemId);
          }
        } else if (itemType === "entry") {
          await deleteEntry(itemId);
        } else if (itemType === "record") {
          await deleteRecord(itemId);
        } else if (itemType === "competition" || itemType === "team_competition") {
          // Google Calendar同期を含むミューテーションを使用
          await deleteCompetition(itemId);
        }

        refreshCalendar();
      } catch (error) {
        console.error("記録の削除に失敗しました:", error);
        // deletePractice/deletePracticeLog等が投げるエラーはここまで握りつぶされ、
        // 呼び出し元 (DashboardClient.tsx) にはエラー表示手段が無いため、ここで
        // ユーザーに見える形にする。API 層 (packages/shared/api/practices.ts 等) が
        // 投げるのは i18n されていない生の Error/PostgrestError であり、そのまま
        // メッセージを表示すると多言語ユーザーへの誤表示や情報露出になるため、
        // UserFacingError 由来のメッセージのみを通し、それ以外は i18n 済みの
        // 汎用メッセージ (fallback) にフォールバックする。
        alert(toUserFacingMessage(error, tDayDetail("deleteFailed")));
      }
    },
    [
      refreshCalendar,
      deletePractice,
      deletePracticeLog,
      deleteEntry,
      deleteRecord,
      deleteCompetition,
      tDayDetail,
      tPractice,
      supabase,
    ],
  );

  // 大会情報作成・更新
  const handleCompetitionBasicSubmit = useCallback(
    async (
      basicData: {
        date: string;
        endDate: string;
        title: string;
        place: string;
        poolType: number;
        note: string;
      },
      imageData?: CompetitionImageData,
      options?: { continueToNext?: boolean; skipEntry?: boolean },
    ) => {
      const { continueToNext = true, skipEntry = false } = options || {};

      setCompetitionLoading(true);
      try {
        // 終了日は空文字の場合はnullに変換
        const endDate = basicData.endDate ? basicData.endDate : null;

        let competitionId: string | undefined;
        let isNewCompetition = false;
        let newCompetitionRef: { id: string } | undefined;
        // Reviewer 指摘 (F2): この関数は現状 UI から到達不能 (DashboardClient.tsx が
        // 呼び出し配線を持たない) だが、削除ではなくガードで安全側に倒す。再配線されても
        // 個人画面から team_id 付き大会の basicData/image_paths を書き換えられないようにする。
        const canUpdateParent = getEditingDataTeamId(competitionEditingData) == null;

        if (competitionEditingData && competitionEditingData.id) {
          if (canUpdateParent) {
            await updateCompetition(competitionEditingData.id, {
              date: basicData.date,
              end_date: endDate,
              title: basicData.title || null,
              place: basicData.place || null,
              pool_type: basicData.poolType,
              note: basicData.note || null,
            });
          }
          competitionId = competitionEditingData.id;
        } else {
          const newCompetition = await createCompetition({
            date: basicData.date,
            end_date: endDate,
            title: basicData.title || null,
            place: basicData.place || null,
            pool_type: basicData.poolType,
            note: basicData.note || null,
          });
          competitionId = newCompetition.id;
          isNewCompetition = true;
          newCompetitionRef = newCompetition;
        }

        // 画像の処理（安全な順序: アップロード → DB更新 → ストレージ削除）
        // NOTE: 画像アップロードを画面遷移より先に実行する（新規時にアンマウントされると fetch が abort される問題の回避）
        // NOTE: 画像パスはcompetitions.image_pathsで管理（competition_imagesテーブルは廃止）
        if (competitionId && imageData && canUpdateParent) {
          const competitionAPI = new CompetitionAPI(supabase);
          const uploadedPaths: string[] = [];

          try {
            // Step 1: 新規画像をアップロード（圧縮版のみ）
            if (imageData.newFiles.length > 0) {
              const processedImages = await Promise.all(
                imageData.newFiles.map(async (fileData) => {
                  const { thumbnail } = await processCompetitionImage(fileData.file);
                  return thumbnail;
                }),
              );

              for (const file of processedImages) {
                const path = await competitionAPI.uploadCompetitionImage(competitionId, file);
                uploadedPaths.push(path);
              }
            }

            // Step 2-3: image_paths を「既存 - 削除 + 新規」で更新する。読んだ値と一致する行だけを
            // 更新し、他の人が先に保存していたら取り直してやり直す。0 行 (RLS で拒否・削除済み) や
            // 上限超過は失敗として扱い、下の catch でアップロード済み画像を消す。
            // NOTE: DBを先に更新してから、ストレージの画像を削除する（DBとストレージの整合性を保つため）
            try {
              await commitParentImagePaths(supabase, "competitions", competitionId, {
                uploadedPaths,
                deletedIds: imageData.deletedIds,
              });
            } catch (updateError) {
              // 生の PostgrestError.message はテーブル名等を含みうるためテンプレートに埋め込まない（情報露出対策）
              console.error("大会の画像パス更新エラー:", updateError);
              throw new UserFacingError(
                updateError instanceof ParentImageLimitError
                  ? t("imageLimitExceeded", { max: updateError.max })
                  : t("updateImagePathFailed"),
              );
            }

            // Step 4: 削除対象のパスをストレージから削除（DB更新成功後に実行）
            // NOTE: DB更新後なので、削除失敗してもDBは正しい状態。ストレージに孤立ファイルが残る可能性があるが、
            // DBに存在しない画像への参照が残るよりは安全
            if (imageData.deletedIds.length > 0) {
              const deleteErrors: Array<{ path: string; error: unknown }> = [];
              for (const path of imageData.deletedIds) {
                try {
                  await competitionAPI.deleteCompetitionImage(path);
                } catch (deleteError) {
                  console.error(`画像 ${path} の削除に失敗:`, deleteError);
                  deleteErrors.push({ path, error: deleteError });
                }
              }
              // 削除エラーがあった場合は警告をスロー（DBは更新済みなので、呼び出し元で適切に処理可能）
              if (deleteErrors.length > 0) {
                console.warn(
                  `${deleteErrors.length}件の画像削除に失敗しましたが、DB更新は完了しています`,
                );
              }
            }
          } catch (imageError) {
            console.error("画像処理エラー:", imageError);

            // ロールバック - アップロードした画像を削除
            if (uploadedPaths.length > 0) {
              try {
                for (const path of uploadedPaths) {
                  await competitionAPI.deleteCompetitionImage(path);
                }
              } catch {
                // ロールバック失敗は無視（メインのエラーを優先）
              }
            }

            throw new UserFacingError(t("competitionCreatedButImageFailed"));
          }
        }

        // 画像アップロード完了後に画面遷移（新規時）/ フォームを閉じる（編集時）
        if (isNewCompetition && newCompetitionRef) {
          // openEntryLogForm/openRecordLogFormがisBasicFormOpen: falseをセットするので、closeCompetitionBasicFormは不要
          // closeCompetitionBasicFormを呼ぶとcreatedCompetitionIdがnullにリセットされてしまう
          if (continueToNext) {
            if (skipEntry) {
              // エントリーをスキップして記録入力へ（今日/過去の日付の場合）
              openRecordLogForm(newCompetitionRef.id, []);
            } else {
              // エントリー登録へ（未来の日付の場合）
              openEntryLogForm(newCompetitionRef.id);
            }
          } else {
            // 保存して終了（今日/過去の日付で「保存して終了」を選んだ場合）
            closeCompetitionBasicForm();
          }
        } else if (!isNewCompetition) {
          closeCompetitionBasicForm();
        }

        refreshCalendar();
      } catch (error) {
        console.error("大会情報の処理に失敗しました:", error);
        throw error;
      } finally {
        setCompetitionLoading(false);
      }
    },
    [
      competitionEditingData,
      updateCompetition,
      createCompetition,
      closeCompetitionBasicForm,
      refreshCalendar,
      openEntryLogForm,
      openRecordLogForm,
      setCompetitionLoading,
      supabase,
      t,
    ],
  );

  // エントリー登録
  const handleEntrySubmit = useCallback(
    async (entriesData: EntryFormData[]) => {
      if (!user || !user.id) {
        throw new UserFacingError(t("authRequired"));
      }

      setCompetitionLoading(true);
      try {
        // UUID形式のIDかどうかをチェックする関数
        const isValidUUID = (id: string): boolean => {
          // UUID形式の正規表現: xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx
          const uuidRegex = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
          return uuidRegex.test(id);
        };

        // ストアから直接最新の値を取得（useCallbackのクロージャー問題を回避）
        const { createdCompetitionId: storeCompetitionId, editingData: storeEditingData } =
          useCompetitionStore.getState();
        const competitionId =
          getCompetitionId(storeCompetitionId, storeEditingData) ||
          getCompetitionId(createdCompetitionId, competitionEditingData);

        if (!competitionId) {
          throw new Error("Competition ID が見つかりません");
        }

        const entryAPI = new EntryAPI(supabase);
        const createdEntriesList: EntryWithStyle[] = [];

        // competitionのteam_idを取得（チームのcompetitionかどうかを判定）
        const { data: competitionData, error: competitionError } = await supabase
          .from("competitions")
          .select("team_id")
          .eq("id", competitionId)
          .single();

        if (competitionError) {
          throw competitionError;
        }

        type CompetitionWithTeamId = {
          team_id: string | null;
        };
        const competition = competitionData as CompetitionWithTeamId | null;
        const isTeamCompetition =
          competition?.team_id !== null && competition?.team_id !== undefined;

        // 編集モードの場合、既存のエントリーをすべて取得
        const existingEntriesMap = new Map<string, { id: string; style_id: number }>();
        const existingEntriesByIdMap = new Map<string, { id: string; style_id: number }>();
        if (competitionEditingData?.type === "entry") {
          // 編集モードの場合、この大会のすべての既存エントリーを取得
          const { data: allExistingEntries } = await supabase
            .from("entries")
            .select("id, style_id")
            .eq("competition_id", competitionId)
            .eq("user_id", user.id);

          if (allExistingEntries) {
            allExistingEntries.forEach((entry: { id: string; style_id: number }) => {
              existingEntriesMap.set(String(entry.style_id), {
                id: entry.id,
                style_id: entry.style_id,
              });
              existingEntriesByIdMap.set(entry.id, { id: entry.id, style_id: entry.style_id });
            });
          }
        }

        const processedEntryIds = new Set<string>();

        // フォームに入力されているエントリーを保存/更新
        for (const entryData of entriesData) {
          let entry;
          if (
            entryData.id &&
            competitionEditingData?.type === "entry" &&
            isValidUUID(entryData.id)
          ) {
            // 既存のエントリーIDがある場合（編集モードで既存エントリーを編集している場合）
            // UUID形式であることを確認（一時的なID 'entry-...' を除外）
            // 種目を変更する場合、重複チェック
            const originalEntry = existingEntriesByIdMap.get(entryData.id);
            const styleIdNum = parseInt(entryData.styleId);
            const isStyleChanged = originalEntry && originalEntry.style_id !== styleIdNum;

            if (isStyleChanged) {
              // 変更後の種目が既に他のエントリーで使用されていないかチェック
              const existingEntryWithSameStyle = existingEntriesMap.get(String(styleIdNum));
              if (existingEntryWithSameStyle && existingEntryWithSameStyle.id !== entryData.id) {
                const styleName = styles.find((s) => s.id === styleIdNum)?.name_jp || t("unknownStyle");
                throw new UserFacingError(t("styleAlreadyEntered", { name: styleName }));
              }
            }

            entry = await entryAPI.updateEntry(entryData.id, {
              style_id: styleIdNum,
              entry_time: entryData.entryTime > 0 ? entryData.entryTime : null,
              note: entryData.note || null,
              is_relaying: entryData.isRelaying ?? false,
            });
            processedEntryIds.add(entryData.id);
          } else {
            const existingEntry = await entryAPI.checkExistingEntry(
              competitionId,
              user.id,
              parseInt(entryData.styleId),
            );

            if (existingEntry) {
              entry = await entryAPI.updateEntry(existingEntry.id, {
                entry_time: entryData.entryTime > 0 ? entryData.entryTime : null,
                note: entryData.note || null,
                is_relaying: entryData.isRelaying ?? false,
              });
              processedEntryIds.add(existingEntry.id);
            } else {
              // チームのcompetitionの場合はcreateTeamEntryを使用
              if (isTeamCompetition && competition?.team_id) {
                entry = await entryAPI.createTeamEntry(competition.team_id, user.id, {
                  competition_id: competitionId,
                  style_id: parseInt(entryData.styleId),
                  entry_time: entryData.entryTime > 0 ? entryData.entryTime : null,
                  note: entryData.note || null,
                  is_relaying: entryData.isRelaying ?? false,
                });
              } else {
                entry = await entryAPI.createPersonalEntry({
                  competition_id: competitionId,
                  style_id: parseInt(entryData.styleId),
                  entry_time: entryData.entryTime > 0 ? entryData.entryTime : null,
                  note: entryData.note || null,
                  is_relaying: entryData.isRelaying ?? false,
                });
              }
            }
          }

          const styleId = parseInt(String(entryData.styleId));
          const style = styles.find((s) => s.id === styleId);
          if (!style) {
            const entryId = entry?.id || "unknown";
            throw new Error(`Style not found for entry ${entryId}: styleId=${styleId}`);
          }
          if (entry) {
            createdEntriesList.push({
              id: entry.id,
              competitionId: entry.competition_id,
              userId: entry.user_id,
              styleId: entry.style_id,
              entryTime: entry.entry_time,
              note: entry.note,
              teamId: entry.team_id,
              styleName: style.name_jp,
            });
          }
        }

        // 編集モードの場合、「フォームを開いた時点で読み込んだエントリー」のうち、画面で外したものだけを削除する。
        // 保存の直前に取り直した全件を基準にすると、開いた後に管理者が代理で足したエントリーまで消えてしまう (OPS-27)。
        // 読み込み時点の id は、DayDetailModal の編集ボタンが渡す competitionEditingData.entries[].id。
        if (competitionEditingData?.type === "entry" && existingEntriesByIdMap.size > 0) {
          const loadedEntries = (competitionEditingData as { entries?: Array<{ id?: string }> })
            .entries;
          const loadedEntryIds = new Set(
            Array.isArray(loadedEntries) ? loadedEntries.map((loaded) => loaded.id) : [],
          );
          for (const existingEntry of existingEntriesByIdMap.values()) {
            if (loadedEntryIds.has(existingEntry.id) && !processedEntryIds.has(existingEntry.id)) {
              await entryAPI.deleteEntry(existingEntry.id);
            }
          }
        }

        refreshCalendar();

        setCreatedEntries(createdEntriesList);
        closeEntryLogForm();

        if (competitionEditingData?.type !== "entry" && createdEntriesList.length > 0) {
          // competitionIdを使う（createdCompetitionIdではなく、getCompetitionIdで取得した値）
          openRecordLogForm(competitionId || undefined, createdEntriesList);
        }
      } catch (error) {
        console.error("エントリーの登録に失敗しました:", error);
        // 呼び出し元 (DashboardClient.tsx) は try/catch を持たないため、ここで出さないと
        // エントリー登録の失敗が完全に無音になる。同ファイルの handleDeleteItem と同型に、
        // UserFacingError 由来のメッセージのみを通し、それ以外 (生の Error/PostgrestError)
        // は i18n 済みの汎用メッセージに倒す (情報露出と多言語ユーザーへの誤表示を防ぐ)。
        alert(toUserFacingMessage(error, t("entrySubmitFailed")));
      } finally {
        setCompetitionLoading(false);
      }
    },
    [
      createdCompetitionId,
      competitionEditingData,
      supabase,
      user,
      styles,
      setCreatedEntries,
      closeEntryLogForm,
      refreshCalendar,
      openRecordLogForm,
      setCompetitionLoading,
      t,
    ],
  );

  // エントリーをスキップ
  const handleEntrySkip = useCallback(() => {
    // ストアから直接最新の値を取得（useCallbackのクロージャー問題を回避）
    const { createdCompetitionId: storeCompetitionId, editingData: storeEditingData } =
      useCompetitionStore.getState();
    const competitionId =
      getCompetitionId(storeCompetitionId, storeEditingData) ||
      getCompetitionId(createdCompetitionId, competitionEditingData);
    if (!competitionId) {
      console.error("大会IDが取得できませんでした。エントリーを先に登録してください。");
      return;
    }
    closeEntryLogForm();
    openRecordLogForm(competitionId, []);
  }, [createdCompetitionId, competitionEditingData, closeEntryLogForm, openRecordLogForm]);

  // 記録フォームを新規で開いた時点の、自分のその大会の記録 id を控える。
  // 旧フォームは既存の記録を読み込まないので、保存のときに「開いた後に作られた記録」を見分けるために
  // 開くときに取得して持つ (Contract v2: 未読み込み = 開いた後に作られた記録)
  const isRecordFormOpen = useCompetitionStore((state) => state.isRecordFormOpen);
  const openedOwnRecordIdsRef = useRef<{
    competitionId: string;
    // 取得に失敗したときは null (保存では何も割り当てず、今までどおり新しく作る)
    ids: Promise<Set<string> | null>;
  } | null>(null);
  const userId = user?.id;
  useEffect(() => {
    if (!isRecordFormOpen || !userId) {
      openedOwnRecordIdsRef.current = null;
      return;
    }
    const { createdCompetitionId: storeCompetitionId, editingData: storeEditingData } =
      useCompetitionStore.getState();
    // 編集 (既存の記録の更新) では新しい行を作らないので、控えは要らない
    if (storeEditingData?.id || competitionEditingData?.id) {
      openedOwnRecordIdsRef.current = null;
      return;
    }
    const competitionId =
      getRecordCompetitionId(storeCompetitionId, storeEditingData) ||
      getRecordCompetitionId(createdCompetitionId, competitionEditingData);
    if (!competitionId) {
      openedOwnRecordIdsRef.current = null;
      return;
    }
    const ids = fetchOwnRecordsForSave(
      supabase as unknown as SupabaseClient,
      competitionId,
      userId,
    ).then(
      (rows) => new Set(rows.map((row) => row.id)),
      (error: unknown) => {
        // 控えが取れなくても保存は止めない。割り当てをしない側 (= 新しく作る) に倒す
        console.error("記録フォームを開いた時点の自分の記録の取得に失敗しました:", error);
        return null;
      },
    );
    openedOwnRecordIdsRef.current = { competitionId, ids };
  }, [isRecordFormOpen, userId, supabase, createdCompetitionId, competitionEditingData]);

  // 記録登録・更新
  const handleRecordLogSubmit = useCallback(
    async (formDataList: RecordFormDataInternal[]) => {
      const dataArray = Array.isArray(formDataList) ? formDataList : [formDataList];
      setCompetitionLoading(true);
      try {
        // ストアから直接最新の値を取得（useCallbackのクロージャー問題を回避）
        const { createdCompetitionId: storeCompetitionId, editingData: storeEditingData } =
          useCompetitionStore.getState();
        const competitionId =
          getRecordCompetitionId(storeCompetitionId, storeEditingData) ||
          getRecordCompetitionId(createdCompetitionId, competitionEditingData);

        // 編集データもストアから取得（競合を避けるため、引数の値を優先しつつストアの値もフォールバックとして使用）
        const effectiveEditingData = competitionEditingData || storeEditingData;

        if (effectiveEditingData && effectiveEditingData.id) {
          const formData = dataArray[0];
          if (!formData) {
            // TODO(#14-B real-bug candidate): dataArray が空だと formData が undefined になり
            // formData.styleId で実行時例外(catch で握り潰され console.error のみ)。呼び出し元
            // (RecordLogForm.handleSubmit) は submitList.length === 0 を検出したら
            // setFormError + return で送信自体をブロックしているため現状は到達しないはずだが、
            // その保証は1ファイル離れた RecordLogForm.tsx にあり本関数からは見えない。
            // 早期 return で「無言で不正な更新が走る」より安全側に倒す。PM 裁定済み (裁定23): 早期 return を最終形とする。
            closeRecordLogForm();
            return;
          }
          const updates: import("@swim-hub/shared/types").RecordUpdate = {
            style_id: parseInt(formData.styleId),
            time: formData.time,
            video_path: formData.videoPath || null,
            note: formData.note || null,
            is_relaying: formData.isRelaying || false,
            reaction_time:
              formData.reactionTime && formData.reactionTime.trim() !== ""
                ? parseFloat(formData.reactionTime)
                : null,
          };

          await updateRecord(effectiveEditingData.id, updates);

          if (formData.splitTimes && formData.splitTimes.length > 0) {
            const splitTimesData = formData.splitTimes.map((st) => ({
              distance: st.distance,
              split_time: st.splitTime,
            }));
            await replaceSplitTimes({
              recordId: effectiveEditingData.id,
              splitTimes: splitTimesData as Omit<
                import("@swim-hub/shared/types").SplitTimeInsert,
                "record_id"
              >[],
            });
          }
        } else {
          if (!competitionId) {
            throw new Error("Competition ID が見つかりません");
          }

          // 大会のプール種別を取得（records.pool_type に保存するため）
          const { data: competition, error: competitionError } = await supabase
            .from("competitions")
            .select("pool_type")
            .eq("id", competitionId)
            .single();

          if (competitionError || !competition) {
            throw competitionError || new Error(t("fetchCompetitionInfoFailed"));
          }

          const competitionPoolType = (competition as { pool_type: 0 | 1 }).pool_type;

          // 書き込み直前に取り直し、同じ種目の自分の記録があれば2件目を作らずその記録を更新する
          // フォームを開いた時点にあった自分の記録 (予選など) は、新しい行の割り当てに使わない。
          // 使うのは開いた後に別の経路で作られた記録だけ (開いた時点の控えが無いときは何も割り当てない)
          const opened = openedOwnRecordIdsRef.current;
          const openedIds =
            opened && opened.competitionId === competitionId ? await opened.ids : null;
          const ownRecords =
            user?.id && openedIds
              ? await fetchOwnRecordsForSave(
                  supabase as unknown as SupabaseClient,
                  competitionId,
                  user.id,
                )
              : [];
          const claimedRecordIds = new Set<string>(openedIds ?? []);

          for (const formData of dataArray) {
            const existingOwn = claimOwnRecord(ownRecords, claimedRecordIds, parseInt(formData.styleId));
            if (existingOwn) {
              await updateRecord(existingOwn.id, {
                style_id: parseInt(formData.styleId),
                time: formData.time,
                // 動画は、フォームで選んだときだけ書き換える (既存の記録の動画を消さない)
                ...(formData.videoPath ? { video_path: formData.videoPath } : {}),
                note: formData.note || null,
                is_relaying: formData.isRelaying || false,
                pool_type: competitionPoolType,
                reaction_time:
                  formData.reactionTime && formData.reactionTime.trim() !== ""
                    ? parseFloat(formData.reactionTime)
                    : null,
              });
              if (formData.splitTimes && formData.splitTimes.length > 0) {
                await replaceSplitTimes({
                  recordId: existingOwn.id,
                  splitTimes: formData.splitTimes.map((st) => ({
                    distance: st.distance,
                    split_time: st.splitTime,
                  })) as Omit<import("@swim-hub/shared/types").SplitTimeInsert, "record_id">[],
                });
              }
              if (formData.pendingVideo) {
                try {
                  await uploadVideoClient({
                    type: "record",
                    id: existingOwn.id,
                    file: formData.pendingVideo.file,
                    thumbnail: formData.pendingVideo.thumbnail,
                  });
                } catch (uploadErr) {
                  console.error("動画アップロードエラー:", uploadErr);
                  alert(t("videoUploadPartialCompetition"));
                }
              }
              continue;
            }

            const recordForCreate: Omit<import("@swim-hub/shared/types").RecordInsert, "user_id"> =
              {
                style_id: parseInt(formData.styleId),
                time: formData.time,
                video_path: formData.videoPath || null,
                note: formData.note || null,
                is_relaying: formData.isRelaying || false,
                competition_id: competitionId,
                pool_type: competitionPoolType,
                reaction_time:
                  formData.reactionTime && formData.reactionTime.trim() !== ""
                    ? parseFloat(formData.reactionTime)
                    : null,
              };

            const newRecord = await createRecord(recordForCreate);

            if (formData.splitTimes && formData.splitTimes.length > 0) {
              const splitTimesData = formData.splitTimes.map((st) => ({
                distance: st.distance,
                split_time: st.splitTime,
              }));
              await createSplitTimes({
                recordId: newRecord.id,
                splitTimes: splitTimesData as Array<{
                  distance: number;
                  split_time?: number;
                  splitTime?: number;
                }>,
              });
            }

            // 新規作成時の動画アップロード（pending video がある場合）
            if (formData.pendingVideo) {
              try {
                await uploadVideoClient({
                  type: "record",
                  id: newRecord.id,
                  file: formData.pendingVideo.file,
                  thumbnail: formData.pendingVideo.thumbnail,
                });
              } catch (uploadErr) {
                console.error("動画アップロードエラー:", uploadErr);
                alert(t("videoUploadPartialCompetition"));
              }
            }
          }
        }

        refreshCalendar();
        closeRecordLogForm();
      } catch (error) {
        console.error("記録の処理に失敗しました:", error);
        throw error;
      } finally {
        setCompetitionLoading(false);
      }
    },
    [
      createdCompetitionId,
      competitionEditingData,
      supabase,
      user,
      updateRecord,
      createRecord,
      replaceSplitTimes,
      createSplitTimes,
      refreshCalendar,
      setCompetitionLoading,
      closeRecordLogForm,
      t,
    ],
  );

  // 個人画面 (dashboard) は team_id の有無から明示的に導出する (Sprint Contract 2)。
  // editingData/competitionEditingData は現在タブモーダルで編集/追加対象になっている
  // 練習・大会を指す。保存フック (親 basicData UPDATE のスキップ) と
  // PracticeTabModal/CompetitionTabModal (フィールド disable, DashboardClient.tsx 側で使用)
  // の両方に同じ値を渡し、判定基準を一本化する (Reviewer 指摘 F1-3)。
  const allowPracticeParentUpdate = getEditingDataTeamId(editingData) == null;
  const allowCompetitionParentUpdate = getEditingDataTeamId(competitionEditingData) == null;

  // ===========================================================================
  // タブモーダル: 練習一括保存 (ロジックは usePracticeTabSave に切り出し、dashboard/practice 両方から再利用)
  // ===========================================================================
  const handlePracticeTabSave = usePracticeTabSave({
    supabase,
    user,
    createPractice,
    updatePractice,
    createPracticeLog: createPracticeLogForTabSave,
    updatePracticeLog: updatePracticeLogForTabSave,
    deletePracticeLog,
    setPracticeLoading,
    setEditingPracticeId,
    closePracticeTabModal,
    onSaved: refreshCalendar,
    allowParentUpdate: allowPracticeParentUpdate,
  });

  // ===========================================================================
  // タブモーダル: 大会一括保存 (ロジックは useCompetitionTabSave に切り出し、dashboard/competition 両方から再利用)
  // ===========================================================================
  const handleCompetitionTabSave = useCompetitionTabSave({
    supabase,
    user,
    styles,
    createCompetition,
    updateCompetition,
    createRecord,
    updateRecord,
    deleteRecord,
    deleteEntry,
    createSplitTimes,
    replaceSplitTimes,
    setCompetitionLoading,
    setEditingCompetitionId,
    setCreatedEntries,
    closeCompetitionTabModal,
    onSaved: refreshCalendar,
    allowParentUpdate: allowCompetitionParentUpdate,
  });

  return {
    handleDeleteItem,
    handleCompetitionBasicSubmit,
    handleEntrySubmit,
    handleEntrySkip,
    handleRecordLogSubmit,
    handlePracticeTabSave,
    handleCompetitionTabSave,
  };
}
