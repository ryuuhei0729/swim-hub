// =============================================================================
// 大会記録の代理入力 - 1種目ぶんの保存処理
// =============================================================================
//
// 種目の入力画面 (RecordStyleDetail) から呼ぶ、1種目 (個人種目 or リレー種目) ぶんの
// 保存処理。mobile の apps/mobile/screens/teamRecordBulk/saveStyleRecords.ts と同じく
// 保存の範囲をその種目に絞る:
//   - `existingRecords` には「この種目の全ての組に属する既存 records」だけを渡す
//     (scopeExistingRecordsForEntries)。差分 (computeRecordSaveDiff) の削除対象は
//     この範囲に限られ、他の種目の records には一切触れない
//   - リレーのチーム記録 (relay_records) は、この種目の既存レグから辿れる
//     relay_records.id だけを置き換える。個人種目の保存では relay_records に触れない
//
// 書き込みの手順 (UPDATE の列・対象0件の UPDATE を INSERT に切り替える・ゴール地点の
// split を保存しない・records が1件でも失敗したらリレー側を書かない) は、種目単位に
// する前の一括保存 (RecordClient.handleSubmit) から変えていない。
//
// 保存し直しても二重登録しない (mobile の saveStyleRecords と同じ仕組み):
//   - 画面は `createdRecordIds` (フォーム行 id → この画面で作成済みの records.id) を
//     保存をまたいで持ち続ける。前回の保存が途中で失敗していても、作成できた行は次の
//     保存で UPDATE になり (保存範囲にも入る)、フォームから外されていれば DELETE される
//   - 新規行は `draftRecordIds` でクライアント側に決めた UUID で INSERT する。サーバーには
//     届いたが応答だけ失われた INSERT は、次の保存で主キー重複 (23505 / records_pkey) に
//     なるので、その行を今回の内容で UPDATE する
//   - 削除は `.select("id")` で消えた行を確かめる。消えずに残っている行 (RLS で消せない)
//     があれば保存失敗として知らせる (無言で「保存できた」にしない)

import type { SupabaseClient } from "@supabase/supabase-js";
import {
  resolveRelayGenderCategory,
  type RelaySavePlan,
} from "@apps/shared/utils/relayRecordSave";
import type { TeamRelayRecordsAPI } from "@apps/shared/api/teams/relayRecords";
import { computeRecordSaveDiff, findClearedExistingRecordNames } from "@apps/shared/utils/recordSaveDiff";
import { isPrimaryKeyConflict } from "@apps/shared/utils/idempotentWrite";
import {
  REACTION_TIME_MAX,
  REACTION_TIME_MIN,
  isReactionTimeInRange,
  parseReactionTimeInput,
} from "@apps/shared/utils/reactionTime";
import { formatTimeBest } from "@/utils/formatters";
import {
  calcCumulativeTimes,
  getLegStartCumulative,
  getRelayLegBoundaries,
  toLegRelativeSplitTime,
} from "./relayEvents";
import type { SplitTimeEntry, StyleEntry, StyleLookup } from "./buildStyleEntries";

/** 保存範囲の判定に使う既存 records の列 */
export interface ScopedExistingRecord {
  id: string;
  is_relaying: boolean;
}

/**
 * 大会全体の既存 records から、`entries` (この種目の全ての組) に属するものだけを取り出す。
 * MemberRecord.id は既存記録由来なら records.id、エントリー由来なら entries.id、
 * 新規行なら生成値で、文字列からは区別できないため records.id への一致で判定する。
 */
export function scopeExistingRecordsForEntries<R extends ScopedExistingRecord>(
  existingRecords: readonly R[],
  entries: readonly StyleEntry[],
): R[] {
  const rowIds = new Set<string>();
  for (const entry of entries) {
    for (const mr of entry.memberRecords) rowIds.add(mr.id);
  }
  return existingRecords.filter((record) => rowIds.has(record.id));
}

export type SaveStyleRecordsValidationCode =
  | "relayFullTeam"
  | "relayAllTimes"
  | "cumulativeTimeInverted"
  | "relaySplitBeforeLegStart"
  | "reactionTimeOutOfRange"
  | "atLeastOneRecord"
  /**
   * 保存する行が0件で、この種目の既存の記録を全部消すことになる。入力の誤りではないので、
   * 画面は確認ダイアログを出し、了承されたら `allowDeleteAll: true` で保存し直す
   * (params.count = 消える記録の件数)
   */
  | "deleteAllNeedsConfirmation"
  /**
   * 行は残っているのにタイムを空にした既存の記録 (リレーは総合タイムを空にしたもの) がある。
   * 保存するとその記録が削除されるので、画面は確認ダイアログを出し、了承されたら
   * `allowDeleteAll: true` で保存し直す (params.count = 削除される人数、memberNames = その選手名)。
   * 確認のフラグは deleteAllNeedsConfirmation と同じ 1 つ。
   */
  | "deleteClearedNeedsConfirmation";

/** 書き込む前に弾いた入力の問題。画面が code に対応する文言を出す */
export class SaveStyleRecordsValidationError extends Error {
  constructor(
    public readonly code: SaveStyleRecordsValidationCode,
    public readonly params?: Record<string, number>,
    /** deleteAllNeedsConfirmation / deleteClearedNeedsConfirmation で、削除される選手名 (行の順・重複なし) */
    public readonly memberNames: string[] = [],
  ) {
    super(code);
    this.name = "SaveStyleRecordsValidationError";
  }
}

export interface SaveStyleRecordsParams {
  supabase: SupabaseClient;
  relayRecordsApi: Pick<TeamRelayRecordsAPI, "replace" | "resolveRelayRecordIdsForRecords">;
  competitionId: string;
  teamId: string;
  poolType: number;
  /** 保存する1種目ぶんの全ての組 (個人種目は通常1件、リレーは組の数だけ) */
  entries: readonly StyleEntry[];
  /** `scopeExistingRecordsForEntries` で絞った、この種目の既存 records */
  existingRecords: readonly ScopedExistingRecord[];
  memberGenderByUserId: ReadonlyMap<string, number>;
  styles: readonly StyleLookup[];
  /**
   * この画面で作成済みの records (フォーム行 id → records.id)。保存が途中で失敗しても
   * 作成できた行はここに入り、次の保存では INSERT ではなく UPDATE (または DELETE) になる。
   * 画面は保存をまたいで同じ Map を渡し続けること (この関数が書き換える)。
   */
  createdRecordIds?: Map<string, string>;
  /**
   * 新規行に割り当てた records.id (フォーム行 id → クライアントで決めた UUID)。
   * 応答だけ失われた INSERT の再試行を主キー重複で見分けるために使う (この関数が書き換える)。
   */
  draftRecordIds?: Map<string, string>;
  /** 新規 records.id の生成 (テスト差し替え用) */
  generateRecordId?: () => string;
  /**
   * 保存する行が0件のとき (この種目の既存の記録を全部消す)、またはタイムを空にした既存の記録を
   * 消すときに、削除してよい (確認ダイアログで了承済み)。
   * false なら `deleteAllNeedsConfirmation` / `deleteClearedNeedsConfirmation` を throw して何も書き込まない。
   */
  allowDeleteAll?: boolean;
}

export interface SaveStyleRecordsResult {
  /** records / split_times / relay_records のどこかで書き込みに失敗した */
  hasError: boolean;
  /**
   * フォーム行 id (MemberRecord.id) → 保存後の records.id。動画アップロードの対象解決に使う
   * (エントリー由来・新規行では MemberRecord.id と records.id が一致しないため)。
   */
  savedRecordIdByRowId: Map<string, string>;
}

interface ValidRecordRow {
  /** validRecords 内の位置。relay_record_legs.record_id を写す添字と揃える */
  index: number;
  id: string;
  styleId: number;
  memberUserId: string;
  memberName: string;
  time: number;
  isRelaying: boolean;
  note: string;
  /** 検査済みの RT (秒、小数第2位)。未入力は null */
  reactionTime: number | null;
  splitTimes: SplitTimeEntry[];
}

/**
 * RT 入力欄の値 → DB へ書く値 (未入力は null)。範囲外・数値でない値は書き込む前に
 * `reactionTimeOutOfRange` で弾く (mobile の RecordFormScreen と同じ shared の判定)。
 * `<input type="number" min max>` は保存を止めないので、ここで検査しないと -5 や 9 が
 * そのまま records.reaction_time / relay_record_legs.reaction_time に入る。
 */
const parseReactionTime = (value: string): number | null => {
  if (!value || value.trim() === "") return null;
  const parsed = parseReactionTimeInput(value);
  if (parsed === null || !isReactionTimeInRange(parsed)) {
    throw new SaveStyleRecordsValidationError("reactionTimeOutOfRange", {
      min: REACTION_TIME_MIN,
      max: REACTION_TIME_MAX,
    });
  }
  // records.reaction_time は numeric(10,2)
  return Math.round(parsed * 100) / 100;
};

/**
 * 「+」で足しただけで何も入力していないリレーの組 (泳者未選択かつ通算タイム未入力)。
 * 検証・保存の対象から外す (mobile の saveStyleRecords と同じ考え方)。外さないと、
 * 入力済みの1本目を保存しようとしただけで、触っていない2本目の relayFullTeam が出る。
 */
export const isUntouchedRelayGroup = (entry: StyleEntry): boolean =>
  !!entry.relayEventId &&
  entry.memberRecords.every(
    (mr) => !mr.memberUserId && (mr.cumulativeTimeSeconds ?? 0) <= 0,
  );

/** 保存する行とリレーの計画を組み立てる。入力に問題があれば書き込む前に throw する */
function buildSavePlan(
  entries: readonly StyleEntry[],
  memberGenderByUserId: ReadonlyMap<string, number>,
): { validRecords: ValidRecordRow[]; relayPlans: RelaySavePlan[] } {
  const validRecords: ValidRecordRow[] = [];
  // リレーのチーム記録 (relay_records / relay_record_legs) を書くための計画。
  // ここでは1件も書き込まず、`records` への書き込みが全て成功した後にまとめて実行する。
  const relayPlans: RelaySavePlan[] = [];

  for (const entry of entries) {
    if (entry.styleId === "") continue;
    if (isUntouchedRelayGroup(entry)) continue;

    // リレー種目の各 leg 開始通算タイム (record.time ベース)。保存時の leg 相対変換と
    // split の事前バリデーションで共有する。
    const legCumulativeTimes = entry.relayEventId
      ? calcCumulativeTimes(entry.memberRecords.map((mr) => mr.time))
      : [];

    if (entry.relayEventId) {
      if (entry.memberRecords.some((mr) => !mr.memberUserId)) {
        throw new SaveStyleRecordsValidationError("relayFullTeam");
      }

      // 部分入力バリデーション: 全 leg 入力または全 leg 未入力のみ許容
      const cumulatives = entry.memberRecords.map((mr) => mr.cumulativeTimeSeconds ?? 0);
      const inputtedLegs = cumulatives.filter((c) => c > 0);
      if (inputtedLegs.length > 0 && inputtedLegs.length < 4) {
        throw new SaveStyleRecordsValidationError("relayAllTimes");
      }

      // 累計タイム逆転バリデーション (全 leg 入力済みの場合のみ実行)
      if (inputtedLegs.length === 4) {
        for (let i = 1; i < cumulatives.length; i++) {
          const prevCum = cumulatives[i - 1];
          const currCum = cumulatives[i];
          if (prevCum === undefined || currCum === undefined) continue; // i>=1 かつ
          // i<cumulatives.length のため理論上 undefined にならないが防御的に扱う
          if (currCum <= prevCum) {
            throw new SaveStyleRecordsValidationError("cumulativeTimeInverted", {
              current: i + 1,
              prev: i,
            });
          }
        }
      }

      // リレー split の事前バリデーション（書き込む前に弾く）:
      // 各 split (通算値) が、その split が属する leg の開始通算タイム以下だと
      // 物理的に成立しない (leg 開始前に split が発生することはない)。
      // 浮動小数点誤差を吸収するため 0.005 秒の許容を入れる。
      if (entry.relaySplitTimes && entry.relaySplitTimes.length > 0) {
        const legBoundaries = getRelayLegBoundaries(entry.relayEventId);
        const INVERSION_TOLERANCE = 0.005;
        for (const st of entry.relaySplitTimes) {
          if (st.splitTime <= 0) continue;
          const legIdx = legBoundaries.findIndex((boundary) => st.distance <= boundary);
          if (legIdx === -1) continue;
          const legStart = getLegStartCumulative(legCumulativeTimes, legIdx);
          if (st.splitTime <= legStart + INVERSION_TOLERANCE) {
            throw new SaveStyleRecordsValidationError("relaySplitBeforeLegStart", {
              distance: st.distance,
              leg: legIdx + 1,
            });
          }
        }
      }
    }

    // リレーのチーム記録の計画を1本ぶん用意する。レグを1件も保存しない場合
    // (全レグ未入力) はこの計画に legs が入らないので、後段で捨てられる。
    const relayPlanIndex = entry.relayEventId ? relayPlans.length : null;
    if (entry.relayEventId && relayPlanIndex !== null) {
      relayPlans.push({
        relayEventId: entry.relayEventId,
        // 総合タイムは通算タイムの最終要素。レグの和をここで再計算し直さない
        // (calcCumulativeTimes が小数第2位で丸めながら積み上げた値をそのまま使う)。
        // 全レグ未入力のときは 0 を入れ、legs が空の計画として後段で捨てる。
        totalTime: legCumulativeTimes.at(-1) ?? 0,
        legCount: entry.memberRecords.length,
        genderCategory: resolveRelayGenderCategory(
          entry.memberRecords.map((mr) => mr.memberUserId),
          memberGenderByUserId,
        ),
        legs: [],
      });
    }

    for (let legIdx = 0; legIdx < entry.memberRecords.length; legIdx++) {
      const mr = entry.memberRecords[legIdx];
      if (!mr) continue; // entry.memberRecords.length に基づく for ループのため型上のみの防御
      // リレー種目: 累計タイムが > 0 なら保存対象（区間タイムは累計から逆算されるため0になりえない）
      // 個人種目: 区間タイムが > 0 なら保存対象
      const shouldSave = entry.relayEventId
        ? (mr.cumulativeTimeSeconds ?? 0) > 0
        : mr.time > 0;
      if (!shouldSave) continue;

      // リレー種目の場合は各 leg の styleId を使用、個人種目は entry の styleId
      const styleId = entry.relayEventId
        ? (mr.relayLegStyleId ?? (entry.styleId as number))
        : (entry.styleId as number);

      // リレー種目: relaySplitTimes を各 leg に分配して leg 内距離・leg 相対タイムに変換
      // (distance は leg 内相対に、splitTime は通算値から leg 開始通算タイムを引いた
      // leg 相対値に変換する。records.time と同じ変換)
      let splitTimes = mr.splitTimes;
      if (entry.relayEventId && entry.relaySplitTimes) {
        const legBoundaries = getRelayLegBoundaries(entry.relayEventId);
        const legLow = legIdx === 0 ? 0 : legBoundaries[legIdx - 1];
        if (legLow === undefined) continue; // legBoundaries は固定4要素配列で
        // 本来常に定義されるが、legLow=0 (leg0 の意味) と取り違えないよう ?? は使わない
        const legHigh = legBoundaries[legIdx];
        if (legHigh === undefined) continue; // 型上は保証されないため防御的に扱う
        const legStart = getLegStartCumulative(legCumulativeTimes, legIdx);
        splitTimes = entry.relaySplitTimes
          .filter((st) => st.distance > legLow && st.distance <= legHigh)
          .map((st) => {
            const legRelativeSplitTime = toLegRelativeSplitTime(st.splitTime, legStart);
            return {
              ...st,
              distance: legIdx === 0 ? st.distance : st.distance - legLow,
              splitTime: legRelativeSplitTime,
              displayValue: formatTimeBest(legRelativeSplitTime),
            };
          });
      }

      // 範囲外なら書き込む前に throw する (リレーのレグにも同じ値を使う)
      const reactionTime = parseReactionTime(mr.reactionTime || "");
      validRecords.push({
        index: validRecords.length,
        id: mr.id,
        styleId,
        memberUserId: mr.memberUserId,
        memberName: mr.memberName,
        time: mr.time,
        isRelaying: mr.isRelaying,
        note: mr.note,
        reactionTime,
        splitTimes,
      });

      // リレーのレグを計画に積む。`legTime` は区間タイム (`mr.time`)。通算タイムではない
      // (過去に通算値が混入して lap が崩れた前科があるため DB に入れない)。
      if (relayPlanIndex !== null) {
        const plan = relayPlans[relayPlanIndex];
        if (plan) {
          plan.legs.push({
            legIndex: legIdx,
            userId: mr.memberUserId,
            styleId,
            legTime: mr.time,
            reactionTime,
            validRecordIndex: validRecords.length - 1,
          });
        }
      }
    }
  }

  return { validRecords, relayPlans };
}

/**
 * 1種目ぶんの記録を保存する。
 *
 * - 入力の問題は `SaveStyleRecordsValidationError` を throw する (何も書き込まない)
 * - 既存行の削除に失敗したときは Error を throw する (続けると残りの書き込みと食い違う)
 * - それ以外の書き込み失敗は `hasError: true` で返す (書けた行はそのまま)。書けた行は
 *   `createdRecordIds` に入るので、同じ Map を渡して保存し直せば二重登録しない
 */
export async function saveStyleRecords(
  params: SaveStyleRecordsParams,
): Promise<SaveStyleRecordsResult> {
  const {
    supabase,
    relayRecordsApi,
    competitionId,
    teamId,
    poolType,
    entries,
    existingRecords,
    memberGenderByUserId,
    styles,
    createdRecordIds = new Map<string, string>(),
    draftRecordIds = new Map<string, string>(),
    generateRecordId = () => crypto.randomUUID(),
    allowDeleteAll = false,
  } = params;

  const plan = buildSavePlan(entries, memberGenderByUserId);
  const { relayPlans } = plan;
  let { validRecords } = plan;

  // upsert: この種目の既存 records.id 集合と現在のフォーム行の差分を取り、
  // INSERT / UPDATE / DELETE に振り分ける (判定は shared 側の1箇所で持つ)。
  // この画面で前回までに作成できた行も「既存」に含める (保存し直しで再 INSERT しない)。
  const effectiveExistingIds = new Set<string>([
    ...existingRecords.map((r) => r.id),
    ...createdRecordIds.values(),
  ]);

  // 個人種目だけ、書き込みの直前に DB を読み直す (リレーの泳者は今のまま対象外)。
  //  - 非 active の利用者 (除名した人) の記録は、フォームに残っていても UPDATE・INSERT・DELETE しない (OPS-44)。
  //    残すと RLS で UPDATE が0件 → INSERT が 42501 になり、ほかの人の保存まで失敗扱いになる
  //  - フォームの行が新規扱いでも、同じ大会・同じ種目・同じ人の記録が既にあれば、その記録を UPDATE する (OPS-32)。
  //    画面を開いた後に本人が保存した記録の隣に2件目を作らない
  const isIndividualEvent = !entries.some((entry) => !!entry.relayEventId);
  const inactiveUserIds = new Set<string>();
  // 取り直しで既存の記録に割り当てた行 (フォーム行 id)。フォームはその記録のスプリットを読み込んでいない
  const reassignedFormRowIds = new Set<string>();
  if (isIndividualEvent) {
    const involvedUserIds = new Set(
      validRecords.map((row) => row.memberUserId),
    );
    for (const entry of entries) {
      for (const mr of entry.memberRecords) {
        if (mr.memberUserId) involvedUserIds.add(mr.memberUserId);
      }
    }

    // 既存の記録の持ち主 (フォームに行が無い既存記録の持ち主も、非 active なら触らない)
    const existingOwnerByRecordId = new Map<string, string>();
    if (effectiveExistingIds.size > 0) {
      const { data: ownerRows, error: ownerError } = await supabase
        .from("records")
        .select("id, user_id")
        .in("id", Array.from(effectiveExistingIds));
      if (ownerError) {
        console.error("既存の記録の持ち主の取得エラー:", ownerError);
        throw new Error("records の読み込みに失敗しました");
      }
      for (const row of (ownerRows as Array<{
        id: string;
        user_id: string;
      }> | null) ?? []) {
        existingOwnerByRecordId.set(row.id, row.user_id);
        involvedUserIds.add(row.user_id);
      }
    }

    if (involvedUserIds.size > 0) {
      // 除名は team_memberships.is_active = false で表す。行が無い人 (チームに入っていない人) は、
      // そもそもこの画面の行にならないので、ここでは「非 active の行がある人」だけを外す
      const { data: membershipRows, error: membershipError } = await supabase
        .from("team_memberships")
        .select("user_id")
        .eq("team_id", teamId)
        .eq("is_active", false)
        .in("user_id", Array.from(involvedUserIds));
      if (membershipError) {
        console.error("チームメンバーの取得エラー:", membershipError);
        throw new Error("team_memberships の読み込みに失敗しました");
      }
      for (const row of (membershipRows as Array<{ user_id: string }> | null) ??
        []) {
        inactiveUserIds.add(row.user_id);
      }
    }

    if (inactiveUserIds.size > 0) {
      validRecords = validRecords
        .filter((row) => !inactiveUserIds.has(row.memberUserId))
        .map((row, index) => ({ ...row, index }));
      for (const [recordId, ownerId] of existingOwnerByRecordId) {
        if (inactiveUserIds.has(ownerId)) effectiveExistingIds.delete(recordId);
      }
    }

    // 新規扱いの行 (既存の id にも作成済みの id にも当たらない) に、同じ人・同じ種目の既存記録を割り当てる
    const claimedRecordIds = new Set(effectiveExistingIds);
    const newRows = validRecords.filter(
      (row) =>
        !effectiveExistingIds.has(row.id) && !createdRecordIds.has(row.id),
    );
    if (newRows.length > 0) {
      const { data: sameRows, error: sameError } = await supabase
        .from("records")
        .select("id, user_id, style_id, created_at")
        .eq("competition_id", competitionId)
        .eq("team_id", teamId)
        .in(
          "user_id",
          Array.from(new Set(newRows.map((row) => row.memberUserId))),
        )
        .in("style_id", Array.from(new Set(newRows.map((row) => row.styleId))));
      if (sameError) {
        console.error("同じ種目の既存の記録の取得エラー:", sameError);
        throw new Error("records の読み込みに失敗しました");
      }
      const fresh = (
        (sameRows as Array<{
          id: string;
          user_id: string;
          style_id: number;
          created_at?: string | null;
        }> | null) ?? []
      ).filter((row) => !claimedRecordIds.has(row.id));

      // リレーの脚の記録 (relay_record_legs が指す records) は個人の記録ではないので、割り当てない
      // (個人種目の styles.id を持つため、そのままだと脚のタイムが個人のタイムに書き換わる)
      const legRecordIds = new Set<string>();
      if (fresh.length > 0) {
        const { data: legRows, error: legError } = await supabase
          .from("relay_record_legs")
          .select("record_id")
          .in(
            "record_id",
            fresh.map((row) => row.id),
          );
        if (legError) {
          console.error("リレーの脚の取得エラー:", legError);
          throw new Error("relay_record_legs の読み込みに失敗しました");
        }
        for (const leg of (legRows as Array<{ record_id: string | null }> | null) ?? []) {
          if (leg.record_id) legRecordIds.add(leg.record_id);
        }
      }

      // 同じ人・同じ種目が複数あるときは、古い記録から割り当てる
      const candidates = fresh
        .filter((row) => !legRecordIds.has(row.id))
        .sort((a, b) => (a.created_at ?? "").localeCompare(b.created_at ?? ""));
      for (const row of newRows) {
        const matchIndex = candidates.findIndex(
          (c) => c.user_id === row.memberUserId && c.style_id === row.styleId,
        );
        const match = matchIndex >= 0 ? candidates[matchIndex] : undefined;
        if (!match) continue;
        candidates.splice(matchIndex, 1);
        createdRecordIds.set(row.id, match.id);
        reassignedFormRowIds.add(row.id);
        effectiveExistingIds.add(match.id);
        claimedRecordIds.add(match.id);
      }
    }
  }

  // 行は残っているのにタイムを空にした既存の記録は、保存すると削除される。確認を取るために数える
  // (リレーは総合タイム = 通算タイムが空のレグ。新規の行・触っていないリレーの組は数えない)
  const clearedNames = findClearedExistingRecordNames(
    entries
      .filter((entry) => entry.styleId !== "" && !isUntouchedRelayGroup(entry))
      .flatMap((entry) =>
        entry.memberRecords
          .filter((mr) => !inactiveUserIds.has(mr.memberUserId))
          .map((mr) => ({
            id: createdRecordIds.get(mr.id) ?? mr.id,
            memberKey: mr.memberUserId,
            memberName: mr.memberName,
            time: entry.relayEventId ? (mr.cumulativeTimeSeconds ?? 0) : mr.time,
          })),
      ),
    effectiveExistingIds,
  );

  // 保存する行が0件 = この種目の記録を全部消す保存。既存が無ければ入力漏れとして止め、
  // 既存があれば確認を取ってから消す (種目単位の保存で「最後の1件」を消せるようにする)
  if (validRecords.length === 0) {
    if (effectiveExistingIds.size === 0) {
      throw new SaveStyleRecordsValidationError("atLeastOneRecord");
    }
    if (!allowDeleteAll) {
      throw new SaveStyleRecordsValidationError(
        "deleteAllNeedsConfirmation",
        { count: effectiveExistingIds.size },
        clearedNames,
      );
    }
  } else if (clearedNames.length > 0 && !allowDeleteAll) {
    throw new SaveStyleRecordsValidationError(
      "deleteClearedNeedsConfirmation",
      { count: clearedNames.length },
      clearedNames,
    );
  }

  let hasError = false;

  // 作成済みの行は、その records.id を持つ既存行として扱う
  const formRowIdByRecordId = new Map<string, string>();
  for (const [formRowId, recordId] of createdRecordIds) {
    formRowIdByRecordId.set(recordId, formRowId);
  }
  const indexedRows = validRecords.map((row) => {
    const createdId = createdRecordIds.get(row.id);
    return { row: createdId ? { ...row, id: createdId } : row, formRowId: row.id };
  });

  // リレーのチーム記録を書く必要があるのはリレー種目だけ。個人種目の保存では
  // relay_records に一切触れない。
  //
  // 置き換え対象の relay_records.id は、下の DELETE より前に確定させる。
  // `relay_record_legs.record_id` は ON DELETE SET NULL
  // (`supabase/migrations/20260908000000_add_relay_records.sql`) のため、先に DELETE を
  // 実行すると対象行の record_id が NULL 化され、古い relay_records を辿れなくなる。
  //
  // is_relaying でフィルタしない: レグの一部 (第2〜4泳者) が他の経路で既に削除されて
  // record_id が NULL 化され、第1泳者 (is_relaying=false) だけが手がかりとして残っている
  // 場合でも解決できるようにするため (絞って得るものは無い)。
  // 作成済みの行も含めて辿る: 前回の保存で relay_records の差し替えが途中で失敗して
  // 新しい relay_records が残っていても、今回の差し替えで一緒に置き換わる。
  const isRelayEvent = entries.some((entry) => !!entry.relayEventId);
  const savableRelayPlans = relayPlans.filter((plan) => plan.legs.length > 0);
  const needsRelayWork =
    isRelayEvent && (savableRelayPlans.length > 0 || effectiveExistingIds.size > 0);
  const relayRecordIds = needsRelayWork
    ? await relayRecordsApi.resolveRelayRecordIdsForRecords(Array.from(effectiveExistingIds))
    : new Set<string>();

  const diff = computeRecordSaveDiff(effectiveExistingIds, indexedRows, (item) => item.row.id);
  const { toInsert, toUpdate } = diff;

  // 応答だけ失われた INSERT の行 (draftRecordIds にあり、作成を確かめられていない) を、
  // 利用者がフォームから外した (またはタイムを空にした) まま保存すると、サーバーに届いていた
  // 行が DB に残ってしまう。その id も削除の対象に足す (届いていなければ0行で、エラーにしない)
  const savingFormRowIds = new Set(validRecords.map((row) => row.id));
  const orphanDraftIds: string[] = [];
  for (const [formRowId, draftId] of draftRecordIds) {
    if (createdRecordIds.has(formRowId) || savingFormRowIds.has(formRowId)) continue;
    if (diff.toDeleteIds.includes(draftId)) continue;
    orphanDraftIds.push(draftId);
    formRowIdByRecordId.set(draftId, formRowId);
  }
  const toDeleteIds = [...diff.toDeleteIds, ...orphanDraftIds];

  // フォームから削除された既存行を削除する (split_times を先に消してから records を消す)
  if (toDeleteIds.length > 0) {
    const { error: splitDeleteError } = await supabase
      .from("split_times")
      .delete()
      .in("record_id", toDeleteIds);
    if (splitDeleteError) {
      // 生の PostgrestError.message はテーブル名等を含みうるため文言に埋め込まない
      console.error("スプリットタイム削除エラー:", splitDeleteError);
      throw new Error("split_times の削除に失敗しました");
    }

    const { data: deletedRows, error: deleteError } = await supabase
      .from("records")
      .delete()
      .in("id", toDeleteIds)
      .select("id");
    if (deleteError) {
      console.error("既存のレコード削除エラー:", deleteError);
      throw new Error("records の削除に失敗しました");
    }

    // PostgREST は RLS で消せなかった行をエラーにせず0件として返す。消えていない行が
    // まだ見えていれば (= 消せなかった)、保存失敗として知らせる。見えなければ別の
    // セッションが先に消していたので問題ない。
    const deletedIds = new Set(
      ((deletedRows as Array<{ id: string }> | null) ?? []).map((row) => row.id),
    );
    const notDeletedIds = toDeleteIds.filter((id) => !deletedIds.has(id));
    let remainingIds = new Set<string>();
    if (notDeletedIds.length > 0) {
      const { data: remaining, error: remainingError } = await supabase
        .from("records")
        .select("id")
        .in("id", notDeletedIds);
      remainingIds = remainingError
        ? new Set(notDeletedIds)
        : new Set(((remaining as Array<{ id: string }> | null) ?? []).map((row) => row.id));
      if (remainingIds.size > 0) {
        console.error("削除できなかった記録があります:", remainingError ?? [...remainingIds]);
        hasError = true;
      }
    }

    for (const deletedId of toDeleteIds) {
      if (remainingIds.has(deletedId)) continue;
      const formRowId = formRowIdByRecordId.get(deletedId);
      if (formRowId) {
        createdRecordIds.delete(formRowId);
        draftRecordIds.delete(formRowId);
      }
    }
  }

  // 保存後の records.id を validRecords と同じ添字で並べる (relay_record_legs.record_id
  // へ写すため)。UPDATE 行は既存 id のまま、INSERT 行は新規採番された id。
  // 失敗した位置は null のまま残す。
  const insertedRecordIds: Array<string | null> = validRecords.map(() => null);
  const savedRecordIdByRowId = new Map<string, string>();

  // UPDATE の SET句は INSERT と同じ列集合にする。style_id / user_id / pool_type を
  // SET句から漏らすと、リレー泳者の差し替え (mr.id を据え置いたまま memberUserId だけ
  // 変わる) や大会水路の事後修正が無言で反映されなくなる。video_path /
  // video_thumbnail_path は含めない (触れなければ保持される)。
  const buildRecordPayload = (record: ValidRecordRow) => ({
    competition_id: competitionId,
    user_id: record.memberUserId,
    team_id: teamId,
    style_id: record.styleId,
    time: record.time,
    note: record.note || null,
    is_relaying: record.isRelaying,
    pool_type: poolType,
    reaction_time: record.reactionTime,
  });

  const persistableSplitTimes = (record: ValidRecordRow) => {
    // 種目の距離と同じ距離の split_time は保存しない (ゴールタイム = split ではない)
    const raceDistance = styles.find((s) => s.id === record.styleId)?.distance;
    return record.splitTimes.filter(
      (st) =>
        st.distance > 0 && st.splitTime > 0 && !(raceDistance && st.distance === raceDistance),
    );
  };

  /** その行の split_times を入れ替える (既存を消してから今回のものを入れる)。失敗したら false */
  const replaceSplitTimes = async (recordId: string, record: ValidRecordRow): Promise<boolean> => {
    const { error: splitDeleteError } = await supabase
      .from("split_times")
      .delete()
      .eq("record_id", recordId);
    if (splitDeleteError) {
      console.error(`SplitTime削除エラー (${record.memberName}):`, splitDeleteError);
      return false;
    }
    return insertSplitTimes(recordId, record);
  };

  const insertSplitTimes = async (recordId: string, record: ValidRecordRow): Promise<boolean> => {
    const validSplitTimes = persistableSplitTimes(record);
    if (validSplitTimes.length === 0) return true;
    const { error: splitError } = await supabase.from("split_times").insert(
      validSplitTimes.map((st) => ({
        record_id: recordId,
        distance: st.distance,
        split_time: st.splitTime,
      })),
    );
    if (splitError) {
      console.error(`SplitTime作成エラー (${record.memberName}):`, splitError);
      return false;
    }
    return true;
  };

  /**
   * 新規行を、クライアントで決めた id で INSERT する (split_times も入れる)。
   * 前回の INSERT がサーバーには届いていた (応答だけ失われた) 場合は主キー重複になるので、
   * 同じ id の行を今回の内容で UPDATE し、split_times を入れ替える。
   * records を書けなかったら null。split_times だけ失敗したら splitError: true。
   */
  const insertRecordWithSplits = async (
    record: ValidRecordRow,
    formRowId: string,
  ): Promise<{ id: string; splitError: boolean } | null> => {
    let draftId = draftRecordIds.get(formRowId);
    if (!draftId) {
      draftId = generateRecordId();
      draftRecordIds.set(formRowId, draftId);
    }
    const payload = buildRecordPayload(record);
    const { data: newRecord, error: recordError } = await supabase
      .from("records")
      .insert({ ...payload, id: draftId })
      .select("id")
      .single();

    if (recordError && isPrimaryKeyConflict(recordError, "records")) {
      const { data: updatedRows, error: updateError } = await supabase
        .from("records")
        .update(payload)
        .eq("id", draftId)
        .select("id");
      const recovered = (updatedRows as Array<{ id: string }> | null)?.[0];
      if (updateError || !recovered) {
        console.error(`Record作成エラー (${record.memberName}):`, updateError ?? recordError);
        return null;
      }
      return { id: recovered.id, splitError: !(await replaceSplitTimes(recovered.id, record)) };
    }

    if (recordError || !newRecord) {
      console.error(`Record作成エラー (${record.memberName}):`, recordError);
      return null;
    }
    return { id: newRecord.id, splitError: !(await insertSplitTimes(newRecord.id, record)) };
  };

  const markSaved = (index: number, formRowId: string, recordId: string) => {
    insertedRecordIds[index] = recordId;
    savedRecordIdByRowId.set(formRowId, recordId);
  };

  // 既存行の更新
  for (const { row: record, formRowId } of toUpdate) {
    const { data: updatedRows, error: updateError } = await supabase
      .from("records")
      .update(buildRecordPayload(record))
      .eq("id", record.id)
      .select("id");

    if (updateError) {
      console.error(`Record更新エラー (${record.memberName}):`, updateError);
      hasError = true;
      continue;
    }

    // PostgREST は UPDATE の対象行が0件でもエラーを返さない。別セッションが保存の直前に
    // 同じ行を削除していた場合に入力が無言で消えないよう、INSERT に切り替える
    // (「データが消えるより重複が残る方を選ぶ」。TeamRelayRecordsAPI.replace() と同じ判断)。
    // 作った行は createdRecordIds に入れるので、保存し直しても再 INSERT しない。
    if (updatedRows === null) {
      // error が無いのに data が null になるのは通常の挙動 (0行なら []) から外れた異常系
      console.error(
        `Record更新: updatedRows が null (0行なら本来 [] のはず, 異常系) (${record.memberName})`,
      );
    }
    if (!updatedRows || updatedRows.length === 0) {
      const recreated = await insertRecordWithSplits(record, formRowId);
      if (!recreated) {
        hasError = true;
        continue;
      }
      createdRecordIds.set(formRowId, recreated.id);
      markSaved(record.index, formRowId, recreated.id);
      if (recreated.splitError) hasError = true;
      continue;
    }

    markSaved(record.index, formRowId, record.id);
    // 取り直しで割り当てた記録は、フォームにスプリットが無ければ既存のスプリットを残す
    // (フォームは読み込んでいないので、空で置き換えると他の人が入れたスプリットを消してしまう)
    if (reassignedFormRowIds.has(formRowId) && persistableSplitTimes(record).length === 0) {
      continue;
    }
    if (!(await replaceSplitTimes(record.id, record))) hasError = true;
  }

  // 新規行の作成
  for (const { row: record, formRowId } of toInsert) {
    const inserted = await insertRecordWithSplits(record, formRowId);
    if (!inserted) {
      hasError = true;
      continue;
    }
    createdRecordIds.set(formRowId, inserted.id);
    markSaved(record.index, formRowId, inserted.id);
    if (inserted.splitError) hasError = true;
  }

  // リレーのチーム記録 (relay_records / relay_record_legs) を書く。
  // `records` への書き込みが1件でも失敗していたら書かない: relay_records.total_time は
  // ランキングの並び順そのものになる値で、一部のレグしか書けていない状態で書くと
  // 「実在しない記録に基づく順位」がエラーなしで出来上がる。書かなければ既存の行が
  // そのまま残る (過去に実際に泳がれた値なので嘘ではない)。
  // ここで失敗しても、records は createdRecordIds で UPDATE に回るので、保存し直したときに
  // レグが重複して「同じ泳者のチームが2組」にはならない。
  if (needsRelayWork && !hasError) {
    const { failed: relayWriteFailed } = await relayRecordsApi.replace(
      {
        teamId,
        competitionId,
        poolType,
        // DB 列条件 (relay_kind + leg_distance) ではなく、この画面が読み込んだこの種目の
        // 既存レグから解決した relay_records.id だけを渡す (他の種目のリレー記録や、
        // 画面が読み込んでいない行を巻き込まない)。
        relayRecordIds: Array.from(relayRecordIds),
      },
      savableRelayPlans,
      insertedRecordIds,
    );
    if (relayWriteFailed) hasError = true;
  } else if (needsRelayWork && hasError) {
    console.error("records の書き込みに失敗したため relay_records の差し替えを中止しました");
  }

  return { hasError, savedRecordIdByRowId };
}
