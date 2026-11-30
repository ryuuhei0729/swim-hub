"use client";

// =============================================================================
// ボタンを押すと小さなメニューが開く部品 (「⋯」のその他の操作・「＋ 追加 ▾」など)。
//
// - 押せる行は role="menuitem" のボタン。開いたら先頭の行へフォーカスを移し、
//   ↑↓ で行を移動、Esc・外側のクリック・行の選択で閉じる (閉じたら開くボタンへ戻す)
// - カード全体が押せる (role="button") 中に置かれることが多いので、メニューの中の
//   クリックとキー操作はカードへ伝えない (stopPropagation)
// - メニューは開くボタンの真下に absolute で出す。親に overflow-hidden を付けると
//   切れるので、置き場所の要素では overflow を隠さないこと
// =============================================================================

import React, { useCallback, useEffect, useId, useRef, useState } from "react";

export interface ActionMenuItem {
  key: string;
  label: string;
  onSelect: () => void;
  icon?: React.ComponentType<{ className?: string }>;
  /** danger = 削除など取り消せない操作 (赤字) */
  tone?: "default" | "danger";
  disabled?: boolean;
  testId?: string;
}

interface ActionMenuProps {
  items: readonly ActionMenuItem[];
  /** メニューの名前。開くボタンの中身がアイコンだけのときは、ボタンの読み上げ名にも使う */
  label: string;
  /**
   * 開くボタンに文字が見えているか。見えているときはボタンに aria-label を付けない
   * (見えている文字と読み上げ名が食い違わないように)
   */
  triggerHasText?: boolean;
  /** 開くボタンの中身 */
  trigger: React.ReactNode;
  triggerClassName: string;
  /** メニューをボタンの左端・右端どちらに揃えるか */
  align?: "left" | "right";
  testId?: string;
}

export default function ActionMenu({
  items,
  label,
  triggerHasText = false,
  trigger,
  triggerClassName,
  align = "right",
  testId,
}: ActionMenuProps) {
  const [isOpen, setIsOpen] = useState(false);
  const menuId = useId();
  const rootRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const itemRefs = useRef<(HTMLButtonElement | null)[]>([]);

  const close = useCallback((returnFocus: boolean) => {
    setIsOpen(false);
    if (returnFocus) triggerRef.current?.focus();
  }, []);

  // 外側を押したら閉じる (フォーカスは押した先に任せる)
  useEffect(() => {
    if (!isOpen) return;
    const handlePointerDown = (event: MouseEvent | TouchEvent) => {
      if (rootRef.current && !rootRef.current.contains(event.target as Node)) close(false);
    };
    document.addEventListener("mousedown", handlePointerDown);
    document.addEventListener("touchstart", handlePointerDown);
    return () => {
      document.removeEventListener("mousedown", handlePointerDown);
      document.removeEventListener("touchstart", handlePointerDown);
    };
  }, [isOpen, close]);

  // 開いたら最初に押せる行へフォーカスを移す
  useEffect(() => {
    if (!isOpen) return;
    itemRefs.current.find((item) => item && !item.disabled)?.focus();
  }, [isOpen]);

  const moveFocus = (step: 1 | -1) => {
    const enabled = itemRefs.current.filter(
      (item): item is HTMLButtonElement => !!item && !item.disabled,
    );
    if (enabled.length === 0) return;
    const current = enabled.findIndex((item) => item === document.activeElement);
    const next = (current + step + enabled.length) % enabled.length;
    enabled[next]?.focus();
  };

  const handleMenuKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    if (event.key === "Escape") {
      event.preventDefault();
      close(true);
    } else if (event.key === "ArrowDown") {
      event.preventDefault();
      moveFocus(1);
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      moveFocus(-1);
    } else if (event.key === "Tab") {
      close(false);
    }
  };

  return (
    <div
      ref={rootRef}
      className="relative inline-block"
      // カード (role="button") の中に置かれるので、ここでのクリック・キー操作はカードへ伝えない
      onClick={(event) => event.stopPropagation()}
      onKeyDown={(event) => event.stopPropagation()}
    >
      <button
        ref={triggerRef}
        type="button"
        aria-label={triggerHasText ? undefined : label}
        aria-haspopup="menu"
        aria-expanded={isOpen}
        aria-controls={isOpen ? menuId : undefined}
        onClick={() => setIsOpen((prev) => !prev)}
        onKeyDown={(event) => {
          if (event.key === "ArrowDown" && !isOpen) {
            event.preventDefault();
            setIsOpen(true);
          } else if (event.key === "Escape" && isOpen) {
            // マウスで開いたあとフォーカスがこのボタンに戻っている場合も Esc で閉じる
            event.preventDefault();
            close(true);
          }
        }}
        data-testid={testId}
        className={triggerClassName}
      >
        {trigger}
      </button>
      {isOpen && (
        <div
          id={menuId}
          role="menu"
          aria-label={label}
          onKeyDown={handleMenuKeyDown}
          className={`absolute top-full z-20 mt-1 min-w-44 rounded-lg border border-gray-200 bg-white p-1 shadow-lg ${
            align === "right" ? "right-0" : "left-0"
          }`}
        >
          {items.map((item, index) => {
            const Icon = item.icon;
            return (
              <button
                key={item.key}
                ref={(element) => {
                  itemRefs.current[index] = element;
                }}
                type="button"
                role="menuitem"
                disabled={item.disabled}
                onClick={() => {
                  close(true);
                  item.onSelect();
                }}
                data-testid={item.testId}
                className={`flex w-full items-center gap-2 whitespace-nowrap rounded-md px-3 py-2 text-left text-sm transition-colors focus:outline-none disabled:cursor-not-allowed disabled:opacity-50 ${
                  item.tone === "danger"
                    ? "text-red-600 hover:bg-red-50 focus:bg-red-50"
                    : "text-gray-700 hover:bg-gray-100 focus:bg-gray-100"
                }`}
              >
                {Icon && <Icon className="h-4 w-4 shrink-0" aria-hidden="true" />}
                {item.label}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}
