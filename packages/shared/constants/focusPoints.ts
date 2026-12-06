/**
 * 取り組み中 (active) のフォーカスポイントを同時に持てる数。
 * DB のトリガー (enforce_focus_point_active_limit) と同じ値にしておくこと
 */
export const FOCUS_POINT_MAX_ACTIVE = 3;

/**
 * タイトルの最大文字数。ひと目で読める短さにするため 30 字までにする (2026-12-03 ユーザー指定)。
 * DB の CHECK 制約は 100 字のまま (この上限より前に作った、30 字を超えるものも壊さないため)。
 * 30 字を超えたものを編集するときは、保存前に縮めてもらう
 */
export const FOCUS_POINT_TITLE_MAX_LENGTH = 30;
