/**
 * LP (_components/lp): 言語ごとの出し分け、サイト内リンク、起動と後片付け。
 *
 * 起動 (js/main.js の mount) は useEffect から呼ぶので、開発時は「起動 → 後片付け → 起動」と続く。
 * 元の後片付けは WebGL のコンテキストを捨てていて、同じ canvas では2回目の起動ができず静止画になった。
 */
import { act, render } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import { StrictMode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import Lp from "@/app/[locale]/_components/lp/Lp";
import { LP_COPY, type LpLocale } from "@/app/[locale]/_components/lp/copy";
import {
  goalOpen,
  practiceDetail,
  practiceList,
  raceDetail,
  raceFilter,
  raceList,
} from "@/app/[locale]/_components/lp/js/screens.js";
import { LOCALE_LABELS } from "@/i18n/localeLabels";
import Home, { generateMetadata, viewport } from "@/app/[locale]/page";

import { appText, lpText, LOCALES, messages } from "./lpText";

vi.mock("next-intl/server", () => ({
  setRequestLocale: vi.fn(),
  getMessages: vi.fn(async ({ locale }: { locale: LpLocale }) => messages(locale)),
}));

/** 1つの canvas からは同じコンテキストしか取れず、捨てた後は shader も作れない、という本物の決まりをまねる */
class FakeGl {
  lost = false;
  live = 0;
  texture: unknown = null;
  constructor(readonly canvas: HTMLCanvasElement) {}
}
const contexts = new Map<HTMLCanvasElement, FakeGl>();
function getContext(this: HTMLCanvasElement) {
  if (!contexts.has(this)) contexts.set(this, new FakeGl(this));
  const state = contexts.get(this)!;
  const make = () => (state.lost ? null : (state.live++, {}));
  const drop = (x: unknown) => void (x && state.live--);
  const methods: Record<string, unknown> = {
    isContextLost: () => state.lost,
    getExtension: (name: string) =>
      name === "WEBGL_lose_context" ? { loseContext: () => (state.lost = true) } : null,
    getShaderParameter: (shader: unknown) => shader !== null,
    getShaderInfoLog: () => "",
    getProgramParameter: (program: unknown) => program !== null,
    getAttachedShaders: () => [{}, {}],
    getParameter: (name: string) => (name === "TEXTURE_BINDING_2D" ? state.texture : {}),
    createShader: make,
    createProgram: make,
    createBuffer: make,
    createTexture: () => (state.texture = make()),
    deleteShader: drop,
    deleteProgram: drop,
    deleteBuffer: drop,
    deleteTexture: drop,
  };
  return new Proxy(methods, { get: (t, k: string) => t[k] ?? (/^[A-Z_\d]+$/.test(k) ? k : vi.fn()) });
}

let images: { onload: (() => void) | null }[] = [];
const loadImages = () => act(() => images.forEach((im) => im.onload?.()));

beforeEach(() => {
  contexts.clear();
  images = [];
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockImplementation(getContext as never);
  vi.stubGlobal(
    "Image",
    class {
      onload: (() => void) | null = null;
      src = "";
      constructor() {
        images.push(this);
      }
    },
  );
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const page = (locale: LpLocale) => (
  <NextIntlClientProvider locale={locale} messages={{}}>
    <Lp locale={locale} copy={LP_COPY[locale]} app={appText(locale)} />
  </NextIntlClientProvider>
);
const ui = page("ja");
const T = lpText("ja");
const parts = (root: HTMLElement) => ({
  screens: [...root.querySelectorAll(".visual > *")].map((e) => e.classList[1]),
  threads: [...root.querySelectorAll(".thread")].map((e) => e.children.length),
  water: [...root.querySelectorAll("canvas")].map((c) => c.parentElement!.classList.contains("live")),
});
const EXPECTED = {
  screens: ["list", "goal", "ai", "calendar", "team"],
  threads: [3, 1, 3, 1],
  water: [true, true, true],
};

describe("起動と後片付け", () => {
  it("1回の起動で、画面の部品と水面が揃う", () => {
    const { container } = render(ui);
    loadImages();
    expect(parts(container)).toEqual(EXPECTED);
  });

  it("二重に起動しても部品は重複せず、水面も描ける (StrictMode)", () => {
    const { container } = render(<StrictMode>{ui}</StrictMode>);
    // 3つの水面 × 2回。1回目の画像の読み込みは後片付けの後に終わる
    expect(images).toHaveLength(6);
    loadImages();
    expect(parts(container)).toEqual(EXPECTED);
    expect([...contexts.values()].map((c) => c.lost)).toEqual([false, false, false]);
  });

  it("1回目の後片付けで、GPU に作ったものを残さない", () => {
    const once = render(ui);
    loadImages();
    const expected = [...contexts.values()].map((c) => c.live);
    once.unmount();
    contexts.clear();
    images = [];

    render(<StrictMode>{ui}</StrictMode>);
    loadImages();
    expect([...contexts.values()].map((c) => c.live)).toEqual(expected);
  });

  it("ほかの画面へ移ったら、WebGL のコンテキストを捨てる", () => {
    const { unmount } = render(ui);
    loadImages();
    unmount();
    expect([...contexts.values()].map((c) => c.lost)).toEqual([true, true, true]);
  });
});

describe("一覧と詳細の画面", () => {
  const dom = (html: string) => {
    const el = document.createElement("div");
    el.innerHTML = html;
    return el;
  };
  const texts = (el: Element, selector: string) =>
    [...el.querySelectorAll(selector)].map((e) => e.textContent);

  it("練習: 詳細の全体平均が、押した行の平均と同じ", () => {
    const listed = dom(practiceList(T)).querySelector(".mn strong")!.textContent;
    const detail = dom(practiceDetail(T));
    expect(texts(detail, ".ds b")).toEqual(["32.66", listed]);
    expect(texts(detail, ".av1 td")).toEqual(["33.30", "33.23", "33.10"]);
    expect(texts(detail, "td.lo")).toEqual(["32.94", "32.87", "32.66"]);
  });

  it("大会: 詳細のタイムと最後の途中タイムが、押した行のタイムと同じ", () => {
    const listed = dom(raceList(T)).querySelector(".rl1 strong")!.textContent;
    const detail = dom(raceDetail(T));
    expect(detail.querySelector(".dr strong")!.textContent).toBe(listed);
    expect(texts(detail, ".dl tr:last-child td")).toEqual(["100m", listed, "15.43", "30.54"]);
    expect(texts(detail, ".dl tr:nth-child(2) td")).toEqual(["25m", "13.21", "13.21", "-"]);
  });
});

describe("スクロールで動く画面（絞り込み・目標）", () => {
  /** すべての要素が top から高さ 700 にあることにする。jsdom では留める位置が 0 なので、進み具合 q は -top / 700 */
  const at = (q: number) =>
    vi.spyOn(Element.prototype, "getBoundingClientRect").mockReturnValue({
      top: -700 * q,
      bottom: 700 - 700 * q,
      left: 0,
      right: 0,
      width: 0,
      height: 700,
    } as DOMRect);
  const move = async (q: number) => {
    at(q);
    window.dispatchEvent(new Event("scroll"));
    await new Promise((done) => requestAnimationFrame(done));
  };
  /** [練習, 大会] が絞り込み済みか */
  const filtered = (root: HTMLElement) =>
    [".list .back", ".list .front"].map((s) => root.querySelector(s)!.classList.contains("cut"));
  /** 目標詳細の中を、下の途中目標までどれだけ送ったか（0..1） */
  const scrolled = (root: HTMLElement) =>
    Number(root.querySelector<HTMLElement>(".goal .push")!.style.getPropertyValue("--s"));
  /** 目標詳細がどこまで入ったか（0..1） */
  const opened = (root: HTMLElement) =>
    Number(root.querySelector<HTMLElement>(".goal .push")!.style.getPropertyValue("--g"));

  it("絞り込む前の一覧から始まり、練習 → 大会の順に絞り込み、戻すと元に戻る", async () => {
    at(0);
    const { container } = render(ui);
    expect(filtered(container)).toEqual([false, false]);
    await move(0.2);
    expect(filtered(container)).toEqual([true, false]);
    await move(0.5);
    expect(filtered(container)).toEqual([true, true]);
    await move(0);
    expect(filtered(container)).toEqual([false, false]);
    expect(container.querySelector(".list .tap")).toBeNull();
  });

  it("大会の絞り込みは前半で終わり、後半は絞り込んだ一覧を見せる", async () => {
    at(0);
    const { container } = render(ui);
    await move(0.4);
    expect(filtered(container)).toEqual([true, true]);
  });

  it("目標タブから始まり、カードを押すと目標詳細が開く", async () => {
    at(0);
    const { container } = render(ui);
    const card = [...container.querySelectorAll(".go2")].at(-1)!;
    expect(opened(container)).toBe(0);
    await move(0.35);
    expect(card.classList.contains("hit")).toBe(true);
    expect(opened(container)).toBe(0);
    await move(0.6);
    expect([opened(container), scrolled(container)]).toEqual([1, 0]);
    // 開き終わってから、中を下へ送る
    await move(0.9);
    expect([opened(container), scrolled(container)]).toEqual([1, 1]);
  });

  it("動きを減らす設定では、はじめから絞り込んだ一覧を見せ、目標詳細も途中の姿を見せない", async () => {
    // spyOn だと、setup の vi.fn() に付いた実装が restoreAllMocks で戻らず、後のテストに残る
    vi.stubGlobal("matchMedia", (media: string) =>
      Object.assign(new EventTarget(), { matches: true, media }),
    );
    at(0);
    const { container } = render(ui);
    expect(filtered(container)).toEqual([true, true]);
    await move(0.45);
    expect(container.querySelector(".list .tap, .goal .go2.hit")).toBeNull();
    expect(opened(container)).toBe(0);
    await move(0.9);
    expect([opened(container), scrolled(container)]).toEqual([1, 0]);
  });
});

describe("絞り込みと目標の画面の数字", () => {
  const dom = (html: string) => {
    const el = document.createElement("div");
    el.innerHTML = html;
    return el;
  };
  const seconds = (t: string) =>
    t.split(":").reduce((sum, part) => sum * 60 + Number(part), 0);

  it("大会: ベストとの差が、同じ水路のそれまでのベストと合い、自己ベストのカードとも合う", () => {
    const root = dom(raceFilter(T)).querySelector(".fx")!;
    const best: Record<string, number> = {};
    for (const row of [...root.querySelectorAll(".one")].reverse()) {
      const course = row.querySelector(".lg")!.textContent!;
      const time = seconds(row.querySelector("strong")!.textContent!);
      const before = best[course];
      const expected = before === undefined ? "初" : `Best${(time - before).toFixed(2)}`;
      expect(row.querySelector(".bb")!.textContent).toBe(expected);
      best[course] = Math.min(before ?? Infinity, time);
    }
    const cards = [...root.querySelectorAll(".sum > div")].map((c) => [
      c.querySelector(".lg")!.textContent,
      seconds(c.querySelector("b")!.textContent!),
    ]);
    expect(Object.fromEntries(cards)).toEqual(best);
  });

  it("大会: アプリから消えた「1年前との比較」を出さない", () => {
    expect(dom(raceFilter(T)).textContent).not.toMatch(/1年前|この1年/);
  });

  it("目標: 押すカードと、開いた詳細の内容が同じ", () => {
    const root = dom(goalOpen(T));
    const card = [...root.querySelectorAll(".go2")].at(-1)!;
    const detail = root.querySelector(".push")!;
    const goal = card.querySelector("strong")!.textContent!;
    const best = detail.querySelector(".gb strong")!.textContent!;
    expect(detail.querySelector(".gt strong")!.textContent).toBe(goal);
    expect(detail.querySelector(".gh > b")!.textContent).toBe(card.querySelector("b")!.textContent);
    expect(card.querySelector("em")!.textContent).toBe(`(Best${(+goal - +best).toFixed(2)})`);
    expect(root.querySelectorAll(".fo1 p")).toHaveLength(3);
    expect(detail.querySelectorAll(".mi1")).toHaveLength(3);
  });
});

describe.each(LOCALES)("リンク (%s)", (locale) => {
  const container = () => render(page(locale)).container;
  const hrefs = () => [...container().querySelectorAll("a")].map((a) => a.getAttribute("href") ?? "");

  it("サイトの中へのリンクは、その言語のページへ行き、絶対 URL が残っていない", () => {
    const all = hrefs();
    expect(all.filter((h) => h.includes("//swim-hub.app"))).toEqual([]);
    expect(all.filter((h) => /^\/\w+\//.test(h))).toEqual(
      [
        "login",
        "login",
        "login",
        "login",
        "pricing",
        "login",
        "login",
        "pricing",
        "terms",
        "privacy",
        "about",
      ].map((to) => `/${locale}/${to}`),
    );
  });

  it("フッターから、ほかの言語の LP へ移れる", () => {
    const links = [...container().querySelectorAll("footer a[hreflang]")];
    expect(links.map((a) => a.getAttribute("href"))).toEqual(LOCALE_LABELS.map(({ code }) => `/${code}`));
    const current = links.filter((a) => a.getAttribute("aria-current") === "page");
    expect(current.map((a) => a.getAttribute("hreflang"))).toEqual([locale]);
  });

  it("App Store は、日本語なら日本のストア、ほかは見ている人の国のストアへ", () => {
    const store = hrefs().filter((h) => h.includes("apps.apple.com"));
    expect(store).toHaveLength(2);
    const expected = locale === "ja" ? /\.com\/jp\/app\/swimhub\/id6756808731/ : /\.com\/app\/swimhub\/id6756808731/;
    for (const h of store) expect(h).toMatch(expected);
  });

  it("Google Play は公開前なので、リンクにせず近日公開と出す", () => {
    const badges = [...container().querySelectorAll('[aria-label^="Google Play"]')];
    expect(badges).toHaveLength(2);
    for (const b of badges) {
      expect(b.closest("a")).toBeNull();
      expect(b.textContent).toContain(LP_COPY[locale].googlePlay.soon);
    }
  });

  it("ヘッダーのページ内リンクは、大会記録・練習記録・料金・その他の機能の順", () => {
    const nav = [...container().querySelectorAll('header nav a[href^="#"]')];
    const { race, practice, price, more } = LP_COPY[locale].nav;
    expect(nav.map((a) => [a.textContent, a.getAttribute("href")])).toEqual([
      [race, "#race"],
      [practice, "#practice"],
      [price, "#price"],
      [more, "#more"],
    ]);
  });

  it("ページ内リンクの行き先が、すべてある", () => {
    const root = container();
    const anchors = [...root.querySelectorAll('a[href^="#"]')].map((a) => a.getAttribute("href")!);
    expect(anchors.length).toBeGreaterThan(0);
    for (const anchor of anchors) expect(root.querySelector(anchor), anchor).not.toBeNull();
  });
});

describe.each(LOCALES)("文言の中の数字 (%s)", (locale) => {
  const { price, log } = LP_COPY[locale];
  const numbers = (text: string) => (text.match(/\d[\d.,]*\d|\d/g) ?? []).map((n) => n.replace(/[.,]/g, ""));

  it("料金と上限が、どの言語でも同じ", () => {
    // 途中タイム 3個、練習タイム 18個 / 年払い ¥5,000、無料は 7日間
    // 日本語は「1記録に3個」「1ログに18個」と書くので、1 は除く
    expect(numbers(price.free).filter((n) => n !== "1")).toEqual(["3", "18"]);
    expect(numbers(price.premium)).toEqual(["5000", "7"]);
  });

  it("「78」と打つと 47.8 になる、という説明が、端末の動きと合っている", () => {
    const text = log.typing.join("");
    expect(text).toContain("78");
    expect(text).toContain("47.8");
    expect(log.typingNote).toContain("48.2");
  });
});

describe("言語ごとの出し分け (page.tsx)", () => {
  const props = (locale: string) => ({ params: Promise.resolve({ locale }) });

  it.each(LOCALES)("%s: その言語の文言の LP を出し、端末の中まで値の抜けが無い", async (locale) => {
    const { container } = render(
      <NextIntlClientProvider locale={locale} messages={{}}>
        {await Home(props(locale))}
      </NextIntlClientProvider>,
    );
    loadImages();
    expect(parts(container)).toEqual(EXPECTED);
    const text = container.textContent!;
    expect(container.querySelector("h1")!.textContent).toBe(
      LP_COPY[locale].intro.title.join(locale === "ja" || locale === "zh" ? "" : " "),
    );
    expect(text).toContain(appText(locale).goals.milestones);
    expect(text).not.toMatch(/undefined|null|NaN|\[object|\{\w+\}/);
    // 言語の切り替えは、それぞれの言語で書くので除く
    container.querySelector("footer .langs")?.remove();
    if (locale !== "ja") expect(container.innerHTML).not.toMatch(/[ぁ-んァ-ヶ]/);
    if (locale === "en" || locale === "de") expect(container.innerHTML).not.toMatch(/[\u3400-\u9fff]/);
  });

  it("題名・説明・共有画像が言語ごとに違い、日本語は今までのまま", async () => {
    const all = await Promise.all(LOCALES.map((locale) => generateMetadata(props(locale))));
    for (const key of ["title", "description"] as const) {
      expect(new Set(all.map((m) => m[key])).size).toBe(LOCALES.length);
    }
    expect(new Set(all.map((m) => JSON.stringify(m.twitter?.images))).size).toBe(LOCALES.length);
    expect(await generateMetadata(props("ja"))).toMatchObject({
      title: "SwimHub 個人でもチームでも、水泳の記録管理をこれひとつで",
      openGraph: { locale: "ja_JP", images: [{ url: "/lp/img/og.jpg" }] },
      twitter: { images: ["/lp/img/og.jpg"] },
    });
    expect(viewport).toEqual({ themeColor: "#04111b" });
  });
});
