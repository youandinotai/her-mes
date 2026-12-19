// @ts-nocheck
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import test from 'node:test';

const sourceRoot = resolve('app/src');
const archivedPetModules = new Set([
  'components/PetOverlay.tsx',
  'components/PetPanel.tsx',
  'components/PetSprite.tsx',
  'pets.ts',
]);

function resolveRelativeImport(fromFile, specifier) {
  if (!specifier.startsWith('.')) return null;
  const base = resolve(dirname(fromFile), specifier);
  const candidates = [base, `${base}.ts`, `${base}.tsx`, join(base, 'index.ts'), join(base, 'index.tsx')];
  return candidates.find((candidate) => existsSync(candidate)) ?? null;
}

function reachableSource(entry) {
  const visited = new Set();
  const pending = [entry];
  while (pending.length) {
    const file = pending.pop();
    if (visited.has(file)) continue;
    visited.add(file);
    const source = readFileSync(file, 'utf8');
    const imports = source.matchAll(/(?:import|export)\s+(?:[\s\S]*?\s+from\s+)?['"]([^'"]+)['"]/g);
    for (const match of imports) {
      const resolved = resolveRelativeImport(file, match[1]);
      if (resolved && !visited.has(resolved)) pending.push(resolved);
    }
  }
  return visited;
}

test('the rendered application has no pet module, state, storage, settings, or cartoon styling path', () => {
  const reachable = reachableSource(join(sourceRoot, 'main.tsx'));
  const relativeFiles = [...reachable].map((file) => file.slice(sourceRoot.length + 1).replaceAll('\\', '/'));
  for (const archived of archivedPetModules) {
    assert.equal(relativeFiles.includes(archived), false, `${archived} must remain archived and unreachable`);
  }

  const activeSource = [...reachable].map((file) => readFileSync(file, 'utf8')).join('\n');
  assert.doesNotMatch(activeSource, /hm_pet|petById|loadPetState|petMood|openPetSettings|onPet=|pet=\{/);
  assert.doesNotMatch(activeSource, /\bPet(?:Sprite|Overlay|Panel|Config|Mood)\b/);
  assert.doesNotMatch(readFileSync(join(sourceRoot, 'components/SettingsPanel.tsx'), 'utf8'), /['"]pet['"]/);
  assert.doesNotMatch(activeSource, /flirts while|3D blockout|Live 3D · blockout|live 3D blockouts|Blockout object added/i);

  const chat = readFileSync(join(sourceRoot, 'components/AgentChat.tsx'), 'utf8');
  assert.match(chat, /agent-live-status/);
  assert.match(chat, /Studio agent/);

  const styles = readFileSync(join(sourceRoot, 'her.css'), 'utf8');
  assert.doesNotMatch(styles, /\.pet-|@keyframes pet-|egg-wobble/);
  assert.match(styles, /\.studio-fine/);
  assert.match(readFileSync(join(sourceRoot, 'components/HerPanel.tsx'), 'utf8'), /className="studio-fine"/);
});
