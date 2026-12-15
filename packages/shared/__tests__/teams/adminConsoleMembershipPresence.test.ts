/**
 * 運用者用の管理アプリ (apps/admin) で、承認待ちの人を「退会」ではなく「承認待ち」と出す
 * (Sprint Contract「脱退した人の再参加を承認制にする」2026-12-14 Deliverable 7)
 *
 * 脱退・除名・却下から再申請した人は status=pending / is_active=false になる。
 * 管理アプリのチーム詳細 (メンバータブ) とユーザー詳細 (チームタブ) の「在籍」列は
 * is_active だけを見て「退会」と出していたため、承認待ちの人が退会者に見えていた。
 *
 * apps/admin にはテストの仕組み (vitest) が無いので、shared の vitest から次の 2 点を確かめる
 * (shared から apps のソースを読む先例: __tests__/goalsStartTimeRemoval.static.test.ts)。
 *   1. 振る舞い: 在籍の表示を決める純関数 `formatMembershipPresence` (apps/admin/lib/format.ts に置く。
 *      QA が Phase A で決めた名前) が、承認待ちに「承認待ち」を返す
 *   2. 配線: 2 つの画面がその関数を使い、is_active だけで「在籍中 / 退会」を決める式が残っていない
 *
 * 型の上では関数がまだ無い (実装前) ので、モジュールは Record<string, unknown> として読む。
 */
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { beforeAll, describe, expect, it } from "vitest";

const ADMIN = resolve(__dirname, "../../../../apps/admin");
const TEAM_PAGE = resolve(ADMIN, "app/teams/[id]/page.tsx");
const USER_PAGE = resolve(ADMIN, "app/users/[id]/page.tsx");

type Presence = (membership: { status: string; is_active: boolean }) => string;

async function loadPresence(): Promise<Presence> {
  const mod = (await import("../../../../apps/admin/lib/format")) as Record<string, unknown>;
  const fn = mod.formatMembershipPresence;
  expect(fn, "apps/admin/lib/format.ts に formatMembershipPresence が export されていない").toBeTypeOf(
    "function",
  );
  return fn as Presence;
}

/** is_active だけで「在籍中」か「退会」かを決める三項演算子 (承認待ちが「退会」になる元の式) */
const IS_ACTIVE_ONLY_RE = /is_active\s*\?\s*["']在籍中["']\s*:\s*["']退会["']/;

describe("管理アプリ: 在籍の表示 (formatMembershipPresence)", () => {
  let presence: Presence;
  // apps/admin のモジュールの初回の読み込み (変換) は、全件を並列で流すとテストの既定の 5 秒を超えることがある。
  // 読み込みは 1 回だけにし、上限を長めにとる
  beforeAll(async () => {
    presence = await loadPresence();
  }, 60_000);

  it("承認待ち (pending / 非アクティブ) は「承認待ち」。「退会」ではない", () => {
    expect(presence({ status: "pending", is_active: false })).toBe("承認待ち");
  });

  it("承認済みで現役は「在籍中」", () => {
    expect(presence({ status: "approved", is_active: true })).toBe("在籍中");
  });

  it("承認済みで非アクティブ (自分で脱退・除名) は「退会」", () => {
    expect(presence({ status: "approved", is_active: false })).toBe("退会");
  });
});

describe("管理アプリ: 2 つの画面が在籍の表示に formatMembershipPresence を使う", () => {
  it("検出の式は、元の書き方 (is_active だけの三項演算子) を実際に見つけられる", () => {
    expect(IS_ACTIVE_ONLY_RE.test(`<td>{membership.is_active ? "在籍中" : "退会"}</td>`)).toBe(true);
    expect(IS_ACTIVE_ONLY_RE.test(`<td>{formatMembershipPresence(membership)}</td>`)).toBe(false);
  });

  it.each([
    ["チーム詳細 (メンバータブ)", TEAM_PAGE],
    ["ユーザー詳細 (チームタブ)", USER_PAGE],
  ])("%s は formatMembershipPresence を使い、is_active だけで「退会」と出す式が無い", (_name, file) => {
    const source = readFileSync(file, "utf8");
    expect(source).toContain("formatMembershipPresence");
    expect(source).not.toMatch(IS_ACTIVE_ONLY_RE);
  });
});
