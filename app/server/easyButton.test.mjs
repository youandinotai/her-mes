import assert from 'node:assert/strict';
import { test } from 'node:test';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {
  collectEasyStatus,
  ensureEasyServer,
  execFileResult,
  runEasyShip,
  secretLookingFiles,
  stripAnsi,
} from './easyButton.mjs';

const ok = (stdout = '') => ({ ok: true, code: 0, stdout, stderr: '', error: null });

async function git(cwd, args) {
  const res = await execFileResult('git', args, { cwd });
  assert.ok(res.ok, `git ${args.join(' ')} failed: ${res.stderr || res.stdout}`);
  return res.stdout.trim();
}

async function makeTempRepo() {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'hermes-easy-'));
  const work = path.join(root, 'work');
  const origin = path.join(root, 'origin.git');
  await fs.mkdir(work);
  await git(root, ['init', '--bare', '-b', 'main', origin]);
  await git(work, ['init', '-b', 'main']);
  await git(work, ['config', 'user.email', 'easy@test.local']);
  await git(work, ['config', 'user.name', 'Easy Test']);
  await git(work, ['config', 'commit.gpgsign', 'false']);
  await fs.writeFile(path.join(work, 'README.md'), '# easy button test\n');
  await git(work, ['add', '-A']);
  await git(work, ['commit', '-m', 'init']);
  await git(work, ['remote', 'add', 'origin', origin]);
  await git(work, ['push', '-u', 'origin', 'main']);
  return { root, work, origin };
}

/** Give a temp repo the app tree the final status check reads (fresh dist + GIF art). */
async function seedAppTree(work) {
  const appDir = path.join(work, 'app');
  const images = path.join(appDir, 'data', 'her-images');
  await fs.mkdir(path.join(appDir, 'dist'), { recursive: true });
  await fs.mkdir(path.join(appDir, 'src'), { recursive: true });
  await fs.mkdir(images, { recursive: true });
  await fs.writeFile(path.join(appDir, 'index.html'), '<html></html>');
  await fs.writeFile(path.join(appDir, 'package.json'), '{}');
  await fs.writeFile(path.join(appDir, 'src', 'main.ts'), 'export {};');
  const old = new Date(Date.now() - 60000);
  for (const file of ['index.html', 'package.json', 'src/main.ts']) {
    await fs.utimes(path.join(appDir, file), old, old);
  }
  await fs.writeFile(path.join(appDir, 'dist', 'index.html'), '<html>built</html>');
  await fs.writeFile(path.join(images, 'look-solar.gif'), 'GIF89a');
  await fs.writeFile(path.join(images, 'wear-evening-gowns.gif'), 'GIF89a');
  return { appDir, images };
}

const cleanGit = async (command, args) => {
  if (command !== 'git') return ok();
  if (args[0] === 'rev-parse' && args[1] === '--abbrev-ref') return ok('main\n');
  if (args[0] === 'log') return ok('abc1234\x1fEasy Button: ship\n');
  if (args[0] === 'status') return ok('');
  if (args[0] === 'rev-parse' && args.includes('refs/remotes/origin/main')) return ok('abc1234\n');
  if (args[0] === 'rev-list') return ok('0\t0\n');
  return ok();
};

const fakeHealth = (up) => async () => {
  if (!up) throw new Error('connect ECONNREFUSED');
  return { ok: true, status: 200, json: async () => ({ ok: true, node: 'her-mes' }) };
};

test('collectEasyStatus shows a green light only when the server is up, the build is fresh and GIF art is present', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'hermes-easy-status-'));
  const appDir = path.join(root, 'app');
  const images = path.join(appDir, 'data', 'her-images');
  await fs.mkdir(path.join(appDir, 'dist'), { recursive: true });
  await fs.mkdir(path.join(appDir, 'src'), { recursive: true });
  await fs.mkdir(images, { recursive: true });
  await fs.writeFile(path.join(appDir, 'index.html'), '<html></html>');
  await fs.writeFile(path.join(appDir, 'package.json'), '{}');
  await fs.writeFile(path.join(appDir, 'src', 'main.ts'), 'export {};');
  const old = new Date(Date.now() - 60000);
  for (const file of ['index.html', 'package.json', 'src/main.ts']) {
    await fs.utimes(path.join(appDir, file), old, old);
  }
  await fs.writeFile(path.join(appDir, 'dist', 'index.html'), '<html>built</html>');
  await fs.writeFile(path.join(images, 'look-solar.gif'), 'GIF89a');
  await fs.writeFile(path.join(images, 'wear-evening-gowns.gif'), 'GIF89a');

  const base = { repoRoot: root, appDir, herImageDir: images, port: 4599, exec: cleanGit };
  const green = await collectEasyStatus({ ...base, fetchImpl: fakeHealth(true) });
  assert.equal(green.ok, true);
  assert.equal(green.light, 'green');
  assert.equal(green.label, 'WORKS — UP');
  assert.equal(green.urls.easy, 'http://127.0.0.1:4599/easy');
  assert.equal(green.checks.server.ok, true);
  assert.equal(green.checks.build.ok, true);
  assert.deepEqual([green.checks.media.ok, green.checks.media.count, green.checks.media.chatArt], [true, 2, true]);
  assert.equal(green.checks.git.ok, true);

  const red = await collectEasyStatus({ ...base, fetchImpl: fakeHealth(false) });
  assert.equal(red.ok, false);
  assert.equal(red.light, 'red');
  assert.equal(red.checks.server.ok, false);
  assert.match(red.reasons.join(' '), /not answering/);

  const newer = new Date(Date.now() + 60000);
  await fs.writeFile(path.join(appDir, 'src', 'newer.ts'), 'export const newer = 1;');
  await fs.utimes(path.join(appDir, 'src', 'newer.ts'), newer, newer);
  const stale = await collectEasyStatus({ ...base, fetchImpl: fakeHealth(true) });
  assert.equal(stale.ok, false);
  assert.equal(stale.light, 'yellow');
  assert.match(stale.reasons.join(' '), /build is older than the source/);
});

test('runEasyShip commits, pushes main and deletes merged local and remote branches but keeps unmerged ones', async () => {
  const { work, origin } = await makeTempRepo();
  await git(work, ['branch', 'old-feature']);
  await git(work, ['push', 'origin', 'old-feature:remote-old']);

  await git(work, ['checkout', '-b', 'wip']);
  await fs.writeFile(path.join(work, 'wip.txt'), 'work in progress\n');
  await git(work, ['add', '-A']);
  await git(work, ['commit', '-m', 'wip work']);
  await git(work, ['push', 'origin', 'wip:remote-wip']);
  await git(work, ['checkout', 'main']);
  const { appDir, images } = await seedAppTree(work);

  await fs.writeFile(path.join(work, 'change.txt'), 'changed\n');
  await fs.writeFile(
    path.join(work, 'fix.mjs'),
    "import fs from 'node:fs';\nfs.writeFileSync('fixed.txt', 'fixed by the fix script\\n');\n",
  );

  const result = await runEasyShip({
    repoRoot: work,
    appDir,
    herImageDir: images,
    port: 4599,
    message: 'Easy Button: test ship\n\nWith a body line.',
    runScripts: ['fix.mjs'],
    checks: [{ name: 'ok check', command: process.execPath, args: ['-e', 'process.exit(0)'], cwd: work }],
    startServer: false,
    fetchImpl: fakeHealth(true),
  });

  assert.equal(result.ok, true, JSON.stringify(result.steps));
  assert.equal(result.light, 'green');
  assert.equal(result.pushed, 'pushed to origin/main');
  const names = result.steps.map((step) => step.name);
  assert.ok(names.includes('fix script fix.mjs'));
  assert.ok(names.includes('ok check'));
  assert.ok(names.includes('commit'));
  assert.ok(names.includes('push'));
  assert.deepEqual(result.deleted.local, ['old-feature']);
  assert.deepEqual(result.deleted.remote, ['remote-old']);

  const message = await git(work, ['log', '-1', '--format=%B']);
  assert.match(message, /^Easy Button: test ship/);
  assert.match(message, /With a body line\./);
  assert.match(message, /Co-Authored-By: Freebuff <noreply@freebuff\.com>/);

  assert.equal(await git(work, ['show', 'origin/main:change.txt']), 'changed');
  assert.equal(await git(work, ['show', 'origin/main:fixed.txt']), 'fixed by the fix script');
  assert.equal(await git(work, ['status', '--porcelain']), '');
  assert.equal(await git(work, ['branch', '--format=%(refname:short)']), ['main', 'wip'].join('\n'));
  const remoteHeads = await git(work, ['ls-remote', '--heads', origin]);
  assert.ok(remoteHeads.includes('refs/heads/main'));
  assert.ok(remoteHeads.includes('refs/heads/remote-wip'));
  assert.ok(!remoteHeads.includes('refs/heads/remote-old'));
});

test('runEasyShip pushes a feature branch, merges it into main and then deletes it', async () => {
  const { work, origin } = await makeTempRepo();
  await git(work, ['checkout', '-b', 'feature/easy-test']);
  await fs.writeFile(path.join(work, 'feature.txt'), 'feature work\n');
  await git(work, ['add', '-A']);
  await git(work, ['commit', '-m', 'feature work']);

  const result = await runEasyShip({
    repoRoot: work,
    port: 4599,
    message: 'Easy Button: feature',
    checks: [{ name: 'ok check', command: process.execPath, args: ['-e', 'process.exit(0)'], cwd: work }],
    startServer: false,
    fetchImpl: fakeHealth(true),
  });

  assert.equal(result.ok, true, JSON.stringify(result.steps));
  assert.equal(result.mergedBranch, 'feature/easy-test');
  assert.equal(result.pushed, 'pushed to origin/main');
  assert.deepEqual(result.deleted.local, ['feature/easy-test']);
  assert.deepEqual(result.deleted.remote, ['feature/easy-test']);
  assert.equal(await git(work, ['show', 'origin/main:feature.txt']), 'feature work');
  assert.equal(await git(work, ['rev-parse', '--abbrev-ref', 'HEAD']), 'main');
  assert.equal(await git(work, ['branch', '--format=%(refname:short)']), 'main');
  const remoteHeads = await git(work, ['ls-remote', '--heads', origin]);
  assert.ok(!/feature\/easy-test/.test(remoteHeads), remoteHeads);
});

test('runEasyShip merges origin/main when it moved ahead before pushing', async () => {
  const { root, work, origin } = await makeTempRepo();
  const other = path.join(root, 'other');
  await git(root, ['clone', origin, other]);
  await git(other, ['config', 'user.email', 'other@test.local']);
  await git(other, ['config', 'user.name', 'Other']);
  await git(other, ['config', 'commit.gpgsign', 'false']);
  await fs.writeFile(path.join(other, 'upstream.txt'), 'from upstream\n');
  await git(other, ['add', '-A']);
  await git(other, ['commit', '-m', 'upstream work']);
  await git(other, ['push', 'origin', 'main']);

  await fs.writeFile(path.join(work, 'local.txt'), 'from this machine\n');
  const result = await runEasyShip({
    repoRoot: work,
    port: 4599,
    message: 'Easy Button: merge upstream',
    checks: [{ name: 'ok check', command: process.execPath, args: ['-e', 'process.exit(0)'], cwd: work }],
    startServer: false,
    fetchImpl: fakeHealth(true),
  });

  assert.equal(result.ok, true, JSON.stringify(result.steps));
  assert.match(result.mergedOrigin, /origin\/main merged/);
  assert.equal(await git(work, ['show', 'origin/main:upstream.txt']), 'from upstream');
  assert.equal(await git(work, ['show', 'origin/main:local.txt']), 'from this machine');
});

test('runEasyShip stops before commit and push when a check fails', async () => {
  const { work } = await makeTempRepo();
  await fs.writeFile(path.join(work, 'dirty.txt'), 'should stay local\n');
  const before = await git(work, ['rev-parse', 'origin/main']);

  const result = await runEasyShip({
    repoRoot: work,
    port: 4599,
    message: 'should not land',
    checks: [{ name: 'tests', command: process.execPath, args: ['-e', 'process.exit(3)'], cwd: work }],
    startServer: false,
    fetchImpl: fakeHealth(true),
  });

  assert.equal(result.ok, false);
  assert.equal(result.light, 'red');
  assert.equal(result.failedStep, 'tests');
  assert.equal(result.commit, undefined);
  assert.equal(await git(work, ['rev-parse', 'origin/main']), before);
  assert.equal(await git(work, ['rev-parse', 'HEAD']), before);
  assert.match(await git(work, ['status', '--porcelain']), /dirty\.txt/);
});

test('runEasyShip rejects a missing or unsupported fix script before running checks', async () => {
  const { work } = await makeTempRepo();
  const missing = await runEasyShip({
    repoRoot: work,
    port: 4599,
    runScripts: ['scripts/does-not-exist.mjs'],
    checks: [{ name: 'ok check', command: process.execPath, args: ['-e', 'process.exit(0)'], cwd: work }],
    startServer: false,
    fetchImpl: fakeHealth(true),
  });
  assert.equal(missing.ok, false);
  assert.equal(missing.failedStep, 'fix script');
  assert.match(missing.error, /not found/);
  assert.equal(missing.steps.length, 1);
});

test('stripAnsi removes colour codes and secretLookingFiles flags key-like names but allows examples', () => {
  assert.equal(stripAnsi('\u001b[39mAdjust chunk size\u001b[0m\u001b]0;title\u0007built in 1.5s'), 'Adjust chunk sizebuilt in 1.5s');
  assert.deepEqual(
    secretLookingFiles(['?? credentials.json', '?? .env.example', '?? src/config.ts', ' M id_rsa', '?? token.json', '?? keys/server.pem', '?? negative-prompts.example.json', '?? notes/readme.md'].join('\n')),
    ['credentials.json', 'id_rsa', 'token.json', 'keys/server.pem'],
  );
});

test('runEasyShip refuses to commit a secret-looking file, and allows a .env.example', async () => {
  const { work } = await makeTempRepo();
  const before = await git(work, ['rev-parse', 'origin/main']);
  const checks = [{ name: 'ok check', command: process.execPath, args: ['-e', 'process.exit(0)'], cwd: work }];
  await fs.writeFile(path.join(work, 'credentials.json'), '{"key":"not-real"}\n');
  await fs.writeFile(path.join(work, 'change.txt'), 'changed\n');

  const refused = await runEasyShip({ repoRoot: work, port: 4599, message: 'should not land', checks, startServer: false, fetchImpl: fakeHealth(true) });
  assert.equal(refused.ok, false);
  assert.equal(refused.failedStep, 'commit');
  assert.match(refused.error, /credentials\.json/);
  assert.equal(await git(work, ['rev-parse', 'origin/main']), before);
  assert.equal(await git(work, ['rev-parse', 'HEAD']), before);
  assert.match(await git(work, ['status', '--porcelain']), /credentials\.json/);

  await fs.rm(path.join(work, 'credentials.json'));
  await fs.writeFile(path.join(work, '.env.example'), 'KEY=<placeholder>\n');
  const shipped = await runEasyShip({ repoRoot: work, port: 4599, message: 'Easy Button: example env', checks, startServer: false, fetchImpl: fakeHealth(true) });
  assert.equal(shipped.ok, true, JSON.stringify(shipped.steps));
  assert.equal(await git(work, ['show', 'origin/main:.env.example']), 'KEY=<placeholder>');
});

test('runEasyShip runs the repo scripts/easy-fix.mjs first when no fix script is named', async () => {
  const { work } = await makeTempRepo();
  await fs.mkdir(path.join(work, 'scripts'), { recursive: true });
  await fs.writeFile(
    path.join(work, 'scripts', 'easy-fix.mjs'),
    "import fs from 'node:fs';\nfs.writeFileSync('auto-fixed.txt', 'fixed');\n",
  );
  const result = await runEasyShip({
    repoRoot: work,
    port: 4599,
    message: 'Easy Button: auto fix',
    checks: [{ name: 'ok check', command: process.execPath, args: ['-e', 'process.exit(0)'], cwd: work }],
    startServer: false,
    fetchImpl: fakeHealth(true),
  });
  assert.equal(result.ok, true, JSON.stringify(result.steps));
  assert.ok(result.steps.some((step) => step.name === 'fix script scripts/easy-fix.mjs'));
  assert.equal(await git(work, ['show', 'origin/main:auto-fixed.txt']), 'fixed');
});

test('runEasyShip allows only one ship at a time: lock file and in-process guard', async () => {
  const { work } = await makeTempRepo();
  const checks = [{ name: 'ok check', command: process.execPath, args: ['-e', 'process.exit(0)'], cwd: work }];

  const lockFile = path.join(work, '.git', 'easy-button.lock');
  await fs.writeFile(lockFile, 'pid 1 at test\n');
  const blocked = await runEasyShip({ repoRoot: work, port: 4599, checks, startServer: false, fetchImpl: fakeHealth(true) });
  assert.equal(blocked.ok, false);
  assert.equal(blocked.failedStep, 'lock');
  assert.equal(blocked.steps.length, 1);
  await fs.rm(lockFile);

  const slow = [{ name: 'slow check', command: process.execPath, args: ['-e', 'setTimeout(() => {}, 700)'], cwd: work }];
  const first = runEasyShip({ repoRoot: work, port: 4599, message: 'Easy Button: slow', checks: slow, startServer: false, fetchImpl: fakeHealth(true) });
  const second = await runEasyShip({ repoRoot: work, port: 4599, message: 'Easy Button: second', checks, startServer: false, fetchImpl: fakeHealth(true) });
  assert.equal(second.ok, false);
  assert.equal(second.failedStep, 'lock');
  const finished = await first;
  assert.equal(finished.ok, true, JSON.stringify(finished.steps));
  assert.equal(await fs.stat(lockFile).catch(() => null), null, 'the lock file is removed after the ship');
});

test('ensureEasyServer reuses a running server and starts one when it is down', async () => {
  const up = await ensureEasyServer({ port: 4599, fetchImpl: fakeHealth(true), spawnServer: async () => 1 });
  assert.deepEqual([up.ok, up.started, up.pid], [true, false, null]);

  let calls = 0;
  let spawns = 0;
  const flaky = async () => {
    calls += 1;
    if (calls <= 2) throw new Error('down');
    return { ok: true, status: 200, json: async () => ({ ok: true }) };
  };
  const started = await ensureEasyServer({
    port: 4599,
    fetchImpl: flaky,
    spawnServer: async () => {
      spawns += 1;
      return 4242;
    },
    waitMs: 4000,
  });
  assert.deepEqual([started.ok, started.started, started.pid, spawns], [true, true, 4242, 1]);
});

test('default easy server starter uses the full repo server entry path', async () => {
  const source = await fs.readFile(new URL('./easyButton.mjs', import.meta.url), 'utf8');
  const start = source.indexOf('function defaultSpawnServer');
  const end = source.indexOf('/** Make sure the studio server answers', start);
  const implementation = source.slice(start, end);
  assert.match(
    implementation,
    /spawn\(process\.execPath,\s*\[path\.join\(repoRoot,\s*'app',\s*'server',\s*'index\.mjs'\)\]/,
  );
});
