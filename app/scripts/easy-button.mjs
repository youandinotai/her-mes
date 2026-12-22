#!/usr/bin/env node
/**
 * Buffy Easy Button CLI.
 *
 *   node app/scripts/easy-button.mjs status  [--json] [--port 3101]
 *   node app/scripts/easy-button.mjs preview [--json] [--port 3101]
 *   node app/scripts/easy-button.mjs ship    [--json] [--port 3101] [--message "subject"]
 *                                            [--run <fix-script>]... [--no-commit] [--no-push]
 *                                            [--no-delete] [--no-start]
 *
 * status  green / yellow / red light for the studio preview server
 * preview make sure the server is up and print the app and preview URLs
 * ship    run fix scripts, typecheck, build, tests, commit, merge, push main,
 *         delete merged branches, keep the server up
 */
import {
  DEFAULT_PORT,
  collectEasyStatus,
  ensureEasyServer,
  runEasyShip,
} from '../server/easyButton.mjs';

const argv = process.argv.slice(2);
const command = argv[0] && !argv[0].startsWith('--') ? argv[0] : 'status';
const flags = { message: '', runScripts: [], json: false, port: DEFAULT_PORT, commit: true, push: true, deleteBranches: true, startServer: true };

for (let i = argv[0] && !argv[0].startsWith('--') ? 1 : 0; i < argv.length; i += 1) {
  const arg = argv[i];
  if (arg === '--json') flags.json = true;
  else if (arg === '--port') flags.port = Number(argv[++i]) || DEFAULT_PORT;
  else if (arg === '--message' || arg === '-m') flags.message = argv[++i] || '';
  else if (arg === '--run') flags.runScripts.push(argv[++i] || '');
  else if (arg === '--no-commit') flags.commit = false;
  else if (arg === '--no-push') flags.push = false;
  else if (arg === '--no-delete') flags.deleteBranches = false;
  else if (arg === '--no-start') flags.startServer = false;
  else if (arg === '--help' || arg === '-h') flags.help = true;
  else {
    console.error(`Unknown option: ${arg}`);
    process.exit(2);
  }
}

if (flags.help || !['status', 'ship', 'preview'].includes(command)) {
  console.log('Usage: node app/scripts/easy-button.mjs <status|ship|preview> [--json] [--port N]');
  console.log('  ship options: --message "subject" --run <fix-script> --no-commit --no-push --no-delete --no-start');
  process.exit(flags.help ? 0 : 2);
}

const color = process.stdout.isTTY && !process.env.NO_COLOR;
const paint = (code, text) => (color ? `\x1b[${code}m${text}\x1b[0m` : text);
const dot = (light) => {
  const glyph = light === 'green' ? '●' : light === 'yellow' ? '●' : '●';
  const code = light === 'green' ? '32;1' : light === 'yellow' ? '33;1' : '31;1';
  return paint(code, glyph);
};

function printStatus(status) {
  console.log(`${dot(status.light)} ${paint(status.light === 'green' ? '32;1' : status.light === 'yellow' ? '33;1' : '31;1', status.label)}  (${status.light.toUpperCase()})`);
  for (const reason of status.reasons) console.log(`  ! ${reason}`);
  console.log(`  server  ${status.checks.server.ok ? 'OK ' : 'BAD'}  ${status.checks.server.detail}`);
  console.log(`  build   ${status.checks.build.ok ? 'OK ' : 'BAD'}  ${status.checks.build.detail}`);
  console.log(`  media   ${status.checks.media.ok ? 'OK ' : 'BAD'}  ${status.checks.media.detail}`);
  console.log(`  git     ${status.checks.git.ok ? 'OK ' : '-- '}  ${status.checks.git.detail}`);
  console.log(`  app     ${status.urls.app}`);
  console.log(`  easy    ${status.urls.easy}`);
}

if (command === 'status') {
  const status = await collectEasyStatus({ port: flags.port });
  if (flags.json) console.log(JSON.stringify(status, null, 2));
  else printStatus(status);
  process.exit(status.ok ? 0 : 1);
}

if (command === 'preview') {
  const server = await ensureEasyServer({ port: flags.port });
  const status = await collectEasyStatus({ port: flags.port });
  if (flags.json) console.log(JSON.stringify({ ...server, urls: status.urls, light: status.light }, null, 2));
  else {
    console.log(server.ok ? `${dot('green')} preview server ${server.started ? 'started' : 'already up'} on 127.0.0.1:${flags.port}` : `${dot('red')} preview server did not answer on 127.0.0.1:${flags.port}`);
    console.log(`  app   ${status.urls.app}`);
    console.log(`  easy  ${status.urls.easy}`);
  }
  process.exit(server.ok ? 0 : 1);
}

const result = await runEasyShip({
  port: flags.port,
  message: flags.message,
  runScripts: flags.runScripts,
  commit: flags.commit,
  push: flags.push,
  deleteBranches: flags.deleteBranches,
  startServer: flags.startServer,
  onStep: (step) => {
    if (flags.json) return;
    console.log(`${step.ok ? '  ok ' : '  !! '} ${step.name}${step.info ? ` — ${step.info}` : ''}${step.error ? ` — ${step.error}` : ''}`);
  },
});

if (flags.json) {
  console.log(JSON.stringify(result, null, 2));
} else {
  console.log('');
  if (result.ok) {
    console.log(`${dot(result.light)} shipped — ${result.status.label}`);
    if (result.commit) console.log(`  commit  ${result.commit}`);
    if (result.mergedBranch) console.log(`  merged  ${result.mergedBranch} into main`);
    console.log(`  push    ${result.pushed}`);
    console.log(`  app     ${result.urls.app}`);
    console.log(`  easy    ${result.urls.easy}`);
    console.log(`  preview ${result.urls.preview}`);
  } else {
    console.log(`${dot('red')} ship stopped at "${result.failedStep}": ${result.error}`);
    console.log('  Nothing was committed or pushed after the failed step.');
  }
}
process.exit(result.ok ? 0 : 1);
