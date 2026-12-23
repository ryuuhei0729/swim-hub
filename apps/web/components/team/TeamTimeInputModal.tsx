"use client";

import React, { useState, useEffect, useCallback, useRef } from "react";
import { useTranslations } from "next-intl";
import Button from "@/components/ui/Button";
import { XMarkIcon } from "@heroicons/react/24/outline";
import { formatTimeAverage } from "@apps/shared/utils/time";
import type { QuickTimeContext } from "@apps/shared/utils/quickTimeParser";
import {
  changeQuickTimeCell,
  confirmQuickTimeCell,
  focusQuickTimeCell,
  isQuickTimeCellFilled,
  savedTimeCell,
  stripQuickTimeCell,
  type QuickTimeCell,
} from "@apps/shared/utils/quickTimeCell";

interface TeamMember {
  id: string;
  user_id: string;
  users: {
    name: string;
  };
}

export interface TeamTimeEntry {
  memberId: string;
  times: {
    setNumber: number;
    repNumber: number;
    time: number;
    displayValue: string; // 表示用の値（個人作成と同じ）
  }[]; // セット×本数分のタイム配列（個人作成と同じ構造）
}

interface TeamTimeInputModalProps {
  isOpen: boolean;
  onClose: () => void;
  onSubmit: (times: TeamTimeEntry[]) => void;
  setCount: number;
  repCount: number;
  teamMembers: TeamMember[];
  menuNumber?: number;
  initialTimes?: TeamTimeEntry[]; // 編集モード用の初期タイムデータ
  /**
   * メンバー1人あたりに入れられるタイムの件数 (Free の入力者は PRACTICE_TIMES_PER_LOG、Premium は無制限)。
   * 上限は入力者 (管理者) のプランで決まる (DB の enforce_free_practice_times_limit と同じ)。
   * 上限に達したメンバーの空のマスに入れようとした時点でエラーを出し、入力を受け付けない
   * (保存してから DB に止められるより前に知らせる)。既に入っているマスの書き換えは止めない
   */
  maxTimesPerMember?: number;
}

/** 入力中のマス。2本目以降のマスク入力の途中経過 (先に入れた十の位など) を持つ */
type TeamTimeCell = TeamTimeEntry["times"][number] & QuickTimeCell;
interface TeamTimeRow {
  memberId: string;
  times: TeamTimeCell[];
}

/** 入力済み (タイムがある、または何か打ってある) のマスの数。excludeIndex のマスは数えない */
function countFilledTimes(times: TeamTimeCell[], excludeIndex: number): number {
  return times.filter((entry, index) => index !== excludeIndex && isQuickTimeCellFilled(entry)).length;
}

export default function TeamTimeInputModal({
  isOpen,
  onClose,
  onSubmit,
  setCount,
  repCount,
  teamMembers,
  menuNumber,
  initialTimes,
  maxTimesPerMember = Infinity,
}: TeamTimeInputModalProps) {
  const t = useTranslations("teams.timeInputModal");
  const tTeams = useTranslations("teams");
  const tPractice = useTranslations("practice");
  const tCommon = useTranslations("common");
  const tPremium = useTranslations("forms.premium");
  const [teamTimes, setTeamTimes] = useState<TeamTimeRow[]>([]);
  // 上限に達したメンバーの空のマスに入れようとしたときのエラー
  const [limitError, setLimitError] = useState<string | null>(null);
  // メンバーごとのクイック入力コンテキスト
  const [memberContexts, setMemberContexts] = useState<Record<string, QuickTimeContext>>({});
  // 入力の直前に先頭から選択していたか (全選択して貼り付け・打鍵)。onChange の時点では選択範囲が
  // 消えているので、keydown / paste で覚えておく
  const replaceFromStartRef = useRef<{ input: HTMLInputElement; replaced: boolean } | null>(null);

  // チームメンバーとタイム入力の初期化。
  // マスは「セット数×本数」の固定長で、既存のタイムは (セット, 本) の位置に当てはめる。
  // 保存では入力のあるマスだけを送るので、既存のタイムは歯抜けで届く (並び順では位置が決まらない)。
  // 同じメンバーに同じメニューのログが2件ある (同じ練習で同じメニューを2回やった) と、
  // 読み込み時に1つのメニューにまとめられて同じ位置のタイムが重なる。重なった分は捨てずに
  // 空いているマスへ順に寄せる (捨てると、モーダルを開いて保存しただけでタイムが消える)
  useEffect(() => {
    if (isOpen && teamMembers.length > 0) {
      const initialTeamTimes: TeamTimeRow[] = teamMembers.map((member) => {
        const existing = (
          initialTimes?.find((entry) => entry.memberId === member.id)?.times ?? []
        ).filter((te) => te.time > 0);
        const times: TeamTimeCell[] = [];
        for (let set = 1; set <= setCount; set++) {
          for (let rep = 1; rep <= repCount; rep++) {
            times.push({ setNumber: set, repNumber: rep, time: 0, displayValue: "" });
          }
        }
        const overflow: TeamTimeEntry["times"] = [];
        for (const te of existing) {
          const index = times.findIndex(
            (cell) => cell.setNumber === te.setNumber && cell.repNumber === te.repNumber,
          );
          const target = index >= 0 ? times[index] : undefined;
          if (target && target.time <= 0) {
            times[index] = { ...te, ...savedTimeCell(te.time, te.displayValue) };
          } else {
            overflow.push(te);
          }
        }
        for (const te of overflow) {
          const index = times.findIndex((cell) => cell.time <= 0);
          const target = index >= 0 ? times[index] : undefined;
          if (!target) break;
          times[index] = { ...target, ...savedTimeCell(te.time, te.displayValue) };
        }
        return {
          memberId: member.id,
          times,
        };
      });
      setTeamTimes(initialTeamTimes);
    }
  }, [isOpen, teamMembers, setCount, repCount, initialTimes]);

  // 上限に達したメンバーの空のマスか (新しくタイムを入れられない)
  const isBlockedByLimit = useCallback(
    (memberId: string, timeIndex: number): boolean => {
      if (!Number.isFinite(maxTimesPerMember)) return false;
      const times = teamTimes.find((e) => e.memberId === memberId)?.times;
      const cell = times?.[timeIndex];
      if (!times || !cell || isQuickTimeCellFilled(cell)) return false;
      return countFilledTimes(times, timeIndex) >= maxTimesPerMember;
    },
    [maxTimesPerMember, teamTimes],
  );

  const showLimitError = useCallback(
    (memberId: string) => {
      const name = teamMembers.find((m) => m.id === memberId)?.users?.name ?? "";
      const message = tPremium("practiceTimeLimit", { limit: maxTimesPerMember });
      setLimitError(name ? `${name}: ${message}` : message);
    },
    [teamMembers, tPremium, maxTimesPerMember],
  );

  const updateCell = useCallback(
    (
      memberId: string,
      timeIndex: number,
      update: (cell: TeamTimeCell, times: TeamTimeCell[]) => TeamTimeCell,
    ) => {
      setTeamTimes((prev) =>
        prev.map((row) =>
          row.memberId === memberId
            ? {
                ...row,
                times: row.times.map((cell, i) => (i === timeIndex ? update(cell, row.times) : cell)),
              }
            : row,
        ),
      );
    },
    [],
  );

  // 2本目以降: 同じメンバーの直前の本の十の位 (1分以上なら「分.十の位」) を先に入れておく。
  // 上限で入れられないマスには入れない (打ち始めた時点でエラーを出す)。
  // Enter で移ったときは直前の本の確定がまだ state に無いので、関数形式の更新で最新の値を見る
  const handleFocus = (memberId: string, timeIndex: number) => {
    if (timeIndex === 0 || isBlockedByLimit(memberId, timeIndex)) return;
    updateCell(memberId, timeIndex, (cell, times) =>
      focusQuickTimeCell(cell, times[timeIndex - 1]?.time ?? 0),
    );
  };

  // 入力の解釈は shared の quickTimeCell が持つ (個人の TimeInputModal・mobile と同じ)
  const handleChange = (memberId: string, timeIndex: number, cell: TeamTimeCell, input: HTMLInputElement) => {
    const remembered = replaceFromStartRef.current;
    replaceFromStartRef.current = null;
    if (input.value.trim() && isBlockedByLimit(memberId, timeIndex)) {
      showLimitError(memberId);
      return;
    }
    const next = changeQuickTimeCell(cell, input.value, {
      replacedFromStart: remembered?.input === input && remembered.replaced,
    });
    updateCell(memberId, timeIndex, () => next);
  };

  // 確定 (Enter または フォーカスアウト)
  const handleConfirm = (memberId: string, timeIndex: number, cell: TeamTimeCell) => {
    const confirmed = confirmQuickTimeCell(cell, memberContexts[memberId]);
    const { context } = confirmed;
    if (context) setMemberContexts((prev) => ({ ...prev, [memberId]: context }));
    updateCell(memberId, timeIndex, () => confirmed.cell);
  };

  const rememberSelection = (input: HTMLInputElement) => {
    const { selectionStart, selectionEnd } = input;
    replaceFromStartRef.current = {
      input,
      replaced: selectionStart === 0 && selectionEnd !== null && selectionEnd > 0,
    };
  };

  // Enterキーで確定＋次のフィールドへ移動
  const handleKeyDown = (
    e: React.KeyboardEvent<HTMLInputElement>,
    currentIndex: number,
    memberId: string,
    timeIndex: number,
    cell: TeamTimeCell,
  ) => {
    rememberSelection(e.currentTarget);
    if (e.key !== "Enter") return;
    e.preventDefault();
    handleConfirm(memberId, timeIndex, cell);
    const inputs = document.querySelectorAll<HTMLInputElement>("[data-team-time-input]");
    inputs[currentIndex + 1]?.focus();
  };

  // モーダルが開いた時にコンテキストをリセット
  useEffect(() => {
    if (isOpen) {
      setMemberContexts({});
      setLimitError(null);
    }
  }, [isOpen]);

  const getMemberTimes = (memberId: string) => {
    const memberEntry = teamTimes.find((entry) => entry.memberId === memberId);
    return memberEntry?.times || [];
  };

  const getMemberAverage = (memberId: string) => {
    const times = getMemberTimes(memberId);
    const validTimes = times.filter((timeEntry) => timeEntry.time > 0);
    if (validTimes.length === 0) return 0;
    return validTimes.reduce((sum, timeEntry) => sum + timeEntry.time, 0) / validTimes.length;
  };

  const handleSubmit = () => {
    // 入力の途中経過は渡さない
    onSubmit(
      teamTimes.map((row) => ({ memberId: row.memberId, times: row.times.map(stripQuickTimeCell) })),
    );
    onClose();
  };

  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 z-70 overflow-y-auto" data-testid="team-time-input-modal">
      <div className="flex items-center justify-center min-h-screen pt-4 px-4 pb-20 text-center sm:block sm:p-0">
        <div className="fixed inset-0 bg-black/40 transition-opacity" onClick={onClose}></div>

        <div
          className="relative inline-block align-bottom bg-white rounded-lg text-left overflow-hidden shadow-2xl border-2 border-gray-300 transform transition-all sm:my-8 sm:align-middle sm:max-w-6xl sm:w-full"
          data-testid="team-time-input-dialog"
        >
          {/* ヘッダー */}
          <div className="bg-white px-6 py-4 border-b border-gray-200">
            <div className="flex items-center justify-between">
              <h3 className="text-lg leading-6 font-medium text-gray-900">
                {menuNumber ? t("titleWithMenu", { menu: menuNumber }) : t("titleDefault")}
              </h3>
              <button
                type="button"
                className="text-gray-400 hover:text-gray-500"
                onClick={onClose}
                data-testid="team-time-input-close-button"
              >
                <XMarkIcon className="h-6 w-6" />
              </button>
            </div>
            <p className="text-sm text-gray-600 mt-1">
              {t("description", { sets: setCount, reps: repCount, total: setCount * repCount })}
            </p>
          </div>

          {limitError && (
            <div
              role="alert"
              className="mx-6 mt-4 rounded-md border border-red-200 bg-red-50 px-4 py-2 text-sm text-red-700"
              data-testid="team-time-input-limit-error"
            >
              {limitError}
            </div>
          )}

          {/* タイム入力テーブル */}
          <div
            className="bg-white px-6 py-4 max-h-96 overflow-y-auto"
            data-testid="team-time-input-table"
          >
            <div className="overflow-x-auto">
              <table className="min-w-full bg-white border border-gray-200 rounded-lg">
                <thead className="bg-gray-50">
                  <tr>
                    <th className="px-4 py-3 text-left text-xs font-medium text-gray-500 uppercase tracking-wider">
                      {tTeams("membersTimeTable.col.name")}
                    </th>
                    {Array.from({ length: setCount * repCount }, (_, i) => (
                      <th
                        key={i}
                        className="px-3 py-3 text-center text-xs font-medium text-gray-500 uppercase tracking-wider"
                      >
                        {tPractice("modal.repLabel", { n: i + 1 })}
                      </th>
                    ))}
                    <th className="px-3 py-3 text-center text-xs font-medium text-gray-500 uppercase tracking-wider">
                      {tTeams("timeInputModal.average")}
                    </th>
                  </tr>
                </thead>
                <tbody className="bg-white divide-y divide-gray-200">
                  {teamMembers.map((member, memberIndex) => {
                    const memberTimes = getMemberTimes(member.id);
                    const average = getMemberAverage(member.id);

                    return (
                      <tr
                        key={member.id}
                        className={memberIndex % 2 === 0 ? "bg-white" : "bg-gray-50"}
                      >
                        <td className="px-4 py-3 text-sm font-medium text-gray-900">
                          {member.users?.name || "Unknown User"}
                        </td>
                        {Array.from({ length: setCount * repCount }, (_, timeIndex) => {
                          const globalIndex = memberIndex * (setCount * repCount) + timeIndex;
                          const cell = memberTimes[timeIndex];
                          return (
                            <td key={timeIndex} className="px-3 py-3 text-center">
                              <input
                                type="text"
                                inputMode="decimal"
                                placeholder="2.00.00"
                                value={cell?.displayValue ?? ""}
                                onFocus={() => handleFocus(member.id, timeIndex)}
                                onChange={(e) =>
                                  cell && handleChange(member.id, timeIndex, cell, e.currentTarget)
                                }
                                onBlur={() => cell && handleConfirm(member.id, timeIndex, cell)}
                                onKeyDown={(e) =>
                                  cell && handleKeyDown(e, globalIndex, member.id, timeIndex, cell)
                                }
                                onPaste={(e) => rememberSelection(e.currentTarget)}
                                className="w-20 px-2 py-1 text-sm border border-gray-300 rounded focus:outline-none focus:ring-2 focus:ring-blue-500 focus:border-blue-500"
                                data-testid={`team-time-input-${memberIndex + 1}-${timeIndex + 1}`}
                                data-team-time-input
                              />
                            </td>
                          );
                        })}
                        <td className="px-3 py-3 text-center text-sm font-medium text-blue-600">
                          {average > 0 ? formatTimeAverage(average) : "-"}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>

          {/* フッター */}
          <div className="bg-gray-50 px-6 py-3 sm:flex sm:flex-row-reverse">
            <Button
              onClick={handleSubmit}
              className="w-full sm:w-auto sm:ml-3"
              data-testid="team-time-input-save-button"
            >
              {tCommon("save")}
            </Button>
            <Button
              type="button"
              variant="outline"
              onClick={onClose}
              className="mt-3 w-full sm:mt-0 sm:w-auto"
              data-testid="team-time-input-cancel-button"
            >
              {tCommon("cancel")}
            </Button>
          </div>
        </div>
      </div>
    </div>
  );
}
