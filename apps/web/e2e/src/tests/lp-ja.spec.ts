import { expect, test, type Page } from "@playwright/test";

/**
 * 日本語の LP (_components/lp/ja)。ほかの言語の LP は lp-responsive*.spec.ts。
 *
 * WebGL の描画そのものは見ないので、使えない端末と同じ静止画の表示で走らせる。
 * GPU の無い CI では描画を CPU が肩代わりし、クリックが 5 秒の上限を超えることがある。
 */
test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    const original = HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.getContext = function (this: HTMLCanvasElement, type: string, ...rest: unknown[]) {
      return type === "webgl2" ? null : Reflect.apply(original, this, [type, ...rest]);
    } as typeof original;
  });
});

for (const width of [360, 390, 820, 1280]) {
  test(`${width}px: 横スクロールが無く、「ログイン」と「無料ではじめる」が見える`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 844 });
    await page.goto("/ja");

    await expect(page.locator(".lp-ja header").getByRole("link", { name: "無料ではじめる" })).toBeVisible();
    await expect(page.locator(".lp-ja header").getByRole("link", { name: "ログイン" })).toBeVisible();
    await expect(page.locator("#top").getByRole("link", { name: "無料ではじめる" })).toBeVisible();

    // 実際に横へ動かしてみて、動かないことを見る
    await page.evaluate(() => window.scrollTo(1000, 0));
    expect(await page.evaluate(() => window.scrollX)).toBe(0);
  });
}

test("別の画面へ移って戻っても、画面の部品が重複しない", async ({ page }) => {
  const counts = () =>
    page.evaluate(() => ({
      screens: document.querySelectorAll(".lp-ja .visual > *").length,
      threads: document.querySelectorAll(".lp-ja .thread path").length,
    }));
  // 機能の画面 5 つと、線 8 本 (大会記録 3・代理入力 4・Scanner 1)
  const expected = { screens: 5, threads: 8 };

  await page.goto("/ja");
  await expect.poll(counts).toEqual(expected);

  await page.getByRole("link", { name: "料金の詳細を見る" }).click();
  await page.waitForURL("**/ja/pricing");
  await expect(page.locator(".lp-ja")).toHaveCount(0);

  await page.goBack();
  await expect.poll(counts).toEqual(expected);
});

test("ページ内リンクを押した後に別の画面へ移っても、「戻る」で LP に戻る", async ({ page }) => {
  await page.goto("/ja");
  const nav = page.locator(".lp-ja header nav");
  await nav.getByRole("link", { name: "大会記録" }).click();
  await nav.getByRole("link", { name: "料金" }).click();
  await expect(page).toHaveURL(/#price$/);
  const before = await page.evaluate(() => window.scrollY);

  await page.getByRole("link", { name: "料金の詳細を見る" }).click();
  await page.waitForURL("**/ja/pricing");
  await page.goBack();
  await expect(page.locator(".lp-ja .visual > *")).toHaveCount(5);
  await expect(page).toHaveURL(/#price$/);
  // 戻る前に見ていた所 (料金) のあたりに戻る
  await expect
    .poll(async () => Math.abs((await page.evaluate(() => window.scrollY)) - before))
    .toBeLessThan(200);

  // LP の中で戻る時は、画面を作り直さずに前の見出しへ動くだけ
  await page.evaluate(() => (document.querySelector<HTMLElement>(".lp-ja")!.dataset.kept = "1"));
  await page.goBack();
  await expect(page).toHaveURL(/#race$/);
  await expect(page.locator('.lp-ja[data-kept="1"]')).toHaveCount(1);
  await expect.poll(() => page.evaluate(() => Math.round(document.querySelector("#race")!.getBoundingClientRect().top))).toBe(0);
});

test("読んでいる見出しに合わせて、機能の画面が切り替わる", async ({ page }) => {
  await page.goto("/ja");
  await expect(page.locator(".visual > .on")).toHaveClass(/\blist\b/);

  await page.locator('[data-show="calendar"] h3').scrollIntoViewIfNeeded();
  await page
    .locator('[data-show="calendar"]')
    .evaluate((el) => el.scrollIntoView({ block: "center", behavior: "instant" }));
  await expect(page.locator(".visual > .on")).toHaveClass(/\bcalendar\b/);
});

test("絞り込む前の一覧が、絞り込んだ一覧に変わり、離れると元に戻る", async ({ page }) => {
  await page.goto("/ja");
  const practice = page.locator(".list .back .fx");
  const race = page.locator(".list .front .fx");
  await expect(practice).toHaveCSS("opacity", "0");

  const move = (selector: string) =>
    page
      .locator(selector)
      .evaluate((el) => el.scrollIntoView({ block: "center", behavior: "instant" }));
  await move('[data-show="list"] h3');
  await expect(practice).toHaveCSS("opacity", "1");
  await expect(race).toHaveCSS("opacity", "1");

  await move('[data-show="calendar"] h3');
  await expect(practice).toHaveCSS("opacity", "0");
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

test("ストップウォッチは、スクロールで進み、泳ぎ終わりの 26.91 で止まる", async ({ page }) => {
  await page.goto("/ja");
  // 1桁ごとの、点いている棒の数 (2=5本 6=6本 9=6本 1=2本)
  const bars = () =>
    page.evaluate(() =>
      [...document.querySelectorAll(".lcd g")].map((g) => g.querySelectorAll(".on").length),
    );
  await scrollInto(page, "#race", 0.1);
  await expect.poll(bars).toEqual([0, 6, 6, 6]);
  await scrollInto(page, "#race", 0.7);
  await expect.poll(bars).toEqual([5, 6, 6, 2]);
});
