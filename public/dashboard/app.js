/**
 * Commander Auth tenant console.
 *
 * A dependency-free ES module. Everything is rendered from data returned by the
 * API, and every interpolated value goes through `esc`.
 *
 * Two ways in, one shell:
 *   - a signed-in browser session, an httpOnly cookie that scripts cannot read;
 *   - a pasted API key, kept in sessionStorage and sent as a bearer token.
 *
 * `window.CAUTH_API_BASE` is written by config.js. It is empty when the API
 * serves the console, and an absolute origin when the console is hosted
 * separately (for example on Vercel). Cookies only travel same-origin, so a
 * split deployment must send people to the API origin to sign in.
 */

const KEY_STORAGE = 'cauth.console.key';
const DAY_MS = 86_400_000;
const PAGE_SIZE = 20;

const API_BASE = (window.CAUTH_API_BASE ?? '').trim().replace(/\/+$/, '');

const ROUTES = new Set(['overview', 'verifications', 'deliveries', 'projects', 'keys', 'branding']);

const PAGE_META = {
  overview: { eyebrow: 'Monitor', title: 'Overview', document: 'Overview' },
  verifications: { eyebrow: 'Monitor', title: 'Verifications', document: 'Verifications' },
  deliveries: { eyebrow: 'Monitor', title: 'Deliveries', document: 'Deliveries' },
  projects: { eyebrow: 'Configure', title: 'Projects', document: 'Projects' },
  keys: { eyebrow: 'Configure', title: 'API keys', document: 'API keys' },
  branding: { eyebrow: 'Configure', title: 'Branding', document: 'Branding' },
};

const API_SCOPES = [
  'otp:write',
  'otp:read',
  'usage:read',
  'keys:manage',
  'client:read',
  'client:write',
];

const VERIFICATION_FILTERS = [
  ['', 'All'],
  ['PENDING', 'Pending'],
  ['VERIFIED', 'Verified'],
  ['EXPIRED', 'Expired'],
  ['INVALIDATED', 'Invalidated'],
];

const state = {
  // 'session' when a cookie is present, 'key' when a pasted key is in use.
  mode: '',
  key: '',
  user: null,
  organization: null,
  organizations: [],
  profile: null,
  role: null,
  route: 'overview',
  range: 30,
  verificationStatus: '',
  verifications: [],
  verificationCursor: null,
  deliveries: [],
  deliveryCursor: null,
  projects: null,
  keys: null,
  caller: null,
  newKey: null,
  series: null,
  chartInterval: 'day',
};

let renderToken = 0;

// ---------------------------------------------------------------------------
// DOM references
// ---------------------------------------------------------------------------

const bootEl = document.getElementById('boot');
const authEl = document.getElementById('auth');
const shellEl = document.getElementById('shell');
const sessionForm = document.getElementById('sessionForm');
const loginEmailInput = document.getElementById('loginEmail');
const loginPasswordInput = document.getElementById('loginPassword');
const sessionError = document.getElementById('sessionError');
const sessionSubmit = document.getElementById('sessionSubmit');
const authForm = document.getElementById('authForm');
const apiKeyInput = document.getElementById('apiKey');
const authError = document.getElementById('authError');
const authSubmit = document.getElementById('authSubmit');
const toggleKeyButton = document.getElementById('toggleKey');
const signOutButton = document.getElementById('signOut');
const orgSelect = document.getElementById('orgSelect');
const orgAddButton = document.getElementById('orgAdd');
const viewEl = document.getElementById('view');
const actionsEl = document.getElementById('pageActions');
const pageTitleEl = document.getElementById('pageTitle');
const pageEyebrowEl = document.getElementById('pageEyebrow');
const tenantNameEl = document.getElementById('tenantName');
const tenantEmailEl = document.getElementById('tenantEmail');
const tenantAvatarEl = document.getElementById('tenantAvatar');
const toastsEl = document.getElementById('toasts');
const dialogEl = document.getElementById('dialog');
const docsLink = document.getElementById('docsLink');

if (docsLink && API_BASE) {
  docsLink.href = `${API_BASE}/docs`;
}

// ---------------------------------------------------------------------------
// Small utilities
// ---------------------------------------------------------------------------

const ESCAPES = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };

function esc(value) {
  return String(value ?? '').replace(/[&<>"']/g, (character) => ESCAPES[character]);
}

const numberFormat = new Intl.NumberFormat('en-US');
const dayFormat = new Intl.DateTimeFormat('en-US', {
  month: 'short',
  day: 'numeric',
  timeZone: 'UTC',
});
const dayTimeFormat = new Intl.DateTimeFormat('en-US', {
  month: 'short',
  day: 'numeric',
  hour: 'numeric',
  minute: '2-digit',
});
const hourFormat = new Intl.DateTimeFormat('en-US', {
  hour: '2-digit',
  minute: '2-digit',
  timeZone: 'UTC',
});
const fullFormat = new Intl.DateTimeFormat('en-US', {
  dateStyle: 'medium',
  timeStyle: 'medium',
});

function formatNumber(value) {
  return numberFormat.format(Number(value) || 0);
}

function formatDate(iso) {
  if (!iso) {
    return '—';
  }

  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? '—' : dayTimeFormat.format(date);
}

function formatFull(iso) {
  if (!iso) {
    return '—';
  }

  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? '—' : fullFormat.format(date);
}

function formatBucket(iso, interval) {
  const date = new Date(iso);

  if (Number.isNaN(date.getTime())) {
    return '';
  }

  return interval === 'hour' ? `${hourFormat.format(date)} UTC` : dayFormat.format(date);
}

function relativeTime(iso) {
  if (!iso) {
    return '—';
  }

  const then = new Date(iso).getTime();

  if (!Number.isFinite(then)) {
    return '—';
  }

  const diff = Date.now() - then;

  if (diff < 45_000) {
    return diff < 0 ? 'soon' : 'just now';
  }

  const minutes = Math.round(diff / 60_000);

  if (minutes < 60) {
    return `${minutes}m ago`;
  }

  const hours = Math.round(minutes / 60);

  if (hours < 24) {
    return `${hours}h ago`;
  }

  const days = Math.round(hours / 24);

  if (days < 30) {
    return `${days}d ago`;
  }

  return dayFormat.format(new Date(then));
}

function initials(name) {
  const words = String(name ?? '')
    .trim()
    .split(/\s+/)
    .filter(Boolean);

  if (words.length === 0) {
    return '·';
  }

  return words
    .slice(0, 2)
    .map((word) => word[0])
    .join('')
    .toUpperCase();
}

function icon(name, className = 'icon') {
  // Paths from the Lucide set (the same artwork react-icons/lu exposes).
  const paths = {
    refresh:
      '<path d="M3 12a9 9 0 0 1 9-9 9.75 9.75 0 0 1 6.74 2.74L21 8"/><path d="M21 3v5h-5"/><path d="M21 12a9 9 0 0 1-9 9 9.75 9.75 0 0 1-6.74-2.74L3 16"/><path d="M8 16H3v5"/>',
    plus: '<path d="M5 12h14"/><path d="M12 5v14"/>',
    copy: '<rect width="14" height="14" x="8" y="8" rx="2" ry="2"/><path d="M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2"/>',
    trash:
      '<path d="M3 6h18"/><path d="M19 6v14c0 1-1 2-2 2H7c-1 0-2-1-2-2V6"/><path d="M8 6V4c0-1 1-2 2-2h4c1 0 2 1 2 2v2"/><line x1="10" x2="10" y1="11" y2="17"/><line x1="14" x2="14" y1="11" y2="17"/>',
    check: '<path d="M20 6 9 17l-5-5"/>',
    alert:
      '<path d="m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3"/><path d="M12 9v4"/><path d="M12 17h.01"/>',
    mail: '<rect width="20" height="16" x="2" y="4" rx="2"/><path d="m22 7-8.97 5.7a1.94 1.94 0 0 1-2.06 0L2 7"/>',
    code: '<path d="m16 18 6-6-6-6"/><path d="m8 6-6 6 6 6"/>',
    shield:
      '<path d="M20 13c0 5-3.5 7.5-7.66 8.95a1 1 0 0 1-.67-.01C7.5 20.5 4 18 4 13V6a1 1 0 0 1 1-1c2 0 4.5-1.2 6.24-2.72a1.17 1.17 0 0 1 1.52 0C14.51 3.81 17 5 19 5a1 1 0 0 1 1 1z"/>',
    key: '<path d="M2.586 17.414A2 2 0 0 0 2 18.828V21a1 1 0 0 0 1 1h3a1 1 0 0 0 1-1v-1a1 1 0 0 1 1-1h1a1 1 0 0 0 1-1v-1a1 1 0 0 1 1-1h.172a2 2 0 0 0 1.414-.586l.814-.814a6.5 6.5 0 1 0-4-4z"/><circle cx="16.5" cy="7.5" r=".5" fill="currentColor"/>',
    chart: '<path d="M3 3v16a2 2 0 0 0 2 2h16"/><path d="m19 9-5 5-4-4-3 3"/>',
    clock: '<circle cx="12" cy="12" r="10"/><polyline points="12 6 12 12 16 14"/>',
    arrow: '<path d="M5 12h14"/><path d="m12 5 7 7-7 7"/>',
    folder:
      '<path d="M20 20a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7.9a2 2 0 0 1-1.69-.9L9.6 3.9A2 2 0 0 0 7.93 3H4a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2Z"/>',
    building:
      '<path d="M6 22V4a2 2 0 0 1 2-2h8a2 2 0 0 1 2 2v18Z"/><path d="M6 12H4a2 2 0 0 0-2 2v6a2 2 0 0 0 2 2h2"/><path d="M18 9h2a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2h-2"/><path d="M10 6h4"/><path d="M10 10h4"/><path d="M10 14h4"/><path d="M10 18h4"/>',
  };

  return `<svg class="${className}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${paths[name] ?? ''}</svg>`;
}

function pill(label, tone) {
  return `<span class="pill ${tone}">${esc(label)}</span>`;
}

function verificationTone(status) {
  if (status === 'VERIFIED') {
    return 'pill-ok';
  }

  if (status === 'PENDING') {
    return 'pill-warn';
  }

  if (status === 'INVALIDATED') {
    return 'pill-danger';
  }

  return 'pill-neutral';
}

function deliveryTone(status) {
  if (status === 'SENT') {
    return 'pill-ok';
  }

  if (status === 'PENDING') {
    return 'pill-info';
  }

  if (status === 'SENDING') {
    return 'pill-warn';
  }

  if (status === 'DEAD') {
    return 'pill-danger';
  }

  return 'pill-neutral';
}

function titleCase(value) {
  return String(value ?? '')
    .toLowerCase()
    .replace(/(^|[\s_-])([a-z])/g, (_match, separator, letter) => separator + letter.toUpperCase());
}

// ---------------------------------------------------------------------------
// API client
// ---------------------------------------------------------------------------

class ApiError extends Error {
  constructor(status, code, message) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
  }
}

async function api(path, options = {}) {
  const headers = {};
  const init = { method: options.method ?? 'GET', headers, credentials: 'same-origin' };

  // In session mode the cookie is the credential; sending a stale bearer token
  // would make the guard prefer it and fail.
  if (state.key) {
    headers.authorization = `Bearer ${state.key}`;
  }

  if (options.body !== undefined) {
    headers['content-type'] = 'application/json';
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
    throw new ApiError(
      response.status,
      payload?.code ?? 'REQUEST_FAILED',
      describeError(payload, `The request failed (${response.status}).`),
    );
  }

  return payload;
}

function describeError(payload, fallback) {
  if (payload && Array.isArray(payload.errors) && payload.errors.length > 0) {
    return payload.errors.map((issue) => issue.message).join(' ');
  }

  return payload?.detail || payload?.message || fallback;
}

// ---------------------------------------------------------------------------
// Session and shell
// ---------------------------------------------------------------------------

function setAuthBusy(busy) {
  sessionSubmit.disabled = busy;
  sessionSubmit.textContent = busy ? 'Signing in…' : 'Sign in';

  authSubmit.disabled = busy;
  authSubmit.textContent = busy ? 'Connecting…' : 'Connect with a key';
}

function showAuthError(message) {
  authError.textContent = message;
  authError.hidden = !message;
}

function showSessionError(message) {
  sessionError.textContent = message;
  sessionError.hidden = !message;
}

function showAuth() {
  bootEl.hidden = true;
  shellEl.hidden = true;
  authEl.hidden = false;
  window.setTimeout(() => loginEmailInput?.focus(), 30);
}

function showShell() {
  bootEl.hidden = true;
  authEl.hidden = true;
  shellEl.hidden = false;
}

function resetState() {
  state.mode = '';
  state.key = '';
  state.user = null;
  state.organization = null;
  state.organizations = [];
  state.profile = null;
  state.role = null;
  state.projects = null;
  state.keys = null;
  state.caller = null;
  state.newKey = null;
  state.verifications = [];
  state.verificationCursor = null;
  state.deliveries = [];
  state.deliveryCursor = null;
  state.series = null;
}

function signOut(message) {
  const wasSession = state.mode === 'session';

  resetState();
  sessionStorage.removeItem(KEY_STORAGE);
  closeDialog();
  renderOrgSelect();
  showAuth();
  showSessionError(message ?? '');
  showAuthError('');
  apiKeyInput.value = '';

  if (wasSession) {
    // Best effort: the cookie is cleared server-side, but the local UI does not
    // wait for it. A failed call still leaves the console signed out.
    void fetch(`${API_BASE}/v1/console/auth/logout`, {
      method: 'POST',
      credentials: 'same-origin',
    }).catch(() => {});
  }
}

function renderOrgSelect() {
  if (!orgSelect) {
    return;
  }

  if (orgAddButton) {
    orgAddButton.hidden = state.mode !== 'session';
  }

  const organizations = state.organizations;

  if (state.mode !== 'session' || organizations.length < 2) {
    orgSelect.hidden = true;
    orgSelect.innerHTML = '';
    return;
  }

  orgSelect.innerHTML = organizations
    .map(
      (organization) =>
        `<option value="${esc(organization.id)}">${esc(organization.companyName)}</option>`,
    )
    .join('');
  orgSelect.value = state.organization?.id ?? '';
  orgSelect.hidden = false;
}

function setTenant() {
  if (state.mode === 'session') {
    const name = state.organization?.companyName || 'Your organization';

    tenantNameEl.textContent = name;
    tenantEmailEl.textContent = state.user?.email ?? ' ';
    tenantAvatarEl.textContent = initials(name);
    renderOrgSelect();
    return;
  }

  const profile = state.profile;
  const name = profile?.displayName || profile?.companyName || 'Your workspace';

  tenantNameEl.textContent = name;
  tenantEmailEl.textContent = profile?.email ?? ' ';
  tenantAvatarEl.textContent = initials(name);
  renderOrgSelect();
}

function updateNav() {
  for (const link of document.querySelectorAll('[data-nav]')) {
    const active = link.dataset.nav === state.route;

    link.classList.toggle('is-active', active);

    if (active) {
      link.setAttribute('aria-current', 'page');
    } else {
      link.removeAttribute('aria-current');
    }
  }
}

function currentRoute() {
  const raw = window.location.hash.replace(/^#\/?/, '').split('?')[0];
  return ROUTES.has(raw) ? raw : 'overview';
}

function setActions(html) {
  actionsEl.innerHTML = html;
}

// ---------------------------------------------------------------------------
// Toasts and dialogs
// ---------------------------------------------------------------------------

function toast(message, tone = 'info') {
  const element = document.createElement('div');
  const iconName = tone === 'success' ? 'check' : tone === 'error' ? 'alert' : 'shield';

  element.className = `toast toast-${tone}`;
  element.innerHTML = `<span class="toast-icon">${icon(iconName)}</span><span>${esc(message)}</span>`;
  toastsEl.append(element);

  window.setTimeout(() => {
    element.classList.add('is-leaving');
    window.setTimeout(() => element.remove(), 200);
  }, 4200);
}

function openDialog(html) {
  dialogEl.innerHTML = html;
  dialogEl.showModal();
  window.setTimeout(() => {
    dialogEl.querySelector('input, select, button')?.focus();
  }, 20);
}

function closeDialog() {
  if (dialogEl.open) {
    dialogEl.close();
  }

  dialogEl.innerHTML = '';
}

function dialogError(message) {
  const element = dialogEl.querySelector('[data-dialog-error]');

  if (!element) {
    return;
  }

  element.textContent = message;
  element.hidden = !message;
}

async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    // Clipboard access can be denied; fall back to a temporary selection.
  }

  const area = document.createElement('textarea');
  area.value = text;
  area.setAttribute('readonly', '');
  area.className = 'sr-only';
  document.body.append(area);
  area.select();

  let copied = false;

  try {
    copied = document.execCommand('copy');
  } catch {
    copied = false;
  }

  area.remove();
  return copied;
}

// ---------------------------------------------------------------------------
// Routing
// ---------------------------------------------------------------------------

const PAGES = {
  overview: renderOverview,
  verifications: renderVerifications,
  deliveries: renderDeliveries,
  projects: renderProjects,
  keys: renderKeys,
  branding: renderBranding,
};

function navigate() {
  if (!state.mode) {
    return;
  }

  state.route = currentRoute();
  updateNav();

  const meta = PAGE_META[state.route];
  pageEyebrowEl.textContent = meta.eyebrow;
  pageTitleEl.textContent = meta.title;
  document.title = `Commander Auth · ${meta.document}`;

  renderRoute();
}

async function renderRoute() {
  if (!state.mode) {
    return;
  }

  const token = ++renderToken;

  try {
    await PAGES[state.route](token);
  } catch (error) {
    if (token !== renderToken) {
      return;
    }

    if (error instanceof ApiError && error.status === 401) {
      signOut(
        state.mode === 'session'
          ? 'Your session expired. Sign in again.'
          : 'Your API key was rejected. Sign in again.',
      );
      return;
    }

    renderPageError(error);
  }
}

function renderPageError(error) {
  const forbidden = error instanceof ApiError && error.status === 403;
  const title = forbidden ? 'Not available for this account' : 'Could not load this page';
  const message = forbidden
    ? `This account is missing a scope this page needs. ${error.message}`
    : error.message || 'Something went wrong while loading the page.';

  setActions('');

  viewEl.innerHTML = `
    <div class="card empty">
      <span class="empty-icon">${icon(forbidden ? 'shield' : 'alert')}</span>
      <h3>${esc(title)}</h3>
      <p>${esc(message)}</p>
      <button type="button" class="button" data-action="retry">Try again</button>
    </div>`;

  viewEl.querySelector('[data-action="retry"]')?.addEventListener('click', () => renderRoute());
}

function skeletonTable() {
  return '<div class="skeleton skeleton-table"></div>';
}

function errorRow(colspan, message) {
  return `<tr><td colspan="${colspan}"><div class="table-empty table-empty--error"><span class="table-empty__icon">${icon('alert')}</span><span class="table-empty__title">${esc(message)}</span><span class="table-empty__hint">Refresh to try again.</span></div></td></tr>`;
}

// ---------------------------------------------------------------------------
// Overview
// ---------------------------------------------------------------------------

function overviewActions() {
  const ranges = [7, 30, 90];

  return `
    <div class="segmented" role="group" aria-label="Time range">
      ${ranges
        .map(
          (range) =>
            `<button type="button" data-range="${range}" aria-pressed="${state.range === range}">${range}d</button>`,
        )
        .join('')}
    </div>
    <button type="button" class="button" data-action="refresh">${icon('refresh')} Refresh</button>`;
}

function deltaMeta(current, previous) {
  if (previous === 0) {
    if (current === 0) {
      return '<span class="delta flat">no change</span>';
    }

    return '<span class="delta up">new</span>';
  }

  const percent = ((current - previous) / previous) * 100;

  if (Math.abs(percent) < 0.5) {
    return '<span class="delta flat">no change</span>';
  }

  const arrow = percent > 0 ? '↑' : '↓';
  const tone = percent > 0 ? 'up' : 'down';

  return `<span class="delta ${tone}">${arrow} ${Math.abs(percent).toFixed(0)}%</span>`;
}

function kpiCard({ label, value, meta, iconName }) {
  return `
    <div class="card kpi">
      <div class="kpi-label">
        <span>${esc(label)}</span>
        <span class="kpi-icon">${icon(iconName)}</span>
      </div>
      <div class="kpi-value">${value}</div>
      <div class="kpi-meta">${meta}</div>
    </div>`;
}

async function renderOverview(token) {
  viewEl.innerHTML = `
    <div class="skeleton-grid">
      <div class="skeleton skeleton-kpi"></div>
      <div class="skeleton skeleton-kpi"></div>
      <div class="skeleton skeleton-kpi"></div>
      <div class="skeleton skeleton-kpi"></div>
    </div>
    <div class="skeleton skeleton-chart"></div>
    <div class="grid-2">${skeletonTable()}${skeletonTable()}</div>`;

  setActions(overviewActions());

  actionsEl.querySelectorAll('[data-range]').forEach((button) => {
    button.addEventListener('click', () => {
      const range = Number(button.dataset.range);

      if (range === state.range) {
        return;
      }

      state.range = range;
      renderRoute();
    });
  });

  actionsEl
    .querySelector('[data-action="refresh"]')
    ?.addEventListener('click', () => renderRoute());

  const to = new Date();
  const from = new Date(to.getTime() - state.range * DAY_MS);
  const previousTo = from;
  const previousFrom = new Date(from.getTime() - state.range * DAY_MS);
  const window = `from=${encodeURIComponent(from.toISOString())}&to=${encodeURIComponent(to.toISOString())}`;
  const previousWindow = `from=${encodeURIComponent(previousFrom.toISOString())}&to=${encodeURIComponent(previousTo.toISOString())}`;

  const results = await Promise.allSettled([
    api(`/v1/usage/summary?${window}`),
    api(`/v1/usage/summary?${previousWindow}`),
    api(`/v1/usage/series?${window}&interval=day`),
    api('/v1/otp/verifications?limit=5'),
    api('/v1/notifications/deliveries?limit=5'),
  ]);

  if (token !== renderToken) {
    return;
  }

  // The summary is the only response the page cannot render without. Every
  // other section degrades to an inline message so a single failing endpoint
  // (for example delivery history while the mail worker is down) never blanks
  // the whole Overview.
  const summaryResult = results[0];

  if (summaryResult.status === 'rejected') {
    throw summaryResult.reason;
  }

  const summary = summaryResult.value;
  const previous = results[1].status === 'fulfilled' ? results[1].value : null;
  const series = results[2].status === 'fulfilled' ? results[2].value : null;
  const recentVerifications = results[3].status === 'fulfilled' ? results[3].value : null;
  const recentDeliveries = results[4].status === 'fulfilled' ? results[4].value : null;

  if (series) {
    state.series = series.points;
    state.chartInterval = 'day';
  }

  const generated = summary.counts['otp.generated'] ?? 0;
  const verified = summary.counts['otp.verified'] ?? 0;
  const sent = summary.counts['email.sent'] ?? 0;
  const failed = summary.counts['email.failed'] ?? 0;
  const rate = generated === 0 ? 0 : (verified / generated) * 100;

  const comparedWithPrevious = (current, key) =>
    previous
      ? `${deltaMeta(current, previous.counts[key] ?? 0)} <span>vs previous ${state.range}d</span>`
      : '<span>Comparison unavailable</span>';

  const verificationRows = !recentVerifications
    ? errorRow(3, 'Could not load recent verifications.')
    : recentVerifications.items.length === 0
      ? `<tr><td colspan="3"><div class="table-empty">No verifications yet.</div></td></tr>`
      : recentVerifications.items
          .map(
            (item) => `
              <tr>
                <td class="cell-email" title="${esc(item.email)}">${esc(item.email)}</td>
                <td>${pill(titleCase(item.status), verificationTone(item.status))}</td>
                <td class="dim nowrap" title="${esc(formatFull(item.createdAt))}">${esc(relativeTime(item.createdAt))}</td>
              </tr>`,
          )
          .join('');

  const deliveryRows = !recentDeliveries
    ? errorRow(3, 'Could not load recent deliveries.')
    : recentDeliveries.items.length === 0
      ? `<tr><td colspan="3"><div class="table-empty">No deliveries yet.</div></td></tr>`
      : recentDeliveries.items
          .map(
            (item) => `
              <tr>
                <td>${pill(titleCase(item.status), deliveryTone(item.status))}</td>
                <td class="dim">${esc(item.provider)}</td>
                <td class="dim nowrap" title="${esc(formatFull(item.createdAt))}">${esc(relativeTime(item.createdAt))}</td>
              </tr>`,
          )
          .join('');

  viewEl.innerHTML = `
    <div class="grid-kpi">
      ${kpiCard({
        label: 'OTP generated',
        value: formatNumber(generated),
        meta: comparedWithPrevious(generated, 'otp.generated'),
        iconName: 'code',
      })}
      ${kpiCard({
        label: 'Verified',
        value: formatNumber(verified),
        meta: comparedWithPrevious(verified, 'otp.verified'),
        iconName: 'check',
      })}
      ${kpiCard({
        label: 'Verification rate',
        value: `${rate.toFixed(1)}%`,
        meta: `<span>${formatNumber(verified)} of ${formatNumber(generated)} codes</span>`,
        iconName: 'shield',
      })}
      ${kpiCard({
        label: 'Email failures',
        value: formatNumber(failed),
        meta: `<span>${formatNumber(sent)} delivered</span>`,
        iconName: 'mail',
      })}
    </div>

    ${
      failed > 0
        ? `<div class="notice">${icon('alert')} <span>${formatNumber(failed)} email${failed === 1 ? '' : 's'} failed in this window. Check <a class="inline-link" href="#deliveries">deliveries</a> for the provider error.</span></div>`
        : ''
    }

    <div class="card chart-card">
      <div class="card-head">
        <div>
          <p class="card-title">Verification volume</p>
          <p class="card-sub">UTC days · last ${state.range} days</p>
        </div>
        <div class="legend">
          <span><i class="legend-swatch swatch-generated"></i>Generated</span>
          <span><i class="legend-swatch swatch-verified"></i>Verified</span>
        </div>
      </div>
      ${
        series
          ? '<div class="chart-wrap" id="usageChart"></div>'
          : '<div class="table-empty table-empty--error">Could not load the usage series. The totals above are still current.</div>'
      }
    </div>

    <div class="grid-2">
      <div class="card table-card">
        <div class="card-head padded">
          <div>
            <p class="card-title">Recent verifications</p>
            <p class="card-sub">Newest first</p>
          </div>
          <a class="inline-link" href="#verifications">View all ${icon('arrow')}</a>
        </div>
        <div class="table-scroll">
          <table>
            <thead><tr><th>Recipient</th><th>Status</th><th>Created</th></tr></thead>
            <tbody>${verificationRows}</tbody>
          </table>
        </div>
      </div>

      <div class="card table-card">
        <div class="card-head padded">
          <div>
            <p class="card-title">Recent deliveries</p>
            <p class="card-sub">Provider attempts</p>
          </div>
          <a class="inline-link" href="#deliveries">View all ${icon('arrow')}</a>
        </div>
        <div class="table-scroll">
          <table>
            <thead><tr><th>Status</th><th>Provider</th><th>Created</th></tr></thead>
            <tbody>${deliveryRows}</tbody>
          </table>
        </div>
      </div>
    </div>`;

  const chart = document.getElementById('usageChart');

  if (chart && series) {
    mountChart(chart, series.points, 'day');
  }
}

// ---------------------------------------------------------------------------
// Chart
// ---------------------------------------------------------------------------

function niceCeil(value) {
  if (value <= 1) {
    return 1;
  }

  const exponent = 10 ** Math.floor(Math.log10(value));
  const fraction = value / exponent;
  const steps = [1, 1.2, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10];
  const nice = steps.find((step) => fraction <= step) ?? 10;

  return nice * exponent;
}

function mountChart(wrap, points, interval) {
  const values = points.map((point) => ({
    bucket: point.bucket,
    generated: point.counts['otp.generated'] ?? 0,
    verified: point.counts['otp.verified'] ?? 0,
  }));

  if (values.length === 0) {
    wrap.innerHTML = '<div class="table-empty">No usage data for this window.</div>';
    return;
  }

  const width = Math.max(wrap.clientWidth || 720, 320);
  const height = 250;
  const pad = { top: 16, right: 16, bottom: 28, left: 44 };
  const innerW = width - pad.left - pad.right;
  const innerH = height - pad.top - pad.bottom;
  const max = Math.max(1, ...values.map((point) => Math.max(point.generated, point.verified)));
  const top = niceCeil(max);
  const stepX = values.length > 1 ? innerW / (values.length - 1) : 0;
  const px = (index) => pad.left + (values.length > 1 ? index * stepX : innerW / 2);
  const py = (value) => pad.top + innerH - (value / top) * innerH;

  const path = (key) =>
    values
      .map(
        (point, index) =>
          `${index === 0 ? 'M' : 'L'}${px(index).toFixed(1)} ${py(point[key]).toFixed(1)}`,
      )
      .join(' ');

  const area = `${path('generated')} L${px(values.length - 1).toFixed(1)} ${(pad.top + innerH).toFixed(1)} L${px(0).toFixed(1)} ${(pad.top + innerH).toFixed(1)} Z`;

  const grid = [0, 1, 2, 3, 4]
    .map((index) => {
      const value = (top / 4) * index;
      const y = py(value);

      return `<line class="grid-line" x1="${pad.left}" x2="${width - pad.right}" y1="${y.toFixed(1)}" y2="${y.toFixed(1)}" /><text class="axis-label" x="${pad.left - 8}" y="${(y + 3.5).toFixed(1)}" text-anchor="end">${formatNumber(Math.round(value))}</text>`;
    })
    .join('');

  const labelCount = Math.min(6, values.length);
  const indices = new Set();

  for (let index = 0; index < labelCount; index += 1) {
    indices.add(Math.round((index / Math.max(1, labelCount - 1)) * (values.length - 1)));
  }

  const xLabels = [...indices]
    .map((index) => {
      const anchor = index === 0 ? 'start' : index === values.length - 1 ? 'end' : 'middle';

      return `<text class="axis-label" x="${px(index).toFixed(1)}" y="${height - 8}" text-anchor="${anchor}">${esc(formatBucket(values[index].bucket, interval))}</text>`;
    })
    .join('');

  wrap.innerHTML = `
    <svg viewBox="0 0 ${width} ${height}" role="img" aria-label="Generated and verified OTPs per day">
      ${grid}
      <path class="chart-area" d="${area}" />
      <path class="series-generated" d="${path('generated')}" />
      <path class="series-verified" d="${path('verified')}" />
      <line class="chart-guide" x1="0" x2="0" y1="${pad.top}" y2="${pad.top + innerH}" opacity="0" />
      <circle class="chart-dot dot-generated" r="3.5" cx="0" cy="0" opacity="0" />
      <circle class="chart-dot dot-verified" r="3.5" cx="0" cy="0" opacity="0" />
      ${xLabels}
    </svg>
    <div class="chart-tip" role="status"></div>`;

  const svg = wrap.querySelector('svg');
  const tip = wrap.querySelector('.chart-tip');
  const guide = wrap.querySelector('.chart-guide');
  const generatedDot = wrap.querySelector('.dot-generated');
  const verifiedDot = wrap.querySelector('.dot-verified');

  const showPoint = (index) => {
    const point = values[index];
    const x = px(index);
    const generatedY = py(point.generated);
    const verifiedY = py(point.verified);

    guide.setAttribute('x1', x.toFixed(1));
    guide.setAttribute('x2', x.toFixed(1));
    guide.setAttribute('opacity', '1');
    generatedDot.setAttribute('cx', x.toFixed(1));
    generatedDot.setAttribute('cy', generatedY.toFixed(1));
    generatedDot.setAttribute('opacity', '1');
    verifiedDot.setAttribute('cx', x.toFixed(1));
    verifiedDot.setAttribute('cy', verifiedY.toFixed(1));
    verifiedDot.setAttribute('opacity', '1');

    tip.innerHTML = `<strong>${esc(formatBucket(point.bucket, interval))}</strong><span>Generated ${formatNumber(point.generated)} · Verified ${formatNumber(point.verified)}</span>`;

    const rect = svg.getBoundingClientRect();
    const left = (x / width) * rect.width;
    const top = (Math.min(generatedY, verifiedY) / height) * rect.height - 12;

    tip.style.left = `${Math.max(64, Math.min(rect.width - 64, left))}px`;
    tip.style.top = `${top}px`;
    tip.classList.add('is-visible');
  };

  const hidePoint = () => {
    guide.setAttribute('opacity', '0');
    generatedDot.setAttribute('opacity', '0');
    verifiedDot.setAttribute('opacity', '0');
    tip.classList.remove('is-visible');
  };

  svg.addEventListener('mousemove', (event) => {
    const rect = svg.getBoundingClientRect();

    if (rect.width === 0) {
      return;
    }

    const x = ((event.clientX - rect.left) / rect.width) * width;
    const index = Math.max(
      0,
      Math.min(values.length - 1, Math.round((x - pad.left) / (stepX === 0 ? innerW || 1 : stepX))),
    );

    showPoint(index);
  });

  svg.addEventListener('mouseleave', hidePoint);
}

// ---------------------------------------------------------------------------
// Verifications
// ---------------------------------------------------------------------------

function verificationActions() {
  return `
    <div class="segmented" role="group" aria-label="Filter by status">
      ${VERIFICATION_FILTERS.map(
        ([value, label]) =>
          `<button type="button" data-status="${value}" aria-pressed="${state.verificationStatus === value}">${label}</button>`,
      ).join('')}
    </div>
    <button type="button" class="button" data-action="refresh">${icon('refresh')} Refresh</button>`;
}

function verificationTable() {
  const rows = state.verifications;

  if (rows.length === 0) {
    return `
      <div class="card empty">
        <span class="empty-icon">${icon('mail')}</span>
        <h3>No verifications${state.verificationStatus ? ' with this status' : ' yet'}</h3>
        <p>Generate an OTP through the API and it will appear here within a second.</p>
      </div>`;
  }

  return `
    <div class="card table-card">
      <div class="table-scroll">
        <table>
          <thead>
            <tr>
              <th>Recipient</th>
              <th>Status</th>
              <th>Attempts</th>
              <th>Resends</th>
              <th>Created</th>
              <th>Expires</th>
            </tr>
          </thead>
          <tbody>
            ${rows
              .map(
                (item) => `
                  <tr>
                    <td class="cell-email" title="${esc(item.email)}">${esc(item.email)}</td>
                    <td>${pill(titleCase(item.status), verificationTone(item.status))}</td>
                    <td class="mono">${item.attempts} / ${item.maxAttempts}</td>
                    <td class="mono">${item.resendCount}</td>
                    <td class="dim nowrap" title="${esc(formatFull(item.createdAt))}">${esc(relativeTime(item.createdAt))}</td>
                    <td class="dim nowrap" title="${esc(formatFull(item.expiresAt))}">${esc(formatDate(item.expiresAt))}</td>
                  </tr>`,
              )
              .join('')}
          </tbody>
        </table>
      </div>
      <div class="table-foot">
        <span>${rows.length} shown${state.verificationCursor ? '+' : ''}</span>
        ${
          state.verificationCursor
            ? '<button type="button" class="button small" data-action="load-more">Load more</button>'
            : '<span class="dim">End of results</span>'
        }
      </div>
    </div>`;
}

async function renderVerifications(token) {
  state.verifications = [];
  state.verificationCursor = null;
  setActions(verificationActions());
  viewEl.innerHTML = skeletonTable();

  actionsEl.querySelectorAll('[data-status]').forEach((button) => {
    button.addEventListener('click', () => {
      const status = button.dataset.status ?? '';

      if (status === state.verificationStatus) {
        return;
      }

      state.verificationStatus = status;
      renderRoute();
    });
  });

  actionsEl
    .querySelector('[data-action="refresh"]')
    ?.addEventListener('click', () => renderRoute());

  await loadVerifications(token, true);
}

async function loadVerifications(token, replace) {
  const query = new URLSearchParams({ limit: String(PAGE_SIZE) });

  if (state.verificationStatus) {
    query.set('status', state.verificationStatus);
  }

  if (!replace && state.verificationCursor) {
    query.set('cursor', state.verificationCursor);
  }

  const page = await api(`/v1/otp/verifications?${query.toString()}`);

  if (token !== renderToken) {
    return;
  }

  state.verifications = replace ? page.items : [...state.verifications, ...page.items];
  state.verificationCursor = page.nextCursor;
  viewEl.innerHTML = verificationTable();
  bindLoadMore(token, loadVerifications);
}

// ---------------------------------------------------------------------------
// Deliveries
// ---------------------------------------------------------------------------

function deliveryActions() {
  return `<button type="button" class="button" data-action="refresh">${icon('refresh')} Refresh</button>`;
}

function deliveryTable() {
  const rows = state.deliveries;

  if (rows.length === 0) {
    return `
      <div class="card empty">
        <span class="empty-icon">${icon('check')}</span>
        <h3>No deliveries yet</h3>
        <p>Once an OTP is generated, the worker picks it up and its provider attempt appears here.</p>
      </div>`;
  }

  return `
    <div class="card table-card">
      <div class="table-scroll">
        <table>
          <thead>
            <tr>
              <th>Status</th>
              <th>Provider</th>
              <th>Attempts</th>
              <th>Last error</th>
              <th>Created</th>
              <th>Sent</th>
            </tr>
          </thead>
          <tbody>
            ${rows
              .map(
                (item) => `
                  <tr>
                    <td>${pill(titleCase(item.status), deliveryTone(item.status))}</td>
                    <td class="dim">${esc(item.provider)}</td>
                    <td class="mono">${item.attempts} / ${item.maxAttempts}</td>
                    <td class="cell-error" title="${esc(item.lastError ?? '')}">${item.lastError ? esc(item.lastError) : '<span class="dim">—</span>'}</td>
                    <td class="dim nowrap" title="${esc(formatFull(item.createdAt))}">${esc(relativeTime(item.createdAt))}</td>
                    <td class="dim nowrap" title="${esc(formatFull(item.sentAt))}">${item.sentAt ? esc(relativeTime(item.sentAt)) : '<span class="dim">—</span>'}</td>
                  </tr>`,
              )
              .join('')}
          </tbody>
        </table>
      </div>
      <div class="table-foot">
        <span>${rows.length} shown${state.deliveryCursor ? '+' : ''}</span>
        ${
          state.deliveryCursor
            ? '<button type="button" class="button small" data-action="load-more">Load more</button>'
            : '<span class="dim">End of results</span>'
        }
      </div>
    </div>`;
}

async function renderDeliveries(token) {
  state.deliveries = [];
  state.deliveryCursor = null;
  setActions(deliveryActions());
  viewEl.innerHTML = skeletonTable();

  actionsEl
    .querySelector('[data-action="refresh"]')
    ?.addEventListener('click', () => renderRoute());

  await loadDeliveries(token, true);
}

async function loadDeliveries(token, replace) {
  const query = new URLSearchParams({ limit: String(PAGE_SIZE) });

  if (!replace && state.deliveryCursor) {
    query.set('cursor', state.deliveryCursor);
  }

  const page = await api(`/v1/notifications/deliveries?${query.toString()}`);

  if (token !== renderToken) {
    return;
  }

  state.deliveries = replace ? page.items : [...state.deliveries, ...page.items];
  state.deliveryCursor = page.nextCursor;
  viewEl.innerHTML = deliveryTable();
  bindLoadMore(token, loadDeliveries);
}

function bindLoadMore(token, loader) {
  viewEl.querySelector('[data-action="load-more"]')?.addEventListener('click', async (event) => {
    const button = event.currentTarget;
    button.disabled = true;
    button.textContent = 'Loading…';

    try {
      await loader(token, false);
    } catch (error) {
      if (error instanceof ApiError && error.status === 401) {
        signOut('Your API key was rejected. Sign in again.');
        return;
      }

      toast(error.message || 'Could not load more results.', 'error');
      button.disabled = false;
      button.textContent = 'Load more';
    }
  });
}

// ---------------------------------------------------------------------------
// Projects
// ---------------------------------------------------------------------------

/** Whether the signed-in caller may create or delete projects. */
function canManageProjects() {
  if (state.mode === 'session') {
    return state.role === 'OWNER' || state.role === 'ADMIN';
  }

  // In key mode the console does not know the key's scopes until a page loads
  // them; the API is the authority and answers 403 if the key cannot write.
  return true;
}

async function loadProjects() {
  if (state.projects) {
    return state.projects;
  }

  const response = await api('/v1/projects');
  state.projects = response.items;
  return state.projects;
}

function projectName(id) {
  if (!id) {
    return 'Organization-wide';
  }

  return state.projects?.find((project) => project.id === id)?.name ?? 'Project';
}

function projectsActions() {
  const create = canManageProjects()
    ? `<button type="button" class="button primary" data-action="create-project">${icon('plus')} New project</button>`
    : '';

  return `
    <button type="button" class="button" data-action="refresh">${icon('refresh')} Refresh</button>
    ${create}`;
}

function projectsTable() {
  const projects = state.projects ?? [];

  if (projects.length === 0) {
    return `
      <div class="card empty">
        <span class="empty-icon">${icon('folder')}</span>
        <h3>No projects yet</h3>
        <p>A project groups API keys for one app or environment, and lists the browser origins allowed to use them.</p>
        ${
          canManageProjects()
            ? `<button type="button" class="button primary" data-action="create-project">${icon('plus')} New project</button>`
            : ''
        }
      </div>`;
  }

  return `
    <div class="card table-card">
      <div class="table-scroll">
        <table>
          <thead>
            <tr>
              <th>Project</th>
              <th>Allowed origins</th>
              <th>Created</th>
              <th></th>
            </tr>
          </thead>
          <tbody>
            ${projects
              .map(
                (project) => `
                  <tr>
                    <td><span class="strong">${esc(project.name)}</span></td>
                    <td>${
                      project.allowedOrigins.length === 0
                        ? '<span class="dim">Any origin</span>'
                        : `<span class="chips">${project.allowedOrigins
                            .slice(0, 2)
                            .map((origin) => `<span class="chip">${esc(origin)}</span>`)
                            .join('')}${
                            project.allowedOrigins.length > 2
                              ? `<span class="chip chip-more">+${project.allowedOrigins.length - 2}</span>`
                              : ''
                          }</span>`
                    }</td>
                    <td class="dim nowrap" title="${esc(formatFull(project.createdAt))}">${esc(formatDate(project.createdAt))}</td>
                    <td class="row-actions">
                      ${
                        canManageProjects()
                          ? `<button type="button" class="button small danger" data-delete-project="${esc(project.id)}" data-label="${esc(project.name)}">${icon('trash')} Delete</button>`
                          : '<span class="dim">—</span>'
                      }
                    </td>
                  </tr>`,
              )
              .join('')}
          </tbody>
        </table>
      </div>
      <div class="table-foot">
        <span>${projects.length} project${projects.length === 1 ? '' : 's'}</span>
        <span class="dim">Keys keep working if their project is deleted.</span>
      </div>
    </div>`;
}

async function renderProjects(token) {
  setActions(projectsActions());
  viewEl.innerHTML = skeletonTable();

  actionsEl
    .querySelector('[data-action="refresh"]')
    ?.addEventListener('click', () => renderRoute());
  actionsEl
    .querySelector('[data-action="create-project"]')
    ?.addEventListener('click', () => openCreateProjectDialog());

  // Always refetch: another tab may have added a project.
  state.projects = null;
  const response = await api('/v1/projects');

  if (token !== renderToken) {
    return;
  }

  state.projects = response.items;
  viewEl.innerHTML = projectsTable();

  viewEl
    .querySelector('[data-action="create-project"]')
    ?.addEventListener('click', () => openCreateProjectDialog());
  viewEl.querySelectorAll('[data-delete-project]').forEach((button) => {
    button.addEventListener('click', () => {
      openDeleteProjectDialog(
        button.dataset.deleteProject ?? '',
        button.dataset.label ?? 'This project',
      );
    });
  });
}

function openCreateProjectDialog() {
  openDialog(`
    <form id="createProjectForm" novalidate>
      <div class="dialog-head">
        <h2>New project</h2>
        <p>A project groups keys for one app or environment. You can change it later.</p>
      </div>
      <div class="dialog-body">
        <div class="field">
          <label for="projectName">Name</label>
          <input id="projectName" class="input" type="text" maxlength="80" placeholder="Production web app" autocomplete="off" />
          <span class="hint">A name your team will recognise, for example “Staging API”.</span>
        </div>

        <div class="field">
          <label for="projectOrigins">Allowed browser origins</label>
          <textarea id="projectOrigins" class="input" rows="3" placeholder="https://app.example.com&#10;https://staging.example.com"></textarea>
          <span class="hint">One origin per line, scheme and host only. Leave empty to allow any origin.</span>
        </div>

        <p class="field-error" data-dialog-error hidden></p>
      </div>
      <div class="dialog-foot">
        <button type="button" class="button" data-dialog="cancel">Cancel</button>
        <button type="submit" class="button primary">Create project</button>
      </div>
    </form>`);

  const form = dialogEl.querySelector('#createProjectForm');

  form.querySelector('[data-dialog="cancel"]')?.addEventListener('click', closeDialog);

  form.addEventListener('submit', async (event) => {
    event.preventDefault();

    const submit = form.querySelector('[type="submit"]');
    const name = form.querySelector('#projectName').value.trim();
    const origins = form
      .querySelector('#projectOrigins')
      .value.split('\n')
      .map((line) => line.trim())
      .filter(Boolean);

    if (!name) {
      dialogError('Give the project a name.');
      return;
    }

    submit.disabled = true;

    try {
      await api('/v1/projects', {
        method: 'POST',
        body: { name, allowedOrigins: origins },
      });
      state.projects = null;
      closeDialog();
      toast('Project created.', 'success');
      renderRoute();
    } catch (error) {
      dialogError(error.message || 'Could not create the project.');
    } finally {
      submit.disabled = false;
    }
  });
}

function openDeleteProjectDialog(id, label) {
  openDialog(`
    <div class="dialog-head">
      <h2>Delete this project?</h2>
      <p><strong>${esc(label)}</strong> will be removed. API keys issued for it keep working until you revoke them, but they will no longer be grouped.</p>
    </div>
    <div class="dialog-body">
      <p class="field-error" data-dialog-error hidden></p>
    </div>
    <div class="dialog-foot">
      <button type="button" class="button" data-dialog="cancel">Cancel</button>
      <button type="button" class="button danger-solid" data-dialog="delete">Delete project</button>
    </div>`);

  dialogEl.querySelector('[data-dialog="cancel"]')?.addEventListener('click', closeDialog);

  const remove = dialogEl.querySelector('[data-dialog="delete"]');

  remove?.addEventListener('click', async () => {
    remove.disabled = true;

    try {
      await api(`/v1/projects/${encodeURIComponent(id)}`, { method: 'DELETE' });
      state.projects = null;
      closeDialog();
      toast('Project deleted.', 'success');
      renderRoute();
    } catch (error) {
      remove.disabled = false;
      dialogError(error.message || 'Could not delete the project.');
    }
  });
}

// ---------------------------------------------------------------------------
// API keys
// ---------------------------------------------------------------------------

function keyStatus(key) {
  if (key.revokedAt) {
    return { label: 'Revoked', tone: 'pill-danger', active: false };
  }

  if (key.expiresAt && new Date(key.expiresAt).getTime() <= Date.now()) {
    return { label: 'Expired', tone: 'pill-warn', active: false };
  }

  return { label: 'Active', tone: 'pill-ok', active: true };
}

function scopeChips(scopes) {
  const visible = scopes.slice(0, 3);
  const rest = scopes.length - visible.length;

  return `<span class="chips">${visible.map((scope) => `<span class="chip">${esc(scope)}</span>`).join('')}${
    rest > 0 ? `<span class="chip chip-more">+${rest}</span>` : ''
  }</span>`;
}

function keysActions() {
  return `
    <button type="button" class="button" data-action="refresh">${icon('refresh')} Refresh</button>
    <button type="button" class="button primary" data-action="create-key">${icon('plus')} Create key</button>`;
}

function newKeyCallout() {
  if (!state.newKey) {
    return '';
  }

  return `
    <div class="callout">
      <div class="callout-copy">
        <strong>Copy your new key now</strong>
        <p>The full secret is shown once. Store it in your server's environment, not in the browser.</p>
      </div>
      <div class="callout-actions">
        <div class="key-reveal">
          <code>${esc(state.newKey)}</code>
          <button type="button" class="button small" data-action="copy-new-key">${icon('copy')} Copy</button>
        </div>
        <button type="button" class="button ghost small" data-action="dismiss-new-key">Dismiss</button>
      </div>
    </div>`;
}

function keysTable() {
  const keys = state.keys ?? [];

  if (keys.length === 0) {
    return `
      <div class="card empty">
        <span class="empty-icon">${icon('key')}</span>
        <h3>No API keys yet</h3>
        <p>Create a key for each server or environment so you can revoke one without breaking the others.</p>
        <button type="button" class="button primary" data-action="create-key">${icon('plus')} Create key</button>
      </div>`;
  }

  return `
    <div class="card table-card table-card--keys">
      <div class="table-scroll">
        <table>
          <thead>
            <tr>
              <th>Label</th>
              <th>Project</th>
              <th>Environment</th>
              <th>Scopes</th>
              <th>Last used</th>
              <th>Created</th>
              <th>Status</th>
              <th></th>
            </tr>
          </thead>
          <tbody>
            ${keys
              .map((key) => {
                const status = keyStatus(key);
                const isCaller = key.id === state.caller?.keyId;
                const label = key.label || 'Untitled key';

                return `
                  <tr>
                    <td>
                      <span class="strong">${esc(label)}</span>
                      ${isCaller ? '<span class="chip chip-current">this key</span>' : ''}
                      <div class="mono dim">${esc(key.publicIdentifier)}</div>
                    </td>
                    <td class="dim nowrap">${esc(projectName(key.projectId))}</td>
                    <td><span class="pill plain pill-neutral">${esc(key.environment)}</span></td>
                    <td>${scopeChips(key.scopes)}</td>
                    <td class="dim nowrap" title="${esc(formatFull(key.lastUsedAt))}">${esc(key.lastUsedAt ? relativeTime(key.lastUsedAt) : 'Never')}</td>
                    <td class="dim nowrap" title="${esc(formatFull(key.createdAt))}">${esc(formatDate(key.createdAt))}</td>
                    <td>${pill(status.label, status.tone)}</td>
                    <td class="row-actions">
                      ${
                        status.active && !isCaller
                          ? `<button type="button" class="button small danger" data-revoke="${esc(key.id)}" data-label="${esc(label)}">${icon('trash')} Revoke</button>`
                          : '<span class="dim">—</span>'
                      }
                    </td>
                  </tr>`;
              })
              .join('')}
          </tbody>
        </table>
      </div>
      <div class="table-foot">
        <span>${keys.length} key${keys.length === 1 ? '' : 's'}</span>
        <span class="dim">Secrets are shown once, at creation.</span>
      </div>
    </div>`;
}

async function renderKeys(token) {
  setActions(keysActions());
  viewEl.innerHTML = skeletonTable();

  actionsEl
    .querySelector('[data-action="refresh"]')
    ?.addEventListener('click', () => renderRoute());
  actionsEl
    .querySelector('[data-action="create-key"]')
    ?.addEventListener('click', () => openCreateKeyDialog());

  const response = await api('/v1/api-keys');

  // Project names are decoration on this page; a key without client:read
  // still lists its keys.
  await loadProjects().catch(() => null);

  if (token !== renderToken) {
    return;
  }

  state.keys = response.items;
  state.caller = response.caller;
  viewEl.innerHTML = `${newKeyCallout()}${keysTable()}`;

  viewEl
    .querySelector('[data-action="create-key"]')
    ?.addEventListener('click', () => openCreateKeyDialog());
  viewEl.querySelector('[data-action="copy-new-key"]')?.addEventListener('click', async () => {
    if (!state.newKey) {
      return;
    }

    const copied = await copyText(state.newKey);
    toast(
      copied ? 'Key copied to the clipboard.' : 'Copy failed. Select the key manually.',
      copied ? 'success' : 'error',
    );
  });
  viewEl.querySelector('[data-action="dismiss-new-key"]')?.addEventListener('click', () => {
    state.newKey = null;
    viewEl.querySelector('.callout')?.remove();
  });

  viewEl.querySelectorAll('[data-revoke]').forEach((button) => {
    button.addEventListener('click', () => {
      openRevokeDialog(button.dataset.revoke ?? '', button.dataset.label ?? 'This key');
    });
  });
}

async function openCreateKeyDialog() {
  const grantable = API_SCOPES.filter((scope) => state.caller?.scopes?.includes(scope));
  const scopes = grantable.length > 0 ? grantable : API_SCOPES;
  const projects = await loadProjects().catch(() => null);
  const projectOptions = (projects ?? [])
    .map(
      (project, index) =>
        `<option value="${esc(project.id)}"${index === 0 ? ' selected' : ''}>${esc(project.name)}</option>`,
    )
    .join('');

  openDialog(`
    <form id="createKeyForm" novalidate>
      <div class="dialog-head">
        <h2>Create an API key</h2>
        <p>The secret is returned once. A new key can only hold scopes your account already has.</p>
      </div>
      <div class="dialog-body">
        <div class="field">
          <label for="keyLabel">Label</label>
          <input id="keyLabel" class="input" type="text" maxlength="100" placeholder="Production server" autocomplete="off" />
          <span class="hint">A name you will recognise later, for example “Staging worker”.</span>
        </div>

        <div class="field">
          <label for="keyProject">Project</label>
          <select id="keyProject" class="select">
            <option value="">No project (organization-wide)</option>
            ${projectOptions}
          </select>
          <span class="hint">Attach the key to the app or environment that will use it.</span>
        </div>

        <div class="field">
          <label for="keyEnv">Environment</label>
          <select id="keyEnv" class="select">
            <option value="live">Live</option>
            <option value="test">Test</option>
          </select>
        </div>

        <div class="field">
          <span class="field-label">Scopes</span>
          <div class="checkbox-grid">
            ${scopes
              .map(
                (scope) => `
                  <label class="check">
                    <input type="checkbox" name="scopes" value="${esc(scope)}" checked />
                    <span>${esc(scope)}</span>
                  </label>`,
              )
              .join('')}
          </div>
          <span class="hint">Requested scopes must be a subset of what your account can grant.</span>
        </div>

        <div class="field">
          <label for="keyExpiry">Expiry</label>
          <select id="keyExpiry" class="select">
            <option value="never">Never</option>
            <option value="30">After 30 days</option>
            <option value="90">After 90 days</option>
            <option value="365">After 1 year</option>
          </select>
        </div>

        <p class="field-error" data-dialog-error hidden></p>
      </div>
      <div class="dialog-foot">
        <button type="button" class="button" data-dialog="cancel">Cancel</button>
        <button type="submit" class="button primary">Create key</button>
      </div>
    </form>`);

  const form = dialogEl.querySelector('#createKeyForm');

  form.querySelector('[data-dialog="cancel"]')?.addEventListener('click', closeDialog);

  form.addEventListener('submit', async (event) => {
    event.preventDefault();

    const submit = form.querySelector('[type="submit"]');
    const selected = [...form.querySelectorAll('input[name="scopes"]:checked')].map(
      (input) => input.value,
    );

    if (selected.length === 0) {
      dialogError('Select at least one scope.');
      return;
    }

    submit.disabled = true;

    try {
      const label = form.querySelector('#keyLabel').value.trim();
      const projectId = form.querySelector('#keyProject')?.value ?? '';
      const environment = form.querySelector('#keyEnv').value;
      const expiry = form.querySelector('#keyExpiry').value;
      const body = { scopes: selected, environment };

      if (label) {
        body.label = label;
      }

      if (projectId) {
        body.projectId = projectId;
      }

      if (expiry !== 'never') {
        body.expiresAt = new Date(Date.now() + Number(expiry) * DAY_MS).toISOString();
      }

      const created = await api('/v1/api-keys', { method: 'POST', body });

      state.newKey = created.key;
      closeDialog();
      toast('API key created. Copy it before leaving this page.', 'success');
      renderRoute();
    } catch (error) {
      dialogError(error.message || 'Could not create the key.');
    } finally {
      submit.disabled = false;
    }
  });
}

function openRevokeDialog(id, label) {
  openDialog(`
    <div class="dialog-head">
      <h2>Revoke this key?</h2>
      <p><strong>${esc(label)}</strong> will stop working immediately. Any server still using it will receive 401 responses. This cannot be undone.</p>
    </div>
    <div class="dialog-body">
      <p class="field-error" data-dialog-error hidden></p>
    </div>
    <div class="dialog-foot">
      <button type="button" class="button" data-dialog="cancel">Cancel</button>
      <button type="button" class="button danger-solid" data-dialog="revoke">Revoke key</button>
    </div>`);

  dialogEl.querySelector('[data-dialog="cancel"]')?.addEventListener('click', closeDialog);

  const revoke = dialogEl.querySelector('[data-dialog="revoke"]');

  revoke?.addEventListener('click', async () => {
    revoke.disabled = true;

    try {
      await api(`/v1/api-keys/${encodeURIComponent(id)}`, { method: 'DELETE' });
      closeDialog();
      toast('API key revoked.', 'success');
      renderRoute();
    } catch (error) {
      revoke.disabled = false;
      dialogError(error.message || 'Could not revoke the key.');
    }
  });
}

// ---------------------------------------------------------------------------
// Branding
// ---------------------------------------------------------------------------

function brandingPreview() {
  const profile = state.profile;
  const displayName = document.getElementById('brandDisplayName')?.value.trim();
  const logoUrl = document.getElementById('brandLogoUrl')?.value.trim();
  const color = document.getElementById('brandColor')?.value.trim();
  const company = profile?.companyName ?? 'Your company';
  const sender = displayName || company;

  const previewCode = document.getElementById('previewCode');
  const previewInitial = document.getElementById('previewInitial');
  const previewLogo = document.getElementById('previewLogo');
  const previewSender = document.getElementById('previewSender');
  const previewCompany = document.getElementById('previewCompany');

  if (!previewCode || !previewInitial || !previewLogo || !previewSender || !previewCompany) {
    return;
  }

  const validColor = /^#[0-9A-Fa-f]{6}$/.test(color ?? '') ? color : '#135c42';

  previewCode.style.color = validColor;
  previewInitial.style.color = validColor;
  previewInitial.style.background = `color-mix(in srgb, ${validColor} 14%, #ffffff)`;
  previewSender.textContent = sender;
  previewCompany.textContent = company;
  previewInitial.textContent = initials(sender);

  if (logoUrl?.startsWith('https://')) {
    previewLogo.src = logoUrl;
    previewLogo.hidden = false;
    previewInitial.hidden = true;
  } else {
    previewLogo.hidden = true;
    previewInitial.hidden = false;
  }
}

function bindPreviewLogo() {
  const previewLogo = document.getElementById('previewLogo');
  const previewInitial = document.getElementById('previewInitial');

  previewLogo?.addEventListener('error', () => {
    previewLogo.hidden = true;

    if (previewInitial) {
      previewInitial.hidden = false;
    }
  });
}

async function renderBranding(token) {
  setActions('');
  viewEl.innerHTML = skeletonTable();

  const profile = state.profile ?? (await api('/v1/clients/me'));

  if (token !== renderToken) {
    return;
  }

  state.profile = profile;
  setTenant();

  const displayName = profile.displayName ?? '';
  const logoUrl = profile.logoUrl ?? '';
  const brandColor = profile.brandColor ?? '#135c42';

  viewEl.innerHTML = `
    <div class="brand-grid">
      <form id="brandingForm" class="card form-card" novalidate>
        <div class="card-head">
          <div>
            <p class="card-title">Email branding</p>
            <p class="card-sub">Used by every OTP email your tenant sends.</p>
          </div>
        </div>

        <div class="form-grid">
          <div class="field">
            <label for="brandDisplayName">Sender name</label>
            <input id="brandDisplayName" class="input" type="text" maxlength="100" value="${esc(displayName)}" placeholder="${esc(profile.companyName)}" />
            <span class="hint">Shown as the sender in the inbox. Falls back to your company name when empty.</span>
          </div>

          <div class="field">
            <label for="brandLogoUrl">Logo URL</label>
            <input id="brandLogoUrl" class="input mono-input" type="url" value="${esc(logoUrl)}" placeholder="https://example.com/logo.png" />
            <span class="hint">Must be HTTPS. A square image at least 64×64 works best.</span>
          </div>

          <div class="field">
            <label for="brandColor">Brand colour</label>
            <div class="color-row">
              <input id="brandColorPicker" class="color-input" type="color" value="${esc(brandColor)}" aria-label="Pick brand colour" />
              <input id="brandColor" class="input mono-input" type="text" maxlength="7" value="${esc(brandColor)}" />
            </div>
            <span class="hint">Six-digit hex. Used for the code and accents.</span>
          </div>

          <p class="field-error" id="brandingError" role="alert" hidden></p>

          <div class="form-actions">
            <button type="submit" class="button primary" id="brandingSave">Save changes</button>
            <button type="button" class="button" id="brandingReset">Reset</button>
            <span class="spacer"></span>
            <span class="dim form-meta">Read-only: ${esc(profile.companyName)}<br />${esc(profile.email)}</span>
          </div>
        </div>
      </form>

      <div class="card preview-card">
        <div class="card-head">
          <div>
            <p class="card-title">Email preview</p>
            <p class="card-sub">How the code looks in the inbox.</p>
          </div>
        </div>

        <div class="email-preview">
          <div class="preview-brand">
            <span class="preview-initial" id="previewInitial">${esc(initials(displayName || profile.companyName))}</span>
            <img class="preview-logo" id="previewLogo" alt="" hidden />
            <strong id="previewSender">${esc(displayName || profile.companyName)}</strong>
          </div>
          <div>
            <p class="preview-text">Your verification code</p>
            <p class="preview-code" id="previewCode">123456</p>
          </div>
          <p class="preview-note">Enter this code to continue. It expires in 10 minutes. If you did not request it, you can ignore this email.</p>
          <p class="preview-footer">Sent by <span id="previewCompany">${esc(profile.companyName)}</span> · Powered by Commander Auth</p>
        </div>
      </div>
    </div>`;

  const form = document.getElementById('brandingForm');
  const displayNameInput = document.getElementById('brandDisplayName');
  const logoInput = document.getElementById('brandLogoUrl');
  const colorInput = document.getElementById('brandColor');
  const picker = document.getElementById('brandColorPicker');
  const errorEl = document.getElementById('brandingError');
  const saveButton = document.getElementById('brandingSave');

  const showError = (message) => {
    errorEl.textContent = message;
    errorEl.hidden = !message;
  };

  const syncPreview = () => brandingPreview();

  displayNameInput.addEventListener('input', syncPreview);
  logoInput.addEventListener('input', syncPreview);
  colorInput.addEventListener('input', () => {
    if (/^#[0-9A-Fa-f]{6}$/.test(colorInput.value.trim())) {
      picker.value = colorInput.value.trim();
    }

    syncPreview();
  });
  picker.addEventListener('input', () => {
    colorInput.value = picker.value;
    syncPreview();
  });

  document.getElementById('brandingReset').addEventListener('click', () => {
    const saved = state.profile ?? profile;

    displayNameInput.value = saved.displayName ?? '';
    logoInput.value = saved.logoUrl ?? '';
    colorInput.value = saved.brandColor ?? '#135c42';
    picker.value = saved.brandColor ?? '#135c42';
    showError('');
    syncPreview();
  });

  form.addEventListener('submit', async (event) => {
    event.preventDefault();

    const displayNameValue = displayNameInput.value.trim();
    const logoValue = logoInput.value.trim();
    const colorValue = colorInput.value.trim();

    if (logoValue && !logoValue.startsWith('https://')) {
      showError('Logo URL must start with https://');
      return;
    }

    if (colorValue && !/^#[0-9A-Fa-f]{6}$/.test(colorValue)) {
      showError('Brand colour must be a six-digit hex value, for example #135C42.');
      return;
    }

    showError('');
    saveButton.disabled = true;
    saveButton.textContent = 'Saving…';

    try {
      const updated = await api('/v1/clients/me', {
        method: 'PATCH',
        body: {
          displayName: displayNameValue || null,
          logoUrl: logoValue || null,
          brandColor: colorValue || null,
        },
      });

      state.profile = updated;
      setTenant();
      syncPreview();
      toast('Branding saved.', 'success');
    } catch (error) {
      showError(error.message || 'Could not save the branding.');
      toast('Branding was not saved.', 'error');
    } finally {
      saveButton.disabled = false;
      saveButton.textContent = 'Save changes';
    }
  });

  bindPreviewLogo();
  syncPreview();
}

// ---------------------------------------------------------------------------
// Auth wiring and boot
// ---------------------------------------------------------------------------

toggleKeyButton.addEventListener('click', () => {
  const visible = apiKeyInput.type === 'text';

  apiKeyInput.type = visible ? 'password' : 'text';
  toggleKeyButton.textContent = visible ? 'Show' : 'Hide';
  toggleKeyButton.setAttribute('aria-pressed', String(!visible));
  toggleKeyButton.setAttribute('aria-label', visible ? 'Show API key' : 'Hide API key');
});

/**
 * Loads the signed-in user and their organizations, then shows the shell.
 * Throws when there is no session or the request fails.
 */
async function enterConsole() {
  const view = await api('/v1/console/me');

  state.mode = 'session';
  state.key = '';
  state.user = view.user;
  state.organization = view.organization;
  state.organizations = view.organizations ?? [];
  state.role = view.role;
  state.profile = null;
  state.projects = null;
  state.keys = null;
  state.caller = null;
  state.newKey = null;

  showShell();
  setTenant();

  if (!ROUTES.has(currentRoute())) {
    window.history.replaceState(null, '', '#overview');
  }

  navigate();
}

sessionForm.addEventListener('submit', async (event) => {
  event.preventDefault();
  showSessionError('');
  showAuthError('');

  const email = loginEmailInput.value.trim();
  const password = loginPasswordInput.value;

  if (!email || !password) {
    showSessionError('Enter your email and password.');
    return;
  }

  setAuthBusy(true);
  state.mode = 'session';
  state.key = '';

  try {
    await api('/v1/console/auth/login', { method: 'POST', body: { email, password } });
    sessionStorage.removeItem(KEY_STORAGE);
    loginPasswordInput.value = '';
    await enterConsole();
    toast('Signed in.', 'success');
  } catch (error) {
    state.mode = '';
    showSessionError(
      error instanceof ApiError && error.status === 429
        ? 'Too many attempts. Wait a few minutes, then try again.'
        : error.message || 'Could not sign in.',
    );
  } finally {
    setAuthBusy(false);
  }
});

authForm.addEventListener('submit', async (event) => {
  event.preventDefault();
  showAuthError('');
  showSessionError('');

  const value = apiKeyInput.value.trim();

  if (!value) {
    showAuthError('Paste an API key to continue.');
    return;
  }

  setAuthBusy(true);
  state.mode = 'key';
  state.key = value;
  state.user = null;
  state.organization = null;
  state.organizations = [];
  state.role = null;
  state.projects = null;

  try {
    const profile = await api('/v1/clients/me');

    state.profile = profile;
    sessionStorage.setItem(KEY_STORAGE, value);
    apiKeyInput.value = '';
    showShell();
    setTenant();

    if (!ROUTES.has(currentRoute())) {
      window.history.replaceState(null, '', '#overview');
    }

    navigate();
    toast('Connected to your workspace.', 'success');
  } catch (error) {
    if (error instanceof ApiError && error.status === 403) {
      // The key is valid but cannot read the profile. Let the console load;
      // individual pages will explain any missing scope.
      sessionStorage.setItem(KEY_STORAGE, value);
      state.profile = null;
      showShell();
      setTenant();
      navigate();
      toast('Connected. This key cannot read the tenant profile.', 'info');
    } else if (error instanceof ApiError && error.status === 401) {
      state.mode = '';
      state.key = '';
      sessionStorage.removeItem(KEY_STORAGE);
      showAuthError('That API key was not accepted.');
    } else {
      state.mode = '';
      state.key = '';
      sessionStorage.removeItem(KEY_STORAGE);
      showAuthError(error.message || 'Could not reach the API. Check that it is running.');
    }
  } finally {
    setAuthBusy(false);
  }
});

orgSelect?.addEventListener('change', async () => {
  const id = orgSelect.value;

  if (!id || id === state.organization?.id) {
    return;
  }

  orgSelect.disabled = true;

  try {
    await api(`/v1/console/organizations/${encodeURIComponent(id)}/switch`, {
      method: 'POST',
    });

    state.organization = state.organizations.find((organization) => organization.id === id) ?? null;
    state.projects = null;
    state.keys = null;
    state.caller = null;
    state.newKey = null;
    setTenant();
    toast(`Switched to ${state.organization?.companyName ?? 'the organization'}.`, 'success');
    renderRoute();
  } catch (error) {
    toast(error.message || 'Could not switch organizations.', 'error');
    renderOrgSelect();
  } finally {
    orgSelect.disabled = false;
  }
});

function openCreateOrganizationDialog() {
  openDialog(`
    <form id="createOrgForm" novalidate>
      <div class="dialog-head">
        <h2>New organization</h2>
        <p>You become its owner. The console switches to it as soon as it is created.</p>
      </div>
      <div class="dialog-body">
        <div class="field">
          <label for="orgName">Organization name</label>
          <input id="orgName" class="input" type="text" maxlength="200" placeholder="Acme Labs" autocomplete="organization" />
          <span class="hint">Shown in the console and in the OTP email.</span>
        </div>

        <p class="field-error" data-dialog-error hidden></p>
      </div>
      <div class="dialog-foot">
        <button type="button" class="button" data-dialog="cancel">Cancel</button>
        <button type="submit" class="button primary">Create organization</button>
      </div>
    </form>`);

  const form = dialogEl.querySelector('#createOrgForm');

  form.querySelector('[data-dialog="cancel"]')?.addEventListener('click', closeDialog);

  form.addEventListener('submit', async (event) => {
    event.preventDefault();

    const submit = form.querySelector('[type="submit"]');
    const companyName = form.querySelector('#orgName').value.trim();

    if (!companyName) {
      dialogError('Give the organization a name.');
      return;
    }

    submit.disabled = true;

    try {
      const result = await api('/v1/console/organizations', {
        method: 'POST',
        body: { companyName },
      });

      state.organization = result.organization;
      state.organizations = result.organizations;
      state.projects = null;
      state.keys = null;
      state.caller = null;
      state.newKey = null;
      closeDialog();
      setTenant();
      toast(`Created ${result.organization.companyName}.`, 'success');
      renderRoute();
    } catch (error) {
      dialogError(error.message || 'Could not create the organization.');
    } finally {
      submit.disabled = false;
    }
  });
}

orgAddButton?.addEventListener('click', () => openCreateOrganizationDialog());

signOutButton.addEventListener('click', () => {
  signOut(
    state.mode === 'session' ? 'Signed out.' : 'Signed out. Sign in, or paste a key to reconnect.',
  );
});

dialogEl.addEventListener('click', (event) => {
  if (event.target === dialogEl) {
    closeDialog();
  }
});

window.addEventListener('hashchange', () => {
  if (state.mode) {
    navigate();
  }
});

let resizeTimer = 0;

window.addEventListener('resize', () => {
  window.clearTimeout(resizeTimer);
  resizeTimer = window.setTimeout(() => {
    if (state.route !== 'overview' || !state.series) {
      return;
    }

    const chart = document.getElementById('usageChart');

    if (chart) {
      mountChart(chart, state.series, state.chartInterval);
    }
  }, 160);
});

async function start() {
  // A cookie is tried first. A signed-in browser should never be asked to paste
  // a key just because an old key is still in sessionStorage.
  let probeError = null;
  state.mode = 'session';

  try {
    await enterConsole();
    return;
  } catch (error) {
    probeError = error;
    state.mode = '';
  }

  const stored = sessionStorage.getItem(KEY_STORAGE);

  if (!stored) {
    showAuth();

    if (!(probeError instanceof ApiError) || probeError.status !== 401) {
      showSessionError(probeError?.message || 'Could not reach the API. Check that it is running.');
    }

    return;
  }

  state.mode = 'key';
  state.key = stored;
  bootEl.hidden = false;

  try {
    const profile = await api('/v1/clients/me');
    state.profile = profile;
    showShell();
    setTenant();
    navigate();
  } catch (error) {
    if (error instanceof ApiError && error.status === 403) {
      state.profile = null;
      showShell();
      setTenant();
      navigate();
      return;
    }

    state.mode = '';
    state.key = '';
    sessionStorage.removeItem(KEY_STORAGE);
    showAuth();

    if (error instanceof ApiError && error.status === 401) {
      document.querySelector('.auth-key')?.setAttribute('open', '');
      showSessionError('Your saved API key is no longer valid. Sign in, or use a new key below.');
    } else {
      showSessionError(error.message || 'Could not reach the API. Check that it is running.');
    }
  }
}

start();
