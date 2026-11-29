/**
 * Public site behaviour: sign-up and sign-in forms.
 *
 * The API base is empty when these pages are served by the API itself, and an
 * absolute origin when they are hosted separately. Cookies only work
 * same-origin, so a split deployment must link to the API origin for sign-in.
 */

const API_BASE = (window.OTPAAS_API_BASE ?? '').trim().replace(/\/+$/, '');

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

async function redirectIfSignedIn() {
  if (await hasSession()) {
    window.location.replace('/dashboard/');
  }
}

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
      window.location.assign('/dashboard/');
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
      window.location.assign('/dashboard/');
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

const page = document.body.dataset.page;

if (page === 'signup' || page === 'login') {
  void redirectIfSignedIn();

  if (page === 'signup') {
    bindSignup();
  } else {
    bindLogin();
  }
}
