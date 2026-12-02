/**
 * Commander Auth public site.
 *
 * The pages are plain HTML. This file adds three things: form submission,
 * session-aware navigation, and progressive reveal. It also sends a signed-in
 * visitor away from /login and /signup, and sends both forms to the console
 * with a trailing slash so the route never double-redirects.
 */

const API_BASE = (window.CAUTH_API_BASE ?? '').trim().replace(/\/+$/, '');
const CONSOLE_URL = '/dashboard/';

document.documentElement.classList.add('js');

async function api(path, options = {}) {
  const init = {
    method: options.method ?? 'GET',
    credentials: 'same-origin',
    headers: {},
  };

  if (options.body !== undefined) {
    init.headers['content-type'] = 'application/json';
    init.body = JSON.stringify(options.body);
  }

  const response = await fetch(`${API_BASE}${path}`, init);
  const text = await response.text();
  let payload = null;

  if (text) {
    try {
      payload = JSON.parse(text);
    } catch {
      payload = null;
    }
  }

  if (!response.ok) {
    const error = new Error(describe(payload, `The request failed (${response.status}).`));
    error.status = response.status;
    error.payload = payload;
    throw error;
  }

  return payload;
}

function describe(payload, fallback) {
  if (payload && Array.isArray(payload.errors) && payload.errors.length > 0) {
    return payload.errors.map((issue) => issue.message).join(' ');
  }

  return payload?.detail || payload?.message || fallback;
}

function showError(element, message) {
  element.textContent = message;
  element.hidden = !message;
}

function setBusy(button, busy, label) {
  button.disabled = busy;
  button.textContent = busy ? 'Working…' : label;
}

function value(id) {
  const field = document.getElementById(id);
  return field ? field.value.trim() : '';
}

async function hasSession() {
  try {
    await api('/v1/console/me');
    return true;
  } catch {
    return false;
  }
}

/**
 * A signed-in visitor should never see the sign-in or sign-up form again.
 * `replace` keeps the auth page out of the back-button history.
 */
async function redirectIfSignedIn() {
  if (await hasSession()) {
    window.location.replace(CONSOLE_URL);
  }
}

function setSignedInState(signedIn) {
  for (const element of document.querySelectorAll('[data-signed-in]')) {
    element.hidden = !signedIn;
  }

  for (const element of document.querySelectorAll('[data-signed-out]')) {
    element.hidden = signedIn;
  }
}

// ---------------------------------------------------------------------------
// Mobile menu
// ---------------------------------------------------------------------------

function bindMobileMenu() {
  const toggle = document.getElementById('navToggle');
  const menu = document.getElementById('mobileMenu');

  if (!toggle || !menu) {
    return;
  }

  const setOpen = (open, restoreFocus = false) => {
    toggle.setAttribute('aria-expanded', String(open));
    toggle.setAttribute('aria-label', open ? 'Close menu' : 'Open menu');
    menu.hidden = !open;

    if (open) {
      menu.querySelector('a')?.focus();
    } else if (restoreFocus) {
      toggle.focus();
    }
  };

  toggle.addEventListener('click', (event) => {
    event.stopPropagation();
    setOpen(toggle.getAttribute('aria-expanded') !== 'true');
  });

  menu.addEventListener('click', (event) => {
    if (event.target.closest('a')) {
      setOpen(false);
    }
  });

  document.addEventListener('click', (event) => {
    if (toggle.getAttribute('aria-expanded') !== 'true') {
      return;
    }

    if (!menu.contains(event.target) && !toggle.contains(event.target)) {
      setOpen(false);
    }
  });

  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && toggle.getAttribute('aria-expanded') === 'true') {
      setOpen(false, true);
    }
  });

  window.addEventListener('resize', () => {
    if (window.innerWidth > 940) {
      setOpen(false);
    }
  });
}

// ---------------------------------------------------------------------------
// Scroll reveal
// ---------------------------------------------------------------------------

function bindReveal() {
  const elements = [...document.querySelectorAll('[data-reveal]')];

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
}

// ---------------------------------------------------------------------------
// Forms
// ---------------------------------------------------------------------------

function bindSignup() {
  const form = document.getElementById('signupForm');
  const error = document.getElementById('formError');
  const submit = document.getElementById('submit');

  if (!form || !error || !submit) {
    return;
  }

  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    showError(error, '');

    const body = {
      name: value('name'),
      companyName: value('companyName'),
      email: value('email'),
      password: document.getElementById('password')?.value ?? '',
    };

    if (!body.name || !body.companyName || !body.email || !body.password) {
      showError(error, 'Fill in every field to continue.');
      return;
    }

    if (body.password.length < 10) {
      showError(error, 'Use at least 10 characters for the password.');
      return;
    }

    setBusy(submit, true, 'Create account');

    try {
      await api('/v1/console/auth/signup', { method: 'POST', body });
      window.location.assign(CONSOLE_URL);
    } catch (requestError) {
      showError(error, requestError.message);
      setBusy(submit, false, 'Create account');
    }
  });
}

function bindLogin() {
  const form = document.getElementById('loginForm');
  const error = document.getElementById('formError');
  const submit = document.getElementById('submit');

  if (!form || !error || !submit) {
    return;
  }

  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    showError(error, '');

    const body = {
      email: value('email'),
      password: document.getElementById('password')?.value ?? '',
    };

    if (!body.email || !body.password) {
      showError(error, 'Enter your email and password.');
      return;
    }

    setBusy(submit, true, 'Sign in');

    try {
      await api('/v1/console/auth/login', { method: 'POST', body });
      window.location.assign(CONSOLE_URL);
    } catch (requestError) {
      showError(
        error,
        requestError.status === 429
          ? 'Too many attempts. Wait a few minutes, then try again.'
          : requestError.message,
      );
      setBusy(submit, false, 'Sign in');
    }
  });
}

// ---------------------------------------------------------------------------
// Boot
// ---------------------------------------------------------------------------

bindMobileMenu();
bindReveal();

const page = document.body.dataset.page;

if (page === 'signup') {
  bindSignup();
  void redirectIfSignedIn();
} else if (page === 'login') {
  bindLogin();
  void redirectIfSignedIn();
} else {
  // The landing page keeps its content and only swaps the account action.
  void hasSession().then((signedIn) => {
    if (signedIn) {
      setSignedInState(true);
    }
  });
}
