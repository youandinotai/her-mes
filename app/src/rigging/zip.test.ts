// @ts-nocheck -- Node runs this pure helper test directly; the browser tsconfig has no Node types.
import assert from 'node:assert/strict';
import test from 'node:test';
import JSZip from 'jszip';
import {
  archiveBasename,
  archiveStripExt,
  decodeZipFileName,
  findZipPath,
  formatBytes,
  readZip,
  resolveArchivePath,
  zipText,
  zipFiles,
} from './zip.ts';

test('archive paths resolve relative references inside the archive', () => {
  assert.equal(resolveArchivePath('hero/hero.model3.json', 'hero.moc3'), 'hero/hero.moc3');
  assert.equal(resolveArchivePath('hero/hero.model3.json', 'textures/body.png'), 'hero/textures/body.png');
  assert.equal(resolveArchivePath('hero/models/hero.model3.json', '../textures/body.png'), 'hero/textures/body.png');
  assert.equal(resolveArchivePath('model3.json', 'tex/my%20body.png'), 'tex/my body.png');
  assert.equal(resolveArchivePath('hero.json', '\\\\sub\\\\file.png'), 'sub/file.png');
  assert.equal(archiveBasename('a/b/c.png'), 'c.png');
  assert.equal(archiveStripExt('hero.skel'), 'hero');
  assert.equal(archiveStripExt('.hidden'), '.hidden');
});

test('zip lookup is exact, then case-insensitive, then URI-decoded', () => {
  const paths = ['Hero/Model.model3.json', 'hero/tex/My Body.png'];
  assert.equal(findZipPath(paths, 'Hero/Model.model3.json'), 'Hero/Model.model3.json');
  assert.equal(findZipPath(paths, 'hero/model.model3.json'), 'Hero/Model.model3.json');
  assert.equal(findZipPath(paths, 'hero/tex/My%20Body.png'), 'hero/tex/My Body.png');
  assert.equal(findZipPath(paths, 'missing.png'), undefined);
});

test('zip name decoding prefers UTF-8 and falls back to GBK', () => {
  const utf8 = new TextEncoder().encode('motions/哭哭.motion3.json');
  assert.equal(decodeZipFileName(utf8), 'motions/哭哭.motion3.json');
  assert.equal(decodeZipFileName(Array.from('as-is')), 'as-is');
  // 0xBF 0xDE is not valid UTF-8; it is "哭" in GBK.
  assert.equal(decodeZipFileName(new Uint8Array([0xbf, 0xde])), '哭');
});

test('archive reading lists real files and skips macOS metadata', async () => {
  const zip = new JSZip();
  zip.file('folder/', '');
  zip.file('folder/readme.txt', 'hello');
  zip.file('__MACOSX/folder/._readme.txt', 'junk');
  zip.file('folder/._readme.txt', 'junk');
  zip.file('folder/.DS_Store', 'junk');
  const bytes = await zip.generateAsync({ type: 'uint8array' });
  const loaded = await readZip(bytes);
  assert.deepEqual(zipFiles(loaded), ['folder/readme.txt']);
  assert.equal(await zipText(loaded, 'folder/readme.txt'), 'hello');
  assert.equal(formatBytes(512), '512 B');
  assert.equal(formatBytes(2048), '2.0 KB');
  assert.equal(formatBytes(3 * 1024 * 1024), '3.0 MB');
});
