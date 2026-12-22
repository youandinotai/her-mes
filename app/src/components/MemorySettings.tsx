import { useCallback, useEffect, useState } from 'react';
import { api, ApiError } from '../api';
import type { DiaryMode, DiaryState } from '../types';
import { BrainIcon, CheckIcon, RefreshIcon } from './Icons';

type Props = { notify: (message: string) => void };

export const DIARY_MODES: Array<{ id: DiaryMode; label: string }> = [
  { id: 'always', label: 'Diary always (every run)' },
  { id: 'meaningful', label: 'Diary meaningful only' },
];

export const DIARY_HELP =
  'Always writes an entry after every reflection. "Meaningful only" writes one only when something important happened: a fight, a confession, a promise. If nothing important happens for a while, an entry still appears after the third skip.';

const TRIGGER_LABEL: Record<string, string> = {
  always: 'Every run',
  important: 'Important',
  'third-skip': 'After 3 skips',
};

function when(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  return date.toLocaleString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
}

export function MemorySettings({ notify }: Props) {
  const [diary, setDiary] = useState<DiaryState | null>(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      setDiary(await api.diary());
      setError('');
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'The agent diary could not be loaded.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const changeMode = async (mode: DiaryMode) => {
    if (saving || !diary || diary.mode === mode) return;
    setSaving(true);
    try {
      setDiary(await api.setDiaryMode(mode));
      notify(
        mode === 'always'
          ? 'Diary mode saved: an entry after every run.'
          : 'Diary mode saved: entries for important moments, and after three quiet runs.',
      );
    } catch (err) {
      notify(err instanceof ApiError ? err.message : 'The diary mode did not save.');
    } finally {
      setSaving(false);
    }
  };

  const provider = diary?.provider || null;
  const activeSkips = (diary?.skips || []).filter((row) => row.skips > 0);

  return (
    <section className="panel book-panel">
      <header className="panel-head">
        <div>
          <p className="eyebrow">Soul Memory</p>
          <h2>
            <BrainIcon size={16} /> Agent diary
          </h2>
        </div>
        <button className="btn ghost small" type="button" onClick={() => void load()} disabled={loading}>
          <RefreshIcon /> {loading ? 'Refreshing…' : 'Refresh'}
        </button>
      </header>

      <p className="settings-copy">
        The main studio agent reflects in a diary after each chat run. The entry is written by the same
        model that answered the chat, so the Ollama cloud model in API &amp; Providers writes the safe-lane
        diary. The adult lane uses only its local adult model and never wakes a cloud model.
      </p>

      {error && <p className="settings-copy local-judge-warn">{error}</p>}

      <div className="diary-mode-row">
        <label className="field">
          <span>Diary mode</span>
          <select
            value={diary?.mode || 'always'}
            onChange={(event) => void changeMode(event.target.value as DiaryMode)}
            disabled={!diary || saving}
          >
            {DIARY_MODES.map((option) => (
              <option key={option.id} value={option.id}>
                {option.label}
              </option>
            ))}
          </select>
        </label>
        <p className="diary-help" role="note">
          <strong>Diary mode:</strong> {DIARY_HELP}
        </p>
      </div>

      <div className="local-judge-status">
        {provider ? (
          <span className="chip on">
            <CheckIcon size={12} /> Written by {provider.label} · {provider.model}
          </span>
        ) : (
          <span className="chip">No main agent model is set for this lane</span>
        )}
        {diary?.mode === 'meaningful' && (
          <span className="chip">
            {activeSkips.length
              ? activeSkips.map((row) => `${row.worldTitle}: ${row.skips} of ${diary.skipLimit} quiet runs`).join(' · ')
              : `Next quiet entry after ${diary.skipLimit} skipped runs`}
          </span>
        )}
      </div>

      <div className="diary-list">
        {diary && diary.entries.length === 0 && (
          <p className="settings-fine">
            No diary entries yet. Send the agent a chat message and the next entry appears here after the run.
          </p>
        )}
        {(diary?.entries || []).map((entry) => (
          <article className="diary-entry" key={entry.id}>
            <header className="diary-entry-head">
              <span className="chip on diary-trigger">{TRIGGER_LABEL[entry.trigger] || entry.trigger}</span>
              <strong>{entry.worldTitle}</strong>
              {entry.kind && entry.kind !== 'none' && entry.kind !== 'other' ? (
                <span className="diary-kind">{entry.kind}</span>
              ) : null}
              <time dateTime={entry.createdAt}>{when(entry.createdAt)}</time>
            </header>
            <p className="diary-entry-text">{entry.text}</p>
            <footer className="diary-entry-foot">
              {entry.providerLabel} · {entry.model}
            </footer>
          </article>
        ))}
      </div>
    </section>
  );
}
