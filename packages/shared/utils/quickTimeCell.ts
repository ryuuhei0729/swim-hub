// =============================================================================
// 練習タイムの入力欄 1マス分の状態遷移 - Web / Mobile・個人 / 代理入力 共通
//
// 4つの画面 (web の TimeInputModal・TeamTimeInputModal、mobile の PracticeTimeFormScreen・
// TeamPracticeLogBulkFormScreen) で、同じキーを打ったら同じ値になるようにするための置き場。
//
//   - 1本目 (代理入力ではメンバーごとの1本目) は自由入力。「45.6」「1.05.3」「33-2」など
//   - 2本目以降は、フォーカスした時点で直前の本の十の位 (1分以上なら「分.十の位」) を先に入れておく。
//     直前の本が 45.6 なら「4」→「7」で「47.」(「.」は自動)→「8」で「47.8」。
//     自動で入った「.」の位置で「.」を打っても変わらないので、「78」と打っても「7.8」と打っても 47.8
//   - 全部の桁を打てば、打ったとおりの値になる (quickTimeMask.ts の applyQuickMaskInput)
// =============================================================================

import { defaultQuickTimeContext, parseQuickTime, type QuickTimeContext } from "./quickTimeParser";
import {
  applyQuickMaskInput,
  parseQuickOverflowText,
  quickMaskResult,
  quickTimeContextFromSeconds,
  seedFromSeconds,
  type QuickMaskInputResult,
} from "./quickTimeMask";
import { formatTimeShort, parseTime } from "./time";

/** タイムの入力欄が持つ値。画面のエントリーの型はこれを extends する */
export interface QuickTimeCell {
  /** 秒。未確定・未入力は 0 */
  time: number;
  /** 入力欄に出す文字列 */
  displayValue?: string;
  /**
   * 引き継ぎシード ("3" = 十の位のみ、"1.2" = 分.十の位)。文字列 (空文字含む) の間はマスク入力、
   * undefined の間は自由入力 (1本目・既存値の編集・桁があふれた後・区切り文字を打った後)
   */
  quickSeed?: string;
  /** シードに続けて打った数字 (QuickMaskState.typed) */
  quickTyped?: string;
  /** シードの後に打ったキー (QuickMaskState.keys) */
  quickKeys?: string;
  /**
   * 桁のあふれ (貼り付けを含む) で自由入力になった。値は全部ユーザーが打ったものなので、
   * 確定時は直前の本の十の位・分を引き継がずに解釈する
   */
  quickOverflowed?: boolean;
  /**
   * 「3-2」「2.54」のように一の位から打ったときに引き継ぐ、分と十の位。フォーカスしたときは
   * 直前の本から取り、打つたびに contextWhileTyping で更新する。無ければ画面が渡す値を使う
   */
  quickContext?: QuickTimeContext;
  /**
   * 確定したときの表示。表示は小数第1位に整えるので、書き換えずに離れたときにもう一度解釈すると
   * 百分の一秒が落ちる (「33.21」→「33.2」)。これと同じ表示なら解釈し直さない
   */
  confirmedDisplay?: string;
}

/** 読み込んだタイムを表示するマス (0 なら空)。触らずに離れても値も表示も変わらない */
export function savedTimeCell(
  time: number,
  displayValue: string,
): Pick<QuickTimeCell, "time" | "confirmedDisplay"> & { displayValue: string } {
  return time > 0 ? { time, displayValue, confirmedDisplay: displayValue } : { time: 0, displayValue: "" };
}

/**
 * 入力の途中経過 (シードなど) を落とす。保存先に渡すときに使う。
 * マスク入力の表示 (「1.06.2」) は、自由入力を確定したときと同じ形 (「1:06.2」) に整える
 */
export function stripQuickTimeCell<T extends QuickTimeCell>(
  cell: T,
): Omit<T, "quickSeed" | "quickTyped" | "quickKeys" | "quickOverflowed" | "quickContext" | "confirmedDisplay"> {
  const {
    quickSeed: _quickSeed,
    quickTyped: _quickTyped,
    quickKeys: _quickKeys,
    quickOverflowed: _quickOverflowed,
    quickContext: _quickContext,
    confirmedDisplay: _confirmedDisplay,
    ...rest
  } = cell;
  if (cell.quickSeed === undefined || cell.time <= 0) return rest;
  return { ...rest, displayValue: formatTimeShort(cell.time) };
}

/** 自分で何か入れたマスか。引き継いだ十の位が先に入っているだけのマスは数えない */
export function isQuickTimeCellFilled(cell: QuickTimeCell): boolean {
  if (cell.time > 0) return true;
  if (cell.quickSeed !== undefined) return (cell.quickTyped ?? "") !== "";
  return (cell.displayValue ?? "").trim() !== "";
}

/** 打ちかけでない (time が表示と合っている) マスか */
export function isQuickTimeCellSettled(cell: QuickTimeCell): boolean {
  if (cell.time <= 0) return false;
  return cell.quickSeed !== undefined || cell.confirmedDisplay === cell.displayValue;
}

function toFreeCell<T extends QuickTimeCell>(cell: T, displayValue: string, overflowed = false): T {
  return {
    ...cell,
    quickSeed: undefined,
    quickTyped: undefined,
    quickKeys: undefined,
    quickOverflowed: overflowed ? true : undefined,
    confirmedDisplay: undefined,
    displayValue,
    time: 0,
  };
}

function applyResult<T extends QuickTimeCell>(cell: T, result: QuickMaskInputResult): T {
  if (result.kind === "free") return toFreeCell(cell, result.displayValue, result.fromOverflow);
  return {
    ...cell,
    quickSeed: result.state.seed,
    quickTyped: result.state.typed,
    quickKeys: result.state.keys,
    quickOverflowed: undefined,
    confirmedDisplay: undefined,
    displayValue: result.displayValue,
    time: result.time,
  };
}

/**
 * 入力中のマスの、「3-2」形式の引き継ぎ元。undefined なら今のまま。
 *   - 空にしたら引き継ぎをやめる (前の「1:12.2」の分が残ると、次の「33-3」が 1:33.3 になる)
 *   - マスク入力で一の位まで揃ったら、そのタイムにする
 *   - 桁のあふれ・貼り付けで自由入力になったら、その値にする。貼り付けは1回の変化で切り替わるので、
 *     更新しないと直前の本の分が残る (直前が 1:05.3 で「33.21」を貼り、Backspace で「33.2」に
 *     直すと 1:33.2 になる)
 */
function contextWhileTyping(cell: QuickTimeCell): QuickTimeContext | undefined {
  const value = cell.displayValue ?? "";
  if (!value.trim()) return defaultQuickTimeContext;
  const time = cell.quickOverflowed ? parseQuickOverflowText(value) : cell.quickSeed !== undefined ? cell.time : 0;
  return time > 0 ? quickTimeContextFromSeconds(time) : undefined;
}

function withTypingContext<T extends QuickTimeCell>(cell: T): T {
  const quickContext = contextWhileTyping(cell);
  return quickContext ? { ...cell, quickContext } : cell;
}

/**
 * 2本目以降のマスにフォーカスした。直前の本の十の位 (と分) を先に入れる。
 * 既に触った・値があるマスはそのまま返す。直前の本が空なら、シード無しでマスク入力に入る
 * @param previousTime 直前の本の秒 (代理入力では同じメンバーの直前の本)
 */
export function focusQuickTimeCell<T extends QuickTimeCell>(cell: T, previousTime: number): T {
  if (cell.quickSeed !== undefined || (cell.displayValue ?? "").trim() !== "") return cell;
  const seed = previousTime > 0 ? seedFromSeconds(previousTime) : "";
  return {
    ...applyResult(cell, quickMaskResult({ seed, typed: "", keys: "" })),
    quickContext: previousTime > 0 ? quickTimeContextFromSeconds(previousTime) : undefined,
  };
}

/**
 * 入力欄の値が value に変わった (web の onChange、mobile の自由入力の onChangeText)。
 * 自由入力の time はここでは変えない (確定時に解釈する)
 */
export function changeQuickTimeCell<T extends QuickTimeCell>(
  cell: T,
  value: string,
  options: { replacedFromStart?: boolean } = {},
): T {
  if (cell.quickSeed !== undefined) {
    const state = {
      seed: cell.quickSeed,
      typed: cell.quickTyped ?? "",
      keys: cell.quickKeys ?? cell.quickTyped ?? "",
    };
    return withTypingContext(applyResult(cell, applyQuickMaskInput(state, value, options)));
  }
  return withTypingContext({
    ...cell,
    displayValue: value,
    confirmedDisplay: undefined,
    // あふれた入力をそのまま打ち足しているときだけ、あふれたマスとして扱い続ける。空にした・
    // Backspace や全選択で書き換えたときは普通の自由入力に戻す (残すと「3-2」が 3.2 秒になる)
    quickOverflowed:
      cell.quickOverflowed && value.trim() && value.startsWith(cell.displayValue ?? "")
        ? true
        : undefined,
  });
}

/**
 * キーを1つ打った (mobile の onKeyPress)。末尾に打った・末尾を消したものとして扱う。
 *
 * mobile で値の変化 (onChangeText) ではなくキーを見るのは、速く打つと、自動の「.」を足した値が
 * ネイティブの入力欄に届く前に次の文字が入り、「47.」の続きが「478」として届くため
 */
export function pressQuickTimeCell<T extends QuickTimeCell>(
  cell: T,
  key: string,
  options: { replacedFromStart?: boolean } = {},
): T {
  const current = cell.displayValue ?? "";
  if (key === "Backspace") {
    return changeQuickTimeCell(cell, options.replacedFromStart ? "" : current.slice(0, -1));
  }
  // "Enter"・"Tab" など、文字にならないキー
  if (key === "" || /[A-Za-z\s]/.test(key)) return cell;
  const next = options.replacedFromStart ? key : current + key;
  if (next.includes("..")) {
    // マスク入力では自動の「.」の直後に「.」を打っただけなので、変えずに渡す。自由入力の「31..」は無視する
    if (cell.quickSeed === undefined) return cell;
  }
  return changeQuickTimeCell(cell, next, options);
}

/** マスを確定した結果 */
export interface ConfirmedQuickTimeCell<T> {
  cell: T;
  /** 次に「3-2」形式を解釈するときの引き継ぎ元。undefined なら今の引き継ぎ元のまま */
  context?: QuickTimeContext;
}

/** focus したマスの、入力の受け取り方 (mobile)。離れるまで変えない */
export type QuickTimeInputSource = "keys" | "text";

/**
 * mobile で、focus したマスの入力を onKeyPress (keys) と onChangeText (text) のどちらで受け取るか。
 * 2本目以降の、空のマスとマスク入力のマスはキーで受け取る。途中で自由入力に切り替わっても
 * (「105.3」など) 離れるまではキーで受け取る。切り替えたキーの onChangeText が後から届き、
 * 自動の「.」入りの「10.5.」で上書きされるため
 */
export function quickTimeInputSource(cell: QuickTimeCell, isFirst: boolean): QuickTimeInputSource {
  if (isFirst) return "text";
  return cell.quickSeed !== undefined || (cell.displayValue ?? "").trim() === "" ? "keys" : "text";
}

/**
 * マスから離れた (blur)・Enter を押した。
 *   - 自由入力は、ここで解釈して確定する
 *   - マスク入力は打つたびに time が決まっているので、値はそのまま。一の位まで打たずに離れたら、
 *     引き継いだ十の位だけが残らないように空に戻す (次にフォーカスしたときに入れ直す)
 * @param context 「3-2」形式で引き継ぐ分と十の位 (マスが quickContext を持っていれば、そちらを使う)
 */
export function confirmQuickTimeCell<T extends QuickTimeCell>(
  cell: T,
  context: QuickTimeContext = defaultQuickTimeContext,
): ConfirmedQuickTimeCell<T> {
  if (cell.quickSeed !== undefined) {
    if (cell.time <= 0) return { cell: { ...toFreeCell(cell, ""), quickContext: undefined } };
    return { cell, context: quickTimeContextFromSeconds(cell.time) };
  }

  const value = cell.displayValue ?? "";
  if (!value.trim()) return { cell: { ...toFreeCell(cell, ""), quickContext: undefined }, context: defaultQuickTimeContext };
  if (cell.confirmedDisplay === value) {
    return { cell, context: cell.time > 0 ? quickTimeContextFromSeconds(cell.time) : undefined };
  }

  // 画面が渡す引き継ぎ元は、最後に確定した別の本の値なので、「3-2」形式のときだけ使う。
  // 「33.5」「8.7」にも使うと、1本目や保存済みのタイムを直したときに別の本の分や十の位が付く
  const fallback = /^\s*\d[^\d.,]/.test(value) ? context : defaultQuickTimeContext;
  const quick = cell.quickOverflowed ? null : parseQuickTime(value, cell.quickContext ?? fallback);
  const time = quick ? quick.time : cell.quickOverflowed ? parseQuickOverflowText(value) : parseTime(value);
  const displayValue = quick ? quick.displayValue : time > 0 ? formatTimeShort(time) : value;
  return {
    cell: { ...cell, time, displayValue, confirmedDisplay: displayValue, quickOverflowed: undefined, quickContext: undefined },
    context: quick?.context ?? (time > 0 ? quickTimeContextFromSeconds(time) : undefined),
  };
}
