import { useEffect, useMemo, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import { api } from '../api';
import type { Bundle, Lane, Provider, World } from '../types';
import { CHIP_GROUPS, filterProvidersForLane, LANE_OPTIONS, providerRouteLabel, toggleChip } from '../worldCreation';
import { focusWrapTarget } from '../modalFocus';

interface Props {
  sessionLane: Lane;
  providers: Provider[];
  onClose: () => void;
  onCreated: (result: { world: World; bundle: Bundle }) => void;
}

type ModelStatus = 'idle' | 'loading' | 'ready' | 'empty' | 'error';

export function WorldCreator({ sessionLane, providers, onClose, onCreated }: Props) {
  const [lane, setLane] = useState<Lane>(sessionLane);
  const [title, setTitle] = useState('');
  const [logline, setLogline] = useState('');
  const [genres, setGenres] = useState<string[]>([]);
  const [dynamics, setDynamics] = useState<string[]>([]);
  const [vibes, setVibes] = useState<string[]>([]);
  const [providerId, setProviderId] = useState('');
  const [model, setModel] = useState('');
  const [models, setModels] = useState<string[]>([]);
  const [modelStatus, setModelStatus] = useState<ModelStatus>('idle');
  const [modelError, setModelError] = useState('');
  const [staleModel, setStaleModel] = useState('');
  const [reloadNonce, setReloadNonce] = useState(0);
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState('');
  const dialogRef = useRef<HTMLElement | null>(null);
  const previousFocusRef = useRef<HTMLElement | null>(
    document.activeElement instanceof HTMLElement ? document.activeElement : null,
  );

  const availableProviders = useMemo(() => filterProvidersForLane(providers, lane), [providers, lane]);
  const selectedProvider = providers.find((provider) => provider.id === providerId);

  useEffect(() => {
    let cancelled = false;
    setModel('');
    setModels([]);
    setModelError('');
    setStaleModel('');
    if (!providerId) {
      setModelStatus('idle');
      return () => { cancelled = true; };
    }
    const provider = providers.find((entry) => entry.id === providerId);
    if (!provider) {
      setModelStatus('error');
      setModelError('The selected provider is no longer available. Choose another route; nothing was substituted.');
      return () => { cancelled = true; };
    }
    setModelStatus('loading');
    api.testProvider(providerId, lane)
      .then((result) => {
        if (cancelled) return;
        const liveModels = [...new Set(result.models.map((entry) => entry.trim()).filter(Boolean))];
        setModels(liveModels);
        setModelStatus(liveModels.length ? 'ready' : 'empty');
        if (provider.model && liveModels.includes(provider.model)) setModel(provider.model);
        if (provider.model && !liveModels.includes(provider.model)) setStaleModel(provider.model);
      })
      .catch((error: unknown) => {
        if (cancelled) return;
        setModelStatus('error');
        setModelError(error instanceof Error ? error.message : 'Could not load models from this provider.');
      });
    return () => { cancelled = true; };
  }, [providerId, lane, providers, reloadNonce]);

  useEffect(() => () => {
    previousFocusRef.current?.focus();
  }, []);

  useEffect(() => {
    const containFocusAndClose = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !submitting) onClose();
      if (event.key !== 'Tab') return;
      const dialog = dialogRef.current;
      if (!dialog) return;
      const controls = Array.from(dialog.querySelectorAll<HTMLElement>(
        'button:not([disabled]), input:not([disabled]), textarea:not([disabled]), select:not([disabled]), a[href], [tabindex]:not([tabindex="-1"])',
      ));
      if (!controls.length) {
        event.preventDefault();
        dialog.focus();
        return;
      }
      const target = focusWrapTarget(controls, document.activeElement as HTMLElement | null, event.shiftKey);
      if (target) {
        event.preventDefault();
        target.focus();
      }
    };
    window.addEventListener('keydown', containFocusAndClose);
    return () => window.removeEventListener('keydown', containFocusAndClose);
  }, [onClose, submitting]);

  const chooseLane = (nextLane: Lane) => {
    if (nextLane === 'nsfw' && sessionLane !== 'nsfw') return;
    setLane(nextLane);
    setProviderId('');
    setSubmitError('');
  };

  const toggleGroupChip = (group: string, value: string) => {
    if (group === 'genres') setGenres((current) => toggleChip(current, value));
    if (group === 'dynamics') setDynamics((current) => toggleChip(current, value));
    if (group === 'vibes') setVibes((current) => toggleChip(current, value));
  };

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setSubmitError('');
    if (providerId && (!model || modelStatus === 'loading')) {
      setSubmitError('Choose a model from the live provider list before creating this world.');
      return;
    }
    setSubmitting(true);
    try {
      const result = await api.createWorld({
        title: title.trim(),
        logline: logline.trim(),
        genre: genres.join(' · '),
        lane,
        providerId: providerId || null,
        model: providerId ? model : '',
        dynamics,
        vibes,
      });
      onCreated(result);
    } catch (error) {
      setSubmitError(error instanceof Error ? error.message : 'Could not create the world.');
      setSubmitting(false);
    }
  };

  const selectedValues = (group: string) => {
    if (group === 'genres') return genres;
    if (group === 'dynamics') return dynamics;
    return vibes;
  };

  return (
    <div
      className="modal-backdrop world-creator-backdrop"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget && !submitting) onClose();
      }}
    >
      <section ref={dialogRef} tabIndex={-1} className="modal panel world-creator" role="dialog" aria-modal="true" aria-labelledby="world-creator-title">
        <header className="world-creator-header">
          <div>
            <p className="eyebrow">Guided World / Lorebook</p>
            <h2 id="world-creator-title">Create a world with a point of view.</h2>
            <p>Choose the lane, shape the story DNA, then pin an exact provider and model—or explicitly use the active route.</p>
          </div>
          <button className="icon-btn" type="button" onClick={onClose} disabled={submitting} aria-label="Close world creator">×</button>
        </header>

        <form onSubmit={submit}>
          <fieldset className="creator-lanes">
            <legend>Content lane</legend>
            <div className="creator-lane-options">
              {LANE_OPTIONS.map((option) => {
                const locked = option.value === 'nsfw' && sessionLane !== 'nsfw';
                return (
                  <button
                    key={option.value}
                    type="button"
                    className={`creator-lane ${lane === option.value ? 'selected' : ''}`}
                    aria-pressed={lane === option.value}
                    disabled={locked}
                    title={locked ? 'Pass the 21+ gate and switch to the NSFW session lane first.' : option.description}
                    onClick={() => chooseLane(option.value)}
                  >
                    <strong>{option.label}</strong>
                    <span>{locked ? 'Locked by the current SFW session. No under-18 route exists.' : option.description}</span>
                  </button>
                );
              })}
            </div>
          </fieldset>

          <div className="creator-basics">
            <label>
              <span>World title</span>
              <input autoFocus required maxLength={120} value={title} onChange={(event) => setTitle(event.target.value)} placeholder="Name this world" />
            </label>
            <label>
              <span>Logline / premise</span>
              <textarea maxLength={600} rows={3} value={logline} onChange={(event) => setLogline(event.target.value)} placeholder="What tension pulls the story forward?" />
            </label>
          </div>

          <div className="creator-chip-groups">
            {CHIP_GROUPS.map((group) => (
              <fieldset className="creator-chip-group" key={group.id}>
                <legend>{group.label}</legend>
                <div className="creator-chips">
                  {group.options.map((option) => {
                    const selected = selectedValues(group.id).includes(option);
                    return (
                      <button
                        key={option}
                        type="button"
                        className={`creator-chip ${selected ? 'selected' : ''}`}
                        aria-pressed={selected}
                        onClick={() => toggleGroupChip(group.id, option)}
                      >
                        {option}
                      </button>
                    );
                  })}
                </div>
              </fieldset>
            ))}
          </div>

          <section className="creator-route" aria-labelledby="creator-route-title">
            <div className="creator-route-heading">
              <div>
                <p className="eyebrow">Live route</p>
                <h3 id="creator-route-title">Provider and model</h3>
              </div>
              {selectedProvider && <span className={`route-badge ${selectedProvider.execution}`}>{providerRouteLabel(selectedProvider)}</span>}
            </div>
            <label>
              <span>Provider</span>
              <select value={providerId} onChange={(event) => { setProviderId(event.target.value); setSubmitError(''); }}>
                <option value="">Use active {lane === 'nsfw' ? 'NSFW local' : 'SFW'} provider (no world override)</option>
                {availableProviders.map((provider) => (
                  <option key={provider.id} value={provider.id}>{provider.label} — {providerRouteLabel(provider)}</option>
                ))}
                {providerId && !selectedProvider && <option value={providerId} disabled>Unavailable provider</option>}
              </select>
            </label>
            <p className="creator-route-help" id="provider-help">
              {lane === 'nsfw'
                ? 'Only explicitly local, loopback, NSFW-capable routes appear. Hosted and legacy routes are excluded.'
                : 'Only providers explicitly marked SFW appear. Hosted routes are always SFW cloud.'}
            </p>
            {!availableProviders.length && !providerId && (
              <p className="creator-route-empty">No explicitly eligible providers are configured. Add one in Settings, or keep the active-provider option above.</p>
            )}

            {providerId && (
              <div className="creator-model-block">
                <div className="creator-model-heading">
                  <label htmlFor="creator-model">Model from live endpoint</label>
                  <button type="button" className="text-button" onClick={() => setReloadNonce((value) => value + 1)} disabled={modelStatus === 'loading'}>
                    {modelStatus === 'loading' ? 'Loading…' : 'Refresh models'}
                  </button>
                </div>
                <select id="creator-model" value={model} onChange={(event) => setModel(event.target.value)} disabled={modelStatus === 'loading' || modelStatus === 'error' || !models.length}>
                  <option value="">{modelStatus === 'loading' ? 'Loading live models…' : 'Choose a model'}</option>
                  {models.map((entry) => <option key={entry} value={entry}>{entry}</option>)}
                </select>
                <div className="creator-model-status" aria-live="polite">
                  {modelStatus === 'loading' && <p>Contacting the selected endpoint. No substitute provider is being used.</p>}
                  {modelStatus === 'empty' && <p>The endpoint answered but listed no models. Refresh or choose another provider; no model was invented.</p>}
                  {modelStatus === 'error' && <p className="form-error" role="alert">{modelError}</p>}
                  {staleModel && modelStatus !== 'loading' && modelStatus !== 'error' && (
                    <p className="creator-stale">Configured model “{staleModel}” is not in the live list. Choose a listed model; it was not silently replaced.</p>
                  )}
                  {modelStatus === 'ready' && !staleModel && <p>{models.length} live model{models.length === 1 ? '' : 's'} loaded from this exact provider.</p>}
                </div>
              </div>
            )}
          </section>

          {submitError && <p className="form-error creator-submit-error" role="alert">{submitError}</p>}
          <footer className="modal-actions world-creator-actions">
            <button type="button" className="btn ghost" onClick={onClose} disabled={submitting}>Cancel</button>
            <button type="submit" className="btn primary" disabled={submitting || !title.trim() || Boolean(providerId && (!model || modelStatus === 'loading'))}>
              {submitting ? 'Creating…' : 'Create world + lorebook'}
            </button>
          </footer>
        </form>
      </section>
    </div>
  );
}
