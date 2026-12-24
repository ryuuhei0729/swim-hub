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

for (const width of [320, 360, 390, 820, 1280]) {
  test(`${width}px: 横スクロールが無く、「ログイン」と「無料ではじめる」が見える`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 844 });
    await page.goto("/ja");

    // ヘッダーとはじめの場面の両方で、2つのボタンが同じ高さに並び、ロゴとも重ならない
    for (const area of [".lp-ja header", "#top"]) {
      const start = page.locator(area).getByRole("link", { name: "無料ではじめる" });
      const login = page.locator(area).getByRole("link", { name: "ログイン" });
      await expect(start).toBeVisible();
      await expect(login).toBeVisible();
      const [a, b] = [(await start.boundingBox())!, (await login.boundingBox())!];
      expect(Math.abs(a.y - b.y)).toBeLessThan(1);
      expect(Math.abs(a.height - b.height)).toBeLessThan(1);
    }
    const logo = (await page.locator(".lp-ja header .logo").boundingBox())!;
    const login = (await page.locator(".lp-ja header .signin").boundingBox())!;
    expect(login.x).toBeGreaterThan(logo.x + logo.width);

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
  // 練習記録の画面 2 つ・機能の画面 5 つと、線 7 本 (大会記録 3・代理入力 3・Scanner 1)
  const expected = { screens: 7, threads: 7 };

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
  await expect(page.locator(".lp-ja .visual > *")).toHaveCount(7);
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

  test(`${width}px: 練習のメニューを選んでから、「78」と打つと 47.8 になる`, async ({ page }) => {
    await page.setViewportSize({ width, height: 844 });
    await page.goto("/ja");
    const second = page.locator(".tf label span").nth(1);
    const reps = page.locator(".type [data-v=reps]");
    const button = page.locator(".type .tbt");
    await scrollArticle(page, "type", 0);
    await expect(reps).toHaveText("4");
    await scrollArticle(page, "type", 0.27);
    await expect(reps).toHaveText("3");
    // 選んでいる間は、本数から「タイムを入力」までが画面の中に見えている
    await expect(reps).toBeInViewport({ ratio: 0.99 });
    await expect(button).toBeInViewport({ ratio: 0.99 });
    await expect(second).toHaveText("2.00.00");
    await expect(second).not.toBeInViewport();
    await scrollArticle(page, "type", 0.52);
    await expect(second).toHaveText("4");
    await scrollArticle(page, "type", 0.64);
    await expect(second).toHaveText("47.8");
    // 打っている欄もキーボードも、画面の中に見えている
    await expect(second).toBeInViewport({ ratio: 0.99 });
    await expect(page.locator('.type [data-k="8"]')).toBeInViewport({ ratio: 0.99 });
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

for (const width of [830, 900, 1024, 1280, 1728]) {
  test(`${width}px: はじめの場面の文字が、端末に重ならない`, async ({ page }) => {
    await page.setViewportSize({ width, height: 700 });
    await page.goto("/ja");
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

for (const [width, height] of [
  [600, 900],
  [768, 954],
  [810, 1010],
  [1024, 1366],
] as const) {
  test(`${width}x${height}: 縦のタブレットで、ストアのボタンが端末に重ならない`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await page.goto("/ja");
    // 端末は少し遅れて動き終わる
    await page.waitForTimeout(800);
    const overlaps = await page.evaluate(() => {
      const devices = [...document.querySelectorAll("#top .dev")].map((el) => el.getBoundingClientRect());
      return [...document.querySelectorAll("#top .store, #top .soon")].filter((el) => {
        const b = el.getBoundingClientRect();
        return devices.some(
          (d) => b.right > d.left && b.left < d.right && b.bottom > d.top && b.top < d.bottom,
        );
      }).length;
    });
    expect(overlaps).toBe(0);
  });
}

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
