import type { ReactNode } from 'react';
import { useDocumentTitle, useSession } from './hooks.js';
import { SiteFooter, SiteHeader } from './SiteChrome.js';

interface LegalLayoutProps {
  title: string;
  page: 'privacy' | 'terms';
  eyebrow: string;
  heading: string;
  updated: string;
  intro: string;
  children: ReactNode;
}

function LegalLayout({
  title,
  page,
  eyebrow,
  heading,
  updated,
  intro,
  children,
}: LegalLayoutProps) {
  const signedIn = useSession();
  useDocumentTitle(title);

  return (
    <>
      <a className="skip-link" href="#main">
        Skip to content
      </a>
      <SiteHeader signedIn={signedIn} page={page} />
      <main id="main" className="legal-main">
        <section className="section legal-section">
          <div className="container legal-container">
            <header className="legal-header">
              <p className="kicker">{eyebrow}</p>
              <h1 className="legal-title">{heading}</h1>
              <p className="legal-updated">Last updated: {updated}</p>
              <p className="legal-intro">{intro}</p>
            </header>

            <div className="legal-card">{children}</div>
          </div>
        </section>
      </main>
      <SiteFooter />
    </>
  );
}

export function PrivacyPage() {
  return (
    <LegalLayout
      title="Privacy Policy — Commander Auth"
      page="privacy"
      eyebrow="Legal"
      heading="Privacy Policy"
      updated="December 5, 2026"
      intro="This Privacy Policy explains what information Commander Auth collects when you visit our website, sign into the developer console, or send email OTP verification requests through our API."
    >
      <section className="legal-block">
        <h2>1. Information We Collect</h2>
        <ul>
          <li>
            <strong>Console account details:</strong> When you create an account using email and
            password, we collect your name, organization name, email address, and a cryptographic
            hash of your password. When you sign in with Google or GitHub OAuth, we receive your
            provider identifier, verified email address, and display name.
          </li>
          <li>
            <strong>Verification & delivery data:</strong> When your backend calls our API to issue
            an OTP, we process the recipient email address, optional metadata you supply, delivery
            timestamps, attempt counts, and provider status events. Plaintext 6-digit OTP codes are
            sent directly to the recipient and are stored only as cryptographic hashes.
          </li>
          <li>
            <strong>Technical metadata:</strong> We collect request IP addresses, user agents, and
            server request identifiers to enforce rate limits, prevent abuse, and diagnose delivery
            failures.
          </li>
        </ul>
      </section>

      <section className="legal-block">
        <h2>2. How We Use Information</h2>
        <ul>
          <li>Authenticate console sessions and linked OAuth accounts.</li>
          <li>Deliver transactional one-time passcode emails and verify submitted codes.</li>
          <li>
            Protect API endpoints and signup flows against automated abuse and brute-force attacks.
          </li>
          <li>
            Display tenant usage metrics and email delivery logs inside your organization console.
          </li>
        </ul>
      </section>

      <section className="legal-block">
        <h2>3. Cookies</h2>
        <p>
          Commander Auth uses strictly necessary cookies only: an encrypted/signed httpOnly session
          cookie (<code>cauth_session</code>) to keep you signed into the console and a short-lived
          state cookie (<code>cauth_oauth_state</code>) during Google or GitHub sign-in. We do not
          use third-party advertising or cross-site tracking cookies.
        </p>
      </section>

      <section className="legal-block">
        <h2>4. Third-Party Services & Data Sharing</h2>
        <p>
          We do not sell personal data. Information is shared only with infrastructure providers
          strictly required to operate the service (database/cache hosting, transactional email
          delivery providers, and OAuth identity providers when you choose Google or GitHub login).
        </p>
      </section>

      <section className="legal-block">
        <h2>5. Retention & Security</h2>
        <p>
          We protect credentials with salted cryptographic hashing, store API keys only as digests,
          and automatically purge expired verification challenges and historical delivery records on
          a scheduled retention cycle.
        </p>
      </section>

      <section className="legal-block">
        <h2>6. Contact</h2>
        <p>
          For privacy questions or data deletion requests regarding your workspace, please reach out
          through your organization administrator or review our{' '}
          <a className="text-link" href="/terms">
            Terms of Service
          </a>
          .
        </p>
      </section>
    </LegalLayout>
  );
}

export function TermsPage() {
  return (
    <LegalLayout
      title="Terms of Service — Commander Auth"
      page="terms"
      eyebrow="Legal"
      heading="Terms of Service"
      updated="December 5, 2026"
      intro="By accessing Commander Auth, creating a console workspace, or calling the Commander Auth API, you agree to these Terms of Service."
    >
      <section className="legal-block">
        <h2>1. Service Scope</h2>
        <p>
          Commander Auth provides multi-tenant email one-time passcode (OTP) generation,
          verification, and delivery-tracking APIs alongside a web management console. Usage
          instructions are documented in the{' '}
          <a className="text-link" href="/dashboard/guide">
            User Guide
          </a>
          .
        </p>
      </section>

      <section className="legal-block">
        <h2>2. Account & API Key Security</h2>
        <ul>
          <li>
            You are responsible for maintaining accurate account details and safeguarding API keys
            under your server-side boundary. Never ship secret API keys inside public client code.
          </li>
          <li>
            Notify your workspace owners and revoke compromised keys immediately in the console if
            unauthorized access is suspected.
          </li>
        </ul>
      </section>

      <section className="legal-block">
        <h2>3. Acceptable Use</h2>
        <p>You agree not to use Commander Auth to:</p>
        <ul>
          <li>Send unsolicited marketing email, phishing messages, spam, or deceptive content.</li>
          <li>
            Target recipients who have not initiated an authentication, signup, or verification flow
            in your application.
          </li>
          <li>
            Circumvent rate limits, attempt limits, CORS/origin policies, or probe infrastructure
            beyond authorized API operations.
          </li>
        </ul>
      </section>

      <section className="legal-block">
        <h2>4. Availability & Limits</h2>
        <p>
          We apply per-recipient, per-tenant, and per-IP quotas to maintain reliable email delivery.
          We may update API limits, suspend abusive keys, or modify non-breaking service behavior to
          preserve platform stability.
        </p>
      </section>

      <section className="legal-block">
        <h2>5. Disclaimer & Limitation of Liability</h2>
        <p>
          Commander Auth is provided on an &ldquo;as is&rdquo; and &ldquo;as available&rdquo; basis
          without warranties of uninterrupted delivery, as email delivery depends in part on
          external mail networks and recipient inbox policies. To the fullest extent permitted by
          law, we are not liable for indirect, incidental, or consequential damages arising from
          service use.
        </p>
      </section>

      <section className="legal-block">
        <h2>6. Changes & Privacy</h2>
        <p>
          We may revise these terms from time to time by updating the date above. Your handling of
          data through the service is also governed by our{' '}
          <a className="text-link" href="/privacy">
            Privacy Policy
          </a>
          .
        </p>
      </section>
    </LegalLayout>
  );
}
