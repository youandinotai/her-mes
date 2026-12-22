/**
 * Buffy Easy Button engine.
 *
 * One button that shows a green light (works, up) and ships the studio:
 * optional fix scripts -> typecheck -> build -> tests -> commit -> merge ->
 * delete merged branches -> push main -> keep/start the preview server -> status.
 *
 * No third-party imports. The Studio server (app/server/index.mjs), the CLI
 * (app/scripts/easy-button.mjs) and the MCP server (mcp/buffy_easy_button)
 * all share this file.
 */
import { execFile, spawn } from 'node:child_process';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
export const DEFAULT_REPO_ROOT = path.resolve(HERE, '..', '..');
export const DEFAULT_PORT = 3101;

const FOOTER = '🤖 Generated with Freebuff\nCo-Authored-By: Freebuff <noreply@freebuff.com>';
const GIT_TIMEOUT = 120000;
const LONG_TIMEOUT = 900000;
const REMOTE_TIMEOUT = 180000;

/** Run a command and return its result. Never rejects. */
export function execFileResult(command, args, options = {}) {
  return new Promise((resolve) => {
    execFile(
      command,
      args,
      {
        cwd: options.cwd,
        timeout: options.timeoutMs ?? 600000,
        maxBuffer: 16 * 1024 * 1024,
        env: options.env ?? process.env,
        windowsHide: true,
      },
      (error, stdout, stderr) => {
        const code = error ? (typeof error.code === 'number' ? error.code : 1) : 0;
        resolve({
          ok: !error,
          code,
          stdout: String(stdout ?? ''),
          stderr: String(stderr ?? ''),
          error: error ? String(error.message || error) : null,
        });
      },
    );
  });
}

const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function lines(text) {
  return String(text || '')
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);
}

function tail(res, count = 4) {
  const text = lines(`${res?.stdout || ''}\n${res?.stderr || ''}`);
  return text.slice(-count).join(' | ').slice(0, 400) || res?.error || `exit ${res?.code ?? 'unknown'}`;
}

function newestMtime(target) {
  let newest = 0;
  let stat;
  try {
    stat = fs.statSync(target);
  } catch {
    return 0;
  }
  if (!stat.isDirectory()) return stat.mtimeMs;
  let names = [];
  try {
    names = fs.readdirSync(target);
  } catch {
    return 0;
  }
  for (const name of names) {
    if (name === 'node_modules' || name === 'dist') continue;
    newest = Math.max(newest, newestMtime(path.join(target, name)));
  }
  return newest;
}

function readBuild(appDir) {
  const distIndex = path.join(appDir, 'dist', 'index.html');
  if (!fs.existsSync(distIndex)) {
    return { exists: false, fresh: false, detail: 'app/dist/index.html is missing' };
  }
  const builtAt = fs.statSync(distIndex).mtimeMs;
  const inputs = ['index.html', 'package.json', 'tsconfig.json', 'vite.config.ts', 'vite.config.js']
    .map((name) => path.join(appDir, name))
    .filter((file) => fs.existsSync(file));
  const newest = Math.max(0, ...inputs.map((file) => fs.statSync(file).mtimeMs), newestMtime(path.join(appDir, 'src')));
  const fresh = builtAt >= newest;
  return {
    exists: true,
    fresh,
    builtAt: new Date(builtAt).toISOString(),
    detail: fresh ? 'app/dist is newer than the source' : 'app/dist is older than the source; run a ship',
  };
}

function readMedia(dir) {
  let names = [];
  try {
    names = fs.readdirSync(dir);
  } catch {
    return { count: 0, chatArt: false, detail: 'the her-images folder is missing' };
  }
  const gifs = names.filter((name) => name.toLowerCase().endsWith('.gif'));
  const chatArt = gifs.includes('look-solar.gif') && gifs.includes('wear-evening-gowns.gif');
  return {
    count: gifs.length,
    chatArt,
    detail: `${gifs.length} GIF${gifs.length === 1 ? '' : 's'}${chatArt ? ', chat art ready' : ''}`,
  };
}

async function checkHealth(fetchImpl, port) {
  const url = `http://127.0.0.1:${port}/api/health`;
  try {
    const response = await fetchImpl(url, { cache: 'no-store', signal: AbortSignal.timeout(2500) });
    const body = await response.json().catch(() => null);
    return { ok: Boolean(response.ok) && body?.ok === true, status: response.status, body };
  } catch {
    return { ok: false, status: 0, body: null };
  }
}

async function readGit(exec, repoRoot) {
  const info = {
    branch: null,
    head: null,
    subject: null,
    dirty: 0,
    ahead: 0,
    behind: 0,
    hasOriginMain: false,
    error: null,
  };
  const git = (args) => exec('git', args, { cwd: repoRoot, timeoutMs: GIT_TIMEOUT });
  const branch = await git(['rev-parse', '--abbrev-ref', 'HEAD']);
  if (!branch.ok) {
    info.error = tail(branch);
    return info;
  }
  info.branch = branch.stdout.trim();
  const head = await git(['log', '-1', '--format=%h%x1f%s']);
  if (head.ok) {
    const [sha, subject] = head.stdout.trim().split('\x1f');
    info.head = sha || null;
    info.subject = subject || null;
  }
  const status = await git(['status', '--porcelain']);
  info.dirty = status.ok ? lines(status.stdout).length : 0;
  const base = await git(['rev-parse', '--verify', '--quiet', 'refs/remotes/origin/main']);
  if (base.ok) {
    info.hasOriginMain = true;
    const count = await git(['rev-list', '--left-right', '--count', 'origin/main...HEAD']);
    if (count.ok) {
      const [behind, ahead] = count.stdout.trim().split(/\s+/).map(Number);
      info.behind = Number.isFinite(behind) ? behind : 0;
      info.ahead = Number.isFinite(ahead) ? ahead : 0;
    }
  }
  return info;
}

/**
 * Green light status. Green = server answers /api/health, the build is fresh
 * and local GIF art is present. Yellow = up but a ship is needed. Red = down.
 */
export async function collectEasyStatus({
  repoRoot = DEFAULT_REPO_ROOT,
  port = DEFAULT_PORT,
  appDir = path.join(repoRoot, 'app'),
  herImageDir = process.env.HM_HER_IMAGE_DIR || path.join(repoRoot, 'app', 'data', 'her-images'),
  fetchImpl = fetch,
  exec = execFileResult,
} = {}) {
  const appUrl = `http://127.0.0.1:${port}/`;
  const urls = { app: appUrl, easy: `${appUrl}easy`, health: `${appUrl}api/health`, preview: `${appUrl}easy` };
  const [server, git] = await Promise.all([checkHealth(fetchImpl, port), readGit(exec, repoRoot)]);
  const build = readBuild(appDir);
  const media = readMedia(herImageDir);

  const reasons = [];
  let light = 'green';
  if (!server.ok) {
    light = 'red';
    reasons.push(`the studio server is not answering on 127.0.0.1:${port}`);
  } else {
    if (!build.exists) {
      light = 'yellow';
      reasons.push('app/dist is missing');
    } else if (!build.fresh) {
      light = 'yellow';
      reasons.push('the build is older than the source');
    }
    if (media.count === 0) {
      light = 'yellow';
      reasons.push('no local GIF art in app/data/her-images');
    }
  }
  const label = light === 'green' ? 'WORKS — UP' : server.ok ? 'UP — NEEDS A SHIP' : 'DOWN — NOT RUNNING';
  const clean = git.dirty === 0 && git.ahead === 0 && git.behind === 0;
  return {
    ok: light === 'green',
    light,
    label,
    reasons,
    checkedAt: new Date().toISOString(),
    urls,
    checks: {
      server: {
        ok: server.ok,
        detail: server.ok ? `health 200 on 127.0.0.1:${port}` : `no answer on 127.0.0.1:${port}`,
      },
      build: { ok: Boolean(build.exists && build.fresh), exists: build.exists, fresh: build.fresh, detail: build.detail },
      media: { ok: media.count > 0, count: media.count, chatArt: media.chatArt, detail: media.detail },
      git: {
        ok: clean,
        branch: git.branch,
        head: git.head,
        subject: git.subject,
        dirty: git.dirty,
        ahead: git.ahead,
        behind: git.behind,
        hasOriginMain: git.hasOriginMain,
        error: git.error,
        detail: git.error
          ? `git: ${git.error}`
          : `${git.branch || 'no branch'} @ ${git.head || '?'} · ${git.dirty} uncommitted · ${git.ahead} to push · ${git.behind} behind origin/main`,
      },
    },
  };
}

function defaultSpawnServer(repoRoot, port) {
  const child = spawn(process.execPath, ['server/index.mjs'], {
    cwd: path.join(repoRoot, 'app'),
    env: { ...process.env, PORT: String(port), HM_HOST: process.env.HM_HOST || '127.0.0.1' },
    detached: true,
    stdio: 'ignore',
    windowsHide: true,
  });
  child.unref();
  return child.pid ?? null;
}

/** Make sure the studio server answers on the loopback port. Starts it when it is down. */
export async function ensureEasyServer({
  repoRoot = DEFAULT_REPO_ROOT,
  port = DEFAULT_PORT,
  fetchImpl = fetch,
  spawnServer,
  waitMs = 20000,
} = {}) {
  const first = await checkHealth(fetchImpl, port);
  if (first.ok) return { ok: true, started: false, pid: null };
  let pid = null;
  try {
    pid = spawnServer ? await spawnServer({ repoRoot, port }) : defaultSpawnServer(repoRoot, port);
  } catch (error) {
    return { ok: false, started: false, pid: null, error: String(error?.message || error) };
  }
  const deadline = Date.now() + waitMs;
  while (Date.now() < deadline) {
    await delay(400);
    const health = await checkHealth(fetchImpl, port);
    if (health.ok) return { ok: true, started: true, pid };
  }
  return { ok: false, started: true, pid };
}

async function listTestFiles(repoRoot) {
  const out = [];
  for (const [dir, suffix] of [['app/src', '.test.ts'], ['app/server', '.test.mjs']]) {
    let names = [];
    try {
      names = await fsp.readdir(path.join(repoRoot, dir));
    } catch {
      names = [];
    }
    for (const name of names.filter((entry) => entry.endsWith(suffix)).sort()) out.push(`${dir}/${name}`);
  }
  return out;
}

async function defaultChecks(repoRoot, appDir) {
  const tsc = path.join(appDir, 'node_modules', 'typescript', 'bin', 'tsc');
  const vite = path.join(appDir, 'node_modules', 'vite', 'bin', 'vite.js');
  return [
    { name: 'typecheck', command: process.execPath, args: [tsc, '--noEmit', '-p', '.'], cwd: appDir },
    { name: 'build', command: process.execPath, args: [vite, 'build'], cwd: appDir },
    { name: 'tests', command: process.execPath, args: ['--test', ...(await listTestFiles(repoRoot))], cwd: repoRoot },
  ];
}

function commitArgs(message, dirty) {
  const raw = String(message || '').trim();
  const subject = (raw.split(/\r?\n/)[0] || '').trim() || `Easy Button: ship ${dirty} changed file${dirty === 1 ? '' : 's'}`;
  const body = raw.split(/\r?\n/).slice(1).join('\n').trim();
  const withFooter = body.includes('Co-Authored-By: Freebuff') ? body : [body, FOOTER].filter(Boolean).join('\n\n');
  return ['commit', '-m', subject, '-m', withFooter];
}

function scriptCommand(script, repoRoot) {
  const full = path.isAbsolute(script) ? script : path.resolve(repoRoot, script);
  const ext = path.extname(full).toLowerCase();
  if (!fs.existsSync(full)) return { error: `fix script not found: ${script}` };
  if (ext === '.mjs' || ext === '.js' || ext === '.cjs') return { command: process.execPath, args: [full] };
  if (ext === '.sh') return { command: 'bash', args: [full] };
  if (ext === '.py') return { command: process.env.PYTHON || (process.platform === 'win32' ? 'python' : 'python3'), args: [full] };
  return { error: `unsupported fix script type: ${script} (use .mjs, .js, .cjs, .sh or .py)` };
}

/**
 * Run the full ship pipeline. Returns { ok, light, steps, commit, pushed,
 * mergedBranch, mergedOrigin, deleted, server, urls, status }.
 * Every step is injectable so tests never touch a real remote or server.
 */
export async function runEasyShip(options = {}) {
  const {
    repoRoot = DEFAULT_REPO_ROOT,
    port = DEFAULT_PORT,
    appDir = path.join(repoRoot, 'app'),
    message = '',
    runScripts = [],
    commit = true,
    push = true,
    deleteBranches = true,
    startServer = true,
    checks,
    exec = execFileResult,
    fetchImpl = fetch,
    spawnServer,
    herImageDir = process.env.HM_HER_IMAGE_DIR || path.join(repoRoot, 'app', 'data', 'her-images'),
    onStep = () => {},
  } = options;

  const steps = [];
  const record = (step) => {
    steps.push(step);
    try {
      onStep(step);
    } catch {
      /* a progress listener never stops the ship */
    }
    return step;
  };
  const fail = (name, error) => {
    record({ name, ok: false, error });
    return { ok: false, light: 'red', failedStep: name, error, steps };
  };
  const git = (args, timeoutMs = GIT_TIMEOUT) => exec('git', args, { cwd: repoRoot, timeoutMs });

  // 1. Fix scripts: any .mjs / .js / .cjs / .sh / .py file the caller names.
  for (const script of runScripts) {
    const spec = scriptCommand(script, repoRoot);
    if (spec.error) return fail('fix script', spec.error);
    const res = await exec(spec.command, spec.args, { cwd: repoRoot, timeoutMs: LONG_TIMEOUT });
    if (!res.ok) return fail('fix script', `${script} failed: ${tail(res)}`);
    record({ name: `fix script ${script}`, ok: true, info: 'ran' });
  }

  // 2. Checks: typecheck, build, tests (or the injected list).
  const checkList = checks ?? (await defaultChecks(repoRoot, appDir));
  for (const step of checkList) {
    const res = await exec(step.command, step.args, { cwd: step.cwd ?? repoRoot, timeoutMs: LONG_TIMEOUT });
    if (!res.ok) return fail(step.name, `${step.name} failed: ${tail(res)}`);
    const info = tail(res, 1);
    record({ name: step.name, ok: true, info: info.slice(0, 240) });
  }

  // 3. Where are we?
  const branchRes = await git(['rev-parse', '--abbrev-ref', 'HEAD']);
  if (!branchRes.ok) return fail('git', `git failed: ${tail(branchRes)}`);
  const branch = branchRes.stdout.trim();
  if (branch === 'HEAD') return fail('git', 'detached HEAD: check out main before shipping');

  // 4. Commit local changes.
  let committed = null;
  if (commit) {
    const status = await git(['status', '--porcelain']);
    if (!status.ok) return fail('commit', `git status failed: ${tail(status)}`);
    const dirty = lines(status.stdout).length;
    if (dirty === 0) {
      record({ name: 'commit', ok: true, info: 'nothing to commit' });
    } else {
      const add = await git(['add', '-A']);
      if (!add.ok) return fail('commit', `git add failed: ${tail(add)}`);
      const made = await git(commitArgs(message, dirty));
      if (!made.ok) return fail('commit', `git commit failed: ${tail(made)}`);
      const head = await git(['log', '-1', '--format=%h %s']);
      committed = head.ok ? head.stdout.trim() : 'committed';
      record({ name: 'commit', ok: true, info: committed });
    }
  }

  // 5. On a feature branch: push it, merge it into main, and carry on from main.
  let mergedBranch = null;
  if (branch !== 'main') {
    if (push) {
      const pushedBranch = await git(['push', '-u', 'origin', branch], REMOTE_TIMEOUT);
      if (!pushedBranch.ok) return fail('push branch', `git push origin ${branch} failed: ${tail(pushedBranch)}`);
      record({ name: `push ${branch}`, ok: true, info: 'branch pushed' });
    }
    const checkout = await git(['checkout', 'main']);
    if (!checkout.ok) return fail('merge', `git checkout main failed: ${tail(checkout)}`);
    const merged = await git(['merge', '--no-edit', branch], REMOTE_TIMEOUT);
    if (!merged.ok) {
      await git(['merge', '--abort']);
      await git(['checkout', branch]);
      return fail('merge', `merge ${branch} into main failed: ${tail(merged)}`);
    }
    mergedBranch = branch;
    record({ name: `merge ${branch}`, ok: true, info: 'merged into main' });
  }

  // 6. Fetch and merge origin/main when it moved ahead.
  const fetched = await git(['fetch', 'origin', '--prune'], REMOTE_TIMEOUT);
  if (!fetched.ok) return fail('fetch', `git fetch failed: ${tail(fetched)}`);
  const base = await git(['rev-parse', '--verify', '--quiet', 'refs/remotes/origin/main']);
  let mergedOrigin = 'none';
  if (base.ok) {
    const count = await git(['rev-list', '--left-right', '--count', 'origin/main...HEAD']);
    const [behind, ahead] = count.ok ? count.stdout.trim().split(/\s+/).map(Number) : [0, 0];
    if (behind > 0) {
      const merged = await git(['merge', '--no-edit', 'origin/main'], REMOTE_TIMEOUT);
      if (!merged.ok) {
        await git(['merge', '--abort']);
        return fail('merge origin/main', `origin/main conflicts with the local work; merge it by hand: ${tail(merged)}`);
      }
      mergedOrigin = `origin/main merged (${String(behind)} commit${behind === 1 ? '' : 's'})`;
    }
    record({
      name: 'merge origin/main',
      ok: true,
      info: mergedOrigin === 'none' ? 'main is up to date with origin/main' : mergedOrigin,
    });
  } else {
    record({ name: 'merge origin/main', ok: true, info: 'origin/main does not exist yet' });
  }

  // 7. Push main when it has commits origin/main does not have.
  let pushed = 'off';
  if (push) {
    const count = await git(['rev-list', '--left-right', '--count', 'origin/main...HEAD']);
    const ahead = base.ok && count.ok ? Number(count.stdout.trim().split(/\s+/)[1]) : Number.NaN;
    if (ahead === 0) {
      pushed = 'already up to date';
      record({ name: 'push', ok: true, info: pushed });
    } else {
      const pushedMain = await git(['push', 'origin', 'HEAD:main'], REMOTE_TIMEOUT);
      if (!pushedMain.ok) return fail('push', `git push failed: ${tail(pushedMain)}`);
      pushed = 'pushed to origin/main';
      record({ name: 'push', ok: true, info: lines(pushedMain.stdout).pop() || pushed });
    }
    await git(['fetch', 'origin', '--prune'], GIT_TIMEOUT);
  }

  // 8. Delete merged branches: local ones always, remote ones when pushing.
  const deleted = { local: [], remote: [] };
  if (deleteBranches) {
    const local = await git(['branch', '--merged', 'main', '--format=%(refname:short)']);
    for (const name of local.ok ? lines(local.stdout) : []) {
      if (name === 'main') continue;
      const removed = await git(['branch', '-d', name]);
      if (removed.ok) deleted.local.push(name);
    }
    if (push) {
      const remote = await git(['branch', '-r', '--merged', 'origin/main', '--format=%(refname:short)']);
      for (const full of remote.ok ? lines(remote.stdout) : []) {
        if (!full.startsWith('origin/')) continue;
        const name = full.slice('origin/'.length);
        if (name === 'main' || name === 'HEAD' || name.startsWith('HEAD ')) continue;
        const removed = await git(['push', 'origin', '--delete', name], REMOTE_TIMEOUT);
        if (removed.ok) deleted.remote.push(name);
      }
    }
    const names = [...deleted.local, ...deleted.remote.map((name) => `origin/${name}`)];
    record({
      name: 'delete merged branches',
      ok: true,
      info: names.length === 0 ? 'no merged branches to delete' : `deleted ${names.join(', ')}`,
    });
  }

  // 9. Preview server: reuse it when it answers, start it when it does not.
  let server = { ok: false, started: false, pid: null };
  if (startServer) {
    server = await ensureEasyServer({ repoRoot, port, fetchImpl, spawnServer });
    if (!server.ok) return fail('server', `the studio server did not answer on 127.0.0.1:${port}`);
    record({
      name: 'server',
      ok: true,
      info: server.started ? `started on 127.0.0.1:${port}` : `already up on 127.0.0.1:${port}`,
    });
  }

  const status = await collectEasyStatus({ repoRoot, port, appDir, herImageDir, fetchImpl, exec });
  return {
    ok: true,
    light: status.light,
    steps,
    commit: committed,
    branch,
    mergedBranch,
    mergedOrigin,
    pushed,
    deleted,
    server,
    urls: status.urls,
    status,
  };
}
