import { Link } from "@/i18n/navigation";

import JaLpMount from "./JaLpMount";
import "./site.css";

const APP_STORE_URL = "https://apps.apple.com/us/app/swimhub/id6756808731/";

/**
 * 日本語のトップページ (LP)。ほかの言語は page.tsx の旧 LP を使う。
 *
 * ビルド不要の静的サイトとして作られた LP の index.html を、そのまま JSX に移したもの。
 * - 動きは js/ (場面ごとに1ファイル)、見た目は site.css。画像とフォントは public/lp/
 * - 空の .ui .got .paper .table .marks1 .thread .visual には、js/ が起動時に中身を入れる
 * - フォント (public/lp/fonts) は使う文字だけを抜き出してある。文言を変えたら作り直す
 *   (作り直す tools/fonts.py と、画像を作る render/ は、元の静的サイトの側にあり、このリポジトリには無い)
 */
export default function JaLp() {
  return (
    <JaLpMount>
      <link
        rel="preload"
        href="/lp/fonts/kaku-400.woff2"
        as="font"
        type="font/woff2"
        crossOrigin="anonymous"
      />
      <a className="skip" href="#more">
        場面をとばして機能一覧を見る
      </a>

      <header className="bar">
        <a className="logo" href="#top" aria-label="SwimHub トップへ">
          <img src="/lp/img/icon.png" alt="" width="30" height="30" />
          <span>SwimHub</span>
        </a>
        <nav aria-label="メイン">
          <a className="quiet" href="#race">
            大会記録
          </a>
          <a className="quiet" href="#proxy">
            代理入力
          </a>
          <a className="quiet" href="#scan">
            Scanner
          </a>
          <a className="quiet" href="#price">
            料金
          </a>
          <Link className="go" href="/login">
            無料ではじめる
          </Link>
        </nav>
      </header>

      <main>
        {/* 1. サービスの紹介（3スクロール。中身は js/intro.js） */}
        <section className="scene intro" id="top" aria-label="SwimHubとは">
          <div className="pin">
            <canvas className="water" aria-hidden="true" />
            <div className="say">
              <div className="on">
                <h1>
                  <span>
                    練習と大会の
                    <wbr />
                    タイムを、
                  </span>
                  <span>ひとつのアプリで。</span>
                </h1>
                <p className="lead">
                  SwimHubは、競泳選手とチームのための
                  <wbr />
                  タイム管理アプリです。
                </p>
                <Cta />
              </div>
              <div>
                <h2>
                  <span>練習のタイムは、</span>
                  <span>1本ごとに。</span>
                </h2>
                <p className="lead">
                  距離、本数、サークル、タグ。
                  <wbr />
                  平均は自動で計算します。
                </p>
              </div>
              <div>
                <h2>
                  <span>大会のタイムは、</span>
                  <span>ラップまで。</span>
                </h2>
                <p className="lead">
                  種目、水路、途中タイム。
                  <wbr />
                  ベストとの差も並びます。
                </p>
              </div>
            </div>
            <div
              className="dev pa"
              role="img"
              aria-label="練習の一覧画面。日付ごとに、メニューと平均タイムとタグが並ぶ"
            >
              <div className="glass">
                <div className="ui" aria-hidden="true" />
              </div>
            </div>
            <div
              className="dev pb"
              role="img"
              aria-label="大会の一覧画面。大会ごとに、種目とタイムとベストとの差が並ぶ"
            >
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
              <h2 id="race-h">大会記録</h2>
              <p>先に、測る距離を並べておく。</p>
              <p>泳ぎを見ながら、通過タイムを打つ。</p>
              <p>ラップは、自動で出る。</p>
              <p>保存すると、ベストも更新。</p>
            </div>
            <div className="marks1" aria-hidden="true" />
            <p className="clk" aria-hidden="true">
              <span>
                {"4レーン　青木"}
                <br />
                50m 自由形
              </span>
              <b>0.00</b>
            </p>
            <Hand />
            <ul className="got" aria-hidden="true" />
            <svg className="thread" aria-hidden="true" />
          </div>
        </section>

        {/* 3. 練習をチームの代理入力で記録する（js/relay.js） */}
        <section className="scene relay" id="proxy" aria-labelledby="relay-h">
          <div className="pin">
            <div className="say">
              <h2 id="relay-h">代理入力</h2>
              <p>練習のあと。手元には、全員分のタイム。</p>
              <p>メニューをつくるのは、一度だけ。</p>
              <p>「7.6」と打てば、47.6。</p>
              <p>まとめて、ひとつの保存で。</p>
              <p>帰り道には、自分の練習記録になっている。</p>
            </div>
            <div className="clip" aria-hidden="true">
              <img src="/lp/img/clip.webp" alt="" width="1300" height="1360" loading="lazy" />
              <div className="paper" />
            </div>
            <Hand />
            <ul className="got" aria-hidden="true" />
            <svg className="thread" aria-hidden="true" />
          </div>
        </section>

        {/* 4. 紙の記録表を撮って読み取る（js/scan.js） */}
        <section className="scene scan" id="scan" aria-labelledby="scan-h">
          <div className="pin">
            <div className="say">
              <h2 id="scan-h">SwimHub Scanner</h2>
              <p>記録は、紙に書く派でも。</p>
              <p>撮るだけでいい。</p>
              <p>手書きの数字を、AIが読み取る。</p>
              <p>そのまま、SwimHubの練習記録へ。</p>
            </div>
            <div className="table" aria-hidden="true" />
            <Hand />
            <svg className="thread" aria-hidden="true" />
          </div>
        </section>

        {/* 5. そのほかの機能（js/product.js、画面は js/screens.js） */}
        <section id="more" className="app" aria-labelledby="more-h">
          <div className="stage" aria-hidden="true" />
          <div className="visual" aria-hidden="true" />
          <div className="features">
            <article data-show="list">
              <h2 id="more-h">そのほかの機能</h2>
              <h3>
                絞り込むと、
                <wbr />
                成長が見える。
              </h3>
              <p>
                練習はタグで、大会は種目で。過去のタイムが一覧に並び、1年前の自己ベストからどれだけ速くなったかもわかります。
              </p>
            </article>
            <article data-show="goal">
              <h3>
                目標まで、
                <wbr />
                あと何秒か。
              </h3>
              <p>
                大会と目標タイムを決めると、いまのベストとの差と、残り日数が出ます。途中の目標は、マイルストーンに。
              </p>
            </article>
            <article data-show="ai">
              <h3>
                AIに、
                <wbr />
                自分の記録を聞く。
              </h3>
              <p>
                ClaudeやChatGPTとMCPでつながります。記録の推移を聞くことも、話しかけて練習を登録することもできます。
              </p>
            </article>
            <article data-show="calendar">
              <h3>
                いつもの
                <wbr />
                カレンダーに入る。
              </h3>
              <p>GoogleカレンダーとiPhoneのカレンダーに、練習と大会を自動で同期します。</p>
            </article>
            <article data-show="team">
              <h3>
                出欠もエントリーも、
                <wbr />
                チームで。
              </h3>
              <p>
                メンバーは予定ごとに出欠を回答。管理者は、全員分のエントリーをまとめて登録できます。
              </p>
            </article>
          </div>
        </section>

        {/* 6. 料金と結び（水面は js/end.js） */}
        <div className="end">
          <div className="tide" aria-hidden="true">
            <canvas className="water" />
          </div>
          <section className="price" id="price" aria-labelledby="price-h">
            <h2 id="price-h">
              無料で、
              <wbr />
              始められる。
            </h2>
            <div className="plans">
              <div>
                <h3>Free</h3>
                <p className="yen">¥0</p>
                <p>
                  記録もチーム機能も使えます。途中タイムは1記録に3個、練習タイムは1ログに18個まで。
                </p>
              </div>
              <div>
                <h3>Premium</h3>
                <p className="yen">
                  ¥500<small>／月</small>
                </p>
                <p>タイムの数が無制限に。動画も残せます。年払いは¥5,000。初回は7日間無料。</p>
              </div>
            </div>
            <p className="aside">
              <Link href="/pricing">料金の詳細を見る</Link>
            </p>
          </section>

          <section className="wall" aria-labelledby="end-h">
            <div className="inner">
              <h2 id="end-h">
                記録は、ずっと
                <br />
                あなたのもの。
              </h2>
              <p>チームやコーチが変わっても、自分の記録として残ります。ひとりでも始められます。</p>
              <Cta />
              <p className="aside">iPhoneアプリとブラウザで使えます。Android版は準備中です。</p>
            </div>
          </section>
        </div>
      </main>

      <footer>
        <p className="logo">
          <img src="/lp/img/icon.png" alt="" width="26" height="26" />
          <span>SwimHub</span>
        </p>
        <nav aria-label="フッター">
          <Link href="/pricing">料金プラン</Link>
          <a href="https://scanner.swim-hub.app">SwimHub Scanner</a>
          <a href="https://timer.swim-hub.app">SwimHub Timer</a>
          <Link href="/terms">利用規約</Link>
          <Link href="/privacy">プライバシーポリシー</Link>
          <Link href="/about">運営者情報</Link>
        </nav>
        <p className="fine">
          登場する選手・大会・記録はすべて架空です。背景と小物はCGで制作しています。アプリ画面はサンプルデータです。
        </p>
      </footer>
    </JaLpMount>
  );
}

/** 「無料ではじめる」と App Store のボタン（はじめと結びの2か所） */
function Cta() {
  return (
    <div className="cta">
      <Link className="go big" href="/login">
        無料ではじめる
      </Link>
      <a className="store" href={APP_STORE_URL}>
        <img
          src="/lp/img/app-store-ja.svg"
          alt="App Store からダウンロード"
          width="150"
          height="50"
        />
      </a>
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
