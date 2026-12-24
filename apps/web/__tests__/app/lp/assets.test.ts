/**
 * LP (_components/lp) の、画像・フォントのパスと CSS の範囲。
 *
 * 元はビルド不要の静的サイトで、パスは "img/..." のような相対パス、CSS は body や * にも効いていた。
 * 相対のままだと /ja/img/... を読みに行って 404 になり、CSS が漏れるとほかの画面の .app や .price が崩れる。
 */
import * as fs from "fs";
import * as path from "path";
import postcss from "postcss";
import { describe, expect, it } from "vitest";

const WEB_ROOT = path.resolve(__dirname, "../../..");
const LP_DIR = path.join(WEB_ROOT, "app/[locale]/_components/lp");
const PUBLIC_DIR = path.join(WEB_ROOT, "public");

const SOURCES = fs
  .readdirSync(LP_DIR, { recursive: true, encoding: "utf-8" })
  .filter((f) => /\.(tsx?|js|css)$/.test(f))
  .map((file) => ({ file, code: fs.readFileSync(path.join(LP_DIR, file), "utf-8") }));

const listFiles = (dir: string) =>
  fs
    .readdirSync(path.join(PUBLIC_DIR, dir), { recursive: true, withFileTypes: true })
    .filter((e) => e.isFile())
    .map((e) => `/${path.relative(PUBLIC_DIR, path.join(e.parentPath, e.name))}`);

describe("画像とフォントのパス", () => {
  const used = new Set(
    SOURCES.flatMap(({ code }) => code.match(/\/lp\/(?:img|fonts)\/[\w./-]+/g) ?? []),
  );

  it("使っている画像とフォントが public/lp にあり、使っていないものは置いていない", () => {
    expect([...used].sort()).toEqual(listFiles("lp").sort());
  });

  it.each(SOURCES)("$file に相対パスが残っていない", ({ code }) => {
    expect(code.match(/["'(](?:\.\.?\/)*(?:img|fonts)\/[\w.-]+/g)).toBeNull();
  });
});

describe("CSS の範囲", () => {
  const root = postcss.parse(fs.readFileSync(path.join(LP_DIR, "site.css"), "utf-8"));
  const topLevel: string[] = [];
  root.each((node) => {
    if (node.type === "rule") topLevel.push(...node.selectors);
    else if (node.type === "atrule" && node.name === "media")
      node.each((rule) => void (rule.type === "rule" && topLevel.push(...rule.selectors)));
    // @keyframes は囲みの中では無効で、名前はページ全体で共有する。ほかの画面とぶつからないよう lp- で始める
    else if (node.type === "atrule" && node.name === "keyframes") expect(node.params).toMatch(/^lp-/);
    else if (node.type === "atrule") expect(node.name).toBe("font-face");
    else expect(node.type).toBe("comment");
  });

  it("@keyframes を、無効になる囲みの中に書いていない", () => {
    const nested: string[] = [];
    root.walkAtRules("keyframes", (node) => void (node.parent !== root && nested.push(node.params)));
    expect(nested).toEqual([]);
  });

  it("外側の指定は、すべて LP の中か、LP を表示している間だけに効く", () => {
    // <use> の複製には外側の .lp-root が見えないので、LP にしか無い id で絞っている
    const outside = topLevel.filter((s) => !s.includes(".lp-root") && !s.startsWith("#last-row"));
    expect(outside).toEqual([]);
    expect(topLevel.length).toBeGreaterThan(0);
  });
});
