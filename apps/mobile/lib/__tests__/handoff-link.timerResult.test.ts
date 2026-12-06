// =============================================================================
// parseHandoffLink の timer-result に固有の部分 (Sprint Contract timer-handoff §1.2 / 成功条件 10)
//
// 共通の挙動 (未知の kind・auth/callback・scanner-result など) のテストは scanner 連携側が持つ。
// ここでは `swimhub://timer-result/{handoffId}` が UUID の完全一致のときだけ受け付けられることを見る。
// =============================================================================

import { describe, expect, it } from "vitest";
import { parseHandoffLink } from "@/lib/handoff-link";

const ID = "3f2b8c1e-5d4a-4e6f-9a7b-1c2d3e4f5a6b";

describe("parseHandoffLink — timer-result", () => {
  it("swimhub://timer-result/{uuid} を受け付ける", () => {
    expect(parseHandoffLink(`swimhub://timer-result/${ID}`)).toEqual({ kind: "timer-result", id: ID });
  });

  it("クエリは無視する", () => {
    expect(parseHandoffLink(`swimhub://timer-result/${ID}?foo=bar&requestId=x`)).toEqual({
      kind: "timer-result",
      id: ID,
    });
  });

  it("大文字の UUID は小文字にして返す (#53 の requestId との突き合わせが大小で外れないように)", () => {
    expect(parseHandoffLink(`swimhub://timer-result/${ID.toUpperCase()}`)).toEqual({
      kind: "timer-result",
      id: ID,
    });
  });

  it.each([
    ["id が無い", "swimhub://timer-result/"],
    ["id が無い (スラッシュも無い)", "swimhub://timer-result"],
    ["UUID でない", "swimhub://timer-result/not-a-uuid"],
    ["UUID の後ろに文字が続く", `swimhub://timer-result/${ID}x`],
    ["UUID の前に文字がある", `swimhub://timer-result/x${ID}`],
    ["UUID の後ろにパスが続く", `swimhub://timer-result/${ID}/extra`],
    ["ハイフンの無い 32 桁", `swimhub://timer-result/${ID.replaceAll("-", "")}`],
    ["1 桁足りない", `swimhub://timer-result/${ID.slice(0, -1)}`],
    ["timer アプリのスキーム", `swimhubtimer://timer-result/${ID}`],
    ["https の同じパス", `https://swim-hub.app/timer-result/${ID}`],
    ["パスの綴り違い", `swimhub://timer-results/${ID}`],
  ])("%s は null", (_label, url) => {
    expect(parseHandoffLink(url)).toBeNull();
  });
});
