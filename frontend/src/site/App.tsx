import { BrowserRouter, Route, Routes } from 'react-router';
import { LoginPage, SignupPage } from './AuthPages.js';
import { useDocumentTitle, useReveal, useSession } from './hooks.js';
import { Landing } from './Landing.js';
import { PrivacyPage, TermsPage } from './LegalPages.js';
import { SiteFooter, SiteHeader } from './SiteChrome.js';

function LandingPage() {
  const signedIn = useSession();
  useReveal();
  useDocumentTitle('Commander Auth — email verification as an API');

  return <Landing signedIn={signedIn} />;
}

function NotFoundPage() {
  const signedIn = useSession();
  useDocumentTitle('Page not found — Commander Auth');

  return (
    <>
      <a className="skip-link" href="#main">
        Skip to content
      </a>
      <SiteHeader signedIn={signedIn} page="not-found" />
      <main id="main">
        <section className="section">
          <div className="container section-heading">
            <p className="kicker">404</p>
            <h1 className="section-title">Page not found.</h1>
            <p className="section-copy">
              The page you asked for does not exist.{' '}
              <a className="text-link" href="/">
                Go home
              </a>
              .
            </p>
          </div>
        </section>
      </main>
      <SiteFooter />
    </>
  );
}

export function App() {
  return (
    <BrowserRouter>
      <Routes>
        <Route path="/" element={<LandingPage />} />
        <Route path="/login" element={<LoginPage />} />
        <Route path="/signup" element={<SignupPage />} />
        <Route path="/privacy" element={<PrivacyPage />} />
        <Route path="/terms" element={<TermsPage />} />
        <Route path="*" element={<NotFoundPage />} />
      </Routes>
    </BrowserRouter>
  );
}
