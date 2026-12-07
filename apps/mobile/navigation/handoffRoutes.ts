import type { HandoffLinkKind } from "@/lib/handoff-link";

/** リンクの種類ごとの行き先。各機能が自分の kind の 1 行だけ足す */
export const HANDOFF_ROUTES: Partial<
  Record<HandoffLinkKind, (id: string) => { name: string; params: object }>
> = {
  "timer-result": (id) => ({ name: "TimerResultCompetitionSelect", params: { handoffId: id } }),
  "scanner-result": (id) => ({ name: "ScannerHandoff", params: { handoffId: id } }),
};
