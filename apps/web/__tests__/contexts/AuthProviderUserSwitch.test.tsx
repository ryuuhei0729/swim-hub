/**
 * AuthProvider: 別のユーザーでログインし直されたときに、ページごと読み直す
 *
 * ページ遷移のキャッシュ (next.config.mjs の staleTimes) に前のユーザーの画面が30秒残る。
 * 別のタブでログアウトして別のユーザーでログインした場合、このタブで router.refresh()
 * (今の画面だけ描画し直す) をしても、他の画面には前のユーザーの描画が残る。
 */

import React, { useEffect } from "react";
import { act, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Session } from "@supabase/supabase-js";

type Listener = (event: string, session: Session | null) => Promise<void> | void;

const mocks = vi.hoisted(() => ({
  listener: null as null | ((event: string, session: unknown) => Promise<void> | void),
  routerRefresh: vi.fn(),
  reload: vi.fn(),
  signOut: vi.fn(),
  // 本物の useRouter と同じく描画をまたいで同じオブジェクトを返す (毎回作ると effect が回り続ける)
  router: null as unknown,
}));

vi.mock("next-intl", () => {
  const t = (k: string) => k;
  return { useLocale: () => "ja", useTranslations: () => t };
});

vi.mock("@/lib/supabase", () => ({
  supabase: {
    auth: {
      onAuthStateChange: (cb: Listener) => {
        mocks.listener = cb as typeof mocks.listener;
        return { data: { subscription: { unsubscribe: vi.fn() } } };
      },
      signOut: mocks.signOut,
      getSession: vi.fn().mockResolvedValue({ data: { session: null }, error: null }),
    },
  },
}));

vi.mock("next/navigation", () => {
  mocks.router = { refresh: mocks.routerRefresh, push: vi.fn(), replace: vi.fn() };
  return { useRouter: () => mocks.router };
});
vi.mock("@/hooks/useSubscription", () => {
  const value = { subscription: null, refreshSubscription: vi.fn() };
  return { useSubscription: () => value };
});
vi.mock("@/providers/QueryProvider", () => {
  const client = { clear: vi.fn() };
  return { getQueryClient: () => client };
});

import { AuthProvider, useAuth } from "@/contexts/AuthProvider";

function session(userId: string): Session {
  return { user: { id: userId }, access_token: "t" } as unknown as Session;
}

const originalLocation = window.location;

beforeEach(() => {
  mocks.listener = null;
  mocks.routerRefresh.mockClear();
  mocks.reload.mockClear();
  Object.defineProperty(window, "location", {
    configurable: true,
    value: { pathname: "/ja/dashboard", reload: mocks.reload },
  });
});

afterEach(() => {
  Object.defineProperty(window, "location", { configurable: true, value: originalLocation });
});

async function emit(event: string, s: Session | null) {
  await act(async () => {
    await mocks.listener?.(event, s);
  });
}

describe("AuthProvider: ログインし直したユーザーが前と違うとき", () => {
  it("別のユーザーでログインし直されたら、ページごと読み直す", async () => {
    render(<AuthProvider>{null}</AuthProvider>);

    await emit("INITIAL_SESSION", session("user-a"));
    await emit("SIGNED_OUT", null);
    await emit("SIGNED_IN", session("user-b"));

    expect(mocks.reload).toHaveBeenCalledTimes(1);
  });

  it("同じユーザーのログインし直し (トークン更新・タブ復帰など) は従来どおり router.refresh() だけ", async () => {
    render(<AuthProvider>{null}</AuthProvider>);

    await emit("INITIAL_SESSION", session("user-a"));
    await emit("SIGNED_IN", session("user-a"));

    expect(mocks.reload).not.toHaveBeenCalled();
    expect(mocks.routerRefresh).toHaveBeenCalledTimes(1);
  });

  it("このタブで初めてのログイン (前のユーザーがいない) は従来どおり router.refresh() だけ", async () => {
    render(<AuthProvider>{null}</AuthProvider>);

    await emit("INITIAL_SESSION", null);
    await emit("SIGNED_IN", session("user-a"));

    expect(mocks.reload).not.toHaveBeenCalled();
    expect(mocks.routerRefresh).toHaveBeenCalledTimes(1);
  });

  it("ログイン画面にいるときは読み直さない (ログイン画面自身がページごと遷移する)", async () => {
    Object.defineProperty(window, "location", {
      configurable: true,
      value: { pathname: "/login", reload: mocks.reload },
    });
    render(<AuthProvider>{null}</AuthProvider>);

    await emit("INITIAL_SESSION", session("user-a"));
    await emit("SIGNED_IN", session("user-b"));

    expect(mocks.reload).not.toHaveBeenCalled();
  });
});

describe("AuthProvider: ログアウトの通知で今の画面を描画し直すか", () => {
  let signOut: ReturnType<typeof useAuth>["signOut"];
  const Grab = () => {
    const auth = useAuth();
    useEffect(() => {
      signOut = auth.signOut;
    }, [auth.signOut]);
    return null;
  };
  const setup = async () => {
    // 本物と同じく、通知を待ってから終わる
    mocks.signOut.mockImplementation(async () => {
      await mocks.listener?.("SIGNED_OUT", null);
      return { error: null };
    });
    render(
      <AuthProvider>
        <Grab />
      </AuthProvider>,
    );
    await emit("INITIAL_SESSION", session("user-a"));
  };

  it("ページごと移るログアウトでは描画し直さない (LP の前にログイン画面を見せない)", async () => {
    await setup();
    await act(async () => void (await signOut({ leavingPage: true })));
    expect(mocks.routerRefresh).not.toHaveBeenCalled();
    // LP に移り終わるまで、今の画面を覆ったままにする
    expect(screen.getByRole("status")).toBeInTheDocument();
  });

  it("それ以外のログアウトと、別のタブでのログアウトでは描画し直す", async () => {
    await setup();
    await act(async () => void (await signOut()));
    expect(screen.queryByRole("status")).toBeNull();
    expect(mocks.routerRefresh).toHaveBeenCalledTimes(1);
    await emit("SIGNED_OUT", null);
    expect(mocks.routerRefresh).toHaveBeenCalledTimes(2);
  });

  it("ページごと移るログアウトに失敗したら、その後の別のタブでのログアウトでは描画し直す", async () => {
    await setup();
    mocks.signOut.mockResolvedValue({ error: { message: "network" } });
    await act(async () => void (await signOut({ leavingPage: true })));
    // 失敗したら覆いを外し、元の画面に戻す
    expect(screen.queryByRole("status")).toBeNull();
    await emit("SIGNED_OUT", null);
    expect(mocks.routerRefresh).toHaveBeenCalledTimes(1);
  });
});
