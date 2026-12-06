// CompetitionTabForm の下書き (CompetitionFormDraft.form) の形と、読み込み時の検査。
// AsyncStorage から読んだ値は信用せず、形が合わなければ null を返して復元しない。

export interface DraftEntryRow {
  draftId: string;
  existingEntryId?: string;
  styleId: string;
  entryTime: number;
  entryTimeDisplayValue: string;
  note: string;
  isRelaying: boolean;
}

export interface DraftSplitTime {
  distance: number | string;
  splitTime: number;
  splitTimeDisplayValue: string;
}

export interface DraftRecordRow {
  draftId: string;
  existingRecordId?: string;
  styleId: string;
  time: number;
  timeDisplayValue: string;
  isRelaying: boolean;
  splitTimes: DraftSplitTime[];
  note: string;
  reactionTime: string;
  videoPath: string | null;
  videoThumbnailPath: string | null;
}

/** 端末のローカル画像・動画 (新しく選んだ画像・保留中の動画) は含めない */
export type CompetitionFormDraftForm = {
  competitionId: string | null;
  /** 計測に出たフォームの route.key。戻ったとき、そのフォームがスタックに残っていればそこへ戻す */
  sourceRouteKey: string | null;
  teamId: string | null;
  date: string;
  endDate: string;
  title: string;
  place: string;
  poolType: number;
  competitionNote: string;
  entries: DraftEntryRow[];
  records: DraftRecordRow[];
  activeEntryIndex: number;
  activeRecordIndex: number;
  /** 計測結果を反映する記録行 (draftId) */
  targetRecordDraftId: string | null;
  /** 反映済みの受け渡し (記録行 draftId → handoffId)。保存で consume する */
  timerLinks?: Record<string, string>;
};

type Obj = Record<string, unknown>;

const isObj = (v: unknown): v is Obj => typeof v === "object" && v !== null && !Array.isArray(v);
const isStr = (v: unknown): v is string => typeof v === "string";
const isNum = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);
const strOrNull = (v: unknown): string | null => (isStr(v) ? v : null);

function parseEntry(v: unknown): DraftEntryRow | null {
  if (!isObj(v)) return null;
  const { draftId, existingEntryId, styleId, entryTime, entryTimeDisplayValue, note, isRelaying } = v;
  if (!isStr(draftId) || !isStr(styleId) || !isNum(entryTime) || !isStr(entryTimeDisplayValue)) return null;
  if (!isStr(note) || typeof isRelaying !== "boolean") return null;
  return {
    draftId,
    ...(isStr(existingEntryId) ? { existingEntryId } : {}),
    styleId,
    entryTime,
    entryTimeDisplayValue,
    note,
    isRelaying,
  };
}

function parseSplit(v: unknown): DraftSplitTime | null {
  if (!isObj(v)) return null;
  const { distance, splitTime, splitTimeDisplayValue } = v;
  if (!(isNum(distance) || isStr(distance)) || !isNum(splitTime) || !isStr(splitTimeDisplayValue)) return null;
  return { distance, splitTime, splitTimeDisplayValue };
}

function parseRecord(v: unknown): DraftRecordRow | null {
  if (!isObj(v)) return null;
  const { draftId, existingRecordId, styleId, time, timeDisplayValue, isRelaying, splitTimes } = v;
  const { note, reactionTime, videoPath, videoThumbnailPath } = v;
  if (!isStr(draftId) || !isStr(styleId) || !isNum(time) || !isStr(timeDisplayValue)) return null;
  if (typeof isRelaying !== "boolean" || !Array.isArray(splitTimes)) return null;
  if (!isStr(note) || !isStr(reactionTime)) return null;
  const splits = splitTimes.map(parseSplit);
  if (splits.some((s) => s === null)) return null;
  return {
    draftId,
    ...(isStr(existingRecordId) ? { existingRecordId } : {}),
    styleId,
    time,
    timeDisplayValue,
    isRelaying,
    splitTimes: splits as DraftSplitTime[],
    note,
    reactionTime,
    videoPath: strOrNull(videoPath),
    videoThumbnailPath: strOrNull(videoThumbnailPath),
  };
}

function parseRows<T>(v: unknown, parse: (row: unknown) => T | null): T[] | null {
  if (!Array.isArray(v)) return null;
  const rows = v.map(parse);
  return rows.some((r) => r === null) ? null : (rows as T[]);
}

function parseTimerLinks(v: unknown): Record<string, string> {
  if (!isObj(v)) return {};
  const links: Record<string, string> = {};
  for (const [draftId, handoffId] of Object.entries(v)) {
    if (isStr(handoffId)) links[draftId] = handoffId;
  }
  return links;
}

export function parseCompetitionFormDraftForm(form: Obj): CompetitionFormDraftForm | null {
  const entries = parseRows(form.entries, parseEntry);
  const records = parseRows(form.records, parseRecord);
  if (!entries || !records || entries.length === 0 || records.length === 0) return null;
  const { date, endDate, title, place, poolType, competitionNote } = form;
  const { activeEntryIndex, activeRecordIndex } = form;
  if (!isStr(date) || !isStr(endDate) || !isStr(title) || !isStr(place) || !isStr(competitionNote)) return null;
  if (!isNum(poolType) || !isNum(activeEntryIndex) || !isNum(activeRecordIndex)) return null;
  return {
    competitionId: strOrNull(form.competitionId),
    sourceRouteKey: strOrNull(form.sourceRouteKey),
    teamId: strOrNull(form.teamId),
    date,
    endDate,
    title,
    place,
    poolType,
    competitionNote,
    entries,
    records,
    activeEntryIndex: Math.min(Math.max(0, activeEntryIndex), entries.length - 1),
    activeRecordIndex: Math.min(Math.max(0, activeRecordIndex), records.length - 1),
    targetRecordDraftId: strOrNull(form.targetRecordDraftId),
    timerLinks: parseTimerLinks(form.timerLinks),
  };
}
