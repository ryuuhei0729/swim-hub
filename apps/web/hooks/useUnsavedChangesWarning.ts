"use client";

import { useEffect, useRef, useState, useCallback } from "react";

interface UseUnsavedChangesWarningOptions {
  isOpen: boolean;
  hasUnsavedChanges: boolean;
  isSubmitted?: boolean;
  onClose?: () => void;
}

interface UseUnsavedChangesWarningReturn {
  /** 確認ダイアログを表示するかどうか */
  showConfirmDialog: boolean;
  /** 確認ダイアログのコンテキスト（'close': 閉じるボタン, 'back': ブラウザバック） */
  confirmContext: "close" | "back";
  /** 閉じる・離れる操作のハンドラ（未保存変更がある場合は確認ダイアログを表示） */
  handleClose: () => boolean;
  /**
   * 確認ダイアログで「閉じる/戻る」を選択した時のハンドラ。close 文脈は onClose を呼ぶ。
   * back 文脈 (ブラウザバック) はページの履歴を2つ戻ってこのページを離れる
   * (戻り先が無ければダイアログを閉じて留まる)。モーダルの中だけで使う用途には向かない
   */
  handleConfirmClose: () => void;
  /** 確認ダイアログで「キャンセル」を選択した時のハンドラ */
  handleCancelClose: () => void;
  /**
   * 保存してから別のページへ移るときに、router.push の代わりに使う。
   * 離脱確認のために積んだ目印の履歴の上にいるときは router.replace でその目印を移動先に
   * 置き換え、いないときは router.push で移る。router.push のままだと目印の履歴が間に残り、
   * 移った先からブラウザバックするとこのページが2回続く (#70)。
   * history.back() のような非同期の操作はしないので、移動を打ち消すことは無い
   */
  navigateAfterSave: (router: SaveNavigationRouter, href: string) => void;
}

/** navigateAfterSave に渡すルーター (next/navigation・@/i18n/navigation の useRouter) */
export interface SaveNavigationRouter {
  push: (href: string) => void;
  /** テストのモックなどで無いときは push で移る */
  replace?: (href: string) => void;
}

/**
 * 未保存の変更がある場合に離脱警告を表示するフック（拡張版）。ページ単位で使う
 * (OnboardingWizard / チーム代理入力ページ)。
 *
 * 機能:
 * - ブラウザのbeforeunloadイベントで警告を表示
 * - ブラウザバック時に確認ダイアログを表示し、「戻る」で直前のページへ戻る
 * - 閉じる・戻るボタン押下時に確認ダイアログを表示
 * - ConfirmDialogコンポーネントとの連携をサポート
 *
 * @example
 * const {
 *   showConfirmDialog,
 *   confirmContext,
 *   handleClose,
 *   handleConfirmClose,
 *   handleCancelClose
 * } = useUnsavedChangesWarning({
 *   isOpen,
 *   hasUnsavedChanges,
 *   isSubmitted,
 *   onClose
 * })
 *
 * // 閉じるボタン
 * <button onClick={() => { if (handleClose()) onClose() }}>閉じる</button>
 *
 * // 確認ダイアログ
 * <ConfirmDialog
 *   isOpen={showConfirmDialog}
 *   onConfirm={handleConfirmClose}
 *   onCancel={handleCancelClose}
 * />
 */
/**
 * 離脱確認のために積む履歴の目印。Next.js の pushState のパッチは自前の状態 (__NA など) を
 * この中にコピーするので、Next.js の popstate の処理もそのまま効く
 */
const GUARD_STATE_KEY = "__swimhubUnsavedGuard";

function pushGuardEntry() {
  window.history.pushState({ [GUARD_STATE_KEY]: true }, "", window.location.href);
}

/**
 * 破棄して閉じるときに目印の履歴を取り除く history.back() の popstate を待つ上限。
 * 同じ文書の中で戻る操作なので popstate は必ず届くが、極端に遅いときに止まらないようにする
 */
const GUARD_REMOVAL_TIMEOUT_MS = 2000;
/**
 * 離れる途中 (leavingRef) のまま移動が終わらずにこの画面が残ったときに、離脱確認
 * (beforeunload) を元に戻すまでの時間
 */
const LEAVING_RESET_MS = 2000;

function isOnGuardEntry(): boolean {
  const state = window.history.state as Record<string, unknown> | null;
  return !!state && state[GUARD_STATE_KEY] === true;
}

export function useUnsavedChangesWarning({
  isOpen,
  hasUnsavedChanges,
  isSubmitted = false,
  onClose,
}: UseUnsavedChangesWarningOptions): UseUnsavedChangesWarningReturn {
  const [showConfirmDialog, setShowConfirmDialog] = useState(false);
  const [confirmContext, setConfirmContext] = useState<"close" | "back">("close");
  const ignorePopStateRef = useRef(false);
  // 確認で「戻る」を選んで離れる途中。別ドキュメントへ戻るときにブラウザ標準の
  // 離脱確認 (beforeunload) まで重ねて出さないために使う
  const leavingRef = useRef(false);
  const pushedRef = useRef(false);
  const leavingTimerRef = useRef<number | null>(null);

  /** 離れる途中にする。移動が終わらずにこの画面が残ったら、少し待って戻す */
  const markLeaving = useCallback(() => {
    leavingRef.current = true;
    if (leavingTimerRef.current !== null) window.clearTimeout(leavingTimerRef.current);
    leavingTimerRef.current = window.setTimeout(() => {
      leavingRef.current = false;
      leavingTimerRef.current = null;
    }, LEAVING_RESET_MS);
  }, []);

  useEffect(
    () => () => {
      if (leavingTimerRef.current !== null) window.clearTimeout(leavingTimerRef.current);
    },
    [],
  );

  // モーダルが閉じた時にリセット
  useEffect(() => {
    if (!isOpen) {
      setShowConfirmDialog(false);
      ignorePopStateRef.current = false;
      pushedRef.current = false;
    }
  }, [isOpen]);

  // ブラウザの離脱防止
  useEffect(() => {
    if (!isOpen || !hasUnsavedChanges || isSubmitted) return;

    const handleBeforeUnload = (e: BeforeUnloadEvent) => {
      if (leavingRef.current) return;
      e.preventDefault();
      e.returnValue = "";
    };

    const handlePopState = () => {
      if (ignorePopStateRef.current) {
        ignorePopStateRef.current = false;
        return;
      }
      if (hasUnsavedChanges && !isSubmitted) {
        pushGuardEntry();
        setConfirmContext("back");
        setShowConfirmDialog(true);
      }
    };

    window.addEventListener("beforeunload", handleBeforeUnload);
    if (!pushedRef.current) {
      pushGuardEntry();
      pushedRef.current = true;
    }
    window.addEventListener("popstate", handlePopState);

    return () => {
      window.removeEventListener("beforeunload", handleBeforeUnload);
      window.removeEventListener("popstate", handlePopState);
    };
  }, [isOpen, hasUnsavedChanges, isSubmitted]);

  /**
   * 破棄して閉じるとき用: 目印の履歴の上にいれば history.back() で取り除き、popstate を待って解決する
   * (届かなければ GUARD_REMOVAL_TIMEOUT_MS で進める)。目印の上にいなければすぐ解決する
   */
  const removeGuardEntry = useCallback((): Promise<void> => {
    pushedRef.current = false;
    if (typeof window === "undefined" || !isOnGuardEntry()) return Promise.resolve();
    return new Promise<void>((resolve) => {
      let done = false;
      const finish = () => {
        if (done) return;
        done = true;
        window.removeEventListener("popstate", finish);
        window.clearTimeout(timer);
        ignorePopStateRef.current = false;
        resolve();
      };
      const timer = window.setTimeout(finish, GUARD_REMOVAL_TIMEOUT_MS);
      window.addEventListener("popstate", finish);
      // この戻る操作を、ブラウザバックの確認として扱わない
      ignorePopStateRef.current = true;
      markLeaving();
      window.history.back();
    });
  }, [markLeaving]);

  const navigateAfterSave = useCallback((router: SaveNavigationRouter, href: string) => {
    const onGuard = typeof window !== "undefined" && isOnGuardEntry();
    pushedRef.current = false;
    if (onGuard && typeof router.replace === "function") {
      router.replace(href);
    } else {
      router.push(href);
    }
  }, []);

  // 変更を元に戻して未保存の変更が無くなったら、積んだ目印の履歴を取り除く。
  // 残すと、次のブラウザバックが同じ URL に戻るだけになり空振りする (#70)。
  // まだ目印の上にいるときだけ戻る (別のページへ移った後に戻ると、その移動を打ち消してしまう)。
  // 保存して離れる (isSubmitted) ときは、呼び出し側の画面遷移と競合するので触らない
  // (呼び出し側が router.push の代わりに navigateAfterSave を使い、目印を移動先で置き換える)
  useEffect(() => {
    if (!isOpen || hasUnsavedChanges || isSubmitted || !pushedRef.current) return;
    pushedRef.current = false;
    if (isOnGuardEntry()) {
      window.history.back();
    }
  }, [isOpen, hasUnsavedChanges, isSubmitted]);

  // モーダル閉じるハンドラ
  const handleClose = useCallback((): boolean => {
    if (hasUnsavedChanges && !isSubmitted) {
      setConfirmContext("close");
      setShowConfirmDialog(true);
      return false;
    }
    return true;
  }, [hasUnsavedChanges, isSubmitted]);

  // 確認ダイアログで「閉じる」を選択
  const handleConfirmClose = useCallback(() => {
    setShowConfirmDialog(false);
    if (confirmContext === "back") {
      // ブラウザバックの popstate では、上の handlePopState が同じ URL を積み直して
      // このページに留めている。1つ戻るだけではその積み直しの手前 (同じ URL) に着くので
      // ページを離れない。2つ戻って、ブラウザバックで本来行きたかったページへ移る。
      // 積み直しで先の履歴は消えているので、いまは履歴の末尾にいる。2つ前があるのは
      // length >= 3 のときだけ。新しいタブで開いた等で戻り先が無ければ、ダイアログを
      // 閉じて留まる (フラグも立てないので、以後の離脱確認はそのまま効く)
      if (window.history.length >= 3) {
        ignorePopStateRef.current = true;
        markLeaving();
        window.history.go(-2);
      }
    } else if (onClose) {
      // 破棄して閉じる: 目印の履歴を取り除いてから閉じる (onClose はたいてい別のページへ移るので、
      // 先に取り除かないと移った先からのブラウザバックでこのページが2回続く)
      if (isOnGuardEntry()) {
        void removeGuardEntry().then(onClose);
      } else {
        pushedRef.current = false;
        onClose();
      }
    }
  }, [confirmContext, onClose, removeGuardEntry, markLeaving]);

  // 確認ダイアログで「キャンセル」を選択
  const handleCancelClose = useCallback(() => {
    setShowConfirmDialog(false);
  }, []);

  return {
    showConfirmDialog,
    confirmContext,
    handleClose,
    handleConfirmClose,
    handleCancelClose,
    navigateAfterSave,
  };
}

export default useUnsavedChangesWarning;
