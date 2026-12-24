import type { EditorPreviewEditor, EditorPreviewSession } from './types';

export const EDITOR_PREVIEW_STALE_MS = 4000;
export const EDITOR_PREVIEW_STORAGE_KEY = 'hermes.editorPreview.editor';
export const EDITOR_PREVIEW_DEFAULT_POLL_MS = 600;
export const EDITOR_PREVIEW_EXPIRY_WARNING_MS = 60_000;

/** Keeps the remembered editor when the server still lists it; otherwise uses the first one. */
export function pickEditorPreviewEditor(
  preferred: string | null | undefined,
  editors: ReadonlyArray<Pick<EditorPreviewEditor, 'id'>>,
): string {
  if (preferred && editors.some((editor) => editor.id === preferred)) return preferred;
  return editors[0]?.id ?? '';
}

/** True when the adapter sent a frame within the stale window. */
export function editorPreviewConnected(
  session: EditorPreviewSession | null,
  now: number,
  staleMs = EDITOR_PREVIEW_STALE_MS,
): boolean {
  if (!session || !session.lastSeenAt) return false;
  const seen = Date.parse(session.lastSeenAt);
  if (!Number.isFinite(seen)) return false;
  return now - seen <= staleMs;
}

export function editorPreviewStaleSeconds(session: EditorPreviewSession | null, now: number): number {
  if (!session?.lastSeenAt) return 0;
  const seen = Date.parse(session.lastSeenAt);
  if (!Number.isFinite(seen)) return 0;
  return Math.max(0, Math.round((now - seen) / 1000));
}

/** One line that tells the user what the live viewport is doing. */
export function describeEditorPreviewFrame(
  session: EditorPreviewSession | null,
  now: number,
  editorLabel = 'the editor',
  staleMs = EDITOR_PREVIEW_STALE_MS,
): string {
  if (!session) return '';
  if (session.frames === 0 || !session.lastSeenAt || !Number.isFinite(Date.parse(session.lastSeenAt))) {
    return 'Waiting for the first frame from the adapter.';
  }
  if (editorPreviewConnected(session, now, staleMs)) {
    return `Live: frame ${session.frames} at ${session.width}×${session.height}.`;
  }
  return `No new frame for ${editorPreviewStaleSeconds(session, now)} s. Check that ${editorLabel} is still running the preview.`;
}

export function editorPreviewRemainingMs(expiresAt: string, now: number): number {
  const end = Date.parse(expiresAt);
  if (!Number.isFinite(end)) return 0;
  return Math.max(0, end - now);
}

/** mm:ss for the pairing code countdown. */
export function formatEditorPreviewRemaining(ms: number): string {
  const total = Math.max(0, Math.ceil(ms / 1000));
  const minutes = Math.floor(total / 60);
  const seconds = total % 60;
  return `${minutes}:${String(seconds).padStart(2, '0')}`;
}
