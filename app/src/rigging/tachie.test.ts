// @ts-nocheck -- Node runs this pure helper test directly; the browser tsconfig has no Node types.
import assert from 'node:assert/strict';
import test from 'node:test';
import JSZip from 'jszip';
import { inspectTachieArchive, isTachieEmotion, TACHIE_EMOTIONS, tachieEmotionFromFileName } from './tachie.ts';

const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

async function archive(files: Record<string, string | Uint8Array>, name = 'character.tachie.zip'): Promise<File> {
  const zip = new JSZip();
  for (const [path, content] of Object.entries(files)) zip.file(path, content);
  const bytes = await zip.generateAsync({ type: 'uint8array' });
  return new File([bytes], name);
}

const sizes: Record<string, { width: number; height: number }> = {
  'neutral.png': { width: 240, height: 360 },
  'happy.webp': { width: 240, height: 360 },
  'sad.jpg': { width: 240, height: 360 },
};
const measure = async (_bytes: Uint8Array, fileName: string) => sizes[fileName.toLowerCase()] ?? { width: 240, height: 360 };

test('Tachie emotion helpers match AIRI vocabulary', () => {
  assert.deepEqual([...TACHIE_EMOTIONS].sort(), ['angry', 'awkward', 'curious', 'happy', 'neutral', 'question', 'sad', 'surprised', 'think']);
  assert.equal(isTachieEmotion('neutral'), true);
  assert.equal(isTachieEmotion('sleepy'), false);
  assert.equal(tachieEmotionFromFileName('folder/Happy.WEBP'), 'happy');
  assert.equal(tachieEmotionFromFileName('folder/preview.png'), undefined);
});

test('Tachie archive accepts root or one wrapping folder and reports size and warnings', async () => {
  const summary = await inspectTachieArchive(
    await archive({
      'character/neutral.png': PNG,
      'character/happy.webp': PNG,
      'character/sad.jpg': PNG,
      'character/preview.png': PNG,
    }),
    { measureImage: measure },
  );
  assert.deepEqual(summary.emotions, ['happy', 'sad', 'neutral']);
  assert.equal(summary.width, 240);
  assert.equal(summary.height, 360);
  assert.deepEqual(summary.ignored, ['character/preview.png']);
  assert.ok(summary.warnings.some((warning) => /Ignored 1 file/.test(warning)));
  assert.deepEqual(summary.warnings.filter((warning) => /tachie\.zip/.test(warning)), []);

  const root = await inspectTachieArchive(await archive({ 'neutral.png': PNG, 'happy.png': PNG }), { measureImage: measure });
  assert.deepEqual(root.emotions, ['happy', 'neutral']);
});

test('Tachie archive accepts any .zip name with a warning and validates sizes', async () => {
  const summary = await inspectTachieArchive(await archive({ 'neutral.png': PNG }, 'faces.zip'), { measureImage: measure });
  assert.deepEqual(summary.emotions, ['neutral']);
  assert.ok(summary.warnings.some((warning) => /\.tachie\.zip/.test(warning)));
});

test('Tachie archive rejects missing neutral, duplicates, mixed folders and mixed dimensions', async () => {
  await assert.rejects(
    inspectTachieArchive(await archive({ 'happy.png': PNG }), { measureImage: measure }),
    /needs a neutral image/i,
  );
  await assert.rejects(
    inspectTachieArchive(await archive({ 'neutral.png': PNG, 'neutral.webp': PNG }), { measureImage: measure }),
    /more than one image/i,
  );
  await assert.rejects(
    inspectTachieArchive(await archive({ 'a/neutral.png': PNG, 'b/happy.png': PNG }), { measureImage: measure }),
    /one folder/i,
  );
  await assert.rejects(
    inspectTachieArchive(await archive({ 'neutral.png': PNG, 'happy.png': PNG }), {
      measureImage: async (_bytes: Uint8Array, fileName: string) => (fileName === 'happy.png' ? { width: 100, height: 100 } : { width: 240, height: 360 }),
    }),
    /same pixel size/i,
  );
  await assert.rejects(
    inspectTachieArchive(await archive({ 'neutral.png': PNG, 'happy.png': PNG }), {
      measureImage: async (_bytes: Uint8Array, fileName: string) => (fileName === 'happy.png' ? null : { width: 240, height: 360 }),
    }),
    /Could not read/i,
  );
  await assert.rejects(inspectTachieArchive(await archive({ 'readme.txt': 'hi' }), { measureImage: measure }), /no emotion images/i);
  await assert.rejects(inspectTachieArchive(new File(['x'], 'tachie.txt')), /\.tachie\.zip/i);
});
