import { useEffect, useState } from 'react';
import { ApiClient } from '../shared/api.js';

const api = new ApiClient();

/** Default is signed out, exactly as the static pages rendered before JS ran. */
export function useSession(): boolean {
  const [signedIn, setSignedIn] = useState(false);

  useEffect(() => {
    let cancelled = false;

    api
      .request('/v1/console/me')
      .then(() => {
        if (!cancelled) {
          setSignedIn(true);
        }
      })
      .catch(() => {
        // Signed out, or the API is unreachable: keep the signed-out CTAs.
      });

    return () => {
      cancelled = true;
    };
  }, []);

  return signedIn;
}

/**
 * Progressive reveal. Elements stay visible by default; only elements that
 * start below the fold are armed (hidden) and observed. A direct check on
 * scroll, wheel, resize and touch backs up IntersectionObserver, and a
 * failsafe timer reveals everything if none of those ever fire.
 */
export function useReveal(): void {
  useEffect(() => {
    const elements = [...document.querySelectorAll<HTMLElement>('[data-reveal]')];

    if (elements.length === 0) {
      return;
    }

    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    if (reduced || !('IntersectionObserver' in window)) {
      for (const element of elements) {
        element.classList.add('is-visible');
      }

      return;
    }

    const inView = (element: HTMLElement): boolean => {
      const rect = element.getBoundingClientRect();
      const viewport = window.innerHeight || document.documentElement.clientHeight;

      return rect.top < viewport * 0.92 && rect.bottom > 0;
    };

    const reveal = (element: HTMLElement): void => {
      element.classList.add('is-visible');
    };

    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting) {
            reveal(entry.target as HTMLElement);
            observer.unobserve(entry.target);
          }
        }
      },
      { rootMargin: '0px 0px -8% 0px', threshold: 0.08 },
    );

    const revealInView = (): void => {
      for (const element of elements) {
        if (!element.classList.contains('is-visible') && inView(element)) {
          reveal(element);
          observer.unobserve(element);
        }
      }
    };

    const revealAll = (): void => {
      observer.disconnect();

      for (const element of elements) {
        reveal(element);
      }
    };

    for (const element of elements) {
      if (inView(element)) {
        reveal(element);
      } else {
        element.classList.add('is-armed');
        observer.observe(element);
      }
    }

    // Capture scroll from any scroller, and treat direct input as a scroll too:
    // embedded previews can scroll without ever dispatching a window scroll.
    document.addEventListener('scroll', revealInView, { capture: true, passive: true });
    window.addEventListener('scroll', revealInView, { passive: true });
    window.addEventListener('wheel', revealInView, { passive: true });
    window.addEventListener('touchmove', revealInView, { passive: true });
    window.addEventListener('resize', revealInView, { passive: true });

    const settle = window.setTimeout(revealInView, 1200);
    const failsafe = window.setTimeout(revealAll, 5000);

    return () => {
      observer.disconnect();
      window.clearTimeout(settle);
      window.clearTimeout(failsafe);
      document.removeEventListener('scroll', revealInView, true);
      window.removeEventListener('scroll', revealInView);
      window.removeEventListener('wheel', revealInView);
      window.removeEventListener('touchmove', revealInView);
      window.removeEventListener('resize', revealInView);
    };
  }, []);
}

export function useDocumentTitle(title: string): void {
  useEffect(() => {
    document.title = title;
  }, [title]);
}
