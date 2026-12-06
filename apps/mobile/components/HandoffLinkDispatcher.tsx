import { useEffect } from "react";
import { Alert } from "react-native";
import { useTranslation } from "react-i18next";
import { useAuth } from "@/contexts/AuthProvider";
import { HANDOFF_ROUTES } from "@/navigation/handoffRoutes";
import { navigationRef } from "@/navigation/navigationRef";
import { useHandoffInboxStore } from "@/stores/handoffInboxStore";

type AnyNavigate = { navigate: (name: string, params?: object) => void };

/** navigationRef の準備ができていないときに、もう一度確かめるまでの間隔 */
const NOT_READY_RETRY_MS = 100;

/**
 * 受信ストアのリンクを開く。NavigationContainer の中に置く。
 * ログイン済み・オンボーディング完了・保護者でない・navigationRef の準備完了がそろうまでは
 * 取り出さずに保留する。保護者アカウントでは開かずに案内を出して捨てる。
 */
export function HandoffLinkDispatcher(): null {
  const { t } = useTranslation();
  const { loading, isAuthenticated, onboardingCompleted, isGuardian } = useAuth();
  const pending = useHandoffInboxStore((state) => state.pending);
  const canOpenMain = !loading && isAuthenticated && onboardingCompleted === true && isGuardian === false;
  const isGuardianAccount = !loading && isAuthenticated && isGuardian === true;

  useEffect(() => {
    if (!pending) return;
    if (isGuardianAccount) {
      useHandoffInboxStore.getState().take();
      Alert.alert(t("common.notice"), t("common.handoffGuardianNotice"));
      return;
    }
    if (!canOpenMain) return;

    let retry: ReturnType<typeof setTimeout> | undefined;
    const open = () => {
      if (!navigationRef.isReady()) {
        retry = setTimeout(open, NOT_READY_RETRY_MS);
        return;
      }
      const link = useHandoffInboxStore.getState().take();
      if (!link) return;
      const route = HANDOFF_ROUTES[link.kind]?.(link.id);
      if (!route) return;
      // 行き先は MainStack の中の画面。ルートの型には載っていないので型を外して渡す
      (navigationRef as unknown as AnyNavigate).navigate(route.name, route.params);
    };
    open();
    return () => clearTimeout(retry);
  }, [pending, canOpenMain, isGuardianAccount, t]);

  return null;
}
