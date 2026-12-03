import { type FormEvent, useEffect, useState } from 'react';
import { copyText } from '../../shared/clipboard.js';
import { DAY_MS, formatDate, formatFull, relativeTime } from '../../shared/format.js';
import { Icon } from '../../shared/icons.js';
import { useApiFailure, useConsole } from '../context.js';
import type { ApiKey, Caller, Project } from '../types.js';
import {
  ActionsPortal,
  Chips,
  EmptyCard,
  PageError,
  Pill,
  RefreshButton,
  SkeletonTable,
  TableFoot,
} from '../ui.js';

const API_SCOPES = [
  'otp:write',
  'otp:read',
  'usage:read',
  'keys:manage',
  'client:read',
  'client:write',
];

interface ItemsResponse<T> {
  items: T[];
}

interface KeysResponse {
  items: ApiKey[];
  caller: Caller | null;
}

interface KeyStatus {
  label: string;
  tone: string;
  active: boolean;
}

function keyStatus(key: ApiKey): KeyStatus {
  if (key.revokedAt) {
    return { label: 'Revoked', tone: 'pill-danger', active: false };
  }

  if (key.expiresAt && new Date(key.expiresAt).getTime() <= Date.now()) {
    return { label: 'Expired', tone: 'pill-warn', active: false };
  }

  return { label: 'Active', tone: 'pill-ok', active: true };
}

function projectName(id: string | null, projects: Project[] | null): string {
  if (!id) {
    return 'Organization-wide';
  }

  return projects?.find((project) => project.id === id)?.name ?? 'Project';
}

function CreateKeyDialog({ projects }: { projects: Project[] | null }) {
  const { client, caller, closeDialog, refresh, setNewKey, toast } = useConsole();
  const grantable = API_SCOPES.filter((scope) => caller?.scopes?.includes(scope));
  const scopes = grantable.length > 0 ? grantable : API_SCOPES;
  const [label, setLabel] = useState('');
  const [projectId, setProjectId] = useState(projects?.[0]?.id ?? '');
  const [environment, setEnvironment] = useState('live');
  const [selected, setSelected] = useState<string[]>(scopes);
  const [expiry, setExpiry] = useState('never');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  function toggleScope(scope: string): void {
    setSelected((current) =>
      current.includes(scope) ? current.filter((value) => value !== scope) : [...current, scope],
    );
  }

  async function submit(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();

    if (selected.length === 0) {
      setError('Select at least one scope.');
      return;
    }

    setError('');
    setBusy(true);

    const body: Record<string, unknown> = { scopes: selected, environment };

    if (label.trim() !== '') {
      body.label = label.trim();
    }

    if (projectId !== '') {
      body.projectId = projectId;
    }

    if (expiry !== 'never') {
      body.expiresAt = new Date(Date.now() + Number(expiry) * DAY_MS).toISOString();
    }

    try {
      const created = await client.request<{ key: string }>('/v1/api-keys', {
        method: 'POST',
        body,
      });

      setNewKey(created.key);
      closeDialog();
      toast('API key created. Copy it before leaving this page.', 'success');
      refresh();
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : 'Could not create the key.');
      setBusy(false);
    }
  }

  return (
    <form id="createKeyForm" noValidate onSubmit={submit}>
      <div className="dialog-head">
        <h2>Create an API key</h2>
        <p>The secret is returned once. A new key can only hold scopes your account already has.</p>
      </div>
      <div className="dialog-body">
        <div className="field">
          <label htmlFor="keyLabel">Label</label>
          <input
            id="keyLabel"
            className="input"
            type="text"
            maxLength={100}
            placeholder="Production server"
            autoComplete="off"
            value={label}
            onChange={(event) => setLabel(event.target.value)}
          />
          <span className="hint">
            A name you will recognise later, for example “Staging worker”.
          </span>
        </div>

        <div className="field">
          <label htmlFor="keyProject">Project</label>
          <select
            id="keyProject"
            className="select"
            value={projectId}
            onChange={(event) => setProjectId(event.target.value)}
          >
            <option value="">No project (organization-wide)</option>
            {(projects ?? []).map((project) => (
              <option value={project.id} key={project.id}>
                {project.name}
              </option>
            ))}
          </select>
          <span className="hint">Attach the key to the app or environment that will use it.</span>
        </div>

        <div className="field">
          <label htmlFor="keyEnv">Environment</label>
          <select
            id="keyEnv"
            className="select"
            value={environment}
            onChange={(event) => setEnvironment(event.target.value)}
          >
            <option value="live">Live</option>
            <option value="test">Test</option>
          </select>
        </div>

        <div className="field">
          <span className="field-label">Scopes</span>
          <div className="checkbox-grid">
            {scopes.map((scope) => (
              <label className="check" key={scope}>
                <input
                  type="checkbox"
                  name="scopes"
                  value={scope}
                  checked={selected.includes(scope)}
                  onChange={() => toggleScope(scope)}
                />
                <span>{scope}</span>
              </label>
            ))}
          </div>
          <span className="hint">
            Requested scopes must be a subset of what your account can grant.
          </span>
        </div>

        <div className="field">
          <label htmlFor="keyExpiry">Expiry</label>
          <select
            id="keyExpiry"
            className="select"
            value={expiry}
            onChange={(event) => setExpiry(event.target.value)}
          >
            <option value="never">Never</option>
            <option value="30">After 30 days</option>
            <option value="90">After 90 days</option>
            <option value="365">After 1 year</option>
          </select>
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
          Create key
        </button>
      </div>
    </form>
  );
}

function RevokeKeyDialog({ id, label }: { id: string; label: string }) {
  const { client, closeDialog, refresh, toast } = useConsole();
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  async function revoke(): Promise<void> {
    setError('');
    setBusy(true);

    try {
      await client.request(`/v1/api-keys/${encodeURIComponent(id)}`, { method: 'DELETE' });
      closeDialog();
      toast('API key revoked.', 'success');
      refresh();
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : 'Could not revoke the key.');
      setBusy(false);
    }
  }

  return (
    <>
      <div className="dialog-head">
        <h2>Revoke this key?</h2>
        <p>
          <strong>{label}</strong> will stop working immediately. Any server still using it will
          receive 401 responses. This cannot be undone.
        </p>
      </div>
      <div className="dialog-body">
        <p className="field-error" role="alert" hidden={error === ''}>
          {error}
        </p>
      </div>
      <div className="dialog-foot">
        <button type="button" className="button" onClick={closeDialog}>
          Cancel
        </button>
        <button
          type="button"
          className="button danger-solid"
          disabled={busy}
          onClick={() => void revoke()}
        >
          Revoke key
        </button>
      </div>
    </>
  );
}

export function Keys() {
  const { client, caller, newKey, openDialog, refresh, setCaller, setNewKey, toast } = useConsole();
  const fail = useApiFailure();
  const [keys, setKeys] = useState<ApiKey[] | null>(null);
  const [projects, setProjects] = useState<Project[] | null>(null);
  const [error, setError] = useState<unknown>(null);

  useEffect(() => {
    let cancelled = false;

    setKeys(null);
    setError(null);

    void (async () => {
      try {
        const response = await client.request<KeysResponse>('/v1/api-keys');
        let projectItems: Project[] | null = null;

        try {
          projectItems = (await client.request<ItemsResponse<Project>>('/v1/projects')).items;
        } catch {
          // Project names are decoration on this page; keys still render.
        }

        if (cancelled) {
          return;
        }

        setKeys(response.items);
        setCaller(response.caller);
        setProjects(projectItems);
      } catch (requestError) {
        if (!cancelled && !fail(requestError)) {
          setError(requestError);
        }
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [client, fail, setCaller]);

  async function copyNewKey(): Promise<void> {
    if (newKey === null) {
      return;
    }

    const copied = await copyText(newKey);
    toast(
      copied ? 'Key copied to the clipboard.' : 'Copy failed. Select the key manually.',
      copied ? 'success' : 'error',
    );
  }

  const actions = (
    <ActionsPortal>
      <RefreshButton />
      <button
        type="button"
        className="button primary"
        onClick={() => openDialog(<CreateKeyDialog projects={projects} />)}
      >
        <Icon name="plus" /> Create key
      </button>
    </ActionsPortal>
  );

  if (error !== null) {
    return <PageError error={error} onRetry={refresh} />;
  }

  if (keys === null) {
    return (
      <>
        {actions}
        <SkeletonTable />
      </>
    );
  }

  return (
    <>
      {actions}
      {newKey !== null ? (
        <div className="callout">
          <div className="callout-copy">
            <strong>Copy your new key now</strong>
            <p>
              The full secret is shown once. Store it in your server's environment, not in the
              browser.
            </p>
          </div>
          <div className="callout-actions">
            <div className="key-reveal">
              <code>{newKey}</code>
              <button type="button" className="button small" onClick={() => void copyNewKey()}>
                <Icon name="copy" /> Copy
              </button>
            </div>
            <button type="button" className="button ghost small" onClick={() => setNewKey(null)}>
              Dismiss
            </button>
          </div>
        </div>
      ) : null}

      {keys.length === 0 ? (
        <EmptyCard
          icon="key"
          title="No API keys yet"
          action={
            <button
              type="button"
              className="button primary"
              onClick={() => openDialog(<CreateKeyDialog projects={projects} />)}
            >
              <Icon name="plus" /> Create key
            </button>
          }
        >
          Create a key for each server or environment so you can revoke one without breaking the
          others.
        </EmptyCard>
      ) : (
        <div className="card table-card table-card--keys">
          <div className="table-scroll">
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
                {keys.map((key) => {
                  const status = keyStatus(key);
                  const isCaller = key.id === caller?.keyId;
                  const label = key.label || 'Untitled key';

                  return (
                    <tr key={key.id}>
                      <td>
                        <span className="strong">{label}</span>
                        {isCaller ? <span className="chip chip-current">this key</span> : null}
                        <div className="mono dim">{key.publicIdentifier}</div>
                      </td>
                      <td className="dim nowrap">{projectName(key.projectId, projects)}</td>
                      <td>
                        <span className="pill plain pill-neutral">{key.environment}</span>
                      </td>
                      <td>
                        <Chips values={key.scopes} limit={3} />
                      </td>
                      <td className="dim nowrap" title={formatFull(key.lastUsedAt)}>
                        {key.lastUsedAt ? relativeTime(key.lastUsedAt) : 'Never'}
                      </td>
                      <td className="dim nowrap" title={formatFull(key.createdAt)}>
                        {formatDate(key.createdAt)}
                      </td>
                      <td>
                        <Pill label={status.label} tone={status.tone} />
                      </td>
                      <td className="row-actions">
                        {status.active && !isCaller ? (
                          <button
                            type="button"
                            className="button small danger"
                            onClick={() =>
                              openDialog(<RevokeKeyDialog id={key.id} label={label} />)
                            }
                          >
                            <Icon name="trash" /> Revoke
                          </button>
                        ) : (
                          <span className="dim">—</span>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <TableFoot summary={`${keys.length} key${keys.length === 1 ? '' : 's'}`}>
            <span className="dim">Secrets are shown once, at creation.</span>
          </TableFoot>
        </div>
      )}
    </>
  );
}
