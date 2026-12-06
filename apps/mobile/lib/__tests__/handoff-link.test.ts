/**
 * lib/handoff-link.ts — 本体を開くディープリンクの判定
 *
 * 【共通の受信基盤】timer 連携 (docs/specs/timer-handoff.md) と scanner 連携 (docs/specs/scanner-handoff.md §1.7)
 * の両方が使う。このファイルは両ブランチで同じ内容にする (片方だけの内容を足さない)。
 *
 *   type HandoffLinkKind = "timer-result" | "scanner-result"
 *   type HandoffLink = { kind: HandoffLinkKind; id: string }
 *   parseHandoffLink(url): HandoffLink | null
 *     swimhub://{kind}/{uuid} の完全一致だけを受ける。クエリ・フラグメントは無視、UUID は小文字にする。
 *     swimhub://auth/callback?... や未知の kind は null
 */

import { describe, expect, it } from "vitest";
import { parseHandoffLink } from "../handoff-link";

const UUID = "8f5b8c2e-1a2b-4c3d-9e8f-0123456789ab";
const KINDS = ["timer-result", "scanner-result"] as const;

describe.each(KINDS)("parseHandoffLink — %s", (kind) => {
  it("swimhub://{kind}/{uuid} を kind 付きで返す", () => {
    expect(parseHandoffLink(`swimhub://${kind}/${UUID}`)).toEqual({ kind, id: UUID });
  });

  it("UUID は小文字にする", () => {
    expect(parseHandoffLink(`swimhub://${kind}/${UUID.toUpperCase()}`)).toEqual({ kind, id: UUID });
  });

  it.each(["?utm_source=app", "#top", "?a=1#b"])("クエリ・フラグメント (%s) 付きも通る (無視する)", (suffix) => {
    expect(parseHandoffLink(`swimhub://${kind}/${UUID}${suffix}`)).toEqual({ kind, id: UUID });
  });

  it.each([
    ["kind だけ", `swimhub://${kind}`],
    ["kind だけ (末尾スラッシュ)", `swimhub://${kind}/`],
    ["UUID でない", `swimhub://${kind}/not-a-uuid`],
    ["UUID の桁が足りない", `swimhub://${kind}/8f5b8c2e-1a2b-4c3d-9e8f-0123456789a`],
    ["パスが深い", `swimhub://${kind}/${UUID}/extra`],
    ["パスの前に余計な段", `swimhub://x/${kind}/${UUID}`],
    ["別のスキーム (https)", `https://swim-hub.app/${kind}/${UUID}`],
    ["別のスキーム (似た名前)", `swimhubx://${kind}/${UUID}`],
    ["開発用のスキーム (exp)", `exp://127.0.0.1:8081/--/${kind}/${UUID}`],
  ])("%s は null", (_label, url) => {
    expect(parseHandoffLink(url)).toBeNull();
  });
});

describe("parseHandoffLink — 対象外の URL", () => {
  it.each([
    ["auth/callback (PKCE)", "swimhub://auth/callback?code=abc"],
    ["auth/callback (token_hash)", "swimhub://auth/callback?token_hash=x&type=signup"],
    ["未知の kind", `swimhub://unknown-result/${UUID}`],
    ["空文字", ""],
    ["スキームだけ", "swimhub://"],
  ])("%s は null", (_label, url) => {
    expect(parseHandoffLink(url)).toBeNull();
  });

  it("不正な文字列でも例外を投げない", () => {
    expect(() => parseHandoffLink("%%%://\u0000")).not.toThrow();
    expect(parseHandoffLink("%%%://\u0000")).toBeNull();
  });
});
