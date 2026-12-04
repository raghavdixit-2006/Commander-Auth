import { useEffect, useRef, useState } from 'react';
import { LuArrowUpRight } from 'react-icons/lu';
import { BrandMark } from './BrandMark.js';

export interface TopNavLink {
  label: string;
  href: string;
  external?: boolean;
}

export interface TopNavAction {
  label: string;
  href?: string;
  onClick?: () => void;
  variant: 'ghost' | 'primary';
}

export interface TopNavProps {
  brandHref?: string;
  brandAriaLabel?: string;
  sectionTitle?: string;
  links?: TopNavLink[];
  actions?: TopNavAction[];
}

function renderAction(action: TopNavAction, extraClass = '') {
  const baseClass = action.variant === 'primary' ? 'cauth-cta' : 'cauth-action-ghost';
  const className = extraClass ? `${baseClass} ${extraClass}` : baseClass;

  if (action.href) {
    return (
      <a key={`${action.label}:${action.href}`} className={className} href={action.href}>
        {action.label}
      </a>
    );
  }

  return (
    <button key={action.label} type="button" className={className} onClick={action.onClick}>
      {action.label}
    </button>
  );
}

/**
 * Full-bleed connected application navbar shared across the public site, auth
 * pages, console, and user guide.
 */
export function TopNav({
  brandHref = '/',
  brandAriaLabel = 'Commander Auth home',
  sectionTitle,
  links = [],
  actions = [],
}: TopNavProps) {
  const [menuOpen, setMenuOpen] = useState(false);
  const toggleRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);

  const primaryAction = actions.find((action) => action.variant === 'primary') ?? actions[0];
  const secondaryActions = actions.filter((action) => action !== primaryAction);
  const hasDrawerItems = links.length > 0 || secondaryActions.length > 0;

  useEffect(() => {
    if (!menuOpen) {
      return;
    }

    menuRef.current?.querySelector<HTMLElement>('a, button')?.focus();

    const onPointerDown = (event: MouseEvent) => {
      const target = event.target as Node;
      const toggle = toggleRef.current;
      const menu = menuRef.current;

      if (!toggle || !menu) {
        return;
      }

      if (!menu.contains(target) && !toggle.contains(target)) {
        setMenuOpen(false);
      }
    };

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setMenuOpen(false);
        toggleRef.current?.focus();
      }
    };

    const onResize = () => {
      if (window.innerWidth > 900) {
        setMenuOpen(false);
      }
    };

    const onHashChange = () => setMenuOpen(false);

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
  }, [menuOpen]);

  return (
    <header className="cauth-header">
      <div className="cauth-nav">
        <div className="cauth-brand-wrap">
          <a className="cauth-brand doc-brand" href={brandHref} aria-label={brandAriaLabel}>
            <BrandMark className="cauth-mark" />
            <span className="cauth-wordmark">Commander Auth</span>
          </a>
          {sectionTitle && (
            <>
              <span className="cauth-divider" aria-hidden="true">
                /
              </span>
              <span className="cauth-section-title">{sectionTitle}</span>
            </>
          )}
        </div>

        <div className="cauth-nav-right">
          {links.length > 0 && (
            <nav className="cauth-nav-links" aria-label="Main">
              {links.map((link) => (
                <a key={`${link.href}:${link.label}`} className="cauth-nav-link" href={link.href}>
                  <span>{link.label}</span>
                  {link.external && <LuArrowUpRight className="cauth-nav-ext" aria-hidden="true" />}
                </a>
              ))}
            </nav>
          )}

          {actions.length > 0 && (
            <div className="cauth-nav-actions">{actions.map((action) => renderAction(action))}</div>
          )}

          <div className="cauth-nav-compact">
            {primaryAction && renderAction(primaryAction)}
            {hasDrawerItems && (
              <button
                type="button"
                id="navToggle"
                ref={toggleRef}
                className="cauth-toggle"
                aria-label={menuOpen ? 'Close menu' : 'Open menu'}
                aria-expanded={menuOpen}
                aria-controls="mobileMenu"
                onClick={(event) => {
                  event.stopPropagation();
                  setMenuOpen((value) => !value);
                }}
              >
                <span className="cauth-toggle-bar" aria-hidden="true" />
                <span className="cauth-toggle-bar" aria-hidden="true" />
              </button>
            )}
          </div>
        </div>
      </div>

      {hasDrawerItems && menuOpen && (
        <div className="cauth-mobile-menu" id="mobileMenu" ref={menuRef}>
          <nav aria-label="Mobile navigation">
            {links.map((link) => (
              <a
                key={`${link.href}:${link.label}`}
                className="cauth-mobile-link"
                href={link.href}
                onClick={() => setMenuOpen(false)}
              >
                <span>{link.label}</span>
                {link.external && <LuArrowUpRight className="cauth-nav-ext" aria-hidden="true" />}
              </a>
            ))}
            {secondaryActions.map((action) =>
              action.href ? (
                <a
                  key={action.label}
                  className="cauth-mobile-link"
                  href={action.href}
                  onClick={() => setMenuOpen(false)}
                >
                  <span>{action.label}</span>
                </a>
              ) : (
                <button
                  key={action.label}
                  type="button"
                  className="cauth-mobile-link cauth-mobile-btn"
                  onClick={() => {
                    setMenuOpen(false);
                    action.onClick?.();
                  }}
                >
                  <span>{action.label}</span>
                </button>
              ),
            )}
          </nav>
        </div>
      )}
    </header>
  );
}
