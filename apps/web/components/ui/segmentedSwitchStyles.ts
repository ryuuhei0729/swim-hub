// セグメントスイッチ (グレーの枠の中に選択肢を並べ、選択中だけ塗る) の共通クラス。
// 距離・種目・泳法などの単一選択ラベルが読む。ランキングの FilterRadioGroup の
// variant="switch" と同じ枠・同じ並びで、違いは選択中の色だけ (あちらは白、こちらは青地に白)。
// FilterRadioGroup 側は別の定義のまま (選択中を白にしておくため) で、この定数は読んでいない。
//
// 使い方: <ChipScrollRow><div className={SEGMENTED_SWITCH_TRACK}>…ボタン…</div></ChipScrollRow>
// 各ボタンは `cn(SEGMENTED_SWITCH_ITEM_BASE, 高さ・余白, selected ? SELECTED : UNSELECTED)`。
// 高さ・横余白は置き場所ごとに違う (練習ログは h-8 sm:h-10 を守る必要がある) ので呼び出し側が足す。

/** 枠。sm 未満は ChipScrollRow の中で1行のまま横スクロール、sm 以上は枠の中で折り返す */
export const SEGMENTED_SWITCH_TRACK =
  "flex items-center gap-0.5 rounded-lg bg-gray-100 p-1 sm:flex-wrap";

/**
 * 項目の共通部分。選択状態の色・太さは下の2つが持つ。
 * フォーカスの輪は focus-visible (キーボード操作のときだけ) にする。`focus:` にすると
 * マウスで押した後も輪が残る (Reviewer 指摘。ランキングの FilterRadioGroup も peer-focus-visible)
 */
export const SEGMENTED_SWITCH_ITEM_BASE =
  "flex items-center justify-center select-none whitespace-nowrap rounded-md transition-colors " +
  "focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500";

/** 選択中: 青地に白 */
export const SEGMENTED_SWITCH_ITEM_SELECTED = "bg-blue-600 text-white font-semibold shadow-sm";

/** 未選択: 枠線なし、背景は枠のグレー */
export const SEGMENTED_SWITCH_ITEM_UNSELECTED = "font-medium text-gray-600 hover:text-gray-900";
