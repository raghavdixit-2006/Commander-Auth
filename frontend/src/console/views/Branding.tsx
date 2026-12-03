import { type FormEvent, useEffect, useState } from 'react';
import { initials } from '../../shared/format.js';
import { useApiFailure, useConsole } from '../context.js';
import type { ClientProfile } from '../types.js';
import { PageError, SkeletonTable } from '../ui.js';

const HEX_COLOR = /^#[0-9A-Fa-f]{6}$/;
const DEFAULT_COLOR = '#135c42';

function BrandingForm({ profile }: { profile: ClientProfile }) {
  const { client, setProfile, toast } = useConsole();
  const [displayName, setDisplayName] = useState(profile.displayName ?? '');
  const [logoUrl, setLogoUrl] = useState(profile.logoUrl ?? '');
  const [brandColor, setBrandColor] = useState(profile.brandColor ?? DEFAULT_COLOR);
  const [logoFailed, setLogoFailed] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const trimmedColor = brandColor.trim();
  const validColor = HEX_COLOR.test(trimmedColor) ? trimmedColor : DEFAULT_COLOR;
  const sender = displayName.trim() || profile.companyName;
  const trimmedLogo = logoUrl.trim();
  const showLogo = trimmedLogo.startsWith('https://') && !logoFailed;

  async function submit(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();

    const displayNameValue = displayName.trim();
    const logoValue = logoUrl.trim();
    const colorValue = brandColor.trim();

    if (logoValue !== '' && !logoValue.startsWith('https://')) {
      setError('Logo URL must start with https://');
      return;
    }

    if (colorValue !== '' && !HEX_COLOR.test(colorValue)) {
      setError('Brand colour must be a six-digit hex value, for example #135C42.');
      return;
    }

    setError('');
    setBusy(true);

    try {
      const updated = await client.request<ClientProfile>('/v1/clients/me', {
        method: 'PATCH',
        body: {
          displayName: displayNameValue || null,
          logoUrl: logoValue || null,
          brandColor: colorValue || null,
        },
      });

      setProfile(updated);
      toast('Branding saved.', 'success');
    } catch (requestError) {
      setError(
        requestError instanceof Error ? requestError.message : 'Could not save the branding.',
      );
      toast('Branding was not saved.', 'error');
    } finally {
      setBusy(false);
    }
  }

  function reset(): void {
    setDisplayName(profile.displayName ?? '');
    setLogoUrl(profile.logoUrl ?? '');
    setBrandColor(profile.brandColor ?? DEFAULT_COLOR);
    setError('');
  }

  return (
    <div className="brand-grid">
      <form id="brandingForm" className="card form-card" noValidate onSubmit={submit}>
        <div className="card-head">
          <div>
            <p className="card-title">Email branding</p>
            <p className="card-sub">Used by every OTP email your tenant sends.</p>
          </div>
        </div>

        <div className="form-grid">
          <div className="field">
            <label htmlFor="brandDisplayName">Sender name</label>
            <input
              id="brandDisplayName"
              className="input"
              type="text"
              maxLength={100}
              value={displayName}
              placeholder={profile.companyName}
              onChange={(event) => setDisplayName(event.target.value)}
            />
            <span className="hint">
              Shown as the sender in the inbox. Falls back to your company name when empty.
            </span>
          </div>

          <div className="field">
            <label htmlFor="brandLogoUrl">Logo URL</label>
            <input
              id="brandLogoUrl"
              className="input mono-input"
              type="url"
              value={logoUrl}
              placeholder="https://example.com/logo.png"
              onChange={(event) => {
                setLogoUrl(event.target.value);
                setLogoFailed(false);
              }}
            />
            <span className="hint">Must be HTTPS. A square image at least 64×64 works best.</span>
          </div>

          <div className="field">
            <label htmlFor="brandColor">Brand colour</label>
            <div className="color-row">
              <input
                id="brandColorPicker"
                className="color-input"
                type="color"
                value={validColor}
                aria-label="Pick brand colour"
                onChange={(event) => setBrandColor(event.target.value)}
              />
              <input
                id="brandColor"
                className="input mono-input"
                type="text"
                maxLength={7}
                value={brandColor}
                onChange={(event) => setBrandColor(event.target.value)}
              />
            </div>
            <span className="hint">Six-digit hex. Used for the code and accents.</span>
          </div>

          <p className="field-error" id="brandingError" role="alert" hidden={error === ''}>
            {error}
          </p>

          <div className="form-actions">
            <button type="submit" className="button primary" id="brandingSave" disabled={busy}>
              {busy ? 'Saving…' : 'Save changes'}
            </button>
            <button type="button" className="button" onClick={reset}>
              Reset
            </button>
            <span className="spacer"></span>
            <span className="dim form-meta">
              Read-only: {profile.companyName}
              <br />
              {profile.email}
            </span>
          </div>
        </div>
      </form>

      <div className="card preview-card">
        <div className="card-head">
          <div>
            <p className="card-title">Email preview</p>
            <p className="card-sub">How the code looks in the inbox.</p>
          </div>
        </div>

        <div className="email-preview">
          <div className="preview-brand">
            {showLogo ? (
              <img
                className="preview-logo"
                alt=""
                src={trimmedLogo}
                onError={() => setLogoFailed(true)}
              />
            ) : (
              <span
                className="preview-initial"
                style={{
                  color: validColor,
                  background: `color-mix(in srgb, ${validColor} 14%, #ffffff)`,
                }}
              >
                {initials(sender)}
              </span>
            )}
            <strong>{sender}</strong>
          </div>
          <div>
            <p className="preview-text">Your verification code</p>
            <p className="preview-code" style={{ color: validColor }}>
              123456
            </p>
          </div>
          <p className="preview-note">
            Enter this code to continue. It expires in 10 minutes. If you did not request it, you
            can ignore this email.
          </p>
          <p className="preview-footer">
            Sent by <span>{profile.companyName}</span> · Powered by Commander Auth
          </p>
        </div>
      </div>
    </div>
  );
}

export function Branding() {
  const { client, profile, refresh, setProfile } = useConsole();
  const fail = useApiFailure();
  const [loading, setLoading] = useState(profile === null);
  const [error, setError] = useState<unknown>(null);

  useEffect(() => {
    if (profile !== null) {
      setLoading(false);
      return;
    }

    let cancelled = false;

    setLoading(true);
    setError(null);

    void client
      .request<ClientProfile>('/v1/clients/me')
      .then((result) => {
        if (!cancelled) {
          setProfile(result);
          setLoading(false);
        }
      })
      .catch((requestError: unknown) => {
        if (!cancelled) {
          setLoading(false);

          if (!fail(requestError)) {
            setError(requestError);
          }
        }
      });

    return () => {
      cancelled = true;
    };
  }, [client, profile, fail, setProfile]);

  if (error !== null) {
    return <PageError error={error} onRetry={refresh} />;
  }

  if (loading || profile === null) {
    return <SkeletonTable />;
  }

  return <BrandingForm profile={profile} />;
}
