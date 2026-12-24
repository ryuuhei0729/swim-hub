/**
 * 日本語 LP の大会記録の場面で泳ぐ人の骨格 (js/swimmer.js)。
 * 描画は WebGL なので jsdom では見られない。関節の位置だけを確かめる。
 */
import { describe, expect, it } from "vitest";

import { JOINTS, KICKS, phase, pose, surface } from "@/app/[locale]/_components/lp/ja/js/swimmer.js";

type Point = [number, number, number];
const SWIM = { swim: 1, hold: 0, rest: 0, dive: 0 };
function joints(options: { ph: number } & Partial<typeof SWIM>): Point[] {
  const out = new Float32Array(JOINTS * 3);
  pose(out, 0, { ...SWIM, ...options });
  return Array.from({ length: JOINTS }, (_, i) => [...out.slice(i * 3, i * 3 + 3)] as Point);
}
const distance = (a: Point, b: Point) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
const PHASES = Array.from({ length: 100 }, (_, i) => i / 100);

describe("泳ぐ人の骨格", () => {
  it("腕の長さは、どの位相でも変わらない", () => {
    for (const ph of PHASES) {
      const j = joints({ ph });
      for (const arm of [0, 4]) {
        expect(distance(j[arm]!, j[arm + 1]!)).toBeCloseTo(0.29, 4);
        expect(distance(j[arm + 1]!, j[arm + 2]!)).toBeCloseTo(0.27, 4);
      }
    }
  });

  it("手は、水の中を後ろへかき、水の上を前へ戻る", () => {
    const hand = PHASES.map((ph) => joints({ ph })[2]!);
    for (let i = 1; i < hand.length; i++) {
      const forward = hand[i]![0] - hand[i - 1]![0];
      if (hand[i]![2] < -0.2) expect(forward).toBeLessThan(0);
      if (hand[i]![2] > 0.08) expect(forward).toBeGreaterThan(0);
    }
    expect(Math.min(...hand.map((h) => h[2]))).toBeLessThan(-0.4);
    expect(Math.max(...hand.map((h) => h[2]))).toBeGreaterThan(0.1);
  });

  it("左右の腕は半周ずれ、1周で元の形に戻って途切れない", () => {
    const right = joints({ ph: 0.2 })[2]!;
    const left = joints({ ph: 0.7 })[6]!;
    expect(left[0]).toBeCloseTo(right[0], 5);
    expect(left[1]).toBeCloseTo(-right[1], 5);
    const [before, after] = [joints({ ph: 0.9999 }), joints({ ph: 1.0001 })];
    before.forEach((p, i) => expect(distance(p, after[i]!)).toBeLessThan(0.01));
  });

  it("脚は、腕が1周するあいだに左右 KICKS 回ずつ蹴り、左右が入れ違う", () => {
    const toe = (k: number) => PHASES.map((ph) => joints({ ph })[k]![2]);
    const downs = (z: number[]) => {
      const mean = z.reduce((a, b) => a + b) / z.length;
      return z.filter((v, i) => v < mean && z.at(i - 1)! >= mean).length;
    };
    expect(downs(toe(11))).toBe(KICKS);
    expect(downs(toe(15))).toBe(KICKS);
    const [right, left] = [toe(11), toe(15)];
    const [r0, l0] = [right, left].map((z) => z.reduce((a, b) => a + b) / z.length);
    expect(right.reduce((sum, z, i) => sum + (z - r0!) * (left[i]! - l0!), 0)).toBeLessThan(0);
  });

  it("タッチでは、腕の位相によらず指先が頭の 0.56m 先 (= 壁) に届く", () => {
    for (const ph of PHASES) {
      expect(joints({ ph, hold: 1 })[3]![0]).toBeCloseTo(0.56, 2);
    }
  });

  it("泳ぎ終えて止まるまでの間も、長く開いたページで脚が震えない", () => {
    // 1コマ (1/60秒) で 2cm 進む間の足首の動き。時計が進んでいても変わらない
    const step = (s: number, t: number) => {
      const at = (q: number, clock: number) =>
        joints({ ph: phase(q, 0, clock), hold: 1, rest: Math.min(1, Math.max(0, (q - 49) / 1)) })[10]!;
      return distance(at(s, t), at(s + 0.02, t + 1 / 60));
    };
    for (const t of [20, 600]) {
      for (let s = 49; s < 50; s += 0.02) expect(step(s, t)).toBeLessThan(0.08);
    }
  });

  it("浮き上がって泳ぎ始めるまで、脚が飛ばない", () => {
    let before = joints({ ph: phase(7, 0, 20), ...surface(7) });
    for (let s = 7.02; s < 10; s += 0.02) {
      const now = joints({ ph: phase(s, 0, 20), ...surface(s) });
      for (const k of [10, 11, 14, 15]) expect(distance(before[k]!, now[k]!)).toBeLessThan(0.08);
      before = now;
    }
  });

  it("泳ぎ終えると、足が沈む", () => {
    expect(joints({ ph: 0, hold: 1, rest: 1 })[10]![2]).toBeLessThan(-0.6);
  });

  it("飛び込みの後は沈んでいて、浮き上がってから腕を回す", () => {
    expect(surface(4)).toEqual({ swim: 0, dive: 0.62 });
    expect(surface(10)).toEqual({ swim: 1, dive: 0 });
  });
});
