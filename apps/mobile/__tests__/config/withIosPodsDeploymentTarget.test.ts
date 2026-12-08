// =============================================================================
// withIosPodsDeploymentTarget.test.ts
// =============================================================================
//
// Sprint Contract (expo-sdk58) S12 — Pods の deployment target 引き上げ plugin を、SDK 58 の
// 実際の Podfile に適用して、注入が本当に入ることを確かめる。
//
// plugin は正規表現で `react_native_post_install(...)` を探して post_install に足す。
// SDK の版上げで Podfile の形が変わると正規表現が外れ、何も足さずに prebuild が通ってしまい、
// Xcode 27 の ARCHIVE FAILED (deployment target 15.0 未満のリソースバンドル) で初めて気づく。
// そこで expo のテンプレート (expo-template-bare-minimum@58、prebuild が ios/Podfile を作る原本) を
// fixture にして plugin の mod を通す。取得元の版は fixtures/expo-template-bare-minimum-58/source.json。
//
// 期待 (Contract): 注入マーカーが1回だけ入る / 既定の下限が 16.4 (最低 iOS の決定) /
// 2回適用しても重複しない / Podfile の構造が想定と違えば静かに素通りせず throw する。
//
// 同じテストを swimhub-scanner・swimhub-timer の apps/mobile/__tests__ にも置いている (別リポ)。

import { createHash } from "crypto";
import fs from "fs";
import path from "path";
import { describe, expect, it } from "vitest";

import withIosPodsDeploymentTarget from "../../plugins/withIosPodsDeploymentTarget.js";
import source from "../fixtures/expo-template-bare-minimum-58/source.json";

const FIXTURE_DIR = path.join(__dirname, "../fixtures/expo-template-bare-minimum-58");
const TEMPLATE_PODFILE = fs.readFileSync(path.join(FIXTURE_DIR, "Podfile"), "utf8");
const MARKER = "# withIosPodsDeploymentTarget";
/** 最低 iOS (ユーザー決定 2026-12-07) */
const MIN_IOS = "16.4";
/** `podfile_properties['ios.deploymentTarget'] || '16.4'` (expo-build-properties の値、無ければ 16.4) */
const DEPLOYMENT_TARGET_WITH_DEFAULT = new RegExp(
  String.raw`podfile_properties\[['"]ios\.deploymentTarget['"]\]\s*\|\|\s*['"]${MIN_IOS.replace(".", "\\.")}['"]`,
);

type PodfileModConfig = {
  name: string;
  slug: string;
  modResults: { path: string; language: string; contents: string };
  modRequest: Record<string, unknown>;
};
type PodfileMod = (config: PodfileModConfig) => Promise<{ modResults: { contents: string } }>;

/** plugin が withPodfile で登録した mod を、Podfile の中身を渡して1回走らせる */
async function applyPlugin(contents: string): Promise<string> {
  const config = withIosPodsDeploymentTarget({ name: "test", slug: "test" }) as {
    mods?: { ios?: { podfile?: PodfileMod } };
  };
  const mod = config.mods?.ios?.podfile;
  if (!mod) throw new Error("plugin が ios の podfile mod (withPodfile) を登録していない");
  const result = await mod({
    name: "test",
    slug: "test",
    modResults: { path: "/project/ios/Podfile", language: "rb", contents },
    modRequest: {
      projectRoot: "/project",
      platformProjectRoot: "/project/ios",
      modName: "podfile",
      platform: "ios",
      introspect: false,
    },
  });
  return result.modResults.contents;
}

function countOf(haystack: string, needle: string): number {
  return haystack.split(needle).length - 1;
}

/** `name(` から対応する `)` までの範囲 (括弧の深さで数える) */
function callRange(src: string, name: string): { start: number; end: number } {
  const start = src.indexOf(`${name}(`);
  if (start < 0) throw new Error(`${name}( が見つからない`);
  let depth = 0;
  for (let i = start + name.length; i < src.length; i++) {
    if (src[i] === "(") depth++;
    if (src[i] === ")") {
      depth--;
      if (depth === 0) return { start, end: i + 1 };
    }
  }
  throw new Error(`${name}( の閉じ括弧が見つからない`);
}

/** before → after が「1か所への挿入」かどうか (removed が空) と、挿入された文字列 */
function diffAsInsertion(before: string, after: string) {
  let prefix = 0;
  while (prefix < before.length && before[prefix] === after[prefix]) prefix++;
  let suffix = 0;
  while (
    suffix < before.length - prefix &&
    before[before.length - 1 - suffix] === after[after.length - 1 - suffix]
  ) {
    suffix++;
  }
  return {
    inserted: after.slice(prefix, after.length - suffix),
    removed: before.slice(prefix, before.length - suffix),
  };
}

describe("[S12] fixture: SDK 58 のテンプレートの Podfile", () => {
  it("source.json に記録した原本から書き換わっていない", () => {
    const sha256 = createHash("sha256").update(TEMPLATE_PODFILE).digest("hex");
    expect(sha256).toBe(source.podfileSha256);
    expect(source.version).toMatch(/^58\./);
  });

  it("前提: post_install の中に react_native_post_install(...) が1つあり、Podfile 自身の下限も 16.4 で、まだ注入されていない", () => {
    expect(countOf(TEMPLATE_PODFILE, "react_native_post_install(")).toBe(1);
    expect(TEMPLATE_PODFILE).toMatch(/^\s*post_install do \|installer\|/m);
    // plugin の下限はこの platform 行の既定値と揃える
    expect(TEMPLATE_PODFILE).toMatch(
      new RegExp(String.raw`^platform :ios, ${DEPLOYMENT_TARGET_WITH_DEFAULT.source}`, "m"),
    );
    expect(countOf(TEMPLATE_PODFILE, MARKER)).toBe(0);
  });
});

describe("[S12] withIosPodsDeploymentTarget を SDK 58 の Podfile に適用する", () => {
  it("注入マーカーが1回だけ入り、テンプレートの既存行は1文字も変えない (1か所への挿入だけ)", async () => {
    const out = await applyPlugin(TEMPLATE_PODFILE);

    expect(countOf(out, MARKER)).toBe(1);
    const { inserted, removed } = diffAsInsertion(TEMPLATE_PODFILE, out);
    expect(removed).toBe("");
    expect(inserted).toContain(MARKER);
  });

  it("react_native_post_install(...) の呼び出しの後、post_install ブロックの end より前に入る", async () => {
    const out = await applyPlugin(TEMPLATE_PODFILE);

    // 出力の中で: 呼び出しの閉じ括弧 → 注入した部分 → post_install の `end` (インデント2つ) の順
    const rnCall = callRange(out, "react_native_post_install");
    const { inserted } = diffAsInsertion(TEMPLATE_PODFILE, out);
    const insertedAt = out.indexOf(inserted.trim());
    const postInstallEnd = out.indexOf("\n  end\n", rnCall.end);

    expect(insertedAt).toBeGreaterThanOrEqual(rnCall.end);
    expect(postInstallEnd).toBeGreaterThanOrEqual(insertedAt + inserted.trim().length);
  });

  it("全 Pods ターゲットの IPHONEOS_DEPLOYMENT_TARGET を下限まで上げる処理で、下限の既定値は 16.4 (15.1 などの古い値が残っていない)", async () => {
    const out = await applyPlugin(TEMPLATE_PODFILE);
    const { inserted } = diffAsInsertion(TEMPLATE_PODFILE, out);

    expect(inserted).toContain("installer.pods_project.targets");
    expect(inserted).toContain("IPHONEOS_DEPLOYMENT_TARGET");
    // expo-build-properties の ios.deploymentTarget を使い、無ければ 16.4
    expect(inserted).toMatch(DEPLOYMENT_TARGET_WITH_DEFAULT);
    // 注入した Ruby に出てくる iOS の版の文字列リテラルは 16.4 だけ
    const versionLiterals = [...inserted.matchAll(/['"](\d+\.\d+(?:\.\d+)?)['"]/g)].map((m) => m[1]);
    expect(versionLiterals.length).toBeGreaterThan(0);
    expect(new Set(versionLiterals)).toEqual(new Set([MIN_IOS]));
  });

  it("2回適用しても重複せず、1回目の結果と同じ", async () => {
    const once = await applyPlugin(TEMPLATE_PODFILE);
    const twice = await applyPlugin(once);

    expect(twice).toBe(once);
    expect(countOf(twice, MARKER)).toBe(1);
  });
});

describe("[S12] Podfile の構造が想定と違えば、何も足さずに素通りせず throw する", () => {
  it("post_install の中に react_native_post_install(...) が無い", async () => {
    const rnCall = callRange(TEMPLATE_PODFILE, "react_native_post_install");
    const podfile = TEMPLATE_PODFILE.slice(0, rnCall.start) + TEMPLATE_PODFILE.slice(rnCall.end);
    expect(podfile).not.toContain("react_native_post_install");

    await expect(applyPlugin(podfile)).rejects.toThrow(/Podfile/);
  });

  it("post_install ブロックそのものが無い", async () => {
    const start = TEMPLATE_PODFILE.indexOf("  post_install do |installer|");
    const end = TEMPLATE_PODFILE.indexOf("\n  end\n", start) + "\n  end\n".length;
    expect(start).toBeGreaterThan(0);
    const podfile = TEMPLATE_PODFILE.slice(0, start) + TEMPLATE_PODFILE.slice(end);
    expect(podfile).not.toContain("post_install");

    await expect(applyPlugin(podfile)).rejects.toThrow(/Podfile/);
  });
});
