/**
 * AI OCR解析結果 → PracticeMenu[] 変換ロジック (web の OcrScanModal 用)
 *
 * 解析結果の型・種目ごとのまとめ方・直したタイムの反映は mobile と共有の
 * packages/shared/utils/timesheetScan.ts (buildScanMenuDrafts) を使い、ここでは web の
 * 代理入力フォームの形 (PracticeMenu / TeamTimeEntry) に詰め替えるだけにする。
 */

import type { TeamTimeEntry } from "@/components/team/TeamTimeInputModal";
import { formatTimeShort } from "@apps/shared/utils/time";
import { buildScanMenuDrafts, type TimesheetScanResult } from "@apps/shared/utils/timesheetScan";

/** Edge Function scan-timesheet の解析結果 (shared の TimesheetScanResult と同じ) */
export type GeminiScanResult = TimesheetScanResult;

interface TeamMember {
  id: string;
  user_id: string;
  users: {
    id: string;
    name: string;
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
  tags: [];
  times: TeamTimeEntry[];
  targetUserIds: string[];
}

/**
 * AI解析結果をPracticeMenuの配列に変換する
 *
 * @param scanResult - Gemini APIからの解析結果
 * @param memberAssignments - swimmer.no → user_id のマッピング
 * @param members - チームメンバー一覧 (member.id のルックアップに使用)
 * @param editedTimes - "swimmerNo-timeIndex" → 修正後のタイム値
 */
export function transformScanResultToMenus(
  scanResult: GeminiScanResult,
  memberAssignments: Record<number, string>,
  members: TeamMember[],
  editedTimes: Record<string, number | null>,
): PracticeMenu[] {
  return buildScanMenuDrafts(scanResult, memberAssignments, editedTimes).map((draft, index) => {
    const times: TeamTimeEntry[] = [];
    for (const { userId, times: memberTimes } of draft.members) {
      // member.id をルックアップ (TeamTimeEntry.memberId に必要)
      const member = members.find((m) => m.user_id === userId);
      if (!member) continue;
      times.push({
        memberId: member.id,
        times: memberTimes.map((t) => ({ ...t, displayValue: formatTimeShort(t.time) })),
      });
    }

    return {
      id: `ocr-${Date.now()}-${index}`,
      style: draft.style,
      swimCategory: "Swim" as const,
      distance: draft.distance,
      reps: draft.reps,
      sets: draft.sets,
      circleMin: draft.circle ? Math.floor(draft.circle / 60) : ("" as const),
      circleSec: draft.circle ? draft.circle % 60 : ("" as const),
      note: draft.note,
      tags: [] as [],
      times,
      targetUserIds: draft.members.map((m) => m.userId),
    };
  });
}
