// @ts-nocheck
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import test from 'node:test';

const sourceRoot = resolve('app/src');
const read = (rel) => readFileSync(join(sourceRoot, rel), 'utf8');

test('the rendered application advertises the orchestrator and admin status surface', () => {
  const chat = read('components/AgentChat.tsx');
  assert.match(chat, /agent-live-status/);
  assert.match(chat, /Orchestrator/);
  assert.match(chat, /scene-status-card/);
  assert.match(chat, /AI-generated fiction/);
  assert.match(chat, /Private conversation · 21\+ verified/);
  assert.doesNotMatch(chat, /Studio agent/);

  const styles = read('her.css');
  assert.match(styles, /\.scene-status-card/);
  assert.match(styles, /\.scene-status-grid/);
});

test('Her ships installed SFW and gated adult model presets', () => {
  const wardrobe = read('herWardrobe.ts');
  assert.match(wardrobe, /id: 'home'[\s\S]*?image: 'look-home\.jpg'[\s\S]*?lane: 'sfw'/);
  assert.match(wardrobe, /id: 'beach'[\s\S]*?image: 'nsfw-beach\.jpg'[\s\S]*?lane: 'nsfw'/);
  assert.match(wardrobe, /portrait: 'home'/);

  const cardArt = read('cardArt.ts');
  assert.match(cardArt, /ADULT_LOOK_IDS = \['beach'/);
  assert.match(cardArt, /LOOK_ART_IDS = \['home'/);

  const panel = read('components/HerPanel.tsx');
  assert.match(panel, /LaneToggle/);
  assert.match(panel, /Wardrobe/);
});
