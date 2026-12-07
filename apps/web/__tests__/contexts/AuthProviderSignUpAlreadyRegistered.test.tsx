/**
 * AuthProvider.signUp: 登録済みのメールアドレスで新規登録したとき
 *
 * Supabase は Confirm Email 有効時、登録済みメールでも error を返さず identities が空の user を返す
 * (確認メールも送られない)。mobile と同じく「登録済み」のエラーにする (swimhub-tasks#96)。
 *
 * AuthProvider.signOut (末尾の describe): 通常のログアウトは「この端末のこのアプリだけ」
 * (signOut({ scope: "local" })) にする (require-login トラック1 成功条件 10)。
 * useAuth を取り出す仕組みと Supabase のモックが同じなので、別ファイルにせずここに置く。
 */

import React from "react";
import { act, render } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { AuthContextType } from "@swim-hub/shared/types/auth";

const mocks = vi.hoisted(() => ({
  signUp: vi.fn(),
  signOut: vi.fn(
    async (_options?: { scope: string }): Promise<{ error: { message: string } | null }> => ({ error: null }),
  ),
  queryClear: vi.fn(),
  router: null as unknown,
}));

vi.mock("next-intl", () => {
  const t = (k: string) => k;
  return { useLocale: () => "ja", useTranslations: () => t };
});

vi.mock("@/lib/supabase", () => ({
  supabase: {
    auth: {
      onAuthStateChange: () => ({ data: { subscription: { unsubscribe: vi.fn() } } }),
      getSession: vi.fn().mockResolvedValue({ data: { session: null }, error: null }),
      signUp: mocks.signUp,
      signOut: mocks.signOut,
    },
  },
}));

vi.mock("next/navigation", () => {
  mocks.router = { refresh: vi.fn(), push: vi.fn(), replace: vi.fn() };
  return { useRouter: () => mocks.router };
});
vi.mock("@/hooks/useSubscription", () => {
  const value = { subscription: null, refreshSubscription: vi.fn() };
  return { useSubscription: () => value };
});
vi.mock("@/providers/QueryProvider", () => {
  const client = { clear: mocks.queryClear };
  return { getQueryClient: () => client };
});

import { AuthProvider, useAuth } from "@/contexts/AuthProvider";

function renderAuth(): { current: AuthContextType | null } {
  const ref: { current: AuthContextType | null } = { current: null };
  function Capture() {
    ref.current = useAuth();
    return null;
  }
  render(
    <AuthProvider>
      <Capture />
    </AuthProvider>,
  );
  return ref;
}

beforeEach(() => {
  mocks.signUp.mockReset();
  mocks.signOut.mockReset();
  mocks.signOut.mockResolvedValue({ error: null });
});

describe("AuthProvider.signUp", () => {
  it("identities が空の user が返ったら、登録済みのエラーを返す (確認メールは送られていない)", async () => {
    mocks.signUp.mockResolvedValue({
      data: { user: { id: "u1", identities: [] }, session: null },
      error: null,
    });
    const auth = renderAuth();

    let result: Awaited<ReturnType<AuthContextType["signUp"]>> | undefined;
    await act(async () => {
      result = await auth.current!.signUp("existing@example.com", "Test1234!", "名前", 0);
    });

    expect(result?.data).toBeNull();
    expect(result?.error).toMatchObject({ code: "user_already_exists", status: 422 });
    expect(result?.error?.message).toBe("User already registered");
  });

  it("identities がある user (新規登録) は従来どおり成功として返す", async () => {
    const user = { id: "u2", identities: [{ id: "i1" }] };
    mocks.signUp.mockResolvedValue({ data: { user, session: null }, error: null });
    const auth = renderAuth();

    let result: Awaited<ReturnType<AuthContextType["signUp"]>> | undefined;
    await act(async () => {
      result = await auth.current!.signUp("new@example.com", "Test1234!", "名前", 1, "2000-01-02");
    });

    expect(result?.error).toBeNull();
    expect(result?.data?.user).toBe(user);
    expect(mocks.signUp).toHaveBeenCalledWith(
      expect.objectContaining({
        options: expect.objectContaining({
          data: { name: "名前", gender: 1, birthday: "2000-01-02" },
        }),
      }),
    );
  });
});

describe("AuthProvider.signOut (require-login 成功条件 10)", () => {
  it("通常のログアウトは signOut({ scope: \"local\" }) を1回だけ呼び、global (引数なし) を呼ばない", async () => {
    const auth = renderAuth();

    let result: Awaited<ReturnType<AuthContextType["signOut"]>> | undefined;
    await act(async () => {
      result = await auth.current!.signOut();
    });

    expect(result?.error).toBeNull();
    expect(mocks.signOut.mock.calls).toEqual([[{ scope: "local" }]]);
    expect(mocks.signOut).not.toHaveBeenCalledWith(undefined);
    expect(mocks.signOut).not.toHaveBeenCalledWith({ scope: "global" });
  });

  it("ログアウト前にクライアントの状態 (クエリキャッシュ) を消す (従来どおり)", async () => {
    const auth = renderAuth();

    await act(async () => {
      await auth.current!.signOut();
    });

    expect(mocks.queryClear).toHaveBeenCalled();
  });

  it("signOut がエラーを返したらそのエラーを返し、global では呼び直さない", async () => {
    mocks.signOut.mockResolvedValue({ error: { message: "network" } });
    const auth = renderAuth();

    let result: Awaited<ReturnType<AuthContextType["signOut"]>> | undefined;
    await act(async () => {
      result = await auth.current!.signOut();
    });

    expect(result?.error).toMatchObject({ message: "network" });
    expect(mocks.signOut).toHaveBeenCalled();
    expect(mocks.signOut.mock.calls.every((c) => JSON.stringify(c) === JSON.stringify([{ scope: "local" }]))).toBe(
      true,
    );
  });
});
