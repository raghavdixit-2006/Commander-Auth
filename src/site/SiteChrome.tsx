import { LuArrowDown } from 'react-icons/lu';
import { BrandMark } from '../shared/BrandMark.js';
import { TopNav, type TopNavAction, type TopNavLink } from '../shared/TopNav.js';
import '../shared/top-nav.css';

export type SiteHeaderPage = 'home' | 'login' | 'signup' | 'privacy' | 'terms' | 'not-found';

interface HeaderProps {
  signedIn: boolean;
  page?: SiteHeaderPage;
}

const HEADER_META: Record<SiteHeaderPage, { sectionTitle?: string; links: TopNavLink[] }> = {
  home: {
    links: [
      { label: 'How it works', href: '#how' },
      { label: 'Platform', href: '#platform' },
      { label: 'User guide', href: '/dashboard/guide' },
    ],
  },
  login: {
    sectionTitle: 'Sign in',
    links: [
      { label: 'Overview', href: '/' },
      { label: 'User guide', href: '/dashboard/guide' },
    ],
  },
  signup: {
    sectionTitle: 'Create account',
    links: [
      { label: 'Overview', href: '/' },
      { label: 'User guide', href: '/dashboard/guide' },
    ],
  },
  privacy: {
    sectionTitle: 'Privacy policy',
    links: [
      { label: 'Overview', href: '/' },
      { label: 'Terms of service', href: '/terms' },
      { label: 'User guide', href: '/dashboard/guide' },
    ],
  },
  terms: {
    sectionTitle: 'Terms of service',
    links: [
      { label: 'Overview', href: '/' },
      { label: 'Privacy policy', href: '/privacy' },
      { label: 'User guide', href: '/dashboard/guide' },
    ],
  },
  'not-found': {
    sectionTitle: 'Not found',
    links: [
      { label: 'Overview', href: '/' },
      { label: 'User guide', href: '/dashboard/guide' },
    ],
  },
};

function actionsFor(signedIn: boolean, page: SiteHeaderPage): TopNavAction[] {
  if (page === 'login') {
    return [{ label: 'Create account', href: '/signup', variant: 'primary' }];
  }

  if (page === 'signup') {
    return [{ label: 'Sign in', href: '/login', variant: 'primary' }];
  }

  if (signedIn) {
    return [{ label: 'Open console', href: '/dashboard/', variant: 'primary' }];
  }

  return [
    { label: 'Sign in', href: '/login', variant: 'ghost' },
    { label: 'Create account', href: '/signup', variant: 'primary' },
  ];
}

export function SiteHeader({ signedIn, page = 'home' }: HeaderProps) {
  const { sectionTitle, links } = HEADER_META[page];

  return (
    <TopNav
      brandHref="/"
      brandAriaLabel="Commander Auth home"
      sectionTitle={sectionTitle}
      links={links}
      actions={actionsFor(signedIn, page)}
    />
  );
}

export function SiteFooter({ className = '' }: { className?: string }) {
  return (
    <footer className={`site-footer${className ? ` ${className}` : ''}`}>
      <div className="container footer-inner">
        <div className="footer-brand">
          <a className="brand brand--footer" href="/" aria-label="Commander Auth home">
            <BrandMark className="brand-mark" />
            <span className="brand-name">Commander Auth</span>
          </a>
          <p>Email verification for any app.</p>
        </div>

        <nav className="footer-links" aria-label="Footer">
          <a href="/dashboard/guide">User guide</a>
          <a href="/login">Sign in</a>
          <a href="/signup">Create account</a>
          <a href="/privacy">Privacy</a>
          <a href="/terms">Terms</a>
        </nav>

        <p className="footer-note">© 2026 Commander Auth</p>
      </div>
    </footer>
  );
}

export function ArrowDownIcon() {
  return <LuArrowDown className="icon" aria-hidden="true" />;
}
