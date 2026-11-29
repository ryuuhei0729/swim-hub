/** styles テーブルの必要フィールドのみ。Style 全体を要求しないことでテスト容易性を確保 */
export interface StyleLookup {
  id: number;
  name_jp: string;
  /** 種目距離 (m)。ゴール地点スプリットの復元に使う。未知種目では undefined */
  distance?: number;
}
import { formatTimeBest } from "@/utils/formatters";
import {
  RELAY_EVENTS,
  RelayEventId,
  calcCumulativeTimes,
  detectRelayEventId,
  getRelayLegDistance,
  getRelayLegBoundaries,
  getLegStartCumulative,
  toCumulativeSplitTime,
} from "./relayEvents";
import { userStylePairKey, type EntryAdditionPlan } from "@swim-hub/shared/utils/entryRecordMerge";

export interface SplitTimeEntry {
  id: string;
  distance: number;
  splitTime: number;
  displayValue: string;
}

export interface MemberRecord {
  id: string;
  memberUserId: string;
  memberName: string;
  time: number;
  timeDisplayValue: string;
  reactionTime: string;
  isRelaying: boolean;
  note: string;
  splitTimes: SplitTimeEntry[];
  videoFile?: File | null;
  videoThumbnailBlob?: Blob | null;
  relayLegStyleId?: number;
  relayLegLabel?: string;
  cumulativeTimeSeconds?: number;
  /**
   * エントリー由来行の参考表示専用フィールド (entries.entry_time, 秒)。
   * 記録タイムの入力値 (time/timeDisplayValue) には絶対に使わないこと。
   * 表示にのみ使う (formatTimeBest でラベル化)。既存記録由来の行では常に undefined。
   */
  entryTimeReference?: number | null;
}

export interface StyleEntry {
  id: string;
  styleId: number | "";
  styleName: string;
  memberRecords: MemberRecord[];
  relayEventId?: RelayEventId | null;
  relaySplitTimes?: SplitTimeEntry[];
}

/** buildStyleEntriesFromExisting の入力レコード型 (RecordWithDetails の必要フィールドのみ) */
export interface ExistingRecord {
  id: string;
  user_id: string;
  style_id: number;
  time: number;
  is_relaying: boolean;
  reaction_time?: number | null;
  note: string | null;
  split_times: { id: string; distance: number; split_time: number }[];
  users: { id: string; name: string } | null;
}

/**
 * リレーの組ごとの、レグ順 (leg_index 昇順) に並べた records.id。
 * relay_record_legs.record_id から作る (record_id が NULL のレグは null)。
 */
export type RelayLegRecordIds = ReadonlyArray<ReadonlyArray<string | null>>;

/**
 * `relay_records` + `relay_record_legs (record_id, leg_index)` の取得結果を
 * RelayLegRecordIds に変換する。形が違う・取得できていない場合は空配列。
 */
export function toRelayLegRecordIds(rows: unknown): Array<Array<string | null>> {
  if (!Array.isArray(rows)) return [];
  const result: Array<Array<string | null>> = [];
  for (const row of rows) {
    const legs = (row as { relay_record_legs?: unknown } | null)?.relay_record_legs;
    if (!Array.isArray(legs)) continue;
    const sorted = (legs as Array<{ record_id?: unknown; leg_index?: unknown }>)
      .filter((leg) => typeof leg?.leg_index === "number")
      .sort((a, b) => (a.leg_index as number) - (b.leg_index as number));
    result.push(
      sorted.map((leg) => (typeof leg.record_id === "string" ? leg.record_id : null)),
    );
  }
  return result;
}

/**
 * リレーの leg 境界スプリット (= 各 leg の累計タイム) を relaySplitTimes に復元する。
 *
 * 保存時、leg 境界スプリットは leg 内距離へ変換された結果その leg の種目距離と一致するため
 * 「ゴールタイム = split ではない」フィルタ (saveStyleRecords の persistableSplitTimes) で必ず捨てられる。
 * つまり DB の split_times には leg 境界の値が存在しない。一方その値は各 leg の
 * `records.time` から算出した累計タイム (`cumulatives`) と完全に一致するので、ここで再生成する。
 * これをしないと、入力済みのリレーラップタイムが再オープン時に全て空欄になる。
 *
 * - 既に同じ距離のスプリットが保存されている場合は上書きしない (保存値を正とする)
 * - 最終境界 (合計距離) も含める。RecordStyleDetail の `handleRelaySplitTimeChange` は
 *   4 境界すべてが揃って初めて leg タイムを再計算するため、欠けていると編集が壊れる
 * - id は純粋関数を保つため距離から決定的に生成する (crypto.randomUUID を使わない)
 */
function restoreRelayBoundarySplits(
  relaySplitTimes: SplitTimeEntry[],
  legBoundaries: number[],
  cumulatives: number[],
): SplitTimeEntry[] {
  const existingDistances = new Set(relaySplitTimes.map((st) => st.distance));
  const restored: SplitTimeEntry[] = [];

  for (let idx = 0; idx < legBoundaries.length; idx++) {
    const distance = legBoundaries[idx];
    if (distance === undefined) continue; // legBoundaries は呼び出し元 getRelayLegBoundaries が
      // 返す固定4要素配列で idx < legBoundaries.length の範囲では常に定義されるが防御的に扱う
    const cumulative = cumulatives[idx] ?? 0;
    if (cumulative <= 0 || existingDistances.has(distance)) continue;
    restored.push({
      id: `boundary-${distance}`,
      distance,
      splitTime: cumulative,
      displayValue: formatTimeBest(cumulative),
    });
  }

  if (restored.length === 0) return relaySplitTimes;
  return [...relaySplitTimes, ...restored].sort((a, b) => a.distance - b.distance);
}

/**
 * 個人種目のゴール地点スプリット (距離 = 種目距離、タイム = 記録タイム) を復元する。
 *
 * 保存時に「種目距離と同じ距離の split は保存しない」フィルタで捨てられるため、
 * ラップタイムを入力していた行でも再オープン時にゴール行だけが欠ける。値は
 * `records.time` そのものなので再生成できる。
 *
 * - ラップタイムを 1 件も持たない記録には追加しない (元々ラップ未入力の行に
 *   空でない入力欄を勝手に生やさないため)
 * - 保存時に同じフィルタで再び捨てられるので DB へ二重登録されることはない
 * - Free プランの上限計算 (`countBillableSplitTimes`) は種目距離の split を除外するため影響なし
 */
function restoreGoalSplit(
  splitTimes: SplitTimeEntry[],
  raceDistance: number | undefined,
  recordTime: number,
): SplitTimeEntry[] {
  if (!raceDistance || recordTime <= 0) return splitTimes;
  if (splitTimes.length === 0) return splitTimes;
  if (splitTimes.some((st) => st.distance === raceDistance)) return splitTimes;

  return [
    ...splitTimes,
    {
      id: `goal-${raceDistance}`,
      distance: raceDistance,
      splitTime: recordTime,
      displayValue: formatTimeBest(recordTime),
    },
  ];
}

/**
 * (R1-1) ある record の split_times が旧バグ由来の破損データ (D2 の leg 相対正規化より前に
 * 保存された、split_time が通算値のままの状態) かどうかを判定する純粋関数。
 *
 * 掃除スクリプト (`scripts/cleanup-relay-split-time-cumulative-bug.sql`) と**同一の不変条件**
 * を使う (二重管理を避けるため字面を一致させる): ある record の split_times に
 * `split_time >= record.time` を満たす行が1件以上あれば、その record の split_times は
 * 全件が旧形式 (通算値のまま) の破損データである。途中経過の split がゴールタイム
 * (record.time) 以上になることは正常データでは起こり得ない。
 * 許容誤差は入れない (`>=` をそのまま使い、掃除スクリプトの述語と字面を一致させる)。
 *
 * 呼び出し側は leg 内距離の途中経過 (distance < legDist、真に "leg 内" と呼べる範囲) として
 * 保存された split_time のみを渡すこと。
 * - distance === legDist (leg 自身のゴール地点) は、保存時フィルタ
 *   (saveStyleRecords の `!(raceDistance && st.distance === raceDistance)`) により本来
 *   DB へ永続化されない値だが、テスト用の合成データ等では split_time が record.time と
 *   厳密に一致し得る (leg 自身の finish = record.time なので当然の一致であり破損ではない)。
 *   これを対象に含めると `>=` の等号側で誤検知するため、除外する。
 * - distance > legDist の split (「新UI保存」の全体距離形式: distance も splitTime も
 *   既に全体距離・通算値として保存された別形式のデータ。テスト名 `[V-05-new] 新UI保存データの
 *   復元` が示すとおり、D2 とは独立した仕様であり「旧」ではない) はそもそも D2 の変換を
 *   経由しない形式であり、この破損検知の対象外。
 *
 * @param recordTime - record.time (その leg のゴールタイム、秒)
 * @param splitTimeValues - その record の leg 内距離側 split_times の split_time 値の配列
 * @returns 破損している場合 true (呼び出し側はこの record の leg 内距離側 split を
 *   逆変換せず丸ごと捨てる。境界 split は `restoreRelayBoundarySplits` が record.time から
 *   再生成するためフォームは破綻しない)
 */
function isRecordSplitTimesCorrupted(recordTime: number, splitTimeValues: number[]): boolean {
  return splitTimeValues.some((splitTime) => splitTime >= recordTime);
}

/**
 * 既存レコード配列から StyleEntry 配列を構築する純粋関数。
 *
 * 4 フェーズで処理する:
 * - Phase 0: relay_record_legs の紐付け (relayLegRecordIds) があれば、それでリレーグループを作る
 *   (4レグとも records が見つかり、レグの種目がリレー種目に合うものだけ)
 * - Phase 1: 残りの records から is_relaying パターンでリレーグループを検出
 * - Phase 2: リレーグループを 1 つの StyleEntry にまとめ、累計タイムを算出
 * - Phase 3: リレーグループ外のレコードを style_id 別にグループ化
 * - Phase 4: Phase 3 内でフリーリレーのパターンを二次検出
 */
export function buildStyleEntriesFromExisting(
  existingRecords: ExistingRecord[],
  styles: StyleLookup[],
  relayLegRecordIds: RelayLegRecordIds = [],
): StyleEntry[] {
  if (existingRecords.length === 0) {
    return [
      {
        id: "1",
        styleId: "",
        styleName: "",
        memberRecords: [],
      },
    ];
  }

  const usedIndices = new Set<number>();
  const relayGroups: Array<{
    records: ExistingRecord[];
    relayEventId: RelayEventId;
    /** existingRecords (created_at 順) 上の、最初のレグの位置。組の並び順に使う */
    firstIndex: number;
  }> = [];

  // Phase 0: relay_record_legs の紐付けでリレーグループを作る。
  // created_at の並びに頼ると、1レグだけ INSERT し直した組 (保存の途中失敗・別セッションの
  // 削除で INSERT に切り替えた行) の並びが崩れ、メドレーリレーのレグが個人種目の行として
  // 出てリレー画面が空になる。紐付けがあればそれを正とする。
  const indexById = new Map(existingRecords.map((record, idx) => [record.id, idx]));
  for (const legRecordIds of relayLegRecordIds) {
    if (legRecordIds.length !== 4) continue;
    const indices = legRecordIds.map((id) => (id ? indexById.get(id) : undefined));
    if (indices.some((idx) => idx === undefined || usedIndices.has(idx))) continue;
    const records = indices.map((idx) => existingRecords[idx as number]!);
    const detectedRelayId = detectRelayEventId(records.map((r) => r.style_id));
    if (!detectedRelayId) continue;
    relayGroups.push({
      records,
      relayEventId: detectedRelayId,
      firstIndex: Math.min(...(indices as number[])),
    });
    for (const idx of indices) usedIndices.add(idx as number);
  }

  // Phase 1: 紐付けで見分けられなかった records から、is_relaying の並びでリレーグループを
  // 識別する (relay_records が無い古いデータ・紐付けが外れた組のため)
  const unlinkedIndices = existingRecords
    .map((_, idx) => idx)
    .filter((idx) => !usedIndices.has(idx));

  for (let k = 0; k <= unlinkedIndices.length - 4; k++) {
    const window = unlinkedIndices.slice(k, k + 4);
    if (window.some((idx) => usedIndices.has(idx))) continue;

    const candidate = window.map((idx) => existingRecords[idx]!);
    const [c0, c1, c2, c3] = candidate;
    if (!c0 || !c1 || !c2 || !c3) continue; // k <= length-4 の for ループ条件から
      // window は常に4件だが、型上は保証されないため防御的にスキップ
    const isRelayPattern = !c0.is_relaying && c1.is_relaying && c2.is_relaying && c3.is_relaying;

    if (!isRelayPattern) continue;

    const legStyleIds = candidate.map((r) => r.style_id);
    const detectedRelayId = detectRelayEventId(legStyleIds);
    if (!detectedRelayId) continue;

    relayGroups.push({
      records: candidate,
      relayEventId: detectedRelayId,
      firstIndex: window[0]!,
    });
    for (const idx of window) usedIndices.add(idx);
  }
  relayGroups.sort((a, b) => a.firstIndex - b.firstIndex);

  const resultEntries: StyleEntry[] = [];

  // Phase 2: リレーグループを1つの StyleEntry にまとめる
  for (const group of relayGroups) {
    const { records, relayEventId: detectedRelayId } = group;
    const relayDef = RELAY_EVENTS.find((r) => r.id === detectedRelayId)!;

    const legTimes = records.map((r) => r.time);
    const cumulatives = calcCumulativeTimes(legTimes);
    const legDist = getRelayLegDistance(detectedRelayId);
    const legBoundaries = getRelayLegBoundaries(detectedRelayId);

    // 各 leg の split_times を全体距離・通算タイムに変換して relaySplitTimes を構築
    const relaySplitTimes: SplitTimeEntry[] = [];
    for (let legIdx = 0; legIdx < records.length; legIdx++) {
      const record = records[legIdx];
      if (!record) continue; // records は relayGroups 生成時に必ず4件保証されるが、
        // 型上は保証されないため防御的にスキップする
      const legOffset = legIdx === 0 ? 0 : legBoundaries[legIdx - 1];
      if (legOffset === undefined) continue; // legBoundaries は固定4要素配列で legIdx-1 は
        // 常に範囲内のはずだが、legOffset=0 (leg0 の意味) と取り違えないよう ?? は使わない
      const legStart = getLegStartCumulative(cumulatives, legIdx);
      const splitTimeRows = record.split_times || [];

      // R1-1: leg 内距離の途中経過 (distance < legDist) として保存された split_time のみを
      // 破損検知の対象にする (distance === legDist の leg 自身のゴールと、
      // distance > legDist の別形式はいずれも対象外。理由は isRecordSplitTimesCorrupted の JSDoc 参照)。
      const isCorrupted = isRecordSplitTimesCorrupted(
        record.time,
        splitTimeRows.filter((st) => st.distance < legDist).map((st) => st.split_time),
      );

      for (let stIdx = 0; stIdx < splitTimeRows.length; stIdx++) {
        const st = splitTimeRows[stIdx];
        if (!st) continue; // splitTimeRows.length に基づく for ループのため型上のみの防御
        // distance > legDist の場合は distance も splitTime も既に全体距離・通算値として
        // 保存された全体距離形式 (新UI保存) と解釈し、変換しない (D2 の変換を経由しない別形式のため)。
        // それ以外は leg 内距離・leg 相対タイムとして offset / legStart を加算する。
        const isAlreadyGlobal = st.distance > legDist;

        // R1-1: 旧バグ由来の破損レコードは leg 内距離側の split を丸ごと捨てる
        // (逆変換すると legStart が二重に乗った第三の誤値になるため)。
        if (!isAlreadyGlobal && isCorrupted) continue;

        const globalDistance = isAlreadyGlobal ? st.distance : legOffset + st.distance;
        // split_time は保存時に leg 相対値へ正規化されている (D2) ため、通算値に戻す (D4)
        const cumulativeSplitTime = isAlreadyGlobal
          ? st.split_time
          : toCumulativeSplitTime(st.split_time, legStart);
        relaySplitTimes.push({
          id: st.id || `${legIdx}-${stIdx + 1}`,
          distance: globalDistance,
          splitTime: cumulativeSplitTime,
          displayValue: formatTimeBest(cumulativeSplitTime),
        });
      }
    }

    const memberRecords: MemberRecord[] = records.map((record, idx) => {
      const leg = relayDef.legs[idx];
      const cumAtIdx = cumulatives[idx] ?? 0; // cumulatives は records と同じ長さで
        // 1:1生成される (calcCumulativeTimes) ため idx は常に範囲内だが型上は保証されない。
        // 0 は「未計算/該当なし」の sentinel で、直後の `> 0` 判定が明示的に扱っている。
      return {
        id: record.id,
        memberUserId: record.user_id,
        // users を読めない (チームを抜けたメンバーなど) ときは空。表示側が翻訳した文言に置き換える
        memberName: record.users?.name || "",
        time: record.time,
        timeDisplayValue: cumAtIdx > 0 ? formatTimeBest(cumAtIdx) : "",
        reactionTime: record.reaction_time?.toString() || "",
        isRelaying: record.is_relaying,
        note: record.note || "",
        splitTimes: (record.split_times || []).map((st, stIdx) => ({
          id: st.id || String(stIdx + 1),
          distance: st.distance,
          splitTime: st.split_time,
          displayValue: formatTimeBest(st.split_time),
        })),
        // relayDef.legs (静的定義) と records (実データ) は別データ構造の位置対応であり、
        // 対応が崩れた場合でも無言で誤った styleId を埋め込まないよう optional chaining で
        // 欠落を許容する (relayLegStyleId は元々 optional。消費側 RecordStyleDetail.tsx の
        // `mr.relayLegStyleId ?? entry.styleId` が既にフォールバックを持つ)
        relayLegStyleId: leg?.styleId,
        relayLegLabel: undefined,
        cumulativeTimeSeconds: cumAtIdx,
      };
    });

    const firstRecord = records[0];
    const firstLeg = relayDef.legs[0];
    if (!firstRecord || !firstLeg) continue; // records/relayDef.legs は共に4件保証されるが
      // 型上は保証されないため、この relayGroup 全体をスキップする防御的分岐

    resultEntries.push({
      id: `relay-${firstRecord.id}`,
      styleId: firstLeg.styleId,
      styleName: "",
      memberRecords,
      relayEventId: detectedRelayId,
      relaySplitTimes: restoreRelayBoundarySplits(relaySplitTimes, legBoundaries, cumulatives),
    });
  }

  // Phase 3: リレーグループに使われなかったレコードを style_id 別にグループ化
  const styleMap = new Map<number, StyleEntry>();

  for (let i = 0; i < existingRecords.length; i++) {
    if (usedIndices.has(i)) continue;

    const record = existingRecords[i];
    if (!record) continue; // existingRecords.length に基づく for ループのため型上のみの防御
    const styleId = record.style_id;
    const style = styles.find((s) => s.id === styleId);

    if (!styleMap.has(styleId)) {
      styleMap.set(styleId, {
        id: String(styleId),
        styleId: styleId,
        styleName: style?.name_jp || "",
        memberRecords: [],
      });
    }

    const entry = styleMap.get(styleId)!;
    entry.memberRecords.push({
      id: record.id,
      memberUserId: record.user_id,
      // users を読めない (チームを抜けたメンバーなど) ときは空。表示側が翻訳した文言に置き換える
        memberName: record.users?.name || "",
      time: record.time,
      timeDisplayValue: formatTimeBest(record.time),
      reactionTime: record.reaction_time?.toString() || "",
      isRelaying: record.is_relaying,
      note: record.note || "",
      splitTimes: (record.split_times || []).map((st, idx) => ({
        id: st.id || String(idx + 1),
        distance: st.distance,
        splitTime: st.split_time,
        displayValue: formatTimeBest(st.split_time),
      })),
    });
  }

  // Phase 4: フリーリレーの復元
  for (const entry of styleMap.values()) {
    const isRelayPattern =
      entry.memberRecords.length === 4 &&
      // entry.memberRecords.length === 4 を直前の && で確認済み (同一配列への添字アクセス)
      !entry.memberRecords[0]!.isRelaying &&
      entry.memberRecords[1]!.isRelaying &&
      entry.memberRecords[2]!.isRelaying &&
      entry.memberRecords[3]!.isRelaying;

    if (!isRelayPattern) continue;

    const legStyleIds = Array(4).fill(entry.styleId as number) as number[];
    const detectedRelayId = detectRelayEventId(legStyleIds);
    if (!detectedRelayId) continue;

    const relayDef = RELAY_EVENTS.find((r) => r.id === detectedRelayId)!;
    const legTimes = entry.memberRecords.map((mr) => mr.time);
    const cumulatives = calcCumulativeTimes(legTimes);
    const legDist = getRelayLegDistance(detectedRelayId);
    const legBoundaries = getRelayLegBoundaries(detectedRelayId);

    // 各 leg の splitTimes を全体距離・通算タイムに変換して relaySplitTimes を構築
    const relaySplitTimes: SplitTimeEntry[] = [];
    for (let legIdx = 0; legIdx < entry.memberRecords.length; legIdx++) {
      const mr = entry.memberRecords[legIdx];
      if (!mr) continue; // entry.memberRecords.length に基づく for ループのため型上のみの防御
      const legOffset = legIdx === 0 ? 0 : legBoundaries[legIdx - 1];
      if (legOffset === undefined) continue; // legBoundaries は固定4要素配列で legIdx-1 は
        // 常に範囲内のはずだが、legOffset=0 (leg0 の意味) と取り違えないよう ?? は使わない
      const legStart = getLegStartCumulative(cumulatives, legIdx);

      // R1-1: leg 内距離の途中経過 (distance < legDist) として保存された splitTime のみを
      // 破損検知の対象にする (distance === legDist の leg 自身のゴールと、
      // distance > legDist の別形式はいずれも対象外。理由は isRecordSplitTimesCorrupted の JSDoc 参照)。
      const isCorrupted = isRecordSplitTimesCorrupted(
        mr.time,
        mr.splitTimes.filter((st) => st.distance < legDist).map((st) => st.splitTime),
      );

      for (const st of mr.splitTimes) {
        // distance > legDist の場合は distance も splitTime も既に全体距離・通算値として
        // 保存された全体距離形式 (新UI保存) と解釈し、変換しない (D2 の変換を経由しない別形式のため)。
        // それ以外は leg 内距離・leg 相対タイムとして offset / legStart を加算する。
        const isAlreadyGlobal = st.distance > legDist;

        // R1-1: 旧バグ由来の破損レコードは leg 内距離側の split を丸ごと捨てる
        // (逆変換すると legStart が二重に乗った第三の誤値になるため)。
        if (!isAlreadyGlobal && isCorrupted) continue;

        const globalDistance = isAlreadyGlobal ? st.distance : legOffset + st.distance;
        const cumulativeSplitTime = isAlreadyGlobal
          ? st.splitTime
          : toCumulativeSplitTime(st.splitTime, legStart);
        relaySplitTimes.push({
          id: st.id,
          distance: globalDistance,
          splitTime: cumulativeSplitTime,
          displayValue: formatTimeBest(cumulativeSplitTime),
        });
      }
    }

    entry.relayEventId = detectedRelayId;
    entry.styleName = "";
    entry.relaySplitTimes = restoreRelayBoundarySplits(
      relaySplitTimes,
      legBoundaries,
      cumulatives,
    );
    entry.memberRecords = entry.memberRecords.map((mr, idx) => {
      const leg = relayDef.legs[idx];
      const cumAtIdx = cumulatives[idx] ?? 0; // cumulatives は entry.memberRecords と同じ長さで
        // 1:1生成される (calcCumulativeTimes) ため idx は常に範囲内。0 は「未計算/該当なし」の
        // sentinel で、直後の `> 0` 判定が明示的に扱っている。
      return {
        ...mr,
        // relayDef.legs (静的定義) と entry.memberRecords (実データ) は別データ構造の
        // 位置対応であり、崩れても無言で誤った styleId を埋め込まないよう optional chaining
        // で欠落を許容する (relayLegStyleId は元々 optional)
        relayLegStyleId: leg?.styleId,
        relayLegLabel: undefined,
        cumulativeTimeSeconds: cumAtIdx,
        timeDisplayValue: cumAtIdx > 0 ? formatTimeBest(cumAtIdx) : "",
      };
    });
  }

  // Phase 5: 個人種目のゴール地点スプリットを復元する。
  // Phase 4 でリレーへ昇格した StyleEntry は除外する — リレーでは leg 内スプリットが
  // relaySplitTimes へ全体距離として畳み込まれており、ここで leg の記録タイムを
  // ゴール地点として足すと累計タイムと取り違えた値が混入する。
  const allEntries = [...resultEntries, ...Array.from(styleMap.values())];
  for (const entry of allEntries) {
    if (entry.relayEventId || entry.styleId === "") continue;
    const raceDistance = styles.find((s) => s.id === entry.styleId)?.distance;
    if (!raceDistance) continue;
    entry.memberRecords = entry.memberRecords.map((mr) => {
      const splitTimes = restoreGoalSplit(mr.splitTimes, raceDistance, mr.time);
      return splitTimes === mr.splitTimes ? mr : { ...mr, splitTimes };
    });
  }

  return allEntries;
}

/**
 * `planEntryAdditionsForRecords` (shared) が返した追加計画を、実際の StyleEntry[] に反映する。
 *
 * - `plan.entry.id` (entries.id) をそのまま MemberRecord.id に使う。crypto.randomUUID 等の
 *   非決定的な値に頼らないため、この関数は純粋関数として書ける
 * - `entry_time` は `entryTimeReference` (参考表示専用) にのみ格納する。`time`/`timeDisplayValue`
 *   (記録タイムの入力値) には絶対に入れない — entries.entry_time (申告タイム) と
 *   records.time (結果タイム) を混同しないための仕様
 * - 追加先が見つからない場合は `entry-style-${styleId}` を id とする新規 StyleEntry を作る
 * - 種目未選択の初期プレースホルダー行 (`styleId === "" && memberRecords.length === 0`) は、
 *   エントリー由来行が1件でも追加された場合は取り除く (空の行が紛れて表示されるのを防ぐ)
 */
export function applyEntryAdditionsToStyleEntries(
  styleEntries: StyleEntry[],
  plans: EntryAdditionPlan[],
): StyleEntry[] {
  if (plans.length === 0) return styleEntries;

  const byId = new Map(styleEntries.map((entry) => [entry.id, entry]));
  const newStyleEntryIds: string[] = [];

  for (const plan of plans) {
    const newRecord: MemberRecord = {
      id: plan.entry.id,
      memberUserId: plan.entry.user_id,
      memberName: plan.entry.userName,
      time: 0,
      timeDisplayValue: "",
      reactionTime: "",
      isRelaying: false,
      note: "",
      splitTimes: [],
      entryTimeReference: plan.entry.entry_time,
    };

    const targetId = plan.targetStyleEntryId ?? `entry-style-${plan.styleId}`;
    const target = byId.get(targetId);
    if (target) {
      byId.set(targetId, { ...target, memberRecords: [...target.memberRecords, newRecord] });
    } else {
      byId.set(targetId, {
        id: targetId,
        styleId: plan.styleId,
        styleName: plan.styleName,
        memberRecords: [newRecord],
      });
      newStyleEntryIds.push(targetId);
    }
  }

  const orderedExistingIds = styleEntries
    .map((entry) => entry.id)
    .filter((id) => {
      const entry = byId.get(id)!;
      return !(entry.styleId === "" && entry.memberRecords.length === 0);
    });

  return [...orderedExistingIds, ...newStyleEntryIds].map((id) => byId.get(id)!);
}

/**
 * 既存記録由来の行を含む全 StyleEntry に、対応する entries.entry_time を参考表示専用の
 * `entryTimeReference` として "後付け" でスタンプする純粋関数。
 *
 * - 行を増減させない (`applyEntryAdditionsToStyleEntries` / 共有の
 *   `planEntryAdditionsForRecords` の重複排除ロジックとは独立した関心)
 * - リレーとして検出済みの StyleEntry (`relayEventId` が truthy) はスタンプ対象外。
 *   リレー StyleEntry の `styleId` は先頭レグの style_id であり、エントリー
 *   (常に個人種目, `entryDiff.ts` の `is_relaying: false` 固定) の style_id と
 *   意味が異なるため、ここで突合すると誤ったスタンプにつながる。加えて仕様上も
 *   リレー行に参考ラベルの表示スポットは無い (web/mobile とも)
 * - `entry_time` は `entryTimeReference` にのみ格納する。`time`/`timeDisplayValue`
 *   (記録タイムの入力値) には絶対に触れない
 */
export function stampExistingEntryTimeReferences(
  styleEntries: StyleEntry[],
  entryTimeByUserStyle: Map<string, number | null>,
): StyleEntry[] {
  return styleEntries.map((styleEntry) => {
    if (styleEntry.relayEventId || styleEntry.styleId === "") return styleEntry;

    const styleId = styleEntry.styleId;
    let changed = false;
    const memberRecords = styleEntry.memberRecords.map((memberRecord) => {
      const entryTime = entryTimeByUserStyle.get(
        userStylePairKey(memberRecord.memberUserId, styleId),
      );
      if (entryTime === undefined || memberRecord.entryTimeReference === entryTime) {
        return memberRecord;
      }
      changed = true;
      return { ...memberRecord, entryTimeReference: entryTime };
    });

    return changed ? { ...styleEntry, memberRecords } : styleEntry;
  });
}
