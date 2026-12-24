// @ts-nocheck -- Node runs this pure helper test directly; the browser tsconfig has no Node types.
import assert from 'node:assert/strict';
import test from 'node:test';
import JSZip from 'jszip';
import {
  detectSpineLayouts,
  detectSpineVersionFromBinary,
  detectSpineVersionFromJson,
  inspectSpineArchive,
  spineAtlasPages,
  spineVersionFromBinary,
  spineVersionFromJson,
} from './spine.ts';

const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const ATLAS = [
  'hero.png',
  'size: 256, 256',
  'format: RGBA8888',
  'filter: Linear, Linear',
  'repeat: none',
  'body',
  '  rotate: false',
  '  xy: 0, 0',
  '  size: 64, 64',
  '',
].join('\n');

function skel(version: string): Uint8Array {
  const text = new TextEncoder().encode(version);
  return new Uint8Array([0, 0, 0, 0, 0, 0, 0, 0, text.length + 1, ...text]);
}

function skeletonJson(version = '4.2.22', extra: Record<string, unknown> = {}) {
  return JSON.stringify({
    skeleton: { spine: version },
    bones: [{ name: 'root' }],
    animations: { idle: {}, walk: {} },
    skins: [{ name: 'default' }, { name: 'alt' }],
    ...extra,
  });
}

async function archive(files: Record<string, string | Uint8Array>, name = 'spine.zip'): Promise<File> {
  const zip = new JSZip();
  for (const [path, content] of Object.entries(files)) zip.file(path, content);
  const bytes = await zip.generateAsync({ type: 'uint8array' });
  return new File([bytes], name);
}

test('Spine version detection reads binary headers and JSON skeletons', () => {
  assert.equal(spineVersionFromBinary(skel('4.2.22')), '4.2.22');
  assert.equal(detectSpineVersionFromBinary(skel('4.0.64')), '4.0');
  assert.equal(detectSpineVersionFromBinary(skel('4.1.56')), '4.1');
  assert.equal(detectSpineVersionFromBinary(skel('3.8.99')), undefined);
  assert.equal(detectSpineVersionFromBinary(new Uint8Array([1, 2, 3])), undefined);
  assert.equal(detectSpineVersionFromJson(skeletonJson('4.1.24')), '4.1');
  assert.equal(spineVersionFromJson('{"skeleton":{"spine":"4.2.0"}}'), '4.2.0');
  assert.equal(detectSpineVersionFromJson('not json'), undefined);
});

test('atlas pages and same-name skeleton pairs are detected', () => {
  assert.deepEqual(spineAtlasPages(ATLAS), ['hero.png']);
  const paths = ['hero/hero.skel', 'hero/hero.atlas', 'hero/hero.png', 'notes.txt'];
  const layouts = detectSpineLayouts(paths, { 'hero/hero.atlas': ATLAS });
  assert.equal(layouts.length, 1);
  assert.equal(layouts[0].skeletonPath, 'hero/hero.skel');
  assert.equal(layouts[0].skeletonFormat, 'binary');
  assert.equal(layouts[0].atlasPath, 'hero/hero.atlas');
  assert.deepEqual(layouts[0].texturePaths, ['hero/hero.png']);
  assert.deepEqual(layouts[0].variants, ['hero']);
});

test('Spine archive summary reports version, animations, skins and textures', async () => {
  const file = await archive({
    'hero/hero.json': skeletonJson('4.2.22'),
    'hero/hero.atlas': ATLAS,
    'hero/hero.png': PNG,
  });
  const summary = await inspectSpineArchive(file);
  assert.equal(summary.version, '4.2');
  assert.equal(summary.rawVersion, '4.2.22');
  assert.deepEqual(summary.animations, ['idle', 'walk']);
  assert.deepEqual(summary.skins, ['default', 'alt']);
  assert.deepEqual(summary.layout.texturePaths, ['hero/hero.png']);
  assert.deepEqual(summary.warnings, []);
});

test('binary Spine skeleton reports its version and has no JSON inventory', async () => {
  const summary = await inspectSpineArchive(await archive({
    'hero.skel': skel('4.1.56'),
    'hero.atlas': ATLAS,
    'hero.png': PNG,
  }));
  assert.equal(summary.version, '4.1');
  assert.equal(summary.rawVersion, '4.1.56');
  assert.deepEqual(summary.animations, []);
});

test('Spine archive rejects missing atlas, missing textures and unsupported versions', async () => {
  await assert.rejects(inspectSpineArchive(await archive({ 'hero.skel': skel('4.2.1') })), /\.atlas/i);
  await assert.rejects(
    inspectSpineArchive(await archive({ 'hero.json': skeletonJson(), 'hero.atlas': ATLAS })),
    /Missing texture page/i,
  );
  await assert.rejects(
    inspectSpineArchive(await archive({ 'hero.json': skeletonJson('3.8.75'), 'hero.atlas': ATLAS, 'hero.png': PNG })),
    /Spine 3\.8\.75 is not supported/i,
  );
  await assert.rejects(
    inspectSpineArchive(await archive({ 'hero.json': '{bad', 'hero.atlas': ATLAS, 'hero.png': PNG })),
    /not valid JSON/i,
  );
});

test('a single unmatched skeleton and atlas still pair up', () => {
  const layouts = detectSpineLayouts(['character.skel', 'sheet.atlas', 'sheet.png'], { 'sheet.atlas': ATLAS });
  assert.equal(layouts.length, 1);
  assert.equal(layouts[0].skeletonPath, 'character.skel');
  assert.equal(layouts[0].atlasPath, 'sheet.atlas');
});
