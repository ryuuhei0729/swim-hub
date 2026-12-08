import { useEffect } from "react";
import { Linking } from "react-native";
import { parseHandoffLink } from "@/lib/handoff-link";
import { useHandoffInboxStore } from "@/stores/handoffInboxStore";

/**
 * `swimhub://timer-result/{id}` などのリンクを受信して受信ストアに積む (1 回だけ購読する)。
 * 未ログインでも受け取れるよう、認証で出し分けるスタックより上で呼ぶ。
 * 開くのは HandoffLinkDispatcher (MainStack を出せる状態になってから)。
 */
export function useHandoffLinkReceiver(): void {
  useEffect(() => {
    const receive = (url: string | null | undefined) => {
      if (!url) return;
      const link = parseHandoffLink(url);
      if (link) useHandoffInboxStore.getState().push(link);
    };
    Linking.getInitialURL().then(receive, () => {});
    const subscription = Linking.addEventListener("url", ({ url }) => receive(url));
    return () => subscription.remove();
  }, []);
}
