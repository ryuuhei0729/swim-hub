import React from "react";

import { Link } from "@/i18n/navigation";

export function PrivacyBodyEn() {
  return (
    <>
      <section>
        <h2 className="text-xl font-semibold text-gray-900 mb-4">1. Introduction</h2>
        <p className="text-gray-700 leading-relaxed">
          SwimHub (the &quot;Service&quot;) takes the protection of your personal information
          seriously. This Privacy Policy explains how the Service collects, uses, and protects
          personal information.
        </p>
      </section>

      <section>
        <h2 className="text-xl font-semibold text-gray-900 mb-4">2. Information We Collect</h2>
        <p className="text-gray-700 leading-relaxed mb-3">
          The Service may collect the following information:
        </p>
        <ul className="list-disc list-inside space-y-2 text-gray-700 ml-4">
          <li>Information provided when you register an account (email address, user name, etc.)</li>
          <li>Record data such as practice records, competition records, and goals</li>
          <li>Log information about your use of the Service</li>
          <li>Technical information about your browser and device</li>
          <li>
            When you use the AI app integration, a log of tool calls (user ID, tool name, name of
            the connected AI app, success or failure and the type of error, processing time, and
            date and time). The content of your data, such as times and notes, is not stored in
            this log.
          </li>
        </ul>
      </section>

      <section>
        <h2 className="text-xl font-semibold text-gray-900 mb-4">3. How We Use Information</h2>
        <p className="text-gray-700 leading-relaxed mb-3">
          We use the information we collect for the following purposes:
        </p>
        <ul className="list-disc list-inside space-y-2 text-gray-700 ml-4">
          <li>Providing and operating the Service</li>
          <li>Providing user support</li>
          <li>Analysis to improve the Service</li>
          <li>Sending important notices and updates</li>
        </ul>
      </section>

      <section>
        <h2 className="text-xl font-semibold text-gray-900 mb-4">4. Handling of Payment Information</h2>
        <p className="text-gray-700 leading-relaxed mb-3">
          When you use the paid plan (Premium plan) of the Service, payment processing is entrusted
          to the external services below. The Service does not directly store payment information
          such as credit card numbers.
        </p>
        <ul className="list-disc list-inside space-y-2 text-gray-700 ml-4">
          <li>
            <strong>Stripe, Inc.:</strong> Processes subscription payments made on the web. Stripe
            provides a PCI DSS-compliant payment platform and manages your payment information
            securely. See the{" "}
            <a
              href="https://stripe.com/privacy"
              target="_blank"
              rel="noopener noreferrer"
              className="text-blue-600 hover:text-blue-800 underline"
            >
              Stripe Privacy Policy
            </a>{" "}
            for details.
          </li>
          <li>
            <strong>RevenueCat, Inc.:</strong> Manages subscriptions in the mobile apps. Billing
            through the Apple App Store and Google Play is handled via RevenueCat. See the{" "}
            <a
              href="https://www.revenuecat.com/privacy"
              target="_blank"
              rel="noopener noreferrer"
              className="text-blue-600 hover:text-blue-800 underline"
            >
              RevenueCat Privacy Policy
            </a>{" "}
            for details.
          </li>
        </ul>
        <p className="text-gray-700 leading-relaxed mt-3">
          The Service manages only the subscription status (active or inactive, plan type, expiry
          date, etc.). The payment information itself is managed by the processors above.
        </p>
      </section>

      <section>
        <h2 className="text-xl font-semibold text-gray-900 mb-4">5. Sharing of Information</h2>
        <p className="text-gray-700 leading-relaxed">
          The Service does not provide personal information to third parties without your consent,
          except where required by law or in limited cases necessary to provide the Service
          (including the payment processors above).
        </p>
        <p className="text-gray-700 leading-relaxed mt-3">
          In addition, if you yourself allow the connection described in &quot;7. Integration with
          External AI Apps&quot;, information may be passed to the company that operates the AI app,
          within the scope of what you instruct the AI app to do.
        </p>
      </section>

      <section>
        <h2 className="text-xl font-semibold text-gray-900 mb-4">6. Data Protection</h2>
        <p className="text-gray-700 leading-relaxed">
          The Service takes appropriate security measures to protect your personal information. We
          use Supabase&apos;s secure infrastructure and apply data encryption and access control.
        </p>
      </section>

      <section>
        <h2 className="text-xl font-semibold text-gray-900 mb-4">
          7. Integration with External AI Apps
        </h2>
        <p className="text-gray-700 leading-relaxed mb-3">
          Only when you allow it, AI apps such as Claude (Anthropic) and ChatGPT (OpenAI) can read
          and write your own SwimHub data (MCP integration). See the{" "}
          <Link href="/ai" className="text-blue-600 hover:text-blue-800 underline">
            AI integration page
          </Link>{" "}
          for how to use it.
        </p>
        <ul className="list-disc list-inside space-y-2 text-gray-700 ml-4">
          <li>
            The integration starts with your consent. You can disconnect it at any time from
            &quot;AI connections&quot; in your account settings, or from the AI app.
          </li>
          <li>
            What we pass to the AI app is your own practice and competition records, best times,
            and goals. We do not pass your email address, date of birth, gender, the records or
            profiles of other team members, or your password.
          </li>
          <li>
            How the company that operates the AI app handles the information it receives is governed
            by that company&apos;s terms and privacy policy. The Service cannot control it.
          </li>
          <li>
            To make the integration work, we store encrypted credentials on the Service&apos;s
            infrastructure. If you disconnect from &quot;AI connections&quot; in your account
            settings, they are deleted immediately. If you disconnect from the AI app side and
            the app does not notify SwimHub, they expire 30 days after you last used the
            integration.
          </li>
          <li>
            The log of tool calls (see &quot;2. Information We Collect&quot;) is used to investigate
            problems and to compile usage statistics, and is deleted after 90 days. We also count
            the number of calls separately in order to limit usage.
          </li>
          <li>
            Guardian accounts, and users whose date of birth shows they are under 13, cannot use
            the integration.
          </li>
        </ul>
      </section>

      <section>
        <h2 className="text-xl font-semibold text-gray-900 mb-4">8. Your Rights</h2>
        <p className="text-gray-700 leading-relaxed mb-3">You have the following rights:</p>
        <ul className="list-disc list-inside space-y-2 text-gray-700 ml-4">
          <li>Access to your personal information</li>
          <li>Correction and deletion of your personal information</li>
          <li>Deletion of your account</li>
          <li>Export of your data</li>
        </ul>
      </section>

      <section>
        <h2 className="text-xl font-semibold text-gray-900 mb-4">9. Use of Cookies</h2>
        <p className="text-gray-700 leading-relaxed">
          The Service may use cookies to provide the Service. If you do not want to use cookies, you
          can disable them in your browser settings.
        </p>
      </section>

      <section>
        <h2 className="text-xl font-semibold text-gray-900 mb-4">10. Contact</h2>
        <p className="text-gray-700 leading-relaxed">
          If you have any questions or comments about this Privacy Policy, please contact us through
          the{" "}
          <Link href="/contact" className="text-blue-600 hover:text-blue-800 underline">
            contact page
          </Link>
          .
        </p>
      </section>

      <section>
        <h2 className="text-xl font-semibold text-gray-900 mb-4">11. Changes</h2>
        <p className="text-gray-700 leading-relaxed">
          This Privacy Policy may be changed without prior notice. If there is an important change,
          we will notify you within the Service.
        </p>
      </section>
    </>
  );
}
