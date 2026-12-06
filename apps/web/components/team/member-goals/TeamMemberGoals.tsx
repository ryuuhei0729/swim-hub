"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";
import { useLocale, useTranslations } from "next-intl";
import { useQuery } from "@tanstack/react-query";
import { useAuth } from "@/contexts";
import { StyleAPI } from "@apps/shared/api/styles";
import { styleKeys } from "@apps/shared/hooks/queries/keys";
import { ArrowLeftIcon } from "@heroicons/react/24/outline";
import {
  useTeamMemberGoalsQuery,
  useTeamMembersGoalsQueries,
} from "@apps/shared/hooks/queries/teamMemberGoals";
import { excludeNonSwimmers } from "@apps/shared/utils/swimmerFilter";
import { toUserFacingMessage } from "@apps/shared/utils/userFacingError";
import type { TeamMemberGoal } from "@apps/shared/types/teamMemberGoals";
import { buildSwimStyleLabel, styleIdToCodeKey } from "@/utils/swimStyle";
import { useMembers } from "../member-management/hooks/useMembers";
import MemberGoalCard from "./MemberGoalCard";
import MemberFocusPoints from "./MemberFocusPoints";
import SubScreenBackButton from "../SubScreenBackButton";
import MemberGoalsMemberList, { type MemberGoalsListItem } from "./MemberGoalsMemberList";
import { selectVisibleMemberGoals, summarizeMemberGoals } from "@apps/shared/utils/teamMemberGoalSummary";

interface TeamMemberGoalsProps {
  teamId: string;
  /** 渡すと見出しの左に「戻る」を出す (チーム画面の「その他」から開いたとき) */
  onBack?: () => void;
}

type SectionKey = "upcoming" | "noCompetition";

function sectionOf(goal: TeamMemberGoal): SectionKey {
  return goal.competition_date ? "upcoming" : "noCompetition";
}

/**
 * 管理者向け「目標」タブ。左にメンバー一覧 (各メンバーの進み具合つき)、右に選んだメンバーの
 * フォーカスポイント・目標・マイルストーンを読み取り専用で表示する。書き込み系 API・達成判定は
 * 一切呼ばない。
 *
 * - 開いた時点で先頭のメンバーを選んだ状態にする (空の画面を出さない)
 * - `md` 以上は左右に並べる。スマホ幅は「一覧 → 詳細」の2画面で、詳細には一覧へ戻るボタンを出す。
 *   切り替えは CSS (hidden / md:block) だけで行う (幅を JS で判定するとハイドレーションで飛ぶ)
 */
export default function TeamMemberGoals({ teamId, onBack }: TeamMemberGoalsProps) {
  const t = useTranslations("teamMemberGoals");
  const tGoals = useTranslations("goals");
  const tAdmin = useTranslations("teamsAdmin");
  const tStyles = useTranslations("practice.styles");
  const locale = useLocale();
  const { supabase } = useAuth();
  const [selectedMemberId, setSelectedMemberId] = useState<string>("");
  // スマホ幅でどちらの画面を出すか (md 以上は常に両方)
  const [mobileView, setMobileView] = useState<"list" | "detail">("list");
  // スマホ幅で画面を切り替えたあとに、フォーカスとスクロールを移す先 (利用者の操作で切り替えたときだけ)
  const pendingFocusRef = useRef<"list" | "detail" | null>(null);
  const listWrapperRef = useRef<HTMLDivElement>(null);
  const detailHeadingRef = useRef<HTMLHeadingElement>(null);

  // スマホ幅の2画面の切り替え直後: 押したボタンが隠れてフォーカスが body に落ち、スクロール位置も
  // 前の画面のまま (長い一覧を下まで送ってから押すと詳細の先頭が画面外) になるので、
  // 詳細へ切り替えたら見出しへ、一覧へ戻ったら選んでいたメンバーへフォーカスとスクロールを移す。
  // md 以上は両方が並んでいて切り替えが無いので何もしない (ページが勝手に動かないように)
  useEffect(() => {
    const target = pendingFocusRef.current;
    pendingFocusRef.current = null;
    if (!target || target !== mobileView) return;
    if (typeof window !== "undefined" && window.matchMedia?.("(min-width: 768px)").matches) return;
    if (target === "detail") {
      const heading = detailHeadingRef.current;
      if (!heading) return;
      heading.focus({ preventScroll: true });
      // 固定ヘッダー (高さ 64px) の下に見出しが来るよう、少し余白を取って移動する
      const top = heading.getBoundingClientRect().top + window.scrollY - 80;
      window.scrollTo({ top: Math.max(0, top) });
    } else {
      listWrapperRef.current?.querySelector<HTMLButtonElement>('[aria-current="true"]')?.focus();
    }
  }, [mobileView]);

  const {
    members,
    loading: membersLoading,
    error: membersError,
    loadMembers,
  } = useMembers(teamId, supabase);
  useEffect(() => {
    void loadMembers();
  }, [loadMembers]);

  // 候補提示の直前で非泳者を除外する (members 本体は絞らない)
  const candidates = useMemo(() => excludeNonSwimmers(members), [members]);

  // 未選択・候補から消えた (退会・非アクティブ・非泳者化) メンバーは先頭のメンバーに倒す。
  // state は書き換えず導出するので、RPC を例外になる id で呼ばない
  const activeMemberId = candidates.some((m) => m.user_id === selectedMemberId)
    ? selectedMemberId
    : (candidates[0]?.user_id ?? "");

  // 一覧の進み具合のために全員分の目標を取る (キーは詳細と同じなので、詳細は取り直さない)
  const candidateIds = useMemo(() => candidates.map((m) => m.user_id), [candidates]);
  const membersGoalsQueries = useTeamMembersGoalsQueries(supabase, teamId, candidateIds);
  const listItems = useMemo<MemberGoalsListItem[]>(
    () =>
      candidates.map((member, index) => {
        const query = membersGoalsQueries[index];
        return {
          userId: member.user_id,
          name: member.users.name || tAdmin("groupMemberList.noNameLabel"),
          summary: query ? summarizeMemberGoals(query) : ({ kind: "loading" } as const),
        };
      }),
    [candidates, membersGoalsQueries, tAdmin],
  );
  const activeMemberName = listItems.find((item) => item.userId === activeMemberId)?.name ?? "";

  const stylesQuery = useQuery({
    queryKey: styleKeys.list(),
    queryFn: async () => await new StyleAPI(supabase).getStyles(),
    staleTime: Infinity,
  });

  const goalsQuery = useTeamMemberGoalsQuery(supabase, teamId, activeMemberId || undefined);

  // 大会が終わった目標は出さない (本人の目標画面と同じ。複数日開催は終了日で判定)
  const visibleGoals = useMemo(
    () => selectVisibleMemberGoals(goalsQuery.data ?? []),
    [goalsQuery.data],
  );

  const sections = useMemo(() => {
    const grouped: Record<SectionKey, TeamMemberGoal[]> = {
      upcoming: [],
      noCompetition: [],
    };
    for (const goal of visibleGoals) grouped[sectionOf(goal)].push(goal);
    return grouped;
  }, [visibleGoals]);

  const styleLabelOf = (goal: TeamMemberGoal): string => {
    const style = stylesQuery.data?.find((s) => s.id === goal.style_id);
    const codeKey = styleIdToCodeKey(goal.style_id);
    if (style && codeKey) return buildSwimStyleLabel(style.distance, tStyles(codeKey), locale);
    return style?.name_jp || tGoals("list.styleFallback");
  };

  const renderBody = () => {
    // 切替直後は新しいキーが pending なので data は無く、前メンバーの目標は出ない
    if (goalsQuery.isPending) {
      return (
        <div className="animate-pulse space-y-3" role="status" aria-label={t("title")}>
          <div className="h-28 rounded bg-gray-100" />
          <div className="h-28 rounded bg-gray-100" />
        </div>
      );
    }
    if (goalsQuery.isError) {
      return (
        <div className="py-6 text-center" role="alert">
          <p className="text-sm text-red-600">
            {toUserFacingMessage(goalsQuery.error, t("loadError"))}
          </p>
          <button
            type="button"
            onClick={() => void goalsQuery.refetch()}
            className="mt-3 rounded-md border border-gray-300 px-3 py-1.5 text-sm text-gray-700 hover:bg-gray-50"
          >
            {t("retry")}
          </button>
        </div>
      );
    }
    if (visibleGoals.length === 0) {
      return (
        <p className="py-8 text-center text-sm text-gray-500">
          {t("empty")}
          <br />
          {t("emptyDesc")}
        </p>
      );
    }
    return (
      <div className="space-y-6">
        {(["upcoming", "noCompetition"] as const).map((key) =>
          sections[key].length === 0 ? null : (
            <section key={key}>
              <h3 className="mb-2 text-sm font-semibold text-gray-700">{t(`section.${key}`)}</h3>
              <div className="space-y-3">
                {sections[key].map((goal) => (
                  <MemberGoalCard key={goal.id} goal={goal} styleLabel={styleLabelOf(goal)} />
                ))}
              </div>
            </section>
          ),
        )}
      </div>
    );
  };

  return (
    <div className="p-3 sm:p-6">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
        <div className="flex min-w-0 items-center gap-1">
          {onBack && <SubScreenBackButton onBack={onBack} />}
          <h2 className="text-base font-semibold text-gray-900 sm:text-lg">{t("title")}</h2>
        </div>
        <p className="text-[11px] text-gray-500">{t("snapshotNote")}</p>
      </div>

      {membersLoading ? (
        <div className="animate-pulse" role="status" aria-label={t("memberLabel")}>
          <div className="h-10 rounded bg-gray-100" />
        </div>
      ) : membersError ? (
        <div className="py-6 text-center" role="alert">
          <p className="text-sm text-red-600">{membersError}</p>
          <button
            type="button"
            onClick={() => void loadMembers()}
            className="mt-3 rounded-md border border-gray-300 px-3 py-1.5 text-sm text-gray-700 hover:bg-gray-50"
          >
            {t("retry")}
          </button>
        </div>
      ) : candidates.length === 0 ? (
        <p className="py-8 text-center text-sm text-gray-500">{t("noSelectableMembers")}</p>
      ) : (
        <div className="md:grid md:grid-cols-[14rem_minmax(0,1fr)] md:items-start md:gap-4 lg:grid-cols-[16rem_minmax(0,1fr)]">
          <div
            ref={listWrapperRef}
            className={mobileView === "detail" ? "hidden md:block" : undefined}
          >
            <MemberGoalsMemberList
              items={listItems}
              selectedId={activeMemberId}
              onSelect={(userId) => {
                setSelectedMemberId(userId);
                pendingFocusRef.current = "detail";
                setMobileView("detail");
              }}
            />
          </div>

          <section
            className={`min-w-0 ${mobileView === "list" ? "hidden md:block" : ""}`}
            aria-labelledby="team-member-goals-detail-heading"
            data-testid="member-goals-detail"
          >
            {/* スマホ幅だけ: 一覧へ戻る */}
            <button
              type="button"
              onClick={() => {
                pendingFocusRef.current = "list";
                setMobileView("list");
              }}
              className="mb-3 inline-flex items-center gap-1 text-sm text-gray-600 hover:text-gray-900 md:hidden"
            >
              <ArrowLeftIcon className="h-4 w-4" aria-hidden="true" />
              {t("list.backToList")}
            </button>
            <h3
              ref={detailHeadingRef}
              id="team-member-goals-detail-heading"
              // スマホ幅で詳細へ切り替えたときにフォーカスを受ける (Tab の順番には入れない)
              tabIndex={-1}
              className="mb-3 text-base font-semibold text-gray-900 wrap-break-word focus:outline-none"
            >
              {activeMemberName}
            </h3>
            {/* 大会目標の上に、そのメンバーのフォーカスポイント (泳ぎで意識していること) を出す */}
            <MemberFocusPoints teamId={teamId} memberId={activeMemberId} />
            <div className="mt-4">{renderBody()}</div>
          </section>
        </div>
      )}
    </div>
  );
}
