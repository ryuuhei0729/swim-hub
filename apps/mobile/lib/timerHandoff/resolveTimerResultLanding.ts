import type { CompetitionFormDraft } from "./competitionFormDraft";

/** get_timer_handoff_status の返り値 */
export type TimerHandoffStatus = "ok" | "not_found" | "other_account" | "expired" | "consumed";

/** ok 以外の状態ごとの文言のキー */
export const TIMER_HANDOFF_STATUS_MESSAGE_KEYS = {
  not_found: "timerHandoff.status.not_found",
  other_account: "timerHandoff.status.other_account",
  expired: "timerHandoff.status.expired",
  consumed: "timerHandoff.status.consumed",
} as const satisfies Record<Exclude<TimerHandoffStatus, "ok">, string>;

/** 下書きを復元する経路で not_found のとき (計測をやめて戻った) は、エラーではなく案内にする */
export const TIMER_HANDOFF_DRAFT_NOT_FOUND_MESSAGE_KEY = "timerHandoff.draft.restoredWithoutResult";

export type TimerResultLanding =
  | { kind: "select_competition"; handoffId: string }
  | { kind: "message"; messageKey: string }
  | {
      kind: "restore_draft";
      draft: CompetitionFormDraft;
      /** 受け渡しデータを対象行に反映するか (状態が ok のときだけ) */
      applyHandoff: boolean;
      messageKey: string | null;
    };

/**
 * swimhub://timer-result/{id} を開いたときの行き先。
 * draft はこの requestId の有効な下書き (#53)。あれば大会選択を挟まずに復元する。
 */
export function resolveTimerResultLanding(params: {
  handoffId: string;
  status: TimerHandoffStatus;
  draft: CompetitionFormDraft | null;
}): TimerResultLanding {
  const { handoffId, status, draft } = params;
  const messageKey = status === "ok" ? null : TIMER_HANDOFF_STATUS_MESSAGE_KEYS[status];
  if (draft) {
    return {
      kind: "restore_draft",
      draft,
      applyHandoff: status === "ok",
      messageKey: status === "not_found" ? TIMER_HANDOFF_DRAFT_NOT_FOUND_MESSAGE_KEY : messageKey,
    };
  }
  if (messageKey) return { kind: "message", messageKey };
  return { kind: "select_competition", handoffId };
}
