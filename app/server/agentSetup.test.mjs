import assert from 'node:assert/strict';
import { test } from 'node:test';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');
const exists = (rel) => fs.existsSync(path.join(ROOT, rel));

test('every AI entry file exists and points to the shared rules in AGENTS.md', () => {
  const entries = [
    'AGENTS.md',
    'CLAUDE.md',
    'GEMINI.md',
    '.github/copilot-instructions.md',
    '.cursor/rules/her-mes.mdc',
  ];
  for (const file of entries) assert.ok(exists(file), `${file} exists`);
  assert.match(read('CLAUDE.md'), /@AGENTS\.md/);
  assert.match(read('GEMINI.md'), /@AGENTS\.md/);
  assert.match(read('.github/copilot-instructions.md'), /AGENTS\.md/);
  assert.match(read('.cursor/rules/her-mes.mdc'), /^---\n[\s\S]*alwaysApply: true[\s\S]*---/);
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
    'skills/buffy-easy-button/SKILL.md',
    'mcp/buffy_easy_button/server.mjs',
    'Freebuff',
  ]) {
    assert.ok(agents.includes(needle), `AGENTS.md mentions ${needle}`);
  }
});

test('all MCP configs list the Buffy Easy Button and the local studio with real server paths', () => {
  const jsonConfigs = ['.mcp.json', '.gemini/settings.json', '.cursor/mcp.json', '.vscode/mcp.json', 'opencode.json'];
  for (const file of jsonConfigs) {
    const config = JSON.parse(read(file));
    const servers = config.mcpServers || config.servers || config.mcp;
    assert.ok(servers && typeof servers === 'object', `${file} has a server map`);
    for (const name of ['buffy-easy-button', 'uncensored-local-studio']) {
      const entry = servers[name];
      assert.ok(entry, `${file} lists ${name}`);
      const parts = Array.isArray(entry.command) ? entry.command : [entry.command, ...(entry.args || [])];
      assert.ok(parts.every((part) => typeof part === 'string' && part.length > 0), `${file} ${name} parts`);
      const wanted = name === 'buffy-easy-button' ? 'mcp/buffy_easy_button/server.mjs' : 'mcp/uncensored_local_studio/server.py';
      assert.ok(parts.some((part) => part.includes(wanted)), `${file} ${name} points at ${wanted}`);
    }
  }
  for (const rel of [
    'mcp/buffy_easy_button/server.mjs',
    'mcp/uncensored_local_studio/server.py',
    'app/server/easyButton.mjs',
    'app/scripts/easy-button.mjs',
    'app/easy.html',
  ]) {
    assert.ok(exists(rel), `${rel} exists`);
  }

  const toml = read('.codex/config.toml');
  assert.match(toml, /\[mcp_servers\.buffy-easy-button\]/);
  assert.match(toml, /\[mcp_servers\.uncensored-local-studio\]/);
  assert.match(toml, /mcp\/buffy_easy_button\/server\.mjs/);
  assert.match(toml, /mcp\/uncensored_local_studio\/server\.py/);
  assert.ok(!/sk-[a-z0-9]{16,}/i.test(toml), 'no keys in config');
});

test('the Buffy Easy Button skill and its YAML metadata are complete', () => {
  const skill = read('skills/buffy-easy-button/SKILL.md');
  assert.match(skill, /^---\nname: buffy-easy-button\n/);
  assert.match(skill, /description:/);
  for (const needle of ['easy_status', 'easy_ship', 'easy_preview', '/easy', 'easy-button.mjs', 'X-Easy-Button']) {
    assert.ok(skill.includes(needle), `skill mentions ${needle}`);
  }
  const yaml = read('skills/buffy-easy-button/agents/openai.yaml');
  assert.match(yaml, /^interface:\n/);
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
