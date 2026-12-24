import { useEffect, useRef, useState } from 'react';
import type { Lane } from '../types';
import { trapDialogTab } from '../modalFocus';
import {
  CONTEXT_MAX,
  browserContextStorage,
  normalizeContext,
  planContextSend,
  previewContext,
  readContextSlot,
  writeContextSlot,
} from '../contextWidget';
import type { ContextSlots } from '../contextWidget';
import { ContextIcon } from './Icons';

interface Props {
  lane: Lane;
  slots: ContextSlots;
  busy: boolean;
  hasWorld: boolean;
  onSend: (text: string, next: ContextSlots, note: string) => void;
  onClear: () => void;
  onClose: () => void;
}

const count = (chars: number) => chars.toLocaleString('en-US');

/**
 * Global context widget. Paste context here instead of the chat box; Send
 * opens the popup choice "Send new" or "Send old". The chosen text becomes the
 * active context that rides with every message to the main agent in this lane.
 */
export function ContextWidget({ lane, slots, busy, hasWorld, onSend, onClear, onClose }: Props) {
  const storage = browserContextStorage();
  const [draft, setDraft] = useState(() => readContextSlot(storage, lane, 'draft'));
  const [step, setStep] = useState<'compose' | 'choose'>('compose');
  const [error, setError] = useState<string | null>(null);
  const dialogRef = useRef<HTMLElement | null>(null);
  const previousFocusRef = useRef<HTMLElement | null>(
    document.activeElement instanceof HTMLElement ? document.activeElement : null,
  );

  useEffect(() => {
    // Put the cursor straight in the context box; the dialog section is the fallback.
    const box = dialogRef.current?.querySelector<HTMLTextAreaElement>('.context-widget-input');
    (box ?? dialogRef.current)?.focus();
    return () => previousFocusRef.current?.focus();
  }, []);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        onClose();
        return;
      }
      trapDialogTab(event, dialogRef.current);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose]);

  const changeDraft = (value: string) => {
    setDraft(value);
    setError(null);
    writeContextSlot(storage, lane, 'draft', value);
  };

  const text = normalizeContext(draft);
  const oldText = normalizeContext(slots.old);
  const newPlan = planContextSend(slots, 'new', draft);
  const oldPlan = planContextSend(slots, 'old', draft);

  const toChoose = () => {
    if (!newPlan.ok) {
      setError(newPlan.error);
      return;
    }
    setError(null);
    setStep('choose');
  };

  return (
    <div
      className="modal-backdrop context-widget-backdrop"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <section
        ref={dialogRef}
        tabIndex={-1}
        className="modal panel context-widget"
        role="dialog"
        aria-modal="true"
        aria-labelledby="context-widget-title"
      >
        <header className="context-widget-head">
          <div>
            <p className="eyebrow">
              <ContextIcon size={13} /> Main agent context
            </p>
            <h2 id="context-widget-title">Context widget</h2>
          </div>
          <button className="icon-btn" type="button" onClick={onClose} aria-label="Close context widget">
            ×
          </button>
        </header>

        {step === 'compose' ? (
          <>
            <p className="context-widget-lead">
              Paste context here instead of the chat box. It goes with every message to the main agent in this
              lane. Press Send, then pick Send new or Send old.
            </p>
            <textarea
              className="context-widget-input"
              value={draft}
              rows={9}
              placeholder="Paste notes, instructions, a brief, a style guide…"
              aria-label="New context"
              onChange={(event) => changeDraft(event.target.value)}
            />
            <div className="context-widget-count" data-over={text.length > CONTEXT_MAX ? 'true' : 'false'}>
              {count(text.length)} / {count(CONTEXT_MAX)} characters
            </div>
            {text.length > CONTEXT_MAX ? (
              <p className="context-widget-error" role="alert">
                Context is too long. Keep it under {count(CONTEXT_MAX)} characters.
              </p>
            ) : null}
            <dl className="context-widget-slots">
              <div>
                <dt>On now</dt>
                <dd>
                  {slots.active ? (
                    <>
                      <strong>{count(slots.active.length)} characters</strong> — {previewContext(slots.active)}
                    </>
                  ) : (
                    'No context on. Chat runs as usual.'
                  )}
                </dd>
              </div>
              <div>
                <dt>Old</dt>
                <dd>
                  {oldText ? (
                    <>
                      <strong>{count(oldText.length)} characters</strong> — {previewContext(oldText)}
                    </>
                  ) : (
                    'No old context saved yet.'
                  )}
                </dd>
              </div>
            </dl>
            {error ? (
              <p className="context-widget-error" role="alert">
                {error}
              </p>
            ) : null}
            <div className="context-widget-actions">
              {slots.active || slots.old ? (
                <button type="button" className="btn ghost small" onClick={onClear}>
                  Clear saved context
                </button>
              ) : (
                <span />
              )}
              <div className="context-widget-buttons">
                <button type="button" className="btn ghost" onClick={onClose}>
                  Cancel
                </button>
                <button type="button" className="btn primary" disabled={!text} onClick={toChoose}>
                  Send
                </button>
              </div>
            </div>
          </>
        ) : (
          <>
            <p className="context-widget-lead">
              Send new or send old? The chosen context becomes the one the main agent uses for every reply from
              now on.
            </p>
            <div className="context-widget-choice">
              <button
                type="button"
                className="context-choice"
                disabled={!newPlan.ok}
                onClick={() => {
                  if (newPlan.ok) onSend(newPlan.sent, newPlan.slots, newPlan.message);
                }}
              >
                <span className="context-choice-tag">Send new</span>
                <strong>{count(text.length)} characters</strong>
                <span>{previewContext(text, 140)}</span>
              </button>
              <button
                type="button"
                className="context-choice"
                disabled={!oldPlan.ok}
                onClick={() => {
                  if (oldPlan.ok) onSend(oldPlan.sent, oldPlan.slots, oldPlan.message);
                }}
              >
                <span className="context-choice-tag">Send old</span>
                <strong>{oldText ? `${count(oldText.length)} characters` : 'None saved'}</strong>
                <span>
                  {oldText
                    ? previewContext(oldText, 140)
                    : 'Send a new context first. The one it replaces is saved here.'}
                </span>
              </button>
            </div>
            {busy ? (
              <p className="context-widget-note">
                The main agent is busy. The context is saved and goes with your next message.
              </p>
            ) : null}
            {!hasWorld && !busy ? (
              <p className="context-widget-note">
                No world is open. The context is saved and goes with your next message.
              </p>
            ) : null}
            {error ? (
              <p className="context-widget-error" role="alert">
                {error}
              </p>
            ) : null}
            <div className="context-widget-actions">
              <span />
              <div className="context-widget-buttons">
                <button type="button" className="btn ghost" onClick={() => setStep('compose')}>
                  Back
                </button>
              </div>
            </div>
          </>
        )}
      </section>
    </div>
  );
}
