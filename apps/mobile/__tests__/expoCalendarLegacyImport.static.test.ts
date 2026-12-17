/**
 * expo-calendar の旧 API (*Async) をルートから使っていないこと (Sprint Contract fix5 D7)
 *
 * expo-calendar 58 では、ルート (`expo-calendar`) の旧 API (requestCalendarPermissionsAsync・createEventAsync など) は
 * 呼ぶと throw するスタブになった。旧 API を使うときは `expo-calendar/legacy` から import する。
 * ルートのまま呼ぶと型は通り、iOS で実行したときだけ例外になる (ACC-17: 権限ダイアログが出なかった)。
 * ここではアプリのソースを読んで、ルートの `expo-calendar` から *Async を使っている箇所が無いことを確かめる。
 */
import { readdirSync, readFileSync, statSync } from "fs";
import path from "path";
import { describe, expect, it } from "vitest";

const APP_ROOT = path.resolve(__dirname, "..");
const SKIP_DIRS = new Set(["node_modules", "__tests__", "__mocks__", "ios", "android", ".expo", "dist", "web-build", "coverage"]);

function sourceFiles(dir: string): string[] {
  const files: string[] = [];
  for (const name of readdirSync(dir)) {
    if (SKIP_DIRS.has(name)) continue;
    const full = path.join(dir, name);
    if (statSync(full).isDirectory()) files.push(...sourceFiles(full));
    else if (/\.(ts|tsx)$/.test(name) && !/\.(test|spec)\.tsx?$/.test(name) && !name.endsWith(".d.ts")) files.push(full);
  }
  return files;
}

/**
 * ルートの "expo-calendar" から *Async を使っている箇所 (違反の説明) を返す。
 *   - import { fooAsync } from "expo-calendar"
 *   - import * as Calendar from "expo-calendar" のあとの Calendar.fooAsync(
 *   - import Calendar from "expo-calendar" のあとの Calendar.fooAsync(
 * "expo-calendar/legacy" は対象外
 */
function findRootExpoCalendarAsyncUsages(source: string): string[] {
  const usages: string[] = [];
  const importRe = /import\s+(type\s+)?([\s\S]*?)\s+from\s+["']expo-calendar["']/g;
  for (const match of source.matchAll(importRe)) {
    if (match[1]) continue; // import type は実行されない
    const clause = match[2] ?? "";
    const named = clause.match(/\{([\s\S]*)\}/)?.[1] ?? "";
    for (const spec of named.split(",")) {
      const imported = spec.trim().replace(/^type\s+/, "").split(/\s+as\s+/)[0]?.trim() ?? "";
      if (/Async$/.test(imported)) usages.push(`import { ${imported} } from "expo-calendar"`);
    }
    const namespace = clause.match(/\*\s+as\s+(\w+)/)?.[1] ?? clause.match(/^(\w+)\s*(,|$)/)?.[1];
    if (namespace) {
      for (const call of source.matchAll(new RegExp(`\\b${namespace}\\.(\\w+Async)\\b`, "g"))) {
        usages.push(`${namespace}.${call[1]} (from "expo-calendar")`);
      }
    }
  }
  return usages;
}

describe("判定の関数 (正例・負例)", () => {
  it("ルートの namespace import で *Async を呼んでいれば検出する (今回の不具合の形)", () => {
    const src = `import * as Calendar from "expo-calendar";\nawait Calendar.requestCalendarPermissionsAsync();`;
    expect(findRootExpoCalendarAsyncUsages(src)).toEqual(["Calendar.requestCalendarPermissionsAsync (from \"expo-calendar\")"]);
  });

  it("ルートから *Async を名前付きで import していれば検出する", () => {
    const src = `import { createEventAsync, EntityTypes } from "expo-calendar";`;
    expect(findRootExpoCalendarAsyncUsages(src)).toEqual(['import { createEventAsync } from "expo-calendar"']);
  });

  it("expo-calendar/legacy からの import は違反にしない", () => {
    const src = `import * as Calendar from "expo-calendar/legacy";\nawait Calendar.requestCalendarPermissionsAsync();`;
    expect(findRootExpoCalendarAsyncUsages(src)).toEqual([]);
  });

  it("ルートの新しい API (Async の付かないもの) や型だけの import は違反にしない", () => {
    const src = `import { getCalendarPermissions, ExpoCalendar } from "expo-calendar";\nimport type { Calendar } from "expo-calendar";`;
    expect(findRootExpoCalendarAsyncUsages(src)).toEqual([]);
  });
});

describe("mobile のソース", () => {
  const files = sourceFiles(APP_ROOT);

  it("ソースファイルを読めている (走査の対象が空ではない)", () => {
    expect(files.some((f) => f.endsWith(path.join("services", "iosCalendarSync.ts")))).toBe(true);
  });

  it("ルートの expo-calendar から *Async を使うコードが無い", () => {
    const violations = files.flatMap((file) =>
      findRootExpoCalendarAsyncUsages(readFileSync(file, "utf8")).map((u) => `${path.relative(APP_ROOT, file)}: ${u}`),
    );
    expect(violations).toEqual([]);
  });

  it("iosCalendarSync は expo-calendar/legacy から import している", () => {
    const source = readFileSync(path.join(APP_ROOT, "services", "iosCalendarSync.ts"), "utf8");
    expect(source).toMatch(/from\s+["']expo-calendar\/legacy["']/);
  });
});
