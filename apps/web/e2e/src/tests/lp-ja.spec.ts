import { expect, test } from "@playwright/test";

/**
 * 日本語の LP (_components/lp/ja)。ほかの言語の LP は lp-responsive*.spec.ts。
 *
 * WebGL の描画そのものは見ない (使えない端末では静止画になる作りで、CI の環境に左右される)。
 */

for (const width of [360, 390, 820, 1280]) {
  test(`${width}px: 横スクロールが無く、「無料ではじめる」がヘッダーと最初の画面で見える`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 844 });
    await page.goto("/ja");

    await expect(page.locator(".lp-ja header").getByRole("link", { name: "無料ではじめる" })).toBeVisible();
    await expect(page.locator("#top").getByRole("link", { name: "無料ではじめる" })).toBeVisible();

    // body に overflow-x: clip があり scrollWidth では分からないので、実際に横へ動かしてみる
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

test("読んでいる見出しに合わせて、機能の画面が切り替わる", async ({ page }) => {
  await page.goto("/ja");
  await expect(page.locator(".visual > .on")).toHaveClass(/\blist\b/);

  await page.locator('[data-show="calendar"] h3').scrollIntoViewIfNeeded();
  await page
    .locator('[data-show="calendar"]')
    .evaluate((el) => el.scrollIntoView({ block: "center", behavior: "instant" }));
  await expect(page.locator(".visual > .on")).toHaveClass(/\bcalendar\b/);
});
