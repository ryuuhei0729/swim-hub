"use client";

import React, { useEffect, useRef } from "react";
import { createPortal } from "react-dom";
import { useTranslations } from "next-intl";
import {
  ExclamationTriangleIcon,
  InformationCircleIcon,
  XMarkIcon,
} from "@heroicons/react/24/outline";
import { cn } from "@/utils/cn";
import { lockBodyScroll } from "@/utils/scrollLock";

interface ConfirmDialogProps {
  isOpen: boolean;
  onConfirm: () => void;
  onCancel: () => void;
  title: string;
  message: string;
  confirmLabel?: string;
  cancelLabel?: string;
  variant?: "danger" | "warning" | "info";
  onTertiary?: () => void;
  tertiaryLabel?: string;
  /**
   * 開いたときにフォーカスを当てるボタン (既定は確認ボタン)。
   * 確認ボタンが取り消せない操作 (入力の破棄など) のときは "cancel" にして、Enter の押し間違いで実行されないようにする
   */
  initialFocus?: "confirm" | "cancel";
  /**
   * 右上の × を出さない。「キャンセル」と「実行」の2択だけにしたい確認 (入力済みのログの削除など) で、
   * × がどちらの意味か紛れないようにする
   */
  hideCloseButton?: boolean;
}

export default function ConfirmDialog({
  isOpen,
  onConfirm,
  onCancel,
  title,
  message,
  confirmLabel,
  cancelLabel,
  variant = "warning",
  onTertiary,
  tertiaryLabel,
  initialFocus = "confirm",
  hideCloseButton = false,
}: ConfirmDialogProps) {
  const tCommon = useTranslations("common");
  const resolvedConfirmLabel = confirmLabel ?? tCommon("submit");
  const resolvedCancelLabel = cancelLabel ?? tCommon("cancel");
  const confirmButtonRef = useRef<HTMLButtonElement>(null);
  const cancelButtonRef = useRef<HTMLButtonElement>(null);
  const dialogRef = useRef<HTMLDivElement>(null);

  // フォーカストラップとESCキーでの閉じる処理
  useEffect(() => {
    if (!isOpen) return;

    // ダイアログが開いたらフォーカスを確認ボタン (initialFocus="cancel" ならキャンセルボタン) に移動
    (initialFocus === "cancel" ? cancelButtonRef : confirmButtonRef).current?.focus();

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        onCancel();
      }
      // Tab キーでフォーカストラップ
      if (e.key === "Tab" && dialogRef.current) {
        const focusableElements = dialogRef.current.querySelectorAll<HTMLElement>(
          'button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])',
        );
        const firstElement = focusableElements[0];
        const lastElement = focusableElements[focusableElements.length - 1];

        if (e.shiftKey && document.activeElement === firstElement) {
          e.preventDefault();
          lastElement?.focus();
        } else if (!e.shiftKey && document.activeElement === lastElement) {
          e.preventDefault();
          firstElement?.focus();
        }
      }
    };

    // body スクロールを無効化(参照カウント方式。他のオーバーレイ(BottomSheet等)と多重に
    // 開閉されても、すべて閉じた時点でのみ復元される)
    const unlockScroll = lockBodyScroll();

    document.addEventListener("keydown", handleKeyDown);

    return () => {
      document.removeEventListener("keydown", handleKeyDown);
      unlockScroll();
    };
  }, [isOpen, onCancel, initialFocus]);

  if (!isOpen) return null;

  const variantConfig = {
    danger: {
      icon: ExclamationTriangleIcon,
      iconBg: "bg-red-100",
      iconColor: "text-red-600",
      buttonClass: "bg-red-600 hover:bg-red-700 focus:ring-red-500",
    },
    warning: {
      icon: ExclamationTriangleIcon,
      iconBg: "bg-red-100",
      iconColor: "text-red-600",
      buttonClass: "bg-red-600 hover:bg-red-700 focus:ring-red-500",
    },
    info: {
      icon: InformationCircleIcon,
      iconBg: "bg-blue-100",
      iconColor: "text-blue-600",
      buttonClass: "bg-blue-600 hover:bg-blue-700 focus:ring-blue-500",
    },
  };

  const config = variantConfig[variant];
  const Icon = config.icon;

  return createPortal(
    <div
      className="fixed inset-0 z-[100] flex items-center justify-center"
      role="dialog"
      aria-modal="true"
      aria-labelledby="confirm-dialog-title"
      aria-describedby="confirm-dialog-description"
    >
      {/* オーバーレイ */}
      <div
        className="fixed inset-0 bg-black/50 transition-opacity animate-in fade-in duration-200"
        onClick={onCancel}
        aria-hidden="true"
      />

      {/* ダイアログ */}
      <div
        ref={dialogRef}
        className="relative z-101 bg-white rounded-lg shadow-xl max-w-md w-full mx-4 animate-in zoom-in-95 fade-in duration-200"
      >
        {/* 閉じるボタン */}
        {!hideCloseButton && (
          <button
            type="button"
            onClick={onCancel}
            className="absolute top-4 right-4 text-gray-400 hover:text-gray-600 transition-colors"
            aria-label={tCommon("close")}
          >
            <XMarkIcon className="h-5 w-5" />
          </button>
        )}

        <div className="p-6">
          {/* アイコンとタイトル */}
          <div className="flex items-start gap-4">
            <div className={cn("shrink-0 p-2 rounded-full", config.iconBg)}>
              <Icon className={cn("h-6 w-6", config.iconColor)} aria-hidden="true" />
            </div>
            <div className="flex-1 min-w-0">
              <h3 id="confirm-dialog-title" className="text-lg font-semibold text-gray-900">
                {title}
              </h3>
              <p id="confirm-dialog-description" className="mt-2 text-sm text-gray-600 whitespace-pre-line">
                {message}
              </p>
            </div>
          </div>

          {/* ボタン */}
          <div className="mt-6 flex justify-end gap-3">
            <button
              ref={cancelButtonRef}
              type="button"
              onClick={onCancel}
              className="px-4 py-2 text-sm font-medium text-gray-700 bg-white border border-gray-300 rounded-md hover:bg-gray-50 focus:outline-none focus:ring-2 focus:ring-offset-2 focus:ring-gray-500 transition-colors"
            >
              {resolvedCancelLabel}
            </button>
            {onTertiary && tertiaryLabel && (
              <button
                type="button"
                onClick={onTertiary}
                className="px-4 py-2 text-sm font-medium text-gray-700 bg-gray-100 border border-gray-300 rounded-md hover:bg-gray-200 focus:outline-none focus:ring-2 focus:ring-offset-2 focus:ring-gray-500 transition-colors"
              >
                {tertiaryLabel}
              </button>
            )}
            <button
              ref={confirmButtonRef}
              type="button"
              onClick={onConfirm}
              data-testid="confirm-dialog-confirm-button"
              className={cn(
                "px-4 py-2 text-sm font-medium text-white rounded-md focus:outline-none focus:ring-2 focus:ring-offset-2 transition-colors",
                config.buttonClass,
              )}
            >
              {resolvedConfirmLabel}
            </button>
          </div>
        </div>
      </div>
    </div>,
    document.body,
  );
}
