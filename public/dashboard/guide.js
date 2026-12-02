// Copy buttons for prompt blocks in the user guide.
// The guide is a static page and the CSP forbids inline scripts, so this file
// is served next to guide.css and loaded with `defer`.

const RESET_MS = 2000;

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
