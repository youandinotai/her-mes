// @ts-nocheck -- Node runs this pure helper test directly; the browser tsconfig has no Node types.
import assert from 'node:assert/strict';
import test from 'node:test';

import { focusWrapTarget } from './modalFocus.ts';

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
