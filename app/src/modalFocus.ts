export function focusWrapTarget<T>(items: readonly T[], active: T | null, shiftKey: boolean): T | null {
  if (!items.length) return null;
  const index = active === null ? -1 : items.indexOf(active);
  if (shiftKey && index <= 0) return items[items.length - 1];
  if (!shiftKey && (index < 0 || index === items.length - 1)) return items[0];
  return null;
}
