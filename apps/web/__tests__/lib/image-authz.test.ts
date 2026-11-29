// 練習・大会画像の認可 (lib/image-authz.ts) の組み合わせ検証。
//
// 修正前は「パスの先頭 (アップロードした人) = 練習・大会の作成者」を要求していたため、
//   - 作成者でない管理者 B が足した画像が、B 以外の全員から 403 になる
//   - 作成者が退会した (user_id が NULL の) 練習・大会の画像が、アップロードした本人以外に見えない
// という不具合があった。下の「チーム練習」系のケースは修正前の実装では落ちる。
//
// フェイクは DB の行を持ち、.eq() で渡された条件すべてに合う 1 行を返す
// (RLS は「行が見える」前提で単純化。見えない行は db に置かないことで表す)。
import { describe, it, expect } from "vitest";
import {
  authorizeImageAccess,
  authorizeResourceImageDelete,
  authorizeResourceImageUpload,
} from "@/lib/image-authz";

type Row = Record<string, unknown>;

function createFakeSupabase(db: Record<string, Row[]>) {
  const client = {
    from(table: string) {
      const filters: Record<string, unknown> = {};
      const builder: Record<string, unknown> = {};
      builder.select = () => builder;
      builder.eq = (col: string, val: unknown) => {
        filters[col] = val;
        return builder;
      };
      builder.in = () => builder;
      builder.limit = () => builder;
      builder.maybeSingle = () => {
        const match = (db[table] ?? []).find((r) =>
          Object.entries(filters).every(([c, v]) => r[c] === v),
        );
        return Promise.resolve({ data: match ?? null, error: null });
      };
      return builder;
    },
  };
  return client as unknown as Parameters<typeof authorizeImageAccess>[0];
}

const CREATOR = "creator-a";
const ADMIN_B = "admin-b";
const MEMBER_C = "member-c";
const GUARDIAN = "guardian-g";
const OUTSIDER = "outsider-x";
const TEAM = "team-1";
const TEAM_PRACTICE = "practice-team";
const ORPHAN_PRACTICE = "practice-orphan"; // 作成者が退会して user_id が NULL
const PERSONAL_PRACTICE = "practice-personal";

const B_IMAGE = `${ADMIN_B}/${TEAM_PRACTICE}/b.webp`;
const A_IMAGE = `${CREATOR}/${TEAM_PRACTICE}/a.webp`;
const UNREFERENCED = `${ADMIN_B}/${TEAM_PRACTICE}/removed.webp`;
const ORPHAN_IMAGE = `${ADMIN_B}/${ORPHAN_PRACTICE}/o.webp`;
const PERSONAL_IMAGE = `${CREATOR}/${PERSONAL_PRACTICE}/p.webp`;

const membership = (user_id: string, role: string, is_active = true) => ({
  team_id: TEAM,
  user_id,
  role,
  is_active,
});

const db: Record<string, Row[]> = {
  practices: [
    { id: TEAM_PRACTICE, team_id: TEAM, user_id: CREATOR, image_paths: [A_IMAGE, B_IMAGE] },
    { id: ORPHAN_PRACTICE, team_id: TEAM, user_id: null, image_paths: [ORPHAN_IMAGE] },
    { id: PERSONAL_PRACTICE, team_id: null, user_id: CREATOR, image_paths: [PERSONAL_IMAGE] },
  ],
  competitions: [
    { id: "competition-team", team_id: TEAM, user_id: CREATOR, image_paths: [`${ADMIN_B}/competition-team/c.webp`] },
  ],
  team_memberships: [
    membership(CREATOR, "admin"),
    membership(ADMIN_B, "admin"),
    membership(MEMBER_C, "user"),
    membership(GUARDIAN, "guardian"),
    membership("left-admin", "admin", false),
  ],
};
const supabase = createFakeSupabase(db);

describe("authorizeImageAccess (閲覧)", () => {
  it("アップロードした本人は常に見られる", async () => {
    expect(await authorizeImageAccess(supabase, "practice-images", B_IMAGE, ADMIN_B)).toEqual({ ok: true });
  });

  it.each([
    ["作成者の管理者", CREATOR],
    ["一般メンバー", MEMBER_C],
    ["保護者 (閲覧可のロール)", GUARDIAN],
  ])("作成者でない管理者が足した画像が、%s から見える", async (_label, caller) => {
    expect(await authorizeImageAccess(supabase, "practice-images", B_IMAGE, caller)).toEqual({ ok: true });
  });

  it("作成者が退会した (user_id が NULL の) チーム練習の画像も、メンバーから見える", async () => {
    expect(await authorizeImageAccess(supabase, "practice-images", ORPHAN_IMAGE, MEMBER_C)).toEqual({ ok: true });
  });

  it("チーム大会でも、作成者でない管理者が足した画像がメンバーから見える", async () => {
    expect(
      await authorizeImageAccess(supabase, "competition-images", `${ADMIN_B}/competition-team/c.webp`, MEMBER_C),
    ).toEqual({ ok: true });
  });

  it("image_paths に載っていないファイルは、チームの練習 ID の下にあっても見せない", async () => {
    const r = await authorizeImageAccess(supabase, "practice-images", UNREFERENCED, MEMBER_C);
    expect(r.ok).toBe(false);
  });

  it("チームのメンバーでない人・退会した人には見せない", async () => {
    expect((await authorizeImageAccess(supabase, "practice-images", B_IMAGE, OUTSIDER)).ok).toBe(false);
    expect((await authorizeImageAccess(supabase, "practice-images", B_IMAGE, "left-admin")).ok).toBe(false);
  });

  it("個人の練習の画像は、置いた本人以外には見せない (従来どおり)", async () => {
    expect((await authorizeImageAccess(supabase, "practice-images", PERSONAL_IMAGE, MEMBER_C)).ok).toBe(false);
    expect(await authorizeImageAccess(supabase, "practice-images", PERSONAL_IMAGE, CREATOR)).toEqual({ ok: true });
  });
});

describe("authorizeResourceImageUpload (アップロード)", () => {
  it("個人の練習は作成者だけ", async () => {
    expect(await authorizeResourceImageUpload(supabase, "practices", PERSONAL_PRACTICE, CREATOR)).toEqual({ ok: true });
    expect((await authorizeResourceImageUpload(supabase, "practices", PERSONAL_PRACTICE, MEMBER_C)).ok).toBe(false);
  });

  it("チーム練習は、作成者でなくてもそのチームの現役の管理者なら置ける", async () => {
    expect(await authorizeResourceImageUpload(supabase, "practices", TEAM_PRACTICE, ADMIN_B)).toEqual({ ok: true });
    expect(await authorizeResourceImageUpload(supabase, "practices", ORPHAN_PRACTICE, ADMIN_B)).toEqual({ ok: true });
  });

  it("チーム練習に一般メンバー・保護者・退会した管理者は置けない", async () => {
    for (const caller of [MEMBER_C, GUARDIAN, "left-admin", OUTSIDER]) {
      expect((await authorizeResourceImageUpload(supabase, "practices", TEAM_PRACTICE, caller)).ok).toBe(false);
    }
  });

  it("存在しない (見えない) ID は 404", async () => {
    expect(await authorizeResourceImageUpload(supabase, "practices", "nope", CREATOR)).toMatchObject({
      ok: false,
      status: 404,
    });
  });
});

describe("authorizeResourceImageDelete (削除)", () => {
  it("自分が置いたファイルは消せる (Storage は本人のクライアントで消す)", async () => {
    expect(await authorizeResourceImageDelete(supabase, "practices", B_IMAGE, ADMIN_B)).toEqual({
      ok: true,
      asOwner: true,
    });
  });

  it("他の管理者が置いた画像も、image_paths から外した後ならそのチームの管理者が消せる", async () => {
    expect(await authorizeResourceImageDelete(supabase, "practices", UNREFERENCED, CREATOR)).toEqual({
      ok: true,
      asOwner: false,
    });
  });

  it("まだ image_paths に載っている他人の画像は消せない", async () => {
    expect((await authorizeResourceImageDelete(supabase, "practices", B_IMAGE, CREATOR)).ok).toBe(false);
  });

  it("一般メンバー・保護者は他人の画像を消せない", async () => {
    expect((await authorizeResourceImageDelete(supabase, "practices", UNREFERENCED, MEMBER_C)).ok).toBe(false);
    expect((await authorizeResourceImageDelete(supabase, "practices", UNREFERENCED, GUARDIAN)).ok).toBe(false);
  });

  it("個人の練習の他人の画像は消せない", async () => {
    const path = `${MEMBER_C}/${PERSONAL_PRACTICE}/stray.webp`;
    expect((await authorizeResourceImageDelete(supabase, "practices", path, CREATOR)).ok).toBe(false);
  });
});
