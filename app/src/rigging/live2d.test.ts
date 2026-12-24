// @ts-nocheck -- Node runs this pure helper test directly; the browser tsconfig has no Node types.
import assert from 'node:assert/strict';
import test from 'node:test';
import JSZip from 'jszip';
import { inspectLive2DArchive, normalizeLive2DSettings, readMocVersion, selectLive2DSettings } from './live2d.ts';
import { readZip } from './zip.ts';

const MOC = new Uint8Array([0x4d, 0x4f, 0x43, 0x33, 4, 0, 0, 0]); // "MOC3", version 4
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

function model3(overrides: Record<string, unknown> = {}) {
  return {
    Version: '3.0',
    FileReferences: {
      Moc: 'Hiyori.moc3',
      Textures: ['Hiyori.1024/texture_00.png'],
      Motions: {
        Idle: [{ File: 'motions/idle.motion3.json' }],
        Tap: [{ File: 'motions/tap.motion3.json' }],
      },
      Expressions: [{ Name: 'smile', File: 'expressions/smile.exp3.json' }],
      ...overrides,
    },
  };
}

async function archive(files: Record<string, string | Uint8Array>, name = 'hiyori.zip'): Promise<File> {
  const zip = new JSZip();
  for (const [path, content] of Object.entries(files)) zip.file(path, content);
  const bytes = await zip.generateAsync({ type: 'uint8array' });
  return new File([bytes], name);
}

function validFiles(): Record<string, string | Uint8Array> {
  return {
    'Hiyori/Hiyori.model3.json': JSON.stringify(model3()),
    'Hiyori/Hiyori.moc3': MOC,
    'Hiyori/Hiyori.1024/texture_00.png': PNG,
    'Hiyori/motions/idle.motion3.json': '{}',
    'Hiyori/motions/tap.motion3.json': '{}',
    'Hiyori/expressions/smile.exp3.json': '{}',
  };
}

test('Live2D archive summary reports moc, textures, motions and expressions', async () => {
  const summary = await inspectLive2DArchive(await archive(validFiles()));
  assert.equal(summary.modelPath, 'Hiyori/Hiyori.model3.json');
  assert.equal(summary.mocPath, 'Hiyori/Hiyori.moc3');
  assert.equal(summary.mocVersion, 4);
  assert.equal(summary.textures, 1);
  assert.deepEqual(summary.motionGroups, ['Idle', 'Tap']);
  assert.equal(summary.motionCount, 2);
  assert.deepEqual(summary.expressions, ['smile']);
  assert.deepEqual(summary.warnings, []);
});

test('Live2D settings selection skips helper files and prefers a settings file whose moc exists', async () => {
  const zip = await readZip(await (await archive({
    'a/items_pinned_to_model.json': '{}',
    'extra/other.model3.json': JSON.stringify(model3({ Moc: 'other.moc3', Textures: ['other.png'] })),
    'x.model3.json': JSON.stringify(model3({ Moc: 'x.moc3', Textures: ['x.png'] })),
    'x.moc3': MOC,
    'x.png': PNG,
  })).arrayBuffer());
  const paths = Object.keys(zip.files).filter((path) => !zip.files[path]!.dir);
  const picked = await selectLive2DSettings(zip, paths);
  assert.equal(picked.modelPath, 'x.model3.json');
  assert.equal(readMocVersion(MOC), 4);
  assert.equal(readMocVersion(new Uint8Array([1, 2, 3, 4, 5])), null);
  assert.equal(readMocVersion(new Uint8Array([0x4d])), null);
});

test('Live2D settings normalization fixes paths and drops missing references', () => {
  const paths = [
    'Hero/Hero.model3.json',
    'Hero/Hero.moc3',
    'Hero/tex/Body.png',
    'Hero/motions/idle.motion3.json',
    'Hero/expressions/smile.exp3.json',
  ];
  const raw = {
    Version: '3.0',
    FileReferences: {
      Moc: 'hero.MOC3',
      Textures: ['tex/body.png', 'tex/missing.png'],
      Physics: null,
      Pose: 'Hero.pose3.json',
      Motions: {
        Idle: [{ File: 'motions/Idle.motion3.json', Sound: 'sounds/missing.wav' }, { File: 'motions/missing.motion3.json' }],
      },
      Expressions: [{ File: 'expressions/smile.exp3.json' }, { Name: 'ghost', File: 'expressions/ghost.exp3.json' }],
    },
  };
  const normalized = normalizeLive2DSettings('Hero/Hero.model3.json', raw, paths);
  assert.equal(normalized.FileReferences.Moc, 'Hero.moc3');
  assert.deepEqual(normalized.FileReferences.Textures, ['tex/Body.png']);
  assert.equal('Physics' in normalized.FileReferences, false);
  assert.equal('Pose' in normalized.FileReferences, false);
  assert.equal(normalized.FileReferences.Motions.Idle.length, 1);
  assert.equal(normalized.FileReferences.Motions.Idle[0].File, 'motions/idle.motion3.json');
  assert.equal('Sound' in normalized.FileReferences.Motions.Idle[0], false);
  assert.deepEqual(normalized.FileReferences.Expressions, [{ Name: 'smile', File: 'expressions/smile.exp3.json' }]);
});

test('Live2D archive rejects missing settings, Cubism 2, bad moc and missing textures', async () => {
  await assert.rejects(inspectLive2DArchive(await archive({ 'readme.txt': 'hi' })), /\.model3\.json/i);
  await assert.rejects(inspectLive2DArchive(await archive({ 'x.model.json': '{}' })), /Cubism 2/i);
  await assert.rejects(
    inspectLive2DArchive(await archive({ ...validFiles(), 'Hiyori/Hiyori.moc3': new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8]) })),
    /valid MOC3/i,
  );
  const missingTexture = validFiles();
  delete missingTexture['Hiyori/Hiyori.1024/texture_00.png'];
  await assert.rejects(inspectLive2DArchive(await archive(missingTexture)), /Missing texture/i);
  await assert.rejects(
    inspectLive2DArchive(await archive({ 'x.model3.json': '{not json', 'x.moc3': MOC })),
    /not valid JSON/i,
  );
});

test('Live2D archive warns about missing motions and extra model3 files', async () => {
  const files = validFiles();
  delete files['Hiyori/motions/tap.motion3.json'];
  files['extra/other.model3.json'] = JSON.stringify(model3());
  const summary = await inspectLive2DArchive(await archive(files));
  assert.equal(summary.motionCount, 2);
  assert.ok(summary.warnings.some((warning) => /motion file/.test(warning)));
  assert.ok(summary.warnings.some((warning) => /2 \.model3\.json files/.test(warning)));
});

test('Live2D archive enforces type and size limits', async () => {
  await assert.rejects(inspectLive2DArchive(new File(['x'], 'model.vrm')), /\.zip/i);
  const big = new File([new Uint8Array(10)], 'big.zip');
  Object.defineProperty(big, 'size', { value: 101 * 1024 * 1024 });
  await assert.rejects(inspectLive2DArchive(big), /100 MB/i);
});
