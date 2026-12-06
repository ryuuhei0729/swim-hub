import AsyncStorage from "@react-native-async-storage/async-storage";

/** #53: SwimHub Timer で計測している間の CompetitionTabForm の下書きの保存先 (1 件だけ持つ) */
export const COMPETITION_FORM_DRAFT_KEY = "competitionTabFormDraft:v1";

/** 下書きの寿命 */
const DRAFT_TTL_MS = 24 * 60 * 60 * 1000;

export interface CompetitionFormDraft {
  /** 計測要求の ID (= 戻りのリンクの handoff ID) */
  requestId: string;
  userId: string;
  /** ISO 8601 */
  savedAt: string;
  /** フォームの中身。形は CompetitionTabFormScreen が決める */
  form: Record<string, unknown>;
}

export function isCompetitionFormDraftUsable(
  draft: CompetitionFormDraft,
  options: { userId: string; now?: Date },
): boolean {
  if (draft.userId !== options.userId) return false;
  const savedAt = Date.parse(draft.savedAt);
  if (Number.isNaN(savedAt)) return false;
  return (options.now ?? new Date()).getTime() - savedAt <= DRAFT_TTL_MS;
}

export async function saveCompetitionFormDraft(draft: CompetitionFormDraft): Promise<void> {
  await AsyncStorage.setItem(COMPETITION_FORM_DRAFT_KEY, JSON.stringify(draft));
}

export async function clearCompetitionFormDraft(): Promise<void> {
  await AsyncStorage.removeItem(COMPETITION_FORM_DRAFT_KEY);
}

function parseDraft(raw: string): CompetitionFormDraft | null {
  try {
    const value: unknown = JSON.parse(raw);
    if (typeof value !== "object" || value === null) return null;
    const { requestId, userId, savedAt, form } = value as Record<string, unknown>;
    if (typeof requestId !== "string" || typeof userId !== "string" || typeof savedAt !== "string") {
      return null;
    }
    if (typeof form !== "object" || form === null || Array.isArray(form)) return null;
    return { requestId, userId, savedAt, form: form as Record<string, unknown> };
  } catch {
    return null;
  }
}

/**
 * 有効な下書きを返す。期限切れ・別ユーザー・壊れたものは捨てて null。
 * requestId を指定したときは、その requestId の下書きだけを返す (違うときは捨てない)。
 * 読んだだけでは消さない (保存成功・フォームの破棄で clearCompetitionFormDraft を呼ぶ)。
 */
export async function loadCompetitionFormDraft(options: {
  userId: string;
  requestId?: string;
  now?: Date;
}): Promise<CompetitionFormDraft | null> {
  const raw = await AsyncStorage.getItem(COMPETITION_FORM_DRAFT_KEY);
  if (raw === null) return null;
  const draft = parseDraft(raw);
  if (!draft || !isCompetitionFormDraftUsable(draft, options)) {
    await clearCompetitionFormDraft();
    return null;
  }
  if (options.requestId !== undefined && draft.requestId !== options.requestId) return null;
  return draft;
}
