'use strict';
// The stdio <-> AMQP bridge VS Code launches for each configured server (see amqpMcpProvider.ts).
//
// VS Code's MCP client writes JSON-RPC lines to stdin and reads JSON-RPC lines from stdout. This
// process carries them over RabbitMQ using the wire contract of amqp-mcp-transport >= 1.2.0, which
// is what MCP Open Discovery serves (docs: github.com/VibeForge-Systems/amqp-mcp-transport,
// docs/TRANSPORT_CONTRACT.md):
//   - everything goes through the topic exchange `<EXCHANGE_NAME>.mcp.routing`;
//   - a message body is the plain JSON-RPC 2.0 message, with no envelope around it;
//   - requests publish under `mcp.request.<method>`, `mandatory: true`, with the bridge's exclusive
//     reply queue in `replyTo` and a `correlationId`; the server answers on that queue with the
//     client's own JSON-RPC id;
//   - client notifications publish under `mcp.client-notification.<method>`;
//   - server notifications arrive under `mcp.server-notification.#`;
//   - a client never sends a JSON-RPC response: servers do not initiate requests over AMQP.
// A request no server queue is bound for is returned by the broker, and the bridge answers it at
// once with JSON-RPC error -32000 (data.reason "no-route"), as the transport's own client does,
// instead of leaving VS Code to wait for its timeout.
//
// Until 2026-12 this bridge wrapped each message in an envelope ({ message, type, correlationId,
// replyTo }) and used `mcp.notification.*` keys. Servers on amqp-mcp-transport 1.2.0 reject that
// body without replying (it has no top-level `jsonrpc`), so every request went unanswered.

const NO_ROUTE_ERROR_CODE = -32000;
const SERVER_NOTIFICATION_PATTERN = 'mcp.server-notification.#';

function routingExchangeName(exchangeBase) {
    return `${exchangeBase}.mcp.routing`;
}

function detectMessageType(msg) {
    if (!msg || typeof msg !== 'object') return 'invalid';
    const hasId = msg.id !== undefined && msg.id !== null;
    if (typeof msg.method === 'string') return hasId ? 'request' : 'notification';
    if (hasId && ('result' in msg || 'error' in msg)) return 'response';
    return 'invalid';
}

/** The routing key for a message the client sends, or null for one a client never sends. */
function routingKeyFor(message) {
    const type = detectMessageType(message);
    const method = typeof message.method === 'string' ? message.method.replace(/\//g, '.') : 'unknown';
    if (type === 'request') return `mcp.request.${method}`;
    if (type === 'notification') return `mcp.client-notification.${method}`;
    return null;
}

function isJsonRpc(msg) {
    return Boolean(msg) && typeof msg === 'object' && msg.jsonrpc === '2.0';
}

function noRouteError(id, exchange, routingKey, replyCode, replyText) {
    const reply = replyCode !== undefined ? `${replyCode} ${replyText || ''}`.trim() : '';
    return {
        jsonrpc: '2.0',
        id,
        error: {
            code: NO_ROUTE_ERROR_CODE,
            message:
                `No MCP server is bound to exchange '${exchange}' for routing key '${routingKey}'. ` +
                `The broker returned the request${reply ? ` (${reply})` : ''}.`,
            data: { reason: 'no-route', exchange, routingKey, replyCode, replyText },
        },
    };
}

/**
 * The bridge's message handling, independent of amqplib's connection so tests can drive it with a
 * stand-in channel. `write` receives each JSON-RPC message bound for VS Code; `log` takes stderr lines.
 */
function createBridge({ channel, exchange, replyQueue, write, log = () => {} }) {
    let seq = 0;
    const session = `vscode-${process.pid}-${Date.now().toString(36)}`;

    function send(message) {
        if (!isJsonRpc(message)) {
            log(`[Bridge] Dropped a line that is not JSON-RPC 2.0`);
            return false;
        }
        const routingKey = routingKeyFor(message);
        if (!routingKey) {
            log(`[Bridge] Dropped a ${detectMessageType(message)} message: servers do not send requests over AMQP, so a client never answers one`);
            return false;
        }
        const isRequest = detectMessageType(message) === 'request';
        const correlationId = `${session}-${++seq}`;
        const options = { correlationId, contentType: 'application/json', persistent: false, timestamp: Date.now() };
        if (isRequest) {
            options.replyTo = replyQueue;
            options.mandatory = true;
        }
        channel.publish(exchange, routingKey, Buffer.from(JSON.stringify(message)), options);
        log(`[Bridge] Published -> ${routingKey} id=${message.id ?? 'n/a'}`);
        return true;
    }

    /** A message on the reply queue: a response to one of our requests (or a request-scoped notification). */
    function onReply(content) {
        let msg;
        try { msg = JSON.parse(content.toString('utf8')); } catch (e) { log(`[Bridge] Unparsable reply: ${e.message}`); return; }
        if (!isJsonRpc(msg)) { log('[Bridge] Ignored a reply that is not JSON-RPC 2.0'); return; }
        write(msg);
    }

    /** A message from `mcp.server-notification.#`. */
    function onServerNotification(content) {
        let msg;
        try { msg = JSON.parse(content.toString('utf8')); } catch (e) { log(`[Bridge] Unparsable notification: ${e.message}`); return; }
        if (!isJsonRpc(msg) || detectMessageType(msg) !== 'notification') { log('[Bridge] Ignored a server message that is not a JSON-RPC notification'); return; }
        write(msg);
    }

    /** amqplib's `return` event: the broker could not route a mandatory publish. */
    function onReturned(returned) {
        let msg;
        try { msg = JSON.parse(returned.content.toString('utf8')); } catch { return; }
        const f = returned.fields || {};
        log(`[Bridge] Broker returned ${f.routingKey}: ${f.replyCode} ${f.replyText || ''}`.trim());
        if (detectMessageType(msg) === 'request') {
            write(noRouteError(msg.id, f.exchange || exchange, f.routingKey, f.replyCode, f.replyText));
        }
    }

    return { send, onReply, onServerNotification, onReturned };
}

async function main() {
    const amqp = require('amqplib');
    const readline = require('readline');

    const url = process.env.AMQP_URL;
    const exchangeBase = process.env.EXCHANGE_NAME || 'mcp-open-discovery.notifications';
    const queuePrefix = process.env.SERVER_QUEUE_PREFIX || 'mcp-open-discovery.discovery';
    const exchange = routingExchangeName(exchangeBase);
    const log = (line) => console.error(line);
    const write = (msg) => process.stdout.write(JSON.stringify(msg) + '\n');

    let connection;
    let shuttingDown = false;
    const pending = [];
    let bridge = null;

    async function shutdown(status) {
        shuttingDown = true;
        try { if (connection) await connection.close(); } catch { /* closing anyway */ }
        process.exit(status);
    }
    process.on('SIGTERM', () => shutdown(0));
    process.on('SIGINT', () => shutdown(0));

    const rl = readline.createInterface({ input: process.stdin, terminal: false });
    rl.on('line', (line) => {
        if (!line.trim()) return;
        let msg;
        try { msg = JSON.parse(line); } catch (e) { log(`[Bridge] Invalid JSON from stdin: ${e.message}`); return; }
        if (bridge) bridge.send(msg); else pending.push(msg);
    });
    // VS Code closing stdin ends the session.
    rl.on('close', () => shutdown(0));

    try {
        connection = await amqp.connect(url);
        // A broker or network failure ends this process with a non-zero status, so VS Code sees
        // the server stop instead of a bridge that silently answers nothing.
        connection.on('close', () => { if (!shuttingDown) { log('[Bridge] AMQP connection closed'); process.exit(1); } });
        connection.on('error', (e) => log(`[Bridge] AMQP connection error: ${e.message}`));

        const channel = await connection.createChannel();
        await channel.assertExchange(exchange, 'topic', { durable: true });

        const { queue: replyQueue } = await channel.assertQueue('', { exclusive: true, autoDelete: true });
        const { queue: notificationQueue } = await channel.assertQueue('', { exclusive: true, autoDelete: true });
        await channel.bindQueue(notificationQueue, exchange, SERVER_NOTIFICATION_PATTERN);

        const b = createBridge({ channel, exchange, replyQueue, write, log });
        channel.on('return', (returned) => b.onReturned(returned));
        await channel.consume(replyQueue, (m) => { if (m) b.onReply(m.content); }, { noAck: true });
        await channel.consume(notificationQueue, (m) => { if (m) b.onServerNotification(m.content); }, { noAck: true });

        log(`[Bridge] Connected; exchange ${exchange}; server queue prefix ${queuePrefix} (informational)`);
        bridge = b;
        while (pending.length) bridge.send(pending.shift());
    } catch (error) {
        log(`[Bridge] AMQP connection failed: ${error && error.message ? error.message : String(error)}`);
        await shutdown(1);
    }
}

module.exports = {
    NO_ROUTE_ERROR_CODE,
    SERVER_NOTIFICATION_PATTERN,
    routingExchangeName,
    detectMessageType,
    routingKeyFor,
    noRouteError,
    createBridge,
};

if (require.main === module) {
    main();
}
