"use client";

import React from "react";
import type { PracticeTag } from "@apps/shared/types";
import { ChipScrollRow } from "@/components/ui/ChipScrollRow";
import { cn } from "@/utils/cn";

interface PracticeTagChipsProps {
  /** 並べるタグ (使われた回数が多い順に並べ替え済み) */
  tags: PracticeTag[];
  /** 選んでいるタグ。null は何も選んでいない (最近の練習の一覧) */
  selectedTagId: string | null;
  onSelect: (tagId: string | null) => void;
}

/**
 * 練習一覧の上に並べるタグのボタン (mobile の PracticeTagChips と同じ)。
 * タグを押すとそのタグが付いたメニューだけの一覧に切り替わり、選んでいるタグをもう一度押すと
 * 解除して最近の練習の一覧に戻る (「すべて」のボタンは置かない)。
 * スマホ幅では横スクロール、sm 以上は折り返す
 */
export default function PracticeTagChips({ tags, selectedTagId, onSelect }: PracticeTagChipsProps) {
  return (
    <ChipScrollRow className="gap-2" data-testid="practice-tag-chips">
      {tags.map((tag) => {
        const selected = selectedTagId === tag.id;
        return (
          <button
            key={tag.id}
            type="button"
            // もう一度押すと解除できるので、選択状態つきのボタン (aria-pressed) にする
            aria-pressed={selected}
            onClick={() => onSelect(selected ? null : tag.id)}
            data-testid={`practice-tag-chip-${tag.id}`}
            className={cn(
              "inline-flex h-[34px] items-center gap-1.5 whitespace-nowrap rounded-full border px-3.5 text-[13px] font-semibold transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500",
              selected
                ? "border-blue-600 bg-blue-600 text-white"
                : "border-gray-300 bg-white text-gray-700 hover:bg-gray-50",
            )}
          >
            {tag.color ? (
              <span
                aria-hidden="true"
                className="h-2 w-2 shrink-0 rounded-full"
                style={{ backgroundColor: selected ? "#FFFFFF" : tag.color }}
              />
            ) : null}
            {tag.name}
          </button>
        );
      })}
    </ChipScrollRow>
  );
}
