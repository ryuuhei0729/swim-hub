/**
 * FocusPointAPI のメモの正規化・一覧取得・エラーの扱い (focusPoints.test.ts の補完)。
 *
 * 固定する観点:
 *  - メモは前後の空白を落として保存し、空になったら null。更新でも同じ
 *  - message を持たないエラーは上限超えと見なさず、そのまま投げる
 *  - 一覧は古い順に取り、エラーは投げ、data が null なら空配列
 *  - 更新・削除の Supabase エラーは投げる
 */
import { describe, expect, it, vi } from "vitest";
import { createMockSupabaseClient } from "../../__mocks__/supabase";
import { FocusPointAPI, isFocusPointLimitError } from "../../api/focusPoints";

const DB_ERROR = { code: "42501", message: "permission denied" };

/** insert/update(...).eq?().select().single() のチェイン */
function writeChain(response: { data: unknown; error: unknown }) {
  const single = vi.fn().mockResolvedValue(response);
  const select = vi.fn(() => ({ single }));
  const eq = vi.fn(() => ({ select }));
  const insert = vi.fn((_values: Record<string, unknown>) => ({ select }));
  const update = vi.fn((_values: Record<string, unknown>) => ({ eq }));
  return { builder: { insert, update }, insert, update };
}

function apiWith(builder: unknown) {
  const client = createMockSupabaseClient({ userId: "user-1" });
  client.from = vi.fn(() => builder) as unknown as typeof client.from;
  return { api: new FocusPointAPI(client), client };
}

describe("FocusPointAPI: メモの正規化", () => {
  it("作成: 空白以外を含むメモは前後の空白だけ落として保存する", async () => {
    const chain = writeChain({ data: { id: "fp-1" }, error: null });
    await apiWith(chain.builder).api.createFocusPoint({ title: "キック", note: "  6ビートを意識 \n" });
    expect(chain.insert).toHaveBeenCalledWith({ user_id: "user-1", title: "キック", note: "6ビートを意識" });
  });

  it("更新: メモを渡したら正規化して送る (空白だけなら null)。渡していない項目は送らない", async () => {
    const chain = writeChain({ data: { id: "fp-1" }, error: null });
    const { api } = apiWith(chain.builder);

    await api.updateFocusPoint("fp-1", { note: " 肘を立てる " });
    await api.updateFocusPoint("fp-1", { note: "   " });

    expect(chain.update).toHaveBeenNthCalledWith(1, { note: "肘を立てる" });
    expect(chain.update).toHaveBeenNthCalledWith(2, { note: null });
  });
});

describe("FocusPointAPI: エラーの扱い", () => {
  it("message を持たないエラーは上限超えに置き換えずそのまま投げる", async () => {
    const noMessage = { code: "P0001" };
    const chain = writeChain({ data: null, error: noMessage });
    const error = await apiWith(chain.builder).api.setStatus("fp-1", "active").catch((e) => e);
    expect(error).toBe(noMessage);
    expect(isFocusPointLimitError(error)).toBe(false);
  });

  it("更新の Supabase エラーは投げる", async () => {
    const chain = writeChain({ data: null, error: DB_ERROR });
    await expect(apiWith(chain.builder).api.updateFocusPoint("fp-1", { title: "x" })).rejects.toBe(DB_ERROR);
  });

  it("削除の Supabase エラーは 0 行のエラーにせず元のエラーを投げる", async () => {
    const select = vi.fn().mockResolvedValue({ data: null, error: DB_ERROR });
    const builder = { delete: vi.fn(() => ({ eq: vi.fn(() => ({ select })) })) };
    await expect(apiWith(builder).api.deleteFocusPoint("fp-1")).rejects.toBe(DB_ERROR);
  });
});

describe("FocusPointAPI.getFocusPoints", () => {
  const listBuilder = (response: { data: unknown; error: unknown }) => {
    const order = vi.fn().mockResolvedValue(response);
    const select = vi.fn(() => ({ order }));
    return { builder: { select }, select, order };
  };

  it("全件を作成の古い順に取る", async () => {
    const rows = [{ id: "a" }, { id: "b" }];
    const list = listBuilder({ data: rows, error: null });
    const { api, client } = apiWith(list.builder);

    await expect(api.getFocusPoints()).resolves.toEqual(rows);
    expect(client.from).toHaveBeenCalledWith("focus_points");
    expect(list.order).toHaveBeenCalledWith("created_at", { ascending: true });
  });

  it("エラーは投げる / data が null なら空配列", async () => {
    await expect(apiWith(listBuilder({ data: null, error: DB_ERROR }).builder).api.getFocusPoints()).rejects.toBe(
      DB_ERROR,
    );
    await expect(apiWith(listBuilder({ data: null, error: null }).builder).api.getFocusPoints()).resolves.toEqual([]);
  });
});
