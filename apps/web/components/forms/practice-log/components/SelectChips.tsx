"use client";

import React from "react";
import { cn } from "@/utils/cn";
import { ChipScrollRow } from "@/components/ui/ChipScrollRow";
import {
  SEGMENTED_SWITCH_TRACK,
  SEGMENTED_SWITCH_ITEM_BASE,
  SEGMENTED_SWITCH_ITEM_SELECTED,
  SEGMENTED_SWITCH_ITEM_UNSELECTED,
} from "@/components/ui/segmentedSwitchStyles";

/**
 * 選択式スイッチ項目の共通クラス。枠 (SEGMENTED_SWITCH_TRACK) の中に置く。
 * 高さは h-8 sm:h-10 のまま (隣に並ぶ距離の数値入力欄 DistanceInput と高さを揃えるため)。
 */
export function chipClass(selected: boolean) {
  return cn(
    SEGMENTED_SWITCH_ITEM_BASE,
    "h-8 sm:h-10 px-3 text-sm",
    selected ? SEGMENTED_SWITCH_ITEM_SELECTED : SEGMENTED_SWITCH_ITEM_UNSELECTED,
  );
}

interface SelectChipsProps {
  options: { value: string; label: React.ReactNode }[];
  value: string;
  onChange: (value: string) => void;
  testIdPrefix: string;
}

/** 単一選択のチップボタン群(種目・カテゴリ用) */
export function SelectChips({ options, value, onChange, testIdPrefix }: SelectChipsProps) {
  return (
    <ChipScrollRow role="group" data-testid={`chiprow-${testIdPrefix}`}>
      <div className={SEGMENTED_SWITCH_TRACK}>
        {options.map((opt) => {
          const selected = opt.value === value;
          return (
            <button
              key={opt.value}
              type="button"
              onClick={() => onChange(opt.value)}
              aria-pressed={selected}
              className={chipClass(selected)}
              data-testid={`${testIdPrefix}-${opt.value}`}
            >
              {opt.label}
            </button>
          );
        })}
      </div>
    </ChipScrollRow>
  );
}
