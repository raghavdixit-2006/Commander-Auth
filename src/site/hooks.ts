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

/** Progressive reveal, with the same reduced-motion and no-observer fallback. */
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

    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (!entry.isIntersecting) {
            continue;
          }

          entry.target.classList.add('is-visible');
          observer.unobserve(entry.target);
        }
      },
      { rootMargin: '0px 0px -8% 0px', threshold: 0.08 },
    );

    for (const element of elements) {
      observer.observe(element);
    }

    return () => observer.disconnect();
  }, []);
}

export function useDocumentTitle(title: string): void {
  useEffect(() => {
    document.title = title;
  }, [title]);
}
