import React from "react";

import { Link } from "@/i18n/navigation";

export function TermsBodyJa() {
  return (
    <>
          <section>
            <h2 className="text-xl font-semibold text-gray-900 mb-4">1. はじめに</h2>
            <p className="text-gray-700 leading-relaxed">
              本利用規約（以下「本規約」）は、SwimHub（以下「当サービス」）の利用条件を定めるものです。
              当サービスをご利用いただく際は、本規約に同意いただいたものとみなします。
            </p>
          </section>

          <section>
            <h2 className="text-xl font-semibold text-gray-900 mb-4">2. サービスの内容</h2>
            <p className="text-gray-700 leading-relaxed">
              当サービスは、水泳選手の練習記録、大会記録、目標管理などの機能を提供するWebアプリケーションです。
              個人利用およびチーム利用の両方に対応しています。
            </p>
          </section>

          <section>
            <h2 className="text-xl font-semibold text-gray-900 mb-4">3. アカウント登録</h2>
            <p className="text-gray-700 leading-relaxed mb-3">
              当サービスを利用するには、アカウント登録が必要です。登録時には以下を遵守してください：
            </p>
            <ul className="list-disc list-inside space-y-2 text-gray-700 ml-4">
              <li>正確で最新の情報を提供すること</li>
              <li>アカウント情報の管理責任を負うこと</li>
              <li>不正アクセスを防ぐため、パスワードを適切に管理すること</li>
            </ul>
          </section>

          <section>
            <h2 className="text-xl font-semibold text-gray-900 mb-4">4. 利用者の禁止行為</h2>
            <p className="text-gray-700 leading-relaxed mb-3">以下の行為を禁止します：</p>
            <ul className="list-disc list-inside space-y-2 text-gray-700 ml-4">
              <li>法令または公序良俗に違反する行為</li>
              <li>犯罪行為に関連する行為</li>
              <li>
                当サービスの内容等、当サービスの利用に関する一切の情報を無断で複製、転載、改変等すること
              </li>
              <li>
                当サービスまたは他の利用者のサーバーまたはネットワークの機能を破壊したり、妨害したりする行為
              </li>
              <li>当サービスによって得られた情報を商業的に利用する行為</li>
              <li>当サービスの運営を妨害するおそれのある行為</li>
              <li>不正アクセス、不正な方法による情報の取得</li>
              <li>他の利用者に関する個人情報等を収集または蓄積する行為</li>
              <li>不正な目的を持ってサービスを利用する行為</li>
              <li>その他、当サービスが不適切と判断する行為</li>
            </ul>
          </section>

          <section>
            <h2 className="text-xl font-semibold text-gray-900 mb-4">5. 知的財産権</h2>
            <p className="text-gray-700 leading-relaxed">
              当サービスに関する知的財産権は、当サービス提供者または正当な権利者に帰属します。
              ユーザーが投稿したコンテンツに関する知的財産権は、ユーザーに帰属しますが、
              当サービスは、当サービスの提供、改善、宣伝のために、ユーザーが投稿したコンテンツを使用できるものとします。
            </p>
          </section>

          <section>
            <h2 className="text-xl font-semibold text-gray-900 mb-4">
              6. 有料プラン（サブスクリプション）
            </h2>
            <p className="text-gray-700 leading-relaxed mb-3">
              当サービスでは、追加機能を利用できる有料プラン（以下「プレミアムプラン」）を提供しています。
            </p>
            <ul className="list-disc list-inside space-y-2 text-gray-700 ml-4">
              <li>
                プレミアムプランの料金は、月額プラン（¥500/月）および年額プラン（¥5,000/年）です。料金は変更される場合があり、変更時は事前に通知いたします。
              </li>
              <li>
                サブスクリプションは、現在の期間が終了する少なくとも24時間前にキャンセルしない限り、同じ条件で自動的に更新されます。
              </li>
              <li>
                初回登録時には7日間の無料トライアル期間が設けられます。トライアル期間中にキャンセルしない場合、トライアル終了後に自動的に課金が開始されます。
              </li>
              <li>
                Web経由でのお支払いにはStripeを使用し、モバイルアプリでのお支払いにはApple App Store
                / Google Playのアプリ内課金（RevenueCat経由）を使用します。
              </li>
              <li>
                解約はいつでも可能です。Web経由の場合はStripeカスタマーポータルから、モバイルの場合は各ストアのサブスクリプション管理画面から行えます。解約後も、現在の課金期間が終了するまでプレミアム機能をご利用いただけます。
              </li>
              <li>
                返金については、各決済プラットフォーム（Stripe、Apple App Store、Google
                Play）のポリシーに準じます。
              </li>
            </ul>
          </section>

          <section>
            <h2 className="text-xl font-semibold text-gray-900 mb-4">7. 外部AIアプリとの連携</h2>
            <p className="text-gray-700 leading-relaxed mb-3">
              当サービスは、Claude（Anthropic）、ChatGPT（OpenAI）などのAIアプリから、ご本人のデータを読み書きできる連携機能を提供しています。使い方は
              <Link href="/ai" className="text-blue-600 hover:text-blue-800 underline">
                AI連携のページ
              </Link>
              をご覧ください。
            </p>
            <ul className="list-disc list-inside space-y-2 text-gray-700 ml-4">
              <li>この連携は任意の機能です。連携先のAIアプリには、各社の規約が別に適用されます。</li>
              <li>
                AIは、タイムや種目などを読み違えることがあります。AIアプリを通じて登録・修正・削除した内容は、ユーザーご自身がSwimHubで確かめてください。
              </li>
              <li>
                AIアプリを通じた登録・修正・削除は、ユーザー本人の操作として扱います。無料プランの上限は、アプリでの操作と同じです。
              </li>
              <li>
                過度な呼び出しは制限します（1分あたり30回、1日あたり500回）。
              </li>
              <li>
                不正な利用や、他の利用者のデータへのアクセスを試みることは禁止します。
              </li>
            </ul>
          </section>

          <section>
            <h2 className="text-xl font-semibold text-gray-900 mb-4">8. 免責事項</h2>
            <p className="text-gray-700 leading-relaxed mb-3">
              当サービスは、以下の事項について一切の責任を負いません：
            </p>
            <ul className="list-disc list-inside space-y-2 text-gray-700 ml-4">
              <li>
                当サービスに起因してユーザーに生じたあらゆる損害について一切の責任を負いません
              </li>
              <li>
                当サービスが提供する情報の正確性、完全性、有用性、適時性、信頼性等について一切保証しません
              </li>
              <li>当サービスに起因してユーザーに生じた損害について、一切の責任を負いません</li>
              <li>
                当サービスの中断、停止、終了、利用不能、またはデータの消失等により生じた損害について、一切の責任を負いません
              </li>
            </ul>
          </section>

          <section>
            <h2 className="text-xl font-semibold text-gray-900 mb-4">9. サービスの変更・終了</h2>
            <p className="text-gray-700 leading-relaxed">
              当サービスは、ユーザーへの事前通知なく、サービスの内容を変更し、または提供を終了することができるものとします。
              当サービスがサービスを終了する場合、可能な限り事前に通知いたします。
            </p>
          </section>

          <section>
            <h2 className="text-xl font-semibold text-gray-900 mb-4">10. 規約の変更</h2>
            <p className="text-gray-700 leading-relaxed">
              当サービスは、必要に応じて、本規約を変更することができるものとします。
              変更後の規約は、当サービス上に掲載した時点で効力を生じるものとします。
              重要な変更がある場合は、サービス内で通知いたします。
            </p>
          </section>

          <section>
            <h2 className="text-xl font-semibold text-gray-900 mb-4">11. 準拠法・管轄裁判所</h2>
            <p className="text-gray-700 leading-relaxed">
              本規約の解釈にあたっては、日本法を準拠法とします。
              本規約に起因しまたは関連する一切の紛争については、当サービス提供者の所在地を管轄する裁判所を専属的合意管轄とします。
            </p>
          </section>

          <section>
            <h2 className="text-xl font-semibold text-gray-900 mb-4">12. お問い合わせ</h2>
            <p className="text-gray-700 leading-relaxed">
              本規約に関するご質問やご意見がございましたら、
              <Link href="/contact" className="text-blue-600 hover:text-blue-800 underline">
                お問い合わせページ
              </Link>
              よりご連絡ください。
            </p>
          </section>
    </>
  );
}
