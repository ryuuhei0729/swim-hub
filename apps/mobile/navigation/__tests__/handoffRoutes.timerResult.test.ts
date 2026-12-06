// =============================================================================
// HANDOFF_ROUTES["timer-result"] の行き先 (Sprint Contract timer-handoff §2 A1・A2)
//
// timer-result のリンクは、A2 の「記録を追加する大会」を選ぶ画面 (TimerResultCompetitionSelect) を開く。
// 状態 RPC の確認・#53 の下書きの有無の判定はその画面が行う (resolveTimerResultLanding)。
// =============================================================================

import { describe, expect, it } from "vitest";
import { HANDOFF_ROUTES } from "@/navigation/handoffRoutes";

const ID = "3f2b8c1e-5d4a-4e6f-9a7b-1c2d3e4f5a6b";

describe("HANDOFF_ROUTES — timer-result", () => {
  it("TimerResultCompetitionSelect を handoffId 付きで開く", () => {
    const route = HANDOFF_ROUTES["timer-result"];
    expect(route).toBeTypeOf("function");
    expect(route!(ID)).toEqual({ name: "TimerResultCompetitionSelect", params: { handoffId: ID } });
  });
});
