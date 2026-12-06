import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";

export async function generateMetadata({
  params,
}: {
  params: Promise<{ locale: string }>;
}): Promise<Metadata> {
  const { locale } = await params;
  const t = await getTranslations({ locale, namespace: "auth.signup" });
  return {
    title: `${t("emailMethodTitle")} | SwimHub`,
    alternates: { canonical: `/${locale}/signup/email` },
    // 検索結果の入口は /login・/signup。手順の途中のページは出さない
    robots: { index: false, follow: true },
  };
}

export default function SignupEmailLayout({ children }: { children: React.ReactNode }) {
  return children;
}
