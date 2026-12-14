import { useEffect, useState } from 'react';
import type { FormEvent } from 'react';
import { api, ApiError } from '../api';
import type { StudioSettings } from '../types';
import { CheckIcon, LockIcon, SparkIcon } from './Icons';

type Props = { notify: (message: string) => void };

export function SafetySettings({ notify }: Props) {
  const [settings, setSettings] = useState<StudioSettings | null>(null);
  const [primary, setPrimary] = useState('');
  const [mediator, setMediator] = useState('');
  const [model, setModel] = useState('grok-imagine-image-2.0');
  const [baseUrl, setBaseUrl] = useState('https://api.x.ai/v1');
  const [apiKey, setApiKey] = useState('');
  const [busy, setBusy] = useState<string | null>(null);

  const apply = (next: StudioSettings) => {
    setSettings(next);
    setPrimary(next.judgePrimaryId);
    setMediator(next.judgeMediatorId);
    setModel(next.image.model);
    setBaseUrl(next.image.baseUrl);
  };

  useEffect(() => {
    api
      .studioSettings()
      .then(apply)
      .catch(() => {
        /* Setup still works without the node; the card stays empty. */
      });
  }, []);

  const saveJudges = async (event: FormEvent) => {
    event.preventDefault();
    setBusy('judge');
    try {
      apply(await api.saveStudioSettings({ judgePrimaryId: primary, judgeMediatorId: mediator }));
      notify('Judge pair saved.');
    } catch (error) {
      notify(error instanceof ApiError ? error.message : 'The judge settings did not save.');
    } finally {
      setBusy(null);
    }
  };

  const saveImage = async (event: FormEvent) => {
    event.preventDefault();
    setBusy('image');
    try {
      apply(
        await api.saveStudioSettings({
          imageModel: model,
          imageBaseUrl: baseUrl,
          ...(apiKey.trim() ? { imageApiKey: apiKey.trim() } : {}),
        }),
      );
      setApiKey('');
      notify('Image endpoint saved.');
    } catch (error) {
      notify(error instanceof ApiError ? error.message : 'The image settings did not save.');
    } finally {
      setBusy(null);
    }
  };

  return (
    <section className="panel book-panel">
      <header className="panel-head">
        <div>
          <p className="eyebrow">Safety</p>
          <h2>
            <LockIcon size={16} /> Vision judge
          </h2>
        </div>
      </header>

      <form className="settings-form" onSubmit={saveJudges}>
        <p className="settings-copy">
          The first judge is the cheap check. Only a non-clear answer wakes the second, stronger judge. The
          stronger judge can clear a false alarm. A possible minor from either model is locked for human
          review, never cleared by a model.
        </p>
        <label className="field">
          <span>First-pass judge</span>
          <select value={primary} onChange={(event) => setPrimary(event.target.value)}>
            <option value="">Not set</option>
            {(settings?.candidates || []).map((candidate) => (
              <option key={candidate.id} value={candidate.id}>
                {candidate.label} · {candidate.model}
              </option>
            ))}
          </select>
        </label>
        <label className="field">
          <span>Strong mediator</span>
          <select value={mediator} onChange={(event) => setMediator(event.target.value)}>
            <option value="">Not set</option>
            {(settings?.candidates || []).map((candidate) => (
              <option key={candidate.id} value={candidate.id}>
                {candidate.label} · {candidate.model}
              </option>
            ))}
          </select>
        </label>
        <button className="btn primary small" type="submit" disabled={busy === 'judge'}>
          <CheckIcon size={14} /> {busy === 'judge' ? 'Saving…' : 'Save judge pair'}
        </button>
      </form>

      <form className="settings-form" onSubmit={saveImage}>
        <p className="eyebrow image-eyebrow">
          <SparkIcon size={13} /> Grok image (cloud)
        </p>
        <p className="settings-copy">
          Fast cloud images for either lane. Needs an xAI API key. The Grok website sign-in cannot be used by
          the API.
        </p>
        <label className="field">
          <span>Base URL</span>
          <input value={baseUrl} onChange={(event) => setBaseUrl(event.target.value)} />
        </label>
        <label className="field">
          <span>Model</span>
          <input value={model} onChange={(event) => setModel(event.target.value)} />
        </label>
        <label className="field">
          <span>xAI API key {settings?.image.hasKey ? '(key set — leave blank to keep)' : ''}</span>
          <input
            type="password"
            value={apiKey}
            onChange={(event) => setApiKey(event.target.value)}
            placeholder={settings?.image.hasKey ? '••••••••' : 'xai-…'}
          />
        </label>
        <button className="btn ghost small" type="submit" disabled={busy === 'image'}>
          {busy === 'image' ? 'Saving…' : 'Save image endpoint'}
        </button>
      </form>

      <p className="settings-fine">
        Evidence retention: {settings?.retentionDays || 365} days. A flag never deletes an image, never shows it,
        and never files a report by itself. The app prepares the record and alerts you in text only.
      </p>
    </section>
  );
}
