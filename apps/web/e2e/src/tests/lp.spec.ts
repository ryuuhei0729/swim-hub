import { expect, test, type Page } from "@playwright/test";
import { LP_COPY } from "../../../app/[locale]/_components/lp/copy";
import type { LpLocale } from "../../../app/[locale]/_components/lp/copy";

/**
 * LP (_components/lp)。動きは全言語で同じコードなので日本語で見て、
 * 文の長さで変わる配置 (重なり・はみ出し) は5言語で見る。
 *
 * WebGL の描画そのものは見ないので、使えない端末と同じ静止画の表示で走らせる。
 * GPU の無い CI では描画を CPU が肩代わりし、クリックが 5 秒の上限を超えることがある。
 */
// 5言語 × 画面の大きさで件数が多く、互いに独立なので並列に走らせる
test.describe.configure({ mode: "parallel" });

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    const original = HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.getContext = function (this: HTMLCanvasElement, type: string, ...rest: unknown[]) {
      return type === "webgl2" ? null : Reflect.apply(original, this, [type, ...rest]);
    } as typeof original;
  });
});

const LOCALES = Object.keys(LP_COPY) as LpLocale[];

for (const locale of LOCALES)
  for (const width of [320, 360, 390, 820, 1280]) {
    test(`${locale} ${width}px: 横スクロールが無く、「ログイン」と「無料ではじめる」が見える`, async ({ page }) => {
      await page.setViewportSize({ width, height: 844 });
      await page.goto(`/${locale}`);

      // ヘッダーとはじめの場面の両方で、2つのボタンが同じ高さに並び、ロゴとも重ならない
      for (const area of [".lp-root header", "#top"]) {
        const start = page.locator(area).getByRole("link", { name: LP_COPY[locale].start, exact: true });
        const login = page.locator(area).getByRole("link", { name: LP_COPY[locale].login, exact: true });
        await expect(start).toBeVisible();
        await expect(login).toBeVisible();
        const [a, b] = [(await start.boundingBox())!, (await login.boundingBox())!];
        expect(Math.abs(a.y - b.y)).toBeLessThan(1);
        expect(Math.abs(a.height - b.height)).toBeLessThan(1);
      }
      const logo = (await page.locator(".lp-root header .logo").boundingBox())!;
      const login = (await page.locator(".lp-root header .signin").boundingBox())!;
      expect(login.x).toBeGreaterThan(logo.x + logo.width);

      // 実際に横へ動かしてみて、動かないことを見る
      await page.evaluate(() => window.scrollTo(1000, 0));
      expect(await page.evaluate(() => window.scrollX)).toBe(0);
    });
  }

test("別の画面へ移って戻っても、画面の部品が重複しない", async ({ page }) => {
  const counts = () =>
    page.evaluate(() => ({
      screens: document.querySelectorAll(".lp-root .visual > *").length,
      threads: document.querySelectorAll(".lp-root .thread path").length,
    }));
  // 機能の画面 5 つと、線 8 本 (大会記録 3・練習記録 1・代理入力 3・Scanner 1)
  const expected = { screens: 5, threads: 8 };

  await page.goto("/ja");
  await expect.poll(counts).toEqual(expected);

  await page.getByRole("link", { name: "料金の詳細を見る" }).click();
  await page.waitForURL("**/ja/pricing");
  await expect(page.locator(".lp-root")).toHaveCount(0);

  await page.goBack();
  await expect.poll(counts).toEqual(expected);
});

test("ページ内リンクを押した後に別の画面へ移っても、「戻る」で LP に戻る", async ({ page }) => {
  await page.goto("/ja");
  const nav = page.locator(".lp-root header nav");
  await nav.getByRole("link", { name: "大会記録" }).click();
  await nav.getByRole("link", { name: "料金" }).click();
  await expect(page).toHaveURL(/#price$/);
  const before = await page.evaluate(() => window.scrollY);

  await page.getByRole("link", { name: "料金の詳細を見る" }).click();
  await page.waitForURL("**/ja/pricing");
  await page.goBack();
  await expect(page.locator(".lp-root .visual > *")).toHaveCount(5);
  await expect(page).toHaveURL(/#price$/);
  // 戻る前に見ていた所 (料金) のあたりに戻る
  await expect.poll(async () => Math.abs((await page.evaluate(() => window.scrollY)) - before)).toBeLessThan(200);

  // LP の中で戻る時は、画面を作り直さずに前の見出しへ動くだけ
  await page.evaluate(() => (document.querySelector<HTMLElement>(".lp-root")!.dataset.kept = "1"));
  await page.goBack();
  await expect(page).toHaveURL(/#race$/);
  await expect(page.locator('.lp-root[data-kept="1"]')).toHaveCount(1);
  await expect
    .poll(() => page.evaluate(() => Math.round(document.querySelector("#race")!.getBoundingClientRect().top)))
    .toBe(0);
});

test("読んでいる見出しに合わせて、機能の画面が切り替わる", async ({ page }) => {
  await page.goto("/ja");
  const shown = page.locator("#more .visual > .on");
  await expect(shown).toHaveClass(/\blist\b/);

  await page.locator('[data-show="calendar"] h3').scrollIntoViewIfNeeded();
  await page
    .locator('[data-show="calendar"]')
    .evaluate((el) => el.scrollIntoView({ block: "center", behavior: "instant" }));
  await expect(shown).toHaveClass(/\bcalendar\b/);
});

/** 場面の中の位置 (0..1) まで動かす */
const scrollInto = (page: Page, scene: string, at: number) =>
  page.evaluate(
    ([selector, p]) => {
      const el = document.querySelector<HTMLElement>(selector)!;
      window.scrollTo(0, el.offsetTop + (el.offsetHeight - window.innerHeight) * p);
    },
    [scene, at] as const,
  );

/** 題名と字幕の文字を隠しているもの (ヘッダーのボタン・端末・紙・カード) */
const covered = (page: Page, scene: string) =>
  page.locator(scene).evaluate((sec) => {
    const words = [".say h2", ".say > .on"].flatMap((selector) => {
      const range = document.createRange();
      range.selectNodeContents(sec.querySelector(selector)!);
      return [...range.getClientRects()];
    });
    const header = document.querySelector(".lp-root header .signin")!.getBoundingClientRect();
    const covers = [".hand", ".post", ".got li", ".table"]
      .flatMap((selector) => [...sec.querySelectorAll(selector)])
      .filter((el) => Number(getComputedStyle(el).opacity) > 0.05)
      .filter((el) => {
        const b = el.getBoundingClientRect();
        return words.some((w) => w.right > b.left && w.left < b.right && w.bottom > b.top && w.top < b.bottom);
      })
      .map((el) => el.className || el.tagName);
    return words.some((w) => w.top < header.bottom) ? ["header", ...covers] : covers;
  });

/** 長い見出しの中の位置 (0..1) まで動かす。見出しが留まる高さは、幅によって違う */
const scrollArticle = (page: Page, show: string, at: number) =>
  page.evaluate(
    ([name, q]) => {
      const article = document.querySelector<HTMLElement>(`[data-show="${name}"]`)!;
      const hold = article.querySelector<HTMLElement>(".hold")!;
      const start = window.scrollY + article.getBoundingClientRect().top - parseFloat(getComputedStyle(hold).top);
      window.scrollTo(0, start + (article.offsetHeight - hold.offsetHeight) * q);
    },
    [show, at] as const,
  );

for (const [width, height] of [
  [768, 954],
  [810, 1010],
] as const) {
  test(`${width}x${height}: 縦のタブレットでも、打つキーと「タイムを入力」が画面に入る`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await page.goto("/ja");
    await scrollInto(page, "#practice", 0.45);
    await expect(page.locator(".log .tbt")).toBeInViewport({ ratio: 0.99 });
    await scrollInto(page, "#practice", 0.735);
    await expect(page.locator('.log [data-k="8"]')).toBeInViewport({
      ratio: 0.99,
    });
  });
}

test("動きを減らす設定では、練習記録を3つの行き着いた姿だけで見せる", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/ja");
  const second = page.locator(".tf label span").nth(1);
  // 1つ目は、ホワイトボードの1行を囲んだ姿
  await scrollInto(page, "#practice", 0.05);
  await expect(page.locator(".log .say > .on")).toContainText("追いたい練習だけ");
  await expect(page.locator(".log .hand")).not.toBeInViewport();
  await scrollInto(page, "#practice", 0.45);
  await expect(page.locator(".log [data-v=sec]")).toHaveText("40");
  await expect(page.locator(".log .hit")).toHaveCount(0);
  await expect(second).toHaveText("2.00.00");
  await scrollInto(page, "#practice", 0.9);
  await expect(second).toHaveText("47.8");
});

for (const width of [390, 1280]) {
  test(`${width}px: 進むと一覧が絞り込まれ、見る余裕を残し、戻すと元に戻る`, async ({ page }) => {
    await page.setViewportSize({ width, height: 844 });
    await page.goto("/ja");
    const practice = page.locator(".list .back .fx");
    const race = page.locator(".list .front .fx");
    await scrollArticle(page, "list", 0);
    await expect(practice).toHaveCSS("opacity", "0");
    await scrollArticle(page, "list", 0.4);
    await expect(practice).toHaveCSS("opacity", "1");
    await expect(race).toHaveCSS("opacity", "1");
    // 絞り込んだ後も、画面の半分より多くスクロールする間、同じ画面のまま
    const room = await page.locator('[data-show="list"]').evaluate((a) => {
      const hold = a.querySelector<HTMLElement>(".hold")!;
      return ((a as HTMLElement).offsetHeight - hold.offsetHeight) * 0.6;
    });
    expect(room).toBeGreaterThan(844 / 2);
    await scrollArticle(page, "list", 1);
    await expect(page.locator("#more .visual > .on")).toHaveClass(/\blist\b/);
    await scrollArticle(page, "list", 0);
    await expect(practice).toHaveCSS("opacity", "0");
  });

  test(`${width}px: 練習記録は、1行を選ぶ → メニューを入力 → 「78」で 47.8 の順に進む`, async ({ page }) => {
    await page.setViewportSize({ width, height: 844 });
    await page.goto("/ja");
    const copy = page.locator("#practice .say > p.on");
    const word = page.locator('#practice [data-w="reps"]');
    const reps = page.locator(".log [data-v=reps]");
    const second = page.locator(".tf label span").nth(1);

    await scrollInto(page, "#practice", 0.1);
    await expect(copy).toContainText("追いたい練習だけ。");
    await expect(page.locator(".post img")).toBeInViewport({ ratio: 0.8 });
    await expect(page.locator(".log .hand")).not.toBeInViewport();

    // 入力した欄の言葉だけが濃くなる
    await scrollInto(page, "#practice", 0.28);
    await expect(copy).toContainText("タグ、種目、距離、本数、セット数、サークルを入力。");
    await expect(page.locator('#practice [data-w="tag"]')).toHaveCSS("opacity", "1");
    await expect(word).toHaveCSS("opacity", "0.42");
    await expect(reps).toHaveText("4");

    await scrollInto(page, "#practice", 0.45);
    await expect(word).toHaveCSS("opacity", "1");
    await expect(reps).toHaveText("3");
    // 本数から「タイムを入力」までが、画面の中に見えている
    await expect(reps).toBeInViewport({ ratio: 0.99 });
    await expect(page.locator(".log .tbt")).toBeInViewport({ ratio: 0.99 });
    await expect(second).not.toBeInViewport();

    await scrollInto(page, "#practice", 0.635);
    await expect(copy).toContainText("「78」と打つだけで、47.8秒に。");
    await expect(second).toHaveText("4");
    await scrollInto(page, "#practice", 0.735);
    await expect(second).toHaveText("47.8");
    await expect(second).toBeInViewport({ ratio: 0.99 });
    await expect(page.locator('.log [data-k="8"]')).toBeInViewport({
      ratio: 0.99,
    });
    // 大きな数字は、最後まで文言と同じ 47.8 のまま
    await scrollInto(page, "#practice", 1);
    await expect(page.locator(".tf label span").last()).toHaveText("46.8");
    await expect(page.locator(".adt p")).toHaveText("47.8");
  });

  test(`${width}px: 目標タブから、目標詳細が開く`, async ({ page }) => {
    await page.setViewportSize({ width, height: 844 });
    await page.goto("/ja");
    const left = () =>
      page.evaluate(() => {
        const push = document.querySelector(".goal .push")!.getBoundingClientRect();
        const glass = document.querySelector(".goal .glass")!.getBoundingClientRect();
        return Math.round((push.left - glass.left) / glass.width);
      });
    await scrollArticle(page, "goal", 0.2);
    await expect(page.locator("#more .visual > .on")).toHaveClass(/\bgoal\b/);
    expect(await left()).toBe(1);
    await scrollArticle(page, "goal", 0.7);
    await expect.poll(left).toBe(0);
  });
}

test("はじめの場面を進むと、一覧の行を押した後の詳細が開く", async ({ page }) => {
  await page.goto("/ja");
  const practice = page.locator(".pa .dlg");
  const race = page.locator(".pb .dlg");
  await expect(practice).toHaveCSS("opacity", "0");

  await scrollInto(page, "#top", 0.5);
  await expect(practice).toHaveCSS("opacity", "1");
  await expect(race).toHaveCSS("opacity", "0");

  await scrollInto(page, "#top", 1);
  await expect(race).toHaveCSS("opacity", "1");
});

for (const locale of LOCALES)
  for (const width of [830, 900, 1024, 1280, 1728]) {
    test(`${locale} ${width}px: はじめの場面の文字が、端末に重ならない`, async ({ page }) => {
      await page.setViewportSize({ width, height: 700 });
      await page.goto(`/${locale}`);
      /** 出ている文字の右端から、いちばん左の端末までの間 (px) */
      const gap = () =>
        page.evaluate(() => {
          const range = document.createRange();
          const rights = [...document.querySelectorAll("#top .say > .on span")].flatMap((el) => {
            range.selectNodeContents(el);
            return [...range.getClientRects()].map((r) => r.right);
          });
          const lefts = [...document.querySelectorAll("#top .dev")].map((el) => el.getBoundingClientRect().left);
          return Math.min(...lefts) - Math.max(...rights);
        });
      for (const [i, at] of [0, 0.5, 1].entries()) {
        await scrollInto(page, "#top", at);
        await expect(page.locator("#top .say > div").nth(i)).toHaveClass(/\bon\b/);
        // 端末は少し遅れて動き終わる
        await page.waitForTimeout(800);
        expect(await gap(), `場面 ${i + 1}`).toBeGreaterThan(8);
      }
    });
  }

for (const locale of LOCALES)
  for (const [width, height] of [
    [600, 900],
    [768, 954],
    [810, 1010],
  ] as const) {
    test(`${locale} ${width}x${height}: 縦のタブレットで、ストアのボタンが端末に重ならない`, async ({ page }) => {
      await page.setViewportSize({ width, height });
      await page.goto(`/${locale}`);
      // 端末は少し遅れて動き終わる
      await page.waitForTimeout(800);
      const overlaps = await page.evaluate(() => {
        const devices = [...document.querySelectorAll("#top .dev")].map((el) => el.getBoundingClientRect());
        return [...document.querySelectorAll("#top .store, #top .soon")].filter((el) => {
          const b = el.getBoundingClientRect();
          return devices.some((d) => b.right > d.left && b.left < d.right && b.bottom > d.top && b.top < d.bottom);
        }).length;
      });
      expect(overlaps).toBe(0);
    });
  }

for (const locale of LOCALES)
  for (const [width, height] of [
    [1280, 600],
    [1366, 650],
    [1536, 730],
    [960, 490],
  ] as const) {
    test(`${locale} ${width}x${height}: 背の低い PC で、字幕がヘッダーにも端末・紙・カードにも隠れない`, async ({
      page,
    }) => {
      await page.setViewportSize({ width, height });
      await page.goto(`/${locale}`);
      for (const scene of ["#race", "#proxy", "#scan"]) {
        for (const at of [0.02, 0.45, 0.75, 1]) {
          await scrollInto(page, scene, at);
          await page.waitForTimeout(700);
          expect(await covered(page, scene), `${scene} ${at}`).toEqual([]);
        }
      }
    });
  }

for (const locale of LOCALES)
  for (const [width, height] of [
    [667, 375],
    [844, 390],
  ] as const) {
    test(`${locale} ${width}x${height}: 横向きのスマートフォンで、文字がヘッダーにも端末にも隠れない`, async ({
      page,
    }) => {
      await page.setViewportSize({ width, height });
      await page.goto(`/${locale}`);
      const header = (await page.locator(".lp-root header .signin").boundingBox())!;
      const title = (await page.locator("#top h1").boundingBox())!;
      expect(title.y).toBeGreaterThan(header.y + header.height);
      for (const badge of await page.locator("#top .store, #top .soon").all()) {
        await expect(badge).toBeInViewport({ ratio: 0.99 });
      }
      for (const scene of ["#race", "#practice", "#proxy", "#scan"]) {
        for (const at of [0.02, 0.45, 1]) {
          await scrollInto(page, scene, at);
          await page.waitForTimeout(700);
          expect(await covered(page, scene), `${scene} ${at}`).toEqual([]);
        }
      }
    });
  }

for (const locale of LOCALES)
  for (const [width, height] of [
    [320, 640],
    [360, 640],
    [390, 844],
  ] as const) {
    test(`${locale} ${width}x${height}: 縦のスマートフォンで、文字がヘッダーにも端末にも隠れない`, async ({ page }) => {
      await page.setViewportSize({ width, height });
      await page.goto(`/${locale}`);
      for (const [scene, at] of [
        ["#race", 0.35],
        ["#race", 0.8],
        ["#race", 1],
        ["#practice", 0.1],
        ["#practice", 0.45],
        ["#practice", 0.735],
        ["#proxy", 0.03],
        ["#proxy", 0.45],
        ["#proxy", 1],
        ["#scan", 0.02],
        ["#scan", 0.45],
        ["#scan", 1],
      ] as const) {
        await scrollInto(page, scene, at);
        await page.waitForTimeout(700);
        expect.soft(await covered(page, scene), `${scene} ${at}`).toEqual([]);
      }
    });
  }

test("ストップウォッチは、スクロールで進み、泳ぎ終わりの 26.91 で止まる", async ({ page }) => {
  await page.goto("/ja");
  // 1桁ごとの、点いている棒の数 (2=5本 6=6本 9=6本 1=2本)
  const bars = () =>
    page.evaluate(() => [...document.querySelectorAll(".lcd g")].map((g) => g.querySelectorAll(".on").length));
  await scrollInto(page, "#race", 0.1);
  await expect.poll(bars).toEqual([0, 6, 6, 6]);
  await scrollInto(page, "#race", 0.7);
  await expect.poll(bars).toEqual([5, 6, 6, 2]);
});
