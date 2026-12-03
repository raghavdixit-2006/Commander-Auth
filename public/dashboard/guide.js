// Copy buttons for prompt blocks in the user guide.
// The guide is a static page and the CSP forbids inline scripts, so this file
// is served next to guide.css and loaded with `defer`.

const RESET_MS = 2000;
// `config.js` writes an absolute origin when the console is hosted apart from
// the API. It is empty when the API serves both.
const API_BASE = (window.CAUTH_API_BASE ?? '').trim().replace(/\/+$/, '');
const KEY_STORAGE = 'cauth.console.key';

// The brand link starts on the landing page. A signed-in visitor gets sent to
// the console instead, so the link never drops them on the sign-in screen.
async function pointBrandLinkAtConsole() {
  const brand = document.querySelector('.doc-brand');

  if (!brand) {
    return;
  }

  const key = sessionStorage.getItem(KEY_STORAGE) ?? '';
  const headers = key ? { authorization: `Bearer ${key}` } : {};

  try {
    const response = await fetch(`${API_BASE}/v1/console/me`, {
      credentials: 'same-origin',
      headers,
      signal: AbortSignal.timeout(5000),
    });

    if (response.ok) {
      brand.setAttribute('href', './');
    }
  } catch {
    // Stay on the landing page when the session cannot be checked.
  }
}

void pointBrandLinkAtConsole();

async function copyText(text) {
  if (navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text);
      return;
    } catch {
      // The clipboard API needs a focused, secure page. Fall through.
    }
  }

  // Older browsers, an insecure origin, or a page that is not focused.
  const area = document.createElement('textarea');
  area.value = text;
  area.setAttribute('readonly', '');
  area.style.position = 'fixed';
  area.style.top = '-1000px';
  area.style.opacity = '0';
  document.body.appendChild(area);
  area.select();
  const copied = document.execCommand('copy');
  area.remove();

  if (!copied) {
    throw new Error('copy failed');
  }
}

for (const button of document.querySelectorAll('[data-copy]')) {
  button.addEventListener('click', async () => {
    const block = button.closest('.code-block');
    const code = block?.querySelector('pre code');

    if (!code) {
      return;
    }

    try {
      await copyText(code.textContent ?? '');
      button.textContent = 'Copied';
      button.classList.add('is-copied');
    } catch {
      button.textContent = 'Press Ctrl+C';
      button.classList.add('is-copied');
    }

    window.setTimeout(() => {
      button.textContent = 'Copy';
      button.classList.remove('is-copied');
    }, RESET_MS);
  });
}
