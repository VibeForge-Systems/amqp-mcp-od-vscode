# Changelog

All notable changes to this project will be documented in this file.

## [Unreleased]

- The source moved from `nagual69/vscode-amqp-extension-mcp-open-discovery` to
  [`VibeForge-Systems/amqp-mcp-od-vscode`](https://github.com/VibeForge-Systems/amqp-mcp-od-vscode), imported at
  `ea4c764` without its earlier history. `package.json`'s repository and issues links now point here; they named
  the AMQP transport's repository before.
- **Default wire names follow MCP Open Discovery's.** The default server's queue prefix is now
  `mcp-open-discovery.discovery` and its exchange `mcp-open-discovery.notifications` (was
  `mcp.discovery` and `mcp.notifications`), in `package.json`, `src/bridge.js` and the README. A server
  configured in your settings keeps the names it names; only the defaults moved.
- The product is called MCP Open Discovery throughout (was "OpenMCP Discovery" in places).
- Copyright and NOTICE: VibeForge Systems, Inc., 2025–2026.
- The README drops its 2025 launch header for a short introduction.
- Checks moved from GitHub Actions (Node 18) to the repository's own merge bar, `.vibeforge/`, run
  by git hooks that `npm ci` arms. Contributors need Node.js 22 or later.

### Fixed

- **The bridge works with today's MCP Open Discovery again.** It sent each message wrapped in an
  envelope (`{ message, type, correlationId, replyTo }`) and used `mcp.notification.*` routing keys.
  Servers on amqp-mcp-transport 1.2.0 or later, which MCP Open Discovery uses, drop a body with no
  top-level `jsonrpc` without replying, so `initialize` and every request went unanswered. The bridge
  now speaks that transport's wire contract: plain JSON-RPC bodies, requests under
  `mcp.request.<method>`, client notifications under `mcp.client-notification.<method>`, server
  notifications from `mcp.server-notification.#`. This breaks compatibility with servers older than
  amqp-mcp-transport 1.2.0 (MCP Open Discovery before its AMQP transport moved to that package).
- A request no server is bound for is answered at once with JSON-RPC error `-32000`
  (`data.reason: "no-route"`) instead of leaving VS Code to wait for its timeout. Requests publish
  `mandatory`, as the transport's own client does.
- The bridge exits when the broker connection closes, so VS Code sees the server stop instead of a
  bridge that answers nothing.
- The legacy `discovery.notification.#` and `discovery.event.#` subscriptions are gone; nothing
  publishes under them, and their messages were not JSON-RPC.

### Added

- `npm test`: unit tests for every wire rule, with a stand-in channel (no broker). The merge bar
  runs them on every commit.
- `npm run check:od`: a live check of the bridge against a running MCP Open Discovery server.

### Removed

- `test-bridge.js` and `src/bridge-test.js`, two manual scripts that proved nothing, the second of
  which shipped inside the extension. The README's `npm run test-connection` never existed.

## [1.0.0] - 2025-08-31

- Initial release of the VS Code AMQP MCP Bridge
- AMQP transport bridge for MCP Open Discovery servers
- Documentation: README, INSTALL, QUICKSTART
- CI workflow and repository hygiene files
