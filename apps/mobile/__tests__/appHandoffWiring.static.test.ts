/**
 * App.tsx — ディープリンク受信の配線 (docs/specs/scanner-handoff.md §1.7、成功条件 13)
 *
 * useHandoffLinkReceiver は「未ログインでも生きる位置」= AppNavigator の本体で、条件分岐 (早期 return) より前に
 * 呼ぶ。SupabaseErrorScreen (Supabase が初期化できなかったときだけ出る画面) の中に置くと、通常の起動では
 * 一度も呼ばれず、swimhub://scanner-result/... も timer-result も受け取れない (2026-12-07 Phase B で検出)。
 * NavigationContainer には ref={navigationRef} を付け、その中に <HandoffLinkDispatcher /> を置く。
 *
 * AppNavigator は export されておらず、描画には AuthProvider・NetInfo・全スタックのモックが要るので、
 * ここではソースを読んで配線だけを確かめる (判定の関数自体も下で正例・負例を流して確かめる)。
 */

import { readFileSync } from "fs";
import path from "path";
import { describe, expect, it } from "vitest";

/** `const Name: React.FC = () => {` から、対応する閉じ括弧までの本体を返す */
function componentBody(source: string, name: string): string | null {
  const start = source.search(new RegExp(`const ${name}\\b[^=]*=\\s*\\([^)]*\\)\\s*=>\\s*\\{`));
  if (start < 0) return null;
  const open = source.indexOf("{", source.indexOf("=>", start));
  let depth = 0;
  for (let i = open; i < source.length; i++) {
    if (source[i] === "{") depth++;
    else if (source[i] === "}") {
      depth--;
      if (depth === 0) return source.slice(open + 1, i);
    }
  }
  return null;
}

/** AppNavigator の本体で、最初の `return` より前に useHandoffLinkReceiver() を呼んでいるか */
function receiverCalledBeforeFirstReturn(source: string): boolean {
  const body = componentBody(source, "AppNavigator");
  if (!body) return false;
  const call = body.search(/\buseHandoffLinkReceiver\(\)/);
  const firstReturn = body.search(/\breturn\b/);
  return call >= 0 && (firstReturn < 0 || call < firstReturn);
}

const APP_SOURCE = readFileSync(path.resolve(__dirname, "../App.tsx"), "utf8");

describe("判定の関数 (正例・負例)", () => {
  const ok = `const AppNavigator: React.FC = () => {
  const a = useAuth();
  useHandoffLinkReceiver();
  if (!a) { return <X />; }
  return <Y />;
};`;
  const inOtherComponent = `const SupabaseErrorScreen: React.FC = () => {
  useHandoffLinkReceiver();
  return <E />;
};
const AppNavigator: React.FC = () => {
  const a = useAuth();
  if (!a) { return <X />; }
  return <Y />;
};`;
  const afterReturn = `const AppNavigator: React.FC = () => {
  if (!a) { return <X />; }
  useHandoffLinkReceiver();
  return <Y />;
};`;

  it("AppNavigator の早期 return より前で呼んでいれば true", () => {
    expect(receiverCalledBeforeFirstReturn(ok)).toBe(true);
  });

  it("別のコンポーネント (SupabaseErrorScreen) でだけ呼んでいれば false", () => {
    expect(receiverCalledBeforeFirstReturn(inOtherComponent)).toBe(false);
  });

  it("早期 return より後で呼んでいれば false (条件によって呼ばれない)", () => {
    expect(receiverCalledBeforeFirstReturn(afterReturn)).toBe(false);
  });
});

describe("App.tsx の配線", () => {
  it("AppNavigator が、早期 return より前で useHandoffLinkReceiver() を呼ぶ (未ログインでもリンクを受け取る)", () => {
    expect(receiverCalledBeforeFirstReturn(APP_SOURCE)).toBe(true);
  });

  it("NavigationContainer に ref={navigationRef} を付け、その中に <HandoffLinkDispatcher /> を置く", () => {
    const container = APP_SOURCE.match(/<NavigationContainer\b[^>]*>([\s\S]*?)<\/NavigationContainer>/);
    expect(container, "NavigationContainer が見つからない").not.toBeNull();
    expect(container![0]).toMatch(/<NavigationContainer\b[^>]*\bref=\{navigationRef\}/);
    expect(container![1]).toMatch(/<HandoffLinkDispatcher\s*\/>/);
  });
});
