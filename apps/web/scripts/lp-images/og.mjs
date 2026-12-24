/**
 * 共有 (OG) 画像を作る。LP の「はじめの場面」から、メニューとボタンを消して 1200x630 で撮る。
 *
 * 使い方: `pnpm dev` で :3000 を立ててから、apps/web で `node scripts/lp-images/og.mjs`
 * 日本語の og.jpg は手で仕上げたものなので、作り直さない。
 */
import { chromium } from "@playwright/test";
import sharp from "sharp";

const browser = await chromium.launch();
await Promise.all(
  ["en", "zh", "ko", "de"].map(async (locale) => {
    const page = await browser.newPage({
      viewport: { width: 1200, height: 630 },
      deviceScaleFactor: 2,
    });
    await page.goto(`http://localhost:3000/${locale}`, { waitUntil: "load" });
    await page.addStyleTag({
      content: "nextjs-portal,.lp-root header nav,.lp-root header a:not(.logo),.intro .cta{display:none!important}",
    });
    await page.evaluate(() => document.fonts.ready);
    await page.waitForTimeout(2500);
    const png = await page.screenshot();
    await sharp(png).resize(1200, 630).jpeg({ quality: 86, mozjpeg: true }).toFile(`public/lp/img/${locale}/og.jpg`);
    await page.close();
  }),
);
await browser.close();
