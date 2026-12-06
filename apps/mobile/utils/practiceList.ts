// =============================================================================
// 練習タブの一覧を組み立てる純粋関数
// =============================================================================
//
// 2026-12-03 ユーザーと決めた形:
// - タグを選んでいないとき: 月の見出しの下に 1 日 1 行。左に日付、右にその日の練習 (練習名 · 場所) と
//   各メニュー (距離 × 本数 × セット / サークル / 種目、右に平均、下にタグ) を並べる。
//   同じ日・同じ練習の日付やタイトルは 1 回しか出さない
// - タグを選んだとき: そのタグが付いたメニューを、種目 (自由形・バタフライ…) と Swim / Pull / Kick の
//   組ごとのカードに分け、カードの中は新しい順に並べる (距離・本数が違っても同じ組なら同じカード。
//   グラフは出さない)。カードは、メニューの数が多い順 (同じなら最近泳いだ順)。
//   各カードは最初 5 件だけ出し、「もっと見る」でそのカードの残りを全部出す (2026-12-03 ユーザー指定)
// - 上のタグのボタンは、使われた回数が多い順

import { toStyleCode } from "@apps/shared/utils/swimStyles";
import { calcAverage } from "@apps/shared/utils/time";
import type { PracticeLogWithTags, PracticeTag, PracticeWithLogs } from "@swim-hub/shared/types";

/** 1 日分の練習 (同じ日に朝練と夕練があれば 2 つ入る) */
export interface PracticeDayGroup {
  /** yyyy-MM-dd */
  date: string;
  practices: PracticeWithLogs[];
}

export type PracticeListItem =
  | {
      type: "month";
      key: string;
      /** その月の 1 日 (yyyy-MM-01) */ month: string;
    }
  | {
      type: "day";
      key: string;
      group: PracticeDayGroup;
      /** 月のカードの最初の行か (角を丸める・上の枠線を引く) */
      isFirstInMonth: boolean;
      /** 月のカードの最後の行か (角を丸める・下の枠線を引く) */
      isLastInMonth: boolean;
    };

/** タグを選んだときの 1 行 (そのタグが付いた練習ログ 1 件) */
export interface TaggedLogRow {
  key: string;
  practice: PracticeWithLogs;
  log: PracticeLogWithTags;
}

/** タグを選んだときの、種目と Swim / Pull / Kick の組 1 つ分のカード */
export interface TaggedLogGroup {
  /** 種目と Swim / Pull / Kick の組 (「Fr-Kick」)。カードを開いた状態を覚えるのにも使う */
  key: string;
  /** 種目のコード (Fr / Ba / Br / Fly / IM)。知らない値ならログに入っている文字列そのまま */
  style: string;
  /** Swim / Pull / Kick */
  category: string;
  /** 新しい順 */
  rows: TaggedLogRow[];
}

/**
 * 練習を日付ごとにまとめる。新しい日が先。同じ日の中は登録順 (朝練 → 夕練)。
 * 同じ id の練習が重複して入っていたら (リアルタイム更新などでキャッシュに重複が入った場合)、1 つにする
 */
export function groupPracticesByDay(practices: PracticeWithLogs[]): PracticeDayGroup[] {
  const seen = new Set<string>();
  const unique: PracticeWithLogs[] = [];
  for (const practice of practices) {
    if (seen.has(practice.id)) continue;
    seen.add(practice.id);
    unique.push(practice);
  }

  const sorted = [...unique].sort((a, b) => {
    if (a.date !== b.date) return a.date < b.date ? 1 : -1;
    return (a.created_at ?? "") < (b.created_at ?? "") ? -1 : 1;
  });

  const groups: PracticeDayGroup[] = [];
  for (const practice of sorted) {
    const last = groups[groups.length - 1];
    if (last && last.date === practice.date) {
      last.practices.push(practice);
    } else {
      groups.push({ date: practice.date, practices: [practice] });
    }
  }
  return groups;
}

/** 日付ごとのまとまりを、月の見出し + 1 日 1 行の並びにする (FlashList に渡す) */
export function buildPracticeListItems(groups: PracticeDayGroup[]): PracticeListItem[] {
  const items: PracticeListItem[] = [];
  groups.forEach((group, index) => {
    const month = `${group.date.slice(0, 7)}-01`;
    const prevMonth = index > 0 ? `${groups[index - 1]!.date.slice(0, 7)}-01` : null;
    const nextMonth =
      index < groups.length - 1 ? `${groups[index + 1]!.date.slice(0, 7)}-01` : null;
    if (month !== prevMonth) {
      items.push({ type: "month", key: `month-${month}`, month });
    }
    items.push({
      type: "day",
      key: `day-${group.date}`,
      group,
      isFirstInMonth: month !== prevMonth,
      isLastInMonth: month !== nextMonth,
    });
  });
  return items;
}

/** 練習ログに付いたタグ (取得結果にタグの本体が無いものは除く) */
export function getLogTags(log: PracticeLogWithTags): PracticeTag[] {
  return (log.practice_log_tags ?? [])
    .map((logTag) => logTag.practice_tags)
    .filter((tag): tag is PracticeTag => tag != null);
}

/** 練習ログの平均タイム (秒)。タイムが 1 本も記録されていなければ null */
export function getLogAverage(log: PracticeLogWithTags): number | null {
  return calcAverage(log.practice_times ?? []);
}

/**
 * 一覧の上に並べるタグ。1 回以上使われたものだけを、使われた回数が多い順に並べる
 * (同じ回数なら名前順)。回数は練習ログの件数で数える
 */
export function rankTagsByUsage(practices: PracticeWithLogs[], tags: PracticeTag[]): PracticeTag[] {
  const counts = new Map<string, number>();
  for (const practice of practices) {
    for (const log of practice.practice_logs ?? []) {
      for (const tag of getLogTags(log)) {
        counts.set(tag.id, (counts.get(tag.id) ?? 0) + 1);
      }
    }
  }
  return tags
    .filter((tag) => (counts.get(tag.id) ?? 0) > 0)
    .sort((a, b) => {
      const diff = (counts.get(b.id) ?? 0) - (counts.get(a.id) ?? 0);
      return diff !== 0 ? diff : a.name.localeCompare(b.name);
    });
}

/**
 * タグを選んだときの一覧。そのタグが付いた練習ログを種目と Swim / Pull / Kick の組ごとにまとめ、
 * まとまりの中は新しい日が先。まとまりはメニューの数が多い順 (同じ数なら最近泳いだ順)
 */
export function buildTaggedLogGroups(
  practices: PracticeWithLogs[],
  tagId: string,
): TaggedLogGroup[] {
  const groups = new Map<string, TaggedLogGroup>();
  for (const group of groupPracticesByDay(practices)) {
    for (const practice of group.practices) {
      for (const log of practice.practice_logs ?? []) {
        if (!getLogTags(log).some((tag) => tag.id === tagId)) continue;
        const style = toStyleCode(log.style) ?? log.style;
        const category = log.swim_category || "Swim";
        const key = `${style}-${category}`;
        let styleGroup = groups.get(key);
        if (!styleGroup) {
          styleGroup = { key, style, category, rows: [] };
          groups.set(key, styleGroup);
        }
        styleGroup.rows.push({ key: log.id, practice, log });
      }
    }
  }
  // Map は最初に出てきた順 (= 最近泳いだ順) なので、件数が同じならその順のまま (sort は安定)
  return [...groups.values()].sort((a, b) => b.rows.length - a.rows.length);
}
