"use client";

import React, { ReactNode, useEffect, useId, useRef, type KeyboardEvent } from "react";
import { useTranslations } from "next-intl";
import { XMarkIcon } from "@heroicons/react/24/outline";

interface BaseModalProps {
  isOpen: boolean;
  onClose: () => void;
  title?: string;
  children: ReactNode;
  size?: "sm" | "md" | "lg" | "xl";
  showCloseButton?: boolean;
}

/**
 * 汎用のモーダル。
 * - role="dialog" / aria-modal を付け、見出し (title) があればそれをダイアログの名前にする
 * - 開いたらダイアログの中へフォーカスを移し (中で autoFocus しているものがあればそのまま)、
 *   閉じたら開く前の要素へ戻す
 * - Esc で閉じる (背景を押したとき・× と同じ onClose)。中に入れ子のダイアログ
 *   (ConfirmDialog など) があり、そちらで押された Esc と、日本語入力の変換中の Esc には反応しない
 */
export default function BaseModal({
  isOpen,
  onClose,
  title,
  children,
  size = "md",
  showCloseButton = true,
}: BaseModalProps) {
  const t = useTranslations("common");
  const titleId = useId();
  const dialogRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!isOpen) return;
    const previouslyFocused =
      typeof document !== "undefined" ? (document.activeElement as HTMLElement | null) : null;
    const dialog = dialogRef.current;
    if (dialog && !dialog.contains(document.activeElement)) {
      dialog.focus();
    }
    return () => {
      // 閉じたら開く前の要素へ戻す (DOM から外れていたら何もしない)
      if (previouslyFocused && previouslyFocused.isConnected) {
        previouslyFocused.focus();
      }
    };
  }, [isOpen]);

  if (!isOpen) return null;

  const sizeClasses = {
    sm: "max-w-md",
    md: "max-w-lg",
    lg: "max-w-2xl",
    xl: "max-w-4xl",
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    // 日本語入力の変換中の Esc は変換の取り消しなので、閉じない (閉じると入力が消える)。
    // keyCode 229 は、変換中に isComposing が立たないブラウザ (Safari の一部) 向け
    if (event.nativeEvent.isComposing || event.keyCode === 229) return;
    if (event.key !== "Escape" || event.defaultPrevented) return;
    // 入れ子のダイアログ (ポータルを含む) の中で押された Esc は、そちらに任せる
    const target = event.target as HTMLElement | null;
    const ownerDialog = target?.closest?.('[role="dialog"], [role="alertdialog"]');
    if (ownerDialog && ownerDialog !== dialogRef.current) return;
    event.stopPropagation();
    onClose();
  };

  const handleOverlayKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      onClose();
    }
  };

  return (
    <div className="fixed inset-0 z-50 overflow-y-auto">
      <div className="flex min-h-screen items-center justify-center px-2 sm:p-4">
        {/* オーバーレイ */}
        <div
          className="fixed inset-0 bg-black/40 transition-opacity"
          onClick={onClose}
          onKeyDown={handleOverlayKeyDown}
          role="button"
          tabIndex={0}
          // × ボタン (aria.close) と同じ名前にすると、読み上げで「閉じる」が 2 つ並ぶので分ける
          aria-label={t("aria.closeByOverlay")}
        />

        {/* モーダルコンテンツ */}
        <div
          ref={dialogRef}
          role="dialog"
          aria-modal="true"
          aria-labelledby={title ? titleId : undefined}
          tabIndex={-1}
          onKeyDown={handleKeyDown}
          className={`relative bg-white rounded-lg shadow-xl w-full focus:outline-none ${sizeClasses[size]}`}
        >
          {/* ヘッダー */}
          {(title || showCloseButton) && (
            <div className="flex items-center justify-between p-3 sm:p-6 border-b border-gray-200">
              {title && (
                <h3 id={titleId} className="text-base sm:text-lg font-semibold text-gray-900">
                  {title}
                </h3>
              )}
              {showCloseButton && (
                <button
                  onClick={onClose}
                  className="text-gray-400 hover:text-gray-600 transition-colors"
                  aria-label={t("aria.close")}
                >
                  <XMarkIcon className="h-6 w-6" />
                </button>
              )}
            </div>
          )}

          {/* コンテンツ */}
          <div className="p-3 sm:p-6">{children}</div>
        </div>
      </div>
    </div>
  );
}
