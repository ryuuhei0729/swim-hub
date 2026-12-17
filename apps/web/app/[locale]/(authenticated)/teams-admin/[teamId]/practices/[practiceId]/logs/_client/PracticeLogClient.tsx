"use client";

import React, { useState, useMemo, useCallback, useRef } from "react";
import { useRouter } from "@/i18n/navigation";
import { useTranslations, useLocale } from "next-intl";
import { useAuth } from "@/contexts/AuthProvider";
import { checkIsPremium } from "@swim-hub/shared/utils/premium";
import { FREE_PLAN_LIMITS } from "@swim-hub/shared/constants/premium";
import Button from "@/components/ui/Button";
import {
  ArrowLeftIcon,
  PlusIcon,
  TrashIcon,
  ClockIcon,
  CalendarDaysIcon,
  MapPinIcon,
  UserGroupIcon,
  CheckIcon,
  ChevronDownIcon,
  SparklesIcon,
  PrinterIcon,
  ClipboardDocumentListIcon,
} from "@heroicons/react/24/outline";
import TagInput from "@/components/forms/TagInput";
import TeamTimeInputModal from "@/components/team/TeamTimeInputModal";
import type { TeamTimeEntry } from "@/components/team/TeamTimeInputModal";
import OcrScanModal from "@/components/team/OcrScanModal";
import type { TimesheetScanResult } from "@apps/shared/utils/timesheetScan";
import {
  consumeScannerHandoffWithRetry,
  writeScannerHandoffSavedMarker,
} from "@/utils/scannerHandoffConsume";
import { PracticeLogTemplateSelectModal } from "@/components/practice-log-templates/PracticeLogTemplateSelectModal";
import type { PracticeLogTemplate } from "@apps/shared/types/practiceLogTemplate";
import { PracticeTag, Practice } from "@apps/shared/types";
import { toStyleCode } from "@apps/shared/utils/swimStyles";
import { excludeNonSwimmers } from "@apps/shared/utils/swimmerFilter";
import {
  computeTeamPracticeLogDiff,
  type TeamPracticeLogPayload,
} from "@apps/shared/utils/teamPracticeLogDiff";
import MemberSelectModal, {
  type MemberSelectOption,
} from "@/components/team/MemberSelectModal";

import ConfirmDialog from "@/components/ui/ConfirmDialog";
import { useUnsavedChangesWarning } from "@/hooks/useUnsavedChangesWarning";
import { openTimesheetPrintWindow } from "@/utils/generateTimesheetHtml";
import { parseISO, isValid } from "date-fns";
import { formatDate, type SupportedLocale } from "@apps/shared/utils/date";
import { useOptionalQueryClient } from "@/hooks/queries/useOptionalQueryClient";
import {
  resetTeamQueriesAfterExternalSave,
  teamDetailKeys,
} from "@/hooks/queries/teamDetailKeys";

type Tag = PracticeTag;

interface TeamMember {
  id: string;
  user_id: string;
  role: string;
  // optional: 呼び出し元の select 漏れ・古いキャッシュでは無い場合がある。
  // undefined は「泳者」として扱う (packages/shared/utils/swimmerFilter.ts と同じ判定)。
  // PracticeLogDataLoader.tsx は select 済み (修正A)
  is_swimmer?: boolean;
  users: {
    id: string;
    name: string;
    // optional: 共有 MemberSelectModal (useMemberGroupSort の性別グルーピング) が
    // 参照する。undefined のときはモーダル側がフラット表示にフォールバックする
    gender?: number;
  };
}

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
  tags: Tag[];
  times: TeamTimeEntry[];
  targetUserIds: string[]; // 対象ユーザーのuser_idリスト
  /** 既存ログから復元したメニューの、user_id → practice_logs.id。無い人は保存で新しい id を採番する */
  logIdByUserId?: Record<string, string>;
}

interface PracticeWithDetails extends Practice {
  team: {
    id: string;
    name: string;
  } | null;
}

interface PracticeLogWithDetails {
  id: string;
  user_id: string;
  style: string;
  swim_category: "Swim" | "Pull" | "Kick";
  distance: number;
  rep_count: number;
  set_count: number;
  circle: number | null;
  note: string | null;
  practice_log_tags: {
    practice_tags: PracticeTag;
  }[];
  practice_times: {
    id: string;
    user_id: string;
    set_number: number;
    rep_number: number;
    time: number;
  }[];
}

interface PracticeLogClientProps {
  teamId: string;
  practiceId: string;
  practice: PracticeWithDetails;
  members: TeamMember[];
  existingLogs: PracticeLogWithDetails[];
  availableTags: PracticeTag[];
  presentUserIds: string[]; // 出席しているメンバーのuser_idリスト
  /** SwimHub Scanner から取り込む解析結果 (?scannerHandoff=)。ある間は解析結果の画面を最初から開く */
  scannerHandoff?: { id: string; payload: TimesheetScanResult };
}

// 泳法カテゴリの選択肢
const SWIM_CATEGORIES = [
  { value: "Swim", label: "Swim" },
  { value: "Pull", label: "Pull" },
  { value: "Kick", label: "Kick" },
];

export default function PracticeLogClient({
  teamId,
  practiceId,
  practice,
  members,
  existingLogs,
  availableTags: initialTags,
  presentUserIds,
  scannerHandoff,
}: PracticeLogClientProps) {
  const t = useTranslations("teamsAdmin");
  const tPractice = useTranslations("practice");
  const tUnsaved = useTranslations("forms.unsavedChanges");
  const tItemTabs = useTranslations("forms.itemTabs");
  const tCommon = useTranslations("common");
  const tPracticeLog = useTranslations("forms.practiceLog");
  const locale = useLocale();
  const router = useRouter();
  const { supabase, subscription, user } = useAuth();
  const tScannerHandoff = useTranslations("scannerHandoff");
  // チーム画面のキャッシュ (練習一覧・練習詳細モーダル) を落とすため。Provider が無い環境では null
  const queryClient = useOptionalQueryClient();
  const isPremium = checkIsPremium(subscription);
  const tPremium = useTranslations("forms.premium");
  // メンバー1人・1メニューあたりのタイムの上限。上限は入力者 (管理者) のプランで決まり、
  // 代理入力でも Free なら PRACTICE_TIMES_PER_LOG まで (DB の enforce_free_practice_times_limit と同じ)
  const maxTimesPerMember = isPremium ? Infinity : FREE_PLAN_LIMITS.PRACTICE_TIMES_PER_LOG;

  const SWIM_STYLES = useMemo(
    () => [
      { value: "Fr", label: tPractice("styles.Fr") },
      { value: "Ba", label: tPractice("styles.Ba") },
      { value: "Br", label: tPractice("styles.Br") },
      { value: "Fly", label: tPractice("styles.Fly") },
      { value: "IM", label: tPractice("styles.IM") },
    ],
    [tPractice],
  );

  const [availableTags, setAvailableTags] = useState<Tag[]>(initialTags);
  const [saving, setSaving] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [showOcrModal, setShowOcrModal] = useState(scannerHandoff !== undefined);
  // 解析結果をフォームに反映したか。反映せずに保存したときは使用済みにしない (取り込み直せるように)
  const [scannerApplied, setScannerApplied] = useState(false);
  // テンプレートを読み込む先のメニュー (null ならテンプレート選択を閉じている)
  const [templateMenuId, setTemplateMenuId] = useState<string | null>(null);
  const [showOverwriteConfirm, setShowOverwriteConfirm] = useState(false);
  const [pendingOcrMenus, setPendingOcrMenus] = useState<PracticeMenu[] | null>(
    null,
  );
  const [showUserSelectModal, setShowUserSelectModal] = useState(false);
  const [currentMenuIdForUserSelect, setCurrentMenuIdForUserSelect] = useState<
    string | null
  >(null);
  const [tempSelectedUserIds, setTempSelectedUserIds] = useState<string[]>([]);

  // 候補提示 (対象ユーザー選択モーダル) の直前だけをフィルタする。members 自体は
  // 他の名前解決 (targetUserIds → member.users.name) にも共用されているため、
  // フィルタ済みの生配列に置き換えてはならない (Issue #49 適用漏れ修正・PM裁定 W7)
  const swimmerCandidates = useMemo(
    () => excludeNonSwimmers(members),
    [members],
  );

  const memberSelectCandidates: MemberSelectOption[] = useMemo(
    () =>
      swimmerCandidates.map((m) => ({
        user_id: m.user_id,
        role: m.role,
        name: m.users.name,
        is_swimmer: m.is_swimmer,
        gender: m.users.gender,
      })),
    [swimmerCandidates],
  );

  // 「出席者のみ」ボタンの対象。非泳者は候補自体に出ないため、出席していても
  // 非泳者は選択されえない (PM裁定 W6/W7)
  const presentCandidateIds = useMemo(
    () =>
      presentUserIds.filter((id) =>
        swimmerCandidates.some((m) => m.user_id === id),
      ),
    [presentUserIds, swimmerCandidates],
  );

  // 既定の対象 (新しい練習の最初のメニュー・メニューを足したとき): 出席者のうち active な泳者だけ。
  // 出席者に泳者が居なければ、active な泳者全員。非泳者は入れない (TEAM-10)
  const defaultTargetUserIds = (): string[] =>
    presentCandidateIds.length > 0
      ? presentCandidateIds
      : swimmerCandidates.map((m) => m.user_id);

  // この画面で編集できるログは、今の active な泳者のログだけ。除名した人・非泳者・保護者のログは
  // メニューに入れず、保存でも触らない (注記で件数だけ知らせる)
  const editableLogs = useMemo(() => {
    const swimmerUserIds = new Set(swimmerCandidates.map((m) => m.user_id));
    return existingLogs.filter((log) => swimmerUserIds.has(log.user_id));
  }, [existingLogs, swimmerCandidates]);
  const unchangedLogCount = existingLogs.length - editableLogs.length;

  // 秒数を表示用フォーマットに変換
  const formatTime = (seconds: number) => {
    if (seconds === 0) return "";
    const minutes = Math.floor(seconds / 60);
    const remainingSeconds = seconds % 60;
    return minutes > 0
      ? `${minutes}:${remainingSeconds.toFixed(2).padStart(5, "0")}`
      : `${remainingSeconds.toFixed(2)}`;
  };

  // 既存データからメニューを構築
  const buildMenusFromLogs = (): PracticeMenu[] => {
    if (editableLogs.length === 0) {
      // 新規作成時は出席者 (active な泳者) をデフォルト選択
      return [
        {
          id: "1",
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
          targetUserIds: defaultTargetUserIds(),
        },
      ];
    }

    // 同じメニュー構成のログをグループ化
    const menuGroups = new Map<
      string,
      {
        style: string;
        swim_category: "Swim" | "Pull" | "Kick";
        distance: number;
        rep_count: number;
        set_count: number;
        circle: number | null;
        note: string | null;
        tags: PracticeTag[];
        times: TeamTimeEntry[];
        targetUserIds: string[];
        logIdByUserId: Record<string, string>;
      }
    >();

    for (const log of editableLogs) {
      // log.style は practice_logs.style (CHECK 制約の無い自由記述列) で legacy な
      // 小文字行が混在し得る。正規化せずグルーピングキーに使うと、本来同一メニューの
      // ログが "Fr"/"fr" で別グループに分裂し、対象メンバーが正しく1つにまとまらない。
      const normalizedStyle = toStyleCode(log.style) ?? log.style;
      // サークル・メモ・タグも同じログだけを1つのメニューにまとめる (違うログを1つにすると、
      // 保存で代表の1件の値が全員に書かれてしまう)。サークルの 0 と null はどちらも空欄なので同じ扱い
      const tagIds = (log.practice_log_tags ?? [])
        .map((plt) => plt.practice_tags?.id)
        .filter((id): id is string => !!id)
        .sort();
      // JSON 配列で連結する (メモに "-" や "," を含んでも、別のログのキーと衝突しない)
      const baseKey = JSON.stringify([
        normalizedStyle,
        log.swim_category || "Swim",
        log.distance,
        log.rep_count,
        log.set_count,
        log.circle ?? 0,
        log.note ?? "",
        tagIds,
      ]);
      // 同じメンバーに同じメニューのログが2件ある (同じ練習で同じメニューを2回やった) ときは、
      // 2件目を別のメニューにする。1つにまとめると同じ (セット, 本) のタイムが重なり、
      // タイム入力の表 (セット数×本数) に入り切らず、保存し直したときに消える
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
          style: normalizedStyle,
          swim_category: log.swim_category || "Swim",
          distance: log.distance,
          rep_count: log.rep_count,
          set_count: log.set_count,
          circle: log.circle,
          note: log.note,
          tags,
          times: [],
          targetUserIds: [],
          logIdByUserId: {},
        });
      }

      // このログのuser_idを対象ユーザーに追加
      const group = menuGroups.get(key)!;
      if (!group.targetUserIds.includes(log.user_id)) {
        group.targetUserIds.push(log.user_id);
      }
      group.logIdByUserId[log.user_id] = log.id;

      // メンバーのタイムを追加
      const member = members.find((m) => m.user_id === log.user_id);
      if (member && log.practice_times && log.practice_times.length > 0) {
        const existingMemberTime = group.times.find(
          (t) => t.memberId === member.id,
        );

        const memberTimes = log.practice_times.map((pt) => ({
          setNumber: pt.set_number,
          repNumber: pt.rep_number,
          time: pt.time,
          displayValue: formatTime(pt.time),
        }));

        if (existingMemberTime) {
          existingMemberTime.times.push(...memberTimes);
        } else {
          group.times.push({
            memberId: member.id,
            times: memberTimes,
          });
        }
      }
    }

    return Array.from(menuGroups.entries()).map(([_key, group], index) => ({
      id: String(index + 1),
      style: group.style,
      swimCategory: group.swim_category,
      distance: group.distance,
      reps: group.rep_count,
      sets: group.set_count,
      // サークルが 0 / null のログは、分・秒の欄を空にする (1分30秒と偽って表示しない)
      circleMin: group.circle ? Math.floor(group.circle / 60) : "",
      circleSec: group.circle ? group.circle % 60 : "",
      note: group.note || "",
      tags: group.tags,
      times: group.times,
      targetUserIds: group.targetUserIds,
      logIdByUserId: group.logIdByUserId,
    }));
  };

  const [menus, setMenus] = useState<PracticeMenu[]>(buildMenusFromLogs);
  // 開いた時点のメニュー (JSON)。未保存の変更があるかの比較元。初回レンダーの menus から一度だけ作る
  const [initialMenusJson] = useState(() => JSON.stringify(menus));
  const [isSaved, setIsSaved] = useState(false);
  // 既存ログから復元したメニューの ID。消すと保存時に DB のログも消えるため、中身に関わらず確認する
  const [loadedLogMenuIds] = useState(
    () => new Set(editableLogs.length > 0 ? menus.map((menu) => menu.id) : []),
  );
  // 開いた時点の、編集できる範囲のログ (差分計算の比較元)
  const [loadedPayloads] = useState<TeamPracticeLogPayload[]>(() =>
    editableLogs.map((log) => ({
      id: log.id,
      user_id: log.user_id,
      style: log.style,
      swim_category: log.swim_category || "Swim",
      distance: log.distance,
      rep_count: log.rep_count,
      set_count: log.set_count,
      circle: log.circle,
      note: log.note,
      tag_ids: (log.practice_log_tags ?? []).flatMap((plt) =>
        plt.practice_tags?.id ? [plt.practice_tags.id] : [],
      ),
      practice_times: (log.practice_times ?? []).map((pt) => ({
        set_number: pt.set_number,
        rep_number: pt.rep_number,
        time: pt.time,
      })),
    })),
  );
  // 新しいログの id。メニュー・人ごとに一度だけ採番し、保存に失敗しても同じ id で送り直す
  // (サーバーに届いていても二重に作らない)
  const newLogIdsRef = useRef(new Map<string, string>());
  // 保存前の削除確認 (null なら閉じている)。了承されたら diff を送る
  const [pendingDelete, setPendingDelete] = useState<{
    upserts: TeamPracticeLogPayload[];
    deletes: TeamPracticeLogPayload[];
  } | null>(null);
  // 削除確認中のメニュー ID。null なら確認ダイアログは閉じている
  const [pendingRemoveMenuId, setPendingRemoveMenuId] = useState<string | null>(null);
  const [showTimeModal, setShowTimeModal] = useState(false);
  const [currentMenuId, setCurrentMenuId] = useState<string | null>(null);

  const isEditMode = existingLogs.length > 0;

  const addMenu = () => {
    const newMenu: PracticeMenu = {
      id: Date.now().toString(),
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
      targetUserIds: defaultTargetUserIds(),
    };
    setMenus((prev) => [...prev, newMenu]);
  };

  const removeMenu = (menuId: string) => {
    if (menus.length > 1) {
      setMenus((prev) => prev.filter((menu) => menu.id !== menuId));
    }
  };

  /** 削除前に確認するか: 既存ログのメニュー、またはタイム・メモ・タグがあるメニュー */
  const shouldConfirmMenuRemove = (menu: PracticeMenu): boolean =>
    // 既存ログのあるメニューは、その場では確認しない。消えるログの名前は保存時の確認に載せる (1回にまとめる)
    !loadedLogMenuIds.has(menu.id) &&
    (menu.times.some((entry) => entry.times.some((ti) => ti.time > 0 || ti.displayValue.trim() !== "")) ||
      menu.note.trim() !== "" ||
      menu.tags.length > 0);

  const requestRemoveMenu = (menu: PracticeMenu) => {
    if (shouldConfirmMenuRemove(menu)) {
      setPendingRemoveMenuId(menu.id);
      return;
    }
    removeMenu(menu.id);
  };

  const updateMenu = <K extends keyof PracticeMenu>(
    menuId: string,
    field: K,
    value: PracticeMenu[K],
  ) => {
    setMenus((prev) =>
      prev.map((menu) =>
        menu.id === menuId ? { ...menu, [field]: value } : menu,
      ),
    );
  };

  // ---- テンプレートから作成 (mobile TeamPracticeLogBulkFormScreen の handleTemplateSelect と同じ) ----
  // 対象メニュー1件の種目・距離・本数・サークル・メモ・タグだけを上書きし、
  // 対象メンバー・タイムと他のメニューには触れない
  const handleTemplateSelect = (template: PracticeLogTemplate) => {
    if (!templateMenuId) return;
    const circleTime = template.circle || 0;
    const templateTags = template.tag_ids
      ? availableTags.filter((tag) => template.tag_ids.includes(tag.id))
      : [];
    setMenus((prev) =>
      prev.map((menu) =>
        menu.id === templateMenuId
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

  // テンプレート管理は別タブで開く (この画面を離れると全員分の代理入力が消えるため)
  const openTemplateManager = () => {
    window.open(`/${locale}/account?tab=templates`, "_blank", "noopener,noreferrer");
  };

  const handleTimeSave = (menuId: string, times: TeamTimeEntry[]) => {
    updateMenu(menuId, "times", times);
  };

  /** 画面のメニューから、保存しようとしている内容 (編集できる範囲のログ) を組み立てる */
  const buildCurrentPayloads = (): TeamPracticeLogPayload[] => {
    const loadedById = new Map(loadedPayloads.map((log) => [log.id, log]));
    const payloads: TeamPracticeLogPayload[] = [];

    for (const menu of menus) {
      // 対象ユーザーのみにログを作成 (対象にできるのは active な泳者だけ)
      const targetMembers = swimmerCandidates.filter((m) =>
        menu.targetUserIds.includes(m.user_id),
      );

      for (const member of targetMembers) {
        const memberTimes = menu.times.find((t) => t.memberId === member.id)?.times || [];

        // 既存のログはその id、新しい人・新しいメニューは一度だけ採番した id
        let logId = menu.logIdByUserId?.[member.user_id];
        if (!logId) {
          const key = `${menu.id}:${member.user_id}`;
          logId = newLogIdsRef.current.get(key);
          if (!logId) {
            logId = crypto.randomUUID();
            newLogIdsRef.current.set(key, logId);
          }
        }

        const circleSeconds = (Number(menu.circleMin) || 0) * 60 + (Number(menu.circleSec) || 0);
        // 空欄のまま保存するログは、読み込んだ値 (0 は 0、null は null) を変えない。
        // 値のあったサークルを画面で空欄にしたログは null にする
        const loadedCircle = loadedById.get(logId)?.circle;
        const circle = circleSeconds > 0 ? circleSeconds : loadedCircle === 0 ? 0 : null;

        payloads.push({
          id: logId,
          user_id: member.user_id,
          style: menu.style,
          swim_category: menu.swimCategory,
          rep_count: Number(menu.reps) || 1,
          set_count: Number(menu.sets) || 1,
          distance: Number(menu.distance) || 100,
          circle,
          note: menu.note || null,
          // 入力のあるマスだけを送る (空のマスは time=0。送るとタイムの行として数えられ、
          // Free の件数上限 (DB の enforce_free_practice_times_limit) に入力していないマスまで数えられる。mobile と同じ)
          practice_times: memberTimes
            .filter((timeEntry) => timeEntry.time > 0)
            .map((timeEntry) => ({
              set_number: timeEntry.setNumber,
              rep_number: timeEntry.repNumber,
              time: timeEntry.time,
            })),
          tag_ids: menu.tags.map((tag) => tag.id),
        });
      }
    }
    return payloads;
  };

  /** 保存の成功後の後始末 (Scanner の使用済み化・遷移) */
  const finishSave = async () => {
    // SwimHub Scanner の解析結果を使用済みにする。保存の成功直後に端末へ印を残してから呼ぶので、
    // consume が通信で失敗しても、同じリンクを開き直したときに consume だけ行える
    if (scannerHandoff && scannerApplied && user) {
      writeScannerHandoffSavedMarker(user.id, scannerHandoff.id, practiceId);
      const consumed = await consumeScannerHandoffWithRetry(supabase, {
        userId: user.id,
        handoffId: scannerHandoff.id,
        practiceId,
      });
      if (!consumed) {
        // この直後に遷移するので、インラインのエラー表示ではなく alert で伝える
        window.alert(tScannerHandoff("consumeFailed"));
      }
    }

    // 成功時はリダイレクト (保存済みなので離脱確認は出さない)
    setIsSaved(true);
    navigateAfterSave(router, `/teams-admin/${teamId}?tab=practices`);
  };

  /** 差分 (変更したログ・削除するログ) だけを RPC で保存する。変更が無ければ RPC を呼ばない */
  const saveDiff = async (diff: {
    upserts: TeamPracticeLogPayload[];
    deletes: TeamPracticeLogPayload[];
  }) => {
    setSaving(true);
    try {
      if (diff.upserts.length > 0 || diff.deletes.length > 0) {
        // 触っていないログは送らない。削除は画面で外したログだけ (後から保存した方が勝つ)
        const { data: result, error: rpcError } = await supabase.rpc("save_team_practice_logs", {
          p_practice_id: practiceId,
          p_logs: diff.upserts,
          p_delete_log_ids: diff.deletes.map((log) => log.id),
        });

        if (rpcError) {
          console.error("練習ログ保存エラー:", rpcError);
          // 編集中に除名されたメンバーのログを送ると RPC が全体を拒否する。再読み込みを案内する
          setSubmitError(
            rpcError.message?.includes("PREMIUM_REQUIRED")
              ? tPremium("practiceTimeLimit", { limit: FREE_PLAN_LIMITS.PRACTICE_TIMES_PER_LOG })
              : rpcError.message?.includes("not an active member")
                ? t("practiceLog.errorMembersChanged")
                : t("practiceLog.errorSave"),
          );
          return;
        }

        // RPC関数の戻り値を確認
        if (result && typeof result === "object" && "success" in result) {
          if (!result.success) {
            // result.error は SQLERRM (生の Postgres エラー) がそのまま入りうるためユーザーには表示しない（情報露出対策）
            const resultError = (result as { error?: unknown }).error;
            console.error("練習ログ保存エラー:", resultError);
            // DB の Free の件数上限 (enforce_free_practice_times_limit) に止められた場合は、上限の案内を出す
            const isLimitError =
              typeof resultError === "string" && resultError.includes("PREMIUM_REQUIRED");
            setSubmitError(
              isLimitError
                ? tPremium("practiceTimeLimit", { limit: FREE_PLAN_LIMITS.PRACTICE_TIMES_PER_LOG })
                : t("practiceLog.errorSave"),
            );
            return;
          }
        }
      }

      await finishSave();
    } catch (err) {
      console.error("チーム練習ログ作成エラー:", err);
      setSubmitError(t("practiceLog.errorSave"));
    } finally {
      // 保存後はチーム画面の練習タブへ戻る。キャッシュに残る保存前の内容 (カードのログ件数・
      // 練習詳細モーダル) が戻った直後に一瞬表示されないよう捨てる (途中まで書き込めた失敗時も古い)
      if (queryClient) {
        void resetTeamQueriesAfterExternalSave(queryClient, [
          teamDetailKeys.practicePages(teamId),
          teamDetailKeys.practiceDetail(practiceId),
        ]);
      }
      setSaving(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();

    // 既に保存処理中の場合は重複実行を防ぐ
    if (saving) {
      return;
    }

    const current = buildCurrentPayloads();
    const diff = computeTeamPracticeLogDiff(loadedPayloads, current);

    // 保存するログが1件も無く、消すログも無い (全部空) ときは入力漏れ
    if (current.length === 0 && loadedPayloads.length === 0) {
      setSubmitError(t("practiceLog.errorAtLeastOne"));
      return;
    }

    // 対象から外した人の入力済みログは、削除される。名前を挙げて確認してから保存する
    if (diff.deletes.length > 0) {
      setPendingDelete(diff);
      return;
    }

    await saveDiff(diff);
  };

  // 削除確認に載せる名前 (外した人。同じ人が複数のログを持っていても1回)
  const pendingDeleteNames = useMemo(() => {
    if (!pendingDelete) return "";
    const names: string[] = [];
    for (const log of pendingDelete.deletes) {
      const name = members.find((m) => m.user_id === log.user_id)?.users.name;
      if (name && !names.includes(name)) names.push(name);
    }
    return names.map((name) => `・${name}`).join("\n");
  }, [pendingDelete, members]);

  // 戻るボタン・ブラウザバック・タブを閉じる操作で、全員分の代理入力タイムが確認なしに
  // 消えないようにする (mobile TeamPracticeLogBulkFormScreen の usePreventRemove と同じ目的)
  const leaveToPractices = useCallback(() => {
    router.push(`/teams-admin/${teamId}?tab=practices`);
  }, [router, teamId]);
  const {
    showConfirmDialog: showLeaveConfirm,
    handleClose: requestLeave,
    handleConfirmClose: confirmLeave,
    handleCancelClose: cancelLeave,
    navigateAfterSave,
  } = useUnsavedChangesWarning({
    isOpen: true,
    hasUnsavedChanges: JSON.stringify(menus) !== initialMenusJson,
    isSubmitted: isSaved,
    onClose: leaveToPractices,
  });

  const handleBack = () => {
    if (requestLeave()) leaveToPractices();
  };

  // OCR結果をフォームに反映
  const handleOcrApply = (scannedMenus: PracticeMenu[]) => {
    // Free の入力者は、メンバー1人・1メニューあたり上限までにする (超えた分は入れず、その場で知らせる)
    let truncated = false;
    const ocrMenus = Number.isFinite(maxTimesPerMember)
      ? scannedMenus.map((menu) => ({
          ...menu,
          times: menu.times.map((entry) => {
            const filled = entry.times.filter((te) => te.time > 0);
            if (filled.length <= maxTimesPerMember) return entry;
            truncated = true;
            const keep = new Set(filled.slice(0, maxTimesPerMember));
            return { ...entry, times: entry.times.filter((te) => te.time <= 0 || keep.has(te)) };
          }),
        }))
      : scannedMenus;
    if (truncated) {
      window.alert(tPremium("practiceTimeLimit", { limit: maxTimesPerMember }));
    }
    // 既存メニューが1件でデフォルト値のままの場合は上書き
    let isDefault = false;
    if (menus.length === 1) {
      const m = menus[0]!; // menus.length === 1 を直上の if で確認済み
      isDefault =
        m.style === "Fr" &&
        m.swimCategory === "Swim" &&
        m.distance === 100 &&
        m.reps === 4 &&
        m.sets === 1 &&
        m.circleMin === 1 &&
        m.circleSec === 30 &&
        m.note === "" &&
        m.tags.length === 0 &&
        m.times.length === 0;
    }
    if (isDefault) {
      setMenus(ocrMenus);
      setScannerApplied(true);
    } else {
      // 既存メニューがある場合は確認ダイアログ
      setPendingOcrMenus(ocrMenus);
      setShowOverwriteConfirm(true);
    }
    setShowOcrModal(false);
  };

  // メンバーをフォーマット（TeamTimeInputModal用） - useMemoで参照を安定させる
  const teamMembersForModal = useMemo(
    () =>
      members.map((m) => ({
        id: m.id,
        user_id: m.user_id,
        users: m.users,
      })),
    [members],
  );

  // モーダルに渡すpropsをメモ化（参照が毎回変わるとuseEffectがtimesをリセットしてしまう）
  const currentMenu = useMemo(
    () => menus.find((menu) => menu.id === currentMenuId),
    [menus, currentMenuId],
  );
  const modalTeamMembers = useMemo(
    () =>
      teamMembersForModal.filter((m) =>
        currentMenu?.targetUserIds.includes(m.user_id),
      ),
    [teamMembersForModal, currentMenu?.targetUserIds],
  );
  const modalInitialTimes = useMemo(
    () => currentMenu?.times || [],
    [currentMenu?.times],
  );

  return (
    <div className="min-h-screen bg-gray-50">
      <div className="max-w-4xl mx-auto py-6 px-4 sm:px-6 lg:px-8">
        {/* ヘッダー */}
        <div className="mb-6">
          <button
            onClick={handleBack}
            className="inline-flex items-center text-sm text-gray-600 hover:text-gray-900 mb-4"
          >
            <ArrowLeftIcon className="h-4 w-4 mr-1" />
            {t("practiceLog.backButton")}
          </button>

          <div className="bg-white rounded-lg shadow p-6">
            <h1 className="text-2xl font-bold text-gray-900 mb-2">
              {isEditMode
                ? t("practiceLog.titleEdit")
                : t("practiceLog.titleAdd")}
            </h1>
            <p className="text-gray-600 mb-4">{t("practiceLog.subtitle")}</p>

            {/* 練習情報 */}
            <div className="flex flex-wrap gap-4 text-sm text-gray-600 border-t pt-4">
              <div className="flex items-center gap-1">
                <CalendarDaysIcon className="h-4 w-4" />
                <span>
                  {(() => {
                    const parsedDate = parseISO(practice.date + "T00:00:00");
                    return isValid(parsedDate)
                      ? formatDate(parsedDate, "longWithWeekday", locale as SupportedLocale)
                      : "-";
                  })()}
                </span>
              </div>
              {practice.place && (
                <div className="flex items-center gap-1">
                  <MapPinIcon className="h-4 w-4" />
                  <span>{practice.place}</span>
                </div>
              )}
            </div>
          </div>
        </div>

        {/* 記録表印刷 & 画像スキャンボタン */}
        <div className="flex justify-end gap-2 -mt-2 mb-4">
          <Button
            type="button"
            variant="outline"
            onClick={() => openTimesheetPrintWindow()}
          >
            <PrinterIcon className="h-4 w-4 mr-2" />
            {t("practiceLog.printButton")}
          </Button>
          <Button
            type="button"
            onClick={() => setShowOcrModal(true)}
            data-testid="team-practice-log-ocr-scan-button"
            className="bg-linear-to-r from-violet-600 to-indigo-600 hover:from-violet-700 hover:to-indigo-700 text-white border-0 shadow-md hover:shadow-lg transition-all"
          >
            <SparklesIcon className="h-4 w-4 mr-2" />
            {t("practiceLog.ocrButton")}
          </Button>
        </div>

        {/* 除名したメンバー・泳者ではないメンバーのログは、この画面では変更しない */}
        {unchangedLogCount > 0 && (
          <div
            className="mb-4 p-3 bg-gray-50 border border-gray-200 rounded-lg text-sm text-gray-700"
            data-testid="team-practice-log-unchanged-note"
          >
            {t("practiceLog.unchangedLogsNote", { count: unchangedLogCount })}
          </div>
        )}

        {/* エラー表示 */}
        {submitError && (
          <div className="mb-4 p-4 bg-red-50 border border-red-200 rounded-lg">
            <p className="text-sm text-red-800 whitespace-pre-line">
              {submitError}
            </p>
            <button
              type="button"
              onClick={() => setSubmitError(null)}
              className="mt-2 text-sm text-red-600 hover:text-red-800 underline"
            >
              {t("practiceLog.closeError")}
            </button>
          </div>
        )}

        {/* フォーム */}
        <form onSubmit={handleSubmit} className="space-y-6">
          {menus.map((menu, index) => (
            <div
              key={menu.id}
              className="bg-white rounded-lg shadow p-6"
              data-testid={`team-practice-log-menu-${index + 1}`}
            >
              {/* メニューヘッダー */}
              <div className="flex items-center justify-between mb-4">
                <h2 className="text-lg font-semibold text-gray-900">
                  {t("practiceLog.menuTitle", { index: index + 1 })}
                </h2>
                {menus.length > 1 && (
                  <button
                    type="button"
                    onClick={() => requestRemoveMenu(menu)}
                    className="text-red-600 hover:text-red-800"
                    data-testid={`team-practice-log-remove-menu-${index + 1}`}
                  >
                    <TrashIcon className="h-5 w-5" />
                  </button>
                )}
              </div>

              {/* メニュー設定 */}
              {/* 1行目：種目 */}
              <div className="grid grid-cols-2 gap-4 mb-4">
                {/* 種目① */}
                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-1">
                    {t("practiceLog.style1Label")}
                  </label>
                  <div className="relative">
                    <select
                      value={menu.style}
                      onChange={(e) =>
                        updateMenu(menu.id, "style", e.target.value)
                      }
                      className="w-full pl-3 pr-10 py-2 bg-white border border-gray-300 rounded-md text-sm focus:outline-none focus:ring-2 focus:ring-blue-500 appearance-none"
                      data-testid={`team-practice-log-style-${index + 1}`}
                    >
                      {SWIM_STYLES.map((style) => (
                        <option key={style.value} value={style.value}>
                          {style.label}
                        </option>
                      ))}
                    </select>
                    <ChevronDownIcon className="h-4 w-4 absolute right-2 top-1/2 transform -translate-y-1/2 text-gray-400 pointer-events-none" />
                  </div>
                </div>

                {/* 種目② */}
                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-1">
                    {t("practiceLog.style2Label")}
                  </label>
                  <div className="relative">
                    <select
                      value={menu.swimCategory}
                      onChange={(e) =>
                        updateMenu(
                          menu.id,
                          "swimCategory",
                          e.target.value as "Swim" | "Pull" | "Kick",
                        )
                      }
                      className="w-full pl-3 pr-10 py-2 bg-white border border-gray-300 rounded-md text-sm focus:outline-none focus:ring-2 focus:ring-blue-500 appearance-none"
                      data-testid={`team-practice-log-swim-category-${index + 1}`}
                    >
                      {SWIM_CATEGORIES.map((category) => (
                        <option key={category.value} value={category.value}>
                          {category.label}
                        </option>
                      ))}
                    </select>
                    <ChevronDownIcon className="h-4 w-4 absolute right-2 top-1/2 transform -translate-y-1/2 text-gray-400 pointer-events-none" />
                  </div>
                </div>
              </div>

              {/* 2行目：距離、本数、セット数、サークル */}
              <div className="grid grid-cols-5 gap-4 mb-4">
                {/* 距離 */}
                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-1">
                    {t("practiceLog.distanceLabel")}
                  </label>
                  <input
                    type="number"
                    value={menu.distance}
                    onChange={(e) =>
                      updateMenu(
                        menu.id,
                        "distance",
                        e.target.value === "" ? "" : Number(e.target.value),
                      )
                    }
                    className="w-full px-3 py-2 border border-gray-300 rounded-md text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
                    min="25"
                    step="25"
                    data-testid={`team-practice-log-distance-${index + 1}`}
                  />
                </div>

                {/* 本数 */}
                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-1">
                    {t("practiceLog.repsLabel")}
                  </label>
                  <input
                    type="number"
                    value={menu.reps}
                    onChange={(e) =>
                      updateMenu(
                        menu.id,
                        "reps",
                        e.target.value === "" ? "" : Number(e.target.value),
                      )
                    }
                    className="w-full px-3 py-2 border border-gray-300 rounded-md text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
                    min="1"
                    data-testid={`team-practice-log-reps-${index + 1}`}
                  />
                </div>

                {/* セット数 */}
                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-1">
                    {t("practiceLog.setsLabel")}
                  </label>
                  <input
                    type="number"
                    value={menu.sets}
                    onChange={(e) =>
                      updateMenu(
                        menu.id,
                        "sets",
                        e.target.value === "" ? "" : Number(e.target.value),
                      )
                    }
                    className="w-full px-3 py-2 border border-gray-300 rounded-md text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
                    min="1"
                    data-testid={`team-practice-log-sets-${index + 1}`}
                  />
                </div>

                {/* サークル(分) */}
                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-1">
                    {t("practiceLog.circleMinLabel")}
                  </label>
                  <input
                    type="number"
                    value={menu.circleMin}
                    onChange={(e) =>
                      updateMenu(
                        menu.id,
                        "circleMin",
                        e.target.value === "" ? "" : Number(e.target.value),
                      )
                    }
                    className="w-full px-3 py-2 border border-gray-300 rounded-md text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
                    min="0"
                    data-testid={`team-practice-log-circle-min-${index + 1}`}
                  />
                </div>

                {/* サークル(秒) */}
                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-1">
                    {t("practiceLog.circleSecLabel")}
                  </label>
                  <input
                    type="number"
                    value={menu.circleSec}
                    onChange={(e) =>
                      updateMenu(
                        menu.id,
                        "circleSec",
                        e.target.value === "" ? "" : Number(e.target.value),
                      )
                    }
                    className="w-full px-3 py-2 border border-gray-300 rounded-md text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
                    min="0"
                    max="59"
                    data-testid={`team-practice-log-circle-sec-${index + 1}`}
                  />
                </div>
              </div>

              {/* 対象ユーザー */}
              <div className="mb-4">
                <label className="block text-sm font-medium text-gray-700 mb-2">
                  {t("practiceLog.participantsSection")}
                </label>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      setCurrentMenuIdForUserSelect(menu.id);
                      setTempSelectedUserIds(menu.targetUserIds);
                      setShowUserSelectModal(true);
                    }}
                    className="inline-flex items-center px-3 py-2 border border-gray-300 rounded-md text-sm font-medium text-gray-700 bg-white hover:bg-gray-50 focus:outline-none focus:ring-2 focus:ring-blue-500"
                    data-testid={`team-practice-log-select-users-${index + 1}`}
                  >
                    <UserGroupIcon className="h-4 w-4 mr-2" />
                    {t("practiceLog.selectUsersButton")}
                  </button>
                  <span className="text-sm text-gray-600">
                    {t("practiceLog.selectedCount", {
                      count: menu.targetUserIds.length,
                    })}
                  </span>
                </div>
                {/* 選択されたユーザーの表示 */}
                {menu.targetUserIds.length > 0 && (
                  <div className="mt-2 flex flex-wrap gap-2">
                    {menu.targetUserIds.slice(0, 5).map((userId) => {
                      const member = members.find((m) => m.user_id === userId);
                      return member ? (
                        <span
                          key={userId}
                          className="inline-flex items-center px-2 py-1 rounded-full text-xs font-medium bg-blue-100 text-blue-800"
                        >
                          {member.users.name}
                        </span>
                      ) : null;
                    })}
                    {menu.targetUserIds.length > 5 && (
                      <span className="inline-flex items-center px-2 py-1 rounded-full text-xs font-medium bg-gray-100 text-gray-600">
                        {t("practiceLog.morePeopleCount", {
                          count: menu.targetUserIds.length - 5,
                        })}
                      </span>
                    )}
                  </div>
                )}
              </div>

              {/* タグ + テンプレートから作成 (個人側 PracticeTabModal と同じ配置) */}
              <div className="mb-4">
                <div className="flex items-center justify-between gap-2 mb-2">
                  <label className="block text-sm font-medium text-gray-700">
                    {t("practiceLog.tagLabel")}
                  </label>
                  <Button
                    type="button"
                    onClick={() => setTemplateMenuId(menu.id)}
                    variant="outline"
                    size="sm"
                    className="flex items-center gap-2 whitespace-nowrap"
                    disabled={saving}
                    data-testid={`team-practice-log-template-${index + 1}`}
                  >
                    <ClipboardDocumentListIcon className="h-4 w-4" />
                    <span className="sm:hidden">{tPracticeLog("templateFrom")}</span>
                    <span className="hidden sm:inline">{tPracticeLog("templateFromLong")}</span>
                  </Button>
                </div>
                <TagInput
                  selectedTags={menu.tags}
                  availableTags={availableTags}
                  onTagsChange={(tags) => updateMenu(menu.id, "tags", tags)}
                  onAvailableTagsUpdate={setAvailableTags}
                />
              </div>

              {/* メモ */}
              <div className="mb-4">
                <label className="block text-sm font-medium text-gray-700 mb-1">
                  {t("practiceLog.memoLabel")}
                </label>
                <textarea
                  value={menu.note}
                  onChange={(e) => updateMenu(menu.id, "note", e.target.value)}
                  placeholder={t("practiceLog.memoPlaceholder")}
                  rows={3}
                  className="w-full px-3 py-2 border border-gray-300 rounded-md text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
                  data-testid={`team-practice-log-note-${index + 1}`}
                />
              </div>

              {/* タイム入力ボタン */}
              <div className="flex items-center justify-between border-t pt-4">
                <div className="text-sm text-gray-600">
                  {t("practiceLog.timeInputSummary", {
                    sets: menu.sets || 0,
                    reps: menu.reps || 0,
                    total: (Number(menu.sets) || 0) * (Number(menu.reps) || 0),
                  })}
                  <br />
                  <span className="text-xs text-gray-500">
                    {t("practiceLog.timeInputOptional")}
                  </span>
                </div>
                <Button
                  type="button"
                  onClick={() => {
                    setCurrentMenuId(menu.id);
                    setShowTimeModal(true);
                  }}
                  className="inline-flex items-center"
                  data-testid={`team-practice-log-time-button-${index + 1}`}
                >
                  <ClockIcon className="h-4 w-4 mr-2" />
                  {t("practiceLog.timeInputButton")}
                </Button>
              </div>

              {/* 各人のタイム表示 */}
              {menu.times && menu.times.length > 0 && (
                <div className="mt-4 border-t pt-4">
                  <h3 className="text-sm font-medium text-gray-700 mb-3">
                    {t("practiceLog.recordedTimesTitle")}
                  </h3>
                  <div className="space-y-3">
                    {menu.times.map((memberTime: TeamTimeEntry) => {
                      const member = members.find(
                        (m) => m.id === memberTime.memberId,
                      );
                      if (
                        !member ||
                        !memberTime.times ||
                        memberTime.times.length === 0
                      )
                        return null;

                      const validTimes = memberTime.times.filter(
                        (t) => t.time > 0,
                      );
                      if (validTimes.length === 0) return null;

                      return (
                        <div
                          key={memberTime.memberId}
                          className="bg-gray-50 p-3 rounded-lg"
                        >
                          <div className="flex items-center justify-between mb-2">
                            <span className="text-sm font-medium text-gray-700">
                              {member.users?.name || "Unknown User"}
                            </span>
                            <span className="text-xs text-gray-500">
                              {t("practiceLog.recordedCount", {
                                count: validTimes.length,
                              })}
                            </span>
                          </div>
                          <div className="grid grid-cols-4 gap-2 text-xs">
                            {validTimes.map((timeEntry, idx: number) => (
                              <div
                                key={idx}
                                className="bg-white p-2 rounded border text-center"
                              >
                                <div className="text-gray-500">
                                  {t("practiceLog.setRepLabel", {
                                    set: timeEntry.setNumber,
                                    rep: timeEntry.repNumber,
                                  })}
                                </div>
                                <div className="font-mono text-gray-800">
                                  {timeEntry.displayValue ||
                                    formatTime(timeEntry.time)}
                                </div>
                              </div>
                            ))}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>
          ))}

          {/* メニュー追加ボタン */}
          <Button
            type="button"
            onClick={addMenu}
            variant="outline"
            className="w-full"
            data-testid="team-practice-log-add-menu-button"
          >
            <PlusIcon className="h-4 w-4 mr-2" />
            {t("practiceLog.addMenuButton")}
          </Button>

          {/* 送信ボタン */}
          <div className="flex justify-end gap-3 pt-6">
            <Button
              type="button"
              onClick={handleBack}
              variant="secondary"
              data-testid="team-practice-log-cancel-button"
            >
              {t("practiceLog.cancelButton")}
            </Button>
            <Button
              type="submit"
              disabled={saving}
              className="bg-blue-600 hover:bg-blue-700"
              data-testid="team-practice-log-submit-button"
            >
              {saving ? t("practiceLog.saving") : t("practiceLog.saveButton")}
            </Button>
          </div>
        </form>
      </div>

      {/* チームタイム入力モーダル */}
      {currentMenuId && (
        <TeamTimeInputModal
          isOpen={showTimeModal}
          onClose={() => {
            setShowTimeModal(false);
            setCurrentMenuId(null);
          }}
          onSubmit={(times: TeamTimeEntry[]) =>
            handleTimeSave(currentMenuId, times)
          }
          setCount={currentMenu?.sets || 1}
          repCount={currentMenu?.reps || 1}
          teamMembers={modalTeamMembers}
          menuNumber={menus.findIndex((m) => m.id === currentMenuId) + 1}
          initialTimes={modalInitialTimes}
          maxTimesPerMember={maxTimesPerMember}
        />
      )}

      {/* ユーザー選択モーダル */}
      <MemberSelectModal
        isOpen={showUserSelectModal}
        teamId={teamId}
        supabase={supabase}
        title={t("practiceLog.userSelectModalTitle")}
        members={memberSelectCandidates}
        selectedUserIds={tempSelectedUserIds}
        onConfirm={(selectedUserIds) => {
          if (currentMenuIdForUserSelect) {
            updateMenu(
              currentMenuIdForUserSelect,
              "targetUserIds",
              selectedUserIds,
            );
          }
          setShowUserSelectModal(false);
          setCurrentMenuIdForUserSelect(null);
        }}
        onCancel={() => setShowUserSelectModal(false)}
        extraAction={{
          label: t("practiceLog.selectPresentButton", {
            count: presentCandidateIds.length,
          }),
          onClick: () => setTempSelectedUserIds(presentCandidateIds),
          disabled: presentCandidateIds.length === 0,
        }}
        renderMemberBadge={(member) =>
          presentUserIds.includes(member.user_id) ? (
            <span className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-xs font-medium bg-green-100 text-green-800">
              <CheckIcon className="h-3 w-3" />
              {t("practiceLog.attendingBadge")}
            </span>
          ) : null
        }
      />

      {/* OCRスキャンモーダル */}
      {showOcrModal && (
        <OcrScanModal
          isOpen={showOcrModal}
          onClose={() => setShowOcrModal(false)}
          onApply={handleOcrApply}
          members={members}
          presentUserIds={presentUserIds}
          initialResult={scannerHandoff?.payload}
        />
      )}

      {/* テンプレート選択 (開いたときだけ描画する。テンプレート一覧の取得もそのときに行う) */}
      {templateMenuId !== null && (
        <PracticeLogTemplateSelectModal
          isOpen
          onClose={() => setTemplateMenuId(null)}
          onSelect={handleTemplateSelect}
          onManage={openTemplateManager}
        />
      )}

      {/* メニュー削除の確認 (入力済みのメニューを確認なしで消さない) */}
      {pendingRemoveMenuId !== null && (
        <ConfirmDialog
          isOpen
          variant="danger"
          title={tItemTabs("removeConfirmTitle", {
            label: t("practiceLog.menuTitle", {
              index: menus.findIndex((menu) => menu.id === pendingRemoveMenuId) + 1,
            }),
          })}
          message={tItemTabs("removeConfirmMessage", {
            label: t("practiceLog.menuTitle", {
              index: menus.findIndex((menu) => menu.id === pendingRemoveMenuId) + 1,
            }),
          })}
          confirmLabel={tCommon("delete")}
          onConfirm={() => {
            removeMenu(pendingRemoveMenuId);
            setPendingRemoveMenuId(null);
          }}
          onCancel={() => setPendingRemoveMenuId(null)}
        />
      )}

      {/* 対象から外した人の入力済みログを削除する確認 */}
      {pendingDelete !== null && (
        <ConfirmDialog
          isOpen
          variant="danger"
          title={t("practiceLog.deleteConfirm.title")}
          message={t("practiceLog.deleteConfirm.message", { names: pendingDeleteNames })}
          confirmLabel={t("practiceLog.deleteConfirm.confirmLabel")}
          initialFocus="cancel"
          hideCloseButton
          onConfirm={() => {
            const diff = pendingDelete;
            setPendingDelete(null);
            void saveDiff(diff);
          }}
          onCancel={() => setPendingDelete(null)}
        />
      )}

      {/* 未保存の代理入力の破棄確認 */}
      <ConfirmDialog
        isOpen={showLeaveConfirm}
        onConfirm={confirmLeave}
        onCancel={cancelLeave}
        title={tUnsaved("title")}
        message={tUnsaved("messageBack")}
        confirmLabel={tUnsaved("confirmBack")}
        cancelLabel={tUnsaved("cancel")}
        variant="warning"
      />

      {/* OCR上書き確認ダイアログ */}
      <ConfirmDialog
        isOpen={showOverwriteConfirm}
        onConfirm={() => {
          if (pendingOcrMenus) {
            setMenus(pendingOcrMenus);
            setScannerApplied(true);
          }
          setShowOverwriteConfirm(false);
          setPendingOcrMenus(null);
        }}
        onCancel={() => {
          setShowOverwriteConfirm(false);
          setPendingOcrMenus(null);
        }}
        onTertiary={() => {
          if (pendingOcrMenus) {
            setMenus((prev) => [...prev, ...pendingOcrMenus]);
            setScannerApplied(true);
          }
          setShowOverwriteConfirm(false);
          setPendingOcrMenus(null);
        }}
        title={t("practiceLog.overwriteConfirm.title")}
        message={t("practiceLog.overwriteConfirm.message")}
        confirmLabel={t("practiceLog.overwriteConfirm.confirmLabel")}
        cancelLabel={t("practiceLog.overwriteConfirm.cancelLabel")}
        tertiaryLabel={t("practiceLog.overwriteConfirm.tertiaryLabel")}
        variant="info"
      />
    </div>
  );
}
