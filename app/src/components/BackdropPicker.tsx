import { useEffect, useRef, useState } from 'react';
import type { ChangeEvent } from 'react';
import { BACKDROP_PRESETS, isBackdropImageFile, type BackdropPresetId, type BackdropSettings } from '../backdrop';
import { prepareBackdropImage } from '../backdropImage';
import { trapDialogTab } from '../modalFocus';
import { BackdropLayer } from './BackdropLayer';
import { CheckIcon, PlusIcon, TrashIcon } from './Icons';

interface Props {
  settings: BackdropSettings;
  image: string | null;
  onApply: (settings: BackdropSettings, image: string | null) => string | null;
  onClose: () => void;
}

export function BackdropPicker({ settings, image, onApply, onClose }: Props) {
  // Everything in this dialog is a draft. Storage changes only in onApply.
  const [draft, setDraft] = useState<BackdropPresetId>(settings.preset);
  const [blur, setBlur] = useState(settings.blur);
  const [draftImage, setDraftImage] = useState<string | null>(image);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const dialogRef = useRef<HTMLElement | null>(null);
  const fileRef = useRef<HTMLInputElement | null>(null);
  const previousFocusRef = useRef<HTMLElement | null>(
    document.activeElement instanceof HTMLElement ? document.activeElement : null,
  );

  useEffect(() => () => {
    previousFocusRef.current?.focus();
  }, []);

  useEffect(() => {
    const containFocusAndClose = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
      trapDialogTab(event, dialogRef.current);
    };
    window.addEventListener('keydown', containFocusAndClose);
    return () => window.removeEventListener('keydown', containFocusAndClose);
  }, [onClose]);

  const choose = (id: BackdropPresetId) => {
    setError(null);
    setDraft(id);
  };

  const pickFile = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    setError(null);
    if (!isBackdropImageFile(file.type)) {
      setError('Use a PNG, JPEG, WebP or GIF image.');
      return;
    }
    setBusy(true);
    try {
      setDraftImage(await prepareBackdropImage(file));
      setDraft('custom');
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not use that image.');
    } finally {
      setBusy(false);
    }
  };

  const removeCustom = () => {
    setDraftImage(null);
    setDraft('carbon');
    setError(null);
  };

  const apply = () => {
    if (draft === 'custom' && !draftImage) return;
    const failure = onApply({ preset: draft, blur: draft === 'custom' ? blur : false }, draftImage);
    if (failure) {
      setError(failure);
      return;
    }
    onClose();
  };

  const effective = (id: BackdropPresetId): BackdropSettings => ({ preset: id, blur: id === 'custom' ? blur : false });

  return (
    <div
      className="modal-backdrop backdrop-picker-backdrop"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <section
        ref={dialogRef}
        tabIndex={-1}
        className="modal panel backdrop-picker"
        role="dialog"
        aria-modal="true"
        aria-labelledby="backdrop-picker-title"
      >
        <header className="backdrop-picker-head">
          <div>
            <p className="eyebrow">Backdrop</p>
            <h2 id="backdrop-picker-title">Choose a background.</h2>
          </div>
          <button className="icon-btn" type="button" onClick={onClose} aria-label="Close backdrop picker">×</button>
        </header>

        <div className="backdrop-cards" role="group" aria-label="Background choices">
          {BACKDROP_PRESETS.filter((preset) => preset.id !== 'custom' || draftImage).map((preset) => {
            const selected = draft === preset.id;
            return (
              <button
                key={preset.id}
                type="button"
                className={`backdrop-card${selected ? ' on' : ''}`}
                aria-pressed={selected}
                onClick={() => choose(preset.id)}
              >
                <span className="backdrop-thumb">
                  <BackdropLayer settings={effective(preset.id)} image={draftImage} />
                  {selected && (
                    <span className="backdrop-check" aria-hidden="true">
                      <CheckIcon size={13} />
                    </span>
                  )}
                </span>
                <span className="backdrop-card-name">{preset.label}</span>
                <span className="backdrop-card-desc">
                  {preset.description}
                  {preset.credit ? ` ${preset.credit}` : ''}
                </span>
              </button>
            );
          })}
        </div>

        <div className="backdrop-add-row">
          <label className="btn ghost small backdrop-add">
            <PlusIcon size={15} />
            {busy ? 'Reading image…' : 'Add custom background'}
            <input
              ref={fileRef}
              className="backdrop-file-input"
              type="file"
              accept="image/png,image/jpeg,image/webp,image/gif"
              onChange={(event) => void pickFile(event)}
              disabled={busy}
              aria-label="Add custom background image"
            />
          </label>
          {draftImage && (
            <button className="btn ghost small" type="button" onClick={removeCustom} disabled={busy}>
              <TrashIcon size={14} />
              Remove custom image
            </button>
          )}
        </div>

        {error && <p className="backdrop-error" role="alert">{error}</p>}

        {draft === 'custom' && draftImage && (
          <label className="backdrop-blur-toggle">
            <input type="checkbox" checked={blur} onChange={(event) => setBlur(event.target.checked)} />
            <span>Blur the image</span>
          </label>
        )}

        <div className="backdrop-preview-wrap">
          <p className="backdrop-preview-label">Preview</p>
          <div className="backdrop-preview">
            <BackdropLayer settings={effective(draft)} image={draftImage} />
          </div>
        </div>

        <p className="backdrop-credit-note">
          Colorful Wave is adapted from AIRI (MIT License). The cross-grid pattern follows MagicPattern&rsquo;s CSS
          pattern, credited by AIRI. Custom images stay in this browser and are never uploaded.
        </p>

        <footer className="backdrop-picker-actions">
          <button className="btn ghost" type="button" onClick={onClose}>Cancel</button>
          <button className="btn primary" type="button" onClick={apply} disabled={draft === 'custom' && !draftImage}>
            Use this background
          </button>
        </footer>
      </section>
    </div>
  );
}
