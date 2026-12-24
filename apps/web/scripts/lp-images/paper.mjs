/**
 * LP の、文字が焼き込まれた画像 (ホワイトボード・クリップボード・記録表) の、日本語以外の版を作る。
 *
 *   node scripts/lp-images/paper.mjs            (apps/web で。Google Fonts を読むので、ネットワークが要る)
 *
 * 日本語の画像 (public/lp/img/*.webp) の文字の所だけを周りの色でなだらかに埋め、その言語の文字を書き直す。
 * 罫線・タイムの数字・写真には触らないので、js/ が重ねる線の座標はどの言語でも同じ。書き換える文字は text.mjs。
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

import { chromium } from "@playwright/test";

import { FONTS, TEXT } from "./text.mjs";

const WEB = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const IMG = path.join(WEB, "public/lp/img");

/** 言語ファイルは型だけを import しているので、消せばそのまま読める */
async function demoOf(locale) {
  const file = path.join(WEB, "app/[locale]/_components/lp/copy", `${locale}.ts`);
  const code = readFileSync(file, "utf8")
    .replace(/^import type .*$/m, "")
    .replace(/: LpCopy =/, " =");
  return (await import(`data:text/javascript,${encodeURIComponent(code)}`))[locale].demo;
}

const PEN = "#3c4a68",
  MARKER = "#0d131c",
  PRINT = "#4a443e",
  PENCIL = "#2e3440";
/** [消す範囲 x0 y0 x1 y1, 文字, 書体, 大きさ, 左端か中央の x, 下の線 y, 色, 揃え, 太さ, 入る幅] */
function jobs(locale, demo) {
  const { hand, print, scale = 1 } = FONTS[locale],
    t = TEXT[locale];
  const text = (erase, value, font, size, x, y, color, align = "left", weight = 400, max = 9999) => ({
    erase,
    value,
    font,
    size: font === hand ? size * scale : size,
    x,
    y,
    color,
    align,
    weight,
    max,
    stroke: { [MARKER]: 3.6, [PENCIL]: 0.8 }[color],
  });
  const rows = [
    [408, 512, 480],
    [560, 646, 632],
    [712, 792, 782],
    [876, 960, 946],
    [1106, 1190, 1174],
  ];
  return {
    board: [
      text([204, 204, 768, 318], t.board.title, hand, 86, 218, 296, MARKER, "left", 400, 330),
      {
        ...text(null, t.board.date, hand, 62, 0, 294, MARKER, "left", 400, 270),
        after: 34,
      },
      ...(t.board.rows ?? []).map((label, i) =>
        text([208, rows[i][0], 396, rows[i][1]], label, hand, 66, 220, rows[i][2], MARKER, "left", 400, 176),
      ),
    ],
    clip: [
      text([176, 284, 640, 344], t.clip.title, print, 40, 185, 329, PRINT, "left", 700, 560),
      text([176, 370, 720, 438], t.clip.menu, hand, 50, 186, 424, PEN),
      text([190, 470, 392, 526], t.clip.name, print, 29, 292, 505, PRINT, "center"),
      ...t.clip.reps.map((label, i) =>
        text(
          [[404, 536, 667][i], 470, [526, 657, 788][i], 526],
          label,
          print,
          29,
          [464, 596, 727][i],
          505,
          PRINT,
          "center",
        ),
      ),
      ...demo.swimmers.map((name, i) =>
        text([190, 537 + i * 99, 398, 626 + i * 98], name, hand, 46, 292, 597 + i * 99, PEN, "center", 400, 192),
      ),
    ],
    sheet: [
      text([142, 134, 325, 180], t.sheet.title, print, 30, 146, 167, PRINT, "left", 700, 178),
      text([526, 148, 554, 174], t.sheet.reps, print, 19, 528, 168, PRINT, "left", 400, 30),
      text([640, 148, 706, 174], t.sheet.sets, print, 19, 645, 168, PRINT, "left", 400, 58),
      text([818, 148, 902, 174], t.sheet.interval, print, 19, 822, 168, PRINT, "left", 400, 90),
      text([1880, 148, 1925, 174], t.sheet.date, print, 19, 1922, 168, PRINT, "right", 400, 52),
      ...(t.sheet.day ? [text([1945, 137, 2085, 173], t.sheet.day, hand, 40, 2008, 170, PENCIL, "center")] : []),
      ...[222, 737].flatMap((y) => [
        text([152, y - 21, 308, y + 5], t.sheet.name, print, 18, 230, y, PRINT, "center", 500),
        text([322, y - 21, 392, y + 5], t.sheet.stroke, print, 18, 356, y, PRINT, "center", 500, 68),
      ]),
      ...demo.team.map((name, i) =>
        text(
          [152, 235 + i * 60.5, 308, 274 + i * 60.5],
          name,
          hand,
          38,
          230,
          269 + i * 60.5,
          PENCIL,
          "center",
          400,
          146,
        ),
      ),
    ],
  };
}

const browser = await chromium.launch();
const page = await browser.newPage();
for (const locale of Object.keys(TEXT)) {
  const demo = await demoOf(locale),
    { hand, print } = FONTS[locale];
  const families = [hand, print].map((f) => `family=${f.replaceAll(" ", "+")}:wght@400;700`);
  // 1つの太さしか無い書体もあるので、別々に読む
  const css = await Promise.all(
    families.map(async (f) => {
      const get = (query) =>
        fetch(`https://fonts.googleapis.com/css2?${query}`, {
          headers: { "User-Agent": "Mozilla/5.0 Chrome/130.0.0.0" },
        });
      let res = await get(f);
      if (!res.ok) res = await get(f.split(":")[0]);
      if (!res.ok) throw new Error(`${f}: ${res.status}`);
      return res.text();
    }),
  );
  await page.setContent(`<style>${css.join("\n")}</style>`);
  mkdirSync(path.join(IMG, locale), { recursive: true });
  for (const [name, list] of Object.entries(jobs(locale, demo))) {
    const source = `data:image/webp;base64,${readFileSync(path.join(IMG, `${name}.webp`)).toString("base64")}`;
    const out = await page.evaluate(draw, { source, list });
    writeFileSync(path.join(IMG, locale, `${name}.webp`), Buffer.from(out.split(",")[1], "base64"));
    console.log(pathToFileURL(path.join(IMG, locale, `${name}.webp`)).pathname);
  }
}
await browser.close();

/** ブラウザの中で動く */
async function draw({ source, list }) {
  const img = new Image();
  img.src = source;
  await img.decode();
  const canvas = Object.assign(document.createElement("canvas"), {
    width: img.naturalWidth,
    height: img.naturalHeight,
  });
  const c = canvas.getContext("2d", { willReadFrequently: true });
  c.drawImage(img, 0, 0);

  /** 範囲の4辺の色から、中をなだらかに埋める。辺は少し外側まで平均し、紙のざらつきを足す */
  const erase = (box) => {
    const [x0, y0, x1, y1] = box.map(Math.round),
      w = x1 - x0,
      h = y1 - y0;
    const d = c.getImageData(x0, y0, w, h),
      p = d.data;
    // 辺に罫線や文字がかかっていても引きずられないよう、辺に沿った 25px の中央値を取る
    const edge = (n, at) =>
      Array.from({ length: n }, (_, i) =>
        [0, 1, 2].map((k) => {
          const v = [];
          for (let j = Math.max(0, i - 12); j <= Math.min(n - 1, i + 12); j++) v.push(p[at(j) * 4 + k]);
          return v.sort((a, b) => a - b)[Math.floor(v.length * 0.6)];
        }),
      );
    const top = edge(w, (i) => i),
      bottom = edge(w, (i) => (h - 1) * w + i),
      left = edge(h, (i) => i * w),
      right = edge(h, (i) => i * w + w - 1);
    for (let y = 0; y < h; y++)
      for (let x = 0; x < w; x++) {
        const u = x / (w - 1),
          v = y / (h - 1),
          grain = (Math.random() - 0.5) * 2.4;
        for (let k = 0; k < 3; k++) {
          const corner =
            ((1 - u) * (1 - v) * (top[0][k] + left[0][k])) / 2 +
            (u * (1 - v) * (top[w - 1][k] + right[0][k])) / 2 +
            ((1 - u) * v * (bottom[0][k] + left[h - 1][k])) / 2 +
            (u * v * (bottom[w - 1][k] + right[h - 1][k])) / 2;
          p[(y * w + x) * 4 + k] =
            (1 - v) * top[x][k] + v * bottom[x][k] + (1 - u) * left[y][k] + u * right[y][k] - corner + grain;
        }
      }
    c.putImageData(d, x0, y0);
  };
  for (const { erase: box } of list) if (box) erase(box);

  let end = 0;
  for (const { value, font, size, x, y, color, align, weight, max, after, stroke } of list) {
    let px = size;
    const use = () => {
      c.font = `${weight} ${px}px "${font}"`;
    };
    use();
    await document.fonts.load(c.font, value);
    use();
    while (c.measureText(value).width > max && px > 8) {
      px -= 0.5;
      use();
    }
    Object.assign(c, {
      fillStyle: color,
      textAlign: align,
      globalCompositeOperation: "multiply",
      globalAlpha: 0.92,
    });
    const at = after ? end + after : x;
    // 手書きの書体は細いので、線を足して元のマーカーと鉛筆の太さに合わせる
    if (stroke) {
      Object.assign(c, {
        strokeStyle: color,
        lineWidth: stroke,
        lineJoin: "round",
      });
      c.globalAlpha = 1;
      c.strokeText(value, at, y);
    }
    c.fillText(value, at, y);
    end = at + c.measureText(value).width;
  }
  return canvas.toDataURL("image/webp", 0.9);
}
