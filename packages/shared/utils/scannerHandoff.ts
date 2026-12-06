// =============================================================================
// SwimHub Scanner からの受け渡しデータ (scanner_handoffs) を受け取る側の検証 - Swim Hub共通パッケージ
// web (scanner-import) と mobile (ScannerHandoffScreen) で共有する。
//
// 境界の正本は scanner の validateScanResult と scan-timesheet。
// DB の CHECK (scanner_handoff_payload_is_valid)・scanner の buildScannerHandoffPayload と同じ値を持つ。
// 値を変えるときは 3 か所を同時に直す (docs/specs/scanner-handoff.md §1.2)。
// =============================================================================

import { findBestMemberMatch } from "./timesheetScan";
import type { SwimStyle } from "../types";
import { toStyleCode } from "./swimStyles";

/** 受け渡しデータの境界値 (DB の CHECK と同じ) */
export const SCANNER_HANDOFF_LIMITS = {
  DISTANCE_MAX: 4000,
  REP_COUNT_MAX: 50,
  SET_COUNT_MAX: 20,
  CIRCLE_MAX: 3600,
  DESCRIPTION_MAX_LENGTH: 500,
  SWIMMERS_MAX: 200,
  SWIMMER_NO_MAX: 1000,
  NAME_MAX_LENGTH: 100,
  TIME_EXCLUSIVE_MAX: 36000,
} as const;

/** 検証を通った受け渡しデータ。TimesheetScanResult にそのまま渡せる (style は canonical に正規化済み) */
export interface ScannerHandoffPayload {
  menu: {
    distance: number;
    repCount: number;
    setCount: number;
    circle: number | null;
    description: string;
  };
  swimmers: Array<{
    no: number;
    name: string;
    style: SwimStyle;
    times: (number | null)[];
  }>;
}

/** get_scanner_handoff_status の返り値 */
export type ScannerHandoffStatus = "ok" | "not_found" | "other_account" | "expired" | "consumed";

/** consume_scanner_handoff の返り値 */
export type ScannerHandoffConsumeResult =
  | "ok"
  | "already"
  | "not_found"
  | "other_account"
  | "expired"
  | "consumed"
  | "forbidden";

const STATUSES: readonly string[] = ["ok", "not_found", "other_account", "expired", "consumed"];

/** RPC の返り値が状態として正しければそれを、そうでなければ null を返す */
export function toScannerHandoffStatus(value: unknown): ScannerHandoffStatus | null {
  return typeof value === "string" && STATUSES.includes(value) ? (value as ScannerHandoffStatus) : null;
}

/** ok 以外の状態の文言キー (名前空間 scannerHandoff 配下) */
export const SCANNER_HANDOFF_STATUS_MESSAGE_KEYS = {
  not_found: "status.notFound",
  other_account: "status.otherAccount",
  expired: "status.expired",
  consumed: "status.consumed",
} as const satisfies Record<Exclude<ScannerHandoffStatus, "ok">, string>;

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** URL・クエリで受けた受け渡し ID が UUID の形か (DB に問い合わせる前の入口の検査) */
export function isScannerHandoffId(value: unknown): value is string {
  return typeof value === "string" && UUID_PATTERN.test(value);
}

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);

const isIntInRange = (v: unknown, min: number, max: number): v is number =>
  typeof v === "number" && Number.isInteger(v) && v >= min && v <= max;

/** コードポイント数 (DB の char_length と同じ数え方) */
const codePointLength = (s: string): number => Array.from(s).length;

/**
 * scanner_handoffs の行 (または { menu, swimmers }) を検証して返す。
 * 範囲外・toStyleCode が通らない・times が rep×set を超える・no が重複する、のどれかなら null (開かない)。
 * 入力は書き換えない。
 */
export function parseScannerHandoffPayload(row: unknown): ScannerHandoffPayload | null {
  if (!isRecord(row)) return null;
  const { menu, swimmers } = row;
  if (!isRecord(menu) || !Array.isArray(swimmers)) return null;
  const L = SCANNER_HANDOFF_LIMITS;

  if (!isIntInRange(menu.distance, 1, L.DISTANCE_MAX)) return null;
  if (!isIntInRange(menu.repCount, 1, L.REP_COUNT_MAX)) return null;
  if (!isIntInRange(menu.setCount, 1, L.SET_COUNT_MAX)) return null;
  const { distance, repCount, setCount } = menu;

  let circle: number | null = null;
  if (menu.circle !== null && menu.circle !== undefined) {
    if (typeof menu.circle !== "number" || !Number.isFinite(menu.circle)) return null;
    if (!(menu.circle > 0 && menu.circle <= L.CIRCLE_MAX)) return null;
    circle = menu.circle;
  }

  let description = "";
  if (menu.description !== null && menu.description !== undefined) {
    if (typeof menu.description !== "string") return null;
    if (codePointLength(menu.description) > L.DESCRIPTION_MAX_LENGTH) return null;
    description = menu.description;
  }

  if (swimmers.length > L.SWIMMERS_MAX) return null;
  const maxTimes = repCount * setCount;
  const seenNos = new Set<number>();
  const parsedSwimmers: ScannerHandoffPayload["swimmers"] = [];

  for (const s of swimmers) {
    if (!isRecord(s)) return null;
    if (!isIntInRange(s.no, 1, L.SWIMMER_NO_MAX) || seenNos.has(s.no)) return null;
    seenNos.add(s.no);
    if (typeof s.name !== "string" || codePointLength(s.name) > L.NAME_MAX_LENGTH) return null;
    if (typeof s.style !== "string") return null;
    const style = toStyleCode(s.style);
    if (style === null) return null;
    if (!Array.isArray(s.times) || s.times.length > maxTimes) return null;
    const times: (number | null)[] = [];
    for (const t of s.times) {
      if (t === null) {
        times.push(null);
      } else if (typeof t === "number" && Number.isFinite(t) && t > 0 && t < L.TIME_EXCLUSIVE_MAX) {
        times.push(t);
      } else {
        return null;
      }
    }
    parsedSwimmers.push({ no: s.no, name: s.name, style, times });
  }

  return { menu: { distance, repCount, setCount, circle, description }, swimmers: parsedSwimmers };
}

/**
 * 自分の名前に近い選手の行 (no) を返す。近い行が無い・名前が空なら null。
 * 照合は findBestMemberMatch (チームの自動割り当てと同じ規則)。
 */
export function pickOwnSwimmer(payload: ScannerHandoffPayload, myName: string): number | null {
  if (!myName || myName.trim() === "") return null;
  const candidates = payload.swimmers.map((s) => ({ user_id: String(s.no), users: { name: s.name } }));
  const matched = findBestMemberMatch(myName, candidates, new Set());
  return matched === null ? null : Number(matched);
}

/**
 * 保存済みの端末マーカーのキー (チームの取り込み。値は保存した練習の ID)。
 * 保存成功 → consume 失敗のときに残し、同じリンクを開き直したら consume だけ行う。
 * web は localStorage、mobile は AsyncStorage で同じキーを使う。
 */
export const scannerHandoffSavedKey = (userId: string, handoffId: string): string =>
  `scannerHandoffSaved:${userId}:${handoffId}`;

const JST_DATE_FORMAT = new Intl.DateTimeFormat("en-US", {
  timeZone: "Asia/Tokyo",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});

/** created_at (ISO 8601) の JST の日付 (yyyy-MM-dd)。端末のタイムゾーンに左右されない */
export function scannerHandoffDefaultDate(createdAt: string): string {
  const ms = Date.parse(createdAt);
  if (Number.isNaN(ms)) return "";
  const parts = Object.fromEntries(JST_DATE_FORMAT.formatToParts(new Date(ms)).map((p) => [p.type, p.value]));
  return `${parts.year}-${parts.month}-${parts.day}`;
}
