// middleware.ts - Next.js 15 Edge Middleware
import { routing } from "@/i18n/routing";
import { updateSession } from "@/lib/supabase-auth/middleware";
import createMiddleware from "next-intl/middleware";
import { NextRequest, NextResponse } from "next/server";

// Cloudflare Workers 対応: Edge Runtime を使用
export const runtime = "experimental-edge";

// NEXT_PUBLIC_SUPABASE_URL の origin を CSP connect-src に動的注入
// ローカル Supabase (http://127.0.0.1:54321) やセルフホストなど *.supabase.co に
// マッチしない URL でもブラウザからの fetch/WebSocket を許可する
const SUPABASE_ORIGIN = (() => {
  try {
    const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
    return url ? new URL(url).origin : "";
  } catch {
    return "";
  }
})();
const SUPABASE_WS_ORIGIN = SUPABASE_ORIGIN.replace(/^http/, "ws");

// R2 公開 URL が custom domain の場合、*.r2.dev ではマッチしないため origin を動的注入
const R2_PUBLIC_ORIGIN = (() => {
  try {
    const url = process.env.NEXT_PUBLIC_R2_PUBLIC_URL;
    return url ? new URL(url).origin : "";
  } catch {
    return "";
  }
})();

// CSP nonce をリクエストごとに生成する (Edge Runtime 互換: Web Crypto API を使用。
// Node の crypto.randomBytes は experimental-edge では使えない)
function generateNonce(): string {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  return btoa(String.fromCharCode(...bytes));
}

// React の dev ビルドは RSC のコールスタック復元に eval() を使う。CSP に 'unsafe-eval'
// が無いと WebKit で TypeError となり、続けて flight ストリームが errored 状態になって
// "stream is closing or closed" 等が連鎖する (iPhone Safari 実機で観測)。
// 本番ビルドでは React が eval() を使わないため、dev のみ許可する。
const DEV_SCRIPT_SRC = process.env.NODE_ENV === "production" ? "" : " 'unsafe-eval'";

function buildCsp(nonce: string): string {
  return [
    "default-src 'self'",
    // ffmpeg.wasm は unpkg から取得した core.js/core.wasm を blob: URL 経由で実行するため
    // script-src に blob: と 'wasm-unsafe-eval' が必要
    // JSON-LD の inline <script> はリクエストごとの nonce で許可する ('unsafe-inline' は使わない)
    `script-src 'self' 'nonce-${nonce}' 'wasm-unsafe-eval' blob:${DEV_SCRIPT_SRC}`,
    "worker-src 'self' blob:",
    "style-src 'self' 'unsafe-inline'",
    [
      "img-src 'self' data: blob: https://*.supabase.co https://*.r2.dev https://*.r2.cloudflarestorage.com",
      // ローカル Supabase (http://127.0.0.1:54321) の署名付き画像URLは *.supabase.co に
      // マッチしないため origin を動的注入する（画像 private 化に伴う署名URL方式対応）
      SUPABASE_ORIGIN,
      R2_PUBLIC_ORIGIN,
    ]
      .filter(Boolean)
      .join(" "),
    // <video> の blob: プレビュー、および R2 presigned URL (S3 互換エンドポイント)
    "media-src 'self' blob: https://*.r2.cloudflarestorage.com",
    "font-src 'self'",
    [
      "connect-src 'self'",
      SUPABASE_ORIGIN,
      SUPABASE_WS_ORIGIN,
      "https://*.supabase.co",
      "wss://*.supabase.co",
      "https://api.stripe.com",
      "https://oauth2.googleapis.com",
      "https://www.googleapis.com",
      "https://*.r2.cloudflarestorage.com",
      // ffmpeg.wasm コアの取得先
      "https://unpkg.com",
    ]
      .filter(Boolean)
      .join(" "),
    "frame-src 'none'",
    "frame-ancestors 'none'",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
  ].join("; ");
}

// next-intl middleware を生成 (locale プレフィックス判定 + リダイレクト)
const intlMiddleware = createMiddleware(routing);

function applySecurityHeaders(response: NextResponse, nonce: string): void {
  response.headers.set("X-Frame-Options", "DENY");
  response.headers.set("X-Content-Type-Options", "nosniff");
  response.headers.set("Referrer-Policy", "strict-origin-when-cross-origin");
  response.headers.set("Permissions-Policy", "camera=(), microphone=(), geolocation=()");
  response.headers.set("Content-Security-Policy", buildCsp(nonce));
}

// next-intl の locale リダイレクトは 307 (一時的) で返る。localeDetection: false なので
// /pricing → /ja/pricing の行き先は常に同じで、一時的だと検索エンジンが旧 URL を残し続ける
// (2026-11 の Search Console で /about・/terms などがインデックス未登録に溜まっていた)。
// ルート (/) だけは、将来 locale を選ばせる余地を残すため 307 のままにする。
function toPermanentLocaleRedirect(response: NextResponse, pathname: string): NextResponse {
  if (response.status !== 307 || pathname === "/") return response;
  return new NextResponse(null, { status: 308, headers: response.headers });
}

// 旧 URL /signup・/signup/email は、入口 (/login)・メール画面の新規登録側 (/login/email?mode=signup) へ
// クエリを保って恒久リダイレクトする。パスは完全一致で比べる (/signups などは送らない)
const LEGACY_SIGNUP_PATH = new RegExp(`^/(?:${routing.locales.join("|")})/signup(/email)?$`);

function legacySignupRedirect(request: NextRequest): NextResponse | null {
  const match = LEGACY_SIGNUP_PATH.exec(request.nextUrl.pathname);
  if (!match) return null;
  const url = request.nextUrl.clone();
  if (match[1]) {
    url.pathname = url.pathname.replace(/\/signup\/email$/, "/login/email");
    url.searchParams.set("mode", "signup");
  } else {
    url.pathname = url.pathname.replace(/\/signup$/, "/login");
  }
  return NextResponse.redirect(url, 308);
}

/** next-intl がロケールを要求に載せるヘッダー名 (next-intl の shared/constants の HEADER_LOCALE_NAME。公開されていない) */
const INTL_LOCALE_HEADER = "X-NEXT-INTL-LOCALE";

export async function middleware(request: NextRequest) {
  const nonce = generateNonce();
  const csp = buildCsp(nonce);

  // Next.js は「リクエストヘッダーの Content-Security-Policy」から nonce を自前で
  // 正規表現抽出し (getScriptNonceFromHeader)、RSC ストリーミングの自動生成インライン
  // スクリプト (self.__next_f.push(...)) にその nonce を使う。x-nonce だけでは JSON-LD
  // 用の値しか伝わらず、Next.js 自身が生成するスクリプトには適用されないため、
  // Content-Security-Policy 自体もリクエストヘッダーに乗せる必要がある。
  const requestHeaders = new Headers(request.headers);
  requestHeaders.set("x-nonce", nonce);
  requestHeaders.set("Content-Security-Policy", csp);

  // input が Request インスタンスの場合、NextRequest は super(input, init) を呼ぶため
  // cookies / nextUrl も新しい headers から正しく再構築される
  // (node_modules/next/dist/server/web/spec-extension/request.js で確認済み)。
  const requestWithNonce = new NextRequest(request, { headers: requestHeaders });

  // Step 1: next-intl middleware で locale 判定 / リダイレクト
  // localePrefix: "always" のため /dashboard 等は /ja/dashboard へリダイレクトされる
  const intlResponse = intlMiddleware(requestWithNonce);

  // next-intl がリダイレクト (3xx) を返した場合は
  // CSP 等のセキュリティヘッダーを付与してから即座に return する
  // (status code で判定。location ヘッダー依存は next-intl の内部実装に依存しすぎるため避ける)
  if (intlResponse.status >= 300 && intlResponse.status < 400) {
    const redirectResponse = toPermanentLocaleRedirect(intlResponse, request.nextUrl.pathname);
    applySecurityHeaders(redirectResponse, nonce);
    return redirectResponse;
  }

  // 旧 URL の恒久リダイレクト (ログイン済みでも同じ。認証ガードより先に返す)
  const legacyRedirect = legacySignupRedirect(request);
  if (legacyRedirect) {
    applySecurityHeaders(legacyRedirect, nonce);
    return legacyRedirect;
  }

  // next-intl は判定したロケールを「リクエストヘッダー X-NEXT-INTL-LOCALE」として応答の
  // x-middleware-request-* (リクエストの上書き) に載せ、getLocale() / getTranslations() がそれを読む。
  // 下の updateSession には requestWithNonce を渡し、その応答 (intlResponse ではない) を返すので、
  // ここで引き継がないとヘッダーが失われる。ページの描画は [locale] パラメータから言語を取るので
  // 困らないが、サーバーアクションの要求にはパラメータが無く、getLocale() が既定の ja に
  // なる (英語の画面でもサーバーアクションが日本語の文言を返していた)
  const intlLocale = intlResponse.headers.get(`x-middleware-request-${INTL_LOCALE_HEADER.toLowerCase()}`);
  if (intlLocale) requestWithNonce.headers.set(INTL_LOCALE_HEADER, intlLocale);

  // Step 2: Supabase Auth セッション更新と認証ガード
  // 認証ガード内でリダイレクトが発生する場合もあるが、その場合も CSP は付与する
  // updateSession() 内部の NextResponse.next({ request }) が requestWithNonce.headers を
  // そのまま x-middleware-override-headers 経由でレンダリングに引き渡す (updateSession
  // 自体は無変更)。
  const response = await updateSession(requestWithNonce);

  // Step 3: CSP / セキュリティヘッダー付与 (next-intl リダイレクトでない全レスポンスに対して)
  applySecurityHeaders(response, nonce);

  return response;
}

export const config = {
  matcher: [
    /*
     * Match all request paths except for the ones starting with:
     * - _next/static (static files)
     * - _next/image (image optimization files)
     * - favicon.ico (favicon file)
     * - api/* (Route Handlers; ロケールリダイレクトと Supabase 認証 chain を通さない)。
     *   guide と同じく境界 (?:/|$) が必須 — "api" だけだと /apiary 等も素通りする
     * - guide.html / guide/* (public/ 配下の静的な利用ガイド; ロケールプレフィックスを
     *   付けない)。境界 (?:\.html|/) は必須: 単に "guide" と書くと前方一致のため
     *   /guidelines 等 "guide" で始まる任意のパスが認証チェックごと素通りする
     * - 静的アセット (画像・フォント・json)
     *   除外し忘れると next-intl がロケールを付けてリダイレクトし 404 になる
     *   (public/manifest.json と public/fonts/dseg/*.woff2 が実際に 404 していた)
     * - robots.txt / sitemap.xml (app/robots.ts・app/sitemap.ts。ロケールを付けない)
     *   除外しないと /ja/robots.txt に飛ばされて 404 になる (2026-05 から 11 月まで実際にそうなっていた)
     */
    "/((?!_next/static|_next/image|favicon\\.ico|api(?:/|$)|guide(?:\\.html|/)|robots\\.txt$|sitemap\\.xml$|.*\\.(?:svg|png|jpg|jpeg|gif|webp|json|woff|woff2)$).*)",
  ],
};
