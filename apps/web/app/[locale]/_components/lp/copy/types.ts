import type { SupportedLocale } from "@apps/shared/utils/date";

/**
 * LP の文言の型。言語ごとの中身は ja.ts en.ts zh.ts ko.ts de.ts。
 *
 * 直訳ではなく、その言語で書き起こす。用語はアプリの翻訳 (packages/shared/messages) に合わせる。
 */

/** 改行してよい所で区切った1文。日本語と中国語はそのまま、ほかの言語は空白でつなぐ */
export type Phrases = readonly string[];
interface Feature {
  title: Phrases;
  body: string;
}
interface Beat {
  text: Phrases;
  note?: Phrases;
}

/** 練習記録で入力する欄。js/typing.js の TAPS と対応し、入力した欄の言葉だけが濃くなる。null は、いつも濃い言葉 */
export type LogField = "tag" | "st" | "ds" | "reps" | "sets" | "sec" | null;

export interface LpCopy {
  meta: { title: string; shareTitle: string; description: string; ogLocale: string; image: string };
  skip: string;
  topAria: string;
  mainNavAria: string;
  footerNavAria: string;
  languageAria: string;
  nav: { race: string; practice: string; price: string; more: string };
  login: string;
  start: string;
  store: { url: string; badge: string; alt: string };
  /** Android 版は未公開 */
  googlePlay: { badge: string; aria: string; soon: string };

  intro: {
    aria: string;
    title: Phrases;
    lead: Phrases;
    practice: { title: Phrases; lead: readonly [Phrases, Phrases]; aria: string };
    race: { title: Phrases; lead: readonly [Phrases, Phrases]; aria: string };
  };
  race: { title: string; beats: readonly [string, string, string]; lane: string; event: string };
  log: {
    title: string;
    first: Beat;
    fields: readonly (readonly [LogField, string])[];
    fieldsNote: string;
    typing: Phrases;
    typingNote: string;
  };
  relay: { title: string; first: Phrases; second: string; third: Beat };
  scan: { badge: string; beats: readonly [Beat, Beat, Beat, Beat]; link: string };
  features: {
    title: string;
    list: Feature;
    goal: Feature & { kinds: readonly (readonly [string, string])[] };
    ai: Feature;
    calendar: Feature;
    team: Feature;
  };
  price: {
    title: Phrases;
    free: string;
    perMonth: string;
    premium: string;
    details: string;
  };
  end: { title: readonly [string, string]; body: string; platforms: string };
  footer: { pricing: string; terms: string; privacy: string; about: string };

  demo: Demo;
}

/** 端末と紙に映す作り話 (選手・大会・記録はすべて架空) と、別アプリの SwimHub Scanner の画面の文言。js/ に渡す */
export interface Demo {
  /** 文字が焼き込まれた画像。scripts/lp-images/ で作る */
  img: { board: string; clip: string; sheet: string };
  practices: { morning: string; afternoon: string; joint: string };
  pools: { city: string; center: string; county: string };
  meets: { spring: string; city: string; sprint: string; winter: string; autumn: string; summer: string; summerTrial: string };
  tags: { goalSet: string; endurance: string; sprint: string; technique: string };
  /** 月のカレンダーの、幅 52px のマスに入る短い名前 */
  cells: { morning: string; afternoon: string; spring: string; summer: string };
  focus: readonly [string, string, string];
  raceNote: string;
  endurance: string;
  benchPress: string;
  swimmers: readonly [string, string, string];
  /** 記録表の6人。上から3人は、エントリーの画面にフルネームで出る */
  team: readonly [string, string, string, string, string, string];
  entrants: readonly [string, string, string];
  captions: { typed: string; auto: string; raceList: string; bestTimes: string; screenOf: string };
  chat: {
    title: string;
    linked: string;
    ask: string;
    askTool: string;
    answer: string;
    log: string;
    logTool: string;
    logged: string;
  };
  scanner: {
    scan: string;
    scanning: string;
    wait: string;
    scanningTitle: string;
    menu: string;
    menuItems: readonly [string, string, string, string];
    results: string;
    name: string;
    stroke: string;
    /** {n} 本目 */
    rep: string;
    average: string;
    addSwimmer: string;
    send: string;
    sendHint: string;
    exportTitle: string;
    exportImage: string;
  };
}

export type LpLocale = SupportedLocale;
