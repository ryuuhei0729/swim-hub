import { describe, expect, it } from "vitest";

import {
  backspaceQuickSeed,
  formatQuickBuffer,
  quickBufferToSeconds,
  quickTimeContextFromSeconds,
  quickTypedCapacity,
  seedFromSeconds,
  splitQuickSeed,
} from "../../utils/quickTimeMask";

describe("quickTimeMask (練習タイムの2本目以降のマスク入力)", () => {
  describe("seedFromSeconds", () => {
    it("60秒未満は十の位だけをシードにする", () => {
      expect(seedFromSeconds(33.2)).toBe("3");
      expect(seedFromSeconds(8.5)).toBe("0");
    });

    it("60秒以上は「分.十の位」をシードにする", () => {
      expect(seedFromSeconds(65.3)).toBe("1.0");
      expect(seedFromSeconds(132.4)).toBe("2.1");
    });
  });

  describe("splitQuickSeed", () => {
    it("分と十の位に分ける", () => {
      expect(splitQuickSeed("1.2")).toEqual({ minutePart: "1", tensDigitPart: "2" });
      expect(splitQuickSeed("3")).toEqual({ minutePart: "", tensDigitPart: "3" });
      expect(splitQuickSeed("")).toEqual({ minutePart: "", tensDigitPart: "" });
    });
  });

  describe("formatQuickBuffer", () => {
    it("十の位+一の位の2桁が揃った直後に「.」を自動で入れる", () => {
      expect(formatQuickBuffer("3", "")).toBe("3");
      expect(formatQuickBuffer("3", "2")).toBe("32.");
      expect(formatQuickBuffer("3", "25")).toBe("32.5");
    });

    it("分つきのシードでも同じ位置に「.」が入る", () => {
      expect(formatQuickBuffer("1.0", "8")).toBe("1.08.");
      expect(formatQuickBuffer("1.0", "83")).toBe("1.08.3");
    });

    it("シードが空なら打った2桁目の後に「.」が入る", () => {
      expect(formatQuickBuffer("", "3")).toBe("3");
      expect(formatQuickBuffer("", "33")).toBe("33.");
      expect(formatQuickBuffer("", "332")).toBe("33.2");
    });
  });

  describe("quickBufferToSeconds", () => {
    it("一の位まで揃っていなければ0 (未確定)", () => {
      expect(quickBufferToSeconds("3", "")).toBe(0);
      expect(quickBufferToSeconds("1.2", "")).toBe(0);
      expect(quickBufferToSeconds("", "3")).toBe(0);
    });

    it("シードと打った数字から秒数を組み立てる", () => {
      expect(quickBufferToSeconds("3", "2")).toBe(32);
      expect(quickBufferToSeconds("3", "25")).toBeCloseTo(32.5);
      expect(quickBufferToSeconds("1.0", "83")).toBeCloseTo(68.3);
      expect(quickBufferToSeconds("", "332")).toBeCloseTo(33.2);
    });
  });

  describe("quickTypedCapacity", () => {
    it("十の位がシードに入っていれば残り2桁、空なら3桁まで打てる", () => {
      expect(quickTypedCapacity("3")).toBe(2);
      expect(quickTypedCapacity("1.2")).toBe(2);
      expect(quickTypedCapacity("")).toBe(3);
    });
  });

  describe("quickTimeContextFromSeconds", () => {
    it("「2-3」形式の引き継ぎに使う分と十の位を取り出す", () => {
      expect(quickTimeContextFromSeconds(33.2)).toEqual({ minutes: 0, tensDigit: 3 });
      expect(quickTimeContextFromSeconds(72.2)).toEqual({ minutes: 1, tensDigit: 1 });
    });
  });
});

// ---------------------------------------------------------------------------
// PRA-25 (回帰テストの NG、Android の PRA-28 も同じ): シードのバックスペース
// 1本目 1:12.3 → 2本目の自動入力「1.1」をバックスペース2回で消し、3・3 と打つと 33 秒台になる
// (分の「1」が十の位として残って 13.3 になってはいけない)。mobile の PracticeTimeFormScreen の
// キー入力と、web の applyQuickMaskInput が同じ関数を使う
// ---------------------------------------------------------------------------
describe("backspaceQuickSeed (PRA-25)", () => {
  it("十の位だけのシードは1文字ずつ消える", () => {
    expect(backspaceQuickSeed("3")).toBe("");
    expect(backspaceQuickSeed("")).toBe("");
  });

  it("「分.十の位」の十の位を消すと「分.」になる", () => {
    expect(backspaceQuickSeed("1.1")).toBe("1.");
    expect(backspaceQuickSeed("12.3")).toBe("12.");
  });

  it("分の区切り「.」を消したら分も一緒に消える (分の数字だけが残らない)", () => {
    expect(backspaceQuickSeed("1.")).toBe("");
    expect(backspaceQuickSeed("12.")).toBe("");
  });

  it("1:12.3 の次の本: 「1.1」をバックスペース2回 → 3・3 と打つと 33.0、もう1つ 3 で 33.3 (13.3 にならない)", () => {
    let seed = seedFromSeconds(72.3);
    expect(seed).toBe("1.1");
    seed = backspaceQuickSeed(seed);
    expect(formatQuickBuffer(seed, "")).toBe("1.");
    seed = backspaceQuickSeed(seed);
    expect(seed).toBe("");
    expect(formatQuickBuffer(seed, "")).toBe("");

    expect(formatQuickBuffer(seed, "33")).toBe("33.");
    expect(quickBufferToSeconds(seed, "33")).toBe(33);
    expect(formatQuickBuffer(seed, "333")).toBe("33.3");
    expect(quickBufferToSeconds(seed, "333")).toBeCloseTo(33.3, 5);
  });
});
