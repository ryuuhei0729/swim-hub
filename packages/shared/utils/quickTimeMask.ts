// =============================================================================
// 練習タイムのクイック入力(マスク入力) - Web / Mobile 共通
//
// 2本目以降のセルは、入力欄にフォーカスした時点で前の本の十の位 (60秒以上なら「分.十の位」) を
// 「シード」として先に入れておき、数字キーだけで続きを打てるようにする。
// 十の位+一の位の2桁が揃った直後に "." を自動で入れる (例: シード "3" + "25" → "32.5")。
// =============================================================================

import {
  defaultQuickTimeContext,
  parseQuickTime,
  type QuickTimeContext,
} from "./quickTimeParser";
import { parseTime } from "./time";

/** シード文字列を「分」部分と「十の位」部分に分解する ("1.2"→{minutePart:"1",tensDigitPart:"2"}, "3"→{minutePart:"",tensDigitPart:"3"}) */
export function splitQuickSeed(seed: string): { minutePart: string; tensDigitPart: string } {
  const dotIndex = seed.lastIndexOf(".");
  if (dotIndex === -1) return { minutePart: "", tensDigitPart: seed };
  return { minutePart: seed.slice(0, dotIndex), tensDigitPart: seed.slice(dotIndex + 1) };
}

/**
 * シード + 追加入力 → 表示文字列。
 * 「シードの十の位を含めて2桁目」の直後に "." を自動挿入する (十の位+一の位 の次が小数第1位)。
 */
export function formatQuickBuffer(seed: string, typed: string): string {
  const seedDigitCount = quickSeedDigitCount(seed);
  let result = seed;
  for (let i = 0; i < typed.length; i++) {
    result += typed[i];
    // この文字を追加した直後の合計桁数が2 (十の位+一の位) になったら "." を続ける
    const totalDigitsSoFar = seedDigitCount + i + 1;
    if (totalDigitsSoFar === 2) {
      result += ".";
    }
  }
  return result;
}

/** シード + 追加入力 → 秒数 (一の位まで揃っていない場合は0=未確定) */
export function quickBufferToSeconds(seed: string, typed: string): number {
  const { minutePart, tensDigitPart } = splitQuickSeed(seed);
  const secondsDigits = tensDigitPart + typed; // 十の位・一の位・小数第1位を最大3桁でつなげる
  if (secondsDigits.length < 2) return 0;
  const tens = Number(secondsDigits[0]);
  const ones = Number(secondsDigits[1]);
  const tenths = secondsDigits.length >= 3 ? Number(secondsDigits[2]) : 0;
  const minutes = minutePart ? Number(minutePart) : 0;
  return minutes * 60 + tens * 10 + ones + tenths / 10;
}

/** シード時点で埋まっている「十の位までの桁数」(0 or 1)。追加入力の残り枠数の計算に使う */
export function quickSeedDigitCount(seed: string): number {
  return splitQuickSeed(seed).tensDigitPart ? 1 : 0;
}

/** シードに続けて打てる数字の最大桁数 (十の位・一の位・小数第1位の3桁からシード分を引いた数) */
export function quickTypedCapacity(seed: string): number {
  return 3 - quickSeedDigitCount(seed);
}

/**
 * シードの末尾を1文字消した次のシード。分の区切り「.」を消したら分も消す。
 * 残すと分の「1」が十の位として扱われ、続けて「33」と打つと 33.3 のつもりが 13.3 になる
 */
export function backspaceQuickSeed(seed: string): string {
  const nextSeed = seed.slice(0, -1);
  return seed.includes(".") && !nextSeed.includes(".") ? "" : nextSeed;
}

/** 確定済みタイム (秒) → 次のセルへ引き継ぐシード ("3" または、分がある場合は "1.2") */
export function seedFromSeconds(seconds: number): string {
  const whole = Math.floor(seconds);
  const minutes = Math.floor(whole / 60);
  const secsRemainder = whole % 60;
  const tensDigit = Math.floor(secsRemainder / 10) % 10;
  return minutes > 0 ? `${minutes}.${tensDigit}` : `${tensDigit}`;
}

/**
 * 確定済みタイム (秒) → 「2-3」形式のクイック入力 (parseQuickTime) で引き継ぐコンテキスト。
 * 直前の本のタイムから分と十の位を取り出す
 */
export function quickTimeContextFromSeconds(seconds: number): QuickTimeContext {
  const whole = Math.floor(seconds);
  return {
    minutes: Math.floor(whole / 60),
    tensDigit: Math.floor((whole % 60) / 10),
  };
}

// =============================================================================
// テキスト入力欄 (web の TimeInputModal) でのマスク入力
//
// mobile の PracticeTimeFormScreen は専用キーパッドで数字キーを1つずつ受け取るので、上の
// formatQuickBuffer / quickBufferToSeconds / quickTypedCapacity を直接使う (ここは使わない)。
// web はふつうのテキスト入力欄なので、onChange の新しい値から「何を打ったか」を読み取る
// 必要があり、その読み取りをここに置く。
//
// 方針: ユーザーが打ったとおりの値にする。
//   - シードの続きとして打てる桁数を超える数字や、自動で入る位置以外の「.」が来たら、
//     ユーザーはシードを無視して全部の桁を打っている (例: 前の本が 33.2 のセルで「33.2」、
//     1:05.3 のセルで「1.05.3」、58.5 のセルで 1:00.5 のつもりの「605」)。シードを捨てて、
//     シードの後に打ったキーをシード無しのマスク入力として打ち直す
//   - シード無しでも入りきらないとき、4桁目の数字は画面に出ている値に続けて打ったものとして
//     自由入力にする (「32.5」の後の「4」→「32.54」)。桁が埋まった後の「.」は、打ったキー
//     そのままを自由入力にする (「105.3」→ 105.3 秒。自動の「.」入りの「10.5.3」にしない)
//   - 数字と「.」以外の区切り文字 (「3-2」の「-」など) は従来どおり自由入力に切り替え、
//     シードの後に打った文字だけを残す (確定時に十の位・分を引き継いで解釈される)
//   - Backspace で分の区切り「.」を消したら分も消す (残った数字が十の位に化けない)
//   - 先頭から選択して上書き (全選択して貼り付け・打鍵) したら、シードは使わない
// =============================================================================

/** テキスト入力欄でのマスク入力の状態 */
export interface QuickMaskState {
  /** 引き継ぎシード ("3" / "1.2" / "")。formatQuickBuffer の seed と同じ */
  seed: string;
  /** シードに続けて打った数字 (quickTypedCapacity(seed) 桁まで) */
  typed: string;
  /**
   * シードの後に打ったキー。数字に加えて、自動で入る位置に打った「.」も残す
   * (表示には出ないが、打ちすぎたときに打ったとおりに解釈し直すのに要る。
   *  例: シード "1.0" で「1」「.」「0」「5」と打つと keys は "1.05")
   */
  keys: string;
}

export type QuickMaskInputResult =
  | { kind: "mask"; state: QuickMaskState; displayValue: string; time: number }
  /**
   * マスク入力をやめて自由入力に切り替える。確定時に解釈する。
   * fromOverflow: 桁のあふれ (貼り付けを含む) で、ユーザーが値を全部打った (貼った) ものとして
   * 切り替えた。確定時は前の本の十の位・分を引き継がずに parseQuickOverflowText で解釈する。
   * false (「3-2」のような区切り文字で切り替えた) なら、従来どおり引き継いで解釈する
   */
  | { kind: "free"; displayValue: string; fromOverflow: boolean };

export const EMPTY_QUICK_MASK_STATE: QuickMaskState = { seed: "", typed: "", keys: "" };

export function quickMaskResult(state: QuickMaskState): QuickMaskInputResult {
  return {
    kind: "mask",
    state,
    displayValue: formatQuickBuffer(state.seed, state.typed),
    time: quickBufferToSeconds(state.seed, state.typed),
  };
}

const freeResult = (displayValue: string, fromOverflow = false): QuickMaskInputResult => ({
  kind: "free",
  displayValue,
  fromOverflow,
});

/** 打ち足した文字を1つずつ解釈する */
function feedQuickMask(start: QuickMaskState, chars: string): QuickMaskInputResult {
  const { seed } = start;
  const capacity = quickTypedCapacity(seed);
  let typed = start.typed;
  let keys = start.keys;

  // 入りきらない数字・「.」が来た。シードがあればシードを捨てて打ったキーから打ち直す。
  // シードが無いとき:
  //   - 数字があふれたら、画面に出ている値の続きとして自由入力にする (「32.5」+「4」→「32.54」)
  //   - 「.」があふれたら、打ったキーそのままを自由入力にする。画面の値 (自動の「.」入り) に
  //     続けると「105.3」が「10.5.3」(= 10:05.3) になってしまう
  const overflow = (rest: string, isDot: boolean): QuickMaskInputResult => {
    if (seed !== "") return feedQuickMask(EMPTY_QUICK_MASK_STATE, keys + rest);
    return freeResult(isDot ? keys + rest : formatQuickBuffer(seed, typed) + rest, true);
  };

  for (let i = 0; i < chars.length; i++) {
    const ch = chars.charAt(i);
    const rest = chars.slice(i);
    if (/[0-9]/.test(ch)) {
      if (typed.length < capacity) {
        typed += ch;
        keys += ch;
        continue;
      }
      return overflow(rest, false);
    }
    if (/\s/.test(ch)) continue;
    if (ch === ".") {
      // 打ち始めの「.」は無視する (シードの十の位の直後など、意味を持たない)
      if (typed === "") continue;
      // 自動で入る位置に打った「.」はそのまま受け流す (表示は変わらない)
      if (formatQuickBuffer(seed, typed).endsWith(".")) {
        keys += ".";
        continue;
      }
      if (typed.length >= capacity) return overflow(rest, true);
    }
    // 区切り文字 (「3-2」の「-」、シード無しで「1」の後の「.」など) は自由入力へ
    return freeResult(keys + rest);
  }

  return quickMaskResult({ seed, typed, keys });
}

/** keys を、数字の数が digitCount になるまで後ろから削る (自分で打った「.」は残す) */
function trimQuickKeys(keys: string, digitCount: number): string {
  if (digitCount === 0) return "";
  let trimmed = keys;
  while (trimmed.replace(/[^0-9]/g, "").length > digitCount) {
    trimmed = trimmed.slice(0, -1);
  }
  return trimmed;
}

/**
 * テキスト入力欄の新しい値から、マスク入力の次の状態を求める。
 * @param state 今の状態 (表示は formatQuickBuffer(state.seed, state.typed))
 * @param value onChange で受け取った新しい値
 * @param options.replacedFromStart 先頭から選択した範囲を上書きした (全選択して貼り付け等)
 */
export function applyQuickMaskInput(
  state: QuickMaskState,
  value: string,
  options: { replacedFromStart?: boolean } = {},
): QuickMaskInputResult {
  const current = formatQuickBuffer(state.seed, state.typed);

  if (value === "") return quickMaskResult(EMPTY_QUICK_MASK_STATE);

  // 先頭から上書きした値は、シードの続きではなくユーザーが打った (貼り付けた) 値そのもの
  if (options.replacedFromStart) return feedQuickMask(EMPTY_QUICK_MASK_STATE, value);

  // 末尾の削除 (Backspace): 打った数字 → シードの順に戻す
  if (value.length < current.length && current.startsWith(value)) {
    let seed = state.seed;
    let typed = state.typed;
    while (formatQuickBuffer(seed, typed).length > value.length) {
      if (typed.length > 0) {
        typed = typed.slice(0, -1);
      } else if (seed.length > 0) {
        // 分の区切り「.」を消したら分も消す (backspaceQuickSeed)
        seed = backspaceQuickSeed(seed);
      } else {
        break;
      }
    }
    return quickMaskResult({ seed, typed, keys: trimQuickKeys(state.keys, typed.length) });
  }

  // 末尾に打ち足した
  if (value.startsWith(current)) return feedQuickMask(state, value.slice(current.length));

  // 途中の書き換え・選択範囲への貼り付けなどは自由入力として扱う
  return freeResult(value);
}

/**
 * 桁のあふれで自由入力になったセル (QuickMaskInputResult の fromOverflow) を確定 (blur / Enter)
 * するときの解釈。値は全部ユーザーが打った (貼った) ものなので、前の本の十の位・分は引き継がない。
 * (引き継ぐと、前の本が 1:05.3 のセルに「33.21」を貼り付けたとき 1:33.21 になる)
 *   - 3桁の数字の後に「.」だけを打って離れた (「332.」「254.」) ときは、「.」を打つ前の表示と
 *     同じマスク入力の値 (十の位・一の位・小数第1位) にする (33.2 / 25.4)
 *   - それ以外は末尾の「.」を落とし、引き継ぎ無しで parseQuickTime → parseTime の順で解釈する
 * @returns 秒。解釈できなければ 0
 */
export function parseQuickOverflowText(value: string): number {
  const trimmed = value.trim();
  const withoutTrailingDots = trimmed.replace(/\.+$/, "");
  if (withoutTrailingDots !== trimmed && /^\d{3}$/.test(withoutTrailingDots)) {
    return quickBufferToSeconds("", withoutTrailingDots);
  }
  if (withoutTrailingDots === "") return 0;
  const quick = parseQuickTime(withoutTrailingDots, defaultQuickTimeContext);
  return quick ? quick.time : parseTime(withoutTrailingDots);
}
