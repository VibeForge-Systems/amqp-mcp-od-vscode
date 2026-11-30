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

## [1.0.0] - 2025-08-31

- Initial release of the VS Code AMQP MCP Bridge
- AMQP transport bridge for MCP Open Discovery servers
- Documentation: README, INSTALL, QUICKSTART
- CI workflow and repository hygiene files
