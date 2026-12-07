import { redirect } from "@/i18n/navigation";
import { getLocale } from "next-intl/server";
import { getServerUser, getServerUserProfile } from "@/lib/supabase-server-auth";
import { resolveSafeLocalRedirect } from "@/utils/localeRedirect";
import OnboardingWizard from "./_client/OnboardingWizard";

export default async function OnboardingPage({
  searchParams,
}: {
  searchParams?: Promise<{ redirect_to?: string | string[] }>;
} = {}) {
  const [user, locale, params] = await Promise.all([
    getServerUser(),
    getLocale(),
    searchParams ?? Promise.resolve({} as { redirect_to?: string | string[] }),
  ]);

  if (!user) {
    return redirect({ href: "/login", locale });
  }

  // ログイン前の画面 (SwimHub Scanner の取り込み画面など) に戻すための redirect_to。
  // 同一オリジンの相対パスだけを受ける。不正なら従来どおり /dashboard
  const rawRedirectTo = Array.isArray(params.redirect_to) ? params.redirect_to[0] : params.redirect_to;
  const redirectTo = resolveSafeLocalRedirect(rawRedirectTo ?? null);

  const profile = await getServerUserProfile(user.id);

  if (profile?.onboarding_completed) {
    return redirect({ href: redirectTo, locale });
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center sm:items-center justify-center bg-black/60 backdrop-blur-sm p-2 sm:p-4">
      <div className="w-full max-w-2xl max-h-[95vh] sm:max-h-[90vh] overflow-y-auto rounded-xl">
        <OnboardingWizard initialProfile={profile} redirectTo={redirectTo} />
      </div>
    </div>
  );
}
