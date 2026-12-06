// lib/supabase-auth/middleware.ts

import { extractLocale, stripLocale } from "@/i18n/routing";
import { getSafeRedirectUrl } from "@/utils/redirect";
import {
  isLoginMethod,
  LAST_LOGIN_METHOD_COOKIE,
  LOGIN_METHOD_QUERY_PARAM,
} from "@/lib/lastLoginMethod";
import { createServerClient } from "@supabase/ssr";
import type { Database } from "@swim-hub/shared/types";
import { NextResponse, type NextRequest } from "next/server";

// 1. クッキー情報からUserデータを取得する
// 2. 未ログインの場合（Userデータが存在しない場合）
export async function updateSession(request: NextRequest) {
  // レスポンスを作成
  let response = NextResponse.next({ request });
  const pathname = request.nextUrl.pathname;
  response.headers.set("x-current-path", pathname); // パス情報をヘッダーに設定

  // locale を pathname から取得
  const locale = extractLocale(pathname);
  // locale プレフィックスを除いた正規化パス
  const normalizedPathname = stripLocale(pathname);

  // ---------------------------------------------
  // OAuthコールバック処理: /?code=... を /api/auth/callback?code=... にリダイレクト
  // これにより、Cookieが確実に送信される
  // 注意: OAuthコールバック時はauth.getUser()を実行する前にリダイレクトする
  // ---------------------------------------------
  if (normalizedPathname === "/" && request.nextUrl.searchParams.has("code")) {
    const code = request.nextUrl.searchParams.get("code");
    const rawRedirectTo = request.nextUrl.searchParams.get("redirect_to");
    const redirectTo = getSafeRedirectUrl(rawRedirectTo);
    if (!code) {
      // codeがない場合はログインページにリダイレクト
      return NextResponse.redirect(new URL(`/${locale}/login?error=missing_code`, request.url));
    }
    const callbackUrl = new URL("/api/auth/callback", request.url);
    callbackUrl.searchParams.set("code", code);
    callbackUrl.searchParams.set("redirect_to", redirectTo);
    // 「直近で利用」ラベル用。コールバックでセッションが確立したときだけ記録される
    const loginMethod = request.nextUrl.searchParams.get(LOGIN_METHOD_QUERY_PARAM);
    if (isLoginMethod(loginMethod)) {
      callbackUrl.searchParams.set(LOGIN_METHOD_QUERY_PARAM, loginMethod);
    }

    const oauthResponse = NextResponse.redirect(callbackUrl);
    // Cookieを設定（既存のCookieを保持）
    // OAuthコールバック時は、まだセッションが確立されていないため、リクエストのCookieをそのまま転送
    // 重要: PKCE code verifier Cookieを確実に転送するため、Cookie属性も明示的に設定
    // ホスト名ではなくプロトコルで判定する。http 配信なのに Secure を付けると
    // ブラウザが Cookie を破棄し、PKCE code verifier が失われる (lib/supabase.ts と同じ理由)。
    const isHttps = request.nextUrl.protocol === "https:";
    request.cookies.getAll().forEach((cookie) => {
      // ログイン画面の JS から読む Cookie のため、httpOnly で上書きしない
      if (cookie.name === LAST_LOGIN_METHOD_COOKIE) return;
      if (cookie.value) {
        // Cookie属性を明示的に設定
        oauthResponse.cookies.set(cookie.name, cookie.value, {
          path: "/",
          sameSite: "lax",
          secure: isHttps, // http 配信時は付けない (付くと Cookie が破棄される)
          httpOnly: true,
        });
      }
    });
    return oauthResponse;
  }

  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const supabaseAnonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;

  if (!supabaseUrl || !supabaseAnonKey) {
    throw new Error("Supabase環境変数が設定されていません");
  }

  // ---------------------------------------------
  // Userデータを取得
  // ---------------------------------------------
  // クライアントを作成
  const supabase = createServerClient<Database>(supabaseUrl, supabaseAnonKey, {
    cookies: {
      getAll() {
        return request.cookies.getAll();
      },
      setAll(cookiesToSet) {
        cookiesToSet.forEach(({ name, value }) => {
          request.cookies.set(name, value);
        });
        const newResponse = NextResponse.next({ request });
        // 既存のヘッダーを保持
        response.headers.forEach((val, key) => {
          newResponse.headers.set(key, val);
        });
        cookiesToSet.forEach(({ name, value, options }) => {
          newResponse.cookies.set(name, value, options);
        });
        response = newResponse;
      },
    },
  });
  // ユーザーを取得
  const {
    data: { user },
  } = await supabase.auth.getUser();
  // 重要: createServerClient と supabase.auth.getUser() の間にロジックを
  // 書かないでください。単純なミスでも、ユーザーがランダムにログアウトされる
  // 問題のデバッグが非常に困難になる可能性があります。

  // ---------------------------------------------
  // 認証が必要なルート (locale プレフィックスなしで定義)
  // normalizedPathname と照合する
  // ---------------------------------------------
  // ここに載せたルートだけが redirect_to 付きでログインへ飛ぶ。載せ忘れても後段の
  // default-deny フォールバックが認証自体は守るが、redirect_to が付かないため
  // ログイン後に元 URL へ戻れず dashboard 送りになる (共有されたチーム URL で顕在化する)。
  const protectedRoutes = [
    "/dashboard",
    "/practice",
    "/competition",
    "/goals",
    "/account",
    "/settings",
    "/mypage",
    "/onboarding",
    "/bulk-besttime",
    "/teams",
    "/teams-admin",
  ];

  // 認証が不要なルート（認証済みユーザーがアクセスした場合はリダイレクト）
  // /login/email・/signup/email を明示追加（isAuthRoute は startsWith で判定するため
  // /login・/signup だけでもカバーできるが、意図を明示するために列挙する）
  const authRoutes = ["/login/email", "/login", "/signup/email", "/signup", "/reset-password"];

  // パブリックルート（認証不要）
  const publicRoutes = [
    "/",
    "/login/email",
    "/login",
    "/signup/email",
    "/signup",
    "/reset-password",
    "/auth",
    "/contact",
    "/privacy",
    "/terms",
    "/support",
    "/about",
    "/tokushoho",
    "/pricing",
    "/time-level",
    // 運営者向けの週次利用レポート。ログインではなく、ページ側で署名付きリンク (?sig=) を検証する
    "/weekly-report",
    "/api",
    "/_next",
  ];

  // 静的アセット拡張子
  const staticExtensions = [
    ".ico",
    ".png",
    ".jpg",
    ".jpeg",
    ".svg",
    ".css",
    ".js",
    ".txt",
    ".json",
    ".woff",
    ".woff2",
    ".ttf",
    ".eot",
    ".xml",
  ];

  // 静的アセットかどうかをチェックするヘルパー関数
  const isStaticAsset = (path: string): boolean => {
    return staticExtensions.some((ext) => path.endsWith(ext));
  };

  // パブリックルートかどうかをチェックするヘルパー関数 (正規化パスで比較)
  const isPublicRoute = (path: string): boolean => {
    return publicRoutes.some((route) => path === route || path.startsWith(route + "/"));
  };

  // 正規化パス (locale プレフィックス除去後) でルート判定
  const isProtectedRoute = protectedRoutes.some((route) =>
    normalizedPathname.startsWith(route),
  );
  const isAuthRoute = authRoutes.some((route) => normalizedPathname.startsWith(route));

  // ---------------------------------------------
  // 未ログインユーザーの場合: リダイレクト処理
  // ---------------------------------------------
  if (isProtectedRoute && !user) {
    const redirectUrl = new URL(`/${locale}/login`, request.url);
    redirectUrl.searchParams.set("redirect_to", pathname);
    return NextResponse.redirect(redirectUrl);
  }

  // 認証済みユーザーが認証ページにアクセスした場合
  if (isAuthRoute && user) {
    return NextResponse.redirect(new URL(`/${locale}/dashboard`, request.url));
  }

  // 認証済みユーザーがランディングページにアクセスした場合はダッシュボードにリダイレクト
  if (normalizedPathname === "/" && user) {
    return NextResponse.redirect(new URL(`/${locale}/dashboard`, request.url));
  }

  // テンプレート通りの基本的な認証チェック（保護ルート以外の場合）
  if (!user && !isPublicRoute(normalizedPathname) && !isStaticAsset(normalizedPathname)) {
    const url = request.nextUrl.clone();
    url.pathname = `/${locale}/login`;
    return NextResponse.redirect(url);
  }

  // ---------------------------------------------
  // ログインユーザーの場合: レスポンスを返す
  // ---------------------------------------------
  response.headers.set("x-current-path", pathname);
  return response;
}
