/**
 * ランキング表のメンバー名列 — `truncate` + `max-w-40 sm:max-w-64` + `title`
 *
 * 対象:
 *   apps/web/components/team/rankings/RankingTable.tsx      (個人種目)
 *   apps/web/components/team/rankings/RelayRankingTable.tsx (リレーのレグ内訳)
 *
 * 背景:
 *   `truncate` (nowrap) だけでは `<td>` の中で省略記号が出ず、長い氏名が表を横に伸ばして
 *   「大会 / 日付」を親の `overflow-x-auto` の外へ押し出す。そこで max-w で上限を与える。
 *   以前は左右2カラムの右側 (`xl` 以上) だけ 160px にしていたが、結果を全幅に出す形に
 *   変えたため、スマホ幅 160px / `sm` 以上 256px の上限にした (スマホ幅は大会・日付を
 *   名前の下に移したので、順位・名前・タイムの3列が 375px に収まる幅)。
 *
 * 検証観点:
 *   [V-NC-01] `title` に**表示文字列と同一の全文**が入る (CSS で見た目が切れても
 *             DOM 側には全文が残っている)
 *   [V-NC-02] 上限はスマホ幅 `max-w-40` と `sm:max-w-64` の2つだけ
 *   [V-NC-03] 個人種目版とリレー版が**同一の値**を使う (片方だけ変えると
 *             種目の切り替えで氏名の切れ方が変わる)
 *
 * 🚨 **実際に切り詰められるかはこのファイルでは検証していない。**
 *    jsdom は CSS を読まずレイアウトも計算しないので `clientWidth` / `scrollWidth` は
 *    常に 0 で、truncate の判定は**原理的に不可能**。
 */

import { readFileSync } from "node:fs";
import path from "node:path";
import React from "react";
import { describe, it, expect, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import { NextIntlClientProvider, type AbstractIntlMessages } from "next-intl";
import messages from "@apps/shared/messages/ja.json";
import type { TeamRankingRow } from "@apps/shared/types";
import RankingTable from "@/components/team/rankings/RankingTable";

vi.mock("@/lib/image-url", () => ({
  getSignedImageUrl: vi.fn().mockResolvedValue(null),
}));

const SRC_DIR = path.resolve(__dirname, "../../../components/team/rankings");
const readSource = (file: string) => readFileSync(path.join(SRC_DIR, file), "utf8");

/** 44字。切り詰めが起きる長さの実測値 (Chromium で 615px を要求した文字列) */
const LONG_NAME = "あいうえおかきくけこさしすせそたちつてとなにぬねのはひふへほまみむめもやゆよらりるれろわ";
/** 19字。1280px でも切り詰めが起きなかった長さ */
const NORMAL_NAME = "QA Sticky Member 16";

const row = (recordId: string, displayName: string): TeamRankingRow => ({
  recordId,
  userId: `user-${recordId}`,
  displayName,
  time: 62.34,
  styleId: 1,
  style: "Fr",
  distance: 100,
  poolType: 1,
  gender: 0,
  competitionId: "comp-1",
  competitionTitle: "QA 記録会",
  competitionDate: "2026-06-01",
  recordCreatedAt: "2026-06-01T00:00:00Z",
  rank: Number(recordId),
});

const renderTable = (rows: readonly TeamRankingRow[]) =>
  render(
    <NextIntlClientProvider
      locale="ja"
      // ja.json の `keywords` が string[] なので AbstractIntlMessages に直接は入らない
      // (既存の TeamRankings.test.tsx と同じ回避法)
      messages={messages as unknown as AbstractIntlMessages}
      timeZone="Asia/Tokyo"
    >
      <RankingTable rows={rows} />
    </NextIntlClientProvider>,
  );

/** メンバー名の span を DOM から取る。`title` 属性の有無ではなく行から辿る */
const nameSpan = (container: HTMLElement, recordId: string): HTMLElement => {
  const tr = container.querySelector(`[data-testid="team-rankings-row-${recordId}"]`);
  expect(tr, `行 ${recordId} が描画されていない`).not.toBeNull();
  const span = tr!.querySelectorAll("td")[1]?.querySelector("span");
  expect(span, `行 ${recordId} のメンバー名 span が見つからない`).not.toBeNull();
  return span as HTMLElement;
};

describe("ランキング表のメンバー名列", () => {
  describe("[V-NC-01] title に全文が残る", () => {
    it("長い氏名でも title と表示文字列が完全一致する", () => {
      const { container } = renderTable([row("1", LONG_NAME), row("2", NORMAL_NAME)]);

      const longSpan = nameSpan(container, "1");
      expect(longSpan.textContent).toBe(LONG_NAME);
      expect(longSpan.getAttribute("title")).toBe(LONG_NAME);

      const normalSpan = nameSpan(container, "2");
      expect(normalSpan.textContent).toBe(NORMAL_NAME);
      expect(normalSpan.getAttribute("title")).toBe(NORMAL_NAME);
    });

    it("氏名が短くても title を省略しない (長さで分岐していない)", () => {
      const { container } = renderTable([row("1", "山田")]);
      expect(nameSpan(container, "1").getAttribute("title")).toBe("山田");
    });

    it("氏名が空文字でも例外を投げずに描画する (退会等の欠損データ)", () => {
      const { container } = renderTable([row("1", "")]);
      const span = nameSpan(container, "1");
      expect(span.textContent).toBe("");
      expect(span.getAttribute("title")).toBe("");
      // 順位とタイムは欠損に引きずられず出る
      expect(screen.getByText("1:02.34")).toBeInTheDocument();
    });
  });

  describe("[V-NC-02] 上限はスマホ幅 max-w-40 / sm 以上 max-w-64", () => {
    const EXPECTED = ["max-w-40", "sm:max-w-64"];

    it("描画されたクラスに truncate と max-w-40 / sm:max-w-64 がある", () => {
      const { container } = renderTable([row("1", LONG_NAME)]);
      const cls = nameSpan(container, "1").className.split(/\s+/);
      expect(cls).toContain("truncate");
      expect(cls.filter((c) => /(^|:)max-w-/.test(c)).sort()).toEqual(EXPECTED);
    });

    it("トークン抽出の述語そのものが機能する (自作パーサの負のコントロール)", () => {
      // このファイルの max-w 判定はハンドロールなので、判定式が本当に
      // max-w のトークンだけを拾えるかを固定値で先に確かめる
      const pick = (tokens: readonly string[]) => tokens.filter((t) => /(^|:)max-w-/.test(t));
      expect(pick(["block", "truncate", "max-w-40"])).toEqual(["max-w-40"]);
      expect(pick(["block", "sm:max-w-64"])).toEqual(["sm:max-w-64"]);
      expect(pick(["block", "truncate"])).toEqual([]);
      // 紛らわしい別クラスを拾わない
      expect(pick(["max-h-40", "min-w-0", "w-40"])).toEqual([]);
    });
  });

  describe("[V-NC-03] 個人種目とリレーで値が一致する", () => {
    it("リレーのレグ内訳の氏名も同じ上限を使い、title に全文を渡している (ソース)", () => {
      const src = readSource("RelayRankingTable.tsx");
      // 同じ式が children と title の両方に渡っていること
      expect(src).toMatch(
        /className="block truncate max-w-40 sm:max-w-64"\s*\n?\s*title=\{swimmerLabel\}/,
      );
      expect(src).toMatch(/title=\{swimmerLabel\}\s*>\s*\n?\s*\{swimmerLabel\}/);
    });
  });
});
