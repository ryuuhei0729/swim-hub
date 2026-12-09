import type { MetadataRoute } from "next";
import { routing } from "@/i18n/routing";
import { SITE_URL } from "@/lib/constants";

export const dynamic = "force-static";

// ログインが要るページ (locale プレフィックスを除いたパス)。
const LOGIN_REQUIRED_PATHS = [
  "/dashboard",
  "/account",
  "/settings",
  "/mypage",
  "/onboarding",
  "/competition",
  "/practice",
  "/goals",
  "/bulk-besttime",
  "/teams",
  "/teams-admin",
  "/scanner-import",
  "/mcp",
];

export default function robots(): MetadataRoute.Robots {
  return {
    rules: [
      {
        userAgent: "*",
        allow: "/",
        // 実際の URL は /ja/dashboard のように locale が付く (localePrefix: "always")。
        // プレフィックス無しだけを書いていた頃は、どの URL にも当たっていなかった。
        // プレフィックス無しも /ja/... へのリダイレクト元として残す。
        disallow: LOGIN_REQUIRED_PATHS.flatMap((path) => [
          path,
          ...routing.locales.map((locale) => `/${locale}${path}`),
        ]),
      },
    ],
    sitemap: `${SITE_URL}/sitemap.xml`,
  };
}
