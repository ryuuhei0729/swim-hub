/**
 * AttendanceRow (mobile) — 長い備考でもイベント名の列が消えない (TEAM-28)
 *
 * 回帰テストの NG: 出欠の備考が長い (約 84 字) と、右の列 (回答ボタン + 備考) が行の幅を取り切り、
 * イベント名が見えなくなった (iPad 縦・iPhone)。
 *
 * jsdom にはレイアウトが無いので、実際の幅は測れない。ここでは「イベント名の列が最小幅を持ち、
 * 右の列は縮められて幅の上限を持ち、備考とイベント名は 1 行で省略する」ことを、RN に渡した style・props で確かめる。
 * 見た目そのもの (崩れないこと) は実機・シミュレータで確かめる。
 */
import React from "react";
import { render, screen } from "@testing-library/react";
import { StyleSheet } from "react-native";
import { describe, expect, it, vi } from "vitest";
import type { TeamEvent } from "@swim-hub/shared/types";
import type { AttendanceListItem } from "@/utils/teamAttendance";
import { rnPropsOf } from "@/__tests__/helpers/segmentedSwitch";

// 共有モックの Text は numberOfLines を捨てるので、data-number-of-lines に出す Text に差し替える
vi.mock("react-native", async (importOriginal) => {
  const original = await importOriginal<Record<string, unknown>>();
  const OriginalText = original.Text as React.FC<Record<string, unknown>>;
  return {
    ...original,
    Text: ({ numberOfLines, ...props }: { numberOfLines?: number } & Record<string, unknown>) =>
      React.createElement(
        "span",
        { "data-number-of-lines": numberOfLines === undefined ? undefined : String(numberOfLines) },
        React.createElement(OriginalText, props),
      ),
  };
});

// 備考の上限の定数だけを使う (フック本体は Supabase・expo の依存を読み込むので描画に持ち込まない)
vi.mock("@/hooks/useTeamAttendance", () => ({ ATTENDANCE_NOTE_MAX_LENGTH: 500 }));

import { AttendanceRow } from "../AttendanceRow";

const LONG_NOTE =
  "仕事の都合で前半は欠席し、後半の 30 分だけ参加します。メインのメニューには間に合わないので、ダウンだけ一緒に泳ぎます。よろしくお願いします。";
const TITLE = "朝練 (メイン: 100m×10 サークル 1:30)";

const event = {
  id: "ev-1",
  date: "2099-06-01",
  type: "practice",
  title: TITLE,
  place: "文京区民プール",
  attendance_status: "open",
} as TeamEvent;

const item: AttendanceListItem = {
  event,
  myAttendance: {
    id: "att-1",
    user_id: "me",
    practice_id: "ev-1",
    competition_id: null,
    status: "other",
    note: LONG_NOTE,
    created_at: "",
    updated_at: "",
  } as AttendanceListItem["myAttendance"],
};

/** Text に渡した numberOfLines (差し替えた Text の外側の span の属性) */
function linesOf(textEl: Element): string | null {
  return textEl.closest("[data-number-of-lines]")?.getAttribute("data-number-of-lines") ?? null;
}

function flatStyle(el: Element): Record<string, unknown> {
  return (StyleSheet.flatten?.(rnPropsOf(el).style as never) ?? rnPropsOf(el).style) as Record<string, unknown>;
}

/** el から祖先をたどって、style が条件に合う最初の要素 */
function closestWithStyle(el: Element, pred: (s: Record<string, unknown>) => boolean): Element | null {
  let cur: Element | null = el;
  while (cur) {
    try {
      const style = flatStyle(cur);
      if (style && pred(style)) return cur;
    } catch {
      // React の props が無い要素 (テキストノードの親など) は飛ばす
    }
    cur = cur.parentElement;
  }
  return null;
}

describe("AttendanceRow — 長い備考でもイベント名の列が消えない (TEAM-28)", () => {
  function renderRow() {
    render(<AttendanceRow item={item} mode="member" onPress={vi.fn()} onAnswer={vi.fn()} onNoteSave={vi.fn()} />);
  }

  it("イベント名と長い備考がどちらも描画される", () => {
    renderRow();
    expect(screen.getByText(TITLE)).toBeTruthy();
    expect(screen.getByText(LONG_NOTE)).toBeTruthy();
  });

  it("備考は 1 行で省略する (numberOfLines=1)", () => {
    renderRow();
    expect(linesOf(screen.getByText(LONG_NOTE))).toBe("1");
  });

  it("イベント名も 1 行で省略し、イベント名の列は 0 より大きい最小幅を持つ (押し潰されて消えない)", () => {
    renderRow();
    const titleEl = screen.getByText(TITLE);
    expect(linesOf(titleEl)).toBe("1");
    const body = closestWithStyle(titleEl, (s) => s.flex === 1);
    expect(body, "イベント名の列 (flex: 1) が見つからない").not.toBeNull();
    const minWidth = flatStyle(body!).minWidth;
    expect(typeof minWidth).toBe("number");
    expect(minWidth as number).toBeGreaterThan(0);
  });

  it("右の列 (回答 + 備考) は縮められ (flexShrink 1)、幅の上限 (maxWidth) を持つ", () => {
    renderRow();
    const noteEl = screen.getByText(LONG_NOTE);
    const aside = closestWithStyle(noteEl, (s) => s.alignItems === "flex-end");
    expect(aside, "右の列 (alignItems: flex-end) が見つからない").not.toBeNull();
    const style = flatStyle(aside!);
    expect(style.flexShrink).toBe(1);
    expect(style.maxWidth).toBeDefined();
    // 上限は行の幅の一部 (100% 未満) でなければ、イベント名の列に幅が残らない
    if (typeof style.maxWidth === "string") {
      expect(style.maxWidth).toMatch(/%$/);
      expect(parseFloat(style.maxWidth)).toBeLessThan(100);
    }
  });
});
