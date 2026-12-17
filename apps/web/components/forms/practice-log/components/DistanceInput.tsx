"use client";

import React, { useState } from "react";
import { cn } from "@/utils/cn";
import { chipClass } from "./SelectChips";
import { ChipScrollRow } from "@/components/ui/ChipScrollRow";
import { SEGMENTED_SWITCH_TRACK } from "@/components/ui/segmentedSwitchStyles";
import { DISTANCE_PRESETS } from "../types";

/** 「その他」の数値入力欄。テンプレート作成モーダルの距離も同じものを読む */
export const CUSTOM_DISTANCE_INPUT_CLASS =
  "h-10 sm:h-12 w-20 px-3 py-0.5 sm:py-1.5 rounded-md border border-blue-600 bg-white text-sm text-center focus:outline-none focus:ring-2 focus:ring-blue-500 [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none";

interface DistanceInputProps {
  /** 現在の距離値 (PracticeMenu.distance と同じ number | "" 形式) */
  value: number | "";
  /** 距離変更時のコールバック。既存 onUpdate/onChange と揃えて文字列で渡す */
  onChange: (value: string) => void;
  label: string;
  /** 「その他」チップのラベル */
  otherLabel: string;
  /** 数字以外を打って無視したときに出す案内 (例: 「距離は整数 (m) で入力してください」)。省略すると案内は出さない */
  integerHint?: string;
  /** data-testid の接頭辞 (例: "practice-distance" → practice-distance-preset-25 等) */
  testIdPrefix: string;
  /** 「その他」入力欄を表示した瞬間に autoFocus するか (PracticeMenuItem は true) */
  autoFocusCustomInput?: boolean;
}

/**
 * 距離入力(プリセットチップ + その他で直接入力)。
 * PracticeMenuItem の距離 UI を切り出した共通部品。
 * 「その他」もスイッチの1項目で、選んでいる間だけ数値入力欄を枠の外に出す。
 * 練習ログ入力・目標管理 (goals) の両方から利用する。
 */
export default function DistanceInput({
  value,
  onChange,
  label,
  otherLabel,
  integerHint,
  testIdPrefix,
  autoFocusCustomInput = true,
}: DistanceInputProps) {
  // 数字以外を打って無視したとき、その場でわかるように出す案内 (空・フォーカスが外れる・プリセット選択で消す)
  const [showIntegerHint, setShowIntegerHint] = useState(false);
  // 距離がプリセット外(空含む)なら「その他」入力モードで開始
  const [showCustomDistance, setShowCustomDistance] = useState(
    () => value === "" || !(DISTANCE_PRESETS as readonly number[]).includes(Number(value)),
  );

  return (
    <div>
      <label className="block text-[10px] sm:text-sm font-medium text-gray-700 mb-0.5 sm:mb-2">
        {label} <span className="text-red-500">*</span>
      </label>
      {/* 枠 (プリセット + 「その他」) と数値入力欄。入力欄は枠の外の右隣に置き、
          幅が足りなければ折り返して下に出す */}
      <div className="flex flex-wrap items-center gap-2">
        <div className="min-w-0 max-w-full">
          <ChipScrollRow data-testid={`chiprow-${testIdPrefix}-preset`}>
            <div className={SEGMENTED_SWITCH_TRACK}>
              {DISTANCE_PRESETS.map((preset) => {
                const selected = !showCustomDistance && Number(value) === preset;
                return (
                  <button
                    key={preset}
                    type="button"
                    onClick={() => {
                      setShowIntegerHint(false);
                      setShowCustomDistance(false);
                      onChange(String(preset));
                    }}
                    className={cn(chipClass(selected), "min-w-12")}
                    aria-pressed={selected}
                    data-testid={`${testIdPrefix}-preset-${preset}`}
                  >
                    {preset}
                  </button>
                );
              })}
              <button
                type="button"
                onClick={() => {
                  // すでに「その他」なら入力済みの値を消さない
                  if (showCustomDistance) return;
                  onChange("");
                  setShowCustomDistance(true);
                }}
                className={chipClass(showCustomDistance)}
                aria-pressed={showCustomDistance}
                data-testid={`${testIdPrefix}-other`}
              >
                {otherLabel}
              </button>
            </div>
          </ChipScrollRow>
        </div>
        {showCustomDistance && (
          // 高さ・padding の根拠: components/ui/Input.tsx の「16px ズーム防止 box サイズ根拠」参照。
          // 高さは隣の枠の外形 (項目 h-8 sm:h-10 + 枠の p-1 の上下 8px = 40px / 48px、計算値) に
          // 合わせて h-10 sm:h-12。padding は py-0.5 sm:py-1.5 のまま (箱の高さは固定)。
          <input
            type="number"
            inputMode="numeric"
            value={value}
            // 距離は整数 (DB も整数列)。小数・指数・符号は入力できないようにする
            // (小数を受け付けると 12.5 がそのまま保存に渡り、整数列に入らない)
            onKeyDown={(e) => {
              if ([".", ",", "e", "E", "+", "-"].includes(e.key)) {
                e.preventDefault();
                setShowIntegerHint(true);
              }
            }}
            onChange={(e) => {
              if (e.target.value !== "" && !/^\d+$/.test(e.target.value)) {
                setShowIntegerHint(true);
                return;
              }
              // 案内は数字を足しても残す (「12.5」の「12.」を無視して 125 になっても気づけるように)。
              // 空・フォーカスが外れる・プリセット選択で消す
              if (e.target.value === "") setShowIntegerHint(false);
              onChange(e.target.value);
            }}
            onBlur={() => setShowIntegerHint(false)}
            placeholder="100"
            min={1}
            required
            autoFocus={autoFocusCustomInput}
            aria-label={label}
            data-testid={testIdPrefix}
            className={CUSTOM_DISTANCE_INPUT_CLASS}
          />
        )}
      </div>
      {showCustomDistance && showIntegerHint && integerHint && (
        <p role="alert" className="mt-1 text-xs text-red-600" data-testid={`${testIdPrefix}-integer-hint`}>
          {integerHint}
        </p>
      )}
    </div>
  );
}
