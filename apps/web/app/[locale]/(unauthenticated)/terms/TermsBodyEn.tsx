import React from "react";

import { Link } from "@/i18n/navigation";

export function TermsBodyEn() {
  return (
    <>
      <section>
        <h2 className="text-xl font-semibold text-gray-900 mb-4">1. Introduction</h2>
        <p className="text-gray-700 leading-relaxed">
          These Terms of Service (the &quot;Terms&quot;) set out the conditions for using SwimHub
          (the &quot;Service&quot;). By using the Service, you are deemed to have agreed to these
          Terms.
        </p>
      </section>

      <section>
        <h2 className="text-xl font-semibold text-gray-900 mb-4">2. About the Service</h2>
        <p className="text-gray-700 leading-relaxed">
          The Service is a web application that provides features for swimmers such as practice
          records, competition records, and goal management. It supports both individual and team
          use.
        </p>
      </section>

      <section>
        <h2 className="text-xl font-semibold text-gray-900 mb-4">3. Account Registration</h2>
        <p className="text-gray-700 leading-relaxed mb-3">
          You must register an account to use the Service. When registering, please observe the
          following:
        </p>
        <ul className="list-disc list-inside space-y-2 text-gray-700 ml-4">
          <li>Provide accurate and up-to-date information</li>
          <li>Take responsibility for managing your account information</li>
          <li>Manage your password appropriately to prevent unauthorized access</li>
        </ul>
      </section>

      <section>
        <h2 className="text-xl font-semibold text-gray-900 mb-4">4. Prohibited Acts</h2>
        <p className="text-gray-700 leading-relaxed mb-3">The following acts are prohibited:</p>
        <ul className="list-disc list-inside space-y-2 text-gray-700 ml-4">
          <li>Acts that violate laws or public order and morals</li>
          <li>Acts related to criminal activity</li>
          <li>
            Copying, reproducing, or modifying without permission the content of the Service or any
            information related to its use
          </li>
          <li>
            Acts that destroy or interfere with the functions of the servers or networks of the
            Service or other users
          </li>
          <li>Commercial use of information obtained through the Service</li>
          <li>Acts that may interfere with the operation of the Service</li>
          <li>Unauthorized access or obtaining information by improper means</li>
          <li>Collecting or accumulating personal information about other users</li>
          <li>Using the Service for an improper purpose</li>
          <li>Any other act that the Service deems inappropriate</li>
        </ul>
      </section>

      <section>
        <h2 className="text-xl font-semibold text-gray-900 mb-4">5. Intellectual Property</h2>
        <p className="text-gray-700 leading-relaxed">
          Intellectual property rights relating to the Service belong to the provider of the Service
          or the rightful owners. Intellectual property rights in content posted by users belong to
          the users, but the Service may use user-posted content to provide, improve, and promote
          the Service.
        </p>
      </section>

      <section>
        <h2 className="text-xl font-semibold text-gray-900 mb-4">
          6. Paid Plan (Subscription)
        </h2>
        <p className="text-gray-700 leading-relaxed mb-3">
          The Service offers a paid plan with additional features (the &quot;Premium plan&quot;).
        </p>
        <ul className="list-disc list-inside space-y-2 text-gray-700 ml-4">
          <li>
            The Premium plan costs ¥500 per month or ¥5,000 per year. Prices may change, and we will
            notify you in advance of any change.
          </li>
          <li>
            Subscriptions renew automatically on the same terms unless canceled at least 24 hours
            before the end of the current period.
          </li>
          <li>
            A 7-day free trial is offered on first registration. If you do not cancel during the
            trial, billing starts automatically when the trial ends.
          </li>
          <li>
            Payments on the web use Stripe. Payments in the mobile apps use in-app purchases through
            the Apple App Store or Google Play (via RevenueCat).
          </li>
          <li>
            You can cancel at any time. On the web, cancel from the Stripe customer portal; on
            mobile, cancel from the subscription management screen of each store. After
            cancellation you can keep using Premium features until the end of the current billing
            period.
          </li>
          <li>
            Refunds follow the policies of each payment platform (Stripe, Apple App Store, Google
            Play).
          </li>
        </ul>
      </section>

      <section>
        <h2 className="text-xl font-semibold text-gray-900 mb-4">
          7. Integration with External AI Apps
        </h2>
        <p className="text-gray-700 leading-relaxed mb-3">
          The Service offers an integration that lets AI apps such as Claude (Anthropic) and ChatGPT
          (OpenAI) read and write your own data. See the{" "}
          <Link href="/ai" className="text-blue-600 hover:text-blue-800 underline">
            AI integration page
          </Link>{" "}
          for how to use it.
        </p>
        <ul className="list-disc list-inside space-y-2 text-gray-700 ml-4">
          <li>
            This integration is optional. The terms of each AI app you connect apply separately to
            your use of that app.
          </li>
          <li>
            AI may misread information such as times and events. Please check in SwimHub yourself
            anything that was added, changed, or deleted through an AI app.
          </li>
          <li>
            Adding, changing, or deleting data through an AI app is treated as your own operation.
            The limits of the free plan are the same as in the app.
          </li>
          <li>
            Excessive calls are limited (30 calls per minute and 500 calls per day).
          </li>
          <li>
            Improper use, and attempting to access other users&apos; data, is prohibited.
          </li>
        </ul>
      </section>

      <section>
        <h2 className="text-xl font-semibold text-gray-900 mb-4">8. Disclaimer</h2>
        <p className="text-gray-700 leading-relaxed mb-3">
          The Service accepts no responsibility whatsoever for the following:
        </p>
        <ul className="list-disc list-inside space-y-2 text-gray-700 ml-4">
          <li>Any damage to users arising from the Service</li>
          <li>
            The accuracy, completeness, usefulness, timeliness, or reliability of information
            provided by the Service, none of which is guaranteed
          </li>
          <li>Any loss to users arising from the Service</li>
          <li>
            Damage caused by interruption, suspension, termination, or unavailability of the
            Service, or by loss of data
          </li>
        </ul>
      </section>

      <section>
        <h2 className="text-xl font-semibold text-gray-900 mb-4">
          9. Changes to and Termination of the Service
        </h2>
        <p className="text-gray-700 leading-relaxed">
          The Service may change its content or end its provision without prior notice to users. If
          the Service is to be terminated, we will notify you in advance where possible.
        </p>
      </section>

      <section>
        <h2 className="text-xl font-semibold text-gray-900 mb-4">10. Changes to the Terms</h2>
        <p className="text-gray-700 leading-relaxed">
          The Service may change these Terms as necessary. The revised Terms take effect when they
          are posted on the Service. If there is an important change, we will notify you within the
          Service.
        </p>
      </section>

      <section>
        <h2 className="text-xl font-semibold text-gray-900 mb-4">
          11. Governing Law and Jurisdiction
        </h2>
        <p className="text-gray-700 leading-relaxed">
          These Terms are governed by the laws of Japan. Any dispute arising out of or related to
          these Terms is subject to the exclusive jurisdiction of the court having jurisdiction over
          the location of the Service provider.
        </p>
      </section>

      <section>
        <h2 className="text-xl font-semibold text-gray-900 mb-4">12. Contact</h2>
        <p className="text-gray-700 leading-relaxed">
          If you have any questions or comments about these Terms, please contact us through the{" "}
          <Link href="/contact" className="text-blue-600 hover:text-blue-800 underline">
            contact page
          </Link>
          .
        </p>
      </section>
    </>
  );
}
