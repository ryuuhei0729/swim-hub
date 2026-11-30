"use client";

import React, { useEffect, useId, useRef } from "react";
import { useTranslations } from "next-intl";
import { TrashIcon } from "@heroicons/react/24/outline";

export interface DeleteConfirmModalProps {
  isOpen: boolean;
  onConfirm: () => void;
  onCancel: () => void;
  /** 通常の確認文言に追加で表示する警告文（例: 紐づく記録の件数警告）。未指定なら非表示 */
  extraMessage?: string;
  /** true の間、確認ボタンを無効化する（例: 件数取得中の二重押下防止） */
  isConfirmDisabled?: boolean;
}

/**
 * 削除確認モーダル
 *
 * ダッシュボード (DayDetailModal) と練習/大会履歴タブ (PracticeDetailModal / CompetitionDetailModal)
 * から共通で利用される。挙動・見た目を完全に一致させるための共通コンポーネント。
 *
 * - role="alertdialog" + aria-modal。見出しと本文をダイアログの名前・説明にする
 * - 開いたらキャンセルボタンへフォーカスを移す (取り消せない操作なので、Enter の押し間違いで
 *   削除しない)。Tab / Shift+Tab は中のボタンの間だけを巡回し、Esc はキャンセルと同じ
 * - 閉じたら開く前の要素へフォーカスを戻す
 *   (これが無いと、キーボードで「⋯」→「削除」と選んだあとフォーカスが裏の「⋯」に残り、
 *    Enter で裏のメニュー → 編集フォームまで重ねて開けてしまった。QA 2026-11-30)
 */
export function DeleteConfirmModal({
  isOpen,
  onConfirm,
  onCancel,
  extraMessage,
  isConfirmDisabled = false,
}: DeleteConfirmModalProps) {
  const t = useTranslations("dashboard");
  const titleId = useId();
  const messageId = useId();
  const dialogRef = useRef<HTMLDivElement>(null);
  const cancelButtonRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!isOpen) return;
    const previouslyFocused =
      typeof document !== "undefined" ? (document.activeElement as HTMLElement | null) : null;
    cancelButtonRef.current?.focus();
    return () => {
      if (previouslyFocused && previouslyFocused.isConnected) previouslyFocused.focus();
    };
  }, [isOpen]);

  if (!isOpen) return null;

  const handleKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    // 日本語入力の変換中の Esc では閉じない
    if (event.nativeEvent.isComposing || event.keyCode === 229) return;
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      onCancel();
      return;
    }
    if (event.key !== "Tab") return;
    const focusable = Array.from(
      dialogRef.current?.querySelectorAll<HTMLButtonElement>("button:not([disabled])") ?? [],
    );
    if (focusable.length === 0) return;
    const first = focusable[0]!;
    const last = focusable[focusable.length - 1]!;
    if (event.shiftKey && document.activeElement === first) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      first.focus();
    } else if (!dialogRef.current?.contains(document.activeElement)) {
      event.preventDefault();
      first.focus();
    }
  };

  return (
    <div className="fixed inset-0 z-60 overflow-y-auto">
      <div className="flex min-h-screen items-center justify-center p-4">
        <div className="fixed inset-0 bg-black/40 transition-opacity"></div>

        <div
          ref={dialogRef}
          role="alertdialog"
          aria-modal="true"
          aria-labelledby={titleId}
          aria-describedby={messageId}
          onKeyDown={handleKeyDown}
          className="relative bg-white rounded-lg shadow-2xl border-2 border-red-300 w-full max-w-lg"
          data-testid="confirm-dialog"
        >
          <div className="bg-white px-4 pt-5 pb-4 sm:p-6 sm:pb-4">
            <div className="sm:flex sm:items-start">
              <div className="mx-auto shrink-0 flex items-center justify-center h-12 w-12 rounded-full bg-red-100 sm:mx-0 sm:h-10 sm:w-10">
                <TrashIcon className="h-6 w-6 text-red-600" aria-hidden="true" />
              </div>
              <div className="mt-3 text-center sm:mt-0 sm:ml-4 sm:text-left">
                <h3 id={titleId} className="text-lg leading-6 font-medium text-gray-900">
                  {t("deleteConfirm.title")}
                </h3>
                <div className="mt-2">
                  <p id={messageId} className="text-sm text-gray-500">
                    {t("deleteConfirm.message")}
                  </p>
                  {extraMessage && (
                    <p className="text-sm text-red-600 mt-1" data-testid="delete-confirm-extra-message">
                      {extraMessage}
                    </p>
                  )}
                </div>
              </div>
            </div>
          </div>
          <div className="bg-gray-50 px-4 py-3 sm:px-6 sm:flex sm:flex-row-reverse">
            <button
              type="button"
              className="w-full inline-flex justify-center rounded-md border border-transparent shadow-sm px-4 py-2 bg-red-600 text-base font-medium text-white hover:bg-red-700 focus:outline-none focus:ring-2 focus:ring-offset-2 focus:ring-red-500 sm:ml-3 sm:w-auto sm:text-sm disabled:opacity-50 disabled:cursor-not-allowed"
              onClick={onConfirm}
              disabled={isConfirmDisabled}
              data-testid="confirm-delete-button"
            >
              {t("deleteConfirm.confirm")}
            </button>
            <button
              type="button"
              className="mt-3 w-full inline-flex justify-center rounded-md border border-gray-300 shadow-sm px-4 py-2 bg-white text-base font-medium text-gray-700 hover:bg-gray-50 focus:outline-none focus:ring-2 focus:ring-offset-2 focus:ring-indigo-500 sm:mt-0 sm:ml-3 sm:w-auto sm:text-sm"
              ref={cancelButtonRef}
              onClick={onCancel}
              data-testid="cancel-delete-button"
            >
              {t("deleteConfirm.cancel")}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

export default DeleteConfirmModal;
