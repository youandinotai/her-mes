export function focusWrapTarget<T>(items: readonly T[], active: T | null, shiftKey: boolean): T | null {
  if (!items.length) return null;
  const index = active === null ? -1 : items.indexOf(active);
  if (shiftKey && index <= 0) return items[items.length - 1];
  if (!shiftKey && (index < 0 || index === items.length - 1)) return items[0];
  return null;
}

const DIALOG_CONTROLS = 'button:not([disabled]), input:not([disabled]), textarea:not([disabled]), select:not([disabled]), a[href], [tabindex]:not([tabindex="-1"])';

// Keeps Tab and Shift+Tab inside a modal dialog. Shared by WorldCreator and BackdropPicker.
export function trapDialogTab(event: KeyboardEvent, dialog: HTMLElement | null): void {
  if (event.key !== 'Tab' || !dialog) return;
  const controls = Array.from(dialog.querySelectorAll<HTMLElement>(DIALOG_CONTROLS));
  if (!controls.length) {
    event.preventDefault();
    dialog.focus();
    return;
  }
  const active = (dialog.ownerDocument?.activeElement ?? null) as HTMLElement | null;
  const target = focusWrapTarget(controls, active, event.shiftKey);
  if (target) {
    event.preventDefault();
    target.focus();
  }
}
