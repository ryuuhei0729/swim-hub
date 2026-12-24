import { Fragment, type ReactNode } from "react";

import { LOCALE_LABELS } from "@/i18n/localeLabels";
import { Link } from "@/i18n/navigation";

import type { AppText } from "./copy/appText";
import type { LpCopy, LpLocale, Phrases } from "./copy";
import LpMount from "./LpMount";
import "./site.css";

/**
 * トップページ (LP)。5言語とも同じ作りで、文言と画像だけを差し替える。
 *
 * ビルド不要の静的サイトとして作られた LP の index.html を JSX に移し、文言と画面を直したもの。
 * - 文言は copy/ (言語ごとに1ファイル)。端末に映すアプリの文言は、アプリの翻訳から引く (copy/appText.ts)
 * - 動きは js/ (場面ごとに1ファイル)、見た目は site.css。画像とフォントは public/lp/
 * - 空の .ui .got .paper .post .adt .table .marks1 .thread .visual には、js/ が起動時に中身を入れる
 * - 文字が焼き込まれた画像は、日本語以外は public/lp/img/<言語>/。scripts/lp-images/ で作り直せる
 * - 日本語のフォント (public/lp/fonts) は使う文字だけを抜き出してある。日本語の文言を変えたら作り直す
 *   (作り直す tools/fonts.py と、日本語の画像を作る render/ は、元の静的サイトの側にあり、このリポジトリには無い。
 *   元の fonts.py は全ファイルをつなげてからコメントを消すので、コメントの中の「js/＊.js」などで本文の字まで落ちる。1ファイルずつ消すこと)。
 *   ほかの言語は、layout.tsx の Web フォントと端末の書体を使う
 */
export default function Lp({ locale, copy: t, app }: { locale: LpLocale; copy: LpCopy; app: AppText }) {
  // 日本語と中国語は、改行してよい所を示すだけ。ほかの言語は、区切りの中をなるべく1行に保ち、空白でつなぐ
  const spaced = locale !== "ja" && locale !== "zh";
  const phrase = (parts: Phrases) =>
    spaced
      ? join(
          parts.map((part) => (
            <span key={part} className="ph">
              {part}
            </span>
          )),
          " ",
        )
      : join(parts, <wbr />);
  /** 区切りの中では折り返さない (CSS で inline-block か block にする) */
  const spans = (parts: Phrases) =>
    join(
      parts.map((part) => <span key={part}>{part}</span>),
      spaced ? " " : null,
    );
  const cta = <Cta t={t} />;

  return (
    <LpMount text={{ app, demo: t.demo }}>
      {locale === "ja" && (
        <link
          rel="preload"
          href="/lp/fonts/kaku-400.woff2"
          as="font"
          type="font/woff2"
          crossOrigin="anonymous"
        />
      )}
      <a className="skip" href="#more">
        {t.skip}
      </a>

      <header className="bar">
        <a className="logo" href="#top" aria-label={t.topAria}>
          <img src="/lp/img/icon.png" alt="" width="30" height="30" />
          <span>SwimHub</span>
        </a>
        <nav aria-label={t.mainNavAria}>
          <a className="quiet" href="#race">
            {t.nav.race}
          </a>
          <a className="quiet" href="#practice">
            {t.nav.practice}
          </a>
          <a className="quiet" href="#price">
            {t.nav.price}
          </a>
          <a className="quiet" href="#more">
            {t.nav.more}
          </a>
          <Link className="go signin" href="/login">
            {t.login}
          </Link>
          <Link className="go" href="/login">
            {t.start}
          </Link>
        </nav>
      </header>

      <main>
        {/* 1. サービスの紹介（3スクロール。中身は js/intro.js） */}
        <section className="scene intro" id="top" aria-label={t.intro.aria}>
          <div className="pin">
            <canvas className="water" aria-hidden="true" />
            <div className="say">
              <div className="on">
                <h1>{spans(t.intro.title)}</h1>
                <p className="lead">{spans(t.intro.lead)}</p>
                {cta}
              </div>
              {[t.intro.practice, t.intro.race].map(({ title, lead: [first, second] }) => (
                <div key={title[0]}>
                  <h2>{spans(title)}</h2>
                  <p className="lead">
                    {spans(first)}
                    <br />
                    {spans(second)}
                  </p>
                </div>
              ))}
            </div>
            <div className="dev pa" role="img" aria-label={t.intro.practice.aria}>
              <div className="glass">
                <div className="ui" aria-hidden="true" />
              </div>
            </div>
            <div className="dev pb" role="img" aria-label={t.intro.race.aria}>
              <div className="glass">
                <div className="ui" aria-hidden="true" />
              </div>
            </div>
          </div>
        </section>

        {/* 2. 泳ぎを見ながら大会のラップを打つ（js/race.js） */}
        <section className="scene race" id="race" aria-labelledby="race-h">
          <div className="pin">
            <canvas className="water" aria-hidden="true" />
            <div className="say">
              <h2 id="race-h">{t.race.title}</h2>
              {t.race.beats.map((text) => (
                <p key={text}>{text}</p>
              ))}
            </div>
            <div className="marks1" aria-hidden="true" />
            <div className="clk" aria-hidden="true">
              <div className="watch">
                <img src="/lp/img/watch.webp" alt="" width="640" height="890" loading="lazy" />
                <svg className="lcd" viewBox="-4 -6 55 32" />
              </div>
              <p>
                {t.race.lane}
                <br />
                {t.race.event}
              </p>
            </div>
            <Hand />
            <ul className="got" aria-hidden="true" />
            <svg className="thread" aria-hidden="true" />
          </div>
        </section>

        {/* 3. 練習記録（js/log.js、端末の中は js/typing.js）。data-w は、端末で入力した欄に合わせて濃くなる言葉 */}
        <section className="scene log" id="practice" aria-labelledby="practice-h">
          <div className="pin">
            <div className="say">
              <h2 id="practice-h">{t.log.title}</h2>
              <p>
                {phrase(t.log.first.text)}
                {t.log.first.note && <small>{phrase(t.log.first.note)}</small>}
              </p>
              <p>
                {join(
                  t.log.fields.map(([field, text]) => (
                    <span key={text} data-w={field ?? undefined}>
                      {text}
                    </span>
                  )),
                  spaced ? " " : null,
                )}
                <small>{t.log.fieldsNote}</small>
              </p>
              <p>
                {spans(t.log.typing)}
                <small>{t.log.typingNote}</small>
              </p>
            </div>
            <div className="post" aria-hidden="true" />
            <div className="adt" aria-hidden="true" />
            <Hand />
            <svg className="thread" aria-hidden="true" />
          </div>
        </section>

        {/* 4. 練習をチームの代理入力で記録する（js/relay.js） */}
        <section className="scene relay" id="proxy" aria-labelledby="relay-h">
          <div className="pin">
            <div className="say">
              <h2 id="relay-h">{t.relay.title}</h2>
              <p>{phrase(t.relay.first)}</p>
              <p>{t.relay.second}</p>
              <p>
                {phrase(t.relay.third.text)}
                {t.relay.third.note && <small>{phrase(t.relay.third.note)}</small>}
              </p>
            </div>
            <div className="clip" aria-hidden="true">
              <img src={t.demo.img.clip} alt="" width="1300" height="1360" loading="lazy" />
              <div className="paper" />
            </div>
            <Hand />
            <ul className="got" aria-hidden="true" />
            <svg className="thread" aria-hidden="true" />
          </div>
        </section>

        {/* 5. 紙の記録表を撮って読み取る（js/scan.js） */}
        <section className="scene scan" id="scan" aria-labelledby="scan-h">
          <div className="pin">
            <div className="say">
              <h2 id="scan-h">
                <img src="/lp/img/scanner.webp" alt="" width="96" height="96" />
                <span>SwimHub Scanner</span>
                <em>{t.scan.badge}</em>
              </h2>
              {t.scan.beats.map(({ text, note = [] }, i) => (
                <p key={text[0]}>
                  {phrase(text)}
                  <small>
                    {phrase(note)}
                    {i === t.scan.beats.length - 1 && (
                      <>
                        {spaced ? " " : <wbr />}
                        <a href="https://scanner.swim-hub.app">{t.scan.link}</a>
                      </>
                    )}
                  </small>
                </p>
              ))}
            </div>
            <div className="table" aria-hidden="true" />
            <Hand />
            <svg className="thread" aria-hidden="true" />
          </div>
        </section>

        {/* 6. その他の機能（js/product.js、画面は js/screens.js） */}
        <section id="more" className="app" aria-labelledby="more-h">
          <div className="stage" aria-hidden="true" />
          <div className="visual" aria-hidden="true" />
          <div className="features">
            <article data-show="list" className="long">
              <div className="hold">
                <h2 id="more-h">{t.features.title}</h2>
                <h3>{phrase(t.features.list.title)}</h3>
                <p>{t.features.list.body}</p>
              </div>
            </article>
            <article data-show="goal" className="long">
              <div className="hold">
                <h3>{phrase(t.features.goal.title)}</h3>
                <p>{t.features.goal.body}</p>
                <dl className="kinds">
                  {t.features.goal.kinds.map(([name, example]) => (
                    <div key={name}>
                      <dt>{name}</dt>
                      <dd>{example}</dd>
                    </div>
                  ))}
                </dl>
              </div>
            </article>
            {(["ai", "calendar", "team"] as const).map((show) => (
              <article key={show} data-show={show}>
                <h3>{phrase(t.features[show].title)}</h3>
                <p>{t.features[show].body}</p>
              </article>
            ))}
          </div>
        </section>

        {/* 7. 料金と結び（水面は js/end.js） */}
        <div className="end">
          <div className="tide" aria-hidden="true">
            <canvas className="water" />
          </div>
          <section className="price" id="price" aria-labelledby="price-h">
            <h2 id="price-h">{phrase(t.price.title)}</h2>
            <div className="plans">
              <div>
                <h3>Free</h3>
                <p className="yen">¥0</p>
                <p>{t.price.free}</p>
              </div>
              <div>
                <h3>Premium</h3>
                <p className="yen">
                  ¥500<small>{t.price.perMonth}</small>
                </p>
                <p>{t.price.premium}</p>
              </div>
            </div>
            <p className="aside">
              <Link href="/pricing">{t.price.details}</Link>
            </p>
          </section>

          <section className="wall" aria-labelledby="end-h">
            <div className="inner">
              <h2 id="end-h">
                {t.end.title[0]}
                <br />
                {t.end.title[1]}
              </h2>
              <p>{t.end.body}</p>
              {cta}
              <p className="aside">{t.end.platforms}</p>
            </div>
          </section>
        </div>
      </main>

      <footer>
        <p className="logo">
          <img src="/lp/img/icon.png" alt="" width="26" height="26" />
          <span>SwimHub</span>
        </p>
        <nav aria-label={t.footerNavAria}>
          <Link href="/pricing">{t.footer.pricing}</Link>
          <a href="https://scanner.swim-hub.app">SwimHub Scanner</a>
          <a href="https://timer.swim-hub.app">SwimHub Timer</a>
          <Link href="/terms">{t.footer.terms}</Link>
          <Link href="/privacy">{t.footer.privacy}</Link>
          <Link href="/about">{t.footer.about}</Link>
        </nav>
        {/* 言語を確実に切り替えるため、画面ごと読み込み直す (LanguageSwitcher と同じ) */}
        <nav className="langs" aria-label={t.languageAria}>
          {LOCALE_LABELS.map(({ code, label }) => (
            <a key={code} href={`/${code}`} lang={code} hrefLang={code} aria-current={code === locale ? "page" : undefined}>
              {label}
            </a>
          ))}
        </nav>
      </footer>
    </LpMount>
  );
}

function join(parts: readonly ReactNode[], separator: ReactNode) {
  return parts.map((part, i) => (
    <Fragment key={i}>
      {i > 0 && separator}
      {part}
    </Fragment>
  ));
}

/** 「無料ではじめる」「ログイン」とストアのボタン（はじめと結びの2か所） */
function Cta({ t }: { t: LpCopy }) {
  return (
    <div className="cta">
      <div>
        <Link className="go big" href="/login">
          {t.start}
        </Link>
        <Link className="go big signin" href="/login">
          {t.login}
        </Link>
      </div>
      <div>
        <a className="store" href={t.store.url}>
          <img src={t.store.badge} alt={t.store.alt} width="150" height="50" />
        </a>
        {/* Android 版は未公開なのでリンクにしない。公開したら <a> にして、灰色と「近日公開」を外す */}
        <span className="soon" role="img" aria-label={t.googlePlay.aria}>
          <span>
            <img src={t.googlePlay.badge} alt="" width="646" height="250" />
          </span>
          <small>{t.googlePlay.soon}</small>
        </span>
      </div>
    </div>
  );
}

/** 場面の中の端末。画面は js/ が入れる */
function Hand() {
  return (
    <div className="hand" aria-hidden="true">
      <div className="glass">
        <div className="ui" />
      </div>
    </div>
  );
}
