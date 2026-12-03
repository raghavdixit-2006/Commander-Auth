import {
  type FormEvent,
  type ReactNode,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { ApiClient, ApiError } from '../shared/api.js';
import { BrandMark } from '../shared/BrandMark.js';
import { initials } from '../shared/format.js';
import { Icon, type IconName } from '../shared/icons.js';
import { AuthScreen } from './AuthScreen.js';
import {
  ConsoleContext,
  type ConsoleContextValue,
  type Mode,
  type ToastTone,
  useConsole,
} from './context.js';
import type { Caller, ClientProfile, ConsoleMe, Organization, User } from './types.js';
import { Branding } from './views/Branding.js';
import { Deliveries } from './views/Deliveries.js';
import { Keys } from './views/Keys.js';
import { Overview } from './views/Overview.js';
import { Projects } from './views/Projects.js';
import { Verifications } from './views/Verifications.js';

const KEY_STORAGE = 'cauth.console.key';

const ROUTES = ['overview', 'verifications', 'deliveries', 'projects', 'keys', 'branding'] as const;

type Route = (typeof ROUTES)[number];

const PAGE_META: Record<Route, { eyebrow: string; title: string; document: string }> = {
  overview: { eyebrow: 'Monitor', title: 'Overview', document: 'Overview' },
  verifications: { eyebrow: 'Monitor', title: 'Verifications', document: 'Verifications' },
  deliveries: { eyebrow: 'Monitor', title: 'Deliveries', document: 'Deliveries' },
  projects: { eyebrow: 'Configure', title: 'Projects', document: 'Projects' },
  keys: { eyebrow: 'Configure', title: 'API keys', document: 'API keys' },
  branding: { eyebrow: 'Configure', title: 'Branding', document: 'Branding' },
};

interface ToastItem {
  id: number;
  message: string;
  tone: ToastTone;
  leaving: boolean;
}

interface OrganizationResult {
  organization: Organization;
  organizations: Organization[];
}

function readRoute(): Route {
  const raw = window.location.hash.replace(/^#\/?/, '').split('?')[0];
  return ROUTES.find((route) => route === raw) ?? 'overview';
}

function normalizeRoute(): Route {
  // The legacy console never rewrote a valid hash, and `readRoute` already
  // falls back to Overview for anything unknown. Keep the URL as it arrived.
  return readRoute();
}

function CreateOrganizationDialog({
  onCreated,
}: {
  onCreated: (result: OrganizationResult) => void;
}) {
  const { client, closeDialog } = useConsole();
  const [companyName, setCompanyName] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  async function submit(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();

    const trimmed = companyName.trim();

    if (trimmed === '') {
      setError('Give the organization a name.');
      return;
    }

    setError('');
    setBusy(true);

    try {
      const result = await client.request<OrganizationResult>('/v1/console/organizations', {
        method: 'POST',
        body: { companyName: trimmed },
      });

      closeDialog();
      onCreated(result);
    } catch (requestError) {
      setError(
        requestError instanceof Error ? requestError.message : 'Could not create the organization.',
      );
      setBusy(false);
    }
  }

  return (
    <form id="createOrgForm" noValidate onSubmit={submit}>
      <div className="dialog-head">
        <h2>New organization</h2>
        <p>You become its owner. The console switches to it as soon as it is created.</p>
      </div>
      <div className="dialog-body">
        <div className="field">
          <label htmlFor="orgName">Organization name</label>
          <input
            id="orgName"
            className="input"
            type="text"
            maxLength={200}
            placeholder="Acme Labs"
            autoComplete="organization"
            value={companyName}
            onChange={(event) => setCompanyName(event.target.value)}
          />
          <span className="hint">Shown in the console and in the OTP email.</span>
        </div>

        <p className="field-error" role="alert" hidden={error === ''}>
          {error}
        </p>
      </div>
      <div className="dialog-foot">
        <button type="button" className="button" onClick={closeDialog}>
          Cancel
        </button>
        <button type="submit" className="button primary" disabled={busy}>
          Create organization
        </button>
      </div>
    </form>
  );
}

function NavItem({
  route,
  active,
  icon,
  label,
}: {
  route: Route;
  active: Route;
  icon: IconName;
  label: string;
}) {
  const selected = route === active;

  return (
    <a
      className={`nav-item${selected ? ' is-active' : ''}`}
      href={`#${route}`}
      aria-current={selected ? 'page' : undefined}
    >
      <Icon name={icon} /> {label}
    </a>
  );
}

function viewFor(route: Route): ReactNode {
  switch (route) {
    case 'overview':
      return <Overview />;
    case 'verifications':
      return <Verifications />;
    case 'deliveries':
      return <Deliveries />;
    case 'projects':
      return <Projects />;
    case 'keys':
      return <Keys />;
    case 'branding':
      return <Branding />;
  }
}

export function App() {
  const keyRef = useRef('');
  const client = useMemo(() => new ApiClient(() => keyRef.current), []);
  const dialogRef = useRef<HTMLDialogElement>(null);
  const toastId = useRef(0);

  const [booting, setBooting] = useState(true);
  const [mode, setMode] = useState<Mode>('');
  const [user, setUser] = useState<User | null>(null);
  const [organization, setOrganization] = useState<Organization | null>(null);
  const [organizations, setOrganizations] = useState<Organization[]>([]);
  const [role, setRole] = useState<string | null>(null);
  const [profile, setProfile] = useState<ClientProfile | null>(null);
  const [caller, setCaller] = useState<Caller | null>(null);
  const [newKey, setNewKey] = useState<string | null>(null);
  const [refreshToken, setRefreshToken] = useState(0);
  const [actionsHost, setActionsHost] = useState<HTMLDivElement | null>(null);
  const [overviewRange, setOverviewRange] = useState(30);
  const [verificationStatus, setVerificationStatus] = useState('');
  const [route, setRoute] = useState<Route>(() => readRoute());
  const [sessionNotice, setSessionNotice] = useState('');
  const [keyNotice, setKeyNotice] = useState('');
  const [openKey, setOpenKey] = useState(false);
  const [dialogContent, setDialogContent] = useState<ReactNode>(null);
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const [switchingOrg, setSwitchingOrg] = useState(false);

  const toast = useCallback((message: string, tone: ToastTone = 'info'): void => {
    toastId.current += 1;
    const id = toastId.current;

    setToasts((current) => [...current, { id, message, tone, leaving: false }]);

    window.setTimeout(() => {
      setToasts((current) =>
        current.map((item) => (item.id === id ? { ...item, leaving: true } : item)),
      );
      window.setTimeout(() => {
        setToasts((current) => current.filter((item) => item.id !== id));
      }, 200);
    }, 4200);
  }, []);

  const refresh = useCallback((): void => {
    setRefreshToken((token) => token + 1);
  }, []);

  const openDialog = useCallback((content: ReactNode): void => {
    setDialogContent(content);
  }, []);

  const closeDialog = useCallback((): void => {
    if (dialogRef.current?.open === true) {
      dialogRef.current.close();
    }

    setDialogContent(null);
  }, []);

  useEffect(() => {
    const dialog = dialogRef.current;

    if (dialog === null) {
      return;
    }

    if (dialogContent !== null) {
      if (!dialog.open) {
        dialog.showModal();
      }

      const timer = window.setTimeout(() => {
        dialog.querySelector<HTMLElement>('input, select, button')?.focus();
      }, 20);

      return () => window.clearTimeout(timer);
    }

    if (dialog.open) {
      dialog.close();
    }
  }, [dialogContent]);

  useEffect(() => {
    const onHashChange = (): void => setRoute(readRoute());

    window.addEventListener('hashchange', onHashChange);
    return () => window.removeEventListener('hashchange', onHashChange);
  }, []);

  const enterSession = useCallback((view: ConsoleMe): void => {
    setMode('session');
    setUser(view.user);
    setOrganization(view.organization);
    setOrganizations(view.organizations ?? []);
    setRole(view.role);
    setProfile(null);
    setCaller(null);
    setNewKey(null);
    setRoute(normalizeRoute());
    setBooting(false);
  }, []);

  const enterKey = useCallback((nextProfile: ClientProfile | null): void => {
    setMode('key');
    setUser(null);
    setOrganization(null);
    setOrganizations([]);
    setRole(null);
    setProfile(nextProfile);
    setCaller(null);
    setNewKey(null);
    setRoute(normalizeRoute());
    setBooting(false);
  }, []);

  const signOut = useCallback(
    (message: string): void => {
      const wasSession = mode === 'session';

      keyRef.current = '';
      sessionStorage.removeItem(KEY_STORAGE);
      closeDialog();
      setMode('');
      setUser(null);
      setOrganization(null);
      setOrganizations([]);
      setRole(null);
      setProfile(null);
      setCaller(null);
      setNewKey(null);
      setSessionNotice(message);
      setKeyNotice('');
      setOpenKey(false);

      if (wasSession) {
        void fetch('/v1/console/auth/logout', {
          method: 'POST',
          credentials: 'same-origin',
        }).catch(() => {
          // The cookie is cleared server-side; the local UI does not wait for it.
        });
      }
    },
    [mode, closeDialog],
  );

  useEffect(() => {
    let cancelled = false;

    keyRef.current = '';

    void (async () => {
      try {
        const view = await client.request<ConsoleMe>('/v1/console/me');

        if (!cancelled) {
          enterSession(view);
        }

        return;
      } catch (sessionError) {
        if (cancelled) {
          return;
        }

        const stored = sessionStorage.getItem(KEY_STORAGE) ?? '';

        if (stored !== '') {
          keyRef.current = stored;

          try {
            const storedProfile = await client.request<ClientProfile>('/v1/clients/me');

            if (!cancelled) {
              sessionStorage.setItem(KEY_STORAGE, stored);
              enterKey(storedProfile);
            }
          } catch (keyError) {
            if (cancelled) {
              return;
            }

            if (keyError instanceof ApiError && keyError.status === 403) {
              sessionStorage.setItem(KEY_STORAGE, stored);
              enterKey(null);
              return;
            }

            keyRef.current = '';
            sessionStorage.removeItem(KEY_STORAGE);
            setBooting(false);

            if (keyError instanceof ApiError && keyError.status === 401) {
              setSessionNotice(
                'Your saved API key is no longer valid. Sign in, or use a new key below.',
              );
              setOpenKey(true);
            } else {
              setSessionNotice(
                keyError instanceof Error
                  ? keyError.message
                  : 'Could not reach the API. Check that it is running.',
              );
            }
          }

          return;
        }

        if (cancelled) {
          return;
        }

        setBooting(false);

        if (!(sessionError instanceof ApiError) || sessionError.status !== 401) {
          setSessionNotice(
            sessionError instanceof Error
              ? sessionError.message
              : 'Could not reach the API. Check that it is running.',
          );
        }
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [client, enterSession, enterKey]);

  useEffect(() => {
    if (mode === '') {
      document.title = 'Commander Auth · Console';
      return;
    }

    document.title = `Commander Auth · ${PAGE_META[route].document}`;
  }, [mode, route]);

  async function sessionLogin(email: string, password: string): Promise<string | null> {
    keyRef.current = '';

    try {
      await client.request('/v1/console/auth/login', {
        method: 'POST',
        body: { email, password },
      });
    } catch (error) {
      return error instanceof ApiError && error.status === 429
        ? 'Too many attempts. Wait a few minutes, then try again.'
        : error instanceof Error
          ? error.message
          : 'Could not sign in.';
    }

    sessionStorage.removeItem(KEY_STORAGE);

    try {
      const view = await client.request<ConsoleMe>('/v1/console/me');
      enterSession(view);
      toast('Signed in.', 'success');
      return null;
    } catch (error) {
      return error instanceof Error ? error.message : 'Could not sign in.';
    }
  }

  async function keyLogin(value: string): Promise<string | null> {
    keyRef.current = value;

    try {
      const nextProfile = await client.request<ClientProfile>('/v1/clients/me');
      sessionStorage.setItem(KEY_STORAGE, value);
      enterKey(nextProfile);
      toast('Connected to your workspace.', 'success');
      return null;
    } catch (error) {
      if (error instanceof ApiError && error.status === 403) {
        sessionStorage.setItem(KEY_STORAGE, value);
        enterKey(null);
        toast('Connected. This key cannot read the tenant profile.', 'info');
        return null;
      }

      keyRef.current = '';
      sessionStorage.removeItem(KEY_STORAGE);

      if (error instanceof ApiError && error.status === 401) {
        return 'That API key was not accepted.';
      }

      return error instanceof Error
        ? error.message
        : 'Could not reach the API. Check that it is running.';
    }
  }

  async function switchOrganization(id: string): Promise<void> {
    if (id === '' || id === organization?.id) {
      return;
    }

    setSwitchingOrg(true);

    try {
      await client.request(`/v1/console/organizations/${encodeURIComponent(id)}/switch`, {
        method: 'POST',
      });

      const next = organizations.find((item) => item.id === id) ?? null;
      setOrganization(next);
      setNewKey(null);
      setCaller(null);
      refresh();
      toast(`Switched to ${next?.companyName ?? 'the organization'}.`, 'success');
    } catch (error) {
      toast(error instanceof Error ? error.message : 'Could not switch organizations.', 'error');
    } finally {
      setSwitchingOrg(false);
    }
  }

  function organizationCreated(result: OrganizationResult): void {
    setOrganization(result.organization);
    setOrganizations(result.organizations);
    setNewKey(null);
    setCaller(null);
    refresh();
    toast(`Created ${result.organization.companyName}.`, 'success');
  }

  const canManageProjects = mode === 'session' ? role === 'OWNER' || role === 'ADMIN' : true;

  const contextValue: ConsoleContextValue = {
    client,
    mode,
    role,
    profile,
    setProfile,
    caller,
    setCaller,
    newKey,
    setNewKey,
    refresh,
    actionsHost,
    overviewRange,
    setOverviewRange,
    verificationStatus,
    setVerificationStatus,
    toast,
    unauthorized: signOut,
    canManageProjects,
    openDialog,
    closeDialog,
  };

  const tenantName =
    mode === 'session'
      ? organization?.companyName || 'Your organization'
      : profile?.displayName || profile?.companyName || 'Your workspace';
  const tenantEmail = mode === 'session' ? (user?.email ?? ' ') : (profile?.email ?? ' ');
  const tenantAvatar = initials(tenantName);
  const meta = PAGE_META[route];

  return (
    <ConsoleContext.Provider value={contextValue}>
      <a className="skip-link" href="#view">
        Skip to content
      </a>

      {booting ? (
        <div className="boot">
          <span className="spinner" aria-hidden="true"></span>
          <p>Connecting to your workspace…</p>
        </div>
      ) : null}

      {!booting && mode === '' ? (
        <AuthScreen
          sessionNotice={sessionNotice}
          keyNotice={keyNotice}
          openKey={openKey}
          onSessionLogin={sessionLogin}
          onKeyLogin={keyLogin}
        />
      ) : null}

      {!booting && mode !== '' ? (
        <div className="shell">
          <aside className="sidebar">
            <a className="brand" href="#overview" aria-label="Commander Auth console home">
              <span className="brand-mark" aria-hidden="true">
                <BrandMark />
              </span>
              <span className="brand-name">Commander Auth</span>
              <span className="brand-tag">console</span>
            </a>

            <div className="tenant-card">
              <span className="tenant-avatar" aria-hidden="true">
                {tenantAvatar}
              </span>
              <span className="tenant-copy">
                <strong>{tenantName}</strong>
                {mode === 'session' && organizations.length >= 2 ? (
                  <select
                    className="org-select"
                    aria-label="Active organization"
                    value={organization?.id ?? ''}
                    disabled={switchingOrg}
                    onChange={(event) => void switchOrganization(event.target.value)}
                  >
                    {organizations.map((item) => (
                      <option value={item.id} key={item.id}>
                        {item.companyName}
                      </option>
                    ))}
                  </select>
                ) : null}
                <span>{tenantEmail}</span>
              </span>
              {mode === 'session' ? (
                <button
                  type="button"
                  className="org-add"
                  aria-label="Create organization"
                  title="Create organization"
                  onClick={() =>
                    openDialog(<CreateOrganizationDialog onCreated={organizationCreated} />)
                  }
                >
                  +
                </button>
              ) : null}
            </div>

            <nav className="nav" aria-label="Primary">
              <p className="nav-label">Monitor</p>
              <NavItem route="overview" active={route} icon="grid" label="Overview" />
              <NavItem route="verifications" active={route} icon="inbox" label="Verifications" />
              <NavItem route="deliveries" active={route} icon="send" label="Deliveries" />

              <p className="nav-label">Configure</p>
              <NavItem route="projects" active={route} icon="folder" label="Projects" />
              <NavItem route="keys" active={route} icon="key" label="API keys" />
              <NavItem route="branding" active={route} icon="palette" label="Branding" />
            </nav>

            <div className="sidebar-foot">
              <div className="foot-links">
                <a href="/dashboard/guide">Guide</a>
                <a href="/docs" target="_blank" rel="noreferrer">
                  API docs ↗
                </a>
                <button
                  type="button"
                  className="link-button"
                  onClick={() =>
                    signOut(
                      mode === 'session'
                        ? 'Signed out.'
                        : 'Signed out. Sign in, or paste a key to reconnect.',
                    )
                  }
                >
                  Sign out
                </button>
              </div>
            </div>
          </aside>

          <main className="main">
            <header className="topbar">
              <div className="topbar-heading">
                <p className="eyebrow">{meta.eyebrow}</p>
                <h1>{meta.title}</h1>
              </div>
              <div className="topbar-actions" ref={setActionsHost}></div>
            </header>

            <div id="view" className="view" tabIndex={-1} key={`${route}:${refreshToken}`}>
              {viewFor(route)}
            </div>
          </main>
        </div>
      ) : null}

      <div className="toasts" aria-live="polite" aria-atomic="false">
        {toasts.map((item) => (
          <div
            className={`toast toast-${item.tone}${item.leaving ? ' is-leaving' : ''}`}
            key={item.id}
          >
            <span className="toast-icon">
              <Icon
                name={
                  item.tone === 'success' ? 'check' : item.tone === 'error' ? 'alert' : 'shield'
                }
              />
            </span>
            <span>{item.message}</span>
          </div>
        ))}
      </div>

      <dialog
        id="dialog"
        className="dialog"
        ref={dialogRef}
        onClose={() => setDialogContent(null)}
        onKeyDown={(event) => {
          if (event.key === 'Escape') {
            closeDialog();
          }
        }}
        onClick={(event) => {
          if (event.target === dialogRef.current) {
            closeDialog();
          }
        }}
      >
        {dialogContent}
      </dialog>
    </ConsoleContext.Provider>
  );
}
