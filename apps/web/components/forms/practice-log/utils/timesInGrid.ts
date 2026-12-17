/**
 * 本数・セットを減らしたときに範囲外 (セット数 × 本数の外) になるタイムを除いた、表示中のタイム。
 * 保存・件数・平均はこれで数える。範囲外のタイムは保存時に DB からも消える (保存はタイムを置き換えるため)
 */
export function timesInGrid<T extends { setNumber: number; repNumber: number }>(menu: {
  sets?: number | "";
  reps?: number | "";
  times?: T[];
}): T[] {
  const sets = Number(menu.sets) || 1;
  const reps = Number(menu.reps) || 1;
  return (menu.times ?? []).filter((te) => te.setNumber <= sets && te.repNumber <= reps);
}
