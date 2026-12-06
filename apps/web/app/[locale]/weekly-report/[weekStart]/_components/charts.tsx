// 週次レポートのグラフ (サーバーで描く SVG)。
// 線は内側の SVG (preserveAspectRatio="none") で横幅に合わせて伸ばし、点と文字は外側の SVG に % 座標で置く。
// viewBox ごと縮めると、スマホ幅で軸の文字が 7px 前後まで縮むため。
// ホバーの値は <title> (ブラウザ標準のツールチップ) で出す。

export const SERIES_COLORS = ["#2563eb", "#ea580c"] as const;
const GRID = "#e5e7eb";

/** 0 から max までを ticks 等分する、1・2・5 × 10^n 刻みの目盛り */
export function niceAxis(
  max: number,
  ticks = 4,
): { top: number; step: number } {
  if (max <= 0) return { top: ticks, step: 1 };
  const raw = max / ticks;
  const magnitude = 10 ** Math.floor(Math.log10(raw));
  const step = Math.max(
    1,
    [1, 2, 5, 10].map((m) => m * magnitude).find((s) => s >= raw) ??
      10 * magnitude,
  );
  return { top: Math.ceil(max / step) * step, step };
}

/** null で途切れる折れ線を、内側の SVG (viewBox 1000 × 100) の path にする */
function linePath(series: (number | null)[], top: number): string {
  const n = series.length;
  let d = "";
  let drawing = false;
  series.forEach((value, i) => {
    if (value === null) {
      drawing = false;
      return;
    }
    const x = n === 1 ? 500 : (i * 1000) / (n - 1);
    const y = 100 * (1 - value / top);
    d += `${drawing ? "L" : "M"}${x},${y} `;
    drawing = true;
  });
  return d.trim();
}

export function Sparkline({
  series,
  label,
}: {
  series: (number | null)[];
  label: string;
}) {
  const values = series.filter((v): v is number => v !== null);
  if (values.length < 2) return null;
  const top = Math.max(...values) || 1;
  return (
    <svg
      className="mt-2 block h-8 w-full"
      viewBox="0 0 1000 100"
      preserveAspectRatio="none"
      role="img"
      aria-label={`${label}の推移`}
    >
      <path
        d={linePath(series, top * 1.1)}
        fill="none"
        stroke={SERIES_COLORS[0]}
        strokeWidth={2}
        strokeLinejoin="round"
        strokeLinecap="round"
        vectorEffect="non-scaling-stroke"
      />
    </svg>
  );
}

// 横方向は % (SVG の幅に合わせる)。点の半径ぶんだけ端を空ける
const PLOT_LEFT = 2; // %
const PLOT_RIGHT = 98; // %
const PLOT_TOP = 22; // px (最後の値のラベルを点の上に置く分)
const PLOT_HEIGHT = 170; // px
const CHART_HEIGHT = PLOT_TOP + PLOT_HEIGHT + 26;

// 縦軸の数字は SVG の外の HTML の列に、桁数ぶんの幅で置く。
// SVG の中に % で置くと、スマホ幅で 4 桁以上の数字が SVG の左端で切れるため。
export function TrendChart({
  weeks,
  lines,
}: {
  weeks: { weekStart: string; label: string }[];
  lines: { label: string; series: (number | null)[] }[];
}) {
  const all = lines.flatMap((line) =>
    line.series.filter((v): v is number => v !== null),
  );
  const { top, step } = niceAxis(all.length > 0 ? Math.max(...all) : 0);
  const n = weeks.length;
  const xPct = (i: number) =>
    PLOT_LEFT + (n === 1 ? 0.5 : i / (n - 1)) * (PLOT_RIGHT - PLOT_LEFT);
  const yPx = (v: number) => PLOT_TOP + PLOT_HEIGHT * (1 - v / top);
  const ticks = Array.from(
    { length: Math.round(top / step) + 1 },
    (_, i) => i * step,
  );

  return (
    <div className="flex text-[11px]">
      <div
        className="relative shrink-0 text-gray-500 tabular-nums"
        style={{ width: `${String(top).length + 1}ch`, height: CHART_HEIGHT }}
        aria-hidden="true"
      >
        {ticks.map((t) => (
          <span
            key={t}
            className="absolute right-1 leading-none"
            style={{ top: yPx(t) - 5 }}
          >
            {t}
          </span>
        ))}
      </div>
      <svg
        className="block min-w-0 flex-1"
        height={CHART_HEIGHT}
        role="img"
        aria-label="新規登録とアクティブユーザーの週ごとの推移"
      >
        {ticks.map((t) => (
          <line
            key={t}
            x1="0%"
            x2="100%"
            y1={yPx(t)}
            y2={yPx(t)}
            stroke={GRID}
          />
        ))}
        {weeks.map((week, i) =>
          i % 2 === 1 || i === n - 1 ? (
            <text
              key={week.weekStart}
              x={`${xPct(i)}%`}
              y={CHART_HEIGHT - 6}
              // 右端の週は SVG の右端で切れないよう、右揃えにする
              textAnchor={i === n - 1 ? "end" : "middle"}
              className="fill-gray-500 text-[11px]"
            >
              {week.label}
            </text>
          ) : null,
        )}
        <svg
          x={`${PLOT_LEFT}%`}
          y={PLOT_TOP}
          width={`${PLOT_RIGHT - PLOT_LEFT}%`}
          height={PLOT_HEIGHT}
          viewBox="0 0 1000 100"
          preserveAspectRatio="none"
          overflow="visible"
        >
          {lines.map((line, li) => (
            <path
              key={line.label}
              d={linePath(line.series, top)}
              fill="none"
              stroke={SERIES_COLORS[li]}
              strokeWidth={2}
              strokeLinejoin="round"
              strokeLinecap="round"
              vectorEffect="non-scaling-stroke"
            />
          ))}
        </svg>
        {lines.map((line, li) =>
          line.series.map((value, i) => {
            if (value === null) return null;
            const isLast = line.series.slice(i + 1).every((v) => v === null);
            return (
              <g key={`${line.label}-${weeks[i]?.weekStart}`}>
                <circle
                  cx={`${xPct(i)}%`}
                  cy={yPx(value)}
                  r={isLast ? 4 : 2.5}
                  fill={SERIES_COLORS[li]}
                  stroke="#fff"
                  strokeWidth={isLast ? 2 : 1}
                >
                  <title>{`${weeks[i]?.label} の週 ${line.label}: ${value}`}</title>
                </circle>
                {isLast ? (
                  // 最後の値は点の左上に右揃えで置く (点の右に置くと、右端の週で SVG の外に出て切れる)
                  <text
                    x={`${xPct(i)}%`}
                    y={yPx(value) - 8}
                    textAnchor="end"
                    // 線と重なっても読めるよう、白い縁取りを文字の下に描く
                    stroke="#fff"
                    strokeWidth={3}
                    paintOrder="stroke"
                    className="fill-gray-900 text-[12px] font-semibold"
                  >
                    {value}
                  </text>
                ) : null}
              </g>
            );
          }),
        )}
      </svg>
    </div>
  );
}
