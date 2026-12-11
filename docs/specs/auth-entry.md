# ログインと新規登録の入口を1画面にまとめる (3アプリ × web・mobile)

Sprint Contract。2026-12-10 作成。対象は swim-hub・swimhub-scanner・swimhub-timer の web と mobile の6面。
ブランチは3リポとも `ryuuhei0729/unify-auth-entry`、worktree は `~/SwimHub/.worktrees/unify-auth/<repo>`。

以下、S = swim-hub、SC = swimhub-scanner、T = swimhub-timer。

## 1. ユーザーが決めたこと (2026-12-10)

1. 入口は1画面。Apple・Google は「〜で続ける」とし、新規登録とログインを利用者に選ばせない
2. メールは入口に「メールアドレスで続ける」を1つ置き、押した先の1画面の上部で「ログイン / 新規登録」を切り替える。最初に開くのはログイン。切り替えてもメールアドレスは残す
3. 入口のタイトルはアプリ名だけ (「SwimHub」「SwimHub Scanner」「SwimHub Timer」)。「アカウント作成」「ログイン」という題やサブタイトルは出さない (2026-12-11 に「へようこそ」を外した)
4. 規約とプライバシーポリシーへの同意文と「直近で利用」ラベルは入口に置く
5. 「アカウントをお持ちの方は ログイン」「お持ちでない方は 新規登録」の行き来は無くす
6. メールを先に入力させて登録済みかで自動で振り分けることはしない
7. 登録済みのメールで新規登録したら、6面とも「既に登録されています」と出す (S の #96 の方針に3アプリを揃える)
8. S mobile の Welcome 画面を入口に作り替える (GetStarted・LoginMethod は消す)
9. SC web・T web にパスワード再設定を実装する
10. 3アプリの web と mobile を揃える

## 2. 画面の仕様 (6面共通)

### 2-1. 入口

上から順に:

1. アプリのアイコン (今その面にあるもの。S web は今も無いので足さない)
2. タイトル「SwimHub」「SwimHub Scanner」「SwimHub Timer」(i18n の `common.appName` と同じ正式名。訳さない。「SH Scanner」などの略称は使わない)
3. 「1つのアカウントで、SwimHub・Scanner・Timer すべてのアプリをご利用いただけます」(6面とも出す)
4. アプリ固有の案内 (T mobile の計測依頼の案内とキャンセル)
5. エラー表示 (今の各面の出し方のまま)
6. ボタン3つ。並びは **Apple → Google → メール** で6面とも同じ。文言は「Appleで続ける」「Googleで続ける」「メールアドレスで続ける」
   - 「直近で利用」ラベルは該当するボタン1つにだけ付け、読み上げラベルにも含める
   - Apple ボタンを出す条件は今のまま (SC・T の mobile は iOS だけ、S mobile は iOS と Android、web は常時)
   - 1つの処理中は他のボタンを押せない
7. 規約とプライバシーポリシーへの同意文

戻るボタンは、戻り先があるときだけ出す (mobile。T の「常に出す」は直す)。

### 2-2. メール画面

- タイトル「メールアドレスで続ける」と、戻るボタン (入口へ)
- 上部に「ログイン | 新規登録」の切り替え。最初はログイン。読み上げはタブとして扱う (web は `role="tablist"`・`role="tab"`・`aria-selected`、mobile は `accessibilityRole="tab"`・`accessibilityState.selected`)
- 切り替えたとき: メールアドレスは残す。パスワードとエラー表示は消す
- ログイン側: メール・パスワード・「パスワードをお忘れですか？」・送信「ログイン」。項目と検証は今のログインと同じ
- 新規登録側: 項目と検証は今の新規登録と同じ (S は名前・性別・生年月日・メール・パスワード、SC・T は名前・メール・パスワード)。パスワードの条件は今の一覧表示 (6文字以上・大文字・小文字・数字・記号) のまま。送信「アカウントを作成」。下に規約の同意文
  - モックの「8文字以上」は誤り。パスワードの規則は変えない
- 確認メールを送った後: 「確認メールを送りました」の案内と「ログインに戻る」を出し、押すとログイン側がメールアドレス入力済みで開く
- 登録済みのメールで新規登録: 「このメールアドレスは既に登録されています」と出す (6面)。SC web・T web は Supabase の応答の `identities` が空であることで判定する (S web の `AuthProvider` と同じ判定)。T mobile は文言を直す
- 未確認のメールでログインしたときの表示は、今の各面のまま (今回は揃えない)

### 2-3. パスワード再設定 (SC web・T web に新設)

S web の構成に合わせる。

- `/[locale]/reset-password`: メールアドレスを入力して再設定メールを送る。メール画面のログイン側の「パスワードをお忘れですか？」から来る。入力済みのメールアドレスは引き継ぐ
- 送信後は、登録の有無にかかわらず同じ「メールを送りました」を出す
- メールのリンクは `/api/auth/callback` を通り、`type=recovery` なら `/[locale]/update-password` へ送る
- `/[locale]/update-password`: 新しいパスワード (今の条件の一覧表示つき) を入力して更新し、ホームへ。recovery のセッションが無い人が開いたら入口へ送る
- 両ページとも noindex。middleware の「ログイン済みなら入口からホームへ」の対象に `update-password` を入れない

## 3. 面ごとの変更

| 面 | 入口 | メール画面 | 消す | 付け替える参照 |
|---|---|---|---|---|
| SC mobile | `(auth)/get-started` を作り替え | `(auth)/email` (新規) | `login-method`・`email-login`・`email-signup` | `(auth)/_layout`・`paywall`・`reset-password` の戻り先・Maestro |
| T mobile | `(auth)/get-started` を作り替え (計測依頼の案内は残す) | `(auth)/email` (新規) | `login-method`・`email-login`・`email-signup` | `(auth)/_layout`・`forgot-password` の戻り先・Maestro |
| S mobile | `Welcome` を作り替え | `EmailAuth` (新規。中身は今の `LoginForm`・`SignupForm`) | `GetStarted`・`LoginMethod`・`EmailLogin`・`EmailSignup` | `AuthStack`・`navigation/types`・Maestro |
| SC web | `/[locale]/login` | `/[locale]/login/email` (新規・noindex) | `LoginForm` の中の切り替え | middleware・sitemap。`redirect_to` を入口からメール画面へ引き継ぐ |
| T web | `/[locale]/login` | `/[locale]/login/email` (新規・noindex) | login ページの中の切り替え | middleware |
| S web | `/login` | `/login/email` (ログインと新規登録の切り替えを持つ) | `/signup`・`/signup/email` のページ本体 | middleware・sitemap・LP と pricing のリンク・E2E |

S web の古い URL:

- `/signup` は `/login` へ、`/signup/email` は `/login/email?mode=signup` へ、クエリを保って恒久リダイレクトする (5ロケールとも)
- `?mode=signup` で来たときだけ、メール画面を新規登録側で開く。それ以外は必ずログイン側
- sitemap から `/signup` を外す。LP・pricing・ナビの `/signup` へのリンクは `/login` に書き換える (文言は変えない)
- `redirect_to` は、入口 → メール画面 → 両方の側 → 戻る、の全てで引き継ぐ
- 登録直後でメール未確認のセッションがある人を、入口が `/onboarding` やダッシュボードへ誤って送らない (今の `signup/page.tsx` の分岐を残す)

## 4. i18n

5ロケール (ja・en・zh・ko・de) に、3リポで同じ名前のキーを足す。S は `packages/shared/messages/*.json`、SC・T は `packages/i18n/src/locales/*.ts`。

- `auth.entry.title`・`withApple`・`withGoogle`・`withEmail`・`crossAppNotice`
- `auth.emailAuth.title`・`tabLogin`・`tabSignup`・`submitLogin`・`submitSignup`・`backToLogin`
- 「直近で利用」は今のキーをそのまま使う
- タイトルは変数を使わず、アプリごとに文字列を書く (補間の記法が S と SC・T で違う)
- SC web・T web の再設定の文言 (`auth.resetPassword.*`・`auth.updatePassword.*`)。mobile に同じ意味のキーがあれば使い回す
- 使わなくなったキーは、全ての参照を外した後に、使用ゼロを grep で確かめて消す

## 5. 成功条件

各面で、利用者の操作と結果として確かめる。

1. 未ログインで開くと入口が出る。タイトルはアプリ名だけで、「アカウント作成」「ログイン」の題と、行き来のリンクは無い
2. 入口のボタンは Apple → Google → メールの順で、文言は「〜で続ける」
3. Apple・Google を押すと、アカウントがあればログイン、無ければ作成されて中に入る (処理は今と同じ関数を呼ぶ)
4. 「メールアドレスで続ける」でメール画面がログイン側で開く
5. メールアドレスを入れて切り替えると、メールアドレスは残り、パスワードとエラーは消える
6. ログイン側: 正しい組でログインできる。空入力・形式違い・誤った組・通信エラーで、今と同じメッセージが出て、もう一度押せる
7. 新規登録側: 今と同じ項目と検証。送信すると確認メールの案内が出て、「ログインに戻る」でログイン側がメールアドレス入力済みで開く
8. 登録済みのメールで新規登録すると、6面とも「既に登録されています」と出る
9. 入口に同意文がある。新規登録側にもある
10. 「直近で利用」は、前回使った手段のボタン1つにだけ付く
11. T mobile: SwimHub からの計測依頼を未ログインで受けると、入口に案内とキャンセルが出る。キャンセルで SwimHub に戻る。ログインするとホームに依頼が出る
12. mobile: メール画面から入口へ戻れる。入口は、戻り先が無いときは戻るボタンを出さない
13. web: `/login/email` からブラウザの戻るで `/login` に戻る。ログイン済みで入口・メール画面に来るとホーム (S はダッシュボード) へ送られる
14. S web・SC web: `redirect_to` 付きで入口に来て、Apple・Google・メールのどれでログインしても、その先に着く
15. S web: `/signup`・`/signup/email` が5ロケールで `/login`・`/login/email?mode=signup` に恒久リダイレクトされる。sitemap に `/signup` が無い
16. SC web・T web: メール画面から再設定メールを送れる。メールのリンクから新しいパスワードを設定でき、そのパスワードでログインできる。recovery のセッションが無いまま `update-password` を開くと入口へ送られる
17. 既存の導線が今と同じに動く: mobile のパスワード再設定、メール確認・再設定・OAuth の deep link、S web の保護者アカウントの案内、S の登録後のオンボーディング
18. 未ログインのまま (app) に入れない (SC・T mobile の認証ゲートのテストが今のまま通る)
19. 5ロケールで、足したキーが全て訳されている。消したキーへの参照が残っていない
20. 3リポで型チェック・lint・テストが通る。S web の E2E、3アプリの Maestro の login subflow が新しい入口で通る

## 6. スコープ外

- 未確認のメールでログインしたときの表示の統一
- パスワードの規則の変更
- T web への `redirect_to` の対応
- Android での Apple ボタンの有無の変更 (SC・T)
- S の新規登録から性別・生年月日を外すこと
- LP の文言の変更 (リンク先だけ変える)
- `@ryuuhei0729/swimhub-oauth` の変更 (各リポの中で完結させる)
- DB・RLS・migration・Supabase の設定 (変更なし)
- ストアのスクリーンショットの撮り直し、S web のガイド画像の差し替え
- 使われていない `AuthUI`・`EmbeddedLoginScreen`・`AuthGuard` の整理

## 7. 進め方

- リポごとに QA (テスト) → Developer (web・mobile) → QA (実機検証) → Reviewer
- 各リポで、i18n キーの追加を最初に入れる。キーの削除は最後
- 順序: SC mobile (基準の実装) → T mobile → SC web・T web → S mobile → S web
- PR は3本 (リポごと)。mobile は OTA で TestFlight に配れる (ネイティブの変更なし)
- mobile の見た目は、iOS シミュレータ (iPhone 18 Pro Max) で入口とメール画面の両側を撮って確かめる
