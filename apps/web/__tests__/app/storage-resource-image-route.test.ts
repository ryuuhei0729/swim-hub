// /api/storage/images/{practice,competition} の POST / DELETE の検証。
// 修正前は (1) 練習・大会の ID が本当に書ける相手のものかを見ず、(2) ファイル種別を
// クライアントの申告 (file.type) だけで判定し、(3) 他の管理者が置いた画像を消せなかった。
import { describe, it, expect, vi, beforeEach } from "vitest";

const authenticateApiRequest = vi.fn();
vi.mock("@/lib/auth-api", () => ({
  authenticateApiRequest: (...args: unknown[]) => authenticateApiRequest(...args),
}));
const isR2Enabled = vi.fn();
const uploadToR2 = vi.fn();
const deleteFromR2 = vi.fn();
vi.mock("@/lib/r2", () => ({
  isR2Enabled: (...args: unknown[]) => isR2Enabled(...args),
  uploadToR2: (...args: unknown[]) => uploadToR2(...args),
  deleteFromR2: (...args: unknown[]) => deleteFromR2(...args),
}));
const adminRemove = vi.fn();
vi.mock("@/lib/supabase-server", () => ({
  createAdminClient: () => ({ storage: { from: () => ({ remove: adminRemove }) } }),
}));

import { POST, DELETE } from "@/app/api/storage/images/practice/route";
import { POST as COMPETITION_POST } from "@/app/api/storage/images/competition/route";

const ME = "me";
const OTHER_ADMIN = "other-admin";
const TEAM = "team-1";

type Row = Record<string, unknown>;
function makeSupabase(db: Record<string, Row[]>) {
  const userRemove = vi.fn().mockResolvedValue({ error: null });
  const userUpload = vi.fn().mockResolvedValue({ error: null });
  const client = {
    from(table: string) {
      const filters: Record<string, unknown> = {};
      const builder: Record<string, unknown> = {};
      builder.select = () => builder;
      builder.eq = (c: string, v: unknown) => {
        filters[c] = v;
        return builder;
      };
      builder.maybeSingle = () =>
        Promise.resolve({
          data: (db[table] ?? []).find((r) => Object.entries(filters).every(([c, v]) => r[c] === v)) ?? null,
          error: null,
        });
      return builder;
    },
    storage: { from: () => ({ remove: userRemove, upload: userUpload }) },
  };
  return { client, userRemove, userUpload };
}

const WEBP = new Uint8Array([0x52, 0x49, 0x46, 0x46, 1, 2, 3, 4, 0x57, 0x45, 0x42, 0x50, 0, 0]);
const NOT_IMAGE = new TextEncoder().encode("<svg onload=alert(1)>");

function postRequest(bytes: Uint8Array, fields: Record<string, string>, type = "image/webp") {
  const file = { size: bytes.length, type, arrayBuffer: async () => bytes.buffer.slice(0) };
  return {
    formData: () =>
      Promise.resolve({ get: (key: string) => (key === "file" ? file : (fields[key] ?? null)) }),
  } as unknown as Parameters<typeof POST>[0];
}
const deleteRequest = (path: string) =>
  ({ url: `http://localhost/api/storage/images/practice?path=${encodeURIComponent(path)}` }) as unknown as Parameters<
    typeof DELETE
  >[0];

const baseDb = (): Record<string, Row[]> => ({
  practices: [
    { id: "mine", team_id: null, user_id: ME, image_paths: [] },
    { id: "someone-else", team_id: null, user_id: "x", image_paths: [] },
    { id: "team-practice", team_id: TEAM, user_id: OTHER_ADMIN, image_paths: [] },
  ],
  competitions: [{ id: "my-competition", team_id: null, user_id: ME, image_paths: [] }],
  team_memberships: [{ team_id: TEAM, user_id: ME, role: "admin", is_active: true }],
});

beforeEach(() => {
  vi.clearAllMocks();
  isR2Enabled.mockReturnValue(false);
  adminRemove.mockResolvedValue({ error: null });
});

describe("POST", () => {
  it("自分の個人練習には置ける", async () => {
    const { client, userUpload } = makeSupabase(baseDb());
    authenticateApiRequest.mockResolvedValue({ user: { id: ME }, supabase: client });
    const res = await POST(postRequest(WEBP, { practiceId: "mine" }));
    expect(res.status).toBe(200);
    expect(((await res.json()) as { path: string }).path).toMatch(/^me\/mine\/.+\.webp$/);
    expect(userUpload).toHaveBeenCalledTimes(1);
  });

  it("管理者は作成者でなくてもチーム練習に置ける", async () => {
    const { client } = makeSupabase(baseDb());
    authenticateApiRequest.mockResolvedValue({ user: { id: ME }, supabase: client });
    expect((await POST(postRequest(WEBP, { practiceId: "team-practice" }))).status).toBe(200);
  });

  it("他人の練習・存在しない ID には置けない", async () => {
    const { client, userUpload } = makeSupabase(baseDb());
    authenticateApiRequest.mockResolvedValue({ user: { id: ME }, supabase: client });
    expect((await POST(postRequest(WEBP, { practiceId: "someone-else" }))).status).toBe(403);
    expect((await POST(postRequest(WEBP, { practiceId: "made-up-id" }))).status).toBe(404);
    expect((await POST(postRequest(WEBP, { practiceId: "../mine" }))).status).toBe(400);
    expect(userUpload).not.toHaveBeenCalled();
  });

  it("申告が image/webp でも、中身が画像でなければ 400", async () => {
    const { client, userUpload } = makeSupabase(baseDb());
    authenticateApiRequest.mockResolvedValue({ user: { id: ME }, supabase: client });
    expect((await POST(postRequest(NOT_IMAGE, { practiceId: "mine" }, "image/webp"))).status).toBe(400);
    expect(userUpload).not.toHaveBeenCalled();
  });

  it("大会の API も ID を確かめる", async () => {
    const { client } = makeSupabase(baseDb());
    authenticateApiRequest.mockResolvedValue({ user: { id: ME }, supabase: client });
    expect((await COMPETITION_POST(postRequest(WEBP, { competitionId: "my-competition" }))).status).toBe(200);
    expect((await COMPETITION_POST(postRequest(WEBP, { competitionId: "nope" }))).status).toBe(404);
  });
});

describe("DELETE", () => {
  it("自分のファイルは本人のクライアントで消す", async () => {
    const { client, userRemove } = makeSupabase(baseDb());
    authenticateApiRequest.mockResolvedValue({ user: { id: ME }, supabase: client });
    expect((await DELETE(deleteRequest(`${ME}/mine/a.webp`))).status).toBe(200);
    expect(userRemove).toHaveBeenCalledWith([`${ME}/mine/a.webp`]);
    expect(adminRemove).not.toHaveBeenCalled();
  });

  it("他の管理者が置いた (image_paths から外した) チーム練習の画像は、管理者なら service_role で消す", async () => {
    const { client, userRemove } = makeSupabase(baseDb());
    authenticateApiRequest.mockResolvedValue({ user: { id: ME }, supabase: client });
    const path = `${OTHER_ADMIN}/team-practice/b.webp`;
    expect((await DELETE(deleteRequest(path))).status).toBe(200);
    expect(adminRemove).toHaveBeenCalledWith([path]);
    expect(userRemove).not.toHaveBeenCalled();
  });

  it("R2 のときは同じ判定のうえで R2 から消す", async () => {
    isR2Enabled.mockReturnValue(true);
    const { client } = makeSupabase(baseDb());
    authenticateApiRequest.mockResolvedValue({ user: { id: ME }, supabase: client });
    const path = `${OTHER_ADMIN}/team-practice/b.webp`;
    expect((await DELETE(deleteRequest(path))).status).toBe(200);
    expect(deleteFromR2).toHaveBeenCalledWith(`practice-images/${path}`);
  });

  it("管理者でない人は他人の画像を消せない", async () => {
    const db = baseDb();
    db.team_memberships = [{ team_id: TEAM, user_id: ME, role: "user", is_active: true }];
    const { client } = makeSupabase(db);
    authenticateApiRequest.mockResolvedValue({ user: { id: ME }, supabase: client });
    expect((await DELETE(deleteRequest(`${OTHER_ADMIN}/team-practice/b.webp`))).status).toBe(403);
    expect(adminRemove).not.toHaveBeenCalled();
  });
});
