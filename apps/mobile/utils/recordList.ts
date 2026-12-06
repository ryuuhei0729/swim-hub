// =============================================================================
// 大会タブの一覧を組み立てる純粋関数
// =============================================================================
//
// 2026-12-03 ユーザーと決めた形:
// - 種目を選んでいないとき: 月の見出しの下に 1 大会 1 行。左に日付、右に大会名 · 場所 (水路) と、
//   その大会の記録 (種目 / タイム / ベスト差) を並べる。同じ大会の日付・大会名は 1 回だけ
//   エントリー済みで記録がまだ無い大会も同じ並びに入れる (「記録を入力」へ)
// - 上の種目のボタン: 全期間で泳いだ回数 (リレーの引き継ぎは数えない) が多い種目。残りは「その他」のシートから選ぶ。
//   引き継ぎでしか泳いでいない種目も、個人で泳いだ種目の後ろに並べて選べるようにする (2026-12-03 ユーザー指定)。
//   選んでいるボタンをもう一度押すと解除する (「すべて」のボタンは置かない)
// - 種目を選んだとき: その種目の記録を、水路 (全て / 短水路 / 長水路) と「引き継ぎ」のチェック
//   (付けると引き継ぎだけ、外すと個人の記録だけ) で絞って新しい順に並べ、そのベストを上に出す。
//   水路を絞ったときは「1 年前の時点のベスト」からの差も出す。
//   チェックは外した状態で始める。ただし引き継ぎでしか泳いでいない種目は付けた状態で始める

import { format, isValid, parseISO, subYears } from "date-fns";
import type { RecordWithDetails, Style } from "@swim-hub/shared/types";
import type { EntryOnlyItem } from "@/utils/entryOnlyFilter";

/** 1 大会分 (大会に紐づかない一括入力の記録は、登録した日ごとに 1 つにまとめる) */
export interface CompetitionGroup {
  key: string;
  /** yyyy-MM-dd */
  date: string;
  competitionId: string | null;
  /** null は大会名が未入力 (表示側で「大会」などにする) */
  title: string | null;
  place: string | null;
  /** 0 = 短水路, 1 = 長水路。分からなければ null */
  poolType: number | null;
  /** 大会に紐づかない一括入力の記録 */
  isStandalone: boolean;
  records: RecordWithDetails[];
  /** エントリー済みで記録がまだ無い種目 (記録がある大会には入らない) */
  entries: EntryOnlyItem[];
}

export type RecordListItem =
  | { type: "month"; key: string; month: string }
  | {
      type: "competition";
      key: string;
      group: CompetitionGroup;
      isFirstInMonth: boolean;
      isLastInMonth: boolean;
    };

/** 種目のボタン・シートに並べる 1 種目 */
export interface EventOption {
  styleId: number;
  style: Style;
  /** 全期間で個人で泳いだ回数 (リレーの引き継ぎは数えない) */
  count: number;
  /** リレーの引き継ぎで泳いだ回数 */
  relayCount: number;
}

/** 記録の日付 (大会の日。一括入力は登録した日) を yyyy-MM-dd で */
export function getRecordDate(record: RecordWithDetails): string {
  if (record.competition?.date) return record.competition.date;
  const created = parseISO(record.created_at);
  return isValid(created) ? format(created, "yyyy-MM-dd") : record.created_at.slice(0, 10);
}

/**
 * 記録とエントリー済み (記録未登録) の種目を、大会ごとにまとめる。新しい大会が先。
 * 大会の中の記録は登録順
 */
export function groupRecordsByCompetition(
  records: RecordWithDetails[],
  entryOnlyItems: EntryOnlyItem[],
): CompetitionGroup[] {
  const groups = new Map<string, CompetitionGroup>();

  for (const record of records) {
    const date = getRecordDate(record);
    const competition = record.competition;
    const key = competition ? `competition-${competition.id}` : `standalone-${date}`;
    let group = groups.get(key);
    if (!group) {
      group = {
        key,
        date,
        competitionId: competition?.id ?? null,
        title: competition?.title ?? null,
        place: competition?.place ?? null,
        poolType: competition?.pool_type ?? record.pool_type ?? null,
        isStandalone: !competition,
        records: [],
        entries: [],
      };
      groups.set(key, group);
    }
    group.records.push(record);
  }

  for (const entry of entryOnlyItems) {
    const key = `competition-${entry.competitionId}`;
    let group = groups.get(key);
    if (!group) {
      group = {
        key,
        date: entry.date,
        competitionId: entry.competitionId,
        title: entry.competitionName,
        place: entry.place ?? null,
        poolType: entry.poolType ?? null,
        isStandalone: false,
        records: [],
        entries: [],
      };
      groups.set(key, group);
    }
    group.entries.push(entry);
  }

  const list = [...groups.values()];
  for (const group of list) {
    group.records.sort((a, b) => (a.created_at < b.created_at ? -1 : 1));
  }
  return list.sort((a, b) => {
    if (a.date !== b.date) return a.date < b.date ? 1 : -1;
    // 同じ日なら大会を先、一括入力を後にする
    if (a.isStandalone !== b.isStandalone) return a.isStandalone ? 1 : -1;
    return a.key < b.key ? -1 : 1;
  });
}

/** 大会ごとのまとまりを、月の見出し + 1 大会 1 行の並びにする (FlashList に渡す) */
export function buildRecordListItems(groups: CompetitionGroup[]): RecordListItem[] {
  const items: RecordListItem[] = [];
  groups.forEach((group, index) => {
    const month = `${group.date.slice(0, 7)}-01`;
    const prevMonth = index > 0 ? `${groups[index - 1]!.date.slice(0, 7)}-01` : null;
    const nextMonth =
      index < groups.length - 1 ? `${groups[index + 1]!.date.slice(0, 7)}-01` : null;
    if (month !== prevMonth) {
      items.push({ type: "month", key: `month-${month}`, month });
    }
    items.push({
      type: "competition",
      key: group.key,
      group,
      isFirstInMonth: month !== prevMonth,
      isLastInMonth: month !== nextMonth,
    });
  });
  return items;
}

/**
 * 種目ごとの回数。個人で泳いだ回数が多い順 (同じ回数なら距離が短い順)。リレーの引き継ぎは数えない。
 * 引き継ぎでしか泳いでいない種目は、その後ろに引き継ぎの回数が多い順で並べる
 */
export function rankEventsByCount(records: RecordWithDetails[]): EventOption[] {
  const byStyle = new Map<number, EventOption>();
  for (const record of records) {
    if (!record.style) continue;
    let option = byStyle.get(record.style_id);
    if (!option) {
      option = { styleId: record.style_id, style: record.style, count: 0, relayCount: 0 };
      byStyle.set(record.style_id, option);
    }
    if (record.is_relaying) option.relayCount += 1;
    else option.count += 1;
  }
  return [...byStyle.values()].sort((a, b) => {
    const aRelayOnly = a.count === 0;
    const bRelayOnly = b.count === 0;
    if (aRelayOnly !== bRelayOnly) return aRelayOnly ? 1 : -1;
    const diff = aRelayOnly ? b.relayCount - a.relayCount : b.count - a.count;
    if (diff !== 0) return diff;
    if (a.style.distance !== b.style.distance) return a.style.distance - b.style.distance;
    return a.styleId - b.styleId;
  });
}

/** 「その他」のシートで泳法ごとに並べる順 */
export const STROKE_ORDER = ["Fr", "Ba", "Br", "Fly", "IM"] as const;
export type StrokeCode = (typeof STROKE_ORDER)[number];

/** 種目を泳法ごとに分ける (泳法の中は距離が短い順)。記録の無い泳法は空の配列 */
export function groupEventsByStroke(options: EventOption[]): Record<StrokeCode, EventOption[]> {
  const result: Record<StrokeCode, EventOption[]> = {
    Fr: [],
    Ba: [],
    Br: [],
    Fly: [],
    IM: [],
  };
  for (const option of options) {
    const stroke = option.style.style as StrokeCode;
    if (result[stroke]) result[stroke].push(option);
  }
  for (const stroke of STROKE_ORDER) {
    result[stroke].sort((a, b) => a.style.distance - b.style.distance);
  }
  return result;
}

/** 種目を選んだときの水路の絞り込み。"all" は長水路・短水路の両方 */
export type PoolFilter = "all" | 0 | 1;

/** 種目を選んだときの中身 */
export interface EventHistory {
  /** その種目・水路の記録 (「引き継ぎ」を付けたときはリレーの引き継ぎだけ、外したときは個人の記録だけ)。新しい順 */
  records: RecordWithDetails[];
  /** records のうち一番速い記録 */
  best: RecordWithDetails | null;
  /** 1 年前の時点の records のベスト (それより前の記録が無ければ null) */
  bestOneYearAgo: number | null;
}

/**
 * 種目を選んだときの一覧とベスト。
 * リレーの引き継ぎと個人の記録は混ぜない (2026-12-03 ユーザー指定): 「引き継ぎ」を付けると
 * 引き継ぎの記録だけ、外すと (既定) 個人の記録だけを並べ、ベストもその中で決める。
 * 1 年前の時点のベストは、今日から 1 年前の日まで (その日を含む) の記録のうち一番速いもの
 */
export function buildEventHistory(
  records: RecordWithDetails[],
  styleId: number,
  pool: PoolFilter,
  relaying: boolean,
  today: Date,
): EventHistory {
  const list = records
    .filter(
      (r) =>
        r.style_id === styleId &&
        (pool === "all" || r.pool_type === pool) &&
        Boolean(r.is_relaying) === relaying,
    )
    .sort((a, b) => {
      const da = getRecordDate(a);
      const db = getRecordDate(b);
      if (da !== db) return da < db ? 1 : -1;
      return a.created_at < b.created_at ? 1 : -1;
    });

  let best: RecordWithDetails | null = null;
  for (const record of list) {
    if (!best || record.time < best.time) best = record;
  }

  const oneYearAgo = format(subYears(today, 1), "yyyy-MM-dd");
  let bestOneYearAgo: number | null = null;
  for (const record of list) {
    if (getRecordDate(record) > oneYearAgo) continue;
    if (bestOneYearAgo === null || record.time < bestOneYearAgo) bestOneYearAgo = record.time;
  }

  return { records: list, best, bestOneYearAgo };
}
