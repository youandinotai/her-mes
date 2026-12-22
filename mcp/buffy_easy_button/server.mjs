#!/usr/bin/env node
/**
 * Buffy Easy Button MCP server (stdio, zero dependencies).
 *
 * Tools:
 *   easy_status  - green light check: server health, build freshness, local GIF art, git state
 *   easy_ship    - fix scripts -> typecheck -> build -> tests -> commit -> merge -> push
 *                  main -> delete merged branches -> keep/start the preview server
 *   easy_preview - make sure the studio preview server is up and return its URLs
 *
 * Registered in: .mcp.json (Claude Code), .gemini/settings.json (Gemini CLI),
 * .cursor/mcp.json (Cursor), .vscode/mcp.json (Copilot / VS Code),
 * .codex/config.toml (Codex CLI), opencode.json (OpenCode).
 * Run by hand: node mcp/buffy_easy_button/server.mjs
 */
import readline from 'node:readline';
import {
  DEFAULT_PORT,
  collectEasyStatus,
  ensureEasyServer,
  runEasyShip,
} from '../../app/server/easyButton.mjs';

const PROTOCOL = '2024-11-05';
const NAME = 'buffy-easy-button';
const VERSION = '1.0.0';

const TOOLS = [
  {
    name: 'easy_status',
    description:
      'Green light check for Her-Me\'s Studio: studio server health, build freshness, local GIF art and git state. Green = WORKS — UP, yellow = up but needs a ship, red = down.',
    inputSchema: {
      type: 'object',
      properties: { port: { type: 'number', description: 'Studio loopback port. Default 3101.' } },
      additionalProperties: false,
    },
  },
  {
    name: 'easy_ship',
    description:
      'Ship it: run any named fix scripts, then typecheck, build and tests. Only when every check passes: commit local changes, merge, push main, delete merged branches, keep the preview server up, and return the app and Easy Button URLs. A failed check stops before commit or push.',
    inputSchema: {
      type: 'object',
      properties: {
        message: { type: 'string', description: 'Commit subject line. Optional.' },
        run_scripts: {
          type: 'array',
          items: { type: 'string' },
          description: 'Fix scripts to run first (.mjs, .js, .cjs, .sh or .py), relative to the repo root.',
        },
        commit: { type: 'boolean', description: 'Commit local changes. Default true.' },
        push: { type: 'boolean', description: 'Push main to origin. Default true.' },
        delete_branches: { type: 'boolean', description: 'Delete branches already merged into main. Default true.' },
        port: { type: 'number', description: 'Studio loopback port. Default 3101.' },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'easy_preview',
    description: 'Make sure the studio preview server is up on loopback (starts it when down) and return the app, Easy Button and health URLs.',
    inputSchema: {
      type: 'object',
      properties: { port: { type: 'number', description: 'Studio loopback port. Default 3101.' } },
      additionalProperties: false,
    },
  },
];

function portOf(args) {
  return Number.isFinite(args?.port) ? Number(args.port) : DEFAULT_PORT;
}

async function callTool(name, args = {}) {
  const port = portOf(args);
  if (name === 'easy_status') return collectEasyStatus({ port });
  if (name === 'easy_preview') {
    const server = await ensureEasyServer({ port });
    const status = await collectEasyStatus({ port });
    return { ok: server.ok, started: server.started, pid: server.pid, light: status.light, urls: status.urls };
  }
  if (name === 'easy_ship') {
    return runEasyShip({
      port,
      message: typeof args.message === 'string' ? args.message : '',
      runScripts: Array.isArray(args.run_scripts) ? args.run_scripts.filter((s) => typeof s === 'string' && s.trim()) : [],
      commit: args.commit !== false,
      push: args.push !== false,
      deleteBranches: args.delete_branches !== false,
      startServer: true,
    });
  }
  throw new Error(`Unknown tool: ${name}`);
}

function send(message) {
  process.stdout.write(`${JSON.stringify(message)}\n`);
}

async function handle(message) {
  const { id, method, params } = message || {};
  if (method === 'notifications/initialized' || method === 'notifications/cancelled') return;
  const reply = (result) => {
    if (id !== undefined && id !== null) send({ jsonrpc: '2.0', id, result });
  };
  const fail = (code, text) => {
    if (id !== undefined && id !== null) send({ jsonrpc: '2.0', id, error: { code, message: text } });
  };
  try {
    if (method === 'initialize') {
      reply({
        protocolVersion: typeof params?.protocolVersion === 'string' ? params.protocolVersion : PROTOCOL,
        capabilities: { tools: {} },
        serverInfo: { name: NAME, version: VERSION },
      });
      return;
    }
    if (method === 'ping') {
      reply({});
      return;
    }
    if (method === 'tools/list') {
      reply({ tools: TOOLS });
      return;
    }
    if (method === 'tools/call') {
      const tool = params?.name;
      if (!TOOLS.some((entry) => entry.name === tool)) {
        fail(-32602, `Unknown tool: ${tool}`);
        return;
      }
      const result = await callTool(tool, params?.arguments || {});
      reply({
        content: [{ type: 'text', text: JSON.stringify(result, null, 2) }],
        isError: result?.ok === false,
      });
      return;
    }
    fail(-32601, `Method not found: ${method}`);
  } catch (error) {
    fail(-32603, String(error?.message || error));
  }
}

const input = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });
// Piped clients often send every request and close stdin at once. Answer them
// all first: the process exits only when stdin is closed AND no call is in flight.
let inFlight = 0;
let closing = false;
const exitWhenDrained = () => {
  if (closing && inFlight === 0) process.exit(0);
};
input.on('line', (line) => {
  const text = line.trim();
  if (!text) return;
  let message;
  try {
    message = JSON.parse(text);
  } catch {
    send({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } });
    return;
  }
  inFlight += 1;
  handle(message)
    .catch((error) => {
      send({ jsonrpc: '2.0', id: message?.id ?? null, error: { code: -32603, message: String(error?.message || error) } });
    })
    .finally(() => {
      inFlight -= 1;
      exitWhenDrained();
    });
});
input.on('close', () => {
  closing = true;
  exitWhenDrained();
});
