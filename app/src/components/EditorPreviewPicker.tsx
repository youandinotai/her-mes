import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ApiError, api, fetchEditorPreviewFrame } from '../api';
import {
  EDITOR_PREVIEW_DEFAULT_POLL_MS,
  EDITOR_PREVIEW_EXPIRY_WARNING_MS,
  EDITOR_PREVIEW_STORAGE_KEY,
  describeEditorPreviewFrame,
  editorPreviewConnected,
  editorPreviewRemainingMs,
  formatEditorPreviewRemaining,
  pickEditorPreviewEditor,
} from '../editorPreview';
import type { EditorPreviewEditor, EditorPreviewSession } from '../types';
import { trapDialogTab } from '../modalFocus';
import { CheckIcon, DownloadIcon, MonitorIcon, PlayIcon, StopIcon } from './Icons';

interface Props {
  onClose: () => void;
}

export function EditorPreviewPicker({ onClose }: Props) {
  const [editors, setEditors] = useState<EditorPreviewEditor[] | null>(null);
  const [editorsError, setEditorsError] = useState<string | null>(null);
  const [editorId, setEditorId] = useState('');
  const [session, setSession] = useState<EditorPreviewSession | null>(null);
  const [busy, setBusy] = useState<'start' | 'stop' | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [frameUrl, setFrameUrl] = useState<string | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const [copied, setCopied] = useState(false);

  const dialogRef = useRef<HTMLElement | null>(null);
  const previousFocusRef = useRef<HTMLElement | null>(
    document.activeElement instanceof HTMLElement ? document.activeElement : null,
  );
  const sessionRef = useRef<EditorPreviewSession | null>(null);
  const frameUrlRef = useRef<string | null>(null);
  const pollMsRef = useRef(EDITOR_PREVIEW_DEFAULT_POLL_MS);
  const copiedTimerRef = useRef<number | null>(null);

  const keepSession = useCallback((next: EditorPreviewSession | null) => {
    sessionRef.current = next;
    setSession(next);
  }, []);

  const releaseFrame = useCallback(() => {
    if (frameUrlRef.current) {
      URL.revokeObjectURL(frameUrlRef.current);
      frameUrlRef.current = null;
    }
    setFrameUrl(null);
  }, []);

  useEffect(() => {
    dialogRef.current?.focus();
    return () => {
      previousFocusRef.current?.focus();
    };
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

  useEffect(() => {
    let cancelled = false;
    api
      .editorPreviewEditors()
      .then((result) => {
        if (cancelled) return;
        pollMsRef.current = Number.isFinite(result.pollMs)
          ? Math.min(2000, Math.max(300, result.pollMs))
          : EDITOR_PREVIEW_DEFAULT_POLL_MS;
        let stored: string | null = null;
        try {
          stored = window.localStorage.getItem(EDITOR_PREVIEW_STORAGE_KEY);
        } catch {
          stored = null;
        }
        setEditors(result.editors);
        setEditorId(pickEditorPreviewEditor(stored, result.editors));
      })
      .catch((cause) => {
        if (cancelled) return;
        setEditors([]);
        setEditorsError(cause instanceof Error ? cause.message : 'Could not load the editor list.');
      });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, []);

  // Leaving the dialog ends the pairing session so the adapter stops too.
  useEffect(() => {
    const stopOnPageHide = () => {
      const active = sessionRef.current;
      if (!active) return;
      sessionRef.current = null;
      try {
        void fetch('/api/editor-preview/stop', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ code: active.code }),
          credentials: 'same-origin',
          keepalive: true,
        }).catch(() => undefined);
      } catch {
        // The session still expires on its own.
      }
    };
    window.addEventListener('pagehide', stopOnPageHide);
    return () => {
      window.removeEventListener('pagehide', stopOnPageHide);
      const active = sessionRef.current;
      sessionRef.current = null;
      if (active) void api.editorPreviewStop(active.code).catch(() => undefined);
      if (frameUrlRef.current) {
        URL.revokeObjectURL(frameUrlRef.current);
        frameUrlRef.current = null;
      }
      if (copiedTimerRef.current !== null) window.clearTimeout(copiedTimerRef.current);
    };
  }, []);

  const activeCode = session?.code ?? null;

  useEffect(() => {
    if (!activeCode) return;
    let cancelled = false;
    let timer: number | null = null;
    let lastKey = '';

    // True after the dialog closed or a newer session replaced this one, for
    // example when the Stop button already ended it.
    const stale = () => cancelled || sessionRef.current?.code !== activeCode;

    const finish = (status: number) => {
      if (stale()) return;
      keepSession(null);
      releaseFrame();
      setNow(Date.now());
      setNotice(
        status === 410
          ? 'This preview expired. Start a new preview for a new pairing code.'
          : status === 401
            ? 'Your age check ended. Verify your age again, then start a new preview.'
            : 'This preview ended. Start a new preview for a new pairing code.',
      );
    };

    const schedule = () => {
      if (cancelled) return;
      timer = window.setTimeout(() => void tick(), pollMsRef.current);
    };

    const tick = async () => {
      try {
        const status = await api.editorPreviewStatus(activeCode);
        if (stale()) return;
        keepSession(status.session);
        setNow(Date.now());
        const frame = await fetchEditorPreviewFrame(activeCode);
        if (stale()) return;
        if (frame.kind === 'ended' || (frame.kind === 'error' && frame.status === 401)) {
          finish(frame.status);
          return;
        }
        if (frame.kind === 'frame') {
          const key = `${status.session.frames}:${frame.frames}:${frame.blob.size}`;
          if (key !== lastKey) {
            lastKey = key;
            const url = URL.createObjectURL(frame.blob);
            if (frameUrlRef.current) URL.revokeObjectURL(frameUrlRef.current);
            frameUrlRef.current = url;
            setFrameUrl(url);
          }
        }
      } catch (cause) {
        if (stale()) return;
        if (cause instanceof ApiError && (cause.status === 401 || cause.status === 404 || cause.status === 410)) {
          finish(cause.status);
          return;
        }
        // Transient network problem: keep the last frame and try again.
      }
      schedule();
    };

    void tick();
    return () => {
      cancelled = true;
      if (timer !== null) window.clearTimeout(timer);
    };
  }, [activeCode, keepSession, releaseFrame]);

  const start = async () => {
    if (!editorId) return;
    setBusy('start');
    setError(null);
    setNotice(null);
    setCopied(false);
    releaseFrame();
    try {
      const result = await api.editorPreviewStart(editorId);
      keepSession(result.session);
      setNow(Date.now());
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not start the preview.');
    } finally {
      setBusy(null);
    }
  };

  const stop = async () => {
    const active = sessionRef.current;
    if (!active) return;
    setBusy('stop');
    setError(null);
    try {
      await api.editorPreviewStop(active.code);
    } catch (cause) {
      if (!(cause instanceof ApiError) || (cause.status !== 404 && cause.status !== 410)) {
        setError(cause instanceof Error ? cause.message : 'Could not stop the preview.');
        setBusy(null);
        return;
      }
    }
    keepSession(null);
    releaseFrame();
    setCopied(false);
    setNotice('Preview stopped. The pairing code is no longer active.');
    setBusy(null);
  };

  const copyCode = async () => {
    if (!session) return;
    try {
      await navigator.clipboard.writeText(session.code);
      setCopied(true);
      setError(null);
      if (copiedTimerRef.current !== null) window.clearTimeout(copiedTimerRef.current);
      copiedTimerRef.current = window.setTimeout(() => {
        setCopied(false);
        copiedTimerRef.current = null;
      }, 1800);
    } catch {
      setError('Could not copy the code. Select it and copy it by hand.');
    }
  };

  const currentEditor = useMemo(() => editors?.find((editor) => editor.id === editorId) ?? null, [editors, editorId]);
  const sessionEditor = useMemo(
    () => (session ? editors?.find((editor) => editor.id === session.editor) ?? currentEditor : null),
    [editors, session, currentEditor],
  );
  const connected = editorPreviewConnected(session, now);
  const frameNote = describeEditorPreviewFrame(session, now, sessionEditor?.label ?? 'the editor');
  const remaining = session ? editorPreviewRemainingMs(session.expiresAt, now) : 0;
  const statusKind = session ? (connected ? 'live' : session.frames === 0 ? 'waiting' : 'quiet') : 'idle';

  return (
    <div
      className="modal-backdrop editor-preview-backdrop"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <section
        ref={dialogRef}
        tabIndex={-1}
        className="modal panel editor-preview-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="editor-preview-title"
      >
        <header className="editor-preview-head">
          <div>
            <p className="eyebrow">Editor preview</p>
            <h2 id="editor-preview-title">Open a live viewport.</h2>
            <p className="editor-preview-lead">
              {currentEditor
                ? `Install the adapter in ${currentEditor.label}, then start the preview to get a pairing code.`
                : 'Pick an editor, install its adapter, then start the preview to get a pairing code.'}
            </p>
          </div>
          <button className="icon-btn" type="button" onClick={onClose} aria-label="Close editor preview">
            ×
          </button>
        </header>

        <div className="editor-preview-grid">
          <div className="editor-preview-setup">
            <label className="field editor-preview-field">
              <span>Editor</span>
              <select
                value={editorId}
                onChange={(event) => {
                  const next = event.target.value;
                  setEditorId(next);
                  setError(null);
                  setNotice(null);
                  try {
                    window.localStorage.setItem(EDITOR_PREVIEW_STORAGE_KEY, next);
                  } catch {
                    // The choice just is not remembered.
                  }
                }}
                disabled={!editors || editors.length === 0 || session !== null}
                aria-label="Editor"
              >
                {(!editors || editors.length === 0) && (
                  <option value="">{editorsError ? 'Editors unavailable' : 'Loading editors…'}</option>
                )}
                {editors?.map((editor) => (
                  <option key={editor.id} value={editor.id}>
                    {editor.label}
                  </option>
                ))}
              </select>
            </label>

            <div className="editor-preview-actions">
              {currentEditor ? (
                <a
                  className="btn ghost editor-preview-download"
                  href={api.editorPreviewAdapterUrl(currentEditor.id)}
                  download={currentEditor.fileName}
                  data-editor-preview-download={currentEditor.id}
                >
                  <DownloadIcon size={15} />
                  Download adapter
                </a>
              ) : (
                <button className="btn ghost" type="button" disabled>
                  <DownloadIcon size={15} />
                  Download adapter
                </button>
              )}
              {session ? (
                <button className="btn primary" type="button" onClick={() => void stop()} disabled={busy !== null}>
                  <StopIcon size={12} />
                  {busy === 'stop' ? 'Stopping…' : 'Stop preview'}
                </button>
              ) : (
                <button
                  className="btn primary"
                  type="button"
                  onClick={() => void start()}
                  disabled={!editorId || busy !== null}
                >
                  <PlayIcon size={14} />
                  {busy === 'start' ? 'Starting…' : 'Start preview'}
                </button>
              )}
            </div>

            {session && (
              <div className="editor-preview-session" aria-live="polite">
                <div className="editor-preview-code-row">
                  <span className="editor-preview-code-label">Pairing code</span>
                  <code className="editor-preview-code" data-editor-preview-code={session.code}>
                    {session.code}
                  </code>
                  <button className="btn ghost small" type="button" onClick={() => void copyCode()}>
                    {copied && <CheckIcon size={13} />}
                    {copied ? 'Copied' : 'Copy code'}
                  </button>
                </div>
                <p className="editor-preview-meta">
                  Enter this code in {sessionEditor?.label ?? 'the adapter'}. Code ends in{' '}
                  <strong className={remaining <= EDITOR_PREVIEW_EXPIRY_WARNING_MS ? 'editor-preview-expiring' : undefined}>
                    {formatEditorPreviewRemaining(remaining)}
                  </strong>
                  .
                </p>
              </div>
            )}

            {endedNotice(notice, session)}

            {currentEditor && (
              <div className="editor-preview-steps">
                <p className="eyebrow">How to connect</p>
                <ol>
                  {currentEditor.steps.map((step) => (
                    <li key={step}>{step}</li>
                  ))}
                </ol>
                <p className="editor-preview-note">
                  Adapter file: <code>{currentEditor.fileName}</code>. Frames go from your editor to this studio on
                  this computer, stay in memory only, and are deleted when you stop or after 20 minutes.
                </p>
              </div>
            )}

            {editorsError && (
              <p className="form-error" role="alert">
                {editorsError}
              </p>
            )}
            {error && (
              <p className="form-error" role="alert">
                {error}
              </p>
            )}
          </div>

          <div className="editor-preview-stage-wrap">
            <div className="editor-preview-stage" data-state={statusKind}>
              {session && frameUrl ? (
                <img
                  className="editor-preview-frame"
                  src={frameUrl}
                  alt={`Live frame from ${sessionEditor?.label ?? 'the editor'}`}
                  data-editor-preview-frame={session.frames}
                />
              ) : (
                <div className="editor-preview-empty">
                  <MonitorIcon size={30} />
                  {session ? (
                    <>
                      <p>Waiting for the first frame from the adapter…</p>
                      <p>Keep the adapter running in {sessionEditor?.label ?? 'your editor'}.</p>
                    </>
                  ) : (
                    <>
                      <p>Your editor viewport shows here.</p>
                      <p>Pick an editor and start the preview.</p>
                    </>
                  )}
                </div>
              )}
            </div>
            <div className="editor-preview-status" aria-live="polite" data-editor-preview-status={statusKind}>
              {session ? (
                <>
                  <span className={`editor-preview-pill ${connected ? 'live' : 'waiting'}`}>
                    <span className="editor-preview-dot" aria-hidden="true" />
                    {connected ? 'Live' : session.frames === 0 ? 'Waiting for adapter' : 'Adapter quiet'}
                  </span>
                  <span className="editor-preview-status-text">{frameNote}</span>
                </>
              ) : (
                <span className="editor-preview-status-text">Not connected.</span>
              )}
            </div>
          </div>
        </div>
      </section>
    </div>
  );
}

function endedNotice(notice: string | null, session: EditorPreviewSession | null) {
  if (!notice || session) return null;
  return (
    <p className="editor-preview-ended" role="status">
      {notice}
    </p>
  );
}
