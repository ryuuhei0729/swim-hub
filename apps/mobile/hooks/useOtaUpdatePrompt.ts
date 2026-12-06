"use client";

// =============================================================================
// useOtaUpdatePrompt - ダウンロード済みの OTA (EAS Update) の適用を案内する
// =============================================================================
//
// expo-updates は起動時に裏で update を確かめてダウンロードし、適用するのは次のコールド起動。
// iOS ではアプリが長くバックグラウンドに残るので、緊急の修正が届くまで数日かかることがある。
//
// そこで、フォアグラウンドに戻ったときに (間隔を空けて) 新しい update を確かめてダウンロードし、
// 適用待ちの update があれば控えめなバナーで「再起動して更新」を案内する。
// 勝手に reload はしない (入力途中のフォームなど、画面の状態が消えるため)。案内を閉じても、
// 次のコールド起動では expo-updates がそのまま適用する。
//
// 開発中 (__DEV__) と updates が無効なビルド (dev クライアント・Expo Go) では何もしない。

import { useCallback, useEffect, useRef, useState } from "react";
import { AppState, type AppStateStatus } from "react-native";
import * as Updates from "expo-updates";

/** フォアグラウンド復帰で確かめる間隔。起動時の確認 (expo-updates が自動で行う) からも数える */
export const OTA_FOREGROUND_CHECK_INTERVAL_MS = 15 * 60 * 1000;

export interface OtaUpdatePrompt {
  /** 適用待ちの update があり、案内を出すとき true */
  visible: boolean;
  /** 再起動 (reloadAsync) の途中 */
  applying: boolean;
  /** 今すぐ再起動して update を適用する */
  apply: () => void;
  /** 案内を閉じる (次のコールド起動で適用される) */
  dismiss: () => void;
}

export interface UseOtaUpdatePromptOptions {
  /** 既定: 開発中でなく、updates が有効なビルドのとき */
  enabled?: boolean;
  /** テスト用: 現在時刻 (ms) */
  now?: () => number;
}

export function isOtaUpdatePromptEnabled(): boolean {
  return !__DEV__ && Updates.isEnabled;
}

export function useOtaUpdatePrompt(options: UseOtaUpdatePromptOptions = {}): OtaUpdatePrompt {
  const enabled = options.enabled ?? isOtaUpdatePromptEnabled();
  const now = options.now ?? Date.now;
  const { isUpdatePending } = Updates.useUpdates();
  const [dismissed, setDismissed] = useState(false);
  const [applying, setApplying] = useState(false);
  const lastCheckAtRef = useRef<number | null>(null);
  const checkingRef = useRef(false);
  const nowRef = useRef(now);
  nowRef.current = now;

  useEffect(() => {
    if (!enabled) return;
    // 起動時は expo-updates が自動で確かめるので、そこから間隔を数える
    lastCheckAtRef.current = nowRef.current();
    let previous: AppStateStatus = AppState.currentState;

    const subscription = AppState.addEventListener("change", (next) => {
      const cameToForeground = previous !== "active" && next === "active";
      previous = next;
      if (!cameToForeground || checkingRef.current) return;
      const current = nowRef.current();
      if (lastCheckAtRef.current !== null && current - lastCheckAtRef.current < OTA_FOREGROUND_CHECK_INTERVAL_MS) {
        return;
      }
      lastCheckAtRef.current = current;
      checkingRef.current = true;
      void (async () => {
        try {
          const result = await Updates.checkForUpdateAsync();
          // ダウンロードが終わると useUpdates の isUpdatePending が true になり、案内が出る
          if (result.isAvailable) await Updates.fetchUpdateAsync();
        } catch {
          // 圏外・サーバーの一時的なエラーなど。次の復帰・起動で確かめ直す
        } finally {
          checkingRef.current = false;
        }
      })();
    });
    return () => subscription.remove();
  }, [enabled]);

  const apply = useCallback(() => {
    setApplying(true);
    Updates.reloadAsync().catch((error: unknown) => {
      console.error("アップデートの適用 (再起動) に失敗しました:", error);
      setApplying(false);
    });
  }, []);

  const dismiss = useCallback(() => setDismissed(true), []);

  return {
    visible: enabled && isUpdatePending && !dismissed,
    applying,
    apply,
    dismiss,
  };
}
