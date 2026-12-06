"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Link, usePathname, useRouter } from "@/i18n/navigation";
import { useLocale, useTranslations } from "next-intl";
import { BellIcon, ExclamationTriangleIcon } from "@heroicons/react/24/outline";
import { formatDate, formatDateTime, type SupportedLocale } from "@apps/shared/utils/date";
import { useAuth } from "@/contexts";
import BaseModal from "@/components/ui/BaseModal";
import {
  useUnansweredAttendancesQuery,
  useUnsubmittedEntriesQuery,
} from "@apps/shared/hooks/queries/notifications";
import { useUnrecordedCompetitionsQuery } from "@apps/shared/hooks/queries/dashboard";
import { useTeamsAnnouncementsQuery } from "@apps/shared/hooks/queries/announcements";
import {
  actionItemKey,
  actionItemsCollapseStorageKey,
  isActionItemsExpanded,
  parseActionItemsCollapseState,
  type ActionItemsCollapseState,
} from "@apps/shared/utils/dashboardActionItems";
import type { TeamAnnouncement, TeamMembership, Team } from "@apps/shared/types";
import { useUIStore, type NoticeAction } from "@/stores/ui/uiStore";

/** チームごとに最初に出すお知らせの件数。残りは「すべて表示」で同じ欄に広げる */
const ANNOUNCEMENTS_PER_TEAM = 2;

/** お知らせの詳細 (BaseModal) を置く場所の目印。ドロップダウンの外側クリック判定から外す */
const PORTAL_ATTR = "data-header-notices-portal";

const ACTION_ITEM_CLASS =
  "flex w-full items-center gap-2 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-left text-sm text-gray-800 hover:bg-amber-100 transition-colors";

interface HeaderNoticesProps {
  teams: Array<TeamMembership & { team?: Team }>;
}

/** 黄色い行 (やること) 1件。リンク先か、ダッシュボードで開くフォームのどちらかを持つ */
interface ActionRow {
  key: string;
  /** その項目のチーム。チームを持たない項目 (記録の未入力) は null */
  teamId: string | null;
  label: string;
  href?: string;
  action?: NoticeAction;
}

/**
 * ヘッダーのお知らせ (ベル)。2026-12-06 にダッシュボードのお知らせカードから移した (web のみ。ユーザー指定)。
 * 押すとドロップダウンで、カードだったときと同じ並び・見た目の中身を出す:
 * チームを持たないやること (記録が未入力) を見出しなしで一番上に、その下に所属チームごとの
 * 「{チーム名}のお知らせ」(そのチームのやること → お知らせ)。
 * ベルにはやることの件数を出し、やることが無くても見ていない項目 (お知らせ) があれば点を出す。
 * 「見た」はドロップダウンを開いた時点の項目のキーを localStorage に保存して判定する
 * (カードの開閉と同じ保存先。閉じた時点に無かった項目が現れたら開き直していたのと同じ考え方)。
 * エントリー・記録入力のフォームはダッシュボードにあるので、uiStore に頼みを置いてダッシュボードで開く。
 */
export default function HeaderNotices({ teams }: HeaderNoticesProps) {
  const { supabase, user } = useAuth();
  const t = useTranslations("dashboard");
  const tTeams = useTranslations("teams");
  const locale = useLocale() as SupportedLocale;
  const router = useRouter();
  const pathname = usePathname();
  const requestNoticeAction = useUIStore((s) => s.requestNoticeAction);

  const [isOpen, setIsOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);

  // 承認済みのチームだけを対象にする (取得側で is_active は絞り込み済み)
  const approvedTeams = useMemo(() => teams.filter((m) => m.status === "approved"), [teams]);
  const teamIds = useMemo(() => approvedTeams.map((m) => m.team_id), [approvedTeams]);

  const { data: unansweredAttendances = [] } = useUnansweredAttendancesQuery(
    supabase,
    user?.id,
    approvedTeams,
  );
  const { data: unsubmittedEntries = [] } = useUnsubmittedEntriesQuery(
    supabase,
    user?.id,
    approvedTeams,
  );
  const { data: unrecordedCompetitions = [] } = useUnrecordedCompetitionsQuery(supabase, user?.id);
  const announcementsByTeam = useTeamsAnnouncementsQuery(supabase, teamIds);

  // 出欠の未回答はチームごとに1行にまとめる
  const unansweredByTeam = useMemo(() => {
    const byTeam = new Map<string, { teamId: string; count: number }>();
    for (const item of unansweredAttendances) {
      const current = byTeam.get(item.teamId);
      if (current) current.count += 1;
      else byTeam.set(item.teamId, { teamId: item.teamId, count: 1 });
    }
    return [...byTeam.values()];
  }, [unansweredAttendances]);

  const actionRows: ActionRow[] = [
    ...unansweredByTeam.map((item) => ({
      key: `attendance-${item.teamId}`,
      teamId: item.teamId,
      label: t("notices.unansweredAttendance", { count: item.count }),
      href: `/teams/${item.teamId}?tab=attendance`,
    })),
    ...unsubmittedEntries.map((entry) => ({
      key: `entry-${entry.competitionId}`,
      teamId: entry.teamId,
      label: t("actionItems.entryOpen", {
        name: entry.competitionName,
        date: formatDate(entry.competitionDate, "short", locale),
      }),
      action: { type: "entry", competitionId: entry.competitionId } as const,
    })),
    ...unrecordedCompetitions.map((competition) => ({
      key: `record-${competition.competitionId}`,
      teamId: null,
      label: t("actionItems.unrecorded", {
        name: competition.competitionName,
        date: formatDate(competition.competitionDate, "short", locale),
      }),
      action: { type: "record", competitionId: competition.competitionId } as const,
    })),
  ];

  const teamGroups = approvedTeams
    .map((membership, i) => ({
      teamId: membership.team_id,
      teamName: membership.team?.name || tTeams("mobile.fallbackTeamName"),
      actions: actionRows.filter((row) => row.teamId === membership.team_id),
      announcements: announcementsByTeam[i]?.announcements ?? [],
    }))
    .filter((team) => team.actions.length > 0 || team.announcements.length > 0);
  // チームを持たない項目と、念のため一覧に無いチームの項目は見出しなしで一番上に出す
  const looseActions = actionRows.filter(
    (row) => !teamGroups.some((team) => team.teamId === row.teamId),
  );

  const todoCount = actionRows.length;
  const itemKeys = [
    ...unansweredAttendances.map((a) => actionItemKey.attendance(a.eventType, a.eventId)),
    ...unsubmittedEntries.map((e) => actionItemKey.entry(e.competitionId)),
    ...unrecordedCompetitions.map((c) => actionItemKey.record(c.competitionId)),
    ...teamGroups.flatMap((team) =>
      team.announcements.map((a) => actionItemKey.announcement(a.id)),
    ),
  ];

  const [saved, setSaved] = useState<ActionItemsCollapseState | null>(null);
  useEffect(() => {
    if (!user?.id) return;
    setSaved(
      parseActionItemsCollapseState(
        window.localStorage.getItem(actionItemsCollapseStorageKey(user.id)),
      ),
    );
  }, [user?.id]);

  // 見ていない項目がある (保存した「見た」項目に無いものがある)
  const hasUnseen = itemKeys.length > 0 && isActionItemsExpanded(saved, itemKeys);

  // 開いたら、今の項目を「見た」として保存する
  const markSeen = () => {
    const next: ActionItemsCollapseState = { collapsed: true, keys: itemKeys };
    setSaved(next);
    if (user?.id) {
      try {
        window.localStorage.setItem(actionItemsCollapseStorageKey(user.id), JSON.stringify(next));
      } catch {
        // 保存できなくても表示は続ける (次に開いたときにまた点が出るだけ)
      }
    }
  };

  const toggle = () => {
    if (!isOpen) markSeen();
    setIsOpen(!isOpen);
  };

  // 外側のクリックと Esc で閉じる。お知らせの詳細 (別の場所に出すモーダル) の中の操作では閉じない
  useEffect(() => {
    if (!isOpen) return;
    const isInside = (target: EventTarget | null) =>
      target instanceof Node &&
      (containerRef.current?.contains(target) ||
        (target instanceof Element && target.closest(`[${PORTAL_ATTR}]`) !== null));
    const handleMouseDown = (e: MouseEvent) => {
      if (!isInside(e.target)) setIsOpen(false);
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.isComposing) return;
      if (e.target instanceof Element && e.target.closest(`[${PORTAL_ATTR}]`)) return;
      setIsOpen(false);
    };
    document.addEventListener("mousedown", handleMouseDown, { passive: true });
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("mousedown", handleMouseDown);
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [isOpen]);

  // やることの行を押したら閉じる。フォームはダッシュボードで開く (いなければ移る)
  const handleAction = (action: NoticeAction) => {
    setIsOpen(false);
    requestNoticeAction(action);
    if (pathname !== "/dashboard") router.push("/dashboard");
  };

  const isEmpty = todoCount === 0 && teamGroups.length === 0;

  return (
    <div className="relative" ref={containerRef} data-testid="header-notices">
      <button
        type="button"
        onClick={toggle}
        aria-expanded={isOpen}
        aria-haspopup="true"
        aria-label={
          todoCount > 0
            ? t("notices.bellAriaWithCount", { count: todoCount })
            : t("notices.bellAria")
        }
        data-testid="header-notices-button"
        className="relative inline-flex items-center justify-center rounded-full p-2 text-gray-500 transition-colors hover:bg-gray-100 hover:text-gray-700 focus:outline-none focus:ring-2 focus:ring-primary-500"
      >
        <BellIcon className="h-6 w-6" aria-hidden="true" />
        {todoCount > 0 ? (
          <span
            className="absolute right-0.5 top-0.5 min-w-4 rounded-full bg-amber-500 px-1 text-center text-[10px] font-semibold leading-4 text-white"
            data-testid="header-notices-count"
            aria-hidden="true"
          >
            {todoCount}
          </span>
        ) : (
          hasUnseen && (
            <span
              className="absolute right-1.5 top-1.5 h-2 w-2 rounded-full bg-blue-600 ring-2 ring-white"
              data-testid="header-notices-unseen"
              aria-hidden="true"
            />
          )
        )}
      </button>

      {isOpen && (
        // スマホ幅は画面の左右いっぱい (ヘッダーの下端 57px の下)、sm 以上はベルの右端にそろえる
        <section
          className="fixed inset-x-2 top-[60px] z-50 max-h-[calc(100dvh-5rem)] overflow-y-auto rounded-lg bg-white px-4 py-3 shadow-lg ring-1 ring-black/5 sm:absolute sm:inset-x-auto sm:right-0 sm:top-full sm:mt-2 sm:w-[32rem] lg:p-5"
          data-testid="dashboard-notices"
        >
          <div className="flex items-center gap-2">
            <BellIcon className="h-4 w-4 shrink-0 text-blue-600 lg:h-5 lg:w-5" aria-hidden="true" />
            <h2 className="text-sm font-semibold text-gray-900 lg:text-base">{t("notices.title")}</h2>
            {todoCount > 0 && (
              <span className="rounded-full bg-amber-500 px-1.5 text-[10px] font-semibold leading-4 text-white lg:px-2 lg:text-xs lg:leading-5">
                {t("notices.todoCount", { count: todoCount })}
              </span>
            )}
          </div>

          {isEmpty ? (
            <p className="mt-3 text-sm text-gray-500">{t("notices.empty")}</p>
          ) : (
            <div className="mt-3 space-y-4">
              {looseActions.length > 0 && (
                <ul className="space-y-2">
                  {looseActions.map((row) => (
                    <li key={row.key}>
                      <ActionItem row={row} onAction={handleAction} onNavigate={() => setIsOpen(false)} />
                    </li>
                  ))}
                </ul>
              )}
              {teamGroups.map((team) => (
                <TeamNotices
                  key={team.teamId}
                  teamName={team.teamName}
                  actions={team.actions}
                  announcements={team.announcements}
                  onAction={handleAction}
                  onNavigate={() => setIsOpen(false)}
                />
              ))}
            </div>
          )}
        </section>
      )}
    </div>
  );
}

function ActionItem({
  row,
  onAction,
  onNavigate,
}: {
  row: ActionRow;
  onAction: (action: NoticeAction) => void;
  onNavigate: () => void;
}) {
  const content = (
    <>
      <ExclamationTriangleIcon className="h-4 w-4 shrink-0 text-amber-700" aria-hidden="true" />
      <span className="min-w-0 flex-1 truncate">{row.label}</span>
    </>
  );
  if (row.href) {
    return (
      <Link href={row.href} className={ACTION_ITEM_CLASS} title={row.label} onClick={onNavigate}>
        {content}
      </Link>
    );
  }
  const { action } = row;
  return (
    <button
      type="button"
      onClick={() => action && onAction(action)}
      className={ACTION_ITEM_CLASS}
      title={row.label}
    >
      {content}
    </button>
  );
}

/**
 * 1チーム分の「{チーム名}のお知らせ」。そのチームのやること (黄色い行) を先に出し、
 * お知らせは新しい順に ANNOUNCEMENTS_PER_TEAM 件まで出して、残りは「すべて表示」で広げる
 */
function TeamNotices({
  teamName,
  actions,
  announcements,
  onAction,
  onNavigate,
}: {
  teamName: string;
  actions: ActionRow[];
  announcements: TeamAnnouncement[];
  onAction: (action: NoticeAction) => void;
  onNavigate: () => void;
}) {
  const t = useTranslations("dashboard.notices");
  const [showAll, setShowAll] = useState(false);
  const hasMore = announcements.length > ANNOUNCEMENTS_PER_TEAM;
  const visible = showAll ? announcements : announcements.slice(0, ANNOUNCEMENTS_PER_TEAM);

  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between gap-2">
        <h3 className="min-w-0 truncate text-sm font-semibold text-gray-700">
          {t("teamTitle", { teamName })}
        </h3>
        {hasMore && (
          <button
            type="button"
            onClick={() => setShowAll((v) => !v)}
            aria-expanded={showAll}
            className="shrink-0 text-xs font-medium text-blue-600 hover:underline"
          >
            {showAll ? t("showLess") : t("showAll", { count: announcements.length })}
          </button>
        )}
      </div>
      {actions.length > 0 && (
        <ul className="space-y-2">
          {actions.map((row) => (
            <li key={row.key}>
              <ActionItem row={row} onAction={onAction} onNavigate={onNavigate} />
            </li>
          ))}
        </ul>
      )}
      {visible.length > 0 && (
        <ul className="space-y-2">
          {visible.map((announcement) => (
            <li key={announcement.id}>
              <AnnouncementItem announcement={announcement} />
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/**
 * お知らせ1件。行にはタイトルだけを出し、押すとポップアップで日時と本文を見せる (2026-11-10 ユーザー指定)。
 * ヘッダー (z-40) の中に置くとサイドバー (z-50) の下に潜るので、ポップアップは body の直下に出す
 */
function AnnouncementItem({ announcement }: { announcement: TeamAnnouncement }) {
  const locale = useLocale() as SupportedLocale;
  const [isOpen, setIsOpen] = useState(false);

  return (
    <>
      <button
        type="button"
        onClick={() => setIsOpen(true)}
        className="block w-full truncate rounded-lg bg-gray-50 px-3 py-2 text-left text-sm font-semibold text-gray-900 hover:bg-gray-100"
        title={announcement.title}
      >
        {announcement.title}
      </button>
      {isOpen &&
        typeof document !== "undefined" &&
        createPortal(
          <div {...{ [PORTAL_ATTR]: "" }}>
            <BaseModal
              isOpen
              onClose={() => setIsOpen(false)}
              title={announcement.title}
              size="md"
            >
              <div className="space-y-3" data-testid={`announcement-detail-${announcement.id}`}>
                <p className="text-xs text-gray-500">
                  {formatDateTime(announcement.updated_at, "shortDate", locale)}
                </p>
                <p className="max-h-[60vh] overflow-y-auto whitespace-pre-line break-words text-sm text-gray-700">
                  {announcement.content}
                </p>
              </div>
            </BaseModal>
          </div>,
          document.body,
        )}
    </>
  );
}
