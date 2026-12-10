/**
 * LP・pricing・ナビなどの /signup へのリンクは /login に書き換える (S web)
 *
 * 仕様: docs/specs/auth-entry.md 3 (S web の古い URL)・成功条件 15
 *   「LP・pricing・ナビの /signup へのリンクは /login に書き換える (文言は変えない)」
 *
 * /signup は middleware が /login へ恒久リダイレクトするので、リンクが残っていても画面は開く。
 * 残すと毎回リダイレクトを1回挟み、検索エンジンにもリダイレクトのリンクを渡し続けるので、
 * リンクとして書かれた /signup が本番コードに無いことを見る。
 * (middleware が古い URL を判定するための "/signup" の比較はリンクではないので対象外)
 *
 * 描画して確かめられるもの (LpPricing) は app/lp/pricingLinkLocale.test.tsx が見る。
 * LpNav・LpHero・LpFinalCta・ScrollNavButtons・pricing ページは描画の準備が重いので、ここで書き方を見る。
 */

import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const WEB_ROOT = path.resolve(__dirname, "../..");
const SCAN_DIRS = ["app", "components", "contexts", "hooks", "lib", "utils", "providers", "stores", "i18n"];
const EXCLUDED = new Set(["node_modules", "__tests__", "__mocks__", ".next"]);

function sourceFiles(dir: string): string[] {
  const out: string[] = [];
  let entries: string[] = [];
  try {
    entries = readdirSync(dir);
  } catch {
    return out;
  }
  for (const entry of entries) {
    const full = path.join(dir, entry);
    if (statSync(full).isDirectory()) {
      if (!EXCLUDED.has(entry)) out.push(...sourceFiles(full));
    } else if (/\.(ts|tsx)$/.test(entry) && !/\.(test|spec)\.tsx?$/.test(entry)) {
      out.push(full);
    }
  }
  return out;
}

/** href= / href: / push( / replace( / redirect( の行き先として書かれた /signup (テンプレートの /${locale}/signup も含む) */
const LINK_TO_SIGNUP =
  /\b(?:href\s*[=:]\s*\{?\s*|(?:push|replace|redirect|permanentRedirect)\(\s*)[`"'](?:[^`"'\n]*?\})?\/signup(?:[/?#`"']|$)/g;

function linksToSignup(file: string): string[] {
  const source = readFileSync(file, "utf8");
  return [...source.matchAll(LINK_TO_SIGNUP)].map((m) => {
    const line = source.slice(0, m.index).split("\n").length;
    return `${path.relative(WEB_ROOT, file)}:${line}`;
  });
}

const files = SCAN_DIRS.flatMap((d) => sourceFiles(path.join(WEB_ROOT, d)));

describe("本番コードに /signup へのリンクが残っていない", () => {
  it("走査が空振りしていない (LP・pricing のファイルを読んでいる)", () => {
    const rel = files.map((f) => path.relative(WEB_ROOT, f));
    expect(rel).toContain(path.join("app", "[locale]", "_components", "lp", "LpNav.tsx"));
    expect(rel).toContain(path.join("app", "[locale]", "pricing", "page.tsx"));
  });

  it("検出の正規表現は、書き方の違うリンクを拾える (この表で空振りしないことを確かめる)", () => {
    const samples = [
      '<Link href="/signup">',
      "<a href={`/${locale}/signup`}>",
      '<Link href="/signup/email">',
      'router.push("/signup?x=1")',
      "{ href: '/signup' }",
    ];
    for (const s of samples) expect(s.match(LINK_TO_SIGNUP), s).not.toBeNull();
    for (const s of ['if (path === "/signup") {', '<Link href="/signups">', '<Link href="/login">']) {
      expect(s.match(LINK_TO_SIGNUP), s).toBeNull();
    }
  });

  it("app・components などのどこにも /signup へのリンクが無い", () => {
    expect(files.flatMap(linksToSignup)).toEqual([]);
  });
});
