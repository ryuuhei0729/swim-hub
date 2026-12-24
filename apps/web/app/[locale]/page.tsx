import type { Metadata, Viewport } from "next";
import { getMessages, setRequestLocale } from "next-intl/server";

import { routing } from "@/i18n/routing";

import Lp from "./_components/lp/Lp";
import { lpCopy, type LpLocale } from "./_components/lp/copy";
import { buildAppText } from "./_components/lp/copy/appText";

type HomeProps = { params: Promise<{ locale: string }> };

// 検索結果や共有で見える文言も、LP に合わせる
export async function generateMetadata({ params }: HomeProps): Promise<Metadata> {
  const { locale } = await params;
  const { title, shareTitle, description, ogLocale, image } = lpCopy(locale).meta;
  return {
    title,
    description,
    openGraph: {
      title: shareTitle,
      description,
      type: "website",
      locale: ogLocale,
      images: [{ url: image, width: 1200, height: 630, alt: shareTitle }],
    },
    twitter: {
      card: "summary_large_image",
      title: shareTitle,
      description,
      images: [image],
    },
  };
}

export const viewport: Viewport = { themeColor: "#04111b" };

export default async function Home({ params }: HomeProps) {
  const { locale: requested } = await params;
  // Turbopack 環境で requestLocale 伝播が失敗するケースに備え、locale を明示的に渡す
  setRequestLocale(requested);
  // 対応していない言語は layout.tsx が 404 にする。ページは並行して描かれるので、ここでも落ちないようにする
  const locale: LpLocale = routing.locales.find((l) => l === requested) ?? "en";

  return (
    <Lp
      locale={locale}
      copy={lpCopy(locale)}
      app={buildAppText(await getMessages({ locale }), locale)}
    />
  );
}
