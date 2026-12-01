// Who a key press belongs to: a text field, a control the keyboard focused,
// or the game/world underneath. Shared by the town and the arcade games.

/** Focus is in somewhere you type — every key belongs to it. */
export function isTextEntry(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  return target.isContentEditable || target.closest('input, textarea, select') !== null;
}

/**
 * A panel that handles its own keys (`data-town-keys="own"`, e.g. a list you
 * scroll with the arrows): while focus is inside it, nothing walks you around.
 */
export function panelOwnsKeys(target: EventTarget | null): boolean {
  return target instanceof HTMLElement && target.closest('[data-town-keys="own"]') !== null;
}

/**
 * Space presses a control only when the keyboard put focus there. A button
 * you clicked with the mouse keeps focus too, but Space should still sprint.
 */
export function spaceBelongsToFocus(target: EventTarget | null): boolean {
  if (isTextEntry(target) || panelOwnsKeys(target)) return true;
  if (!(target instanceof HTMLElement)) return false;
  return target.closest('button, a, [role="button"]') !== null && target.matches(':focus-visible');
}
