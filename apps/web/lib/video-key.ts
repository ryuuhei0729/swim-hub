/**
 * R2 の動画・サムネイルのキーが「その行の id に縛られた規約の形」かを判定する。
 *   動画       videos/<uuid>/<prefix>/<行id>.mp4
 *   サムネイル thumbnails/<uuid>/<prefix>/<行id>.jpg
 * <prefix> は records なら "records"、practice_logs なら "practice-logs"。<uuid> は任意
 * (持ち主でも、代理で上げた管理者でもよい)。
 * DB の CHECK 制約 (20261211000000_video_path_row_binding.sql) と同じ規則。`..` `//` `\`
 * を含むキーや空文字は、この形に合わないので対象外になる。
 */
export type VideoKeyPrefix = "records" | "practice-logs";

const UUID = "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}";

function isRowBoundKey(
  key: string,
  dir: "videos" | "thumbnails",
  ext: "mp4" | "jpg",
  prefix: VideoKeyPrefix,
  rowId: string,
): boolean {
  // 行 id は UUID 形式のものだけ。正規表現に埋め込まず、取り出した値と比べる
  const m = new RegExp(`^${dir}/${UUID}/${prefix}/(${UUID})\\.${ext}$`).exec(key);
  return m !== null && m[1] === rowId.toLowerCase();
}

/**
 * 行の video_path / video_thumbnail_path のうち、R2 から消してよいキーと、規約外で消さないキーに分ける。
 * null・空文字はどちらにも入らない (動画なし)。
 */
export function partitionVideoKeysForDelete(
  row: { video_path: string | null; video_thumbnail_path: string | null },
  prefix: VideoKeyPrefix,
  rowId: string,
): { deletable: string[]; rejected: string[] } {
  const deletable: string[] = [];
  const rejected: string[] = [];
  const candidates: [string | null, "videos" | "thumbnails", "mp4" | "jpg"][] = [
    [row.video_path, "videos", "mp4"],
    [row.video_thumbnail_path, "thumbnails", "jpg"],
  ];
  for (const [key, dir, ext] of candidates) {
    if (!key) continue;
    (isRowBoundKey(key, dir, ext, prefix, rowId) ? deletable : rejected).push(key);
  }
  return { deletable, rejected };
}
