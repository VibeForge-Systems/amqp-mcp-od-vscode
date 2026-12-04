// Check the bridge against a running MCP Open Discovery server, the way VS Code drives it: spawn
// `node src/bridge.js` with the extension's environment, write JSON-RPC lines to its stdin and read
// JSON-RPC lines from its stdout.
//
//   npm run check:od
//
// Needs a broker and an OD server serving AMQP on it, e.g. OD started with
//   TRANSPORT_MODE=amqp AMQP_ENABLED=true AMQP_URL=amqp://<user>:<password>@127.0.0.1:5672 node dist-ts/src/main.js
//
// Environment (all optional):
//   AMQP_URL             default amqp://mcp:discovery@127.0.0.1:5672 (the local development broker)
//   EXCHANGE_NAME        default mcp-open-discovery.notifications
//   SERVER_QUEUE_PREFIX  default mcp-open-discovery.discovery
//   OD_CHECK_TOOL        a tool to call with no network access, default mcp_od_memory_stats
//   CHECK_TIMEOUT_MS     per request, default 8000
// Exit 0 when every step passes, 1 otherwise.
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import path from 'node:path';
import readline from 'node:readline';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const BRIDGE = path.join(ROOT, 'src', 'bridge.js');
const TIMEOUT = Number(process.env.CHECK_TIMEOUT_MS || 8000);
const TOOL = process.env.OD_CHECK_TOOL || 'mcp_od_memory_stats';
const baseEnv = {
  ...process.env,
  AMQP_URL: process.env.AMQP_URL || 'amqp://mcp:discovery@127.0.0.1:5672',
  EXCHANGE_NAME: process.env.EXCHANGE_NAME || 'mcp-open-discovery.notifications',
  SERVER_QUEUE_PREFIX: process.env.SERVER_QUEUE_PREFIX || 'mcp-open-discovery.discovery',
  SERVER_ID: 'check-against-od',
};

function startBridge(env) {
  const child = spawn(process.execPath, [BRIDGE], { env, stdio: ['pipe', 'pipe', 'pipe'] });
  const stderr = [];
  child.stderr.on('data', (d) => stderr.push(String(d)));
  const waiting = new Map();
  readline.createInterface({ input: child.stdout }).on('line', (line) => {
    let msg;
    try { msg = JSON.parse(line); } catch { return; }
    if (msg.id !== undefined && waiting.has(msg.id)) { waiting.get(msg.id)(msg); waiting.delete(msg.id); }
  });
  const send = (m) => child.stdin.write(JSON.stringify(m) + '\n');
  const request = (id, method, params) => new Promise((resolve) => {
    const t = setTimeout(() => { waiting.delete(id); resolve({ timeout: true }); }, TIMEOUT);
    waiting.set(id, (m) => { clearTimeout(t); resolve(m); });
    send({ jsonrpc: '2.0', id, method, params });
  });
  return { child, stderr, send, request };
}

const steps = [];
const record = (name, ok, detail) => steps.push({ name, ok, detail });
const describe = (r) => (r.timeout ? `no response in ${TIMEOUT} ms` : r.error ? `error ${r.error.code}: ${r.error.message}` : 'ok');

const b = startBridge(baseEnv);
const init = await b.request(1, 'initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'check-against-od', version: '1' } });
record('initialize', Boolean(init.result?.serverInfo), init.result?.serverInfo ? `${init.result.serverInfo.name} ${init.result.serverInfo.version}, protocol ${init.result.protocolVersion}` : describe(init));
b.send({ jsonrpc: '2.0', method: 'notifications/initialized' });
const list = await b.request(2, 'tools/list', {});
const tools = list.result?.tools || [];
record('tools/list', tools.length > 0, tools.length ? `${tools.length} tools` : describe(list));
if (tools.some((t) => t.name === TOOL)) {
  const call = await b.request(3, 'tools/call', { name: TOOL, arguments: {} });
  record(`tools/call ${TOOL}`, Boolean(call.result) && call.result.isError !== true, call.result ? (call.result.isError ? 'the tool reported an error' : 'ok') : describe(call));
} else {
  record(`tools/call ${TOOL}`, false, tools.length ? 'the server does not offer this tool; set OD_CHECK_TOOL' : 'skipped: no tools/list result');
}
b.child.kill('SIGTERM');

// A request no server is bound for must fail at once with the no-route error, not hang.
const lonely = startBridge({ ...baseEnv, EXCHANGE_NAME: `no-server-${randomUUID()}` });
const t0 = Date.now();
const unrouted = await lonely.request(1, 'initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'check-against-od', version: '1' } });
record('no-route answer', unrouted.error?.data?.reason === 'no-route', unrouted.error ? `error ${unrouted.error.code} in ${Date.now() - t0} ms` : describe(unrouted));
lonely.child.kill('SIGTERM');

for (const s of steps) console.log(`${s.ok ? 'PASS' : 'FAIL'}  ${s.name.padEnd(32)} ${s.detail}`);
const failed = steps.filter((s) => !s.ok);
if (failed.length) {
  console.log('\nbridge stderr (last lines):\n' + b.stderr.join('').split('\n').slice(-8).join('\n'));
  process.exit(1);
}
console.log(`\nThe bridge works against ${init.result.serverInfo.name} ${init.result.serverInfo.version}.`);
