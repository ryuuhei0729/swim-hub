// =============================================================================
// timer-result のリンクを開いたときの行き先 (純関数)
// Sprint Contract timer-handoff §2 A2・A7 / §3 / 成功条件 13・20・22
//
//   - #51/#52 (下書きなし): 状態が ok なら「記録を追加する大会」を選ぶ。ok 以外は §3 の文言を出して開かない
//   - #53 (この requestId の下書きあり): 大会選択を挟まずに下書きから復元する。
//     ok なら受け渡しデータを対象行に反映する。ok 以外 (計測をやめて戻った = not_found・期限切れ・
//     使用済み・別アカウント) は復元だけ行い、§3 の文言を出す
//
// draft には loadCompetitionFormDraft({ userId, requestId: handoffId }) の結果 (有効なものだけ) を渡す。
// 文言のキーは packages/shared/messages の timerHandoff.status.* (§3 の要旨を ja.json で確かめる)。
// =============================================================================

import { describe, expect, it } from "vitest";
import ja from "@apps/shared/messages/ja.json";
import {
  TIMER_HANDOFF_DRAFT_NOT_FOUND_MESSAGE_KEY,
  TIMER_HANDOFF_STATUS_MESSAGE_KEYS,
  resolveTimerResultLanding,
  type TimerHandoffStatus,
} from "@/lib/timerHandoff/resolveTimerResultLanding";
import type { CompetitionFormDraft } from "@/lib/timerHandoff/competitionFormDraft";

const ID = "3f2b8c1e-5d4a-4e6f-9a7b-1c2d3e4f5a6b";
const DRAFT: CompetitionFormDraft = {
  requestId: ID,
  userId: "user-1",
  savedAt: "2026-12-06T10:00:00.000Z",
  form: { records: [{ draftId: "record-a" }] },
};
const NOT_OK: Array<Exclude<TimerHandoffStatus, "ok">> = ["not_found", "other_account", "expired", "consumed"];

function jaText(key: string): string {
  let cur: unknown = ja;
  for (const part of key.split(".")) {
    cur = (cur as Record<string, unknown> | undefined)?.[part];
  }
  if (typeof cur !== "string") throw new Error(`ja.json に ${key} がありません`);
  return cur;
}

describe("resolveTimerResultLanding — 下書きなし (#51 / #52)", () => {
  it("ok なら大会選択へ進む", () => {
    expect(resolveTimerResultLanding({ handoffId: ID, status: "ok", draft: null })).toEqual({
      kind: "select_competition",
      handoffId: ID,
    });
  });

  it.each(NOT_OK)("%s なら状態ごとの文言を出し、フォームを開かない", (status) => {
    expect(resolveTimerResultLanding({ handoffId: ID, status, draft: null })).toEqual({
      kind: "message",
      messageKey: TIMER_HANDOFF_STATUS_MESSAGE_KEYS[status],
    });
  });

  it("not_found は §3 の「計測結果が見つかりません」のまま (下書きの経路の文言にしない。v1.2)", () => {
    const landing = resolveTimerResultLanding({ handoffId: ID, status: "not_found", draft: null });
    expect(landing).toEqual({ kind: "message", messageKey: TIMER_HANDOFF_STATUS_MESSAGE_KEYS.not_found });
    expect(TIMER_HANDOFF_STATUS_MESSAGE_KEYS.not_found).not.toBe(TIMER_HANDOFF_DRAFT_NOT_FOUND_MESSAGE_KEY);
  });
});

describe("resolveTimerResultLanding — この requestId の下書きあり (#53)", () => {
  it("ok なら大会選択を挟まずに復元し、受け渡しデータを反映する", () => {
    expect(resolveTimerResultLanding({ handoffId: ID, status: "ok", draft: DRAFT })).toEqual({
      kind: "restore_draft",
      draft: DRAFT,
      applyHandoff: true,
      messageKey: null,
    });
  });

  // v1.2: not_found は、計測をやめて戻った場合と区別できないので、エラーではなく案内にする
  it("not_found なら復元だけ行い (反映しない)、「計測結果は送られていません。入力途中の内容を戻しました」を出す", () => {
    expect(resolveTimerResultLanding({ handoffId: ID, status: "not_found", draft: DRAFT })).toEqual({
      kind: "restore_draft",
      draft: DRAFT,
      applyHandoff: false,
      messageKey: TIMER_HANDOFF_DRAFT_NOT_FOUND_MESSAGE_KEY,
    });
    expect(TIMER_HANDOFF_DRAFT_NOT_FOUND_MESSAGE_KEY).toBe("timerHandoff.draft.restoredWithoutResult");
  });

  it.each(NOT_OK.filter((s) => s !== "not_found"))("%s なら復元だけ行い (反映しない)、状態ごとの文言を出す", (status) => {
    expect(resolveTimerResultLanding({ handoffId: ID, status, draft: DRAFT })).toEqual({
      kind: "restore_draft",
      draft: DRAFT,
      applyHandoff: false,
      messageKey: TIMER_HANDOFF_STATUS_MESSAGE_KEYS[status],
    });
  });
});

describe("§3 の文言 (ja.json)", () => {
  it.each([
    ["not_found", [/見つかりません/]],
    ["other_account", [/SwimHub Timer/, /別のアカウント/]],
    ["expired", [/期限/, /24/]],
    ["consumed", [/すでに/, /保存/]],
  ] as const)("%s の文言は §3 の要旨を含む", (status, patterns) => {
    const text = jaText(TIMER_HANDOFF_STATUS_MESSAGE_KEYS[status]);
    for (const p of patterns) expect(text).toMatch(p);
  });

  it("下書きの経路の not_found の文言は、送られていないことと入力を戻したことを伝える (v1.2)", () => {
    const text = jaText(TIMER_HANDOFF_DRAFT_NOT_FOUND_MESSAGE_KEY);
    expect(text).toMatch(/送られていません/);
    expect(text).toMatch(/戻しました/);
    expect(text).not.toBe(jaText(TIMER_HANDOFF_STATUS_MESSAGE_KEYS.not_found));
  });

  it("状態ごとに別の文言", () => {
    const texts = NOT_OK.map((s) => jaText(TIMER_HANDOFF_STATUS_MESSAGE_KEYS[s]));
    expect(new Set(texts).size).toBe(NOT_OK.length);
  });
});
