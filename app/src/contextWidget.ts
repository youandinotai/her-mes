import type { Lane } from './types';

/** Must match OWNER_CONTEXT_MAX in app/server/agent.mjs. */
export const CONTEXT_MAX = 60000;

export type ContextSlot = 'active' | 'old' | 'draft';
export type ContextChoice = 'new' | 'old';

export interface ContextSlots {
  active: string;
  old: string;
}

/** The slice of localStorage the context widget needs; tests pass a plain map. */
export interface ContextStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

export function browserContextStorage(): ContextStorage | null {
  try {
    return typeof window !== 'undefined' ? window.localStorage : null;
  } catch {
    return null;
  }
}

/** Per-lane keys: adult context never rides along in the safe lane. */
export function contextStorageKey(lane: Lane, slot: ContextSlot): string {
  return `hm_context_${lane}_${slot}`;
}

export function normalizeContext(text: string): string {
  return text.replace(/\u0000/g, '').trim();
}

export function readContextSlot(storage: ContextStorage | null, lane: Lane, slot: ContextSlot): string {
  if (!storage) return '';
  try {
    return normalizeContext(storage.getItem(contextStorageKey(lane, slot)) || '');
  } catch {
    return '';
  }
}

export function writeContextSlot(storage: ContextStorage | null, lane: Lane, slot: ContextSlot, value: string): void {
  if (!storage) return;
  try {
    const text = normalizeContext(value);
    if (text) storage.setItem(contextStorageKey(lane, slot), text);
    else storage.removeItem(contextStorageKey(lane, slot));
  } catch {
    /* storage is full or blocked; the context still works for this session */
  }
}

export function readContextSlots(storage: ContextStorage | null, lane: Lane): ContextSlots {
  return {
    active: readContextSlot(storage, lane, 'active'),
    old: readContextSlot(storage, lane, 'old'),
  };
}

export function saveContextSlots(storage: ContextStorage | null, lane: Lane, slots: ContextSlots): void {
  writeContextSlot(storage, lane, 'active', slots.active);
  writeContextSlot(storage, lane, 'old', slots.old);
}

export type ContextSendPlan =
  | { ok: true; slots: ContextSlots; sent: string; message: string }
  | { ok: false; error: string };

export function contextNoteMessage(choice: ContextChoice, text: string): string {
  return `Context for the main agent (send ${choice}, ${text.length.toLocaleString('en-US')} characters). Use it from now on.`;
}

/**
 * "Send new" makes the pasted text the active context and keeps the one it
 * replaces as old. "Send old" swaps the old context back in, so a paste that
 * covered a precious context never loses it.
 */
export function planContextSend(slots: ContextSlots, choice: ContextChoice, draft: string): ContextSendPlan {
  const active = normalizeContext(slots.active);
  const old = normalizeContext(slots.old);
  if (choice === 'old') {
    if (!old) return { ok: false, error: 'No old context yet. Send a new context first.' };
    if (old.length > CONTEXT_MAX) {
      return {
        ok: false,
        error: `Old context is too long (${old.length.toLocaleString('en-US')} characters). Keep it under ${CONTEXT_MAX.toLocaleString('en-US')}.`,
      };
    }
    return { ok: true, slots: { active: old, old: active }, sent: old, message: contextNoteMessage('old', old) };
  }
  const text = normalizeContext(draft);
  if (!text) return { ok: false, error: 'Paste context first.' };
  if (text.length > CONTEXT_MAX) {
    return {
      ok: false,
      error: `Context is too long (${text.length.toLocaleString('en-US')} characters). Keep it under ${CONTEXT_MAX.toLocaleString('en-US')}.`,
    };
  }
  return {
    ok: true,
    slots: { active: text, old: active && active !== text ? active : old },
    sent: text,
    message: contextNoteMessage('new', text),
  };
}

export function previewContext(text: string, max = 72): string {
  const flat = normalizeContext(text).replace(/\s+/g, ' ');
  if (flat.length <= max) return flat;
  return `${flat.slice(0, Math.max(0, max - 1)).trimEnd()}…`;
}
