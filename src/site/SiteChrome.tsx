import { useEffect, useRef, useState } from 'react';
import { LuArrowDown, LuArrowRight } from 'react-icons/lu';
import { BrandMark } from '../shared/BrandMark.js';

interface HeaderProps {
  signedIn: boolean;
}

/**
 * Site header and mobile menu. Behaviour matches the legacy `site.js`:
 * the menu traps nothing but closes on outside click, Escape, in-page link, or
 * a resize past the desktop breakpoint, and restores focus to the toggle.
 */
export function SiteHeader({ signedIn }: HeaderProps) {
  const [open, setOpen] = useState(false);
  const toggleRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) {
      return;
    }

    menuRef.current?.querySelector('a')?.focus();

    const onPointerDown = (event: MouseEvent) => {
      const target = event.target as Node;
      const toggle = toggleRef.current;
      const menu = menuRef.current;

      if (toggle === null || menu === null) {
        return;
      }

      if (!menu.contains(target) && !toggle.contains(target)) {
        setOpen(false);
      }
    };

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setOpen(false);
        toggleRef.current?.focus();
      }
    };

    const onResize = () => {
      if (window.innerWidth > 940) {
        setOpen(false);
      }
    };

    const onHashChange = () => setOpen(false);

    document.addEventListener('click', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    window.addEventListener('resize', onResize);
    window.addEventListener('hashchange', onHashChange);

    return () => {
      document.removeEventListener('click', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('resize', onResize);
      window.removeEventListener('hashchange', onHashChange);
    };
  }, [open]);

  return (
    <header className="site-header">
      <div className="site-nav">
        <a className="brand" href="/" aria-label="Commander Auth home">
          <BrandMark className="brand-mark" />
          <span className="brand-name">Commander Auth</span>
        </a>

        <nav className="nav-links" aria-label="Main">
          <a href="#how">How it works</a>
          <a href="#platform">Platform</a>
          <a href="/dashboard/guide">Guide</a>
          <a href="/docs">API docs</a>
        </nav>

        <div className="nav-actions">
          {signedIn ? (
            <a className="button button--light button--nav" href="/dashboard/">
              Open console
              <LuArrowRight className="icon" aria-hidden="true" />
            </a>
          ) : (
            <>
              <a className="nav-signin" href="/login">
                Sign in
              </a>
              <a className="button button--light button--nav" href="/signup">
                Create account
              </a>
            </>
          )}
        </div>

        <button
          type="button"
          className="nav-toggle"
          id="navToggle"
          ref={toggleRef}
          aria-label={open ? 'Close menu' : 'Open menu'}
          aria-expanded={open}
          aria-controls="mobileMenu"
          onClick={(event) => {
            event.stopPropagation();
            setOpen((value) => !value);
          }}
        >
          <span className="nav-toggle__bar" aria-hidden="true"></span>
          <span className="nav-toggle__bar" aria-hidden="true"></span>
        </button>
      </div>

      <div className="mobile-menu" id="mobileMenu" ref={menuRef} hidden={!open}>
        <nav aria-label="Mobile">
          <a href="#how">How it works</a>
          <a href="#platform">Platform</a>
          <a href="/dashboard/guide">Guide</a>
          <a href="/docs">API docs</a>
          {!signedIn ? <a href="/login">Sign in</a> : null}
        </nav>
        {signedIn ? (
          <a className="button button--light button--wide" href="/dashboard/">
            Open console
          </a>
        ) : (
          <a className="button button--light button--wide" href="/signup">
            Create account
          </a>
        )}
      </div>
    </header>
  );
}

export function SiteFooter() {
  return (
    <footer className="site-footer">
      <div className="container footer-inner">
        <div className="footer-brand">
          <a className="brand brand--footer" href="/" aria-label="Commander Auth home">
            <BrandMark className="brand-mark" />
            <span className="brand-name">Commander Auth</span>
          </a>
          <p>Self-hosted email OTP. Built with Fastify, Postgres, and Redis.</p>
        </div>

        <nav className="footer-links" aria-label="Footer">
          <a href="/docs">API docs</a>
          <a href="/dashboard/guide">User guide</a>
          <a href="/login">Sign in</a>
          <a href="/signup">Create account</a>
        </nav>

        <p className="footer-note">© 2026 Commander Auth</p>
      </div>
    </footer>
  );
}

export function ArrowDownIcon() {
  return <LuArrowDown className="icon" aria-hidden="true" />;
}
