// @ts-nocheck
import assert from 'node:assert/strict';
import test from 'node:test';
import {
  CONTEXT_MAX,
  contextStorageKey,
  normalizeContext,
  planContextSend,
  previewContext,
  readContextSlot,
  readContextSlots,
  saveContextSlots,
  writeContextSlot,
} from './contextWidget.ts';

function memoryStorage() {
  const map = new Map();
  return {
    map,
    getItem: (key) => (map.has(key) ? map.get(key) : null),
    setItem: (key, value) => {
      map.set(key, String(value));
    },
    removeItem: (key) => {
      map.delete(key);
    },
  };
}

test('normalizeContext trims, drops null bytes and keeps inner text', () => {
  assert.equal(normalizeContext('  hello \u0000world  '), 'hello world');
  assert.equal(normalizeContext('   \n\t '), '');
});

test('context slots are stored per lane and survive a reload', () => {
  const storage = memoryStorage();
  saveContextSlots(storage, 'nsfw', { active: 'adult notes', old: 'older adult notes' });
  saveContextSlots(storage, 'sfw', { active: 'safe notes', old: '' });
  assert.equal(contextStorageKey('nsfw', 'active'), 'hm_context_nsfw_active');
  assert.deepEqual(readContextSlots(storage, 'nsfw'), { active: 'adult notes', old: 'older adult notes' });
  assert.deepEqual(readContextSlots(storage, 'sfw'), { active: 'safe notes', old: '' });

  writeContextSlot(storage, 'sfw', 'active', '   ');
  assert.equal(readContextSlot(storage, 'sfw', 'active'), '');
  assert.equal(storage.map.has('hm_context_sfw_active'), false, 'empty slots are removed');
});

test('a blocked or missing storage never throws and reads as empty', () => {
  const broken = {
    getItem() {
      throw new Error('blocked');
    },
    setItem() {
      throw new Error('quota');
    },
    removeItem() {
      throw new Error('blocked');
    },
  };
  assert.deepEqual(readContextSlots(null, 'sfw'), { active: '', old: '' });
  assert.deepEqual(readContextSlots(broken, 'sfw'), { active: '', old: '' });
  assert.doesNotThrow(() => writeContextSlot(broken, 'sfw', 'active', 'text'));
  assert.deepEqual(readContextSlots(memoryStorage(), 'sfw'), { active: '', old: '' });
});

test('send new makes the pasted text active and keeps the previous context as old', () => {
  const first = planContextSend({ active: '', old: '' }, 'new', '  First context.  ');
  assert.equal(first.ok, true);
  assert.equal(first.sent, 'First context.');
  assert.deepEqual(first.slots, { active: 'First context.', old: '' });

  const second = planContextSend(first.slots, 'new', 'Second context.');
  assert.equal(second.ok, true);
  assert.deepEqual(second.slots, { active: 'Second context.', old: 'First context.' });
  assert.match(second.message, /send new/);

  const same = planContextSend(second.slots, 'new', 'Second context.');
  assert.deepEqual(same.slots, { active: 'Second context.', old: 'First context.' }, 'same text keeps old');
});

test('send old swaps the old context back to active so a precious paste is never lost', () => {
  const slots = { active: 'Second context.', old: 'First context.' };
  const old = planContextSend(slots, 'old', 'Draft that covered it.');
  assert.equal(old.ok, true);
  assert.equal(old.sent, 'First context.');
  assert.deepEqual(old.slots, { active: 'First context.', old: 'Second context.' });
  assert.match(old.message, /send old/);

  const none = planContextSend({ active: 'Only context.', old: '' }, 'old', 'draft');
  assert.equal(none.ok, false);
  assert.match(none.error, /No old context/i);
});

test('context choice refuses empty drafts and text over the server limit', () => {
  const empty = planContextSend({ active: 'old', old: 'older' }, 'new', '   ');
  assert.equal(empty.ok, false);
  assert.match(empty.error, /Paste context first/);

  const atLimit = 'a'.repeat(CONTEXT_MAX);
  assert.equal(planContextSend({ active: '', old: '' }, 'new', atLimit).ok, true);
  const over = planContextSend({ active: '', old: '' }, 'new', 'a'.repeat(CONTEXT_MAX + 1));
  assert.equal(over.ok, false);
  assert.match(over.error, /too long/i);

  const oldTooLong = planContextSend({ active: 'a', old: 'b'.repeat(CONTEXT_MAX + 1) }, 'old', 'draft');
  assert.equal(oldTooLong.ok, false);
  assert.match(oldTooLong.error, /Old context is too long/i);
});

test('previewContext collapses whitespace and cuts long text with an ellipsis', () => {
  assert.equal(previewContext('  short   text \n here '), 'short text here');
  const cut = previewContext('word '.repeat(60), 30);
  assert.equal(cut.length, 30);
  assert.ok(cut.endsWith('…'));
  assert.equal(previewContext('x'.repeat(200), 20).length, 20);
});
