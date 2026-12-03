import { type FormEvent, useEffect, useState } from 'react';
import { formatDate, formatFull } from '../../shared/format.js';
import { Icon } from '../../shared/icons.js';
import { useApiFailure, useConsole } from '../context.js';
import type { Project } from '../types.js';
import {
  ActionsPortal,
  Chips,
  EmptyCard,
  PageError,
  RefreshButton,
  SkeletonTable,
  TableFoot,
} from '../ui.js';

interface ItemsResponse<T> {
  items: T[];
}

function CreateProjectDialog() {
  const { client, closeDialog, refresh, toast } = useConsole();
  const [name, setName] = useState('');
  const [origins, setOrigins] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  async function submit(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();

    const trimmed = name.trim();
    const allowedOrigins = origins
      .split('\n')
      .map((line) => line.trim())
      .filter(Boolean);

    if (trimmed === '') {
      setError('Give the project a name.');
      return;
    }

    setError('');
    setBusy(true);

    try {
      await client.request('/v1/projects', {
        method: 'POST',
        body: { name: trimmed, allowedOrigins },
      });
      closeDialog();
      toast('Project created.', 'success');
      refresh();
    } catch (requestError) {
      setError(
        requestError instanceof Error ? requestError.message : 'Could not create the project.',
      );
      setBusy(false);
    }
  }

  return (
    <form id="createProjectForm" noValidate onSubmit={submit}>
      <div className="dialog-head">
        <h2>New project</h2>
        <p>A project groups keys for one app or environment. You can change it later.</p>
      </div>
      <div className="dialog-body">
        <div className="field">
          <label htmlFor="projectName">Name</label>
          <input
            id="projectName"
            className="input"
            type="text"
            maxLength={80}
            placeholder="Production web app"
            autoComplete="off"
            value={name}
            onChange={(event) => setName(event.target.value)}
          />
          <span className="hint">A name your team will recognise, for example “Staging API”.</span>
        </div>

        <div className="field">
          <label htmlFor="projectOrigins">Allowed browser origins</label>
          <textarea
            id="projectOrigins"
            className="input"
            rows={3}
            placeholder={'https://app.example.com\nhttps://staging.example.com'}
            value={origins}
            onChange={(event) => setOrigins(event.target.value)}
          />
          <span className="hint">
            One origin per line, scheme and host only. Leave empty to allow any origin.
          </span>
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
          Create project
        </button>
      </div>
    </form>
  );
}

function DeleteProjectDialog({ id, label }: { id: string; label: string }) {
  const { client, closeDialog, refresh, toast } = useConsole();
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  async function remove(): Promise<void> {
    setError('');
    setBusy(true);

    try {
      await client.request(`/v1/projects/${encodeURIComponent(id)}`, { method: 'DELETE' });
      closeDialog();
      toast('Project deleted.', 'success');
      refresh();
    } catch (requestError) {
      setError(
        requestError instanceof Error ? requestError.message : 'Could not delete the project.',
      );
      setBusy(false);
    }
  }

  return (
    <>
      <div className="dialog-head">
        <h2>Delete this project?</h2>
        <p>
          <strong>{label}</strong> will be removed. API keys issued for it keep working until you
          revoke them, but they will no longer be grouped.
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
          onClick={() => void remove()}
        >
          Delete project
        </button>
      </div>
    </>
  );
}

export function Projects() {
  const { client, canManageProjects, openDialog, refresh } = useConsole();
  const fail = useApiFailure();
  const [projects, setProjects] = useState<Project[] | null>(null);
  const [error, setError] = useState<unknown>(null);

  useEffect(() => {
    let cancelled = false;

    setProjects(null);
    setError(null);

    void client
      .request<ItemsResponse<Project>>('/v1/projects')
      .then((response) => {
        if (!cancelled) {
          setProjects(response.items);
        }
      })
      .catch((requestError: unknown) => {
        if (!cancelled && !fail(requestError)) {
          setError(requestError);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [client, fail]);

  const actions = (
    <ActionsPortal>
      <RefreshButton />
      {canManageProjects ? (
        <button
          type="button"
          className="button primary"
          onClick={() => openDialog(<CreateProjectDialog />)}
        >
          <Icon name="plus" /> New project
        </button>
      ) : null}
    </ActionsPortal>
  );

  if (error !== null) {
    return <PageError error={error} onRetry={refresh} />;
  }

  if (projects === null) {
    return (
      <>
        {actions}
        <SkeletonTable />
      </>
    );
  }

  if (projects.length === 0) {
    return (
      <>
        {actions}
        <EmptyCard
          icon="folder"
          title="No projects yet"
          action={
            canManageProjects ? (
              <button
                type="button"
                className="button primary"
                onClick={() => openDialog(<CreateProjectDialog />)}
              >
                <Icon name="plus" /> New project
              </button>
            ) : undefined
          }
        >
          A project groups API keys for one app or environment, and lists the browser origins
          allowed to use them.
        </EmptyCard>
      </>
    );
  }

  return (
    <>
      {actions}
      <div className="card table-card">
        <div className="table-scroll">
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
              {projects.map((project) => (
                <tr key={project.id}>
                  <td>
                    <span className="strong">{project.name}</span>
                  </td>
                  <td>
                    {project.allowedOrigins.length === 0 ? (
                      <span className="dim">Any origin</span>
                    ) : (
                      <Chips values={project.allowedOrigins} />
                    )}
                  </td>
                  <td className="dim nowrap" title={formatFull(project.createdAt)}>
                    {formatDate(project.createdAt)}
                  </td>
                  <td className="row-actions">
                    {canManageProjects ? (
                      <button
                        type="button"
                        className="button small danger"
                        onClick={() =>
                          openDialog(<DeleteProjectDialog id={project.id} label={project.name} />)
                        }
                      >
                        <Icon name="trash" /> Delete
                      </button>
                    ) : (
                      <span className="dim">—</span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <TableFoot summary={`${projects.length} project${projects.length === 1 ? '' : 's'}`}>
          <span className="dim">Keys keep working if their project is deleted.</span>
        </TableFoot>
      </div>
    </>
  );
}
