// @ts-nocheck
import assert from 'node:assert/strict';
import test from 'node:test';
import {
  EDITOR_PREVIEW_STALE_MS,
  describeEditorPreviewFrame,
  editorPreviewConnected,
  editorPreviewRemainingMs,
  editorPreviewStaleSeconds,
  formatEditorPreviewRemaining,
  pickEditorPreviewEditor,
} from './editorPreview.ts';

function session(overrides = {}) {
  return {
    code: 'ABC-DEF',
    editor: 'blender',
    createdAt: '2026-12-23T12:00:00.000Z',
    expiresAt: '2026-12-23T12:20:00.000Z',
    frames: 0,
    lastSeenAt: null,
    width: 0,
    height: 0,
    ...overrides,
  };
}

test('pickEditorPreviewEditor keeps the remembered editor only when the server lists it', () => {
  const editors = [{ id: 'blender' }, { id: 'godot' }, { id: 'unity' }];
  assert.equal(pickEditorPreviewEditor('godot', editors), 'godot');
  assert.equal(pickEditorPreviewEditor('roblox', editors), 'blender');
  assert.equal(pickEditorPreviewEditor(null, editors), 'blender');
  assert.equal(pickEditorPreviewEditor('godot', []), '');
});

test('editorPreviewConnected is true only inside the stale window of the last adapter frame', () => {
  const now = Date.parse('2026-12-23T12:00:10.000Z');
  assert.equal(editorPreviewConnected(null, now), false);
  assert.equal(editorPreviewConnected(session(), now), false, 'no frame yet');
  assert.equal(editorPreviewConnected(session({ lastSeenAt: '2026-12-23T12:00:08.000Z' }), now), true);
  assert.equal(editorPreviewConnected(session({ lastSeenAt: '2026-12-23T12:00:06.000Z' }), now), true, 'exactly at the limit');
  assert.equal(editorPreviewConnected(session({ lastSeenAt: '2026-12-23T12:00:05.999Z' }), now), false, 'past the limit');
  assert.equal(editorPreviewConnected(session({ lastSeenAt: 'not a date' }), now), false);
  assert.equal(EDITOR_PREVIEW_STALE_MS, 4000);
  assert.equal(editorPreviewConnected(session({ lastSeenAt: '2026-12-23T12:00:08.000Z' }), now, 1000), false);
});

test('editorPreviewStaleSeconds reports whole seconds since the last frame', () => {
  const now = Date.parse('2026-12-23T12:00:10.000Z');
  assert.equal(editorPreviewStaleSeconds(null, now), 0);
  assert.equal(editorPreviewStaleSeconds(session(), now), 0);
  assert.equal(editorPreviewStaleSeconds(session({ lastSeenAt: '2026-12-23T12:00:04.600Z' }), now), 5);
  assert.equal(editorPreviewStaleSeconds(session({ lastSeenAt: '2026-12-23T12:00:12.000Z' }), now), 0, 'never negative');
});

test('describeEditorPreviewFrame says when it waits, when it is live, and when the adapter went quiet', () => {
  const now = Date.parse('2026-12-23T12:00:10.000Z');
  assert.equal(describeEditorPreviewFrame(null, now), '');
  assert.equal(describeEditorPreviewFrame(session(), now), 'Waiting for the first frame from the adapter.');
  assert.equal(
    describeEditorPreviewFrame(session({ frames: 1 }), now),
    'Waiting for the first frame from the adapter.',
    'frames without a timestamp still count as waiting',
  );
  assert.equal(
    describeEditorPreviewFrame(
      session({ frames: 7, width: 1280, height: 720, lastSeenAt: '2026-12-23T12:00:09.000Z' }),
      now,
      'Blender',
    ),
    'Live: frame 7 at 1280×720.',
  );
  assert.equal(
    describeEditorPreviewFrame(
      session({ frames: 7, width: 1280, height: 720, lastSeenAt: '2026-12-23T12:00:01.000Z' }),
      now,
      'Unity',
    ),
    'No new frame for 9 s. Check that Unity is still running the preview.',
  );
  assert.equal(
    describeEditorPreviewFrame(session({ frames: 7, lastSeenAt: '2026-12-23T12:00:01.000Z' }), now),
    'No new frame for 9 s. Check that the editor is still running the preview.',
  );
});

test('editorPreviewRemainingMs and formatEditorPreviewRemaining drive the pairing-code countdown', () => {
  const now = Date.parse('2026-12-23T12:00:00.000Z');
  assert.equal(editorPreviewRemainingMs('2026-12-23T12:20:00.000Z', now), 20 * 60 * 1000);
  assert.equal(editorPreviewRemainingMs('2026-12-23T11:59:00.000Z', now), 0);
  assert.equal(editorPreviewRemainingMs('garbage', now), 0);
  assert.equal(formatEditorPreviewRemaining(0), '0:00');
  assert.equal(formatEditorPreviewRemaining(-5000), '0:00');
  assert.equal(formatEditorPreviewRemaining(59_000), '0:59');
  assert.equal(formatEditorPreviewRemaining(60_000), '1:00');
  assert.equal(formatEditorPreviewRemaining(19 * 60_000 + 42_000), '19:42');
  assert.equal(formatEditorPreviewRemaining(1500), '0:02', 'rounds up so 1.5 s does not show as 0:01');
});
