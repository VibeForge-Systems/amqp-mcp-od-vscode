'use strict';
// THE BRIDGE SPEAKS amqp-mcp-transport's WIRE CONTRACT (>= 1.2.0), WHICH MCP OPEN DISCOVERY SERVES.
//
// Measured 2026-12-04 against OD main 15da61a (transport 1.2.0) on RabbitMQ 4.4.1: the bridge as
// imported wrapped every message in an envelope ({ message, type, correlationId, replyTo }), which
// the server rejects without replying because the body has no top-level `jsonrpc`. initialize and
// tools/list went unanswered. The same request as plain JSON-RPC was answered. These cases pin each
// rule with a stand-in channel, so no broker is needed; scripts/check-against-od.mjs is the live check.

const test = require('node:test');
const assert = require('node:assert/strict');
const {
    NO_ROUTE_ERROR_CODE,
    SERVER_NOTIFICATION_PATTERN,
    routingExchangeName,
    detectMessageType,
    routingKeyFor,
    createBridge,
} = require('../src/bridge.js');

function harness() {
    const published = [];
    const written = [];
    const channel = { publish: (exchange, routingKey, content, options) => published.push({ exchange, routingKey, body: JSON.parse(content), options }) };
    const bridge = createBridge({ channel, exchange: 'od.notifications.mcp.routing', replyQueue: 'amq.gen-reply', write: (m) => written.push(m) });
    return { bridge, published, written };
}

test('the routing exchange is <EXCHANGE_NAME>.mcp.routing', () => {
    assert.equal(routingExchangeName('mcp-open-discovery.notifications'), 'mcp-open-discovery.notifications.mcp.routing');
});

test('requests route under mcp.request.<method>, with "/" as "."', () => {
    assert.equal(routingKeyFor({ jsonrpc: '2.0', id: 1, method: 'initialize' }), 'mcp.request.initialize');
    assert.equal(routingKeyFor({ jsonrpc: '2.0', id: 2, method: 'tools/call' }), 'mcp.request.tools.call');
});

test('client notifications route under mcp.client-notification.<method>, the namespace the server binds', () => {
    assert.equal(
        routingKeyFor({ jsonrpc: '2.0', method: 'notifications/initialized' }),
        'mcp.client-notification.notifications.initialized'
    );
});

test('a client never sends a response: servers do not initiate requests over AMQP', () => {
    assert.equal(detectMessageType({ jsonrpc: '2.0', id: 9, result: {} }), 'response');
    assert.equal(routingKeyFor({ jsonrpc: '2.0', id: 9, result: {} }), null);
    const { bridge, published } = harness();
    assert.equal(bridge.send({ jsonrpc: '2.0', id: 9, result: {} }), false);
    assert.equal(published.length, 0);
});

test('a request publishes the plain JSON-RPC message, mandatory, with replyTo and a correlationId', () => {
    const { bridge, published } = harness();
    const request = { jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} };
    assert.equal(bridge.send(request), true);
    assert.equal(published.length, 1);
    const p = published[0];
    assert.equal(p.exchange, 'od.notifications.mcp.routing');
    assert.equal(p.routingKey, 'mcp.request.tools.list');
    assert.deepEqual(p.body, request, 'the body is the message itself, with no envelope around it');
    assert.equal(p.options.mandatory, true);
    assert.equal(p.options.replyTo, 'amq.gen-reply');
    assert.equal(typeof p.options.correlationId, 'string');
});

test('each publish gets its own correlationId', () => {
    const { bridge, published } = harness();
    bridge.send({ jsonrpc: '2.0', id: 1, method: 'ping' });
    bridge.send({ jsonrpc: '2.0', id: 1, method: 'ping' });
    assert.notEqual(published[0].options.correlationId, published[1].options.correlationId);
});

test('a notification publishes plain JSON-RPC, not mandatory and with no replyTo', () => {
    const { bridge, published } = harness();
    bridge.send({ jsonrpc: '2.0', method: 'notifications/initialized' });
    assert.equal(published[0].routingKey, 'mcp.client-notification.notifications.initialized');
    assert.deepEqual(published[0].body, { jsonrpc: '2.0', method: 'notifications/initialized' });
    assert.equal(published[0].options.mandatory, undefined);
    assert.equal(published[0].options.replyTo, undefined);
});

test('a line that is not JSON-RPC 2.0 is dropped, not published', () => {
    const { bridge, published } = harness();
    assert.equal(bridge.send({ message: { jsonrpc: '2.0', id: 1, method: 'initialize' }, type: 'request' }), false);
    assert.equal(bridge.send({ id: 1, method: 'initialize' }), false);
    assert.equal(published.length, 0);
});

test('a reply is forwarded to VS Code as it arrived', () => {
    const { bridge, written } = harness();
    const response = { jsonrpc: '2.0', id: 1, result: { tools: [] } };
    bridge.onReply(Buffer.from(JSON.stringify(response)));
    assert.deepEqual(written, [response]);
});

test('server notifications are forwarded; anything else on that queue is not', () => {
    const { bridge, written } = harness();
    bridge.onServerNotification(Buffer.from(JSON.stringify({ jsonrpc: '2.0', method: 'notifications/tools/list_changed' })));
    bridge.onServerNotification(Buffer.from(JSON.stringify({ jsonrpc: '2.0', id: 3, method: 'sampling/createMessage' })));
    bridge.onServerNotification(Buffer.from('not json'));
    assert.deepEqual(written, [{ jsonrpc: '2.0', method: 'notifications/tools/list_changed' }]);
    assert.equal(SERVER_NOTIFICATION_PATTERN, 'mcp.server-notification.#');
});

test('a request the broker returns unrouted is answered at once with the no-route error', () => {
    const { bridge, written } = harness();
    bridge.onReturned({
        content: Buffer.from(JSON.stringify({ jsonrpc: '2.0', id: 42, method: 'tools/list' })),
        fields: { exchange: 'od.notifications.mcp.routing', routingKey: 'mcp.request.tools.list', replyCode: 312, replyText: 'NO_ROUTE' },
    });
    assert.equal(written.length, 1);
    const err = written[0];
    assert.equal(err.id, 42, 'the error carries the request id VS Code is waiting on');
    assert.equal(err.error.code, NO_ROUTE_ERROR_CODE);
    assert.equal(NO_ROUTE_ERROR_CODE, -32000);
    assert.equal(err.error.data.reason, 'no-route');
    assert.equal(err.error.data.routingKey, 'mcp.request.tools.list');
});
