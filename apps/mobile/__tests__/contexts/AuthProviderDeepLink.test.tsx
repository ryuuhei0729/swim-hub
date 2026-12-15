/**
 * AuthProvider — ディープリンクハンドラ ユニットテスト
 *
 * Sprint Contract: メール確認リンクのディープリンク復帰修正
 *
 * 検証観点:
 * 2026-12-11 F6 (SPRINT-CONTRACT.md F6、PM 裁定 D4) で `#access_token` を setSession する経路を削除した。
 * それまで setSession を前提にしていた DLH-01/02/07/09/10/11/13 は、token_hash (verifyOtp) と
 * PKCE (exchangeCodeForSession) の経路で同じ観点を見る形に書き換えてある。
 *
 * [DLH-01] cold start — Linking.getInitialURL() の token_hash リンクで verifyOtp が呼ばれる (未ログイン)
 * [DLH-02] warm start — Linking.addEventListener "url" イベントの token_hash リンクで verifyOtp が呼ばれる
 * [DLH-03] cleanup — unmount 時に Linking subscription が remove される
 * [DLH-04] oauthSessionGuard — active=true のとき setSession が呼ばれない
 * [DLH-05] error 経路 — URL に #error= が含まれるとき Alert が表示され setSession は呼ばれない
 * [DLH-06] tokens missing 経路 — access_token/refresh_token なしのとき Alert が表示される
 * [DLH-07] verifyOtp error — verifyOtp が error を返すとき Alert が表示される
 * [DLH-08] 無関係 URL は無視される
 * [DLH-09] getInitialURL reject — Promise が reject してもクラッシュしない
 *
 * --- Round2 (Reviewer Critical #2 対応): カレンダー連携コールドスタート復旧 統合テスト ---
 * [DLH-10] (F6 で反転) フラグあり + flow=calendar-connect でも、フラグメントのトークン
 *          (#access_token・provider_refresh_token) では setSession も保存 API も呼ばない
 * [DLH-11] (F6 で反転) フラグあり(TTL内) のメール確認のフラグメント URL でも setSession しない
 * [DLH-12] token 欠落 — 永続フラグあり + flow=calendar-connect だが refresh_token なし
 *          → googleCalendarPermissionDenied の Alert が表示され、保存 API は呼ばれない
 * [DLH-13] 保存 API 失敗 (PKCE) — 正常復旧条件は揃うが saveGoogleCalendarRefreshToken が失敗を返す
 *          → エラー Alert が表示され、リトライやフラグ復活は起きない (再度 consume しても false)
 * [DLH-14] Warning3 — 復旧中の #error= コールバックは googleCalendarPermissionDenied を表示し、
 *          フラグが無い通常のメール確認の #error= は従来どおり tokenExpired を表示する (回帰防止)
 *
 * --- Round3 (Reviewer 指摘: C-5 PKCE の code 交換ロジックが0件だった穴) ---
 * [DLH-15] PKCE 正常復旧 — 永続フラグあり + flow=calendar-connect + code (PKCE) あり
 *          → exchangeCodeForSession が呼ばれ、provider_refresh_token 付きセッションなら
 *          saveGoogleCalendarRefreshToken が呼ばれ成功 Alert が表示される
 * [DLH-16] PKCE 最大リスク — exchangeCodeForSession が成功しても provider_refresh_token が
 *          セッションに含まれない場合、saveGoogleCalendarRefreshToken を呼ばずサイレントに
 *          スキップせず googleCalendarPermissionDenied の Alert を出す
 * [DLH-17] PKCE エラー経路 — exchangeCodeForSession が error を返す (code_verifier 欠落等) 場合、
 *          setSession は呼ばれず Alert が表示される (カレンダー復旧中か否かでメッセージが変わる)
 * [DLH-18] PKCE 通常メール確認 (回帰) — flow=calendar-connect が無い通常の code コールバックは
 *          exchangeCodeForSession のみ呼ばれ、カレンダー関連の Alert / API 呼び出しは発生しない
 *
 * --- 2026-12-11 F6 ログイン CSRF (細工したリンクで確認なしに別アカウントへ切り替わる) ---
 * [F6-1] ログイン中 (supabase.auth.getSession() にセッションあり) に token_hash のリンクが来たら
 *        verifyOtp を呼ばず「ログイン中です」の Alert (auth.deepLinkAlreadyLoggedIn) を出す。
 *        判定は React の state ではなく getSession で行う。断ったリンクはログアウト後に開き直せる
 * [F6-2] 未ログインなら従来どおり verifyOtp する (signup・email_change・magiclink)。recovery は対象外のまま
 * [F6-3] `#access_token=…&refresh_token=…` を開いても、ログイン中・未ログインとも setSession しない
 * [F6-4] `?code` (Google/Apple の PKCE) はログイン中でも従来どおり exchangeCodeForSession する
 * [F6-6] auth.deepLinkAlreadyLoggedIn.{title,message} が5言語すべてにある
 */

import React from "react";
import { describe, it, vi, beforeEach, expect } from "vitest";
import { render, act } from "@testing-library/react";
import AsyncStorage from "@react-native-async-storage/async-storage";

// expo-auth-session が expo-modules-core の CodedError を必要とするが、
// vitest.setup.ts のモックに含まれていない。ここで補完する。
vi.mock("expo-modules-core", async (importOriginal) => {
  const actual = await importOriginal<typeof import("expo-modules-core")>();
  class CodedError extends Error {
    code: string;
    constructor(code: string, message: string) {
      super(message);
      this.code = code;
    }
  }
  return { ...actual, CodedError };
});

// expo-auth-session を stub (AuthProvider → google-auth.ts → makeRedirectUri)
vi.mock("expo-auth-session", () => ({
  makeRedirectUri: vi.fn(
    ({ native }: { native?: string }) => native ?? "swimhub://auth/callback",
  ),
  ResponseType: { Token: "token", Code: "code" },
}));

// expo-web-browser (useGoogleAuth / IdentityLinkSettings が import)
vi.mock("expo-web-browser", () => ({
  maybeCompleteAuthSession: vi.fn(),
  openAuthSessionAsync: vi.fn(),
}));

// ---- vi.hoisted: モック関数を事前定義 ----------------------------------------

const mocks = vi.hoisted(() => {
  // Linking イベントハンドラを捕捉する仕組み
  let linkingUrlHandler: ((event: { url: string }) => void) | null = null;
  let initialUrl: string | null = null;
  const linkingSubscriptionRemove = vi.fn();

  return {
    // Linking
    getInitialURL: vi.fn(async () => initialUrl),
    addEventListener: vi.fn((_event: string, handler: (e: { url: string }) => void) => {
      linkingUrlHandler = handler;
      return { remove: linkingSubscriptionRemove };
    }),
    fireLinkingUrl: (url: string) => {
      linkingUrlHandler?.({ url });
    },
    setInitialUrl: (url: string | null) => {
      initialUrl = url;
    },
    linkingSubscriptionRemove,

    // Alert
    alertFn: vi.fn(),

    // supabase auth
    setSession: vi.fn(),
    verifyOtp: vi.fn(),
    exchangeCodeForSession: vi.fn(),
    onAuthStateChange: vi.fn(),
    getSession: vi.fn(),
    fromFn: vi.fn(),

    // RevenueCat
    initRevenueCat: vi.fn(),
    loginRevenueCat: vi.fn(),
    logoutRevenueCat: vi.fn(),
    addCustomerInfoListener: vi.fn(() => () => {}),

    // QueryProvider
    getQueryClient: vi.fn(() => ({ clear: vi.fn(), invalidateQueries: vi.fn() })),

    // oauthSessionGuard (mutable)
    oauthGuardActive: false as boolean,

    // Googleカレンダー連携復旧 (Round2)
    saveGoogleCalendarRefreshToken: vi.fn(),
  };
});

// ---- モック設定 ---------------------------------------------------------------

// react-native: vitest.config.ts の alias で __mocks__/react-native.ts に向いているが、
// vi.mock() factory は alias より優先されるので上書きできる。
// Linking がないため、ここで追加する。
vi.mock("react-native", async () => {
  // __mocks__/react-native.ts の内容を importOriginal で取得
  const actual = await vi.importActual<Record<string, unknown>>("react-native");
  return {
    ...actual,
    Alert: { alert: mocks.alertFn },
    Linking: {
      getInitialURL: mocks.getInitialURL,
      addEventListener: mocks.addEventListener,
    },
  };
});

vi.mock("@/lib/supabase", () => ({
  supabase: {
    auth: {
      setSession: mocks.setSession,
      verifyOtp: mocks.verifyOtp,
      exchangeCodeForSession: mocks.exchangeCodeForSession,
      onAuthStateChange: mocks.onAuthStateChange,
      getSession: mocks.getSession,
    },
    from: mocks.fromFn,
  },
}));

vi.mock("@/lib/google-auth", async () => {
  const actual = await vi.importActual<typeof import("@/lib/google-auth")>("@/lib/google-auth");
  return {
    ...actual,
    getRedirectUri: vi.fn(() => "swimhub://auth/callback"),
    // oauthSessionGuard の active は mocks.oauthGuardActive に委譲
    get oauthSessionGuard() {
      return {
        get active() {
          return mocks.oauthGuardActive;
        },
        set active(v: boolean) {
          mocks.oauthGuardActive = v;
        },
      };
    },
  };
});

vi.mock("@/lib/google-calendar-api", () => ({
  saveGoogleCalendarRefreshToken: mocks.saveGoogleCalendarRefreshToken,
}));

vi.mock("@/lib/revenucat", () => ({
  initRevenueCat: mocks.initRevenueCat,
  loginRevenueCat: mocks.loginRevenueCat,
  logoutRevenueCat: mocks.logoutRevenueCat,
  addCustomerInfoListener: mocks.addCustomerInfoListener,
}));

vi.mock("@/providers/QueryProvider", () => ({
  getQueryClient: mocks.getQueryClient,
  clearQueryCache: () => mocks.getQueryClient().clear(),
  bindQueryCacheOwner: vi.fn(),
}));

// ---- インポート（モック設定後に行う）------------------------------------------

import { AuthProvider } from "@/contexts/AuthProvider";
import ja from "@apps/shared/messages/ja.json";
import en from "@apps/shared/messages/en.json";
import de from "@apps/shared/messages/de.json";
import zh from "@apps/shared/messages/zh.json";
import ko from "@apps/shared/messages/ko.json";

// ---- ヘルパー -----------------------------------------------------------------

function setupImmediateInitialSession(
  session: unknown = { user: { id: "uid-1" }, access_token: "tok" },
) {
  mocks.onAuthStateChange.mockImplementation(
    (cb: (event: string, session: unknown) => void) => {
      cb("INITIAL_SESSION", session);
      return { data: { subscription: { unsubscribe: vi.fn() } } };
    },
  );

  mocks.fromFn.mockReturnValue({
    select: vi.fn().mockReturnThis(),
    eq: vi.fn().mockReturnThis(),
    single: vi.fn().mockResolvedValue({
      data: { onboarding_completed: true },
      error: null,
    }),
    update: vi.fn().mockReturnValue({
      eq: vi.fn().mockResolvedValue({ error: null }),
    }),
  });
}

function renderAuthProvider() {
  return render(<AuthProvider><div /></AuthProvider>);
}

// ---- テスト本体 ---------------------------------------------------------------

// AsyncStorage.getItem のモックをキーごとに振り分ける。
// AuthProvider はオンボーディング状態のキャッシュ (lib/onboardingCache.ts) も AsyncStorage から
// 読むため、「次の getItem 1回」に値を積む mockResolvedValueOnce だと、カレンダー連携フラグ用の
// 値をオンボーディングの読み込みが先に消費してしまう。フラグのキーにだけ値を返す。
const CALENDAR_CONNECT_PENDING_KEY = "swimhub:googleCalendarConnectPending";
let calendarPendingQueue: (string | null)[] = [];
function queueCalendarPendingFlag(...values: (string | null)[]): void {
  calendarPendingQueue.push(...values);
}
beforeEach(() => {
  calendarPendingQueue = [];
  vi.mocked(AsyncStorage.getItem).mockImplementation(async (key: string) =>
    key === CALENDAR_CONNECT_PENDING_KEY ? (calendarPendingQueue.shift() ?? null) : null,
  );
  // 既定は未ログイン (getSession にセッション無し)。F6 のログイン中の判定は getSession で行う
  mocks.getSession.mockResolvedValue({ data: { session: null }, error: null });
  mocks.verifyOtp.mockResolvedValue({ data: { session: null, user: null }, error: null });
});

describe("[DLH-01] cold start — getInitialURL の token_hash リンクで verifyOtp を呼ぶ (未ログイン)", () => {
  beforeEach(() => {
    mocks.oauthGuardActive = false;
    setupImmediateInitialSession(null);
  });

  it("token_hash を持つ initial URL で verifyOtp が呼ばれる", async () => {
    mocks.setInitialUrl("swimhub://auth/callback?token_hash=th-cold&type=signup");

    await act(async () => {
      renderAuthProvider();
      // getInitialURL の promise chain を消化
      await new Promise((r) => setTimeout(r, 0));
    });

    expect(mocks.verifyOtp).toHaveBeenCalledTimes(1);
    expect(mocks.verifyOtp).toHaveBeenCalledWith({ type: "signup", token_hash: "th-cold" });
  });

  it("initial URL が null のときは verifyOtp も setSession も呼ばれない", async () => {
    mocks.setInitialUrl(null);

    await act(async () => {
      renderAuthProvider();
      await new Promise((r) => setTimeout(r, 0));
    });

    expect(mocks.verifyOtp).not.toHaveBeenCalled();
    expect(mocks.setSession).not.toHaveBeenCalled();
  });
});

describe("[DLH-02] warm start — addEventListener 'url' イベントの token_hash リンクで verifyOtp を呼ぶ", () => {
  beforeEach(() => {
    mocks.oauthGuardActive = false;
    mocks.setInitialUrl(null);
    setupImmediateInitialSession(null);
  });

  it("warm link イベントで token_hash があれば verifyOtp が呼ばれる", async () => {
    const callbackUrl = "swimhub://auth/callback?token_hash=th-warm&type=email_change";

    await act(async () => {
      renderAuthProvider();
      await new Promise((r) => setTimeout(r, 0));
    });

    await act(async () => {
      mocks.fireLinkingUrl(callbackUrl);
      await new Promise((r) => setTimeout(r, 0));
    });

    expect(mocks.verifyOtp).toHaveBeenCalledTimes(1);
    expect(mocks.verifyOtp).toHaveBeenCalledWith({ type: "email_change", token_hash: "th-warm" });
  });
});

describe("[DLH-03] cleanup — unmount 時に Linking subscription が remove される", () => {
  beforeEach(() => {
    mocks.oauthGuardActive = false;
    mocks.setInitialUrl(null);
    setupImmediateInitialSession();
  });

  it("unmount すると addEventListener の remove が呼ばれる", async () => {
    let unmount: () => void;

    await act(async () => {
      const result = renderAuthProvider();
      unmount = result.unmount;
      await new Promise((r) => setTimeout(r, 0));
    });

    act(() => {
      unmount();
    });

    expect(mocks.linkingSubscriptionRemove).toHaveBeenCalled();
  });
});

describe("[DLH-04] oauthSessionGuard — active=true のとき setSession が呼ばれない", () => {
  beforeEach(() => {
    // テスト間汚染を防ぐため、各テスト前に guard を明示的に false にリセット
    mocks.oauthGuardActive = false;
    mocks.setInitialUrl(null);
    setupImmediateInitialSession({ user: { id: "uid-1" }, access_token: "tok" });
  });

  it("oauthSessionGuard.active が true のときは warm link でも setSession が呼ばれない", async () => {
    mocks.oauthGuardActive = true;

    await act(async () => {
      renderAuthProvider();
      await new Promise((r) => setTimeout(r, 0));
    });

    await act(async () => {
      mocks.fireLinkingUrl(
        "swimhub://auth/callback#access_token=at-oauth&refresh_token=rt-oauth",
      );
      await new Promise((r) => setTimeout(r, 0));
    });

    expect(mocks.setSession).not.toHaveBeenCalled();
  });
});

describe("[DLH-05] error 経路 — URL に #error= があるとき Alert が表示され setSession は呼ばれない", () => {
  beforeEach(() => {
    mocks.oauthGuardActive = false;
    mocks.setInitialUrl(null);
    setupImmediateInitialSession();
  });

  it("error フラグメントの URL では Alert.alert が呼ばれる", async () => {
    await act(async () => {
      renderAuthProvider();
      await new Promise((r) => setTimeout(r, 0));
    });

    await act(async () => {
      mocks.fireLinkingUrl("swimhub://auth/callback#error=access_denied");
      await new Promise((r) => setTimeout(r, 0));
    });

    expect(mocks.alertFn).toHaveBeenCalled();
    expect(mocks.setSession).not.toHaveBeenCalled();
  });

  it("error フラグメントの URL では Alert の第2引数に tokenExpired メッセージが含まれる", async () => {
    await act(async () => {
      renderAuthProvider();
      await new Promise((r) => setTimeout(r, 0));
    });

    await act(async () => {
      mocks.fireLinkingUrl("swimhub://auth/callback#error=otp_expired");
      await new Promise((r) => setTimeout(r, 0));
    });

    expect(mocks.alertFn).toHaveBeenCalled();
    const [, message] = mocks.alertFn.mock.calls[0] as [string, string];
    // i18n モックが ja.json を返すので「認証トークンの有効期限が切れました」
    expect(message).toContain("有効期限");
  });
});

describe("[DLH-06] tokens missing 経路 — access_token なし refresh_token なし で Alert", () => {
  beforeEach(() => {
    mocks.oauthGuardActive = false;
    mocks.setInitialUrl(null);
    setupImmediateInitialSession();
  });

  it("access_token が空文字のとき Alert が呼ばれ setSession は呼ばれない", async () => {
    await act(async () => {
      renderAuthProvider();
      await new Promise((r) => setTimeout(r, 0));
    });

    await act(async () => {
      // isEmailAuthCallback は access_token キーの存在で通過する (値は問わない)
      // extractTokensFromUrl は "" を返し、"" は falsy → tokensNotReceived 分岐
      mocks.fireLinkingUrl("swimhub://auth/callback#access_token=");
      await new Promise((r) => setTimeout(r, 0));
    });

    expect(mocks.alertFn).toHaveBeenCalled();
    expect(mocks.setSession).not.toHaveBeenCalled();
  });
});

describe("[DLH-07] verifyOtp error — verifyOtp が error を返すとき Alert が表示される", () => {
  beforeEach(() => {
    mocks.oauthGuardActive = false;
    mocks.setInitialUrl(null);
    mocks.verifyOtp.mockResolvedValue({ data: { session: null, user: null }, error: { message: "Token has expired or is invalid" } });
    setupImmediateInitialSession(null);
  });

  it("verifyOtp が error を返すとき Alert.alert が呼ばれる", async () => {
    await act(async () => {
      renderAuthProvider();
      await new Promise((r) => setTimeout(r, 0));
    });

    await act(async () => {
      mocks.fireLinkingUrl("swimhub://auth/callback?token_hash=th-bad&type=signup");
      await new Promise((r) => setTimeout(r, 0));
    });

    expect(mocks.verifyOtp).toHaveBeenCalledTimes(1);
    expect(mocks.alertFn).toHaveBeenCalled();
    const [, message] = mocks.alertFn.mock.calls[0] as [string, string];
    // auth.supabaseErrors.invalidToken = 「認証トークンが無効です」
    expect(message).toContain("無効");
  });
});

describe("[DLH-08] 無関係 URL は無視される", () => {
  beforeEach(() => {
    mocks.oauthGuardActive = false;
    mocks.setInitialUrl(null);
    setupImmediateInitialSession();
  });

  it("https:// の URL は setSession も Alert も呼ばない", async () => {
    await act(async () => {
      renderAuthProvider();
      await new Promise((r) => setTimeout(r, 0));
    });

    await act(async () => {
      mocks.fireLinkingUrl(
        "https://swim-hub.app/auth/callback#access_token=at&refresh_token=rt",
      );
      await new Promise((r) => setTimeout(r, 0));
    });

    expect(mocks.setSession).not.toHaveBeenCalled();
    expect(mocks.alertFn).not.toHaveBeenCalled();
  });

  it("swimhub:// だが /auth/callback でない URL は無視される", async () => {
    await act(async () => {
      renderAuthProvider();
      await new Promise((r) => setTimeout(r, 0));
    });

    await act(async () => {
      mocks.fireLinkingUrl("swimhub://practice/123");
      await new Promise((r) => setTimeout(r, 0));
    });

    expect(mocks.setSession).not.toHaveBeenCalled();
    expect(mocks.alertFn).not.toHaveBeenCalled();
  });
});

describe("[DLH-09] getInitialURL reject — Promise が reject してもクラッシュしない", () => {
  beforeEach(() => {
    mocks.oauthGuardActive = false;
    setupImmediateInitialSession(null);
  });

  it("getInitialURL が reject しても setSession / Alert は呼ばれず、アプリがクラッシュしない", async () => {
    // Linking.getInitialURL の Promise を reject させる (ネットワーク/権限エラー想定)
    mocks.getInitialURL.mockRejectedValueOnce(new Error("Linking unavailable"));

    await act(async () => {
      renderAuthProvider();
      await new Promise((r) => setTimeout(r, 0));
    });

    // reject は .catch() で握り潰されるので setSession / Alert は呼ばれない
    expect(mocks.setSession).not.toHaveBeenCalled();
    expect(mocks.alertFn).not.toHaveBeenCalled();
  });

  it("getInitialURL が reject した後も warm link は正常に動作する", async () => {
    mocks.getInitialURL.mockRejectedValueOnce(new Error("Linking unavailable"));

    await act(async () => {
      renderAuthProvider();
      await new Promise((r) => setTimeout(r, 0));
    });

    // reject 後でも warm link ハンドラは動作する (未ログインの token_hash リンク)
    await act(async () => {
      mocks.fireLinkingUrl("swimhub://auth/callback?token_hash=th-after-reject&type=signup");
      await new Promise((r) => setTimeout(r, 0));
    });

    expect(mocks.verifyOtp).toHaveBeenCalledWith({ type: "signup", token_hash: "th-after-reject" });
  });
});

// =============================================================================
// Round2: Googleカレンダー連携コールドスタート復旧 統合テスト
// (Reviewer Critical #2 — 誤爆判定を「永続フラグ AND (flow クエリ OR provider_refresh_token)」
//  に強化したことの検証。AsyncStorage のデフォルトモックは getItem→null のため、
//  「フラグあり」を再現するケースでは明示的に mockResolvedValueOnce で上書きする)
// =============================================================================

describe("[DLH-10] (F6 で反転) フラグあり + flow=calendar-connect でも、フラグメントのトークンでは復旧しない", () => {
  beforeEach(() => {
    mocks.oauthGuardActive = false;
    mocks.setInitialUrl(null);
    mocks.setSession.mockResolvedValue({ error: null });
    mocks.saveGoogleCalendarRefreshToken.mockResolvedValue({ success: true });
    setupImmediateInitialSession();
  });

  it("#access_token・provider_refresh_token のリンクでは setSession も保存 API も呼ばれない (復旧は PKCE の DLH-15 だけ)", async () => {
    // 永続フラグが「有効期限内」で存在する状態を再現する
    queueCalendarPendingFlag(String(Date.now()));

    await act(async () => {
      renderAuthProvider();
      await new Promise((r) => setTimeout(r, 0));
    });

    await act(async () => {
      mocks.fireLinkingUrl(
        "swimhub://auth/callback?flow=calendar-connect#access_token=at-recover&refresh_token=rt-recover&provider_refresh_token=prt-recover",
      );
      await new Promise((r) => setTimeout(r, 0));
    });

    expect(mocks.setSession).not.toHaveBeenCalled();
    expect(mocks.saveGoogleCalendarRefreshToken).not.toHaveBeenCalled();
  });
});

describe("[DLH-11] 誤爆防止 — フラグあり(TTL内) だが無関係なメール確認 URL", () => {
  beforeEach(() => {
    mocks.oauthGuardActive = false;
    mocks.setInitialUrl(null);
    mocks.setSession.mockResolvedValue({ error: null });
    setupImmediateInitialSession();
  });

  it("(F6 で反転) フラグメントのトークンのメール確認 URL では setSession せず、復旧処理にも入らない", async () => {
    // 別の中断済みカレンダー連携から残った、TTL内の永続フラグを再現する
    queueCalendarPendingFlag(String(Date.now()));

    await act(async () => {
      renderAuthProvider();
      await new Promise((r) => setTimeout(r, 0));
    });

    await act(async () => {
      mocks.fireLinkingUrl(
        "swimhub://auth/callback#access_token=at-mail&refresh_token=rt-mail",
      );
      await new Promise((r) => setTimeout(r, 0));
    });

    expect(mocks.setSession).not.toHaveBeenCalled();
    expect(mocks.saveGoogleCalendarRefreshToken).not.toHaveBeenCalled();
  });
});

describe("[DLH-12] token 欠落 — フラグあり + flow=calendar-connect だが refresh_token なし", () => {
  beforeEach(() => {
    mocks.oauthGuardActive = false;
    mocks.setInitialUrl(null);
    setupImmediateInitialSession();
  });

  it("googleCalendarPermissionDenied の Alert が表示され、保存 API は呼ばれない", async () => {
    queueCalendarPendingFlag(String(Date.now()));

    await act(async () => {
      renderAuthProvider();
      await new Promise((r) => setTimeout(r, 0));
    });

    await act(async () => {
      // access_token はあるが refresh_token が無いため setSession 分岐に入らない
      mocks.fireLinkingUrl("swimhub://auth/callback?flow=calendar-connect#access_token=at-only");
      await new Promise((r) => setTimeout(r, 0));
    });

    expect(mocks.setSession).not.toHaveBeenCalled();
    expect(mocks.saveGoogleCalendarRefreshToken).not.toHaveBeenCalled();
    expect(mocks.alertFn).toHaveBeenCalled();
    const [, message] = mocks.alertFn.mock.calls[0] as [string, string];
    // auth.mobile.googleCalendarPermissionDenied (ja.json 実値)
    expect(message).toContain("Googleカレンダーのアクセス権限が取得できませんでした");
  });
});

describe("[DLH-13] 保存 API 失敗 (PKCE) — エラー Alert のみでリトライ・フラグ復活が無い", () => {
  beforeEach(() => {
    mocks.oauthGuardActive = false;
    mocks.setInitialUrl(null);
    setupImmediateInitialSession();
    mocks.exchangeCodeForSession.mockResolvedValue({
      data: { session: { access_token: "at-fail", provider_refresh_token: "prt-fail" } },
      error: null,
    });
  });

  it("保存 API が失敗を返すとローカライズ済みエラー Alert が表示される (POST は1回のみ)", async () => {
    queueCalendarPendingFlag(String(Date.now()));
    mocks.saveGoogleCalendarRefreshToken.mockResolvedValueOnce({
      success: false,
      error: "quota exceeded for calendar api",
    });

    await act(async () => {
      renderAuthProvider();
      await new Promise((r) => setTimeout(r, 0));
    });

    await act(async () => {
      mocks.fireLinkingUrl("swimhub://auth/callback?flow=calendar-connect&code=dlh13-code-1");
      await new Promise((r) => setTimeout(r, 0));
    });

    expect(mocks.saveGoogleCalendarRefreshToken).toHaveBeenCalledTimes(1);
    expect(mocks.saveGoogleCalendarRefreshToken).toHaveBeenCalledWith("at-fail", "prt-fail");
    expect(mocks.alertFn).toHaveBeenCalledTimes(1);
    const [title, message] = mocks.alertFn.mock.calls[0] as [string, string];
    expect(title).toBe("エラー");
    // localizeAuthError が未知のメッセージを genericWithDetail 経由でラップする
    expect(message).toBe("認証エラーが発生しました: quota exceeded for calendar api");
  });

  it("フラグは consume 済みのため、直後に無関係なディープリンクが来ても復旧処理は再発火しない", async () => {
    queueCalendarPendingFlag(
      String(Date.now()), // 1回目 (このテストの復旧フロー)
      null, // 2回目以降はフラグ無し (consume 済み)
    );
    mocks.saveGoogleCalendarRefreshToken.mockResolvedValueOnce({
      success: false,
      error: "quota exceeded for calendar api",
    });

    await act(async () => {
      renderAuthProvider();
      await new Promise((r) => setTimeout(r, 0));
    });

    await act(async () => {
      mocks.fireLinkingUrl("swimhub://auth/callback?flow=calendar-connect&code=dlh13-code-2");
      await new Promise((r) => setTimeout(r, 0));
    });
    expect(mocks.saveGoogleCalendarRefreshToken).toHaveBeenCalledTimes(1);

    mocks.alertFn.mockClear();
    mocks.saveGoogleCalendarRefreshToken.mockClear();

    await act(async () => {
      // 通常のログインのコールバック (flow なしの code) が直後に届いても、フラグは既に消費済みなので
      // カレンダー復旧処理は再実行されない
      mocks.fireLinkingUrl("swimhub://auth/callback?code=dlh13-code-later");
      await new Promise((r) => setTimeout(r, 0));
    });

    expect(mocks.saveGoogleCalendarRefreshToken).not.toHaveBeenCalled();
    expect(mocks.alertFn).not.toHaveBeenCalled();
  });
});

describe("[DLH-14] Warning3 — 復旧中に #error= が付いたコールバックを受けた場合", () => {
  beforeEach(() => {
    mocks.oauthGuardActive = false;
    mocks.setInitialUrl(null);
    setupImmediateInitialSession();
  });

  it("フラグあり + flow=calendar-connect + error の場合、tokenExpired ではなく googleCalendarPermissionDenied が表示される", async () => {
    queueCalendarPendingFlag(String(Date.now()));

    await act(async () => {
      renderAuthProvider();
      await new Promise((r) => setTimeout(r, 0));
    });

    await act(async () => {
      mocks.fireLinkingUrl("swimhub://auth/callback?flow=calendar-connect#error=access_denied");
      await new Promise((r) => setTimeout(r, 0));
    });

    expect(mocks.setSession).not.toHaveBeenCalled();
    expect(mocks.saveGoogleCalendarRefreshToken).not.toHaveBeenCalled();
    expect(mocks.alertFn).toHaveBeenCalled();
    const [, message] = mocks.alertFn.mock.calls[0] as [string, string];
    expect(message).toContain("Googleカレンダーのアクセス権限が取得できませんでした");
    expect(message).not.toContain("有効期限");
  });

  it("フラグなしの通常メール確認で #error= を受けた場合は、従来どおり tokenExpired が表示される (回帰防止)", async () => {
    // AsyncStorage.getItem のデフォルト (null) を使用 = フラグ無し
    await act(async () => {
      renderAuthProvider();
      await new Promise((r) => setTimeout(r, 0));
    });

    await act(async () => {
      mocks.fireLinkingUrl("swimhub://auth/callback#error=access_denied");
      await new Promise((r) => setTimeout(r, 0));
    });

    expect(mocks.alertFn).toHaveBeenCalled();
    const [, message] = mocks.alertFn.mock.calls[0] as [string, string];
    expect(message).toContain("有効期限");
  });
});

describe("[DLH-15] PKCE 正常復旧 — フラグあり + flow=calendar-connect + code (PKCE) あり", () => {
  beforeEach(() => {
    mocks.oauthGuardActive = false;
    mocks.setInitialUrl(null);
    mocks.saveGoogleCalendarRefreshToken.mockResolvedValue({ success: true });
    setupImmediateInitialSession();
  });

  it("exchangeCodeForSession が呼ばれ、provider_refresh_token 付きセッションなら saveGoogleCalendarRefreshToken が呼ばれ成功 Alert が表示される", async () => {
    queueCalendarPendingFlag(String(Date.now()));
    mocks.exchangeCodeForSession.mockResolvedValue({
      data: {
        session: { access_token: "at-pkce-recover", provider_refresh_token: "prt-pkce-recover" },
      },
      error: null,
    });

    await act(async () => {
      renderAuthProvider();
      await new Promise((r) => setTimeout(r, 0));
    });

    await act(async () => {
      mocks.fireLinkingUrl("swimhub://auth/callback?flow=calendar-connect&code=auth-code-recover");
      await new Promise((r) => setTimeout(r, 0));
    });

    expect(mocks.exchangeCodeForSession).toHaveBeenCalledWith("auth-code-recover");
    // implicit フォールバックの setSession は呼ばれない (PKCE 経路が優先される)
    expect(mocks.setSession).not.toHaveBeenCalled();
    expect(mocks.saveGoogleCalendarRefreshToken).toHaveBeenCalledWith(
      "at-pkce-recover",
      "prt-pkce-recover",
    );
    expect(mocks.alertFn).toHaveBeenCalled();
    const [title, message] = mocks.alertFn.mock.calls[0] as [string, string];
    expect(title).toBe("お知らせ");
    expect(message).toBe("Googleカレンダー連携が完了しました");
  });
});

describe("[DLH-16] PKCE 最大リスク — exchangeCodeForSession 成功でも provider_refresh_token がセッションに無い", () => {
  beforeEach(() => {
    mocks.oauthGuardActive = false;
    mocks.setInitialUrl(null);
    setupImmediateInitialSession();
  });

  it("saveGoogleCalendarRefreshToken を呼ばずサイレントスキップせず、googleCalendarPermissionDenied の Alert を出す", async () => {
    queueCalendarPendingFlag(String(Date.now()));
    // exchangeCodeForSession 自体は成功するが、セッションに provider_refresh_token が
    // 含まれない (Google 側の consent 再表示スキップ等で起こりうる) ケース。
    mocks.exchangeCodeForSession.mockResolvedValue({
      data: { session: { access_token: "at-pkce-no-prt" } },
      error: null,
    });

    await act(async () => {
      renderAuthProvider();
      await new Promise((r) => setTimeout(r, 0));
    });

    await act(async () => {
      mocks.fireLinkingUrl("swimhub://auth/callback?flow=calendar-connect&code=auth-code-no-prt");
      await new Promise((r) => setTimeout(r, 0));
    });

    expect(mocks.exchangeCodeForSession).toHaveBeenCalledWith("auth-code-no-prt");
    expect(mocks.saveGoogleCalendarRefreshToken).not.toHaveBeenCalled();
    expect(mocks.alertFn).toHaveBeenCalled();
    const [, message] = mocks.alertFn.mock.calls[0] as [string, string];
    expect(message).toContain("Googleカレンダーのアクセス権限が取得できませんでした");
  });
});

describe("[DLH-17] PKCE エラー経路 — exchangeCodeForSession が error を返す (code_verifier 欠落等)", () => {
  beforeEach(() => {
    mocks.oauthGuardActive = false;
    mocks.setInitialUrl(null);
    setupImmediateInitialSession();
    mocks.exchangeCodeForSession.mockResolvedValue({
      data: { session: null },
      error: { message: "invalid_grant" },
    });
  });

  it("カレンダー連携復旧中 (フラグ+flow=calendar-connect) のエラーは googleCalendarPermissionDenied を表示する", async () => {
    queueCalendarPendingFlag(String(Date.now()));

    await act(async () => {
      renderAuthProvider();
      await new Promise((r) => setTimeout(r, 0));
    });

    await act(async () => {
      mocks.fireLinkingUrl("swimhub://auth/callback?flow=calendar-connect&code=bad-code");
      await new Promise((r) => setTimeout(r, 0));
    });

    expect(mocks.saveGoogleCalendarRefreshToken).not.toHaveBeenCalled();
    expect(mocks.alertFn).toHaveBeenCalled();
    const [, message] = mocks.alertFn.mock.calls[0] as [string, string];
    expect(message).toContain("Googleカレンダーのアクセス権限が取得できませんでした");
  });

  it("通常のメール確認/ログイン (フラグ無し) のエラーは invalidToken を表示する", async () => {
    // AsyncStorage.getItem のデフォルト (null) = フラグ無し
    await act(async () => {
      renderAuthProvider();
      await new Promise((r) => setTimeout(r, 0));
    });

    await act(async () => {
      mocks.fireLinkingUrl("swimhub://auth/callback?code=bad-code-2");
      await new Promise((r) => setTimeout(r, 0));
    });

    expect(mocks.saveGoogleCalendarRefreshToken).not.toHaveBeenCalled();
    expect(mocks.alertFn).toHaveBeenCalled();
    const [, message] = mocks.alertFn.mock.calls[0] as [string, string];
    expect(message).not.toContain("Googleカレンダー");
  });
});

describe("[DLH-18] PKCE 通常メール確認 (回帰) — flow=calendar-connect が無い通常の code コールバック", () => {
  beforeEach(() => {
    mocks.oauthGuardActive = false;
    mocks.setInitialUrl(null);
    setupImmediateInitialSession();
    mocks.exchangeCodeForSession.mockResolvedValue({
      data: { session: { access_token: "at-normal-code" } },
      error: null,
    });
  });

  it("exchangeCodeForSession のみ呼ばれ、カレンダー関連の Alert / API 呼び出しは発生しない", async () => {
    // AsyncStorage.getItem のデフォルト (null) = フラグ無し
    await act(async () => {
      renderAuthProvider();
      await new Promise((r) => setTimeout(r, 0));
    });

    await act(async () => {
      mocks.fireLinkingUrl("swimhub://auth/callback?code=auth-code-normal");
      await new Promise((r) => setTimeout(r, 0));
    });

    expect(mocks.exchangeCodeForSession).toHaveBeenCalledWith("auth-code-normal");
    expect(mocks.saveGoogleCalendarRefreshToken).not.toHaveBeenCalled();
    expect(mocks.alertFn).not.toHaveBeenCalled();
  });
});

// =============================================================================
// 2026-12-11 F6 ログイン CSRF: ログイン中は token_hash のリンクでアカウントを切り替えない
// (SPRINT-CONTRACT.md F6-1〜F6-4・F6-6、PM 裁定 D4・「F6 のログイン中の判定」)
// =============================================================================

const SIGNED_IN_SESSION = { user: { id: "uid-signed-in" }, access_token: "tok-signed-in" };

/** dotted key で messages を引く (無ければ undefined) */
function msg(messages: unknown, dotted: string): unknown {
  return dotted
    .split(".")
    .reduce<unknown>(
      (node, key) => (node && typeof node === "object" ? (node as Record<string, unknown>)[key] : undefined),
      messages,
    );
}

/** 「ログイン中です」の Alert が1回だけ、ja の文言で出たこと */
function expectAlreadyLoggedInAlert() {
  const title = msg(ja, "auth.deepLinkAlreadyLoggedIn.title");
  const message = msg(ja, "auth.deepLinkAlreadyLoggedIn.message");
  // キーが無いと i18n はキー名をそのまま返す。undefined 同士の一致で通らないよう、先に文言の存在を確かめる
  expect(typeof title).toBe("string");
  expect(typeof message).toBe("string");
  expect(mocks.alertFn).toHaveBeenCalledTimes(1);
  const [actualTitle, actualMessage] = mocks.alertFn.mock.calls[0] as [string, string];
  expect([actualTitle, actualMessage]).toEqual([title, message]);
}

async function renderAndFire(url: string) {
  await act(async () => {
    renderAuthProvider();
    await new Promise((r) => setTimeout(r, 0));
  });
  await act(async () => {
    mocks.fireLinkingUrl(url);
    await new Promise((r) => setTimeout(r, 0));
  });
}

describe("[F6-1] ログイン中に token_hash のリンクが来たら verifyOtp を呼ばず「ログイン中です」と出す", () => {
  beforeEach(() => {
    mocks.oauthGuardActive = false;
    mocks.setInitialUrl(null);
    setupImmediateInitialSession(SIGNED_IN_SESSION);
    mocks.getSession.mockResolvedValue({ data: { session: SIGNED_IN_SESSION }, error: null });
  });

  it.each([
    ["magiclink", "swimhub://auth/callback?token_hash=th-attacker&type=magiclink"],
    ["signup", "swimhub://auth/callback?token_hash=th-attacker&type=signup"],
    ["email", "swimhub://auth/callback?token_hash=th-attacker&type=email"],
    ["email_change", "swimhub://auth/callback?token_hash=th-attacker&type=email_change"],
  ])("warm start の type=%s のリンクで verifyOtp を呼ばない", async (_type, url) => {
    await renderAndFire(url);

    expect(mocks.verifyOtp).not.toHaveBeenCalled();
    expect(mocks.setSession).not.toHaveBeenCalled();
    expectAlreadyLoggedInAlert();
  });

  it("cold start (getInitialURL) のリンクでも verifyOtp を呼ばない", async () => {
    mocks.setInitialUrl("swimhub://auth/callback?token_hash=th-cold-attacker&type=magiclink");

    await act(async () => {
      renderAuthProvider();
      await new Promise((r) => setTimeout(r, 0));
    });

    expect(mocks.verifyOtp).not.toHaveBeenCalled();
    expectAlreadyLoggedInAlert();
  });

  it("React の state がまだ未ログインでも、getSession にセッションがあればログイン中として断る (コールドスタートで state より先に走る)", async () => {
    setupImmediateInitialSession(null);
    mocks.getSession.mockResolvedValue({ data: { session: SIGNED_IN_SESSION }, error: null });

    await renderAndFire("swimhub://auth/callback?token_hash=th-attacker&type=magiclink");

    expect(mocks.verifyOtp).not.toHaveBeenCalled();
    expectAlreadyLoggedInAlert();
  });

  it("React の state がログイン中でも、getSession にセッションが無ければ未ログインとして verifyOtp する (判定は getSession)", async () => {
    setupImmediateInitialSession(SIGNED_IN_SESSION);
    mocks.getSession.mockResolvedValue({ data: { session: null }, error: null });

    await renderAndFire("swimhub://auth/callback?token_hash=th-after-logout&type=signup");

    expect(mocks.verifyOtp).toHaveBeenCalledTimes(1);
    expect(mocks.verifyOtp).toHaveBeenCalledWith({ type: "signup", token_hash: "th-after-logout" });
  });

  it("getSession がエラーを返したときは、ログイン中とみなして断る (Contract v2)", async () => {
    setupImmediateInitialSession(null);
    mocks.getSession.mockResolvedValue({ data: { session: null }, error: { message: "storage unavailable" } });

    await renderAndFire("swimhub://auth/callback?token_hash=th-session-error&type=magiclink");

    expect(mocks.verifyOtp).not.toHaveBeenCalled();
    expectAlreadyLoggedInAlert();
  });

  it("getSession が例外を投げたときも、ログイン中とみなして断る (Contract v2)", async () => {
    setupImmediateInitialSession(null);
    mocks.getSession.mockRejectedValue(new Error("storage unavailable"));

    await renderAndFire("swimhub://auth/callback?token_hash=th-session-throw&type=magiclink");

    expect(mocks.verifyOtp).not.toHaveBeenCalled();
    expectAlreadyLoggedInAlert();
  });

  it("断ったリンクは使われずに残り、ログアウト後に同じリンクを開き直すと verifyOtp される", async () => {
    const url = "swimhub://auth/callback?token_hash=th-reopen&type=signup";
    await renderAndFire(url);
    expect(mocks.verifyOtp).not.toHaveBeenCalled();
    expectAlreadyLoggedInAlert();

    // ログアウトした
    mocks.getSession.mockResolvedValue({ data: { session: null }, error: null });
    mocks.alertFn.mockClear();

    await act(async () => {
      mocks.fireLinkingUrl(url);
      await new Promise((r) => setTimeout(r, 0));
    });

    expect(mocks.verifyOtp).toHaveBeenCalledTimes(1);
    expect(mocks.verifyOtp).toHaveBeenCalledWith({ type: "signup", token_hash: "th-reopen" });
    expect(mocks.alertFn).not.toHaveBeenCalled();
  });
});

describe("[F6-2] 未ログインなら従来どおり verifyOtp する", () => {
  beforeEach(() => {
    mocks.oauthGuardActive = false;
    mocks.setInitialUrl(null);
    setupImmediateInitialSession(null);
  });

  it.each([
    ["signup"],
    ["email_change"],
    ["magiclink"],
  ])("type=%s のリンクで verifyOtp が type と token_hash をそのまま渡して呼ばれ、Alert は出ない", async (type) => {
    await renderAndFire(`swimhub://auth/callback?token_hash=th-${type}&type=${type}`);

    expect(mocks.verifyOtp).toHaveBeenCalledTimes(1);
    expect(mocks.verifyOtp).toHaveBeenCalledWith({ type, token_hash: `th-${type}` });
    expect(mocks.alertFn).not.toHaveBeenCalled();
  });

  it("type=recovery のリンクは従来どおり扱わない (パスワード再設定は web の /update-password)", async () => {
    await renderAndFire("swimhub://auth/callback?token_hash=th-recovery&type=recovery");

    expect(mocks.verifyOtp).not.toHaveBeenCalled();
    expect(mocks.setSession).not.toHaveBeenCalled();
    expect(mocks.alertFn).not.toHaveBeenCalled();
  });
});

describe("[F6-3] #access_token のリンクでは setSession しない (#error の表示は残す)", () => {
  beforeEach(() => {
    mocks.oauthGuardActive = false;
    mocks.setInitialUrl(null);
    mocks.setSession.mockResolvedValue({ error: null });
  });

  it("未ログインで warm start の #access_token&refresh_token を開いても setSession しない", async () => {
    setupImmediateInitialSession(null);

    await renderAndFire("swimhub://auth/callback#access_token=at-attacker&refresh_token=rt-attacker&type=magiclink");

    expect(mocks.setSession).not.toHaveBeenCalled();
    expect(mocks.verifyOtp).not.toHaveBeenCalled();
    expect(mocks.exchangeCodeForSession).not.toHaveBeenCalled();
  });

  it("ログイン中に #access_token&refresh_token を開いても setSession しない", async () => {
    setupImmediateInitialSession(SIGNED_IN_SESSION);
    mocks.getSession.mockResolvedValue({ data: { session: SIGNED_IN_SESSION }, error: null });

    await renderAndFire("swimhub://auth/callback#access_token=at-attacker&refresh_token=rt-attacker");

    expect(mocks.setSession).not.toHaveBeenCalled();
  });

  it("cold start (getInitialURL) の #access_token&refresh_token でも setSession しない", async () => {
    setupImmediateInitialSession(null);
    mocks.setInitialUrl("swimhub://auth/callback#access_token=at-cold-attacker&refresh_token=rt-cold-attacker");

    await act(async () => {
      renderAuthProvider();
      await new Promise((r) => setTimeout(r, 0));
    });

    expect(mocks.setSession).not.toHaveBeenCalled();
  });

  it("#error= のリンクは従来どおり tokenExpired の Alert を出す", async () => {
    setupImmediateInitialSession(null);

    await renderAndFire("swimhub://auth/callback#error=access_denied&error_description=Email+link+is+invalid+or+has+expired");

    expect(mocks.setSession).not.toHaveBeenCalled();
    expect(mocks.alertFn).toHaveBeenCalledTimes(1);
    const [, message] = mocks.alertFn.mock.calls[0] as [string, string];
    expect(message).toBe(msg(ja, "auth.supabaseErrors.tokenExpired"));
  });
});

describe("[F6-4] ?code (PKCE) はログイン中でも従来どおり exchangeCodeForSession する", () => {
  beforeEach(() => {
    mocks.oauthGuardActive = false;
    mocks.setInitialUrl(null);
    setupImmediateInitialSession(SIGNED_IN_SESSION);
    mocks.getSession.mockResolvedValue({ data: { session: SIGNED_IN_SESSION }, error: null });
    mocks.exchangeCodeForSession.mockResolvedValue({
      data: { session: { access_token: "at-linked" } },
      error: null,
    });
  });

  it("ログイン中の ?code= (identity link・カレンダー連携など) は exchangeCodeForSession され、「ログイン中です」は出ない", async () => {
    await renderAndFire("swimhub://auth/callback?code=f6-4-code-signed-in");

    expect(mocks.exchangeCodeForSession).toHaveBeenCalledTimes(1);
    expect(mocks.exchangeCodeForSession).toHaveBeenCalledWith("f6-4-code-signed-in");
    expect(mocks.verifyOtp).not.toHaveBeenCalled();
    expect(mocks.alertFn).not.toHaveBeenCalled();
  });
});

describe("[F6-6] auth.deepLinkAlreadyLoggedIn の文言が5言語すべてにある", () => {
  const LOCALES = { ja, en, de, zh, ko } as const;

  it.each(Object.keys(LOCALES) as (keyof typeof LOCALES)[])("%s に title・message が空でない文字列である", (locale) => {
    for (const leaf of ["title", "message"]) {
      const value = msg(LOCALES[locale], `auth.deepLinkAlreadyLoggedIn.${leaf}`);
      expect(typeof value, `${locale}.auth.deepLinkAlreadyLoggedIn.${leaf}`).toBe("string");
      expect((value as string).trim().length).toBeGreaterThan(0);
    }
  });

  it.each(["en", "de", "zh", "ko"] as const)("%s の message は ja の写しではない (翻訳されている)", (locale) => {
    const value = msg(LOCALES[locale], "auth.deepLinkAlreadyLoggedIn.message");
    expect(typeof value).toBe("string");
    expect(value).not.toBe(msg(ja, "auth.deepLinkAlreadyLoggedIn.message"));
  });
});
