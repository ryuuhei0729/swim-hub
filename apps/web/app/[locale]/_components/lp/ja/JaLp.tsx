import { Link } from "@/i18n/navigation";

import JaLpMount from "./JaLpMount";
import "./site.css";

const APP_STORE_URL = "https://apps.apple.com/jp/app/swimhub/id6756808731/";

/**
 * 日本語のトップページ (LP)。ほかの言語は page.tsx の旧 LP を使う。
 *
 * ビルド不要の静的サイトとして作られた LP の index.html を JSX に移し、文言と画面を直したもの。
 * - 動きは js/ (場面ごとに1ファイル)、見た目は site.css。画像とフォントは public/lp/
 * - 空の .ui .got .paper .table .marks1 .thread .visual には、js/ が起動時に中身を入れる
 * - フォント (public/lp/fonts) は使う文字だけを抜き出してある。文言を変えたら作り直す
 *   (作り直す tools/fonts.py と、画像を作る render/ は、元の静的サイトの側にあり、このリポジトリには無い。
 *   元の fonts.py は全ファイルをつなげてからコメントを消すので、コメントの中の「js/＊.js」などで本文の字まで落ちる。1ファイルずつ消すこと)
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
          <a className="quiet" href="#practice">
            練習記録
          </a>
          <a className="quiet" href="#price">
            料金
          </a>
          <a className="quiet" href="#more">
            その他の機能
          </a>
          <Link className="go signin" href="/login">
            ログイン
          </Link>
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
                  <span>個人でもチームでも、</span>
                  <span>水泳の記録管理を</span>
                  <span>これひとつで。</span>
                </h1>
                <p className="lead">
                  <span>練習記録・大会記録・代理入力、</span>
                  <span>エントリー収集までまとめて管理。</span>
                  <span>スマホでもブラウザでも、</span>
                  <span>すぐに始められます。</span>
                </p>
                <Cta />
              </div>
              <div>
                <h2>
                  <span>練習のタイムも、</span>
                  <span>1本ずつ全て管理。</span>
                </h2>
                <p className="lead">
                  <span>距離、本数、サークル、種目、タグ。</span>
                  <br />
                  <span>最速や平均は自動で計算します。</span>
                </p>
              </div>
              <div>
                <h2>
                  <span>大会のタイムは、</span>
                  <span>ラップまで。</span>
                </h2>
                <p className="lead">
                  <span>種目、水路、途中タイム。</span>
                  <br />
                  <span>ラップタイムやベストとの差も</span>
                  <span>自動で計算します。</span>
                </p>
              </div>
            </div>
            <div
              className="dev pa"
              role="img"
              aria-label="練習の詳細画面。一覧でメニューを押すと、1本ごとのタイムと、セットごとの平均、全体の最速と平均が出る"
            >
              <div className="glass">
                <div className="ui" aria-hidden="true" />
              </div>
            </div>
            <div
              className="dev pb"
              role="img"
              aria-label="大会の詳細画面。一覧で種目を押すと、タイムとベストとの差、距離ごとの途中タイムとラップが出る"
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
              <h2 id="race-h">大会記録の入力イメージ</h2>
              <p>泳ぎを見ながら、通過タイムを入力。</p>
              <p>ラップタイムは自動で計算。</p>
              <p>ベストタイム表も自動で更新。</p>
            </div>
            <div className="marks1" aria-hidden="true" />
            <div className="clk" aria-hidden="true">
              <div className="watch">
                <img src="/lp/img/watch.webp" alt="" width="640" height="890" loading="lazy" />
                <svg className="lcd" viewBox="-4 -6 55 32" />
              </div>
              <p>
                4レーン
                <br />
                50m 自由形
              </p>
            </div>
            <Hand />
            <ul className="got" aria-hidden="true" />
            <svg className="thread" aria-hidden="true" />
          </div>
        </section>

        {/* 3. 練習記録（js/product.js、画面は js/typing.js と js/screens.js）。
            .long は長い見出し。.hold を留めている間のスクロールで、右の画面が動く */}
        <section id="practice" className="app" aria-labelledby="practice-h">
          <div className="stage" aria-hidden="true" />
          <div className="visual" aria-hidden="true" />
          <div className="features">
            <article data-show="type" className="long">
              <div className="hold">
                <h2 id="practice-h">練習記録の入力イメージ</h2>
                <h3>
                  <span>2本目以降は</span>
                  <span>「78」と打つだけで、</span>
                  <span>47.8秒に。</span>
                </h3>
                <p>
                  1本目に48.2秒と入れると、2本目には十の位の「4」が先に入っています。あとは「78」と打つだけ。小数点も自動で付きます。
                </p>
              </div>
            </article>
            <article data-show="pick">
              <h3>
                記録するのは、
                <wbr />
                追いたい練習だけ。
              </h3>
              <p>
                メニューを全部入力する必要はありません。アップやダウン、ドリルは省いて、タイムの変化を追いたいメニューだけを記録するのがおすすめです。
              </p>
            </article>
            <article data-show="photo">
              <h3>
                練習メニューは、
                <wbr />
                画像で残せる。
              </h3>
              <p>
                紙やホワイトボードのメニューは、撮って練習に添付。その日の全体の流れは画像で、追いたいタイムは数字で残せます。1回の練習に3枚まで、無料で使えます。
              </p>
            </article>
          </div>
        </section>

        {/* 4. 練習をチームの代理入力で記録する（js/relay.js） */}
        <section className="scene relay" id="proxy" aria-labelledby="relay-h">
          <div className="pin">
            <div className="say">
              <h2 id="relay-h">チーム管理：代理入力のイメージ</h2>
              <p>
                コーチやマネージャーが
                <wbr />
                代理で記録を入力。
              </p>
              <p>まとめて、ひとつの保存で。</p>
              <p>
                記録は、各選手の
                <wbr />
                アカウントと同期。
                <small>
                  代理で入力した記録が、
                  <wbr />
                  選手それぞれの練習記録として残ります。
                </small>
              </p>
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

        {/* 5. 紙の記録表を撮って読み取る（js/scan.js） */}
        <section className="scene scan" id="scan" aria-labelledby="scan-h">
          <div className="pin">
            <div className="say">
              <h2 id="scan-h">
                <img src="/lp/img/scanner.webp" alt="" width="96" height="96" />
                <span>SwimHub Scanner</span>
                <em>別アプリ</em>
              </h2>
              <p>
                紙に書いた記録でも。
                <small>
                  手書きの記録表をデータにする、
                  <wbr />
                  SwimHubとは別の専用アプリです。
                </small>
              </p>
              <p>
                撮るだけでいい。
                <small>
                  SwimHub Scannerを開いて、
                  <wbr />
                  スマホで記録表を撮ります。
                </small>
              </p>
              <p>
                手書きの数字を、AIが読み取る。
                <small>
                  選手の名前とタイムが表になり、
                  <wbr />
                  平均も自動で計算されます。
                </small>
              </p>
              <p>
                そのまま、
                <wbr />
                SwimHubの練習記録へ。
                <small>
                  結果をSwimHubに送って、
                  <wbr />
                  チームや自分の練習に取り込めます。
                  <wbr />
                  <a href="https://scanner.swim-hub.app">SwimHub Scannerを見る</a>
                </small>
              </p>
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
                <h2 id="more-h">その他の機能</h2>
                <h3>
                  絞り込むと、
                  <wbr />
                  成長が見える。
                </h3>
                <p>
                  練習はタグで、大会は種目で。過去のタイムが日付順に並び、自己ベストと、大会ごとに縮めたタイムがひと目でわかります。
                </p>
              </div>
            </article>
            <article data-show="goal" className="long">
              <div className="hold">
                <h3>
                  目標まで、
                  <wbr />
                  あと何秒か。
                </h3>
                <p>
                  大会と目標タイムを決めると、ベストとの差と残り日数が出ます。そこまでの途中の目標は、3つの形から選べます。
                </p>
                <dl className="kinds">
                  <div>
                    <dt>練習タイム</dt>
                    <dd>50m × 6本 × 3セットを平均33秒50で</dd>
                  </div>
                  <div>
                    <dt>サークル</dt>
                    <dd>100m × 8本を1分30秒サークルで</dd>
                  </div>
                  <div>
                    <dt>カスタム</dt>
                    <dd>ベンチプレス60kg × 5回など、自由に</dd>
                  </div>
                </dl>
              </div>
            </article>
            <article data-show="ai">
              <h3>
                使っているAIから、
                <wbr />
                SwimHubに
                <wbr />
                アクセス。
              </h3>
              <p>
                普段お使いのClaudeやChatGPTを、MCPでSwimHubにつなげます。記録の推移を聞くことも、話しかけて練習を登録することもできます。
              </p>
            </article>
            <article data-show="calendar">
              <h3>
                普段使ってる
                <wbr />
                カレンダーと同期。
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

        {/* 7. 料金と結び（水面は js/end.js） */}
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
      </footer>
    </JaLpMount>
  );
}

/** 「無料ではじめる」「ログイン」とストアのボタン（はじめと結びの2か所） */
function Cta() {
  return (
    <div className="cta">
      <div>
        <Link className="go big" href="/login">
          無料ではじめる
        </Link>
        <Link className="go big signin" href="/login">
          ログイン
        </Link>
      </div>
      <div>
        <a className="store" href={APP_STORE_URL}>
          <img
            src="/lp/img/app-store-ja.svg"
            alt="App Store からダウンロード"
            width="150"
            height="50"
          />
        </a>
        {/* Android 版は未公開なのでリンクにしない。公開したら <a> にして、灰色と Coming soon を外す */}
        <span className="soon" role="img" aria-label="Google Play（近日公開）">
          <span>
            <img src="/badges/google-play-ja.png" alt="" width="646" height="250" />
          </span>
          <small>Coming soon</small>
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
