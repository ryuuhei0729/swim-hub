import React from "react";

import { Link } from "@/i18n/navigation";

export function PrivacyBodyJa() {
  return (
    <>
          <section>
            <h2 className="text-xl font-semibold text-gray-900 mb-4">1. はじめに</h2>
            <p className="text-gray-700 leading-relaxed">
              SwimHub（以下「当サービス」）は、ユーザーの個人情報の保護を重要視しています。
              本プライバシーポリシーは、当サービスがどのように個人情報を収集、使用、保護するかについて説明します。
            </p>
          </section>

          <section>
            <h2 className="text-xl font-semibold text-gray-900 mb-4">2. 収集する情報</h2>
            <p className="text-gray-700 leading-relaxed mb-3">
              当サービスは、以下の情報を収集する場合があります：
            </p>
            <ul className="list-disc list-inside space-y-2 text-gray-700 ml-4">
              <li>アカウント登録時に提供される情報（メールアドレス、ユーザー名など）</li>
              <li>練習記録、大会記録、目標などの記録データ</li>
              <li>サービス利用に関するログ情報</li>
              <li>ブラウザやデバイスに関する技術情報</li>
              <li>
                AI アプリ連携をご利用の場合のツール呼び出しの記録（利用者ID、ツール名、連携先のAIアプリ名、成否とエラーの種類、処理時間、日時）。タイムやメモなどの内容は、この記録には保存しません
              </li>
            </ul>
          </section>

          <section>
            <h2 className="text-xl font-semibold text-gray-900 mb-4">3. 情報の使用目的</h2>
            <p className="text-gray-700 leading-relaxed mb-3">
              収集した情報は、以下の目的で使用します：
            </p>
            <ul className="list-disc list-inside space-y-2 text-gray-700 ml-4">
              <li>サービスの提供と運営</li>
              <li>ユーザーサポートの提供</li>
              <li>サービス改善のための分析</li>
              <li>重要な通知や更新情報の送信</li>
            </ul>
          </section>

          <section>
            <h2 className="text-xl font-semibold text-gray-900 mb-4">4. 決済情報の取り扱い</h2>
            <p className="text-gray-700 leading-relaxed mb-3">
              当サービスの有料プラン（プレミアムプラン）をご利用いただく際、決済処理は以下の外部サービスに委託しており、当サービスがクレジットカード番号等の決済情報を直接保存することはありません。
            </p>
            <ul className="list-disc list-inside space-y-2 text-gray-700 ml-4">
              <li>
                <strong>Stripe, Inc.:</strong>{" "}
                Web経由でのサブスクリプション決済処理を委託しています。Stripeは PCI DSS
                に準拠した決済基盤を提供しており、お客様の決済情報はStripeが安全に管理します。詳細は
                <a
                  href="https://stripe.com/privacy"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="text-blue-600 hover:text-blue-800 underline"
                >
                  Stripeのプライバシーポリシー
                </a>
                をご確認ください。
              </li>
              <li>
                <strong>RevenueCat, Inc.:</strong>{" "}
                モバイルアプリでのサブスクリプション管理を委託しています。Apple App Store / Google
                Play経由の課金処理はRevenueCatを通じて行われます。詳細は
                <a
                  href="https://www.revenuecat.com/privacy"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="text-blue-600 hover:text-blue-800 underline"
                >
                  RevenueCatのプライバシーポリシー
                </a>
                をご確認ください。
              </li>
            </ul>
            <p className="text-gray-700 leading-relaxed mt-3">
              当サービスは、サブスクリプションの状態（有効/無効、プラン種別、有効期限等）のみを管理し、決済情報そのものは上記の委託先が管理します。
            </p>
          </section>

          <section>
            <h2 className="text-xl font-semibold text-gray-900 mb-4">5. 情報の共有</h2>
            <p className="text-gray-700 leading-relaxed">
              当サービスは、ユーザーの同意なく、個人情報を第三者に提供することはありません。
              ただし、法的義務がある場合や、サービス提供に必要な限定的な場合（上記の決済処理委託先を含む）を除きます。
            </p>
            <p className="text-gray-700 leading-relaxed mt-3">
              また、ユーザーご自身が「7. 外部AIアプリとの連携」の連携を許可し、AIアプリに指示した範囲で、AIアプリの運営会社に情報が渡る場合があります。
            </p>
          </section>

          <section>
            <h2 className="text-xl font-semibold text-gray-900 mb-4">6. データの保護</h2>
            <p className="text-gray-700 leading-relaxed">
              当サービスは、適切なセキュリティ対策を講じて、ユーザーの個人情報を保護します。
              Supabaseのセキュアなインフラストラクチャを使用し、データの暗号化とアクセス制御を実施しています。
            </p>
          </section>

          <section>
            <h2 className="text-xl font-semibold text-gray-900 mb-4">7. 外部AIアプリとの連携</h2>
            <p className="text-gray-700 leading-relaxed mb-3">
              ユーザーが許可した場合に限り、Claude（Anthropic）、ChatGPT（OpenAI）などのAIアプリから、ご本人のSwimHubのデータを読み書きできます（MCP連携）。詳しい使い方は
              <Link href="/ai" className="text-blue-600 hover:text-blue-800 underline">
                AI連携のページ
              </Link>
              をご覧ください。
            </p>
            <ul className="list-disc list-inside space-y-2 text-gray-700 ml-4">
              <li>
                連携はユーザーの同意で始まります。アカウント設定の「AI と連携」、またはAIアプリの側から、いつでも解除できます。
              </li>
              <li>
                AIアプリに渡すのは、ご本人の練習・大会の記録、ベストタイム、目標です。メールアドレス、生年月日、性別、チームの他のメンバーの記録やプロフィール、パスワードは渡しません。
              </li>
              <li>
                AIアプリの運営会社が受け取った情報の扱いは、各社の規約とプライバシーポリシーに従います。当サービスは、その扱いを管理できません。
              </li>
              <li>
                連携のために、暗号化した認証情報を当サービスの基盤に保存します。アカウント設定の「AI と連携」から解除すると、すぐに削除します。AIアプリの側で解除した場合は、そのアプリがSwimHubに知らせなければ、最後に使ってから30日で失効します。
              </li>
              <li>
                ツール呼び出しの記録（「2. 収集する情報」を参照）は、不具合の調査と利用状況の集計のために使い、90日で削除します。利用回数の制限のために、呼び出し回数も別に数えます。
              </li>
              <li>保護者アカウントと、生年月日から13歳未満と分かる利用者は、連携できません。</li>
            </ul>
          </section>

          <section>
            <h2 className="text-xl font-semibold text-gray-900 mb-4">8. ユーザーの権利</h2>
            <p className="text-gray-700 leading-relaxed mb-3">ユーザーは、以下の権利を有します：</p>
            <ul className="list-disc list-inside space-y-2 text-gray-700 ml-4">
              <li>個人情報へのアクセス</li>
              <li>個人情報の修正・削除</li>
              <li>アカウントの削除</li>
              <li>データのエクスポート</li>
            </ul>
          </section>

          <section>
            <h2 className="text-xl font-semibold text-gray-900 mb-4">9. Cookieの使用</h2>
            <p className="text-gray-700 leading-relaxed">
              当サービスは、サービス提供のためにCookieを使用する場合があります。
              Cookieの使用を希望しない場合は、ブラウザの設定で無効化できます。
            </p>
          </section>

          <section>
            <h2 className="text-xl font-semibold text-gray-900 mb-4">10. お問い合わせ</h2>
            <p className="text-gray-700 leading-relaxed">
              プライバシーポリシーに関するご質問やご意見がございましたら、
              <Link href="/contact" className="text-blue-600 hover:text-blue-800 underline">
                お問い合わせページ
              </Link>
              よりご連絡ください。
            </p>
          </section>

          <section>
            <h2 className="text-xl font-semibold text-gray-900 mb-4">11. 変更について</h2>
            <p className="text-gray-700 leading-relaxed">
              本プライバシーポリシーは、予告なく変更される場合があります。
              重要な変更がある場合は、サービス内で通知いたします。
            </p>
          </section>
    </>
  );
}
