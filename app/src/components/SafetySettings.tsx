import { useEffect, useState } from 'react';
import type { FormEvent } from 'react';
import { api, ApiError } from '../api';
import type { LocalModelsResult, StudioSettings } from '../types';
import { CheckIcon, LockIcon, SparkIcon } from './Icons';

type Props = { notify: (message: string) => void };

export function SafetySettings({ notify }: Props) {
  const [settings, setSettings] = useState<StudioSettings | null>(null);
  const [primary, setPrimary] = useState('');
  const [mediator, setMediator] = useState('');
  const [model, setModel] = useState('');
  const [baseUrl, setBaseUrl] = useState('');
  const [apiKey, setApiKey] = useState('');
  const [localExecution, setLocalExecution] = useState(false);
  const [adultEnabled, setAdultEnabled] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [localModels, setLocalModels] = useState<LocalModelsResult | null>(null);
  const [localModel, setLocalModel] = useState('');
  const [localLoading, setLocalLoading] = useState(false);

  const apply = (next: StudioSettings) => {
    setSettings(next);
    setPrimary(next.judgePrimaryId);
    setMediator(next.judgeMediatorId);
    setModel(next.image.model);
    setBaseUrl(next.image.baseUrl);
    setLocalExecution(next.image.execution === 'local');
    setAdultEnabled(next.image.allowedLanes.includes('nsfw'));
  };

  const loadLocalModels = async (refresh = false, current: StudioSettings | null = settings) => {
    setLocalLoading(true);
    try {
      const result = await api.localModels(refresh);
      setLocalModels(result);
      const vision = result.models.filter((entry) => entry.vision);
      const adultModel = current?.adultProvider?.model || '';
      setLocalModel((selected) => {
        if (selected && vision.some((entry) => entry.name === selected)) return selected;
        if (adultModel && vision.some((entry) => entry.name === adultModel)) return adultModel;
        return vision[0]?.name || '';
      });
    } catch (error) {
      setLocalModels({
        reachable: false,
        url: 'http://127.0.0.1:11434',
        error: error instanceof ApiError ? error.message : 'The local model list failed.',
        models: [],
      });
    } finally {
      setLocalLoading(false);
    }
  };

  useEffect(() => {
    api
      .studioSettings()
      .then((next) => {
        apply(next);
        void loadLocalModels(false, next);
      })
      .catch(() => {
        /* Setup still works without the node; the card stays empty. */
      });
    // eslint-disable-next-line react-hooks/exhaustive-deps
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

  const saveLocalJudge = async (event: FormEvent) => {
    event.preventDefault();
    if (!localModel) return;
    setBusy('local-judge');
    try {
      const result = await api.setLocalVisionJudge(localModel);
      apply(result.settings);
      notify(`${localModel} is now the local adult vision judge.`);
    } catch (error) {
      notify(error instanceof ApiError ? error.message : 'The local vision judge did not save.');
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
          imageExecution: localExecution ? 'local' : 'hosted',
          imageAllowedLanes: localExecution && adultEnabled ? ['sfw', 'nsfw'] : ['sfw'],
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

  const visionModels = (localModels?.models || []).filter((entry) => entry.vision);
  const localUrl = settings?.localModelsUrl || localModels?.url || 'http://127.0.0.1:11434';

  return (
    <section className="panel book-panel">
      <header className="panel-head">
        <div>
          <p className="eyebrow">LLM settings</p>
          <h2>
            <LockIcon size={16} /> Vision judge
          </h2>
        </div>
      </header>

      <form className="settings-form" onSubmit={saveLocalJudge}>
        <p className="eyebrow image-eyebrow">
          <SparkIcon size={13} /> Local vision judge · adult lane
        </p>
        <p className="settings-copy">
          Adult uploads and renders need a local vision judge on this machine before they can pass the
          locality hold. This reads Ollama at <code>{localUrl}</code> and lists only local models with a
          real weight file. Cloud-tagged models are excluded.
        </p>
        <div className="local-judge-status">
          {settings?.adultProvider ? (
            <span className="chip on">
              <CheckIcon size={12} /> {settings.adultProvider.model}
            </span>
          ) : (
            <span className="chip">Not set · adult media holds</span>
          )}
          <button
            className="btn ghost small"
            type="button"
            onClick={() => void loadLocalModels(true)}
            disabled={localLoading}
          >
            {localLoading ? 'Checking…' : 'Refresh local models'}
          </button>
        </div>
        {localModels && !localModels.reachable && (
          <p className="settings-copy local-judge-warn">{localModels.error || 'Ollama is not reachable.'}</p>
        )}
        <label className="field">
          <span>Local vision model</span>
          <select
            value={localModel}
            onChange={(event) => setLocalModel(event.target.value)}
            disabled={!visionModels.length}
          >
            <option value="">
              {visionModels.length ? 'Choose a local vision model' : 'No local vision model found'}
            </option>
            {visionModels.map((entry) => (
              <option key={entry.name} value={entry.name}>
                {entry.name}
                {entry.parameterSize ? ` · ${entry.parameterSize}` : ''}
              </option>
            ))}
          </select>
        </label>
        {localModels?.reachable && (
          <p className="settings-fine">
            {localModels.models.length} local models · {visionModels.length} with vision
            {localModels.skipped?.cloud ? ` · ${localModels.skipped.cloud} cloud-tagged skipped` : ''}
            {localModels.skipped?.unusable ? ` · ${localModels.skipped.unusable} unusable skipped` : ''}
          </p>
        )}
        <button className="btn primary small" type="submit" disabled={!localModel || busy === 'local-judge'}>
          <CheckIcon size={14} /> {busy === 'local-judge' ? 'Setting…' : 'Use as adult vision judge'}
        </button>
        <p className="settings-fine">
          Only the adult lane changes. The SFW judge pair below stays as configured, and the adult lane
          never wakes a cloud model.
        </p>
      </form>

      <form className="settings-form" onSubmit={saveJudges}>
        <p className="eyebrow image-eyebrow">SFW judge pair</p>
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
          <SparkIcon size={13} /> Image endpoint
        </p>
        <p className="settings-copy">
          Leave blank until a local image service is configured. Adult-lane generation and judging accept only
          loopback providers and local image results; missing services fail closed. Cloud endpoints are never
          used for adult prompts, images, or negative prompts.
        </p>
        <label className="field">
          <span>Base URL</span>
          <input
            value={baseUrl}
            onChange={(event) => setBaseUrl(event.target.value)}
            placeholder="http://127.0.0.1:8188/v1"
            autoComplete="off"
          />
        </label>
        <label className="field">
          <span>Image model</span>
          <input
            value={model}
            onChange={(event) => setModel(event.target.value)}
            placeholder="Local image model name"
          />
        </label>
        <label className="field">
          <span>
            <input
              type="checkbox"
              checked={localExecution}
              onChange={(event) => {
                setLocalExecution(event.target.checked);
                if (!event.target.checked) setAdultEnabled(false);
              }}
            />{' '}
            Verified local image execution
          </span>
        </label>
        <label className="field">
          <span>
            <input
              type="checkbox"
              checked={adultEnabled}
              onChange={(event) => setAdultEnabled(event.target.checked)}
              disabled={!localExecution}
            />{' '}
            Allow adult 21+ image generation
          </span>
        </label>
        <p className="settings-copy">
          Select local execution only after verifying this exact endpoint runs on this machine. Loopback alone
          never authorizes adult generation; both controls are required.
        </p>
        <label className="field">
          <span>API key (optional) {settings?.image.hasKey ? '(key set — leave blank to keep)' : ''}</span>
          <input
            type="password"
            value={apiKey}
            onChange={(event) => setApiKey(event.target.value)}
            placeholder={settings?.image.hasKey ? '••••••••' : 'Not required for a local service'}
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
