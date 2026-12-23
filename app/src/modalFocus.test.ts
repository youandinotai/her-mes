// @ts-nocheck -- Node runs this pure helper test directly; the browser tsconfig has no Node types.
import assert from 'node:assert/strict';
import test from 'node:test';

import { focusWrapTarget, trapDialogTab } from './modalFocus.ts';

test('Tab wraps the last modal control to the first', () => {
  const controls = [{ id: 'first' }, { id: 'middle' }, { id: 'last' }];
  assert.equal(focusWrapTarget(controls, controls[2], false), controls[0]);
  assert.equal(focusWrapTarget(controls, controls[1], false), null);
});

test('Shift+Tab wraps the first or an outside focus target to the last', () => {
  const controls = [{ id: 'first' }, { id: 'last' }];
  assert.equal(focusWrapTarget(controls, controls[0], true), controls[1]);
  assert.equal(focusWrapTarget(controls, { id: 'trigger' }, true), controls[1]);
  assert.equal(focusWrapTarget(controls, { id: 'trigger' }, false), controls[0]);
});

test('trapDialogTab wraps Tab and Shift+Tab at the dialog edges and ignores other keys', () => {
  const first = { id: 'first', focus() { focused = first; } };
  const last = { id: 'last', focus() { focused = last; } };
  let focused = null;
  const dialog = {
    ownerDocument: { activeElement: last },
    querySelectorAll: () => [first, last],
    focus() { focused = 'dialog'; },
  };
  const event = (key, shiftKey) => {
    const state = { key, shiftKey, prevented: false, preventDefault() { state.prevented = true; } };
    return state;
  };

  const forward = event('Tab', false);
  trapDialogTab(forward, dialog);
  assert.equal(forward.prevented, true);
  assert.equal(focused, first);

  dialog.ownerDocument.activeElement = first;
  const backward = event('Tab', true);
  trapDialogTab(backward, dialog);
  assert.equal(backward.prevented, true);
  assert.equal(focused, last);

  dialog.ownerDocument.activeElement = first;
  const middle = event('Tab', false);
  trapDialogTab(middle, dialog);
  assert.equal(middle.prevented, false);

  const escape = event('Escape', false);
  trapDialogTab(escape, dialog);
  assert.equal(escape.prevented, false);
  trapDialogTab(forward, null);
});
