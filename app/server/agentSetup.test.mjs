import assert from 'node:assert/strict';
import { test } from 'node:test';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8').replace(/\r\n/g, '\n');
const exists = (rel) => fs.existsSync(path.join(ROOT, rel));

test('every AI entry file exists and points to the shared rules in AGENTS.md', () => {
  const entries = [
    'AGENTS.md',
    'CLAUDE.md',
    'GEMINI.md',
    '.github/copilot-instructions.md',
    '.cursor/rules/her-mes.mdc',
    '.aider.conf.yml',
  ];
  for (const file of entries) assert.ok(exists(file), `${file} exists`);
  assert.match(read('CLAUDE.md'), /@AGENTS\.md/);
  assert.match(read('GEMINI.md'), /@AGENTS\.md/);
  assert.match(read('.github/copilot-instructions.md'), /AGENTS\.md/);
  assert.match(read('.cursor/rules/her-mes.mdc'), /^---\r?\n[\s\S]*alwaysApply: true[\s\S]*---/);
  assert.match(read('.aider.conf.yml'), /read:\s*\n\s*- AGENTS\.md/);
  const agents = read('AGENTS.md');
  for (const needle of [
    '21+',
    'app/data/her-images',
    'node --test app/src/*.test.ts',
    'node --test app/server/*.test.mjs',
    'npm run build',
    '/easy',
    'easy-button.mjs',
    'easy_status',
    'easy_ship',
    'scripts/easy-fix.mjs',
    'skills/buffy-easy-button/SKILL.md',
    'mcp/buffy_easy_button/server.mjs',
    '.aider.conf.yml',
    'Freebuff',
  ]) {
    assert.ok(agents.includes(needle), `AGENTS.md mentions ${needle}`);
  }
});

test('all MCP configs list the Buffy Easy Button and the local studio in the shape each client reads', () => {
  const serversWant = {
    'buffy-easy-button': 'mcp/buffy_easy_button/server.mjs',
    'uncensored-local-studio': 'mcp/uncensored_local_studio/server.py',
  };

  // Claude Code (.mcp.json), Gemini CLI (.gemini/settings.json) and Cursor (.cursor/mcp.json) share one shape.
  for (const file of ['.mcp.json', '.gemini/settings.json', '.cursor/mcp.json']) {
    const config = JSON.parse(read(file));
    assert.ok(config.mcpServers && !config.servers, `${file} uses mcpServers`);
    for (const [name, wanted] of Object.entries(serversWant)) {
      const entry = config.mcpServers[name];
      assert.ok(entry, `${file} lists ${name}`);
      assert.equal(typeof entry.command, 'string', `${file} ${name} command is a string`);
      assert.ok(Array.isArray(entry.args), `${file} ${name} args is an array`);
      assert.ok(entry.args.some((part) => part.includes(wanted)), `${file} ${name} points at ${wanted}`);
    }
  }

  // VS Code / Copilot reads `servers` with an explicit stdio type.
  const vscode = JSON.parse(read('.vscode/mcp.json'));
  assert.ok(vscode.servers && !vscode.mcpServers, '.vscode/mcp.json uses servers');
  for (const [name, wanted] of Object.entries(serversWant)) {
    const entry = vscode.servers[name];
    assert.ok(entry, `.vscode/mcp.json lists ${name}`);
    assert.equal(entry.type, 'stdio', `.vscode/mcp.json ${name} type`);
    assert.equal(typeof entry.command, 'string');
    assert.ok(entry.args.some((part) => part.includes(wanted)), `.vscode/mcp.json ${name} points at ${wanted}`);
  }

  // OpenCode: local MCP servers take one command array and an enabled flag.
  const opencode = JSON.parse(read('opencode.json'));
  assert.ok(Array.isArray(opencode.instructions) && opencode.instructions.includes('AGENTS.md'));
  for (const [name, wanted] of Object.entries(serversWant)) {
    const entry = opencode.mcp[name];
    assert.ok(entry, `opencode.json lists ${name}`);
    assert.equal(entry.type, 'local', `opencode.json ${name} type`);
    assert.equal(entry.enabled, true, `opencode.json ${name} enabled`);
    assert.ok(Array.isArray(entry.command) && entry.command.some((part) => part.includes(wanted)), `opencode.json ${name} command`);
  }

  // Codex CLI reads TOML tables.
  const toml = read('.codex/config.toml');
  assert.match(toml, /\[mcp_servers\.buffy-easy-button\]\s*\ncommand = "node"\s*\nargs = \["mcp\/buffy_easy_button\/server\.mjs"\]/);
  assert.match(toml, /\[mcp_servers\.uncensored-local-studio\]\s*\ncommand = "uv"\s*\nargs = \[[^\]]*mcp\/uncensored_local_studio\/server\.py[^\]]*\]/);
  assert.ok(!/sk-[a-z0-9]{16,}/i.test(toml), 'no keys in config');

  for (const rel of [
    'mcp/buffy_easy_button/server.mjs',
    'mcp/uncensored_local_studio/server.py',
    'app/server/easyButton.mjs',
    'app/server/easyRoutes.mjs',
    'app/scripts/easy-button.mjs',
    'app/easy.html',
  ]) {
    assert.ok(exists(rel), `${rel} exists`);
  }
});

test('MausBot remote MCP is configured in each client shape without a key in git', () => {
  const shared = { '.mcp.json': '${MAUSBOT_MCP_URL}', '.cursor/mcp.json': '${env:MAUSBOT_MCP_URL}' };
  for (const [file, placeholder] of Object.entries(shared)) {
    const config = JSON.parse(read(file));
    assert.equal(config.mcpServers.mausbot?.url, placeholder, `${file} mausbot url`);
  }
  assert.equal(JSON.parse(read('.mcp.json')).mcpServers.mausbot.type, 'http');

  const vscode = JSON.parse(read('.vscode/mcp.json'));
  assert.deepEqual(vscode.servers.mausbot, { type: 'http', url: '${input:mausbot-link}' });
  assert.ok(
    vscode.inputs.some((input) => input.id === 'mausbot-link' && input.type === 'promptString' && input.password === true),
    '.vscode/mcp.json asks once for the MausBot link',
  );

  const opencode = JSON.parse(read('opencode.json'));
  assert.deepEqual(opencode.mcp.mausbot, { type: 'remote', url: '{env:MAUSBOT_MCP_URL}', enabled: true });

  // Codex and Gemini CLI cannot expand variables in a remote URL; docs point at their user config.
  assert.match(read('.codex/config.toml'), /codex mcp add mausbot --url/);
  assert.match(read('GEMINI.md'), /gemini mcp add --transport http --scope user mausbot/);
  assert.ok(read('.env.example').includes('MAUSBOT_MCP_URL='));

  for (const file of [
    '.mcp.json',
    '.gemini/settings.json',
    '.cursor/mcp.json',
    '.vscode/mcp.json',
    '.codex/config.toml',
    'opencode.json',
    '.env.example',
    'AGENTS.md',
    'CLAUDE.md',
    'GEMINI.md',
    '.github/copilot-instructions.md',
    '.cursor/rules/her-mes.mdc',
    'README.md',
  ]) {
    const text = read(file);
    assert.ok(!/mcp\.mausbot\.com\/mcp\/move\/[A-Za-z0-9_-]/.test(text), `${file} has no MausBot link`);
    assert.ok(!/uL_[A-Za-z0-9_-]{16,}/.test(text), `${file} has no MausBot key`);
  }
});

test('the prompt engineering and safety best-practices instructions apply to everything', () => {
  const file = '.github/instructions/prompt-engineering-safety.instructions.md';
  assert.ok(exists(file), 'instructions file exists');
  const doc = read(file);
  const front = doc.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n/);
  assert.ok(front, 'frontmatter is present');
  assert.match(front[1], /applyTo: "\*\*"/);
  assert.match(front[1], /description: "Comprehensive best practices/);
  assert.ok(doc.includes('# AI Prompt Engineering & Safety Best Practices'));
  for (const needle of [
    '## Prompt Engineering Fundamentals',
    '## Safety & Bias Mitigation',
    '## Responsible AI Usage',
    '## Security',
    '## Templates & Checklists',
    '### Safety Review Checklist',
    '### Example Prompts',
    '<!-- End of AI Prompt Engineering & Safety Best Practices Instructions -->',
  ]) {
    assert.ok(doc.includes(needle), `instructions include ${needle}`);
  }
  assert.ok(read('AGENTS.md').includes('prompt-engineering-safety.instructions.md'));
  assert.ok(read('.github/copilot-instructions.md').includes('prompt-engineering-safety.instructions.md'));
  assert.ok(read('.cursor/rules/her-mes.mdc').includes('prompt-engineering-safety.instructions.md'));
  assert.ok(read('README.md').includes('prompt-engineering-safety.instructions.md'));
});

test('the Buffy Easy Button skill and its YAML metadata are complete', () => {
  const skill = read('skills/buffy-easy-button/SKILL.md');
  const front = skill.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n/);
  assert.ok(front, 'SKILL.md has YAML frontmatter');
  for (const key of ['name: buffy-easy-button', 'description:', 'version:', 'license:', 'metadata:']) {
    assert.ok(front[1].includes(key), `frontmatter has ${key}`);
  }
  for (const needle of [
    'easy_status',
    'easy_ship',
    'easy_preview',
    '/easy',
    'easy-button.mjs',
    'X-Easy-Button',
    'scripts/easy-fix.mjs',
    'lock',
  ]) {
    assert.ok(skill.includes(needle), `skill mentions ${needle}`);
  }
  const yaml = read('skills/buffy-easy-button/agents/openai.yaml');
  assert.match(yaml, /^interface:\r?\n/);
  assert.match(yaml, /display_name: "Buffy Easy Button"/);
  assert.match(yaml, /short_description: "/);
  assert.match(yaml, /default_prompt: "/);
});

test('the lane skill and handoff docs point at AGENTS.md and the Easy Button', () => {
  assert.ok(read('skills/lane-nsfw/SKILL.md').includes('AGENTS.md'));
  assert.ok(read('skills/lane-nsfw/SKILL.md').includes('Buffy Easy Button'));
  assert.ok(read('docs/SKILLS-HANDOFF.md').includes('buffy-easy-button'));
  assert.ok(read('HERMES_PROMPT.md').includes('easy_ship'));
  assert.ok(read('PROMPT_HANDOFF.md').includes('AGENTS.md'));
  assert.ok(read('README.md').includes('Buffy Easy Button'));
});
