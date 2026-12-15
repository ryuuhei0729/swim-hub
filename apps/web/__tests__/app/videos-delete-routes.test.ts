// 動画削除 API /api/storage/videos/record と /api/storage/videos/practice-log の DELETE ハンドラを、
// 実ルートハンドラを直接呼び出して検証する。
//
// 観点:
//   1. (QA Phase B C-1) authz (authorizeRecordVideoMutation / authorizePracticeLogVideoMutation) が
//      ok:false を返す場合、DB更新/R2削除いずれよりも前に authz.status で早期リターンすること。
//   2. (C-1) authz は ok:true だが、実際の DB UPDATE が 0 行になった場合
//      (退会済み (is_active=false) メンバーが自分の過去ログを更新しようとするケース等。
//      practice_logs の SELECT ポリシーが team active member でない対象行を候補として
//      可視化しないため、WITH CHECK に到達する前に 0 件になる。実測は
//      supabase/tests/05_atomic_usage_rpc_and_video_authz.test.sql の H-1 参照)、
//      DELETE ルートは DB 更新を R2 削除より先に行い .select() で影響行数を確認する
//      ため、0 行なら R2 には一切触れず 409 を返す (「R2だけ消えてDBは不整合」という
//      不可逆な破壊を防ぐ不変条件)。
//   3. (C-1) DB 更新が成功して初めて R2 削除が呼ばれること。
//   4. (2026-12-11 F1 他人の動画を消せない。SPRINT-CONTRACT.md F1-1・F1-2、PM 裁定 D1)
//      DB の video_path / video_thumbnail_path に、その行の id に縛られた規約の形
//        records:       videos/<uuid>/records/<行id>.mp4・thumbnails/<uuid>/records/<行id>.jpg
//        practice_logs: videos/<uuid>/practice-logs/<行id>.mp4・thumbnails/<uuid>/practice-logs/<行id>.jpg
//      から外れるキー (他人の行 id・`..`・`//`・`\`・別テーブルの形・前後に余計なもの) が入っていても、
//      そのキーを deleteVideosFromR2 に渡さない。DB の null 化は従来どおり行う。
//      <uuid> は任意 (持ち主でも、代理で上げた管理者でもよい) なので、管理者の uid のキーは消える。
//
// トートロジー回避: ロジックを再実装せず実ハンドラ (DELETE) を import し、
// 依存 (authenticateApiRequest / video-authz / deleteVideosFromR2) のみを
// vi.mock で差し替える。supabase の呼び出しは引数を記録し、どの行をどう更新したかを assert する。
// R2 に渡ったキーは全呼び出しを平らにして厳密一致で見る (部分一致・件数の取りこぼしを避ける)。
import { describe, it, expect, vi, beforeEach } from "vitest";

const authenticateApiRequest = vi.fn();
vi.mock("@/lib/auth-api", () => ({
  authenticateApiRequest: (...args: unknown[]) => authenticateApiRequest(...args),
}));

const authorizeRecordVideoMutation = vi.fn();
const authorizePracticeLogVideoMutation = vi.fn();
vi.mock("@/lib/video-authz", () => ({
  authorizeRecordVideoMutation: (...args: unknown[]) => authorizeRecordVideoMutation(...args),
  authorizePracticeLogVideoMutation: (...args: unknown[]) =>
    authorizePracticeLogVideoMutation(...args),
}));

const deleteVideosFromR2 = vi.fn();
vi.mock("@/lib/r2-video", () => ({
  deleteVideosFromR2: (...args: unknown[]) => deleteVideosFromR2(...args),
}));

import { DELETE as deleteRecordVideo } from "@/app/api/storage/videos/record/route";
import { DELETE as deletePracticeLogVideo } from "@/app/api/storage/videos/practice-log/route";

const OWNER = "11111111-1111-4111-8111-000000000001";
const ADMIN = "11111111-1111-4111-8111-000000000003";
const VICTIM = "11111111-1111-4111-8111-000000000002";
const OWN_ROW = "22222222-2222-4222-8222-000000000001";
const VICTIM_ROW = "22222222-2222-4222-8222-000000000002";

type Row = { video_path: string | null; video_thumbnail_path: string | null };

/**
 * supabase クライアントのモック。select / update の呼び出し先テーブル・eq の引数・update の値を記録する。
 * select().eq("id", X).single() は selectRow (id・user_id を含む) を返す。
 */
function makeSupabase(opts: {
  selectRow: Row | null;
  rowId?: string;
  updateRows?: { id: string }[] | null;
  updateError?: unknown;
}) {
  const calls = {
    selectFrom: [] as string[],
    selectEq: [] as [string, unknown][],
    updateFrom: [] as string[],
    updateValues: [] as unknown[],
    updateEq: [] as [string, unknown][],
  };
  const client = {
    from: (table: string) => ({
      select: (_cols?: string) => {
        calls.selectFrom.push(table);
        return {
          eq: (col: string, val: unknown) => {
            calls.selectEq.push([col, val]);
            return {
              single: () =>
                Promise.resolve(
                  opts.selectRow
                    ? { data: { id: opts.rowId ?? val, user_id: OWNER, ...opts.selectRow }, error: null }
                    : { data: null, error: { message: "not found" } },
                ),
              maybeSingle: () =>
                Promise.resolve({
                  data: opts.selectRow ? { id: opts.rowId ?? val, user_id: OWNER, ...opts.selectRow } : null,
                  error: null,
                }),
            };
          },
        };
      },
      update: (values: unknown) => {
        calls.updateFrom.push(table);
        calls.updateValues.push(values);
        return {
          eq: (col: string, val: unknown) => {
            calls.updateEq.push([col, val]);
            return {
              select: () =>
                Promise.resolve({
                  data: opts.updateRows ?? [{ id: val }],
                  error: opts.updateError ?? null,
                }),
            };
          },
        };
      },
    }),
  };
  return { client, calls };
}

function makeRequest(url: string) {
  return { url } as unknown as Parameters<typeof deleteRecordVideo>[0];
}

/** deleteVideosFromR2 に渡った全キー (全呼び出しを平らにして並べ替えたもの) */
function deletedKeys(): string[] {
  return deleteVideosFromR2.mock.calls.flatMap((c) => (c[0] as string[]) ?? []).sort();
}

function useSupabase(row: Row | null, extra: Omit<Parameters<typeof makeSupabase>[0], "selectRow"> = {}) {
  const s = makeSupabase({ selectRow: row, ...extra });
  authenticateApiRequest.mockResolvedValue({ user: { id: OWNER }, supabase: s.client });
  return s;
}

type RouteCase = {
  name: string;
  handler: typeof deleteRecordVideo;
  table: "records" | "practice_logs";
  prefix: "records" | "practice-logs";
  otherPrefix: "records" | "practice-logs";
  url: (id: string) => string;
  authz: ReturnType<typeof vi.fn>;
};

const ROUTES: RouteCase[] = [
  {
    name: "DELETE /api/storage/videos/record",
    handler: deleteRecordVideo,
    table: "records",
    prefix: "records",
    otherPrefix: "practice-logs",
    url: (id) => `http://localhost/api/storage/videos/record?recordId=${id}`,
    authz: authorizeRecordVideoMutation,
  },
  {
    name: "DELETE /api/storage/videos/practice-log",
    handler: deletePracticeLogVideo,
    table: "practice_logs",
    prefix: "practice-logs",
    otherPrefix: "records",
    url: (id) => `http://localhost/api/storage/videos/practice-log?practiceLogId=${id}`,
    authz: authorizePracticeLogVideoMutation,
  },
];

describe.each(ROUTES)("$name", (route) => {
  const video = (uid: string, rowId: string, prefix: string = route.prefix) =>
    `videos/${uid}/${prefix}/${rowId}.mp4`;
  const thumb = (uid: string, rowId: string, prefix: string = route.prefix) =>
    `thumbnails/${uid}/${prefix}/${rowId}.jpg`;

  beforeEach(() => {
    route.authz.mockResolvedValue({ ok: true });
    useSupabase({ video_path: video(OWNER, OWN_ROW), video_thumbnail_path: null });
  });

  describe("認可と DB 更新の順序 (C-1)", () => {
    it("authz が ok:false (403) の場合、DB更新/R2削除いずれよりも前に 403 を返し、R2 削除を一切呼ばない", async () => {
      route.authz.mockResolvedValue({ ok: false, status: 403, error: "権限がありません" });
      const s = useSupabase({ video_path: video(OWNER, OWN_ROW), video_thumbnail_path: null });

      const res = await route.handler(makeRequest(route.url(OWN_ROW)));

      expect(res.status).toBe(403);
      expect(s.calls.updateFrom).toEqual([]);
      expect(deleteVideosFromR2).not.toHaveBeenCalled();
    });

    it("authz が ok:true でも DB UPDATE がエラーを返す場合、500 を返し R2 削除は呼ばれない", async () => {
      useSupabase(
        { video_path: video(OWNER, OWN_ROW), video_thumbnail_path: null },
        { updateError: { message: "db error" } },
      );

      const res = await route.handler(makeRequest(route.url(OWN_ROW)));

      expect(res.status).toBe(500);
      expect(deleteVideosFromR2).not.toHaveBeenCalled();
    });

    it(
      "authz は ok:true だが DB UPDATE が 0 行 (退会済みメンバーの過去ログ・RLS 不一致等。pgTAP 05 の H-1) の場合、" +
        "409 を返し R2 削除は一切呼ばれない (R2 だけ消えて DB が不整合になる不可逆な破壊を防ぐ不変条件)",
      async () => {
        useSupabase(
          { video_path: video(OWNER, OWN_ROW), video_thumbnail_path: thumb(OWNER, OWN_ROW) },
          { updateRows: [] },
        );

        const res = await route.handler(makeRequest(route.url(OWN_ROW)));

        expect(res.status).toBe(409);
        expect(deleteVideosFromR2).not.toHaveBeenCalled();
      },
    );
  });

  describe("[F1-2] 規約の形のキーは従来どおり消える", () => {
    it("持ち主の uid + その行 id の動画とサムネイルが R2 から消え、対象の行の動画キーが null になる", async () => {
      const s = useSupabase({
        video_path: video(OWNER, OWN_ROW),
        video_thumbnail_path: thumb(OWNER, OWN_ROW),
      });

      const res = await route.handler(makeRequest(route.url(OWN_ROW)));

      expect(res.status).toBe(200);
      expect(deletedKeys()).toEqual([thumb(OWNER, OWN_ROW), video(OWNER, OWN_ROW)].sort());
      expect(s.calls.updateFrom).toEqual([route.table]);
      expect(s.calls.updateValues).toEqual([{ video_path: null, video_thumbnail_path: null }]);
      expect(s.calls.updateEq).toEqual([["id", OWN_ROW]]);
    });

    it("uid が管理者 (代理で上げた人) でも、その行 id のキーなら消える (本番の 9 月の代理 confirm の形)", async () => {
      useSupabase({
        video_path: video(ADMIN, OWN_ROW),
        video_thumbnail_path: thumb(ADMIN, OWN_ROW),
      });

      const res = await route.handler(makeRequest(route.url(OWN_ROW)));

      expect(res.status).toBe(200);
      expect(deletedKeys()).toEqual([thumb(ADMIN, OWN_ROW), video(ADMIN, OWN_ROW)].sort());
    });

    it("動画だけ (サムネイル null) のときは動画だけが消える", async () => {
      useSupabase({ video_path: video(OWNER, OWN_ROW), video_thumbnail_path: null });

      const res = await route.handler(makeRequest(route.url(OWN_ROW)));

      expect(res.status).toBe(200);
      expect(deletedKeys()).toEqual([video(OWNER, OWN_ROW)]);
    });

    it("空文字 '' は「動画なし」として R2 に触れず、200 を返す (Contract v2: CHECK も '' を許す)", async () => {
      const s = useSupabase({ video_path: "", video_thumbnail_path: "" });

      const res = await route.handler(makeRequest(route.url(OWN_ROW)));

      expect(res.status).toBe(200);
      expect(deleteVideosFromR2).not.toHaveBeenCalled();
      expect(s.calls.updateValues).toEqual([{ video_path: null, video_thumbnail_path: null }]);
    });

    it("どちらも null なら R2 に触れない", async () => {
      useSupabase({ video_path: null, video_thumbnail_path: null });

      const res = await route.handler(makeRequest(route.url(OWN_ROW)));

      expect(res.status).toBe(200);
      expect(deletedKeys()).toEqual([]);
    });
  });

  describe("[F1-1] その行の id に縛られていないキーは R2 から消さない (DB の null 化は従来どおり)", () => {
    // 行の video_path / video_thumbnail_path に入っている値。どれも消してはいけない
    const badVideoKeys: [string, string][] = [
      ["被害者の uid + 被害者の行 id (監査の攻撃そのもの)", video(VICTIM, VICTIM_ROW)],
      ["自分の uid + 他人の行 id", video(OWNER, VICTIM_ROW)],
      [
        "`..` で他人のキーを指す",
        `videos/${OWNER}/${route.prefix}/../../${VICTIM}/${route.prefix}/${VICTIM_ROW}.mp4`,
      ],
      [
        "自分の行 id を含むが `..` で抜ける (部分一致で通さない)",
        `videos/${OWNER}/${route.prefix}/${OWN_ROW}.mp4/../../../${VICTIM}/${route.prefix}/${VICTIM_ROW}.mp4`,
      ],
      ["`//` を含む", `videos/${OWNER}//${route.prefix}/${OWN_ROW}.mp4`],
      ["`\\` を含む", `videos\\${OWNER}\\${route.prefix}\\${OWN_ROW}.mp4`],
      ["別テーブルの形", video(OWNER, OWN_ROW, route.otherPrefix)],
      ["timer-handoff の形", `videos/${OWNER}/timer-handoff/${OWN_ROW}.mp4`],
      ["uid の位置が UUID でない", `videos/not-a-uuid/${route.prefix}/${OWN_ROW}.mp4`],
      ["前に余計なものが付く", `x/${video(OWNER, OWN_ROW)}`],
      ["後ろに余計なものが付く", `${video(OWNER, OWN_ROW)}.bak`],
      ["行 id の無い旧形式", "videos/rec1.mp4"],
    ];

    it.each(badVideoKeys)("video_path が「%s」なら R2 に渡さない", async (_label, badKey) => {
      const s = useSupabase({ video_path: badKey, video_thumbnail_path: null });

      const res = await route.handler(makeRequest(route.url(OWN_ROW)));

      expect(deletedKeys()).toEqual([]);
      // DB の null 化は従来どおり (攻撃者自身の行の参照が外れるだけ)
      expect(s.calls.updateFrom).toEqual([route.table]);
      expect(s.calls.updateValues).toEqual([{ video_path: null, video_thumbnail_path: null }]);
      expect(s.calls.updateEq).toEqual([["id", OWN_ROW]]);
      expect(res.status).toBe(200);
    });

    it("video_thumbnail_path が他人の行 id のサムネイルなら R2 に渡さない", async () => {
      useSupabase({ video_path: null, video_thumbnail_path: thumb(VICTIM, VICTIM_ROW) });

      const res = await route.handler(makeRequest(route.url(OWN_ROW)));

      expect(res.status).toBe(200);
      expect(deletedKeys()).toEqual([]);
    });

    it("動画もサムネイルも他人の行 id なら deleteVideosFromR2 を呼ばない", async () => {
      useSupabase({
        video_path: video(VICTIM, VICTIM_ROW),
        video_thumbnail_path: thumb(VICTIM, VICTIM_ROW),
      });

      await route.handler(makeRequest(route.url(OWN_ROW)));

      expect(deleteVideosFromR2).not.toHaveBeenCalled();
    });

    it("動画は自分の行・サムネイルは他人の行のとき、他人のサムネイルは R2 に渡さない", async () => {
      useSupabase({
        video_path: video(OWNER, OWN_ROW),
        video_thumbnail_path: thumb(VICTIM, VICTIM_ROW),
      });

      await route.handler(makeRequest(route.url(OWN_ROW)));

      expect(deletedKeys()).not.toContain(thumb(VICTIM, VICTIM_ROW));
      expect(deletedKeys().filter((k) => k !== video(OWNER, OWN_ROW))).toEqual([]);
    });

    it("別の行 (他人の行) の id を指定した削除で、その行のキーが自分の行 id に縛られていても、呼び出した行 id と違えば消さない", async () => {
      // 認可は通った (管理者の代理など) が、DB にある行のキーが呼び出した行の id と違う
      useSupabase({
        video_path: video(OWNER, OWN_ROW),
        video_thumbnail_path: thumb(OWNER, OWN_ROW),
      });

      await route.handler(makeRequest(route.url(VICTIM_ROW)));

      expect(deletedKeys()).toEqual([]);
    });

    it("DB UPDATE が 0 行なら、規約外のキーでも R2 に触れず 409 (既存の不変条件と両立する)", async () => {
      useSupabase({ video_path: video(VICTIM, VICTIM_ROW), video_thumbnail_path: null }, { updateRows: [] });

      const res = await route.handler(makeRequest(route.url(OWN_ROW)));

      expect(res.status).toBe(409);
      expect(deleteVideosFromR2).not.toHaveBeenCalled();
    });
  });
});
