// =============================================================================
// __tests__/headerTabs.static.test.ts — 共通ヘッダー + 5タブ (2026-12-18 Sprint Contract v1) の型と静的検査
// =============================================================================
// 実ナビゲーションの挙動は __tests__/navigation-integration/headerTabs.integration.test.tsx が見る。
// ここは「ファイルの現在内容」と型 (tsc で pin) を見る:
//   [S-01] 型: TabParamList のキーが厳密に Dashboard / Practices / Competitions / Teams / Goals。
//          Competitions は { openRecord? } を受ける。MainStackParamList に Notifications / Todo / Account がある
//          (素の代入 + tsc で pin。expectTypeOf は vitest 単体では無音で通るので使わない)
//   [S-02] ソースのどこからも Records / MyPage タブへ遷移しない (型の外の文字列遷移・getState の比較も含めて)
//   [S-03] 撤去したファイル (RecordsHubScreen / DashboardNoticesSection) が残っていない
//   [S-04] 練習タブのアイコン: assets/icons/tabs/waves.png (24px) / @2x (48px) / @3x (72px) があり、ネイティブのタブバーが使う
//   [S-05] チーム画面の中のお知らせボタンは保護者版にだけ残し (出し分けは TeamDetailView の guardian / adminToggle のテスト)、アイコンは bell 以外 (共通ヘッダーのベルと区別する。PM 決定 5)
//   [S-06] 共通ヘッダーが上の安全領域を持つので、ホーム・チーム・目標の画面と、push で開くアカウント (MyPageScreen) は
//          SafeAreaView の edges に "top" を入れない (二重の余白にしない)
//   [S-06b] 左右の安全領域もタブ画面の枠 (TabScreenFrame) が取り、5タブの画面は取らない (iPhone Duo の右側の列。Phase B の High)
//   [S-07] push で開く ToDo・お知らせの画面は、下端の余白を c3e51c35 と同じ関数 (safeFooterPadding) で取る
//          (Android の3ボタンナビに最下行が被らない)
// =============================================================================
import { existsSync, readFileSync, readdirSync, statSync } from "fs";
import path from "path";
import { describe, expect, it } from "vitest";
import type { MainStackParamList, TabParamList } from "@/navigation/types";

const ROOT = path.resolve(__dirname, "..");
const read = (rel: string) => readFileSync(path.join(ROOT, rel), "utf8");
const stripComments = (src: string) => src.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:])\/\/.*$/gm, "$1");

function walk(dir: string, out: string[] = []): string[] {
  for (const e of readdirSync(dir)) {
    if (["node_modules", "__tests__", "__mocks__", "ios", "android", ".expo", "dist", "web-build"].includes(e)) continue;
    const full = path.join(dir, e);
    if (statSync(full).isDirectory()) walk(full, out);
    else if (/\.(ts|tsx)$/.test(e)) out.push(full);
  }
  return out;
}

describe("[S-01] 型 (tsc で pin)", () => {
  it("TabParamList のキーは厳密に5タブ。Competitions は openRecord を受ける。MainStack に3画面がある", () => {
    // キーが1つでも多い・少ないと tsc が落ちる (オブジェクトリテラルの余分なプロパティ検査 + Record の必須キー)
    const tabs: Record<keyof TabParamList, true> = {
      Dashboard: true,
      Practices: true,
      Competitions: true,
      Teams: true,
      Goals: true,
    };
    const competitions: TabParamList["Competitions"] = {
      openRecord: {
        recordId: "r1",
        competitionId: null,
        competitionTitle: null,
        competitionDate: null,
        requestKey: "k",
      },
    };
    const competitionsNone: TabParamList["Competitions"] = undefined;
    const practices: TabParamList["Practices"] = undefined;
    const pushed: Array<keyof MainStackParamList> = ["Notifications", "Todo", "Account"];
    const notifications: MainStackParamList["Notifications"] = undefined;
    const todo: MainStackParamList["Todo"] = undefined;
    const account: MainStackParamList["Account"] = undefined;

    expect(Object.keys(tabs)).toEqual(["Dashboard", "Practices", "Competitions", "Teams", "Goals"]);
    expect([competitions, competitionsNone, practices, notifications, todo, account]).toHaveLength(6);
    expect(pushed).toHaveLength(3);
  });
});

describe("[S-02] Records / MyPage への遷移が残っていない", () => {
  it("ソースに screen: \"Records\" / \"MyPage\"、navigate(\"Records\" | \"MyPage\") が無い", () => {
    const offenders: string[] = [];
    for (const file of walk(ROOT)) {
      const src = stripComments(readFileSync(file, "utf8"));
      if (/screen:\s*["'](Records|MyPage)["']/.test(src) || /\.(navigate|push|popTo|jumpTo)\(\s*["'](Records|MyPage)["']/.test(src)) {
        offenders.push(path.relative(ROOT, file));
      }
    }
    expect(offenders).toEqual([]);
  });

  it("走査が空振りしていない (TabNavigator.tsx を読んでいる)", () => {
    expect(walk(ROOT).map((f) => path.relative(ROOT, f))).toContain(path.join("navigation", "TabNavigator.tsx"));
  });
});

describe("[S-03] 撤去したファイル", () => {
  it.each(["screens/RecordsHubScreen.tsx", "components/dashboard/DashboardNoticesSection.tsx"])("%s が無い", (rel) => {
    expect(existsSync(path.join(ROOT, rel))).toBe(false);
  });
});

describe("[S-04] 練習タブのアイコン (波)", () => {
  /** PNG の IHDR から幅・高さを読む */
  function pngSize(rel: string): { width: number; height: number } {
    const buf = readFileSync(path.join(ROOT, rel));
    expect(buf.subarray(1, 4).toString("ascii"), `${rel} は PNG`).toBe("PNG");
    return { width: buf.readUInt32BE(16), height: buf.readUInt32BE(20) };
  }

  it.each([
    ["assets/icons/tabs/waves.png", 24],
    ["assets/icons/tabs/waves@2x.png", 48],
    ["assets/icons/tabs/waves@3x.png", 72],
  ] as const)("%s があり、%ipx 四方", (rel, size) => {
    expect(existsSync(path.join(ROOT, rel)), rel).toBe(true);
    expect(pngSize(rel)).toEqual({ width: size, height: size });
  });

  it("ネイティブのタブバー (tabBar.native.tsx) が waves.png を使う", () => {
    expect(read("navigation/tabBar.native.tsx")).toMatch(/assets\/icons\/tabs\/waves\.png/);
  });
});

describe("[S-05] チーム画面の中のお知らせボタン (保護者版)", () => {
  it("TeamDetailView はチームのお知らせ一覧への入口を残し、アイコンに bell を使わない", () => {
    const src = stripComments(read("components/teams/TeamDetailView.tsx"));
    expect(src).toMatch(/navigate\("TeamAnnouncements"/);
    expect(src).not.toMatch(/name=["']bell["']/);
  });
});

describe("[S-06] 上の安全領域を二重にしない", () => {
  it.each(["screens/DashboardScreen.tsx", "screens/GoalsScreen.tsx", "screens/TeamsScreen.tsx", "screens/MyPageScreen.tsx"])(
    "%s の SafeAreaView の edges に \"top\" が無い",
    (rel) => {
      const src = stripComments(read(rel));
      const edges = [...src.matchAll(/edges=\{\[([^\]]*)\]\}/g)].map((m) => m[1] ?? "");
      expect(edges.filter((e) => /["']top["']/.test(e)), rel).toEqual([]);
    },
  );
});

// -----------------------------------------------------------------------------
// [S-06b] 左右の安全領域 (Phase B の High: iPhone Duo (store) で右側の列 (時刻・電波) にヘッダーの
// アカウントボタンが隠れて押せなかった)。上・左右の安全領域はタブ画面の枠 (TabScreenFrame) が1か所で取り、
// 各タブ画面は何も取らない (取ると Duo で本文の右側の余白が二重になる)。
// 修正前は TabScreenFrame が edges={["top"]} で、各タブ画面が "left" / "right" を持っていたので、どちらも赤になる。
// -----------------------------------------------------------------------------
describe("[S-06b] 左右の安全領域はタブ画面の枠が取る", () => {
  /** edges={[...]} と、Edge[] の定数 (const safeAreaEdges: Edge[] = [...]) の中身を全部拾う */
  function edgeLists(src: string): string[] {
    return [
      ...[...src.matchAll(/edges=\{\[([^\]]*)\]\}/g)].map((m) => m[1] ?? ""),
      ...[...src.matchAll(/:\s*Edge\[\]\s*=\s*\[([^\]]*)\]/g)].map((m) => m[1] ?? ""),
    ];
  }

  it("TabScreenFrame の SafeAreaView は top・left・right を取る", () => {
    const src = stripComments(read("components/navigation/TabScreenFrame.tsx"));
    const lists = [...src.matchAll(/<SafeAreaView[^>]*edges=\{\[([^\]]*)\]\}/g)].map((m) => m[1] ?? "");
    expect(lists, "TabScreenFrame に SafeAreaView の edges が無い").toHaveLength(1);
    for (const side of ["top", "left", "right"]) {
      expect(lists[0], side).toMatch(new RegExp(`["']${side}["']`));
    }
  });

  it.each([
    "screens/DashboardScreen.tsx",
    "screens/PracticesScreen.tsx",
    "screens/RecordsScreen.tsx",
    "screens/TeamsScreen.tsx",
    "screens/GoalsScreen.tsx",
  ])("タブ画面 %s の SafeAreaView は top・left・right のどれも取らない", (rel) => {
    const lists = edgeLists(stripComments(read(rel)));
    expect(lists.length, `${rel} に edges が見つからない (走査の空振り)`).toBeGreaterThan(0);
    expect(lists.filter((e) => /["'](top|left|right)["']/.test(e)), rel).toEqual([]);
  });

  it("push で開くアカウント (MyPageScreen) は上を取らず、左右は自分で取る (タブの枠の外なので)", () => {
    const lists = edgeLists(stripComments(read("screens/MyPageScreen.tsx")));
    expect(lists.length).toBeGreaterThan(0);
    for (const e of lists) {
      expect(e).not.toMatch(/["']top["']/);
      expect(e).toMatch(/["']left["']/);
      expect(e).toMatch(/["']right["']/);
    }
  });
});

describe("[S-07] push で開く画面の下端 (Android の3ボタンナビ)", () => {
  it.each(["screens/TodoScreen.tsx", "screens/NotificationsScreen.tsx"])(
    "%s は safeFooterPadding (getAutoAdjustedFooterPadding / getSafeFooterPadding) で下端の余白を取る",
    (rel) => {
      expect(existsSync(path.join(ROOT, rel)), rel).toBe(true);
      expect(read(rel)).toMatch(/getAutoAdjustedFooterPadding|getSafeFooterPadding/);
    },
  );
});
